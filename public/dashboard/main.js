// Dashboard composition root.
//
// Everything imported here is a focused module (formatting, API access, state,
// cards, detail, stream, stats, filters, settings, WebSocket). This file wires
// them: initial load, event delegation and message dispatch. It owns no
// rendering and no business logic of its own.
import { api } from './lib/api.js';
import { el, $, $$, setVisible } from './lib/dom.js';
import { state, requestCap } from './lib/state.js';
import { toast } from './lib/toast.js';
import { renderRequestList, replaceCard, updateSelectionUI } from './lib/cards.js';
import { renderBodyContent, selectRequest, displayedBody } from './lib/detail.js';
import { appendStreamFrame, resetStream } from './lib/stream.js';
import { refreshStatsDebounced, renderStats } from './lib/stats.js';
import { CARD_ACTIONS } from './lib/actions.js';
import { fillSettingsForm, saveSettings, updateRestartWarning } from './lib/settings.js';
import { bindFilterBar, renderRouteFilters } from './lib/filter-bar.js';
import { connect, onMessage } from './lib/ws.js';
import { loadRouteCatalog } from './lib/routes.js';

function handleWsMessage(type, data) {
  switch (type) {
    case 'request-detail': {
      const existing = state.requests.findIndex(record => record.id === data.id);
      if (existing >= 0) state.requests[existing] = data;
      else state.requests.unshift(data);
      const cap = requestCap();
      if (state.requests.length > cap) state.requests.length = cap;
      replaceCard(data);
      refreshStatsDebounced();
      if (state.autoScroll && !state.selectedId) selectRequest(data.id);
      break;
    }
    case 'stream-chunk':
      appendStreamFrame(data);
      break;
    case 'config-updated':
      state.config = data.config;
      fillSettingsForm();
      break;
    case 'requests-cleared':
      state.requests = [];
      state.selectedId = null;
      state.expandedId = null;
      state.replayDraft = {};
      state.selectedRecord = null;
      renderRequestList();
      resetStream();
      setVisible(el.detailEmpty, true);
      setVisible(el.detailContent, false);
      refreshStatsDebounced();
      toast('Requests cleared');
      break;
  }
}

function bindCardList() {
  el.requestList.addEventListener('click', event => {
    const action = event.target.dataset.action;
    const card = event.target.closest('.request-card');
    if (!card) return;
    const id = card.dataset.id;

    if (action && CARD_ACTIONS[action]) {
      event.stopPropagation();
      CARD_ACTIONS[action](id);
      return;
    }

    if (event.target.closest('.card-actions') || event.target.closest('.card-replay-editor')) return;

    // Single click expands a card; double click opens the detail panel.
    if (event.detail === 2) {
      selectRequest(id);
    } else {
      state.expandedId = state.expandedId === id ? null : id;
      state.selectedId = state.expandedId;
      const record = state.requests.find(entry => entry.id === id);
      if (record) replaceCard(record);
      updateSelectionUI();
    }
  });

  // Keep replay edits across re-renders.
  el.requestList.addEventListener('input', event => {
    if (event.target.tagName !== 'TEXTAREA') return;
    const card = event.target.closest('.request-card');
    if (card) state.replayDraft[card.dataset.id] = event.target.value;
  });
}

function bindSearchAndToolbar() {
  el.searchInput.addEventListener('input', () => renderRequestList());

  $('#autoScrollBtn').addEventListener('click', function () {
    state.autoScroll = !state.autoScroll;
    this.textContent = state.autoScroll ? 'Auto' : 'Manual';
  });

  $('#clearBtn').addEventListener('click', async () => {
    if (!confirm('Clear all requests?')) return;
    try {
      await api.clearRequests();
    } catch (err) {
      toast('Clear failed: ' + err.message, true);
    }
  });
}

function bindTabs() {
  $$('.tab-btn').forEach(button => {
    button.addEventListener('click', () => {
      $$('.tab-btn').forEach(other => other.classList.remove('active'));
      $$('.tab-content').forEach(content => content.classList.remove('active'));
      button.classList.add('active');
      $('#tab-' + button.dataset.tab).classList.add('active');
    });
  });
}

function bindDetailActions() {
  document.addEventListener('click', event => {
    if (!event.target.classList.contains('mode-btn')) return;
    const target = event.target.dataset.target;
    state.bodyModes[target] = event.target.dataset.mode;
    const parent = event.target.closest('.detail-body');
    parent.querySelectorAll('.mode-btn').forEach(button => button.classList.remove('active'));
    event.target.classList.add('active');
    renderBodyContent(target, displayedBody(state.selectedRecord, target));
  });

  document.addEventListener('click', event => {
    if (!event.target.classList.contains('copy-btn')) return;
    const target = event.target.dataset.target;
    const body = displayedBody(state.selectedRecord, target);
    const text = typeof body === 'string' ? body : JSON.stringify(body, null, 2);
    navigator.clipboard.writeText(text || '')
      .then(() => toast('Copied'))
      .catch(() => toast('Copy failed', true));
  });
}

function bindSettings() {
  $('#settingsBtn').addEventListener('click', () => {
    fillSettingsForm();
    el.settingsModal.classList.add('open');
  });
  $('#closeSettingsBtn').addEventListener('click', () => el.settingsModal.classList.remove('open'));
  $('#cancelSettingsBtn').addEventListener('click', () => el.settingsModal.classList.remove('open'));
  el.settingsModal.addEventListener('click', event => {
    if (event.target === el.settingsModal) el.settingsModal.classList.remove('open');
  });
  el.settingsForm.addEventListener('input', updateRestartWarning);
  $('#saveSettingsBtn').addEventListener('click', saveSettings);
}

function bindStreamControls() {
  $('#streamClearBtn').addEventListener('click', resetStream);
  $('#streamAutoScrollBtn').addEventListener('click', function () {
    state.streamAutoScroll = !state.streamAutoScroll;
    this.textContent = state.streamAutoScroll ? 'Scroll' : 'Manual';
  });
}

function bindKeyboard() {
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    el.settingsModal.classList.remove('open');
    state.replayingId = null;
    renderRequestList();
  });
}

function bindFallbackPolling() {
  // The WebSocket is the primary update channel; this only covers a dropped
  // connection while it reconnects.
  setInterval(() => {
    if (!state.wsConnected) refreshStatsDebounced();
  }, 60000);
}

async function bootstrap() {
  const [requests, stats, config] = await Promise.all([
    api.requests(200).catch(() => []),
    api.stats().catch(() => null),
    api.config().catch(() => null),
  ]);
  state.requests = requests;
  state.stats = stats;
  state.config = config;
  await loadRouteCatalog();

  renderRouteFilters();
  renderRequestList();
  renderStats();
  if (config) fillSettingsForm();

  onMessage(handleWsMessage);
  connect();
}

document.addEventListener('DOMContentLoaded', () => {
  bindFilterBar();
  bindCardList();
  bindSearchAndToolbar();
  bindTabs();
  bindDetailActions();
  bindSettings();
  bindStreamControls();
  bindKeyboard();
  bindFallbackPolling();
  bootstrap();
});