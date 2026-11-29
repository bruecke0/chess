import { getPiece } from "./board";
import { getLegalMoves } from "./check";
import { fromFen, toFen } from "./fen";
import { applyMove, createInitialState } from "./game";
import type { GameState, PieceType, Position } from "./types";

export type PgnResult = '1-0' | '0-1' | '1/2-1/2' | '*';

export type PgnMove = { from: Position; to: Position; promotion?: PieceType; san: string };

export type PgnGame = {
    headers: Record<string, string>;
    startState: GameState;
    moves: PgnMove[];
    result: PgnResult;
};

const RESULTS = ['1-0', '0-1', '1/2-1/2', '*'];
const PIECES: Record<string, PieceType> = { K: 'k', Q: 'q', R: 'r', B: 'b', N: 'n' };
const INITIAL_FEN = toFen(createInitialState());

function pgnDate(date: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())}`;
}

function escapeHeader(value: string): string {
    return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export function exportPgn(moves: string[], startFen: string, result: PgnResult, date: Date = new Date()): string {
    const headers: [string, string][] = [
        ['Event', 'Casual Game'],
        ['Site', '?'],
        ['Date', pgnDate(date)],
        ['Round', '-'],
        ['White', 'White'],
        ['Black', 'Black'],
        ['Result', result],
    ];
    if (startFen !== INITIAL_FEN) {
        headers.push(['SetUp', '1'], ['FEN', startFen]);
    }
    const start = fromFen(startFen);
    let number = start.fullmoveNumber;
    let blackToMove = start.turn === 'b';
    const tokens: string[] = [];
    moves.forEach((san, i) => {
        if (!blackToMove) tokens.push(`${number}.`);
        else if (i === 0) tokens.push(`${number}...`);
        tokens.push(san);
        if (blackToMove) number++;
        blackToMove = !blackToMove;
    });
    tokens.push(result);
    const head = headers.map(([k, v]) => `[${k} "${escapeHeader(v)}"]`).join('\n');
    return `${head}\n\n${tokens.join(' ')}\n`;
}

function stripMovetext(text: string): string {
    let out = '';
    let depth = 0;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (ch === '{') {
            const end = text.indexOf('}', i);
            if (end === -1) throw new Error('Unterminated comment in PGN');
            i = end;
            out += ' ';
        } else if (ch === ';') {
            const end = text.indexOf('\n', i);
            i = end === -1 ? text.length : end;
            out += ' ';
        } else if (ch === '(') {
            depth++;
        } else if (ch === ')') {
            if (depth === 0) throw new Error('Unbalanced ")" in PGN');
            depth--;
            if (depth === 0) out += ' ';
        } else if (depth === 0) {
            out += ch;
        }
    }
    if (depth > 0) throw new Error('Unterminated variation in PGN');
    return out;
}

function findMove(state: GameState, san: string): PgnMove {
    const clean = san.replace(/[+#!?]+$/, '');
    const fail = (): never => { throw new Error(`Illegal or unparseable move: ${san}`); };
    const own: Position[] = [];
    for (let row = 0; row < 8; row++) {
        for (let col = 0; col < 8; col++) {
            const piece = getPiece(state.board, { row, col });
            if (piece !== null && piece.color === state.turn) own.push({ row, col });
        }
    }
    const castle = /^[O0]-[O0](-[O0])?$/.exec(clean);
    if (castle) {
        const toCol = castle[1] ? 2 : 6;
        const king = own.find(p => getPiece(state.board, p)!.type === 'k');
        if (king === undefined) return fail();
        const ok = Math.abs(king.col - toCol) === 2 &&
            getLegalMoves(state, king).some(m => m.row === king.row && m.col === toCol);
        if (!ok) return fail();
        return { from: king, to: { row: king.row, col: toCol }, san };
    }
    const m = /^([KQRBN])?([a-h])?([1-8])?x?([a-h])([1-8])(?:=?([QRBN]))?$/.exec(clean);
    if (!m) return fail();
    const type = m[1] ? PIECES[m[1]] : 'p';
    const to = { row: 8 - Number(m[5]), col: 'abcdefgh'.indexOf(m[4]) };
    const promotion = m[6] ? PIECES[m[6]] : undefined;
    if (type !== 'p' && promotion) return fail();
    const candidates = own.filter(from => {
        if (getPiece(state.board, from)!.type !== type) return false;
        if (m[2] && 'abcdefgh'.indexOf(m[2]) !== from.col) return false;
        if (m[3] && 8 - Number(m[3]) !== from.row) return false;
        return getLegalMoves(state, from).some(t => t.row === to.row && t.col === to.col);
    });
    if (candidates.length === 0) return fail();
    if (candidates.length > 1) throw new Error(`Ambiguous move: ${san}`);
    const isPromotion = type === 'p' && to.row === (state.turn === 'w' ? 0 : 7);
    if (isPromotion !== (promotion !== undefined)) {
        throw new Error(isPromotion ? `Missing promotion piece: ${san}` : `Illegal or unparseable move: ${san}`);
    }
    return { from: candidates[0], to, promotion, san };
}

export function parsePgn(text: string): PgnGame {
    const headers: Record<string, string> = {};
    const body: string[] = [];
    for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
        const h = /^\s*\[\s*(\w+)\s+"((?:[^"\\]|\\.)*)"\s*\]\s*$/.exec(line);
        if (h) headers[h[1]] = h[2].replace(/\\(.)/g, '$1');
        else body.push(line);
    }
    let startState: GameState;
    if (headers.FEN !== undefined) {
        try {
            startState = fromFen(headers.FEN);
        } catch (err) {
            throw new Error(`Invalid FEN header: ${err instanceof Error ? err.message : headers.FEN}`);
        }
    } else {
        startState = createInitialState();
    }
    const tokens = stripMovetext(body.join('\n')).split(/\s+/).filter(t => t !== '');
    const moves: PgnMove[] = [];
    let result: PgnResult = '*';
    let state = startState;
    for (const raw of tokens) {
        if (RESULTS.includes(raw)) {
            result = raw as PgnResult;
            break;
        }
        if (/^\$\d+$/.test(raw)) continue;
        const token = raw.replace(/^\d+\.+/, '');
        if (token === '' || /^\.+$/.test(token)) continue;
        const move = findMove(state, token);
        moves.push(move);
        state = applyMove(state, move.from, move.to, move.promotion);
    }
    if (moves.length === 0 && headers.FEN === undefined) {
        throw new Error(tokens.length === 0 ? 'Paste a PGN to import' : 'No moves found in PGN');
    }
    return { headers, startState, moves, result };
}
