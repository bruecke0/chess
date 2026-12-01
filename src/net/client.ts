import type { ClientMessage, ServerMessage } from './protocol';

export type ConnectionStatus = 'connecting' | 'open' | 'reconnecting';

const TOKEN_KEY = 'chess.onlineToken';
const RETRY_MS = 1500;

export function serverUrl(): string{
  const configured = import.meta.env.VITE_WS_URL as string | undefined;
  return configured ? configured : `ws://${location.hostname}:8080`;
}

// Identifies this browser's seat across reconnects; kept apart from the saved single-player game.
export function getToken(): string{
  try {
    const existing = localStorage.getItem(TOKEN_KEY);
    if (existing) return existing;
  } catch { /* storage unavailable */ }
  const token = crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch { /* storage unavailable */ }
  return token;
}

export class OnlineClient {
  private socket: WebSocket | null = null;
  private hello: ClientMessage;
  private closed = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private onMessage: (msg: ServerMessage) => void;
  private onStatus: (status: ConnectionStatus) => void;

  constructor(hello: ClientMessage, onMessage: (msg: ServerMessage) => void, onStatus: (status: ConnectionStatus) => void){
    this.hello = hello;
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.open('connecting');
  }

  // The message sent on every (re)connect, so a dropped connection resumes the same seat.
  setHello(hello: ClientMessage): void{
    this.hello = hello;
  }

  send(msg: ClientMessage): boolean{
    if (this.socket === null || this.socket.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(msg));
    return true;
  }

  close(): void{
    this.closed = true;
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.send({ type: 'leave' });
    this.socket?.close();
    this.socket = null;
  }

  private open(status: ConnectionStatus): void{
    this.onStatus(status);
    let socket: WebSocket;
    try {
      socket = new WebSocket(serverUrl());
    } catch {
      this.scheduleRetry();
      return;
    }
    this.socket = socket;
    socket.addEventListener('open', () => {
      if (this.closed || this.socket !== socket) return;
      socket.send(JSON.stringify(this.hello));
      this.onStatus('open');
    });
    socket.addEventListener('message', event => {
      if (this.closed || this.socket !== socket) return;
      try {
        this.onMessage(JSON.parse(String(event.data)) as ServerMessage);
      } catch (err) {
        console.error(err);
      }
    });
    socket.addEventListener('close', () => {
      if (this.closed || this.socket !== socket) return;
      this.socket = null;
      this.scheduleRetry();
    });
  }

  private scheduleRetry(): void{
    this.onStatus('reconnecting');
    this.retryTimer = setTimeout(() => {
      if (!this.closed) this.open('reconnecting');
    }, RETRY_MS);
  }
}
