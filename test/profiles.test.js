const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createApp, PROFILES } = require('../lib/app');

const BASE_CONFIG = {
  host: '127.0.0.1',
  port: 0,
  apiBase: 'https://upstream.example',
  apiKey: 'upstream-secret',
  proxyAccessToken: '',
  allowRemoteAccess: false,
  logFile: 'test-profile.log',
  enableFileLogging: false,
  timeoutMs: 2000,
  bodyLimit: '16kb',
  ringBufferSize: 10,
  maxCaptureBytes: 64 * 1024,
};

async function startUpstream() {
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({
      id: 'msg_1',
      type: 'message',
      content: [{ type: 'text', text: 'hi' }],
      usage: { input_tokens: 1, output_tokens: 1 },
    }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return server;
}

async function startApp(t, { profile, overrides = {} }) {
  const app = createApp({ ...BASE_CONFIG, ...overrides }, { profile, saveConfig: () => {} });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(() => app.close());
  return { app, base: `http://127.0.0.1:${app.server.address().port}` };
}

function post(url, body) {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('the anthropic profile serves only the Messages route', async t => {
  const server = await startUpstream();
  t.after(() => {
    server.close();
    if (server.closeAllConnections) server.closeAllConnections();
  });
  const { base } = await startApp(t, {
    profile: PROFILES.anthropic,
    overrides: { apiBase: `http://127.0.0.1:${server.address().port}` },
  });

  assert.equal((await post(`${base}/v1/messages`, { model: 'claude-sonnet-4-6', messages: [] })).status, 200);
  assert.equal(
    (await post(`${base}/v1/responses`, {})).status,
    404,
    'routes outside the profile are not mounted',
  );
});

test('the openai profile serves both OpenAI routes and nothing else', async t => {
  const server = await startUpstream();
  t.after(() => {
    server.close();
    if (server.closeAllConnections) server.closeAllConnections();
  });
  const { base } = await startApp(t, {
    profile: PROFILES.openai,
    overrides: { apiBase: `http://127.0.0.1:${server.address().port}` },
  });

  assert.equal((await post(`${base}/v1/responses`, { model: 'gpt-5' })).status, 200);
  assert.equal((await post(`${base}/v1/chat/completions`, { model: 'gpt-5' })).status, 200);
  assert.equal((await post(`${base}/v1/messages`, {})).status, 404);
});

test('the raw profile serves every route with no dashboard', async t => {
  const server = await startUpstream();
  t.after(() => {
    server.close();
    if (server.closeAllConnections) server.closeAllConnections();
  });
  const { base } = await startApp(t, {
    profile: PROFILES.raw,
    overrides: { apiBase: `http://127.0.0.1:${server.address().port}` },
  });

  assert.equal((await post(`${base}/v1/messages`, { model: 'claude-sonnet-4-6' })).status, 200);
  assert.equal((await post(`${base}/v1/responses`, { model: 'gpt-5' })).status, 200);
  assert.equal((await post(`${base}/v1/chat/completions`, { model: 'gpt-5' })).status, 200);
});

test('compatibility profiles expose no management API or dashboard', async t => {
  for (const profile of [PROFILES.anthropic, PROFILES.openai, PROFILES.raw]) {
    const { app, base } = await startApp(t, { profile });
    assert.equal((await fetch(`${base}/__api/stats`)).status, 404);
    assert.equal((await fetch(`${base}/`)).status, 404);
    assert.equal(app.wss, null, 'proxy-only profiles have no WebSocket surface');
  }
});

test('the raw profile echoes to stdout even when file logging is off', async t => {
  const echoed = [];
  const originalWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = chunk => {
    echoed.push(String(chunk));
    return true;
  };
  t.after(() => { process.stdout.write = originalWrite; });

  const server = await startUpstream();
  t.after(() => {
    server.close();
    if (server.closeAllConnections) server.closeAllConnections();
  });
  const { base } = await startApp(t, {
    profile: { ...PROFILES.raw, echoLog: true },
    overrides: {
      apiBase: `http://127.0.0.1:${server.address().port}`,
      enableFileLogging: false,
    },
  });

  await post(`${base}/v1/messages`, { model: 'claude-sonnet-4-6' });
  assert.ok(echoed.some(line => line.includes('[Anthropic Messages]')), 'stdout mirroring is independent of the file sink');
});

test('the full profile mounts the dashboard and the management API', async t => {
  const { base } = await startApp(t, { profile: PROFILES.full });
  assert.equal((await fetch(`${base}/__api/stats`)).status, 200);
  const dashboard = await fetch(`${base}/`);
  assert.equal(dashboard.status, 200);
  assert.match(dashboard.headers.get('content-type'), /text\/html/);
});
