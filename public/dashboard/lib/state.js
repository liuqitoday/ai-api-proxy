// Dashboard state: the single mutable store for the client. Modules read it;
// only the owning module for a concern mutates its slice.
export const MAX_STREAM_GROUPS = 30;

export const state = {
  requests: [],
  selectedId: null,
  expandedId: null,
  // Full record of the selected request (detail payload), used by the body
  // mode toggle and the copy buttons.
  selectedRecord: null,
  stats: null,
  config: null,
  routes: [],
  streamGroups: [],
  wsConnected: false,
  autoScroll: true,
  streamAutoScroll: true,
  bodyModes: { requestBody: 'pretty', responseBody: 'pretty' },
  filters: { route: '', status: '' },
  replayingId: null,
  replayDraft: {},
};

// How many records the client keeps. The server owns this bound
// (`ringBufferSize` in the config schema); the constant is only a fallback for
// when the config request failed, so a long session cannot grow without limit.
const FALLBACK_REQUEST_CAP = 500;

export function requestCap() {
  const configured = state.config && state.config.ringBufferSize;
  return Number.isInteger(configured) && configured > 0 ? configured : FALLBACK_REQUEST_CAP;
}
