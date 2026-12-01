import { describe, expect, it } from "vitest";
import { isInCheck } from "../src/engine/check";
import { createInitialState } from "../src/engine/game";
import { isInsufficientMaterial, isThreefoldRepetition, positionKey } from "../src/engine/draw";
import { fromFen } from "../src/engine/fen";
import { isCheckmate, isStalemate, legalFrom, name, play, sq, START_FEN, state, toFen } from "./helpers";

describe('piece moves', () => {
    it('knight jumps over pieces and cannot take own pieces', () => {
        expect(legalFrom(state(START_FEN), 'b1')).toEqual(['a3', 'c3']);
        expect(legalFrom(state('k7/8/8/8/4N3/8/8/K7 w - - 0 1'), 'e4'))
            .toEqual(['c3', 'c5', 'd2', 'd6', 'f2', 'f6', 'g3', 'g5']);
    });

    it('king moves one square in every direction', () => {
        expect(legalFrom(state('k7/8/8/8/4K3/8/8/8 w - - 0 1'), 'e4'))
            .toEqual(['d3', 'd4', 'd5', 'e3', 'e5', 'f3', 'f4', 'f5']);
    });

    it('king cannot step onto an attacked square', () => {
        expect(legalFrom(state('k7/8/8/8/8/8/r7/4K3 w - - 0 1'), 'e1')).toEqual(['d1', 'f1']);
    });

    it('rook slides along ranks and files, stopping at blockers', () => {
        expect(legalFrom(state('k7/8/8/8/3R4/8/8/K7 w - - 0 1'), 'd4')).toHaveLength(14);
        expect(legalFrom(state('k7/3p4/8/8/3R4/8/3P4/K7 w - - 0 1'), 'd4'))
            .toEqual(['a4', 'b4', 'c4', 'd3', 'd5', 'd6', 'd7', 'e4', 'f4', 'g4', 'h4']);
    });

    it('bishop slides diagonally', () => {
        expect(legalFrom(state('k7/8/8/8/3B4/8/7K/8 w - - 0 1'), 'd4')).toHaveLength(13);
    });

    it('queen combines rook and bishop movement', () => {
        expect(legalFrom(state('k7/8/8/8/3Q4/8/7K/8 w - - 0 1'), 'd4')).toHaveLength(27);
    });

    it('pinned piece cannot leave the pin line', () => {
        expect(legalFrom(state('k3r3/8/8/8/8/8/4N3/4K3 w - - 0 1'), 'e2')).toEqual([]);
        expect(legalFrom(state('k3r3/8/8/8/8/8/4R3/4K3 w - - 0 1'), 'e2'))
            .toEqual(['e3', 'e4', 'e5', 'e6', 'e7', 'e8']);
    });
});

describe('pawns', () => {
    it('moves one or two squares from the start rank', () => {
        const s = state(START_FEN);
        expect(legalFrom(s, 'e2')).toEqual(['e3', 'e4']);
        expect(legalFrom(play(s, 'a2', 'a3'), 'e7')).toEqual(['e5', 'e6']);
    });

    it('cannot double step after it has moved or through a blocker', () => {
        expect(legalFrom(state('k7/8/8/8/8/4P3/8/K7 w - - 0 1'), 'e3')).toEqual(['e4']);
        expect(legalFrom(state('k7/8/8/8/4n3/8/4P3/K7 w - - 0 1'), 'e2')).toEqual(['e3']);
        expect(legalFrom(state('k7/8/8/8/8/4n3/4P3/K7 w - - 0 1'), 'e2')).toEqual([]);
    });

    it('captures diagonally only, never forward', () => {
        expect(legalFrom(state('k7/8/8/3pnp2/4P3/8/8/K7 w - - 0 1'), 'e4')).toEqual(['d5', 'f5']);
    });

    it('double step records the en passant square', () => {
        const s = play(state(START_FEN), 'e2', 'e4');
        expect(s.enPassant).toEqual(sq('e3'));
        expect(play(s, 'a7', 'a6').enPassant).toBeNull();
    });

    it('captures en passant and removes the captured pawn', () => {
        const s = state('k7/8/8/3pP3/8/8/8/K7 w - d6 0 1');
        expect(legalFrom(s, 'e5')).toEqual(['d6', 'e6']);
        const after = play(s, 'e5', 'd6');
        expect(after.board[sq('d5').row][sq('d5').col]).toBeNull();
        expect(toFen(after)).toBe('k7/8/3P4/8/8/8/8/K7 b - - 0 1');
    });

    it('en passant is only possible immediately', () => {
        const s = play(play(state('k7/p7/8/4P3/8/8/8/K7 b - - 0 1'), 'a7', 'a5'), 'a1', 'a2');
        expect(s.enPassant).toBeNull();
    });

    it('en passant that would expose the king to a rook is illegal', () => {
        const s = state('8/8/8/K2pP2r/8/8/8/7k w - d6 0 1');
        expect(legalFrom(s, 'e5')).toEqual(['e6']);
    });

    it('en passant may capture a pawn that gives check', () => {
        const s = state('8/8/8/2k5/3Pp3/8/8/4K3 b - d3 0 1');
        expect(isInCheck(s.board, 'b')).toBe(true);
        expect(legalFrom(s, 'e4')).toEqual(['d3']);
    });

    it('promotes to the chosen piece, queen by default', () => {
        const s = state('k7/4P3/8/8/8/8/8/K7 w - - 0 1');
        expect(legalFrom(s, 'e7')).toEqual(['e8']);
        expect(toFen(play(s, 'e7', 'e8'))).toBe('k3Q3/8/8/8/8/8/8/K7 b - - 0 1');
        for (const type of ['r', 'b', 'n'] as const){
            expect(toFen(play(s, 'e7', 'e8', type))).toBe(`k3${type.toUpperCase()}3/8/8/8/8/8/8/K7 b - - 0 1`);
        }
    });

    it('promotes on capture and for black', () => {
        expect(legalFrom(state('k2r4/4P3/8/8/8/8/8/K7 w - - 0 1'), 'e7')).toEqual(['d8', 'e8']);
        const s = state('k7/8/8/8/8/8/4p3/K7 b - - 0 1');
        expect(toFen(play(s, 'e2', 'e1', 'n'))).toBe('k7/8/8/8/8/8/8/K3n3 w - - 0 2');
    });
});

describe('check, checkmate and stalemate', () => {
    it('detects check and the available escapes', () => {
        const s = state('k6R/8/8/8/8/8/8/K7 b - - 0 1');
        expect(isInCheck(s.board, 'b')).toBe(true);
        expect(isCheckmate(s)).toBe(false);
        expect(legalFrom(s, 'a8')).toEqual(['a7', 'b7']);
    });

    it("detects fool's mate", () => {
        let s = state(START_FEN);
        for (const [from, to] of [['f2', 'f3'], ['e7', 'e5'], ['g2', 'g4'], ['d8', 'h4']]){
            s = play(s, from, to);
        }
        expect(isCheckmate(s)).toBe(true);
        expect(isStalemate(s)).toBe(false);
    });

    it('detects back rank mate', () => {
        const s = play(state('6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1'), 'a1', 'a8');
        expect(isCheckmate(s)).toBe(true);
    });

    it('detects stalemate', () => {
        const s = state('k7/2Q5/1K6/8/8/8/8/8 b - - 0 1');
        expect(isStalemate(s)).toBe(true);
        expect(isCheckmate(s)).toBe(false);
    });

    it('start position is neither mate nor stalemate', () => {
        const s = state(START_FEN);
        expect(isCheckmate(s) || isStalemate(s)).toBe(false);
    });

    it('a check can be blocked or the checker captured', () => {
        const s = state('k3r3/8/8/8/8/2B5/8/4K2R w - - 0 1');
        expect(isInCheck(s.board, 'w')).toBe(true);
        expect(legalFrom(s, 'c3')).toEqual(['e5']);
        expect(legalFrom(s, 'h1')).toEqual([]);
    });
});

describe('castling', () => {
    const FULL = 'r3k2r/8/8/8/8/8/8/R3K2R';

    it('is available on both sides when clear and safe', () => {
        expect(legalFrom(state(`${FULL} w KQkq - 0 1`), 'e1')).toEqual(expect.arrayContaining(['c1', 'g1']));
        expect(legalFrom(state(`${FULL} b KQkq - 0 1`), 'e8')).toEqual(expect.arrayContaining(['c8', 'g8']));
    });

    it('moves the rook as well', () => {
        const s = state(`${FULL} w KQkq - 0 1`);
        expect(toFen(play(s, 'e1', 'g1'))).toBe('r3k2r/8/8/8/8/8/8/R4RK1 b kq - 1 1');
        expect(toFen(play(s, 'e1', 'c1'))).toBe('r3k2r/8/8/8/8/8/8/2KR3R b kq - 1 1');
    });

    it('is blocked by pieces between king and rook', () => {
        const moves = legalFrom(state('r3k2r/8/8/8/8/8/8/RN2KB1R w KQkq - 0 1'), 'e1');
        expect(moves).not.toContain('g1');
        expect(moves).not.toContain('c1');
    });

    it('is impossible without the rights', () => {
        const moves = legalFrom(state(`${FULL} w Qkq - 0 1`), 'e1');
        expect(moves).not.toContain('g1');
        expect(moves).toContain('c1');
    });

    it('is not allowed out of check', () => {
        const moves = legalFrom(state('4r3/8/8/8/3k4/8/8/R3K2R w KQ - 0 1'), 'e1');
        expect(moves).not.toContain('g1');
        expect(moves).not.toContain('c1');
    });

    it('is not allowed through an attacked square', () => {
        const kingSide = legalFrom(state('5r2/8/8/8/3k4/8/8/R3K2R w KQ - 0 1'), 'e1');
        expect(kingSide).not.toContain('g1');
        expect(kingSide).toContain('c1');
        const queenSide = legalFrom(state('3r4/8/8/8/5k2/8/8/R3K2R w KQ - 0 1'), 'e1');
        expect(queenSide).not.toContain('c1');
        expect(queenSide).toContain('g1');
    });

    it('is not allowed into check', () => {
        const kingSide = legalFrom(state('6r1/8/8/8/3k4/8/8/R3K2R w KQ - 0 1'), 'e1');
        expect(kingSide).not.toContain('g1');
        expect(kingSide).toContain('c1');
        const queenSide = legalFrom(state('2r5/8/8/8/3k4/8/8/R3K2R w KQ - 0 1'), 'e1');
        expect(queenSide).not.toContain('c1');
    });

    it('is allowed when only the rook-side b1 square is attacked', () => {
        expect(legalFrom(state('1r6/8/8/8/3k4/8/8/R3K2R w KQ - 0 1'), 'e1')).toContain('c1');
    });

    it('rights are lost after the king moves', () => {
        const s = play(play(state(`${FULL} w KQkq - 0 1`), 'e1', 'e2'), 'a8', 'a7');
        expect(s.castling).toEqual({ wK: false, wQ: false, bK: true, bQ: false });
        const back = play(play(s, 'e2', 'e1'), 'a7', 'a8');
        expect(legalFrom(back, 'e1')).not.toContain('g1');
    });

    it('rights are lost after a rook moves, only on its side', () => {
        const s = play(state(`${FULL} w KQkq - 0 1`), 'h1', 'h2');
        expect(s.castling).toEqual({ wK: false, wQ: true, bK: true, bQ: true });
        const t = play(play(s, 'a8', 'b8'), 'a1', 'b1');
        expect(t.castling).toEqual({ wK: false, wQ: false, bK: true, bQ: false });
    });

    it('rights are lost when the rook is captured', () => {
        const s = state('r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1');
        expect(play(s, 'h8', 'h1').castling).toEqual({ wK: false, wQ: true, bK: false, bQ: true });
    });

    it('castling itself clears both rights', () => {
        const s = play(state(`${FULL} w KQkq - 0 1`), 'e1', 'g1');
        expect(s.castling).toEqual({ wK: false, wQ: false, bK: true, bQ: true });
    });
});

describe('50-move rule clock', () => {
    it('increments on quiet moves and resets on pawn moves and captures', () => {
        let s = state('k7/8/8/8/8/8/3p4/K1R5 w - - 98 60');
        s = play(s, 'c1', 'c2');
        expect(s.halfmoveClock).toBe(99);
        s = play(s, 'a8', 'a7');
        expect(s.halfmoveClock).toBe(100);
        expect(play(s, 'c2', 'd2').halfmoveClock).toBe(0);
        expect(play(state('k7/8/8/8/8/8/4P3/K7 w - - 40 1'), 'e2', 'e4').halfmoveClock).toBe(0);
    });

    it('fullmove number increments after black moves', () => {
        const s = play(play(state(START_FEN), 'e2', 'e4'), 'e7', 'e5');
        expect(s.fullmoveNumber).toBe(2);
    });
});

describe('insufficient material', () => {
    const insufficient = (fen: string) => isInsufficientMaterial(state(fen).board);

    it('K vs K, K+B vs K and K+N vs K are draws', () => {
        expect(insufficient('k7/8/8/8/8/8/8/K7 w - - 0 1')).toBe(true);
        expect(insufficient('k7/8/8/8/8/8/8/KB6 w - - 0 1')).toBe(true);
        expect(insufficient('k7/8/8/8/8/8/8/KN6 w - - 0 1')).toBe(true);
        expect(insufficient('k7/8/8/8/8/8/8/Kn6 w - - 0 1')).toBe(true);
    });

    it('any pawn, rook or queen is sufficient', () => {
        expect(insufficient('k7/8/8/8/8/8/P7/K7 w - - 0 1')).toBe(false);
        expect(insufficient('k7/8/8/8/8/8/8/KR6 w - - 0 1')).toBe(false);
        expect(insufficient('k7/8/8/8/8/8/8/KQ6 w - - 0 1')).toBe(false);
        expect(insufficient(START_FEN)).toBe(false);
    });

    it('bishop and knight can still mate', () => {
        expect(insufficient('k7/8/8/8/8/8/8/KBN5 w - - 0 1')).toBe(false);
        expect(insufficient('k7/8/8/8/8/8/8/KNN5 w - - 0 1')).toBe(false);
    });

    it('bishops on the same square colour cannot mate', () => {
        // c1 and f8 are both dark squares
        expect(insufficient('k4b2/8/8/8/8/8/8/K1B5 w - - 0 1')).toBe(true);
        // c1 is dark, c8 is light
        expect(insufficient('k1b5/8/8/8/8/8/8/K1B5 w - - 0 1')).toBe(false);
    });
});

describe('threefold repetition', () => {
    const shuffle = (s = createInitialState()) => [
        s,
        ...(() => {
            const out = [];
            let cur = s;
            for (const [from, to] of [['g1', 'f3'], ['g8', 'f6'], ['f3', 'g1'], ['f6', 'g8']]){
                cur = play(cur, from, to);
                out.push(cur);
            }
            return out;
        })(),
    ];

    it('is not triggered by a single occurrence or two', () => {
        const once = shuffle();
        expect(isThreefoldRepetition(once)).toBe(false);
        expect(isThreefoldRepetition(once.slice(0, 4))).toBe(false);
        expect(isThreefoldRepetition(once)).toBe(false);
    });

    it('triggers when the same position occurs a third time', () => {
        const first = shuffle();
        const second = shuffle(first[first.length - 1]);
        const all = [...first, ...second.slice(1)];
        expect(isThreefoldRepetition(all.slice(0, 5))).toBe(false);
        expect(isThreefoldRepetition(all)).toBe(true);
    });

    it('returns false for an empty history', () => {
        expect(isThreefoldRepetition([])).toBe(false);
    });

    it('positionKey distinguishes side to move and castling rights', () => {
        const a = state('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
        expect(positionKey(a)).not.toBe(positionKey(state('r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1')));
        expect(positionKey(a)).not.toBe(positionKey(state('r3k2r/8/8/8/8/8/8/R3K2R w Qkq - 0 1')));
    });

    it('positionKey ignores move counters and unusable en passant squares', () => {
        const a = state('k7/8/8/8/4P3/8/8/K7 b - e3 0 1');
        const b = state('k7/8/8/8/4P3/8/8/K7 b - - 7 9');
        expect(positionKey(a)).toBe(positionKey(b));
    });

    it('positionKey keeps an en passant square that can actually be captured', () => {
        const a = state('k7/8/8/8/3pP3/8/8/K7 b - e3 0 1');
        const b = state('k7/8/8/8/3pP3/8/8/K7 b - - 0 1');
        expect(positionKey(a)).not.toBe(positionKey(b));
    });
});

describe('FEN', () => {
    const FENS = [
        START_FEN,
        'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
        '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
        'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',
        'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
        'k7/8/8/3pP3/8/8/8/K7 w - d6 12 34',
        'k7/8/8/8/3pP3/8/8/K7 b - e3 0 1',
    ];

    it.each(FENS)('round-trips %s', fen => {
        expect(toFen(fromFen(fen))).toBe(fen);
    });

    it('parses the start position like createInitialState', () => {
        expect(fromFen(START_FEN)).toEqual(createInitialState());
    });

    it('parses fields correctly', () => {
        const s = fromFen('k7/8/8/3pP3/8/8/8/K7 w - d6 12 34');
        expect(s.turn).toBe('w');
        expect(s.enPassant).toEqual(sq('d6'));
        expect(s.halfmoveClock).toBe(12);
        expect(s.fullmoveNumber).toBe(34);
        expect(name(s.enPassant!)).toBe('d6');
    });

    it('round-trips after playing moves', () => {
        const s = play(play(state(START_FEN), 'e2', 'e4'), 'c7', 'c5');
        expect(toFen(s)).toBe('rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq c6 0 2');
        expect(toFen(fromFen(toFen(s)))).toBe(toFen(s));
    });

    it.each([
        ['wrong field count', 'k7/8/8/8/8/8/8/K7 w - -'],
        ['wrong rank count', 'k7/8/8/8/8/8/K7 w - - 0 1'],
        ['bad piece', 'k7/8/8/8/8/8/8/Kx6 w - - 0 1'],
        ['short rank', 'k7/8/8/8/8/8/8/K6 w - - 0 1'],
        ['missing king', 'k7/8/8/8/8/8/8/8 w - - 0 1'],
        ['pawn on back rank', 'k6P/8/8/8/8/8/8/K7 w - - 0 1'],
        ['bad side', 'k7/8/8/8/8/8/8/K7 x - - 0 1'],
        ['castling without rook', 'k7/8/8/8/8/8/8/K3K3 w K - 0 1'],
        ['side not to move in check', 'k6R/8/8/8/8/8/8/K7 w - - 0 1'],
    ])('rejects %s', (_label, fen) => {
        expect(() => fromFen(fen)).toThrow();
    });
});
