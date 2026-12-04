// Browser regression test for the dashboard.
//
// Drives a real headless Chrome/Chromium over the DevTools protocol using the
// `ws` package the project already depends on, so no new dependency and no
// browser download is introduced. The test asserts the behaviours the README
// documents for the dashboard: catalog-driven route chips, request cards,
// expand/detail, route and status filters, the schema-generated settings form
// with its restart warning, the stats charts, and a live WebSocket.
//
// When no browser is available (or it cannot start) the test skips with the
// reason instead of failing, because that is an environment limitation rather
// than a product regression. Set CHROME_PATH to prefer a specific binary, or
// DASHBOARD_E2E=off to skip the browser test entirely.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { WebSocket } = require('ws');
const { createApp } = require('../lib/app');

const CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean);

const LAUNCH_TIMEOUT_MS = 20000;
const TEST_TIMEOUT_MS = 60000;

function findBrowser() {
  return CANDIDATES.find(candidate => fs.existsSync(candidate)) || null;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function startUpstream() {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      let model = 'unknown';
      try { model = JSON.parse(body).model || model; } catch {}
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({
        id: 'msg_e2e',
        type: 'message',
        model,
        content: [{ type: 'text', text: 'hello from upstream' }],
        usage: { input_tokens: 1000, output_tokens: 500 },
      }));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise(resolve => {
      server.close(resolve);
      if (server.closeAllConnections) server.closeAllConnections();
    }),
  };
}

async function startApp(upstreamUrl) {
  const app = createApp({
    host: '127.0.0.1',
    port: 0,
    apiBase: upstreamUrl,
    apiKey: 'upstream-secret',
    proxyAccessToken: '',
    allowRemoteAccess: false,
    logFile: 'test-dashboard-e2e.log',
    enableFileLogging: false,
    timeoutMs: 5000,
    bodyLimit: '1mb',
    ringBufferSize: 50,
    maxCaptureBytes: 65536,
  }, { saveConfig: () => {} });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  return { app, base: `http://127.0.0.1:${app.server.address().port}` };
}

function seed(base, route, body) {
  return fetch(`${base}${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

// Minimal DevTools client: enough to evaluate expressions in the page and to
// collect runtime errors.
async function connectToPage(browser, pageUrl) {
  let targets = [];
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      targets = await (await fetch(`http://127.0.0.1:${browser.devtoolsPort}/json`)).json();
      if (targets.some(target => target.type === 'page' && target.url.startsWith(pageUrl))) break;
    } catch {
      // The browser is still opening its debugging port.
    }
    await sleep(200);
  }
  const target = targets.find(entry => entry.type === 'page' && entry.url.startsWith(pageUrl));
  if (!target) throw new Error('the dashboard page never appeared in the browser');

  const socket = new WebSocket(target.webSocketDebuggerUrl);
  const errors = [];
  const pending = new Map();
  let nextId = 0;

  socket.on('message', raw => {
    const message = JSON.parse(raw);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
      return;
    }
    if (message.method === 'Runtime.exceptionThrown') {
      errors.push(JSON.stringify(message.params.exceptionDetails).slice(0, 400));
    }
    if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
      errors.push(message.params.entry.text);
    }
  });

  await new Promise((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });

  function send(method, params = {}) {
    return new Promise(resolve => {
      const id = ++nextId;
      pending.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async function evaluate(fn) {
    const response = await send('Runtime.evaluate', {
      expression: `(${fn.toString()})()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (response.result && response.result.exceptionDetails) {
      throw new Error(`page evaluation failed: ${JSON.stringify(response.result.exceptionDetails).slice(0, 400)}`);
    }
    return response.result.result.value;
  }

  await send('Runtime.enable');
  await send('Log.enable');

  return { errors, evaluate, close: () => socket.close() };
}

async function launchBrowser(pageUrl) {
  const binary = findBrowser();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-e2e-'));
  const child = spawn(binary, [
    '--headless=new',
    // Required when the test runs as root (CI containers) or inside a sandbox.
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--disable-crash-reporter',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--window-size=1400,900',
    pageUrl,
  ], { stdio: 'ignore' });

  const portFile = path.join(profile, 'DevToolsActivePort');
  const deadline = Date.now() + LAUNCH_TIMEOUT_MS;
  while (!fs.existsSync(portFile)) {
    if (child.exitCode !== null) throw new Error(`browser exited early (code ${child.exitCode})`);
    if (Date.now() > deadline) throw new Error('browser did not open its DevTools port in time');
    await sleep(100);
  }

  return {
    devtoolsPort: Number(fs.readFileSync(portFile, 'utf8').split('\n')[0]),
    async close() {
      child.kill('SIGKILL');
      await sleep(100);
      fs.rmSync(profile, { recursive: true, force: true });
    },
  };
}

test('the dashboard behaves as documented in a real browser', { timeout: TEST_TIMEOUT_MS }, async t => {
  if (process.env.DASHBOARD_E2E === 'off') {
    t.skip('DASHBOARD_E2E=off');
    return;
  }
  const binary = findBrowser();
  if (!binary) {
    t.skip('no Chrome/Chromium found; set CHROME_PATH to run the dashboard browser test');
    return;
  }

  const upstream = await startUpstream();
  const { app, base } = await startApp(upstream.url);
  await seed(base, '/v1/messages', { model: 'claude-sonnet-4-6', messages: [{ role: 'user', content: 'first request' }] });
  await seed(base, '/v1/chat/completions', { model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'second request' }] });

  let browser = null;
  let page = null;
  t.after(async () => {
    if (page) page.close();
    if (browser) await browser.close();
    await app.close();
    await upstream.close();
  });

  try {
    browser = await launchBrowser(base);
  } catch (err) {
    t.skip(`browser could not be started (${err.message})`);
    return;
  }

  page = await connectToPage(browser, base);

  const initial = await page.evaluate(async () => {
    const waitFor = async (predicate, timeoutMs = 8000) => {
      const deadline = Date.now() + timeoutMs;
      while (!predicate()) {
        if (Date.now() > deadline) throw new Error('timed out waiting for the dashboard');
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    };
    await waitFor(() => document.querySelectorAll('#routeFilters .filter-chip').length > 0);
    await waitFor(() => document.querySelector('.ws-label')?.textContent === 'live');
    return JSON.stringify({
      routeChips: [...document.querySelectorAll('#routeFilters .filter-chip')].map(chip => chip.dataset.value),
      cards: document.querySelectorAll('.request-card').length,
      cardRoutes: [...document.querySelectorAll('.card-route')].map(node => node.textContent),
      previews: [...document.querySelectorAll('.card-preview')].map(node => node.textContent),
      ws: document.querySelector('.ws-label').textContent,
      background: getComputedStyle(document.body).backgroundColor,
    });
  });
  const first = JSON.parse(initial);

  assert.deepEqual(first.routeChips, ['', '/v1/messages', '/v1/responses', '/v1/chat/completions']);
  assert.equal(first.cards, 2, 'both seeded requests are listed');
  assert.deepEqual(first.cardRoutes, ['Chat', 'Messages'], 'cards are newest first and labelled by the catalog');
  assert.ok(first.previews.some(text => text.includes('second request')));
  assert.equal(first.ws, 'live', 'the dashboard is connected over WebSocket');
  assert.notEqual(first.background, 'rgba(0, 0, 0, 0)', 'the stylesheet is applied');

  const interactions = await page.evaluate(async () => {
    const settle = () => new Promise(resolve => setTimeout(resolve, 300));
    const card = () => document.querySelector('.request-card');
    const result = {};

    card().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    result.expanded = document.querySelectorAll('.request-card.expanded').length;

    card().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    await settle();
    result.detailVisible = !document.querySelector('#detailContent').classList.contains('is-hidden');
    result.detailMetaItems = document.querySelectorAll('#detailMeta .item').length;
    result.detailBody = document.querySelector('#requestBodyContent').textContent.slice(0, 20);

    const messagesChip = [...document.querySelectorAll('#routeFilters .filter-chip')]
      .find(chip => chip.dataset.value === '/v1/messages');
    messagesChip.click();
    result.cardsAfterRouteFilter = document.querySelectorAll('.request-card').length;
    result.activeRouteChips = [...document.querySelectorAll('#routeFilters .filter-chip.active')]
      .map(chip => chip.dataset.value);
    result.activeStatusChips = [...document.querySelectorAll('.filter-chip[data-filter="status"].active')]
      .map(chip => chip.dataset.value);

    const okChip = [...document.querySelectorAll('.filter-chip[data-filter="status"]')]
      .find(chip => chip.dataset.value === '2xx');
    okChip.click();
    result.activeRouteAfterStatus = [...document.querySelectorAll('#routeFilters .filter-chip.active')]
      .map(chip => chip.dataset.value);
    result.activeStatusAfterStatus = [...document.querySelectorAll('.filter-chip[data-filter="status"].active')]
      .map(chip => chip.dataset.value);

    document.querySelector('#settingsBtn').click();
    result.settingsOpen = document.querySelector('#settingsModal').classList.contains('open');
    result.settingsFields = document.querySelectorAll('#settingsFields .form-group').length;
    const port = document.querySelector('#settingsFields [name="port"]');
    port.value = String(Number(port.value) + 1);
    port.dispatchEvent(new Event('input', { bubbles: true }));
    const warning = document.querySelector('#restartWarning');
    result.warningVisible = !warning.classList.contains('is-hidden');
    result.warningText = warning.textContent;
    document.querySelector('#closeSettingsBtn').click();

    [...document.querySelectorAll('.tab-btn')].find(button => button.dataset.tab === 'stats').click();
    await settle();
    const fill = document.querySelector('.bar-fill');
    result.charts = document.querySelectorAll('.bar-chart').length;
    result.barWidth = fill ? fill.style.width : null;
    result.barComputedWidth = fill ? getComputedStyle(fill).width : null;

    return JSON.stringify(result);
  });
  const ui = JSON.parse(interactions);

  assert.equal(ui.expanded, 1, 'a single click expands a card');
  assert.equal(ui.detailVisible, true, 'a double click opens the detail panel');
  assert.ok(ui.detailMetaItems >= 6, 'the detail panel lists the request metadata');
  assert.match(ui.detailBody, /"model"/, 'the detail panel shows the request body');

  assert.equal(ui.cardsAfterRouteFilter, 1, 'the route filter narrows the list');
  assert.deepEqual(ui.activeRouteChips, ['/v1/messages']);
  assert.deepEqual(ui.activeStatusChips, [''], 'choosing a route leaves the status filter alone');
  assert.deepEqual(ui.activeRouteAfterStatus, ['/v1/messages'], 'choosing a status leaves the route filter alone');
  assert.deepEqual(ui.activeStatusAfterStatus, ['2xx']);

  assert.equal(ui.settingsOpen, true);
  assert.equal(ui.settingsFields, 15, 'the settings form is generated from the config schema');
  assert.equal(ui.warningVisible, true, 'a restart-only change raises the warning');
  assert.match(ui.warningText, /Port/);

  assert.ok(ui.charts >= 1, 'the stats tab renders distribution charts');
  assert.match(ui.barWidth, /%$/, 'bar geometry is applied through CSSOM');
  assert.notEqual(ui.barComputedWidth, '0px');

  assert.deepEqual(page.errors, [], 'the dashboard produced no console errors or exceptions');
});
