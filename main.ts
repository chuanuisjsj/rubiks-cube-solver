// Rubik's Cube solver entry (rubiks-cube-solver-01-run-20261129) — improved.
// Dependency-free two-phase (Kociemba-style) branch-and-bound solver,
// written from scratch (cube.js / coords.js / solver.js, own code).
// Reads MAKEFUN_INPUT_DIR/<id>/cube.txt (54-letter Kociemba facelets),
// writes MAKEFUN_OUTPUT_DIR/<id>/solution.txt (space-separated moves,
// half-turn metric). One run of at most 60 s for the whole set.
//
// Improvement over the submitted v1 (2026-11-29): solve BOTH the cube and
// its inverse with a full budget each and keep the shorter solution
// (solver.js `inverseFull`). The two-phase minimum is not symmetric: a cube
// and its inverse can have different two-phase lengths. Measured gains:
//   practice set: mean 19.50 -> 18.90 moves, score 662,198 -> 692,912
//   random 30 (seed 20261129): mean 18.83 -> 17.83
//   random 30 (seed 20261130): mean 18.73 -> 18.23
//   all solutions verified by re-applying the moves.
//   set time ~26-33 s (limit 60 s).
//
// Determinism: each search direction is node-capped (80M nodes) and the
// search exhausts its tree on almost every cube, so the wall deadline below
// is a safety net only and the output bytes do not depend on machine speed.
import { createRequire } from 'node:module';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const C = require('./cube.js');
const S = require('./solver.js');

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Global wall budget: 55 s of the 60 s limit, leaving 5 s of margin.
const START = Date.now();
const DEADLINE = START + 55000;
// Fixed node cap per search direction: the hardest cube seen in testing
// needed ~50M nodes per direction; 80M leaves headroom while keeping
// worst-case time in check.
const NODE_BUDGET = 80000000;

const ids = readdirSync(I).sort();
for (const id of ids) {
  let moves = null;
  try {
    const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const state = C.parseFacelets(facelets);
    const remaining = DEADLINE - Date.now();
    if (remaining > 0) {
      const r = S.solve(state, { budgetMs: remaining, nodeBudget: NODE_BUDGET, optimalP2: true, inverseFull: true });
      moves = r.moves;
      console.error(`${id}: len=${r.length} method=${r.method} nodes=${r.nodes} ms=${r.timeMs} timedOut=${r.twoPhaseTimedOut} nodeCapped=${r.nodeCapped}`);
      if (!moves && DEADLINE - Date.now() > 1000) {
        // Extremely unlikely fallback: one more attempt with no node cap.
        const r2 = S.solve(state, { budgetMs: DEADLINE - Date.now(), nodeBudget: 0, optimalP2: true, inverseFull: true });
        moves = r2.moves;
        console.error(`${id}: retry len=${r2.length} nodes=${r2.nodes} ms=${r2.timeMs}`);
      }
    }
  } catch (e) {
    console.error(`${id}: error ${e.message}`);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves ? S.formatMoves(moves) + '\n' : '\n');
}
console.error(`done in ${Date.now() - START}ms`);
