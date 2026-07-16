// One-time import: lichess_db_puzzle.csv.zst  ->  data/puzzles.db (SQLite).
// Streams the .zst through fzstd so we never hold the ~1GB CSV in memory.
import { DatabaseSync } from 'node:sqlite';
import { Decompress } from 'fzstd';
import { createReadStream } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ZST = join(__dirname, 'data', 'lichess_db_puzzle.csv.zst');
const DB  = join(__dirname, 'data', 'puzzles.db');

const db = new DatabaseSync(DB);
db.exec(`
  PRAGMA journal_mode = WAL;
  DROP TABLE IF EXISTS puzzles;
  CREATE TABLE puzzles (id TEXT PRIMARY KEY, fen TEXT, moves TEXT, rating INTEGER, themes TEXT);
`);
const insert = db.prepare('INSERT OR IGNORE INTO puzzles (id,fen,moves,rating,themes) VALUES (?,?,?,?,?)');

let buffer = '', header = true, parsed = 0, kept = 0, batch = [];

function flush() {
  if (!batch.length) return;
  db.exec('BEGIN');
  for (const r of batch) insert.run(r[0], r[1], r[2], r[3], r[4]);
  db.exec('COMMIT');
  batch = [];
}

function processLine(line) {
  if (!line) return;
  if (header) { header = false; return; }                 // skip CSV header row
  parsed++;
  // PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags
  // No field contains a comma, so a plain split is safe.
  const f = line.split(',');
  if (f.length < 8) return;
  const rating = parseInt(f[3], 10);
  if (!f[0] || !f[1] || !f[2] || !Number.isFinite(rating)) return;
  batch.push([f[0], f[1], f[2], rating, f[7]]);
  kept++;
  if (batch.length >= 5000) flush();
}

const decomp = new Decompress((chunk, isLast) => {
  buffer += Buffer.from(chunk).toString('utf8');
  let nl;
  while ((nl = buffer.indexOf('\n')) !== -1) {
    processLine(buffer.slice(0, nl).replace(/\r$/, ''));
    buffer = buffer.slice(nl + 1);
  }
  if (isLast) { if (buffer) processLine(buffer); flush(); }
});

console.log('importing… (this takes a couple minutes)');
const rs = createReadStream(ZST);
rs.on('data', (d) => decomp.push(new Uint8Array(d)));
rs.on('error', (e) => { console.error('read error:', e.message); process.exit(1); });
rs.on('end', () => {
  decomp.push(new Uint8Array(0), true);                   // signal final chunk
  db.exec('CREATE INDEX IF NOT EXISTS idx_rating ON puzzles(rating)');
  const row = db.prepare('SELECT COUNT(*) c, MIN(rating) lo, MAX(rating) hi FROM puzzles').get();
  console.log(`done. parsed ${parsed}, kept ${kept}.`);
  console.log(`puzzles.db: ${row.c} puzzles, ratings ${row.lo}-${row.hi}`);
  db.close();
});
