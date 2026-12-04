const test = require('node:test');
const assert = require('node:assert/strict');
const records = require('../lib/proxy/records');
const { createStore } = require('../lib/store');

const REQUEST = { model: 'claude-sonnet-4-6', messages: [{ role: 'user', content: 'hi' }] };
const HEADERS = { host: 'upstream.example', authorization: '[redacted]' };

const RESULT = {
  status: 200,
  responseBody: { id: 'msg_1', content: [{ type: 'text', text: 'hello' }], usage: { input_tokens: 10, output_tokens: 2 } },
  truncated: false,
  latencyMs: 12,
  isStream: false,
  tokenUsage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 },
};

const SHAPE = {
  pending: [
    'timestamp', 'method', 'route', 'requestBody', 'requestBodyTruncated', 'responseStatus',
    'responseBody', 'latencyMs', 'tokenUsage', 'costUsd', 'requestPreview', 'responsePreview',
    'model', 'error', 'isStream', 'requestHeaders', 'id',
  ],
  rejected: [
    'timestamp', 'method', 'route', 'requestBody', 'requestBodyTruncated', 'responseStatus',
    'responseBody', 'latencyMs', 'tokenUsage', 'costUsd', 'requestPreview', 'responsePreview',
    'model', 'error', 'isStream', 'requestHeaders', 'id',
  ],
  completed: [
    'timestamp', 'method', 'route', 'requestBody', 'requestBodyTruncated', 'responseStatus',
    'responseBody', 'responseBodyTruncated', 'latencyMs', 'tokenUsage', 'costUsd',
    'requestPreview', 'responsePreview', 'model', 'error', 'isStream', 'requestHeaders', 'id',
  ],
  replay: [
    'timestamp', 'method', 'route', 'requestBody', 'requestBodyTruncated', 'responseStatus',
    'responseBody', 'responseBodyTruncated', 'latencyMs', 'tokenUsage', 'costUsd',
    'requestPreview', 'responsePreview', 'model', 'error', 'isStream', 'replayed',
    'requestHeaders', 'id',
  ],
  failedReplay: [
    'timestamp', 'method', 'route', 'requestBody', 'requestBodyTruncated', 'responseStatus',
    'responseBody', 'latencyMs', 'tokenUsage', 'costUsd', 'requestPreview', 'responsePreview',
    'model', 'error', 'isStream', 'replayed', 'requestHeaders', 'id',
  ],
};

function keysOf(record) {
  return Object.keys(record).sort();
}

test('a pending record carries exactly the documented field set', () => {
  const store = createStore(10);
  const id = records.start(store, { route: '/v1/messages', requestBody: REQUEST, requestHeaders: HEADERS });
  const record = store.getById(id);

  assert.deepEqual(keysOf(record), [...SHAPE.pending].sort());
  assert.equal(record.responseStatus, null);
  assert.equal(record.responseBody, null);
  assert.equal('responseBodyTruncated' in record, false, 'no response exists yet');
  assert.equal('replayed' in record, false);
  assert.equal(record.requestPreview, 'hi');
  assert.equal(record.model, 'claude-sonnet-4-6');
});

test('completing a record adds the response fields and nothing else', () => {
  const store = createStore(10);
  const id = records.start(store, { route: '/v1/messages', requestBody: REQUEST, requestHeaders: HEADERS });
  records.completeWithResult(store, id, { requestBody: REQUEST, result: RESULT });
  const record = store.getById(id);

  assert.deepEqual(keysOf(record), [...SHAPE.completed].sort());
  assert.equal(record.responseStatus, 200);
  assert.equal(record.responseBodyTruncated, false);
  assert.equal(record.responsePreview, 'hello');
  assert.equal(record.costUsd, 0.00006);
  assert.equal('replayed' in record, false, 'a live request is not a replay');
});

test('a transport failure keeps the pending field set', () => {
  const store = createStore(10);
  const id = records.start(store, { route: '/v1/messages', requestBody: REQUEST, requestHeaders: HEADERS });
  records.completeWithFailure(store, id, { latencyMs: 7, error: 'boom' });
  const record = store.getById(id);

  assert.deepEqual(keysOf(record), [...SHAPE.pending].sort());
  assert.equal(record.responseStatus, 502);
  assert.equal(record.error, 'boom');
  assert.equal(record.latencyMs, 7);
  assert.equal('responseBodyTruncated' in record, false);
});

test('a rejected request has no body and no response fields', () => {
  const store = createStore(10);
  const record = records.recordRejected(store, {
    route: '/v1/messages',
    requestHeaders: HEADERS,
    status: 400,
    error: 'request body is not valid JSON',
    latencyMs: 1,
  });

  assert.deepEqual(keysOf(record), [...SHAPE.rejected].sort());
  assert.equal(record.requestBody, null);
  assert.equal(record.responseBody, null);
  assert.equal(record.requestPreview, '');
  assert.equal(record.responsePreview, '');
  assert.equal('responseBodyTruncated' in record, false);
});

test('a replay records the full exchange in one write', () => {
  const store = createStore(10);
  const record = records.recordReplay(store, {
    route: '/v1/messages',
    requestBody: REQUEST,
    requestHeaders: HEADERS,
    result: RESULT,
    timestamp: 1,
  });

  assert.deepEqual(keysOf(record), [...SHAPE.replay].sort());
  assert.equal(record.replayed, true);
  assert.equal(record.responseBodyTruncated, false);
  assert.equal(record.costUsd, 0.00006);
  assert.equal(store.getStats().successfulRequests, 1);
});

test('a failed replay keeps the request but no response fields', () => {
  const store = createStore(10);
  const record = records.recordFailedReplay(store, {
    route: '/v1/messages',
    requestBody: REQUEST,
    requestHeaders: HEADERS,
    error: 'fetch failed',
    latencyMs: 3,
  });

  assert.deepEqual(keysOf(record), [...SHAPE.failedReplay].sort());
  assert.equal(record.replayed, true);
  assert.equal(record.responseStatus, 502);
  assert.equal(record.requestPreview, 'hi');
  assert.equal(record.model, 'claude-sonnet-4-6');
  assert.equal('responseBodyTruncated' in record, false);
  assert.equal(store.getStats().errorRequests, 1);
});

test('every transition honours the configured capture bound', () => {
  const big = { model: 'gpt-4o-mini', input: 'z'.repeat(4096) };
  const store = createStore(10);

  const pendingId = records.start(store, {
    route: '/v1/responses',
    requestBody: big,
    requestHeaders: HEADERS,
    maxCaptureBytes: 512,
  });
  assert.equal(store.getById(pendingId).requestBodyTruncated, true);

  const replay = records.recordReplay(store, {
    route: '/v1/responses',
    requestBody: big,
    requestHeaders: HEADERS,
    result: RESULT,
    maxCaptureBytes: 512,
  });
  assert.equal(replay.requestBodyTruncated, true);

  const failed = records.recordFailedReplay(store, {
    route: '/v1/responses',
    requestBody: big,
    requestHeaders: HEADERS,
    error: 'fetch failed',
    maxCaptureBytes: 512,
  });
  assert.equal(failed.requestBodyTruncated, true);
  assert.equal(failed.requestBody._truncated, true);
});
