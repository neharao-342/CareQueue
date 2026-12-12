// Small, optional WebSocket transport. Only invalidation events are sent;
// authoritative patient data still comes from GET /api/display.
export function attachDisplaySocket(server, WebSocketServer) {
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 1024 });
  wss.on('error', error => console.warn('WebSocket server:', error.message));
  wss.on('connection', (socket, request) => {
    socket.on('error', () => socket.terminate());
    // Browser connections must be same-origin. Non-browser clients may omit Origin.
    const origin = request.headers.origin;
    if (origin && origin !== `http://${request.headers.host}`) {
      socket.close(1008, 'Origin not allowed');
    }
  });
  function broadcast() {
    for (const socket of wss.clients) {
      if (socket.readyState === 1) {
        try { socket.send(JSON.stringify({ type: 'queue-changed' }), error => {
          if (error) socket.terminate();
        }); } catch { socket.terminate(); }
      }
    }
  }
  function close() {
    for (const socket of wss.clients) socket.terminate();
    return new Promise(resolve => wss.close(resolve));
  }
  return { broadcast, close };
}
