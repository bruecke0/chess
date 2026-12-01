import { getPiece } from "./board";
import type { Board, GameState, PieceType } from "./types";

export function positionKey(state: GameState): string{
    let placement = '';
    for (let row = 0; row < 8; row++){
        for (let col = 0; col < 8; col++){
            const piece = getPiece(state.board, {row, col});
            placement += piece === null ? '.' : (piece.color === 'w' ? piece.type.toUpperCase() : piece.type);
        }
        placement += '/';
    }
    const c = state.castling;
    const castling = (c.wK ? 'K' : '') + (c.wQ ? 'Q' : '') + (c.bK ? 'k' : '') + (c.bQ ? 'q' : '');
    let enPassant = '-';
    if (state.enPassant !== null){
        const { row, col } = state.enPassant;
        const pawnRow = state.turn === 'w' ? row + 1 : row - 1;
        const canCapture = [col - 1, col + 1].some(adj => {
            if (adj < 0 || adj > 7) return false;
            const p = getPiece(state.board, { row: pawnRow, col: adj });
            return p !== null && p.type === 'p' && p.color === state.turn;
        });
        if (canCapture) enPassant = `${row}${col}`;
    }
    return `${placement} ${state.turn} ${castling || '-'} ${enPassant}`;
}

export function isThreefoldRepetition(states: GameState[]): boolean{
    if (states.length === 0) return false;
    const key = positionKey(states[states.length - 1]);
    return states.filter(s => positionKey(s) === key).length >= 3;
}

export function isInsufficientMaterial(board: Board): boolean{
    const material: PieceType[] = [];
    const bishopSquareColors = new Set<number>();
    for (let row = 0; row < 8; row++){
        for (let col = 0; col < 8; col++){
            const piece = getPiece(board, {row, col});
            if (piece === null || piece.type === 'k'){
                continue;
            }
            material.push(piece.type); 
            if (piece.type === 'b') bishopSquareColors.add((row + col) % 2);
        }
    }
    if (material.length === 0){
        return true;
    } else if (material.length === 1 && (material.includes('n') || material.includes('b'))){
        return true;
    }
    // only bishops, all on the same square colour
    return material.every(type => type === 'b') && bishopSquareColors.size === 1;
}