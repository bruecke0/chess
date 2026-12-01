import { WebSocketServer } from 'ws';
import type { WebSocket } from 'ws';
import { parseClientMessage } from '../src/net/protocol';
import { RoomManager } from './room';
import type { Connection } from './room';

const port = Number(process.env.PORT ?? 8080);
const host = process.env.HOST ?? '0.0.0.0';
const HEARTBEAT_MS = 30_000;
const SWEEP_MS = 60_000;
const CLOCK_TICK_MS = 100;

const rooms = new RoomManager();
const wss = new WebSocketServer({ host, port, maxPayload: 4096 });
const alive = new WeakSet<WebSocket>();

wss.on('connection', (socket: WebSocket) => {
  const conn: Connection = {
    send(msg) {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(msg));
    },
  };
  alive.add(socket);
  socket.on('pong', () => alive.add(socket));
  socket.on('message', data => {
    const msg = parseClientMessage(data.toString());
    if (msg === null) conn.send({ type: 'error', message: 'Invalid message' });
    else rooms.handle(conn, msg);
  });
  socket.on('close', () => rooms.disconnect(conn));
  socket.on('error', () => socket.terminate());
});

// Drop connections that stopped answering pings so their seat shows as offline.
const heartbeat = setInterval(() => {
  for (const socket of wss.clients){
    if (!alive.has(socket)){
      socket.terminate();
      continue;
    }
    alive.delete(socket);
    socket.ping();
  }
}, HEARTBEAT_MS);
const sweeper = setInterval(() => {
  const removed = rooms.sweep();
  if (removed > 0) console.log(`Removed ${removed} stale room(s)`);
}, SWEEP_MS);

const clockTicker = setInterval(() => rooms.tick(), CLOCK_TICK_MS);

wss.on('listening', () => console.log(`Chess server listening on ws://${host}:${port}`));
wss.on('close', () => {
  clearInterval(heartbeat);
  clearInterval(sweeper);
  clearInterval(clockTicker);
});
