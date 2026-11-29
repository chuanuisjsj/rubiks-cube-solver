// coords.js — Kociemba coordinates, move tables and pruning tables.
// Built at runtime from cube.js (decode a coordinate -> partial cubie state ->
// apply the move -> re-encode), exactly as the reference implementations do.
// Nothing here is copied from another solver: the tables are computed.
'use strict';
const C = require('./cube.js');

// ---------- combinatorics ----------
function binom(n, k) {
  if (k < 0 || k > n || n < 0) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = r * (n - i) / (i + 1);
  return Math.round(r);
}
// rank of a sorted k-combination of {0..n-1}: sum C(a_j, j+1)
function rankComb(pos) {
  let r = 0;
  for (let j = 0; j < pos.length; j++) r += binom(pos[j], j + 1);
  return r;
}
function unrankComb(rank, n, k) {
  const res = new Array(k);
  let r = rank, hi = n - 1;
  for (let j = k; j >= 1; j--) {
    let a = j - 1;
    while (a < hi && binom(a + 1, j) <= r) a++;
    res[j - 1] = a;
    r -= binom(a, j);
    hi = a - 1;
  }
  return res;
}
// Lehmer code (factorial number system) for a permutation of 0..n-1
function permToIndex(p) {
  let idx = 0;
  for (let i = 0; i < p.length; i++) {
    let c = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) c++;
    idx = idx * (p.length - i) + c;
  }
  return idx;
}
function indexToPerm(idx, n) {
  const elems = [];
  for (let i = 0; i < n; i++) elems.push(i);
  const p = new Array(n);
  let rest = idx;
  for (let i = 0; i < n; i++) {
    const f = factorial(n - 1 - i);
    const q = Math.floor(rest / f);
    rest %= f;
    p[i] = elems.splice(q, 1)[0];
  }
  return p;
}
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function factorial(n) { return FACT[n]; }

// ---------- coordinate encode / decode (from a cubie state) ----------
function twistIdx(s) {
  let idx = 0;
  for (let i = 6; i >= 0; i--) idx = idx * 3 + s.co[i];
  return idx;
}
function flipIdx(s) {
  let idx = 0;
  for (let i = 10; i >= 0; i--) idx = idx * 2 + s.eo[i];
  return idx;
}
function sliceIdx(s) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (s.ep[i] >= 8) pos.push(i);
  // the solved combination {8,9,10,11} must rank 0, so the rank is reversed
  return 494 - rankComb(pos);
}
function frtoBrIdx(s) {
  const pos = [], pieces = [];
  for (let i = 0; i < 12; i++) if (s.ep[i] >= 8) { pos.push(i); pieces.push(s.ep[i] - 8); }
  return (494 - rankComb(pos)) * 24 + permToIndex(pieces);
}
function cornPermIdx(s) { return permToIndex(s.cp); }
function edgePermUDIdx(s) { return permToIndex(s.ep.slice(0, 8)); } // valid in G1 only
function slicePermIdx(s) { return permToIndex(s.ep.slice(8, 12).map((x) => x - 8)); } // G1 only

// ---------- decode a coordinate into a partial cubie state ----------
function stateFromTwist(idx) {
  const s = C.solvedState();
  let sum = 0;
  for (let i = 0; i < 7; i++) { s.co[i] = idx % 3; sum += s.co[i]; idx = Math.floor(idx / 3); }
  s.co[7] = (3 - (sum % 3)) % 3;
  return s;
}
function stateFromFlip(idx) {
  const s = C.solvedState();
  let sum = 0;
  for (let i = 0; i < 11; i++) { s.eo[i] = idx % 2; sum += s.eo[i]; idx = Math.floor(idx / 2); }
  s.eo[11] = sum % 2;
  return s;
}
function stateFromSlice(idx) {
  const s = C.solvedState();
  const pos = unrankComb(494 - idx, 12, 4);
  const rest = [];
  for (let i = 0; i < 12; i++) if (!pos.includes(i)) rest.push(i);
  // slice pieces 8..11 go to pos[], the other pieces 0..7 to the rest, in order
  for (let k = 0; k < 4; k++) s.ep[pos[k]] = 8 + k;
  for (let k = 0; k < 8; k++) s.ep[rest[k]] = k;
  return s;
}
function stateFromFrtoBr(idx) {
  const s = C.solvedState();
  const combo = Math.floor(idx / 24), perm = idx % 24;
  const pos = unrankComb(494 - combo, 12, 4);
  const order = indexToPerm(perm, 4);
  const rest = [];
  for (let i = 0; i < 12; i++) if (!pos.includes(i)) rest.push(i);
  for (let k = 0; k < 4; k++) s.ep[pos[k]] = 8 + order[k];
  for (let k = 0; k < 8; k++) s.ep[rest[k]] = k;
  return s;
}
function stateFromCornPerm(idx) {
  const s = C.solvedState();
  s.cp = indexToPerm(idx, 8);
  return s;
}
function stateFromEdgePermUD(idx) {
  const s = C.solvedState();
  s.ep = indexToPerm(idx, 8).concat([8, 9, 10, 11]);
  return s;
}
function stateFromSlicePerm(idx) {
  const s = C.solvedState();
  s.ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(indexToPerm(idx, 4).map((x) => x + 8));
  return s;
}

// ---------- generic move-table builder ----------
function buildMoveTable(size, decode, encode, moves) {
  const table = new Uint16Array(size * moves.length);
  for (let i = 0; i < size; i++) {
    for (let j = 0; j < moves.length; j++) {
      const s = decode(i);
      C.applyMoveTo(s, moves[j]);
      table[i * moves.length + j] = encode(s);
    }
  }
  return table;
}
const ALL_MOVES = Array.from({ length: 18 }, (_, i) => i);
// phase-2 moves: U, D (all variants) + R2, L2, F2, B2
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const P2_INDEX = new Array(18).fill(-1);
P2_MOVES.forEach((m, j) => { P2_INDEX[m] = j; });

// ---------- pruning tables (BFS from 0) ----------
function buildPruning(size, moveTable, nMoves) {
  const dist = new Int16Array(size).fill(-1);
  dist[0] = 0;
  const queue = [0];
  let head = 0, unreachable = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const d = dist[cur];
    for (let m = 0; m < nMoves; m++) {
      const nxt = moveTable[cur * nMoves + m];
      if (dist[nxt] < 0) { dist[nxt] = d + 1; queue.push(nxt); }
    }
  }
  for (let i = 0; i < size; i++) if (dist[i] < 0) unreachable++;
  return { dist, unreachable };
}

let T = null;
function buildTables() {
  if (T) return T;
  const t0 = Date.now();
  const twistMove = buildMoveTable(2187, stateFromTwist, twistIdx, ALL_MOVES);
  const flipMove = buildMoveTable(2048, stateFromFlip, flipIdx, ALL_MOVES);
  const sliceMove = buildMoveTable(495, stateFromSlice, sliceIdx, ALL_MOVES);
  const cornMove2 = buildMoveTable(40320, stateFromCornPerm, cornPermIdx, P2_MOVES);
  const edgeMove2 = buildMoveTable(40320, stateFromEdgePermUD, edgePermUDIdx, P2_MOVES);
  const slicePermMove = buildMoveTable(24, stateFromSlicePerm, slicePermIdx, P2_MOVES);
  const twistPrun = buildPruning(2187, twistMove, 18);
  const flipPrun = buildPruning(2048, flipMove, 18);
  const slicePrun = buildPruning(495, sliceMove, 18);
  const cornPrun2 = buildPruning(40320, cornMove2, 10);
  const edgePrun2 = buildPruning(40320, edgeMove2, 10);
  const slicePermPrun = buildPruning(24, slicePermMove, 10);
  T = {
    twistMove, flipMove, sliceMove, cornMove2, edgeMove2, slicePermMove,
    twistPrun: twistPrun.dist, flipPrun: flipPrun.dist, slicePrun: slicePrun.dist,
    cornPrun2: cornPrun2.dist, edgePrun2: edgePrun2.dist, slicePermPrun: slicePermPrun.dist,
    unreachable: {
      twist: twistPrun.unreachable, flip: flipPrun.unreachable, slice: slicePrun.unreachable,
      corn2: cornPrun2.unreachable, edge2: edgePrun2.unreachable, slicePerm: slicePermPrun.unreachable,
    },
    buildMs: Date.now() - t0,
  };
  return T;
}

let TI = null;
function buildIdaTables() {
  if (TI) return TI;
  const t0 = Date.now();
  const frtoBrMove = buildMoveTable(11880, stateFromFrtoBr, frtoBrIdx, ALL_MOVES);
  const cornMove = buildMoveTable(40320, stateFromCornPerm, cornPermIdx, ALL_MOVES);
  // UD-edge permutation over the full 18 moves (buildTables only has the
  // 10-move phase-2 version). It is an independent lower bound for IDA*.
  const edgeUDMove = buildMoveTable(40320, stateFromEdgePermUD, edgePermUDIdx, ALL_MOVES);
  const frtoBrPrun = buildPruning(11880, frtoBrMove, 18);
  const cornPrun = buildPruning(40320, cornMove, 18);
  const edgeUDPrun = buildPruning(40320, edgeUDMove, 18);
  TI = {
    frtoBrMove, cornMove, edgeUDMove,
    frtoBrPrun: frtoBrPrun.dist, cornPrun: cornPrun.dist, edgeUDPrun: edgeUDPrun.dist,
    unreachable: { frtoBr: frtoBrPrun.unreachable, corn: cornPrun.unreachable, edgeUD: edgeUDPrun.unreachable },
    buildMs: Date.now() - t0,
  };
  return TI;
}

// ---------- combined phase-1 pruning tables ----------
// BFS over (slice, flip) and (slice, twist) pairs. The combined distance to
// (0,0) is a much tighter lower bound on the phase-1 distance than the max
// of the single-coordinate distances, which is what makes the phase-1 search
// fast. Indexing: sliceFlip[slice*2048+flip], sliceTwist[slice*2187+twist].
function buildCombinedPruning(sizeA, sizeB, moveA, moveB) {
  const n = sizeA * sizeB;
  const dist = new Int16Array(n).fill(-1);
  dist[0] = 0;
  const queue = new Uint32Array(n);
  let head = 0, tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const cur = queue[head++];
    const d = dist[cur];
    const a = Math.floor(cur / sizeB), b = cur % sizeB;
    for (let m = 0; m < 18; m++) {
      const na = moveA[a * 18 + m], nb = moveB[b * 18 + m];
      const nxt = na * sizeB + nb;
      if (dist[nxt] < 0) { dist[nxt] = d + 1; queue[tail++] = nxt; }
    }
  }
  let unreachable = 0;
  for (let i = 0; i < n; i++) if (dist[i] < 0) unreachable++;
  return { dist, unreachable };
}

let TC = null;
function buildCombinedTables() {
  if (TC) return TC;
  const t0 = Date.now();
  const T = buildTables();
  const sf = buildCombinedPruning(495, 2048, T.sliceMove, T.flipMove);
  const st = buildCombinedPruning(495, 2187, T.sliceMove, T.twistMove);
  TC = {
    sliceFlipPrun: sf.dist, sliceTwistPrun: st.dist,
    unreachable: { sliceFlip: sf.unreachable, sliceTwist: st.unreachable },
    buildMs: Date.now() - t0,
  };
  return TC;
}

module.exports = {
  twistIdx, flipIdx, sliceIdx, frtoBrIdx, cornPermIdx, edgePermUDIdx, slicePermIdx,
  buildTables, buildIdaTables, buildCombinedTables, P2_MOVES, P2_INDEX, ALL_MOVES,
  rankComb, unrankComb, permToIndex, indexToPerm,
};
