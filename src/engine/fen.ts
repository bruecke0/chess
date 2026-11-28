import type { Board, GameState, Piece, PieceType } from "./types";
import { isInCheck } from "./check";

const PIECE_TYPES = 'pnbrqk';

function squareName(row: number, col: number): string{
    return String.fromCharCode(97 + col) + (8 - row);
}

export function toFen(state: GameState): string{
    const ranks: string[] = [];
    for (let row = 0; row < 8; row++){
        let rank = '';
        let empty = 0;
        for (let col = 0; col < 8; col++){
            const piece = state.board[row][col];
            if (piece === null){
                empty++;
                continue;
            }
            if (empty > 0){
                rank += empty;
                empty = 0;
            }
            rank += piece.color === 'w' ? piece.type.toUpperCase() : piece.type;
        }
        if (empty > 0) rank += empty;
        ranks.push(rank);
    }
    const c = state.castling;
    const castling = (c.wK ? 'K' : '') + (c.wQ ? 'Q' : '') + (c.bK ? 'k' : '') + (c.bQ ? 'q' : '');
    const enPassant = state.enPassant === null ? '-' : squareName(state.enPassant.row, state.enPassant.col);
    return `${ranks.join('/')} ${state.turn} ${castling || '-'} ${enPassant} ${state.halfmoveClock} ${state.fullmoveNumber}`;
}

function parseBoard(placement: string): Board{
    const ranks = placement.split('/');
    if (ranks.length !== 8) throw new Error('Piece placement must have 8 ranks');
    const board: Board = [];
    for (const rank of ranks){
        const row: (Piece | null)[] = [];
        for (const ch of rank){
            if (ch >= '1' && ch <= '8'){
                for (let i = 0; i < Number(ch); i++) row.push(null);
            } else if (PIECE_TYPES.includes(ch.toLowerCase()) && ch.toLowerCase() !== ch.toUpperCase()){
                row.push({ color: ch === ch.toUpperCase() ? 'w' : 'b', type: ch.toLowerCase() as PieceType });
            } else {
                throw new Error(`Invalid piece character '${ch}'`);
            }
        }
        if (row.length !== 8) throw new Error('Each rank must cover exactly 8 files');
        board.push(row);
    }
    return board;
}

// Throws an Error with a readable message when the FEN is invalid.
export function fromFen(fen: string): GameState{
    const parts = fen.trim().split(/\s+/);
    if (parts.length !== 6) throw new Error('FEN must have 6 space-separated fields');
    const [placement, side, castlingField, epField, halfmove, fullmove] = parts;

    const board = parseBoard(placement);
    let whiteKings = 0;
    let blackKings = 0;
    for (let row = 0; row < 8; row++){
        for (let col = 0; col < 8; col++){
            const p = board[row][col];
            if (p === null) continue;
            if (p.type === 'k') p.color === 'w' ? whiteKings++ : blackKings++;
            if (p.type === 'p' && (row === 0 || row === 7)) throw new Error('Pawns cannot be on the first or last rank');
        }
    }
    if (whiteKings !== 1 || blackKings !== 1) throw new Error('Each side must have exactly one king');

    if (side !== 'w' && side !== 'b') throw new Error("Side to move must be 'w' or 'b'");

    if (!/^(-|K?Q?k?q?)$/.test(castlingField)) throw new Error('Invalid castling field');
    const castling = {
        wK: castlingField.includes('K'),
        wQ: castlingField.includes('Q'),
        bK: castlingField.includes('k'),
        bQ: castlingField.includes('q'),
    };
    const isKing = (row: number, col: number, color: 'w' | 'b') => {
        const p = board[row][col];
        return p !== null && p.type === 'k' && p.color === color;
    };
    const isRook = (row: number, col: number, color: 'w' | 'b') => {
        const p = board[row][col];
        return p !== null && p.type === 'r' && p.color === color;
    };
    if ((castling.wK || castling.wQ) && !isKing(7, 4, 'w')) throw new Error('Castling rights do not match white king position');
    if ((castling.bK || castling.bQ) && !isKing(0, 4, 'b')) throw new Error('Castling rights do not match black king position');
    if (castling.wK && !isRook(7, 7, 'w')) throw new Error('Castling rights do not match white h1 rook');
    if (castling.wQ && !isRook(7, 0, 'w')) throw new Error('Castling rights do not match white a1 rook');
    if (castling.bK && !isRook(0, 7, 'b')) throw new Error('Castling rights do not match black h8 rook');
    if (castling.bQ && !isRook(0, 0, 'b')) throw new Error('Castling rights do not match black a8 rook');

    let enPassant = null;
    if (epField !== '-'){
        if (!/^[a-h][36]$/.test(epField)) throw new Error('Invalid en passant square');
        const col = epField.charCodeAt(0) - 97;
        const row = 8 - Number(epField[1]);
        // Target is on rank 3 (row 5) when white just double-pushed (black to move), rank 6 (row 2) otherwise.
        if ((side === 'b') !== (row === 5)) throw new Error('En passant square does not match side to move');
        const pawnRow = side === 'w' ? row + 1 : row - 1;
        const pawn = board[pawnRow][col];
        if (pawn === null || pawn.type !== 'p' || pawn.color === side) throw new Error('No pawn available for en passant capture');
        if (board[row][col] !== null) throw new Error('En passant square must be empty');
        enPassant = { row, col };
    }

    if (!/^\d+$/.test(halfmove)) throw new Error('Invalid halfmove clock');
    if (!/^\d+$/.test(fullmove) || Number(fullmove) < 1) throw new Error('Invalid fullmove number');

    const waiting = side === 'w' ? 'b' : 'w';
    if (isInCheck(board, waiting)) throw new Error('The side not to move cannot be in check');

    return {
        board,
        turn: side,
        castling,
        enPassant,
        halfmoveClock: Number(halfmove),
        fullmoveNumber: Number(fullmove),
    };
}
