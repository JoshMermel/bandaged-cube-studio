// Targeted Algorithm Finder ("Cycle Hunter") for 3x3x3, 4x4x4, and 5x5x5 bandaged cubes.
// Supports 5 atomic endgame patterns:
//   - 3-cycle:   A -> B -> C
//   - 2-swap:    A <-> B (wing/center parity, or corner/edge swaps with relaxed Preserve)
//   - 2+2-swap:  A <-> B and C <-> D (same-class or cross-class parity)
//   - 2-flip:    A <-> flip, B <-> flip (edges / midges)
//   - 2-twist:   A CW, B CCW (corners)
//
// Tiered hunt strategy:
//   0. Instant feasibility diagnostics (fixed pieces, orbits, GF(2) parity, orientation reachability)
//   1. Symmetry-expanded pool lookup (direct hits, inverses, small powers)
//   2. Targeted conjugate BFS [S : baseAlg] over legal setup paths S (including shape-shifting setups)
//   3. Targeted commutator search [A, B] touching the requested pieces
//   4. Meet-in-the-middle 2-alg composition (cancels side effects on preserved pieces)

import {
  ALL_MOVES,
  CANONICAL_FORBIDDEN_AFTER,
  canDoTurn,
  doTurn,
  expandSlicesToOuterMoves,
  foldOuterPairsToSlices,
  formatCubeHex,
  getUnblockedFaces,
  invertSequence,
  simplifySequence,
} from './cube.js';
import {
  COMPACT_CORNER_TWIST,
  COMPACT_IDENTITY,
  CUBIE_CHIRALITY,
  commutatorCompact,
  composeCompact,
  conjugateByCompact,
  conjugateCompactSym,
  getCompactStateAfterMoves,
  invertCompact,
  powerCompact,
} from './cubie.js';
import { analyzePieceState, decomposeBandagedPieces } from './guide.js';
import {
  CUBE_SYMMETRIES,
  applySymmetryToExpr,
  applySymmetryToSequence,
  buildPieceNameSymMap,
} from './symmetry.js';

import {
  CANONICAL_FORBIDDEN_AFTER_4,
  CUTS_4,
  INNER_SLICES_4,
  canDoTurn4,
  doTurn4,
  formatCubeHex4,
  invertSequence4,
  moveBase4,
  simplifySequence4,
} from './4x4/cube4.js';
import {
  CENTER_HOME_FACE_4,
  COMPACT_CORNER_TWIST_4,
  COMPACT_IDENTITY_4,
  COMPACT_MOVES_4,
  CUBIE_CHIRALITY_4,
  CUBIE_COUNT_4,
  commutatorCompact4,
  composeCompact4,
  conjugateByCompact4,
  conjugateCompactSym4,
  getCompactStateAfterMoves4,
  invertCompact4,
  powerCompact4,
} from './4x4/cubie4.js';
import { analyzeCompactPieceState4, decomposeBandagedPieces4 } from './4x4/guide4.js';
import {
  CUBE_SYMMETRIES_4,
  applySymmetryToExpr4,
  applySymmetryToSequence4,
  buildPieceNameSymMap4,
} from './4x4/symmetry4.js';

import {
  ALL_BASE_MOVES_5,
  CANONICAL_FORBIDDEN_AFTER_5,
  canDoTurn5,
  doTurn5,
  formatCubeHex5,
  invertSequence5,
  moveBase5,
  simplifySequence5,
} from './5x5/cube5.js';
import {
  CENTER_HOME_FACE_5,
  COMPACT_CORNER_TWIST_5,
  COMPACT_IDENTITY_5,
  COMPACT_MOVES_5,
  CUBIE_CHIRALITY_5,
  CUBIE_COUNT_5,
  commutatorCompact5,
  composeCompact5,
  conjugateByCompact5,
  conjugateCompactSym5,
  getCompactStateAfterMoves5,
  invertCompact5,
  powerCompact5,
} from './5x5/cubie5.js';
import { analyzeCompactPieceState5, decomposeBandagedPieces5 } from './5x5/guide5.js';
import {
  CUBE_SYMMETRIES_5,
  applySymmetryToExpr5,
  applySymmetryToSequence5,
  buildPieceNameSymMap5,
} from './5x5/symmetry5.js';

const COMPACT_MOVES_3 = Object.freeze(
  Object.fromEntries(ALL_MOVES.map((m) => [m, getCompactStateAfterMoves([m])])),
);

const SETUP_BASES_4 = Object.freeze([...CUTS_4, ...INNER_SLICES_4]);
const SUFFIXES = Object.freeze(['', "'", '2']);

function normalizeForbiddenMap(raw) {
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v instanceof Set) out[k] = v;
    else if (Array.isArray(v)) out[k] = new Set(v);
    else if (typeof v === 'string') out[k] = new Set([v]);
  }
  return out;
}

const FORBIDDEN_3 = normalizeForbiddenMap(CANONICAL_FORBIDDEN_AFTER);
const FORBIDDEN_4 = normalizeForbiddenMap(CANONICAL_FORBIDDEN_AFTER_4);
const FORBIDDEN_5 = normalizeForbiddenMap(CANONICAL_FORBIDDEN_AFTER_5);

function buildAdapter(puzzleId) {
  if (puzzleId === '4x4') {
    return {
      puzzleId: '4x4',
      cubieCount: CUBIE_COUNT_4,
      identity: COMPACT_IDENTITY_4,
      symmetries: CUBE_SYMMETRIES_4,
      formatHex: formatCubeHex4,
      decompose: decomposeBandagedPieces4,
      analyzeState: analyzeCompactPieceState4,
      moveBase: moveBase4,
      forbiddenAfter: FORBIDDEN_4,
      canDoTurn: canDoTurn4,
      doTurn: doTurn4,
      invertMoves: invertSequence4,
      simplifyMoves: simplifySequence4,
      applySymToMoves: (moves, sym) => applySymmetryToSequence4(moves, sym),
      applySymToExpr: (expr, sym) => applySymmetryToExpr4(expr, sym),
      buildNameSymMap: (cubieKeysByName, sym) => buildPieceNameSymMap4(cubieKeysByName, sym),
      getMoveCompact: (mv) => COMPACT_MOVES_4[mv],
      getCompact: (moves) => getCompactStateAfterMoves4(moves),
      compose: composeCompact4,
      invert: invertCompact4,
      power: powerCompact4,
      commutator: commutatorCompact4,
      conjugateBy: conjugateByCompact4,
      conjugateSym: (state, sym) => conjugateCompactSym4(state, sym),
      cornerTwist: (state, ci) =>
        COMPACT_CORNER_TWIST_4[state.rot[ci] * 2 + CUBIE_CHIRALITY_4[state.perm[ci]]],
      isCenterPiece: (p) => p.kind === 'center' || Boolean(p.isPureCenterBlock),
      centerHomeFace: (ci) => CENTER_HOME_FACE_4[ci],
      getSetupBases(cube) {
        const out = [];
        for (let i = 0; i < SETUP_BASES_4.length; i++) {
          const b = SETUP_BASES_4[i];
          if (canDoTurn4(cube, b)) out.push(b);
        }
        return out;
      },
      isSequenceLegal(startCube, moves) {
        let cur = startCube;
        for (let i = 0; i < moves.length; i++) {
          const mv = moves[i];
          if (!canDoTurn4(cur, mv)) return { legal: false, endCube: cur };
          cur = doTurn4(cur, mv);
        }
        return { legal: true, endCube: cur };
      },
      formatExprForDisplay: (moves) => moves.join(' '),
    };
  }

  if (puzzleId === '5x5') {
    return {
      puzzleId: '5x5',
      cubieCount: CUBIE_COUNT_5,
      identity: COMPACT_IDENTITY_5,
      symmetries: CUBE_SYMMETRIES_5,
      formatHex: formatCubeHex5,
      decompose: decomposeBandagedPieces5,
      analyzeState: analyzeCompactPieceState5,
      moveBase: moveBase5,
      forbiddenAfter: FORBIDDEN_5,
      canDoTurn: canDoTurn5,
      doTurn: doTurn5,
      invertMoves: invertSequence5,
      simplifyMoves: simplifySequence5,
      applySymToMoves: (moves, sym) => applySymmetryToSequence5(moves, sym),
      applySymToExpr: (expr, sym) => applySymmetryToExpr5(expr, sym),
      buildNameSymMap: (cubieKeysByName, sym) => buildPieceNameSymMap5(cubieKeysByName, sym),
      getMoveCompact: (mv) => COMPACT_MOVES_5[mv],
      getCompact: (moves) => getCompactStateAfterMoves5(moves),
      compose: composeCompact5,
      invert: invertCompact5,
      power: powerCompact5,
      commutator: commutatorCompact5,
      conjugateBy: conjugateByCompact5,
      conjugateSym: (state, sym) => conjugateCompactSym5(state, sym),
      cornerTwist: (state, ci) =>
        COMPACT_CORNER_TWIST_5[state.rot[ci] * 2 + CUBIE_CHIRALITY_5[state.perm[ci]]],
      isCenterPiece: (p) =>
        p.kind === 'xcenter' || p.kind === 'tcenter' || Boolean(p.isMonoCenter),
      centerHomeFace: (ci) => CENTER_HOME_FACE_5[ci],
      getSetupBases(cube) {
        const out = [];
        for (let i = 0; i < ALL_BASE_MOVES_5.length; i++) {
          const b = ALL_BASE_MOVES_5[i];
          if (canDoTurn5(cube, b)) out.push(b);
        }
        return out;
      },
      isSequenceLegal(startCube, moves) {
        let cur = startCube;
        for (let i = 0; i < moves.length; i++) {
          const mv = moves[i];
          if (!canDoTurn5(cur, mv)) return { legal: false, endCube: cur };
          cur = doTurn5(cur, mv);
        }
        return { legal: true, endCube: cur };
      },
      formatExprForDisplay: (moves) => moves.join(' '),
    };
  }

  // 3x3x3
  return {
    puzzleId: '3x3',
    cubieCount: 26,
    identity: COMPACT_IDENTITY,
    symmetries: CUBE_SYMMETRIES,
    formatHex: formatCubeHex,
    decompose: decomposeBandagedPieces,
    analyzeState: analyzePieceState,
    moveBase: (mv) => mv[0],
    forbiddenAfter: FORBIDDEN_3,
    canDoTurn,
    doTurn,
    invertMoves: invertSequence,
    simplifyMoves: (moves) => {
      const exp = expandSlicesToOuterMoves(moves, { simplify: true });
      return exp.moves;
    },
    applySymToMoves: (moves, sym) => applySymmetryToSequence(moves, sym),
    applySymToExpr: (expr, sym) => applySymmetryToExpr(expr, sym),
    buildNameSymMap: (cubieKeysByName, sym) => buildPieceNameSymMap(cubieKeysByName, sym),
    getMoveCompact: (mv) => COMPACT_MOVES_3[mv],
    getCompact: (moves) => {
      const exp = expandSlicesToOuterMoves(moves, { simplify: true });
      return getCompactStateAfterMoves(exp.moves);
    },
    compose: composeCompact,
    invert: invertCompact,
    power: powerCompact,
    commutator: commutatorCompact,
    conjugateBy: conjugateByCompact,
    conjugateSym: (state, sym) => conjugateCompactSym(state, sym),
    cornerTwist: (state, ci) =>
      COMPACT_CORNER_TWIST[state.rot[ci] * 2 + CUBIE_CHIRALITY[state.perm[ci]]],
    isCenterPiece: () => false,
    centerHomeFace: () => -1,
    getSetupBases(cube) {
      return getUnblockedFaces(cube);
    },
    isSequenceLegal(startCube, moves) {
      const exp = expandSlicesToOuterMoves(moves, { simplify: false });
      const seq = exp.moves;
      let cur = startCube;
      for (let i = 0; i < seq.length; i++) {
        const mv = seq[i];
        if (!canDoTurn(cur, mv)) return { legal: false, endCube: cur };
        cur = doTurn(cur, mv);
      }
      return { legal: true, endCube: cur };
    },
    formatExprForDisplay: (moves) => foldOuterPairsToSlices(moves).join(' '),
  };
}

function resolveCanonicalCube(cube, guideData) {
  if (guideData && guideData.cubeHex) {
    try {
      return BigInt(guideData.cubeHex);
    } catch {
      return cube;
    }
  }
  return cube;
}

/**
 * Compute piece orbits, movability, flip/twist reachability, and GF(2) stage parity
 * basis from the symmetry-expanded guide candidate pool.
 */
function analyzePuzzleMovability(A, cube, guideData) {
  const decomp = A.decompose(cube);
  const { pieces, pieceByCubieIdx } = decomp;
  const nPieces = pieces.length;

  const pieceByName = new Map();
  for (let i = 0; i < nPieces; i++) {
    pieceByName.set(pieces[i].name, pieces[i]);
  }

  const parent = new Int32Array(nPieces);
  for (let i = 0; i < nPieces; i++) parent[i] = i;
  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const movedFlag = new Uint8Array(nPieces);
  const orientFlag = new Uint8Array(nPieces);

  const autSymIds = (guideData && guideData.autSymIds) || [0];
  const autSyms = autSymIds.map((id) => A.symmetries[id]).filter(Boolean);
  if (autSyms.length === 0) autSyms.push(A.symmetries[0]);

  const stageKeys = Object.keys((guideData && guideData.stageMeta) || {});
  const stageIdxByKey = new Map();
  stageKeys.forEach((k, idx) => stageIdxByKey.set(k, idx));

  // GF(2) parity basis across non-center stages (bit i = odd perm on stageKeys[i])
  const nonCenterStageMask = new Uint8Array(stageKeys.length);
  for (let i = 0; i < stageKeys.length; i++) {
    const sk = stageKeys[i];
    const sample = pieces.find((p) => p.groupKey === sk);
    nonCenterStageMask[i] = sample && !A.isCenterPiece(sample) ? 1 : 0;
  }

  const parityBasis = [];
  const insertGF2 = (vec) => {
    let v = vec;
    for (let i = 0; i < parityBasis.length; i++) {
      const b = parityBasis[i];
      if ((v ^ b) < v) v ^= b;
    }
    if (v === 0) return;
    parityBasis.push(v);
    parityBasis.sort((a, b) => b - a);
  };

  // Build merged pieceCubieKeysByName for fast O(1) Aut(cube) name mapping
  const mergedKeysByName = {};
  for (let i = 0; i < stageKeys.length; i++) {
    const m = guideData.stageMeta[stageKeys[i]]?.pieceCubieKeysByName;
    if (m) Object.assign(mergedKeysByName, m);
  }
  const hasSymKeys = Object.keys(mergedKeysByName).length > 0;
  const nameMaps = autSyms.map((sym, idx) =>
    idx === 0 || !hasSymKeys ? null : A.buildNameSymMap(mergedKeysByName, sym),
  );

  const candidates = (guideData && guideData.candidates) || [];

  for (let ci = 0; ci < candidates.length; ci++) {
    const cand = candidates[ci];
    if (!cand || !cand.groupEffects) continue;
    const geMap = cand.groupEffects;

    let parityVec = 0;
    for (let si = 0; si < stageKeys.length; si++) {
      const sk = stageKeys[si];
      const ge = geMap[sk];
      if (!ge || !ge.affectedCount) continue;

      if (nonCenterStageMask[si] && ge.cycles) {
        let odd = 0;
        for (let k = 0; k < ge.cycles.length; k++) {
          odd ^= (ge.cycles[k].length - 1) & 1;
        }
        if (odd) parityVec ^= 1 << si;
      }

      for (let symIdx = 0; symIdx < autSyms.length; symIdx++) {
        const nm = nameMaps[symIdx];
        const mapName = (n) => (nm && nm[n]) || n;
        if (ge.cycles) {
          for (let k = 0; k < ge.cycles.length; k++) {
            const cyc = ge.cycles[k];
            if (cyc.length < 2) continue;
            const p0 = pieceByName.get(mapName(cyc[0]));
            if (!p0) continue;
            movedFlag[p0.id] = 1;
            for (let j = 1; j < cyc.length; j++) {
              const pj = pieceByName.get(mapName(cyc[j]));
              if (!pj) continue;
              movedFlag[pj.id] = 1;
              union(p0.id, pj.id);
            }
          }
        }
        if (ge.inPlace) {
          for (let k = 0; k < ge.inPlace.length; k++) {
            const p = pieceByName.get(mapName(ge.inPlace[k]));
            if (!p) continue;
            movedFlag[p.id] = 1;
            orientFlag[p.id] = 1;
          }
        }
      }
    }
    if (parityVec !== 0) insertGF2(parityVec);
  }

  // Propagate orientFlag across orbits (if one piece in an orbit can flip/twist,
  // conjugating by an orbit-carrying path lets any piece in the orbit flip/twist)
  const orbitHasOrient = new Map();
  for (let pi = 0; pi < nPieces; pi++) {
    if (orientFlag[pi]) orbitHasOrient.set(find(pi), true);
  }
  for (let pi = 0; pi < nPieces; pi++) {
    if (orbitHasOrient.get(find(pi))) orientFlag[pi] = 1;
  }

  return {
    decomp,
    pieceByName,
    autSyms,
    candidates,
    findOrbit: find,
    movedFlag,
    orientFlag,
    stageKeys,
    stageIdxByKey,
    nonCenterStageMask,
    parityBasis,
  };
}

/**
 * Build the UI catalog of movable pieces, stages, orbits, and supported operations
 * for the current solved puzzle + guideData.
 */
export function buildFinderCatalog(puzzleId, inputCube, guideData) {
  const A = buildAdapter(puzzleId);
  const cube = resolveCanonicalCube(inputCube, guideData);

  if (!guideData || guideData.status !== 'ready') {
    return {
      status: guideData?.status || 'pending',
      reason: guideData?.reason || 'Waiting for puzzle analysis…',
      cubeHex: A.formatHex(cube),
      stages: [],
      supportedOps: [],
    };
  }

  const info = analyzePuzzleMovability(A, cube, guideData);
  const { decomp, findOrbit, movedFlag, orientFlag } = info;
  const order = guideData.defaultStageOrder || Object.keys(guideData.stageMeta || {});

  const stages = [];
  let has3CycleStage = false;
  let has2SwapStage = false;
  let has2FlipStage = false;
  let has2TwistStage = false;

  for (let i = 0; i < order.length; i++) {
    const sk = order[i];
    const meta = guideData.stageMeta[sk];
    if (!meta) continue;

    const stagePieces = [];
    for (let pi = 0; pi < decomp.pieces.length; pi++) {
      const p = decomp.pieces[pi];
      if (p.groupKey !== sk) continue;
      if (!movedFlag[pi]) continue;
      stagePieces.push({
        id: p.id,
        name: p.name,
        kind: p.kind,
        anchorCubieIdx: p.anchorCubieIdx,
        cubieIndices: p.cubieIndices,
        orbitId: findOrbit(pi),
        canOrient: Boolean(orientFlag[pi]),
      });
    }
    if (stagePieces.length === 0) continue;

    // Group pieces by orbit size to check if >=2 or >=3 share an orbit
    const orbitCounts = new Map();
    for (const sp of stagePieces) {
      orbitCounts.set(sp.orbitId, (orbitCounts.get(sp.orbitId) || 0) + 1);
    }
    let maxOrbitSize = 0;
    for (const cnt of orbitCounts.values()) {
      if (cnt > maxOrbitSize) maxOrbitSize = cnt;
    }

    const samplePiece = decomp.pieces[stagePieces[0].id];
    const isCenterLike = A.isCenterPiece(samplePiece);
    const isFlippableKind =
      samplePiece.kind === 'edge' || samplePiece.kind === 'midge';
    const isTwistableKind = samplePiece.kind === 'corner';
    const canFlip =
      isFlippableKind &&
      stagePieces.filter((sp) => sp.canOrient).length >= 2;
    const canTwist =
      isTwistableKind &&
      stagePieces.filter((sp) => sp.canOrient).length >= 2;

    if (maxOrbitSize >= 3) has3CycleStage = true;
    if (maxOrbitSize >= 2) has2SwapStage = true;
    if (canFlip) has2FlipStage = true;
    if (canTwist) has2TwistStage = true;

    stagePieces.sort((a, b) => a.name.localeCompare(b.name));

    stages.push({
      stageKey: sk,
      label: meta.groupLabel || meta.label || samplePiece.groupLabel,
      singularLabel: meta.singularLabel || samplePiece.singularLabel,
      pluralLabel: meta.pluralLabel || samplePiece.pluralLabel,
      kind: samplePiece.kind,
      isCenterLike,
      isOrientable:
        !isCenterLike && samplePiece.kind !== 'wing',
      canFlip,
      canTwist,
      maxOrbitSize,
      pieces: stagePieces,
    });
  }

  const supportedOps = [];
  if (has3CycleStage) supportedOps.push('3-cycle');
  if (has2SwapStage) {
    supportedOps.push('2-swap');
    supportedOps.push('2+2-swap');
  }
  if (has2FlipStage) supportedOps.push('2-flip');
  if (has2TwistStage) supportedOps.push('2-twist');

  return {
    status: 'ready',
    cubeHex: A.formatHex(cube),
    stages,
    supportedOps,
  };
}

/**
 * Check if a GF(2) parity requirement vector (restricted to `mask`) is reachable
 * in the span of `basis` (projected onto `mask`).
 */
function checkProjectedParityFeasible(basis, requiredVec, mask) {
  const projBasis = [];
  for (let i = 0; i < basis.length; i++) {
    let v = basis[i] & mask;
    for (let j = 0; j < projBasis.length; j++) {
      const b = projBasis[j];
      if ((v ^ b) < v) v ^= b;
    }
    if (v !== 0) {
      projBasis.push(v);
      projBasis.sort((a, b) => b - a);
    }
  }
  let req = requiredVec & mask;
  for (let i = 0; i < projBasis.length; i++) {
    const b = projBasis[i];
    if ((req ^ b) < req) req ^= b;
  }
  return req === 0;
}

function canonicalTripleKey(a, b, c) {
  if (a <= b && a <= c) return (a << 16) | (b << 8) | c;
  if (b <= a && b <= c) return (b << 16) | (c << 8) | a;
  return (c << 16) | (a << 8) | b;
}

function canonicalPairKey(a, b) {
  return a < b ? (a << 8) | b : (b << 8) | a;
}

function canonicalDoublePairKey(a, b, c, d) {
  const p1 = canonicalPairKey(a, b);
  const p2 = canonicalPairKey(c, d);
  return p1 < p2 ? `${p1}:${p2}` : `${p2}:${p1}`;
}

function computeAlgCost(moves) {
  let cost = 0;
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    const isInner = m[0] === '2' || m[0] === 'M' || m[0] === 'E' || m[0] === 'S';
    const isWide = m.includes('w');
    const isDouble = m.endsWith('2');
    cost += isInner ? 1.35 : isWide ? 1.1 : 1.0;
    if (isDouble) cost += 0.1;
  }
  return Math.round(cost * 100) / 100;
}

function formatConjugateExpr(setupMoves, baseExpr) {
  const sStr = setupMoves.join(' ');
  // Flatten nested [S0 : core] into [S S0 : core] when clean
  if (baseExpr.startsWith('[') && baseExpr.endsWith(']') && !baseExpr.includes(',')) {
    const colonIdx = baseExpr.indexOf(' : ');
    if (colonIdx > 0) {
      const innerSetup = baseExpr.slice(1, colonIdx);
      const innerCore = baseExpr.slice(colonIdx + 3, -1);
      if (!innerSetup.includes('[') && !innerSetup.includes('(')) {
        return `[${sStr} ${innerSetup} : ${innerCore}]`;
      }
    }
  }
  return `[${sStr} : ${baseExpr}]`;
}

/**
 * Hunt for short, legal, human-readable algorithms achieving `targetSpec` on `cube`.
 */
export function findTargetAlgorithms(
  puzzleId,
  inputCube,
  guideData,
  targetSpec,
  { onProgress = null, maxResults = 6, deep = false, _allowCleanup = true } = {},
) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const A = buildAdapter(puzzleId);
  const cube = resolveCanonicalCube(inputCube, guideData);

  if (!guideData || guideData.status !== 'ready') {
    return {
      status: 'error',
      reason: 'Puzzle guide data is not ready yet.',
      targetSummary: '',
      highlightNames: [],
      results: [],
      searchedSetups: 0,
      elapsedMs: 0,
    };
  }

  const info = analyzePuzzleMovability(A, cube, guideData);
  const {
    decomp,
    pieceByName,
    autSyms,
    candidates,
    findOrbit,
    movedFlag,
    orientFlag,
    stageKeys,
    stageIdxByKey,
    nonCenterStageMask,
    parityBasis,
  } = info;

  const op = targetSpec.op;
  const ignoreOrientation = targetSpec.ignoreOrientation !== false;
  const twistDir = targetSpec.twistDir || 'cw-ccw';

  // Resolve target pieces
  const rawNames1 = (targetSpec.pieces || []).filter(Boolean);
  const rawNames2 = (targetSpec.pieces2 || []).filter(Boolean);

  const resolvePiece = (name) => pieceByName.get(name) || null;
  const pList1 = rawNames1.map(resolvePiece);
  const pList2 = rawNames2.map(resolvePiece);

  if (pList1.some((p) => !p) || pList2.some((p) => !p)) {
    return {
      status: 'error',
      reason: 'One or more selected pieces do not exist on this bandaged puzzle.',
      targetSummary: '',
      highlightNames: [],
      results: [],
      searchedSetups: 0,
      elapsedMs: 0,
    };
  }

  // Validate counts and distinctness
  let allTargetPieces = [];
  let targetSummary = '';

  if (op === '3-cycle') {
    if (pList1.length !== 3 || new Set(pList1.map((p) => p.id)).size !== 3) {
      return {
        status: 'error',
        reason: 'Select 3 distinct pieces for a 3-cycle.',
        targetSummary: '',
        highlightNames: [],
        results: [],
        searchedSetups: 0,
        elapsedMs: 0,
      };
    }
    allTargetPieces = pList1;
    targetSummary = `3-cycle ${pList1.map((p) => p.name).join(' → ')}`;
  } else if (op === '2-swap') {
    if (pList1.length !== 2 || pList1[0].id === pList1[1].id) {
      return {
        status: 'error',
        reason: 'Select 2 distinct pieces for a 2-swap.',
        targetSummary: '',
        highlightNames: [],
        results: [],
        searchedSetups: 0,
        elapsedMs: 0,
      };
    }
    allTargetPieces = pList1;
    targetSummary = `2-swap ${pList1[0].name} ↔ ${pList1[1].name}`;
  } else if (op === '2+2-swap') {
    if (pList1.length !== 2 || pList2.length !== 2) {
      return {
        status: 'error',
        reason: 'Select 2 pairs of distinct pieces for a 2+2 swap.',
        targetSummary: '',
        highlightNames: [],
        results: [],
        searchedSetups: 0,
        elapsedMs: 0,
      };
    }
    allTargetPieces = [...pList1, ...pList2];
    if (new Set(allTargetPieces.map((p) => p.id)).size !== 4) {
      return {
        status: 'error',
        reason: 'All 4 pieces in a 2+2 swap must be distinct.',
        targetSummary: '',
        highlightNames: [],
        results: [],
        searchedSetups: 0,
        elapsedMs: 0,
      };
    }
    targetSummary = `2+2 swap (${pList1[0].name} ↔ ${pList1[1].name})(${pList2[0].name} ↔ ${pList2[1].name})`;
  } else if (op === '2-flip') {
    if (pList1.length !== 2 || pList1[0].id === pList1[1].id) {
      return {
        status: 'error',
        reason: 'Select 2 distinct pieces for a 2-flip.',
        targetSummary: '',
        highlightNames: [],
        results: [],
        searchedSetups: 0,
        elapsedMs: 0,
      };
    }
    allTargetPieces = pList1;
    targetSummary = `2-flip ${pList1[0].name}⇄, ${pList1[1].name}⇄`;
  } else if (op === '2-twist') {
    if (pList1.length !== 2 || pList1[0].id === pList1[1].id) {
      return {
        status: 'error',
        reason: 'Select 2 distinct corners for a 2-twist.',
        targetSummary: '',
        highlightNames: [],
        results: [],
        searchedSetups: 0,
        elapsedMs: 0,
      };
    }
    allTargetPieces = pList1;
    const dirLabel =
      twistDir === 'cw-ccw'
        ? `${pList1[0].name}↻, ${pList1[1].name}↺`
        : twistDir === 'ccw-cw'
          ? `${pList1[0].name}↺, ${pList1[1].name}↻`
          : `${pList1[0].name}, ${pList1[1].name} (either direction)`;
    targetSummary = `2-twist ${dirLabel}`;
  } else {
    return {
      status: 'error',
      reason: `Unsupported operation: ${op}`,
      targetSummary: '',
      highlightNames: [],
      results: [],
      searchedSetups: 0,
      elapsedMs: 0,
    };
  }

  const highlightNames = allTargetPieces.map((p) => p.name);
  const targetStageSet = new Set(allTargetPieces.map((p) => p.groupKey));

  // Preserved stages always include target stage(s) (non-target pieces in target stage stay fixed!)
  const preserveSet = new Set(targetSpec.preserveStageKeys || stageKeys);
  for (const sk of targetStageSet) preserveSet.add(sk);

  // --- Tier 0: Instant Feasibility Checks ---
  for (const p of allTargetPieces) {
    if (!movedFlag[p.id]) {
      return {
        status: 'impossible',
        reason: `${p.name} is fixed in solved shape on this bandaged puzzle and cannot move.`,
        targetSummary,
        highlightNames,
        results: [],
        searchedSetups: 0,
        elapsedMs: 0,
      };
    }
  }

  if (op === '3-cycle') {
    const o0 = findOrbit(pList1[0].id);
    if (findOrbit(pList1[1].id) !== o0 || findOrbit(pList1[2].id) !== o0) {
      return {
        status: 'impossible',
        reason: `${pList1[0].name}, ${pList1[1].name}, and ${pList1[2].name} are not all in the same orbit — no legal sequence can 3-cycle them.`,
        targetSummary,
        highlightNames,
        results: [],
        searchedSetups: 0,
        elapsedMs: 0,
      };
    }
    if (
      A.isCenterPiece(pList1[0]) &&
      A.centerHomeFace(pList1[0].anchorCubieIdx) === A.centerHomeFace(pList1[1].anchorCubieIdx) &&
      A.centerHomeFace(pList1[0].anchorCubieIdx) === A.centerHomeFace(pList1[2].anchorCubieIdx)
    ) {
      return {
        status: 'impossible',
        reason: `All 3 selected centers sit on the same face color — cycling them is visually invisible.`,
        targetSummary,
        highlightNames,
        results: [],
        searchedSetups: 0,
        elapsedMs: 0,
      };
    }
  } else if (op === '2-swap') {
    if (findOrbit(pList1[0].id) !== findOrbit(pList1[1].id)) {
      return {
        status: 'impossible',
        reason: `${pList1[0].name} and ${pList1[1].name} are in different orbits — no legal sequence can swap them.`,
        targetSummary,
        highlightNames,
        results: [],
        searchedSetups: 0,
        elapsedMs: 0,
      };
    }
    if (
      A.isCenterPiece(pList1[0]) &&
      A.centerHomeFace(pList1[0].anchorCubieIdx) === A.centerHomeFace(pList1[1].anchorCubieIdx)
    ) {
      return {
        status: 'impossible',
        reason: `${pList1[0].name} and ${pList1[1].name} are the same color — swapping them is visually invisible.`,
        targetSummary,
        highlightNames,
        results: [],
        searchedSetups: 0,
        elapsedMs: 0,
      };
    }
  } else if (op === '2+2-swap') {
    if (findOrbit(pList1[0].id) !== findOrbit(pList1[1].id)) {
      return {
        status: 'impossible',
        reason: `${pList1[0].name} and ${pList1[1].name} are in different orbits and cannot swap.`,
        targetSummary,
        highlightNames,
        results: [],
        searchedSetups: 0,
        elapsedMs: 0,
      };
    }
    if (findOrbit(pList2[0].id) !== findOrbit(pList2[1].id)) {
      return {
        status: 'impossible',
        reason: `${pList2[0].name} and ${pList2[1].name} are in different orbits and cannot swap.`,
        targetSummary,
        highlightNames,
        results: [],
        searchedSetups: 0,
        elapsedMs: 0,
      };
    }
  } else if (op === '2-flip' || op === '2-twist') {
    for (const p of pList1) {
      if (!orientFlag[p.id]) {
        return {
          status: 'impossible',
          reason: `${p.name} cannot change orientation on this bandaged puzzle.`,
          targetSummary,
          highlightNames,
          results: [],
          searchedSetups: 0,
          elapsedMs: 0,
        };
      }
    }
  }

  // GF(2) Parity feasibility check across preserved non-center stages
  let reqParityVec = 0;
  if (op === '2-swap') {
    const sIdx = stageIdxByKey.get(pList1[0].groupKey);
    if (sIdx !== undefined && nonCenterStageMask[sIdx]) {
      reqParityVec ^= 1 << sIdx;
    }
  } else if (op === '2+2-swap') {
    const s1 = stageIdxByKey.get(pList1[0].groupKey);
    const s2 = stageIdxByKey.get(pList2[0].groupKey);
    if (s1 !== undefined && nonCenterStageMask[s1]) reqParityVec ^= 1 << s1;
    if (s2 !== undefined && nonCenterStageMask[s2]) reqParityVec ^= 1 << s2;
  }

  let preservedNonCenterMask = 0;
  for (let i = 0; i < stageKeys.length; i++) {
    if (preserveSet.has(stageKeys[i]) && nonCenterStageMask[i]) {
      preservedNonCenterMask |= 1 << i;
    }
  }

  if (
    reqParityVec !== 0 &&
    !checkProjectedParityFeasible(parityBasis, reqParityVec, preservedNonCenterMask)
  ) {
    // Find which single preserved stage, if unchecked, would make parity feasible!
    const relaxCandidates = [];
    for (let i = 0; i < stageKeys.length; i++) {
      const sk = stageKeys[i];
      if (!preserveSet.has(sk) || targetStageSet.has(sk) || !nonCenterStageMask[i]) continue;
      const testMask = preservedNonCenterMask & ~(1 << i);
      if (checkProjectedParityFeasible(parityBasis, reqParityVec, testMask)) {
        relaxCandidates.push(
          guideData.stageMeta[sk]?.groupLabel || guideData.stageMeta[sk]?.label || sk,
        );
      }
    }
    const suggestion =
      relaxCandidates.length > 0
        ? `Uncheck ${relaxCandidates.join(' or ')} under Preserve to allow side effects, or switch to 2+2 swap to pair it with a 2-swap in ${relaxCandidates[0]}.`
        : op === '2-swap'
          ? 'A single 2-swap has odd parity here — try switching to 2+2 swap or unchecking another stage under Preserve.'
          : 'This permutation parity is not reachable with the current Preserve checkboxes.';

    return {
      status: 'impossible',
      reason: `Impossible with current Preserve settings (odd permutation parity is coupled to another preserved stage).`,
      suggestion,
      targetSummary,
      highlightNames,
      results: [],
      searchedSetups: 0,
      elapsedMs: Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0),
    };
  }

  // --- Compile Exact Target Matcher ---
  const targetAnchorIds = allTargetPieces.map((p) => p.anchorCubieIdx);
  const targetPieceIdSet = new Set(allTargetPieces.map((p) => p.id));

  // Pre-build preserved non-target piece list for fast checking
  const preservedOtherPieces = [];
  const unpreservedPieces = [];
  for (let i = 0; i < decomp.pieces.length; i++) {
    const p = decomp.pieces[i];
    if (targetPieceIdSet.has(p.id)) continue;
    if (preserveSet.has(p.groupKey)) {
      preservedOtherPieces.push(p);
    } else {
      unpreservedPieces.push(p);
    }
  }

  const pieceByCubieIdx = decomp.pieceByCubieIdx;

  // Fast target matcher on a CompactState
  const matchesTarget = (state) => {
    const perm = state.perm;
    const rot = state.rot;

    // 1. Check exact target piece effect
    let isExactOrientation = true;
    if (op === '3-cycle') {
      const [a, b, c] = targetAnchorIds;
      if (perm[a] !== b || perm[b] !== c || perm[c] !== a) return null;
      const oriOk = rot[a] === 0 && rot[b] === 0 && rot[c] === 0;
      if (!ignoreOrientation && !oriOk) return null;
      isExactOrientation = oriOk;
    } else if (op === '2-swap') {
      const [a, b] = targetAnchorIds;
      if (perm[a] !== b || perm[b] !== a) return null;
      const oriOk = rot[a] === 0 && rot[b] === 0;
      if (!ignoreOrientation && !oriOk) return null;
      isExactOrientation = oriOk;
    } else if (op === '2+2-swap') {
      const [a, b, c, d] = targetAnchorIds;
      if (perm[a] !== b || perm[b] !== a || perm[c] !== d || perm[d] !== c) return null;
      const oriOk = rot[a] === 0 && rot[b] === 0 && rot[c] === 0 && rot[d] === 0;
      if (!ignoreOrientation && !oriOk) return null;
      isExactOrientation = oriOk;
    } else if (op === '2-flip') {
      const [a, b] = targetAnchorIds;
      if (perm[a] !== a || perm[b] !== b) return null;
      if (rot[a] === 0 || rot[b] === 0) return null;
    } else if (op === '2-twist') {
      const [a, b] = targetAnchorIds;
      if (perm[a] !== a || perm[b] !== b) return null;
      const twA = A.cornerTwist(state, a);
      const twB = A.cornerTwist(state, b);
      if (twA === 0 || twB === 0) return null;
      if (twistDir === 'cw-ccw' && !(twA === 1 && twB === 2)) return null;
      if (twistDir === 'ccw-cw' && !(twA === 2 && twB === 1)) return null;
    }

    // 2. Check all preserved non-target pieces stay solved
    // (For indistinguishable centers on 4x4/5x5, staying on the same face color is visually solved!)
    for (let i = 0; i < preservedOtherPieces.length; i++) {
      const p = preservedOtherPieces[i];
      const ci = p.anchorCubieIdx;
      const dst = perm[ci];
      if (A.isCenterPiece(p)) {
        if (A.centerHomeFace(dst) !== A.centerHomeFace(ci)) return null;
      } else {
        if (dst !== ci || rot[ci] !== 0) return null;
      }
    }

    // 3. Summarize any side effects on unchecked stages
    const sideCounts = new Map();
    let sideEffectCount = 0;
    for (let i = 0; i < unpreservedPieces.length; i++) {
      const p = unpreservedPieces[i];
      const ci = p.anchorCubieIdx;
      const dst = perm[ci];
      const moved = A.isCenterPiece(p)
        ? A.centerHomeFace(dst) !== A.centerHomeFace(ci)
        : dst !== ci || rot[ci] !== 0;
      if (moved) {
        sideEffectCount++;
        sideCounts.set(p.groupKey, (sideCounts.get(p.groupKey) || 0) + 1);
      }
    }

    let sideEffects = 'Pure (preserves all other pieces)';
    if (sideEffectCount > 0) {
      const parts = [];
      for (const [gk, cnt] of sideCounts.entries()) {
        const lbl = guideData.stageMeta[gk]?.groupLabel || guideData.stageMeta[gk]?.label || gk;
        parts.push(`${lbl} (${cnt})`);
      }
      sideEffects = `Also moves: ${parts.join(', ')}`;
    }

    return {
      isExactOrientation,
      sideEffectCount,
      sideEffects,
    };
  };

  // --- Result Collection & Verification Gate ---
  const foundMap = new Map(); // rawKey -> result object
  const addVerifiedResult = (rawMovesInput, exprTextInput, method, methodLabel) => {
    const rawMoves = A.simplifyMoves(rawMovesInput);
    if (rawMoves.length === 0) return false;
    const rawKey = rawMoves.join(' ');
    if (foundMap.has(rawKey)) return false;

    const leg = A.isSequenceLegal(cube, rawMoves);
    if (!leg.legal || leg.endCube !== cube) return false;

    const st = A.getCompact(rawMoves);
    const match = matchesTarget(st);
    if (!match) return false;

    const cost = computeAlgCost(rawMoves);
    const displayRaw = A.formatExprForDisplay(rawMoves);
    // Prefer raw display if cancellations made it notably shorter than a structured conjugate
    let exprText = exprTextInput || displayRaw;
    if (
      method === 'conjugate' &&
      rawMoves.length <= 12 &&
      exprText.startsWith('[') &&
      rawMoves.length + 2 <= rawMovesInput.length
    ) {
      exprText = displayRaw;
    }

    foundMap.set(rawKey, {
      exprText,
      rawMoves,
      moveCount: rawMoves.length,
      cost,
      method,
      methodLabel,
      sideEffects: match.sideEffects,
      sideEffectCount: match.sideEffectCount,
      isExactOrientation: match.isExactOrientation,
    });
    return true;
  };

  const getRankedResults = () => {
    const arr = Array.from(foundMap.values());
    arr.sort(
      (a, b) =>
        (a.sideEffectCount > 0 ? 1 : 0) - (b.sideEffectCount > 0 ? 1 : 0) ||
        (a.isExactOrientation ? 0 : 1) - (b.isExactOrientation ? 0 : 1) ||
        a.sideEffectCount - b.sideEffectCount ||
        a.cost - b.cost ||
        a.moveCount - b.moveCount,
    );
    return arr.slice(0, maxResults);
  };

  const hasEnoughShortPure = (minCount, maxLen) => {
    let n = 0;
    for (const r of foundMap.values()) {
      if (r.sideEffectCount === 0 && r.moveCount <= maxLen) n++;
    }
    return n >= minCount;
  };

  // --- Tier 1: Symmetry-Expanded Pool Scan + Base Alg Extraction for Tier 2 ---
  if (onProgress) onProgress({ phase: 'pool', detail: 'Checking guide pool & symmetries…' });

  // Index of base algs with matching abstract cycle profile for Tier 2 conjugate BFS!
  const baseIndex = new Map(); // slotKey -> Array<{ rawMoves, exprText, cost, state }>
  const addBaseEntry = (slotKey, entry) => {
    let arr = baseIndex.get(slotKey);
    if (!arr) {
      arr = [];
      baseIndex.set(slotKey, arr);
    }
    if (arr.length < 4) {
      // Avoid duplicate rawMoves in the same bucket
      if (!arr.some((e) => e.rawKey === entry.rawKey)) {
        arr.push(entry);
        arr.sort((a, b) => a.cost - b.cost || a.rawMoves.length - b.rawMoves.length);
      }
    }
  };

  // Helper: check if a candidate state has the exact abstract cycle profile of `targetSpec`
  // (on ANY slots in the target stage(s), preserving all other preserved stages!)
  const extractBaseSlotKeys = (state) => {
    const perm = state.perm;
    const rot = state.rot;

    // 1. All preserved stages OUTSIDE targetStageSet must stay completely solved!
    for (let i = 0; i < decomp.pieces.length; i++) {
      const p = decomp.pieces[i];
      if (!preserveSet.has(p.groupKey) || targetStageSet.has(p.groupKey)) continue;
      const ci = p.anchorCubieIdx;
      const dst = perm[ci];
      if (A.isCenterPiece(p)) {
        if (A.centerHomeFace(dst) !== A.centerHomeFace(ci)) return null;
      } else {
        if (dst !== ci || rot[ci] !== 0) return null;
      }
    }

    // 2. Analyze target stage(s)
    const analyzeTargetStage = (sk) => {
      const cycles = [];
      const inPlace = [];
      const stagePieces = decomp.pieces.filter((p) => p.groupKey === sk);
      const vis = new Set();
      for (const p of stagePieces) {
        if (vis.has(p.id)) continue;
        const ci = p.anchorCubieIdx;
        const dstP = pieceByCubieIdx[perm[ci]];
        const dstId = dstP ? dstP.id : p.id;
        if (dstId === p.id) {
          vis.add(p.id);
          if (!A.isCenterPiece(p) && p.kind !== 'wing' && rot[ci] !== 0) {
            inPlace.push(p);
          }
          continue;
        }
        const chain = [];
        let cur = p;
        while (cur && !vis.has(cur.id)) {
          vis.add(cur.id);
          chain.push(cur);
          const np = pieceByCubieIdx[perm[cur.anchorCubieIdx]];
          cur = np && np.groupKey === sk ? np : null;
        }
        if (chain.length >= 2) {
          if (A.isCenterPiece(p)) {
            // Ignore pure same-face center cycles (visually invisible!)
            const f0 = A.centerHomeFace(chain[0].anchorCubieIdx);
            const crossFace = chain.some((cp) => A.centerHomeFace(cp.anchorCubieIdx) !== f0);
            if (crossFace) cycles.push(chain);
          } else {
            cycles.push(chain);
          }
        }
      }
      return { cycles, inPlace };
    };

    if (op === '3-cycle') {
      const sk = pList1[0].groupKey;
      const { cycles, inPlace } = analyzeTargetStage(sk);
      if (cycles.length === 1 && cycles[0].length === 3 && inPlace.length === 0) {
        const [x, y, z] = cycles[0].map((p) => p.anchorCubieIdx);
        return [canonicalTripleKey(x, y, z)];
      }
      return null;
    }

    if (op === '2-swap') {
      const sk = pList1[0].groupKey;
      const { cycles, inPlace } = analyzeTargetStage(sk);
      if (cycles.length === 1 && cycles[0].length === 2 && inPlace.length === 0) {
        const [x, y] = cycles[0].map((p) => p.anchorCubieIdx);
        return [canonicalPairKey(x, y)];
      }
      return null;
    }

    if (op === '2+2-swap') {
      const sk1 = pList1[0].groupKey;
      const sk2 = pList2[0].groupKey;
      if (sk1 === sk2) {
        const { cycles, inPlace } = analyzeTargetStage(sk1);
        if (
          cycles.length === 2 &&
          cycles[0].length === 2 &&
          cycles[1].length === 2 &&
          inPlace.length === 0
        ) {
          const [a, b] = cycles[0].map((p) => p.anchorCubieIdx);
          const [c, d] = cycles[1].map((p) => p.anchorCubieIdx);
          return [canonicalDoublePairKey(a, b, c, d)];
        }
        return null;
      } else {
        const r1 = analyzeTargetStage(sk1);
        const r2 = analyzeTargetStage(sk2);
        if (
          r1.cycles.length === 1 &&
          r1.cycles[0].length === 2 &&
          r1.inPlace.length === 0 &&
          r2.cycles.length === 1 &&
          r2.cycles[0].length === 2 &&
          r2.inPlace.length === 0
        ) {
          const [a, b] = r1.cycles[0].map((p) => p.anchorCubieIdx);
          const [c, d] = r2.cycles[0].map((p) => p.anchorCubieIdx);
          return [`${canonicalPairKey(a, b)}|${canonicalPairKey(c, d)}`];
        }
        return null;
      }
    }

    if (op === '2-flip') {
      const sk = pList1[0].groupKey;
      const { cycles, inPlace } = analyzeTargetStage(sk);
      if (cycles.length === 0 && inPlace.length === 2) {
        const [x, y] = inPlace.map((p) => p.anchorCubieIdx);
        return [canonicalPairKey(x, y)];
      }
      return null;
    }

    if (op === '2-twist') {
      const sk = pList1[0].groupKey;
      const { cycles, inPlace } = analyzeTargetStage(sk);
      if (cycles.length === 0 && inPlace.length === 2) {
        const [x, y] = inPlace.map((p) => p.anchorCubieIdx);
        const twX = A.cornerTwist(state, x);
        const twY = A.cornerTwist(state, y);
        if (twX === 1 && twY === 2) {
          return twistDir === 'either'
            ? [canonicalPairKey(x, y)]
            : [(x << 8) | y];
        }
        if (twX === 2 && twY === 1) {
          return twistDir === 'either'
            ? [canonicalPairKey(x, y)]
            : [(y << 8) | x];
        }
      }
      return null;
    }

    return null;
  };

  // Pre-filter ALL guideData.candidates via O(1) groupEffects so pure/preserving
  // base algs (even longer ones like 4x4 wing parity or 3x3 2-twists) are NEVER
  // crowded out by hundreds of short messy loops!
  const preservingCands = [];
  const mitmSeedCands = [];

  for (let i = 0; i < candidates.length; i++) {
    const cand = candidates[i];
    if (!cand || !Array.isArray(cand.rawMoves) || cand.rawMoves.length === 0) continue;
    const ge = cand.groupEffects || {};

    let touchesAllTargetStages = true;
    for (const sk of targetStageSet) {
      if (!ge[sk] || !ge[sk].affectedCount) {
        touchesAllTargetStages = false;
        break;
      }
    }

    let extraPreservedTouched = 0;
    for (const sk of preserveSet) {
      if (targetStageSet.has(sk)) continue;
      if (ge[sk] && ge[sk].affectedCount > 0) extraPreservedTouched++;
    }

    if (touchesAllTargetStages && extraPreservedTouched === 0) {
      preservingCands.push(cand);
    } else if (extraPreservedTouched <= 1) {
      let touchesAnyTarget = false;
      for (const sk of targetStageSet) {
        if (ge[sk] && ge[sk].affectedCount > 0) {
          touchesAnyTarget = true;
          break;
        }
      }
      if (touchesAnyTarget && cand.rawMoves.length <= 64) {
        mitmSeedCands.push({ cand, extra: extraPreservedTouched });
      }
    }
  }

  preservingCands.sort(
    (a, b) => (a.cost || a.rawMoves.length) - (b.cost || b.rawMoves.length),
  );
  mitmSeedCands.sort(
    (a, b) =>
      a.extra - b.extra ||
      (a.cand.cost || a.cand.rawMoves.length) - (b.cand.cost || b.cand.rawMoves.length),
  );

  const selectedCands = [
    ...preservingCands.slice(0, 320),
    ...mitmSeedCands.slice(0, 140).map((x) => x.cand),
  ];

  const seenPoolRaw = new Set();
  const expandedTouchTarget = []; // Pool algs touching >= 1 target piece (for Tier 4 MITM!)

  const registerPoolVariant = (st, rawMoves, exprText) => {
    const simp = A.simplifyMoves(rawMoves);
    if (simp.length === 0) return;
    const rawKey = simp.join(' ');
    if (seenPoolRaw.has(rawKey)) return;
    seenPoolRaw.add(rawKey);

    // Direct hit check (Tier 1)
    if (matchesTarget(st)) {
      addVerifiedResult(simp, exprText, 'direct', 'From guide pool');
    }

    // Abstract base-alg indexing for Tier 2 conjugate BFS
    if (simp.length <= 120) {
      const keys = extractBaseSlotKeys(st);
      if (keys) {
        const entry = {
          rawMoves: simp,
          rawKey,
          exprText: exprText || A.formatExprForDisplay(simp),
          cost: computeAlgCost(simp),
          state: st,
        };
        for (const k of keys) addBaseEntry(k, entry);
      }
    }

    // Collect algs that touch >=1 target piece for Tier 4 MITM
    if (expandedTouchTarget.length < 480 && simp.length <= 80) {
      let touchesTarget = false;
      for (let ti = 0; ti < targetAnchorIds.length; ti++) {
        const ci = targetAnchorIds[ti];
        if (st.perm[ci] !== ci || st.rot[ci] !== 0) {
          touchesTarget = true;
          break;
        }
      }
      if (touchesTarget) {
        expandedTouchTarget.push({
          rawMoves: simp,
          exprText: exprText || A.formatExprForDisplay(simp),
          cost: computeAlgCost(simp),
          state: st,
        });
      }
    }
  };

  for (let i = 0; i < selectedCands.length; i++) {
    const cand = selectedCands[i];
    const st0 = A.getCompact(cand.rawMoves);
    const invSt0 = A.invert(st0);
    const invMoves0 = A.invertMoves(cand.rawMoves);
    const fwdExpr0 = cand.exprText || A.formatExprForDisplay(cand.rawMoves);
    const invExpr0 = cand.invExprText || A.formatExprForDisplay(invMoves0);

    for (let si = 0; si < autSyms.length; si++) {
      const sym = autSyms[si];
      const st = si === 0 ? st0 : A.conjugateSym(st0, sym);
      const moves = si === 0 ? cand.rawMoves : A.applySymToMoves(cand.rawMoves, sym);
      const expr = si === 0 ? fwdExpr0 : A.applySymToExpr(fwdExpr0, sym);
      registerPoolVariant(st, moves, expr);

      const iSt = si === 0 ? invSt0 : A.conjugateSym(invSt0, sym);
      const iMoves = si === 0 ? invMoves0 : A.applySymToMoves(invMoves0, sym);
      const iExpr = si === 0 ? invExpr0 : A.applySymToExpr(invExpr0, sym);
      registerPoolVariant(iSt, iMoves, iExpr);
    }
  }

  // If hunting a 2-swap and no direct 2-swap base alg exists in the pool (common on
  // 4x4/5x5 wings where parity comes from a 1-move 4-cycle like 2U + a 3-cycle),
  // synthesize a base 2-swap by composing a short 4-cycle with a matching 3-cycle!
  if (op === '2-swap' && baseIndex.size === 0) {
    const sk = pList1[0].groupKey;
    const fourCycles = [];
    const threeCycleByTriple = new Map();

    const inspectStageCyc = (st) => {
      for (let i = 0; i < decomp.pieces.length; i++) {
        const p = decomp.pieces[i];
        if (!preserveSet.has(p.groupKey) || p.groupKey === sk) continue;
        const ci = p.anchorCubieIdx;
        const dst = st.perm[ci];
        if (A.isCenterPiece(p)) {
          if (A.centerHomeFace(dst) !== A.centerHomeFace(ci)) return null;
        } else if (dst !== ci || st.rot[ci] !== 0) {
          return null;
        }
      }
      const cycles = [];
      const vis = new Set();
      for (let i = 0; i < decomp.pieces.length; i++) {
        const p = decomp.pieces[i];
        if (p.groupKey !== sk || vis.has(p.id)) continue;
        const ci = p.anchorCubieIdx;
        const dstP = pieceByCubieIdx[st.perm[ci]];
        if (!dstP || dstP.id === p.id) {
          vis.add(p.id);
          if (!A.isCenterPiece(p) && p.kind !== 'wing' && st.rot[ci] !== 0) return null;
          continue;
        }
        const chain = [];
        let cur = p;
        while (cur && !vis.has(cur.id)) {
          vis.add(cur.id);
          chain.push(cur);
          const np = pieceByCubieIdx[st.perm[cur.anchorCubieIdx]];
          cur = np && np.groupKey === sk ? np : null;
        }
        if (chain.length >= 2) cycles.push(chain);
      }
      return cycles;
    };

    for (let i = 0; i < Math.min(preservingCands.length, 240); i++) {
      const cand = preservingCands[i];
      if (cand.rawMoves.length > 24) continue;
      const st0 = A.getCompact(cand.rawMoves);
      const invSt0 = A.invert(st0);
      const invMoves0 = A.invertMoves(cand.rawMoves);
      const fwdExpr0 = cand.exprText || A.formatExprForDisplay(cand.rawMoves);
      const invExpr0 = cand.invExprText || A.formatExprForDisplay(invMoves0);

      for (let si = 0; si < autSyms.length; si++) {
        const sym = autSyms[si];
        for (const [st, mv, ex] of [
          [
            si === 0 ? st0 : A.conjugateSym(st0, sym),
            si === 0 ? cand.rawMoves : A.applySymToMoves(cand.rawMoves, sym),
            si === 0 ? fwdExpr0 : A.applySymToExpr(fwdExpr0, sym),
          ],
          [
            si === 0 ? invSt0 : A.conjugateSym(invSt0, sym),
            si === 0 ? invMoves0 : A.applySymToMoves(invMoves0, sym),
            si === 0 ? invExpr0 : A.applySymToExpr(invExpr0, sym),
          ],
        ]) {
          const cycs = inspectStageCyc(st);
          if (!cycs || cycs.length !== 1) continue;
          if (cycs[0].length === 4 && mv.length <= 10 && fourCycles.length < 24) {
            fourCycles.push({
              state: st,
              rawMoves: A.simplifyMoves(mv),
              exprText: ex,
              anchors: cycs[0].map((p) => p.anchorCubieIdx),
            });
          } else if (cycs[0].length === 3 && mv.length <= 20) {
            const [x, y, z] = cycs[0].map((p) => p.anchorCubieIdx);
            const tk = canonicalTripleKey(x, y, z);
            if (!threeCycleByTriple.has(tk)) {
              threeCycleByTriple.set(tk, {
                state: st,
                rawMoves: A.simplifyMoves(mv),
                exprText: ex,
              });
            }
          }
        }
      }
    }

    // For each 4-cycle (a -> b -> c -> d), hunt a 0..2 move setup S carrying (a, d, c)
    // onto any 3-cycle in threeCycleByTriple so 4-cycle · [S : 3-cycle] = pure 2-swap (a <-> b)!
    if (fourCycles.length > 0 && threeCycleByTriple.size > 0) {
      const rootBases = A.getSetupBases(cube);
      const shortSetups = [{ bondCube: cube, moves: [], perm: A.identity.perm }];
      for (const b1 of rootBases) {
        for (let m1 = 0; m1 < 3; m1++) {
          const mv1 = b1 + SUFFIXES[m1];
          const mc1 = A.getMoveCompact(mv1);
          if (!mc1) continue;
          const bc1 = A.doTurn(cube, mv1);
          shortSetups.push({ bondCube: bc1, moves: [mv1], perm: mc1.perm });
          const b2s = A.getSetupBases(bc1);
          const forb = A.forbiddenAfter[b1];
          for (const b2 of b2s) {
            if (b2 === b1 || (forb && forb.has(b2))) continue;
            for (let m2 = 0; m2 < 3; m2++) {
              const mv2 = b2 + SUFFIXES[m2];
              const mc2 = A.getMoveCompact(mv2);
              if (!mc2) continue;
              const comp = A.compose(mc1, mc2);
              shortSetups.push({
                bondCube: A.doTurn(bc1, mv2),
                moves: [mv1, mv2],
                perm: comp.perm,
              });
              if (shortSetups.length >= 900) break;
            }
            if (shortSetups.length >= 900) break;
          }
          if (shortSetups.length >= 900) break;
        }
        if (shortSetups.length >= 900) break;
      }

      for (let fi = 0; fi < fourCycles.length && baseIndex.size < 20; fi++) {
        const fc = fourCycles[fi];
        const [a, b, c, d] = fc.anchors;
        // Need 3-cycle (a -> d -> c) so (a->b->c->d) followed by (a->d->c) = (a <-> b)
        let bestCombo = null;
        for (let si = 0; si < shortSetups.length; si++) {
          const su = shortSetups[si];
          const ta = su.perm[a];
          const td = su.perm[d];
          const tc = su.perm[c];
          const hit3 = threeCycleByTriple.get(canonicalTripleKey(ta, td, tc));
          if (!hit3) continue;
          const leg = A.isSequenceLegal(su.bondCube, hit3.rawMoves);
          if (!leg.legal || leg.endCube !== su.bondCube) continue;

          const cycMoves =
            su.moves.length === 0
              ? hit3.rawMoves
              : [...su.moves, ...hit3.rawMoves, ...A.invertMoves(su.moves)];
          const comboRaw = A.simplifyMoves([...fc.rawMoves, ...cycMoves]);
          const comboLeg = A.isSequenceLegal(cube, comboRaw);
          if (!comboLeg.legal || comboLeg.endCube !== cube) continue;

          const comboSt = A.getCompact(comboRaw);
          const keys = extractBaseSlotKeys(comboSt);
          if (!keys) continue;

          // Count side-effect pieces on unpreserved stages so we prefer combos with fewest residual centers!
          let sideCnt = 0;
          for (let ui = 0; ui < unpreservedPieces.length; ui++) {
            const p = unpreservedPieces[ui];
            const ci = p.anchorCubieIdx;
            const dst = comboSt.perm[ci];
            const moved = A.isCenterPiece(p)
              ? A.centerHomeFace(dst) !== A.centerHomeFace(ci)
              : dst !== ci || comboSt.rot[ci] !== 0;
            if (moved) sideCnt++;
          }

          const cycExpr =
            su.moves.length === 0
              ? hit3.exprText
              : formatConjugateExpr(su.moves, hit3.exprText);
          const comboExpr = `${fc.exprText} ${cycExpr}`;

          if (matchesTarget(comboSt)) {
            addVerifiedResult(comboRaw, comboExpr, 'composition', '4-cycle + 3-cycle');
          }
          const score = sideCnt * 100 + comboRaw.length;
          if (!bestCombo || score < bestCombo.score) {
            bestCombo = {
              score,
              keys,
              entry: {
                rawMoves: comboRaw,
                rawKey: comboRaw.join(' '),
                exprText: comboExpr,
                cost: computeAlgCost(comboRaw),
                state: comboSt,
              },
            };
          }
          if (sideCnt <= 2 && comboRaw.length <= 16) break;
        }
        if (bestCombo) {
          for (const k of bestCombo.keys) addBaseEntry(k, bestCombo.entry);
        }
      }
    }
  }

  // If hunting a 2-twist, 2-flip, 3-cycle, or 2+2-swap and no direct base alg exists in
  // the pool (common on tightly bandaged 4x4/5x5 cubes where only 5-cycles, 3-twists,
  // or mixed loops exist), synthesize base algs from pairwise products of preservingCands!
  if (
    (op === '2-twist' || op === '2-flip' || op === '3-cycle' || op === '2+2-swap') &&
    baseIndex.size === 0 &&
    preservingCands.length >= 2
  ) {
    const pairPool = [];
    const seenPairRaw = new Set();
    for (let i = 0; i < preservingCands.length && pairPool.length < 120; i++) {
      const cand = preservingCands[i];
      if (cand.rawMoves.length > 100) continue;
      const st0 = A.getCompact(cand.rawMoves);
      const fwdExpr0 = cand.exprText || A.formatExprForDisplay(cand.rawMoves);
      for (let si = 0; si < autSyms.length && pairPool.length < 120; si++) {
        const sym = autSyms[si];
        const st = si === 0 ? st0 : A.conjugateSym(st0, sym);
        const mv = si === 0 ? cand.rawMoves : A.applySymToMoves(cand.rawMoves, sym);
        const rawKey = mv.join(' ');
        if (seenPairRaw.has(rawKey)) continue;
        seenPairRaw.add(rawKey);
        pairPool.push({
          st,
          invSt: A.invert(st),
          rawMoves: mv,
          invMoves: A.invertMoves(mv),
          exprText: si === 0 ? fwdExpr0 : A.applySymToExpr(fwdExpr0, sym),
          invExprText:
            si === 0
              ? cand.invExprText || A.formatExprForDisplay(A.invertMoves(cand.rawMoves))
              : A.applySymToExpr(
                  cand.invExprText || A.formatExprForDisplay(A.invertMoves(cand.rawMoves)),
                  sym,
                ),
        });
      }
    }

    const bestByKey = new Map();
    for (let i = 0; i < pairPool.length; i++) {
      const a = pairPool[i];
      for (let j = i; j < pairPool.length; j++) {
        const b = pairPool[j];
        for (let inv = 0; inv < 2; inv++) {
          const prod = A.compose(a.st, inv ? b.invSt : b.st);
          const keys = extractBaseSlotKeys(prod);
          if (!keys) continue;

          const bMoves = inv ? b.invMoves : b.rawMoves;
          const comboRaw = A.simplifyMoves([...a.rawMoves, ...bMoves]);
          if (comboRaw.length === 0 || comboRaw.length > 160) continue;
          const bExpr = inv ? b.invExprText : b.exprText;
          const comboExpr = `${a.exprText} ${bExpr}`;

          if (matchesTarget(prod)) {
            addVerifiedResult(comboRaw, comboExpr, 'composition', '2-alg combination');
          }
          for (const k of keys) {
            const prev = bestByKey.get(k);
            if (!prev || comboRaw.length < prev.rawMoves.length) {
              bestByKey.set(k, {
                rawMoves: comboRaw,
                rawKey: comboRaw.join(' '),
                exprText: comboExpr,
                cost: computeAlgCost(comboRaw),
                state: prod,
              });
            }
          }
        }
      }
    }
    for (const [k, entry] of bestByKey.entries()) {
      addBaseEntry(k, entry);
    }
  }

  // --- Tier 2: Targeted Conjugate BFS [S : baseAlg] ---
  let searchedSetups = 0;
  const maxDepth = deep ? (puzzleId === '3x3' ? 8 : 7) : (puzzleId === '3x3' ? 6 : 5);
  const maxNodes = deep ? 150000 : (puzzleId === '3x3' ? 45000 : puzzleId === '4x4' ? 35000 : 30000);
  const timeBudgetMs = deep ? 2500 : (_allowCleanup ? 1200 : 350);

  if (baseIndex.size > 0 && !hasEnoughShortPure(3, deep ? 18 : 12)) {
    if (onProgress) {
      onProgress({
        phase: 'conjugate',
        detail: `Searching [setup : alg] across ${baseIndex.size} base slots…`,
      });
    }

    const computeLookupKey = (posArr) => {
      if (op === '3-cycle') {
        return canonicalTripleKey(posArr[0], posArr[1], posArr[2]);
      }
      if (op === '2-swap' || op === '2-flip') {
        return canonicalPairKey(posArr[0], posArr[1]);
      }
      if (op === '2-twist') {
        if (twistDir === 'either') return canonicalPairKey(posArr[0], posArr[1]);
        if (twistDir === 'cw-ccw') return (posArr[0] << 8) | posArr[1];
        return (posArr[1] << 8) | posArr[0];
      }
      // 2+2-swap
      const sameClass = pList1[0].groupKey === pList2[0].groupKey;
      if (sameClass) {
        return canonicalDoublePairKey(posArr[0], posArr[1], posArr[2], posArr[3]);
      }
      return `${canonicalPairKey(posArr[0], posArr[1])}|${canonicalPairKey(posArr[2], posArr[3])}`;
    };

    const visitedSetup = new Set();
    const initPos = targetAnchorIds.slice();
    const stateSig = (bCube, posArr) => `${bCube.toString(36)}|${posArr.join(',')}`;
    visitedSetup.add(stateSig(cube, initPos));

    // Queue entries: { bondCube, pos, moves, lastBase }
    const queue = [{ bondCube: cube, pos: initPos, moves: [], lastBase: null }];
    let head = 0;
    const t2Start = typeof performance !== 'undefined' ? performance.now() : Date.now();

    while (head < queue.length && searchedSetups < maxNodes) {
      if ((searchedSetups & 511) === 0) {
        const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t2Start;
        if (elapsed > timeBudgetMs) break;
        if (foundMap.size >= maxResults && hasEnoughShortPure(3, 18)) break;
      }

      const cur = queue[head++];
      if (cur.moves.length >= maxDepth) continue;

      const bases = A.getSetupBases(cur.bondCube);
      const forbid = cur.lastBase ? A.forbiddenAfter[cur.lastBase] : null;

      for (let bi = 0; bi < bases.length; bi++) {
        const base = bases[bi];
        if (base === cur.lastBase) continue;
        if (forbid && forbid.has(base)) continue;

        for (let mi = 0; mi < 3; mi++) {
          const mv = base + SUFFIXES[mi];
          const mc = A.getMoveCompact(mv);
          if (!mc) continue;

          const nextBond = A.doTurn(cur.bondCube, mv);
          const nextPos = new Array(cur.pos.length);
          for (let k = 0; k < cur.pos.length; k++) {
            nextPos[k] = mc.perm[cur.pos[k]];
          }

          const sig = stateSig(nextBond, nextPos);
          if (visitedSetup.has(sig)) continue;
          visitedSetup.add(sig);
          searchedSetups++;

          const nextMoves = [...cur.moves, mv];

          // O(1) lookup against all base algs with matching abstract cycle profile!
          const lookupKey = computeLookupKey(nextPos);
          const bucket = baseIndex.get(lookupKey);
          if (bucket) {
            for (let k = 0; k < bucket.length; k++) {
              const baseAlg = bucket[k];
              const leg = A.isSequenceLegal(nextBond, baseAlg.rawMoves);
              if (!leg.legal || leg.endCube !== nextBond) continue;

              const fullRaw = [...nextMoves, ...baseAlg.rawMoves, ...A.invertMoves(nextMoves)];
              const conjExpr = formatConjugateExpr(nextMoves, baseAlg.exprText);
              addVerifiedResult(fullRaw, conjExpr, 'conjugate', 'Conjugate [setup : alg]');
            }
          }

          if (nextMoves.length < maxDepth) {
            queue.push({
              bondCube: nextBond,
              pos: nextPos,
              moves: nextMoves,
              lastBase: base,
            });
          }
        }
      }
    }
  }

  // --- Tier 3: Targeted Commutator Search [A, B] ---
  // Runs when Tier 1-2 didn't find >= 2 short pure results (e.g. user unchecked a Preserve
  // stage, or a direct commutator like [R U R', D] is shorter than any conjugate!)
  if (!hasEnoughShortPure(2, deep ? 20 : 14)) {
    if (onProgress) onProgress({ phase: 'commutator', detail: 'Searching targeted commutators [A, B]…' });

    const t3Start = typeof performance !== 'undefined' ? performance.now() : Date.now();
    // Collect short legal paths A (depth 1..3, or 1..4 in deep mode) that touch >=1 target piece
    const pathsA = [];
    const visA = new Set();
    const qA = [{ bondCube: cube, state: A.identity, moves: [], lastBase: null }];
    let hA = 0;
    const maxADepth = deep ? 4 : 3;
    const maxAPaths = deep ? 1400 : (puzzleId === '5x5' ? 450 : 750);

    while (hA < qA.length && pathsA.length < maxAPaths) {
      const cur = qA[hA++];
      if (cur.moves.length >= maxADepth) continue;
      const bases = A.getSetupBases(cur.bondCube);
      const forbid = cur.lastBase ? A.forbiddenAfter[cur.lastBase] : null;
      for (let bi = 0; bi < bases.length; bi++) {
        const base = bases[bi];
        if (base === cur.lastBase || (forbid && forbid.has(base))) continue;
        for (let mi = 0; mi < 3; mi++) {
          const mv = base + SUFFIXES[mi];
          const mc = A.getMoveCompact(mv);
          if (!mc) continue;
          const nextBond = A.doTurn(cur.bondCube, mv);
          const nextState = A.compose(cur.state, mc);
          const nextMoves = [...cur.moves, mv];
          const key = nextMoves.join(' ');
          if (visA.has(key)) continue;
          visA.add(key);

          // Check if nextState moves at least one target piece
          let touches = false;
          for (let ti = 0; ti < targetAnchorIds.length; ti++) {
            const ci = targetAnchorIds[ti];
            if (nextState.perm[ci] !== ci || nextState.rot[ci] !== 0) {
              touches = true;
              break;
            }
          }
          if (touches) {
            pathsA.push({ bondCube: nextBond, state: nextState, moves: nextMoves });
          }
          if (nextMoves.length < maxADepth && qA.length < (deep ? 5000 : 2400)) {
            qA.push({ bondCube: nextBond, state: nextState, moves: nextMoves, lastBase: base });
          }
        }
      }
    }

    // Single-move B candidates legal at `cube`
    const bMoves = [];
    const rootBases = A.getSetupBases(cube);
    for (const base of rootBases) {
      for (let mi = 0; mi < 3; mi++) {
        const mv = base + SUFFIXES[mi];
        const mc = A.getMoveCompact(mv);
        if (mc) bMoves.push({ moves: [mv], state: mc });
      }
    }

    const t3Budget = deep ? 1400 : (_allowCleanup ? 700 : 180);
    for (let ai = 0; ai < pathsA.length; ai++) {
      if ((ai & 31) === 0) {
        const el = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t3Start;
        if (el > t3Budget) break;
      }
      const pA = pathsA[ai];
      const invA = A.invert(pA.state);
      const invAMoves = A.invertMoves(pA.moves);

      for (let bi = 0; bi < bMoves.length; bi++) {
        const pB = bMoves[bi];
        if (!A.canDoTurn(pA.bondCube, pB.moves[0])) continue;
        // Quick algebraic check before verifying full legality
        const commSt = A.commutator(pA.state, pB.state, invA, A.invert(pB.state));
        if (!matchesTarget(commSt)) continue;

        const fullRaw = [...pA.moves, ...pB.moves, ...invAMoves, ...A.invertMoves(pB.moves)];
        const commExpr = `[${pA.moves.join(' ')}, ${pB.moves.join(' ')}]`;
        addVerifiedResult(fullRaw, commExpr, 'commutator', 'Commutator [A, B]');
      }
    }
  }

  // --- Tier 4: Meet-in-the-Middle 2-Alg Composition ---
  // Combines two pool algs g1 · g2 whose side effects on preserved non-target pieces cancel!
  if ((foundMap.size === 0 || (deep && !hasEnoughShortPure(2, 24))) && expandedTouchTarget.length >= 2) {
    if (onProgress) onProgress({ phase: 'mitm', detail: 'Checking 2-alg combinations…' });

    const sideKey = (state) => {
      const parts = [];
      for (let i = 0; i < preservedOtherPieces.length; i++) {
        const p = preservedOtherPieces[i];
        const ci = p.anchorCubieIdx;
        const dst = state.perm[ci];
        if (A.isCenterPiece(p)) {
          const f = A.centerHomeFace(dst);
          if (f !== A.centerHomeFace(ci)) parts.push(`${ci}:${f}`);
        } else if (dst !== ci || state.rot[ci] !== 0) {
          parts.push(`${ci}:${dst}.${state.rot[ci]}`);
        }
      }
      return parts.join(',');
    };

    const bySideKey = new Map();
    for (let i = 0; i < expandedTouchTarget.length; i++) {
      const item = expandedTouchTarget[i];
      const k = sideKey(item.state);
      let arr = bySideKey.get(k);
      if (!arr) {
        arr = [];
        bySideKey.set(k, arr);
      }
      if (arr.length < 18) arr.push(item);
    }

    const t4Start = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const t4Budget = deep ? 1500 : (_allowCleanup ? 600 : 150);
    for (let i = 0; i < expandedTouchTarget.length; i++) {
      if ((i & 15) === 0) {
        const el = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t4Start;
        if (el > t4Budget || foundMap.size >= maxResults) break;
      }
      const g1 = expandedTouchTarget[i];
      const invK = sideKey(A.invert(g1.state));
      const partners = bySideKey.get(invK);
      if (!partners) continue;

      for (let j = 0; j < partners.length; j++) {
        const g2 = partners[j];
        const prod = A.compose(g1.state, g2.state);
        if (!matchesTarget(prod)) continue;

        const fullRaw = [...g1.rawMoves, ...g2.rawMoves];
        const comboExpr = `${g1.exprText} ${g2.exprText}`;
        addVerifiedResult(fullRaw, comboExpr, 'composition', '2-alg combination');
      }
    }
  }

  // --- Tier 5: Staged Side-Effect Cleanup (e.g., pure 4x4/5x5 wing OLL parity!) ---
  // When strict Preserve yields 0 direct hits, relax preserved center stages to find
  // the shortest near-pure hits, then automatically clean up the residual misplaced
  // centers using pure center 3-cycles / 2-swaps that leave all target stages untouched!
  if (foundMap.size === 0 && _allowCleanup) {
    const centerStagesToRelax = Array.from(preserveSet).filter((sk) => {
      if (targetStageSet.has(sk)) return false;
      const sample = decomp.pieces.find((p) => p.groupKey === sk);
      return Boolean(sample && A.isCenterPiece(sample));
    });

    if (centerStagesToRelax.length > 0) {
      if (onProgress) {
        onProgress({
          phase: 'cleanup',
          detail: 'Synthesizing base sequence and cleaning up residual centers…',
        });
      }

      const reducedPreserve = Array.from(preserveSet).filter(
        (sk) => !centerStagesToRelax.includes(sk),
      );

      const relaxedRes = findTargetAlgorithms(
        puzzleId,
        cube,
        guideData,
        { ...targetSpec, preserveStageKeys: reducedPreserve },
        { maxResults: 8, _allowCleanup: false },
      );
      searchedSetups += relaxedRes.searchedSetups || 0;

      if (relaxedRes.status === 'found' && relaxedRes.results.length > 0) {
        const seeds = relaxedRes.results
          .slice()
          .sort((a, b) => a.sideEffectCount - b.sideEffectCount || a.moveCount - b.moveCount)
          .slice(0, 4);

        const t5Start = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const t5BudgetMs = 2600;
        const allPreserveArr = Array.from(preserveSet);

        const buildWrongCenters = (st, sk) => {
          const inv = A.invert(st);
          const stagePieces = decomp.pieces.filter((p) => p.groupKey === sk && movedFlag[p.id]);
          const wrong = [];
          const solvedByFace = new Map();
          for (let i = 0; i < stagePieces.length; i++) {
            const p = stagePieces[i];
            const ci = p.anchorCubieIdx;
            const homeF = A.centerHomeFace(ci);
            const curF = A.centerHomeFace(inv.perm[ci]);
            if (curF !== homeF) {
              wrong.push({ piece: p, ci, homeF, curF });
            } else {
              let arr = solvedByFace.get(homeF);
              if (!arr) {
                arr = [];
                solvedByFace.set(homeF, arr);
              }
              arr.push(p);
            }
          }
          return { wrong, solvedByFace };
        };

        for (let si = 0; si < seeds.length; si++) {
          if (foundMap.size >= 3) break;
          const el0 = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t5Start;
          if (el0 > t5BudgetMs) break;

          const seed = seeds[si];
          let curMoves = seed.rawMoves.slice();
          const exprParts = [seed.exprText];
          let curState = A.getCompact(curMoves);
          let cleanedAll = true;

          for (let csi = 0; csi < centerStagesToRelax.length && cleanedAll; csi++) {
            const csk = centerStagesToRelax[csi];
            for (let step = 0; step < 6; step++) {
              const el = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t5Start;
              if (el > t5BudgetMs) {
                cleanedAll = false;
                break;
              }
              const { wrong, solvedByFace } = buildWrongCenters(curState, csk);
              if (wrong.length === 0) break;

              if (onProgress) {
                onProgress({
                  phase: 'cleanup',
                  detail: `Cleaning ${wrong.length} residual center${wrong.length === 1 ? '' : 's'}…`,
                });
              }

              // Build candidate pure 3-cycles (or 2-swaps) that strictly decrease `wrong.length`!
              const attempts = [];
              // 1. Look for a 3-cycle fixing 3 wrong centers at once: u -> v -> w -> u
              for (let i = 0; i < wrong.length && attempts.length < 3; i++) {
                const u = wrong[i];
                for (let j = 0; j < wrong.length && attempts.length < 3; j++) {
                  if (j === i || wrong[j].homeF !== u.curF) continue;
                  const v = wrong[j];
                  for (let k = 0; k < wrong.length && attempts.length < 3; k++) {
                    if (k === i || k === j) continue;
                    const w = wrong[k];
                    if (w.homeF === v.curF && w.curF === u.homeF) {
                      attempts.push({
                        op: '3-cycle',
                        pieces: [u.piece.name, v.piece.name, w.piece.name],
                      });
                    }
                  }
                }
              }

              // 2. Look for a 2-swap pair u <-> v (u holds v's color, v holds u's color):
              //    either a direct center 2-swap OR a 3-cycle u -> w -> v using a solved center w on v's face!
              if (attempts.length === 0) {
                for (let i = 0; i < wrong.length && attempts.length < 4; i++) {
                  const u = wrong[i];
                  for (let j = i + 1; j < wrong.length && attempts.length < 4; j++) {
                    const v = wrong[j];
                    if (u.curF === v.homeF && v.curF === u.homeF) {
                      attempts.push({ op: '2-swap', pieces: [u.piece.name, v.piece.name] });
                      const helpersV = solvedByFace.get(v.homeF) || [];
                      for (let hi = 0; hi < Math.min(helpersV.length, 2); hi++) {
                        attempts.push({
                          op: '3-cycle',
                          pieces: [u.piece.name, helpersV[hi].name, v.piece.name],
                        });
                      }
                      const helpersU = solvedByFace.get(u.homeF) || [];
                      for (let hi = 0; hi < Math.min(helpersU.length, 2); hi++) {
                        attempts.push({
                          op: '3-cycle',
                          pieces: [v.piece.name, helpersU[hi].name, u.piece.name],
                        });
                      }
                    }
                  }
                }
              }

              // 3. Look for a 3-cycle fixing 2 wrong centers: u -> v -> w (u goes to v, v goes to w)
              if (attempts.length === 0) {
                for (let i = 0; i < wrong.length && attempts.length < 4; i++) {
                  const u = wrong[i];
                  for (let j = 0; j < wrong.length && attempts.length < 4; j++) {
                    if (j === i || wrong[j].homeF !== u.curF) continue;
                    const v = wrong[j];
                    for (let k = 0; k < wrong.length && attempts.length < 4; k++) {
                      if (k === i || k === j || wrong[k].homeF !== v.curF) continue;
                      const w = wrong[k];
                      attempts.push({
                        op: '3-cycle',
                        pieces: [u.piece.name, v.piece.name, w.piece.name],
                      });
                    }
                  }
                }
              }

              // 4. Fallback: fix at least u -> v using any third wrong center w
              if (attempts.length === 0 && wrong.length >= 2) {
                const u = wrong[0];
                const v = wrong.find((x) => x !== u && x.homeF === u.curF);
                if (v) {
                  const w = wrong.find((x) => x !== u && x !== v);
                  if (w) {
                    attempts.push({
                      op: '3-cycle',
                      pieces: [u.piece.name, v.piece.name, w.piece.name],
                    });
                  }
                }
              }

              let bestFix = null;
              for (let ai = 0; ai < attempts.length; ai++) {
                const att = attempts[ai];
                const fixRes = findTargetAlgorithms(
                  puzzleId,
                  cube,
                  guideData,
                  {
                    op: att.op,
                    stageKey: csk,
                    pieces: att.pieces,
                    preserveStageKeys: allPreserveArr,
                  },
                  { maxResults: 1, _allowCleanup: false },
                );
                searchedSetups += fixRes.searchedSetups || 0;
                if (fixRes.status === 'found' && fixRes.results.length > 0) {
                  const candFix = fixRes.results[0];
                  if (!bestFix || candFix.moveCount < bestFix.moveCount) {
                    bestFix = candFix;
                  }
                  if (bestFix.moveCount <= 12) break;
                }
              }

              if (!bestFix) {
                cleanedAll = false;
                break;
              }

              curMoves = A.simplifyMoves([...curMoves, ...bestFix.rawMoves]);
              exprParts.push(bestFix.exprText);
              curState = A.getCompact(curMoves);
            }

            if (buildWrongCenters(curState, csk).wrong.length !== 0) {
              cleanedAll = false;
            }
          }

          if (cleanedAll) {
            addVerifiedResult(
              curMoves,
              exprParts.join(' '),
              'composition',
              'Staged synthesis',
            );
          }
        }
      }
    }
  }

  // --- Tier 6: Deep Corner-Only Bidirectional BFS (when only 'corners' is preserved) ---
  if (
    deep &&
    _allowCleanup &&
    !hasEnoughShortPure(1, 20) &&
    preserveSet.size === 1 &&
    preserveSet.has('corners') &&
    op === '2-twist' &&
    twistDir !== 'either'
  ) {
    if (onProgress) {
      onProgress({
        phase: 'deep_bfs',
        detail: 'Running deep corner-only bidirectional search…',
      });
    }
    const t6Start = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const c1 = targetAnchorIds[0];
    const c2 = targetAnchorIds[1];
    const want1 = twistDir === 'cw-ccw' ? 1 : 2;
    const want2 = twistDir === 'cw-ccw' ? 2 : 1;

    // Resolve exact target rotation index (0..23) for c1 and c2
    const targetRot = new Uint8Array(8);
    const idPerm = new Uint8Array(8);
    for (let i = 0; i < 8; i++) idPerm[i] = i;
    const probeState = { perm: idPerm, rot: new Uint8Array(8) };
    for (const [ci, wantTw] of [[c1, want1], [c2, want2]]) {
      for (let r = 1; r < 24; r++) {
        probeState.rot[ci] = r;
        if (A.cornerTwist(probeState, ci) === wantTw) {
          // Verify r fixes ci's corner position by checking against identity move composition
          const sym = A.symmetries[r];
          if (sym && !sym.isMirror) {
            targetRot[ci] = r;
            break;
          }
        }
      }
      probeState.rot[ci] = 0;
    }

    const cornerSig = (bCube, perm, rot) => {
      let s = `${bCube.toString(36)}|`;
      for (let i = 0; i < 8; i++) s += `${perm[i]}.${rot[i]},`;
      return s;
    };
    const applyMove8 = (perm, rot, mc) => {
      const np = new Uint8Array(8);
      const nr = new Uint8Array(8);
      for (let i = 0; i < 8; i++) {
        const mid = perm[i];
        np[i] = mc.perm[mid];
        // Compose rotation via A.compose on an 8-cubie slice? Use mc.rot[mid] via A.compose
      }
      return { np, nr };
    };
    void applyMove8;

    // Use compact states directly on corners (0..7)
    const fwdMap = new Map();
    const bwdMap = new Map();
    const initF = { b: cube, st: A.identity, moves: [], last: null };
    const targetSt = {
      perm: new Uint8Array(A.identity.perm),
      rot: new Uint8Array(A.identity.rot),
    };
    targetSt.rot[c1] = targetRot[c1];
    targetSt.rot[c2] = targetRot[c2];

    if (matchesTarget(targetSt)) {
      fwdMap.set(cornerSig(cube, initF.st.perm, initF.st.rot), initF);
      bwdMap.set(cornerSig(cube, targetSt.perm, targetSt.rot), {
        b: cube,
        st: targetSt,
        moves: [],
        last: null,
      });

      let qF = [initF];
      let qB = [bwdMap.get(cornerSig(cube, targetSt.perm, targetSt.rot))];
      const maxT6Depth = 6;
      const maxT6Nodes = 35000;
      const t6Budget = 1600;

      const expandLayer = (queue, ownMap, otherMap, isForward) => {
        const next = [];
        for (let qi = 0; qi < queue.length; qi++) {
          if (ownMap.size + otherMap.size >= maxT6Nodes) break;
          if ((qi & 63) === 0) {
            const el = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t6Start;
            if (el > t6Budget) break;
          }
          const cur = queue[qi];
          const bases = A.getSetupBases(cur.b);
          const forbid = cur.last ? A.forbiddenAfter[cur.last] : null;
          for (let bi = 0; bi < bases.length; bi++) {
            const base = bases[bi];
            if (base === cur.last || (forbid && forbid.has(base))) continue;
            for (let mi = 0; mi < 3; mi++) {
              const mv = base + SUFFIXES[mi];
              const mc = A.getMoveCompact(mv);
              if (!mc) continue;
              const nb = A.doTurn(cur.b, mv);
              const nst = isForward ? A.compose(cur.st, mc) : A.compose(cur.st, A.invert(mc));
              const sig = cornerSig(nb, nst.perm, nst.rot);
              if (ownMap.has(sig)) continue;
              const nMoves = [...cur.moves, mv];
              const node = { b: nb, st: nst, moves: nMoves, last: base };
              ownMap.set(sig, node);
              const hit = otherMap.get(sig);
              if (hit) {
                // Fwd: cur(0..f) -> hit(target..0) => fwdMoves + invertMoves(bwdMoves)?
                // Wait: bwd applied inv(mv), so if bwd went target * inv(b1) * inv(b2) = mid,
                // then mid * b2 * b1 = target! Notice hit.moves is [b1, b2], so reverse is hit.moves.slice().reverse()!
                const fMoves = isForward ? nMoves : hit.moves;
                const bMoves = isForward ? hit.moves : nMoves;
                const fullRaw = A.simplifyMoves([...fMoves, ...bMoves.slice().reverse()]);
                addVerifiedResult(
                  fullRaw,
                  A.formatExprForDisplay(fullRaw),
                  'commutator',
                  'Deep corner BFS',
                );
                if (foundMap.size >= maxResults) return [];
              }
              next.push(node);
            }
          }
        }
        return next;
      };

      for (let d = 0; d < maxT6Depth && (qF.length > 0 || qB.length > 0); d++) {
        const el = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t6Start;
        if (el > t6Budget || fwdMap.size + bwdMap.size >= maxT6Nodes || foundMap.size >= maxResults) break;
        if (qF.length <= qB.length && qF.length > 0) {
          qF = expandLayer(qF, fwdMap, bwdMap, true);
        } else if (qB.length > 0) {
          qB = expandLayer(qB, bwdMap, fwdMap, false);
        }
      }
    }
  }

  const results = getRankedResults();
  const elapsedMs = Math.round(
    (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0,
  );

  if (results.length > 0) {
    return {
      status: 'found',
      targetSummary,
      highlightNames,
      results,
      searchedSetups,
      elapsedMs,
    };
  }

  const isWingParityCase =
    op === '2-swap' &&
    pList1[0].kind === 'wing' &&
    Array.from(preserveSet).some((sk) => {
      const p = decomp.pieces.find((x) => x.groupKey === sk);
      return p && A.isCenterPiece(p);
    });

  return {
    status: 'not_found',
    reason:
      'No short legal sequence found within the search budget for this exact combination.',
    suggestion: isWingParityCase
      ? 'On 4×4/5×5, a single wing 2-swap (OLL parity) is much easier before centers are solved — try unchecking Centers under Preserve, or switch to 2+2 swap for PLL parity.'
      : preserveSet.size > targetStageSet.size
        ? 'Try unchecking an unsolved stage under Preserve, or check "Ignore orientation" if unchecked.'
        : !ignoreOrientation
          ? 'Try checking "Ignore orientation" to allow the target pieces to land in any orientation.'
          : 'This cycle may require a longer setup or combining two algs from the Solving Guide.',
    targetSummary,
    highlightNames,
    results: [],
    searchedSetups,
    elapsedMs,
  };
}
