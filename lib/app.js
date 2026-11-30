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
const { allRoutes } = require('./protocol');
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
const DASHBOARD_PATH = path.join(DASHBOARD_DIR, 'dashboard.html');

/**
 * Build the application.
 *
 * @param {Object} initialConfig - normalized config object
 * @param {Object} [options]
 * @param {Function} [options.saveConfig] - persistence for config updates
 * @returns {{ app, server, store, wss, routes, getConfig, close }}
 */
function createApp(initialConfig, { saveConfig = persistConfig } = {}) {
  if (!initialConfig || typeof initialConfig !== 'object') {
    throw new Error('createApp requires a config object');
  }
  assertBindableConfig(initialConfig);
  let config = initialConfig;

  const store = createStore(config.ringBufferSize || 500);
  const logger = createFileLogger(() => config);
  const app = express();
  app.disable('x-powered-by');
  app.use((req, _res, next) => {
    req.receivedAt = Date.now();
    next();
  });
  app.use(applySecurityHeaders);

  const server = http.createServer(app);
  const hub = createHub(server);
  const broadcast = hub.broadcast;

  // Proxy credentials are checked before the body parser, so unauthenticated
  // callers can never make the proxy buffer a request body.
  const routeDefinitions = allRoutes();
  const requireProxyAccess = createProxyAccessGuard(() => config);
  for (const definition of routeDefinitions) {
    app.post(definition.route, requireProxyAccess);
  }

  app.use('/__api', requireLocalManagement);
  app.use(express.json({ limit: config.bodyLimit || '10mb' }));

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
    res.sendFile(DASHBOARD_PATH);
  });
  app.use('/assets', requireLocalManagement, express.static(DASHBOARD_DIR, { index: false }));

  for (const definition of routeDefinitions) {
    app.post(definition.route, createProxyMiddleware({
      routeConfig: definition,
      getConfig: () => config,
      store,
      broadcast,
      log: logger.log,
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
    await hub.close();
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
    wss: hub.wss,
    routes: routeDefinitions,
    getConfig: () => config,
    close,
  };
}

module.exports = { createApp };
