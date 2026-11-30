// Filter bar: route chips are generated from the server's route catalog, so a
// new route appears here without editing markup. Only chips of the same filter
// group are deactivated when one is chosen.
import { el } from './dom.js';
import { state } from './state.js';
import { renderRequestList } from './cards.js';

export function renderRouteFilters() {
  const chips = [
    { value: '', label: 'All' },
    ...state.routes.map(route => ({ value: route.route, label: route.shortLabel })),
  ];
  el.routeFilters.innerHTML = chips
    .map(chip => `<span class="filter-chip${chip.value === state.filters.route ? ' active' : ''}" data-filter="route" data-value="${escapeAttr(chip.value)}">${escapeAttr(chip.label)}</span>`)
    .join('');
}

function escapeAttr(value) {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

export function bindFilterBar() {
  el.filterBar.addEventListener('click', event => {
    const chip = event.target.closest('.filter-chip');
    if (!chip) return;
    const filterType = chip.dataset.filter;
    const filterValue = chip.dataset.value;
    for (const sibling of chip.parentElement.querySelectorAll(`.filter-chip[data-filter="${filterType}"]`)) {
      sibling.classList.remove('active');
    }
    chip.classList.add('active');
    state.filters[filterType] = filterValue;
    renderRequestList();
  });
}
