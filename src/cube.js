// Core 54-bit BigInt model for bandaged 3x3x3 Rubik's cubes.
//
// Each bit i in [0, 53] represents an internal bond between two adjacent
// cubies (or between a face center and the core). A bit of 1 means the two
// pieces are fused/bonded together.

export const BOND_COUNT = 54;
export const ALL_BONDS_MASK = (1n << 54n) - 1n;

export const FACES = Object.freeze(['B', 'L', 'U', 'R', 'D', 'F']);
export const SLICE_FACES = Object.freeze(['M', 'E', 'S']);

export function isSliceMove(move) {
  const ch = move && move[0];
  return ch === 'M' || ch === 'E' || ch === 'S';
}

export const ALL_MOVES = Object.freeze([
  'B', 'L', 'U', 'R', 'D', 'F',
  "B'", "L'", "U'", "R'", "D'", "F'",
  'B2', 'L2', 'U2', 'R2', 'D2', 'F2',
]);

export const OPPOSITE_FACE = Object.freeze({
  B: 'F',
  F: 'B',
  L: 'R',
  R: 'L',
  U: 'D',
  D: 'U',
});

// Canonical ordering for commuting opposite faces: U before D, R before L, F before B.
// If the previous face is key, the value face is redundant to explore immediately after.
export const CANONICAL_FORBIDDEN_AFTER = Object.freeze({
  D: 'U',
  L: 'R',
  B: 'F',
});

export const FACE_CENTER_BOND = Object.freeze({
  B: 29,
  L: 27,
  U: 37,
  R: 26,
  D: 16,
  F: 24,
});

// Layout of the 6 cube faces on the 2D net (matching key.svg):
//         B(blue)
// L(org)  U(grey)  R(red)  D(yel)
//         F(green)
export const NET_FACES = Object.freeze([
  {
    face: 'B',
    colorClass: 'face-blue',
    col: 1,
    row: 0,
    centerBond: 29,
    vEdges: [
      [11, 10],
      [32, 31],
      [53, 52],
    ],
    hEdges: [
      [20, 19, 18],
      [41, 40, 39],
    ],
  },
  {
    face: 'L',
    colorClass: 'face-orange',
    col: 0,
    row: 1,
    centerBond: 27,
    vEdges: [
      [20, 41],
      [17, 38],
      [14, 35],
    ],
    hEdges: [
      [9, 30, 51],
      [4, 25, 46],
    ],
  },
  {
    face: 'U',
    colorClass: 'face-grey',
    col: 1,
    row: 1,
    centerBond: 37,
    vEdges: [
      [53, 52],
      [48, 47],
      [43, 42],
    ],
    hEdges: [
      [51, 50, 49],
      [46, 45, 44],
    ],
  },
  {
    face: 'R',
    colorClass: 'face-red',
    col: 2,
    row: 1,
    centerBond: 26,
    vEdges: [
      [39, 18],
      [36, 15],
      [33, 12],
    ],
    hEdges: [
      [49, 28, 7],
      [44, 23, 2],
    ],
  },
  {
    face: 'D',
    colorClass: 'face-yellow',
    col: 3,
    row: 1,
    centerBond: 16,
    vEdges: [
      [10, 11],
      [5, 6],
      [0, 1],
    ],
    hEdges: [
      [7, 8, 9],
      [2, 3, 4],
    ],
  },
  {
    face: 'F',
    colorClass: 'face-green',
    col: 1,
    row: 2,
    centerBond: 24,
    vEdges: [
      [43, 42],
      [22, 21],
      [1, 0],
    ],
    hEdges: [
      [35, 34, 33],
      [14, 13, 12],
    ],
  },
]);

export const CENTER_CORE_INDICES = Object.freeze([16, 24, 26, 27, 29, 37]);

export const CENTER_EDGE_INDICES = Object.freeze([
  3, 5, 6, 8, 13, 15, 17, 19,
  21, 22, 23, 25, 28, 30, 31, 32,
  34, 36, 38, 40, 45, 47, 48, 50,
]);

export const EDGE_CORNER_INDICES = Object.freeze([
  0, 1, 2, 4, 7, 9, 10, 11,
  12, 14, 18, 20, 33, 35, 39, 41,
  42, 43, 44, 46, 49, 51, 52, 53,
]);

/**
 * Convert an iterable of bond indices (number or BigInt) into a BigInt bitset.
 */
export function makeBitSet(indices) {
  let bits = 0n;
  for (const idx of indices) {
    bits |= 1n << BigInt(idx);
  }
  return bits;
}

export const CENTER_CORE_MASK = makeBitSet(CENTER_CORE_INDICES);
export const CENTER_EDGE_MASK = makeBitSet(CENTER_EDGE_INDICES);
export const EDGE_CORNER_MASK = makeBitSet(EDGE_CORNER_INDICES);

// Bonds that block a face from turning if any of them are set.
// The 6 sets are mutually disjoint and partition all 54 bonds (6 * 9 = 54).
export const BLOCKERS = Object.freeze({
  B: makeBitSet([7, 8, 9, 28, 29, 30, 49, 50, 51]),
  L: makeBitSet([1, 6, 11, 22, 27, 32, 43, 48, 53]),
  U: makeBitSet([33, 34, 35, 36, 37, 38, 39, 40, 41]),
  R: makeBitSet([0, 5, 10, 21, 26, 31, 42, 47, 52]),
  D: makeBitSet([12, 13, 14, 15, 16, 17, 18, 19, 20]),
  F: makeBitSet([2, 3, 4, 23, 24, 25, 44, 45, 46]),
});

// Each 4-cycle [a, b, c, d] defines a clockwise 90° turn where:
//   new[a] = old[b], new[b] = old[c], new[c] = old[d], new[d] = old[a]
export const FACE_CYCLES = Object.freeze({
  B: [[10, 20, 53, 39], [11, 41, 52, 18], [19, 32, 40, 31]],
  L: [[4, 35, 51, 20], [9, 14, 46, 41], [17, 25, 38, 30]],
  U: [[42, 49, 53, 46], [43, 44, 52, 51], [45, 47, 50, 48]],
  R: [[2, 18, 49, 33], [7, 39, 44, 12], [15, 28, 36, 23]],
  D: [[0, 4, 11, 7], [1, 9, 10, 2], [3, 6, 8, 5]],
  F: [[0, 33, 43, 14], [1, 12, 42, 35], [13, 21, 34, 22]],
});

/**
 * Compile a set of permutation cycles (repeated `steps` times, 1..3)
 * into a fast shift-and-mask BigInt transform function.
 */
function compilePermutation(cycles, steps = 1) {
  let movedMask = 0n;
  const shiftGroups = new Map(); // delta -> source bitmask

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
    if (delta > 0) {
      leftShifts.push([mask, BigInt(delta)]);
    } else if (delta < 0) {
      rightShifts.push([mask, BigInt(-delta)]);
    }
  }

  return function applyPerm(cube) {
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

const QUARTER_TURN_FNS = Object.freeze(
  Object.fromEntries(FACES.map((f) => [f, compilePermutation(FACE_CYCLES[f], 1)])),
);

const MOVE_FNS = Object.freeze(
  Object.fromEntries(
    FACES.flatMap((f) => [
      [f, QUARTER_TURN_FNS[f]],
      [`${f}2`, compilePermutation(FACE_CYCLES[f], 2)],
      [`${f}'`, compilePermutation(FACE_CYCLES[f], 3)],
    ]),
  ),
);

/**
 * Returns true if bond `idx` is set in `cube`.
 */
export function getBit(cube, idx) {
  return (cube & (1n << BigInt(idx))) !== 0n;
}

/**
 * Returns a new cube bitset with bond `idx` set to `Boolean(value)`.
 */
export function setBit(cube, idx, value) {
  const mask = 1n << BigInt(idx);
  return value ? cube | mask : cube & ~mask;
}

/**
 * Returns a new cube bitset with bond `idx` flipped.
 */
export function toggleBit(cube, idx) {
  return cube ^ (1n << BigInt(idx));
}

/**
 * Fast population count for a 54-bit BigInt using two 27-bit integers.
 */
export function popcount(bits) {
  let lo = Number(bits & 0x7ffffffn);
  let hi = Number((bits >> 27n) & 0x7ffffffn);
  let count = 0;
  while (lo !== 0) {
    lo &= lo - 1;
    count++;
  }
  while (hi !== 0) {
    hi &= hi - 1;
    count++;
  }
  return count;
}

export function centerCoreBondsMask(cube) {
  return cube & CENTER_CORE_MASK;
}

export function centerCoreBondCount(cube) {
  return popcount(cube & CENTER_CORE_MASK);
}

export function centerEdgeBondCount(cube) {
  return popcount(cube & CENTER_EDGE_MASK);
}

export function edgeCornerBondCount(cube) {
  return popcount(cube & EDGE_CORNER_MASK);
}

/**
 * Returns true if the face for `turn` (e.g. 'R', "R'", 'R2') is not blocked.
 */
export function canDoTurn(cube, turn) {
  const blocker = BLOCKERS[turn[0]];
  if (blocker === undefined) {
    return false;
  }
  return (cube & blocker) === 0n;
}

/**
 * Returns the list of currently unblocked faces.
 */
export function getUnblockedFaces(cube) {
  const unblocked = [];
  for (let i = 0; i < FACES.length; i++) {
    const face = FACES[i];
    if ((cube & BLOCKERS[face]) === 0n) {
      unblocked.push(face);
    }
  }
  return unblocked;
}

/**
 * Apply a clockwise 90° turn of `face` ('B'|'L'|'U'|'R'|'D'|'F').
 * Caller must ensure `canDoTurn(cube, face)` holds if legality is required.
 */
export function applyQuarterTurn(cube, face) {
  const fn = QUARTER_TURN_FNS[face];
  if (!fn) {
    throw new Error(`Unexpected face: ${face}`);
  }
  return fn(cube);
}

/**
 * Apply any standard face turn ('U', "U'", 'U2', etc.).
 * Caller must ensure `canDoTurn(cube, move)` holds if legality is required.
 */
export function doTurn(cube, move) {
  const fn = MOVE_FNS[move];
  if (!fn) {
    throw new Error(`Unexpected turn: ${move}`);
  }
  return fn(cube);
}

/**
 * Apply a sequence of moves (outer turns or net-zero-rotation slice turns),
 * throwing if any move is blocked or invalid.
 */
export function applySequence(cube, moves) {
  let effectiveMoves = moves;
  for (let i = 0; i < moves.length; i++) {
    if (isSliceMove(moves[i])) {
      const expanded = expandSlicesToOuterMoves(moves, { simplify: false });
      if (!expanded.netIdentity) {
        throw new Error(`Slice sequence leaves cube rotated: ${moves.join(' ')}`);
      }
      effectiveMoves = expanded.moves;
      break;
    }
  }
  let state = cube;
  for (const move of effectiveMoves) {
    if (!canDoTurn(state, move)) {
      throw new Error(`Illegal turn "${move}" on cube ${formatCubeHex(state)}`);
    }
    state = doTurn(state, move);
  }
  return state;
}

const SLICE_ROT_CYCLES = Object.freeze({
  // M follows L (U -> F -> D -> B): user's new F is physical old U, etc.
  M: ['U', 'F', 'D', 'B'],
  // E follows D (F -> R -> B -> L): user's new R is physical old F, etc.
  E: ['F', 'R', 'B', 'L'],
  // S follows F (U -> R -> D -> L): user's new R is physical old U, etc.
  S: ['U', 'R', 'D', 'L'],
});

function rotateFaceMap(faceMap, sliceFace, steps) {
  const cyc = SLICE_ROT_CYCLES[sliceFace];
  const next = { ...faceMap };
  for (let i = 0; i < 4; i++) {
    next[cyc[(i + steps) & 3]] = faceMap[cyc[i]];
  }
  return next;
}

function isIdentityFaceMap(faceMap) {
  return (
    faceMap.U === 'U' &&
    faceMap.D === 'D' &&
    faceMap.L === 'L' &&
    faceMap.R === 'R' &&
    faceMap.F === 'F' &&
    faceMap.B === 'B'
  );
}

/**
 * Expand a sequence that may contain WCA slice moves (M, E, S) into its exact
 * fixed-center outer-face move sequence. Also reports whether the net
 * whole-cube center rotation returned to identity.
 */
export function expandSlicesToOuterMoves(moves, { simplify = true } = {}) {
  let faceMap = { U: 'U', D: 'D', L: 'L', R: 'R', F: 'F', B: 'B' };
  const out = [];

  for (let i = 0; i < moves.length; i++) {
    const mv = moves[i];
    const ch = mv[0];
    const amt = turnAmount(mv);

    if (ch === 'M') {
      out.push(faceMap.R + amountToSuffix(amt));
      out.push(faceMap.L + amountToSuffix(4 - amt));
      faceMap = rotateFaceMap(faceMap, 'M', amt);
    } else if (ch === 'E') {
      out.push(faceMap.U + amountToSuffix(amt));
      out.push(faceMap.D + amountToSuffix(4 - amt));
      faceMap = rotateFaceMap(faceMap, 'E', amt);
    } else if (ch === 'S') {
      out.push(faceMap.F + amountToSuffix(4 - amt));
      out.push(faceMap.B + amountToSuffix(amt));
      faceMap = rotateFaceMap(faceMap, 'S', amt);
    } else {
      out.push(faceMap[ch] + amountToSuffix(amt));
    }
  }

  return {
    moves: simplify ? simplifySequence(out) : out,
    netIdentity: isIdentityFaceMap(faceMap),
  };
}

/**
 * Fold opposite-face outer move pairs (e.g. R' L F2 R L' U2 -> M' U2 M U2)
 * into WCA slice moves whenever the net cube rotation returns to identity and
 * the folded sequence is strictly shorter.
 */
export function foldOuterPairsToSlices(moves) {
  if (moves.length < 4) return moves;
  // Maintain invMap: physicalFace -> current userViewFace
  let invMap = { U: 'U', D: 'D', L: 'L', R: 'R', F: 'F', B: 'B' };
  const folded = [];

  const applyViewRotation = (sliceFace, steps) => {
    const cyc = SLICE_ROT_CYCLES[sliceFace];
    const next = {};
    for (const phys in invMap) {
      const view = invMap[phys];
      const idx = cyc.indexOf(view);
      next[phys] = idx === -1 ? view : cyc[(idx + steps) & 3];
    }
    invMap = next;
  };

  let i = 0;
  while (i < moves.length) {
    const m1 = moves[i];
    if (isSliceMove(m1)) return moves;
    const f1 = invMap[m1[0]];
    const a1 = turnAmount(m1);

    if (i + 1 < moves.length && !isSliceMove(moves[i + 1])) {
      const m2 = moves[i + 1];
      const f2 = invMap[m2[0]];
      const a2 = turnAmount(m2);

      if ((f1 === 'R' && f2 === 'L') || (f1 === 'L' && f2 === 'R')) {
        const amtR = f1 === 'R' ? a1 : a2;
        const amtL = f1 === 'L' ? a1 : a2;
        if (((amtR + amtL) & 3) === 0) {
          folded.push('M' + amountToSuffix(amtR));
          applyViewRotation('M', amtR);
          i += 2;
          continue;
        }
      } else if ((f1 === 'U' && f2 === 'D') || (f1 === 'D' && f2 === 'U')) {
        const amtU = f1 === 'U' ? a1 : a2;
        const amtD = f1 === 'D' ? a1 : a2;
        if (((amtU + amtD) & 3) === 0) {
          folded.push('E' + amountToSuffix(amtU));
          applyViewRotation('E', amtU);
          i += 2;
          continue;
        }
      } else if ((f1 === 'F' && f2 === 'B') || (f1 === 'B' && f2 === 'F')) {
        const amtF = f1 === 'F' ? a1 : a2;
        const amtB = f1 === 'B' ? a1 : a2;
        if (((amtF + amtB) & 3) === 0) {
          folded.push('S' + amountToSuffix(amtB));
          applyViewRotation('S', amtB);
          i += 2;
          continue;
        }
      }
    }

    folded.push(f1 + amountToSuffix(a1));
    i += 1;
  }

  if (!isIdentityFaceMap(invMap)) return moves;
  const clean = simplifySequence(folded);
  return clean.length < moves.length ? clean : moves;
}

/**
 * Returns the inverse of a single move ('R' <-> "R'", 'R2' <-> 'R2').
 */
export function oppositeTurn(move) {
  if (move.length === 1) {
    return `${move}'`;
  }
  if (move[1] === '2') {
    return move;
  }
  return move[0];
}

/**
 * Returns the inverse of a move sequence.
 */
export function invertSequence(moves) {
  const result = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) {
    result[moves.length - 1 - i] = oppositeTurn(moves[i]);
  }
  return result;
}

/**
 * Quarter-turn count modulo 4 for a single move: 1 (CW), 2 (180°), 3 (CCW).
 */
export function turnAmount(move) {
  if (move[1] === "'") return 3;
  if (move[1] === '2') return 2;
  return 1;
}

export function amountToSuffix(amount) {
  const mod = ((amount % 4) + 4) % 4;
  if (mod === 1) return '';
  if (mod === 2) return '2';
  if (mod === 3) return "'";
  return '';
}

const AXIS_FACES = Object.freeze([
  ['R', 'L', 'M'],
  ['U', 'D', 'E'],
  ['F', 'B', 'S'],
]);

const AXIS_RANK = Object.freeze({
  R: [0, 0], L: [0, 1], M: [0, 2],
  U: [1, 0], D: [1, 1], E: [1, 2],
  F: [2, 0], B: [2, 1], S: [2, 2],
});

/**
 * Canonicalizes adjacent commuting parallel-layer pairs (R < L < M, U < D < E, F < B < S).
 * Returns a new array without mutating the input.
 */
export function canonicalOrder(seq) {
  const out = seq.slice();
  let swapped = true;
  while (swapped) {
    swapped = false;
    for (let i = 0; i < out.length - 1; i++) {
      const ra = AXIS_RANK[out[i][0]];
      const rb = AXIS_RANK[out[i + 1][0]];
      if (ra && rb && ra[0] === rb[0] && ra[1] > rb[1]) {
        const tmp = out[i];
        out[i] = out[i + 1];
        out[i + 1] = tmp;
        swapped = true;
      }
    }
  }
  return out;
}

/**
 * Single-pass O(N) sequence simplifier: merges commuting parallel-layer runs
 * (R/L/M, U/D/E, F/B/S) via an axis stack, handling arbitrary cascading
 * cancellations and emitting directly in canonical order.
 */
export function simplifySequence(seq) {
  const n = seq.length;
  if (n === 0) return [];

  const stack = []; // entries: { axis, c0, c1, c2 }
  for (let i = 0; i < n; i++) {
    const mv = seq[i];
    const info = AXIS_RANK[mv[0]];
    if (!info) continue;
    const axis = info[0];
    const slot = info[1];
    const amt = turnAmount(mv);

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
    const faces = AXIS_FACES[run.axis];
    if (run.c0 !== 0) out.push(faces[0] + amountToSuffix(run.c0));
    if (run.c1 !== 0) out.push(faces[1] + amountToSuffix(run.c1));
    if (run.c2 !== 0) out.push(faces[2] + amountToSuffix(run.c2));
  }
  return out;
}

export function formatCubeHex(cube) {
  return '0x' + cube.toString(16);
}

/**
 * Parses a hex cube ID (with or without leading 0x). Returns null if invalid.
 */
export function parseCubeHex(text) {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!/^(0x)?[0-9a-fA-F]+$/.test(trimmed)) return null;
  const normalized = trimmed.toLowerCase().startsWith('0x') ? trimmed : `0x${trimmed}`;
  try {
    const val = BigInt(normalized);
    if (val < 0n || val > ALL_BONDS_MASK) return null;
    return val;
  } catch {
    return null;
  }
}

export function formatTwizzleAlg(movesOrExpr) {
  const raw = Array.isArray(movesOrExpr) ? movesOrExpr.join(' ') : String(movesOrExpr);
  return raw.replace(/\)\s*×\s*(\d+)/g, ')$1').replace(/\s+:\s+/g, ': ');
}

export function twizzleUrl(movesOrExpr) {
  const alg = formatTwizzleAlg(movesOrExpr);
  return `https://alpha.twizzle.net/explore/?puzzle=3x3x3&alg=${encodeURIComponent(alg)}`;
}

export function explorerUrl(cube, { ignoreOrientation = false } = {}) {
  const params = new URLSearchParams();
  params.set('id', formatCubeHex(cube));
  if (ignoreOrientation) params.set('ignore_orientation', 'true');
  return `https://joshmermelstein.com/bandaged-cube-explorer/?${params.toString()}`;
}
