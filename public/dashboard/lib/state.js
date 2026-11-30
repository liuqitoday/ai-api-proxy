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
