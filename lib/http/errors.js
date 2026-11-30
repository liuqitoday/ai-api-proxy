// Error and rejection handling for the HTTP surface.
//
// Body-parse failures never reach a route handler, so without this middleware
// they would be invisible in the dashboard and answered with an HTML stack
// trace. Rejected requests are stored and pushed like any other exchange.
const express = require('express');
const { getRoute, errorBodyForRoute } = require('../protocol');
const { maskAuthHeaders } = require('../proxy/headers');
const records = require('../proxy/records');

/**
 * @param {Object} options
 * @param {Object} options.store
 * @param {Function} options.getConfig
 * @param {Function} options.broadcast
 * @param {Function} options.log
 */
function createErrorHandler({ store, getConfig, broadcast, log }) {
  return function handleError(err, req, res, _next) {
    const status = err.status || err.statusCode || 500;
    const routeDefinition = getRoute(req.path);
    const isBodyParseFailure = err.type === 'entity.parse.failed' || err.type === 'entity.too.large';

    if (!isBodyParseFailure) {
      console.error('Request error:', err.message);
      if (res.headersSent) return res.end();
      return res.status(status).json({ error: 'internal error' });
    }

    const config = getConfig();
    const details = err.type === 'entity.too.large'
      ? `request body exceeds the ${config.bodyLimit} limit`
      : `request body is not valid JSON: ${err.message}`;

    const record = records.recordRejected(store, {
      timestamp: req.receivedAt || Date.now(),
      method: req.method,
      route: routeDefinition ? routeDefinition.route : req.path,
      status,
      error: details,
      latencyMs: Math.max(0, Date.now() - (req.receivedAt || Date.now())),
      requestHeaders: maskAuthHeaders(req.headers),
    });

    log(`!!! [${routeDefinition ? routeDefinition.label : req.path}] Rejected: ${details}`);
    if (record) broadcast('request-detail', record);

    if (res.headersSent) return res.end();
    res.status(status).json(errorBodyForRoute(req.path, details));
  };
}

module.exports = { createErrorHandler };
