// Puzzle engine (no-DB route): fetch a random puzzle from the Lichess API and
// reconstruct the position. Lichess gives game.pgn (no FEN); replaying the PGN
// lands on the puzzle position — the side to move there is the solver, and
// solution[0] is the move to find. Used when data/puzzles.db is absent.
import { Chess } from 'chess.js';

export async function fetchPuzzle(tries = 4) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch('https://lichess.org/api/puzzle/next', { signal: AbortSignal.timeout(8000) });
      if (res.status === 429) {  // rate limited — don't hammer; bubble up with a long backoff
        const retryAfter = Number(res.headers.get('retry-after')) || 60;
        throw Object.assign(new Error('rate limited (429)'), { retryAfter });
      }
      if (!res.ok) throw new Error(`status ${res.status}`);
      const p = buildPuzzle(await res.json());
      if (!p.fen || !p.answerSan || !p.solution?.length) throw new Error('incomplete puzzle data');
      return p;
    } catch (e) {
      if (e.retryAfter) throw e;  // a 429 shouldn't be retried in this tight loop
      lastErr = e;
      await new Promise(r => setTimeout(r, 500 * (i + 1))); // back off, then try a fresh puzzle
    }
  }
  throw new Error(`fetchPuzzle failed after ${tries} tries: ${lastErr?.message}`);
}

export function buildPuzzle(data) {
  const { game, puzzle } = data;
  const chess = new Chess();
  chess.loadPgn(game.pgn);

  const fen = chess.fen();
  const solverColor = chess.turn();            // 'w' | 'b' — whoever is to move solves
  const answerUci = puzzle.solution[0];
  const answerSan = uciToSan(fen, answerUci);

  return {
    id: puzzle.id,
    rating: puzzle.rating,
    themes: puzzle.themes,
    fen,
    solverColor,
    solution: puzzle.solution,
    answerUci,
    answerSan,
    url: `https://lichess.org/training/${puzzle.id}`,
  };
}

function uciToSan(fen, uci) {
  const c = new Chess(fen);
  const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.slice(4) || undefined });
  return m ? m.san : null;
}
