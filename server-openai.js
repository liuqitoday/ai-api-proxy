// Compatibility entry point: OpenAI Responses + Chat Completions.
//
// A configuration of the unified application (see PROFILES in lib/app.js), not
// a second proxy implementation. Keeps `npm run start:openai` working.
const { loadConfig } = require('./lib/config');
const { createApp, PROFILES } = require('./lib/app');
const { startServer, announceRoutes } = require('./lib/bootstrap');

const config = loadConfig();
startServer({
  config,
  create: cfg => createApp(cfg, { profile: PROFILES.openai }),
  announce: app => announceRoutes('OpenAI proxy', app),
});
