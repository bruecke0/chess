import { describe, expect, it } from 'vitest';
import { RoomManager } from '../server/room';
import type { Connection } from '../server/room';
import type { ClientMessage, ServerMessage } from '../src/net/protocol';
import { parseClientMessage } from '../src/net/protocol';

type TestConn = Connection & { msgs: ServerMessage[]; last(type: ServerMessage['type']): any };

function conn(): TestConn{
  const msgs: ServerMessage[] = [];
  return { msgs, send: m => { msgs.push(m); }, last: type => [...msgs].reverse().find(m => m.type === type) };
}

// "e2e4" style helper: algebraic square -> {row, col}
const sq = (s: string) => ({ col: s.charCodeAt(0) - 97, row: 8 - Number(s[1]) });
const mv = (from: string, to: string, promotion?: 'q' | 'r' | 'b' | 'n'): ClientMessage =>
  ({ type: 'move', from: sq(from), to: sq(to), promotion });

function setup(){
  let clock = 0;
  let n = 0;
  const mgr = new RoomManager({ now: () => clock, randomCode: () => `ROOM${n++}`, ttlMs: 1000 });
  const white = conn();
  const black = conn();
  mgr.handle(white, { type: 'create', token: 'tw' });
  const code = white.last('joined').code as string;
  mgr.handle(black, { type: 'join', code, token: 'tb' });
  return { mgr, white, black, code, advance: (ms: number) => { clock += ms; } };
}

describe('rooms', () => {
  it('assigns colours and spectator role', () => {
    const { mgr, white, black, code } = setup();
    expect(white.last('joined').role).toBe('w');
    expect(black.last('joined').role).toBe('b');
    expect(white.last('presence').players).toEqual({ w: 'online', b: 'online' });
    const spectator = conn();
    mgr.handle(spectator, { type: 'join', code: code.toLowerCase(), token: 'ts' });
    expect(spectator.last('joined').role).toBe('spectator');
    mgr.handle(spectator, mv('e2', 'e4'));
    expect(spectator.last('error')).toBeDefined();
  });

  it('rejects unknown rooms', () => {
    const { mgr } = setup();
    const c = conn();
    mgr.handle(c, { type: 'join', code: 'NOPE', token: 'x' });
    expect(c.last('error').message).toMatch(/not found/i);
  });

  it('does not allow moves before the opponent joined', () => {
    const mgr = new RoomManager();
    const white = conn();
    mgr.handle(white, { type: 'create', token: 'tw' });
    mgr.handle(white, mv('e2', 'e4'));
    expect(white.last('error').message).toMatch(/waiting/i);
  });

  it('enforces turn order and rejects illegal moves', () => {
    const { mgr, white, black } = setup();
    mgr.handle(black, mv('e7', 'e5'));
    expect(black.last('error').message).toMatch(/not your turn/i);
    mgr.handle(white, mv('e2', 'e5'));
    expect(white.last('error').message).toMatch(/illegal/i);
    mgr.handle(white, mv('e7', 'e5'));
    expect(white.msgs.filter(m => m.type === 'move')).toHaveLength(0);
    mgr.handle(white, mv('e2', 'e4'));
    expect(white.last('move').by).toBe('w');
    expect(black.last('move').move).toEqual({ from: sq('e2'), to: sq('e4') });
    mgr.handle(white, mv('d2', 'd4'));
    expect(white.last('error').message).toMatch(/not your turn/i);
  });

  it('announces checkmate (fool\'s mate)', () => {
    const { mgr, white, black } = setup();
    mgr.handle(white, mv('f2', 'f3'));
    mgr.handle(black, mv('e7', 'e5'));
    mgr.handle(white, mv('g2', 'g4'));
    mgr.handle(black, mv('d8', 'h4'));
    expect(white.last('result').result).toEqual({ winner: 'b', reason: 'checkmate' });
    expect(black.last('result').result).toEqual({ winner: 'b', reason: 'checkmate' });
    mgr.handle(white, mv('a2', 'a3'));
    expect(white.last('error').message).toMatch(/over/i);
  });

  it('defaults promotions to a queen and passes the chosen piece', () => {
    const { mgr, white, black } = setup();
    const seq: [string, string][] = [['a2', 'a4'], ['b7', 'b5'], ['a4', 'b5'], ['a7', 'a6'], ['b5', 'a6'], ['c8', 'b7'], ['a6', 'b7'], ['g8', 'f6']];
    seq.forEach(([f, t], i) => mgr.handle(i % 2 === 0 ? white : black, mv(f, t)));
    mgr.handle(white, mv('b7', 'a8', 'n'));
    expect(white.last('move').move.promotion).toBe('n');
    expect(black.last('joined').moves).    toHaveLength(9);
  });

  it('handles resignation and draw agreement', () => {
    const a = setup();
    a.mgr.handle(a.black, { type: 'resign' });
    expect(a.white.last('result').result).toEqual({ winner: 'w', reason: 'resignation' });

    const b = setup();
    b.mgr.handle(b.white, { type: 'draw-offer' });
    expect(b.black.last('draw-offer').by).toBe('w');
    b.mgr.handle(b.white, { type: 'draw-accept' });
    expect(b.white.last('error')).toBeDefined();
    b.mgr.handle(b.black, { type: 'draw-accept' });
    expect(b.white.last('result').result).toEqual({ winner: null, reason: 'agreement' });

    const c = setup();
    c.mgr.handle(c.white, { type: 'draw-offer' });
    c.mgr.handle(c.black, { type: 'draw-decline' });
    expect(c.white.last('draw-declined')).toBeDefined();
    expect(c.white.last('result')).toBeUndefined();
  });

  it('swaps colours on rematch once both agree', () => {
    const { mgr, white, black } = setup();
    mgr.handle(white, mv('e2', 'e4'));
    mgr.handle(black, { type: 'rematch' });
    expect(black.last('error')).toBeDefined();
    mgr.handle(black, { type: 'resign' });
    mgr.handle(white, { type: 'rematch' });
    expect(black.last('rematch-offer').by).toBe('w');
    mgr.handle(black, { type: 'rematch' });
    expect(white.last('joined').role).toBe('b');
    expect(black.last('joined').role).toBe('w');
    expect(black.last('joined').moves).toEqual([]);
    mgr.handle(black, mv('e2', 'e4'));
    expect(white.last('move').by).toBe('w');
  });

  it('lets a player reconnect to their seat with the token and get the full game', () => {
    const { mgr, white, black, code } = setup();
    mgr.handle(white, mv('e2', 'e4'));
    mgr.disconnect(black);
    expect(white.last('presence').players.b).toBe('offline');
    mgr.handle(white, mv('d2', 'd4')); // not black's turn
    const stranger = conn();
    mgr.handle(stranger, { type: 'join', code, token: 'other' });
    expect(stranger.last('joined').role).toBe('spectator');
    const black2 = conn();
    mgr.handle(black2, { type: 'join', code, token: 'tb' });
    const snap = black2.last('joined');
    expect(snap.role).toBe('b');
    expect(snap.moves).toEqual([{ from: sq('e2'), to: sq('e4') }]);
    expect(white.last('presence').players.b).toBe('online');
    mgr.handle(black2, mv('e7', 'e5'));
    expect(white.last('move').by).toBe('b');
  });

  it('removes stale rooms and frees abandoned rooms', () => {
    const { mgr, white, black, code, advance } = setup();
    mgr.handle(white, mv('e2', 'e4'));
    mgr.disconnect(white);
    mgr.disconnect(black);
    advance(500);
    expect(mgr.sweep()).toBe(0);
    advance(600);
    expect(mgr.sweep()).toBe(1);
    expect(mgr.hasRoom(code)).toBe(false);

    const lone = conn();
    mgr.handle(lone, { type: 'create', token: 't' });
    expect(mgr.roomCount).toBe(1);
    mgr.handle(lone, { type: 'leave' });
    expect(mgr.roomCount).toBe(0);
  });
});

describe('parseClientMessage', () => {
  it('validates shapes', () => {
    expect(parseClientMessage('nope')).toBeNull();
    expect(parseClientMessage('{"type":"move","from":{"row":9,"col":0},"to":{"row":0,"col":0}}')).toBeNull();
    expect(parseClientMessage('{"type":"join","code":"ABC"}')).toBeNull();
    expect(parseClientMessage('{"type":"resign"}')).toEqual({ type: 'resign' });
  });
});
