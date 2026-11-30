// Replay: re-send a stored request to the upstream and record the result exactly
// like a live exchange would. Both the live proxy path and this use case share
// proxy/upstream, proxy/records and proxy/headers.
const { trimTrailingSlash, buildUpstreamHeaders, buildReplayHeaders, maskAuthHeaders } = require('./headers');
const { getRoute } = require('../protocol');
const { request: upstreamRequest } = require('./upstream');
const records = require('./records');

/**
 * Execute a replay and store its record.
 *
 * @param {Object} options
 * @param {Object} options.store
 * @param {Object} options.config - current runtime config
 * @param {Object} options.requestBody - body to send
 * @param {string} options.route - route path
 * @param {Object|null} [options.source] - original record, when headers are reused
 * @returns {Promise<Object>} the created record
 * @throws {Error} upstream transport failures
 */
async function run({ store, config, requestBody, route, source }) {
  const routeDefinition = getRoute(route);
  if (!routeDefinition) throw new Error(`unknown route: ${route}`);

  const startTime = Date.now();
  const apiBase = trimTrailingSlash(config.apiBase || 'https://api.openai.com');
  const headers = source
    ? buildReplayHeaders(source, config)
    : buildUpstreamHeaders({ 'content-type': 'application/json' }, config);
  // The record keeps the headers the original request was forwarded with, so a
  // replay reproduces the same request rather than the credentials used now.
  const recordedHeaders = source && source.requestHeaders
    ? source.requestHeaders
    : maskAuthHeaders(headers);

  try {
    const result = await upstreamRequest({
      url: `${apiBase}${route}`,
      headers,
      body: requestBody,
      route,
      timeoutMs: config.timeoutMs || 300000,
      maxCaptureBytes: config.maxCaptureBytes,
    });

    return records.recordReplay(store, {
      route,
      requestBody,
      requestHeaders: recordedHeaders,
      result,
      timestamp: startTime,
    });
  } catch (err) {
    // A failed replay is still an observed exchange: store it like any other
    // failure and let the caller decide how to answer the HTTP request.
    const record = records.recordRejected(store, {
      route,
      requestHeaders: recordedHeaders,
      status: 502,
      error: err.message,
      timestamp: startTime,
      latencyMs: Date.now() - startTime,
    });
    const failure = new Error(err.message);
    failure.record = record;
    throw failure;
  }
}

module.exports = { run };
