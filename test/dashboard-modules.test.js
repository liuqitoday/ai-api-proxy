const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { allRoutes } = require('../lib/protocol');

const DASHBOARD_DIR = path.join(__dirname, '..', 'public', 'dashboard');

function sourceFiles() {
  const files = [path.join(DASHBOARD_DIR, 'main.js')];
  for (const name of fs.readdirSync(path.join(DASHBOARD_DIR, 'lib'))) {
    if (name.endsWith('.js')) files.push(path.join(DASHBOARD_DIR, 'lib', name));
  }
  return files;
}

function importsOf(file) {
  const source = fs.readFileSync(file, 'utf8');
  const imports = [];
  for (const match of source.matchAll(/^\s*import\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm)) {
    imports.push(match[1]);
  }
  return imports.map(specifier => path.resolve(path.dirname(file), specifier));
}

test('every dashboard module import resolves to a file in the dashboard tree', () => {
  for (const file of sourceFiles()) {
    for (const resolved of importsOf(file)) {
      assert.ok(fs.existsSync(resolved), `${path.basename(file)} imports a missing module: ${resolved}`);
      assert.ok(resolved.startsWith(DASHBOARD_DIR), `${path.basename(file)} imports outside the dashboard tree: ${resolved}`);
    }
  }
});

test('the dashboard module graph has no cycles', () => {
  const graph = new Map(sourceFiles().map(file => [file, importsOf(file)]));
  const visiting = new Set();
  const visited = new Set();

  function visit(file, trail) {
    if (visited.has(file)) return;
    assert.ok(!visiting.has(file), `cycle: ${[...trail, file].map(entry => path.basename(entry)).join(' → ')}`);
    visiting.add(file);
    for (const dependency of graph.get(file) || []) visit(dependency, [...trail, file]);
    visiting.delete(file);
    visited.add(file);
  }

  for (const file of graph.keys()) visit(file, []);
});

test('route identity in the dashboard comes from the server, not hard-coded paths', () => {
  const routePaths = allRoutes().map(definition => definition.route);
  for (const file of sourceFiles()) {
    const source = fs.readFileSync(file, 'utf8');
    for (const routePath of routePaths) {
      assert.equal(
        source.includes(routePath),
        false,
        `${path.basename(file)} hard-codes the route ${routePath}; use /__api/routes`,
      );
    }
  }
});

test('the client route catalog matches the protocol registry', async t => {
  const { createApp } = require('../lib/app');
  const app = createApp({
    host: '127.0.0.1',
    port: 0,
    apiBase: 'https://upstream.example',
    logFile: 'test-routes.log',
    enableFileLogging: false,
    timeoutMs: 2000,
    bodyLimit: '16kb',
    ringBufferSize: 10,
    maxCaptureBytes: 65536,
  }, { saveConfig: () => {} });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  t.after(() => app.close());
  const base = `http://127.0.0.1:${app.server.address().port}`;

  const catalog = await (await fetch(`${base}/__api/routes`)).json();
  assert.deepEqual(
    catalog.map(entry => entry.route),
    allRoutes().map(definition => definition.route),
  );
  for (const entry of catalog) {
    assert.equal(typeof entry.label, 'string');
    assert.equal(typeof entry.shortLabel, 'string');
    assert.equal(typeof entry.cardClass, 'string');
  }
});