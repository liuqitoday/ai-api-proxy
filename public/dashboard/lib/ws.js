// WebSocket client for the dashboard push channel. Owns connection lifecycle
// and reconnection; message semantics belong to the handler registered by the
// composition root.
import { el } from './dom.js';
import { state } from './state.js';

const INITIAL_DELAY_MS = 1000;
const MAX_DELAY_MS = 30000;

let socket = null;
let reconnectTimer = null;
let reconnectDelay = INITIAL_DELAY_MS;
let messageHandler = () => {};

export function onMessage(handler) {
  messageHandler = handler;
}

function updateStatus() {
  if (state.wsConnected) {
    el.wsStatus.className = 'ws-status connected';
    el.wsStatus.querySelector('.ws-label').textContent = 'live';
  } else {
    el.wsStatus.className = 'ws-status';
    el.wsStatus.querySelector('.ws-label').textContent = 'offline';
  }
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
    reconnectDelay = Math.min(reconnectDelay * 2, MAX_DELAY_MS);
  }, reconnectDelay);
}

export function connect() {
  if (socket) {
    socket.onclose = null;
    socket.close();
  }
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  try {
    socket = new WebSocket(protocol + '//' + location.host);
  } catch {
    scheduleReconnect();
    return;
  }

  socket.onopen = () => {
    state.wsConnected = true;
    reconnectDelay = INITIAL_DELAY_MS;
    updateStatus();
  };
  socket.onmessage = event => {
    try {
      const { type, data } = JSON.parse(event.data);
      messageHandler(type, data);
    } catch {
      // A malformed frame must not break the live connection.
    }
  };
  socket.onclose = () => {
    state.wsConnected = false;
    updateStatus();
    scheduleReconnect();
  };
  socket.onerror = () => socket.close();
}
