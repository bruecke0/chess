import { analyzeAll } from './review.worker';
import type { ReviewRequest, ReviewResponse } from './review.worker';
import type { PositionAnalysis } from './ai';

export type ReviewJob = { cancel(): void; done: Promise<void> };

// Analyzes positions in a Web Worker, streaming results; cancel() terminates the worker immediately.
// Falls back to short main-thread slices (one position per tick) if no worker can be created.
export function startReview(request: ReviewRequest, onResult: (index: number, analysis: PositionAnalysis) => void): ReviewJob{
    let cancelled = false;
    let worker: Worker | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let finish: () => void = () => {};
    const done = new Promise<void>((resolve, reject) => {
        const end = (err?: Error) => {
            if (worker !== null) worker.terminate();
            worker = null;
            if (timer !== null) clearTimeout(timer);
            timer = null;
            finish = () => {};
            if (err) reject(err); else resolve();
        };
        finish = () => end();
        if (typeof Worker !== 'undefined'){
            try {
                worker = new Worker(new URL('./review.worker.ts', import.meta.url), { type: 'module' });
                worker.onmessage = (event: MessageEvent<ReviewResponse>) => {
                    const msg = event.data;
                    if (cancelled) return;
                    if (msg.type === 'result') onResult(msg.index, msg.analysis);
                    else if (msg.type === 'done') end();
                    else end(new Error(msg.message));
                };
                worker.onerror = event => end(new Error(event.message || 'Analysis worker failed'));
                worker.postMessage(request);
                return;
            } catch (err) {
                console.error(err);
                worker = null;
            }
        }
        const queue = request.positions.slice();
        const step = () => {
            timer = null;
            const next = queue.shift();
            if (cancelled) return;
            if (next === undefined) return end();
            try {
                analyzeAll({ ...request, positions: [next] }, onResult);
            } catch (err) {
                return end(err as Error);
            }
            timer = setTimeout(step, 0);
        };
        timer = setTimeout(step, 0);
    });
    return {
        done,
        cancel(): void{
            cancelled = true;
            finish();
        },
    };
}
