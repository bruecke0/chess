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
