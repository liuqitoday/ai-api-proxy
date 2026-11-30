// Route identity for the dashboard, loaded from the server's protocol registry
// (`GET /__api/routes`). The dashboard never hard-codes route paths, display
// names or card classes.
import { api } from './api.js';
import { state } from './state.js';

export async function loadRouteCatalog() {
  try {
    state.routes = await api.routes();
  } catch {
    state.routes = [];
  }
  return state.routes;
}

function routeEntry(route) {
  return state.routes.find(entry => entry.route === route) || null;
}

export function cardClassFor(route) {
  const entry = routeEntry(route);
  return entry ? entry.cardClass : '';
}

export function shortRoute(route) {
  const entry = routeEntry(route);
  return entry ? entry.shortLabel : route;
}
