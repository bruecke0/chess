import { fromFen, toFen } from "../src/engine/fen";
import { getLegalMoves, hasLegalMoves, isInCheck } from "../src/engine/check";
import { applyMove } from "../src/engine/game";
import type { GameState, PieceType, Position } from "../src/engine/types";

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export function state(fen: string): GameState{
    return fromFen(fen);
}

// Algebraic square ("e4") to board position.
export function sq(name: string): Position{
    return { row: 8 - Number(name[1]), col: name.charCodeAt(0) - 97 };
}

export function name(pos: Position): string{
    return String.fromCharCode(97 + pos.col) + (8 - pos.row);
}

export function legalFrom(s: GameState, from: string): string[]{
    return getLegalMoves(s, sq(from)).map(name).sort();
}

export function play(s: GameState, from: string, to: string, promotion: PieceType = 'q'): GameState{
    return applyMove(s, sq(from), sq(to), promotion);
}

export function isCheckmate(s: GameState): boolean{
    return isInCheck(s.board, s.turn) === true && !hasLegalMoves(s);
}

export function isStalemate(s: GameState): boolean{
    return isInCheck(s.board, s.turn) !== true && !hasLegalMoves(s);
}

export { toFen };

// Counts leaf nodes, enumerating all four promotion choices.
export function perft(s: GameState, depth: number): number{
    if (depth === 0) return 1;
    let nodes = 0;
    const lastRow = s.turn === 'w' ? 0 : 7;
    for (let row = 0; row < 8; row++){
        for (let col = 0; col < 8; col++){
            const piece = s.board[row][col];
            if (piece === null || piece.color !== s.turn) continue;
            const from = { row, col };
            for (const to of getLegalMoves(s, from)){
                if (piece.type === 'p' && to.row === lastRow){
                    for (const promo of ['q', 'r', 'b', 'n'] as PieceType[]){
                        nodes += perft(applyMove(s, from, to, promo), depth - 1);
                    }
                } else if (depth === 1){
                    nodes++;
                } else {
                    nodes += perft(applyMove(s, from, to), depth - 1);
                }
            }
        }
    }
    return nodes;
}
