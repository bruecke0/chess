import { getPiece } from '../src/engine/board';
import { getLegalMoves, hasLegalMoves, isInCheck } from '../src/engine/check';
import { isInsufficientMaterial, isThreefoldRepetition } from '../src/engine/draw';
import { applyMove, createInitialState } from '../src/engine/game';
import type { Color, GameState } from '../src/engine/types';
import { applyClockMove, createClock, flaggedSide, stopClock, toSync } from '../src/net/clock';
import type { ClockState, TimeControlId } from '../src/net/clock';
import type { ClientMessage, GameResult, MovePayload, Players, Role, SeatStatus, ServerMessage } from '../src/net/protocol';

// Transport-agnostic: the socket layer wraps each WebSocket in a Connection.
export type Connection = { send(msg: ServerMessage): void };

type Seat = { token: string; conn: Connection | null };

export type RoomOptions = {
  now?: () => number;
  randomCode?: () => string;
  ttlMs?: number;
};

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 5;
export const DEFAULT_TTL_MS = 30 * 60 * 1000;

function defaultRandomCode(): string{
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return code;
}

function other(color: Color): Color{
  return color === 'w' ? 'b' : 'w';
}

// Result of the position alone (no resignation/agreement), or null while the game goes on.
export function evaluatePosition(states: GameState[]): GameResult | null{
  const state = states[states.length - 1];
  if (!hasLegalMoves(state)){
    return isInCheck(state.board, state.turn)
      ? { winner: other(state.turn), reason: 'checkmate' }
      : { winner: null, reason: 'stalemate' };
  }
  if (isInsufficientMaterial(state.board)) return { winner: null, reason: 'insufficient material' };
  if (state.halfmoveClock >= 100) return { winner: null, reason: '50-move rule' };
  if (isThreefoldRepetition(states)) return { winner: null, reason: 'threefold repetition' };
  return null;
}

class Room {
  readonly seats: Record<Color, Seat | null> = { w: null, b: null };
  readonly spectators = new Set<Connection>();
  states: GameState[] = [createInitialState()];
  moves: MovePayload[] = [];
  result: GameResult | null = null;
  drawOffer: Color | null = null;
  rematchOffer: Color | null = null;
  clock: ClockState | null;
  emptySince: number | null;
  readonly code: string;
  readonly control: TimeControlId | null;

  constructor(code: string, now: number, control: TimeControlId | null){
    this.code = code;
    this.emptySince = now;
    this.control = control;
    this.clock = control === null ? null : createClock(control);
  }

  get state(): GameState{
    return this.states[this.states.length - 1];
  }

  connections(): Connection[]{
    const conns = [...this.spectators];
    for (const seat of [this.seats.w, this.seats.b]){
      if (seat?.conn) conns.push(seat.conn);
    }
    return conns;
  }

  players(): Players{
    const status = (seat: Seat | null): SeatStatus => seat === null ? 'empty' : seat.conn === null ? 'offline' : 'online';
    return { w: status(this.seats.w), b: status(this.seats.b) };
  }

  broadcast(msg: ServerMessage): void{
    for (const conn of this.connections()) conn.send(msg);
  }

  snapshot(role: Role, now: number): ServerMessage{
    return {
      type: 'joined', code: this.code, role, moves: this.moves, result: this.result,
      players: this.players(), drawOffer: this.drawOffer, rematchOffer: this.rematchOffer,
      ...(this.clock === null ? {} : { clock: toSync(this.clock, now) }),
    };
  }

  full(): boolean{
    return this.seats.w !== null && this.seats.b !== null;
  }
}

export class RoomManager {
  private rooms = new Map<string, Room>();
  private sessions = new Map<Connection, { room: Room; role: Role }>();
  private now: () => number;
  private randomCode: () => string;
  private ttlMs: number;

  constructor(options: RoomOptions = {}){
    this.now = options.now ?? Date.now;
    this.randomCode = options.randomCode ?? defaultRandomCode;
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  }

  get roomCount(): number{
    return this.rooms.size;
  }

  hasRoom(code: string): boolean{
    return this.rooms.has(code.toUpperCase());
  }

  handle(conn: Connection, msg: ClientMessage): void{
    switch (msg.type){
      case 'create': return this.create(conn, msg.token, msg.timeControl ?? null);
      case 'join': return this.join(conn, msg.code, msg.token);
      case 'leave': return this.leave(conn, true);
    }
    const session = this.sessions.get(conn);
    if (session === undefined) return this.error(conn, 'Not in a room');
    if (session.role === 'spectator') return this.error(conn, 'Spectators cannot play');
    const { room } = session;
    const color = session.role;
    switch (msg.type){
      case 'move': return this.move(conn, room, color, msg);
      case 'resign': return this.resign(conn, room, color);
      case 'draw-offer': return this.offerDraw(conn, room, color);
      case 'draw-accept': return this.acceptDraw(conn, room, color);
      case 'draw-decline': return this.declineDraw(room, color);
      case 'rematch': return this.rematch(conn, room, color);
    }
  }

  disconnect(conn: Connection): void{
    this.leave(conn, false);
  }

  // Drops rooms nobody has been connected to for longer than the TTL.
  sweep(): number{
    const now = this.now();
    let removed = 0;
    for (const [code, room] of this.rooms){
      if (room.emptySince !== null && now - room.emptySince > this.ttlMs){
        this.rooms.delete(code);
        removed++;
      }
    }
    return removed;
  }

  private error(conn: Connection, message: string): void{
    conn.send({ type: 'error', message });
  }

  private newCode(): string{
    for (let i = 0; i < 100; i++){
      const code = this.randomCode();
      if (!this.rooms.has(code)) return code;
    }
    throw new Error('Could not allocate a room code');
  }

  private create(conn: Connection, token: string, control: TimeControlId | null): void{
    this.leave(conn, false);
    const room = new Room(this.newCode(), this.now(), control);
    this.rooms.set(room.code, room);
    this.seat(conn, room, 'w', token);
  }

  private join(conn: Connection, rawCode: string, token: string): void{
    const room = this.rooms.get(rawCode.trim().toUpperCase());
    if (room === undefined) return this.error(conn, 'Room not found');
    const current = this.sessions.get(conn);
    if (current !== undefined && current.room === room && current.role !== 'spectator'
      && room.seats[current.role]?.token === token) return;
    this.leave(conn, false);
    const owned = (['w', 'b'] as Color[]).find(c => room.seats[c]?.token === token);
    if (owned !== undefined){
      // reconnect: the newest connection takes over the seat
      const old = room.seats[owned]!.conn;
      if (old !== null && old !== conn){
        this.sessions.delete(old);
        old.send({ type: 'error', message: 'This seat was taken over by another connection' });
      }
      return this.seat(conn, room, owned, token);
    }
    const free = (['w', 'b'] as Color[]).find(c => room.seats[c] === null);
    if (free !== undefined) return this.seat(conn, room, free, token);
    room.spectators.add(conn);
    room.emptySince = null;
    this.sessions.set(conn, { room, role: 'spectator' });
    conn.send(room.snapshot('spectator', this.now()));
  }

  private seat(conn: Connection, room: Room, color: Color, token: string): void{
    room.seats[color] = { token, conn };
    room.emptySince = null;
    this.sessions.set(conn, { room, role: color });
    conn.send(room.snapshot(color, this.now()));
    this.announcePresence(room, conn);
  }

  private announcePresence(room: Room, except?: Connection): void{
    const msg: ServerMessage = { type: 'presence', players: room.players() };
    for (const conn of room.connections()){
      if (conn !== except) conn.send(msg);
    }
  }

  private leave(conn: Connection, explicit: boolean): void{
    const session = this.sessions.get(conn);
    if (session === undefined) return;
    this.sessions.delete(conn);
    const { room, role } = session;
    if (role === 'spectator'){
      room.spectators.delete(conn);
    } else {
      const seat = room.seats[role];
      if (seat !== null && seat.conn === conn){
        // a deliberate leave frees the seat unless a game is in progress
        const inProgress = room.moves.length > 0 && room.result === null;
        if (explicit && !inProgress) room.seats[role] = null;
        else seat.conn = null;
        if (room.drawOffer === role) room.drawOffer = null;
        if (room.rematchOffer === role) room.rematchOffer = null;
      }
    }
    if (room.connections().length === 0){
      if (!room.seats.w && !room.seats.b) this.rooms.delete(room.code);
      else room.emptySince = this.now();
    } else {
      this.announcePresence(room);
    }
  }

  // Ends the game on time if the running clock has expired. Returns true if it did.
  private checkFlag(room: Room): boolean{
    if (room.clock === null || room.result !== null) return false;
    const flagged = flaggedSide(room.clock, this.now());
    if (flagged === null) return false;
    this.finish(room, { winner: other(flagged), reason: 'time' });
    return true;
  }

  // Called periodically so a flag falls even when nobody sends a message.
  tick(): void{
    for (const room of this.rooms.values()) this.checkFlag(room);
  }

  private inProgress(conn: Connection, room: Room): boolean{
    this.checkFlag(room);
    if (room.result !== null){
      this.error(conn, 'The game is over');
      return false;
    }
    if (!room.full()){
      this.error(conn, 'Waiting for an opponent to join');
      return false;
    }
    return true;
  }

  private finish(room: Room, result: GameResult): void{
    room.result = result;
    room.drawOffer = null;
    room.rematchOffer = null;
    if (room.clock !== null) room.clock = stopClock(room.clock, this.now());
    room.broadcast({ type: 'result', result, ...(room.clock === null ? {} : { clock: toSync(room.clock, this.now()) }) });
  }

  private move(conn: Connection, room: Room, color: Color, msg: Extract<ClientMessage, { type: 'move' }>): void{
    if (!this.inProgress(conn, room)) return;
    if (room.state.turn !== color) return this.error(conn, 'Not your turn');
    const { from, to } = msg;
    const piece = getPiece(room.state.board, from);
    if (piece === null || piece.color !== color
      || !getLegalMoves(room.state, from).some(p => p.row === to.row && p.col === to.col)){
      return this.error(conn, 'Illegal move');
    }
    const isPromotion = piece.type === 'p' && to.row === (color === 'w' ? 0 : 7);
    const promotion = isPromotion ? msg.promotion ?? 'q' : undefined;
    const move: MovePayload = promotion === undefined ? { from, to } : { from, to, promotion };
    room.states.push(applyMove(room.state, from, to, promotion));
    room.moves.push(move);
    if (room.drawOffer !== null){
      room.drawOffer = null;
      room.broadcast({ type: 'draw-declined' });
    }
    if (room.clock !== null) room.clock = applyClockMove(room.clock, color, this.now());
    room.broadcast({ type: 'move', move, by: color, ...(room.clock === null ? {} : { clock: toSync(room.clock, this.now()) }) });
    const result = evaluatePosition(room.states);
    if (result !== null) this.finish(room, result);
  }

  private resign(conn: Connection, room: Room, color: Color): void{
    if (!this.inProgress(conn, room)) return;
    this.finish(room, { winner: other(color), reason: 'resignation' });
  }

  private offerDraw(conn: Connection, room: Room, color: Color): void{
    if (!this.inProgress(conn, room)) return;
    if (room.drawOffer === other(color)) return this.acceptDraw(conn, room, color);
    room.drawOffer = color;
    room.broadcast({ type: 'draw-offer', by: color });
  }

  private acceptDraw(conn: Connection, room: Room, color: Color): void{
    if (!this.inProgress(conn, room)) return;
    if (room.drawOffer !== other(color)) return this.error(conn, 'There is no draw offer to accept');
    this.finish(room, { winner: null, reason: 'agreement' });
  }

  private declineDraw(room: Room, color: Color): void{
    if (room.result !== null || room.drawOffer !== other(color)) return;
    room.drawOffer = null;
    room.broadcast({ type: 'draw-declined' });
  }

  // When both players ask for a rematch the colours swap and a fresh game starts.
  private rematch(conn: Connection, room: Room, color: Color): void{
    if (room.result === null) return this.error(conn, 'The game is not over yet');
    if (!room.full()) return this.error(conn, 'Waiting for an opponent to join');
    if (room.rematchOffer === null){
      room.rematchOffer = color;
      return room.broadcast({ type: 'rematch-offer', by: color });
    }
    if (room.rematchOffer === color) return;
    [room.seats.w, room.seats.b] = [room.seats.b, room.seats.w];
    room.states = [createInitialState()];
    room.moves = [];
    room.clock = room.control === null ? null : createClock(room.control);
    room.result = null;
    room.drawOffer = null;
    room.rematchOffer = null;
    for (const c of ['w', 'b'] as Color[]){
      const seat = room.seats[c]!;
      if (seat.conn !== null){
        this.sessions.set(seat.conn, { room, role: c });
        seat.conn.send(room.snapshot(c, this.now()));
      }
    }
    for (const spectator of room.spectators) spectator.send(room.snapshot('spectator', this.now()));
  }
}
