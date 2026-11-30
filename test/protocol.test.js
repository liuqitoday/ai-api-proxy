const test = require('node:test');
const assert = require('node:assert/strict');
const protocol = require('../lib/protocol');

test('the registry is the single list of served routes', () => {
  assert.deepEqual(protocol.ROUTES.map(route => route.route), [
    '/v1/messages',
    '/v1/responses',
    '/v1/chat/completions',
  ]);
});

test('every served route resolves a full definition', () => {
  for (const definition of protocol.ROUTES) {
    assert.equal(typeof definition.label, 'string');
    assert.ok(definition.label.length > 0);
    assert.ok(['anthropic', 'openai'].includes(definition.protocol));
    assert.equal(typeof definition.errorBody, 'function');
    assert.equal(typeof definition.assembleStream, 'function');
    assert.equal(typeof definition.parseStreamChunks, 'function');
    assert.ok(definition.cardClass, 'dashboard card identity is required');
  }
});

test('error bodies follow the protocol of their route', () => {
  assert.deepEqual(protocol.errorBodyForRoute('/v1/messages', 'bad'), {
    type: 'error',
    error: { type: 'invalid_request_error', message: 'bad' },
  });
  assert.deepEqual(protocol.errorBodyForRoute('/v1/responses', 'bad'), {
    error: { message: 'bad', type: 'invalid_request_error', code: null },
  });
  assert.deepEqual(protocol.errorBodyForRoute('/v1/chat/completions', 'bad'), {
    error: { message: 'bad', type: 'invalid_request_error', code: null },
  });
  assert.deepEqual(protocol.errorBodyForRoute('/other', 'bad'), { error: 'bad' });
});

test('lookup, named route groups and short labels agree with the registry', () => {
  assert.equal(protocol.getRoute('/v1/messages').label, 'Anthropic Messages');
  assert.equal(protocol.getRoute('/nope'), null);
  assert.deepEqual(protocol.routesInGroup('anthropic'), ['/v1/messages']);
  assert.deepEqual(protocol.routesInGroup('openai'), ['/v1/responses', '/v1/chat/completions']);
  assert.deepEqual(protocol.routesInGroup('all'), protocol.ROUTES.map(route => route.route));
  assert.throws(() => protocol.routesInGroup('unknown'), /unknown route group/);
  assert.equal(protocol.shortLabel('/v1/chat/completions'), 'Chat');
  assert.equal(protocol.shortLabel('/v1/unknown'), '/v1/unknown');
});
