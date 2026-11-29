// cube.js — Rubik's cube model, derived from 3D geometry (own implementation).
// Conventions (Kociemba):
//   Corners: 0=URF 1=UFL 2=ULB 3=UBR 4=DFR 5=DLF 6=DBL 7=DRB
//   Edges:   0=UR 1=UF 2=UL 3=UB 4=DR 5=DF 6=DL 7=DB 8=FR 9=FL 10=BL 11=BR
//   Faces:   U=0 R=1 F=2 D=3 L=4 B=5 ; moves: face*3 + variant (0=clockwise,1=double,2=counter)
//   Facelet string order: U1..U9 R1..R9 F1..F9 D1..D9 L1..L9 B1..B9 (Kociemba order).
'use strict';

// ---------- tiny 3D helpers ----------
function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function norm(a) { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; }
// Rotation matrix for angle (degrees, right-hand rule) about unit axis a.
function rotMatrix(a, deg) {
  const t = deg * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
  const [x, y, z] = a;
  return [
    [c + x * x * (1 - c), x * y * (1 - c) - z * s, x * z * (1 - c) + y * s],
    [y * x * (1 - c) + z * s, c + y * y * (1 - c), y * z * (1 - c) - x * s],
    [z * x * (1 - c) - y * s, z * y * (1 - c) + x * s, c + z * z * (1 - c)],
  ];
}
function applyRot(R, v) {
  return [
    Math.round(R[0][0] * v[0] + R[0][1] * v[1] + R[0][2] * v[2]),
    Math.round(R[1][0] * v[0] + R[1][1] * v[1] + R[1][2] * v[2]),
    Math.round(R[2][0] * v[0] + R[2][1] * v[1] + R[2][2] * v[2]),
  ];
}
function vecKey(v) { return v[0] + ',' + v[1] + ',' + v[2]; }

// ---------- faces / positions ----------
const FACES = ['U', 'R', 'F', 'D', 'L', 'B'];
const FACE_NORMAL = { U: [0, 1, 0], D: [0, -1, 0], R: [1, 0, 0], L: [-1, 0, 0], F: [0, 0, 1], B: [0, 0, -1] };
const NORMAL_FACE = { '0,1,0': 'U', '0,-1,0': 'D', '1,0,0': 'R', '-1,0,0': 'L', '0,0,1': 'F', '0,0,-1': 'B' };
function faceOfNormal(n) { return NORMAL_FACE[vecKey(n)]; }
function axisOfFace(f) { return f === 'U' || f === 'D' ? 'Y' : (f === 'R' || f === 'L' ? 'X' : 'Z'); }

const CORNER_POS = [[1, 1, 1], [-1, 1, 1], [-1, 1, -1], [1, 1, -1], [1, -1, 1], [-1, -1, 1], [-1, -1, -1], [1, -1, -1]];
const EDGE_POS = [[1, 1, 0], [0, 1, 1], [-1, 1, 0], [0, 1, -1], [1, -1, 0], [0, -1, 1], [-1, -1, 0], [0, -1, -1], [1, 0, 1], [-1, 0, 1], [-1, 0, -1], [1, 0, -1]];
const CORNER_POS_IDX = new Map(CORNER_POS.map((p, i) => [vecKey(p), i]));
const EDGE_POS_IDX = new Map(EDGE_POS.map((p, i) => [vecKey(p), i]));

// faces meeting at a corner position, in [X-face, Y-face, Z-face] order
function cornerFaces(i) {
  const [x, y, z] = CORNER_POS[i];
  return [x > 0 ? 'R' : 'L', y > 0 ? 'U' : 'D', z > 0 ? 'F' : 'B'];
}
// faces meeting at an edge position
function edgeFaces(i) {
  const [x, y, z] = EDGE_POS[i];
  const f = [];
  if (x !== 0) f.push(x > 0 ? 'R' : 'L');
  if (y !== 0) f.push(y > 0 ? 'U' : 'D');
  if (z !== 0) f.push(z > 0 ? 'F' : 'B');
  return f;
}

// Cyclic order of the three faces around a corner, as seen from outside
// (counter-clockwise looking from the corner towards the cube centre).
// Computed from the geometry, so it is consistent for every position.
const CORNER_ORDER = CORNER_POS.map((p) => {
  const d = norm(p);
  let u = cross(d, [0, 0, 1]);
  if (Math.hypot(...u) < 0.5) u = cross(d, [0, 1, 0]);
  u = norm(u);
  const v = cross(d, u);
  const faces = cornerFaces(CORNER_POS.indexOf(p));
  const normals = [[p[0], 0, 0], [0, p[1], 0], [0, 0, p[2]]];
  const items = normals.map((n, k) => ({ face: faces[k], ang: Math.atan2(dot(n, v), dot(n, u)) }));
  items.sort((a, b) => a.ang - b.ang);
  return items.map((it) => it.face);
});

// Corner twist (0/1/2) of a cubie whose stickers are on the given faces.
// udFace: the face the U/D-coloured sticker is on. yFace: the U/D face of the position.
// twist 0 if udFace is the Y face, 1 if it is the next face after Y in the cyclic
// order, 2 otherwise.
function cornerTwist(posIdx, udFace) {
  const faces = cornerFaces(posIdx);
  const yFace = faces[1];
  if (udFace === yFace) return 0;
  const order = CORNER_ORDER[posIdx];
  const yi = order.indexOf(yFace);
  return udFace === order[(yi + 1) % 3] ? 2 : 1;
}

// Edge flip (0/1) — Kociemba's definition (as in his CubieCube move cubes):
// each edge position has a reference face (U for the U layer, D for the D
// layer, F for FR/FL, B for BL/BR) and each edge piece has a reference colour
// (its U/D colour if it has one, else its F/B colour). The edge is oriented
// (0) iff its reference colour is on the position's reference face.
// Consequence: only F and B quarter turns flip edges; U, D, R, L do not.
function edgeRefFace(posIdx) {
  if (posIdx < 4) return 'U';
  if (posIdx < 8) return 'D';
  if (posIdx < 10) return 'F';
  return 'B';
}
function edgeRefColour(pieceFaces) {
  const ud = pieceFaces.find((c) => c === 'U' || c === 'D');
  if (ud) return ud;
  return pieceFaces.find((c) => c === 'F' || c === 'B');
}
function edgeFlip(posIdx, pieceFaces, colourOnRefFace) {
  return colourOnRefFace === edgeRefColour(pieceFaces) ? 0 : 1;
}

// ---------- derive the 6 basic (clockwise) moves from 3D rotations ----------
// A clockwise turn of a face, seen from outside, is a -90 deg rotation about
// the face's outward normal.
const BASIC_MOVES = FACES.map((face) => {
  const R = rotMatrix(FACE_NORMAL[face], -90);
  // the turning layer: positions whose coordinate along the face axis equals the face sign
  const axis = face === 'U' || face === 'D' ? 1 : (face === 'R' || face === 'L' ? 0 : 2);
  const sign = FACE_NORMAL[face][axis];
  const inLayer = (p) => p[axis] === sign;
  const cpPerm = new Array(8), coDelta = new Array(8);
  const epPerm = new Array(12), eoDelta = new Array(12);
  for (let i = 0; i < 8; i++) {
    const p = CORNER_POS[i];
    if (!inLayer(p)) { cpPerm[i] = i; coDelta[i] = 0; continue; }
    const p2 = applyRot(R, p);
    const dest = CORNER_POS_IDX.get(vecKey(p2));
    cpPerm[i] = dest;
    // stickers of the solved cubie at i: colour = face of each home normal
    const faces = cornerFaces(i);
    // home normals: X-face normal, Y-face normal, Z-face normal
    const homeNormals = [FACE_NORMAL[faces[0]], FACE_NORMAL[faces[1]], FACE_NORMAL[faces[2]]];
    const newFaces = homeNormals.map((n) => faceOfNormal(applyRot(R, n)));
    // U/D coloured sticker is the one with home colour Y-face (faces[1])
    const udFace = newFaces[1];
    coDelta[i] = cornerTwist(dest, udFace);
  }
  for (let i = 0; i < 12; i++) {
    const p = EDGE_POS[i];
    if (!inLayer(p)) { epPerm[i] = i; eoDelta[i] = 0; continue; }
    const p2 = applyRot(R, p);
    const dest = EDGE_POS_IDX.get(vecKey(p2));
    epPerm[i] = dest;
    const faces = edgeFaces(i);
    // the solved cubie at i has colours = the position's faces; its reference
    // colour sticker moves with the rotation — it is oriented after the move
    // iff it lands on the destination position's reference face.
    const refColour = edgeRefColour(faces);
    const newFaceOfRef = faceOfNormal(applyRot(R, FACE_NORMAL[refColour]));
    eoDelta[i] = newFaceOfRef === edgeRefFace(dest) ? 0 : 1;
  }
  return { cpPerm, coDelta, epPerm, eoDelta };
});

// Compose two moves (apply a, then b). All deltas are per-position.
function composeMove(a, b) {
  const cpPerm = new Array(8), coDelta = new Array(8);
  const epPerm = new Array(12), eoDelta = new Array(12);
  for (let i = 0; i < 8; i++) {
    const mid = a.cpPerm[i];
    cpPerm[i] = b.cpPerm[mid];
    coDelta[i] = (a.coDelta[i] + b.coDelta[mid]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    const mid = a.epPerm[i];
    epPerm[i] = b.epPerm[mid];
    eoDelta[i] = (a.eoDelta[i] + b.eoDelta[mid]) % 2;
  }
  return { cpPerm, coDelta, epPerm, eoDelta };
}
function invertMove(a) {
  const cpPerm = new Array(8), coDelta = new Array(8);
  const epPerm = new Array(12), eoDelta = new Array(12);
  for (let i = 0; i < 8; i++) {
    const dest = a.cpPerm[i];
    cpPerm[dest] = i;
    coDelta[dest] = (3 - a.coDelta[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    const dest = a.epPerm[i];
    epPerm[dest] = i;
    eoDelta[dest] = (2 - a.eoDelta[i]) % 2;
  }
  return { cpPerm, coDelta, epPerm, eoDelta };
}

// 18 moves: index = face*3 + variant (0=clockwise, 1=double, 2=counter-clockwise)
const MOVES = [];
const MOVE_NAMES = [];
for (let f = 0; f < 6; f++) {
  const cw = BASIC_MOVES[f];
  const dbl = composeMove(cw, cw);
  const ccw = invertMove(cw);
  MOVES.push(cw, dbl, ccw);
  MOVE_NAMES.push(FACES[f], FACES[f] + '2', FACES[f] + "'");
}
function moveInverse(m) { const v = m % 3; return v === 1 ? m : m + (v === 0 ? 2 : -2); }
function moveFace(m) { return Math.floor(m / 3); }
function moveName(m) { return MOVE_NAMES[m]; }
function parseMoveName(s) {
  const f = FACES.indexOf(s[0]);
  if (f < 0) throw new Error('bad move ' + s);
  const v = s.length === 1 ? 0 : (s[1] === '2' ? 1 : 2);
  return f * 3 + v;
}
function oppositeFace(f) { return f < 3 ? f + 3 : f - 3; } // U<->D, R<->L, F<->B

// ---------- cubie state ----------
function solvedState() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
           ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function cloneState(s) {
  return { cp: s.cp.slice(), co: s.co.slice(), ep: s.ep.slice(), eo: s.eo.slice() };
}
function applyMoveTo(s, m) {
  const mv = MOVES[m];
  const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
  for (let i = 0; i < 8; i++) { const d = mv.cpPerm[i]; ncp[d] = s.cp[i]; nco[d] = (s.co[i] + mv.coDelta[i]) % 3; }
  for (let i = 0; i < 12; i++) { const d = mv.epPerm[i]; nep[d] = s.ep[i]; neo[d] = (s.eo[i] + mv.eoDelta[i]) % 2; }
  s.cp = ncp; s.co = nco; s.ep = nep; s.eo = neo;
}
function applyMoves(s, moves) { for (const m of moves) applyMoveTo(s, m); }
function isSolved(s) {
  for (let i = 0; i < 8; i++) if (s.cp[i] !== i || s.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (s.ep[i] !== i || s.eo[i] !== 0) return false;
  return true;
}

// Inverse state: the state reached by the inverse move sequence. If s is
// reached from solved by moves M, inverseState(s) is reached by M^-1.
// (Kociemba's inverse formulas; verified numerically in test-cube.js:
// applying M to inverseState(s) gives solved.)
function inverseState(s) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  // cp/ep are the inverse permutations; the orientation of the piece at
  // position i in the inverse state is the negated orientation of that same
  // piece in s (indexed via the inverse permutation). Derived from this
  // file's own applyMoveTo convention; verified numerically in test-inverse.js.
  for (let i = 0; i < 8; i++) cp[s.cp[i]] = i;
  for (let i = 0; i < 8; i++) co[i] = (3 - s.co[cp[i]]) % 3;
  for (let i = 0; i < 12; i++) ep[s.ep[i]] = i;
  for (let i = 0; i < 12; i++) eo[i] = s.eo[ep[i]];
  return { cp, co, ep, eo };
}
function stateValid(s) {
  let coSum = 0, eoSum = 0;
  for (let i = 0; i < 8; i++) coSum += s.co[i];
  for (let i = 0; i < 12; i++) eoSum += s.eo[i];
  if (coSum % 3 !== 0 || eoSum % 2 !== 0) return false;
  // parity of corner permutation == parity of edge permutation
  const parity = (arr) => {
    let inv = 0;
    for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) if (arr[i] > arr[j]) inv++;
    return inv % 2;
  };
  return parity(s.cp) === parity(s.ep);
}

// ---------- facelets ----------
// (row, col) of a facelet on face F for a cubie at position p (0-based, Kociemba order)
function faceletRC(face, p) {
  const [x, y, z] = p;
  switch (face) {
    case 'U': return [z + 1, x + 1];       // rows B->F, cols L->R
    case 'D': return [1 - z, x + 1];       // rows F->B, cols L->R
    case 'R': return [1 - y, 1 - z];       // rows U->D, cols F->B
    case 'L': return [1 - y, z + 1];       // rows U->D, cols B->F
    case 'F': return [1 - y, x + 1];       // rows U->D, cols L->R
    case 'B': return [1 - y, 1 - x];       // rows U->D, cols R->L
  }
}
function faceletIndex(face, p) {
  const [r, c] = faceletRC(face, p);
  return FACES.indexOf(face) * 9 + r * 3 + c;
}
// Facelet permutation for a basic (clockwise) move: facelet k moves to perm[k].
// Derived from 3D rotation of the facelet's position and normal.
function faceletPermForFace(face) {
  const R = rotMatrix(FACE_NORMAL[face], -90);
  const axis = face === 'U' || face === 'D' ? 1 : (face === 'R' || face === 'L' ? 0 : 2);
  const sign = FACE_NORMAL[face][axis];
  const perm = new Array(54);
  for (let fi = 0; fi < 6; fi++) {
    const f = FACES[fi];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
      const k = fi * 9 + r * 3 + c;
      // position of this facelet: invert faceletRC
      let p;
      if (f === 'U') p = [c - 1, 1, r - 1];
      else if (f === 'D') p = [c - 1, -1, 1 - r];
      else if (f === 'R') p = [1, 1 - r, 1 - c];
      else if (f === 'L') p = [-1, 1 - r, c - 1];
      else if (f === 'F') p = [c - 1, 1 - r, 1];
      else p = [1 - c, 1 - r, -1];
      if (p[axis] !== sign) { perm[k] = k; continue; } // not in the turning layer
      const p2 = applyRot(R, p);
      const n2 = applyRot(R, FACE_NORMAL[f]);
      const f2 = faceOfNormal(n2);
      perm[k] = faceletIndex(f2, p2);
    }
  }
  return perm;
}
const FACELET_PERM = FACES.map((f) => faceletPermForFace(f));
// apply a basic clockwise face turn to a 54-char facelet array (in place, via copy)
function applyFaceTurnToFacelets(arr, faceIdx) {
  const perm = FACELET_PERM[faceIdx];
  const old = arr.slice();
  for (let k = 0; k < 54; k++) arr[perm[k]] = old[k];
}
function solvedFacelets() {
  const arr = [];
  for (const f of FACES) for (let i = 0; i < 9; i++) arr.push(f);
  return arr;
}
function scrambleToFacelets(moves) {
  const arr = solvedFacelets();
  for (const m of moves) {
    const f = moveFace(m), v = m % 3;
    const times = v === 1 ? 2 : (v === 0 ? 1 : 3);
    for (let t = 0; t < times; t++) applyFaceTurnToFacelets(arr, f);
  }
  return arr.join('');
}

// Parse a 54-letter facelet string (Kociemba order) into a cubie state.
function parseFacelets(str) {
  if (str.length !== 54) throw new Error('facelet string must be 54 chars, got ' + str.length);
  const s = solvedState();
  // corners
  for (let i = 0; i < 8; i++) {
    const faces = cornerFaces(i);
    const cols = faces.map((f) => str[faceletIndex(f, CORNER_POS[i])]);
    const piece = CORNER_POS.findIndex((p, k) => {
      const cf = cornerFaces(k);
      return cf.slice().sort().join('') === cols.slice().sort().join('');
    });
    if (piece < 0) throw new Error('bad corner colours at position ' + i + ': ' + cols);
    s.cp[i] = piece;
    const udIdx = cols.findIndex((c) => c === 'U' || c === 'D');
    const udFace = faces[udIdx];
    s.co[i] = cornerTwist(i, udFace);
  }
  // edges
  for (let i = 0; i < 12; i++) {
    const faces = edgeFaces(i);
    const cols = faces.map((f) => str[faceletIndex(f, EDGE_POS[i])]);
    const piece = EDGE_POS.findIndex((p, k) => {
      const ef = edgeFaces(k);
      return ef.slice().sort().join('') === cols.slice().sort().join('');
    });
    if (piece < 0) throw new Error('bad edge colours at position ' + i + ': ' + cols);
    s.ep[i] = piece;
    const refFace = edgeRefFace(i);
    s.eo[i] = edgeFlip(i, cols, cols[faces.indexOf(refFace)]);
  }
  if (!stateValid(s)) throw new Error('parsed state is not a valid cube state');
  return s;
}

module.exports = {
  FACES, MOVES, MOVE_NAMES, moveName, parseMoveName, moveInverse, moveFace, oppositeFace,
  solvedState, cloneState, applyMoveTo, applyMoves, isSolved, stateValid, inverseState,
  scrambleToFacelets, parseFacelets, cornerTwist, edgeFlip,
  CORNER_POS, EDGE_POS,
};
