import type { Color, PieceType, Position } from '../engine/types';
import { isTimeControlId } from './clock';
import type { ClockSync, TimeControlId } from './clock';

export type MovePayload = { from: Position; to: Position; promotion?: PieceType };

export type SeatStatus = 'empty' | 'online' | 'offline';
export type Players = { w: SeatStatus; b: SeatStatus };

export type ResultReason =
  | 'checkmate' | 'stalemate' | 'insufficient material' | '50-move rule' | 'threefold repetition'
  | 'resignation' | 'agreement' | 'time';

// winner is null for a draw
export type GameResult = { winner: Color | null; reason: ResultReason };

export type ClientMessage =
  | { type: 'create'; token: string; timeControl?: TimeControlId }
  | { type: 'join'; code: string; token: string }
  | { type: 'move'; from: Position; to: Position; promotion?: PieceType }
  | { type: 'resign' }
  | { type: 'draw-offer' }
  | { type: 'draw-accept' }
  | { type: 'draw-decline' }
  | { type: 'rematch' }
  | { type: 'leave' };

export type Role = Color | 'spectator';

export type ServerMessage =
  // full snapshot, sent on create/join/reconnect and when a rematch starts
  | { type: 'joined'; code: string; role: Role; moves: MovePayload[]; result: GameResult | null;
      players: Players; drawOffer: Color | null; rematchOffer: Color | null; clock?: ClockSync }
  | { type: 'move'; move: MovePayload; by: Color; clock?: ClockSync }
  | { type: 'presence'; players: Players }
  | { type: 'result'; result: GameResult; clock?: ClockSync }
  | { type: 'draw-offer'; by: Color }
  | { type: 'draw-declined' }
  | { type: 'rematch-offer'; by: Color }
  | { type: 'error'; message: string };

const PROMOTIONS = ['q', 'r', 'b', 'n'];

function isPosition(p: unknown): p is Position{
  if (typeof p !== 'object' || p === null) return false;
  const { row, col } = p as Position;
  return Number.isInteger(row) && Number.isInteger(col) && row >= 0 && row < 8 && col >= 0 && col < 8;
}

export function parseClientMessage(raw: string): ClientMessage | null{
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== 'object' || data === null) return null;
  const m = data as Record<string, unknown>;
  switch (m.type){
    case 'create':
      if (typeof m.token !== 'string' || m.token.length === 0 || m.token.length > 100) return null;
      if (m.timeControl !== undefined && !isTimeControlId(m.timeControl)) return null;
      return m.timeControl === undefined
        ? { type: 'create', token: m.token } : { type: 'create', token: m.token, timeControl: m.timeControl };
    case 'join':
      return typeof m.code === 'string' && m.code.length <= 20
        && typeof m.token === 'string' && m.token.length > 0 && m.token.length <= 100
        ? { type: 'join', code: m.code, token: m.token } : null;
    case 'move':
      if (!isPosition(m.from) || !isPosition(m.to)) return null;
      if (m.promotion !== undefined && (typeof m.promotion !== 'string' || !PROMOTIONS.includes(m.promotion))) return null;
      return { type: 'move', from: m.from, to: m.to, promotion: m.promotion as PieceType | undefined };
    case 'resign': case 'draw-offer': case 'draw-accept': case 'draw-decline': case 'rematch': case 'leave':
      return { type: m.type };
    default:
      return null;
  }
}

export function describeResult(result: GameResult): string{
  if (result.winner === null) return `DRAW: ${result.reason}`;
  const winner = result.winner === 'w' ? 'white' : 'black';
  if (result.reason === 'checkmate') return `CHECKMATE ${winner} won`;
  if (result.reason === 'time') return `${winner} won on time`;
  return `${winner} won by ${result.reason}`;
}
