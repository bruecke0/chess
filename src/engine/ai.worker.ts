import { findBestMove } from './ai';
import type { AiMove } from './ai';
import type { GameState } from './types';

export type WorkerRequest = { id: number; state: GameState; history?: GameState[]; elo?: number | null };
export type WorkerResponse = { id: number; move: AiMove | null } | { id: number; error: string };

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
    const { id, state, history, elo } = event.data;
    try {
        const response: WorkerResponse = { id, move: findBestMove(state, { history, elo }) };
        self.postMessage(response);
    } catch (err) {
        const response: WorkerResponse = { id, error: err instanceof Error ? err.message : String(err) };
        self.postMessage(response);
    }
};
