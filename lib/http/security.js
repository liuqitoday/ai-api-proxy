// Local-access policy: everything the server accepts from the network must be
// checked here. The management API, the dashboard and the WebSocket are
// loopback-only; the proxy routes are loopback-only unless a proxy token is
// configured.
const crypto = require('crypto');
const { isLoopbackHost } = require('../config');

const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': [
    "default-src 'self'",
    "connect-src 'self' ws: wss:",
    "img-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self' 'unsafe-inline'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; '),
};

function isLocalRequest(req) {
  return LOOPBACK_ADDRESSES.has(req.socket && req.socket.remoteAddress);
}

// A request is considered local only when it arrived over loopback *and* its
// Host header names a loopback host: this blocks DNS-rebinding pages from
// reaching the dashboard through the browser.
function hasLoopbackHostHeader(req) {
  try {
    const hostname = new URL(`http://${req.headers.host}`).hostname.toLowerCase();
    return LOOPBACK_HOSTNAMES.has(hostname);
  } catch {
    return false;
  }
}

function isTrustedLocalRequest(req) {
  return isLocalRequest(req) && hasLoopbackHostHeader(req);
}

function isSameOriginWebSocket(req) {
  try {
    const origin = new URL(req.headers.origin || '');
    return ['http:', 'https:'].includes(origin.protocol) && origin.host === req.headers.host;
  } catch {
    return false;
  }
}

function safeTokenEqual(actual, expected) {
  const a = Buffer.from(String(actual || ''));
  const b = Buffer.from(String(expected || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function applySecurityHeaders(_req, res, next) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
  next();
}

function requireLocalManagement(req, res, next) {
  if (!isTrustedLocalRequest(req)) {
    return res.status(403).json({ error: 'management API is only available from localhost' });
  }
  next();
}

// Rejects remote callers that are not bound to a loopback listener and lack
// the configured proxy token. The check runs before the body parser so an
// unauthenticated request can never make the proxy buffer a body.
function createProxyAccessGuard(getConfig) {
  return function requireProxyAccess(req, res, next) {
    const config = getConfig();
    if (!config.proxyAccessToken || safeTokenEqual(req.get('x-proxy-token'), config.proxyAccessToken)) {
      return next();
    }
    return res.status(401).json({ error: 'invalid or missing x-proxy-token' });
  };
}

// The process must refuse to start when it is asked to bind remotely without
// the token that guards remote access.
function assertBindableConfig(config) {
  if (!isLoopbackHost(config.host) && (!config.allowRemoteAccess || !config.proxyAccessToken)) {
    throw new Error('Remote binding requires allowRemoteAccess=true and a non-empty proxyAccessToken');
  }
}

module.exports = {
  SECURITY_HEADERS,
  isLocalRequest,
  hasLoopbackHostHeader,
  isTrustedLocalRequest,
  isSameOriginWebSocket,
  safeTokenEqual,
  applySecurityHeaders,
  requireLocalManagement,
  createProxyAccessGuard,
  assertBindableConfig,
};
