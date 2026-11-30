// File logger: one asynchronous, size-rotated append-only log.
//
// Writes are queued so records are never interleaved and a slow disk never
// blocks a response. Rotation keeps the active file under maxLogFileBytes and
// moves the previous one to `<logFile>.1`.
const fs = require('fs');
const path = require('path');
const { PROJECT_ROOT, SCHEMA } = require('./config');

const DEFAULT_MAX_CAPTURE_BYTES = SCHEMA.maxCaptureBytes.default;
const DEFAULT_MAX_LOG_FILE_BYTES = SCHEMA.maxLogFileBytes.default;

function serializeLogData(data, maxBytes) {
  if (data == null) return '';
  const value = typeof data === 'string' ? data : JSON.stringify(data, null, 2);
  const bytes = Buffer.from(value, 'utf8');
  if (bytes.length <= maxBytes) return value;
  return bytes.subarray(0, maxBytes).toString('utf8') + `\n... [truncated, ${bytes.length} bytes total]`;
}

/**
 * @param {Function} getConfig - () => current config
 * @param {Object} [options]
 * @param {boolean} [options.echo] - also write to stdout (legacy raw entry)
 * @returns {{ log: Function, flush: Function }}
 */
function createFileLogger(getConfig, { echo = false } = {}) {
  let queue = Promise.resolve();

  function enqueue(line) {
    queue = queue
      .then(async () => {
        const config = getConfig();
        const logFile = path.resolve(PROJECT_ROOT, config.logFile || 'proxy.log');
        await fs.promises.mkdir(path.dirname(logFile), { recursive: true });

        let size = 0;
        try {
          size = (await fs.promises.stat(logFile)).size;
        } catch (err) {
          if (err.code !== 'ENOENT') throw err;
        }

        if (size + Buffer.byteLength(line) > (config.maxLogFileBytes || DEFAULT_MAX_LOG_FILE_BYTES)) {
          const rotated = `${logFile}.1`;
          await fs.promises.rm(rotated, { force: true });
          await fs.promises.rename(logFile, rotated).catch(err => {
            if (err.code !== 'ENOENT') throw err;
          });
        }

        await fs.promises.appendFile(logFile, line, 'utf8');
      })
      .catch(err => console.error('File logging error:', err.message));
  }

  function log(message, data) {
    const config = getConfig();
    // Building the line (including pretty-printing a large body) is wasted work
    // when neither the file sink nor stdout will consume it.
    if (!echo && !config.enableFileLogging) return;

    const body = data ? '\n' + serializeLogData(data, config.maxCaptureBytes || DEFAULT_MAX_CAPTURE_BYTES) : '';
    const line = `[${new Date().toISOString()}] ${message}${body}\n`;
    // Stdout mirroring is a profile capability, independent of the file sink:
    // the legacy raw entry point echoed everything even with file logging off.
    if (echo) process.stdout.write(line);
    if (!config.enableFileLogging) return;
    enqueue(line);
  }

  return {
    log,
    flush: () => queue,
  };
}

module.exports = { createFileLogger };
