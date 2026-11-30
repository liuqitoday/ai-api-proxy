const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeConfig, maskApiKey, SCHEMA } = require('../lib/config');

test('config defaults to a loopback-only listener', () => {
  const config = normalizeConfig({ apiBase: 'https://example.com/' });
  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.apiBase, 'https://example.com');
  assert.equal(config.allowRemoteAccess, false);
});

test('partial config rejects unknown and unsafe values', () => {
  assert.throws(() => normalizeConfig({ surprise: true }, { partial: true }), /unknown config field/);
  assert.throws(() => normalizeConfig({ apiBase: 'file:///etc/passwd' }, { partial: true }), /http or https/);
  assert.throws(() => normalizeConfig({ logFile: '../outside.log' }, { partial: true }), /project directory/);
  assert.throws(() => normalizeConfig({ ringBufferSize: '500' }, { partial: true }), /integer/);
  assert.throws(() => normalizeConfig({ host: '0.0.0.0' }), /remote host requires/);
});

test('public config never returns secret material', () => {
  const safe = maskApiKey({ apiKey: 'sk-secret-value', proxyAccessToken: 'proxy-secret' });
  assert.equal(safe.apiKey, '');
  assert.equal(safe.hasApiKey, true);
  assert.equal(safe.hasProxyAccessToken, true);
  assert.equal('proxyAccessToken' in safe, false);
  assert.doesNotMatch(JSON.stringify(safe), /secret/);
});

test('defaults come from the schema declaration, not a second list', () => {
  const { DEFAULTS, normalizeConfig: normalize } = require('../lib/config');
  assert.deepEqual(Object.keys(DEFAULTS).sort(), Object.keys(SCHEMA).sort());
  const config = normalize({});
  for (const [key, spec] of Object.entries(SCHEMA)) {
    assert.deepEqual(config[key], spec.default, `${key} must default to its schema default`);
  }
});

test('the documented legacy upstream alias still loads but is not stored back', () => {
  const config = normalizeConfig({ upstream: 'https://example.com/' });
  assert.equal(config.apiBase, 'https://example.com');
  assert.equal('upstream' in config, false);
});

test('a complete config silently drops unknown fields, a partial one rejects them', () => {
  assert.equal('surprise' in normalizeConfig({ surprise: true }), false);
  assert.throws(() => normalizeConfig({ surprise: true }, { partial: true }), /unknown config field/);
});

test('the schema metadata tells the dashboard which fields restart and which are secret', () => {
  const { editableSchema, RESTART_KEYS, SECRET_KEYS } = require('../lib/config');
  const schema = editableSchema();
  assert.deepEqual(schema.map(entry => entry.key).sort(), Object.keys(SCHEMA).sort());
  assert.ok(RESTART_KEYS.includes('port'));
  assert.ok(RESTART_KEYS.includes('bodyLimit'));
  assert.ok(SECRET_KEYS.includes('apiKey'));
  assert.ok(SECRET_KEYS.includes('proxyAccessToken'));
  const entry = schema.find(item => item.key === 'apiKey');
  assert.equal(entry.secret, true);
  assert.equal(entry.restart, false);
});
