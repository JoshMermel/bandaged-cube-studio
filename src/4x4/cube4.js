// Core 108-bit BigInt model for bandaged 4x4x4 Rubik's cubes.
//
// Right-handed 3D integer grid coordinates:
//   x, y, z in {-3, -1, +1, +3}
//   - Visible surface cubies (56 total): max(|x|, |y|, |z|) === 3
//       * 8 corners:  3 coords with |c| === 3
//       * 24 wings:   2 coords with |c| === 3, 1 with |c| === 1
//       * 24 centers: 1 coord  with |c| === 3, 2 with |c| === 1
//   - Hidden inner 2x2x2 core (8 cubies): |x|=|y|=|z|=1 (not bonded on surface)
//
// Two orthogonally adjacent visible surface cubies a, b differ by 2 on one axis
// and match on the other two. Their midpoint m = (a + b) / 2 has:
//   - 1 cut-plane coordinate in {-2, 0, +2}
//   - 2 odd coordinates in {-3, -1, +1, +3}, NOT both in {-1, +1}
//
// This yields 3 axes * 3 cut planes * 12 surface bonds = 108 unique bonds,
// cleanly partitioned into 9 mutually disjoint 12-bond cut-plane blocker masks:
//   X-axis cuts: L (x=-2), Rw (x=0), R (x=+2)
//   Y-axis cuts: D (y=-2), Uw (y=0), U (y=+2)
//   Z-axis cuts: B (z=-2), Fw (z=0), F (z=+2)
//
// Single-cut canonical move alphabet (9 cuts x 3 turns = 27 moves):
//   Outer 1-layer turns: B, L, U, R, D, F (rotate the single |c|=3 layer)
//   Middle 2-layer turns: Rw, Uw, Fw (rotate the positive c in {+1,+3} half,
//     keeping the negative c in {-3,-1} half — and thus the DBL octant — fixed).
//   Inner single-slice turns (2R, 2U, 2F, 2L, 2D, 2B) and opposite wide turns
//   (Lw, Dw, Bw) are also supported via exact expansion/folding to the 9 cuts.

export const BOND_COUNT_4 = 108;
export const ALL_BONDS_MASK_4 = (1n << 108n) - 1n;

export const COORDS_4 = Object.freeze([-3, -1, 1, 3]);

export const OUTER_FACES_4 = Object.freeze(['B', 'L', 'U', 'R', 'D', 'F']);
export const WIDE_CUTS_4 = Object.freeze(['Rw', 'Uw', 'Fw']);
export const CUTS_4 = Object.freeze(['B', 'L', 'U', 'R', 'D', 'F', 'Rw', 'Uw', 'Fw']);
export const INNER_SLICES_4 = Object.freeze(['2R', '2L', '2U', '2D', '2F', '2B']);

export const ALL_CUT_MOVES_4 = Object.freeze(
  CUTS_4.flatMap((c) => [c, `${c}'`, `${c}2`]),
);

// Axis definitions for canonical ordering & O(N) sequence simplification.
// All 3 cuts on the same axis commute pairwise.
// Canonical order on each axis: outer positive -> middle wide -> outer negative.
export const AXIS_CUTS_4 = Object.freeze([
  ['R', 'Rw', 'L'],
  ['U', 'Uw', 'D'],
  ['F', 'Fw', 'B'],
]);

export const CUT_AXIS_INFO_4 = Object.freeze({
  R: [0, 0],
  Rw: [0, 1],
  L: [0, 2],
  U: [1, 0],
  Uw: [1, 1],
  D: [1, 2],
  F: [2, 0],
  Fw: [2, 1],
  B: [2, 2],
});

// For canonical BFS branching: if the previous cut was `key`, any cut in the
// value array is redundant to explore immediately after (already explored in
// canonical order along that axis).
export const CANONICAL_FORBIDDEN_AFTER_4 = Object.freeze({
  R: Object.freeze(['R']),
  Rw: Object.freeze(['R', 'Rw']),
  L: Object.freeze(['R', 'Rw', 'L']),
  U: Object.freeze(['U']),
  Uw: Object.freeze(['U', 'Uw']),
  D: Object.freeze(['U', 'Uw', 'D']),
  F: Object.freeze(['F']),
  Fw: Object.freeze(['F', 'Fw']),
  B: Object.freeze(['F', 'Fw', 'B']),
});

export const FACE_NORMALS_4 = Object.freeze({
  R: [1, 0, 0],
  L: [-1, 0, 0],
  U: [0, 1, 0],
  D: [0, -1, 0],
  F: [0, 0, 1],
  B: [0, 0, -1],
});

// Physical definition of each of the 9 canonical cut planes:
//   axis: 0 (X), 1 (Y), 2 (Z)
//   cutCoord: midpoint coordinate of bonds crossing this cut (-2, 0, +2)
//   movedLayers: cubie coordinate values along `axis` that rotate
//   normal: rotation axis (clockwise 90° = -90° around normal in right-handed 3D)
export const CUT_DEFS_4 = Object.freeze({
  B: Object.freeze({ axis: 2, cutCoord: -2, movedLayers: [-3], normal: [0, 0, -1] }),
  L: Object.freeze({ axis: 0, cutCoord: -2, movedLayers: [-3], normal: [-1, 0, 0] }),
  U: Object.freeze({ axis: 1, cutCoord: 2, movedLayers: [3], normal: [0, 1, 0] }),
  R: Object.freeze({ axis: 0, cutCoord: 2, movedLayers: [3], normal: [1, 0, 0] }),
  D: Object.freeze({ axis: 1, cutCoord: -2, movedLayers: [-3], normal: [0, -1, 0] }),
  F: Object.freeze({ axis: 2, cutCoord: 2, movedLayers: [3], normal: [0, 0, 1] }),
  Rw: Object.freeze({ axis: 0, cutCoord: 0, movedLayers: [1, 3], normal: [1, 0, 0] }),
  Uw: Object.freeze({ axis: 1, cutCoord: 0, movedLayers: [1, 3], normal: [0, 1, 0] }),
  Fw: Object.freeze({ axis: 2, cutCoord: 0, movedLayers: [1, 3], normal: [0, 0, 1] }),
});

// Helper: 3D sticker coordinate (x, y, z) in {-3,-1,+1,+3}^3 for sticker (r, c)
// in [0..3] x [0..3] on a face in the standard 2D net layout:
//         B(blue)
// L(org)  U(grey)  R(red)  D(yel)
//         F(green)
export function stickerToCubie4(face, r, c) {
  const vc = c * 2 - 3; // 0->-3, 1->-1, 2->+1, 3->+3
  const vr = r * 2 - 3;
  switch (face) {
    case 'U':
      return [vc, 3, vr];
    case 'B':
      return [vc, vr, -3];
    case 'F':
      return [vc, -vr, 3];
    case 'L':
      return [-3, vc, vr];
    case 'R':
      return [3, -vc, vr];
    case 'D':
      return [-vc, -3, vr];
    default:
      throw new Error(`Unknown face: ${face}`);
  }
}

function posKey3(x, y, z) {
  return `${x},${y},${z}`;
}

export function isVisibleCubie4(x, y, z) {
  return Math.abs(x) === 3 || Math.abs(y) === 3 || Math.abs(z) === 3;
}

export function cubieKind4(x, y, z) {
  const outerCount =
    (Math.abs(x) === 3 ? 1 : 0) +
    (Math.abs(y) === 3 ? 1 : 0) +
    (Math.abs(z) === 3 ? 1 : 0);
  if (outerCount === 3) return 'corner';
  if (outerCount === 2) return 'wing';
  if (outerCount === 1) return 'center';
  return 'core';
}

// Deterministically enumerate all 108 surface bonds grouped by the 9 cut planes
// in CUTS_4 order (12 bonds per cut plane). Each bond stores:
//   id (0..107), pos ([mx,my,mz]), a, b (the two adjacent visible cubies),
//   cut (cut name), category ('cornerWing'|'wingWing'|'wingCenter'|'centerCenter').
const _bonds = [];
const _posToBond = new Map();

function classifyBondCategory(a, b) {
  const ka = cubieKind4(a[0], a[1], a[2]);
  const kb = cubieKind4(b[0], b[1], b[2]);
  if ((ka === 'corner' && kb === 'wing') || (ka === 'wing' && kb === 'corner')) {
    return 'cornerWing';
  }
  if (ka === 'wing' && kb === 'wing') return 'wingWing';
  if ((ka === 'wing' && kb === 'center') || (ka === 'center' && kb === 'wing')) {
    return 'wingCenter';
  }
  if (ka === 'center' && kb === 'center') return 'centerCenter';
  throw new Error(`Unexpected bond pair kinds: ${ka}-${kb}`);
}

for (const cut of CUTS_4) {
  const { axis, cutCoord } = CUT_DEFS_4[cut];
  const o1 = (axis + 1) % 3;
  const o2 = (axis + 2) % 3;

  for (const c1 of COORDS_4) {
    for (const c2 of COORDS_4) {
      // Exclude bonds touching the hidden inner 2x2x2 core (both other coords in {-1,+1})
      if (Math.abs(c1) === 1 && Math.abs(c2) === 1) continue;

      const pos = [0, 0, 0];
      pos[axis] = cutCoord;
      pos[o1] = c1;
      pos[o2] = c2;

      const a = pos.slice();
      const b = pos.slice();
      a[axis] = cutCoord - 1;
      b[axis] = cutCoord + 1;

      const id = _bonds.length;
      const category = classifyBondCategory(a, b);
      _bonds.push(
        Object.freeze({
          id,
          pos: Object.freeze(pos),
          a: Object.freeze(a),
          b: Object.freeze(b),
          cut,
          category,
        }),
      );
      _posToBond.set(posKey3(pos[0], pos[1], pos[2]), id);
    }
  }
}

export const BONDS_4 = Object.freeze(_bonds);
export const BOND_POSITIONS_4 = Object.freeze(_bonds.map((b) => b.pos));

export function bondBetweenCubies4(a, b) {
  const dist =
    Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  if (dist !== 2) return -1;
  const mx = (a[0] + b[0]) >> 1;
  const my = (a[1] + b[1]) >> 1;
  const mz = (a[2] + b[2]) >> 1;
  return _posToBond.get(posKey3(mx, my, mz)) ?? -1;
}

export function bondAtMidpoint4(mx, my, mz) {
  return _posToBond.get(posKey3(mx, my, mz)) ?? -1;
}

export function makeBitSet4(indices) {
  let bits = 0n;
  for (const idx of indices) {
    bits |= 1n << BigInt(idx);
  }
  return bits;
}

export const CORNER_WING_INDICES_4 = Object.freeze(
  _bonds.filter((b) => b.category === 'cornerWing').map((b) => b.id),
);
export const WING_WING_INDICES_4 = Object.freeze(
  _bonds.filter((b) => b.category === 'wingWing').map((b) => b.id),
);
export const WING_CENTER_INDICES_4 = Object.freeze(
  _bonds.filter((b) => b.category === 'wingCenter').map((b) => b.id),
);
export const CENTER_CENTER_INDICES_4 = Object.freeze(
  _bonds.filter((b) => b.category === 'centerCenter').map((b) => b.id),
);

export const CORNER_WING_MASK_4 = makeBitSet4(CORNER_WING_INDICES_4);
export const WING_WING_MASK_4 = makeBitSet4(WING_WING_INDICES_4);
export const WING_CENTER_MASK_4 = makeBitSet4(WING_CENTER_INDICES_4);
export const CENTER_CENTER_MASK_4 = makeBitSet4(CENTER_CENTER_INDICES_4);

// Mutually disjoint 12-bond blocker masks for each of the 9 cut planes.
export const BLOCKERS_4 = Object.freeze(
  Object.fromEntries(
    CUTS_4.map((cut) => [
      cut,
      makeBitSet4(_bonds.filter((b) => b.cut === cut).map((b) => b.id)),
    ]),
  ),
);

// Blocker masks for opposite wide turns & inner single slices as well:
//   Lw/Dw/Bw share the exact same middle cut as Rw/Uw/Fw.
//   2R requires both Rw and R cuts unblocked; 2L requires Rw and L; etc.
export const EXTENDED_BLOCKERS_4 = Object.freeze({
  ...BLOCKERS_4,
  Lw: BLOCKERS_4.Rw,
  Dw: BLOCKERS_4.Uw,
  Bw: BLOCKERS_4.Fw,
  '2R': BLOCKERS_4.Rw | BLOCKERS_4.R,
  '2L': BLOCKERS_4.Rw | BLOCKERS_4.L,
  '2U': BLOCKERS_4.Uw | BLOCKERS_4.U,
  '2D': BLOCKERS_4.Uw | BLOCKERS_4.D,
  '2F': BLOCKERS_4.Fw | BLOCKERS_4.F,
  '2B': BLOCKERS_4.Fw | BLOCKERS_4.B,
});

// 2D net layout matching 3x3x3 orientation (B / L U R D / F), with 4x3 vEdges
// and 3x4 hEdges per face (144 seam segments mapping to the 108 unique bonds).
const NET_FACE_META_4 = [
  { face: 'B', colorClass: 'face-blue', col: 1, row: 0 },
  { face: 'L', colorClass: 'face-orange', col: 0, row: 1 },
  { face: 'U', colorClass: 'face-grey', col: 1, row: 1 },
  { face: 'R', colorClass: 'face-red', col: 2, row: 1 },
  { face: 'D', colorClass: 'face-yellow', col: 3, row: 1 },
  { face: 'F', colorClass: 'face-green', col: 1, row: 2 },
];

export const NET_FACES_4 = Object.freeze(
  NET_FACE_META_4.map((meta) => {
    const vEdges = [];
    for (let r = 0; r < 4; r++) {
      const row = [];
      for (let c = 0; c < 3; c++) {
        row.push(
          bondBetweenCubies4(
            stickerToCubie4(meta.face, r, c),
            stickerToCubie4(meta.face, r, c + 1),
          ),
        );
      }
      vEdges.push(Object.freeze(row));
    }
    const hEdges = [];
    for (let r = 0; r < 3; r++) {
      const row = [];
      for (let c = 0; c < 4; c++) {
        row.push(
          bondBetweenCubies4(
            stickerToCubie4(meta.face, r, c),
            stickerToCubie4(meta.face, r + 1, c),
          ),
        );
      }
      hEdges.push(Object.freeze(row));
    }
    return Object.freeze({
      ...meta,
      vEdges: Object.freeze(vEdges),
      hEdges: Object.freeze(hEdges),
    });
  }),
);

// --- Precompiled Shift-and-Mask 108-bit BigInt Turn Permutations ---

function rotatePointCW90(v, normal) {
  // Clockwise 90° viewed from +normal is -90° around +normal: v' = -normal x v + (v.normal)*normal
  const d = v[0] * normal[0] + v[1] * normal[1] + v[2] * normal[2];
  const cx = normal[1] * v[2] - normal[2] * v[1];
  const cy = normal[2] * v[0] - normal[0] * v[2];
  const cz = normal[0] * v[1] - normal[1] * v[0];
  return [
    normal[0] * d - cx,
    normal[1] * d - cy,
    normal[2] * d - cz,
  ];
}

const PHYSICAL_MOVE_DEFS_4 = Object.freeze({
  ...CUT_DEFS_4,
  Lw: Object.freeze({ axis: 0, movedLayers: [-3, -1], normal: [-1, 0, 0] }),
  Dw: Object.freeze({ axis: 1, movedLayers: [-3, -1], normal: [0, -1, 0] }),
  Bw: Object.freeze({ axis: 2, movedLayers: [-3, -1], normal: [0, 0, -1] }),
  '2R': Object.freeze({ axis: 0, movedLayers: [1], normal: [1, 0, 0] }),
  '2L': Object.freeze({ axis: 0, movedLayers: [-1], normal: [-1, 0, 0] }),
  '2U': Object.freeze({ axis: 1, movedLayers: [1], normal: [0, 1, 0] }),
  '2D': Object.freeze({ axis: 1, movedLayers: [-1], normal: [0, -1, 0] }),
  '2F': Object.freeze({ axis: 2, movedLayers: [1], normal: [0, 0, 1] }),
  '2B': Object.freeze({ axis: 2, movedLayers: [-1], normal: [0, 0, -1] }),
});

function buildMoveCycles4(base) {
  const { axis, movedLayers, normal } = PHYSICAL_MOVE_DEFS_4[base];
  const movedSet = new Set(movedLayers);
  const nextSlot = new Int16Array(BOND_COUNT_4);

  for (let i = 0; i < BOND_COUNT_4; i++) {
    const { a, b } = _bonds[i];
    const aMoves = movedSet.has(a[axis]);
    const bMoves = movedSet.has(b[axis]);
    if (aMoves && bMoves) {
      const na = rotatePointCW90(a, normal);
      const nb = rotatePointCW90(b, normal);
      nextSlot[i] = bondBetweenCubies4(na, nb);
    } else if (!aMoves && !bMoves) {
      nextSlot[i] = i;
    } else {
      // Bond crosses the active cut plane (must be 0 when legal; keep invariant)
      nextSlot[i] = i;
    }
  }

  // Extract disjoint 4-cycles in the convention: new[cycle[k]] = old[cycle[(k+1)%4]]
  // i.e. if nextSlot[src] = dst, then dst comes before src in the cycle.
  const visited = new Uint8Array(BOND_COUNT_4);
  const cycles = [];
  for (let i = 0; i < BOND_COUNT_4; i++) {
    if (visited[i] || nextSlot[i] === i) continue;
    const forward = [];
    let cur = i;
    while (!visited[cur]) {
      visited[cur] = 1;
      forward.push(cur);
      cur = nextSlot[cur];
    }
    // Reverse so cycle[k] = dst, cycle[(k+1)%len] = src -> new[dst] = old[src]
    forward.reverse();
    cycles.push(Object.freeze(forward));
  }
  return Object.freeze(cycles);
}

export const CUT_CYCLES_4 = Object.freeze(
  Object.fromEntries(CUTS_4.map((cut) => [cut, buildMoveCycles4(cut)])),
);

const ALL_PHYSICAL_BASES_4 = Object.keys(PHYSICAL_MOVE_DEFS_4);
const PHYSICAL_CYCLES_4 = Object.freeze(
  Object.fromEntries(
    ALL_PHYSICAL_BASES_4.map((b) => [b, CUT_CYCLES_4[b] || buildMoveCycles4(b)]),
  ),
);

function compilePermutation4(cycles, steps = 1) {
  let movedMask = 0n;
  const shiftGroups = new Map();

  for (const cycle of cycles) {
    const len = cycle.length;
    for (let i = 0; i < len; i++) {
      const dst = cycle[i];
      const src = cycle[(i + steps) % len];
      const srcBit = 1n << BigInt(src);
      movedMask |= srcBit;
      const delta = dst - src;
      shiftGroups.set(delta, (shiftGroups.get(delta) ?? 0n) | srcBit);
    }
  }

  const keepMask = ~movedMask;
  const leftShifts = [];
  const rightShifts = [];
  for (const [delta, mask] of shiftGroups) {
    if (delta > 0) leftShifts.push([mask, BigInt(delta)]);
    else if (delta < 0) rightShifts.push([mask, BigInt(-delta)]);
  }

  return function applyPerm4(cube) {
    let out = cube & keepMask;
    for (let i = 0; i < leftShifts.length; i++) {
      out |= (cube & leftShifts[i][0]) << leftShifts[i][1];
    }
    for (let i = 0; i < rightShifts.length; i++) {
      out |= (cube & rightShifts[i][0]) >> rightShifts[i][1];
    }
    return out;
  };
}

const QUARTER_TURN_FNS_4 = Object.freeze(
  Object.fromEntries(
    ALL_PHYSICAL_BASES_4.map((b) => [b, compilePermutation4(PHYSICAL_CYCLES_4[b], 1)]),
  ),
);

const MOVE_FNS_4 = Object.freeze(
  Object.fromEntries(
    ALL_PHYSICAL_BASES_4.flatMap((b) => [
      [b, QUARTER_TURN_FNS_4[b]],
      [`${b}2`, compilePermutation4(PHYSICAL_CYCLES_4[b], 2)],
      [`${b}'`, compilePermutation4(PHYSICAL_CYCLES_4[b], 3)],
    ]),
  ),
);

// --- Move Parsing & Helpers ---

/**
 * Parse a 4x4x4 move token into { base, amount }.
 * Supports:
 *   - 9 canonical cuts: B, L, U, R, D, F, Rw, Uw, Fw
 *   - opposite wide turns: Lw, Dw, Bw
 *   - inner single slices: 2R, 2L, 2U, 2D, 2F, 2B
 */
export function parseMove4(move) {
  if (typeof move !== 'string' || move.length === 0) return null;
  let amount = 1;
  let base = move;
  const last = move[move.length - 1];
  if (last === "'") {
    amount = 3;
    base = move.slice(0, -1);
  } else if (last === '2') {
    amount = 2;
    base = move.slice(0, -1);
  }
  if (EXTENDED_BLOCKERS_4[base] === undefined) return null;
  return { base, amount };
}

export function moveBase4(move) {
  const last = move[move.length - 1];
  if (last === "'" || last === '2') return move.slice(0, -1);
  return move;
}

export function turnAmount4(move) {
  const last = move[move.length - 1];
  if (last === "'") return 3;
  if (last === '2') return 2;
  return 1;
}

export function amountToSuffix4(amount) {
  const mod = ((amount % 4) + 4) % 4;
  if (mod === 1) return '';
  if (mod === 2) return '2';
  if (mod === 3) return "'";
  return '';
}

export function oppositeTurn4(move) {
  const last = move[move.length - 1];
  if (last === "'") return move.slice(0, -1);
  if (last === '2') return move;
  return `${move}'`;
}

export function invertSequence4(moves) {
  const out = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) {
    out[moves.length - 1 - i] = oppositeTurn4(moves[i]);
  }
  return out;
}

export function isExtendedMove4(move) {
  const base = moveBase4(move);
  return CUT_AXIS_INFO_4[base] === undefined;
}

// --- Bit Operations ---

export function getBit4(cube, idx) {
  return (cube & (1n << BigInt(idx))) !== 0n;
}

export function setBit4(cube, idx, value) {
  const mask = 1n << BigInt(idx);
  return value ? cube | mask : cube & ~mask;
}

export function toggleBit4(cube, idx) {
  return cube ^ (1n << BigInt(idx));
}

export function popcount4(bits) {
  let count = 0;
  let rem = bits;
  while (rem !== 0n) {
    let chunk = Number(rem & 0x3fffffffn);
    while (chunk !== 0) {
      chunk &= chunk - 1;
      count++;
    }
    rem >>= 30n;
  }
  return count;
}

export function cornerWingBondCount4(cube) {
  return popcount4(cube & CORNER_WING_MASK_4);
}

export function wingWingBondCount4(cube) {
  return popcount4(cube & WING_WING_MASK_4);
}

export function wingCenterBondCount4(cube) {
  return popcount4(cube & WING_CENTER_MASK_4);
}

export function centerCenterBondCount4(cube) {
  return popcount4(cube & CENTER_CENTER_MASK_4);
}

export function canDoTurn4(cube, move) {
  const base = moveBase4(move);
  const blocker = EXTENDED_BLOCKERS_4[base];
  if (blocker === undefined) return false;
  return (cube & blocker) === 0n;
}

export function getUnblockedCuts4(cube) {
  const out = [];
  for (let i = 0; i < CUTS_4.length; i++) {
    const cut = CUTS_4[i];
    if ((cube & BLOCKERS_4[cut]) === 0n) out.push(cut);
  }
  return out;
}

export function applyQuarterTurn4(cube, cut) {
  const fn = QUARTER_TURN_FNS_4[cut];
  if (!fn) throw new Error(`Unexpected 4x4x4 cut: ${cut}`);
  return fn(cube);
}

export function doTurn4(cube, move) {
  const fn = MOVE_FNS_4[move];
  if (!fn) throw new Error(`Unexpected 4x4x4 canonical turn: ${move}`);
  return fn(cube);
}

// --- Frame-Aware Expansion of Extended Moves (2R/2L/2U/2D/2F/2B, Lw/Dw/Bw) ---
//
// In the fixed-DBL coordinate frame, the 9 canonical cuts are:
//   R, Rw, L  (X),  U, Uw, D  (Y),  F, Fw, B  (Z).
// Notice:
//   2R = Rw R'    (zero whole-cube rotation!)
//   2U = Uw U'    (zero whole-cube rotation!)
//   2F = Fw F'    (zero whole-cube rotation!)
// Meanwhile, Lw, Dw, Bw and 2L, 2D, 2B rotate the DBL octant unless we track
// the current user-to-physical face frame `faceMap`:
//   Lw = Rw' + cube rotation x' (where x' rotates F->D->B->U, following L)
//   2L = L' Rw' + cube rotation x'
//   Dw = Uw' + cube rotation y' (where y' rotates F->R->B->L, following D)
//   2D = D' Uw' + cube rotation y'
//   Bw = Fw' + cube rotation z' (where z' rotates U->L->D->R, following B)
//   2B = B' Fw' + cube rotation z'

const ROT_CYCLES_4 = Object.freeze({
  // x: follows R (U -> B -> D -> F: new B is old U)
  x: ['U', 'B', 'D', 'F'],
  // y: follows U (F -> L -> B -> R: new L is old F)
  y: ['F', 'L', 'B', 'R'],
  // z: follows F (U -> R -> D -> L: new R is old U)
  z: ['U', 'R', 'D', 'L'],
});

function rotateFaceMap4(faceMap, rotAxis, steps) {
  const cyc = ROT_CYCLES_4[rotAxis];
  const next = {};
  for (const viewFace in faceMap) {
    const physFace = faceMap[viewFace];
    const idx = cyc.indexOf(physFace);
    next[viewFace] = idx === -1 ? physFace : cyc[(idx + steps) & 3];
  }
  return next;
}

function isIdentityFaceMap4(faceMap) {
  return (
    faceMap.U === 'U' &&
    faceMap.D === 'D' &&
    faceMap.L === 'L' &&
    faceMap.R === 'R' &&
    faceMap.F === 'F' &&
    faceMap.B === 'B'
  );
}

// Convert a physical wide move (physFace + 'w', amount) into our canonical
// positive-axis wide cut (Rw, Uw, Fw) plus any whole-cube rotation it induces.
// Specifically:
//   Lw = x' ∘ Rw  (same positive Rw cut, followed by user-frame rotation by -amount around x)
//   Dw = y' ∘ Uw
//   Bw = z' ∘ Fw
const PHYS_WIDE_TO_CANON = Object.freeze({
  R: { cut: 'Rw', rotAxis: null },
  U: { cut: 'Uw', rotAxis: null },
  F: { cut: 'Fw', rotAxis: null },
  L: { cut: 'Rw', rotAxis: 'x' },
  D: { cut: 'Uw', rotAxis: 'y' },
  B: { cut: 'Fw', rotAxis: 'z' },
});

/**
 * Expand a 4x4x4 move sequence that may contain inner single slices (2R..2B)
 * or opposite wide moves (Lw, Dw, Bw) into an exact sequence of the 9 canonical
 * cuts (R, Rw, L, U, Uw, D, F, Fw, B) in fixed-DBL coordinates.
 *
 * Also reports `netIdentity` (whether the whole-cube frame returned to identity).
 */
export function expandMovesToCuts4(moves, { simplify = true } = {}) {
  // faceMap[viewFace] = current physical face sitting at viewFace
  let faceMap = { U: 'U', D: 'D', L: 'L', R: 'R', F: 'F', B: 'B' };
  const out = [];

  const emitPhysicalWide = (physFace, amt) => {
    const info = PHYS_WIDE_TO_CANON[physFace];
    out.push(info.cut + amountToSuffix4(amt));
    if (info.rotAxis) {
      // Positive cut rotated the positive half by +amt along rotAxis (in physical space);
      // since the user considers that positive half stationary during Lw/Dw/Bw, every
      // physical face tracked in faceMap shifts by +amt along physical rotAxis.
      faceMap = rotateFaceMap4(faceMap, info.rotAxis, amt & 3);
    }
  };

  for (let i = 0; i < moves.length; i++) {
    const parsed = parseMove4(moves[i]);
    if (!parsed) throw new Error(`Invalid 4x4x4 move: ${moves[i]}`);
    const { base, amount } = parsed;

    if (base.length === 1) {
      // Single outer face turn
      out.push(faceMap[base] + amountToSuffix4(amount));
    } else if (base[1] === 'w') {
      // 2-layer wide turn (Rw, Lw, Uw, Dw, Fw, Bw)
      const physFace = faceMap[base[0]];
      emitPhysicalWide(physFace, amount);
    } else if (base[0] === '2') {
      // Single inner slice turn: 2X = Xw X'
      const physFace = faceMap[base[1]];
      out.push(physFace + amountToSuffix4((4 - amount) & 3));
      emitPhysicalWide(physFace, amount);
    }
  }

  return {
    moves: simplify ? simplifySequence4(out) : out,
    netIdentity: isIdentityFaceMap4(faceMap),
  };
}

/**
 * Apply any legal 4x4x4 physical move sequence (outer, wide, or inner slices)
 * to a 108-bit bond state, throwing if any move is blocked or invalid.
 */
export function applySequence4(cube, moves) {
  let state = cube;
  for (let i = 0; i < moves.length; i++) {
    const mv = moves[i];
    if (!canDoTurn4(state, mv)) {
      throw new Error(`Illegal 4x4x4 turn "${mv}" on cube ${formatCubeHex4(state)}`);
    }
    state = doTurn4(state, mv);
  }
  return state;
}

/**
 * Single-pass O(N) sequence simplifier for canonical 9-cut sequences (and falls
 * back safely when extended moves like 2R..2B / Lw..Bw are present by merging
 * consecutive identical bases or simplifying same-axis runs).
 */
export function simplifySequence4(seq) {
  const n = seq.length;
  if (n === 0) return [];

  // Check if all moves are canonical 9-cut moves
  let allCanonical = true;
  for (let i = 0; i < n; i++) {
    if (CUT_AXIS_INFO_4[moveBase4(seq[i])] === undefined) {
      allCanonical = false;
      break;
    }
  }

  if (allCanonical) {
    const stack = []; // { axis, c0, c1, c2 }
    for (let i = 0; i < n; i++) {
      const mv = seq[i];
      const info = CUT_AXIS_INFO_4[moveBase4(mv)];
      const axis = info[0];
      const slot = info[1];
      const amt = turnAmount4(mv);

      let top = stack.length > 0 ? stack[stack.length - 1] : null;
      if (!top || top.axis !== axis) {
        top = { axis, c0: 0, c1: 0, c2: 0 };
        stack.push(top);
      }
      if (slot === 0) top.c0 = (top.c0 + amt) & 3;
      else if (slot === 1) top.c1 = (top.c1 + amt) & 3;
      else top.c2 = (top.c2 + amt) & 3;

      if ((top.c0 | top.c1 | top.c2) === 0) {
        stack.pop();
      }
    }

    const out = [];
    for (let i = 0; i < stack.length; i++) {
      const run = stack[i];
      const cuts = AXIS_CUTS_4[run.axis];
      if (run.c0 !== 0) out.push(cuts[0] + amountToSuffix4(run.c0));
      if (run.c1 !== 0) out.push(cuts[1] + amountToSuffix4(run.c1));
      if (run.c2 !== 0) out.push(cuts[2] + amountToSuffix4(run.c2));
    }
    return out;
  }

  // Extended-move simplifier: merge adjacent commuting same-axis moves
  // (R, 2R, Rw, Lw, 2L, L on X; U, 2U, Uw, Dw, 2D, D on Y; F, 2F, Fw, Bw, 2B, B on Z)
  // and fold same-amount inner+outer pairs (e.g. 2B2 B2 -> Bw2, 2R R -> Rw).
  const EXT_AXIS = {
    R: 0, '2R': 0, Rw: 0, Lw: 0, '2L': 0, L: 0,
    U: 1, '2U': 1, Uw: 1, Dw: 1, '2D': 1, D: 1,
    F: 2, '2F': 2, Fw: 2, Bw: 2, '2B': 2, B: 2,
  };
  const stack = [];
  for (let i = 0; i < n; i++) {
    const base = moveBase4(seq[i]);
    const amt = turnAmount4(seq[i]);
    const axis = EXT_AXIS[base];
    if (axis === undefined) continue;

    // Look back through the current same-axis run for an identical base to combine
    let merged = false;
    for (let j = stack.length - 1; j >= 0 && stack[j].axis === axis; j--) {
      if (stack[j].base === base) {
        stack[j].amt = (stack[j].amt + amt) & 3;
        if (stack[j].amt === 0) stack.splice(j, 1);
        merged = true;
        break;
      }
    }
    if (!merged) {
      stack.push({ axis, base, amt });
    }
  }

  // Fold same-amount (2X + X) -> Xw within each contiguous same-axis run
  for (let runStart = 0; runStart < stack.length; ) {
    const axis = stack[runStart].axis;
    let runEnd = runStart + 1;
    while (runEnd < stack.length && stack[runEnd].axis === axis) runEnd++;

    let changed = true;
    while (changed) {
      changed = false;
      for (let i = runStart; i < runEnd; i++) {
        const b = stack[i].base;
        if (b[0] !== '2') continue;
        const face = b[1];
        const amt = stack[i].amt;
        for (let j = runStart; j < runEnd; j++) {
          if (stack[j].base === face && stack[j].amt === amt) {
            // 2X + X = Xw (always legal whenever 2X was legal, and strictly shorter!)
            stack[i].base = `${face}w`;
            stack.splice(j, 1);
            runEnd--;
            changed = true;
            // Re-merge if another Xw already exists in this run
            const newIdx = j < i ? i - 1 : i;
            for (let k = runStart; k < runEnd; k++) {
              if (k !== newIdx && stack[k].base === `${face}w`) {
                stack[k].amt = (stack[k].amt + stack[newIdx].amt) & 3;
                stack.splice(newIdx, 1);
                runEnd--;
                if (stack[k - (newIdx < k ? 1 : 0)].amt === 0) {
                  stack.splice(k - (newIdx < k ? 1 : 0), 1);
                  runEnd--;
                }
                break;
              }
            }
            break;
          }
        }
        if (changed) break;
      }
    }
    runStart = runEnd;
  }

  return stack.map((e) => e.base + amountToSuffix4(e.amt));
}

/**
 * Fold adjacent same-axis `(R', Rw)` / `(Rw, R')` pairs (and U/Uw, F/Fw) into
 * readable single inner slices (`2R`, `2U`, `2F`) whenever strictly shorter.
 */
export function foldCutsToInnerSlices4(moves) {
  if (moves.length < 2) return moves;
  const out = [];
  let i = 0;
  while (i < moves.length) {
    const m1 = moves[i];
    if (isExtendedMove4(m1)) return moves;
    const b1 = moveBase4(m1);
    const a1 = turnAmount4(m1);

    if (i + 1 < moves.length && !isExtendedMove4(moves[i + 1])) {
      const m2 = moves[i + 1];
      const b2 = moveBase4(m2);
      const a2 = turnAmount4(m2);

      let sliceBase = null;
      let wideAmt = 0;
      let outerAmt = 0;
      if ((b1 === 'R' && b2 === 'Rw') || (b1 === 'Rw' && b2 === 'R')) {
        sliceBase = '2R';
        outerAmt = b1 === 'R' ? a1 : a2;
        wideAmt = b1 === 'Rw' ? a1 : a2;
      } else if ((b1 === 'U' && b2 === 'Uw') || (b1 === 'Uw' && b2 === 'U')) {
        sliceBase = '2U';
        outerAmt = b1 === 'U' ? a1 : a2;
        wideAmt = b1 === 'Uw' ? a1 : a2;
      } else if ((b1 === 'F' && b2 === 'Fw') || (b1 === 'Fw' && b2 === 'F')) {
        sliceBase = '2F';
        outerAmt = b1 === 'F' ? a1 : a2;
        wideAmt = b1 === 'Fw' ? a1 : a2;
      }

      if (sliceBase && ((wideAmt + outerAmt) & 3) === 0) {
        out.push(sliceBase + amountToSuffix4(wideAmt));
        i += 2;
        continue;
      }
    }

    out.push(m1);
    i += 1;
  }

  return out.length < moves.length ? simplifySequence4(out) : moves;
}

// --- Formatting & URLs ---

export function formatCubeHex4(cube) {
  return '0x' + cube.toString(16);
}

export function parseCubeHex4(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!/^(0x)?[0-9a-fA-F]+$/.test(trimmed)) return null;
  const normalized = trimmed.toLowerCase().startsWith('0x') ? trimmed : `0x${trimmed}`;
  try {
    const val = BigInt(normalized);
    if (val < 0n || val > ALL_BONDS_MASK_4) return null;
    return val;
  } catch {
    return null;
  }
}

export function formatTwizzleAlg4(movesOrExpr) {
  const raw = Array.isArray(movesOrExpr) ? movesOrExpr.join(' ') : String(movesOrExpr);
  return raw.replace(/\)\s*×\s*(\d+)/g, ')$1').replace(/\s+:\s+/g, ': ');
}

export function twizzleUrl4(movesOrExpr) {
  const alg = formatTwizzleAlg4(movesOrExpr);
  return `https://alpha.twizzle.net/explore/?puzzle=4x4x4&alg=${encodeURIComponent(alg)}`;
}
