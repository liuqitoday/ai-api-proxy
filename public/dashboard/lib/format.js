// Formatting helpers shared by every dashboard panel. Pure functions: no DOM,
// no state. Every number rendered here was computed by the server, so panels
// never disagree about the same exchange.

export function fmtCost(cost) {
  if (cost == null) return '—';
  if (cost < 0.001) return '<$0.001';
  if (cost < 0.01) return '$' + cost.toFixed(4);
  return '$' + cost.toFixed(cost < 1 ? 3 : 2);
}

export function fmtTime(ts) {
  return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false });
}

export function fmtDateTime(ts) {
  return new Date(ts).toLocaleString('zh-CN');
}

export function fmtLatency(ms) {
  if (ms == null) return '—';
  if (ms < 1000) return ms + 'ms';
  if (ms < 10000) return (ms / 1000).toFixed(1) + 's';
  return Math.round(ms / 1000) + 's';
}

export function fmtTokens(tu) {
  if (!tu) return '—';
  const parts = [];
  if (tu.input_tokens > 0) parts.push('in:' + tu.input_tokens);
  if (tu.output_tokens > 0) parts.push('out:' + tu.output_tokens);
  return parts.join('  ') || '—';
}

export function formatUptime(ms) {
  const s = Math.floor(ms / 1000), m = Math.floor(s / 60), h = Math.floor(m / 60);
  if (h > 0) return h + 'h ' + (m % 60) + 'm';
  if (m > 0) return m + 'm ' + (s % 60) + 's';
  return s + 's';
}

export function latencyClass(ms) {
  if (!ms) return '';
  if (ms < 500) return 'latency-fast';
  if (ms < 2000) return 'latency-mid';
  return 'latency-slow';
}

export function statusData(st) {
  if (!st) return { icon: '●', cls: '' };
  if (st >= 200 && st < 300) return { icon: '●', cls: 'ok' };
  if (st >= 400 && st < 500) return { icon: '△', cls: 'warn' };
  return { icon: '✕', cls: 'err' };
}

export function escapeHtml(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
