// Request detail panel: metadata, request/response bodies, and the Pretty/Raw
// mode. The projection rules (when to show a preview instead of a body) are
// defined once here and used by the mode toggle and the copy action too.
import { api } from './api.js';
import { el } from './dom.js';
import { state } from './state.js';
import { replaceCard, updateSelectionUI } from './cards.js';
import { escapeHtml, fmtCost, fmtDateTime, fmtLatency, fmtTokens } from './format.js';

export async function selectRequest(id) {
  state.selectedId = id;
  const record = state.requests.find(entry => entry.id === id);
  if (record) replaceCard(record);
  updateSelectionUI();
  await renderDetail(id);
}

export async function renderDetail(id) {
  if (!id) {
    el.detailEmpty.style.display = '';
    el.detailContent.style.display = 'none';
    state.selectedRecord = null;
    return;
  }
  try {
    const record = await api.requestDetail(id);
    state.selectedRecord = record;
    el.detailEmpty.style.display = 'none';
    el.detailContent.style.display = '';

    const statusClass = !record.responseStatus
      ? 'status-error'
      : record.responseStatus >= 200 && record.responseStatus < 300
        ? 'status-2xx'
        : record.responseStatus >= 400 ? 'status-4xx' : 'status-error';
    const cost = typeof record.costUsd === 'number' ? record.costUsd : null;

    el.detailMeta.innerHTML = `
      <div class="item"><strong>ID</strong> ${escapeHtml(record.id)}</div>
      <div class="item"><strong>Time</strong> ${fmtDateTime(record.timestamp)}</div>
      <div class="item"><strong>Route</strong> ${escapeHtml(record.route)}</div>
      <div class="item"><strong>Model</strong> ${escapeHtml(record.model || '?')}</div>
      <div class="item"><strong>Status</strong> <span class="${statusClass}">${record.error ? 'ERR' : (record.responseStatus || '?')}</span></div>
      <div class="item"><strong>Latency</strong> ${fmtLatency(record.latencyMs || 0)}</div>
      ${record.tokenUsage ? `<div class="item"><strong>Tokens</strong> ${fmtTokens(record.tokenUsage)}</div>` : ''}
      ${cost != null ? `<div class="item"><strong>Cost</strong> ${fmtCost(cost)}</div>` : ''}
      ${record.isStream ? '<div class="item"><strong>Stream</strong></div>' : ''}
      ${record.replayed ? '<div class="item" style="opacity:.6"><strong>Replayed</strong></div>' : ''}
    `;

    if (record.error) {
      el.detailError.innerHTML = `<div class="detail-error">${escapeHtml(record.error)}</div>`;
      el.detailError.style.display = '';
    } else {
      el.detailError.style.display = 'none';
    }

    renderBodyContent('requestBody', displayedBody(record, 'requestBody'));
    renderBodyContent('responseBody', displayedBody(record, 'responseBody'));
  } catch {
    el.detailEmpty.style.display = '';
    el.detailContent.style.display = 'none';
    state.selectedRecord = null;
  }
}

/**
 * The body a panel should show: the full body when the server kept it, or the
 * preview it substituted when the body was truncated or too large for detail.
 */
export function displayedBody(record, target) {
  if (!record) return null;
  const previewKey = `${target}Preview`;
  const isProjection = record[`${target}Truncated`] || record[`${target}DetailTruncated`];
  return isProjection ? record[previewKey] : record[target];
}

export function renderBodyContent(target, body) {
  const mode = state.bodyModes[target];
  const contentEl = document.getElementById(target + 'Content');
  if (!contentEl) return;
  if (body == null) {
    contentEl.textContent = '(empty)';
    return;
  }

  if (mode === 'raw') {
    contentEl.classList.remove('formatted');
    contentEl.textContent = typeof body === 'string' ? body : JSON.stringify(body, null, 2);
  } else {
    contentEl.classList.add('formatted');
    if (typeof body === 'object' && body._raw_stream) {
      contentEl.textContent = body._raw_stream;
    } else if (typeof body === 'string') {
      contentEl.textContent = body;
    } else {
      contentEl.textContent = JSON.stringify(body, null, 2);
    }
  }
}

// Cached full record for the card editor. Replays fetch the source record even
// when only the summary is loaded.
export async function loadRequestDetail(id) {
  const index = state.requests.findIndex(entry => entry.id === id);
  const existing = index >= 0 ? state.requests[index] : null;
  if (existing && (
    Object.prototype.hasOwnProperty.call(existing, 'requestBody') ||
    Object.prototype.hasOwnProperty.call(existing, 'requestBodyPreview')
  )) return existing;

  const detail = await api.requestDetail(id);
  if (index >= 0) state.requests[index] = { ...existing, ...detail };
  return detail;
}
