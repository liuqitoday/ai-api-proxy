// List filtering. The filter bar and the search box are the only inputs; the
// state holds the chosen route and status groups.
import { el } from './dom.js';
import { state } from './state.js';

export function applyFilters(records) {
  const { route, status } = state.filters;
  const query = (el.searchInput.value || '').toLowerCase();
  let result = records;

  if (route) result = result.filter(record => record.route === route);

  if (status === '2xx') {
    result = result.filter(record => record.responseStatus >= 200 && record.responseStatus < 300);
  } else if (status === '4xx/5xx') {
    result = result.filter(record => !record.responseStatus || record.responseStatus >= 400);
  }

  if (query) {
    result = result.filter(record =>
      (record.model || '').toLowerCase().includes(query) ||
      (record.route || '').toLowerCase().includes(query),
    );
  }

  return result;
}
