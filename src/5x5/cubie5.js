// Fast 98-cubie typed-array state engine for 5x5x5 Rubik's cubes:
//   - Supports all 63 physical moves: 6 outer, 6 wide (Rw..Bw), 6 inner single slices
//     (2R..2B), and 3 middle slices (M, E, S) in fixed-center frame.
//   - O(98) zero-allocation composition, powers, commutators, inversion, conjugation.
//   - Dual indistinguishable-center equivalence for both free x-centers (24) and
//     free +-centers (24) modulo (S_4)^6 x (S_4)^6.

import {
  ALL_BASE_MOVES_5,
  COORDS_5,
  FACE_NORMALS_5,
  cubieKind5,
  isVisibleCubie5,
  parseMove5,
} from './cube5.js';
import {
  CUBE_SYMMETRIES_5,
  PROPER_ROTATIONS_5,
  ROT_INV_5,
  ROT_MUL_5,
} from './symmetry5.js';

export const CUBIE_COUNT_5 = 98;

const FACE_TO_ID_5 = Object.freeze({ U: 0, D: 1, F: 2, B: 3, R: 4, L: 5 });
export const FACE_BY_ID_5 = Object.freeze(['U', 'D', 'F', 'B', 'R', 'L']);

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
 * Unique human-readable slot name for every visible 5x5x5 cubie [x,y,z] in {-2,-1,0,1,2}^3:
 *   - Corners (8):       UFR, UFL, ..., DBL  (3 uppercase)
 *   - Midges (12):       UF, UB, ..., BL     (2 uppercase)
 *   - Wings (24):        UFr, UFl, FRu, ...  (2 uppercase + 1 lowercase)
 *   - Fixed centers (6): U, D, F, B, R, L    (1 uppercase)
 *   - X-centers (24):    Ufr, Ufl, Dbl, ...  (1 uppercase + 2 lowercase)
 *   - +-centers (24):    Uf, Ub, Ur, Ul, ... (1 uppercase + 1 lowercase)
 */
export function cubieSlotName5(pos) {
  const [x, y, z] = pos;
  let upper = '';
  let lower = '';

  if (y === 2) upper += 'U';
  else if (y === -2) upper += 'D';
  else if (y !== 0) lower += y > 0 ? 'u' : 'd';

  if (z === 2) upper += 'F';
  else if (z === -2) upper += 'B';
  else if (z !== 0) lower += z > 0 ? 'f' : 'b';

  if (x === 2) upper += 'R';
  else if (x === -2) upper += 'L';
  else if (x !== 0) lower += x > 0 ? 'r' : 'l';

  return upper + lower;
}

// --- Static 98-Cubie Indexing & Metadata ---
// Kind codes: 0=corner, 1=midge, 2=wing, 3=fcenter, 4=xcenter, 5=tcenter

const KIND_TO_CODE_5 = Object.freeze({
  corner: 0,
  midge: 1,
  wing: 2,
  fcenter: 3,
  xcenter: 4,
  tcenter: 5,
});

function buildSolvedCubies5() {
  const list = [];
  for (const x of COORDS_5) {
    for (const y of COORDS_5) {
      for (const z of COORDS_5) {
        if (!isVisibleCubie5(x, y, z)) continue;
        const kind = cubieKind5(x, y, z);
        const stickers = {};
        if (y === 2) stickers.U = 'U';
        if (y === -2) stickers.D = 'D';
        if (z === 2) stickers.F = 'F';
        if (z === -2) stickers.B = 'B';
        if (x === 2) stickers.R = 'R';
        if (x === -2) stickers.L = 'L';
        list.push({
          home: [x, y, z],
          kind,
          kindCode: KIND_TO_CODE_5[kind],
          name: cubieSlotName5([x, y, z]),
          stickers,
        });
      }
    }
  }
  // Order cleanly: corners (0..7), midges (8..19), wings (20..43), fcenters (44..49),
  // xcenters (50..73), tcenters (74..97)
  list.sort((a, b) => a.kindCode - b.kindCode || a.name.localeCompare(b.name));
  return Object.freeze(list.map((c, idx) => Object.freeze({ ...c, idx })));
}

export const SOLVED_CUBIES_5 = buildSolvedCubies5();
export const CUBIE_INDEX_BY_KEY_5 = new Map(
  SOLVED_CUBIES_5.map((c) => [posKey3(c.home), c.idx]),
);
export const CUBIE_KIND_CODE_5 = Uint8Array.from(SOLVED_CUBIES_5.map((c) => c.kindCode));

// Corner chirality (for exact CW/CCW corner twist lookup)
export const CUBIE_CHIRALITY_5 = Uint8Array.from(
  SOLVED_CUBIES_5.map((c) => (c.home[0] * c.home[1] * c.home[2] > 0 ? 1 : 0)),
);

// Home face ID (0..5) for every center cubie (fcenter, xcenter, tcenter); 255 for corners/midges/wings
export const CENTER_HOME_FACE_5 = Uint8Array.from(
  SOLVED_CUBIES_5.map((c) => {
    if (c.kindCode < 3) return 255;
    const dirs = Object.keys(c.stickers);
    return FACE_TO_ID_5[dirs[0]];
  }),
);

// Rotation lookup by 3x3 matrix key
const ROT_BY_MAT_KEY_5 = new Map(PROPER_ROTATIONS_5.map((r, i) => [mat3Key(r.mat), i]));

// Symmetry conjugation tables for compact states:
//   For sym s in 0..47:
//     SYM_CUBIE_MAP_5[s * 98 + i] = destination cubie index of home cubie i under sym s
//     SYM_CUBIE_INV_5[s * 98 + i] = inverse cubie index
//     SYM_ROT_CONJ_5[s * 24 + r]  = rot index of (M_s * R_r * M_s^T)
const SYM_CUBIE_MAP_5 = new Uint8Array(48 * CUBIE_COUNT_5);
const SYM_CUBIE_INV_5 = new Uint8Array(48 * CUBIE_COUNT_5);
const SYM_ROT_CONJ_5 = new Uint8Array(48 * 24);

for (let s = 0; s < 48; s++) {
  const m = CUBE_SYMMETRIES_5[s].mat;
  const mt = transposeMat3(m);
  for (let i = 0; i < CUBIE_COUNT_5; i++) {
    const np = applyMat3(m, SOLVED_CUBIES_5[i].home);
    const dst = CUBIE_INDEX_BY_KEY_5.get(posKey3(np));
    SYM_CUBIE_MAP_5[s * CUBIE_COUNT_5 + i] = dst;
    SYM_CUBIE_INV_5[s * CUBIE_COUNT_5 + dst] = i;
  }
  for (let r = 0; r < 24; r++) {
    const conj = mulMat3(mulMat3(m, PROPER_ROTATIONS_5[r].mat), mt);
    SYM_ROT_CONJ_5[s * 24 + r] = ROT_BY_MAT_KEY_5.get(mat3Key(conj));
  }
}

// Corner twist table: COMPACT_CORNER_TWIST_5[rot * 2 + chirality] -> 0 (solved), 1 (CW), 2 (CCW)
// Exact standard U/D sticker twist mod 3 for all 8 corners and all 24 proper rotations.
// Note: CUBIE_CHIRALITY_5 is 1 for x*y*z > 0 (e.g. UFR) and 0 for x*y*z < 0 (e.g. UFL).
export const COMPACT_CORNER_TWIST_5 = new Uint8Array(24 * 2);
{
  for (let r = 0; r < 24; r++) {
    const m = PROPER_ROTATIONS_5[r].mat;
    // Column 1 of m is the image of the Y (U/D) unit vector
    if (m[1][1] !== 0) {
      COMPACT_CORNER_TWIST_5[r * 2 + 0] = 0;
      COMPACT_CORNER_TWIST_5[r * 2 + 1] = 0;
    } else if (m[0][1] !== 0) {
      // Y -> X: CW (1) at chirality +1 (ch=1, e.g. UFR), CCW (2) at chirality -1 (ch=0, e.g. UFL)
      COMPACT_CORNER_TWIST_5[r * 2 + 1] = 1;
      COMPACT_CORNER_TWIST_5[r * 2 + 0] = 2;
    } else {
      // Y -> Z: CCW (2) at chirality +1 (ch=1), CW (1) at chirality -1 (ch=0)
      COMPACT_CORNER_TWIST_5[r * 2 + 1] = 2;
      COMPACT_CORNER_TWIST_5[r * 2 + 0] = 1;
    }
  }
}

// --- Precompiled Single-Move Compact States (All 63 Physical Moves) ---

function makeIdentityCompact5() {
  const perm = new Uint8Array(CUBIE_COUNT_5);
  const rot = new Uint8Array(CUBIE_COUNT_5);
  for (let i = 0; i < CUBIE_COUNT_5; i++) perm[i] = i;
  return { perm, rot };
}

export const COMPACT_IDENTITY_5 = Object.freeze(makeIdentityCompact5());

function rotIndexForAxisQuarterTurns5(axis, quarterTurnsCW) {
  const e0 = rotateAroundAxis90([1, 0, 0], axis, quarterTurnsCW);
  const e1 = rotateAroundAxis90([0, 1, 0], axis, quarterTurnsCW);
  const e2 = rotateAroundAxis90([0, 0, 1], axis, quarterTurnsCW);
  const m = [
    [e0[0], e1[0], e2[0]],
    [e0[1], e1[1], e2[1]],
    [e0[2], e1[2], e2[2]],
  ];
  return ROT_BY_MAT_KEY_5.get(mat3Key(m));
}

const SLICE_NORMALS_5 = Object.freeze({
  M: FACE_NORMALS_5.L,
  E: FACE_NORMALS_5.D,
  S: FACE_NORMALS_5.F,
});

function buildMoveCompact5(base, quarterTurnsCW) {
  const perm = new Uint8Array(CUBIE_COUNT_5);
  const rot = new Uint8Array(CUBIE_COUNT_5);
  for (let i = 0; i < CUBIE_COUNT_5; i++) perm[i] = i;

  let axis, minD, maxD;
  if (SLICE_NORMALS_5[base]) {
    axis = SLICE_NORMALS_5[base];
    minD = 0;
    maxD = 0;
  } else if (base.length === 1) {
    axis = FACE_NORMALS_5[base];
    minD = 2;
    maxD = 2;
  } else if (base[1] === 'w') {
    axis = FACE_NORMALS_5[base[0]];
    minD = 1;
    maxD = 2;
  } else {
    axis = FACE_NORMALS_5[base[1]];
    minD = 1;
    maxD = 1;
  }

  const rIdx = rotIndexForAxisQuarterTurns5(axis, quarterTurnsCW);
  for (let i = 0; i < CUBIE_COUNT_5; i++) {
    const pos = SOLVED_CUBIES_5[i].home;
    const d = dot3(pos, axis);
    if (d < minD || d > maxD) continue;
    const np = rotateAroundAxis90(pos, axis, quarterTurnsCW);
    const dst = CUBIE_INDEX_BY_KEY_5.get(posKey3(np));
    perm[i] = dst;
    rot[i] = rIdx;
  }
  return { perm, rot };
}

export function cloneCompact5(state) {
  return {
    perm: state.perm.slice(),
    rot: state.rot.slice(),
  };
}

export function composeCompactInto5(a, b, out) {
  const ap = a.perm;
  const ar = a.rot;
  const bp = b.perm;
  const br = b.rot;
  const op = out.perm;
  const or = out.rot;
  for (let i = 0; i < CUBIE_COUNT_5; i++) {
    const mid = ap[i];
    op[i] = bp[mid];
    or[i] = ROT_MUL_5[br[mid] * 24 + ar[i]];
  }
  return out;
}

export function composeCompact5(a, b) {
  return composeCompactInto5(a, b, {
    perm: new Uint8Array(CUBIE_COUNT_5),
    rot: new Uint8Array(CUBIE_COUNT_5),
  });
}

export function invertCompactInto5(state, out) {
  const p = state.perm;
  const r = state.rot;
  const op = out.perm;
  const or = out.rot;
  for (let i = 0; i < CUBIE_COUNT_5; i++) {
    const dst = p[i];
    op[dst] = i;
    or[dst] = ROT_INV_5[r[i]];
  }
  return out;
}

export function invertCompact5(state) {
  return invertCompactInto5(state, {
    perm: new Uint8Array(CUBIE_COUNT_5),
    rot: new Uint8Array(CUBIE_COUNT_5),
  });
}

const _commInvA5 = { perm: new Uint8Array(CUBIE_COUNT_5), rot: new Uint8Array(CUBIE_COUNT_5) };
const _commInvB5 = { perm: new Uint8Array(CUBIE_COUNT_5), rot: new Uint8Array(CUBIE_COUNT_5) };
const _commTmp15 = { perm: new Uint8Array(CUBIE_COUNT_5), rot: new Uint8Array(CUBIE_COUNT_5) };
const _commTmp25 = { perm: new Uint8Array(CUBIE_COUNT_5), rot: new Uint8Array(CUBIE_COUNT_5) };

/**
 * Compute commutator [a, b] = a b a^-1 b^-1 into `out` with zero heap allocations.
 */
export function commutatorCompactInto5(a, b, out) {
  invertCompactInto5(a, _commInvA5);
  invertCompactInto5(b, _commInvB5);
  composeCompactInto5(a, b, _commTmp15);
  composeCompactInto5(_commTmp15, _commInvA5, _commTmp25);
  return composeCompactInto5(_commTmp25, _commInvB5, out);
}

export function commutatorCompact5(a, b) {
  return commutatorCompactInto5(a, b, {
    perm: new Uint8Array(CUBIE_COUNT_5),
    rot: new Uint8Array(CUBIE_COUNT_5),
  });
}

const _conjInvS5 = { perm: new Uint8Array(CUBIE_COUNT_5), rot: new Uint8Array(CUBIE_COUNT_5) };
const _conjTmp5 = { perm: new Uint8Array(CUBIE_COUNT_5), rot: new Uint8Array(CUBIE_COUNT_5) };

export function conjugateByCompactInto5(setup, core, out) {
  invertCompactInto5(setup, _conjInvS5);
  composeCompactInto5(setup, core, _conjTmp5);
  return composeCompactInto5(_conjTmp5, _conjInvS5, out);
}

export function conjugateByCompact5(setup, core) {
  return conjugateByCompactInto5(setup, core, {
    perm: new Uint8Array(CUBIE_COUNT_5),
    rot: new Uint8Array(CUBIE_COUNT_5),
  });
}

const _powBase5 = { perm: new Uint8Array(CUBIE_COUNT_5), rot: new Uint8Array(CUBIE_COUNT_5) };
const _powTmp5 = { perm: new Uint8Array(CUBIE_COUNT_5), rot: new Uint8Array(CUBIE_COUNT_5) };

export function powerCompactInto5(state, k, out) {
  const op = out.perm;
  const or = out.rot;
  for (let i = 0; i < CUBIE_COUNT_5; i++) {
    op[i] = i;
    or[i] = 0;
  }
  if (k === 0) return out;
  let exp = k;
  if (exp < 0) {
    invertCompactInto5(state, _powBase5);
    exp = -exp;
  } else {
    _powBase5.perm.set(state.perm);
    _powBase5.rot.set(state.rot);
  }
  while (exp > 0) {
    if (exp & 1) {
      composeCompactInto5(out, _powBase5, _powTmp5);
      out.perm.set(_powTmp5.perm);
      out.rot.set(_powTmp5.rot);
    }
    exp >>= 1;
    if (exp > 0) {
      composeCompactInto5(_powBase5, _powBase5, _powTmp5);
      _powBase5.perm.set(_powTmp5.perm);
      _powBase5.rot.set(_powTmp5.rot);
    }
  }
  return out;
}

export function powerCompact5(state, k) {
  return powerCompactInto5(state, k, {
    perm: new Uint8Array(CUBIE_COUNT_5),
    rot: new Uint8Array(CUBIE_COUNT_5),
  });
}

export function conjugateCompactSym5(state, sym) {
  if (sym.isIdentity) return state;
  const baseC = sym.id * CUBIE_COUNT_5;
  const baseR = sym.id * 24;
  const sp = state.perm;
  const sr = state.rot;
  const outP = new Uint8Array(CUBIE_COUNT_5);
  const outR = new Uint8Array(CUBIE_COUNT_5);
  for (let i = 0; i < CUBIE_COUNT_5; i++) {
    const orig = SYM_CUBIE_INV_5[baseC + i];
    outP[i] = SYM_CUBIE_MAP_5[baseC + sp[orig]];
    outR[i] = SYM_ROT_CONJ_5[baseR + sr[orig]];
  }
  return { perm: outP, rot: outR };
}

// Precompile all 63 single-move compact states
export const COMPACT_MOVES_5 = {};
for (const base of ALL_BASE_MOVES_5) {
  const m1 = buildMoveCompact5(base, 1);
  const m2 = buildMoveCompact5(base, 2);
  const m3 = buildMoveCompact5(base, 3);
  COMPACT_MOVES_5[base] = m1;
  COMPACT_MOVES_5[`${base}2`] = m2;
  COMPACT_MOVES_5[`${base}'`] = m3;
}

export function getCompactStateAfterMoves5(moves, repeat = 1) {
  const cur = makeIdentityCompact5();
  const tmp = { perm: new Uint8Array(CUBIE_COUNT_5), rot: new Uint8Array(CUBIE_COUNT_5) };
  for (let i = 0; i < moves.length; i++) {
    const m = COMPACT_MOVES_5[moves[i]];
    if (!m) throw new Error(`Invalid 5x5x5 move: ${moves[i]}`);
    composeCompactInto5(cur, m, tmp);
    cur.perm.set(tmp.perm);
    cur.rot.set(tmp.rot);
  }
  if (repeat !== 1) {
    return powerCompact5(cur, repeat);
  }
  return cur;
}

// --- Indistinguishable Center Equivalence (Both Free X-Centers AND Free +-Centers!) ---

const _visBuf5 = new Uint16Array(CUBIE_COUNT_5);

/**
 * Zero-allocation check whether a compact 5x5x5 state is visually identity:
 *   - Every fixed center (fcenter) is ignored (center twist is visually invisible unless tracked)
 *   - Every non-free-center cubie (corners, midges, wings, bandaged blocks) must be solved
 *     in position AND orientation (perm[i] === i && rot[i] === 0)
 *   - Every free x-center and free +-center must land on a slot of its own home face color!
 */
export function isVisuallyIdentityCompact5(state, freeCenterFlags) {
  const p = state.perm;
  const r = state.rot;
  for (let i = 0; i < CUBIE_COUNT_5; i++) {
    const kc = CUBIE_KIND_CODE_5[i];
    if (kc === 3 && !(freeCenterFlags && freeCenterFlags[i] === 2)) {
      // Unbonded or monochrome-center fixed face center: only its spin changes (invisible!)
      if (p[i] !== i) return false;
      continue;
    }
    if (freeCenterFlags && freeCenterFlags[i] === 1) {
      if (CENTER_HOME_FACE_5[p[i]] !== CENTER_HOME_FACE_5[i]) return false;
    } else if (p[i] !== i || r[i] !== 0) {
      return false;
    }
  }
  return true;
}

/**
 * Exact canonical serialization of a compact 5x5x5 state modulo indistinguishable
 * free x-centers AND free +-centers (and unbonded fixed center twists).
 */
export function serializeVisibleCompact5(state, freeCenterFlags) {
  const p = state.perm;
  const r = state.rot;
  // For free x-centers / free +-centers, record for each destination slot what color landed there!
  // For all other cubies, record (perm[i] << 5) | rot[i].
  _visBuf5.fill(0);
  for (let i = 0; i < CUBIE_COUNT_5; i++) {
    const kc = CUBIE_KIND_CODE_5[i];
    if (kc === 3 && !(freeCenterFlags && freeCenterFlags[i] === 2)) {
      // Unbonded fixed face center: ignore in-place twist (encode only position)
      _visBuf5[i] = p[i] << 5;
      continue;
    }
    if (freeCenterFlags && freeCenterFlags[i] === 1) {
      // Free x-center or free +-center: destination slot gets source's home face color!
      _visBuf5[p[i]] = 0x8000 | CENTER_HOME_FACE_5[i];
    } else {
      _visBuf5[i] = (p[i] << 5) | r[i];
    }
  }
  let s = '';
  for (let i = 0; i < CUBIE_COUNT_5; i++) {
    s += String.fromCharCode(33 + (_visBuf5[i] & 0x7fff));
  }
  return s;
}

export function serializeCompact5(state) {
  const p = state.perm;
  const r = state.rot;
  let s = '';
  for (let i = 0; i < CUBIE_COUNT_5; i++) {
    s += String.fromCharCode(33 + ((p[i] << 5) | r[i]));
  }
  return s;
}

// --- Exact Per-Orbit Canceling Power Extraction ---

function gcd(a, b) {
  while (b !== 0) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a;
}

function lcm(a, b) {
  return a === 0 || b === 0 ? 0 : (a / gcd(a, b)) * b;
}

const _ordVis5 = new Uint8Array(CUBIE_COUNT_5);

/**
 * Compute the exact visible order of a compact 5x5x5 state and distinct
 * sub-orbit canceling powers k (1 < k < order) that isolate specific piece orbits
 * (corners, midges, wings, x-centers, +-centers, or blocks).
 */
export function computeCancelingPowers5(state, freeCenterFlags, { maxPower = 30, onlyReducing = false } = {}) {
  const p = state.perm;
  const r = state.rot;
  const vis = _ordVis5;
  vis.fill(0);

  // Track orbit LCMs per cubie kind (0=corner, 1=midge, 2=wing, 4=xcenter, 5=tcenter)
  // plus per cycle order for fine-grained cancellation!
  const kindOrder = [1, 1, 1, 1, 1, 1];
  const cycleOrders = new Set();
  let totalOrder = 1;

  for (let i = 0; i < CUBIE_COUNT_5; i++) {
    if (vis[i]) continue;
    const kc = CUBIE_KIND_CODE_5[i];
    if (kc === 3 && !(freeCenterFlags && freeCenterFlags[i] === 2)) {
      vis[i] = 1;
      continue;
    }

    const chain = [];
    let cur = i;
    while (!vis[cur]) {
      vis[cur] = 1;
      chain.push(cur);
      cur = p[cur];
    }

    let cOrd;
    if (freeCenterFlags && freeCenterFlags[i] === 1) {
      // Exact visible period of a monochromatic-equivalent center cycle = smallest period d | len
      // where colors repeat every d steps!
      const len = chain.length;
      if (len === 1) continue;
      let period = len;
      for (let d = 1; d < len; d++) {
        if (len % d !== 0) continue;
        let ok = true;
        for (let k = 0; k < len; k++) {
          if (CENTER_HOME_FACE_5[chain[k]] !== CENTER_HOME_FACE_5[chain[(k + d) % len]]) {
            ok = false;
            break;
          }
        }
        if (ok) {
          period = d;
          break;
        }
      }
      if (period === 1) continue; // pure same-color center swap!
      cOrd = period;
    } else {
      const len = chain.length;
      // Compute total rotation around the cycle
      let rotAcc = 0;
      for (let k = 0; k < len; k++) {
        rotAcc = ROT_MUL_5[r[chain[k]] * 24 + rotAcc];
      }
      let rotOrd = 1;
      let curR = rotAcc;
      while (curR !== 0 && rotOrd < 12) {
        curR = ROT_MUL_5[rotAcc * 24 + curR];
        rotOrd++;
      }
      cOrd = len * rotOrd;
      if (cOrd === 1) continue;
    }

    kindOrder[kc] = lcm(kindOrder[kc], cOrd);
    totalOrder = lcm(totalOrder, cOrd);
    if (cOrd > 1 && cOrd <= maxPower) cycleOrders.add(cOrd);
  }

  if (totalOrder <= 1) return { order: 1, powers: [] };

  const powerSet = new Set();
  const tryAdd = (k) => {
    if (k > 1 && k <= maxPower && k < totalOrder && totalOrder % k !== totalOrder) {
      // Keep only powers that actually cancel at least one orbit (k % cOrd === 0 for some cOrd, or totalOrder/k is small)
      if (!onlyReducing || k < totalOrder) powerSet.add(k);
    }
  };

  for (const ord of cycleOrders) tryAdd(ord);
  for (let kc = 0; kc < 6; kc++) {
    if (kindOrder[kc] > 1) tryAdd(kindOrder[kc]);
  }
  // Also pairwise LCMs of active kinds (e.g. cancel corners + midges to isolate wings!)
  const activeKindOrds = kindOrder.filter((o) => o > 1);
  for (let a = 0; a < activeKindOrds.length; a++) {
    for (let b = a + 1; b < activeKindOrds.length; b++) {
      const L = lcm(activeKindOrds[a], activeKindOrds[b]);
      if (L > 1 && L <= maxPower && L < totalOrder) tryAdd(L);
    }
  }
  // And for small totalOrder (<= 24), add all proper divisors so corner twists / edge flips pop right out!
  if (totalOrder <= maxPower * 2) {
    for (let d = 2; d <= Math.min(maxPower, totalOrder >> 1); d++) {
      if (totalOrder % d === 0) {
        if (!onlyReducing || cycleOrders.has(d) || activeKindOrds.some((o) => d % o === 0)) {
          powerSet.add(d);
        }
      }
    }
  }

  const powers = Array.from(powerSet)
    .filter((k) => k > 1 && k <= maxPower && k < totalOrder)
    .sort((a, b) => a - b);

  return { order: totalOrder, powers };
}

// --- Full 98-Cubie 3D Simulation Helpers (for 3D Canvas Renderer & Step Player) ---

const DIR_BY_NORMAL_5 = new Map([
  ['0,1,0', 'U'], ['0,-1,0', 'D'],
  ['0,0,1', 'F'], ['0,0,-1', 'B'],
  ['1,0,0', 'R'], ['-1,0,0', 'L'],
]);

export function createSolvedFullState5() {
  const cubies = SOLVED_CUBIES_5.map((c) => ({
    home: [c.home[0], c.home[1], c.home[2]],
    pos: [c.home[0], c.home[1], c.home[2]],
    kind: c.kind,
    stickers: { ...c.stickers },
  }));
  return { cubies };
}

export function isCubieSolved5(cubie) {
  if (
    cubie.pos[0] !== cubie.home[0] ||
    cubie.pos[1] !== cubie.home[1] ||
    cubie.pos[2] !== cubie.home[2]
  ) {
    return false;
  }
  for (const [dir, code] of Object.entries(cubie.stickers)) {
    if (code !== dir) return false;
  }
  return true;
}

export function applyMoveToCubies5(cubies, move) {
  const parsed = parseMove5(move);
  if (!parsed) throw new Error(`Invalid 5x5x5 move: ${move}`);
  const { base, amount } = parsed;

  let axis, minD, maxD;
  if (SLICE_NORMALS_5[base]) {
    axis = SLICE_NORMALS_5[base];
    minD = 0;
    maxD = 0;
  } else if (base.length === 1) {
    axis = FACE_NORMALS_5[base];
    minD = 2;
    maxD = 2;
  } else if (base[1] === 'w') {
    axis = FACE_NORMALS_5[base[0]];
    minD = 1;
    maxD = 2;
  } else {
    axis = FACE_NORMALS_5[base[1]];
    minD = 1;
    maxD = 1;
  }

  for (let i = 0; i < cubies.length; i++) {
    const c = cubies[i];
    const d = dot3(c.pos, axis);
    if (d < minD || d > maxD) continue;
    c.pos = rotateAroundAxis90(c.pos, axis, amount);
    const nextStickers = {};
    for (const [dir, code] of Object.entries(c.stickers)) {
      const nv = rotateAroundAxis90(FACE_NORMALS_5[dir], axis, amount);
      const newDir = DIR_BY_NORMAL_5.get(`${nv[0]},${nv[1]},${nv[2]}`);
      nextStickers[newDir] = code;
    }
    c.stickers = nextStickers;
  }
}

export function getFullStateAfterMoves5(moves, repeat = 1) {
  const state = createSolvedFullState5();
  const list = Array.isArray(moves) ? moves : [];
  for (let r = 0; r < repeat; r++) {
    for (let i = 0; i < list.length; i++) {
      applyMoveToCubies5(state.cubies, list[i]);
    }
  }
  return state;
}

export function conjugateFullState5(state, sym) {
  if (sym.isIdentity) {
    return {
      cubies: state.cubies.map((c) => ({
        home: c.home.slice(),
        pos: c.pos.slice(),
        kind: c.kind,
        stickers: { ...c.stickers },
      })),
    };
  }
  const m = sym.mat;
  const fm = sym.faceMap;
  const cubies = state.cubies.map((c) => {
    const nextStickers = {};
    for (const [dir, code] of Object.entries(c.stickers)) {
      nextStickers[fm[dir]] = fm[code];
    }
    return {
      home: applyMat3(m, c.home),
      pos: applyMat3(m, c.pos),
      kind: c.kind,
      stickers: nextStickers,
    };
  });
  return { cubies };
}
