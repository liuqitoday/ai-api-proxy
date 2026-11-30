// Canonical registry of the AI API routes this proxy speaks.
//
// This module is the single source of truth for route semantics: the upstream
// path, the human label, the protocol family, the shape of errors returned in
// that protocol, and the SSE parsers used for live display and for assembling
// streamed responses. Anything else that needs to know about routes must import
// from here; no other module may branch on route paths.
//
// Dependency direction: this module imports no HTTP, store, or config code.
const {
  assembleAnthropicMessageStream,
  assembleChatCompletionStream,
  assembleResponsesStream,
  parseAnthropicStreamChunks,
  parseChatCompletionsStreamChunks,
  parseResponsesStreamChunks,
} = require('./sse');

// Protocol families fix the client-facing error envelope and the card identity
// used by the dashboard.
const PROTOCOLS = {
  anthropic: {
    cardClass: 'messages',
    errorBody(message) {
      return { type: 'error', error: { type: 'invalid_request_error', message } };
    },
  },
  openai: {
    cardClass: null,
    errorBody(message) {
      return { error: { message, type: 'invalid_request_error', code: null } };
    },
  },
};

/**
 * @typedef {Object} RouteDefinition
 * @property {string} route - upstream and local path, e.g. '/v1/messages'
 * @property {string} label - human label used in logs and dashboard chips
 * @property {string} protocol - 'anthropic' | 'openai'
 * @property {string} cardClass - dashboard card identity
 * @property {Function} errorBody - (message) => protocol-shaped error body
 * @property {Function|null} assembleStream - raw SSE text => assembled body or null
 * @property {Function|null} parseStreamChunks - SSE line => iterable of live chunks
 */

/** @type {RouteDefinition[]} */
const ROUTES = Object.freeze([
  Object.freeze({
    route: '/v1/messages',
    label: 'Anthropic Messages',
    protocol: 'anthropic',
    cardClass: PROTOCOLS.anthropic.cardClass,
    errorBody: PROTOCOLS.anthropic.errorBody,
    assembleStream: assembleAnthropicMessageStream,
    parseStreamChunks: parseAnthropicStreamChunks,
  }),
  Object.freeze({
    route: '/v1/responses',
    label: 'OpenAI Responses',
    protocol: 'openai',
    cardClass: 'responses',
    errorBody: PROTOCOLS.openai.errorBody,
    assembleStream: assembleResponsesStream,
    parseStreamChunks: parseResponsesStreamChunks,
  }),
  Object.freeze({
    route: '/v1/chat/completions',
    label: 'Chat Completions',
    protocol: 'openai',
    cardClass: 'chat-completions',
    errorBody: PROTOCOLS.openai.errorBody,
    assembleStream: assembleChatCompletionStream,
    parseStreamChunks: parseChatCompletionsStreamChunks,
  }),
]);

const BY_ROUTE = new Map(ROUTES.map(def => [def.route, def]));

// Named route sets used by capability profiles (legacy entry points). They live
// here because the registry is the only module allowed to know route paths.
const ROUTE_GROUPS = Object.freeze({
  all: Object.freeze(ROUTES.map(def => def.route)),
  anthropic: Object.freeze(['/v1/messages']),
  openai: Object.freeze(['/v1/responses', '/v1/chat/completions']),
});

function routesInGroup(name) {
  const group = ROUTE_GROUPS[name];
  if (!group) throw new Error(`unknown route group: ${name}`);
  return [...group];
}

/** @returns {RouteDefinition|null} */
function getRoute(path) {
  return BY_ROUTE.get(path) || null;
}

/** @returns {RouteDefinition[]} */
function allRoutes() {
  return [...ROUTES];
}

// Protocol-shaped error body for a route path. Unknown paths fall back to the
// generic shape so rejected requests never get an HTML stack trace.
function errorBodyForRoute(path, message) {
  const def = getRoute(path);
  return def ? def.errorBody(message) : { error: message };
}

// Studio "short route" labels used by dashboard chips and card headers.
const SHORT_LABELS = Object.freeze({
  '/v1/messages': 'Messages',
  '/v1/responses': 'Responses',
  '/v1/chat/completions': 'Chat',
});

function shortLabel(route) {
  return SHORT_LABELS[route] || route;
}

/**
 * The route information the dashboard needs: identity, display names and the
 * CSS class that colours a card. The dashboard must not hard-code route paths
 * or protocol names, so this catalog is served to it.
 * @returns {Array<{route: string, label: string, shortLabel: string, cardClass: string}>}
 */
function clientCatalog() {
  return ROUTES.map(definition => ({
    route: definition.route,
    label: definition.label,
    shortLabel: shortLabel(definition.route),
    cardClass: definition.cardClass,
  }));
}

module.exports = {
  ROUTES,
  getRoute,
  allRoutes,
  routesInGroup,
  errorBodyForRoute,
  shortLabel,
  clientCatalog,
};
