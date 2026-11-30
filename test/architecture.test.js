const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const {
  findCycles,
  findLayerViolations,
  findRouteLiterals,
  findUnreachable,
  findStoreWriteViolations,
  findLocalCheckViolations,
  findEntryViolations,
} = require('../scripts/check-architecture');

function fakeModule(rel, layer, imports = [], source = '') {
  return { rel, layer, source, imports, file: rel };
}

function graph(modules) {
  return new Map(modules.map(module => [module.rel, module]));
}

function external(specifier) {
  return { specifier, target: null, external: true };
}

function internal(target) {
  return { specifier: './' + target, target, external: false };
}

test('the repository itself passes the architecture check', () => {
  const result = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'check-architecture.js')], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /architecture ok/);
});

test('an upward dependency is rejected', () => {
  const modules = graph([
    fakeModule('lib/store.js', 'kernel', [internal('lib/proxy/upstream.js')]),
    fakeModule('lib/proxy/upstream.js', 'proxy'),
  ]);
  const violations = findLayerViolations(modules);
  assert.equal(violations.length, 1);
  assert.match(violations[0], /dependency points upward/);
});

test('framework dependencies are confined to the http/app layers', () => {
  const kernel = graph([
    fakeModule('lib/store.js', 'kernel', [external('express')]),
    fakeModule('lib/pricing.js', 'kernel', [external('ws')]),
  ]);
  assert.equal(findLayerViolations(kernel).length, 2);

  const http = graph([
    fakeModule('lib/http/management.js', 'http', [external('express')]),
    fakeModule('lib/http/websocket.js', 'http', [external('ws')]),
  ]);
  assert.deepEqual(findLayerViolations(http), []);
});

test('only the protocol registry may contain route paths', () => {
  const modules = graph([
    fakeModule('lib/http/errors.js', 'http', [], "const route = '/v1/messages';"),
    fakeModule('lib/protocol/index.js', 'kernel', [], "route: '/v1/responses',"),
  ]);
  const violations = findRouteLiterals(modules);
  assert.equal(violations.length, 1);
  assert.match(violations[0], /lib\/http\/errors\.js/);
});

test('dependency cycles are reported', () => {
  const modules = graph([
    fakeModule('lib/a.js', 'kernel', [internal('lib/b.js')]),
    fakeModule('lib/b.js', 'kernel', [internal('lib/a.js')]),
  ]);
  const cycles = findCycles(modules);
  assert.equal(cycles.length, 1);
  assert.match(cycles[0], /lib\/a\.js → lib\/b\.js → lib\/a\.js/);
});

test('library modules unreachable from an entry point are reported', () => {
  const modules = graph([
    fakeModule('entry.js', 'entry', [internal('lib/used.js')]),
    fakeModule('lib/used.js', 'kernel'),
    fakeModule('lib/dead.js', 'kernel'),
  ]);
  assert.deepEqual(findUnreachable(modules, ['entry.js']), ['lib/dead.js']);
});
test('store transitions and local-request checks have single owners', () => {
  const modules = graph([
    fakeModule('lib/proxy/middleware.js', 'proxy', [], 'store.add({}); store.complete(id, {});'),
    fakeModule('lib/http/someserver.js', 'http', [], 'req.socket.remoteAddress'),
    fakeModule('lib/proxy/records.js', 'proxy', [], 'store.add({});'),
    fakeModule('lib/http/security.js', 'http', [], 'req.socket.remoteAddress'),
  ]);
  assert.equal(findStoreWriteViolations(modules).length, 1);
  assert.match(findStoreWriteViolations(modules)[0], /middleware/);
  assert.equal(findLocalCheckViolations(modules).length, 1);
  assert.match(findLocalCheckViolations(modules)[0], /someserver/);
});

test('entry points are launchers only', () => {
  const modules = graph([
    fakeModule('server-openai.js', 'entry', [internal('lib/app.js')]),
    fakeModule('lib/app.js', 'app'),
    fakeModule('server-raw.js', 'entry', [internal('lib/proxy/upstream.js'), external('express')]),
    fakeModule('lib/proxy/upstream.js', 'proxy'),
  ]);
  const violations = findEntryViolations(modules);
  assert.equal(violations.length, 2);
  assert.match(violations.join('\n'), /proxy\/upstream/);
  assert.match(violations.join('\n'), /express/);
});

test('route literals are detected for any API version', () => {
  const modules = graph([
    fakeModule('lib/http/errors.js', 'http', [], "const route = '/v2/messages';"),
  ]);
  assert.equal(findRouteLiterals(modules).length, 1);
});
