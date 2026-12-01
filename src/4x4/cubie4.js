// Fast 56-cubie typed-array state engine for 4x4x4 Rubik's cubes,
// supporting all outer, wide (Rw/Lw/Uw/Dw/Fw/Bw), and inner single-slice
// (2R/2L/2U/2D/2F/2B) moves, O(56) composition/inversion/commutators/conjugation,
// O(56) exact per-orbit order calculation, and indistinguishable-center equivalence.

import {
  COORDS_4,
  FACE_NORMALS_4,
  OUTER_FACES_4,
  cubieKind4,
  isVisibleCubie4,
  parseMove4,
} from './cube4.js';
import {
  CUBE_SYMMETRIES_4,
  PROPER_ROTATIONS_4,
  ROT_INV_4,
  ROT_MUL_4,
} from './symmetry4.js';

export const CUBIE_COUNT_4 = 56;

const FACE_TO_ID_4 = Object.freeze({ U: 0, D: 1, F: 2, B: 3, R: 4, L: 5 });
export const FACE_BY_ID_4 = Object.freeze(['U', 'D', 'F', 'B', 'R', 'L']);

function posKey3(p) {
  return `${p[0]},${p[1]},${p[2]}`;
}

function dot3(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function applyMat3(m, v) {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

function mulMat3(a, b) {
  return [
    [
      a[0][0] * b[0][0] + a[0][1] * b[1][0] + a[0][2] * b[2][0],
      a[0][0] * b[0][1] + a[0][1] * b[1][1] + a[0][2] * b[2][1],
      a[0][0] * b[0][2] + a[0][1] * b[1][2] + a[0][2] * b[2][2],
    ],
    [
      a[1][0] * b[0][0] + a[1][1] * b[1][0] + a[1][2] * b[2][0],
      a[1][0] * b[0][1] + a[1][1] * b[1][1] + a[1][2] * b[2][1],
      a[1][0] * b[0][2] + a[1][1] * b[1][2] + a[1][2] * b[2][2],
    ],
    [
      a[2][0] * b[0][0] + a[2][1] * b[1][0] + a[2][2] * b[2][0],
      a[2][0] * b[0][1] + a[2][1] * b[1][1] + a[2][2] * b[2][1],
      a[2][0] * b[0][2] + a[2][1] * b[1][2] + a[2][2] * b[2][2],
    ],
  ];
}

function transposeMat3(m) {
  return [
    [m[0][0], m[1][0], m[2][0]],
    [m[0][1], m[1][1], m[2][1]],
    [m[0][2], m[1][2], m[2][2]],
  ];
}

function mat3Key(m) {
  return `${m[0][0]},${m[0][1]},${m[0][2]},${m[1][0]},${m[1][1]},${m[1][2]},${m[2][0]},${m[2][1]},${m[2][2]}`;
}

function rotateAroundAxis90(v, axis, quarterTurnsCW) {
  const steps = ((quarterTurnsCW % 4) + 4) % 4;
  let cur = v;
  for (let s = 0; s < steps; s++) {
    const d = dot3(cur, axis);
    const cr = cross3(axis, cur);
    cur = [
      axis[0] * d - cr[0],
      axis[1] * d - cr[1],
      axis[2] * d - cr[2],
    ];
  }
  return cur;
}

/**
 * Human-readable unique slot name for a 4x4x4 visible cubie [x,y,z] in {-3,-1,+1,+3}^3:
 *   - Corners (8):  UFR, UFL, UBR, UBL, DFR, DFL, DBR, DBL
 *   - Wings (24):   2 uppercase outer faces + 1 lowercase side (e.g. UFr, UFl, FRu)
 *   - Centers (24): 1 uppercase outer face + 2 lowercase quadrant chars (e.g. Ufr, Fdl)
 */
export function cubieSlotName4(pos) {
  const [x, y, z] = pos;
  let upper = '';
  let lower = '';

  if (y === 3) upper += 'U';
  else if (y === -3) upper += 'D';
  else lower += y > 0 ? 'u' : 'd';

  if (z === 3) upper += 'F';
  else if (z === -3) upper += 'B';
  else lower += z > 0 ? 'f' : 'b';

  if (x === 3) upper += 'R';
  else if (x === -3) upper += 'L';
  else lower += x > 0 ? 'r' : 'l';

  return upper + lower;
}

export function createSolvedCubies4() {
  const cubies = [];
  for (let xi = 0; xi < 4; xi++) {
    const x = COORDS_4[xi];
    for (let yi = 0; yi < 4; yi++) {
      const y = COORDS_4[yi];
      for (let zi = 0; zi < 4; zi++) {
        const z = COORDS_4[zi];
        if (!isVisibleCubie4(x, y, z)) continue;
        const stickers = {};
        if (y === 3) stickers.U = 'U';
        if (y === -3) stickers.D = 'D';
        if (z === 3) stickers.F = 'F';
        if (z === -3) stickers.B = 'B';
        if (x === 3) stickers.R = 'R';
        if (x === -3) stickers.L = 'L';
        cubies.push({
          home: Object.freeze([x, y, z]),
          kind: cubieKind4(x, y, z),
          name: cubieSlotName4([x, y, z]),
          stickers: Object.freeze(stickers),
        });
      }
    }
  }
  return Object.freeze(cubies);
}

export const SOLVED_CUBIES_4 = createSolvedCubies4();
export const CUBIE_INDEX_BY_KEY_4 = new Map(
  SOLVED_CUBIES_4.map((c, idx) => [posKey3(c.home), idx]),
);

// 0 = corner, 1 = wing, 2 = center
export const CUBIE_KIND_CODE_4 = new Uint8Array(
  SOLVED_CUBIES_4.map((c) => (c.kind === 'corner' ? 0 : c.kind === 'wing' ? 1 : 2)),
);

// Home face ID (0..5) for centers, -1 for corners/wings
export const CENTER_HOME_FACE_4 = new Int8Array(
  SOLVED_CUBIES_4.map((c) => {
    if (c.kind !== 'center') return -1;
    const face = Object.keys(c.stickers)[0];
    return FACE_TO_ID_4[face];
  }),
);

export const CORNER_INDICES_4 = Object.freeze(
  SOLVED_CUBIES_4.map((c, i) => (c.kind === 'corner' ? i : -1)).filter((i) => i >= 0),
);
export const WING_INDICES_4 = Object.freeze(
  SOLVED_CUBIES_4.map((c, i) => (c.kind === 'wing' ? i : -1)).filter((i) => i >= 0),
);
export const CENTER_INDICES_4 = Object.freeze(
  SOLVED_CUBIES_4.map((c, i) => (c.kind === 'center' ? i : -1)).filter((i) => i >= 0),
);

export const CUBIE_CHIRALITY_4 = new Uint8Array(
  SOLVED_CUBIES_4.map((c) => (c.home[0] * c.home[1] * c.home[2] > 0 ? 0 : 1)),
);

const ROT_INDEX_BY_KEY_4 = new Map(
  PROPER_ROTATIONS_4.map((s) => [mat3Key(s.mat), s.id]),
);

// Order of each proper rotation r in 0..23 (1, 2, 3, or 4)
export const ROT_ORDER_4 = (() => {
  const ord = new Uint8Array(24);
  for (let r = 0; r < 24; r++) {
    let cur = r;
    let k = 1;
    while (cur !== 0) {
      cur = ROT_MUL_4[cur * 24 + r];
      k++;
    }
    ord[r] = k;
  }
  return ord;
})();

// Exact standard U/D corner twist mod 3 for (rotIdx in 0..23, destChirality in {0:+, 1:-})
export const COMPACT_CORNER_TWIST_4 = (() => {
  const table = new Uint8Array(24 * 2);
  for (let r = 0; r < 24; r++) {
    const m = PROPER_ROTATIONS_4[r].mat;
    if (m[1][1] !== 0) {
      table[r * 2 + 0] = 0;
      table[r * 2 + 1] = 0;
    } else if (m[0][1] !== 0) {
      table[r * 2 + 0] = 1;
      table[r * 2 + 1] = 2;
    } else {
      table[r * 2 + 0] = 2;
      table[r * 2 + 1] = 1;
    }
  }
  return table;
})();

// Symmetry conjugation tables for all 48 O_h symmetries on the 56 cubies & 24 rotations
const SYM_CUBIE_PERM_4 = new Array(48);
const SYM_ROT_CONJ_4 = new Array(48);
for (let s = 0; s < 48; s++) {
  const sym = CUBE_SYMMETRIES_4[s];
  const m = sym.mat;
  const mT = transposeMat3(m);
  const cPerm = new Uint8Array(CUBIE_COUNT_4);
  for (let i = 0; i < CUBIE_COUNT_4; i++) {
    const np = applyMat3(m, SOLVED_CUBIES_4[i].home);
    cPerm[i] = CUBIE_INDEX_BY_KEY_4.get(posKey3(np));
  }
  const rConj = new Uint8Array(24);
  for (let r = 0; r < 24; r++) {
    const conj = mulMat3(mulMat3(m, PROPER_ROTATIONS_4[r].mat), mT);
    rConj[r] = ROT_INDEX_BY_KEY_4.get(mat3Key(conj));
  }
  SYM_CUBIE_PERM_4[s] = cPerm;
  SYM_ROT_CONJ_4[s] = rConj;
}

const IDENTITY_PERM_4 = new Uint8Array(CUBIE_COUNT_4);
const IDENTITY_ROT_4 = new Uint8Array(CUBIE_COUNT_4);
for (let i = 0; i < CUBIE_COUNT_4; i++) IDENTITY_PERM_4[i] = i;

export const COMPACT_IDENTITY_4 = Object.freeze({
  perm: IDENTITY_PERM_4,
  rot: IDENTITY_ROT_4,
});

function buildMoveCompact4(move) {
  const parsed = parseMove4(move);
  if (!parsed) throw new Error(`Invalid 4x4x4 move: ${move}`);
  const { base, amount } = parsed;

  let face;
  let targetDots;
  if (base.length === 1) {
    face = base;
    targetDots = new Set([3]);
  } else if (base[1] === 'w') {
    face = base[0];
    targetDots = new Set([1, 3]);
  } else {
    // 2R, 2L, 2U, 2D, 2F, 2B -> single inner slice at dot === 1
    face = base[1];
    targetDots = new Set([1]);
  }

  const normal = FACE_NORMALS_4[face];
  const e0 = rotateAroundAxis90([1, 0, 0], normal, amount);
  const e1 = rotateAroundAxis90([0, 1, 0], normal, amount);
  const e2 = rotateAroundAxis90([0, 0, 1], normal, amount);
  const rMat = [
    [e0[0], e1[0], e2[0]],
    [e0[1], e1[1], e2[1]],
    [e0[2], e1[2], e2[2]],
  ];
  const rIdx = ROT_INDEX_BY_KEY_4.get(mat3Key(rMat));

  const perm = new Uint8Array(CUBIE_COUNT_4);
  const rot = new Uint8Array(CUBIE_COUNT_4);
  for (let i = 0; i < CUBIE_COUNT_4; i++) {
    const h = SOLVED_CUBIES_4[i].home;
    if (targetDots.has(dot3(h, normal))) {
      const np = applyMat3(rMat, h);
      perm[i] = CUBIE_INDEX_BY_KEY_4.get(posKey3(np));
      rot[i] = rIdx;
    } else {
      perm[i] = i;
      rot[i] = 0;
    }
  }
  return Object.freeze({ perm, rot });
}

const ALL_MOVE_BASES_4 = OUTER_FACES_4.flatMap((f) => [f, `${f}w`, `2${f}`]);
export const COMPACT_MOVES_4 = Object.freeze(
  Object.fromEntries(
    ALL_MOVE_BASES_4.flatMap((b) => [
      [b, buildMoveCompact4(b)],
      [`${b}2`, buildMoveCompact4(`${b}2`)],
      [`${b}'`, buildMoveCompact4(`${b}'`)],
    ]),
  ),
);

export function composeCompactInto4(a, b, outPerm, outRot) {
  const aP = a.perm;
  const aR = a.rot;
  const bP = b.perm;
  const bR = b.rot;
  for (let i = 0; i < CUBIE_COUNT_4; i++) {
    const p = aP[i];
    outPerm[i] = bP[p];
    outRot[i] = ROT_MUL_4[aR[i] * 24 + bR[p]];
  }
}

export function composeCompact4(a, b) {
  const perm = new Uint8Array(CUBIE_COUNT_4);
  const rot = new Uint8Array(CUBIE_COUNT_4);
  composeCompactInto4(a, b, perm, rot);
  return { perm, rot };
}

export function commutatorCompactInto4(a, b, invA, invB, outPerm, outRot) {
  const aP = a.perm;
  const aR = a.rot;
  const bP = b.perm;
  const bR = b.rot;
  const aiP = invA.perm;
  const aiR = invA.rot;
  const biP = invB.perm;
  const biR = invB.rot;
  for (let i = 0; i < CUBIE_COUNT_4; i++) {
    const p1 = aP[i];
    const r1 = aR[i];
    const p2 = bP[p1];
    const r2 = ROT_MUL_4[r1 * 24 + bR[p1]];
    const p3 = aiP[p2];
    const r3 = ROT_MUL_4[r2 * 24 + aiR[p2]];
    outPerm[i] = biP[p3];
    outRot[i] = ROT_MUL_4[r3 * 24 + biR[p3]];
  }
}

export function isVisuallyIdentityCompact4(state, freeCenterFlags) {
  const perm = state.perm;
  const rot = state.rot;
  for (let i = 0; i < CUBIE_COUNT_4; i++) {
    if (freeCenterFlags && freeCenterFlags[i] === 1) {
      if (CENTER_HOME_FACE_4[i] !== CENTER_HOME_FACE_4[perm[i]]) return false;
    } else if (CUBIE_KIND_CODE_4[i] === 1) {
      if (perm[i] !== i) return false;
    } else {
      if (perm[i] !== i || rot[i] !== 0) return false;
    }
  }
  return true;
}

export function cloneCompact4(state) {
  return { perm: state.perm.slice(), rot: state.rot.slice() };
}

export function invertCompact4(a) {
  const aP = a.perm;
  const aR = a.rot;
  const perm = new Uint8Array(CUBIE_COUNT_4);
  const rot = new Uint8Array(CUBIE_COUNT_4);
  for (let i = 0; i < CUBIE_COUNT_4; i++) {
    const p = aP[i];
    perm[p] = i;
    rot[p] = ROT_INV_4[aR[i]];
  }
  return { perm, rot };
}

const _powBaseP = new Uint8Array(CUBIE_COUNT_4);
const _powBaseR = new Uint8Array(CUBIE_COUNT_4);
const _powTmpP = new Uint8Array(CUBIE_COUNT_4);
const _powTmpR = new Uint8Array(CUBIE_COUNT_4);

export function powerCompactInto4(a, k, outPerm, outRot) {
  if (k <= 0) {
    outPerm.set(IDENTITY_PERM_4);
    outRot.fill(0);
    return;
  }
  if (k === 1) {
    outPerm.set(a.perm);
    outRot.set(a.rot);
    return;
  }
  let hasRes = false;
  let bP = _powBaseP;
  let bR = _powBaseR;
  let tP = _powTmpP;
  let tR = _powTmpR;
  bP.set(a.perm);
  bR.set(a.rot);
  let exp = k;
  while (exp > 0) {
    if (exp & 1) {
      if (!hasRes) {
        outPerm.set(bP);
        outRot.set(bR);
        hasRes = true;
      } else {
        for (let i = 0; i < CUBIE_COUNT_4; i++) {
          const p = outPerm[i];
          tP[i] = bP[p];
          tR[i] = ROT_MUL_4[outRot[i] * 24 + bR[p]];
        }
        outPerm.set(tP);
        outRot.set(tR);
      }
    }
    exp >>= 1;
    if (exp > 0) {
      for (let i = 0; i < CUBIE_COUNT_4; i++) {
        const p = bP[i];
        tP[i] = bP[p];
        tR[i] = ROT_MUL_4[bR[i] * 24 + bR[p]];
      }
      const sp = bP; bP = tP; tP = sp;
      const sr = bR; bR = tR; tR = sr;
    }
  }
}

export function powerCompact4(a, k) {
  if (k <= 0) return COMPACT_IDENTITY_4;
  if (k === 1) return a;
  const perm = new Uint8Array(CUBIE_COUNT_4);
  const rot = new Uint8Array(CUBIE_COUNT_4);
  powerCompactInto4(a, k, perm, rot);
  return { perm, rot };
}

export function commutatorCompact4(a, b, invA = null, invB = null) {
  const aI = invA || invertCompact4(a);
  const bI = invB || invertCompact4(b);
  const aP = a.perm;
  const aR = a.rot;
  const bP = b.perm;
  const bR = b.rot;
  const aiP = aI.perm;
  const aiR = aI.rot;
  const biP = bI.perm;
  const biR = bI.rot;

  const perm = new Uint8Array(CUBIE_COUNT_4);
  const rot = new Uint8Array(CUBIE_COUNT_4);
  for (let i = 0; i < CUBIE_COUNT_4; i++) {
    const p1 = aP[i];
    const r1 = aR[i];
    const p2 = bP[p1];
    const r2 = ROT_MUL_4[r1 * 24 + bR[p1]];
    const p3 = aiP[p2];
    const r3 = ROT_MUL_4[r2 * 24 + aiR[p2]];
    perm[i] = biP[p3];
    rot[i] = ROT_MUL_4[r3 * 24 + biR[p3]];
  }
  return { perm, rot };
}

export function conjugateByCompact4(x, a, invX = null) {
  const xI = invX || invertCompact4(x);
  const xP = x.perm;
  const xR = x.rot;
  const aP = a.perm;
  const aR = a.rot;
  const xiP = xI.perm;
  const xiR = xI.rot;

  const perm = new Uint8Array(CUBIE_COUNT_4);
  const rot = new Uint8Array(CUBIE_COUNT_4);
  for (let i = 0; i < CUBIE_COUNT_4; i++) {
    const p1 = xP[i];
    const r1 = xR[i];
    const p2 = aP[p1];
    const r2 = ROT_MUL_4[r1 * 24 + aR[p1]];
    perm[i] = xiP[p2];
    rot[i] = ROT_MUL_4[r2 * 24 + xiR[p2]];
  }
  return { perm, rot };
}

export function conjugateCompactSym4(a, symOrId) {
  const id = typeof symOrId === 'number' ? symOrId : symOrId.id;
  if (id === 0) return a;
  const sPerm = SYM_CUBIE_PERM_4[id];
  const rConj = SYM_ROT_CONJ_4[id];
  const aP = a.perm;
  const aR = a.rot;
  const perm = new Uint8Array(CUBIE_COUNT_4);
  const rot = new Uint8Array(CUBIE_COUNT_4);
  for (let i = 0; i < CUBIE_COUNT_4; i++) {
    perm[sPerm[i]] = sPerm[aP[i]];
    rot[sPerm[i]] = rConj[aR[i]];
  }
  return { perm, rot };
}

export function getCompactStateAfterMoves4(moves, times = 1) {
  let state = COMPACT_IDENTITY_4;
  for (let t = 0; t < times; t++) {
    for (let i = 0; i < moves.length; i++) {
      const m = COMPACT_MOVES_4[moves[i]];
      if (!m) throw new Error(`Unknown 4x4x4 move: ${moves[i]}`);
      state = state === COMPACT_IDENTITY_4 ? m : composeCompact4(state, m);
    }
  }
  return state;
}

const NORMAL_TO_DIR_4 = new Map(
  Object.entries(FACE_NORMALS_4).map(([d, v]) => [v.join(','), d]),
);

/**
 * Materialize a mutable 56-cubie sticker state `{ cubies }` for 3D rendering.
 */
export function createSolvedFullState4() {
  return {
    cubies: SOLVED_CUBIES_4.map((c) => ({
      home: [c.home[0], c.home[1], c.home[2]],
      pos: [c.home[0], c.home[1], c.home[2]],
      kind: c.kind,
      stickers: { ...c.stickers },
    })),
  };
}

/**
 * Convert any compact 4x4x4 state into a `{ cubies }` sticker state for 3D rendering.
 */
export function compactToFullState4(compact) {
  const perm = compact.perm;
  const rot = compact.rot;
  const cubies = new Array(CUBIE_COUNT_4);
  for (let i = 0; i < CUBIE_COUNT_4; i++) {
    const src = SOLVED_CUBIES_4[i];
    const dst = SOLVED_CUBIES_4[perm[i]];
    const rMat = PROPER_ROTATIONS_4[rot[i]].mat;
    const stickers = {};
    for (const [origDir, faceCode] of Object.entries(src.stickers)) {
      const newN = applyMat3(rMat, FACE_NORMALS_4[origDir]);
      stickers[NORMAL_TO_DIR_4.get(newN.join(','))] = faceCode;
    }
    cubies[i] = {
      home: [src.home[0], src.home[1], src.home[2]],
      pos: [dst.home[0], dst.home[1], dst.home[2]],
      kind: src.kind,
      stickers,
    };
  }
  return { cubies };
}

export function getFullStateAfterMoves4(moves, times = 1) {
  return compactToFullState4(getCompactStateAfterMoves4(moves, times));
}

export function applyMoveToCubies4(cubies, move) {
  const parsed = parseMove4(move);
  if (!parsed) throw new Error(`Invalid 4x4x4 move: ${move}`);
  const { base, amount } = parsed;

  let face;
  let targetDots;
  if (base.length === 1) {
    face = base;
    targetDots = [3];
  } else if (base[1] === 'w') {
    face = base[0];
    targetDots = [1, 3];
  } else {
    face = base[1];
    targetDots = [1];
  }

  const normal = FACE_NORMALS_4[face];
  for (let i = 0; i < cubies.length; i++) {
    const c = cubies[i];
    const d = dot3(c.pos, normal);
    if (d !== targetDots[0] && (targetDots.length < 2 || d !== targetDots[1])) continue;
    c.pos = rotateAroundAxis90(c.pos, normal, amount);
    const nextStickers = {};
    for (const [dir, faceCode] of Object.entries(c.stickers)) {
      const newN = rotateAroundAxis90(FACE_NORMALS_4[dir], normal, amount);
      nextStickers[NORMAL_TO_DIR_4.get(newN.join(','))] = faceCode;
    }
    c.stickers = nextStickers;
  }
}

export function isCubieSolved4(cubie, freeCenterFlags = null, cubieIdx = -1) {
  if (cubie.kind === 'center' && (!freeCenterFlags || (cubieIdx >= 0 && freeCenterFlags[cubieIdx]))) {
    // Visually solved iff its single sticker matches the face it currently sits on
    for (const [dir, faceCode] of Object.entries(cubie.stickers)) {
      if (dir !== faceCode) return false;
    }
    return true;
  }
  if (
    cubie.pos[0] !== cubie.home[0] ||
    cubie.pos[1] !== cubie.home[1] ||
    cubie.pos[2] !== cubie.home[2]
  ) {
    return false;
  }
  for (const [dir, faceCode] of Object.entries(cubie.stickers)) {
    if (dir !== faceCode) return false;
  }
  return true;
}

export function conjugateFullState4(state, sym) {
  if (sym.isIdentity) return state;
  const mat = sym.mat;
  const fMap = sym.faceMap;
  const outCubies = new Array(state.cubies.length);
  for (let i = 0; i < state.cubies.length; i++) {
    const c = state.cubies[i];
    const newHome = applyMat3(mat, c.home);
    const newPos = applyMat3(mat, c.pos);
    const newIdx = CUBIE_INDEX_BY_KEY_4.get(posKey3(newHome));
    const newStickers = {};
    for (const [dir, faceCode] of Object.entries(c.stickers)) {
      newStickers[fMap[dir]] = fMap[faceCode];
    }
    outCubies[newIdx] = {
      home: newHome,
      pos: newPos,
      kind: c.kind,
      stickers: newStickers,
    };
  }
  return { cubies: outCubies };
}

/**
 * Exact 56-cubie state key (distinguishes every individual center & spin).
 */
export function serializeCompact4(state) {
  const perm = state.perm;
  const rot = state.rot;
  let out = '';
  for (let i = 0; i < CUBIE_COUNT_4; i++) {
    // Pack perm (0..55) and rot (0..23) into a single BMP code unit (0..1343)
    out += String.fromCharCode(64 + perm[i] * 24 + rot[i]);
  }
  return out;
}

const _occFaceScratch = new Int8Array(CUBIE_COUNT_4);
const _orderVisitedScratch = new Uint8Array(CUBIE_COUNT_4);
const _powerVisitedScratch = new Uint8Array(CUBIE_COUNT_4);

/**
 * Color-aware 56-cubie state key:
 *  - Corners, wings, and bonded centers are encoded with exact (perm, rot)
 *    (wings have unique orientation per slot, so perm alone determines rot).
 *  - Free unbandaged centers (`freeCenterFlags[i] === 1`) are encoded ONLY by
 *    the face color (0..5) of the center currently occupying each free slot!
 * Two states that differ only by swapping/spinning same-color free centers
 * produce the EXACT same key.
 */
export function serializeVisibleCompact4(state, freeCenterFlags) {
  const perm = state.perm;
  const rot = state.rot;
  const occFace = _occFaceScratch;
  for (let i = 0; i < CENTER_INDICES_4.length; i++) {
    const ci = CENTER_INDICES_4[i];
    occFace[perm[ci]] = CENTER_HOME_FACE_4[ci];
  }

  let out = '';
  for (let i = 0; i < CUBIE_COUNT_4; i++) {
    if (freeCenterFlags && freeCenterFlags[i]) {
      out += String.fromCharCode(48 + occFace[i]);
    } else if (CUBIE_KIND_CODE_4[i] === 1) {
      // Wings cannot flip in place; perm[i] uniquely determines rot[i]
      out += String.fromCharCode(64 + perm[i]);
    } else {
      out += String.fromCharCode(64 + perm[i] * 24 + rot[i]);
    }
  }
  return out;
}

function gcd(a, b) {
  let x = a;
  let y = b;
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

function lcm(a, b) {
  if (a === 0 || b === 0) return 0;
  return (a / gcd(a, b)) * b;
}

/**
 * Exact O(56) group order of a compact 4x4x4 state.
 * When `freeCenterFlags` is provided, computes the exact **visible** order
 * (ignoring swaps/spins among same-color free centers).
 */
export function computeCompactOrder4(state, freeCenterFlags = null) {
  const perm = state.perm;
  const rot = state.rot;
  const visited = _orderVisitedScratch;
  visited.fill(0);
  let totalOrder = 1;

  for (let i = 0; i < CUBIE_COUNT_4; i++) {
    if (visited[i]) continue;
    const isFreeCenter = freeCenterFlags ? freeCenterFlags[i] === 1 : false;

    const cycle = [];
    let cur = i;
    let netRot = 0;
    while (!visited[cur]) {
      visited[cur] = 1;
      cycle.push(cur);
      netRot = ROT_MUL_4[netRot * 24 + rot[cur]];
      cur = perm[cur];
    }

    const len = cycle.length;
    if (isFreeCenter) {
      // For a cycle of free centers, its visible order is the minimal period p | len
      // of the home-face sequence along the cycle!
      let period = len;
      for (let d = 1; d < len; d++) {
        if (len % d !== 0) continue;
        let ok = true;
        for (let k = 0; k < len; k++) {
          if (CENTER_HOME_FACE_4[cycle[k]] !== CENTER_HOME_FACE_4[cycle[(k + d) % len]]) {
            ok = false;
            break;
          }
        }
        if (ok) {
          period = d;
          break;
        }
      }
      totalOrder = lcm(totalOrder, period);
    } else if (CUBIE_KIND_CODE_4[i] === 1) {
      // Wings cannot flip in place: orientation order is always 1 once back home
      totalOrder = lcm(totalOrder, len);
    } else if (CUBIE_KIND_CODE_4[i] === 2) {
      // Bonded center (inside a block): full rotation matters
      totalOrder = lcm(totalOrder, len * ROT_ORDER_4[netRot]);
    } else {
      // Corner: full rotation order (1 or 3)
      totalOrder = lcm(totalOrder, len * ROT_ORDER_4[netRot]);
    }
  }
  return totalOrder;
}

/**
 * Compute per-group visible orders (blocks, corners, wings, centers) in O(56)
 * and return small canceling exponents k in [2..maxPower] that collapse at least
 * one piece group while remaining non-identity overall.
 */
export function computeCancelingPowers4(state, decomp, maxPower = 48, { onlyReducing = false } = {}) {
  const perm = state.perm;
  const rot = state.rot;
  const freeCenterFlags = decomp.freeCenterFlags;
  const pieceByCubieIdx = decomp.pieceByCubieIdx;
  const visited = _powerVisitedScratch;
  visited.fill(0);
  const groupOrder = new Map();
  let totalOrder = 1;

  for (let i = 0; i < CUBIE_COUNT_4; i++) {
    if (visited[i]) continue;
    const isFreeCenter = freeCenterFlags[i] === 1;
    const p = pieceByCubieIdx[i];
    const gk = p ? p.groupKey : null;

    const cycle = [];
    let cur = i;
    let netRot = 0;
    while (!visited[cur]) {
      visited[cur] = 1;
      cycle.push(cur);
      netRot = ROT_MUL_4[netRot * 24 + rot[cur]];
      cur = perm[cur];
    }

    const len = cycle.length;
    let cycOrd;
    if (isFreeCenter) {
      cycOrd = len;
      for (let d = 1; d < len; d++) {
        if (len % d !== 0) continue;
        let ok = true;
        for (let k = 0; k < len; k++) {
          if (CENTER_HOME_FACE_4[cycle[k]] !== CENTER_HOME_FACE_4[cycle[(k + d) % len]]) {
            ok = false;
            break;
          }
        }
        if (ok) {
          cycOrd = d;
          break;
        }
      }
    } else if (CUBIE_KIND_CODE_4[i] === 1) {
      cycOrd = len;
    } else {
      cycOrd = len * ROT_ORDER_4[netRot];
    }

    if (cycOrd > 1) {
      totalOrder = lcm(totalOrder, cycOrd);
      if (gk) {
        groupOrder.set(gk, lcm(groupOrder.get(gk) || 1, cycOrd));
      }
    }
  }

  if (totalOrder <= 1) return [];

  const expSet = new Set();
  const groupOrds = Array.from(groupOrder.values()).filter((o) => o > 1);

  // 1. Any individual group order (cancels that entire group!)
  for (let i = 0; i < groupOrds.length; i++) {
    const o = groupOrds[i];
    if (o >= 2 && o <= maxPower && o < totalOrder && totalOrder % o === 0) {
      expSet.add(o);
    }
  }
  // 2. Pairwise LCMs of group orders (cancels two groups simultaneously!)
  for (let i = 0; i < groupOrds.length; i++) {
    for (let j = i + 1; j < groupOrds.length; j++) {
      const o = lcm(groupOrds[i], groupOrds[j]);
      if (o >= 2 && o <= maxPower && o < totalOrder && totalOrder % o === 0) {
        expSet.add(o);
      }
    }
  }
  // 3. Proper divisors of totalOrder (only when not strictly reducing messy >10-piece states)
  if (!onlyReducing) {
    const cap = Math.min(maxPower, totalOrder - 1);
    for (let d = 2; d <= cap; d++) {
      if (totalOrder % d === 0) expSet.add(d);
    }
  }

  return Array.from(expSet).sort((a, b) => a - b);
}
