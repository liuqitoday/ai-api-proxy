// Settings modal. The form is generated from the config schema served by
// `GET /__api/config`: defaults, bounds, secret handling and restart
// requirements all come from the server, so a new setting needs no frontend
// change.
import { api } from './api.js';
import { el } from './dom.js';
import { state } from './state.js';
import { toast } from './toast.js';
import { escapeHtml } from './format.js';

function schema() {
  return (state.config && state.config.schema) || [];
}

function specFor(key) {
  return schema().find(spec => spec.key === key) || null;
}

function hasValueFlag(key) {
  return Boolean(state.config && state.config[`has${key[0].toUpperCase()}${key.slice(1)}`]);
}

function fieldHTML(spec) {
  const id = `cfg-${spec.key}`;
  const config = state.config || {};
  const label = escapeHtml(spec.label || spec.key);

  if (spec.type === 'boolean') {
    // A value missing from the payload means the schema default, not "true".
    const checked = Boolean(config[spec.key] ?? spec.default) ? ' checked' : '';
    return `<div class="form-group"><div class="inline-check"><input type="checkbox" name="${spec.key}" id="${id}"${checked}/><label for="${id}">${label}</label></div></div>`;
  }

  const inputType = spec.secret ? 'password' : spec.type === 'integer' ? 'number' : 'text';
  const value = spec.secret ? '' : (config[spec.key] ?? spec.default ?? '');
  const placeholder = spec.secret
    ? (hasValueFlag(spec.key) ? 'Configured (leave blank to keep)' : 'Not configured')
    : String(spec.default ?? '');
  const min = spec.min != null ? ` min="${spec.min}"` : '';
  const max = spec.max != null ? ` max="${spec.max}"` : '';

  return `<div class="form-group"><label for="${id}">${label}</label>` +
    `<input type="${inputType}" name="${spec.key}" id="${id}" value="${escapeHtml(String(value))}" ` +
    `placeholder="${escapeHtml(placeholder)}"${min}${max}/></div>`;
}

export function fillSettingsForm() {
  el.settingsFields.innerHTML = schema().map(fieldHTML).join('');
  updateRestartWarning();
}

function inputFor(key) {
  return el.settingsForm.querySelector(`[name="${key}"]`);
}

function restartFieldsChanged() {
  const restartFields = (state.config && state.config.restartFields) || [];
  const config = state.config || {};
  return restartFields.filter(key => {
    const input = inputFor(key);
    if (!input) return false;
    if (input.type === 'checkbox') return input.checked !== Boolean(config[key]);
    return String(input.value).trim() !== String(config[key] ?? '');
  });
}

export function updateRestartWarning() {
  const changed = restartFieldsChanged();
  if (changed.length === 0) {
    el.restartWarning.style.display = 'none';
    return;
  }
  const labels = changed.map(key => (specFor(key) || {}).label || key);
  el.restartWarning.textContent = `Restart required for: ${labels.join(', ')}`;
  el.restartWarning.style.display = '';
}

// Build the partial update from the form. Empty non-secret inputs are skipped
// so the server keeps its current (or default) value; empty secret inputs mean
// "keep the current secret".
function collectChanges() {
  const changes = {};
  for (const spec of schema()) {
    const input = inputFor(spec.key);
    if (!input) continue;
    if (spec.type === 'boolean') {
      changes[spec.key] = input.checked;
      continue;
    }
    const value = input.value.trim();
    if (spec.secret) {
      if (value) changes[spec.key] = input.value;
      continue;
    }
    if (value === '' && !spec.allowEmpty) continue;
    changes[spec.key] = spec.type === 'integer' ? Number(value) : value;
  }
  return changes;
}

export async function saveSettings() {
  const restartChanges = restartFieldsChanged();
  try {
    const result = await api.saveConfig(collectChanges());
    state.config = result.config;
    fillSettingsForm();
    el.settingsModal.classList.remove('open');
    toast('Settings saved');
    if (restartChanges.length > 0) {
      const labels = restartChanges.map(key => (specFor(key) || {}).label || key);
      setTimeout(() => toast('Restart required for: ' + labels.join(', '), true), 3000);
    }
  } catch (err) {
    toast('Save failed: ' + err.message, true);
  }
}
