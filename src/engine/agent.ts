import { findBestMove } from './ai';
import type { AiMove, MoveAgent } from './ai';
import type { GameState } from './types';
import type { WorkerRequest, WorkerResponse } from './ai.worker';

type Pending = { resolve: (move: AiMove | null) => void; reject: (err: Error) => void };

// Runs the built-in search in a Web Worker; falls back to the main thread if no worker can be created.
export function createWorkerAgent(): MoveAgent{
    let worker: Worker | null = null;
    let workerBroken = false;
    let nextId = 0;
    let pending: Pending | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    function stop(): void{
        if (timer !== null) clearTimeout(timer);
        timer = null;
        if (worker !== null) worker.terminate();
        worker = null;
        pending = null;
    }

    function fail(err: Error): void{
        const current = pending;
        stop();
        if (current !== null) current.reject(err);
    }

    function start(): Worker | null{
        if (worker !== null) return worker;
        if (workerBroken || typeof Worker === 'undefined') return null;
        try {
            const created = new Worker(new URL('./ai.worker.ts', import.meta.url), { type: 'module' });
            created.onmessage = (event: MessageEvent<WorkerResponse>) => {
                const current = pending;
                pending = null;
                if (current === null) return;
                if ('error' in event.data) current.reject(new Error(event.data.error));
                else current.resolve(event.data.move);
            };
            created.onerror = (event) => {
                workerBroken = true;
                fail(new Error(event.message || 'Worker failed'));
            };
            worker = created;
            return created;
        } catch (err) {
            console.error(err);
            workerBroken = true;
            return null;
        }
    }

    return {
        chooseMove(state: GameState, history: GameState[] = [], elo: number | null = null): Promise<AiMove | null>{
            stop();
            return new Promise((resolve, reject) => {
                const target = start();
                if (target === null){
                    timer = setTimeout(() => {
                        timer = null;
                        pending = null;
                        try { resolve(findBestMove(state, { history, elo })); } catch (err) { reject(err as Error); }
                    }, 50);
                    pending = { resolve, reject };
                    return;
                }
                pending = { resolve, reject };
                const request: WorkerRequest = { id: ++nextId, state, history, elo };
                target.postMessage(request);
            });
        },
        cancel(): void{
            stop();
        },
    };
}
