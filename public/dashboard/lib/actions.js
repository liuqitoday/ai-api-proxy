// Card actions (replay, edit-replay, selection). The action names are the
// `data-action` values in the card markup.
import { api } from './api.js';
import { state } from './state.js';
import { renderRequestList } from './cards.js';
import { loadRequestDetail, selectRequest } from './detail.js';
import { toast } from './toast.js';

export async function doReplay(id, requestBody, useStoredRequest) {
  renderRequestList();
  try {
    // Always pass the source id so the server can reuse the headers the original
    // request was forwarded with, including edited replays.
    const payload = useStoredRequest ? { requestId: id } : { requestId: id, requestBody };
    await api.replay(payload);
    state.replayingId = null;
    toast('Replay complete');
  } catch (err) {
    state.replayingId = null;
    renderRequestList();
    toast('Replay failed: ' + err.message, true);
  }
}

export const CARD_ACTIONS = {
  async replay(id) {
    const record = state.requests.find(entry => entry.id === id);
    if (!record) return;
    if (record.requestBodyTruncated) {
      return toast('Replay unavailable: request capture was truncated', true);
    }
    await doReplay(id, null, true);
  },

  async 'replay-edit'(id) {
    try {
      const record = await loadRequestDetail(id);
      if (record.requestBodyTruncated || record.requestBodyDetailTruncated) {
        return toast('Edit unavailable: request body is larger than the detail limit', true);
      }
      state.replayingId = state.replayingId === id ? null : id;
      renderRequestList();
      if (state.replayingId) {
        setTimeout(() => {
          const textarea = document.getElementById('replay-ta-' + id);
          if (textarea) textarea.focus();
        }, 50);
      }
    } catch (err) {
      toast('Unable to load request: ' + err.message, true);
    }
  },

  'replay-send'(id) {
    const textarea = document.getElementById('replay-ta-' + id);
    if (!textarea) return;
    let body;
    try {
      body = JSON.parse(textarea.value);
    } catch {
      toast('Invalid JSON', true);
      return;
    }
    doReplay(id, body, false);
  },

  'replay-cancel'() {
    state.replayingId = null;
    renderRequestList();
  },

  detail(id) {
    selectRequest(id);
  },
};
