import { parentPort } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { getLegalMoves, hasLegalMoves, isInCheck } from '../../src/engine/check';
import { isInsufficientMaterial, isThreefoldRepetition } from '../../src/engine/draw';
import { toFen } from '../../src/engine/fen';
import { applyMove, createInitialState } from '../../src/engine/game';
import { moveToSan } from '../../src/engine/notation';
import type { GameState, PieceType, Position } from '../../src/engine/types';
import type { PgnResult } from '../../src/engine/pgn';

type Move = { from: Position; to: Position; promotion?: PieceType };
type FindBestMove = (state: GameState, options: { depth?: number; timeLimitMs?: number; history?: GameState[]; elo?: number | null; random?: () => number }) => Move | null;

export type GameTask = {
    id: number;
    aDir: string;
    bDir: string;
    aIsWhite: boolean;
    seed: number;
    openingPlies: number;
    movetime: number | null;
    depth: number | null;
    maxPlies: number;
    aElo: number | null;
    bElo: number | null;
};

export type GameOutcome = {
    id: number;
    aIsWhite: boolean;
    result: PgnResult;
    reason: string;
    startFen: string;
    sans: string[];
    plies: number;
};

const engines = new Map<string, FindBestMove>();

async function loadEngine(dir: string): Promise<FindBestMove> {
    let engine = engines.get(dir);
    if (!engine) {
        const mod = await import(pathToFileURL(path.join(dir, 'src', 'engine', 'ai.ts')).href);
        engine = mod.findBestMove as FindBestMove;
        engines.set(dir, engine);
    }
    return engine;
}

function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function allMoves(state: GameState): Move[] {
    const moves: Move[] = [];
    for (let row = 0; row < 8; row++) {
        for (let col = 0; col < 8; col++) {
            const piece = state.board[row][col];
            if (piece === null || piece.color !== state.turn) continue;
            const from = { row, col };
            for (const to of getLegalMoves(state, from)) moves.push({ from, to });
        }
    }
    return moves;
}

function terminal(state: GameState, history: GameState[]): { result: PgnResult; reason: string } | null {
    if (!hasLegalMoves(state)) {
        if (isInCheck(state.board, state.turn)) {
            return { result: state.turn === 'w' ? '0-1' : '1-0', reason: 'checkmate' };
        }
        return { result: '1/2-1/2', reason: 'stalemate' };
    }
    if (isInsufficientMaterial(state.board)) return { result: '1/2-1/2', reason: 'insufficient material' };
    if (state.halfmoveClock >= 100) return { result: '1/2-1/2', reason: '50-move rule' };
    if (isThreefoldRepetition(history)) return { result: '1/2-1/2', reason: 'threefold repetition' };
    return null;
}

function isPromotion(state: GameState, move: Move): boolean {
    const piece = state.board[move.from.row][move.from.col];
    return piece !== null && piece.type === 'p' && (move.to.row === 0 || move.to.row === 7);
}

// The seed is shared by both colour assignments of a pair, so each opening is played from both sides.
function playOpening(seed: number, plies: number): { state: GameState; history: GameState[]; sans: string[] } | null {
    const rng = mulberry32(seed);
    let state = createInitialState();
    const history = [state];
    const sans: string[] = [];
    for (let i = 0; i < plies; i++) {
        const moves = allMoves(state);
        if (moves.length === 0) return null;
        const move = moves[Math.floor(rng() * moves.length)];
        const promotion: PieceType | undefined = isPromotion(state, move) ? 'q' : undefined;
        sans.push(moveToSan(state, move.from, move.to, promotion));
        state = applyMove(state, move.from, move.to, promotion ?? 'q');
        history.push(state);
        if (terminal(state, history)) return null;
    }
    return { state, history, sans };
}

async function playGame(task: GameTask): Promise<GameOutcome> {
    const findA = await loadEngine(task.aDir);
    const findB = await loadEngine(task.bDir);
    let opening = null;
    // Derive a new seed (identically for both games of a pair) if a random opening ends the game outright.
    for (let attempt = 0; opening === null && attempt < 20; attempt++) {
        opening = playOpening(task.seed + attempt * 7919, task.openingPlies);
    }
    if (opening === null) throw new Error('could not generate a playable opening');
    let { state } = opening;
    const { history, sans } = opening;
    const rng = mulberry32(task.seed * 31 + task.id + 12345);
    const options = { depth: task.depth ?? 64, timeLimitMs: task.movetime ?? 24 * 3600 * 1000 };

    let end = terminal(state, history);
    while (end === null) {
        if (history.length - 1 >= task.maxPlies) {
            end = { result: '1/2-1/2', reason: 'move cap adjudication' };
            break;
        }
        const aToMove = (state.turn === 'w') === task.aIsWhite;
        const move = (aToMove ? findA : findB)(state, { ...options, history, elo: aToMove ? task.aElo : task.bElo, random: rng });
        if (move === null) {
            end = { result: '1/2-1/2', reason: 'no move returned' };
            break;
        }
        sans.push(moveToSan(state, move.from, move.to, move.promotion));
        state = applyMove(state, move.from, move.to, move.promotion ?? 'q');
        history.push(state);
        end = terminal(state, history);
    }
    return {
        id: task.id, aIsWhite: task.aIsWhite, result: end.result, reason: end.reason,
        startFen: toFen(createInitialState()), sans, plies: history.length - 1,
    };
}

parentPort!.on('message', async (task: GameTask) => {
    try {
        parentPort!.postMessage({ ok: true, outcome: await playGame(task) });
    } catch (err) {
        parentPort!.postMessage({ ok: false, id: task.id, error: err instanceof Error ? err.stack ?? err.message : String(err) });
    }
});
