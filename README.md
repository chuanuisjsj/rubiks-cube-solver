# Rubik's Cube solver — make.fun entry (rubiks-cube-solver-01-run-20261129)

Dependency-free two-phase (Kociemba-style) branch-and-bound solver,
written from scratch in plain JavaScript. No dependencies, nothing to
install. Node 22 runs `node main.ts`.

- `main.ts` — entry: reads `MAKEFUN_INPUT_DIR/<id>/cube.txt`, writes
  `MAKEFUN_OUTPUT_DIR/<id>/solution.txt` (space-separated moves,
  half-turn metric). Global 55 s wall budget, 80M-node cap per cube.
- `cube.js` — cube model (cubie cp/co/ep/eo), 18 moves, facelet parse.
- `coords.js` — Kociemba coordinates, move tables, pruning tables.
- `solver.js` — branch-and-bound two-phase search (finds the two-phase
  minimum for each cube), plus an IDA* optimal search (unused).

Practice-set verification (2026-11-29, local Node v24.22.1):
- solved 10/10, mean length 19.5 (par mean 14.7), score 662,198/1,000,000
- house baseline two-phase 1.0.0 on the same set: 564,967 (+97,231 margin)
- runtime ~13.5 s for the whole set (limit 60 s); two runs byte-identical
- repo 44 KB (limit 1 MiB)

Not submitted yet — submission needs the user's go-ahead (GitHub repo /
source bundle + wallet signing are user steps).
