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
  const rateClass = stats.errorRate > 0.1 ? 'error-rate-danger' : 'error-rate-ok';

  el.statsCards.innerHTML = `
      <div class="stat-card"><div class="stat-label">Requests</div><div class="stat-value">${stats.totalRequests}</div><div class="stat-sub">${stats.successfulRequests} ok &middot; ${stats.errorRequests} err${stats.pendingRequests ? ` &middot; ${stats.pendingRequests} pending` : ''}</div></div>
    <div class="stat-card"><div class="stat-label">Error Rate</div><div class="stat-value ${rateClass}">${errorPercent}%</div></div>
    <div class="stat-card"><div class="stat-label">Latency</div><div class="stat-value">${fmtLatency(stats.averageLatencyMs)}</div><div class="stat-sub">Recent 20: ${fmtLatency(stats.recentLatencyMs)}</div></div>
    <div class="stat-card"><div class="stat-label">Tokens / Cost</div><div class="stat-value stat-value-sm">${stats.totalTokens.input.toLocaleString()} in &middot; ${stats.totalTokens.output.toLocaleString()} out</div><div class="stat-sub">Est. cost: ${fmtCost(totalCost)}</div></div>
    <div class="stat-card"><div class="stat-label">Uptime</div><div class="stat-value stat-value-md">${uptime}</div></div>
    <div class="stat-card"><div class="stat-label">Buffer</div><div class="stat-value stat-value-md">${stats.bufferSize} / ${stats.maxBufferSize}</div></div>
  `;

  const charts = [
    barChart('By Model', Object.entries(stats.requestsByModel || {}), count => count),
    barChart('By Route', Object.entries(stats.requestsByRoute || {}), count => count),
    barChart('Cost by Model', Object.entries(stats.costByModel || {}), fmtCost),
  ].filter(Boolean);

  el.statsCharts.replaceChildren(...charts);
}

// Bar geometry is the only dynamic style in the dashboard. It is applied through
// CSSOM (element.style) rather than a style attribute, so the Content-Security-
// Policy can reject inline styles while charts still scale.
function barChart(title, entries, formatValue) {
  if (entries.length === 0) return null;
  const isCost = formatValue === fmtCost;
  const max = Math.max(...entries.map(entry => entry[1]), isCost ? 0.001 : 1);

  const chart = document.createElement('div');
  chart.className = 'bar-chart';
  const heading = document.createElement('h3');
  heading.textContent = title;
  chart.appendChild(heading);

  for (const [label, value] of [...entries].sort((a, b) => b[1] - a[1])) {
    const percent = Math.round((value / max) * 100);
    const row = document.createElement('div');
    row.className = 'bar-row';

    const labelNode = document.createElement('span');
    labelNode.className = 'bar-label';
    labelNode.textContent = label;

    const track = document.createElement('span');
    track.className = 'bar-track';
    const fill = document.createElement('span');
    fill.className = 'bar-fill';
    fill.style.width = percent + '%';
    track.appendChild(fill);

    const valueNode = document.createElement('span');
    valueNode.className = 'bar-value';
    valueNode.textContent = formatValue(value);

    row.append(labelNode, track, valueNode);
    chart.appendChild(row);
  }

  return chart;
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
