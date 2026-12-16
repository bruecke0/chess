import { Worker } from 'node:worker_threads';
import { parseArgs } from 'node:util';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import { exportPgn } from '../../src/engine/pgn';
import type { PgnResult } from '../../src/engine/pgn';
import type { GameOutcome, GameTask } from './worker';

const USAGE = `Usage: npm run selfplay -- --a <dir|git-ref> --b <dir|git-ref> [options]

  --a, --b          Engine sources: a checkout directory or a git ref (branch, tag, SHA).
                    Refs are checked out into temporary git worktrees. "." is the current tree.
  --games N         Number of games (default 100); colours alternate every game
  --movetime MS     Time per move in ms (default 200)
  --depth D         Fixed search depth per move (time limit applies only if --movetime is also given)
  --concurrency N   Parallel games (default: half the CPU cores)
  --seed N          RNG seed for openings (default 1)
  --opening-plies N Random opening plies per game (default 4)
  --max-plies N     Adjudicate a draw after this many plies (default 300)
  --pgn FILE        Write all games to a PGN file`;

const { values } = parseArgs({
    options: {
        a: { type: 'string' }, b: { type: 'string' },
        games: { type: 'string', default: '100' },
        movetime: { type: 'string' },
        depth: { type: 'string' },
        concurrency: { type: 'string' },
        seed: { type: 'string', default: '1' },
        'opening-plies': { type: 'string', default: '4' },
        'max-plies': { type: 'string', default: '300' },
        'a-elo': { type: 'string' }, 'b-elo': { type: 'string' },
        pgn: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
    },
});

if (values.help || !values.a || !values.b) {
    console.log(USAGE);
    process.exit(values.help ? 0 : 1);
}

const num = (name: string, raw: string | undefined, fallback: number): number => {
    if (raw === undefined) return fallback;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 0) throw new Error(`--${name} must be a non-negative integer`);
    return n;
};
const games = num('games', values.games, 100);
const depth = values.depth === undefined ? null : num('depth', values.depth, 0);
const movetime = values.movetime === undefined && depth !== null ? null : num('movetime', values.movetime, 200);
const concurrency = Math.max(1, num('concurrency', values.concurrency, Math.max(1, Math.floor(availableParallelism() / 2))));
const seed = num('seed', values.seed, 1);
const openingPlies = num('opening-plies', values['opening-plies'], 4);
const maxPlies = num('max-plies', values['max-plies'], 300);

const aElo = values['a-elo'] === undefined ? null : num('a-elo', values['a-elo'], 0);
const bElo = values['b-elo'] === undefined ? null : num('b-elo', values['b-elo'], 0);

const worktrees: string[] = [];
let tempRoot: string | null = null;

function git(args: string[], cwd?: string): string {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function resolveSource(spec: string, label: string): string {
    if (existsSync(spec)) return path.resolve(spec);
    tempRoot ??= mkdtempSync(path.join(tmpdir(), 'selfplay-'));
    const dir = path.join(tempRoot, label);
    git(['worktree', 'add', '--detach', dir, spec]);
    worktrees.push(dir);
    return dir;
}

function cleanup(): void {
    for (const dir of worktrees) {
        try { git(['worktree', 'remove', '--force', dir]); } catch { /* best effort */ }
    }
    if (tempRoot) rmSync(tempRoot, { recursive: true, force: true });
}

function describe(spec: string, dir: string): string {
    try {
        return `${spec} (${git(['rev-parse', '--short', 'HEAD'], dir)})`;
    } catch {
        return spec;
    }
}

function elo(score: number): number {
    const s = Math.min(Math.max(score, 1e-3), 1 - 1e-3);
    return -400 * Math.log10(1 / s - 1);
}

function summarize(w: number, d: number, l: number): string {
    const n = w + d + l;
    const score = (w + d / 2) / n;
    const variance = (w * (1 - score) ** 2 + d * (0.5 - score) ** 2 + l * score ** 2) / n;
    const margin = 1.96 * Math.sqrt(variance / n);
    const fmt = (x: number) => (x >= 0 ? '+' : '') + x.toFixed(1);
    return [
        `A vs B: +${w} =${d} -${l}  (${n} games)`,
        `Score: ${(score * 100).toFixed(1)}%`,
        `Elo diff (A - B): ${fmt(elo(score))}  95% CI [${fmt(elo(score - margin))}, ${fmt(elo(score + margin))}]`,
    ].join('\n');
}

async function main(): Promise<void> {
    const aDir = resolveSource(values.a!, 'a');
    const bDir = resolveSource(values.b!, 'b');
    console.log(`A: ${describe(values.a!, aDir)}${aElo === null ? '' : `  elo=${aElo}`}\nB: ${describe(values.b!, bDir)}${bElo === null ? '' : `  elo=${bElo}`}`);
    console.log(`games=${games} ${depth === null ? `movetime=${movetime}ms` : `depth=${depth}${movetime === null ? '' : ` movetime=${movetime}ms`}`} concurrency=${concurrency} seed=${seed} opening-plies=${openingPlies}\n`);

    const tasks: GameTask[] = Array.from({ length: games }, (_, i) => ({
        id: i, aDir, bDir, aIsWhite: i % 2 === 0, seed: seed * 1000003 + Math.floor(i / 2),
        openingPlies, movetime, depth, maxPlies, aElo, bElo,
    }));
    const outcomes: GameOutcome[] = [];
    let w = 0, d = 0, l = 0;

    const workerUrl = new URL('./worker-entry.mjs', import.meta.url);
    const pool = Math.min(concurrency, games);
    await new Promise<void>((resolve, reject) => {
        let next = 0;
        let running = pool;
        if (pool === 0) resolve();
        for (let i = 0; i < pool; i++) {
            const worker = new Worker(workerUrl);
            const feed = () => {
                if (next < tasks.length) worker.postMessage(tasks[next++]);
                else {
                    void worker.terminate();
                    if (--running === 0) resolve();
                }
            };
            worker.on('message', (msg) => {
                if (!msg.ok) {
                    reject(new Error(`game ${msg.id} failed: ${msg.error}`));
                    return;
                }
                const o: GameOutcome = msg.outcome;
                outcomes.push(o);
                const aScore = o.result === '1/2-1/2' ? 0.5 : (o.result === '1-0') === o.aIsWhite ? 1 : 0;
                if (aScore === 1) w++; else if (aScore === 0) l++; else d++;
                console.log(`game ${String(o.id + 1).padStart(3)}: ${o.aIsWhite ? 'A-B' : 'B-A'} ${o.result.padEnd(7)} ${String(o.plies).padStart(3)} plies  ${o.reason}   [+${w} =${d} -${l}]`);
                feed();
            });
            worker.on('error', reject);
            feed();
        }
    });

    outcomes.sort((x, y) => x.id - y.id);
    if (values.pgn) {
        const pgn = outcomes.map((o) => {
            const white = o.aIsWhite ? 'A' : 'B';
            const text = exportPgn(o.sans, o.startFen, o.result as PgnResult);
            return text
                .replace('[Event "Casual Game"]', '[Event "Self-play"]')
                .replace('[Round "-"]', `[Round "${o.id + 1}"]`)
                .replace('[White "White"]', `[White "${white}"]`)
                .replace('[Black "Black"]', `[Black "${white === 'A' ? 'B' : 'A'}"]`);
        }).join('\n');
        writeFileSync(values.pgn, pgn);
        console.log(`\nWrote ${outcomes.length} games to ${values.pgn}`);
    }
    if (outcomes.length > 0) console.log(`\n${summarize(w, d, l)}`);
}

process.on('SIGINT', () => { cleanup(); process.exit(130); });
main().then(() => { cleanup(); process.exit(0); }, (err) => {
    cleanup();
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
});
