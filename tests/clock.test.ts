import { describe, expect, it } from 'vitest';
import { RoomManager } from '../server/room';
import type { Connection } from '../server/room';
import { applyClockMove, createClock, flaggedSide, formatClock, remainingAt, stopClock } from '../src/net/clock';
import type { ClientMessage, ServerMessage } from '../src/net/protocol';
import { parseClientMessage } from '../src/net/protocol';

describe('clock logic', () => {
  it('starts after white\'s first move without cost, then counts down and adds increment', () => {
    let c = createClock('blitz');
    expect(c.w).toBe(180_000);
    c = applyClockMove(c, 'w', 1000);
    expect(c).toMatchObject({ running: 'b', w: 180_000 });
    expect(remainingAt(c, 'b', 6000)).toBe(175_000);
    c = applyClockMove(c, 'b', 6000);
    expect(c.b).toBe(175_000 + 2000);
    expect(c.running).toBe('w');
  });

  it('detects flag fall and stops', () => {
    let c = applyClockMove(createClock('bullet'), 'w', 0);
    expect(flaggedSide(c, 59_999)).toBeNull();
    expect(flaggedSide(c, 60_000)).toBe('b');
    c = stopClock(c, 30_000);
    expect(c).toMatchObject({ running: null, b: 30_000 });
  });

  it('formats time', () => {
    expect(formatClock(600_000)).toBe('10:00');
    expect(formatClock(65_000)).toBe('1:05');
    expect(formatClock(5_300)).toBe('0:05.3');
    expect(formatClock(-5)).toBe('0:00.0');
  });

  it('parses the optional time control', () => {
    expect(parseClientMessage('{"type":"create","token":"t","timeControl":"rapid"}')).toEqual({ type: 'create', token: 't', timeControl: 'rapid' });
    expect(parseClientMessage('{"type":"create","token":"t"}')).toEqual({ type: 'create', token: 't' });
    expect(parseClientMessage('{"type":"create","token":"t","timeControl":"x"}')).toBeNull();
  });
});

type TestConn = Connection & { msgs: ServerMessage[]; last(type: ServerMessage['type']): any };
function conn(): TestConn{
  const msgs: ServerMessage[] = [];
  return { msgs, send: m => { msgs.push(m); }, last: type => [...msgs].reverse().find(m => m.type === type) };
}
const sq = (s: string) => ({ col: s.charCodeAt(0) - 97, row: 8 - Number(s[1]) });
const mv = (from: string, to: string): ClientMessage => ({ type: 'move', from: sq(from), to: sq(to) });

describe('room clock', () => {
  function setup(){
    let t = 0;
    const mgr = new RoomManager({ now: () => t, randomCode: () => 'CLOCK' });
    const white = conn();
    const black = conn();
    mgr.handle(white, { type: 'create', token: 'tw', timeControl: 'bullet' });
    mgr.handle(black, { type: 'join', code: 'CLOCK', token: 'tb' });
    return { mgr, white, black, advance: (ms: number) => { t += ms; } };
  }

  it('sends the clock in snapshots and moves, and flags on tick', () => {
    const { mgr, white, black, advance } = setup();
    expect(white.last('joined').clock).toMatchObject({ control: 'bullet', w: 60_000, running: null });
    advance(5000);
    mgr.handle(white, mv('e2', 'e4'));
    expect(black.last('move').clock).toMatchObject({ w: 60_000, running: 'b' });
    advance(61_000);
    mgr.tick();
    expect(white.last('result').result).toEqual({ winner: 'w', reason: 'time' });
    expect(white.last('result').clock.running).toBeNull();
    mgr.handle(black, mv('e7', 'e5'));
    expect(black.last('error')).toBeDefined();
  });

  it('flags a late move instead of accepting it', () => {
    const { mgr, white, black, advance } = setup();
    mgr.handle(white, mv('e2', 'e4'));
    advance(61_000);
    mgr.handle(black, mv('e7', 'e5'));
    expect(black.last('result').result.reason).toBe('time');
    expect(black.msgs.filter(m => m.type === 'move')).toHaveLength(1);
  });

  it('rooms without a time control have no clock', () => {
    const mgr = new RoomManager({ randomCode: () => 'PLAIN' });
    const w = conn();
    mgr.handle(w, { type: 'create', token: 'x' });
    expect(w.last('joined').clock).toBeUndefined();
  });
});
