// solver.js — two-phase solver (Kociemba-style, own implementation) with an
// IDA* refinement that tries to shorten the two-phase solution.
// Everything is derived from cube.js / coords.js; no copied solver code.
'use strict';
const C = require('./cube.js');
const K = require('./coords.js');

// ---------- in-place move application (scratch buffers, no allocation) ----------
const _tcp = new Array(8), _tco = new Array(8), _tep = new Array(12), _teo = new Array(12);
function applyInPlace(s, m) {
  const mv = C.MOVES[m];
  for (let i = 0; i < 8; i++) { const d = mv.cpPerm[i]; _tcp[d] = s.cp[i]; _tco[d] = (s.co[i] + mv.coDelta[i]) % 3; }
  for (let i = 0; i < 12; i++) { const d = mv.epPerm[i]; _tep[d] = s.ep[i]; _teo[d] = (s.eo[i] + mv.eoDelta[i]) % 2; }
  for (let i = 0; i < 8; i++) { s.cp[i] = _tcp[i]; s.co[i] = _tco[i]; }
  for (let i = 0; i < 12; i++) { s.ep[i] = _tep[i]; s.eo[i] = _teo[i]; }
}
function prunVal(dist, i) { const v = dist[i]; return v < 0 ? 99 : v; }

// Copy cubie arrays src -> dst in place (no allocation). Used by the
// lazy-state path: the DFS keeps only coordinates, and the full cubie state
// is reconstructed from the root only at G1 nodes.
function copyState(dst, src) {
  for (let i = 0; i < 8; i++) { dst.cp[i] = src.cp[i]; dst.co[i] = src.co[i]; }
  for (let i = 0; i < 12; i++) { dst.ep[i] = src.ep[i]; dst.eo[i] = src.eo[i]; }
}

// Shared budget check for all searches: wall-clock deadline, plus an
// optional fixed node budget. A node budget makes the output deterministic
// across machines/runs (same node count -> same search path); the wall
// deadline stays as a safety net so a slow machine still fits the 60 s limit.
function overBudget(ctx) {
  if (ctx.timedOut) return true;
  if ((++ctx.nodes & 1023) === 0) {
    if (Date.now() > ctx.deadline) { ctx.timedOut = true; return true; }
    if (ctx.nodeBudget && ctx.nodes > ctx.nodeBudget) { ctx.timedOut = true; ctx.nodeCapped = true; return true; }
  }
  return false;
}

function newCtx(state0, deadline, opts) {
  const o = opts || {};
  return {
    s: C.cloneState(state0),
    twist: K.twistIdx(state0), flip: K.flipIdx(state0), slice: K.sliceIdx(state0),
    frtoBr: K.frtoBrIdx(state0), corn: K.cornPermIdx(state0),
    edgeUD: K.edgePermUDIdx(state0),
    edge: 0, sliceP: 0,
    path: [], nodes: 0, nodes1: 0, nodes2: 0, g1nodes: 0, dfs2calls: 0,
    deadline, timedOut: false, nodeCapped: false, prunMisses: 0,
    tc: K.buildCombinedTables(),
    bestTotal: 25, bestMoves: null,
    optimalP2: o.optimalP2 !== false,
    p2OnlyDepth: o.p2OnlyDepth == null ? -1 : o.p2OnlyDepth,
    nodeBudget: o.nodeBudget || 0,
    // Lazy cubie state (dfs1/dfs2): ctx.s is NOT maintained by the
    // two-phase DFS (only coordinates are); at a G1 node the cubie state
    // is rebuilt from the root by replaying ctx.path (<=12 moves) into
    // scratch. dfsIda still maintains ctx.s itself.
    root: state0,
    scratch: C.cloneState(state0),
  };
}

// Reset a context to the start state (used between depth-ordered rounds;
// bestTotal/bestMoves and node counters are kept).
function resetCtx(ctx, state0) {
  ctx.s = C.cloneState(state0);
  ctx.twist = K.twistIdx(state0); ctx.flip = K.flipIdx(state0); ctx.slice = K.sliceIdx(state0);
  ctx.frtoBr = K.frtoBrIdx(state0); ctx.corn = K.cornPermIdx(state0);
  ctx.edgeUD = K.edgePermUDIdx(state0);
  ctx.edge = 0; ctx.sliceP = 0;
  ctx.path = [];
}

function h1(ctx) {
  // combined (slice,flip) and (slice,twist) pruning: a much tighter lower
  // bound on the phase-1 distance than max(twist, flip, slice) alone.
  const a = ctx.tc.sliceFlipPrun[ctx.slice * 2048 + ctx.flip];
  const b = ctx.tc.sliceTwistPrun[ctx.slice * 2187 + ctx.twist];
  return Math.max(a, b);
}

// ---------- phase 2 (inside G1) ----------
function dfs2(ctx, T, depth, maxDepth, lastFace) {
  if (overBudget(ctx)) return null;
  ctx.nodes2++;
  const h = Math.max(prunVal(T.cornPrun2, ctx.corn), prunVal(T.edgePrun2, ctx.edge), prunVal(T.slicePermPrun, ctx.sliceP));
  if (h >= 99) ctx.prunMisses++;
  if (depth + h > maxDepth) return null;
  if (h === 0) return [];
  if (depth >= maxDepth) return null;
  for (let j = 0; j < 10; j++) {
    const m = K.P2_MOVES[j];
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (lastFace >= 0 && C.oppositeFace(f) === lastFace && f < lastFace) continue;
    const oc = ctx.corn, oe = ctx.edge, os = ctx.sliceP;
    // Lazy state: dfs2 never reads ctx.s, only the coordinates, so no
    // cubie-state application is needed here (or undone below).
    ctx.corn = T.cornMove2[oc * 10 + j];
    ctx.edge = T.edgeMove2[oe * 10 + j];
    ctx.sliceP = T.slicePermMove[os * 10 + j];
    const r = dfs2(ctx, T, depth + 1, maxDepth, f);
    ctx.corn = oc; ctx.edge = oe; ctx.sliceP = os;
    if (r) return [m].concat(r);
    if (ctx.timedOut) return null;
  }
  return null;
}

// ---------- phase 1 (branch-and-bound) ----------
// Single DFS, no cap restarts. ctx.bestTotal is the best total length found
// so far; a branch is pruned when it cannot strictly beat it, and every G1
// node is tried with a phase-2 limit of (bestTotal - 1 - depth). The search
// keeps improving the best solution until the tree is exhausted or the
// deadline hits, so it returns the best found within the budget.
function dfs1(ctx, T, depth, maxDepth1, lastFace) {
  if (overBudget(ctx)) return;
  ctx.nodes1++;
  const h = h1(ctx);
  if (h >= 99) ctx.prunMisses++;
  if (depth + h >= ctx.bestTotal) return;
  if (depth + h > maxDepth1) return;
  if (h === 0) {
    ctx.g1nodes++;
    // In depth-ordered mode only the G1 nodes at the current round's depth
    // get a phase-2 attempt: shallower G1 states were already processed in
    // earlier rounds (their optimal phase 2 cannot improve later, and any
    // total through them only grows with depth).
    if (ctx.p2OnlyDepth < 0 || depth === ctx.p2OnlyDepth) {
      const rem = ctx.bestTotal - 1 - depth;
      if (rem >= 0) {
        ctx.dfs2calls++;
        const sc = ctx.corn, se = ctx.edge, ss = ctx.sliceP;
        // Lazy state: rebuild the G1 cubie state from the root by
        // replaying the phase-1 path (<=12 moves) into scratch, then
        // read the phase-2 coordinates off it.
        copyState(ctx.scratch, ctx.root);
        for (let i = 0; i < ctx.path.length; i++) applyInPlace(ctx.scratch, ctx.path[i]);
        ctx.corn = K.cornPermIdx(ctx.scratch);
        ctx.edge = K.edgePermUDIdx(ctx.scratch);
        ctx.sliceP = K.slicePermIdx(ctx.scratch);
        let sol2 = null;
        if (ctx.optimalP2) {
          // Optimal phase 2: try limits upward from the phase-2 lower bound.
          // dfs2 returns the first solution it finds at depth <= limit, and any
          // solution must be >= h2, so the first limit that succeeds gives the
          // shortest phase-2 solution for this G1 node.
          const h2 = Math.max(prunVal(T.cornPrun2, ctx.corn), prunVal(T.edgePrun2, ctx.edge), prunVal(T.slicePermPrun, ctx.sliceP));
          for (let lim = h2; lim <= rem; lim++) {
            sol2 = dfs2(ctx, T, 0, lim, -1);
            if (sol2) break;
            if (ctx.timedOut) break;
          }
        } else {
          // v1 behaviour: one dfs2 call at the full remaining limit; returns
          // the first (deepest) solution found. Cheaper per G1 node, longer
          // phase-2 solutions.
          sol2 = dfs2(ctx, T, 0, rem, -1);
        }
        ctx.corn = sc; ctx.edge = se; ctx.sliceP = ss;
        if (sol2) {
          const total = depth + sol2.length;
          if (total < ctx.bestTotal) {
            ctx.bestTotal = total;
            ctx.bestMoves = ctx.path.slice().concat(sol2);
          }
        }
        if (ctx.timedOut) return;
      }
    }
  }
  if (depth >= maxDepth1) return;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (lastFace >= 0 && C.oppositeFace(f) === lastFace && f < lastFace) continue;
    const ot = ctx.twist, of = ctx.flip, os = ctx.slice;
    // Lazy state: no cubie-state application in dfs1 either; only the
    // phase-1 coordinates move. The cubie state is rebuilt at G1 nodes.
    ctx.twist = T.twistMove[ot * 18 + m];
    ctx.flip = T.flipMove[of * 18 + m];
    ctx.slice = T.sliceMove[os * 18 + m];
    ctx.path.push(m);
    dfs1(ctx, T, depth + 1, maxDepth1, f);
    ctx.path.pop();
    ctx.twist = ot; ctx.flip = of; ctx.slice = os;
    if (ctx.timedOut) return;
  }
}

// Two-phase (branch-and-bound): a single DFS that keeps improving the best
// solution until the tree is exhausted or the budget runs out.
// With depthOrdered, phase 1 is instead enumerated in rounds of increasing
// depth (the classic Kociemba structure): all phase-1 prefixes of length d1
// are tried before any of length d1+1, so short totals are found first and
// later rounds prune against an already tight bestTotal.
function solveTwoPhase(state0, T, budgetMs, opts) {
  const o = Object.assign({ depthOrdered: false, optimalP2: true, nodeBudget: 0 }, opts || {});
  const deadline = Date.now() + budgetMs;
  const ctx = newCtx(state0, deadline, o);
  if (o.depthOrdered) {
    for (let d1 = 0; d1 <= 12; d1++) {
      ctx.p2OnlyDepth = d1;
      resetCtx(ctx, state0);
      const rNodes = ctx.nodes, rG1 = ctx.g1nodes, rT = Date.now();
      dfs1(ctx, T, 0, d1, -1);
      if (o.debug) console.log('  round d1=' + d1 + ' +' + (Date.now() - rT) + 'ms nodes+' + (ctx.nodes - rNodes) + ' g1+' + (ctx.g1nodes - rG1) + ' bestTotal=' + ctx.bestTotal);
      if (ctx.timedOut) break;
    }
  } else {
    dfs1(ctx, T, 0, 12, -1);
  }
  return {
    moves: ctx.bestMoves, nodes: ctx.nodes,
    nodes1: ctx.nodes1, nodes2: ctx.nodes2,
    g1nodes: ctx.g1nodes, dfs2calls: ctx.dfs2calls,
    timedOut: ctx.timedOut, nodeCapped: ctx.nodeCapped, prunMisses: ctx.prunMisses,
    bestTotal: ctx.bestTotal,
  };
}

// ---------- IDA* optimal search ----------
// Deepens from the lower bound upward, so the first solution found is the
// shortest (optimal). This is the right tool for shallow scrambles (16-18
// moves): the optimal is at most the scramble length, and the IDA* tree at
// that depth is small. Starting from the two-phase length and going down
// instead would search for loose caps and explode.
function idaOptimal(state0, T, TI, budgetMs, maxCap) {
  const deadline = Date.now() + budgetMs;
  const ctx = newCtx(state0, deadline);
  const h0 = hIda(ctx, T, TI);
  const capMax = Math.min(maxCap == null ? 24 : maxCap, 24);
  const caps = [];
  for (let cap = h0; cap <= capMax; cap++) {
    const before = ctx.nodes;
    const sol = dfsIda(ctx, T, TI, 0, cap, -1);
    caps.push({ cap, nodes: ctx.nodes - before, found: !!sol });
    if (sol) return { moves: sol, nodes: ctx.nodes, length: cap, h0, timedOut: ctx.timedOut, prunMisses: ctx.prunMisses, caps };
    if (ctx.timedOut) return { moves: null, nodes: ctx.nodes, length: null, h0, timedOut: true, prunMisses: ctx.prunMisses, caps };
  }
  return { moves: null, nodes: ctx.nodes, length: null, h0, timedOut: ctx.timedOut, prunMisses: ctx.prunMisses, caps };
}

function hIda(ctx, T, TI) {
  // max of the single-coordinate bounds, plus the combined phase-1 bounds
  // (the distance to G1 is a lower bound on the distance to solved).
  let h = Math.max(
    prunVal(T.twistPrun, ctx.twist),
    prunVal(T.flipPrun, ctx.flip),
    prunVal(TI.frtoBrPrun, ctx.frtoBr),
    prunVal(TI.cornPrun, ctx.corn),
    prunVal(TI.edgeUDPrun, ctx.edgeUD)
  );
  h = Math.max(h, h1(ctx));
  return h;
}

// ---------- IDA* (full search, strong heuristic) ----------
function dfsIda(ctx, T, TI, depth, limit, lastFace) {
  if (overBudget(ctx)) return null;
  const h = hIda(ctx, T, TI);
  if (h >= 99) ctx.prunMisses++;
  if (depth + h > limit) return null;
  if (h === 0) {
    if (C.isSolved(ctx.s)) return [];
    // heuristic is 0 but the cube is not solved (only the UD edge
    // permutation is left) — keep searching, the heuristic guides again
    // as soon as a move disturbs the other coordinates.
  }
  if (depth >= limit) return null;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (lastFace >= 0 && C.oppositeFace(f) === lastFace && f < lastFace) continue;
    const ot = ctx.twist, of = ctx.flip, ob = ctx.frtoBr, oc = ctx.corn, oe = ctx.edgeUD;
    applyInPlace(ctx.s, m);
    ctx.twist = T.twistMove[ot * 18 + m];
    ctx.flip = T.flipMove[of * 18 + m];
    ctx.frtoBr = TI.frtoBrMove[ob * 18 + m];
    ctx.corn = TI.cornMove[oc * 18 + m];
    ctx.edgeUD = TI.edgeUDMove[oe * 18 + m];
    const r = dfsIda(ctx, T, TI, depth + 1, limit, f);
    applyInPlace(ctx.s, C.moveInverse(m));
    ctx.twist = ot; ctx.flip = of; ctx.frtoBr = ob; ctx.corn = oc; ctx.edgeUD = oe;
    if (r) return [m].concat(r);
    if (ctx.timedOut) return null;
  }
  return null;
}

// ---------- top-level solve ----------
// budgetMs is the total wall budget for this cube. Options:
//   depthOrdered: enumerate phase 1 in increasing-depth rounds.
//   optimalP2: optimal (iterative-deepening) phase 2 per G1 node; false
//     restores the v1 single-call phase 2 (cheaper per node, longer solutions).
//   nodeBudget: fixed node cap instead of relying on the wall clock (determinism).
//   inverse: also solve the inverse state with half the budget each and keep
//     the shorter solution (a cube and its inverse can have different
//     two-phase lengths).
function solve(state0, opts) {
  const o = Object.assign({ budgetMs: 5000, depthOrdered: false, optimalP2: true, nodeBudget: 0, inverse: false }, opts || {});
  const t0 = Date.now();
  const T = K.buildTables();
  const tableMs = Date.now() - t0;
  const budget = o.inverse ? Math.floor(o.budgetMs / 2) : o.budgetMs;
  const tp = solveTwoPhase(state0, T, budget, o);
  let best = tp.moves;
  let method = 'two-phase-bb';
  let tpInv = null;
  if (o.inverse) {
    tpInv = solveTwoPhase(C.inverseState(state0), T, budget, o);
    if (tpInv.moves && (!best || tpInv.moves.length < best.length)) {
      // A solution for the inverse state, inverted, solves the original:
      // if sol_inv * s^-1 = solved then sol_inv = s, so s^-1 applied to s
      // is solved.
      best = tpInv.moves.slice().reverse().map((m) => C.moveInverse(m));
      method = 'two-phase-bb-inv';
    }
  }
  if (o.inverseFull) {
    // Solve the inverse state with a FULL budget (not a split one) and keep
    // whichever direction is shorter. The two-phase minimum is not symmetric:
    // a cube and its inverse can have different two-phase lengths.
    // Wall budget: only what is left of this call's budget after the first
    // direction (the node budget is what normally binds, so this is a
    // safety net, not the binding constraint).
    const budget2 = Math.max(0, o.budgetMs - (Date.now() - t0));
    const tpI = solveTwoPhase(C.inverseState(state0), T, budget2, o);
    tpInv = tpI;
    if (tpI.moves && (!best || tpI.moves.length < best.length)) {
      best = tpI.moves.slice().reverse().map((m) => C.moveInverse(m));
      method = 'two-phase-bb-invfull';
    }
  }
  return {
    moves: best,
    length: best ? best.length : null,
    method: best ? method : 'none',
    timeMs: Date.now() - t0,
    tableMs,
    nodes: tp.nodes + (tpInv ? tpInv.nodes : 0),
    nodes1: tp.nodes1 + (tpInv ? tpInv.nodes1 : 0),
    nodes2: tp.nodes2 + (tpInv ? tpInv.nodes2 : 0),
    g1nodes: tp.g1nodes + (tpInv ? tpInv.g1nodes : 0),
    dfs2calls: tp.dfs2calls + (tpInv ? tpInv.dfs2calls : 0),
    twoPhaseTimedOut: tp.timedOut || (tpInv ? tpInv.timedOut : false),
    nodeCapped: tp.nodeCapped || (tpInv ? tpInv.nodeCapped : false),
    prunMisses: tp.prunMisses + (tpInv ? tpInv.prunMisses : 0),
  };
}

function formatMoves(moves) {
  return moves.map((m) => C.moveName(m)).join(' ');
}

module.exports = { solve, solveTwoPhase, idaOptimal, formatMoves, applyInPlace };
