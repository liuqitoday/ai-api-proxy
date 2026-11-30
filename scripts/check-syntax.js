// Syntax check for every JavaScript file in the project, including the
// dashboard modules. Replaces the hand-maintained file list that used to drift
// whenever a module was added or renamed.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SKIP_DIRS = new Set(['node_modules', '.git', '.worktrees', 'logs']);
// Browser modules use ESM in .js files (no package.json in public/), so they
// must be parsed as modules. `--input-type=module --check` reads stdin and
// works on Node 18, unlike `node --check <file>` which assumes CommonJS.
const ESM_DIRS = [path.join(ROOT, 'public', 'dashboard')];

function collect(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collect(full, files);
    else if (entry.name.endsWith('.js')) files.push(full);
  }
  return files;
}

const files = collect(ROOT);
let failed = 0;

function isEsmFile(file) {
  return ESM_DIRS.some(dir => file.startsWith(dir + path.sep));
}

for (const file of files) {
  try {
    if (isEsmFile(file)) {
      execFileSync(process.execPath, ['--input-type=module', '--check'], {
        input: fs.readFileSync(file, 'utf8'),
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } else {
      execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    }
  } catch (err) {
    failed++;
    process.stderr.write(`✖ ${path.relative(ROOT, file)}\n${err.stderr || err.message}\n`);
  }
}

console.log(failed === 0 ? `✔ syntax ok (${files.length} files)` : `✖ ${failed} file(s) failed`);
process.exit(failed === 0 ? 0 : 1);
