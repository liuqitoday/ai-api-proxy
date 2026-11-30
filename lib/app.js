// Application factory: the composition root for the HTTP surface.
//
// Responsibilities, in order: validate the runtime config, build the store, the
// request pipeline and the WebSocket hub, then mount the HTTP layers. Every
// piece of behaviour lives in its own module; this file only wires them.
const express = require('express');
const http = require('http');
const path = require('path');
const { PROJECT_ROOT, saveConfig: persistConfig } = require('./config');
const { createStore } = require('./store');
const { allRoutes, routesInGroup } = require('./protocol');
const { createProxyMiddleware } = require('./proxy/middleware');
const { createManagementRouter } = require('./http/management');
const { createErrorHandler } = require('./http/errors');
const { createHub } = require('./http/websocket');
const { createFileLogger } = require('./log');
const {
  applySecurityHeaders,
  requireLocalManagement,
  createProxyAccessGuard,
  assertBindableConfig,
} = require('./http/security');

const DASHBOARD_DIR = path.join(PROJECT_ROOT, 'public');
// Resolved relative to DASHBOARD_DIR: express' file sender rejects paths whose
// components start with a dot, which would break checkouts inside a hidden
// directory (e.g. a worktree under `.worktrees/`).
const DASHBOARD_FILE = 'dashboard.html';

// Capability profiles. Each documented entry point is a configuration of the
// same application, never a second implementation.
const PROFILES = Object.freeze({
  // The product: every route, dashboard, WebSocket, management API, records.
  full: Object.freeze({
    routes: routesInGroup('all'),
    dashboard: true,
    echoLog: false,
    rawResponseLog: false,
  }),
  // Compatibility launchers, kept only so the documented start:* commands work.
  // They differ from the product by capability, never by implementation.
  anthropic: Object.freeze({
    routes: routesInGroup('anthropic'),
    dashboard: false,
    echoLog: false,
    rawResponseLog: false,
  }),
  openai: Object.freeze({
    routes: routesInGroup('openai'),
    dashboard: false,
    echoLog: false,
    rawResponseLog: false,
  }),
  raw: Object.freeze({
    routes: routesInGroup('all'),
    dashboard: false,
    echoLog: true,
    rawResponseLog: true,
  }),
});

/**
 * Build the application.
 *
 * @param {Object} initialConfig - normalized config object
 * @param {Object} [options]
 * @param {Function} [options.saveConfig] - persistence for config updates
 * @param {Object} [options.profile] - capability profile (default: the full
 *   product). Compatibility entry points use a restricted profile instead of
 *   their own server implementation.
 * @returns {{ app, server, store, wss, routes, getConfig, close }}
 */
function createApp(initialConfig, { saveConfig = persistConfig, profile = PROFILES.full } = {}) {
  if (!initialConfig || typeof initialConfig !== 'object') {
    throw new Error('createApp requires a config object');
  }
  assertBindableConfig(initialConfig);
  let config = initialConfig;

  const store = createStore(config.ringBufferSize || 500);
  const logger = createFileLogger(() => config, { echo: profile.echoLog });
  const app = express();
  app.disable('x-powered-by');
  app.use((req, _res, next) => {
    req.receivedAt = Date.now();
    next();
  });
  app.use(applySecurityHeaders);

  const server = http.createServer(app);
  // The push hub is part of the dashboard capability; a proxy-only profile has
  // no WebSocket surface at all.
  const hub = profile.dashboard ? createHub(server) : null;
  // `null` (not a no-op function) lets the proxy skip dashboard-only work such
  // as parsing every SSE line for live chunks.
  const broadcast = hub ? hub.broadcast : null;

  // Proxy credentials are checked before the body parser, so unauthenticated
  // callers can never make the proxy buffer a request body.
  const routeDefinitions = profile.routes
    ? allRoutes().filter(definition => profile.routes.includes(definition.route))
    : allRoutes();
  const requireProxyAccess = createProxyAccessGuard(() => config);
  for (const definition of routeDefinitions) {
    app.post(definition.route, requireProxyAccess);
  }

  if (profile.dashboard) {
    app.use('/__api', requireLocalManagement);
  }
  app.use(express.json({ limit: config.bodyLimit || '10mb' }));

  if (profile.dashboard) {
    app.use('/__api', createManagementRouter({
      getConfig: () => config,
      setConfig: next => {
        config = next;
        if (config.ringBufferSize) store.resize(config.ringBufferSize);
      },
      saveConfig,
      store,
      broadcast,
      log: logger.log,
    }));

    app.get('/', requireLocalManagement, (_req, res) => {
      res.sendFile(DASHBOARD_FILE, { root: DASHBOARD_DIR });
    });
    app.use('/assets', requireLocalManagement, express.static(DASHBOARD_DIR, { index: false }));
  }

  for (const definition of routeDefinitions) {
    app.post(definition.route, createProxyMiddleware({
      routeConfig: definition,
      getConfig: () => config,
      store,
      broadcast,
      log: logger.log,
      logRaw: profile.rawResponseLog,
    }));
  }

  app.use(createErrorHandler({
    store,
    getConfig: () => config,
    broadcast,
    log: logger.log,
  }));

  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    if (hub) await hub.close();
    if (server.listening) {
      await new Promise(resolve => {
        server.close(() => resolve());
        if (server.closeAllConnections) server.closeAllConnections();
      });
    }
    await logger.flush();
  }

  return {
    app,
    server,
    store,
    wss: hub ? hub.wss : null,
    routes: routeDefinitions,
    getConfig: () => config,
    close,
  };
}

module.exports = { createApp, PROFILES };
