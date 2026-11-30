// The upstream exchange: one request in, one captured result out. Everything
// about timeouts, client-disconnect propagation, capture bounds and protocol
// assembly lives here, so both the live proxy path and replay share it.
const { getRoute } = require('../protocol');
const { extractTokenUsage } = require('../protocol/sse');
const { createCapture, assembleResponseBody } = require('./bodies');
const { SCHEMA } = require('../config');

const DEFAULT_TIMEOUT_MS = SCHEMA.timeoutMs.default;

/**
 * @typedef {Object} UpstreamResult
 * @property {number} status
 * @property {Headers} headers
 * @property {boolean} isStream
 * @property {string} raw - bounded upstream text as received
 * @property {*} responseBody - assembled JSON, raw text, or capture marker
 * @property {boolean} truncated
 * @property {number} totalBytes - bytes received from the upstream
 * @property {Object|null} tokenUsage
 * @property {number} latencyMs
 */

/**
 * Send one POST to the upstream and consume the response completely.
 *
 * The response is always read to the end. Streaming bodies are captured up to
 * maxCaptureBytes, handed to onChunk as they arrive (awaiting it applies
 * backpressure), and assembled afterwards by the route's protocol assembler.
 *
 * @param {Object} options
 * @param {string} options.url - absolute upstream URL
 * @param {Object} options.headers
 * @param {*} options.body - JSON-serializable request body
 * @param {string} options.route - route path, selects the stream assembler
 * @param {number} [options.timeoutMs]
 * @param {number} [options.maxCaptureBytes]
 * @param {AbortSignal} [options.signal] - external abort (e.g. client disconnect)
 * @param {Function} [options.onResponse] - (response, isStream) => void
 * @param {Function} [options.onChunk] - async (Uint8Array) => void
 * @returns {Promise<UpstreamResult>}
 */
async function request({
  url,
  headers,
  body,
  route,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxCaptureBytes,
  signal,
  onResponse,
  onChunk,
}) {
  const startTime = Date.now();
  const controller = new AbortController();
  let timedOut = false;
  const timeoutHandle = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const forwardAbort = () => controller.abort(signal.reason);
  if (signal) {
    if (signal.aborted) forwardAbort();
    else signal.addEventListener('abort', forwardAbort, { once: true });
  }

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const isStream = (response.headers.get('content-type') || '').includes('text/event-stream');
    if (onResponse) onResponse(response, isStream);

    const capture = createCapture(maxCaptureBytes);
    const reader = response.body && response.body.getReader();
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      capture.append(value);
      if (onChunk) await onChunk(value);
    }

    const routeDefinition = getRoute(route);
    const raw = capture.toString();
    const responseBody = assembleResponseBody({
      raw,
      isStream,
      assembler: routeDefinition ? routeDefinition.assembleStream : null,
      truncated: capture.truncated,
      totalBytes: capture.totalBytes,
    });

    return {
      status: response.status,
      headers: response.headers,
      isStream,
      // The bounded upstream text as received. Only the raw log profile uses it.
      raw,
      responseBody,
      truncated: capture.truncated,
      totalBytes: capture.totalBytes,
      tokenUsage: extractTokenUsage(responseBody),
      latencyMs: Date.now() - startTime,
    };
  } catch (err) {
    if (timedOut) {
      const timeoutError = new Error(`upstream request timed out after ${timeoutMs}ms`);
      timeoutError.timedOut = true;
      throw timeoutError;
    }
    throw err;
  } finally {
    clearTimeout(timeoutHandle);
    if (signal) signal.removeEventListener('abort', forwardAbort);
  }
}

module.exports = { request };
