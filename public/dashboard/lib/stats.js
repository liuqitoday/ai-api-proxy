// Stats panel. Every value is computed by the server; this module only formats
// the snapshot it is given and renders the distribution bars.
import { api } from './api.js';
import { el } from './dom.js';
import { state } from './state.js';
import { escapeHtml, fmtCost, fmtLatency, formatUptime } from './format.js';

let debounceTimer = null;

export function renderStats() {
  if (!state.stats) {
    el.statsCards.innerHTML = '<div class="empty-state"><div>Loading…</div></div>';
    return;
  }
  const stats = state.stats;
  const totalCost = stats.totalCostUsd || 0;
  const uptime = stats.uptimeMs ? formatUptime(stats.uptimeMs) : '—';
  const errorPercent = (stats.errorRate * 100).toFixed(1);

  el.statsCards.innerHTML = `
      <div class="stat-card"><div class="stat-label">Requests</div><div class="stat-value">${stats.totalRequests}</div><div class="stat-sub">${stats.successfulRequests} ok &middot; ${stats.errorRequests} err${stats.pendingRequests ? ` &middot; ${stats.pendingRequests} pending` : ''}</div></div>
    <div class="stat-card"><div class="stat-label">Error Rate</div><div class="stat-value" style="color:${stats.errorRate > 0.1 ? 'var(--danger)' : 'var(--success)'}">${errorPercent}%</div></div>
    <div class="stat-card"><div class="stat-label">Latency</div><div class="stat-value">${fmtLatency(stats.averageLatencyMs)}</div><div class="stat-sub">Recent 20: ${fmtLatency(stats.recentLatencyMs)}</div></div>
    <div class="stat-card"><div class="stat-label">Tokens / Cost</div><div class="stat-value" style="font-size:18px">${stats.totalTokens.input.toLocaleString()} in &middot; ${stats.totalTokens.output.toLocaleString()} out</div><div class="stat-sub">Est. cost: ${fmtCost(totalCost)}</div></div>
    <div class="stat-card"><div class="stat-label">Uptime</div><div class="stat-value" style="font-size:20px">${uptime}</div></div>
    <div class="stat-card"><div class="stat-label">Buffer</div><div class="stat-value" style="font-size:20px">${stats.bufferSize} / ${stats.maxBufferSize}</div></div>
  `;

  el.statsCharts.innerHTML = renderBarCharts(stats);
}

function barChart(title, entries, formatValue) {
  if (entries.length === 0) return '';
  const max = Math.max(...entries.map(entry => entry[1]), formatValue === fmtCost ? 0.001 : 1);
  const rows = entries
    .sort((a, b) => b[1] - a[1])
    .map(([label, value]) => {
      const percent = Math.round((value / max) * 100);
      return `<div class="bar-row"><span class="bar-label">${escapeHtml(label)}</span><span class="bar-track"><span class="bar-fill" style="width:${percent}%"></span></span><span class="bar-value">${formatValue(value)}</span></div>`;
    })
    .join('');
  return `<div class="bar-chart"><h3>${title}</h3>${rows}</div>`;
}

function renderBarCharts(stats) {
  return [
    barChart('By Model', Object.entries(stats.requestsByModel || {}), count => count),
    barChart('By Route', Object.entries(stats.requestsByRoute || {}), count => count),
    barChart('Cost by Model', Object.entries(stats.costByModel || {}), fmtCost),
  ].join('');
}

export function refreshStatsDebounced() {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(async () => {
    try {
      state.stats = await api.stats();
      renderStats();
    } catch {
      // Polling failure is not fatal: the next push or poll retries.
    }
  }, 500);
}
