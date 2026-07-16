// Board server for the "guess / solve the move" UI.
//
// Serves /board (the interactive board) plus the small JSON/POST API the board
// drives. Owns puzzle state and an adaptive difficulty rating that climbs on a
// clean solve and drops on a miss.
//
// Two puzzle sources, auto-detected at startup:
//   • data/puzzles.db present  -> local SQLite (offline, no rate limits, and the
//                                 next puzzle is picked NEAR your current rating,
//                                 so difficulty adapts). Build it with import-db.js.
//   • data/puzzles.db absent   -> Lichess API (zero setup, works immediately, but
//                                 rate-limited and puzzles are random — the API
//                                 can't be steered by rating without auth, so the
//                                 rating is still tracked as a score, it just
//                                 doesn't influence which puzzle comes next).
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchPuzzle } from './puzzle.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ---------- config (override via env; see README) ----------
const CONFIG = {
  PORT: Number(process.env.PORT) || 7700,
  START_RATING: Number(process.env.START_RATING) || 1200, // adaptive difficulty seed
  K_UP:   Number(process.env.K_UP)   || 8,   // rating gain on a clean solve — small = baby steps up
  K_DOWN: Number(process.env.K_DOWN) || 40,  // rating loss on a miss — large = punished
  // The K_DOWN:K_UP ratio sets where difficulty settles: roughly ratio/(ratio+1)
  // solve rate (40:8 ≈ 83%). Raise K_UP or lower K_DOWN for an easier ride.
  OFFSET: Number(process.env.OFFSET) || 0,   // starting value of the solved counter
};

// Optionally seed the solved counter from a public Lichess profile's puzzle count
// on first run (set LICHESS_USER). Purely cosmetic — affects the counter only.
const LICHESS_USER = process.env.LICHESS_USER || '';

const DB_PATH = join(__dirname, 'data', 'puzzles.db');
const HAS_DB = existsSync(DB_PATH);
// puzzledb.js opens the SQLite file at import time, so only load it when present.
const pickNear = HAS_DB ? (await import('./puzzledb.js')).pickNear : null;

// Never let a stray error kill a long-running stream — log and keep going.
process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e?.message || e));
process.on('uncaughtException',  (e) => console.error('[uncaughtException]', e?.message || e));

// ---------- state ----------
let puzzle = null;
let round = newRound();
let solvedCount = CONFIG.OFFSET;
let playerRating = CONFIG.START_RATING;
const PROGRESS = join(__dirname, 'data', 'progress.json');
const HISTORY  = join(__dirname, 'data', 'history.jsonl'); // append-only solve time series

function newRound() {
  return { open: true, revealed: false, failed: false };
}

// ---------- puzzle flow ----------
async function nextPuzzle() {
  try {
    puzzle = HAS_DB ? pickNear(playerRating)   // local DB — adaptive, offline
                    : await fetchPuzzle();     // Lichess API — random, rate-limited
    round = newRound();
    console.log(`[puzzle] ${puzzle.id} (diff ${puzzle.rating}, you ${playerRating}) answer=${puzzle.answerSan}`);
  } catch (e) {
    console.error('[puzzle] pick failed:', e.message);
    const wait = (e.retryAfter ? e.retryAfter : 1) * 1000;
    setTimeout(nextPuzzle, wait);
  }
}

function commitRound() { round.open = false; }        // streamer committed their move
function markWrong()   { round.failed = true; }       // board reports a wrong move this round

function revealRound() {       // puzzle solved — tick the counter, update rating, persist
  round.revealed = true;
  round.open = false;          // a solved round is closed even if /commit was skipped
  solvedCount++;
  updateRating(!round.failed); // a clean solve raises your rating; a miss lowers it
  saveProgress();              // persist count + rating so both survive a restart
  appendHistory();             // log the time series (data/history.jsonl)
}

function updateRating(solvedClean) {
  const E = 1 / (1 + 10 ** ((puzzle.rating - playerRating) / 400));
  // Asymmetric: baby-step up on a clean solve, punish a miss. See K_DOWN:K_UP note above.
  const delta = solvedClean ? CONFIG.K_UP * (1 - E) : -CONFIG.K_DOWN * E;
  playerRating = Math.round(Math.max(400, Math.min(3000, playerRating + delta)));
}

function saveProgress() {
  try { writeFileSync(PROGRESS, JSON.stringify({ count: solvedCount, rating: playerRating })); }
  catch (e) { console.error('[progress] save failed:', e.message); }
}

// One line per solve: timestamp, running count, current adaptive rating. Append-only
// and best-effort — a logging hiccup must never disrupt the session.
function appendHistory() {
  try { appendFileSync(HISTORY, JSON.stringify({ t: Date.now(), count: solvedCount, rating: playerRating }) + '\n'); }
  catch (e) { console.error('[history] append failed:', e.message); }
}

async function loadProgress() {
  if (existsSync(PROGRESS)) {                 // persisted count + rating win — survive restarts
    try {
      const p = JSON.parse(readFileSync(PROGRESS, 'utf8'));
      if (typeof p.count === 'number')  solvedCount  = p.count;
      if (typeof p.rating === 'number') playerRating = p.rating;
      console.log(`[progress] loaded count=${solvedCount} rating=${playerRating}`);
      return;
    } catch {}
  }
  if (LICHESS_USER) {                         // first run only: seed count from a public profile
    try {
      const res = await fetch(`https://lichess.org/api/user/${LICHESS_USER}`);
      const j = await res.json();
      solvedCount = CONFIG.OFFSET + (j?.perfs?.puzzle?.games ?? 0);
    } catch { solvedCount = CONFIG.OFFSET; }
  }
  saveProgress();
  console.log(`[progress] seeded count=${solvedCount} rating=${playerRating}`);
}

// ---------- HTTP ----------
async function serveFile(res, file, type) {
  try {
    const body = await readFile(join(__dirname, 'public', file));
    res.writeHead(200, { 'Content-Type': type });
    res.end(body);
  } catch {
    res.writeHead(404); res.end('not found');
  }
}

function sendJson(res, obj) {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
 try {
  const url = new URL(req.url, `http://localhost:${CONFIG.PORT}`);

  if (url.pathname === '/board') return serveFile(res, 'board.html', 'text/html');

  if (url.pathname.startsWith('/piece/')) {          // local piece-set SVGs (public/piece/<set>/<pc>.svg)
    const pieceRoot = join(__dirname, 'public', 'piece');
    const safe = join(__dirname, 'public', decodeURIComponent(url.pathname.slice(1)));
    if (!safe.startsWith(pieceRoot)) { res.writeHead(403); return res.end('forbidden'); }
    try {
      const body = await readFile(safe);
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'max-age=86400' });
      return res.end(body);
    } catch { res.writeHead(404); return res.end('not found'); }
  }

  if (url.pathname === '/api/puzzle') return sendJson(res, puzzle); // full puzzle incl. solution — board only

  if (url.pathname === '/commit' && req.method === 'POST') { commitRound(); return sendJson(res, { ok: true }); }
  if (url.pathname === '/wrong'  && req.method === 'POST') { markWrong();   return sendJson(res, { ok: true }); }
  if (url.pathname === '/solved' && req.method === 'POST') { revealRound(); return sendJson(res, { ok: true, count: solvedCount }); }
  if (url.pathname === '/next'   && req.method === 'POST') { await nextPuzzle(); return sendJson(res, { ok: true }); }

  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('lichess-custom-ui server. Open /board');
 } catch (e) {
  console.error('[http] handler error:', e.message);
  try { if (!res.headersSent) { res.writeHead(500); res.end('error'); } } catch {}
 }
});

await loadProgress();
await nextPuzzle();
server.listen(CONFIG.PORT, () => {
  console.log(`[server] http://localhost:${CONFIG.PORT}/board`);
  console.log(`[puzzle source] ${HAS_DB ? 'local DB (adaptive difficulty)' : 'Lichess API (random, rate-limited) — run `node import-db.js` for adaptive mode'}`);
});
