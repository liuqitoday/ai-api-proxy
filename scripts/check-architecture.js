// Enforce the architecture described in docs/architecture/ARCHITECTURE.md.
//
// This is a static check, deliberately dependency-free: it parses CommonJS
// require() calls, builds the module graph, and verifies
//
//   1. layer direction       (kernel ← proxy ← http ← app ← entry)
//   2. banned dependencies   (express/ws only where they belong)
//   3. route ownership       (route paths only in lib/protocol/index.js)
//   4. acyclicity
//   5. reachability          (no dead lib module)
//
// Run with `npm run check` (which also runs the syntax check) or directly:
//   node scripts/check-architecture.js
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const LIB = path.join(ROOT, 'lib');
const ENTRY_FILES = ['server.js', 'server-anthropic.js', 'server-openai.js', 'server-raw.js'];

const LAYER_RANK = { kernel: 0, proxy: 1, http: 2, app: 3, boot: 4, entry: 5 };
const ALLOWED_PACKAGES = {
  kernel: new Set(),
  proxy: new Set(),
  http: new Set(['express', 'ws']),
  app: new Set(['express']),
  boot: new Set(),
  entry: new Set(),
};
const ALLOWED_NODE_BUILTINS = {
  kernel: new Set(['crypto', 'fs', 'path', 'url']),
  proxy: new Set(['url']),
  http: new Set(['crypto', 'url']),
  app: new Set(['http', 'path', 'url']),
  boot: new Set(),
  entry: new Set(),
};

const ROUTE_LITERAL = /['"`](\/v\d+\/[^'"`\s]*)['"`]/;
const ROUTE_OWNER = ['lib', 'protocol', 'index.js'].join('/');

function toRel(absolute) {
  return path.relative(ROOT, absolute).split(path.sep).join('/');
}

function layerOf(rel) {
  if (ENTRY_FILES.includes(rel)) return 'entry';
  if (rel === 'lib/bootstrap.js') return 'boot';
  if (rel === 'lib/app.js') return 'app';
  if (rel.startsWith('lib/http/')) return 'http';
  if (rel.startsWith('lib/proxy/')) return 'proxy';
  if (rel.startsWith('lib/protocol/')) return 'kernel';
  if (rel.startsWith('lib/')) return 'kernel';
  return null;
}

function jsFilesIn(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) jsFilesIn(full, out);
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

function resolveRequire(fromFile, specifier) {
  if (!specifier.startsWith('.')) return null;
  const base = path.resolve(path.dirname(fromFile), specifier);
  if (specifier.endsWith('.json') && fs.existsSync(base)) return base;
  for (const candidate of [`${base}.js`, `${base}.json`, path.join(base, 'index.js')]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function parseRequires(source) {
  const specs = [];
  for (const match of source.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    specs.push(match[1]);
  }
  return specs;
}

function parseImportsForGraph(modules, file) {
  const module = modules.get(file);
  if (!module) return [];
  return module.imports.map(entry => entry.target).filter(Boolean);
}

function collectModules({ root = ROOT, entryFiles = ENTRY_FILES } = {}) {
  const files = [
    ...jsFilesIn(path.join(root, 'lib')),
    ...entryFiles.map(name => path.join(root, name)).filter(file => fs.existsSync(file)),
  ];
  const modules = new Map();

  for (const file of files) {
    const rel = path.relative(root, file).split(path.sep).join('/');
    const source = fs.readFileSync(file, 'utf8');
    const imports = parseRequires(source).map(specifier => {
      const resolved = resolveRequire(file, specifier);
      return {
        specifier,
        target: resolved ? path.relative(root, resolved).split(path.sep).join('/') : null,
        external: !specifier.startsWith('.'),
      };
    });
    modules.set(rel, {
      rel,
      file,
      layer: layerOf(rel),
      source,
      imports,
    });
  }

  return modules;
}

function packageName(specifier) {
  if (specifier.startsWith('node:')) return specifier.slice(5);
  return specifier.startsWith('.') ? null : specifier;
}

const THIRD_PARTY = new Set(['express', 'ws']);

function findLayerViolations(modules) {
  const violations = [];
  for (const module of modules.values()) {
    const rank = LAYER_RANK[module.layer];
    if (rank == null) continue;

    for (const entry of module.imports) {
      if (entry.external) {
        const name = packageName(entry.specifier);
        const allowedPackages = ALLOWED_PACKAGES[module.layer] || new Set();
        const allowedBuiltins = ALLOWED_NODE_BUILTINS[module.layer] || new Set();
        if (THIRD_PARTY.has(name)) {
          if (!allowedPackages.has(name)) {
            violations.push(`${module.rel}: layer "${module.layer}" must not depend on "${name}"`);
          }
        } else if (!allowedBuiltins.has(name)) {
          violations.push(`${module.rel}: layer "${module.layer}" must not depend on builtin "${name}"`);
        }
        continue;
      }

      if (entry.target && entry.target.endsWith('.json')) continue; // data file, not a module
      const target = modules.get(entry.target);
      if (!target) {
        violations.push(`${module.rel}: cannot resolve "${entry.specifier}"`);
        continue;
      }
      if (LAYER_RANK[target.layer] > rank) {
        violations.push(`${module.rel} (${module.layer}) imports ${target.rel} (${target.layer}): dependency points upward`);
      }
    }
  }
  return violations;
}

// Records are written only by the records module; everything else may read the
// store, not transition it.
function findStoreWriteViolations(modules) {
  const violations = [];
  const allowed = new Set(['lib/store.js', 'lib/proxy/records.js']);
  for (const module of modules.values()) {
    if (allowed.has(module.rel)) continue;
    if (/\bstore\.(?:add|complete)\s*\(/.test(module.source)) {
      violations.push(`${module.rel}: writes to the record store directly; use lib/proxy/records.js`);
    }
  }
  return violations;
}

// "Is this request local?" has exactly one implementation.
function findLocalCheckViolations(modules) {
  const violations = [];
  for (const module of modules.values()) {
    if (module.rel === 'lib/http/security.js') continue;
    if (/remoteAddress|hasLoopbackHostHeader|isLocalRequest/.test(module.source)) {
      violations.push(`${module.rel}: implements local-request detection; use lib/http/security.js`);
    }
  }
  return violations;
}

// Entry points may only be launchers: no proxying, logging, or config logic.
function findEntryViolations(modules) {
  const violations = [];
  const allowedTargets = new Set(['lib/bootstrap.js', 'lib/config.js', 'lib/app.js']);
  for (const rel of ENTRY_FILES) {
    const module = modules.get(rel);
    if (!module) continue;
    for (const entry of module.imports) {
      if (entry.external) {
        violations.push(`${rel}: entry points must not import "${entry.specifier}" directly`);
      } else if (!allowedTargets.has(entry.target)) {
        violations.push(`${rel}: entry points may only use bootstrap/config/app, not ${entry.target}`);
      }
    }
  }
  return violations;
}

function findRouteLiterals(modules) {
  const violations = [];
  for (const module of modules.values()) {
    if (module.rel === ROUTE_OWNER) continue;
    if (!module.rel.startsWith('lib/') && !ENTRY_FILES.includes(module.rel)) continue;
    const match = ROUTE_LITERAL.exec(module.source);
    if (match) {
      violations.push(`${module.rel}: route path "${match[1]}" must live in ${ROUTE_OWNER}`);
    }
  }
  return violations;
}

function findCycles(modules) {
  const cycles = [];
  const visiting = new Set();
  const visited = new Set();

  function visit(rel, trail) {
    if (visited.has(rel)) return;
    if (visiting.has(rel)) {
      const start = trail.indexOf(rel);
      cycles.push([...trail.slice(start), rel].join(' → '));
      return;
    }
    visiting.add(rel);
    for (const target of parseImportsForGraph(modules, rel)) visit(target, [...trail, rel]);
    visiting.delete(rel);
    visited.add(rel);
  }

  for (const rel of modules.keys()) visit(rel, []);
  return cycles;
}

function findUnreachable(modules, entryFiles = ENTRY_FILES) {
  const reachable = new Set();
  const stack = entryFiles.filter(rel => modules.has(rel));

  while (stack.length > 0) {
    const rel = stack.pop();
    if (reachable.has(rel)) continue;
    reachable.add(rel);
    for (const target of parseImportsForGraph(modules, rel)) {
      if (modules.has(target)) stack.push(target);
    }
  }

  return [...modules.keys()].filter(rel => rel.startsWith('lib/') && !reachable.has(rel));
}

function analyze(options = {}) {
  const modules = collectModules(options);
  return {
    modules,
    layerViolations: findLayerViolations(modules),
    routeViolations: findRouteLiterals(modules),
    storeViolations: findStoreWriteViolations(modules),
    localViolations: findLocalCheckViolations(modules),
    entryViolations: findEntryViolations(modules),
    cycles: findCycles(modules),
    unreachable: findUnreachable(modules, options.entryFiles),
  };
}

function main() {
  const report = analyze();
  const problems = [
    ...report.layerViolations,
    ...report.routeViolations,
    ...report.storeViolations,
    ...report.localViolations,
    ...report.entryViolations,
    ...report.cycles.map(cycle => `dependency cycle: ${cycle}`),
    ...report.unreachable.map(rel => `${rel}: not reachable from an entry point`),
  ];

  if (problems.length > 0) {
    console.error('✖ architecture violations:');
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }

  console.log(`✔ architecture ok (${report.modules.size} modules, no cycles, no dead modules)`);
}

if (require.main === module) main();

module.exports = {
  analyze,
  collectModules,
  findLayerViolations,
  findRouteLiterals,
  findStoreWriteViolations,
  findLocalCheckViolations,
  findEntryViolations,
  findCycles,
  findUnreachable,
  layerOf,
  ROUTE_OWNER,
};