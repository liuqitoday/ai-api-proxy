// Header policy for forwarding, masking and replay. This is the only place that
// decides which headers cross the proxy boundary.
const MASKED_HEADER_VALUE = '[redacted]';

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

// A proxy must not forward hop-by-hop headers, and must not forward the
// encodings/content length of the upstream body: the body is re-streamed.
const RESPONSE_HEADER_EXCLUSIONS = new Set([
  ...HOP_BY_HOP_HEADERS,
  'content-encoding',
  'content-length',
]);

function shouldForwardResponseHeader(name) {
  return !RESPONSE_HEADER_EXCLUSIONS.has(String(name).toLowerCase());
}

function trimTrailingSlash(value) {
  return String(value || '').replace(/\/+$/, '');
}

/**
 * Headers sent to the upstream for a client request.
 *
 * Client headers are forwarded as-is except for the proxy's own credential and
 * hop-by-hop headers; the configured API key fills in only when the client sent
 * no Authorization of its own.
 */
function buildUpstreamHeaders(clientHeaders, config = {}) {
  const apiBase = trimTrailingSlash(config.apiBase || 'https://api.openai.com');
  const headers = {
    ...clientHeaders,
    host: new URL(apiBase).host,
  };

  delete headers['content-length'];
  delete headers['x-proxy-token'];
  for (const name of HOP_BY_HOP_HEADERS) delete headers[name];

  if (!headers.authorization && config.apiKey) {
    headers.authorization = `Bearer ${config.apiKey}`;
  }
  if (!headers['openai-organization'] && config.organization) {
    headers['openai-organization'] = config.organization;
  }
  if (!headers['openai-project'] && config.project) {
    headers['openai-project'] = config.project;
  }
  if (!headers['content-type']) {
    headers['content-type'] = 'application/json';
  }

  return headers;
}

/**
 * Rebuild the headers of a replayed request from the headers recorded for the
 * original exchange. Credentials are stored masked, so they are dropped and
 * re-injected from the current config by buildUpstreamHeaders.
 */
function buildReplayHeaders(record, config) {
  const headers = {};
  for (const [name, value] of Object.entries((record && record.requestHeaders) || {})) {
    if (value === MASKED_HEADER_VALUE) continue;
    headers[name] = value;
  }
  return buildUpstreamHeaders(headers, config);
}

// Header values are masked for storage. The name is matched, not the value, so
// any new credential header is masked without touching this list.
function maskAuthHeaders(headers = {}) {
  const masked = {};
  for (const [name, value] of Object.entries(headers)) {
    masked[name] = /(authorization|api[-_]?key|token|secret|cookie)/i.test(name)
      ? MASKED_HEADER_VALUE
      : value;
  }
  return masked;
}

module.exports = {
  MASKED_HEADER_VALUE,
  HOP_BY_HOP_HEADERS,
  shouldForwardResponseHeader,
  trimTrailingSlash,
  buildUpstreamHeaders,
  buildReplayHeaders,
  maskAuthHeaders,
};
