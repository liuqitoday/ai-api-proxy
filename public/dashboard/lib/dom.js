// Element lookup, resolved once at module load. The dashboard page is static
// markup, so a missing element is a programming error, not a runtime state.
export const $ = selector => document.querySelector(selector);
export const $$ = selector => document.querySelectorAll(selector);

export const el = {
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
  filterBar: $('#filterBar'),
  routeFilters: $('#routeFilters'),
  settingsModal: $('#settingsModal'),
  settingsForm: $('#settingsForm'),
  settingsFields: $('#settingsFields'),
  restartWarning: $('#restartWarning'),
};

// Visibility is a class, not an inline style, so all styling stays in the
// stylesheet and the CSP can forbid inline styles.
export function setVisible(element, visible) {
  if (element) element.classList.toggle('is-hidden', !visible);
}
