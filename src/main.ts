import './style.css'
import { initTheme } from './ui/theme';
initTheme();
import { getPiece } from "./engine/board";
import { animateMoves, renderBoard, renderCaptured, renderMoves, renderPromotion } from "./ui/render";
import { renderEvalBar, renderEvalGraph, renderReviewMoves, renderSummary } from './ui/reviewView';
import { startReview } from './engine/reviewAgent';
import type { ReviewJob } from './engine/reviewAgent';
import { QUALITY_INFO, REVIEW_MAX_DEPTH, REVIEW_TIME_MS, classifyMove, replayPositions, summarize } from './engine/review';
import type { MoveReview } from './engine/review';
import type { PositionAnalysis } from './engine/ai';
import type { GameState, Piece, PieceType, Position } from './engine/types';
import { getLegalMoves, hasLegalMoves, isInCheck, findKing } from './engine/check';
import { applyMove, createInitialState } from './engine/game';
import { isInsufficientMaterial, isThreefoldRepetition } from './engine/draw';
import { moveToSan } from './engine/notation';
import { fromFen, toFen } from './engine/fen';
import { exportPgn, parsePgn } from './engine/pgn';
import type { PgnResult } from './engine/pgn';
import { createWorkerAgent } from './engine/agent';
import { STRENGTH_LEVELS } from './engine/ai';
import { isMuted, playSound, setMuted, unlockAudio } from './ui/sound';
import { OnlineClient, getToken } from './net/client';
import { LOW_TIME_MS, formatClock, isTimeControlId } from './net/clock';
import type { ClockSync } from './net/clock';
import type { ConnectionStatus } from './net/client';
import { describeResult } from './net/protocol';
import type { ClientMessage, GameResult, Players, Role, ServerMessage } from './net/protocol';

const app = document.getElementById('app')!;
const status = document.getElementById('status')!;
const restartBtn = document.getElementById('restart')!;
const promotionE1 = document.getElementById('promotion')!;
const flipBtn = document.getElementById('flip')!;
const undoBtn = document.getElementById('undo')!;
const movesE1 = document.getElementById('moves')!;
const capturedW = document.getElementById('captured-w')!;
const capturedB = document.getElementById('captured-b')!;
const exportFenBtn = document.getElementById('export-fen')!;
const importFenBtn = document.getElementById('import-fen')!;
const fenOutput = document.getElementById('fen-output') as HTMLInputElement;
const fenInput = document.getElementById('fen-input') as HTMLInputElement;
const fenError = document.getElementById('fen-error')!;
const exportPgnBtn = document.getElementById('export-pgn')!;
const importPgnBtn = document.getElementById('import-pgn')!;
const importReviewPgnBtn = document.getElementById('import-review-pgn')!;
const pgnOutput = document.getElementById('pgn-output') as HTMLTextAreaElement;
const pgnInput = document.getElementById('pgn-input') as HTMLTextAreaElement;
const pgnError = document.getElementById('pgn-error')!;
const opponentSelect = document.getElementById('opponent') as HTMLSelectElement;
const strengthSelect = document.getElementById('strength') as HTMLSelectElement;
const onlineLobby = document.getElementById('online-lobby')!;
const onlineControls = document.getElementById('online-controls')!;
const onlineStatus = document.getElementById('online-status')!;
const onlineCodeInput = document.getElementById('online-code') as HTMLInputElement;
const onlineClockSelect = document.getElementById('online-clock') as HTMLSelectElement;
const clockTop = document.getElementById('clock-top')!;
const clockBottom = document.getElementById('clock-bottom')!;
const onlineCreateBtn = document.getElementById('online-create')!;
const onlineJoinBtn = document.getElementById('online-join')!;
const onlineResignBtn = document.getElementById('online-resign') as HTMLButtonElement;
const onlineDrawBtn = document.getElementById('online-draw') as HTMLButtonElement;
const onlineAcceptBtn = document.getElementById('online-accept-draw')!;
const onlineDeclineBtn = document.getElementById('online-decline-draw')!;
const onlineRematchBtn = document.getElementById('online-rematch') as HTMLButtonElement;
const onlineLeaveBtn = document.getElementById('online-leave')!;

let startNumber = 1;
let startsWithBlack = false;
let startFen = toFen(createInitialState());
let silent = false;

const GAME_KEY = 'chess.game';
const SETTINGS_KEY = 'chess.settings';
type SavedMove = { from: Position; to: Position; promotion?: PieceType };

let selected: Position | null = null;
let pendingPromotion: { from: Position; to: Position } | null = null;
let lastMove: { from: Position; to: Position } | null = null;
let gameOver = false;
let flipped = false;
let history: { state: GameState; lastMove: { from: Position; to: Position } | null; captured: Piece[]}[] = [];
let moves: string[] = [];
let moveList: SavedMove[] = [];
let captured: Piece[] = [];

type Opponent = 'off' | 'w' | 'b';
let computer: Opponent = 'off';
// Target Elo of the computer on this engine's own scale; null is full strength (Max).
let strength: number | null = null;
let thinking = false;
let searchId = 0;
const agent = createWorkerAgent();

let pendingSlides: { from: Position; to: Position }[] = [];

const ROOM_KEY = 'chess.onlineRoom';
type OnlineState = {
  client: OnlineClient;
  conn: ConnectionStatus;
  code: string | null;
  role: Role | null;
  players: Players;
  result: GameResult | null;
  drawOffer: 'w' | 'b' | null;
  rematchOffer: 'w' | 'b' | null;
  awaiting: boolean;
  skipEcho: boolean;
  clock: { sync: ClockSync; at: number } | null;
};
// While set, the game is server-driven and nothing touches the saved single-player game.
let online: OnlineState | null = null;
let onlineNotice = '';

let state = createInitialState();

function cancelComputer(): void{
  searchId++;
  thinking = false;
  agent.cancel();
}

function humanTurn(): boolean{
  if (online !== null){
    if (online.conn !== 'open' || online.awaiting || online.role === null || online.role === 'spectator') return false;
    return state.turn === online.role && online.players[online.role === 'w' ? 'b' : 'w'] !== 'empty';
  }
  return review === null && !thinking && state.turn !== computer;
}

function scheduleComputer(): void{
  if (online !== null || review !== null || computer !== state.turn || gameOver || thinking || pendingPromotion !== null) return;
  thinking = true;
  const id = ++searchId;
  agent.chooseMove(state, history.map(h => h.state), strength).then(move => {
    if (id !== searchId) return;
    thinking = false;
    let failed: string | null = null;
    try {
      if (move !== null) playMove(move.from, move.to, move.promotion);
      else failed = 'Computer found no move';
    } catch (err) {
      console.error(err);
      failed = 'Computer move failed';
    }
    draw();
    if (failed !== null) status.textContent = failed + ' - make a move or change opponent';
  }, err => {
    if (id !== searchId) return;
    console.error(err);
    thinking = false;
    draw();
    status.textContent = 'Computer move failed - make a move or change opponent';
  });
}

function undo(): void{
  if (thinking || online !== null || review !== null) return;
  let count = 1;
  if (computer !== 'off' && history.length >= 1 && history[history.length - 1].state.turn === computer) count = 2;
  if (history.length < count) return;
  let previous = history[history.length - 1];
  for (let i = 0; i < count; i++){
    previous = history.pop()!;
    moves.pop();
    moveList.pop();
  }
  state = previous.state;
  lastMove = previous.lastMove;
  captured = previous.captured;
  selected = null;
  gameOver = false;
  pendingPromotion = null;
  draw();
}

function importFen(fen: string): void{
  if (online !== null) return;
  exitReview();
  let imported: GameState;
  try {
    imported = fromFen(fen);
  } catch (err) {
    fenError.textContent = err instanceof Error ? err.message : 'Invalid FEN';
    return;
  }
  fenError.textContent = '';
  cancelComputer();
  state = imported;
  selected = null;
  pendingPromotion = null;
  pendingSlides = [];
  lastMove = null;
  history = [];
  moves = [];
  moveList = [];
  captured = [];
  startNumber = state.fullmoveNumber;
  startsWithBlack = state.turn === 'b';
  startFen = toFen(state);
  pgnError.textContent = '';
  gameOver = false;
  if (isInsufficientMaterial(state.board)){
    status.textContent = 'DRAW: insufficient material';
    gameOver = true;
  } else if (state.halfmoveClock >= 100){
    status.textContent = 'DRAW: 50-move rule';
    gameOver = true;
  } else if (!hasLegalMoves(state)){
    if (isInCheck(state.board, state.turn)){
      status.textContent = state.turn === 'w' ? 'CHECKMATE black won' : 'CHECKMATE white won';
    } else {
      status.textContent = 'STALEMATE';
    }
    gameOver = true;
  }
  fenOutput.value = '';
  fenInput.value = '';
  draw();
  document.getElementById('fen-dialog')!.hidden = true;
}

function currentResult(): PgnResult{
  if (online?.result) return online.result.winner === null ? '1/2-1/2' : online.result.winner === 'w' ? '1-0' : '0-1';
  if (!gameOver) return '*';
  if (isInCheck(state.board, state.turn) && !hasLegalMoves(state)) return state.turn === 'w' ? '0-1' : '1-0';
  return '1/2-1/2';
}

function importPgn(text: string, thenReview = false): void{
  if (online !== null) return;
  let game;
  try {
    game = parsePgn(text);
  } catch (err) {
    pgnError.textContent = err instanceof Error ? err.message : 'Invalid PGN';
    return;
  }
  pgnError.textContent = '';
  fenError.textContent = '';
  loadGame(game.startState, game.moves);
  fenOutput.value = '';
  pgnOutput.value = '';
  pgnInput.value = '';
  draw();
  document.getElementById('pgn-dialog')!.hidden = true;
  if (thenReview) enterReview(true);
}

function loadGame(start: GameState, list: SavedMove[]): void{
  cancelComputer();
  exitReview();
  state = start;
  selected = null;
  pendingPromotion = null;
  pendingSlides = [];
  lastMove = null;
  history = [];
  moves = [];
  moveList = [];
  captured = [];
  startNumber = state.fullmoveNumber;
  startsWithBlack = state.turn === 'b';
  startFen = toFen(state);
  gameOver = false;
  silent = true;
  try {
    for (const m of list){
      gameOver = false;
      if (!getLegalMoves(state, m.from).some(t => t.row === m.to.row && t.col === m.to.col)){
        throw new Error('Illegal move in saved game');
      }
      playMove(m.from, m.to, m.promotion, true);
    }
  } finally {
    silent = false;
  }
  if (list.length === 0){
    if (!hasLegalMoves(state)){
      status.textContent = isInCheck(state.board, state.turn)
        ? (state.turn === 'w' ? 'CHECKMATE black won' : 'CHECKMATE white won')
        : 'STALEMATE';
      gameOver = true;
    }
  }
}

function restart(): void{
  if (online !== null) return;
  cancelComputer();
  exitReview();
  state = createInitialState();
  selected = null;
  gameOver = false;
  pendingPromotion = null;
  lastMove = null;
  history = [];
  moves = [];
  moveList = [];
  captured = [];
  startNumber = 1;
  startsWithBlack = false;
  startFen = toFen(state);
  fenError.textContent = '';
  pgnError.textContent = '';
  draw();
}

function playMove(from: Position, to: Position, promotion?: PieceType, skipAnimation = false): void{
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
  moveList.push({ from, to, promotion });
  lastMove = { from, to };
  pendingSlides = skipAnimation ? [] : [{ from, to }];
  if (!skipAnimation && mover !== null && mover.type === 'k' && Math.abs(from.col - to.col) === 2) {
    const kingside = to.col > from.col;
    pendingSlides.push({ from: { row: from.row, col: kingside ? 7 : 0 }, to: { row: from.row, col: kingside ? 5 : 3 } });
  }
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
  if (silent) return;
  if (gameOver) playSound('end');
  else if (inCheck) playSound('check');
  else if (promotion !== undefined) playSound('promote');
  else if (mover !== null && mover.type === 'k' && Math.abs(from.col - to.col) === 2) playSound('castle');
  else if (taken !== null) playSound('capture');
  else playSound('move');
}

function cancelPromotion(): void{
  pendingPromotion = null;
  selected = null;
  draw();
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && pendingPromotion !== null) cancelPromotion();
});

function handleClick(pos: Position): void {
  if (pendingPromotion !== null){
    cancelPromotion();
    return;
  }
  if (gameOver || !humanTurn()) return;
  if (selected === null) {
    const piece = getPiece(state.board, pos);
    if (piece !== null && piece.color === state.turn) selected = pos;
  } else {
    if (selected.row === pos.row && selected.col === pos.col) {
      selected = null;
    } else {
      tryMove(selected, pos);
      selected = null;
    }
  }
  draw();
}

function tryMove(from: Position, to: Position, skipAnimation = false): void {
  const legal = getLegalMoves(state, from);
  if (!legal.some(m => m.row === to.row && m.col === to.col)) return;
  const piece = getPiece(state.board, from);
  const isPromotion = (
    piece !== null && piece.type === 'p' && to.row === (piece.color === 'w' ? 0 : 7));
  if (isPromotion) {
    pendingPromotion = { from, to };
  } else {
    commitMove(from, to, undefined, skipAnimation);
  }
}

function commitMove(from: Position, to: Position, promotion?: PieceType, skipAnimation = false): void{
  if (online === null){
    playMove(from, to, promotion, skipAnimation);
    return;
  }
  // the server is authoritative: the move is applied when it echoes it back
  if (online.client.send({ type: 'move', from, to, promotion })){
    online.awaiting = true;
    online.skipEcho = skipAnimation;
  }
}

function squareAt(x: number, y: number): Position | null {
  const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('.square');
  if (!el || !app.contains(el)) return null;
  return { row: Number(el.dataset.row), col: Number(el.dataset.col) };
}

const DRAG_THRESHOLD = 5;
let suppressClick = false;

app.addEventListener('click', e => {
  if (suppressClick) {
    e.stopPropagation();
    suppressClick = false;
  }
}, true);

app.addEventListener('pointerdown', e => {
  if (!e.isPrimary || e.button !== 0) return;
  if (pendingPromotion !== null || gameOver || !humanTurn()) return;
  const from = squareAt(e.clientX, e.clientY);
  if (from === null) return;
  const piece = getPiece(state.board, from);
  if (piece === null || piece.color !== state.turn) return;

  const startX = e.clientX;
  const startY = e.clientY;
  const pointerId = e.pointerId;
  let ghost: HTMLElement | null = null;

  const moveGhost = (x: number, y: number) => {
    if (ghost) ghost.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
  };

  const cleanup = () => {
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);
    document.removeEventListener('pointercancel', onCancel);
    ghost?.remove();
  };

  const onMove = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    if (ghost === null) {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD) return;
      selected = from;
      draw();
      const source = app.querySelector<HTMLElement>(
        `.square[data-row="${from.row}"][data-col="${from.col}"]`);
      ghost = document.createElement('div');
      ghost.className = 'drag-ghost';
      ghost.textContent = source?.firstChild?.textContent ?? '';
      ghost.dataset.color = source?.dataset.color ?? '';
      if (source) {
        ghost.style.width = ghost.style.height = `${source.offsetWidth}px`;
        source.classList.add('dragging');
      }
      document.body.appendChild(ghost);
    }
    ev.preventDefault();
    moveGhost(ev.clientX, ev.clientY);
  };

  const onUp = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    const dragged = ghost !== null;
    cleanup();
    if (!dragged) return;
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 0);
    const to = squareAt(ev.clientX, ev.clientY);
    if (to !== null) tryMove(from, to, true);
    selected = null;
    draw();
  };

  const onCancel = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    const dragged = ghost !== null;
    cleanup();
    if (dragged) {
      selected = null;
      draw();
    }
  };

  document.addEventListener('pointermove', onMove, { passive: false });
  document.addEventListener('pointerup', onUp);
  document.addEventListener('pointercancel', onCancel);
});

restartBtn.addEventListener('click', restart);
undoBtn.addEventListener('click', undo);
exportFenBtn.addEventListener('click', () => {
  const fen = toFen(state);
  fenOutput.value = fen;
  fenOutput.select();
  navigator.clipboard?.writeText(fen).catch(() => {});
});
importFenBtn.addEventListener('click', () => importFen(fenInput.value));
fenInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') importFen(fenInput.value);
});
exportPgnBtn.addEventListener('click', () => {
  const pgn = exportPgn(moves, startFen, currentResult());
  pgnOutput.value = pgn;
  pgnOutput.select();
  navigator.clipboard?.writeText(pgn).catch(() => {});
});
importPgnBtn.addEventListener('click', () => importPgn(pgnInput.value));
importReviewPgnBtn.addEventListener('click', () => importPgn(pgnInput.value, true));
function wireDialog(openId: string, dialogId: string, focusEl: HTMLElement): void{
  const dialog = document.getElementById(dialogId)!;
  const opener = document.getElementById(openId)!;
  const close = () => {
    dialog.hidden = true;
    opener.focus();
  };
  opener.addEventListener('click', () => {
    dialog.hidden = false;
    focusEl.focus();
  });
  dialog.querySelector('.io-close')!.addEventListener('click', close);
  dialog.addEventListener('pointerdown', e => {
    if (e.target === dialog) close();
  });
  dialog.addEventListener('keydown', e => {
    if (e.key === 'Escape') close();
  });
}
wireDialog('open-fen', 'fen-dialog', exportFenBtn);
wireDialog('open-pgn', 'pgn-dialog', exportPgnBtn);
const muteBtn = document.getElementById('mute')!;
muteBtn.addEventListener('click', () => {
  setMuted(!isMuted());
  muteBtn.textContent = isMuted() ? 'Sound: off' : 'Sound: on';
});
document.addEventListener('pointerdown', unlockAudio, { once: true });
for (const level of STRENGTH_LEVELS) strengthSelect.add(new Option(String(level.elo), String(level.elo)));
strengthSelect.add(new Option('Max', 'max'));
strengthSelect.value = 'max';
strengthSelect.addEventListener('change', () => {
  strength = strengthSelect.value === 'max' ? null : Number(strengthSelect.value);
  saveSettings();
});
opponentSelect.addEventListener('change', () => {
  cancelComputer();
  computer = opponentSelect.value as Opponent;
  if (computer !== 'off') flipped = computer === 'w';
  selected = null;
  draw();
});
flipBtn.addEventListener('click', () => {
  flipped = !flipped;
  draw();
});

function choosePromotion(type: PieceType): void{
  if (pendingPromotion === null) return;
  commitMove(pendingPromotion.from, pendingPromotion.to, type);
  pendingPromotion = null;
  selected = null;
  draw();
}

function saveGame(): void{
  if (online !== null) return;
  try {
    localStorage.setItem(GAME_KEY, JSON.stringify({ v: 1, startFen, moves: moveList }));
  } catch { /* storage unavailable or full */ }
}

function saveSettings(): void{
  if (online !== null) return;
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ flipped, muted: isMuted(), computer, strength }));
  } catch { /* storage unavailable or full */ }
}

function isPos(p: unknown): p is Position{
  if (typeof p !== 'object' || p === null) return false;
  const { row, col } = p as Position;
  return Number.isInteger(row) && Number.isInteger(col) && row >= 0 && row < 8 && col >= 0 && col < 8;
}

function restoreSaved(): void{
  try {
    const settings = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null');
    if (settings !== null && typeof settings === 'object'){
      flipped = settings.flipped === true;
      computer = settings.computer === 'w' || settings.computer === 'b' ? settings.computer : 'off';
      strength = STRENGTH_LEVELS.some(l => l.elo === settings.strength) ? settings.strength : null;
      setMuted(settings.muted === true);
    }
  } catch { /* ignore corrupt settings */ }
  muteBtn.textContent = isMuted() ? 'Sound: off' : 'Sound: on';
  opponentSelect.value = computer;
  strengthSelect.value = strength === null ? 'max' : String(strength);
  try {
    const raw = localStorage.getItem(GAME_KEY);
    if (raw === null) return;
    const saved = JSON.parse(raw);
    if (saved === null || typeof saved !== 'object' || saved.v !== 1
      || typeof saved.startFen !== 'string' || !Array.isArray(saved.moves)) throw new Error('Invalid save');
    const start = fromFen(saved.startFen);
    for (const m of saved.moves){
      if (m === null || typeof m !== 'object' || !isPos(m.from) || !isPos(m.to)
        || (m.promotion !== undefined && !['q', 'r', 'b', 'n'].includes(m.promotion))) throw new Error('Invalid move');
    }
    loadGame(start, saved.moves);
  } catch {
    restart();
  }
}

function draw(): void{
  if (review !== null){
    drawReview();
    return;
  }
  setReviewLayout(false);
  reviewPanel.hidden = true;
  reviewOpenBtn.hidden = !canReview();
  saveGame();
  saveSettings();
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
    if (thinking) status.append(" - computer thinking...");
  }
  if (pendingPromotion !== null){
    status.textContent = 'Choose a promotion piece (Esc or click the board to cancel)';
    renderPromotion(promotionE1, state.turn, choosePromotion);
  } else {
    promotionE1.innerHTML = '';
  }
  // #captured-w is the top strip, #captured-b the bottom; each shows what its side's player captured
  renderCaptured(flipped ? capturedB : capturedW, captured.filter(p => p.color === 'w'));
  renderCaptured(flipped ? capturedW : capturedB, captured.filter(p => p.color === 'b'));
  renderMoves(movesE1, moves, startNumber, startsWithBlack);
  animateMoves(app, pendingSlides);
  pendingSlides = [];
  renderOnline();
  updateGameOver();
  scheduleComputer();
}

const opponentOf = (color: 'w' | 'b'): 'w' | 'b' => color === 'w' ? 'b' : 'w';

function renderOnline(): void{
  updateClocks();
  const lockable = [restartBtn, undoBtn, importFenBtn, importPgnBtn, importReviewPgnBtn, opponentSelect, fenInput, pgnInput] as HTMLButtonElement[];
  for (const el of lockable) el.disabled = online !== null;
  strengthSelect.disabled = online !== null || computer === 'off';
  onlineLobby.hidden = online !== null;
  onlineControls.hidden = online === null;
  if (online === null){
    onlineStatus.textContent = onlineNotice;
    return;
  }
  const { role, players } = online;
  const player = role === 'w' || role === 'b' ? role : null;
  const parts: string[] = [];
  if (online.conn !== 'open') parts.push(online.conn === 'connecting' ? 'Connecting to server...' : 'Connection lost - reconnecting...');
  if (online.code !== null) parts.push(`Room ${online.code} (share this code)`);
  if (player !== null) parts.push(`You are ${player === 'w' ? 'White' : 'Black'}`);
  else if (role === 'spectator') parts.push('Spectating');
  if (player !== null && online.conn === 'open'){
    const opp = players[opponentOf(player)];
    if (opp === 'empty') parts.push('Waiting for opponent to join...');
    else if (opp === 'offline') parts.push('Opponent disconnected');
    if (!gameOver && opp !== 'empty') parts.push(state.turn === player ? 'Your turn' : "Opponent's turn");
  }
  if (onlineNotice !== '') parts.push(onlineNotice);
  onlineStatus.textContent = parts.join(' - ');
  const playing = player !== null && !gameOver && online.conn === 'open' && players[opponentOf(player)] !== 'empty';
  const offered = online.drawOffer;
  onlineResignBtn.hidden = onlineDrawBtn.hidden = player === null;
  onlineResignBtn.disabled = !playing;
  onlineDrawBtn.disabled = !playing || offered === player;
  onlineDrawBtn.textContent = offered !== null && offered === player ? 'Draw offered' : 'Offer draw';
  const incoming = playing && offered !== null && offered !== player;
  onlineAcceptBtn.hidden = onlineDeclineBtn.hidden = !incoming;
  onlineRematchBtn.hidden = player === null || !gameOver;
  onlineRematchBtn.disabled = online.conn !== 'open' || players[opponentOf(player ?? 'w')] === 'empty' || online.rematchOffer === player;
  onlineRematchBtn.textContent = online.rematchOffer === null ? 'Rematch'
    : online.rematchOffer === player ? 'Rematch requested' : 'Accept rematch';
}

function applyOnlineResult(result: GameResult): void{
  if (online === null) return;
  online.result = result;
  online.drawOffer = null;
  online.rematchOffer = null;
  if (!gameOver) playSound('end');
  gameOver = true;
  selected = null;
  pendingPromotion = null;
  status.textContent = describeResult(result);
}

function setOnlineClock(sync: ClockSync | undefined): void{
  if (online === null) return;
  online.clock = sync === undefined ? null : { sync, at: performance.now() };
}

function paintClock(el: HTMLElement, color: 'w' | 'b'): void{
  const c = online?.clock;
  if (c === null || c === undefined){
    el.hidden = true;
    return;
  }
  const running = c.sync.running === color && !gameOver;
  const ms = c.sync[color] - (running ? performance.now() - c.at : 0);
  el.hidden = false;
  el.textContent = formatClock(ms);
  el.classList.toggle('active', running);
  el.classList.toggle('low', ms < LOW_TIME_MS);
  el.title = color === 'w' ? 'White' : 'Black';
}

function updateClocks(): void{
  const bottom = flipped ? 'b' : 'w';
  paintClock(clockBottom, bottom);
  paintClock(clockTop, opponentOf(bottom));
}
setInterval(() => { if (online?.clock) updateClocks(); }, 100);

function onServerMessage(msg: ServerMessage): void{
  if (online === null) return;
  onlineNotice = '';
  switch (msg.type){
    case 'joined': {
      online.code = msg.code;
      online.role = msg.role;
      online.players = msg.players;
      online.drawOffer = msg.drawOffer;
      online.rematchOffer = msg.rematchOffer;
      online.result = null;
      online.awaiting = false;
      setOnlineClock(msg.clock);
      online.client.setHello({ type: 'join', code: msg.code, token: getToken() });
      try {
        sessionStorage.setItem(ROOM_KEY, msg.code);
      } catch { /* storage unavailable */ }
      try {
        loadGame(createInitialState(), msg.moves);
      } catch {
        onlineNotice = 'Could not load the game from the server';
      }
      flipped = msg.role === 'b';
      if (msg.result !== null) applyOnlineResult(msg.result);
      break;
    }
    case 'move': {
      const mine = msg.by === online.role;
      online.awaiting = false;
      setOnlineClock(msg.clock);
      selected = null;
      pendingPromotion = null;
      playMove(msg.move.from, msg.move.to, msg.move.promotion, mine && online.skipEcho);
      break;
    }
    case 'presence': online.players = msg.players; break;
    case 'result':
      setOnlineClock(msg.clock);
      applyOnlineResult(msg.result);
      break;
    case 'draw-offer': online.drawOffer = msg.by; break;
    case 'draw-declined': online.drawOffer = null; break;
    case 'rematch-offer': online.rematchOffer = msg.by; break;
    case 'error':
      online.awaiting = false;
      if (online.code === null || msg.message === 'Room not found' || msg.message.includes('taken over')){
        leaveOnline(msg.message);
        return;
      }
      onlineNotice = msg.message;
      break;
  }
  draw();
}

function startOnline(hello: ClientMessage): void{
  if (online !== null) return;
  cancelComputer();
  onlineNotice = '';
  online = {
    client: new OnlineClient(hello, onServerMessage, conn => {
      if (online === null) return;
      online.conn = conn;
      draw();
    }),
    conn: 'connecting', code: null, role: null, players: { w: 'empty', b: 'empty' },
    result: null, drawOffer: null, rematchOffer: null, awaiting: false, skipEcho: false, clock: null,
  };
  loadGame(createInitialState(), []);
  flipped = false;
  draw();
}

function leaveOnline(notice = ''): void{
  if (online === null) return;
  online.client.close();
  online = null;
  try {
    sessionStorage.removeItem(ROOM_KEY);
  } catch { /* storage unavailable */ }
  if (localStorage.getItem(GAME_KEY) === null) restart();
  else restoreSaved();
  onlineNotice = notice;
  draw();
}

onlineCreateBtn.addEventListener('click', () => {
  const control = onlineClockSelect.value;
  startOnline(isTimeControlId(control)
    ? { type: 'create', token: getToken(), timeControl: control }
    : { type: 'create', token: getToken() });
});
function joinFromInput(): void{
  const code = onlineCodeInput.value.trim().toUpperCase();
  if (code === '') {
    onlineNotice = 'Enter a room code to join';
    renderOnline();
    return;
  }
  startOnline({ type: 'join', code, token: getToken() });
}
onlineJoinBtn.addEventListener('click', joinFromInput);
onlineCodeInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') joinFromInput();
});
onlineLeaveBtn.addEventListener('click', () => leaveOnline());
const sendOnline = (msg: ClientMessage) => () => { online?.client.send(msg); };
onlineResignBtn.addEventListener('click', () => {
  if (confirm('Resign this game?')) online?.client.send({ type: 'resign' });
});
onlineDrawBtn.addEventListener('click', sendOnline({ type: 'draw-offer' }));
onlineAcceptBtn.addEventListener('click', sendOnline({ type: 'draw-accept' }));
onlineDeclineBtn.addEventListener('click', sendOnline({ type: 'draw-decline' }));
onlineRematchBtn.addEventListener('click', sendOnline({ type: 'rematch' }));

const gameOverEl = document.getElementById('gameover')!;
let gameOverDismissed = '';
function updateGameOver(): void {
  const text = status.textContent ?? '';
  const mate = /^CHECKMATE (white|black) won/.exec(text);
  const drawn = /^(DRAW|STALEMATE)/.test(text);
  const timeout = /^(white|black) won on time/.exec(text);
  if (!gameOver || (!mate && !drawn && !timeout)) {
    gameOverDismissed = '';
    gameOverEl.hidden = true;
    return;
  }
  const key = `${text}|${moves.length}`;
  if (gameOverDismissed === key) return;
  document.getElementById('gameover-title')!.textContent = 'GAME OVER';
  document.getElementById('gameover-result')!.textContent = timeout
    ? `${timeout[1] === 'white' ? 'White' : 'Black'} wins on time`
    : mate
    ? `${mate[1] === 'white' ? 'White' : 'Black'} wins by checkmate`
    : text.startsWith('STALEMATE') ? 'Draw by stalemate' : `Draw (${text.replace(/^DRAW:\s*/, '')})`;
  const newBtn = document.getElementById('gameover-new') as HTMLButtonElement;
  newBtn.hidden = online !== null;
  gameOverReviewBtn.hidden = !canReview();
  gameOverEl.hidden = false;
}
function dismissGameOver(): void {
  gameOverDismissed = `${status.textContent ?? ''}|${moves.length}`;
  gameOverEl.hidden = true;
}
document.getElementById('gameover-close')!.addEventListener('click', dismissGameOver);
document.getElementById('gameover-new')!.addEventListener('click', () => {
  gameOverEl.hidden = true;
  restart();
});
gameOverEl.addEventListener('click', (e) => { if (e.target === gameOverEl) dismissGameOver(); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !gameOverEl.hidden) dismissGameOver();
});

// ---- Post-game review ----
type ReviewSession = { positions: GameState[]; sans: string[]; list: SavedMove[]; key: string; index: number; showBetter: boolean };
let review: ReviewSession | null = null;
let reviewJob: ReviewJob | null = null;
// Analyses are cached per game (start FEN + moves) so each position is searched once, even across re-entering review.
const reviewCache = new Map<string, (PositionAnalysis | null)[]>();
const reviewResultCache = new Map<string, (MoveReview | null)[]>();
let reviewPanelFrame = 0;
let scrolledIndex = -1;
// Progress updates are coalesced to one panel refresh per frame so a long game never floods the main thread.
function scheduleReviewPanel(): void{
  if (reviewPanelFrame !== 0) return;
  reviewPanelFrame = requestAnimationFrame(() => {
    reviewPanelFrame = 0;
    if (review !== null) updateReviewPanel();
  });
}
const reviewPanel = document.getElementById('review')!;
const reviewOpenBtn = document.getElementById('review-open') as HTMLButtonElement;
const gameOverReviewBtn = document.getElementById('gameover-review')!;
const reviewBar = document.getElementById('review-bar') as HTMLProgressElement;
const reviewProgressText = document.getElementById('review-progress-text')!;
const reviewCancelBtn = document.getElementById('review-cancel')!;
const reviewAnalyzeBtn = document.getElementById('review-analyze')!;
const reviewVerdict = document.getElementById('review-verdict')!;
const reviewBetterBtn = document.getElementById('review-show-better')!;

// Review is offered only once the game has ended; importing a PGN for review is the one explicit exception.
function canReview(): boolean{
  return moveList.length > 0 && gameOver;
}

function reviewAnalyses(): (PositionAnalysis | null)[]{
  return reviewCache.get(review!.key)!;
}

function reviewResults(): (MoveReview | null)[]{
  const r = review!;
  const a = reviewAnalyses();
  // Classification is cached; only moves whose neighbouring analyses just arrived are computed.
  let cached = reviewResultCache.get(r.key);
  if (cached === undefined){
    cached = r.list.map(() => null);
    reviewResultCache.set(r.key, cached);
  }
  for (let i = 0; i < r.list.length; i++){
    const before = a[i];
    const after = a[i + 1];
    if (cached[i] === null && before && after) cached[i] = classifyMove(r.positions[i], r.list[i], before, after);
  }
  return cached;
}

function enterReview(imported = false): void{
  if (review !== null || (!imported && !canReview()) || moveList.length === 0) return;
  cancelComputer();
  selected = null;
  pendingPromotion = null;
  promotionE1.innerHTML = '';
  dismissGameOver();
  if (document.getElementById('settings-panel')!.classList.contains('open')) document.getElementById('settings-close')!.click();
  const list = moveList.slice();
  const positions = replayPositions(fromFen(startFen), list);
  const key = `${startFen}|${JSON.stringify(list)}`;
  if (!reviewCache.has(key)) reviewCache.set(key, positions.map(() => null));
  scrolledIndex = -1;
  review = { positions, sans: moves.slice(), list, key, index: positions.length - 1, showBetter: false };
  startReviewAnalysis();
  draw();
}

function exitReview(): void{
  if (review === null) return;
  reviewJob?.cancel();
  reviewJob = null;
  review = null;
}

function startReviewAnalysis(): void{
  if (review === null || reviewJob !== null) return;
  const r = review;
  const analyses = reviewAnalyses();
  const todo = r.positions.map((state, index) => ({ index, state })).filter(p => analyses[p.index] === null);
  if (todo.length === 0) return;
  const job = startReview({ positions: todo, timeMs: REVIEW_TIME_MS, maxDepth: REVIEW_MAX_DEPTH }, (index, analysis) => {
    analyses[index] = analysis;
    if (review === r) scheduleReviewPanel();
  });
  reviewJob = job;
  const finished = () => {
    if (reviewJob === job) reviewJob = null;
    if (review === r) scheduleReviewPanel();
  };
  job.done.then(finished, err => {
    console.error(err);
    finished();
    if (review === r) reviewProgressText.textContent = 'Analysis failed';
  });
}

function setReviewIndex(index: number): void{
  if (review === null) return;
  const from = review.index;
  review.index = Math.max(0, Math.min(review.positions.length - 1, index));
  review.showBetter = false;
  drawReview(reviewSlides(review, from, review.index));
}

function reviewCaptured(r: ReviewSession): Piece[]{
  const taken: Piece[] = [];
  for (let i = 0; i < r.index; i++){
    const { from, to } = r.list[i];
    const before = r.positions[i].board;
    const mover = getPiece(before, from);
    let piece = getPiece(before, to);
    if (piece === null && mover !== null && mover.type === 'p' && from.col !== to.col) piece = getPiece(before, { row: from.row, col: to.col });
    if (piece !== null) taken.push(piece);
  }
  return taken;
}

// Slides that turn the board of position `from` into position `to` (adjacent positions only; reversed when stepping back).
function reviewSlides(r: ReviewSession, from: number, to: number): { from: Position; to: Position }[]{
  if (Math.abs(from - to) !== 1) return [];
  const forward = to > from;
  const move = r.list[Math.min(from, to)];
  const before = r.positions[Math.min(from, to)].board;
  const mover = getPiece(before, move.from);
  const slides = [forward ? { from: move.from, to: move.to } : { from: move.to, to: move.from }];
  if (mover !== null && mover.type === 'k' && Math.abs(move.from.col - move.to.col) === 2){
    const kingside = move.to.col > move.from.col;
    const rookFrom = { row: move.from.row, col: kingside ? 7 : 0 };
    const rookTo = { row: move.from.row, col: kingside ? 5 : 3 };
    slides.push(forward ? { from: rookFrom, to: rookTo } : { from: rookTo, to: rookFrom });
  }
  return slides;
}

// Redraws the board and side panel; `slides` animates the piece movement like normal play.
// Analysis progress only calls updateReviewPanel, so the board is not rebuilt while a move animates.
// Review layout: eval bar beside the board, the move list moves into the right-hand review panel.
function setReviewLayout(on: boolean): void{
  const layout = document.getElementById('layout')!;
  const slot = document.getElementById('review-moves-slot')!;
  layout.classList.toggle('reviewing', on);
  document.getElementById('eval-bar')!.hidden = !on;
  if (on && movesE1.parentElement !== slot) slot.appendChild(movesE1);
  if (!on && movesE1.parentElement === slot) layout.insertBefore(movesE1, reviewPanel);
}

function drawReview(slides: { from: Position; to: Position }[] = []): void{
  const r = review!;
  setReviewLayout(true);
  const moveReview = r.index > 0 ? reviewResults()[r.index - 1] : null;
  const alt = r.showBetter && moveReview?.better ? moveReview.better : null;
  const shown = alt ? r.positions[r.index - 1] : r.positions[r.index];
  const last = alt || r.index === 0 ? null : r.list[r.index - 1];
  const inCheck = isInCheck(shown.board, shown.turn);
  renderBoard(shown.board, app, () => {}, null, [], last, inCheck ? findKing(shown.board, shown.turn) : null, flipped,
    alt ? { from: alt.move.from, to: alt.move.to } : null);
  promotionE1.innerHTML = '';
  const taken = reviewCaptured(r);
  renderCaptured(flipped ? capturedB : capturedW, taken.filter(p => p.color === 'w'));
  renderCaptured(flipped ? capturedW : capturedB, taken.filter(p => p.color === 'b'));
  animateMoves(app, alt ? [] : slides);
  pendingSlides = [];
  updateReviewPanel();
  renderOnline();
  gameOverEl.hidden = true;
}

function updateReviewPanel(): void{
  const r = review!;
  const results = reviewResults();
  const analyses = reviewAnalyses();
  const moveReview = r.index > 0 ? results[r.index - 1] : null;
  const alt = r.showBetter && moveReview?.better ? moveReview.better : null;
  renderReviewMoves(movesE1, r.sans, results, r.index, setReviewIndex, startNumber, startsWithBlack, scrolledIndex !== r.index);
  scrolledIndex = r.index;
  renderEvalBar(document.getElementById('eval-fill')!, document.getElementById('eval-text')!, analyses[r.index]);
  renderEvalGraph(document.getElementById('review-graph') as unknown as SVGSVGElement, analyses, r.index, setReviewIndex);
  renderSummary(document.getElementById('review-summary')!, results.some(x => x !== null) ? summarize(results, r.positions[0].turn) : null);

  const total = analyses.length;
  const done = analyses.filter(a => a !== null).length;
  const running = reviewJob !== null;
  reviewBar.max = total;
  reviewBar.value = done;
  reviewBar.hidden = !running && done === total;
  reviewProgressText.textContent = done === total ? 'Analysis complete'
    : `${running ? 'Analyzing' : 'Paused'}: ${done}/${total} positions`;
  reviewCancelBtn.hidden = !running;
  reviewAnalyzeBtn.hidden = running || done === total;
  reviewAnalyzeBtn.textContent = done === 0 ? 'Analyze' : 'Resume';

  reviewVerdict.className = '';
  reviewVerdict.textContent = '';
  if (r.index === 0){
    status.textContent = 'Review: start position';
    reviewVerdict.textContent = 'Start position';
  } else {
    const turn = r.positions[r.index - 1].turn;
    const number = r.positions[r.index - 1].fullmoveNumber;
    const label = `${number}${turn === 'w' ? '.' : '...'} ${r.sans[r.index - 1]}`;
    status.textContent = `Review: ${label}`;
    if (moveReview === null){
      reviewVerdict.textContent = `${label} - ${running ? 'analyzing...' : 'not analyzed yet'}`;
    } else {
      const info = QUALITY_INFO[moveReview.quality];
      reviewVerdict.classList.add(`q-text-${moveReview.quality}`);
      reviewVerdict.textContent = `${label}${info.symbol} - ${info.label}`
        + (moveReview.loss > 0 ? ` (about ${(moveReview.loss / 100).toFixed(2)} pawns lost)` : '');
      if (moveReview.better) reviewVerdict.append(document.createElement('br'), `Engine prefers ${moveReview.better.san}`);
    }
  }
  reviewBetterBtn.hidden = !moveReview?.better;
  reviewBetterBtn.textContent = alt ? 'Back to played position' : 'Show better move';
  reviewPanel.hidden = false;
  reviewOpenBtn.hidden = true;
}

reviewOpenBtn.addEventListener('click', () => enterReview());
gameOverReviewBtn.addEventListener('click', () => enterReview());
document.getElementById('review-exit')!.addEventListener('click', () => { exitReview(); draw(); });
document.getElementById('review-first')!.addEventListener('click', () => setReviewIndex(0));
document.getElementById('review-prev')!.addEventListener('click', () => setReviewIndex(review!.index - 1));
document.getElementById('review-next')!.addEventListener('click', () => setReviewIndex(review!.index + 1));
document.getElementById('review-last')!.addEventListener('click', () => setReviewIndex(Infinity));
reviewCancelBtn.addEventListener('click', () => {
  reviewJob?.cancel();
  reviewJob = null;
  draw();
});
reviewAnalyzeBtn.addEventListener('click', () => { startReviewAnalysis(); draw(); });
reviewBetterBtn.addEventListener('click', () => {
  if (review === null) return;
  review.showBetter = !review.showBetter;
  draw();
});
document.addEventListener('keydown', e => {
  if (review === null || e.altKey || e.ctrlKey || e.metaKey) return;
  const target = e.target as HTMLElement | null;
  if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
  if (document.querySelector('.io-dialog:not([hidden])') || document.getElementById('settings-panel')!.classList.contains('open')) return;
  const keys: Record<string, () => void> = {
    ArrowLeft: () => setReviewIndex(review!.index - 1),
    ArrowRight: () => setReviewIndex(review!.index + 1),
    Home: () => setReviewIndex(0),
    End: () => setReviewIndex(Infinity),
  };
  const action = keys[e.key];
  if (action){
    e.preventDefault();
    action();
  }
});
restoreSaved();
draw();
try {
  const lastRoom = sessionStorage.getItem(ROOM_KEY);
  if (lastRoom) startOnline({ type: 'join', code: lastRoom, token: getToken() });
} catch { /* storage unavailable */ }
{
  const panel = document.getElementById('settings-panel')!;
  const backdrop = document.getElementById('settings-backdrop')!;
  const cog = document.getElementById('settings-open')!;
  const setSettingsOpen = (open: boolean): void => {
    panel.classList.toggle('open', open);
    panel.setAttribute('aria-hidden', String(!open));
    cog.setAttribute('aria-expanded', String(open));
    backdrop.hidden = !open;
    if (open) document.getElementById('settings-close')!.focus();
    else cog.focus();
  };
  cog.addEventListener('click', () => setSettingsOpen(true));
  document.getElementById('settings-close')!.addEventListener('click', () => setSettingsOpen(false));
  backdrop.addEventListener('click', () => setSettingsOpen(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && panel.classList.contains('open')) setSettingsOpen(false);
  });
}
