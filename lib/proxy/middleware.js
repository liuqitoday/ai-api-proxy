// Express adapter for the proxy pipeline. This module owns HTTP concerns only
// (status/headers, backpressure, live chunk broadcasting, error mapping); the
// exchange itself is proxy/upstream and the record lifecycle is proxy/records.
const { getRoute } = require('../protocol');
const { DEFAULT_MAX_CAPTURE_BYTES } = require('./bodies');
const { shouldForwardResponseHeader, trimTrailingSlash, buildUpstreamHeaders, maskAuthHeaders } = require('./headers');
const { request: upstreamRequest } = require('./upstream');
const records = require('./records');

/**
 * Write to the client and wait for drain instead of buffering unboundedly in
 * memory when the client is slower than the upstream.
 */
async function writeResponseChunk(res, value) {
  if (res.write(Buffer.from(value))) return;
  await new Promise((resolve, reject) => {
    const onDrain = () => {
      cleanup();
      resolve();
    };
    const onClose = () => {
      cleanup();
      reject(new Error('client disconnected'));
    };
    const cleanup = () => {
      res.off('drain', onDrain);
      res.off('close', onClose);
    };
    res.once('drain', onDrain);
    res.once('close', onClose);
  });
}

/**
 * @param {Object} options
 * @param {Object} options.routeConfig - registry entry
 * @param {Function} options.getConfig - () => current config
 * @param {Object} options.store
 * @param {Function} [options.broadcast] - (type, data) => void
 * @param {Function} [options.log] - (message, data) => void
 * @param {boolean} [options.logRaw] - log raw upstream bytes instead of the
 *   assembled body (the legacy raw entry point's log format)
 * @returns Express middleware
 */
function createProxyMiddleware({ routeConfig, getConfig, store, broadcast, log, logRaw = false }) {
  const { route, label, parseStreamChunks } = routeConfig;

  return async function proxyMiddleware(req, res) {
    const startTime = Date.now();
    const config = getConfig();
    const maxCaptureBytes = config.maxCaptureBytes || DEFAULT_MAX_CAPTURE_BYTES;

    log(`>>> [${label}] Request Body`, req.body);

    const apiBase = trimTrailingSlash(config.apiBase || 'https://api.openai.com');
    const queryIndex = req.originalUrl.indexOf('?');
    const query = queryIndex >= 0 ? req.originalUrl.slice(queryIndex) : '';
    const upstreamUrl = `${apiBase}${route}${query}`;
    const headers = buildUpstreamHeaders(req.headers, config);

    const started = records.start(store, {
      route,
      requestBody: req.body,
      requestHeaders: maskAuthHeaders(headers),
      timestamp: startTime,
    });
    const requestId = started.id;

    // Client disconnect: stop pulling data nobody will read.
    const clientAbort = new AbortController();
    const handleClientClose = () => {
      if (!res.writableEnded) clientAbort.abort(new Error('client disconnected'));
    };
    res.once('close', handleClientClose);

    let isStream = false;
    const decoder = new TextDecoder();
    let streamBuffer = '';
    const pendingChunks = [];

    function flushStreamChunks() {
      if (pendingChunks.length === 0 || !broadcast) return;
      broadcast('stream-chunk', {
        id: requestId,
        route,
        label,
        chunks: pendingChunks.splice(0, pendingChunks.length),
      });
    }

    try {
      const result = await upstreamRequest({
        url: upstreamUrl,
        headers,
        body: req.body,
        route,
        timeoutMs: config.timeoutMs || 300000,
        maxCaptureBytes,
        signal: clientAbort.signal,
        onResponse: (response, stream) => {
          isStream = stream;
          res.status(response.status);
          response.headers.forEach((value, key) => {
            if (shouldForwardResponseHeader(key)) res.setHeader(key, value);
          });
        },
        onChunk: async value => {
          await writeResponseChunk(res, value);

          if (!broadcast || !parseStreamChunks || !isStream) return;
          streamBuffer += decoder.decode(value, { stream: true });
          if (Buffer.byteLength(streamBuffer, 'utf8') > maxCaptureBytes) streamBuffer = '';
          const lines = streamBuffer.split('\n');
          // Keep the last (potentially incomplete) line in the buffer.
          streamBuffer = lines.pop() || '';
          for (const line of lines) {
            if (line.trim() === '') continue;
            for (const parsed of parseStreamChunks(line + '\n')) {
              pendingChunks.push(parsed);
            }
          }
          flushStreamChunks();
        },
      });

      res.end();

      const record = records.completeWithResult(store, requestId, {
        requestBody: req.body,
        result,
      });

      const kind = result.isStream ? 'stream assembled' : 'response';
      const logged = logRaw ? result.raw : result.responseBody;
      log(`<<< [${label}] Response (${kind}, status ${result.status})`, logged);
      if (broadcast && record) broadcast('request-detail', record);
    } catch (err) {
      log(`!!! [${label}] Error: ${err.message}`);
      const record = records.completeWithFailure(store, requestId, {
        latencyMs: Date.now() - startTime,
        error: err.message,
      });
      if (broadcast && record) broadcast('request-detail', record);

      if (res.headersSent) {
        res.end();
        return;
      }
      res.status(502).json({ error: 'upstream request failed', details: err.message });
    } finally {
      res.off('close', handleClientClose);
    }
  };
}

module.exports = { createProxyMiddleware };
