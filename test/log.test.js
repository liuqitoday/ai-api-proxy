const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createFileLogger } = require('../lib/log');

const ROOT = path.join(__dirname, '..');

test('a disabled logger does no formatting work at all', () => {
  const logger = createFileLogger(() => ({ enableFileLogging: false }), { echo: false });
  const circular = {};
  circular.self = circular;
  // Serializing this would throw; no sink consumes it, so it must not be touched.
  assert.doesNotThrow(() => logger.log('ignored', circular));
});

test('the file logger writes, rotates to .1, and flushes in order', async t => {
  const logFile = 'test-logger.log';
  const rotated = `${logFile}.1`;
  t.after(() => {
    fs.rmSync(path.join(ROOT, logFile), { force: true });
    fs.rmSync(path.join(ROOT, rotated), { force: true });
  });
  fs.rmSync(path.join(ROOT, logFile), { force: true });
  fs.rmSync(path.join(ROOT, rotated), { force: true });

  const logger = createFileLogger(() => ({
    enableFileLogging: true,
    logFile,
    maxLogFileBytes: 200,
    maxCaptureBytes: 1024,
  }));
  logger.log('first', 'x'.repeat(180));
  logger.log('second');
  await logger.flush();

  assert.ok(fs.existsSync(path.join(ROOT, rotated)), 'the first line was rotated');
  const active = fs.readFileSync(path.join(ROOT, logFile), 'utf8');
  assert.match(active, /second/);
  assert.doesNotMatch(active, /first/);
  const previous = fs.readFileSync(path.join(ROOT, rotated), 'utf8');
  assert.match(previous, /first/);
});
