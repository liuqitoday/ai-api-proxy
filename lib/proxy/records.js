// Request records: the only way a record enters the store. One module owns the
// stored shape, every lifecycle transition, and the completion summary
// (preview/usage/cost). Logging and dashboard pushes happen at the call sites,
// after the transition they describe.
const { previewRequest, previewResponse } = require('../preview');
const { estimateCost } = require('../pricing');
const { truncateBody, DEFAULT_MAX_CAPTURE_BYTES } = require('./bodies');

// Everything a completed exchange needs to describe itself. Shared by the live
// proxy path and replay so both produce the same record fields.
function summarizeCompletion({ requestBody, responseBody, tokenUsage }) {
  return {
    requestPreview: previewRequest(requestBody),
    responsePreview: previewResponse(responseBody),
    tokenUsage,
    costUsd: estimateCost(requestBody && requestBody.model, tokenUsage),
  };
}

function modelOf(body) {
  return body && typeof body.model === 'string' ? body.model : null;
}

/**
 * Register a request that is about to be forwarded upstream. Returns the record
 * id that the completion functions use.
 */
function start(store, { route, requestBody, requestHeaders, timestamp = Date.now(), maxCaptureBytes }) {
  const storedRequest = truncateBody(requestBody, maxCaptureBytes);
  const model = modelOf(requestBody);

  const id = store.add({
    timestamp,
    method: 'POST',
    route,
    requestBody: storedRequest.value,
    requestBodyTruncated: storedRequest.truncated,
    responseStatus: null,
    responseBody: null,
    responseBodyTruncated: false,
    latencyMs: null,
    tokenUsage: null,
    costUsd: null,
    requestPreview: previewRequest(requestBody),
    responsePreview: '',
    model,
    error: null,
    isStream: false,
    requestHeaders,
  }).id;

  return id;
}

/** Complete a started record with the upstream result. */
function completeWithResult(store, id, { requestBody, result }) {
  const patch = {
    responseStatus: result.status,
    responseBody: result.responseBody,
    responseBodyTruncated: result.truncated,
    latencyMs: result.latencyMs,
    isStream: result.isStream,
    ...summarizeCompletion({ requestBody, responseBody: result.responseBody, tokenUsage: result.tokenUsage }),
  };
  return store.complete(id, patch);
}

/** Complete a started record with a transport failure. */
function completeWithFailure(store, id, { latencyMs, error }) {
  return store.complete(id, {
    responseStatus: 502,
    error,
    latencyMs,
    isStream: false,
  });
}

/**
 * Record a request that never reached the upstream (rejected body, unknown
 * route, replay failure). Such a record is terminal from the start.
 */
function recordRejected(store, { route, method = 'POST', requestHeaders, status, error, timestamp = Date.now(), latencyMs = 0 }) {
  return store.add({
    timestamp,
    method,
    route,
    requestBody: null,
    requestBodyTruncated: false,
    responseStatus: status,
    responseBody: null,
    responseBodyTruncated: false,
    latencyMs,
    tokenUsage: null,
    costUsd: null,
    requestPreview: '',
    responsePreview: '',
    model: null,
    error,
    isStream: false,
    requestHeaders,
  });
}

/**
 * Record a replay, which is a fully-formed exchange from the start: the request
 * and response are already known, so it is written once and aggregated once.
 */
function recordReplay(store, { route, requestBody, requestHeaders, result, timestamp, maxCaptureBytes }) {
  const storedRequest = truncateBody(requestBody, maxCaptureBytes);
  return store.add({
    timestamp,
    method: 'POST',
    route,
    requestBody: storedRequest.value,
    requestBodyTruncated: storedRequest.truncated,
    responseStatus: result.status,
    responseBody: result.responseBody,
    responseBodyTruncated: result.truncated,
    latencyMs: result.latencyMs,
    isStream: result.isStream,
    model: modelOf(requestBody),
    error: null,
    replayed: true,
    requestHeaders,
    ...summarizeCompletion({ requestBody, responseBody: result.responseBody, tokenUsage: result.tokenUsage }),
  });
}

/**
 * Record a replay whose upstream exchange failed. Unlike a request rejected
 * before forwarding, the body, model and headers are known and must stay
 * visible in the dashboard.
 */
function recordFailedReplay(store, { route, requestBody, requestHeaders, error, timestamp = Date.now(), latencyMs = 0, maxCaptureBytes }) {
  const storedRequest = truncateBody(requestBody, maxCaptureBytes);
  return store.add({
    timestamp,
    method: 'POST',
    route,
    requestBody: storedRequest.value,
    requestBodyTruncated: storedRequest.truncated,
    responseStatus: 502,
    responseBody: null,
    responseBodyTruncated: false,
    latencyMs,
    isStream: false,
    model: modelOf(requestBody),
    error,
    replayed: true,
    requestHeaders,
    requestPreview: previewRequest(requestBody),
    responsePreview: '',
    tokenUsage: null,
    costUsd: null,
  });
}

module.exports = {
  start,
  completeWithResult,
  completeWithFailure,
  recordRejected,
  recordReplay,
  recordFailedReplay,
};
