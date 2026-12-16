import { getPiece } from "./board";
import { getLegalMoves, hasLegalMoves, isInCheck } from "./check";
import { isInsufficientMaterial, positionKey } from "./draw";
import { applyMove } from "./game";
import type { GameState, PieceType, Position } from "./types";

export type AiMove = { from: Position; to: Position; promotion?: PieceType };

export const MATE_SCORE = 100000;
export const DEFAULT_DEPTH = 4;
export const DEFAULT_TIME_LIMIT_MS = 1500;
// Centipawns the root side gives up for a repetition draw, so it avoids repeating when ahead and accepts it when behind.
export const REPETITION_CONTEMPT = 20;

const PIECE_VALUES: Record<PieceType, number> = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };

// Tables are from white's point of view, row 0 is rank 8 (top of the board).
const PST: Record<PieceType, number[][]> = {
    p: [
        [0, 0, 0, 0, 0, 0, 0, 0],
        [50, 50, 50, 50, 50, 50, 50, 50],
        [10, 10, 20, 30, 30, 20, 10, 10],
        [5, 5, 10, 25, 25, 10, 5, 5],
        [0, 0, 0, 20, 20, 0, 0, 0],
        [5, -5, -10, 0, 0, -10, -5, 5],
        [5, 10, 10, -20, -20, 10, 10, 5],
        [0, 0, 0, 0, 0, 0, 0, 0],
    ],
    n: [
        [-50, -40, -30, -30, -30, -30, -40, -50],
        [-40, -20, 0, 0, 0, 0, -20, -40],
        [-30, 0, 10, 15, 15, 10, 0, -30],
        [-30, 5, 15, 20, 20, 15, 5, -30],
        [-30, 0, 15, 20, 20, 15, 0, -30],
        [-30, 5, 10, 15, 15, 10, 5, -30],
        [-40, -20, 0, 5, 5, 0, -20, -40],
        [-50, -40, -30, -30, -30, -30, -40, -50],
    ],
    b: [
        [-20, -10, -10, -10, -10, -10, -10, -20],
        [-10, 0, 0, 0, 0, 0, 0, -10],
        [-10, 0, 5, 10, 10, 5, 0, -10],
        [-10, 5, 5, 10, 10, 5, 5, -10],
        [-10, 0, 10, 10, 10, 10, 0, -10],
        [-10, 10, 10, 10, 10, 10, 10, -10],
        [-10, 5, 0, 0, 0, 0, 5, -10],
        [-20, -10, -10, -10, -10, -10, -10, -20],
    ],
    r: [
        [0, 0, 0, 0, 0, 0, 0, 0],
        [5, 10, 10, 10, 10, 10, 10, 5],
        [-5, 0, 0, 0, 0, 0, 0, -5],
        [-5, 0, 0, 0, 0, 0, 0, -5],
        [-5, 0, 0, 0, 0, 0, 0, -5],
        [-5, 0, 0, 0, 0, 0, 0, -5],
        [-5, 0, 0, 0, 0, 0, 0, -5],
        [0, 0, 0, 5, 5, 0, 0, 0],
    ],
    q: [
        [-20, -10, -10, -5, -5, -10, -10, -20],
        [-10, 0, 0, 0, 0, 0, 0, -10],
        [-10, 0, 5, 5, 5, 5, 0, -10],
        [-5, 0, 5, 5, 5, 5, 0, -5],
        [0, 0, 5, 5, 5, 5, 0, -5],
        [-10, 5, 5, 5, 5, 5, 0, -10],
        [-10, 0, 5, 0, 0, 0, 0, -10],
        [-20, -10, -10, -5, -5, -10, -10, -20],
    ],
    k: [
        [-30, -40, -40, -50, -50, -40, -40, -30],
        [-30, -40, -40, -50, -50, -40, -40, -30],
        [-30, -40, -40, -50, -50, -40, -40, -30],
        [-30, -40, -40, -50, -50, -40, -40, -30],
        [-20, -30, -30, -40, -40, -30, -30, -20],
        [-10, -20, -20, -20, -20, -20, -20, -10],
        [20, 20, 0, 0, 0, 0, 20, 20],
        [20, 30, 10, 0, 0, 10, 30, 20],
    ],
};

const KING_ENDGAME_PST: number[][] = [
    [-50, -40, -30, -20, -20, -30, -40, -50],
    [-30, -20, -10, 0, 0, -10, -20, -30],
    [-30, -10, 20, 30, 30, 20, -10, -30],
    [-30, -10, 30, 40, 40, 30, -10, -30],
    [-30, -10, 30, 40, 40, 30, -10, -30],
    [-30, -10, 20, 30, 30, 20, -10, -30],
    [-30, -30, 0, 0, 0, 0, -30, -30],
    [-50, -30, -30, -30, -30, -30, -30, -50],
];

// Game phase weights per piece (non-pawn material); full starting material totals PHASE_TOTAL.
const PHASE_WEIGHT: Record<PieceType, number> = { p: 0, n: 1, b: 1, r: 2, q: 4, k: 0 };
const PHASE_TOTAL = 24;
const BISHOP_PAIR_BONUS = 30;

// Score in centipawns from white's perspective (positive favors white).
export function evaluate(state: GameState): number{
    const board = state.board;
    let score = 0;
    let phase = 0;
    let kingMg = 0;
    let kingEg = 0;
    let whiteBishops = 0;
    let blackBishops = 0;
    for (let row = 0; row < 8; row++){
        const rank = board[row];
        for (let col = 0; col < 8; col++){
            const piece = rank[col];
            if (piece === null) continue;
            const type = piece.type;
            phase += PHASE_WEIGHT[type];
            if (piece.color === 'w'){
                if (type === 'k'){
                    kingMg += PST.k[row][col];
                    kingEg += KING_ENDGAME_PST[row][col];
                } else {
                    score += PIECE_VALUES[type] + PST[type][row][col];
                    if (type === 'b') whiteBishops++;
                }
            } else if (type === 'k'){
                kingMg -= PST.k[7 - row][col];
                kingEg -= KING_ENDGAME_PST[7 - row][col];
            } else {
                score -= PIECE_VALUES[type] + PST[type][7 - row][col];
                if (type === 'b') blackBishops++;
            }
        }
    }
    if (whiteBishops >= 2) score += BISHOP_PAIR_BONUS;
    if (blackBishops >= 2) score -= BISHOP_PAIR_BONUS;
    const mg = phase > PHASE_TOTAL ? PHASE_TOTAL : phase;
    // Integer interpolation keeps the result deterministic.
    score += Math.trunc((kingMg * mg + kingEg * (PHASE_TOTAL - mg)) / PHASE_TOTAL);
    return score;
}

function allMoves(state: GameState): AiMove[]{
    const result: AiMove[] = [];
    for (let row = 0; row < 8; row++){
        for (let col = 0; col < 8; col++){
            const from = { row, col };
            const piece = getPiece(state.board, from);
            if (piece === null || piece.color !== state.turn) continue;
            for (const to of getLegalMoves(state, from)){
                const isPromotion = piece.type === 'p' && to.row === (piece.color === 'w' ? 0 : 7);
                result.push(isPromotion ? { from, to, promotion: 'q' } : { from, to });
            }
        }
    }
    return result;
}

// Captures and promotions first, most valuable victim / least valuable attacker (MVV-LVA).
function orderScore(state: GameState, move: AiMove): number{
    const piece = getPiece(state.board, move.from)!;
    const target = getPiece(state.board, move.to);
    let score = 0;
    if (target !== null) score += 10 * PIECE_VALUES[target.type] - PIECE_VALUES[piece.type];
    else if (piece.type === 'p' && move.from.col !== move.to.col) score += 10 * PIECE_VALUES.p - PIECE_VALUES.p;
    if (move.promotion) score += PIECE_VALUES[move.promotion];
    return score;
}

function sameMove(a: AiMove, b: AiMove): boolean{
    return a.from.row === b.from.row && a.from.col === b.from.col && a.to.row === b.to.row && a.to.col === b.to.col
        && a.promotion === b.promotion;
}

// Up to two quiet moves per ply that recently caused a beta cutoff.
export type Killers = AiMove[][];
const MAX_KILLERS = 2;
// Below every capture/promotion score (all >= 100) but above plain quiet moves (0).
const KILLER_SCORE = 1;

function recordKiller(killers: Killers, ply: number, move: AiMove): void{
    const slot = killers[ply] ??= [];
    if (slot.some(k => sameMove(k, move))) return;
    slot.unshift(move);
    if (slot.length > MAX_KILLERS) slot.pop();
}

// Order: first move, captures (MVV-LVA) and promotions, killers, then other quiet moves.
// Killers only count if they are in the generated list, so they are always legal here.
// The sort is stable, so equal scores keep generation order and results stay deterministic.
export function orderedMoves(state: GameState, first: AiMove | null = null, killers: AiMove[] = []): AiMove[]{
    const scored = allMoves(state).map(move => {
        let score = orderScore(state, move);
        if (score === 0 && killers.some(k => sameMove(k, move))) score = KILLER_SCORE;
        return { move, score };
    });
    if (first !== null){
        const hit = scored.find(s => sameMove(s.move, first));
        if (hit) hit.score = Infinity;
    }
    return scored.sort((a, b) => b.score - a.score).map(s => s.move);
}

class SearchTimeout extends Error{}

// `line` holds the game history before the root plus the current search path (ancestors of the node being searched).
type Limits = { pruning: boolean; deadline: number; quiescence: boolean; killers: Killers; line: GameState[]; repetitionScore: number };
const NO_DEADLINE = Infinity;
let nodeCount = 0;

function checkTime(deadline: number): void{
    if (deadline !== NO_DEADLINE && (++nodeCount & 255) === 0 && Date.now() > deadline) throw new SearchTimeout();
}

// Reversible plies cannot span an irreversible move, so only ancestors within halfmoveClock plies can match.
function repeatsInLine(state: GameState, line: GameState[]): boolean{
    if (state.halfmoveClock < 4) return false;
    const key = positionKey(state);
    for (let back = 4; back <= state.halfmoveClock && back <= line.length; back += 2){
        if (positionKey(line[line.length - back]) === key) return true;
    }
    return false;
}

const MAX_QUIESCENCE_DEPTH = 8;

// Resolves captures and promotions past the horizon so a static eval is never taken mid-exchange.
// Stand-pat (the side to move may decline to capture) bounds the score, except when in check.
function quiesce(state: GameState, qdepth: number, ply: number, alpha: number, beta: number, limits: Limits): number{
    checkTime(limits.deadline);
    if (isInsufficientMaterial(state.board) || state.halfmoveClock >= 100) return 0;
    const moves = allMoves(state);
    const inCheck = isInCheck(state.board, state.turn);
    if (moves.length === 0){
        if (!inCheck) return 0;
        return state.turn === 'w' ? -(MATE_SCORE - ply) : MATE_SCORE - ply;
    }
    if (qdepth >= MAX_QUIESCENCE_DEPTH) return evaluate(state);
    const maximizing = state.turn === 'w';
    let best: number;
    let candidates: AiMove[];
    if (inCheck){
        best = maximizing ? -Infinity : Infinity;
        candidates = limits.pruning ? moves.sort((a, b) => orderScore(state, b) - orderScore(state, a)) : moves;
    } else {
        best = evaluate(state);
        if (limits.pruning){
            if (maximizing){
                if (best >= beta) return best;
                if (best > alpha) alpha = best;
            } else {
                if (best <= alpha) return best;
                if (best < beta) beta = best;
            }
        }
        candidates = moves.map(move => ({ move, score: orderScore(state, move) })).filter(s => s.score > 0)
            .sort((a, b) => b.score - a.score).map(s => s.move);
    }
    for (const move of candidates){
        const score = quiesce(applyMove(state, move.from, move.to, move.promotion), qdepth + 1, ply + 1, alpha, beta, limits);
        if (maximizing){
            if (score > best) best = score;
            if (best > alpha) alpha = best;
        } else {
            if (score < best) best = score;
            if (best < beta) beta = best;
        }
        if (limits.pruning && alpha >= beta) break;
    }
    return best;
}

// White's score for a position, `ply` moves from the root. With pruning off this is plain minimax.
function search(state: GameState, depth: number, ply: number, alpha: number, beta: number, limits: Limits): number{
    checkTime(limits.deadline);
    if (isInsufficientMaterial(state.board) || state.halfmoveClock >= 100) return 0;
    if (repeatsInLine(state, limits.line)) return limits.repetitionScore;
    if (!hasLegalMoves(state)){
        if (!isInCheck(state.board, state.turn)) return 0;
        return state.turn === 'w' ? -(MATE_SCORE - ply) : MATE_SCORE - ply;
    }
    if (depth === 0) return !limits.quiescence ? evaluate(state) : quiesce(state, 0, ply, alpha, beta, limits);
    const maximizing = state.turn === 'w';
    let best = maximizing ? -Infinity : Infinity;
    limits.line.push(state);
    for (const move of limits.pruning ? orderedMoves(state, null, limits.killers[ply] ?? []) : allMoves(state)){
        const score = search(applyMove(state, move.from, move.to, move.promotion), depth - 1, ply + 1, alpha, beta, limits);
        if (maximizing){
            if (score > best) best = score;
            if (best > alpha) alpha = best;
        } else {
            if (score < best) best = score;
            if (best < beta) beta = best;
        }
        if (limits.pruning && alpha >= beta){
            if (orderScore(state, move) === 0) recordKiller(limits.killers, ply, move);
            break;
        }
    }
    limits.line.pop();
    return best;
}

export type SearchResult = { move: AiMove; score: number };

// Searches every root move to a fixed depth. Scores are white-perspective.
export function searchRoot(state: GameState, depth: number, pruning: boolean = true, deadline: number = NO_DEADLINE, first: AiMove | null = null, quiescence: boolean = true, killers: Killers = [], history: GameState[] = []): SearchResult | null{
    const maximizing = state.turn === 'w';
    const rootKey = positionKey(state);
    const line = history.length > 0 && positionKey(history[history.length - 1]) === rootKey ? history.slice(0, -1) : history.slice();
    line.push(state);
    // White-perspective draw score: slightly bad for whichever side is to move at the root.
    const repetitionScore = maximizing ? -REPETITION_CONTEMPT : REPETITION_CONTEMPT;
    const limits: Limits = { pruning, deadline, quiescence, killers, line, repetitionScore };
    let best: SearchResult | null = null;
    let alpha = -Infinity;
    let beta = Infinity;
    for (const move of pruning ? orderedMoves(state, first) : allMoves(state)){
        const score = search(applyMove(state, move.from, move.to, move.promotion), Math.max(depth, 1) - 1, 1, alpha, beta, limits);
        if (best === null || (maximizing ? score > best.score : score < best.score)){
            best = { move, score };
            if (pruning){
                if (maximizing) alpha = score;
                else beta = score;
            }
        }
    }
    return best;
}

// Like searchRoot, but returns every root move scoring within `margin` centipawns of the best (scores are exact for those).
// Moves outside the window fail low and are dropped, which keeps the search close to the cost of a normal alpha-beta root.
export function searchRootCandidates(state: GameState, depth: number, margin: number, deadline: number = NO_DEADLINE, first: AiMove | null = null, killers: Killers = [], history: GameState[] = []): SearchResult[]{
    const maximizing = state.turn === 'w';
    const rootKey = positionKey(state);
    const line = history.length > 0 && positionKey(history[history.length - 1]) === rootKey ? history.slice(0, -1) : history.slice();
    line.push(state);
    const repetitionScore = maximizing ? -REPETITION_CONTEMPT : REPETITION_CONTEMPT;
    const limits: Limits = { pruning: true, deadline, quiescence: true, killers, line, repetitionScore };
    const found: SearchResult[] = [];
    let best = maximizing ? -Infinity : Infinity;
    let alpha = -Infinity;
    let beta = Infinity;
    for (const move of orderedMoves(state, first)){
        const score = search(applyMove(state, move.from, move.to, move.promotion), Math.max(depth, 1) - 1, 1, alpha, beta, limits);
        if (maximizing ? score <= alpha : score >= beta) continue;
        found.push({ move, score });
        if (maximizing ? score > best : score < best){
            best = score;
            if (maximizing) alpha = best - margin;
            else beta = best + margin;
        }
    }
    return found.filter(r => (maximizing ? best - r.score : r.score - best) <= margin);
}

// Strength levels, nominal Elo on this engine's own scale (NOT FIDE/Lichess ratings; see README "Computer strength").
// depth/timeMs cap the search; moves within `margin` cp of the best are picked with weight exp(-loss / temperature),
// so weak levels play plausible-but-inexact moves and can never lose more than `margin` cp relative to their search.
export type StrengthLevel = { elo: number; depth: number; timeMs: number; margin: number; temperature: number };
export const STRENGTH_LEVELS: readonly StrengthLevel[] = [
    { elo: 800, depth: 1, timeMs: 100, margin: 280, temperature: 130 },
    { elo: 1000, depth: 1, timeMs: 100, margin: 200, temperature: 90 },
    { elo: 1200, depth: 2, timeMs: 200, margin: 150, temperature: 70 },
    { elo: 1400, depth: 2, timeMs: 300, margin: 100, temperature: 45 },
    { elo: 1600, depth: 3, timeMs: 500, margin: 70, temperature: 30 },
    { elo: 1800, depth: 3, timeMs: 800, margin: 40, temperature: 15 },
    { elo: 2000, depth: 4, timeMs: 1200, margin: 25, temperature: 8 },
];
export const MAX_ELO = null;

// Nearest defined level; undefined/null (Max) means full strength.
export function strengthLevel(elo: number | null | undefined): StrengthLevel | null{
    if (elo === undefined || elo === null) return null;
    let best = STRENGTH_LEVELS[0];
    for (const level of STRENGTH_LEVELS){
        if (Math.abs(level.elo - elo) < Math.abs(best.elo - elo)) best = level;
    }
    return best;
}

function pickWeighted(candidates: SearchResult[], maximizing: boolean, temperature: number, random: () => number): AiMove{
    const loss = (r: SearchResult) => maximizing ? candidates[0].score - r.score : r.score - candidates[0].score;
    const weights = candidates.map(r => Math.exp(-loss(r) / temperature));
    let roll = random() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < candidates.length; i++){
        roll -= weights[i];
        if (roll < 0) return candidates[i].move;
    }
    return candidates[0].move;
}

// `history` is the game so far (positions before the state being searched; a trailing copy of it is ignored).
// `elo` limits strength (see STRENGTH_LEVELS); omit it for full, deterministic strength. `random` only affects limited levels.
export type SearchOptions = { depth?: number; timeLimitMs?: number; history?: GameState[]; elo?: number | null; random?: () => number };

// Anything that can pick a move for the side to move; swap in another engine here.
export interface MoveAgent{
    chooseMove(state: GameState, history?: GameState[], elo?: number | null): Promise<AiMove | null>;
    cancel(): void;
}

// Iterative deepening: depth 1 always completes, deeper rounds are dropped if the time limit hits.
export function findBestMove(state: GameState, options: SearchOptions = {}): AiMove | null{
    const level = strengthLevel(options.elo);
    if (level !== null) return findLimitedMove(state, options, level);
    const maxDepth = options.depth ?? DEFAULT_DEPTH;
    const deadline = Date.now() + (options.timeLimitMs ?? DEFAULT_TIME_LIMIT_MS);
    let best: SearchResult | null = null;
    const killers: Killers = [];
    for (let depth = 1; depth <= maxDepth; depth++){
        try {
            const result = searchRoot(state, depth, true, depth === 1 ? NO_DEADLINE : deadline, best?.move ?? null, true, killers, options.history ?? []);
            if (result === null) break;
            best = result;
            if (Math.abs(result.score) >= MATE_SCORE - 100) break;
        } catch (err) {
            if (err instanceof SearchTimeout) break;
            throw err;
        }
        if (Date.now() > deadline) break;
    }
    return best === null ? null : best.move;
}

// Full-strength evaluation of a single position for post-game review. `score` is white-perspective centipawns
// (mate scores are +/-(MATE_SCORE - plies)); `move` is the engine's best move, null when the game is over there.
// Deterministic apart from the time limit, and independent of the player-facing strength levels.
export type PositionAnalysis = { move: AiMove | null; score: number; depth: number };
export type AnalysisOptions = { timeLimitMs?: number; maxDepth?: number };
export const ANALYSIS_MAX_DEPTH = 12;

export function analyzePosition(state: GameState, options: AnalysisOptions = {}): PositionAnalysis{
    if (isInsufficientMaterial(state.board) || state.halfmoveClock >= 100) return { move: null, score: 0, depth: 0 };
    if (!hasLegalMoves(state)){
        const mated = isInCheck(state.board, state.turn);
        return { move: null, score: !mated ? 0 : state.turn === 'w' ? -MATE_SCORE : MATE_SCORE, depth: 0 };
    }
    const maxDepth = options.maxDepth ?? ANALYSIS_MAX_DEPTH;
    const deadline = Date.now() + (options.timeLimitMs ?? DEFAULT_TIME_LIMIT_MS);
    let best: SearchResult | null = null;
    let reached = 0;
    const killers: Killers = [];
    for (let depth = 1; depth <= maxDepth; depth++){
        try {
            const result = searchRoot(state, depth, true, depth === 1 ? NO_DEADLINE : deadline, best?.move ?? null, true, killers);
            if (result === null) break;
            best = result;
            reached = depth;
            if (Math.abs(result.score) >= MATE_SCORE - 100) break;
        } catch (err) {
            if (err instanceof SearchTimeout) break;
            throw err;
        }
        if (Date.now() > deadline) break;
    }
    return best === null ? { move: null, score: 0, depth: 0 } : { move: best.move, score: best.score, depth: reached };
}

function findLimitedMove(state: GameState, options: SearchOptions, level: StrengthLevel): AiMove | null{
    const maxDepth = Math.min(options.depth ?? level.depth, level.depth);
    const deadline = Date.now() + Math.min(options.timeLimitMs ?? level.timeMs, level.timeMs);
    const maximizing = state.turn === 'w';
    let candidates: SearchResult[] = [];
    const killers: Killers = [];
    for (let depth = 1; depth <= maxDepth; depth++){
        try {
            const found = searchRootCandidates(state, depth, level.margin, depth === 1 ? NO_DEADLINE : deadline, candidates[0]?.move ?? null, killers, options.history ?? []);
            if (found.length === 0) break;
            found.sort((a, b) => maximizing ? b.score - a.score : a.score - b.score);
            candidates = found;
            if (Math.abs(found[0].score) >= MATE_SCORE - 100) break;
        } catch (err) {
            if (err instanceof SearchTimeout) break;
            throw err;
        }
        if (Date.now() > deadline) break;
    }
    if (candidates.length === 0) return null;
    if (Math.abs(candidates[0].score) >= MATE_SCORE - 100) return candidates[0].move;
    return pickWeighted(candidates, maximizing, level.temperature, options.random ?? Math.random);
}
