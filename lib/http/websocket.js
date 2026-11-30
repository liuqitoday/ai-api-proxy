// WebSocket hub: a single "one message per topic" push channel for the
// dashboard. The hub owns connection admission (loopback + same origin),
// slow-client eviction and broadcast fan-out. Nothing else in the app talks to
// WebSocket clients directly.
const { WebSocketServer } = require('ws');
const { isTrustedLocalRequest, isSameOriginWebSocket } = require('./security');

const MAX_PAYLOAD_BYTES = 64 * 1024;
const MAX_BUFFERED_BYTES = 1024 * 1024;

function createHub(server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD_BYTES });
  const clients = new Set();

  server.on('upgrade', (req, socket, head) => {
    if (!isTrustedLocalRequest(req) || req.url !== '/' || !isSameOriginWebSocket(req)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
  });

  wss.on('connection', ws => {
    clients.add(ws);
    ws.on('close', () => clients.delete(ws));
    ws.on('error', () => clients.delete(ws));
  });

  function broadcast(type, data) {
    const message = JSON.stringify({ type, data });
    for (const ws of clients) {
      if (ws.readyState !== 1) continue;
      // A client that cannot keep up is dropped rather than allowed to grow the
      // server's memory.
      if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
        ws.terminate();
        continue;
      }
      try {
        ws.send(message);
      } catch {
        ws.terminate();
      }
    }
  }

  async function close() {
    for (const client of clients) client.terminate();
    clients.clear();
    await new Promise(resolve => wss.close(() => resolve()));
  }

  return { wss, broadcast, close };
}

module.exports = { createHub, MAX_PAYLOAD_BYTES, MAX_BUFFERED_BYTES };
