import { existsSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { attachDisplaySocket } from './realtime.js';

const routerUrl = new URL('../output/api/v1/appointments/end-points.js', import.meta.url);
if (!existsSync(routerUrl)) {
  console.error('Generated routes missing. Run npm run generate first.');
  process.exit(1);
}
const { default: generatedRouter } = await import(routerUrl.href);
let WebSocketServer;
try {
  ({ WebSocketServer } = await import('ws'));
} catch (error) {
  console.warn('Optional ws unavailable; display will use HTTP polling.', error.message);
}
let realtime;
const app = createApp(generatedRouter, () => realtime?.broadcast());
const port = Number(process.env.PORT ?? 3000);
const server = serve({
  fetch: app.fetch,
  port,
  hostname: process.env.RENDER ? '0.0.0.0' : '127.0.0.1'
}, info => {
  console.log(`CareQueue doctor:  http://localhost:${info.port}/doctor`);
  console.log(`CareQueue display: http://localhost:${info.port}/display`);
  console.log(WebSocketServer ? 'WebSocket + polling fallback enabled.' : 'HTTP polling enabled.');
});
if (WebSocketServer) realtime = attachDisplaySocket(server, WebSocketServer);
