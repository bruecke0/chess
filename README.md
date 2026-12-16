# chess
chess game

## Online multiplayer

Two players can play each other through a small WebSocket server (`server/`). The server imports the same
rules engine from `src/engine` and is authoritative: it rejects illegal moves and moves out of turn,
detects checkmate/stalemate/50-move/threefold/insufficient material, and keeps each room's move list so a
player who reloads or reconnects gets the full game back.

### Run

```bash
npm install
npm run dev:all        # server (ws://0.0.0.0:8080) + Vite client (--host), together
```

Or in two terminals: `npm run server` and `npm run dev -- --host`.

- The server listens on `0.0.0.0:8080`; change it with `PORT` / `HOST` env vars.
- The client connects to `ws://<page hostname>:8080` by default, so opening the app via a LAN/WSL IP works.
  Override with `VITE_WS_URL`, e.g. `VITE_WS_URL=ws://192.168.1.20:9000 npm run dev`.

### Play with two browser tabs

1. Open the app in two tabs (or two machines).
2. Tab 1: **Online > Create room**. The room code is shown; the creator plays White.
3. Tab 2: type the code and click **Join**; the joiner plays Black (the board flips automatically).
4. A third connection joins as a spectator. Resign, offer/accept draw and Rematch (colours swap) are
   available during/after a game. Undo, New game and FEN/PGN import are disabled online.
5. Reloading a tab rejoins the same seat (a token is kept in `localStorage`). **Leave room** returns to your
   saved single-player game, which online play never overwrites.

Rooms with nobody connected are deleted after 30 minutes.

### Tests / typecheck

`npm test` (includes the room/game logic tests in `tests/room.test.ts`), `npm run typecheck:server`.

### Self-play harness (AI strength comparison)

`tools/selfplay/` plays two AI versions against each other (not part of the app bundle or `npm test`):

```
npm run selfplay -- --a main --b bruecke0-quiescence-search --games 100 --movetime 200 --concurrency 4 --pgn games.pgn
```

- `--a` / `--b`: a checkout directory or any git ref (refs are checked out into temporary worktrees; `.` is the current tree). Each side's own `src/engine/ai.ts` is used; the rules/draw logic comes from the current tree.
- Colours alternate each game; each opening (seeded random `--opening-plies`, default 4) is played from both sides. `--seed` makes runs reproducible.
- `--movetime MS` (default 200) and/or `--depth D` (depth alone has no time limit; with both, depth is a cap); `--max-plies` (default 300) adjudicates a draw.
- Prints per-game results, then W/D/L, score % and an Elo difference with a 95% CI. Keep `--concurrency` below your core count, since parallel games share CPU and distort time-based results.
- `--a-elo N` / `--b-elo N` limit a side to a computer-strength level (see below), e.g. `--a . --b . --a-elo 1400 --b-elo 1200`; omit for full strength.

### Computer strength

The "Computer strength" setting (800-2000, or Max) caps search depth/time and picks among near-best root moves (within a centipawn margin, weighted by loss) so lower levels play plausible, human-like but inexact moves. Max is the unchanged, deterministic full-strength search. The table is `STRENGTH_LEVELS` in `src/engine/ai.ts`.

**The numbers are nominal and relative to this engine only; they are not FIDE, Lichess or chess.com ratings.** They were calibrated by self-play between adjacent levels (movetime 200 ms, 60 games per pair, 100 for 800/1000, max 200 plies): each step is roughly +110 to +240 Elo (mean about +160, 95% CIs about +-80) rather than a uniform 200, and Max is about +130 above 2000. No external reference was used.
