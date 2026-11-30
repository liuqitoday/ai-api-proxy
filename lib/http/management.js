// Management API (/__api/*): config, records, stats and replay. Every handler
// here is a thin adapter over a domain module; none of them owns business
// state of its own.
const express = require('express');
const { maskApiKey, editableSchema, RESTART_KEYS } = require('../config');
const { toSummary, toDetail, parseLimit } = require('./serializers');
const replay = require('../proxy/replay');
const { getRoute, clientCatalog } = require('../protocol');

/**
 * @param {Object} options
 * @param {Function} options.getConfig - () => current config
 * @param {Function} options.setConfig - (nextConfig) => void, called after persist
 * @param {Function} options.saveConfig - (partial) => nextConfig, persists
 * @param {Object} options.store
 * @param {Function} options.broadcast
 * @param {Function} options.log
 * @returns Express router
 */
function createManagementRouter({ getConfig, setConfig, saveConfig, store, broadcast, log }) {
  const router = express.Router();

  // --- Config ---
  // The response is the masked configuration plus the schema the dashboard needs
  // to render the form: one source of truth for defaults, bounds and restart
  // requirements.
  function publicConfig() {
    return {
      ...maskApiKey(getConfig()),
      schema: editableSchema(),
      restartFields: RESTART_KEYS,
    };
  }

  router.get('/config', (_req, res) => {
    res.json(publicConfig());
  });

  // Route identity is owned by the protocol registry; the dashboard renders its
  // chips and card colours from this catalog instead of hard-coding paths.
  router.get('/routes', (_req, res) => {
    res.json(clientCatalog());
  });

  router.put('/config', (req, res) => {
    try {
      const changes = { ...req.body };
      // Empty secret fields mean "keep the current secret"; explicit clear flags
      // are the only way to remove one.
      const clearApiKey = changes.clearApiKey === true;
      const clearProxyAccessToken = changes.clearProxyAccessToken === true;
      delete changes.clearApiKey;
      delete changes.clearProxyAccessToken;
      if (clearApiKey) changes.apiKey = '';
      else if (changes.apiKey === '') delete changes.apiKey;
      if (clearProxyAccessToken) changes.proxyAccessToken = '';
      else if (changes.proxyAccessToken === '') delete changes.proxyAccessToken;

      const updated = saveConfig(changes);
      if (!updated) throw new Error('config persistence returned no configuration');
      setConfig(updated);
      const view = publicConfig();
      broadcast('config-updated', { config: view });
      res.json({ ok: true, config: view });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // --- Request history ---
  router.get('/requests', (req, res) => {
    res.json(store.getLatest(parseLimit(req.query.limit)).map(toSummary));
  });

  router.get('/requests/:id', (req, res) => {
    const record = store.getById(req.params.id);
    if (!record) return res.status(404).json({ error: 'not found' });
    res.json(toDetail(record));
  });

  router.delete('/requests', (_req, res) => {
    store.clear();
    broadcast('requests-cleared', {});
    res.json({ ok: true });
  });

  // --- Stats ---
  router.get('/stats', (_req, res) => {
    res.json(store.getStats());
  });

  // --- Replay ---
  router.post('/replay', async (req, res) => {
    let { requestBody, route } = req.body;
    let source = null;
    const editedBody = requestBody && typeof requestBody === 'object' && !Array.isArray(requestBody);

    if (req.body.requestId) {
      source = store.getById(req.body.requestId);
      if (!source) return res.status(404).json({ error: 'source request not found' });
      if (source.requestBodyTruncated && !editedBody) {
        return res.status(409).json({ error: 'source request body was truncated and cannot be replayed' });
      }
      if (!editedBody) requestBody = source.requestBody;
      route = source.route;
    }

    if (!requestBody || typeof requestBody !== 'object' || Array.isArray(requestBody) || !route) {
      return res.status(400).json({ error: 'requestBody object and route are required' });
    }

    const routeDefinition = getRoute(route);
    if (!routeDefinition) return res.status(400).json({ error: 'unknown route: ' + route });

    try {
      const record = await replay.run({ store, config: getConfig(), requestBody, route, source });
      log(`<<< [Replay ${routeDefinition.label}] Response (status ${record.responseStatus})`);
      broadcast('request-detail', record);
      res.json({
        id: record.id,
        responseStatus: record.responseStatus,
        responseBody: record.responseBody,
        tokenUsage: record.tokenUsage,
        latencyMs: record.latencyMs,
        isStream: record.isStream,
      });
    } catch (err) {
      log(`!!! [Replay ${routeDefinition.label}] Error: ${err.message}`);
      if (err.record) broadcast('request-detail', err.record);
      res.status(502).json({ error: 'upstream request failed', details: err.message });
    }
  });

  return router;
}

module.exports = { createManagementRouter };
