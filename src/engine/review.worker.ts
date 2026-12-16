import { analyzePosition } from './ai';
import type { PositionAnalysis } from './ai';
import { positionKey } from './draw';
import type { GameState } from './types';

export type ReviewRequest = { positions: { index: number; state: GameState }[]; timeMs: number; maxDepth: number };
export type ReviewResponse =
    | { type: 'result'; index: number; analysis: PositionAnalysis }
    | { type: 'done' }
    | { type: 'error'; message: string };

// Each distinct position is searched once, even when it recurs in the game.
export function analyzeAll(request: ReviewRequest, onResult: (index: number, analysis: PositionAnalysis) => void): void{
    const seen = new Map<string, PositionAnalysis>();
    for (const { index, state } of request.positions){
        const key = positionKey(state);
        let analysis = seen.get(key);
        if (analysis === undefined){
            analysis = analyzePosition(state, { timeLimitMs: request.timeMs, maxDepth: request.maxDepth });
            seen.set(key, analysis);
        }
        onResult(index, analysis);
    }
}

if (typeof self !== 'undefined' && typeof document === 'undefined'){
    self.onmessage = (event: MessageEvent<ReviewRequest>) => {
        try {
            analyzeAll(event.data, (index, analysis) => {
                const response: ReviewResponse = { type: 'result', index, analysis };
                self.postMessage(response);
            });
            const done: ReviewResponse = { type: 'done' };
            self.postMessage(done);
        } catch (err) {
            const response: ReviewResponse = { type: 'error', message: err instanceof Error ? err.message : String(err) };
            self.postMessage(response);
        }
    };
}
