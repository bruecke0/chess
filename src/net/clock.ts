import type { Color } from '../engine/types';

export type TimeControlId = 'bullet' | 'blitz' | 'rapid';
export type TimeControl = { id: TimeControlId; label: string; minutes: number; incrementSec: number };

export const TIME_CONTROLS: Record<TimeControlId, TimeControl> = {
  bullet: { id: 'bullet', label: 'Bullet 1+0', minutes: 1, incrementSec: 0 },
  blitz: { id: 'blitz', label: 'Blitz 3+2', minutes: 3, incrementSec: 2 },
  rapid: { id: 'rapid', label: 'Rapid 10+0', minutes: 10, incrementSec: 0 },
};

export function isTimeControlId(value: unknown): value is TimeControlId{
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(TIME_CONTROLS, value);
}

// What the server sends: remaining time of both sides as of the moment of sending,
// and which side's clock is running (null before the clock starts or after the game ends).
export type ClockSync = { control: TimeControlId; w: number; b: number; running: Color | null };

// Server-side clock: `since` is the timestamp at which `w`/`b` were last settled.
export type ClockState = { control: TimeControlId; w: number; b: number; running: Color | null; since: number };

const other = (c: Color): Color => c === 'w' ? 'b' : 'w';

export function createClock(control: TimeControlId): ClockState{
  const ms = TIME_CONTROLS[control].minutes * 60_000;
  return { control, w: ms, b: ms, running: null, since: 0 };
}

export function remainingAt(clock: ClockState, color: Color, now: number): number{
  const base = clock[color];
  return clock.running === color ? Math.max(0, base - (now - clock.since)) : base;
}

// The side whose time has run out, if any.
export function flaggedSide(clock: ClockState, now: number): Color | null{
  return clock.running !== null && remainingAt(clock, clock.running, now) <= 0 ? clock.running : null;
}

// Settles the mover's time. Standard behaviour: the clock starts once white has made
// its first move (that move is untimed); later moves add the increment.
export function applyClockMove(clock: ClockState, mover: Color, now: number): ClockState{
  const next = { ...clock };
  if (clock.running !== null){
    next[mover] = remainingAt(clock, mover, now) + TIME_CONTROLS[clock.control].incrementSec * 1000;
  }
  next.running = other(mover);
  next.since = now;
  return next;
}

export function stopClock(clock: ClockState, now: number): ClockState{
  if (clock.running === null) return clock;
  return { ...clock, [clock.running]: remainingAt(clock, clock.running, now), running: null, since: now };
}

export function toSync(clock: ClockState, now: number): ClockSync{
  return { control: clock.control, w: remainingAt(clock, 'w', now), b: remainingAt(clock, 'b', now), running: clock.running };
}

export const LOW_TIME_MS = 10_000;

export function formatClock(ms: number): string{
  const clamped = Math.max(0, ms);
  if (clamped < 10_000){
    const tenths = Math.floor(clamped / 100);
    return `0:0${Math.floor(tenths / 10)}.${tenths % 10}`;
  }
  const total = Math.floor(clamped / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}
