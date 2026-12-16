import { hasLegalMoves, isInCheck } from './check';
import { applyMove } from './game';
import { moveToSan } from './notation';
import { MATE_SCORE } from './ai';
import type { AiMove, PositionAnalysis } from './ai';
import type { Color, GameState, PieceType, Position } from './types';

export type ReviewMove = { from: Position; to: Position; promotion?: PieceType };

// Search budget per position. Each distinct position is analyzed once.
export const REVIEW_TIME_MS = 500;
export const REVIEW_MAX_DEPTH = 10;

export type Quality = 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';

// Centipawn loss (mover's perspective, vs the engine's best move) up to which a move gets each label, checked in order.
// Losses are measured on scores clamped to +/-LOSS_CLAMP_CP so throwing away an already decisive edge is not over-penalised.
export const QUALITY_THRESHOLDS: readonly { quality: Quality; maxLoss: number }[] = [
    { quality: 'best', maxLoss: 15 },
    { quality: 'good', maxLoss: 75 },
    { quality: 'inaccuracy', maxLoss: 150 },
    { quality: 'mistake', maxLoss: 300 },
    { quality: 'blunder', maxLoss: Infinity },
];
export const LOSS_CLAMP_CP = 600;

export const QUALITY_INFO: Record<Quality, { label: string; symbol: string }> = {
    best: { label: 'Best', symbol: '' },
    good: { label: 'Good', symbol: '' },
    inaccuracy: { label: 'Inaccuracy', symbol: '?!' },
    mistake: { label: 'Mistake', symbol: '?' },
    blunder: { label: 'Blunder', symbol: '??' },
};

export type MoveReview = {
    quality: Quality;
    // Centipawns lost versus the engine's choice, from the mover's point of view (never negative).
    loss: number;
    // Engine's preferred move in the position before the played move, when it differs from the played one.
    better: { move: AiMove; san: string } | null;
};

export function isMateScore(score: number): boolean{
    return Math.abs(score) >= MATE_SCORE - 1000;
}

// Formats a white-perspective score: "+0.35", "-1.20", "M3" (white mates in 3) or "-M2".
export function formatScore(score: number): string{
    if (isMateScore(score)){
        const full = Math.ceil((MATE_SCORE - Math.abs(score)) / 2);
        const text = full === 0 ? '#' : `M${full}`;
        return score > 0 ? text : `-${text}`;
    }
    const pawns = score / 100;
    return (pawns > 0 ? '+' : '') + pawns.toFixed(2);
}

function sameMove(a: AiMove, b: ReviewMove): boolean{
    return a.from.row === b.from.row && a.from.col === b.from.col && a.to.row === b.to.row && a.to.col === b.to.col
        && (a.promotion ?? 'q') === (b.promotion ?? 'q');
}

export function sanWithCheck(state: GameState, move: ReviewMove): string{
    let san = moveToSan(state, move.from, move.to, move.promotion);
    const next = applyMove(state, move.from, move.to, move.promotion);
    if (isInCheck(next.board, next.turn)) san += hasLegalMoves(next) ? '+' : '#';
    return san;
}

// All positions of a game: result[i] is the state after i moves.
export function replayPositions(start: GameState, moves: ReviewMove[]): GameState[]{
    const states = [start];
    for (const m of moves) states.push(applyMove(states[states.length - 1], m.from, m.to, m.promotion));
    return states;
}

function toMover(score: number, color: Color): number{
    return color === 'w' ? score : -score;
}

export function qualityForLoss(loss: number): Quality{
    return QUALITY_THRESHOLDS.find(t => loss <= t.maxLoss)!.quality;
}

// `before` analyses the position the move was played from, `after` the position it led to.
// The played move's value is the evaluation of `after` (the engine's best continuation from there).
export function classifyMove(before: GameState, move: ReviewMove, analysisBefore: PositionAnalysis, analysisAfter: PositionAnalysis): MoveReview{
    const mover = before.turn;
    const best = analysisBefore.move;
    const isBest = best !== null && sameMove(best, move);
    const was = toMover(analysisBefore.score, mover);
    const now = toMover(analysisAfter.score, mover);
    const clamp = (v: number) => Math.max(-LOSS_CLAMP_CP, Math.min(LOSS_CLAMP_CP, v));
    let loss = isBest ? 0 : Math.max(0, clamp(was) - clamp(now));
    let quality: Quality = isBest ? 'best' : qualityForLoss(loss);
    // Missing a forced mate, or walking into one, is always a blunder.
    const missedMate = isMateScore(was) && was > 0 && !(isMateScore(now) && now > 0);
    const allowedMate = isMateScore(now) && now < 0 && !(isMateScore(was) && was < 0);
    if (!isBest && (missedMate || allowedMate)){
        quality = 'blunder';
        loss = Math.max(loss, 2 * LOSS_CLAMP_CP);
    }
    const better = isBest || best === null || quality === 'best' ? null : { move: best, san: sanWithCheck(before, best) };
    return { quality, loss, better };
}

export type SideSummary = Record<Quality, number> & { moves: number; averageLoss: number };

// Counts per quality and the mean centipawn loss per move for each side. Indices of `reviews` are move indices
// (move 0 is played by `startTurn`).
export function summarize(reviews: (MoveReview | null)[], startTurn: Color): Record<Color, SideSummary>{
    const empty = (): SideSummary => ({ best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0, moves: 0, averageLoss: 0 });
    const result: Record<Color, SideSummary> = { w: empty(), b: empty() };
    const totals: Record<Color, number> = { w: 0, b: 0 };
    reviews.forEach((r, i) => {
        if (r === null) return;
        const side: Color = (i % 2 === 0) === (startTurn === 'w') ? 'w' : 'b';
        const s = result[side];
        s[r.quality]++;
        s.moves++;
        totals[side] += Math.min(r.loss, 2 * LOSS_CLAMP_CP);
    });
    for (const side of ['w', 'b'] as const) result[side].averageLoss = result[side].moves === 0 ? 0 : totals[side] / result[side].moves;
    return result;
}
