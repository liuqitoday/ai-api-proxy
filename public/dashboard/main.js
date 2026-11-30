// ========== Formatting ==========
// Cost, previews and token usage are computed server-side, so every panel and
// the stats API report the same numbers over the same window.

function fmtCost(cost) {
  if (cost == null) return '—';
  if (cost < 0.001) return '<$0.001';
  if (cost < 0.01) return '$' + cost.toFixed(4);
  return '$' + cost.toFixed(cost < 1 ? 3 : 2);
}

// ========== State ==========
const MAX_STREAM_GROUPS = 30;

const state = {
  requests: [],
  selectedId: null,
  expandedId: null,
  stats: null,
  config: null,
  streamGroups: [],
  wsConnected: false,
  autoScroll: true,
  streamAutoScroll: true,
  bodyModes: { requestBody: 'pretty', responseBody: 'pretty' },
  filters: { route: '', status: '' },
  replayingId: null,
  replayDraft: {},
};

const $ = s => document.querySelector(s);
const $$ = s => document.querySelectorAll(s);

const el = {
  requestList: $('#requestList'),
  detailEmpty: $('#detailEmpty'),
  detailContent: $('#detailContent'),
  detailMeta: $('#detailMeta'),
  detailError: $('#detailError'),
  requestBodyContent: $('#requestBodyContent'),
  responseBodyContent: $('#responseBodyContent'),
  streamOutput: $('#streamOutput'),
  streamCount: $('#streamCount'),
  statsCards: $('#statsCards'),
  statsCharts: $('#statsCharts'),
  wsStatus: $('#wsStatus'),
  searchInput: $('#searchInput'),
  settingsModal: $('#settingsModal'),
  settingsForm: $('#settingsForm'),
  portWarning: $('#portWarning'),
};

// ========== Formatting ==========
function fmtTime(ts) { return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false }); }
function fmtDateTime(ts) { return new Date(ts).toLocaleString('zh-CN'); }
function fmtLatency(ms) {
  if (ms == null) return '—';
  if (ms < 1000) return ms + 'ms';
  if (ms < 10000) return (ms / 1000).toFixed(1) + 's';
  return Math.round(ms / 1000) + 's';
}
function fmtTokens(tu) {
  if (!tu) return '—';
  const parts = [];
  if (tu.input_tokens > 0) parts.push('in:' + tu.input_tokens);
  if (tu.output_tokens > 0) parts.push('out:' + tu.output_tokens);
  return parts.join('  ') || '—';
}
function latencyClass(ms) {
  if (!ms) return '';
  if (ms < 500) return 'latency-fast';
  if (ms < 2000) return 'latency-mid';
  return 'latency-slow';
}
function routeCardClass(route) {
  if (!route) return '';
  if (route.includes('messages')) return 'messages';
  if (route.includes('responses')) return 'responses';
  if (route.includes('chat')) return 'chat-completions';
  return '';
}
function shortRoute(route) {
  if (!route) return '';
  if (route.includes('messages')) return 'Messages';
  if (route.includes('responses')) return 'Responses';
  if (route.includes('chat')) return 'Chat';
  return route;
}
function statusData(st) {
  if (!st) return { icon: '●', cls: '' };
  if (st >= 200 && st < 300) return { icon: '●', cls: 'ok' };
  if (st >= 400 && st < 500) return { icon: '△', cls: 'warn' };
  return { icon: '✕', cls: 'err' };
}

// Preview text comes from the server so list refreshes and live pushes agree.
function previewOf(record, key) {
  const text = record && record[key];
  return typeof text === 'string' ? text : '';
}

function escapeHtml(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g,'&amp;')
    .replace(/</g,'&lt;')
    .replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;')
    .replace(/'/g,'&#39;');
}
function formatUptime(ms) {
  const s = Math.floor(ms / 1000), m = Math.floor(s / 60), h = Math.floor(m / 60);
  if (h > 0) return h + 'h ' + (m % 60) + 'm';
  if (m > 0) return m + 'm ' + (s % 60) + 's';
  return s + 's';
}

// ========== Toast ==========
function toast(msg, isError) {
  const el = document.createElement('div');
  el.className = 'toast' + (isError ? ' error' : '');
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 2500);
}

// ========== API ==========
async function apiGet(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(res.status + ' ' + res.statusText);
  return res.json();
}
async function apiPut(path, body) {
  const res = await fetch(path, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(res.status + ' ' + res.statusText);
  return res.json();
}
async function apiPost(path, body) {
  const res = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(res.status + ' ' + res.statusText);
  return res.json();
}
async function apiDelete(path) {
  const res = await fetch(path, { method: 'DELETE' });
  if (!res.ok) throw new Error(res.status + ' ' + res.statusText);
  return res.json();
}

// ========== Filters ==========
function applyFilters(data) {
  const { route, status } = state.filters;
  const q = (el.searchInput.value || '').toLowerCase();
  let result = data;
  if (route) result = result.filter(r => r.route === route);
  if (status) {
    if (status === '2xx') result = result.filter(r => r.responseStatus >= 200 && r.responseStatus < 300);
    else if (status === '4xx/5xx') result = result.filter(r => !r.responseStatus || r.responseStatus >= 400);
  }
  if (q) result = result.filter(r => (r.model || '').toLowerCase().includes(q) || (r.route || '').toLowerCase().includes(q));
  return result;
}

// ========== RENDER: Cards ==========
function renderCardHTML(r) {
  const selected = r.id === state.selectedId;
  const expanded = r.id === state.expandedId;
  const rcc = routeCardClass(r.route);
  const sd = statusData(r.responseStatus);
  const preview = previewOf(r, 'requestPreview');
  const respPreview = previewOf(r, 'responsePreview');
  const cost = typeof r.costUsd === 'number' ? r.costUsd : null;
  const isReplaying = state.replayingId === r.id;
  const canReplay = !r.requestBodyTruncated;
  const replayBody = Object.prototype.hasOwnProperty.call(state.replayDraft, r.id)
    ? state.replayDraft[r.id]
    : (r.requestBody == null ? '' : JSON.stringify(r.requestBody, null, 2));

  return `<div class="request-card ${rcc}${selected ? ' selected' : ''}${expanded ? ' expanded' : ''}${isReplaying ? ' replaying' : ''}"
       data-id="${escapeHtml(r.id)}">
    <div class="card-main">
      <div class="card-header">
        <span class="card-route ${rcc}">${escapeHtml(shortRoute(r.route))}</span>
        <span class="card-model">${escapeHtml(r.model || '?')}</span>
        <span class="card-time">${fmtTime(r.timestamp)}</span>
      </div>
      <div class="card-meta">
        <span class="card-status-icon ${sd.cls}">${sd.icon}</span>
        <span class="latency ${latencyClass(r.latencyMs)}">${r.latencyMs != null ? fmtLatency(r.latencyMs) : 'pending'}</span>
        <span class="tokens">${fmtTokens(r.tokenUsage)}</span>
        ${cost != null ? `<span class="cost" style="color:var(--accent)">${fmtCost(cost)}</span>` : ''}
        ${r.isStream ? '<span style="font-size:10px;opacity:.6">stream</span>' : ''}
        ${r.replayed ? '<span style="font-size:10px;opacity:.5">replayed</span>' : ''}
      </div>
      ${preview ? `<div class="card-preview"><span class="preview-label">req</span>${escapeHtml(preview)}</div>` : ''}
      ${respPreview ? `<div class="card-preview"><span class="preview-label">res</span>${escapeHtml(respPreview)}</div>` : ''}
      ${r.error ? `<div class="card-preview" style="color:var(--danger)">${escapeHtml(r.error)}</div>` : ''}
    </div>
    <div class="card-expanded">
      ${r.error ? `<div class="detail-error">${escapeHtml(r.error)}</div>` : ''}
      <div class="quick-meta">
        <span>ID: ${escapeHtml(r.id.slice(0,12))}…</span>
        <span>${fmtDateTime(r.timestamp)}</span>
        <span>Status: ${r.responseStatus || '?'}</span>
        <span>Route: ${escapeHtml(r.route)}</span>
        ${r.tokenUsage ? `<span>in:${r.tokenUsage.input_tokens}  out:${r.tokenUsage.output_tokens}</span>` : ''}
        ${cost != null ? `<span style="color:var(--accent);font-weight:600">Cost: ${fmtCost(cost)}</span>` : ''}
      </div>
    </div>
    <div class="card-actions">
      ${canReplay ? '<button data-action="replay">Replay</button><button data-action="replay-edit">Edit &amp; Replay</button>' : '<span style="font-size:10px;color:var(--text-tertiary)">Replay unavailable: captured body was truncated</span>'}
      <button data-action="detail">Detail</button>
    </div>
    <div class="card-replay-editor">
      <textarea id="replay-ta-${escapeHtml(r.id)}">${escapeHtml(replayBody)}</textarea>
      <div class="replay-actions">
        <span class="replay-loading" id="replay-loading-${r.id}" style="display:none"><span class="replay-spinner"></span> Sending…</span>
        <button class="replay-cancel" data-action="replay-cancel">Cancel</button>
        <button class="replay-send" data-action="replay-send" data-id="${escapeHtml(r.id)}">Send</button>
      </div>
    </div>
  </div>`;
}

function renderRequestList() {
  const data = applyFilters(state.requests);
  if (data.length === 0) {
    const q = el.searchInput.value;
    el.requestList.innerHTML = `<div class="empty-state"><div class="icon">&#9702;</div><div>${q ? 'No matching requests' : 'Waiting for requests'}</div><div style="font-size:10px">${q ? '' : 'Proxy requests will appear here'}</div></div>`;
    return;
  }
  el.requestList.innerHTML = data.map(r => renderCardHTML(r)).join('');
}

function cardElement(id) {
  return el.requestList.querySelector(`.request-card[data-id="${id}"]`);
}

// Patch a single card instead of rebuilding the list, so expanded cards, open
// replay editors and text selection survive incoming traffic. A record only
// arrives here when it is created or completed, so a new card is the newest one.
function replaceCard(record) {
  const visible = applyFilters(state.requests).some(r => r.id === record.id);
  const existing = cardElement(record.id);
  if (!visible) {
    if (existing) existing.remove();
    return;
  }
  if (existing) {
    existing.outerHTML = renderCardHTML(record);
    return;
  }
  const emptyState = el.requestList.querySelector('.empty-state');
  if (emptyState) emptyState.remove();
  el.requestList.insertAdjacentHTML('afterbegin', renderCardHTML(record));
}

function updateSelectionUI() {
  for (const card of el.requestList.querySelectorAll('.request-card')) {
    card.classList.toggle('selected', card.dataset.id === state.selectedId);
  }
}

// ========== RENDER: Detail ==========
let selectedRequest = null; // cached full record for mode-toggle and copy buttons

async function renderDetail(id) {
  if (!id) {
    el.detailEmpty.style.display = '';
    el.detailContent.style.display = 'none';
    selectedRequest = null;
    return;
  }
  try {
    const r = await apiGet('/__api/requests/' + id);
    selectedRequest = r;
    el.detailEmpty.style.display = 'none';
    el.detailContent.style.display = '';

    const sc = r.responseStatus ? (r.responseStatus >= 200 && r.responseStatus < 300 ? 'status-2xx' : r.responseStatus >= 400 ? 'status-4xx' : 'status-error') : 'status-error';
    const cost = typeof r.costUsd === 'number' ? r.costUsd : null;
    el.detailMeta.innerHTML = `
      <div class="item"><strong>ID</strong> ${escapeHtml(r.id)}</div>
      <div class="item"><strong>Time</strong> ${fmtDateTime(r.timestamp)}</div>
      <div class="item"><strong>Route</strong> ${escapeHtml(r.route)}</div>
      <div class="item"><strong>Model</strong> ${escapeHtml(r.model || '?')}</div>
      <div class="item"><strong>Status</strong> <span class="${sc}">${r.error?'ERR':(r.responseStatus||'?')}</span></div>
      <div class="item"><strong>Latency</strong> ${fmtLatency(r.latencyMs||0)}</div>
      ${r.tokenUsage ? `<div class="item"><strong>Tokens</strong> ${fmtTokens(r.tokenUsage)}</div>` : ''}
      ${cost != null ? `<div class="item"><strong>Cost</strong> ${fmtCost(cost)}</div>` : ''}
      ${r.isStream ? '<div class="item"><strong>Stream</strong></div>' : ''}
      ${r.replayed ? '<div class="item" style="opacity:.6"><strong>Replayed</strong></div>' : ''}
    `;

    if (r.error) {
      el.detailError.innerHTML = `<div class="detail-error">${escapeHtml(r.error)}</div>`;
      el.detailError.style.display = '';
    } else {
      el.detailError.style.display = 'none';
    }

    const reqBody = (r.requestBodyTruncated || r.requestBodyDetailTruncated) ? r.requestBodyPreview : r.requestBody;
    const resBody = (r.responseBodyTruncated || r.responseBodyDetailTruncated) ? r.responseBodyPreview : r.responseBody;
    renderBodyContent('requestBody', reqBody);
    renderBodyContent('responseBody', resBody);
  } catch (err) {
    el.detailEmpty.style.display = '';
    el.detailContent.style.display = 'none';
    selectedRequest = null;
  }
}

function renderBodyContent(target, body) {
  const mode = state.bodyModes[target];
  const contentEl = document.getElementById(target + 'Content');
  if (!contentEl) return;
  if (body == null) { contentEl.textContent = '(empty)'; return; }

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

// ========== RENDER: Stream ==========
// Deltas are appended into per-request blocks as they arrive. Rebuilding the
// whole panel per delta was O(chunks²) and made long streams stutter.
function resetStream() {
  state.streamGroups = [];
  el.streamOutput.innerHTML = '<div class="empty-state" style="height:200px"><div class="icon">&#9678;</div><div>Waiting for stream</div><div style="font-size:10px">Send a request with stream=true</div></div>';
  updateStreamCount();
}

function updateStreamCount() {
  const n = state.streamGroups.length;
  el.streamCount.textContent = n === 1 ? '1 stream' : n + ' streams';
}

function createStreamGroup(frame) {
  const group = { id: frame.id, label: frame.label, route: frame.route, textRun: null, toolRun: null };

  group.element = document.createElement('div');
  group.element.className = 'stream-entry';

  const header = document.createElement('div');
  header.className = 'entry-header';
  const label = document.createElement('span');
  label.textContent = '[' + (frame.label || frame.route) + ']';
  group.usageElement = document.createElement('span');
  group.usageElement.style.color = 'var(--success)';
  header.append(label, group.usageElement);

  group.body = document.createElement('div');
  group.element.append(header, group.body);
  return group;
}

function openTextRun(group, className) {
  if (group.textRun && group.textRun.className === className) return group.textRun;
  const container = document.createElement('div');
  container.className = className;
  const node = document.createTextNode('');
  container.appendChild(node);
  group.body.appendChild(container);
  group.textRun = { className, node };
  group.toolRun = null;
  return group.textRun;
}

function openToolRun(group, name, id) {
  const container = document.createElement('div');
  container.className = 'entry-tool';
  const title = document.createElement('div');
  title.className = 'tool-name';
  title.textContent = '⚙ ' + (name || 'tool') + (id ? ' (' + id + ')' : '');
  const args = document.createElement('div');
  args.className = 'tool-args';
  const node = document.createTextNode('');
  args.appendChild(node);
  container.append(title, args);
  group.body.appendChild(container);
  group.toolRun = { node };
  group.textRun = null;
}

function appendStreamLine(group, text, className) {
  const line = document.createElement('div');
  line.className = className;
  line.textContent = text;
  group.body.appendChild(line);
  group.textRun = null;
  group.toolRun = null;
}

function appendStreamChunk(group, chunk) {
  switch (chunk.type) {
    case 'text':
      openTextRun(group, 'entry-text').node.appendData(chunk.content || '');
      break;
    case 'thinking':
      openTextRun(group, 'entry-text entry-thinking').node.appendData(chunk.content || '');
      break;
    case 'tool_start':
      openToolRun(group, chunk.name, chunk.id);
      break;
    case 'tool_args':
      if (!group.toolRun) openToolRun(group, null, null);
      group.toolRun.node.appendData(chunk.content || '');
      break;
    case 'item_added':
      if (chunk.item && chunk.item.type === 'function_call') {
        openToolRun(group, chunk.item.name, chunk.item.call_id);
      } else {
        appendStreamLine(group, '[' + ((chunk.item && chunk.item.type) || 'item') + ']', 'entry-text entry-note');
      }
      break;
    case 'item_done':
    case 'done':
      group.textRun = null;
      group.toolRun = null;
      break;
    case 'usage':
      group.usageElement.textContent = 'Tokens: ' + fmtTokens(chunk.usage);
      break;
    case 'error':
      appendStreamLine(group, chunk.error || 'error', 'entry-text entry-error');
      break;
  }
}

function appendStreamFrame(frame) {
  let group = state.streamGroups.find(g => g.id === frame.id);
  if (!group) {
    const emptyState = el.streamOutput.querySelector('.empty-state');
    if (emptyState) emptyState.remove();
    group = createStreamGroup(frame);
    state.streamGroups.push(group);
    el.streamOutput.appendChild(group.element);
    while (state.streamGroups.length > MAX_STREAM_GROUPS) {
      state.streamGroups.shift().element.remove();
    }
    updateStreamCount();
  }

  for (const chunk of frame.chunks || []) {
    appendStreamChunk(group, chunk);
  }

  if (state.streamAutoScroll) el.streamOutput.scrollTop = el.streamOutput.scrollHeight;
}

// ========== RENDER: Stats ==========
function renderStats() {
  if (!state.stats) { el.statsCards.innerHTML = '<div class="empty-state"><div>Loading…</div></div>'; return; }
  const s = state.stats;
  const totalCost = s.totalCostUsd || 0;
  const costByModel = Object.entries(s.costByModel || {});

  const uptime = s.uptimeMs ? formatUptime(s.uptimeMs) : '—';
  const errorPct = (s.errorRate * 100).toFixed(1);

  el.statsCards.innerHTML = `
      <div class="stat-card"><div class="stat-label">Requests</div><div class="stat-value">${s.totalRequests}</div><div class="stat-sub">${s.successfulRequests} ok &middot; ${s.errorRequests} err${s.pendingRequests ? ` &middot; ${s.pendingRequests} pending` : ''}</div></div>
    <div class="stat-card"><div class="stat-label">Error Rate</div><div class="stat-value" style="color:${s.errorRate>0.1?'var(--danger)':'var(--success)'}">${errorPct}%</div></div>
    <div class="stat-card"><div class="stat-label">Latency</div><div class="stat-value">${fmtLatency(s.averageLatencyMs)}</div><div class="stat-sub">Recent 20: ${fmtLatency(s.recentLatencyMs)}</div></div>
    <div class="stat-card"><div class="stat-label">Tokens / Cost</div><div class="stat-value" style="font-size:18px">${s.totalTokens.input.toLocaleString()} in &middot; ${s.totalTokens.output.toLocaleString()} out</div><div class="stat-sub">Est. cost: ${fmtCost(totalCost)}</div></div>
    <div class="stat-card"><div class="stat-label">Uptime</div><div class="stat-value" style="font-size:20px">${uptime}</div></div>
    <div class="stat-card"><div class="stat-label">Buffer</div><div class="stat-value" style="font-size:20px">${s.bufferSize} / ${s.maxBufferSize}</div></div>
  `;

  let chartsHtml = '';
  if (Object.keys(s.requestsByModel).length > 0) {
    const maxM = Math.max(...Object.values(s.requestsByModel), 1);
    chartsHtml += '<div class="bar-chart"><h3>By Model</h3>';
    for (const [model, count] of Object.entries(s.requestsByModel).sort((a,b)=>b[1]-a[1])) {
      const pct = Math.round((count/maxM)*100);
      chartsHtml += `<div class="bar-row"><span class="bar-label">${escapeHtml(model)}</span><span class="bar-track"><span class="bar-fill" style="width:${pct}%"></span></span><span class="bar-value">${count}</span></div>`;
    }
    chartsHtml += '</div>';
  }
  if (Object.keys(s.requestsByRoute).length > 0) {
    const maxR = Math.max(...Object.values(s.requestsByRoute), 1);
    chartsHtml += '<div class="bar-chart"><h3>By Route</h3>';
    for (const [route, count] of Object.entries(s.requestsByRoute).sort((a,b)=>b[1]-a[1])) {
      const pct = Math.round((count/maxR)*100);
      chartsHtml += `<div class="bar-row"><span class="bar-label">${escapeHtml(route)}</span><span class="bar-track"><span class="bar-fill" style="width:${pct}%"></span></span><span class="bar-value">${count}</span></div>`;
    }
    chartsHtml += '</div>';
  }

  if (costByModel.length > 0) {
    const maxC = Math.max(...costByModel.map(([, cost]) => cost), 0.001);
    chartsHtml += '<div class="bar-chart"><h3>Cost by Model</h3>';
    for (const [model, cost] of [...costByModel].sort((a,b)=>b[1]-a[1])) {
      const pct = Math.round((cost/maxC)*100);
      chartsHtml += `<div class="bar-row"><span class="bar-label">${escapeHtml(model)}</span><span class="bar-track"><span class="bar-fill" style="width:${pct}%"></span></span><span class="bar-value">${fmtCost(cost)}</span></div>`;
    }
    chartsHtml += '</div>';
  }

  el.statsCharts.innerHTML = chartsHtml;
}

// ========== WebSocket ==========
let ws = null, wsReconnectTimer = null, wsReconnectDelay = 1000;
let statsDebounceTimer = null;

function connectWebSocket() {
  if (ws) { ws.onclose = null; ws.close(); }
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  try { ws = new WebSocket(protocol + '//' + location.host); } catch { scheduleReconnect(); return; }

  ws.onopen = () => { state.wsConnected = true; wsReconnectDelay = 1000; updateWsStatus(); };
  ws.onmessage = (e) => {
    try { const { type, data } = JSON.parse(e.data); handleWsMessage(type, data); } catch {}
  };
  ws.onclose = () => { state.wsConnected = false; updateWsStatus(); scheduleReconnect(); };
  ws.onerror = () => ws.close();
}

function scheduleReconnect() {
  if (wsReconnectTimer) return;
  wsReconnectTimer = setTimeout(() => {
    wsReconnectTimer = null;
    connectWebSocket();
    wsReconnectDelay = Math.min(wsReconnectDelay * 2, 30000);
  }, wsReconnectDelay);
}

function updateWsStatus() {
  const statusEl = el.wsStatus;
  if (state.wsConnected) {
    statusEl.className = 'ws-status connected';
    statusEl.querySelector('span').textContent = 'live';
  } else {
    statusEl.className = 'ws-status';
    statusEl.querySelector('span').textContent = 'offline';
  }
}

function refreshStatsDebounced() {
  clearTimeout(statsDebounceTimer);
  statsDebounceTimer = setTimeout(() => {
    apiGet('/__api/stats').then(s => { state.stats = s; renderStats(); }).catch(()=>{});
  }, 500);
}

function handleWsMessage(type, data) {
  switch (type) {
    case 'request-detail': {
      const existing = state.requests.findIndex(r => r.id === data.id);
      if (existing >= 0) state.requests[existing] = data;
      else state.requests.unshift(data);
      if (state.requests.length > 500) state.requests.length = 500;
      replaceCard(data);
      refreshStatsDebounced();
      if (state.autoScroll && !state.selectedId) selectRequest(data.id);
      break;
    }
    case 'stream-chunk': {
      appendStreamFrame(data);
      break;
    }
    case 'config-updated': {
      state.config = data.config;
      fillSettingsForm();
      toast('Settings saved');
      break;
    }
    case 'requests-cleared': {
      state.requests = []; state.selectedId = null; state.expandedId = null; state.replayDraft = {};
      selectedRequest = null;
      renderRequestList(); resetStream();
      el.detailEmpty.style.display = ''; el.detailContent.style.display = 'none';
      refreshStatsDebounced();
      toast('Requests cleared');
      break;
    }
  }
}

function selectRequest(id) {
  state.selectedId = id;
  const record = state.requests.find(r => r.id === id);
  if (record) replaceCard(record);
  updateSelectionUI();
  renderDetail(id);
}

async function loadRequestDetail(id) {
  const index = state.requests.findIndex(r => r.id === id);
  const existing = index >= 0 ? state.requests[index] : null;
  if (existing && (
    Object.prototype.hasOwnProperty.call(existing, 'requestBody') ||
    Object.prototype.hasOwnProperty.call(existing, 'requestBodyPreview')
  )) return existing;

  const detail = await apiGet('/__api/requests/' + encodeURIComponent(id));
  if (index >= 0) state.requests[index] = { ...existing, ...detail };
  return detail;
}

function displayedBody(record, target) {
  if (!record) return null;
  if (target === 'requestBody') {
    return (record.requestBodyTruncated || record.requestBodyDetailTruncated) ? record.requestBodyPreview : record.requestBody;
  }
  return (record.responseBodyTruncated || record.responseBodyDetailTruncated) ? record.responseBodyPreview : record.responseBody;
}

// ========== Actions ==========
const CARD_ACTIONS = {
  async replay(id) {
    try {
      const r = state.requests.find(item => item.id === id);
      if (!r) return;
      if (r.requestBodyTruncated) return toast('Replay unavailable: request capture was truncated', true);
      await doReplay(id, null, true);
    } catch (err) {
      toast('Unable to load request: ' + err.message, true);
    }
  },
  async 'replay-edit'(id) {
    try {
      const r = await loadRequestDetail(id);
      if (r.requestBodyTruncated || r.requestBodyDetailTruncated) {
        return toast('Edit unavailable: request body is larger than the detail limit', true);
      }
      state.replayingId = state.replayingId === id ? null : id;
      renderRequestList();
      if (state.replayingId) {
        setTimeout(() => {
          const ta = document.getElementById('replay-ta-' + id);
          if (ta) ta.focus();
        }, 50);
      }
    } catch (err) {
      toast('Unable to load request: ' + err.message, true);
    }
  },
  'replay-send'(id) {
    const ta = document.getElementById('replay-ta-' + id);
    if (!ta) return;
    let body;
    try { body = JSON.parse(ta.value); } catch { toast('Invalid JSON', true); return; }
    doReplay(id, body, false);
  },
  'replay-cancel'() {
    state.replayingId = null;
    renderRequestList();
  },
  detail(id) { selectRequest(id); },
};

async function doReplay(id, requestBody, useStoredRequest) {
  renderRequestList();
  try {
    // Always pass the source id so the server can re-use the headers the
    // original request was forwarded with, including edited replays.
    const payload = useStoredRequest ? { requestId: id } : { requestId: id, requestBody };
    await apiPost('/__api/replay', payload);
    state.replayingId = null;
    toast('Replay complete');
  } catch (err) {
    state.replayingId = null;
    renderRequestList();
    toast('Replay failed: ' + err.message, true);
  }
}

// ========== Settings ==========
function fillSettingsForm() {
  const cfg = state.config || {};
  const f = el.settingsForm;
  f.port.value = cfg.port || 3000;
  f.apiBase.value = cfg.apiBase || '';
  f.apiKey.value = '';
  f.apiKey.placeholder = cfg.hasApiKey ? 'Configured (leave blank to keep)' : 'sk-...';
  f.organization.value = cfg.organization || '';
  f.project.value = cfg.project || '';
  f.timeoutMs.value = cfg.timeoutMs || 300000;
  f.bodyLimit.value = cfg.bodyLimit || '10mb';
  f.logFile.value = cfg.logFile || 'proxy.log';
  f.ringBufferSize.value = cfg.ringBufferSize || 500;
  f.enableFileLogging.checked = cfg.enableFileLogging !== false;
}

async function saveSettings() {
  const f = el.settingsForm;
  const portChanged = parseInt(f.port.value) !== (state.config && state.config.port);
  const bodyLimitChanged = f.bodyLimit.value.trim() !== (state.config && state.config.bodyLimit);
  const data = {
    port: parseInt(f.port.value) || 3000,
    apiBase: f.apiBase.value.trim() || 'https://api.openai.com',
    organization: f.organization.value.trim(),
    project: f.project.value.trim(),
    timeoutMs: parseInt(f.timeoutMs.value) || 300000,
    bodyLimit: f.bodyLimit.value.trim() || '10mb',
    logFile: f.logFile.value.trim() || 'proxy.log',
    ringBufferSize: parseInt(f.ringBufferSize.value) || 500,
    enableFileLogging: f.enableFileLogging.checked,
  };
  if (f.apiKey.value) data.apiKey = f.apiKey.value;
  try {
    const result = await apiPut('/__api/config', data);
    state.config = result.config;
    toast('Settings saved');
    el.settingsModal.classList.remove('open');
    f.apiKey.value = '';
    if (portChanged || bodyLimitChanged) {
      setTimeout(() => toast('Port or body limit change requires restart', true), 3000);
    }
  } catch (err) { toast('Save failed: ' + err.message, true); }
}

// ========== Events ==========
document.addEventListener('DOMContentLoaded', () => {
  Promise.all([
    apiGet('/__api/requests?limit=200').catch(() => []),
    apiGet('/__api/stats').catch(() => null),
    apiGet('/__api/config').catch(() => null),
  ]).then(([requests, stats, config]) => {
    state.requests = requests;
    state.stats = stats;
    state.config = config;
    renderRequestList();
    renderStats();
    if (config) fillSettingsForm();
    connectWebSocket();
  });

  // Card click delegate
  el.requestList.addEventListener('click', (e) => {
    const action = e.target.dataset.action;
    const card = e.target.closest('.request-card');
    if (!card) return;
    const id = card.dataset.id;

    // Route through action table
    if (action && CARD_ACTIONS[action]) {
      e.stopPropagation();
      CARD_ACTIONS[action](id);
      return;
    }

    // Ignore clicks on action zones
    if (e.target.closest('.card-actions') || e.target.closest('.card-replay-editor')) return;

    // Single click: toggle expand. Double click: open detail.
    if (e.detail === 2) {
      selectRequest(id);
    } else {
      state.expandedId = state.expandedId === id ? null : id;
      state.selectedId = state.expandedId;
      const record = state.requests.find(r => r.id === id);
      if (record) replaceCard(record);
      updateSelectionUI();
    }
  });

  // Keep replay edits across re-renders
  el.requestList.addEventListener('input', (e) => {
    if (e.target.tagName !== 'TEXTAREA') return;
    const card = e.target.closest('.request-card');
    if (card) state.replayDraft[card.dataset.id] = e.target.value;
  });

  // Filter chips
  $('#filterBar').addEventListener('click', (e) => {
    const chip = e.target.closest('.filter-chip');
    if (!chip) return;
    const filterType = chip.dataset.filter;
    const filterValue = chip.dataset.value;
    chip.parentElement.querySelectorAll('.filter-chip').forEach(c => c.classList.remove('active'));
    chip.classList.add('active');
    state.filters[filterType] = filterValue;
    renderRequestList();
  });

  el.searchInput.addEventListener('input', () => renderRequestList());

  $('#autoScrollBtn').addEventListener('click', function () {
    state.autoScroll = !state.autoScroll;
    this.textContent = state.autoScroll ? 'Auto' : 'Manual';
  });

  $('#clearBtn').addEventListener('click', async () => {
    if (!confirm('Clear all requests?')) return;
    try { await apiDelete('/__api/requests'); } catch (err) { toast('Clear failed: ' + err.message, true); }
  });

  // Tabs
  $$('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      $$('.tab-btn').forEach(b => b.classList.remove('active'));
      $$('.tab-content').forEach(c => c.classList.remove('active'));
      btn.classList.add('active');
      $('#tab-' + btn.dataset.tab).classList.add('active');
    });
  });

  // Pretty/Raw toggle
  document.addEventListener('click', (e) => {
    if (!e.target.classList.contains('mode-btn')) return;
    const target = e.target.dataset.target;
    const mode = e.target.dataset.mode;
    state.bodyModes[target] = mode;
    const parent = e.target.closest('.detail-body');
    parent.querySelectorAll('.mode-btn').forEach(b => b.classList.remove('active'));
    e.target.classList.add('active');
    const body = displayedBody(selectedRequest, target);
    renderBodyContent(target, body);
  });

  // Copy buttons
  document.addEventListener('click', (e) => {
    if (!e.target.classList.contains('copy-btn')) return;
    const target = e.target.dataset.target;
    const body = displayedBody(selectedRequest, target);
    const text = typeof body === 'string' ? body : JSON.stringify(body, null, 2);
    navigator.clipboard.writeText(text || '').then(() => toast('Copied')).catch(() => toast('Copy failed', true));
  });

  // Settings modal
  $('#settingsBtn').addEventListener('click', () => { fillSettingsForm(); el.settingsModal.classList.add('open'); });
  $('#closeSettingsBtn').addEventListener('click', () => el.settingsModal.classList.remove('open'));
  $('#cancelSettingsBtn').addEventListener('click', () => el.settingsModal.classList.remove('open'));
  el.settingsModal.addEventListener('click', (e) => { if (e.target === el.settingsModal) el.settingsModal.classList.remove('open'); });

  const portInput = el.settingsForm.querySelector('[name="port"]');
  portInput.addEventListener('input', () => {
    el.portWarning.style.display = (parseInt(portInput.value) !== (state.config && state.config.port)) ? '' : 'none';
  });
  el.settingsForm.querySelector('[name="bodyLimit"]').addEventListener('input', function () {
    el.portWarning.style.display = (this.value.trim() !== (state.config && state.config.bodyLimit)) ? '' : 'none';
  });

  $('#saveSettingsBtn').addEventListener('click', saveSettings);

  // Stream controls
  $('#streamClearBtn').addEventListener('click', resetStream);
  $('#streamAutoScrollBtn').addEventListener('click', function () {
    state.streamAutoScroll = !state.streamAutoScroll;
    this.textContent = state.streamAutoScroll ? 'Scroll' : 'Manual';
  });

  // Esc to dismiss
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { el.settingsModal.classList.remove('open'); state.replayingId = null; renderRequestList(); }
  });

  // Fallback polling (reduced frequency)
  setInterval(() => {
    if (!state.wsConnected) refreshStatsDebounced();
  }, 60000);
});
