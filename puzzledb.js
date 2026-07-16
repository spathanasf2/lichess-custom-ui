// Local puzzle source: pick a random puzzle near a target rating from puzzles.db.
// Adapts the Lichess DB format (Moves[0] is the OPPONENT's setup move) onto the
// same puzzle shape the board/server already use (solution[0] = the answer).
import { DatabaseSync } from 'node:sqlite';
import { Chess } from 'chess.js';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const db = new DatabaseSync(join(__dirname, 'data', 'puzzles.db'));

const pickStmt = db.prepare(
  `SELECT id,fen,moves,rating,themes FROM puzzles
   WHERE rating BETWEEN ? AND ? ORDER BY RANDOM() LIMIT 1`
);
const anyStmt = db.prepare('SELECT id,fen,moves,rating,themes FROM puzzles ORDER BY RANDOM() LIMIT 1');

function uciToSan(fen, uci) {
  const c = new Chess(fen);
  const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.slice(4) || undefined });
  return m ? m.san : null;
}

function buildFromDb(row) {
  const moves = row.moves.split(' ');
  const c = new Chess(row.fen);
  const m0 = moves[0];                                    // opponent's setup move
  c.move({ from: m0.slice(0, 2), to: m0.slice(2, 4), promotion: m0.slice(4) || undefined });
  const fen = c.fen();
  const solution = moves.slice(1);                        // [answer, oppReply, answer, ...]
  const answerUci = solution[0];
  return {
    id: row.id,
    rating: row.rating,
    themes: (row.themes || '').split(' ').filter(Boolean),
    fen,
    solverColor: c.turn(),
    solution,
    answerUci,
    answerSan: uciToSan(fen, answerUci),
    url: `https://lichess.org/training/${row.id}`,
  };
}

// Pick a puzzle near `rating`, widening the band until one is found.
// Centered on your rating (no upward bias) so difficulty doesn't overshoot.
export function pickNear(rating) {
  for (const band of [60, 120, 250, 500, 1500]) {
    const row = pickStmt.get(Math.round(rating - band), Math.round(rating + band));
    if (row) {
      try { return buildFromDb(row); } catch { /* bad row, widen & retry */ }
    }
  }
  return buildFromDb(anyStmt.get());
}

export function puzzleStats() {
  return db.prepare('SELECT COUNT(*) c, MIN(rating) lo, MAX(rating) hi FROM puzzles').get();
}
