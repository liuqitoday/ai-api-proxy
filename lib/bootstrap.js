// Bootstrap for the single-process server: build the app, listen, announce, and
// shut down gracefully.
//
// Every entry point (server.js and the compatibility launchers) uses this
// module, so process lifecycle exists once rather than once per entry.
const { createApp } = require('./app');

/**
 * @param {Object} options
 * @param {string} options.title - printed in the startup banner
 * @param {Object} options.config - already-normalized config
 * @param {Function} [options.create] - build the app (defaults to createApp)
 * @param {Function} [options.announce] - (context) => void, custom banner
 * @returns {{ app, config }}
 */
function startServer({ title, config, create = createApp, announce }) {
  const app = create(config);

  app.server.on('error', err => {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${config.port} is already in use.`);
    } else {
      console.error('Server error:', err.message);
    }
    process.exit(1);
  });

  app.server.listen(config.port, config.host, () => {
    if (announce) announce(app);
    else announceDefault(title, app);
  });

  let shuttingDown = false;
  async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('\nShutting down...');
    await app.close();
    process.exit(0);
  }
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);

  return { app, config };
}

// Compact banner for the compatibility entry points: name, target and the
// routes it serves. The full product uses announceDefault.
function announceRoutes(name, { routes, getConfig }) {
  const config = getConfig();
  console.log(`${name} listening on http://${config.host}:${config.port} -> ${config.apiBase}`);
  for (const definition of routes) console.log(`  - POST ${definition.route}`);
}

function announceDefault(title, { routes, getConfig }) {
  const config = getConfig();
  const INNER = 54;
  const row = text => `║${text.padEnd(INNER)}║`;
  const rule = (left, right) => `${left}${'═'.repeat(INNER)}${right}`;

  console.log('');
  console.log(rule('╔', '╗'));
  console.log(row(`           ${title}`));
  console.log(rule('╠', '╣'));
  console.log(row(`  Dashboard : http://${config.host}:${config.port}`));
  console.log(row(`  Upstream  : ${config.apiBase || 'not set'}`));
  console.log(rule('╠', '╣'));
  for (const definition of routes) {
    console.log(row(`  POST ${definition.route}`));
  }
  console.log(rule('╚', '╝'));
  console.log('');
}

module.exports = { startServer, announceDefault, announceRoutes };
