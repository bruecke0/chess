import { describe, expect, it } from 'vitest';
import { findBestMove, MATE_SCORE, orderedMoves, searchRoot } from '../src/engine/ai';
import { fromFen } from '../src/engine/fen';
import { getLegalMoves } from '../src/engine/check';
import { getPiece } from '../src/engine/board';

const FENS = [
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 2 3',
    'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
    '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
    '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1',
    '7k/5Q2/6K1/8/8/8/8/8 w - - 0 1',
    '4k3/P7/8/8/8/8/8/4K3 w - - 0 1',
];

describe('alpha-beta search', () => {
    // Plain minimax has no cutoffs, so full-width quiescence is too slow to use as the oracle.
    it('matches plain minimax scores', () => {
        for (const fen of FENS){
            const state = fromFen(fen);
            const plain = searchRoot(state, 2, false, Infinity, null, false)!;
            const pruned = searchRoot(state, 2, true, Infinity, null, false)!;
            expect(pruned.score, fen).toBe(plain.score);
        }
    });

    it('matches plain minimax at depth 3 on a quiet position', () => {
        const state = fromFen(FENS[1]);
        expect(searchRoot(state, 3, true, Infinity, null, false)!.score)
            .toBe(searchRoot(state, 3, false, Infinity, null, false)!.score);
    });

    it('quiescence pruning matches plain minimax quiescence', () => {
        const state = fromFen(FENS[1]);
        expect(searchRoot(state, 1, true)!.score).toBe(searchRoot(state, 1, false)!.score);
    });
    it('does not grab a defended pawn with the queen at the horizon', () => {
        const state = fromFen('4k3/8/4p3/3p4/8/8/8/3QK3 w - - 0 1');
        const result = searchRoot(state, 1)!;
        expect(result.move.to).not.toEqual({ row: 3, col: 3 });
        expect(result.score).toBeGreaterThan(500);
    });

    it('finds mate in one', () => {
        expect(searchRoot(fromFen(FENS[5]), 2)!.score).toBeGreaterThan(MATE_SCORE - 10);
    });

    it('orders pawn-takes-queen before queen-takes-pawn', () => {
        const moves = orderedMoves(fromFen('4k3/8/8/5q2/p3P3/8/8/3QK3 w - - 0 1'));
        expect(moves[0]).toEqual({ from: { row: 4, col: 4 },         to: { row: 3, col: 5 } });
        expect(moves[1]).toEqual({ from: { row: 7, col: 3 }, to: { row: 4, col: 0 } });
    });

    it('orders a killer ahead of other quiet moves but after captures', () => {
        const killer = { from: { row: 7, col: 6 }, to: { row: 5, col: 5 } };
        const quiet = orderedMoves(fromFen(FENS[0]), null, [killer]);
        expect(quiet[0]).toEqual(killer);
        const tactical = orderedMoves(fromFen('4k3/8/8/5q2/p3P3/8/8/3QK3 w - - 0 1'), null, [{ from: { row: 7, col: 4 }, to: { row: 6, col: 4 } }]);
        expect(tactical[2]).toEqual({ from: { row: 7, col: 4 }, to: { row: 6, col: 4 } });
    });

    it('ignores killers that are not legal in the position', () => {
        const state = fromFen(FENS[0]);
        const bogus = { from: { row: 6, col: 4 }, to: { row: 3, col: 4 } };
        expect(orderedMoves(state, null, [bogus])).toEqual(orderedMoves(state));
    });

    it('keeps best moves on tactical positions', () => {
        const mate = fromFen(FENS[5]);
        expect(searchRoot(mate, 3)!.score).toBeGreaterThan(MATE_SCORE - 10);
        const promo = fromFen(FENS[6]);
        expect(findBestMove(promo, { depth: 3, timeLimitMs: 5000 })).toEqual({ from: { row: 1, col: 0 }, to: { row: 0, col: 0 }, promotion: 'q' });
    });

    it('returns a legal move and respects the time limit', () => {
        const state = fromFen(FENS[2]);
        const start = Date.now();
        const move = findBestMove(state, { depth: 8, timeLimitMs: 300 })!;
        expect(Date.now() - start).toBeLessThan(1500);
        expect(getPiece(state.board, move.from)).not.toBeNull();
        expect(getLegalMoves(state, move.from).some(t => t.row === move.to.row && t.col === move.to.col)).toBe(true);
    });
});
