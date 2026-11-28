import { createInitialBoard, getPiece, movePiece } from "./board";
import type { GameState, Position, Color, CastlingRights, PieceType } from "./types";


function clearCorner(castling: CastlingRights, pos: Position): void{
    if(pos.row === 7 && pos.col === 0) castling.wQ = false;
    if(pos.row === 7 && pos.col === 7) castling.wK = false;
    if(pos.row === 0 && pos.col === 0) castling.bQ = false;
    if(pos.row === 0 && pos.col === 7) castling.bK = false;
}

export function applyMove(state: GameState, from: Position, to: Position, promotion: PieceType = 'q'): GameState{
    const newBoard = movePiece(state.board, from, to, promotion);
    const piece = getPiece(state.board, from);
    if (piece !== null && piece.type === 'k' && Math.abs(to.col - from.col) === 2){
        const row = from.row;
        if (to.col === 6){
            newBoard[row][5] = newBoard[row][7];
            newBoard[row][7] = null;
        }
        else if (to.col === 2){
            newBoard[row][3] = newBoard[row][0];
            newBoard[row][0] = null;
        }
    }
    if (piece !== null && piece.type === 'p' && from.col !== to.col && getPiece(state.board, to) === null){
        newBoard[from.row][to.col] = null;
    }
    const newCastling = { ...state.castling};
    clearCorner(newCastling, from);
    clearCorner(newCastling, to);
    if (piece !== null && piece.type === 'k'){
        if (piece.color === 'w'){
            newCastling.wK = false;
            newCastling.wQ = false;
        } else {
            newCastling.bK = false;
            newCastling.bQ = false;
        }
    }
    let newEnPassant: Position | null = null;
    if (piece !== null && piece.type === 'p' && Math.abs(to.row - from.row) === 2){
        newEnPassant = {
            row: (from.row + to.row) / 2, col: from.col
        }
    }
    const isCapture = getPiece(state.board, to) !== null;
    const newClock = (piece !== null && piece.type === 'p') || isCapture ? 0 : state.halfmoveClock + 1;
    const newTurn : Color = state.turn === 'w' ? 'b' : 'w';
    return { 
        ...state, 
        board: newBoard, 
        turn: newTurn, 
        enPassant: newEnPassant, 
        castling: newCastling, 
        halfmoveClock: newClock,
        fullmoveNumber: state.turn === 'b' ? state.fullmoveNumber + 1 : state.fullmoveNumber
    }
}

export function createInitialState(): GameState{
    return {
      board: createInitialBoard(),
      turn: 'w',
      castling: { wK: true, wQ: true, bK: true, bQ: true},
      enPassant: null,
      halfmoveClock: 0,
      fullmoveNumber: 1,
    }; 
}