# lichess-custom-ui

A small, self-contained **chess board UI for solving Lichess puzzles**, with
customizable board colors and piece sets and an adaptive difficulty rating.
You play the solution right on the board; solve one and the next appears.

Runs locally at **`http://localhost:7700/board`**. No account, no build step, no
framework — one HTML file for the board and a tiny Node server behind it.

![themes and piece sets](public/piece/staunty/wN.svg)

---

## Quick start

```bash
npm install
npm start
```

Then open **http://localhost:7700/board**.

That's it — out of the box it pulls puzzles live from the Lichess API, so there's
nothing else to download. For **adaptive difficulty** (puzzles picked near your
current rating, fully offline, no rate limits), build the local puzzle database —
see the next section.

> Requires **Node 22+** (it uses the built-in `node:sqlite` module for the local
> database path). `node --version` to check.

---

## Two puzzle sources (the two "routes")

The server auto-detects which one to use at startup based on whether
`data/puzzles.db` exists:

| | **No database** (default) | **Local database** |
|---|---|---|
| Setup | none — works immediately | build it once (below) |
| Source | Lichess API (`/api/puzzle/next`) | `data/puzzles.db` (SQLite) |
| Difficulty | random puzzles | **adaptive** — picked near your rating |
| Network | one request per puzzle | fully offline |
| Rate limits | yes (Lichess limits requests) | none |

In API mode your rating is still tracked as a running score — the Lichess API
just can't be steered by it without auth, so it doesn't change *which* puzzle
comes next. The local database is what makes the difficulty actually adapt.

### Building the local database (optional, enables adaptive mode)

1. Download the Lichess puzzle database (a ~300 MB `.zst`, ~5M puzzles) from
   <https://database.lichess.org/#puzzles> and save it as:

   ```
   data/lichess_db_puzzle.csv.zst
   ```

2. Import it into SQLite (takes a couple of minutes; produces a ~1 GB
   `data/puzzles.db`):

   ```bash
   npm run import
   ```

3. Restart the server (`npm start`). It will print `[puzzle source] local DB
   (adaptive difficulty)` on boot.

Both the `.zst` and the built `.db` are gitignored — they're big and everyone
builds their own.

---

## Tuning the difficulty (the "k" values)

Difficulty is an Elo-style rating that rises on a clean solve and falls on a
miss. Three knobs, all in `server.js` (or via environment variables):

| var | default | meaning |
|-----|---------|---------|
| `START_RATING` | `1200` | where you begin |
| `K_UP` | `8` | rating **gained** on a clean solve — small = baby steps up |
| `K_DOWN` | `40` | rating **lost** on a miss — large = punished |

The **`K_DOWN : K_UP` ratio sets where your difficulty settles**: roughly
`ratio / (ratio + 1)` solve rate. The default `40 : 8` targets about an **83%**
solve rate. Want an easier ride? Raise `K_UP` or lower `K_DOWN`. Want brutal?
Do the opposite.

Override without editing the file:

```bash
# harder — settles around a 75% solve rate, starting at 1500
START_RATING=1500 K_UP=10 K_DOWN=30 npm start
```

The rating is clamped to the 400–3000 range.

---

## Customizing the board — themes & piece sets

Two independent URL params on `/board`, mix and match freely:

- `?theme=NAME` → board square colors
- `?pieces=NAME` → piece set

Omit either for its default. Example:
`http://localhost:7700/board?theme=matrix&pieces=staunty`

### Piece sets (`?pieces=`)

| name | look |
|------|------|
| *(omit)* | **cburnett** — classic Lichess vector pieces (default, from CDN) |
| `pixel` | pixel-art set, crisp-edged |
| `staunty` | chunky, rounded, minimal-modern — clean & friendly, reads well small |
| `maestro` | elegant, thin, calligraphic — premium look |
| `alpha` | bold, solid, high-contrast classic — max readability at small sizes |
| `horsey` | hand-drawn, playful |

### Board themes (`?theme=`)

**Core** (white light square + colored dark): `blue` (default), `purple`,
`green`, `red`, `orange`, `teal`

**Even-contrast hues**: `yellow`, `gold`, `rose`, `slate`, `brown`, `indigo`,
`magenta`, `lime`, `crimson`, `amber`

**Special pairings** (both squares tinted / recolored pieces): `widow`, `regal`,
`halloween`, `driftwood`, `frost`, `sakura`, `matrix`, `vapor`

### Adding your own

- **New theme:** add one line in `public/board.html` next to the others —
  `body.NAME { --sq-light:#…; --sq-dark:#…; }`. A good recipe is ~`oklch(.5 …)`
  lightness with `.13–.16` chroma on the dark square for even piece contrast.
  Near-black dark squares need a rim-light rule on `piece.black` (copy the
  `matrix` line).
- **New piece set:** drop the 12 SVGs (`wP wN wB wR wQ wK bP bN bB bR bQ bK`) into
  `public/piece/<name>/`, then add 12
  `body.pieces-<name> piece.<role>.<color> { background-image:url('/piece/<name>/…') !important }`
  lines in `public/board.html`, and restart. Free sets:
  <https://github.com/lichess-org/lila/tree/master/public/piece>.

---

## Local output files

The session data is written to `data/` (both gitignored) — it's not thrown away:

- **`data/progress.json`** — `{ count, rating }`, rewritten each solve so your
  counter and rating survive a restart.
- **`data/history.jsonl`** — append-only, one line per solve:
  `{ "t": <epoch ms>, "count": <n>, "rating": <n> }`. A time series you can chart
  (solve rate, rating curve, projections).

Delete both to reset your progress.

---

## How the board works

- The side to move is the solver; you make the solution move by dragging a piece.
- A correct move auto-plays the opponent's reply and continues the line;
  multi-move puzzles keep going until solved.
- A wrong move snaps back and dings your rating; an alternate checkmate also
  counts as a solve.
- Synthesized arcade blips play on correct / wrong / solved (no audio files).

The server API the board drives (all local): `GET /api/puzzle` and
`POST /commit`, `/wrong`, `/solved`, `/next`.

---

## Credits & licensing

Built on open chess tooling — please keep these credits if you fork:

- **[chessground](https://github.com/lichess-org/chessground)** — the board
  renderer (GPL-3.0), loaded from CDN.
- **[chess.js](https://github.com/jhlywa/chess.js)** — move legality / SAN.
- **Piece SVGs** from **[Lichess / lila](https://github.com/lichess-org/lila/tree/master/public/piece)**.
  Individual sets carry their own licenses — see lila's
  [`COPYING.md`](https://github.com/lichess-org/lila/blob/master/COPYING.md).
- **Puzzle data** from the **[Lichess puzzle database](https://database.lichess.org/#puzzles)**
  (Creative Commons CC0).

This project bundles Lichess assets, so it's distributed under **AGPL-3.0** to
match. See `COPYING.md` in lila for the piece-set specifics.
