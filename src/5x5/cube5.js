// Core 5x5x5 bandaged Rubik's cube representation:
//   - 98 visible surface cubies on {-2, -1, 0, +1, +2}^3 with max(|x|,|y|,|z|) = 2:
//       8 corners, 12 midges, 24 wings, 6 fixed centers, 24 x-centers, 24 +-centers.
//   - 192-bit BigInt surface bond model:
//       Bits 0..191:   192 unique surface bonds between orthogonally adjacent cubies
//                      (partitioned cleanly into 12 mutually disjoint 16-bond cut blockers:
//                       6 outer faces B, L, U, R, D, F and 6 wide cuts Bw, Lw, Uw, Rw, Dw, Fw).
//   - Because 5x5x5 has 6 fixed face centers, all 12 physical cuts keep the center frame
//     anchored, and derived inner single slices (2R..2B) and middle slices (M, E, S)
//     expand cleanly as 2-cut composites without rotational frame tracking.

export const BOND_COUNT_5 = 192;
export const COORDS_5 = Object.freeze([-2, -1, 0, 1, 2]);

export const OUTER_FACES_5 = Object.freeze(['B', 'L', 'U', 'R', 'D', 'F']);
export const WIDE_CUTS_5 = Object.freeze(['Bw', 'Lw', 'Uw', 'Rw', 'Dw', 'Fw']);
export const CUTS_5 = Object.freeze([...OUTER_FACES_5, ...WIDE_CUTS_5]); // 12 physical cuts
export const INNER_SLICES_5 = Object.freeze(['2B', '2L', '2U', '2R', '2D', '2F']);
export const MIDDLE_SLICES_5 = Object.freeze(['M', 'E', 'S']);

export const ALL_BASE_MOVES_5 = Object.freeze([
  ...CUTS_5,
  ...INNER_SLICES_5,
  ...MIDDLE_SLICES_5,
]);

export const FACE_NORMALS_5 = Object.freeze({
  U: [0, 1, 0],
  D: [0, -1, 0],
  F: [0, 0, 1],
  B: [0, 0, -1],
  R: [1, 0, 0],
  L: [-1, 0, 0],
});

export const OPPOSITE_FACE_5 = Object.freeze({
  U: 'D', D: 'U',
  F: 'B', B: 'F',
  R: 'L', L: 'R',
});

export function isVisibleCubie5(x, y, z) {
  return Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) === 2;
}

/**
 * Cubie type on 5x5x5 surface {-2,-1,0,1,2}^3:
 *   - 'corner'  (8):  three coords ±2
 *   - 'midge'   (12): two coords ±2, one 0
 *   - 'wing'    (24): two coords ±2, one ±1
 *   - 'fcenter' (6):  one coord ±2, two 0 (fixed center)
 *   - 'xcenter' (24): one coord ±2, two ±1 (diagonal center)
 *   - 'tcenter' (24): one coord ±2, one ±1, one 0 (+-center)
 */
export function cubieKind5(x, y, z) {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const az = Math.abs(z);
  const outer = (ax === 2 ? 1 : 0) + (ay === 2 ? 1 : 0) + (az === 2 ? 1 : 0);
  const inner = (ax === 1 ? 1 : 0) + (ay === 1 ? 1 : 0) + (az === 1 ? 1 : 0);
  if (outer === 3) return 'corner';
  if (outer === 2) return inner === 0 ? 'midge' : 'wing';
  if (outer === 1) {
    if (inner === 0) return 'fcenter';
    if (inner === 2) return 'xcenter';
    return 'tcenter';
  }
  return 'core';
}

// --- Canonical Enumeration of All 198 Bonds ---
// Stored in doubled coordinates (2*x, 2*y, 2*z) so every midpoint is exact integer:
//   - Surface bond between adjacent visible cubies A and B: A + B (sum of integer coords),
//     where one coord is odd in {-3,-1,+1,+3} (seam plane) and the other two are even in {-4,-2,0,2,4}.
//   - Center-core lock bond for face F (normal n): doubled midpoint 2*n (norm 2), distinct from
//     all surface bonds (which have max(|dx|,|dy|,|dz|) === 4).

function bondKey5(dx, dy, dz) {
  return `${dx},${dy},${dz}`;
}

function buildBondGeometry5() {
  // Order the 192 surface bonds cleanly by the 12 cut planes (16 bonds each):
  //   0..15: B (z=-1.5 -> dz=-3), 16..31: L (dx=-3), 32..47: U (dy=+3),
  //  48..63: R (dx=+3), 64..79: D (dy=-3), 80..95: F (dz=+3),
  //  96..111: Bw (dz=-1), 112..127: Lw (dx=-1), 128..143: Uw (dy=+1),
  // 144..159: Rw (dx=+1), 160..175: Dw (dy=-1), 176..191: Fw (dz=+1).
  // Bits 192..197: center-to-core locks for B, L, U, R, D, F.
  const cutSpecs = [
    { cut: 'B', axis: 2, seam2: -3 },
    { cut: 'L', axis: 0, seam2: -3 },
    { cut: 'U', axis: 1, seam2: 3 },
    { cut: 'R', axis: 0, seam2: 3 },
    { cut: 'D', axis: 1, seam2: -3 },
    { cut: 'F', axis: 2, seam2: 3 },
    { cut: 'Bw', axis: 2, seam2: -1 },
    { cut: 'Lw', axis: 0, seam2: -1 },
    { cut: 'Uw', axis: 1, seam2: 1 },
    { cut: 'Rw', axis: 0, seam2: 1 },
    { cut: 'Dw', axis: 1, seam2: -1 },
    { cut: 'Fw', axis: 2, seam2: 1 },
  ];

  const positions = [];
  const byKey = new Map();
  const cutMasks = {};

  for (const spec of cutSpecs) {
    let mask = 0n;
    const otherAxes = [0, 1, 2].filter((a) => a !== spec.axis);
    for (const c0 of COORDS_5) {
      for (const c1 of COORDS_5) {
        if (Math.abs(c0) !== 2 && Math.abs(c1) !== 2) continue;
        const p = [0, 0, 0];
        p[spec.axis] = spec.seam2;
        p[otherAxes[0]] = c0 * 2;
        p[otherAxes[1]] = c1 * 2;
        const id = positions.length;
        positions.push(Object.freeze(p));
        byKey.set(bondKey5(p[0], p[1], p[2]), id);
        mask |= 1n << BigInt(id);
      }
    }
    cutMasks[spec.cut] = mask;
  }

  return {
    positions: Object.freeze(positions),
    byKey,
    cutMasks: Object.freeze(cutMasks),
  };
}

const GEOM5 = buildBondGeometry5();
export const BOND_POSITIONS_5 = GEOM5.positions;
export const BLOCKERS_5 = GEOM5.cutMasks;

// Extended blocker masks including derived inner single slices (2X = Xw X')
// and WCA middle slices (M/E/S rotate the 0-layer between the two wide cuts).
export const EXTENDED_BLOCKERS_5 = Object.freeze({
  ...BLOCKERS_5,
  '2B': BLOCKERS_5.B | BLOCKERS_5.Bw,
  '2L': BLOCKERS_5.L | BLOCKERS_5.Lw,
  '2U': BLOCKERS_5.U | BLOCKERS_5.Uw,
  '2R': BLOCKERS_5.R | BLOCKERS_5.Rw,
  '2D': BLOCKERS_5.D | BLOCKERS_5.Dw,
  '2F': BLOCKERS_5.F | BLOCKERS_5.Fw,
  M: BLOCKERS_5.Rw | BLOCKERS_5.Lw,
  E: BLOCKERS_5.Uw | BLOCKERS_5.Dw,
  S: BLOCKERS_5.Fw | BLOCKERS_5.Bw,
});

// Exact invariant bond category masks (preserved by all 12 physical cuts!):
// Classify every surface bond by the exact sorted pair of cubie kinds it connects.
function buildCategoryMasks5() {
  const buckets = new Map();
  for (let i = 0; i < BOND_COUNT_5; i++) {
    const [dx, dy, dz] = BOND_POSITIONS_5[i];
    let a, b;
    if ((dx & 1) !== 0) {
      a = [(dx - 1) >> 1, dy >> 1, dz >> 1];
      b = [(dx + 1) >> 1, dy >> 1, dz >> 1];
    } else if ((dy & 1) !== 0) {
      a = [dx >> 1, (dy - 1) >> 1, dz >> 1];
      b = [dx >> 1, (dy + 1) >> 1, dz >> 1];
    } else {
      a = [dx >> 1, dy >> 1, (dz - 1) >> 1];
      b = [dx >> 1, dy >> 1, (dz + 1) >> 1];
    }
    const ka = cubieKind5(a[0], a[1], a[2]);
    const kb = cubieKind5(b[0], b[1], b[2]);
    const key = ka <= kb ? `${ka}-${kb}` : `${kb}-${ka}`;
    buckets.set(key, (buckets.get(key) || 0n) | (1n << BigInt(i)));
  }
  return Object.freeze(Object.fromEntries(buckets.entries()));
}

export const BOND_CATEGORY_MASKS_5 = buildCategoryMasks5();
export const BOND_CATEGORY_LIST_5 = Object.freeze(Object.values(BOND_CATEGORY_MASKS_5));

export function bondBetweenCubies5(a, b) {
  const dx = Math.abs(a[0] - b[0]);
  const dy = Math.abs(a[1] - b[1]);
  const dz = Math.abs(a[2] - b[2]);
  if (dx + dy + dz !== 1) return -1;
  const id = GEOM5.byKey.get(bondKey5(a[0] + b[0], a[1] + b[1], a[2] + b[2]));
  return id === undefined ? -1 : id;
}

// --- Precompiled Fast Shift-and-Mask Turns (All 63 Physical Moves) ---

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

function rotatePointCW90(v, axis, quarterTurnsCW) {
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

const SLICE_NORMALS_5 = Object.freeze({
  M: FACE_NORMALS_5.L, // follows L
  E: FACE_NORMALS_5.D, // follows D
  S: FACE_NORMALS_5.F, // follows F
});

function buildMovePerm5(base, quarterTurnsCW) {
  const perm = new Int16Array(BOND_COUNT_5);
  for (let i = 0; i < BOND_COUNT_5; i++) perm[i] = i;

  // WCA middle slices M/E/S rotate ONLY the middle 0-layer (dot === 0)!
  if (SLICE_NORMALS_5[base]) {
    const axis = SLICE_NORMALS_5[base];
    for (let i = 0; i < BOND_COUNT_5; i++) {
      const p = BOND_POSITIONS_5[i];
      if (dot3(p, axis) !== 0) continue;
      const np = rotatePointCW90(p, axis, quarterTurnsCW);
      const dest = GEOM5.byKey.get(bondKey5(np[0], np[1], np[2]));
      if (dest === undefined) {
        throw new Error(`Missing 5x5x5 rotated middle-slice bond for ${base} at ${p} -> ${np}`);
      }
      perm[i] = dest;
    }
    return perm;
  }

  let face, minD, maxD;
  if (base.length === 1) {
    face = base;
    minD = 4; // doubled coord 2*(+2) = 4
    maxD = 4;
  } else if (base[1] === 'w') {
    face = base[0];
    minD = 2; // doubled coords in {2, 3, 4} (y=+1, seam +1.5, y=+2)
    maxD = 4;
  } else {
    // Inner single slice 2X: doubled coord === 2 (layer ±1)
    face = base[1];
    minD = 2;
    maxD = 2;
  }

  const axis = FACE_NORMALS_5[face];
  for (let i = 0; i < BOND_COUNT_5; i++) {
    const p = BOND_POSITIONS_5[i];
    const d = dot3(p, axis);
    if (d < minD || d > maxD) continue;
    const np = rotatePointCW90(p, axis, quarterTurnsCW);
    const dest = GEOM5.byKey.get(bondKey5(np[0], np[1], np[2]));
    if (dest === undefined) {
      throw new Error(`Missing 5x5x5 rotated bond for ${base} at ${p} -> ${np}`);
    }
    perm[i] = dest;
  }
  // Center-core lock bits (192..197) stay fixed under all fixed-center turns!
  return perm;
}

function compileTurn5(perm) {
  let fixedMask = 0n;
  const shiftMap = new Map();
  for (let src = 0; src < BOND_COUNT_5; src++) {
    const dst = perm[src];
    const srcBit = 1n << BigInt(src);
    if (dst === src) {
      fixedMask |= srcBit;
    } else {
      const shift = dst - src;
      shiftMap.set(shift, (shiftMap.get(shift) || 0n) | srcBit);
    }
  }
  const posShifts = [];
  const posMasks = [];
  const negShifts = [];
  const negMasks = [];
  for (const [shift, mask] of shiftMap.entries()) {
    if (shift > 0) {
      posShifts.push(BigInt(shift));
      posMasks.push(mask);
    } else {
      negShifts.push(BigInt(-shift));
      negMasks.push(mask);
    }
  }
  const nPos = posShifts.length;
  const nNeg = negShifts.length;
  return (cube) => {
    let out = cube & fixedMask;
    for (let i = 0; i < nPos; i++) out |= (cube & posMasks[i]) << posShifts[i];
    for (let i = 0; i < nNeg; i++) out |= (cube & negMasks[i]) >> negShifts[i];
    return out;
  };
}

const MOVE_REGEX_5 = /^(2[UDFBRL]|[UDFBRL]w?|[MES])(2|')?$/;

export function parseMove5(move) {
  if (typeof move !== 'string') return null;
  const m = MOVE_REGEX_5.exec(move);
  if (!m) return null;
  const base = m[1];
  const mod = m[2] || '';
  const amount = mod === '2' ? 2 : mod === "'" ? 3 : 1;
  return { base, mod, amount };
}

export function moveBase5(move) {
  const p = parseMove5(move);
  return p ? p.base : null;
}

export function turnAmount5(move) {
  const p = parseMove5(move);
  return p ? p.amount : 0;
}

export function formatTurn5(base, amount) {
  const a = ((amount % 4) + 4) % 4;
  if (a === 0) return null;
  if (a === 1) return base;
  if (a === 2) return `${base}2`;
  return `${base}'`;
}

export function oppositeTurn5(move) {
  const p = parseMove5(move);
  if (!p) throw new Error(`Invalid 5x5x5 move: ${move}`);
  return formatTurn5(p.base, 4 - p.amount);
}

const COMPILED_MOVES_5 = {};
const COMPILED_CW_5 = {};
const COMPILED_CCW_5 = {};
const COMPILED_HALF_5 = {};
export const MOVE_BOND_PERMS_5 = {};

for (const base of ALL_BASE_MOVES_5) {
  const p1 = buildMovePerm5(base, 1);
  const p2 = buildMovePerm5(base, 2);
  const p3 = buildMovePerm5(base, 3);
  const f1 = compileTurn5(p1);
  const f2 = compileTurn5(p2);
  const f3 = compileTurn5(p3);
  COMPILED_MOVES_5[base] = f1;
  COMPILED_MOVES_5[`${base}2`] = f2;
  COMPILED_MOVES_5[`${base}'`] = f3;
  COMPILED_CW_5[base] = f1;
  COMPILED_HALF_5[base] = f2;
  COMPILED_CCW_5[base] = f3;
  MOVE_BOND_PERMS_5[base] = p1;
  MOVE_BOND_PERMS_5[`${base}2`] = p2;
  MOVE_BOND_PERMS_5[`${base}'`] = p3;
}

export function applyQuarterTurn5(cube, base, dir) {
  if (dir === 1) return COMPILED_CW_5[base](cube);
  if (dir === 2) return COMPILED_HALF_5[base](cube);
  return COMPILED_CCW_5[base](cube);
}

export function canDoTurn5(cube, move) {
  const p = parseMove5(move);
  if (!p) return false;
  return (cube & EXTENDED_BLOCKERS_5[p.base]) === 0n;
}

export function doTurn5(cube, move) {
  const fn = COMPILED_MOVES_5[move];
  if (!fn) throw new Error(`Invalid 5x5x5 move: ${move}`);
  return fn(cube);
}

export function applySequence5(cube, moves) {
  let cur = cube;
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    if (!canDoTurn5(cur, m)) {
      throw new Error(`Illegal 5x5x5 move "${m}" at step ${i}`);
    }
    cur = doTurn5(cur, m);
  }
  return cur;
}

export function getUnblockedCuts5(cube) {
  const out = [];
  for (let i = 0; i < CUTS_5.length; i++) {
    const c = CUTS_5[i];
    if ((cube & BLOCKERS_5[c]) === 0n) out.push(c);
  }
  return out;
}

export function getBit5(cube, bit) {
  return ((cube >> BigInt(bit)) & 1n) !== 0n;
}

export function setBit5(cube, bit, value) {
  const mask = 1n << BigInt(bit);
  return value ? cube | mask : cube & ~mask;
}

export function toggleBit5(cube, bit) {
  return cube ^ (1n << BigInt(bit));
}

export function popcount5(bits) {
  let x = bits;
  let count = 0;
  while (x > 0n) {
    x &= x - 1n;
    count++;
  }
  return count;
}

// --- Axis Commutation & Canonical Ordering (12 Cuts + Inner/Middle Slices) ---

const AXIS_OF_BASE_5 = Object.freeze({
  L: 0, Lw: 0, '2L': 0, M: 0, '2R': 0, Rw: 0, R: 0,
  D: 1, Dw: 1, '2D': 1, E: 1, '2U': 1, Uw: 1, U: 1,
  B: 2, Bw: 2, '2B': 2, S: 2, '2F': 2, Fw: 2, F: 2,
});

const RANK_OF_BASE_5 = Object.freeze({
  L: 0, Lw: 1, '2L': 2, M: 3, '2R': 4, Rw: 5, R: 6,
  D: 0, Dw: 1, '2D': 2, E: 3, '2U': 4, Uw: 5, U: 6,
  B: 0, Bw: 1, '2B': 2, S: 3, '2F': 4, Fw: 5, F: 6,
});

// Strict canonical pruning on the 12 physical cuts (4 parallel commuting cuts per axis!):
// Never repeat the same cut, and on a given axis only allow increasing rank
// (L < Lw < Rw < R, D < Dw < Uw < U, B < Bw < Fw < F).
export const CANONICAL_FORBIDDEN_AFTER_5 = Object.freeze(
  Object.fromEntries(
    CUTS_5.map((prev) => {
      const forbidden = new Set([prev]);
      const pAxis = AXIS_OF_BASE_5[prev];
      const pRank = RANK_OF_BASE_5[prev];
      for (const next of CUTS_5) {
        if (AXIS_OF_BASE_5[next] === pAxis && RANK_OF_BASE_5[next] <= pRank) {
          forbidden.add(next);
        }
      }
      return [prev, forbidden];
    }),
  ),
);

/**
 * Expand derived inner/middle slice moves (2R..2B, M, E, S) into pure 12-cut
 * fixed-center sequences. Because all 12 cuts preserve the fixed center frame,
 * expansion is a simple stateless substitution!
 */
export function expandMovesToCuts5(moves) {
  const out = [];
  for (let i = 0; i < moves.length; i++) {
    const p = parseMove5(moves[i]);
    if (!p) throw new Error(`Invalid 5x5x5 move: ${moves[i]}`);
    const { base, amount } = p;
    if (base[0] === '2') {
      const f = base[1];
      out.push(formatTurn5(`${f}w`, amount), formatTurn5(f, 4 - amount));
    } else {
      out.push(formatTurn5(base, amount));
    }
  }
  return out;
}

/**
 * Simplify a 5x5x5 move sequence in O(N), merging commuting same-axis turns and
 * folding exact 2-cut composites:
 *   - Xw + X' -> 2X, 2X + X -> Xw, 2X + Xw' -> X'
 *   - Rw + Lw' -> M, Uw + Dw' -> E, Fw' + Bw -> S
 */
export function simplifySequence5(moves) {
  // Represent each maximal same-axis run by net quarter-turn amounts on the
  // 5 independent parallel layers [-2, -1, 0, +1, +2]? Even simpler and exact:
  // work directly in base tokens per axis, merge identical bases, and fold exact pairs!
  const out = [];

  const flushAxisRun = (run) => {
    if (run.length === 0) return;
    const axis = AXIS_OF_BASE_5[run[0].base];
    const [negF, posF, midS] =
      axis === 0 ? ['L', 'R', 'M'] : axis === 1 ? ['D', 'U', 'E'] : ['B', 'F', 'S'];
    const negW = `${negF}w`;
    const posW = `${posF}w`;
    const neg2 = `2${negF}`;
    const pos2 = `2${posF}`;

    let aNegF = 0;
    let aNegW = 0;
    let aMid = 0;
    let aPosW = 0;
    let aPosF = 0;

    for (let i = 0; i < run.length; i++) {
      const { base, amount } = run[i];
      if (base === negF) aNegF += amount;
      else if (base === negW) aNegW += amount;
      else if (base === midS) aMid += amount;
      else if (base === posW) aPosW += amount;
      else if (base === posF) aPosF += amount;
      else if (base === neg2) { aNegW += amount; aNegF += 4 - amount; }
      else if (base === pos2) { aPosW += amount; aPosF += 4 - amount; }
    }

    aNegF &= 3;
    aNegW &= 3;
    aMid &= 3;
    aPosW &= 3;
    aPosF &= 3;

    const emitSide = (outerB, wideB, innerB, aOuter, aWide) => {
      if (aOuter === 0 && aWide === 0) return;
      if (aOuter !== 0 && aWide !== 0 && ((aOuter + aWide) & 3) === 0) {
        out.push(formatTurn5(innerB, aWide));
      } else {
        if (aOuter !== 0) out.push(formatTurn5(outerB, aOuter));
        if (aWide !== 0) out.push(formatTurn5(wideB, aWide));
      }
    };

    emitSide(negF, negW, neg2, aNegF, aNegW);
    if (aMid !== 0) out.push(formatTurn5(midS, aMid));
    emitSide(posF, posW, pos2, aPosF, aPosW);
  };

  let cur = moves.slice();
  for (let pass = 0; pass < 8; pass++) {
    out.length = 0;
    let curAxis = -1;
    let run = [];
    for (let i = 0; i < cur.length; i++) {
      const p = parseMove5(cur[i]);
      if (!p) throw new Error(`Invalid 5x5x5 move: ${cur[i]}`);
      const ax = AXIS_OF_BASE_5[p.base];
      if (ax !== curAxis) {
        flushAxisRun(run);
        run = [p];
        curAxis = ax;
      } else {
        run.push(p);
      }
    }
    flushAxisRun(run);
    if (out.length === cur.length) break;
    cur = out.slice();
  }
  return out;
}

export function invertSequence5(moves) {
  const out = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) {
    out[i] = oppositeTurn5(moves[moves.length - 1 - i]);
  }
  return out;
}

export function formatCubeHex5(bits) {
  return `0x${bits.toString(16)}`;
}

const MAX_CUBE_5 = (1n << BigInt(BOND_COUNT_5)) - 1n;

export function parseCubeHex5(str) {
  if (typeof str !== 'string') return null;
  const trimmed = str.trim();
  if (!trimmed) return null;
  const normalized = trimmed.startsWith('0x') || trimmed.startsWith('0X') ? trimmed : `0x${trimmed}`;
  if (!/^0x[0-9a-fA-F]+$/.test(normalized)) return null;
  try {
    const val = BigInt(normalized);
    if (val < 0n || val > MAX_CUBE_5) return null;
    return val;
  } catch {
    return null;
  }
}

const TWIZZLE_SLICE_MAP_5 = Object.freeze({ M: '3L', E: '3D', S: '3F' });

export function formatTwizzleAlg5(movesOrExpr) {
  const raw = Array.isArray(movesOrExpr) ? movesOrExpr.join(' ') : String(movesOrExpr || '');
  return raw
    .replace(/\)\s*×\s*(\d+)/g, ')$1')
    .replace(/\s+:\s+/g, ': ')
    .replace(/(?<![A-Za-z0-9])([MES])([2']?)(?![A-Za-z0-9'])/g, (_, m, mod) => `${TWIZZLE_SLICE_MAP_5[m]}${mod}`);
}

export function twizzleUrl5(movesOrExpr) {
  const alg = formatTwizzleAlg5(movesOrExpr);
  return `https://alpha.twizzle.net/explore/?puzzle=5x5x5&alg=${encodeURIComponent(alg)}`;
}

// --- 2D SVG Net Face Geometry (6 faces x 40 seams = 240 seam segments -> 192 surface bonds + 6 center locks) ---

function stickerToCubie5(face, row, col) {
  const u = COORDS_5[col]; // -2..+2
  const v = COORDS_5[row]; // -2..+2
  switch (face) {
    case 'U': return [u, 2, v];
    case 'D': return [u, -2, -v];
    case 'F': return [u, -v, 2];
    case 'B': return [-u, -v, -2];
    case 'R': return [2, -v, -u];
    case 'L': return [-2, -v, u];
    default: throw new Error(`Unknown face: ${face}`);
  }
}

export const NET_FACES_5 = Object.freeze(
  [
    { face: 'U', row: 0, col: 1, colorClass: 'face-grey' },
    { face: 'L', row: 1, col: 0, colorClass: 'face-orange' },
    { face: 'F', row: 1, col: 1, colorClass: 'face-green' },
    { face: 'R', row: 1, col: 2, colorClass: 'face-red' },
    { face: 'B', row: 1, col: 3, colorClass: 'face-blue' },
    { face: 'D', row: 2, col: 1, colorClass: 'face-yellow' },
  ].map((def) => {
    const vEdges = [];
    for (let r = 0; r < 5; r++) {
      const rowIds = [];
      for (let c = 0; c < 4; c++) {
        const a = stickerToCubie5(def.face, r, c);
        const b = stickerToCubie5(def.face, r, c + 1);
        const id = bondBetweenCubies5(a, b);
        if (id < 0) throw new Error(`Missing 5x5x5 vEdge ${def.face} (${r},${c})`);
        rowIds.push(id);
      }
      vEdges.push(Object.freeze(rowIds));
    }
    const hEdges = [];
    for (let r = 0; r < 4; r++) {
      const rowIds = [];
      for (let c = 0; c < 5; c++) {
        const a = stickerToCubie5(def.face, r, c);
        const b = stickerToCubie5(def.face, r + 1, c);
        const id = bondBetweenCubies5(a, b);
        if (id < 0) throw new Error(`Missing 5x5x5 hEdge ${def.face} (${r},${c})`);
        rowIds.push(id);
      }
      hEdges.push(Object.freeze(rowIds));
    }
    return Object.freeze({
      ...def,
      vEdges: Object.freeze(vEdges),
      hEdges: Object.freeze(hEdges),
    });
  }),
);
