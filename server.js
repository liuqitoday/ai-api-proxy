// AI API Proxy — unified entry point.
// Serves all proxy routes, the Web Dashboard and WebSocket real-time updates.
const { loadConfig } = require('./lib/config');
const { startServer } = require('./lib/bootstrap');

startServer({ title: 'AI API Proxy — Dashboard Ready', config: loadConfig() });
