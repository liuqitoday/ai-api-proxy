const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../lib/app');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const DASHBOARD = path.join(PUBLIC_DIR, 'dashboard.html');

function localAssetRefs() {
  const html = fs.readFileSync(DASHBOARD, 'utf8');
  const refs = [];
  for (const match of html.matchAll(/(?:href|src)="(\/assets\/[^"]+)"/g)) {
    refs.push(match[1]);
  }
  return refs;
}

test('the dashboard page is markup only and links to existing local assets', () => {
  const html = fs.readFileSync(DASHBOARD, 'utf8');
  assert.doesNotMatch(html, /<style[\s>]/, 'CSS must live in its own file');
  assert.doesNotMatch(html, /\sstyle=/, 'inline style attributes are forbidden; use dashboard.css utilities');
  for (const tag of html.matchAll(/<script[^>]*>/g)) {
    assert.match(tag[0], /src=/, 'every script tag must point at a file');
  }

  const refs = localAssetRefs();
  assert.ok(refs.length >= 2, 'expected at least a stylesheet and a script');
  for (const ref of refs) {
    const file = path.join(PUBLIC_DIR, ref.replace('/assets/', ''));
    assert.ok(fs.existsSync(file), `${ref} must exist`);
  }
});

test('the dashboard page and its assets are served locally', async t => {
  const app = createApp({
    host: '127.0.0.1',
    port: 0,
    apiBase: 'https://upstream.example',
    logFile: 'test-dashboard.log',
    enableFileLogging: false,
    timeoutMs: 2000,
    bodyLimit: '16kb',
    ringBufferSize: 10,
    maxCaptureBytes: 65536,
  }, { saveConfig: () => {} });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(() => app.close());
  const base = `http://127.0.0.1:${app.server.address().port}`;

  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  const html = await page.text();
  for (const ref of localAssetRefs()) {
    const asset = await fetch(`${base}${ref}`);
    assert.equal(asset.status, 200, `${ref} must be served`);
    assert.match(asset.headers.get('content-type'), /css|javascript/);
  }
  assert.match(html, /\/assets\/dashboard\/main\.js/);
});

test('dashboard assets stay inside the public directory', async t => {
  const app = createApp({
    host: '127.0.0.1',
    port: 0,
    apiBase: 'https://upstream.example',
    logFile: 'test-dashboard.log',
    enableFileLogging: false,
    timeoutMs: 2000,
    bodyLimit: '16kb',
    ringBufferSize: 10,
    maxCaptureBytes: 65536,
  }, { saveConfig: () => {} });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(() => app.close());
  const base = `http://127.0.0.1:${app.server.address().port}`;

  const escape = await fetch(`${base}/assets/../lib/config.js`);
  assert.equal(escape.status, 404);
  const absolute = await fetch(`${base}/assets//etc/passwd`);
  assert.ok([403, 404].includes(absolute.status));
});

test('dashboard modules never emit inline style attributes', () => {
  const dir = path.join(PUBLIC_DIR, 'dashboard', 'lib');
  const files = [path.join(PUBLIC_DIR, 'dashboard', 'main.js')]
    .concat(fs.readdirSync(dir).map(name => path.join(dir, name)));
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(
      source,
      /style\s*=\s*['"`]/,
      `${path.basename(file)} emits an inline style attribute; use a class or CSSOM`,
    );
  }
});

test('the content security policy forbids inline scripts and styles', async t => {
  const app = createApp({
    host: '127.0.0.1',
    port: 0,
    apiBase: 'https://upstream.example',
    logFile: 'test-csp.log',
    enableFileLogging: false,
    timeoutMs: 2000,
    bodyLimit: '16kb',
    ringBufferSize: 10,
    maxCaptureBytes: 65536,
  }, { saveConfig: () => {} });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(() => app.close());
  const base = `http://127.0.0.1:${app.server.address().port}`;

  const csp = (await fetch(`${base}/`)).headers.get('content-security-policy');
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /style-src 'self'/);
  assert.doesNotMatch(csp, /unsafe-inline/);
});
