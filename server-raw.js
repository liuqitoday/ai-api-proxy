// Compatibility entry point: all routes, raw upstream logging.
//
// A configuration of the unified application (see PROFILES in lib/app.js). The
// only difference from the product entry point is the log profile: the raw
// upstream bytes are logged instead of the assembled body, matching the
// historical `npm run start:raw` output.
const { loadConfig } = require('./lib/config');
const { createApp, PROFILES } = require('./lib/app');
const { startServer, announceRoutes } = require('./lib/bootstrap');

const config = loadConfig();
startServer({
  config,
  create: cfg => createApp(cfg, { profile: PROFILES.raw }),
  announce: app => announceRoutes('Raw proxy', app),
});
