const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { normalizeConfig, maskApiKey, SCHEMA, getConfigPath } = require('../lib/config');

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

test('an explicit apiBase always wins over the legacy upstream alias', () => {
  const canonicalFirst = normalizeConfig({ apiBase: 'https://new.example/', upstream: 'https://old.example' });
  const canonicalLast = normalizeConfig({ upstream: 'https://old.example', apiBase: 'https://new.example/' });
  assert.equal(canonicalFirst.apiBase, 'https://new.example');
  assert.equal(canonicalLast.apiBase, 'https://new.example');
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

test('config.openai.json remains a supported alternate configuration file', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'proxy-config-'));
  try {
    assert.equal(getConfigPath(root), path.join(root, 'config.json'));
    fs.writeFileSync(path.join(root, 'config.openai.json'), '{}\n');
    assert.equal(getConfigPath(root), path.join(root, 'config.openai.json'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('an empty legacy alias is ignored like the historical loader did', () => {
  assert.equal(normalizeConfig({ upstream: '' }).apiBase, 'https://api.openai.com');
  assert.equal(normalizeConfig({ upstream: null }).apiBase, 'https://api.openai.com');
});

test('prototype keys are not treated as config fields', () => {
  assert.throws(() => normalizeConfig({ constructor: 'x' }, { partial: true }), /unknown config field/);
  assert.throws(() => normalizeConfig({ toString: 'x' }, { partial: true }), /unknown config field/);
});

test('saving a partial update merges with the file and writes it atomically', () => {
  const { saveConfig, loadConfig } = require('../lib/config');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'proxy-save-'));
  const configPath = path.join(root, 'config.json');
  try {
    fs.writeFileSync(configPath, JSON.stringify({ apiBase: 'https://old.example', ringBufferSize: 5, upstream: 'https://ignored.example' }));

    const updated = saveConfig({ apiKey: 'secret-key' }, configPath);
    assert.equal(updated.ringBufferSize, 5, 'existing values are kept');
    assert.equal(updated.apiKey, 'secret-key');
    assert.equal(updated.apiBase, 'https://old.example');

    const onDisk = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    assert.equal(onDisk.apiKey, 'secret-key');
    assert.equal(onDisk.ringBufferSize, 5);
    assert.equal('upstream' in onDisk, false, 'legacy aliases are normalised away');
    assert.equal(fs.statSync(configPath).mode & 0o777, 0o600, 'the config file stays private');

    const reloaded = loadConfig(configPath);
    assert.equal(reloaded.apiKey, 'secret-key');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
