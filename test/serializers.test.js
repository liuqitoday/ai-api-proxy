const test = require('node:test');
const assert = require('node:assert/strict');
const { toSummary, toDetail, parseLimit, SUMMARY_FIELDS } = require('../lib/http/serializers');

function fullRecord(overrides = {}) {
  return {
    id: 'rec_1',
    timestamp: 1,
    method: 'POST',
    route: '/v1/messages',
    model: 'claude-sonnet-4-6',
    responseStatus: 200,
    latencyMs: 12,
    tokenUsage: { input_tokens: 1, output_tokens: 2, total_tokens: 3 },
    costUsd: 0.01,
    requestPreview: 'hello',
    responsePreview: 'hi',
    isStream: false,
    error: null,
    replayed: false,
    requestBodyTruncated: false,
    responseBodyTruncated: false,
    requestBody: { model: 'claude-sonnet-4-6' },
    responseBody: { content: [] },
    requestHeaders: { host: 'upstream' },
    ...overrides,
  };
}

test('the summary carries exactly the card fields and never the bodies', () => {
  const record = fullRecord();
  const summary = toSummary(record);
  assert.deepEqual(Object.keys(summary).sort(), [...SUMMARY_FIELDS, '_hasDetail'].sort());
  assert.equal('requestBody' in summary, false);
  assert.equal('requestHeaders' in summary, false);
});

test('projections never mutate the stored record', () => {
  const record = fullRecord({ requestBody: { blob: 'x'.repeat(200 * 1024) } });
  const before = JSON.stringify(record);
  toSummary(record);
  toDetail(record);
  assert.equal(JSON.stringify(record), before);
  assert.equal(record.requestBody.blob.length, 200 * 1024);
});

test('the detail keeps small bodies and adds headers', () => {
  const detail = toDetail(fullRecord());
  assert.deepEqual(detail.requestBody, { model: 'claude-sonnet-4-6' });
  assert.deepEqual(detail.responseBody, { content: [] });
  assert.deepEqual(detail.requestHeaders, { host: 'upstream' });
  assert.equal(detail.requestBodyDetailTruncated, undefined);
});

test('an oversized detail body is replaced by a bounded preview', () => {
  const detail = toDetail(fullRecord({ requestBody: 'y'.repeat(200 * 1024) }), { maxBodyBytes: 1024 });
  assert.equal('requestBody' in detail, false);
  assert.equal(detail.requestBodyDetailTruncated, true);
  assert.equal(detail.requestBodyPreview.length, 1024 + 3);
  assert.match(detail.requestBodyPreview, /\.\.\.$/);
});

test('a stored truncation marker is projected as its preview', () => {
  const record = fullRecord({
    requestBodyTruncated: true,
    requestBody: { _truncated: true, _originalSizeBytes: 999, preview: 'abc...' },
  });
  const detail = toDetail(record);
  assert.equal('requestBody' in detail, false);
  assert.equal(detail.requestBodyPreview, 'abc...');
  assert.equal(detail.requestBodyDetailTruncated, undefined, 'capture truncation uses the capture flag, not the detail flag');
  assert.equal(detail.requestBodyTruncated, true);
  assert.equal(record.requestBody._truncated, true, 'the marker stays in the store');
});

test('an unparsed stream is previewed from its raw bytes', () => {
  const record = fullRecord({
    responseBodyTruncated: true,
    responseBody: { _raw_stream: 'not sse', _truncated: true },
  });
  const detail = toDetail(record);
  assert.equal(detail.responseBodyPreview, 'not sse');
});

test('limit parsing accepts only a bounded range', () => {
  assert.equal(parseLimit(undefined), 100);
  assert.equal(parseLimit('25'), 25);
  assert.equal(parseLimit('0'), 1);
  assert.equal(parseLimit('99999'), 1000);
  assert.equal(parseLimit('abc'), 100);
});