// Config: schema-driven defaults, validation, persistence, and the public view
// of the configuration. This module is the single source of truth for what a
// valid configuration is.
//
// The data schema lives in lib/config-schema.json. Nothing else may duplicate
// defaults, bounds, secret flags or restart requirements.
const fs = require('fs');
const path = require('path');
const SCHEMA = require('./config-schema.json');

const PROJECT_ROOT = path.join(__dirname, '..');
// Historical alternative configuration file. When present it is used instead of
// config.json, matching the pre-refactor behaviour for existing installations.
const CONFIG_FILENAME = 'config.json';
const LEGACY_CONFIG_FILENAME = 'config.openai.json';

const KEYS = Object.keys(SCHEMA);

/** Defaults, derived from the schema. */
const DEFAULTS = Object.freeze(
  KEYS.reduce((acc, key) => {
    acc[key] = SCHEMA[key].default;
    return acc;
  }, {}),
);

/** Key -> legacy alias that is accepted on input and normalised away. */
const LEGACY_ALIASES = Object.freeze(
  KEYS.reduce((acc, key) => {
    if (SCHEMA[key].legacyAlias) acc[SCHEMA[key].legacyAlias] = key;
    return acc;
  }, {}),
);

/** Fields the management API never returns with their real value. */
const SECRET_KEYS = KEYS.filter(key => SCHEMA[key].secret);

/** Fields that only apply after a restart. */
const RESTART_KEYS = KEYS.filter(key => SCHEMA[key].restart);

/**
 * Resolve the configuration file. `config.openai.json` wins when it exists; this
 * is a documented compatibility rule, and there is still only one file in use
 * per process.
 *
 * @param {string} [root] - project root, injectable for tests
 */
function getConfigPath(root = PROJECT_ROOT) {
  const legacy = path.join(root, LEGACY_CONFIG_FILENAME);
  return fs.existsSync(legacy) ? legacy : path.join(root, CONFIG_FILENAME);
}

function parseSize(value) {
  const match = /^(\d+)(b|kb|mb|gb)$/i.exec(String(value || ''));
  if (!match) return null;
  const unit = match[2].toLowerCase();
  const factor = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 }[unit];
  return Number(match[1]) * factor;
}

function assertInteger(name, spec, value) {
  const bounds = spec.min != null || spec.max != null
    ? ` between ${spec.min ?? '-∞'} and ${spec.max ?? '∞'}`
    : '';
  if (!Number.isInteger(value)
    || (spec.min != null && value < spec.min)
    || (spec.max != null && value > spec.max)) {
    throw new Error(`${name} must be an integer${bounds}`);
  }
}

function assertString(name, value, maxLength = 4096) {
  if (typeof value !== 'string' || value.length > maxLength) {
    throw new Error(`${name} must be a string no longer than ${maxLength} characters`);
  }
}

// One validator per schema type. Each returns the canonical form of the value
// (trimmed, normalised URL, project-relative log path…).
const VALIDATORS = {
  string(spec, name, value) {
    assertString(name, value, spec.maxLength);
    const trimmed = value.trim();
    if (spec.nonEmpty && !trimmed) throw new Error(`${name} must not be empty`);
    return trimmed;
  },
  integer(spec, name, value) {
    assertInteger(name, spec, value);
    return value;
  },
  boolean(_spec, name, value) {
    if (typeof value !== 'boolean') throw new Error(`${name} must be a boolean`);
    return value;
  },
  url(_spec, name, value) {
    assertString(name, value);
    let parsed;
    try {
      parsed = new URL(value);
    } catch {
      throw new Error(`${name} must be a valid URL`);
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new Error(`${name} must use http or https`);
    }
    if (parsed.username || parsed.password) {
      throw new Error(`${name} must not contain credentials`);
    }
    return value.replace(/\/+$/, '');
  },
  size(spec, name, value) {
    assertString(name, value, spec.maxLength);
    if (!parseSize(value)) throw new Error(`${name} must look like 10mb or 512kb`);
    return value;
  },
  logpath(spec, name, value) {
    assertString(name, value, spec.maxLength);
    const resolved = path.resolve(PROJECT_ROOT, value);
    const relative = path.relative(PROJECT_ROOT, resolved);
    if (!value || relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error(`${name} must stay inside the project directory`);
    }
    return relative;
  },
};

function validateField(name, value) {
  const spec = SCHEMA[name];
  const validator = VALIDATORS[spec.type];
  if (!validator) throw new Error(`no validator for config type ${spec.type}`);
  return validator(spec, name, value);
}

/**
 * Normalise a configuration object.
 *
 * @param {Object} input
 * @param {Object} [options]
 * @param {boolean} [options.partial] - only validate the fields present, and
 *   reject unknown fields (used for API updates, where a typo must not silently
 *   disappear from the payload).
 * @returns {Object} a complete configuration when partial is false
 */
function normalizeConfig(input, { partial = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('config must be a JSON object');
  }

  // Canonical keys win over legacy aliases regardless of key order, so an old
  // `upstream` value can never overwrite an explicit `apiBase`.
  const normalized = {};
  const aliased = {};
  for (const [key, rawValue] of Object.entries(input)) {
    if (rawValue === undefined) continue;
    if (Object.hasOwn(LEGACY_ALIASES, key)) {
      // The historical loader ignored empty aliases; keep that behaviour.
      if (rawValue) aliased[LEGACY_ALIASES[key]] = rawValue;
      continue;
    }
    if (!Object.hasOwn(SCHEMA, key)) {
      if (partial) throw new Error(`unknown config field: ${key}`);
      continue;
    }
    normalized[key] = rawValue;
  }
  for (const [target, rawValue] of Object.entries(aliased)) {
    if (!(target in normalized)) normalized[target] = rawValue;
  }

  const candidate = partial ? { ...normalized } : { ...DEFAULTS, ...normalized };
  for (const key of Object.keys(candidate)) {
    candidate[key] = validateField(key, candidate[key]);
  }

  if (!partial && !isLoopbackHost(candidate.host) && (!candidate.allowRemoteAccess || !candidate.proxyAccessToken)) {
    throw new Error('remote host requires allowRemoteAccess=true and a non-empty proxyAccessToken');
  }

  return candidate;
}

function readConfigFile(configPath) {
  if (!fs.existsSync(configPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (err) {
    throw new Error(`Failed to load config file ${configPath}: ${err.message}`);
  }
}

function loadConfig(configPath = getConfigPath()) {
  return normalizeConfig(readConfigFile(configPath));
}

/**
 * Apply a partial update and persist the complete configuration atomically.
 * @returns {Object} the new complete configuration
 */
function saveConfig(partial, configPath = getConfigPath()) {
  const changes = normalizeConfig(partial, { partial: true });
  const updated = normalizeConfig({ ...readConfigFile(configPath), ...changes });
  const tempPath = `${configPath}.${process.pid}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(updated, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tempPath, configPath);
  return updated;
}

/**
 * The configuration as the management API may expose it: secrets replaced by
 * presence flags, plus the metadata the dashboard needs to render its form.
 */
function maskApiKey(config) {
  const safe = { ...config };
  for (const key of SECRET_KEYS) {
    safe[`has${key[0].toUpperCase()}${key.slice(1)}`] = Boolean(config[key]);
    delete safe[key];
  }
  safe.apiKey = '';
  return safe;
}

// The schema in the shape the dashboard needs, so a new setting appears in the
// UI without editing the frontend.
function editableSchema() {
  return KEYS.map(key => ({
    key,
    label: SCHEMA[key].label,
    type: SCHEMA[key].type,
    default: SCHEMA[key].default,
    allowEmpty: Boolean(SCHEMA[key].allowEmpty),
    min: SCHEMA[key].min,
    max: SCHEMA[key].max,
    restart: Boolean(SCHEMA[key].restart),
    secret: Boolean(SCHEMA[key].secret),
    description: SCHEMA[key].description,
  }));
}

function isLoopbackHost(host) {
  return ['127.0.0.1', '::1', 'localhost'].includes(String(host).toLowerCase());
}

module.exports = {
  PROJECT_ROOT,
  getConfigPath,
  SCHEMA,
  DEFAULTS,
  RESTART_KEYS,
  SECRET_KEYS,
  loadConfig,
  saveConfig,
  normalizeConfig,
  editableSchema,
  isLoopbackHost,
  maskApiKey,
};
