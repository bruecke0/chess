import { getPiece } from "./board";
import { getLegalMoves, hasLegalMoves, isInCheck } from "./check";
import { isInsufficientMaterial } from "./draw";
import { applyMove } from "./game";
import type { GameState, PieceType, Position } from "./types";

export type AiMove = { from: Position; to: Position; promotion?: PieceType };

export const MATE_SCORE = 100000;
export const DEFAULT_DEPTH = 2;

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

// Score in centipawns from white's perspective (positive favors white).
export function evaluate(state: GameState): number{
    let score = 0;
    for (let row = 0; row < 8; row++){
        for (let col = 0; col < 8; col++){
            const piece = getPiece(state.board, { row, col });
            if (piece === null) continue;
            if (piece.color === 'w') score += PIECE_VALUES[piece.type] + PST[piece.type][row][col];
            else score -= PIECE_VALUES[piece.type] + PST[piece.type][7 - row][col];
        }
    }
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

// White's score for a position, `ply` moves from the root. Plain minimax;
// alpha-beta can be added by threading alpha/beta through this function.
function search(state: GameState, depth: number, ply: number): number{
    if (isInsufficientMaterial(state.board) || state.halfmoveClock >= 100) return 0;
    if (!hasLegalMoves(state)){
        if (!isInCheck(state.board, state.turn)) return 0;
        return state.turn === 'w' ? -(MATE_SCORE - ply) : MATE_SCORE - ply;
    }
    if (depth === 0) return evaluate(state);
    const maximizing = state.turn === 'w';
    let best = maximizing ? -Infinity : Infinity;
    for (const move of allMoves(state)){
        const score = search(applyMove(state, move.from, move.to, move.promotion), depth - 1, ply + 1);
        if (maximizing ? score > best : score < best) best = score;
    }
    return best;
}

export function findBestMove(state: GameState, depth: number = DEFAULT_DEPTH): AiMove | null{
    const maximizing = state.turn === 'w';
    let bestMove: AiMove | null = null;
    let bestScore = maximizing ? -Infinity : Infinity;
    for (const move of allMoves(state)){
        const score = search(applyMove(state, move.from, move.to, move.promotion), Math.max(depth, 1) - 1, 1);
        if (maximizing ? score > bestScore : score < bestScore){
            bestScore = score;
            bestMove = move;
        }
    }
    return bestMove;
}
