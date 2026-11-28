import './style.css'
import { getPiece } from "./engine/board";
import { renderBoard, renderCaptured, renderMoves, renderPromotion } from "./ui/render";
import type { GameState, Piece, PieceType, Position } from './engine/types';
import { getLegalMoves, hasLegalMoves, isInCheck, findKing } from './engine/check';
import { applyMove, createInitialState } from './engine/game';
import { isInsufficientMaterial, isThreefoldRepetition } from './engine/draw';
import { moveToSan } from './engine/notation';

const app = document.getElementById('app')!;
const status = document.getElementById('status')!;
const restartBtn = document.getElementById('restart')!;
const promotionE1 = document.getElementById('promotion')!;
const flipBtn = document.getElementById('flip')!;
const undoBtn = document.getElementById('undo')!;
const movesE1 = document.getElementById('moves')!;
const capturedW = document.getElementById('captured-w')!;
const capturedB = document.getElementById('captured-b')!;

let selected: Position | null = null;
let pendingPromotion: { from: Position; to: Position } | null = null;
let lastMove: { from: Position; to: Position } | null = null;
let gameOver = false;
let flipped = false;
let history: { state: GameState; lastMove: { from: Position; to: Position } | null; captured: Piece[]}[] = [];
let moves: string[] = [];
let captured: Piece[] = [];

let state = createInitialState();

function undo(): void{
  const previous = history.pop();
  if (previous === undefined) return;
  state = previous.state;
  lastMove = previous.lastMove;
  captured = previous.captured;
  selected = null;
  gameOver = false;
  pendingPromotion = null;
  moves.pop();
  draw();
}

function restart(): void{
  state = createInitialState();
  selected = null;
  gameOver = false;
  pendingPromotion = null;
  lastMove = null;
  history = [];
  moves = [];
  captured = [];
  draw();
}

function playMove(from: Position, to: Position, promotion?: PieceType): void{
  console.log(moveToSan(state, from, to, promotion));
  let san = moveToSan(state, from, to, promotion);
  history.push({ state, lastMove, captured });
  const mover = getPiece(state.board, from);
  let taken = getPiece(state.board, to);
  if (taken === null && mover !== null && mover.type === 'p' && from.col !== to.col){
    taken = getPiece(state.board, { row: from.row, col: to.col });
  }
  if (taken !== null) captured = [...captured, taken];
  state = applyMove(state, from, to, promotion);
  if (isInCheck(state.board, state.turn)) {
    san += hasLegalMoves(state) ? '+' : '#';
  }
  moves.push(san);
  lastMove = { from, to };
  const insufficientMaterial = isInsufficientMaterial(state.board);
  if (insufficientMaterial){
    status.textContent = 'DRAW: insufficient material';
    gameOver = true;
  }
  if (state.halfmoveClock >= 100){
    gameOver = true;
    status.textContent = 'DRAW: 50-move rule';
  }
  if (isThreefoldRepetition([...history.map(h => h.state), state])){
    gameOver = true;
    status.textContent = 'DRAW: threefold repetition';
  }
  const canMove = hasLegalMoves(state);
  const inCheck = isInCheck(state.board, state.turn);
  if (!canMove && inCheck){
    status.textContent = state.turn === 'w' ? 'CHECKMATE black won' : 'CHECKMATE white won';
    gameOver = true;
  }
  else if (!canMove && !inCheck){
    status.textContent = 'STALEMATE';
    gameOver = true;
  }
}

function handleClick(pos: Position): void {
  if (pendingPromotion !== null) return;
  if (gameOver) return;
  if (selected === null) {
    const piece = getPiece(state.board, pos);
    if (piece !== null && piece.color === state.turn) selected = pos;
  } else {
    if (selected.row === pos.row && selected.col === pos.col) {
      selected = null;
    } else {
      const legal = getLegalMoves(state, selected);
      const ok = legal.some(m => m.row === pos.row && m.col === pos.col);
      if (ok){
        const piece = getPiece(state.board, selected);
        const isPromotion = (
          piece !== null && piece.type === 'p' && pos.row === (piece.color === 'w' ? 0 : 7));
        if (isPromotion) {
          pendingPromotion = { from: selected, to: pos };
        } else {
          playMove(selected, pos);
        }
      }
      selected = null;
    }
  }
  draw();
}

restartBtn.addEventListener('click', restart);
undoBtn.addEventListener('click', undo);
flipBtn.addEventListener('click', () => {
  flipped = !flipped;
  draw();
});

function choosePromotion(type: PieceType): void{
  if (pendingPromotion === null) return;
  playMove(pendingPromotion.from, pendingPromotion.to, type);
  pendingPromotion = null;
  selected = null;
  draw();
}

function draw(): void{
  let targets: Position[] = [];
  if (selected !== null && !gameOver){
    targets = getLegalMoves(state, selected);
  }
  const inCheck = isInCheck(state.board, state.turn);
  const checkSquare = inCheck ? findKing(state.board, state.turn) : null;
  renderBoard(state.board, app, handleClick, selected, targets, lastMove, checkSquare, flipped);
  if (!gameOver){
    status.textContent = state.turn === 'w' ? 'White to move' : 'Black to move';
    if (inCheck) status.append(" CHECK");
  }
  if (pendingPromotion !== null){
    renderPromotion(promotionE1, state.turn, choosePromotion);
  } else {
    promotionE1.innerHTML = '';
  }
  renderCaptured(flipped ? capturedB : capturedW, captured.filter(p => p.color === 'b'));
  renderCaptured(flipped ? capturedW : capturedB, captured.filter(p => p.color === 'w'));
  renderMoves(movesE1, moves);
}

draw();