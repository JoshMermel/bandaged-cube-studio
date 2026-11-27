// Pure 3x3x3 cubie + center-orientation state simulator, cycle/order/power
// analyzer, and O(26) state inversion & octahedral symmetry conjugation.
//
// Zero DOM dependencies so it runs cleanly in Web Workers and Node tests.

import { FACES, SLICE_FACES, turnAmount } from './cube.js';
import { CUBE_SYMMETRIES, FACE_NORMALS } from './symmetry.js';

export const FACE_COLORS = Object.freeze({
  U: [255, 255, 255], // crisp white (high contrast against muted gray)
  D: [250, 204, 21],  // yellow
  F: [22, 163, 74],   // green
  B: [74, 108, 247],  // blue
  R: [239, 68, 68],   // red
  L: [245, 158, 11],  // orange
});

export const FACE_HEX_COLORS = Object.freeze({
  U: '#e3dede',
  D: '#facc15',
  F: '#16a34a',
  B: '#4a6cf7',
  R: '#ef4444',
  L: '#f59e0b',
});

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function rotateAroundAxis(v, axis, angle) {
  if (angle === 0) return v;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const d = dot(v, axis);
  const cr = cross(axis, v);
  return [
    v[0] * c + cr[0] * s + axis[0] * d * (1 - c),
    v[1] * c + cr[1] * s + axis[1] * d * (1 - c),
    v[2] * c + cr[2] * s + axis[2] * d * (1 - c),
  ];
}

function roundInt3(v) {
  return [Math.round(v[0]), Math.round(v[1]), Math.round(v[2])];
}

function dirFromNormal(n) {
  if (n[0] === 1) return 'R';
  if (n[0] === -1) return 'L';
  if (n[1] === 1) return 'U';
  if (n[1] === -1) return 'D';
  if (n[2] === 1) return 'F';
  return 'B';
}

function moveAngle(move) {
  const amt = turnAmount(move);
  if (amt === 1) return -Math.PI / 2;
  if (amt === 2) return -Math.PI;
  return Math.PI / 2;
}

function posKey3(pos) {
  return `${pos[0]},${pos[1]},${pos[2]}`;
}

export function createSolvedCubies() {
  const cubies = [];
  for (let x = -1; x <= 1; x++) {
    for (let y = -1; y <= 1; y++) {
      for (let z = -1; z <= 1; z++) {
        if (x === 0 && y === 0 && z === 0) continue;
        const stickers = {};
        if (y === 1) stickers.U = 'U';
        if (y === -1) stickers.D = 'D';
        if (z === 1) stickers.F = 'F';
        if (z === -1) stickers.B = 'B';
        if (x === 1) stickers.R = 'R';
        if (x === -1) stickers.L = 'L';
        cubies.push({
          home: [x, y, z],
          pos: [x, y, z],
          stickers,
        });
      }
    }
  }
  return cubies;
}

export function createSolvedCenterOri() {
  return { B: 0, L: 0, U: 0, R: 0, D: 0, F: 0 };
}

export function createSolvedState() {
  return {
    cubies: createSolvedCubies(),
    centerOri: createSolvedCenterOri(),
  };
}

const SOLVED_REFERENCE = createSolvedCubies();
const HOME_INDEX_BY_KEY = new Map(
  SOLVED_REFERENCE.map((c, idx) => [posKey3(c.home), idx]),
);

const DIR_ORDER = Object.freeze(['U', 'D', 'F', 'B', 'R', 'L']);

const SLICE_NORMALS = Object.freeze({
  M: [-1, 0, 0], // follows L
  E: [0, -1, 0], // follows D
  S: [0, 0, 1],  // follows F
});

/**
 * Pure discrete step of the 26 cubies for a single outer or slice move (mutates `cubies`).
 */
export function applyMoveToCubies(cubies, move) {
  const face = move[0];
  const isSlice = SLICE_NORMALS[face] !== undefined;
  const normal = isSlice ? SLICE_NORMALS[face] : FACE_NORMALS[face];
  const targetDot = isSlice ? 0 : 1;
  const angle = moveAngle(move);

  for (let i = 0; i < cubies.length; i++) {
    const cubie = cubies[i];
    if (dot(cubie.pos, normal) !== targetDot) continue;

    cubie.pos = roundInt3(rotateAroundAxis(cubie.pos, normal, angle));

    const nextStickers = {};
    for (const [dir, faceCode] of Object.entries(cubie.stickers)) {
      const oldN = FACE_NORMALS[dir];
      const newN = roundInt3(rotateAroundAxis(oldN, normal, angle));
      nextStickers[dirFromNormal(newN)] = faceCode;
    }
    cubie.stickers = nextStickers;
  }
}

export function applyMoveToState(state, move) {
  applyMoveToCubies(state.cubies, move);
  const face = move[0];
  if (state.centerOri[face] !== undefined) {
    state.centerOri[face] = (state.centerOri[face] + turnAmount(move)) & 3;
  }
  return state;
}

export function applySequenceToCubies(cubies, moves, times = 1) {
  for (let t = 0; t < times; t++) {
    for (let i = 0; i < moves.length; i++) {
      applyMoveToCubies(cubies, moves[i]);
    }
  }
  return cubies;
}

export function applySequenceToState(state, moves, times = 1) {
  for (let t = 0; t < times; t++) {
    for (let i = 0; i < moves.length; i++) {
      applyMoveToState(state, moves[i]);
    }
  }
  return state;
}

export function getCubiesAfterMoves(moves, times = 1) {
  return applySequenceToCubies(createSolvedCubies(), moves, times);
}

export function getStateAfterMoves(moves, times = 1) {
  return applySequenceToState(createSolvedState(), moves, times);
}

/**
 * Standard WCA slot name for a 3D cubie position [x, y, z] in {-1, 0, +1}^3
 * (e.g. [1, 1, 1] -> 'UFR', [0, 1, 1] -> 'UF', [0, 1, 0] -> 'U').
 */
export function cubieSlotName(pos) {
  let name = '';
  if (pos[1] === 1) name += 'U';
  else if (pos[1] === -1) name += 'D';
  if (pos[2] === 1) name += 'F';
  else if (pos[2] === -1) name += 'B';
  if (pos[0] === 1) name += 'R';
  else if (pos[0] === -1) name += 'L';
  return name || 'Core';
}

/**
 * Compose two cube states in O(26): returns State(A followed by B).
 */
export function composeCubeStates(stateA, stateB) {
  const aCubies = stateA.cubies;
  const bCubies = stateB.cubies;
  const outCubies = new Array(aCubies.length);

  for (let i = 0; i < aCubies.length; i++) {
    const ca = aCubies[i];
    const idxA = HOME_INDEX_BY_KEY.get(posKey3(ca.pos));
    const cb = bCubies[idxA];

    const outStickers = {};
    for (const [dirB, srcDirA] of Object.entries(cb.stickers)) {
      outStickers[dirB] = ca.stickers[srcDirA];
    }

    outCubies[i] = {
      home: ca.home,
      pos: cb.pos,
      stickers: outStickers,
    };
  }

  const outCenterOri = {};
  for (const f of FACES) {
    outCenterOri[f] = (stateA.centerOri[f] + stateB.centerOri[f]) & 3;
  }
  return { cubies: outCubies, centerOri: outCenterOri };
}

/**
 * Compute State(A^k) in O(26 * log k) via binary exponentiation.
 */
export function powerCubeState(state, k) {
  if (k <= 0) return createSolvedState();
  if (k === 1) return state;
  let result = null;
  let base = state;
  let exp = k;
  while (exp > 0) {
    if (exp & 1) {
      result = result ? composeCubeStates(result, base) : base;
    }
    exp >>= 1;
    if (exp > 0) {
      base = composeCubeStates(base, base);
    }
  }
  return result;
}

/**
 * Compute State([A, B] = A · B · A' · B') in O(26).
 */
export function commutatorCubeState(stateA, stateB, invA = null, invB = null) {
  const aInv = invA || invertCubeState(stateA);
  const bInv = invB || invertCubeState(stateB);
  return composeCubeStates(
    composeCubeStates(composeCubeStates(stateA, stateB), aInv),
    bInv,
  );
}

/**
 * Compute State([X : A] = X · A · X') in O(26).
 */
export function conjugateByMoveState(stateX, stateA, invX = null) {
  const xInv = invX || invertCubeState(stateX);
  return composeCubeStates(composeCubeStates(stateX, stateA), xInv);
}

/**
 * Compute exact inverse state State(L^-1) in O(26) without re-simulating moves.
 */
export function invertCubeState(state) {
  const invCubies = new Array(state.cubies.length);
  for (let i = 0; i < state.cubies.length; i++) {
    const c = state.cubies[i];
    const targetIdx = HOME_INDEX_BY_KEY.get(posKey3(c.pos));
    const invStickers = {};
    for (const [dir, origFace] of Object.entries(c.stickers)) {
      invStickers[origFace] = dir;
    }
    invCubies[targetIdx] = {
      home: [c.pos[0], c.pos[1], c.pos[2]],
      pos: [c.home[0], c.home[1], c.home[2]],
      stickers: invStickers,
    };
  }

  const invCenterOri = {};
  for (const f of FACES) {
    invCenterOri[f] = (4 - state.centerOri[f]) & 3;
  }
  return { cubies: invCubies, centerOri: invCenterOri };
}

function applyMat3(mat, v) {
  return [
    mat[0][0] * v[0] + mat[0][1] * v[1] + mat[0][2] * v[2],
    mat[1][0] * v[0] + mat[1][1] * v[1] + mat[1][2] * v[2],
    mat[2][0] * v[0] + mat[2][1] * v[1] + mat[2][2] * v[2],
  ];
}

/**
 * Compute exact symmetry-conjugated state g * State(L) * g^-1 in O(26).
 */
export function conjugateCubeState(state, sym) {
  if (sym.isIdentity) return state;

  const mat = sym.mat;
  const fMap = sym.faceMap;
  const outCubies = new Array(state.cubies.length);

  for (let i = 0; i < state.cubies.length; i++) {
    const c = state.cubies[i];
    const newHome = applyMat3(mat, c.home);
    const newPos = applyMat3(mat, c.pos);
    const newIdx = HOME_INDEX_BY_KEY.get(posKey3(newHome));
    const newStickers = {};
    for (const [dir, faceCode] of Object.entries(c.stickers)) {
      newStickers[fMap[dir]] = fMap[faceCode];
    }
    outCubies[newIdx] = {
      home: newHome,
      pos: newPos,
      stickers: newStickers,
    };
  }

  const outCenterOri = {};
  for (const f of FACES) {
    const tf = fMap[f];
    const ori = state.centerOri[f];
    outCenterOri[tf] = sym.isMirror ? (4 - ori) & 3 : ori;
  }
  return { cubies: outCubies, centerOri: outCenterOri };
}

/**
 * Deterministic string key uniquely identifying a 3x3x3 cube state
 * (optionally including the 6 center orientations).
 */
export function serializeCubeState(state, { trackCenters = false } = {}) {
  const parts = new Array(state.cubies.length + (trackCenters ? 1 : 0));
  for (let i = 0; i < state.cubies.length; i++) {
    const c = state.cubies[i];
    let s = `${c.pos[0]}${c.pos[1]}${c.pos[2]}`;
    for (let d = 0; d < DIR_ORDER.length; d++) {
      const dir = DIR_ORDER[d];
      const val = c.stickers[dir];
      if (val !== undefined) s += val;
    }
    parts[i] = s;
  }
  if (trackCenters) {
    parts[state.cubies.length] = FACES.map((f) => state.centerOri[f]).join('');
  }
  return parts.join('|');
}

export function isCubieSolved(cubie) {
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

function formatPartSummary(cycles, inPlaceCount, pieceLetter, inPlaceWord) {
  const parts = [];
  if (cycles.length > 0) {
    parts.push(cycles.map((len) => `${len}${pieceLetter}`).join('+'));
  }
  if (inPlaceCount > 0) {
    parts.push(`${inPlaceCount}${pieceLetter} ${inPlaceWord}`);
  }
  return parts.join(', ');
}

function formatCenterOri(ori) {
  if (ori === 1) return '+90°';
  if (ori === 2) return '180°';
  if (ori === 3) return '-90°';
  return '';
}

/**
 * Compute exact 3x3x3 cycle decomposition (corner/edge cycle lengths + in-place
 * twists/flips + optional center rotations) for a cube state or cubies array.
 */
export function analyzePermutation(stateOrCubies, { trackCenters = false } = {}) {
  const cubies = Array.isArray(stateOrCubies) ? stateOrCubies : stateOrCubies.cubies;
  const centerOri = Array.isArray(stateOrCubies)
    ? createSolvedCenterOri()
    : stateOrCubies.centerOri;

  const perm = new Int8Array(cubies.length);
  for (let i = 0; i < cubies.length; i++) {
    perm[i] = HOME_INDEX_BY_KEY.get(posKey3(cubies[i].pos));
  }

  const visited = new Uint8Array(cubies.length);
  const cornerCycles = [];
  const edgeCycles = [];
  let twistedCorners = 0;
  let flippedEdges = 0;

  for (let i = 0; i < cubies.length; i++) {
    if (visited[i]) continue;
    const h = cubies[i].home;
    const manhattan = Math.abs(h[0]) + Math.abs(h[1]) + Math.abs(h[2]);
    if (manhattan <= 1) {
      visited[i] = 1;
      continue;
    }

    let len = 0;
    let cur = i;
    while (!visited[cur]) {
      visited[cur] = 1;
      cur = perm[cur];
      len++;
    }

    if (len >= 2) {
      if (manhattan === 3) cornerCycles.push(len);
      else edgeCycles.push(len);
    } else if (!isCubieSolved(cubies[i])) {
      if (manhattan === 3) twistedCorners++;
      else flippedEdges++;
    }
  }

  cornerCycles.sort((a, b) => b - a);
  edgeCycles.sort((a, b) => b - a);

  const rotatedCenters = [];
  if (trackCenters) {
    for (const f of ['U', 'R', 'F', 'D', 'L', 'B']) {
      if (centerOri[f] !== 0) {
        rotatedCenters.push({ face: f, ori: centerOri[f] });
      }
    }
  }

  const affectedCorners = cornerCycles.reduce((s, x) => s + x, 0) + twistedCorners;
  const affectedEdges = edgeCycles.reduce((s, x) => s + x, 0) + flippedEdges;
  const affectedCenters = rotatedCenters.length;
  const totalAffected = affectedCorners + affectedEdges + affectedCenters;
  const isIdentity = totalAffected === 0;

  const isPureCenters =
    trackCenters && affectedCenters > 0 && affectedCorners === 0 && affectedEdges === 0;
  const isPureCorners =
    affectedCorners > 0 && affectedEdges === 0 && (!trackCenters || affectedCenters === 0);
  const isPureEdges =
    affectedEdges > 0 && affectedCorners === 0 && (!trackCenters || affectedCenters === 0);
  const isPureOrientation =
    !isIdentity &&
    !isPureCenters &&
    cornerCycles.length === 0 &&
    edgeCycles.length === 0;

  const cText = formatPartSummary(cornerCycles, twistedCorners, 'C', 'twist');
  const eText = formatPartSummary(edgeCycles, flippedEdges, 'E', 'flip');
  const ctrText =
    rotatedCenters.length > 0
      ? rotatedCenters.map(({ face, ori }) => `${face} ${formatCenterOri(ori)}`).join(', ')
      : '';

  const summary = isIdentity
    ? 'Identity'
    : [cText, eText, ctrText].filter(Boolean).join(' · ');

  return {
    isIdentity,
    cornerCycles,
    twistedCorners,
    edgeCycles,
    flippedEdges,
    rotatedCenters,
    affectedCorners,
    affectedEdges,
    affectedCenters,
    totalAffected,
    movedCorners: affectedCorners,
    movedEdges: affectedEdges,
    isPureCorners,
    isPureEdges,
    isPureCenters,
    isPureOrientation,
    summary,
  };
}

/**
 * Pure simulation helper: analyzes the 3x3x3 piece effect of a move sequence.
 */
export function analyzeCubeEffect(moves, { trackCenters = false } = {}) {
  return analyzePermutation(getStateAfterMoves(moves, 1), { trackCenters });
}

/**
 * Compute exact order of `moves` in the 3x3x3 group (or supercube group when
 * `trackCenters` is true; max supercube order is 2520) and analyze every
 * proper divisor power `L^d` where cycles cancel or simplify.
 */
export function analyzeLoopPowers(moves, { trackCenters = false } = {}) {
  const MAX_ORDER = trackCenters ? 2520 : 1260;
  const state = createSolvedState();
  let order = 0;
  let baseAnalysis = null;

  for (let k = 1; k <= MAX_ORDER; k++) {
    applySequenceToState(state, moves, 1);
    const analysis = analyzePermutation(state, { trackCenters });
    if (k === 1) {
      baseAnalysis = analysis;
    }
    if (analysis.isIdentity) {
      order = k;
      break;
    }
  }

  if (order <= 1) {
    const fallback = baseAnalysis || analyzePermutation(createSolvedState(), { trackCenters });
    return {
      order: order || 1,
      base: fallback,
      powers: [
        {
          power: 1,
          analysis: fallback,
          cancels: false,
          isPure: false,
        },
      ],
    };
  }

  const divisors = [];
  for (let d = 1; d < order; d++) {
    if (order % d === 0) divisors.push(d);
  }

  const powers = [];
  const iterState = createSolvedState();
  let currentK = 0;

  for (const d of divisors) {
    applySequenceToState(iterState, moves, d - currentK);
    currentK = d;
    const analysis = analyzePermutation(iterState, { trackCenters });
    const cancels =
      d > 1 &&
      (analysis.totalAffected < baseAnalysis.totalAffected ||
        analysis.affectedCorners < baseAnalysis.affectedCorners ||
        analysis.affectedEdges < baseAnalysis.affectedEdges ||
        analysis.affectedCenters < baseAnalysis.affectedCenters ||
        analysis.summary !== baseAnalysis.summary);
    const isPure =
      analysis.isPureCorners ||
      analysis.isPureEdges ||
      analysis.isPureCenters ||
      analysis.isPureOrientation;

    if (d === 1 || cancels) {
      powers.push({
        power: d,
        analysis,
        cancels,
        isPure,
      });
    }
  }

  return {
    order,
    base: baseAnalysis,
    powers,
  };
}

// ============================================================================
// Fast Compact 26-Cubie Typed-Array State Engine (Zero-GC Hot Path)
// ============================================================================
// Each cubie i in [0..25] has:
//   perm[i] in [0..25]: destination slot index of cubie i
//   rot[i]  in [0..23]: proper 3D rotation matrix index in SO(3) ∩ O_h (0 = I)
//
// Because corners (3 stickers) and edges (2 orthogonal stickers) uniquely
// determine a proper 3D rotation in SO(3), (perm, rot) is a 100% lossless
// representation of the 3x3x3 cubie + center-position state, ~100x faster
// than object/string-keyed state composition.

function mat3Key(m) {
  return `${m[0][0]},${m[0][1]},${m[0][2]},${m[1][0]},${m[1][1]},${m[1][2]},${m[2][0]},${m[2][1]},${m[2][2]}`;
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

const PROPER_ROT_MATS = (() => {
  const rots = CUBE_SYMMETRIES.filter((s) => !s.isMirror);
  const idIdx = rots.findIndex((s) => s.isIdentity);
  if (idIdx > 0) {
    const tmp = rots[0];
    rots[0] = rots[idIdx];
    rots[idIdx] = tmp;
  }
  return rots.map((s) => s.mat);
})();

const ROT_INDEX_BY_KEY = new Map(PROPER_ROT_MATS.map((m, idx) => [mat3Key(m), idx]));

// ROT_MUL[rA * 24 + rB] = index of (mat(rB) * mat(rA)), i.e. apply rA then rB
const ROT_MUL = new Uint8Array(24 * 24);
const ROT_INV = new Uint8Array(24);
for (let a = 0; a < 24; a++) {
  ROT_INV[a] = ROT_INDEX_BY_KEY.get(mat3Key(transposeMat3(PROPER_ROT_MATS[a])));
  for (let b = 0; b < 24; b++) {
    ROT_MUL[a * 24 + b] = ROT_INDEX_BY_KEY.get(
      mat3Key(mulMat3(PROPER_ROT_MATS[b], PROPER_ROT_MATS[a])),
    );
  }
}

const SYM_CUBIE_PERM = new Array(CUBE_SYMMETRIES.length);
const SYM_ROT_CONJ = new Array(CUBE_SYMMETRIES.length);
for (let s = 0; s < CUBE_SYMMETRIES.length; s++) {
  const sym = CUBE_SYMMETRIES[s];
  const m = sym.mat;
  const mT = transposeMat3(m);
  const cPerm = new Uint8Array(26);
  for (let i = 0; i < 26; i++) {
    const np = applyMat3(m, SOLVED_REFERENCE[i].home);
    cPerm[i] = HOME_INDEX_BY_KEY.get(posKey3(np));
  }
  const rConj = new Uint8Array(24);
  for (let r = 0; r < 24; r++) {
    const conj = mulMat3(mulMat3(m, PROPER_ROT_MATS[r]), mT);
    rConj[r] = ROT_INDEX_BY_KEY.get(mat3Key(conj));
  }
  SYM_CUBIE_PERM[sym.id] = cPerm;
  SYM_ROT_CONJ[sym.id] = rConj;
}

export const CUBIE_MANHATTAN = new Uint8Array(
  SOLVED_REFERENCE.map((c) => Math.abs(c.home[0]) + Math.abs(c.home[1]) + Math.abs(c.home[2])),
);

// For each of the 24 proper cube rotations r and axis ax in {0:X, 1:Y, 2:Z}:
//   0 = preserves axis AND keeps the two perpendicular axes unswapped
//   1 = preserves axis AND swaps the two perpendicular axes (90° roll around ax)
//   2 = rotates axis onto a different axis
export const COMPACT_ROT_AXIS_ROLL = (() => {
  const table = new Uint8Array(24 * 3);
  for (let r = 0; r < 24; r++) {
    const m = PROPER_ROT_MATS[r];
    for (let ax = 0; ax < 3; ax++) {
      if (m[ax][ax] === 0) {
        table[r * 3 + ax] = 2;
      } else {
        const p1 = (ax + 1) % 3;
        table[r * 3 + ax] = m[p1][p1] === 0 ? 1 : 0;
      }
    }
  }
  return table;
})();

// Exact standard U/D corner twist mod 3 for each (rotIdx in 0..23, destChirality in {0:+, 1:-}):
// Measures where the U/D sticker (axis 1) lands relative to clockwise order around the destination corner.
export const COMPACT_CORNER_TWIST = (() => {
  const table = new Uint8Array(24 * 2);
  for (let r = 0; r < 24; r++) {
    const m = PROPER_ROT_MATS[r];
    // Column 1 of m is the image of the Y (U/D) unit vector
    if (m[1][1] !== 0) {
      table[r * 2 + 0] = 0;
      table[r * 2 + 1] = 0;
    } else if (m[0][1] !== 0) {
      // Y -> X: CW (+1) at chirality +1 (e.g. UFR), CCW (2) at chirality -1 (e.g. UFL)
      table[r * 2 + 0] = 1;
      table[r * 2 + 1] = 2;
    } else {
      // Y -> Z: CCW (2) at chirality +1, CW (+1) at chirality -1
      table[r * 2 + 0] = 2;
      table[r * 2 + 1] = 1;
    }
  }
  return table;
})();

export const CUBIE_CHIRALITY = new Uint8Array(
  SOLVED_REFERENCE.map((c) => (c.home[0] * c.home[1] * c.home[2] > 0 ? 0 : 1)),
);
const COMPACT_CENTER_INDICES = [];
const COMPACT_NONCENTER_INDICES = [];
for (let i = 0; i < 26; i++) {
  if (CUBIE_MANHATTAN[i] === 1) COMPACT_CENTER_INDICES.push(i);
  else COMPACT_NONCENTER_INDICES.push(i);
}

const IDENTITY_PERM = new Uint8Array(26);
const IDENTITY_ROT = new Uint8Array(26);
for (let i = 0; i < 26; i++) IDENTITY_PERM[i] = i;

export const COMPACT_IDENTITY = Object.freeze({
  perm: IDENTITY_PERM,
  rot: IDENTITY_ROT,
});

function buildMoveCompact(move) {
  const face = move[0];
  const isSlice = SLICE_NORMALS[face] !== undefined;
  const normal = isSlice ? SLICE_NORMALS[face] : FACE_NORMALS[face];
  const targetDot = isSlice ? 0 : 1;
  const angle = moveAngle(move);

  const e0 = roundInt3(rotateAroundAxis([1, 0, 0], normal, angle));
  const e1 = roundInt3(rotateAroundAxis([0, 1, 0], normal, angle));
  const e2 = roundInt3(rotateAroundAxis([0, 0, 1], normal, angle));
  const rMat = [
    [e0[0], e1[0], e2[0]],
    [e0[1], e1[1], e2[1]],
    [e0[2], e1[2], e2[2]],
  ];
  const rIdx = ROT_INDEX_BY_KEY.get(mat3Key(rMat));

  const perm = new Uint8Array(26);
  const rot = new Uint8Array(26);
  for (let i = 0; i < 26; i++) {
    const h = SOLVED_REFERENCE[i].home;
    if (dot(h, normal) === targetDot) {
      const np = applyMat3(rMat, h);
      perm[i] = HOME_INDEX_BY_KEY.get(posKey3(np));
      rot[i] = rIdx;
    } else {
      perm[i] = i;
      rot[i] = 0;
    }
  }
  return Object.freeze({ perm, rot });
}

const COMPACT_MOVES = Object.freeze(
  Object.fromEntries(
    [...FACES, ...SLICE_FACES].flatMap((f) => [
      [f, buildMoveCompact(f)],
      [`${f}2`, buildMoveCompact(`${f}2`)],
      [`${f}'`, buildMoveCompact(`${f}'`)],
    ]),
  ),
);

export function composeCompact(a, b) {
  const aP = a.perm;
  const aR = a.rot;
  const bP = b.perm;
  const bR = b.rot;
  const perm = new Uint8Array(26);
  const rot = new Uint8Array(26);
  for (let i = 0; i < 26; i++) {
    const p = aP[i];
    perm[i] = bP[p];
    rot[i] = ROT_MUL[aR[i] * 24 + bR[p]];
  }
  return { perm, rot };
}

export function invertCompact(a) {
  const aP = a.perm;
  const aR = a.rot;
  const perm = new Uint8Array(26);
  const rot = new Uint8Array(26);
  for (let i = 0; i < 26; i++) {
    const p = aP[i];
    perm[p] = i;
    rot[p] = ROT_INV[aR[i]];
  }
  return { perm, rot };
}

export function commutatorCompact(a, b, invA = null, invB = null) {
  const aI = invA || invertCompact(a);
  const bI = invB || invertCompact(b);
  const aP = a.perm, aR = a.rot;
  const bP = b.perm, bR = b.rot;
  const aiP = aI.perm, aiR = aI.rot;
  const biP = bI.perm, biR = bI.rot;

  const perm = new Uint8Array(26);
  const rot = new Uint8Array(26);
  for (let i = 0; i < 26; i++) {
    const p1 = aP[i];
    const p2 = bP[p1];
    const p3 = aiP[p2];
    perm[i] = biP[p3];
    let r = ROT_MUL[aR[i] * 24 + bR[p1]];
    r = ROT_MUL[r * 24 + aiR[p2]];
    rot[i] = ROT_MUL[r * 24 + biR[p3]];
  }
  return { perm, rot };
}

export function conjugateByCompact(x, a, invX = null) {
  const xI = invX || invertCompact(x);
  const xP = x.perm, xR = x.rot;
  const aP = a.perm, aR = a.rot;
  const xiP = xI.perm, xiR = xI.rot;
  const perm = new Uint8Array(26);
  const rot = new Uint8Array(26);
  for (let i = 0; i < 26; i++) {
    const p1 = xP[i];
    const p2 = aP[p1];
    perm[i] = xiP[p2];
    const r1 = ROT_MUL[xR[i] * 24 + aR[p1]];
    rot[i] = ROT_MUL[r1 * 24 + xiR[p2]];
  }
  return { perm, rot };
}

export function powerCompact(state, k) {
  if (k <= 0) return COMPACT_IDENTITY;
  if (k === 1) return state;
  let result = null;
  let base = state;
  let exp = k;
  while (exp > 0) {
    if (exp & 1) {
      result = result ? composeCompact(result, base) : base;
    }
    exp >>= 1;
    if (exp > 0) {
      base = composeCompact(base, base);
    }
  }
  return result;
}

export function conjugateCompactSym(state, sym) {
  if (sym.isIdentity) return state;
  const sPerm = SYM_CUBIE_PERM[sym.id];
  const sConj = SYM_ROT_CONJ[sym.id];
  const aP = state.perm;
  const aR = state.rot;
  const perm = new Uint8Array(26);
  const rot = new Uint8Array(26);
  for (let i = 0; i < 26; i++) {
    const ni = sPerm[i];
    perm[ni] = sPerm[aP[i]];
    rot[ni] = sConj[aR[i]];
  }
  return { perm, rot };
}

export function getCompactStateAfterMoves(moves) {
  if (moves.length === 0) return COMPACT_IDENTITY;
  let cur = COMPACT_MOVES[moves[0]];
  for (let i = 1; i < moves.length; i++) {
    cur = composeCompact(cur, COMPACT_MOVES[moves[i]]);
  }
  return cur;
}

export function areCompactCentersHome(state) {
  const p = state.perm;
  for (let i = 0; i < 6; i++) {
    const idx = COMPACT_CENTER_INDICES[i];
    if (p[idx] !== idx) return false;
  }
  return true;
}

const _serBuf = new Array(26);
export function serializeCompact(state) {
  const p = state.perm;
  const r = state.rot;
  let out = 0;
  for (let i = 0; i < 20; i++) {
    const idx = COMPACT_NONCENTER_INDICES[i];
    _serBuf[out++] = ((p[idx] << 5) | r[idx]) + 32;
  }
  for (let i = 0; i < 6; i++) {
    const idx = COMPACT_CENTER_INDICES[i];
    _serBuf[out++] = p[idx] + 32;
  }
  return String.fromCharCode.apply(null, _serBuf);
}

function gcdInt(a, b) {
  while (b !== 0) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a;
}

const _orderVis = new Uint8Array(26);
export function computeCompactOrder(state, maxOrder = 60) {
  const p = state.perm;
  const r = state.rot;
  _orderVis.fill(0);

  let order = 1;
  const cycleOrders = [];

  for (let i = 0; i < 26; i++) {
    if (_orderVis[i]) continue;
    const m = CUBIE_MANHATTAN[i];
    if (m === 1) {
      _orderVis[i] = 1;
      if (p[i] !== i) {
        let clen = 1;
        let cur = p[i];
        while (cur !== i) {
          _orderVis[cur] = 1;
          cur = p[cur];
          clen++;
        }
        cycleOrders.push(clen);
        order = (order / gcdInt(order, clen)) * clen;
        if (order > maxOrder) return { order: 0, cycleOrders };
      }
      continue;
    }

    _orderVis[i] = 1;
    let len = 1;
    let cur = p[i];
    let accRot = r[i];
    while (cur !== i) {
      _orderVis[cur] = 1;
      accRot = ROT_MUL[accRot * 24 + r[cur]];
      cur = p[cur];
      len++;
    }

    const cycOrd = accRot === 0 ? len : len * (m === 2 ? 2 : 3);
    if (cycOrd > 1) {
      cycleOrders.push(cycOrd);
      order = (order / gcdInt(order, cycOrd)) * cycOrd;
      if (order > maxOrder) return { order: 0, cycleOrders };
    }
  }

  return { order, cycleOrders };
}
