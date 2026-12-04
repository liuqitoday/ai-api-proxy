// Request list rendering: one card per record. Cards are rebuilt from the
// record, never mutated incrementally, so the rendered card always matches the
// server's projection.
import { el } from './dom.js';
import { state } from './state.js';
import { applyFilters } from './filters.js';
import { cardClassFor, shortRoute } from './routes.js';
import {
  escapeHtml,
  fmtCost,
  fmtDateTime,
  fmtLatency,
  fmtTime,
  fmtTokens,
  latencyClass,
  statusData,
} from './format.js';

function previewOf(record, key) {
  const text = record && record[key];
  return typeof text === 'string' ? text : '';
}

export function renderCardHTML(record) {
  const selected = record.id === state.selectedId;
  const expanded = record.id === state.expandedId;
  const routeClass = cardClassFor(record.route);
  const status = statusData(record.responseStatus);
  const preview = previewOf(record, 'requestPreview');
  const responsePreview = previewOf(record, 'responsePreview');
  const cost = typeof record.costUsd === 'number' ? record.costUsd : null;
  const isReplaying = state.replayingId === record.id;
  const canReplay = !record.requestBodyTruncated;
  const replayBody = Object.prototype.hasOwnProperty.call(state.replayDraft, record.id)
    ? state.replayDraft[record.id]
    : (record.requestBody == null ? '' : JSON.stringify(record.requestBody, null, 2));

  return `<div class="request-card ${routeClass}${selected ? ' selected' : ''}${expanded ? ' expanded' : ''}${isReplaying ? ' replaying' : ''}"
       data-id="${escapeHtml(record.id)}">
    <div class="card-main">
      <div class="card-header">
        <span class="card-route ${routeClass}">${escapeHtml(shortRoute(record.route))}</span>
        <span class="card-model">${escapeHtml(record.model || '?')}</span>
        <span class="card-time">${fmtTime(record.timestamp)}</span>
      </div>
      <div class="card-meta">
        <span class="card-status-icon ${status.cls}">${status.icon}</span>
        <span class="latency ${latencyClass(record.latencyMs)}">${record.latencyMs != null ? fmtLatency(record.latencyMs) : 'pending'}</span>
        <span class="tokens">${fmtTokens(record.tokenUsage)}</span>
        ${cost != null ? `<span class="cost text-accent">${fmtCost(cost)}</span>` : ''}
        ${record.isStream ? '<span class="text-faint">stream</span>' : ''}
        ${record.replayed ? '<span class="text-fainter">replayed</span>' : ''}
      </div>
      ${preview ? `<div class="card-preview"><span class="preview-label">req</span>${escapeHtml(preview)}</div>` : ''}
      ${responsePreview ? `<div class="card-preview"><span class="preview-label">res</span>${escapeHtml(responsePreview)}</div>` : ''}
      ${record.error ? `<div class="card-preview text-danger">${escapeHtml(record.error)}</div>` : ''}
    </div>
    <div class="card-expanded">
      ${record.error ? `<div class="detail-error">${escapeHtml(record.error)}</div>` : ''}
      <div class="quick-meta">
        <span>ID: ${escapeHtml(record.id.slice(0, 12))}…</span>
        <span>${fmtDateTime(record.timestamp)}</span>
        <span>Status: ${record.responseStatus || '?'}</span>
        <span>Route: ${escapeHtml(record.route)}</span>
        ${record.tokenUsage ? `<span>in:${record.tokenUsage.input_tokens}  out:${record.tokenUsage.output_tokens}</span>` : ''}
        ${cost != null ? `<span class="text-accent-strong">Cost: ${fmtCost(cost)}</span>` : ''}
      </div>
    </div>
    <div class="card-actions">
      ${canReplay ? '<button data-action="replay">Replay</button><button data-action="replay-edit">Edit &amp; Replay</button>' : '<span class="text-muted-small">Replay unavailable: captured body was truncated</span>'}
      <button data-action="detail">Detail</button>
    </div>
    <div class="card-replay-editor">
      <textarea id="replay-ta-${escapeHtml(record.id)}">${escapeHtml(replayBody)}</textarea>
      <div class="replay-actions">
        <button class="replay-cancel" data-action="replay-cancel">Cancel</button>
        <button class="replay-send" data-action="replay-send" data-id="${escapeHtml(record.id)}">Send</button>
      </div>
    </div>
  </div>`;
}

export function renderRequestList() {
  const records = applyFilters(state.requests);
  if (records.length === 0) {
    const query = el.searchInput.value;
        el.requestList.innerHTML = `<div class="empty-state"><div class="icon">&#9702;</div><div>${query ? 'No matching requests' : 'Waiting for requests'}</div><div class="text-hint">${query ? '' : 'Proxy requests will appear here'}</div></div>`;
    return;
  }
  el.requestList.innerHTML = records.map(renderCardHTML).join('');
}

export function cardElement(id) {
  return el.requestList.querySelector(`.request-card[data-id="${id}"]`);
}

// Patch a single card instead of rebuilding the list, so expanded cards, open
// replay editors and text selection survive incoming traffic. The list is
// reconciled with the retained records afterwards, so a card whose record was
// evicted from the ring buffer (or filtered out) never lingers in the DOM.
export function replaceCard(record) {
  const retained = applyFilters(state.requests);
  const visible = retained.some(entry => entry.id === record.id);
  const existing = cardElement(record.id);

  if (!visible) {
    if (existing) existing.remove();
  } else if (existing) {
    existing.outerHTML = renderCardHTML(record);
  } else {
    const emptyState = el.requestList.querySelector('.empty-state');
    if (emptyState) emptyState.remove();
    el.requestList.insertAdjacentHTML('afterbegin', renderCardHTML(record));
  }

  const retainedIds = new Set(retained.map(entry => entry.id));
  for (const card of el.requestList.querySelectorAll('.request-card')) {
    if (!retainedIds.has(card.dataset.id)) card.remove();
  }

  if (retained.length === 0 && !el.requestList.querySelector('.request-card')) {
    renderRequestList();
  }
}

export function updateSelectionUI() {
  for (const card of el.requestList.querySelectorAll('.request-card')) {
    card.classList.toggle('selected', card.dataset.id === state.selectedId);
  }
}
