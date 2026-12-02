// Piece-based Solving Guide synthesizer for arbitrary bandaged 3x3x3 cubes.
//
// Pipeline:
// 1. Decompose the 27 cubies into rigid connected pieces (fixed blocks,
//    movable bandaged blocks, free corners, free edges).
// 2. Harvest a diverse pool of short base shapespace loops via systematic BFS
//    plus multi-length randomized out-and-back walks.
// 3. Synthesize human-structured sequences (base loops, canceling powers (A)k,
//    commutators [A, B], commutator powers ([A, B])k, products, and targeted
//    level-2 commutators [[A, B], C]) using O(26) state composition.
// 4. Deduplicate by 3x3x3 state effect modulo Aut(S) x {id, inv}, keeping the
//    most human-friendly structured expression for each distinct effect.
// 5. Dynamically bucket & curate the essential 1-4 sequences per solving stage
//    for any user-chosen stage order (instant re-bucketing on reorder).

import {
  BLOCKERS,
  CANONICAL_FORBIDDEN_AFTER,
  FACES,
  OPPOSITE_FACE,
  SLICE_FACES,
  applyQuarterTurn,
  expandSlicesToOuterMoves,
  foldOuterPairsToSlices,
  getBit,
  getUnblockedFaces,
  invertSequence,
  isSliceMove,
  oppositeTurn,
  simplifySequence,
} from './cube.js';
import {
  COMPACT_CORNER_TWIST,
  COMPACT_IDENTITY,
  COMPACT_ROT_AXIS_ROLL,
  CUBIE_CHIRALITY,
  CUBIE_MANHATTAN,
  areCompactCentersHome,
  commutatorCompact,
  composeCompact,
  computeCompactOrder,
  conjugateByCompact,
  conjugateCompactSym,
  createSolvedCubies,
  cubieSlotName,
  getCompactStateAfterMoves,
  getStateAfterMoves,
  invertCompact,
  isCubieSolved,
  powerCompact,
  serializeCompact,
} from './cubie.js';
import { randomOutAndBack } from './solver.js';
import {
  BOND_POSITIONS,
  CUBE_SYMMETRIES,
  bondBetweenCubies,
  closeImpliedBonds,
  getShapeAutomorphisms,
} from './symmetry.js';

const SOLVED_CUBIES = createSolvedCubies();
// 3×1×1 bar block keys that carry extra Z/2Z orientation-coupled parity on 3×3×3:
// - 2C1E0M edge-corner bars can roll 90° around their long axis as an independent parity bit.
// - 0C2E1M center-edge bars flip 180° in place, contributing to odd permutation parity.
const BAR_CORNER_EDGE_KEY = 'block:3×1×1:2C1E0M';
const BAR_EDGE_CENTER_KEY = 'block:3×1×1:0C2E1M';
const CUBIE_INDEX_BY_KEY = new Map(
  SOLVED_CUBIES.map((c, idx) => [`${c.home[0]},${c.home[1]},${c.home[2]}`, idx]),
);
const OUTER_FACE_TURNS = Object.freeze(
  FACES.map((face) =>
    [face, `${face}2`, `${face}'`].map((mv) => ({
      face,
      mv,
      st: getCompactStateAfterMoves([mv]),
    })),
  ),
);

function buildSliceInternalMask(axis) {
  let mask = 0n;
  for (let i = 0; i < BOND_POSITIONS.length; i++) {
    if (BOND_POSITIONS[i][axis] === 0) mask |= 1n << BigInt(i);
  }
  return mask;
}

// A middle slice is completely free (1-move user-frame shape-preserving) iff
// both bordering outer faces are unblocked AND no bonds touch the middle slice.
const SLICE_FREE_MASKS = Object.freeze({
  M: BLOCKERS.L | BLOCKERS.R | buildSliceInternalMask(0),
  E: BLOCKERS.U | BLOCKERS.D | buildSliceInternalMask(1),
  S: BLOCKERS.F | BLOCKERS.B | buildSliceInternalMask(2),
});

function getFreeSlices(cube) {
  const free = [];
  for (let i = 0; i < SLICE_FACES.length; i++) {
    const s = SLICE_FACES[i];
    if ((cube & SLICE_FREE_MASKS[s]) === 0n) free.push(s);
  }
  return free;
}

function posKey(p) {
  return `${p[0]},${p[1]},${p[2]}`;
}

function describeBlockShape(coords) {
  let minX = 2, maxX = -2, minY = 2, maxY = -2, minZ = 2, maxZ = -2;
  for (const [x, y, z] of coords) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const dims = [maxX - minX + 1, maxY - minY + 1, maxZ - minZ + 1].sort((a, b) => b - a);
  const count = coords.length;
  const vol = dims[0] * dims[1] * dims[2];
  if (count === vol) {
    return `${dims[0]}×${dims[1]}×${dims[2]}`;
  }
  if (count === 3 && dims[0] === 2 && dims[1] === 2 && dims[2] === 1) {
    return 'L-3';
  }
  return `${count}-cubie`;
}

function describePieceLocation(coords) {
  const names = coords
    .filter(([x, y, z]) => Math.abs(x) + Math.abs(y) + Math.abs(z) >= 2)
    .map(cubieSlotName)
    .sort((a, b) => b.length - a.length || a.localeCompare(b));
  if (names.length === 0) {
    return coords.map(cubieSlotName).join('+');
  }
  if (names.length <= 2) return names.join('+');
  return `${names[0]}..${names[names.length - 1]}`;
}

/**
 * Decompose a bandaged 3x3x3 cube into its rigid connected components (pieces).
 */
export function decomposeBandagedPieces(cube) {
  const allCoords = [];
  for (let x = -1; x <= 1; x++) {
    for (let y = -1; y <= 1; y++) {
      for (let z = -1; z <= 1; z++) {
        allCoords.push([x, y, z]);
      }
    }
  }

  const visited = new Set();
  const pieces = [];
  const fixedBlocks = [];
  const pieceByCubieIdx = new Array(SOLVED_CUBIES.length).fill(null);

  const dirs = [
    [1, 0, 0], [-1, 0, 0],
    [0, 1, 0], [0, -1, 0],
    [0, 0, 1], [0, 0, -1],
  ];

  let nextId = 0;
  for (const start of allCoords) {
    const startKey = posKey(start);
    if (visited.has(startKey)) continue;

    // BFS connected component through set bonds
    const comp = [start];
    visited.add(startKey);
    for (let head = 0; head < comp.length; head++) {
      const cur = comp[head];
      for (const d of dirs) {
        const nb = [cur[0] + d[0], cur[1] + d[1], cur[2] + d[2]];
        if (Math.abs(nb[0]) > 1 || Math.abs(nb[1]) > 1 || Math.abs(nb[2]) > 1) continue;
        const nbKey = posKey(nb);
        if (visited.has(nbKey)) continue;
        const bondId = bondBetweenCubies(cur, nb);
        if (bondId >= 0 && getBit(cube, bondId)) {
          visited.add(nbKey);
          comp.push(nb);
        }
      }
    }

    let hasCore = false;
    let centerCount = 0;
    let cornerCount = 0;
    let edgeCount = 0;
    const cubieIndices = [];

    for (const c of comp) {
      const m = Math.abs(c[0]) + Math.abs(c[1]) + Math.abs(c[2]);
      if (m === 0) hasCore = true;
      else {
        if (m === 1) centerCount++;
        else if (m === 2) edgeCount++;
        else if (m === 3) cornerCount++;
        cubieIndices.push(CUBIE_INDEX_BY_KEY.get(posKey(c)));
      }
    }

    // Core alone or single unbonded center: skip as non-piece
    if (comp.length === 1 && (hasCore || centerCount === 1)) {
      continue;
    }

    // Permanently fixed to core or spanning >= 2 face centers
    if (hasCore || centerCount >= 2) {
      const shape = describeBlockShape(comp);
      fixedBlocks.push({
        shape,
        size: comp.length,
        label: `${shape} (${describePieceLocation(comp)})`,
        cubieIndices,
      });
      continue;
    }

    if (comp.length === 1) {
      const kind = cornerCount === 1 ? 'corner' : 'edge';
      const piece = {
        id: nextId++,
        kind,
        groupKey: kind === 'corner' ? 'corners' : 'edges',
        groupLabel: kind === 'corner' ? 'Unbandaged corners' : 'Unbandaged edges',
        singularLabel: kind === 'corner' ? 'unbandaged corner' : 'unbandaged edge',
        pluralLabel: kind === 'corner' ? 'unbandaged corners' : 'unbandaged edges',
        size: 1,
        shape: '1×1×1',
        name: cubieSlotName(comp[0]),
        anchorCubieIdx: cubieIndices[0],
        cubieIndices,
      };
      pieces.push(piece);
      pieceByCubieIdx[cubieIndices[0]] = piece;
    } else {
      const shape = describeBlockShape(comp);
      const groupKey = `block:${shape}:${cornerCount}C${edgeCount}E${centerCount}M`;
      const piece = {
        id: nextId++,
        kind: 'block',
        groupKey,
        groupLabel: `${shape} blocks`,
        singularLabel: `${shape} block`,
        pluralLabel: `${shape} blocks`,
        size: comp.length,
        shape,
        name: describePieceLocation(comp),
        anchorCubieIdx: cubieIndices[0],
        cubieIndices,
      };
      pieces.push(piece);
      for (const idx of cubieIndices) {
        pieceByCubieIdx[idx] = piece;
      }
    }
  }

  return {
    pieces,
    fixedBlocks,
    pieceByCubieIdx,
  };
}

/**
 * Analyze how a shape-preserving 3x3x3 state (compact typed-array or full
 * cubie state) permutes and orients the rigid bandaged pieces of `decomp`.
 */
export function analyzePieceState(state, decomp) {
  if (state.perm) {
    return analyzeCompactPieceState(state, decomp);
  }
  const { pieces, pieceByCubieIdx } = decomp;
  const cubies = state.cubies;

  // Map each piece id -> destination piece id (where its anchor cubie landed)
  const destPieceId = new Map();
  const pieceById = new Map();
  for (const p of pieces) {
    pieceById.set(p.id, p);
    const anchorCubie = cubies[p.anchorCubieIdx];
    const landedCubieIdx = CUBIE_INDEX_BY_KEY.get(posKey(anchorCubie.pos));
    const targetPiece = pieceByCubieIdx[landedCubieIdx];
    destPieceId.set(p.id, targetPiece ? targetPiece.id : p.id);
  }

  // Group stats by groupKey
  const byGroup = new Map();
  const getGroupStat = (p) => {
    let g = byGroup.get(p.groupKey);
    if (!g) {
      g = {
        groupKey: p.groupKey,
        groupLabel: p.groupLabel,
        singularLabel: p.singularLabel,
        pluralLabel: p.pluralLabel,
        kind: p.kind,
        cycles: [],        // Array<Piece[]> (lengths >= 2)
        inPlace: [],       // Array<Piece> (twisted/flipped in place)
        affectedCount: 0,
      };
      byGroup.set(p.groupKey, g);
    }
    return g;
  };

  const visited = new Set();
  let totalAffectedPieces = 0;
  let totalAffectedCubies = 0;

  for (const p of pieces) {
    if (visited.has(p.id)) continue;

    // Trace cycle of piece IDs
    const chain = [];
    let curId = p.id;
    while (!visited.has(curId) && pieceById.has(curId)) {
      visited.add(curId);
      chain.push(pieceById.get(curId));
      curId = destPieceId.get(curId);
    }

    const g = getGroupStat(p);
    if (chain.length >= 2) {
      g.cycles.push(chain);
      g.affectedCount += chain.length;
      totalAffectedPieces += chain.length;
      for (const mp of chain) totalAffectedCubies += mp.size;
    } else {
      // Piece stayed in place: check if any cubie inside it is twisted/flipped
      let oriented = false;
      for (const idx of p.cubieIndices) {
        if (!isCubieSolved(cubies[idx])) {
          oriented = true;
          break;
        }
      }
      if (oriented) {
        g.inPlace.push(p);
        g.affectedCount += 1;
        totalAffectedPieces += 1;
        totalAffectedCubies += p.size;
      }
    }
  }

  for (const g of byGroup.values()) {
    g.cycles.sort((a, b) => b.length - a.length);
  }

  return {
    byGroup,
    totalAffectedPieces,
    totalAffectedCubies,
    isIdentity: totalAffectedPieces === 0,
  };
}

function analyzeCompactPieceState(state, decomp) {
  const { pieces, pieceByCubieIdx } = decomp;
  const perm = state.perm;
  const rot = state.rot;
  const nPieces = pieces.length;
  const visited = new Uint8Array(nPieces);
  const byGroup = new Map();
  let totalAffectedPieces = 0;
  let totalAffectedCubies = 0;

  const getGroupStat = (p) => {
    let g = byGroup.get(p.groupKey);
    if (!g) {
      g = {
        groupKey: p.groupKey,
        groupLabel: p.groupLabel,
        singularLabel: p.singularLabel,
        pluralLabel: p.pluralLabel,
        kind: p.kind,
        cycles: [],
        inPlace: [],
        affectedCount: 0,
      };
      byGroup.set(p.groupKey, g);
    }
    return g;
  };

  for (let pIdx = 0; pIdx < nPieces; pIdx++) {
    if (visited[pIdx]) continue;
    const p = pieces[pIdx];
    const nextP = pieceByCubieIdx[perm[p.anchorCubieIdx]];
    const nextId = nextP ? nextP.id : pIdx;

    if (nextId === pIdx) {
      visited[pIdx] = 1;
      const idxs = p.cubieIndices;
      let oriented = false;
      for (let k = 0; k < idxs.length; k++) {
        const ci = idxs[k];
        if (perm[ci] !== ci || rot[ci] !== 0) {
          oriented = true;
          break;
        }
      }
      if (oriented) {
        const g = getGroupStat(p);
        g.inPlace.push(p);
        g.affectedCount += 1;
        totalAffectedPieces += 1;
        totalAffectedCubies += p.size;
      }
      continue;
    }

    const chain = [];
    let curId = pIdx;
    while (!visited[curId]) {
      visited[curId] = 1;
      const cp = pieces[curId];
      chain.push(cp);
      const target = pieceByCubieIdx[perm[cp.anchorCubieIdx]];
      curId = target ? target.id : curId;
    }

    const g = getGroupStat(p);
    g.cycles.push(chain);
    g.affectedCount += chain.length;
    totalAffectedPieces += chain.length;
    for (let k = 0; k < chain.length; k++) totalAffectedCubies += chain[k].size;
  }

  for (const g of byGroup.values()) {
    if (g.cycles.length > 1) {
      g.cycles.sort((a, b) => b.length - a.length);
    }
  }

  return {
    byGroup,
    totalAffectedPieces,
    totalAffectedCubies,
    isIdentity: totalAffectedPieces === 0,
  };
}

// --- Structured Expression Helpers ---

function factorConjugate(moves) {
  let l = 0;
  let r = moves.length - 1;
  const setup = [];
  while (l + 1 < r) {
    if (moves[l] === oppositeTurn(moves[r])) {
      setup.push(moves[l]);
      l++;
      r--;
    } else if (
      l + 3 < r &&
      OPPOSITE_FACE[moves[l][0]] === moves[l + 1][0] &&
      moves[l] === oppositeTurn(moves[r - 1]) &&
      moves[l + 1] === oppositeTurn(moves[r])
    ) {
      // Opposite faces commute on every bandaged cube (disjoint blocker masks),
      // so e.g. U D ... U' D' factors identically as [U D : ...].
      setup.push(moves[l], moves[l + 1]);
      l += 2;
      r -= 2;
    } else {
      break;
    }
  }
  if (setup.length < 3 || r < l) return null;
  return {
    setup,
    core: moves.slice(l, r + 1),
  };
}

function factorExactCommutator(moves) {
  const n = moves.length;
  if (n < 6 || n % 2 !== 0) return null;
  const half = n / 2;
  for (let aLen = 1; aLen < half; aLen++) {
    const bLen = half - aLen;
    let ok = true;
    for (let i = 0; i < aLen; i++) {
      if (moves[half + i] !== oppositeTurn(moves[aLen - 1 - i])) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    for (let i = 0; i < bLen; i++) {
      if (moves[half + aLen + i] !== oppositeTurn(moves[aLen + bLen - 1 - i])) {
        ok = false;
        break;
      }
    }
    if (ok) {
      return `[${moves.slice(0, aLen).join(' ')}, ${moves.slice(aLen, half).join(' ')}]`;
    }
  }
  return null;
}

function factorExactPower(moves) {
  const n = moves.length;
  if (n < 6) return null;
  for (let k = Math.min(n >> 1, 12); k >= 2; k--) {
    if (n % k !== 0) continue;
    const u = n / k;
    if (u < 2) continue;
    let ok = true;
    for (let i = u; i < n; i++) {
      if (moves[i] !== moves[i % u]) {
        ok = false;
        break;
      }
    }
    if (ok) {
      return { text: `(${moves.slice(0, u).join(' ')}) × ${k}`, u, k };
    }
  }
  return null;
}

function makeBaseExpr(moves) {
  const simplified = foldOuterPairsToSlices(simplifySequence(moves));
  const factored = factorConjugate(simplified);
  if (factored) {
    const setupText = factored.setup.join(' ');
    const coreText = factored.core.join(' ');
    const canonicalMoves = [...factored.setup, ...factored.core, ...invertSequence(factored.setup)];
    return {
      type: 'base',
      moves: canonicalMoves,
      estMoves: canonicalMoves.length,
      text: `[${setupText} : ${coreText}]`,
      cost: 10 + factored.setup.length * 1.5 + factored.core.length * 1.0,
    };
  }
  // Post-pass readability factoring on flat sequences: prefer exact power for k >= 3
  // (e.g. (U2 B2) × 3), exact commutator [A, B] (e.g. [U B2 U', F']), then k === 2 power.
  const pow = factorExactPower(simplified);
  const text =
    (pow && pow.k >= 3 && pow.text) ||
    factorExactCommutator(simplified) ||
    (pow && pow.text) ||
    simplified.join(' ');
  return {
    type: 'base',
    moves: simplified,
    estMoves: simplified.length,
    text,
    cost: 10 + simplified.length * 1.0,
  };
}

function makePowerExpr(inner, k) {
  const estMoves = inner.estMoves * k;
  const rawCost = inner.cost + 2 + k * 1.2 + estMoves * 0.3;
  // A repeated flat trigger (e.g. (E2 B2) × 2 or (U B' U' B) × 3, whether from a
  // base loop or a flattened base·base product) should never cost more than an
  // unstructured flat sequence of the same move count.
  const isFlatBase =
    inner.type === 'base' ||
    (inner.type === 'product' && inner.a.type === 'base' && inner.b.type === 'base');
  const cost = isFlatBase ? Math.min(10 + estMoves, rawCost) : rawCost;
  return {
    type: 'power',
    inner,
    k,
    estMoves,
    text: null,
    cost,
  };
}

function makeCommExpr(a, b, invertB = false) {
  const isNested = a.type !== 'base' || b.type !== 'base';
  const estMoves = 2 * (a.estMoves + b.estMoves);
  return {
    type: 'comm',
    a,
    b,
    invertB,
    estMoves,
    text: null,
    cost: (isNested ? 32 : 20) + (a.cost + b.cost) * 0.55 + estMoves * 0.14,
  };
}

function fastSeamCancelledLen(aMoves, bMoves) {
  let i = aMoves.length - 1;
  let j = 0;
  let len = aMoves.length + bMoves.length;
  while (i >= 0 && j < bMoves.length && aMoves[i][0] === bMoves[j][0]) {
    if (aMoves[i] === oppositeTurn(bMoves[j])) {
      len -= 2;
      i--;
      j++;
    } else {
      // Same face merges into 1 turn (no further cascading possible at this seam)
      len -= 1;
      break;
    }
  }
  return len;
}

function isStructuredBaseText(text) {
  return text !== null && (text.includes('[') || text.includes('('));
}

function makeProductExpr(a, b, invertB = false, bInvMoves = null) {
  if (a.type === 'base' && b.type === 'base') {
    const bMoves = invertB ? (bInvMoves || invertSequence(b.moves)) : b.moves;
    const estMoves = fastSeamCancelledLen(a.moves, bMoves);
    const hasStructured = isStructuredBaseText(a.text) || isStructuredBaseText(b.text);
    const cost = hasStructured
      ? Math.min(10 + estMoves, a.cost - 10 + (b.cost - 10) + 11.5)
      : 10 + estMoves;
    return {
      type: 'product',
      a,
      b,
      invertB,
      estMoves,
      text: null,
      cost,
    };
  }
  const estMoves = a.estMoves + b.estMoves;
  return {
    type: 'product',
    a,
    b,
    invertB,
    estMoves,
    text: null,
    cost: 24 + (a.cost + b.cost) * 0.55 + estMoves * 0.14,
  };
}

function formatExprText(expr) {
  if (expr.text !== null) return expr.text;
  if (expr.type === 'power') {
    expr.text = `(${formatExprText(expr.inner)}) × ${expr.k}`;
  } else if (expr.type === 'comm') {
    const bText = expr.invertB ? invertExprText(expr.b) : formatExprText(expr.b);
    expr.text = `[${formatExprText(expr.a)}, ${bText}]`;
  } else if (expr.type === 'product') {
    const aText = formatExprText(expr.a);
    const bText = expr.invertB ? invertExprText(expr.b) : formatExprText(expr.b);
    if (
      expr.a.type === 'base' &&
      expr.b.type === 'base' &&
      !isStructuredBaseText(aText) &&
      !isStructuredBaseText(bText)
    ) {
      const bMoves = expr.invertB ? invertSequence(expr.b.moves) : expr.b.moves;
      expr.text = makeBaseExpr([...expr.a.moves, ...bMoves]).text;
    } else {
      expr.text = `${aText} ${bText}`;
    }
  } else {
    expr.text = '';
  }
  return expr.text;
}

function formatInvertedExprText(expr) {
  if (expr.type === 'base') {
    return makeBaseExpr(invertSequence(expr.moves)).text;
  }
  if (expr.type === 'power') {
    return `(${formatInvertedExprText(expr.inner)}) × ${expr.k}`;
  }
  if (expr.type === 'comm') {
    // [A, B]' = [B, A], and [A, B']' = [B', A]
    const first = expr.invertB ? formatInvertedExprText(expr.b) : formatExprText(expr.b);
    return `[${first}, ${formatExprText(expr.a)}]`;
  }
  if (expr.type === 'product') {
    // (A B)' = B' A', and (A B')' = B A'
    const first = expr.invertB ? formatExprText(expr.b) : formatInvertedExprText(expr.b);
    const second = formatInvertedExprText(expr.a);
    if (
      expr.a.type === 'base' &&
      expr.b.type === 'base' &&
      !isStructuredBaseText(first) &&
      !isStructuredBaseText(second)
    ) {
      const bMoves = expr.invertB ? expr.b.moves : invertSequence(expr.b.moves);
      const aMoves = invertSequence(expr.a.moves);
      return makeBaseExpr([...bMoves, ...aMoves]).text;
    }
    return `${first} ${second}`;
  }
  return '';
}

function invertExprText(expr) {
  return formatInvertedExprText(expr);
}

function unexpandedExprMoves(expr) {
  if (expr.type === 'base') return expr.moves.length;
  if (expr.type === 'power') return unexpandedExprMoves(expr.inner) * expr.k;
  if (expr.type === 'comm') return 2 * (unexpandedExprMoves(expr.a) + unexpandedExprMoves(expr.b));
  if (expr.type === 'product') return unexpandedExprMoves(expr.a) + unexpandedExprMoves(expr.b);
  return expr.estMoves;
}

export function expandExprMoves(expr) {
  if (expr.type === 'base') {
    return expr.moves.slice();
  }
  if (expr.type === 'power') {
    const inner = expandExprMoves(expr.inner);
    const out = [];
    for (let i = 0; i < expr.k; i++) out.push(...inner);
    return simplifySequence(out);
  }
  if (expr.type === 'comm') {
    const a = expandExprMoves(expr.a);
    const bRaw = expandExprMoves(expr.b);
    const b = expr.invertB ? invertSequence(bRaw) : bRaw;
    return simplifySequence([...a, ...b, ...invertSequence(a), ...invertSequence(b)]);
  }
  if (expr.type === 'product') {
    const a = expandExprMoves(expr.a);
    const bRaw = expandExprMoves(expr.b);
    const b = expr.invertB ? invertSequence(bRaw) : bRaw;
    return simplifySequence([...a, ...b]);
  }
  return [];
}

// --- Phase 1: Base Shapespace Loop Harvesting ---

function reconstructForwardPath(state, seenMap) {
  const moves = [];
  let cur = state;
  while (true) {
    const entry = seenMap.get(cur);
    if (!entry || entry.parent === null) break;
    moves.push(entry.move);
    cur = entry.parent;
  }
  moves.reverse();
  return moves;
}

function harvestBaseLoops(cube, decomp, { bfsMaxNodes, bfsTargetLoops, randomTrials, randomMaxLen, onProgress }) {
  const byStateKey = new Map(); // stateKey -> { moves, state, invState, affectedCubies, groupsTouched }
  const seenGroups = new Set();
  const totalPieceGroups = new Set(decomp.pieces.map((p) => p.groupKey)).size;

  const registerLoop = (rawMoves) => {
    const moves = simplifySequence(rawMoves);
    if (moves.length === 0) return;
    const state = getCompactStateAfterMoves(moves);
    const key = serializeCompact(state);
    const existing = byStateKey.get(key);
    if (existing && moves.length >= existing.moves.length) return;

    const pa = analyzeCompactPieceState(state, decomp);
    if (pa.isIdentity) return;

    const groupsTouched = [];
    for (const [gk, g] of pa.byGroup.entries()) {
      if (g.affectedCount > 0) {
        groupsTouched.push(gk);
        seenGroups.add(gk);
      }
    }

    byStateKey.set(key, {
      moves,
      state,
      invState: invertCompact(state),
      affectedCubies: pa.totalAffectedCubies,
      groupsTouched,
    });
  };

  // 1a. Node-budgeted systematic BFS fundamental cycles.
  // No artificial depth cap so narrow high-diameter corridors (e.g. depth 100+)
  // are traversed completely when the component stays within `bfsMaxNodes`.
  const seen = new Map([[cube, { parent: null, move: null, depth: 0 }]]);
  let frontier = [{ state: cube, lastFace: null, depth: 0 }];
  let depth = 0;
  let hitNodeCap = false;
  let hitLoopCap = false;
  const innerLoopCap = bfsTargetLoops * 3;
  const hardLoopCap = bfsTargetLoops * 6;
  const absoluteLoopCap = bfsTargetLoops * 12;

  while (frontier.length > 0) {
    const nextFrontier = [];
    for (let i = 0; i < frontier.length; i++) {
      const allGroupsSeenNow = seenGroups.size >= totalPieceGroups;
      if (
        (allGroupsSeenNow &&
          ((depth >= 3 && byStateKey.size >= innerLoopCap) || byStateKey.size >= hardLoopCap)) ||
        (depth >= 5 && byStateKey.size >= absoluteLoopCap)
      ) {
        hitLoopCap = true;
        break;
      }

      const { state, lastFace, depth: d } = frontier[i];
      const forbiddenOpp =
        lastFace !== null ? CANONICAL_FORBIDDEN_AFTER[lastFace] : undefined;

      for (let f = 0; f < FACES.length; f++) {
        const face = FACES[f];
        if (face === lastFace || face === forbiddenOpp) continue;
        if ((state & BLOCKERS[face]) !== 0n) continue;

        const t1 = applyQuarterTurn(state, face);
        const t2 = applyQuarterTurn(t1, face);
        const t3 = applyQuarterTurn(t2, face);
        const nextStates = [t1, t2, t3];
        const nextMoves = [face, `${face}2`, `${face}'`];

        for (let k = 0; k < 3; k++) {
          const ns = nextStates[k];
          const mv = nextMoves[k];
          const ex = seen.get(ns);
          if (!ex) {
            if (seen.size >= bfsMaxNodes) {
              hitNodeCap = true;
              continue;
            }
            seen.set(ns, { parent: state, move: mv, depth: d + 1 });
            nextFrontier.push({ state: ns, lastFace: face, depth: d + 1 });
          } else {
            const pathU = reconstructForwardPath(state, seen);
            const pathV = reconstructForwardPath(ns, seen);
            registerLoop(pathU.concat([mv], invertSequence(pathV)));
          }
        }
      }
    }

    if (hitLoopCap) {
      break;
    }

    depth++;
    frontier = nextFrontier;

    if (onProgress && (depth <= 6 || depth % 10 === 0)) {
      onProgress({
        phase: 'harvest',
        detail: `Scanning shapespace (depth ${depth}, ${seen.size.toLocaleString()} shapes, ${byStateKey.size} base loops)…`,
      });
    }

    // Stop early only once we've explored deeply enough AND either covered all
    // piece groups or reached the node cap with loops already found.
    const allGroupsSeen = seenGroups.size >= totalPieceGroups;
    const minBfsDepth = bfsTargetLoops >= 1000 ? 9 : 6;
    if (depth >= minBfsDepth && byStateKey.size >= bfsTargetLoops && allGroupsSeen) {
      break;
    }
    if (hitNodeCap && byStateKey.size > 0) {
      break;
    }
  }

  const fullyExplored = frontier.length === 0 && !hitNodeCap && !hitLoopCap;

  // 1b. Multi-length randomized out-and-back walks (only needed if BFS did not
  // exhaust the full connected component!)
  if (!fullyExplored) {
    for (let t = 0; t < randomTrials; t++) {
      const dist = 5 + Math.floor(((t % 6) / 5) * (randomMaxLen - 5));
      const { moves } = randomOutAndBack(cube, dist, { maxNodes: 60_000 });
      if (moves.length > 0) {
        registerLoop(moves);
      }
      if (onProgress && t % 15 === 14) {
        onProgress({ phase: 'harvest', detail: `Exploring deeper paths (${byStateKey.size} base loops)…` });
      }
    }
  }

  return {
    loops: Array.from(byStateKey.values()),
    exploredShapes: seen.size,
    fullyExplored,
  };
}

// --- Phase 2: Fast State-Composed Synthesis ---

function gcd(a, b) {
  while (b !== 0) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a;
}

function lcm(a, b) {
  return (a / gcd(a, b)) * b;
}

/**
 * Exact O(26) order & disjoint cycle-order computation for corners and edges.
 * Replaces repeated O(26) state multiplication loops (10x-30x faster).
 */
export function computeStateOrder(state, maxOrder = 60) {
  if (state.perm) {
    return computeCompactOrder(state, maxOrder);
  }
  const cubies = state.cubies;
  const n = cubies.length;
  const visited = new Uint8Array(n);
  const perm = new Int8Array(n);
  for (let i = 0; i < n; i++) {
    perm[i] = CUBIE_INDEX_BY_KEY.get(posKey(cubies[i].pos));
  }

  let order = 1;
  const cycleOrders = [];

  for (let i = 0; i < n; i++) {
    if (visited[i]) continue;
    const h = cubies[i].home;
    const m = Math.abs(h[0]) + Math.abs(h[1]) + Math.abs(h[2]);
    if (m <= 1) {
      visited[i] = 1;
      if (m === 1 && perm[i] !== i) {
        // Track center-position cycle length when slice moves displace centers
        let clen = 1;
        let cur = perm[i];
        while (cur !== i) {
          visited[cur] = 1;
          cur = perm[cur];
          clen++;
        }
        cycleOrders.push(clen);
        order = lcm(order, clen);
        if (order > maxOrder) {
          return { order: 0, cycleOrders };
        }
      }
      continue;
    }

    let len = 1;
    let cur = perm[i];
    let curStickers = cubies[i].stickers;
    visited[i] = 1;

    while (cur !== i) {
      visited[cur] = 1;
      const cb = cubies[cur];
      const nextStickers = {};
      for (const dirB in cb.stickers) {
        nextStickers[dirB] = curStickers[cb.stickers[dirB]];
      }
      curStickers = nextStickers;
      cur = perm[cur];
      len++;
    }

    let oriented = true;
    for (const dir in curStickers) {
      if (curStickers[dir] !== dir) {
        oriented = false;
        break;
      }
    }

    const cycOrd = oriented ? len : len * (m === 2 ? 2 : 3);
    if (cycOrd > 1) {
      cycleOrders.push(cycOrd);
      order = lcm(order, cycOrd);
      if (order > maxOrder) {
        return { order: 0, cycleOrders };
      }
    }
  }

  return { order, cycleOrders };
}

function computeSmallOrderAndPowers(state, maxOrder = 48, { onlyReducing = false } = {}) {
  const { order, cycleOrders } = computeStateOrder(state, maxOrder);
  if (order <= 2) return [];
  const divisors = [];
  for (let d = 2; d < order; d++) {
    if (order % d !== 0) continue;
    if (onlyReducing && !cycleOrders.some((co) => d % co === 0)) continue;
    divisors.push(d);
  }
  return divisors;
}

/**
 * Synthesize a curated pool of structured, low-support shape-preserving
 * sequences for `cube`.
 */
export function buildGuideData(inputCube, options = {}) {
  const { depth = 'deep', onProgress = null } = options;
  const isDeep = depth !== 'fast';
  const cube = closeImpliedBonds(inputCube);

  const decomp = decomposeBandagedPieces(cube);

  if (getUnblockedFaces(cube).length === 0) {
    return {
      status: 'locked',
      cubeHex: '0x' + cube.toString(16),
      decomp,
      defaultStageOrder: [],
      movableByGroup: {},
      candidates: [],
      baseLoopCount: 0,
      reason: 'All faces are blocked — no turns are possible on this cube.',
    };
  }

  const budget = isDeep
    ? {
        bfsMaxNodes: 160_000,
        bfsTargetLoops: 1_100,
        randomTrials: 320,
        randomMaxLen: 28,
        basePoolLimit: 320,
        commLimit: 240,
        commInvLimit: 120,
        prodLimit: 120,
        prodInvLimit: 80,
        nestedBaseLimit: 110,
        nestedCleanLimit: 84,
      }
    : {
        bfsMaxNodes: 6_000,
        bfsTargetLoops: 90,
        randomTrials: 36,
        randomMaxLen: 16,
        basePoolLimit: 75,
        commLimit: 55,
        commInvLimit: 24,
        prodLimit: 28,
        prodInvLimit: 20,
        nestedBaseLimit: 28,
        nestedCleanLimit: 20,
      };

  const {
    loops: harvested,
    exploredShapes,
    fullyExplored,
  } = harvestBaseLoops(cube, decomp, {
    ...budget,
    onProgress,
  });

  if (harvested.length === 0) {
    if (fullyExplored) {
      return {
        status: 'trivial',
        cubeHex: '0x' + cube.toString(16),
        decomp,
        defaultStageOrder: [],
        movableByGroup: {},
        candidates: [],
        baseLoopCount: 0,
        exploredShapes,
        reason: `Restoring cubeshape solves this puzzle completely — every path back to the solved shape leaves all 3×3×3 pieces solved (explored all ${exploredShapes.toLocaleString()} reachable shapes).`,
      };
    }
    return {
      status: 'no_loops',
      cubeHex: '0x' + cube.toString(16),
      decomp,
      defaultStageOrder: [],
      movableByGroup: {},
      candidates: [],
      baseLoopCount: 0,
      exploredShapes,
      reason: 'No non-trivial shape-preserving sequences found within the search budget.',
    };
  }

  // Empirical mobility: track every piece ID that ever moves in any base loop
  const movedPieceIds = new Set();
  for (const h of harvested) {
    const pa = analyzePieceState(h.state, decomp);
    for (const g of pa.byGroup.values()) {
      for (const ch of g.cycles) for (const p of ch) movedPieceIds.add(p.id);
      for (const p of g.inPlace) movedPieceIds.add(p.id);
    }
  }

  // Stratified basePool selection: guarantee every movable piece group gets its
  // shortest representative loops in the pool even if another group has hundreds
  // of shorter 1-3 move loops!
  harvested.sort((a, b) => a.moves.length - b.moves.length || a.affectedCubies - b.affectedCubies);

  const selectedSet = new Set();
  const selected = [];
  const addToPool = (h) => {
    if (selectedSet.has(h)) return false;
    selectedSet.add(h);
    selected.push(h);
    return true;
  };

  // Pass 1: up to 8 shortest loops per movable piece group (preferring fewer groups touched)
  const allGroups = new Set(decomp.pieces.map((p) => p.groupKey));
  for (const gk of allGroups) {
    const touching = harvested
      .filter((h) => h.groupsTouched.includes(gk))
      .sort(
        (a, b) =>
          a.groupsTouched.length - b.groupsTouched.length ||
          a.moves.length - b.moves.length ||
          a.affectedCubies - b.affectedCubies,
      );
    let added = 0;
    for (const h of touching) {
      if (addToPool(h) && ++added >= 8) break;
    }
  }

  // Pass 2: fill remaining slots with overall shortest / lowest-support loops
  for (const h of harvested) {
    if (selected.length >= budget.basePoolLimit) break;
    addToPool(h);
  }

  const basePool = selected.map((h) => ({
    ...h,
    expr: makeBaseExpr(h.moves),
  }));

  // 1c. Enrich basePool with short 3-move conjugates X·Y·X' of 1-move shape-preserving
  // turns (e.g. R U R', L U2 L'). Because 1-move shape-preserving turns return straight
  // to home shape, BFS never chains them into X·Y·X' even on medium/large-N puzzles.
  const baseStateKeys = new Set(basePool.map((b) => serializeCompact(b.state)));
  {
    const shortOuter = basePool
      .filter((b) => b.moves.length <= 2 && !b.moves.some(isSliceMove))
      .slice(0, 18);
    const shortSingle = shortOuter.filter((b) => b.moves.length === 1 && b.moves[0][1] !== '2');
    const conjExtras = [];
    const maxConj = 36;
    for (let i = 0; i < shortSingle.length && conjExtras.length < maxConj; i++) {
      const x = shortSingle[i];
      for (let j = 0; j < shortOuter.length && conjExtras.length < maxConj; j++) {
        const y = shortOuter[j];
        if (x.moves[0][0] === y.moves[0][0]) continue;
        const moves = simplifySequence([...x.moves, ...y.moves, ...invertSequence(x.moves)]);
        if (moves.length <= y.moves.length || moves.length > 4) continue;
        const st = conjugateByCompact(x.state, y.state, x.invState);
        const key = serializeCompact(st);
        if (baseStateKeys.has(key)) continue;
        baseStateKeys.add(key);
        const pa = analyzeCompactPieceState(st, decomp);
        if (pa.isIdentity) continue;
        conjExtras.push({
          moves,
          state: st,
          invState: invertCompact(st),
          affectedCubies: pa.totalAffectedCubies,
          groupsTouched: Array.from(pa.byGroup.keys()).filter((gk) => pa.byGroup.get(gk).affectedCount > 0),
          expr: makeBaseExpr(moves),
        });
      }
    }
    for (const ce of conjExtras) {
      if (basePool.length >= budget.basePoolLimit) break;
      basePool.push(ce);
    }
  }

  // 1d. Seed completely free middle slices (M, E, S) at the front of basePool so
  // commutators & products like [M', U2] and (M' · U) × 4 are discovered natively.
  // Raw slice turns displace centers and are rejected by `consider()`, while any
  // net-zero-rotation combination returns all 6 centers home and stays 100% legal.
  const freeSlices = getFreeSlices(cube);
  if (freeSlices.length > 0) {
    const sliceEntries = [];
    for (const sf of freeSlices) {
      for (const mv of [sf, `${sf}2`, `${sf}'`]) {
        const moves = [mv];
        const st = getCompactStateAfterMoves(moves);
        sliceEntries.push({
          moves,
          state: st,
          invState: invertCompact(st),
          affectedCubies: 4,
          groupsTouched: ['edges'],
          isSliceBase: true,
          expr: makeBaseExpr(moves),
        });
      }
    }
    basePool.unshift(...sliceEntries);
  }

  // Deduplicated candidate map keyed by compact 26-char state key (fast during synthesis;
  // symmetry orbit dedup runs afterward on the compact survivor set!).
  const bestByState = new Map();

  const consider = (expr, state) => {
    // Reject any sequence whose net whole-cube center frame is displaced
    if (!areCompactCentersHome(state)) return null;

    const stateKey = serializeCompact(state);
    const existing = bestByState.get(stateKey);
    if (existing && existing.expr.cost <= expr.cost) {
      return existing;
    }

    const pa = analyzeCompactPieceState(state, decomp);
    if (pa.isIdentity) return null;

    // Keep base loops unconditionally; for synthesized candidates keep clean low-support ones
    const numGroupsTouched = pa.byGroup.size;
    if (expr.type !== 'base' && pa.totalAffectedPieces > 8 && numGroupsTouched > 1) {
      return null;
    }

    const entry = {
      expr,
      state,
      stateKey,
      pa,
      numGroupsTouched,
      maxPowerChecked: existing ? existing.maxPowerChecked : 0,
    };
    bestByState.set(stateKey, entry);
    return entry;
  };

  const considerWithPowers = (expr, state, maxOrder) => {
    const entry = consider(expr, state);
    // If an already-cheaper entry with the exact same state already checked powers up to maxOrder, skip!
    if (entry && entry.expr !== expr && entry.maxPowerChecked >= maxOrder) {
      return entry;
    }
    if (entry && maxOrder > entry.maxPowerChecked) {
      entry.maxPowerChecked = maxOrder;
    }
    // Even if `expr` touches > 8 pieces across multiple groups (or displaces centers
    // via a slice move) and wasn't stored directly, its canceling powers (expr)^k
    // can return centers home and collapse to a pure low-support cycle or flip!
    const onlyReducing = !entry || entry.pa.totalAffectedPieces > 8;
    const divs = computeSmallOrderAndPowers(state, maxOrder, { onlyReducing });
    for (let d = 0; d < divs.length; d++) {
      const k = divs[d];
      if (expr.type !== 'base' && expr.estMoves * k > 180) continue;
      consider(makePowerExpr(expr, k), powerCompact(state, k));
    }
    return entry;
  };

  // 2a. Base loops + their canceling powers
  for (const b of basePool) {
    if (b.isSliceBase) continue;
    consider(b.expr, b.state);
    const divs = computeSmallOrderAndPowers(b.state, 60);
    for (const k of divs) {
      consider(makePowerExpr(b.expr, k), powerCompact(b.state, k));
    }
  }

  if (onProgress) {
    onProgress({ phase: 'synthesize', detail: `Synthesizing commutators from ${basePool.length} loops...` });
  }

  // 2b. First-level commutators [A, B] + canceling powers ([A, B])k
  const commSlice = basePool.slice(0, budget.commLimit);
  for (let i = 0; i < commSlice.length; i++) {
    const a = commSlice[i];
    for (let j = i + 1; j < commSlice.length; j++) {
      const b = commSlice[j];

      const c1 = commutatorCompact(a.state, b.state, a.invState, b.invState);
      considerWithPowers(makeCommExpr(a.expr, b.expr, false), c1, 36);

      if (i < budget.commInvLimit && j < budget.commInvLimit) {
        const c2 = commutatorCompact(a.state, b.invState, a.invState, b.state);
        considerWithPowers(makeCommExpr(a.expr, b.expr, true), c2, 24);
      }
    }
  }

  // 2c. Products (A)(B) & (A)(B') & their canceling powers.
  // Also pair the shortest base loops (top 40) against the entire basePool so
  // short-loop + medium-loop parity/cycle cancellations are never missed.
  const baseInvMoves = basePool.map((e) => invertSequence(e.expr.moves));
  const shortProdLimit = Math.min(basePool.length, isDeep ? 40 : 18);
  for (let i = 0; i < Math.min(basePool.length, budget.prodLimit); i++) {
    const a = basePool[i];
    const jMax = i < shortProdLimit ? basePool.length : Math.min(basePool.length, budget.prodLimit);
    for (let j = i + 1; j < jMax; j++) {
      const b = basePool[j];
      const pState = composeCompact(a.state, b.state);
      considerWithPowers(makeProductExpr(a.expr, b.expr, false), pState, 30);

      if (i < shortProdLimit || (i < budget.prodInvLimit && j < budget.prodInvLimit)) {
        const pInvState = composeCompact(a.state, b.invState);
        considerWithPowers(makeProductExpr(a.expr, b.expr, true, baseInvMoves[j]), pInvState, 24);
      }
    }
  }

  if (onProgress) {
    onProgress({ phase: 'refine', detail: 'Refining clean stage algorithms...' });
  }

  // 2d. Stratified level-2 commutators: ensure pure orientation-in-place algs per group
  // (up to 8 pieces, e.g. 6-edge flips like (F · L' U L) × 5 -> 2-edge flip via [alg, L])
  // and per-group pure cycles aren't crowded out of cleanPool.
  const allBest = Array.from(bestByState.values());
  const allSmall = allBest.filter(
    (e) => e.pa.totalAffectedPieces >= 2 && e.pa.totalAffectedPieces <= 6,
  );
  const cleanChosen = new Set();
  const cleanList = [];
  const addClean = (e) => {
    if (cleanChosen.has(e)) return false;
    cleanChosen.add(e);
    cleanList.push(e);
    return true;
  };

  // Reserve up to 4 slots PER group for pure in-place orientation candidates (<= 8 pieces),
  // preferring shortest cost so 20-30m 6-flips collapse directly into ~40-70m 2-flips!
  for (const gk of allGroups) {
    const pureOri = allBest
      .filter((e) => {
        if (e.numGroupsTouched !== 1 || e.pa.totalAffectedPieces > 8) return false;
        const g = e.pa.byGroup.get(gk);
        return g && g.cycles.length === 0 && g.inPlace.length > 0;
      })
      .sort((a, b) => a.expr.cost - b.expr.cost || a.pa.totalAffectedPieces - b.pa.totalAffectedPieces);
    let added = 0;
    for (let i = 0; i < pureOri.length && added < 4; i++) {
      if (addClean(pureOri[i])) added++;
    }
  }

  // Reserve slots for low-support in-place orientation candidates (even impure)
  const oriCands = allSmall
    .filter((e) => {
      for (const g of e.pa.byGroup.values()) {
        if (g.inPlace.length > 0) return true;
      }
      return false;
    })
    .sort((a, b) => a.pa.totalAffectedPieces - b.pa.totalAffectedPieces || a.expr.cost - b.expr.cost);
  let oriAdded = 0;
  for (let i = 0; i < oriCands.length && oriAdded < 6; i++) {
    if (addClean(oriCands[i])) oriAdded++;
  }

  // Reserve slots per group for pure single-group candidates
  for (const gk of allGroups) {
    const pureGroup = allSmall
      .filter((e) => e.numGroupsTouched === 1 && e.pa.byGroup.get(gk)?.affectedCount > 0)
      .sort((a, b) => a.pa.totalAffectedPieces - b.pa.totalAffectedPieces || a.expr.cost - b.expr.cost);
    let added = 0;
    for (let i = 0; i < pureGroup.length && added < 4; i++) {
      if (addClean(pureGroup[i])) added++;
    }
  }

  // Fill remaining slots with lowest-support / lowest-cost candidates
  allSmall.sort((a, b) => a.pa.totalAffectedPieces - b.pa.totalAffectedPieces || a.expr.cost - b.expr.cost);
  const cleanLimit = budget.nestedCleanLimit + 10;
  for (let i = 0; i < allSmall.length && cleanList.length < cleanLimit; i++) {
    addClean(allSmall[i]);
  }

  const cleanPool = cleanList.map((e) => ({ ...e, invState: invertCompact(e.state) }));
  const nestedBases = basePool.slice(0, budget.nestedBaseLimit);
  for (const clean of cleanPool) {
    for (let j = 0; j < nestedBases.length; j++) {
      const b = nestedBases[j];
      const cState = commutatorCompact(clean.state, b.state, clean.invState, b.invState);
      considerWithPowers(makeCommExpr(clean.expr, b.expr, false), cState, 18);
    }
  }

  // 2d-conj: Conjugate top low-support clean algs by shortest non-slice base loops
  // S · clean · S' so orbit-bridging & GF(3) twists reuse concise known cores cleanly.
  {
    const conjSetups = basePool
      .filter((b) => !b.isSliceBase && b.moves.length <= 5)
      .slice(0, 16)
      .map((s) => ({ ...s, invMoves: invertSequence(s.moves) }));
    if (conjSetups.length > 0) {
      const conjCores = Array.from(bestByState.values())
        .filter(
          (e) =>
            e.numGroupsTouched === 1 &&
            e.pa.totalAffectedPieces <= 4 &&
            e.expr.estMoves <= 16,
        )
        .sort((a, b) => a.expr.cost - b.expr.cost)
        .slice(0, 20);
      for (let ci = 0; ci < conjCores.length; ci++) {
        const core = conjCores[ci];
        const coreMoves = expandExprMoves(core.expr);
        for (let si = 0; si < conjSetups.length; si++) {
          const s = conjSetups[si];
          const st = conjugateByCompact(s.state, core.state, s.invState);
          const existing = bestByState.get(serializeCompact(st));
          if (existing && existing.expr.cost <= 10 + coreMoves.length + s.moves.length * 1.5) {
            continue;
          }
          consider(makeBaseExpr([...s.moves, ...coreMoves, ...s.invMoves]), st);
        }
      }
    }
  }

  // 2e. Orientation-extraction pass (fast < 1ms):
  //   (i) Multiply same-support pure cycles/swaps (cancels permutation -> pure 2-flip / 2-twist!)
  //  (ii) If edges or corners still lack a short pure flip/twist, multiply pairs of short
  //       1-level commutators (including longer base-loop commutators up to 36m).
  const hasShortPureOri = (gk) => {
    for (const e of bestByState.values()) {
      if (e.numGroupsTouched !== 1) continue;
      const g = e.pa.byGroup.get(gk);
      if (g && g.cycles.length === 0 && g.inPlace.length > 0 && e.expr.estMoves <= 36) {
        return true;
      }
    }
    return false;
  };

  for (const gk of ['edges', 'corners']) {
    if (!allGroups.has(gk) || hasShortPureOri(gk)) continue;
    const bySupport = new Map();
    for (const e of bestByState.values()) {
      if (e.numGroupsTouched !== 1 || e.pa.totalAffectedPieces > 4) continue;
      const g = e.pa.byGroup.get(gk);
      if (!g || g.affectedCount === 0 || g.cycles.length === 0) continue;
      const ids = [];
      for (const ch of g.cycles) for (const p of ch) ids.push(p.id);
      for (const p of g.inPlace) ids.push(p.id);
      ids.sort((a, b) => a - b);
      const supKey = ids.join(',');
      let list = bySupport.get(supKey);
      if (!list) {
        list = [];
        bySupport.set(supKey, list);
      }
      if (list.length < 10) list.push(e);
    }

    for (const list of bySupport.values()) {
      if (list.length < 2) continue;
      const withInv = list.map((e) => ({ ...e, invState: invertCompact(e.state) }));
      for (let i = 0; i < withInv.length; i++) {
        for (let j = i + 1; j < withInv.length; j++) {
          const a = withInv[i];
          const b = withInv[j];
          consider(makeProductExpr(a.expr, b.expr, false), composeCompact(a.state, b.state));
          consider(makeProductExpr(a.expr, b.expr, true), composeCompact(a.state, b.invState));
        }
      }
    }
  }

  const needsEdgeOri = allGroups.has('edges') && !hasShortPureOri('edges');
  const needsCornerOri = allGroups.has('corners') && !hasShortPureOri('corners');
  if (needsEdgeOri || needsCornerOri) {
    const shortComms = Array.from(bestByState.values())
      .filter((e) => e.expr.type === 'comm' && e.expr.estMoves <= 36)
      .sort((a, b) => a.expr.estMoves - b.expr.estMoves || a.expr.cost - b.expr.cost)
      .slice(0, isDeep ? 44 : 36)
      .map((e) => ({ ...e, invState: invertCompact(e.state) }));

    for (let i = 0; i < shortComms.length; i++) {
      const a = shortComms[i];
      for (let j = i + 1; j < shortComms.length; j++) {
        const b = shortComms[j];
        considerWithPowers(makeProductExpr(a.expr, b.expr, false), composeCompact(a.state, b.state), 24);
        if (i < 22 && j < 22) {
          considerWithPowers(makeProductExpr(a.expr, b.expr, true), composeCompact(a.state, b.invState), 24);
        }
      }
    }
  }

  // 3. Cheapest-First Symmetry + Inverse Orbit Deduplication
  // Sorting by cost ascending first means we only conjugate the surviving
  // minimum-cost orbit representatives instead of every intermediate candidate.
  const auts = getShapeAutomorphisms(cube);
  const sortedEntries = Array.from(bestByState.values());
  for (let i = 0; i < sortedEntries.length; i++) {
    for (const g of sortedEntries[i].pa.byGroup.values()) {
      for (const ch of g.cycles) for (const p of ch) movedPieceIds.add(p.id);
      for (const p of g.inPlace) movedPieceIds.add(p.id);
    }
  }
  sortedEntries.sort((a, b) => a.expr.cost - b.expr.cost || a.stateKey.localeCompare(b.stateKey));

  const seenOrbitStates = new Set();
  const survivors = [];

  for (let eIdx = 0; eIdx < sortedEntries.length; eIdx++) {
    const entry = sortedEntries[eIdx];
    if (seenOrbitStates.has(entry.stateKey)) continue;
    survivors.push(entry);

    const inv = invertCompact(entry.state);
    if (auts.length === 1) {
      seenOrbitStates.add(entry.stateKey);
      seenOrbitStates.add(serializeCompact(inv));
    } else {
      for (let i = 0; i < auts.length; i++) {
        const sym = auts[i];
        seenOrbitStates.add(serializeCompact(conjugateCompactSym(entry.state, sym)));
        seenOrbitStates.add(serializeCompact(conjugateCompactSym(inv, sym)));
      }
    }
  }

  // Build default stage order: movable bandaged block groups (largest first) -> free corners -> free edges
  const groupInfoMap = new Map();
  for (const p of decomp.pieces) {
    let info = groupInfoMap.get(p.groupKey);
    if (!info) {
      info = {
        groupKey: p.groupKey,
        groupLabel: p.groupLabel,
        singularLabel: p.singularLabel,
        pluralLabel: p.pluralLabel,
        kind: p.kind,
        pieceSize: p.size,
        allPieces: [],
        movablePieces: [],
        stuckPieces: [],
      };
      groupInfoMap.set(p.groupKey, info);
    }
    info.allPieces.push(p);
    if (movedPieceIds.has(p.id)) info.movablePieces.push(p);
    else info.stuckPieces.push(p);
  }

  // Fold any group with 0 movable pieces into the fixed/locked note instead of
  // rendering an empty numbered solving stage.
  const immovableBlocks = [...decomp.fixedBlocks];
  const fixedInSolvedBlocks = [];
  const activeGroups = [];
  for (const info of groupInfoMap.values()) {
    if (info.movablePieces.length === 0) {
      if (info.kind === 'block') {
        for (const p of info.allPieces) {
          fixedInSolvedBlocks.push({
            shape: p.shape,
            size: p.size,
            label: `${p.shape} (${p.name})`,
            cubieIndices: p.cubieIndices,
          });
        }
      } else {
        const names = info.allPieces.map((p) => p.name).join(', ');
        const noun = info.allPieces.length === 1 ? info.singularLabel : info.pluralLabel;
        fixedInSolvedBlocks.push({
          shape: '1×1×1',
          size: 1,
          label: `${info.allPieces.length} ${noun} (${names})`,
          cubieIndices: [],
        });
      }
      continue;
    }
    activeGroups.push(info);
  }
  const empiricallyFixedBlocks = [...immovableBlocks, ...fixedInSolvedBlocks];

  // Default solve order: movable blocks (largest first) -> free corners -> free edges
  activeGroups.sort((a, b) => {
    const rank = (g) => (g.kind === 'block' ? 0 : g.kind === 'corner' ? 1 : 2);
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    if (b.pieceSize !== a.pieceSize) return b.pieceSize - a.pieceSize;
    return a.groupLabel.localeCompare(b.groupLabel);
  });

  // Precompute per-group piece symmetry classes (Aut(cube)) and easy-setup reachability
  // classes (Aut(cube) + shape-preserving single face turns). Both are plain objects so
  // they serialize cleanly across Worker.postMessage.
  const applySymMat = (mat, v) => [
    mat[0][0] * v[0] + mat[0][1] * v[1] + mat[0][2] * v[2],
    mat[1][0] * v[0] + mat[1][1] * v[1] + mat[1][2] * v[2],
    mat[2][0] * v[0] + mat[2][1] * v[1] + mat[2][2] * v[2],
  ];

  const shapePreservingSingleStates = [];
  const easySetupMoves = [];
  for (let f = 0; f < FACES.length; f++) {
    const face = FACES[f];
    if ((cube & BLOCKERS[face]) !== 0n) continue;
    const t1 = applyQuarterTurn(cube, face);
    if (t1 === cube) {
      shapePreservingSingleStates.push(getCompactStateAfterMoves([face]));
      easySetupMoves.push(face, `${face}2`, `${face}'`);
    } else {
      const t2 = applyQuarterTurn(t1, face);
      if (t2 === cube) {
        shapePreservingSingleStates.push(getCompactStateAfterMoves([`${face}2`]));
        easySetupMoves.push(`${face}2`);
      }
    }
  }

  const buildClassMap = (groupPieces, includeAut, includeEasyTurns) => {
    const parent = new Map();
    const find = (x) => {
      if (!parent.has(x)) parent.set(x, x);
      while (parent.get(x) !== x) {
        parent.set(x, parent.get(parent.get(x)));
        x = parent.get(x);
      }
      return x;
    };
    const union = (a, b) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(ra, rb);
    };

    for (const p of groupPieces) {
      find(p.name);
      // Optionally connect pieces related by shape automorphisms Aut(cube)
      if (includeAut) {
        for (let i = 0; i < auts.length; i++) {
          const sym = auts[i];
          if (sym.isIdentity) continue;
          const mappedPos = applySymMat(sym.mat, SOLVED_CUBIES[p.anchorCubieIdx].home);
          const mappedIdx = CUBIE_INDEX_BY_KEY.get(posKey(mappedPos));
          const target = decomp.pieceByCubieIdx[mappedIdx];
          if (target && target.groupKey === p.groupKey) {
            union(p.name, target.name);
          }
        }
      }
      // Optionally connect pieces movable into each other via 1-move shape-preserving turns
      if (includeEasyTurns) {
        for (let i = 0; i < shapePreservingSingleStates.length; i++) {
          const st = shapePreservingSingleStates[i];
          const target = decomp.pieceByCubieIdx[st.perm[p.anchorCubieIdx]];
          if (target && target.groupKey === p.groupKey) {
            union(p.name, target.name);
          }
        }
      }
    }

    const rootToId = new Map();
    const out = {};
    for (const p of groupPieces) {
      const r = find(p.name);
      let id = rootToId.get(r);
      if (id === undefined) {
        id = rootToId.size;
        rootToId.set(r, id);
      }
      out[p.name] = id;
    }
    return out;
  };

  // Deduplicated Aut(cube) piece-name permutation maps per group so connectivity
  // checking conjugates cycles by Aut(cube) instead of falsely merging orbit points.
  const buildSymMaps = (groupPieces) => {
    const seen = new Set();
    const maps = [];
    for (let i = 0; i < auts.length; i++) {
      const sym = auts[i];
      const map = {};
      const keyParts = [];
      for (let j = 0; j < groupPieces.length; j++) {
        const p = groupPieces[j];
        const mappedPos = applySymMat(sym.mat, SOLVED_CUBIES[p.anchorCubieIdx].home);
        const mappedIdx = CUBIE_INDEX_BY_KEY.get(posKey(mappedPos));
        const target = decomp.pieceByCubieIdx[mappedIdx];
        const img = target && target.groupKey === p.groupKey ? target.name : p.name;
        map[p.name] = img;
        keyParts.push(img);
      }
      const key = keyParts.join(',');
      if (!seen.has(key)) {
        seen.add(key);
        maps.push(map);
      }
    }
    return maps;
  };

  const buildMoveEasyMaps = (groupPieces) => {
    const seen = new Set();
    const maps = [];
    for (let i = 0; i < shapePreservingSingleStates.length; i++) {
      const st = shapePreservingSingleStates[i];
      const map = {};
      const keyParts = [];
      let movesAny = false;
      for (let j = 0; j < groupPieces.length; j++) {
        const p = groupPieces[j];
        const target = decomp.pieceByCubieIdx[st.perm[p.anchorCubieIdx]];
        const img = target && target.groupKey === p.groupKey ? target.name : p.name;
        if (img !== p.name) movesAny = true;
        map[p.name] = img;
        keyParts.push(img);
      }
      if (!movesAny) continue;
      const key = keyParts.join(',');
      if (!seen.has(key)) {
        seen.add(key);
        maps.push(map);
      }
    }
    return maps;
  };

  const naturalStageOrder = activeGroups.map((g) => g.groupKey);
  const stageMeta = Object.fromEntries(
    activeGroups.map((g) => [
      g.groupKey,
      {
        groupKey: g.groupKey,
        groupLabel: g.groupLabel,
        singularLabel: g.singularLabel,
        pluralLabel: g.pluralLabel,
        kind: g.kind,
        totalCount: g.allPieces.length,
        movableCount: g.movablePieces.length,
        stuckNames: g.stuckPieces.map((p) => p.name),
        pieceNames: g.allPieces.map((p) => p.name),
        pieceCubieKeysByName: Object.fromEntries(
          g.allPieces.map((p) => [
            p.name,
            p.cubieIndices.map((ci) => posKey(SOLVED_CUBIES[ci].home)),
          ]),
        ),
        symClassByName: buildClassMap(g.allPieces, true, false),
        easyClassByName: buildClassMap(g.allPieces, true, true),
        moveEasyClassByName: buildClassMap(g.allPieces, false, true),
        symMaps: buildSymMaps(g.allPieces),
        moveEasyMaps: buildMoveEasyMaps(g.allPieces),
      },
    ]),
  );

  // Reachability- & parity-preserving Pareto pruning before expanding rawMoves:
  // `survivors` is already sorted by `expr.cost` ascending. We keep:
  //   1. Up to 2 lowest-cost candidates per exact (touched groups + role + affectedCount) signature,
  //   2. Any candidate that covers a NEW piece OR merges two piece-connectivity components
  //      for its exact groupMask (guaranteeing disjoint orbits & bridging algs survive),
  //   3. The cheapest candidate for each distinct stage parity vector (guaranteeing odd-parity
  //      generators survive for every stage),
  //   4. The lowest-totalAffectedPieces fallback per touched group.
  const prunedSurvivors = [];
  const sigCounts = new Map();
  const coveredPiecesByMask = new Map(); // `${groupMask}#${gk}` -> Set<pieceId>
  const bridgeUfByMask = new Map();      // `${groupMask}#${gk}` -> Map<pieceId, pieceId>
  const seenParityVecs = new Set();
  const coupledBestByGroup = new Map();
  const keptSet = new Set();

  const ufFindMap = (map, x) => {
    if (!map.has(x)) map.set(x, x);
    while (map.get(x) !== x) {
      map.set(x, map.get(map.get(x)));
      x = map.get(x);
    }
    return x;
  };

  // Detect exact GF(2) bar-roll homomorphisms on parallel 3×1×1 blocks (2C1E0M):
  // On puzzles like 2 Edges and Equator, rolling all bars 90° around their long axis
  // produces an even cubie permutation yet forms an independent Z/2Z parity bit.
  const barRollSpecs = [];
  const barGroupKey = BAR_CORNER_EDGE_KEY;
  if (stageMeta[barGroupKey] && stageMeta[barGroupKey].movableCount > 0) {
    const barsByAxis = [[], [], []];
    for (const p of decomp.pieces) {
      if (p.groupKey !== barGroupKey || !movedPieceIds.has(p.id)) continue;
      const edgeIdx = p.cubieIndices.find((ci) => CUBIE_MANHATTAN[ci] === 2);
      if (edgeIdx === undefined) continue;
      const h = SOLVED_CUBIES[edgeIdx].home;
      const ax = h[0] === 0 ? 0 : h[1] === 0 ? 1 : 2;
      barsByAxis[ax].push(edgeIdx);
    }
    for (let ax = 0; ax < 3; ax++) {
      const edgeIdxs = barsByAxis[ax];
      if (edgeIdxs.length === 0) continue;
      let staysParallel = true;
      let alwaysUniform = true;
      for (let i = 0; i < survivors.length; i++) {
        const rot = survivors[i].state.rot;
        const r0 = COMPACT_ROT_AXIS_ROLL[rot[edgeIdxs[0]] * 3 + ax];
        if (r0 === 2) {
          staysParallel = false;
          break;
        }
        for (let k = 1; k < edgeIdxs.length; k++) {
          const rk = COMPACT_ROT_AXIS_ROLL[rot[edgeIdxs[k]] * 3 + ax];
          if (rk === 2) {
            staysParallel = false;
            break;
          }
          if (rk !== r0) alwaysUniform = false;
        }
        if (!staysParallel) break;
      }
      if (staysParallel) {
        barRollSpecs.push({ ax, edgeIdxs, uniform: alwaysUniform });
      }
    }
  }

  const computeExtraParityBits = (state) => {
    if (barRollSpecs.length === 0) return 0;
    const rot = state.rot;
    let bits = 0;
    for (let s = 0; s < barRollSpecs.length; s++) {
      const { ax, edgeIdxs, uniform } = barRollSpecs[s];
      let bit = 0;
      if (uniform) {
        bit = COMPACT_ROT_AXIS_ROLL[rot[edgeIdxs[0]] * 3 + ax] & 1;
      } else {
        for (let k = 0; k < edgeIdxs.length; k++) {
          bit ^= COMPACT_ROT_AXIS_ROLL[rot[edgeIdxs[k]] * 3 + ax] & 1;
        }
      }
      if (bit) bits |= 1 << s;
    }
    return bits;
  };

  // Pack exact GF(3) U/D corner twists (2 bits per corner in `cornerPieces` order)
  // so Pareto pruning and curateStages can detect diagonal-only 2-corner twist traps
  // (e.g. a 4-corner face where diagonal twists only span 9 of 27 orientations, index 3).
  const cornerPieces = decomp.pieces.filter((p) => p.groupKey === 'corners');
  const packCornerTwists = (state) => {
    if (cornerPieces.length === 0) return 0;
    const perm = state.perm;
    const rot = state.rot;
    let packed = 0;
    for (let i = 0; i < cornerPieces.length; i++) {
      const ci = cornerPieces[i].anchorCubieIdx;
      const dst = perm[ci];
      const tw = COMPACT_CORNER_TWIST[rot[ci] * 2 + CUBIE_CHIRALITY[dst]];
      if (tw) packed |= tw << (i * 2);
    }
    return packed;
  };

  const gf3BasisByMask = new Map();
  const hasTwistingMoverByMask = new Set();

  const insertGF3Packed = (packed, n, basis) => {
    if (packed === 0) return false;
    const v = new Uint8Array(n);
    for (let i = 0; i < n; i++) v[i] = (packed >> (i * 2)) & 3;
    return insertGF3Vec(v, basis);
  };

  for (let i = 0; i < survivors.length; i++) {
    const entry = survivors[i];
    const parts = [];
    const touchedKeys = [];
    let parityBits = 0;
    for (let gIdx = 0; gIdx < naturalStageOrder.length; gIdx++) {
      const gk = naturalStageOrder[gIdx];
      const g = entry.pa.byGroup.get(gk);
      if (!g || g.affectedCount === 0) continue;
      parts.push(`${gk}:${classifyStageRole(g)}:${g.affectedCount}`);
      touchedKeys.push(gk);
      let odd = 0;
      for (let ci = 0; ci < g.cycles.length; ci++) {
        odd ^= (g.cycles[ci].length - 1) & 1;
      }
      if (gk === BAR_EDGE_CENTER_KEY) {
        odd ^= g.inPlace.length & 1;
      }
      if (odd) parityBits |= 1 << gIdx;
    }
    const extraParityBits = computeExtraParityBits(entry.state);
    entry.extraParityBits = extraParityBits;
    if (extraParityBits) {
      parityBits |= extraParityBits << naturalStageOrder.length;
    }
    const cornerTwistPacked = entry.pa.byGroup.get('corners')?.affectedCount
      ? packCornerTwists(entry.state)
      : 0;
    entry.cornerTwistPacked = cornerTwistPacked;

    parts.sort();
    touchedKeys.sort();
    const sig = parts.join('|');
    const groupMask = touchedKeys.join(',');

    let keep = false;
    const c = sigCounts.get(sig) || 0;
    if (c < 10) {
      sigCounts.set(sig, c + 1);
      keep = true;
    }

    // Preserve GF(3)-independent pure corner twists (so adjacent 2-twists aren't pruned
    // behind two cheaper diagonal 2-twists!) and at least one twisting mover per groupMask.
    if (cornerTwistPacked !== 0) {
      const cg = entry.pa.byGroup.get('corners');
      if (cg && cg.cycles.length === 0) {
        let basis = gf3BasisByMask.get(groupMask);
        if (!basis) {
          basis = [];
          gf3BasisByMask.set(groupMask, basis);
        }
        if (insertGF3Packed(cornerTwistPacked, cornerPieces.length, basis)) {
          keep = true;
        }
      } else if (!hasTwistingMoverByMask.has(groupMask)) {
        hasTwistingMoverByMask.add(groupMask);
        keep = true;
      }
    }

    // Keep cheapest candidate for every distinct (groupMask, parityBits) so every stage
    // ordering has access to all reachable GF(2) parity vectors!
    if (parityBits !== 0) {
      const pKey = `${groupMask}#${parityBits}`;
      if (!seenParityVecs.has(pKey)) {
        seenParityVecs.add(pKey);
        keep = true;
      }
    }

    // Keep any candidate that touches a new piece OR bridges two piece components for groupMask
    for (const [gk, g] of entry.pa.byGroup.entries()) {
      if (g.affectedCount === 0) continue;
      const maskKey = `${groupMask}#${gk}`;
      let seenPieces = coveredPiecesByMask.get(maskKey);
      if (!seenPieces) {
        seenPieces = new Set();
        coveredPiecesByMask.set(maskKey, seenPieces);
      }
      let bMap = bridgeUfByMask.get(maskKey);
      if (!bMap) {
        bMap = new Map();
        bridgeUfByMask.set(maskKey, bMap);
      }

      let addsNew = false;
      for (const ch of g.cycles) {
        const r0 = ufFindMap(bMap, ch[0].id);
        if (!seenPieces.has(ch[0].id)) addsNew = true;
        for (let k = 1; k < ch.length; k++) {
          if (!seenPieces.has(ch[k].id)) addsNew = true;
          const rk = ufFindMap(bMap, ch[k].id);
          if (rk !== r0) {
            bMap.set(rk, r0);
            addsNew = true;
          }
        }
      }
      for (const p of g.inPlace) {
        if (!seenPieces.has(p.id)) addsNew = true;
      }
      if (addsNew) {
        keep = true;
        for (const ch of g.cycles) for (const p of ch) seenPieces.add(p.id);
        for (const p of g.inPlace) seenPieces.add(p.id);
      }
    }

    if (keep) {
      prunedSurvivors.push(entry);
      keptSet.add(entry);
    }

    // Track lowest-totalAffectedPieces fallback per touched group
    for (const [gk, g] of entry.pa.byGroup.entries()) {
      if (g.affectedCount === 0) continue;
      const cur = coupledBestByGroup.get(gk);
      if (!cur || entry.pa.totalAffectedPieces < cur.pa.totalAffectedPieces) {
        coupledBestByGroup.set(gk, entry);
      }
    }
  }

  for (const fb of coupledBestByGroup.values()) {
    if (!keptSet.has(fb)) {
      keptSet.add(fb);
      prunedSurvivors.push(fb);
    }
  }

  const serializeCandidate = (expr, state, pa, extraParityBits, cornerTwistPacked) => {
    const rawMoves = expandExprMoves(expr);
    if (rawMoves.length === 0) return null;

    const invState = invertCompact(state);
    const isSelfInverse = serializeCompact(state) === serializeCompact(invState);

    // Serialize per-group summary cleanly
    const groupEffects = {};
    for (const [gk, g] of pa.byGroup.entries()) {
      if (g.affectedCount === 0) continue;
      let groupSelfInverse = isSelfInverse;
      if (!groupSelfInverse) {
        groupSelfInverse = true;
        const checkPiece = (p) => {
          const idxs = p.cubieIndices;
          for (let k = 0; k < idxs.length; k++) {
            const ci = idxs[k];
            if (state.perm[ci] !== invState.perm[ci] || state.rot[ci] !== invState.rot[ci]) {
              groupSelfInverse = false;
              return;
            }
          }
        };
        for (let c = 0; c < g.cycles.length && groupSelfInverse; c++) {
          const ch = g.cycles[c];
          for (let j = 0; j < ch.length && groupSelfInverse; j++) checkPiece(ch[j]);
        }
        for (let j = 0; j < g.inPlace.length && groupSelfInverse; j++) checkPiece(g.inPlace[j]);
      }
      const geOut = {
        cycles: g.cycles.map((ch) => ch.map((p) => p.name)),
        inPlace: g.inPlace.map((p) => p.name),
        affectedCount: g.affectedCount,
        isSelfInverse: groupSelfInverse,
      };
      if (gk === 'corners' && g.inPlace.length > 0) {
        geOut.inPlaceTwists = g.inPlace.map((p) => {
          const ci = p.anchorCubieIdx;
          return COMPACT_CORNER_TWIST[state.rot[ci] * 2 + CUBIE_CHIRALITY[state.perm[ci]]];
        });
      }
      groupEffects[gk] = geOut;
    }

    // Credit actual seam cancellations and slice folds on synthesized expressions so e.g.
    // a 40m cancelled commutator isn't tied with a 56m uncancelled one of the same estMoves,
    // and pre-expand heavily-cancelling structured expressions (like [S:C1] [S:C2] where
    // shared setups cancel out at the seam) so solvers aren't shown 18 written moves for a
    // 13-move algorithm.
    let displayExpr = expr;
    let finalCost = expr.cost;
    const isFlattenedBaseProd =
      expr.type === 'product' &&
      expr.a.type === 'base' &&
      expr.b.type === 'base' &&
      !isStructuredBaseText(expr.a.text) &&
      !isStructuredBaseText(expr.b.text);
    if (isFlattenedBaseProd) {
      displayExpr = makeBaseExpr(rawMoves);
      finalCost = displayExpr.cost;
    } else if (expr.type !== 'base') {
      if (rawMoves.length < expr.estMoves) {
        const rate = expr.type === 'power' ? 0.3 : 0.14;
        finalCost = Math.max(
          10 + rawMoves.length * 0.5,
          expr.cost - (expr.estMoves - rawMoves.length) * rate,
        );
      }
      const writtenLen = unexpandedExprMoves(expr);
      const cancel = writtenLen - rawMoves.length;
      if (cancel >= 2) {
        let shouldPreExpand = false;
        let flatCandidate = null;
        if (expr.type === 'product') {
          shouldPreExpand = cancel >= 4 || rawMoves.length <= 16;
        } else if (expr.type === 'power' && cancel >= 6) {
          flatCandidate = makeBaseExpr(rawMoves);
          shouldPreExpand =
            flatCandidate.text.includes('×') ||
            (rawMoves.length <= 18 && cancel / writtenLen >= 0.35);
        } else if (
          expr.type === 'comm' &&
          rawMoves.length <= 16 &&
          cancel >= 6 &&
          cancel / writtenLen >= 0.3
        ) {
          shouldPreExpand = true;
        }
        if (shouldPreExpand) {
          displayExpr = flatCandidate || makeBaseExpr(rawMoves);
          finalCost = Math.min(finalCost, displayExpr.cost);
        }
      }
    }

    const exprText = formatExprText(displayExpr);
    return {
      exprText,
      invExprText: isSelfInverse ? null : formatInvertedExprText(displayExpr),
      isSelfInverse,
      exprType: displayExpr.type,
      cost: finalCost,
      rawMoves,
      totalAffectedPieces: pa.totalAffectedPieces,
      groupEffects,
      extraParityBits: extraParityBits || 0,
      cornerTwistPacked: cornerTwistPacked || 0,
    };
  };

  // Materialize serializable candidates (plain objects for Worker postMessage!)
  const candidates = [];
  for (const entry of prunedSurvivors) {
    const serialized = serializeCandidate(
      entry.expr,
      entry.state,
      entry.pa,
      entry.extraParityBits,
      entry.cornerTwistPacked,
    );
    if (serialized) candidates.push(serialized);
  }

  candidates.sort((a, b) => a.totalAffectedPieces - b.totalAffectedPieces || a.cost - b.cost);

  let { bestOrder: initialBestOrder, rankedOrders } = chooseBestStageOrder(
    naturalStageOrder,
    stageMeta,
    candidates,
    cornerPieces.length,
  );

  const autSymIds = auts.map((s) => s.id);
  const stageFaceletSlots = {};
  for (let pi = 0; pi < decomp.pieces.length; pi++) {
    const p = decomp.pieces[pi];
    if (!stageMeta[p.groupKey]) continue;
    if (!stageFaceletSlots[p.groupKey]) stageFaceletSlots[p.groupKey] = [];
    for (let ciIdx = 0; ciIdx < p.cubieIndices.length; ciIdx++) {
      const slots = SLOTS_BY_CUBIE_IDX[p.cubieIndices[ciIdx]];
      for (let s = 0; s < slots.length; s++) {
        if (!stageFaceletSlots[p.groupKey].includes(slots[s])) {
          stageFaceletSlots[p.groupKey].push(slots[s]);
        }
      }
    }
  }
  const guideOut = {
    status: 'ready',
    depth,
    cubeHex: '0x' + cube.toString(16),
    fixedBlockLabels: empiricallyFixedBlocks.map((b) => b.label),
    immovableBlockLabels: immovableBlocks.map((b) => b.label),
    fixedInSolvedLabels: fixedInSolvedBlocks.map((b) => b.label),
    stageMeta,
    stageFaceletSlots,
    autSymIds,
    easySetupMoves,
    defaultStageOrder: initialBestOrder,
    candidates,
    baseLoopCount: harvested.length,
    synthesizedCount: survivors.length,
  };

  // On-demand Shapespace MITM (Idea 1) + Generalized Stage Mini-Beam MITM (Idea 2):
  // Fires ONLY when any stage has a long (>= 28m) primary algorithm. Runs fast
  // shapespace-level MITM first to catch short non-decomposable bandaged algs
  // (e.g. Unbandaged Big Block V2 60m -> 13m, 0x180000F5B20381 132m -> 14m), then
  // runs the base-loop mini-beam MITM only on stages still >= 28m afterward.
  if (
    isDeep &&
    rescueLongStageAlgs(guideOut, cube, decomp, basePool, {
      serializeCandidate,
      computeExtraParityBits,
      packCornerTwists,
    })
  ) {
    guideOut.candidates.sort(
      (a, b) => a.totalAffectedPieces - b.totalAffectedPieces || a.cost - b.cost,
    );
    const reranked = chooseBestStageOrder(
      naturalStageOrder,
      stageMeta,
      guideOut.candidates,
      cornerPieces.length,
    );
    guideOut.defaultStageOrder = reranked.bestOrder;
    rankedOrders = reranked.rankedOrders;
  }

  // Exact 48-facelet ordered-BSGS stabilizer verification & targeted rescue:
  // On ~99.8% of cubes, the fast-ranked order already has zero stage-stabilizer gaps
  // and exits after one check. On the ~0.2% with a gap (e.g. Equator), we pick the
  // cleanest zero-gap stage order, or synthesize a missing pair-product/commutator
  // generator on demand if no stage order is gap-free yet.
  if (naturalStageOrder.length >= 2) {
    verifyAndRescueStageStabilizers(guideOut, decomp, rankedOrders, {
      serializeCandidate,
      computeExtraParityBits,
      packCornerTwists,
    });
  }

  return guideOut;
}

function generatePermutations(arr) {
  if (arr.length <= 1) return [arr];
  const out = [];
  for (let i = 0; i < arr.length; i++) {
    const rest = arr.slice(0, i).concat(arr.slice(i + 1));
    const sub = generatePermutations(rest);
    for (let j = 0; j < sub.length; j++) {
      out.push([arr[i], ...sub[j]]);
    }
  }
  return out;
}

function countOrderInversions(order, naturalIndex) {
  let inv = 0;
  for (let i = 0; i < order.length; i++) {
    const a = naturalIndex.get(order[i]);
    for (let j = i + 1; j < order.length; j++) {
      if (a > naturalIndex.get(order[j])) inv++;
    }
  }
  return inv;
}

// Precomputed exact 48-facelet (8*3 corner + 12*2 edge stickers) permutation tables
// for all 18 outer face moves and all 48 octahedral symmetries (~1ms one-time init).
const FACELET_SLOTS = [];
const FACELET_SLOT_IDX = new Map();
const SLOTS_BY_CUBIE_IDX = Array.from({ length: SOLVED_CUBIES.length }, () => []);
for (let ci = 0; ci < SOLVED_CUBIES.length; ci++) {
  const c = SOLVED_CUBIES[ci];
  if (Math.abs(c.home[0]) + Math.abs(c.home[1]) + Math.abs(c.home[2]) < 2) continue;
  const pk = `${c.home[0]},${c.home[1]},${c.home[2]}`;
  for (const dir of Object.keys(c.stickers).sort()) {
    const idx = FACELET_SLOTS.length;
    FACELET_SLOT_IDX.set(`${pk}:${dir}`, idx);
    FACELET_SLOTS.push({ pos: c.home, dir });
    SLOTS_BY_CUBIE_IDX[ci].push(idx);
  }
}
const ID48 = Uint8Array.from({ length: 48 }, (_, i) => i);
function mul48(a, b) {
  const o = new Uint8Array(48);
  for (let i = 0; i < 48; i++) o[i] = b[a[i]];
  return o;
}
function inv48(a) {
  const o = new Uint8Array(48);
  for (let i = 0; i < 48; i++) o[a[i]] = i;
  return o;
}
function conj48(g, gInv, x) {
  return mul48(mul48(g, x), gInv);
}
function stateToPerm48(state) {
  const perm = new Uint8Array(48);
  for (let i = 0; i < state.cubies.length; i++) {
    const c = state.cubies[i];
    if (Math.abs(c.home[0]) + Math.abs(c.home[1]) + Math.abs(c.home[2]) < 2) continue;
    const hpk = `${c.home[0]},${c.home[1]},${c.home[2]}`;
    const ppk = `${c.pos[0]},${c.pos[1]},${c.pos[2]}`;
    for (const [newDir, origFace] of Object.entries(c.stickers)) {
      perm[FACELET_SLOT_IDX.get(`${hpk}:${origFace}`)] = FACELET_SLOT_IDX.get(`${ppk}:${newDir}`);
    }
  }
  return perm;
}
const MOVE_PERM48 = Object.fromEntries(
  FACES.flatMap((f) => [
    [f, stateToPerm48(getStateAfterMoves([f], 1))],
    [`${f}2`, stateToPerm48(getStateAfterMoves([`${f}2`], 1))],
    [`${f}'`, stateToPerm48(getStateAfterMoves([`${f}'`], 1))],
  ]),
);
const SYM_PERM48 = CUBE_SYMMETRIES.map((sym) => {
  const m = sym.mat;
  const fMap = sym.faceMap;
  const perm = new Uint8Array(48);
  for (let i = 0; i < 48; i++) {
    const { pos, dir } = FACELET_SLOTS[i];
    const np = [
      m[0][0] * pos[0] + m[0][1] * pos[1] + m[0][2] * pos[2],
      m[1][0] * pos[0] + m[1][1] * pos[1] + m[1][2] * pos[2],
      m[2][0] * pos[0] + m[2][1] * pos[1] + m[2][2] * pos[2],
    ];
    perm[i] = FACELET_SLOT_IDX.get(`${np[0]},${np[1]},${np[2]}:${fMap[dir]}`);
  }
  return { p: perm, inv: inv48(perm) };
});
function movesToPerm48(moves) {
  const outer = expandSlicesToOuterMoves(moves).moves;
  let cur = ID48;
  for (let i = 0; i < outer.length; i++) {
    cur = mul48(cur, MOVE_PERM48[outer[i]]);
  }
  return cur;
}

// Fast exact Schreier-Sims BSGS on n points using flat arrays, cached transversal
// inverses, scratch buffers (zero allocations during sift/checks), and per-(lvl,pt)
// generator cursors so Schreier pairs are never re-tested across closure iterations.
function createStageBSGS(n, fixedBase = null) {
  const id = new Uint8Array(n);
  for (let i = 0; i < n; i++) id[i] = i;

  const mulAlloc = (a, b) => {
    const o = new Uint8Array(n);
    for (let i = 0; i < n; i++) o[i] = b[a[i]];
    return o;
  };
  const invAlloc = (a) => {
    const o = new Uint8Array(n);
    for (let i = 0; i < n; i++) o[a[i]] = i;
    return o;
  };
  const isId = (a) => {
    for (let i = 0; i < n; i++) if (a[i] !== i) return false;
    return true;
  };

  // Scratch buffers reused across sift() and close() to avoid GC churn
  const siftA = new Uint8Array(n);
  const siftB = new Uint8Array(n);
  const schBuf = new Uint8Array(n);

  const base = [];
  const gens = [];
  const trans = [];
  const transInv = [];
  const orbitPts = [];
  const checkedGens = []; // checkedGens[lvl][pt] = # of gens[lvl] already tested against pt

  if (fixedBase) {
    for (let lvl = 0; lvl < fixedBase.length; lvl++) {
      const pt = fixedBase[lvl];
      base.push(pt);
      gens.push([]);
      const tr = new Array(n).fill(null);
      const trInv = new Array(n).fill(null);
      tr[pt] = id;
      trInv[pt] = id;
      trans.push(tr);
      transInv.push(trInv);
      orbitPts.push([pt]);
      checkedGens.push(new Int32Array(n));
    }
  }

  const extendOrbit = (lvl, newGen) => {
    const tr = trans[lvl];
    const trInv = transInv[lvl];
    const pts = orbitPts[lvl];
    const queue = [];
    const oldLen = pts.length;
    for (let i = 0; i < oldLen; i++) {
      const pt = pts[i];
      const img = newGen[pt];
      if (!tr[img]) {
        const prod = mulAlloc(tr[pt], newGen);
        tr[img] = prod;
        trInv[img] = invAlloc(prod);
        pts.push(img);
        queue.push(img);
      }
    }
    const gList = gens[lvl];
    for (let q = 0; q < queue.length; q++) {
      const pt = queue[q];
      const u = tr[pt];
      for (let i = 0; i < gList.length; i++) {
        const g = gList[i];
        const img = g[pt];
        if (!tr[img]) {
          const prod = mulAlloc(u, g);
          tr[img] = prod;
          trInv[img] = invAlloc(prod);
          pts.push(img);
          queue.push(img);
        }
      }
    }
  };

  // Sifts `perm` into scratch buffer; returns { rem, dropLvl } where `rem` is a
  // shared scratch view (caller must copy via slice() if retaining it!).
  const siftInPlace = (perm) => {
    let cur = siftA;
    let next = siftB;
    cur.set(perm);
    for (let lvl = 0; lvl < base.length; lvl++) {
      const uInv = transInv[lvl][cur[base[lvl]]];
      if (!uInv) return { rem: cur, dropLvl: lvl };
      for (let i = 0; i < n; i++) next[i] = uInv[cur[i]];
      const tmp = cur;
      cur = next;
      next = tmp;
    }
    return { rem: cur, dropLvl: base.length };
  };

  const insertGen = (lvl, gView) => {
    if (isId(gView)) return false;
    const g = gView.slice();
    if (lvl === base.length) {
      let moved = -1;
      for (let i = 0; i < n; i++) {
        if (g[i] !== i) {
          moved = i;
          break;
        }
      }
      base.push(moved);
      gens.push([]);
      const tr = new Array(n).fill(null);
      const trInv = new Array(n).fill(null);
      tr[moved] = id;
      trInv[moved] = id;
      trans.push(tr);
      transInv.push(trInv);
      orbitPts.push([moved]);
      checkedGens.push(new Int32Array(n));
    }
    for (let k = 0; k <= lvl; k++) {
      gens[k].push(g);
      extendOrbit(k, g);
    }
    return true;
  };

  const close = () => {
    let changed = true;
    while (changed) {
      changed = false;
      for (let lvl = base.length - 1; lvl >= 0; lvl--) {
        const pts = orbitPts[lvl];
        const tr = trans[lvl];
        const trInv = transInv[lvl];
        const gList = gens[lvl];
        const chk = checkedGens[lvl];
        for (let t = 0; t < pts.length; t++) {
          const pt = pts[t];
          const u = tr[pt];
          const startGi = chk[pt];
          const endGi = gList.length;
          if (startGi >= endGi) continue;
          for (let gi = startGi; gi < endGi; gi++) {
            chk[pt] = gi + 1;
            const g = gList[gi];
            const repInv = trInv[g[pt]];
            // Fused sch = u * g * repInv into scratch buffer (zero allocations!)
            let nonId = false;
            for (let i = 0; i < n; i++) {
              const v = repInv[g[u[i]]];
              schBuf[i] = v;
              if (v !== i) nonId = true;
            }
            if (!nonId) continue;
            const { rem, dropLvl } = siftInPlace(schBuf);
            if (!isId(rem)) {
              insertGen(dropLvl, rem);
              changed = true;
              break;
            }
          }
          if (changed) break;
        }
        if (changed) break;
      }
    }
  };

  return {
    addGenerators(rawGens) {
      let added = false;
      for (let i = 0; i < rawGens.length; i++) {
        const { rem, dropLvl } = siftInPlace(rawGens[i]);
        if (!isId(rem)) {
          insertGen(dropLvl, rem);
          added = true;
        }
      }
      if (added) close();
      return added;
    },
    contains(perm) {
      return isId(siftInPlace(perm).rem);
    },
    orderFrom(startLvl = 0) {
      let ord = 1n;
      for (let lvl = startLvl; lvl < base.length; lvl++) {
        const sz = orbitPts[lvl].length;
        if (sz > 1) ord *= BigInt(sz);
      }
      return ord;
    },
  };
}

function insertGF3Vec(vec, basis) {
  const n = vec.length;
  const v = new Uint8Array(vec);
  for (let i = 0; i < basis.length; i++) {
    const { pivot, row } = basis[i];
    const coeff = v[pivot];
    if (coeff === 0) continue;
    for (let j = pivot; j < n; j++) {
      v[j] = (v[j] + 3 - ((coeff * row[j]) % 3)) % 3;
    }
  }
  let pivot = -1;
  for (let j = 0; j < n; j++) {
    if (v[j] !== 0) {
      pivot = j;
      break;
    }
  }
  if (pivot < 0) return false;
  // Normalize leading entry to 1 (mod 3: inv(1)=1, inv(2)=2)
  if (v[pivot] === 2) {
    for (let j = pivot; j < n; j++) {
      v[j] = (v[j] * 2) % 3;
    }
  }
  basis.push({ pivot, row: v });
  basis.sort((a, b) => a.pivot - b.pivot);
  return true;
}

function computeGF3ClosureRank(packedList, n, permArrays) {
  if (packedList.length === 0 || n === 0) return 0;
  const basis = [];
  const queue = [];
  const tryAdd = (v) => {
    if (insertGF3Vec(v, basis)) {
      queue.push(v);
    }
  };
  for (let i = 0; i < packedList.length; i++) {
    const p = packedList[i];
    if (p === 0) continue;
    const v = new Uint8Array(n);
    for (let j = 0; j < n; j++) v[j] = (p >> (j * 2)) & 3;
    tryAdd(v);
  }
  for (let head = 0; head < queue.length; head++) {
    const v = queue[head];
    for (let pi = 0; pi < permArrays.length; pi++) {
      const perm = permArrays[pi];
      const pv = new Uint8Array(n);
      for (let j = 0; j < n; j++) pv[perm[j]] = v[j];
      tryAdd(pv);
    }
  }
  return basis.length;
}

/**
 * Evaluate all permutations of active stages (up to 5! = 120; at most 4! = 24 on
 * all canonical 3x3x3 bandaged cubes) to pick the stage order minimizing coupled
 * stages, unreachable movable pieces, missing cycle coverage, and effective guide
 * move length (compactness), breaking exact ties by natural blocks -> corners -> edges order.
 */
function chooseBestStageOrder(naturalOrder, stageMeta, candidates, cornerCount = 0) {
  if (naturalOrder.length <= 1 || naturalOrder.length > 5) {
    return { bestOrder: naturalOrder, rankedOrders: [naturalOrder] };
  }

  const naturalIndex = new Map(naturalOrder.map((k, i) => [k, i]));
  const hasAnyCornerTwist = candidates.some((c) => c.cornerTwistPacked !== 0);
  const pureCornerTwistDim = (list) => {
    if (cornerCount <= 0) return 0;
    const basis = [];
    for (let i = 0; i < list.length; i++) {
      const p = list[i].cornerTwistPacked;
      if (!p) continue;
      const v = new Uint8Array(cornerCount);
      for (let j = 0; j < cornerCount; j++) v[j] = (p >> (j * 2)) & 3;
      insertGF3Vec(v, basis);
    }
    return basis.length;
  };
  const globalCornerTwistDim = hasAnyCornerTwist ? pureCornerTwistDim(candidates) : 0;

  // Precompute per-stage odd parity bit for each candidate once (O(#candidates * k))
  // so every ordering evaluation can compute exact upper-triangular GF(2) parity shortfall.
  const candStageOdd = candidates.map((c) => {
    const map = {};
    for (let i = 0; i < naturalOrder.length; i++) {
      const gk = naturalOrder[i];
      const ge = c.groupEffects[gk];
      if (!ge) continue;
      let odd = 0;
      for (let ci = 0; ci < ge.cycles.length; ci++) {
        odd ^= (ge.cycles[ci].length - 1) & 1;
      }
      if (gk === BAR_EDGE_CENTER_KEY) {
        odd ^= ge.inPlace.length & 1;
      }
      if (odd) map[gk] = 1;
    }
    return map;
  });
  const candOddByExpr = new Map();
  for (let i = 0; i < candidates.length; i++) {
    candOddByExpr.set(candidates[i].exprText, {
      oddMap: candStageOdd[i],
      extra: candidates[i].extraParityBits || 0,
    });
  }

  const insertGF2Echelon = (vec, basis) => {
    let v = vec;
    for (let i = 0; i < basis.length; i++) {
      const b = basis[i];
      if ((v ^ b) < v) v ^= b;
    }
    if (v === 0) return false;
    basis.push(v);
    basis.sort((a, b) => b - a);
    return true;
  };

  const evalOrder = (ord) => {
    const stages = curateStages(
      { status: 'ready', stageMeta, candidates, defaultStageOrder: ord },
      ord,
      { skipGroupClosure: true },
    );
    const nOrd = ord.length;
    const packParity = (oddMap, extra) => {
      let bits = extra & 15;
      for (let i = 0; i < nOrd; i++) {
        if (oddMap[ord[i]]) bits |= 1 << (nOrd - 1 - i + 4);
      }
      return bits;
    };

    // Exact global GF(2) parity echelon basis ordered MSB->LSB by ord[0]..ord[nOrd-1], extra
    const globalParityBasis = [];
    for (let i = 0; i < candidates.length; i++) {
      const vec = packParity(candStageOdd[i], candidates[i].extraParityBits || 0);
      if (vec !== 0) insertGF2Echelon(vec, globalParityBasis);
    }

    let coupled = 0;
    let bigCoupled = 0;
    let uncoveredMovable = 0;
    let missingOri = 0;
    let missingParity = 0;
    let noCycle = 0;
    let totalAlgs = 0;
    let effTotalRaw = 0;
    let effMaxRaw = 0;

    // Walk backward to check suffix GF(2) parity span at every stage boundary
    const suffixParityBasis = [];
    for (let i = nOrd - 1; i >= 0; i--) {
      const s = stages[i];
      const cutLimit = 1 << (nOrd - i + 4);
      for (let ai = 0; ai < s.algorithms.length; ai++) {
        const a = s.algorithms[ai];
        if (a.tag === 'coupled') continue;
        const info = candOddByExpr.get(a.exprText);
        if (!info) continue;
        const vec = packParity(info.oddMap, info.extra);
        if (vec !== 0 && vec < cutLimit) insertGF2Echelon(vec, suffixParityBasis);
      }
      let targetDim = 0;
      for (let bi = 0; bi < globalParityBasis.length; bi++) {
        if (globalParityBasis[bi] < cutLimit) targetDim++;
      }
      if (suffixParityBasis.length < targetDim) {
        missingParity += targetDim - suffixParityBasis.length;
      }
    }

    for (let i = 0; i < stages.length; i++) {
      const s = stages[i];
      const isCoupled = s.algorithms.some((a) => a.tag === 'coupled');
      if (isCoupled) {
        coupled++;
        if (s.movableCount >= 3) bigCoupled++;
      } else if (s.movableCount >= 2) {
        // Count movable pieces that cannot be reached by any curated alg in this stage
        // (even after Aut(cube) symmetries or 1-move shape-preserving setups) — catches
        // stage orders like Lioh where an earlier stage locks one of a later stage's pieces!
        const meta = stageMeta[s.stageKey];
        const easyMap = meta.easyClassByName || {};
        const coveredEasy = new Set();
        for (const a of s.algorithms) {
          const ge = a.groupEffects[s.stageKey];
          if (!ge) continue;
          for (const cyc of ge.cycles) {
            for (const n of cyc) coveredEasy.add(easyMap[n] !== undefined ? easyMap[n] : n);
          }
          for (const n of ge.inPlace) {
            coveredEasy.add(easyMap[n] !== undefined ? easyMap[n] : n);
          }
        }
        const stuckSet = new Set(s.stuckNames);
        for (const name of Object.keys(easyMap)) {
          if (stuckSet.has(name)) continue;
          const ec = easyMap[name];
          if (!coveredEasy.has(ec)) uncoveredMovable++;
        }
      }
      if (s.stageKey === 'corners' && hasAnyCornerTwist) {
        const hasAny = s.algorithms.some((a) => a.cornerTwistPacked !== 0);
        if (!hasAny) {
          missingOri += Math.max(1, globalCornerTwistDim);
        } else if (
          !s.algorithms.some(
            (a) => a.tag === '3-cycle' || a.tag === 'swap' || a.tag === '2+2 swap' || a.tag === 'cycle',
          )
        ) {
          // If corners has no permutation movers, its twist vectors alone must span the
          // full reachable GF(3) twist dimension (catches 1-of-2 twist-only drops).
          const dim = pureCornerTwistDim(s.algorithms);
          if (dim < globalCornerTwistDim) missingOri += globalCornerTwistDim - dim;
        }
      }
      if (s.movableCount >= 3) {
        const hasCycle = s.algorithms.some(
          (a) => a.tag === '3-cycle' || a.tag === 'swap' || a.tag === '2+2 swap',
        );
        if (!hasCycle) noCycle++;
      }

      // Measure effective guide compactness: when a stage displays both a long 2-piece
      // flip/twist and a short multi-piece shortcut, count the shorter orientation alg
      // so optional long pure orientation algs don't penalize an otherwise compact order.
      let minOri = Infinity;
      for (let ai = 0; ai < s.algorithms.length; ai++) {
        const a = s.algorithms[ai];
        const len = a.rawMoves.length;
        totalAlgs++;
        if (a.tag === 'flip' || a.tag === 'twist') {
          if (len < minOri) minOri = len;
        } else {
          effTotalRaw += len;
          if (len > effMaxRaw) effMaxRaw = len;
        }
      }
      if (minOri !== Infinity) {
        effTotalRaw += minOri;
        if (minOri > effMaxRaw) effMaxRaw = minOri;
      }
    }
    return {
      coupled,
      bigCoupled,
      uncoveredMovable,
      missingOri,
      missingParity,
      noCycle,
      compactScore: effTotalRaw + effMaxRaw * 1.5 + totalAlgs * 4,
      inversions: countOrderInversions(ord, naturalIndex),
    };
  };

  const compareScore = (a, b) =>
    a.coupled - b.coupled ||
    a.bigCoupled - b.bigCoupled ||
    a.uncoveredMovable - b.uncoveredMovable ||
    a.missingOri - b.missingOri ||
    a.missingParity - b.missingParity ||
    a.noCycle - b.noCycle ||
    a.compactScore - b.compactScore ||
    a.inversions - b.inversions;

  const perms = generatePermutations(naturalOrder);
  const scored = perms.map((ord) => ({ ord, sc: evalOrder(ord) }));
  scored.sort((a, b) => compareScore(a.sc, b.sc));
  return {
    bestOrder: scored[0].ord,
    rankedOrders: scored.map((x) => x.ord),
  };
}

function createPerm48Expander(autSymIds, easySetupMoves) {
  const autSyms =
    autSymIds && autSymIds.length > 0
      ? autSymIds.map((id) => SYM_PERM48[id])
      : [SYM_PERM48[0]];

  const rawEasyMoves = easySetupMoves || [];
  const easyMove1 = rawEasyMoves.map((mv) => {
    const p = MOVE_PERM48[mv];
    return { face: mv[0], p, inv: inv48(p) };
  });
  const easySetups = [];
  for (let i = 0; i < easyMove1.length; i++) easySetups.push(easyMove1[i]);
  for (let i = 0; i < easyMove1.length && easySetups.length < 48; i++) {
    for (let j = 0; j < easyMove1.length && easySetups.length < 48; j++) {
      if (easyMove1[i].face === easyMove1[j].face) continue;
      const p = mul48(easyMove1[i].p, easyMove1[j].p);
      easySetups.push({ p, inv: inv48(p) });
    }
  }

  const permCache = new Map();
  const getPerm48 = (c) => {
    let p = permCache.get(c.exprText);
    if (!p) {
      p = movesToPerm48(c.rawMoves);
      permCache.set(c.exprText, p);
    }
    return p;
  };

  const expandPerms48 = (perm) => {
    const out = [];
    for (let si = 0; si < autSyms.length; si++) {
      out.push(conj48(autSyms[si].p, autSyms[si].inv, perm));
    }
    for (let wi = 0; wi < easySetups.length; wi++) {
      out.push(conj48(easySetups[wi].p, easySetups[wi].inv, perm));
    }
    // Cross-conjugates of Aut and 1-move setups (capped to stay fast on high-symmetry cubes)
    if (autSyms.length > 1 && easyMove1.length > 0) {
      let added = 0;
      for (let si = 1; si < autSyms.length && added < 96; si++) {
        const sp = conj48(autSyms[si].p, autSyms[si].inv, perm);
        for (let wi = 0; wi < easyMove1.length && added < 96; wi++) {
          out.push(conj48(easyMove1[wi].p, easyMove1[wi].inv, sp));
          added++;
        }
      }
    }
    return out;
  };

  return { easyMove1, permCache, getPerm48, expandPerms48 };
}

/**
 * On-demand 2-phase rescue for any stage with a long (>= 28m) primary algorithm:
 *   Phase 1 — Shapespace-level MITM (<= 12,000 (shape, state) nodes):
 *     Leaves home shape and collides pairs at the exact same intermediate shape,
 *     finding short non-decomposable bandaged algs (<= ~18m) directly.
 *   Phase 2 — Generalized Stage Mini-Beam + MITM (<= 14,000 states):
 *     Runs only on stages that still have a >= 28m primary alg after Phase 1,
 *     finding deeper macro-loop orientation & stage-preserving cycles/swaps.
 */
function rescueLongStageAlgs(
  guideOut,
  cube,
  decomp,
  basePool,
  { serializeCandidate, computeExtraParityBits, packCornerTwists },
) {
  const order = guideOut.defaultStageOrder;
  if (!order || order.length === 0) return false;

  const cubiesByStage = Object.fromEntries(order.map((gk) => [gk, []]));
  for (let pi = 0; pi < decomp.pieces.length; pi++) {
    const p = decomp.pieces[pi];
    if (cubiesByStage[p.groupKey]) {
      for (let ci = 0; ci < p.cubieIndices.length; ci++) {
        cubiesByStage[p.groupKey].push(p.cubieIndices[ci]);
      }
    }
  }

  const findSlowTargets = () => {
    const stages = curateStages(guideOut, order, { skipGroupClosure: true, skipExtras: true });
    const out = [];
    for (let k = 0; k < stages.length; k++) {
      const s = stages[k];
      const maxAlgLen = Math.max(0, ...s.algorithms.map((a) => a.rawMoves.length));
      if (maxAlgLen < 28) continue;
      const oriAlg = s.algorithms.find((a) => a.role === 'orientation');
      const needOri =
        (s.stageKey === 'edges' || s.stageKey === 'corners') &&
        Boolean(oriAlg) &&
        oriAlg.rawMoves.length >= 28;
      const needGeneral =
        s.algorithms.some((a) => a.role !== 'orientation' && a.rawMoves.length >= 28) ||
        (s.stageKey !== 'edges' && s.stageKey !== 'corners' && maxAlgLen >= 28);
      if (!needOri && !needGeneral) continue;

      const earlierCubies = [];
      for (let e = 0; e < k; e++) earlierCubies.push(...cubiesByStage[order[e]]);
      const targetCubies = cubiesByStage[s.stageKey];
      const laterCubies = [];
      for (let l = k + 1; l < order.length; l++) laterCubies.push(...cubiesByStage[order[l]]);

      out.push({
        k,
        stageKey: s.stageKey,
        curLen: maxAlgLen,
        needOri,
        needGeneral,
        isFinal: k === stages.length - 1,
        earlierCubies,
        targetCubies,
        laterCubies,
        bestBySlot: new Map(),
      });
    }
    return out;
  };

  let targets = findSlowTargets();
  if (targets.length === 0) return false;

  const existingExprs = new Set(guideOut.candidates.map((c) => c.exprText));
  let addedAny = false;

  const testForTarget = (t, cs, moves) => {
    const perm = cs.perm;
    const rot = cs.rot;
    for (let i = 0; i < t.earlierCubies.length; i++) {
      const ci = t.earlierCubies[i];
      if (perm[ci] !== ci || rot[ci] !== 0) return;
    }
    let permChanged = 0;
    let ipCount = 0;
    for (let i = 0; i < t.targetCubies.length; i++) {
      const ci = t.targetCubies[i];
      if (perm[ci] !== ci) permChanged++;
      else if (rot[ci] !== 0) ipCount++;
    }
    if (permChanged === 0 && ipCount === 0) return;
    if (!t.needGeneral && permChanged > 0) return;

    let isPure = true;
    for (let i = 0; i < t.laterCubies.length; i++) {
      const ci = t.laterCubies[i];
      if (perm[ci] !== ci || rot[ci] !== 0) {
        isPure = false;
        break;
      }
    }
    if (t.isFinal && !isPure) return;

    const rawOuter = simplifySequence(moves);
    if (rawOuter.length === 0 || rawOuter.length >= t.curLen) return;

    let slotKey;
    if (permChanged === 0) {
      slotKey = `ori:${ipCount}|${isPure ? 1 : 0}`;
    } else {
      const paTmp = analyzeCompactPieceState(cs, decomp);
      const geTmp = paTmp.byGroup.get(t.stageKey);
      if (!geTmp) return;
      const roleTmp = classifyStageRole(geTmp);
      if (roleTmp === 'multi-cycle' && geTmp.affectedCount > 4) return;
      slotKey = `${roleTmp}:${geTmp.affectedCount}|${isPure ? 1 : 0}`;
    }

    const prev = t.bestBySlot.get(slotKey);
    if (!prev || rawOuter.length < prev.len) {
      t.bestBySlot.set(slotKey, { len: rawOuter.length, rawOuter, cs });
    }
  };

  const commitTargetHits = (targetList) => {
    let added = false;
    for (let ti = 0; ti < targetList.length; ti++) {
      for (const hit of targetList[ti].bestBySlot.values()) {
        const expr = makeBaseExpr(hit.rawOuter);
        const pa = analyzeCompactPieceState(hit.cs, decomp);
        if (pa.isIdentity) continue;
        const serialized = serializeCandidate(
          expr,
          hit.cs,
          pa,
          computeExtraParityBits(hit.cs),
          pa.byGroup.get('corners')?.affectedCount ? packCornerTwists(hit.cs) : 0,
        );
        if (!serialized || existingExprs.has(serialized.exprText)) continue;
        existingExprs.add(serialized.exprText);
        guideOut.candidates.push(serialized);
        added = true;
        addedAny = true;
      }
    }
    return added;
  };

  const ensureInv = (e) => {
    if (!e.inv) {
      e.inv = invertCompact(e.state);
      e.invMoves = invertSequence(e.moves);
    }
  };

  const runMitmOnPool = (poolArr, targetList, includeShape, shapeCounts = null) => {
    const runBucket = (t, includeTargetPerm, fixLater, maxBucket) => {
      const map = new Map();
      for (let i = 0; i < poolArr.length; i++) {
        const e = poolArr[i];
        if (includeShape && shapeCounts && shapeCounts[e.shapeId] < 2) continue;
        const st = e.state;
        let sig = includeShape ? `${e.shapeId}|` : '';
        for (let j = 0; j < t.earlierCubies.length; j++) {
          const ci = t.earlierCubies[j];
          sig += `${st.perm[ci]}:${st.rot[ci]},`;
        }
        if (fixLater) {
          sig += '|';
          for (let j = 0; j < t.laterCubies.length; j++) {
            const ci = t.laterCubies[j];
            sig += `${st.perm[ci]}:${st.rot[ci]},`;
          }
        }
        if (includeTargetPerm) {
          sig += '|';
          for (let j = 0; j < t.targetCubies.length; j++) {
            sig += `${st.perm[t.targetCubies[j]]},`;
          }
        }

        let arr = map.get(sig);
        if (!arr) {
          arr = [];
          map.set(sig, arr);
        }
        for (let j = 0; j < arr.length; j++) {
          const other = arr[j];
          if (e.len + other.len >= t.curLen + 6) continue;
          ensureInv(other);
          testForTarget(t, composeCompact(e.state, other.inv), [...e.moves, ...other.invMoves]);
        }
        if (arr.length < maxBucket) arr.push(e);
      }
    };

    for (let ti = 0; ti < targetList.length; ti++) {
      const t = targetList[ti];
      if (t.needOri) {
        runBucket(t, true, false, 10);
        if (!t.isFinal && t.laterCubies.length > 0) runBucket(t, true, true, 8);
      }
      if (t.needGeneral) {
        runBucket(t, false, false, 10);
        if (!t.isFinal && t.laterCubies.length > 0) runBucket(t, false, true, 8);
      }
    }
  };

  // --- Phase 1: Fast Shapespace-level MITM (<= 12,000 (shape, state) nodes, depth <= 9) ---
  {
    const MAX_SS_STATES = 12_000;
    const idKey = serializeCompact(COMPACT_IDENTITY);
    const shapeMetaByBig = new Map([[cube, { id: 0, seen: new Set([idKey]) }]]);
    const shapeCounts = [1];
    const ssPool = [
      {
        shape: cube,
        shapeId: 0,
        state: COMPACT_IDENTITY,
        moves: [],
        len: 0,
        lastFace: null,
        inv: null,
        invMoves: null,
      },
    ];

    for (let h = 0; h < ssPool.length && ssPool.length < MAX_SS_STATES; h++) {
      const node = ssPool[h];
      if (node.len >= 9) break;
      const forb = node.lastFace !== null ? CANONICAL_FORBIDDEN_AFTER[node.lastFace] : undefined;
      for (let fi = 0; fi < FACES.length; fi++) {
        const face = FACES[fi];
        if (face === node.lastFace || face === forb) continue;
        if ((node.shape & BLOCKERS[face]) !== 0n) continue;
        let ns = node.shape;
        const turns = OUTER_FACE_TURNS[fi];
        for (let ti = 0; ti < 3; ti++) {
          ns = applyQuarterTurn(ns, face);
          const ft = turns[ti];
          const nst = composeCompact(node.state, ft.st);
          const stKey = serializeCompact(nst);
          let sm = shapeMetaByBig.get(ns);
          if (!sm) {
            const id = shapeCounts.length;
            shapeCounts.push(0);
            sm = { id, seen: new Set() };
            shapeMetaByBig.set(ns, sm);
          }
          if (sm.seen.has(stKey)) continue;
          sm.seen.add(stKey);
          shapeCounts[sm.id]++;
          const nm = [...node.moves, ft.mv];
          ssPool.push({
            shape: ns,
            shapeId: sm.id,
            state: nst,
            moves: nm,
            len: node.len + 1,
            lastFace: face,
            inv: null,
            invMoves: null,
          });
          if (ns === cube) {
            for (let k = 0; k < targets.length; k++) testForTarget(targets[k], nst, nm);
          }
          if (ssPool.length >= MAX_SS_STATES) break;
        }
        if (ssPool.length >= MAX_SS_STATES) break;
      }
    }

    runMitmOnPool(ssPool, targets, true, shapeCounts);
    if (commitTargetHits(targets)) {
      // Synergy re-check: skip Phase 2 completely on any stage already shortened < 28m!
      targets = findSlowTargets();
      if (targets.length === 0) return true;
    }
  }

  // --- Phase 2: Generalized Stage Mini-Beam + MITM on remaining slow stages ---
  const gens = [];
  const genSeen = new Set();
  const addGen = (outerMoves, st) => {
    const simp = simplifySequence(outerMoves);
    if (simp.length === 0 || simp.length > 36) return;
    if (!areCompactCentersHome(st)) return;
    const key = serializeCompact(st);
    if (genSeen.has(key)) return;
    genSeen.add(key);
    gens.push({ moves: simp, state: st });
  };

  const nonSliceBase = basePool
    .filter((b) => !b.isSliceBase)
    .sort((a, b) => a.moves.length - b.moves.length || a.affectedCubies - b.affectedCubies);
  for (let i = 0; i < Math.min(nonSliceBase.length, 16); i++) {
    const b = nonSliceBase[i];
    const outer = expandSlicesToOuterMoves(b.moves).moves;
    addGen(outer, b.state);
    addGen(invertSequence(outer), b.invState);
  }
  if (gens.length < 24) {
    const shortCands = guideOut.candidates
      .filter((c) => c.rawMoves.length <= 32)
      .sort((a, b) => a.rawMoves.length - b.rawMoves.length)
      .slice(0, 12);
    for (let i = 0; i < shortCands.length && gens.length < 26; i++) {
      const outer = expandSlicesToOuterMoves(shortCands[i].rawMoves).moves;
      const st = getCompactStateAfterMoves(outer);
      addGen(outer, st);
      if (gens.length < 26) addGen(invertSequence(outer), invertCompact(st));
    }
  }
  if (gens.length === 0) return addedAny;
  gens.sort((a, b) => a.moves.length - b.moves.length);
  const expandGens = gens.slice(0, 22);

  const MAX_POOL = 14_000;
  const MAX_EXPAND = 1_800;
  const MAX_BUCKET_LEN = 80;
  const statePool = new Map();
  const buckets = Array.from({ length: MAX_BUCKET_LEN }, () => []);

  const pushBeam = (state, moves) => {
    const simp = simplifySequence(moves);
    const len = simp.length;
    if (len >= MAX_BUCKET_LEN) return;
    const key = serializeCompact(state);
    const prev = statePool.get(key);
    if (prev && prev.len <= len) return;
    if (!prev && statePool.size >= MAX_POOL) return;
    const entry = { key, state, moves: simp, len, inv: null, invMoves: null };
    statePool.set(key, entry);
    buckets[len].push(entry);
    if (len > 0) {
      for (let ti = 0; ti < targets.length; ti++) {
        testForTarget(targets[ti], state, simp);
      }
    }
  };

  pushBeam(COMPACT_IDENTITY, []);
  let expanded = 0;
  for (let len = 0; len < MAX_BUCKET_LEN && expanded < MAX_EXPAND && statePool.size < MAX_POOL; len++) {
    const b = buckets[len];
    for (let i = 0; i < b.length && expanded < MAX_EXPAND && statePool.size < MAX_POOL; i++) {
      const node = b[i];
      if (statePool.get(node.key) !== node) continue;
      expanded++;
      for (let gi = 0; gi < expandGens.length; gi++) {
        const g = expandGens[gi];
        pushBeam(composeCompact(node.state, g.state), [...node.moves, ...g.moves]);
      }
    }
  }

  const poolArr = Array.from(statePool.values()).sort((a, b) => a.len - b.len);
  runMitmOnPool(poolArr, targets, false);
  commitTargetHits(targets);

  return addedAny;
}

/**
 * Verify exact 48-facelet stage-by-stage stabilizer completeness for `guideOut.defaultStageOrder`.
 * On ~99.8% of cubes the fast-ranked order already has zero gaps and returns after one check.
 * On the rare ~0.2% with a gap:
 *   Phase A: Try remaining ranked stage orders to pick the cleanest zero-gap ordering.
 *   Phase B: If no ordering is gap-free, run targeted 1-step pair-product/commutator synthesis
 *            first across ranked orders, then depth-2 MITM only if still needed.
 *   Phase C: Record any still-unresolvable gap stages so the UI displays an honest note.
 */
function verifyAndRescueStageStabilizers(
  guideOut,
  decomp,
  rankedOrders,
  { serializeCandidate, computeExtraParityBits, packCornerTwists },
) {
  const { easyMove1, permCache, getPerm48, expandPerms48 } = createPerm48Expander(
    guideOut.autSymIds,
    guideOut.easySetupMoves,
  );

  const buildOrderedBase = (ord) => {
    const baseOrder = [];
    const used = new Set();
    const stageCutStart = [];
    for (let k = 0; k < ord.length; k++) {
      stageCutStart.push(baseOrder.length);
      const gk = ord[k];
      for (let pi = 0; pi < decomp.pieces.length; pi++) {
        const p = decomp.pieces[pi];
        if (p.groupKey !== gk) continue;
        for (let ciIdx = 0; ciIdx < p.cubieIndices.length; ciIdx++) {
          const slots = SLOTS_BY_CUBIE_IDX[p.cubieIndices[ciIdx]];
          for (let s = 0; s < slots.length; s++) {
            if (!used.has(slots[s])) {
              used.add(slots[s]);
              baseOrder.push(slots[s]);
            }
          }
        }
      }
    }
    for (let i = 0; i < 48; i++) {
      if (!used.has(i)) baseOrder.push(i);
    }
    return { baseOrder, stageCutStart };
  };

  const getTrueGens = () => {
    const gens = [];
    // Insert single-move easy setups first so open/high-symmetry cubes close G immediately
    for (let i = 0; i < easyMove1.length; i++) {
      gens.push(easyMove1[i].p);
    }
    for (let i = 0; i < guideOut.candidates.length; i++) {
      gens.push(getPerm48(guideOut.candidates[i]));
    }
    return gens;
  };

  const evaluateOrderStabilizers = (ord) => {
    const stages = curateStages(guideOut, ord, { skipExtras: true });
    if (stages.some((s) => s.algorithms.some((a) => a.tag === 'coupled'))) {
      return { coupled: true, gaps: [] };
    }
    const { baseOrder, stageCutStart } = buildOrderedBase(ord);
    const bsgsG = createStageBSGS(48, baseOrder);
    bsgsG.addGenerators(getTrueGens());

    const bsgsSuffix = createStageBSGS(48, baseOrder);
    const gaps = [];
    for (let k = ord.length - 1; k >= 1; k--) {
      const stage = stages[k];
      const batch = [];
      for (let i = 0; i < stage.algorithms.length; i++) {
        const expanded = expandPerms48(getPerm48(stage.algorithms[i]));
        for (let j = 0; j < expanded.length; j++) batch.push(expanded[j]);
      }
      if (batch.length > 0) bsgsSuffix.addGenerators(batch);

      const cut = stageCutStart[k];
      const trueOrd = bsgsG.orderFrom(cut);
      if (trueOrd <= 1n) continue;
      const curOrd = bsgsSuffix.orderFrom(cut);
      if (curOrd < trueOrd) {
        gaps.push({ k, stageKey: ord[k], cut, trueOrd, curOrd });
      }
    }
    return { coupled: false, gaps, baseOrder, stageCutStart, bsgsG, stages };
  };

  // Fast path: check the already-ranked bestOrder first
  const initialEval = evaluateOrderStabilizers(guideOut.defaultStageOrder);
  if (initialEval.coupled || initialEval.gaps.length === 0) {
    return;
  }

  // Phase A: Scan remaining ranked permutations for the cleanest zero-gap ordering
  const evalCache = new Map();
  evalCache.set(0, initialEval);
  const phaseALimit = Math.min(rankedOrders.length, 24);
  for (let i = 1; i < phaseALimit; i++) {
    const ord = rankedOrders[i];
    const res = evaluateOrderStabilizers(ord);
    evalCache.set(i, res);
    if (!res.coupled && res.gaps.length === 0) {
      guideOut.defaultStageOrder = ord;
      return;
    }
  }

  // Phase B: Targeted on-demand synthesis on gapped stages.
  // Run fast 1-step pair synthesis across ranked orders first; only invoke depth-2 MITM
  // if 1-step synthesis couldn't close all gaps on any ordering.
  const candPool = guideOut.candidates.map((c) => {
    const outer = expandSlicesToOuterMoves(c.rawMoves).moves;
    const cs = getCompactStateAfterMoves(outer);
    return { c, outer, invOuter: invertSequence(outer), cs, inv: invertCompact(cs) };
  });
  candPool.sort((a, b) => a.outer.length - b.outer.length);

  const tryRescueOnOrder = (ord, evalRes, allowMitm) => {
    if (evalRes.coupled) return { resolved: false, evalRes };
    const { baseOrder, stageCutStart, bsgsG, stages } = evalRes;
    const bsgsSuffix = createStageBSGS(48, baseOrder);
    let addedAny = false;

    for (let k = ord.length - 1; k >= 1; k--) {
      const stage = stages[k];
      const batch = [];
      for (let i = 0; i < stage.algorithms.length; i++) {
        const expanded = expandPerms48(getPerm48(stage.algorithms[i]));
        for (let j = 0; j < expanded.length; j++) batch.push(expanded[j]);
      }
      if (batch.length > 0) bsgsSuffix.addGenerators(batch);

      const cut = stageCutStart[k];
      const trueOrd = bsgsG.orderFrom(cut);
      if (trueOrd <= 1n || bsgsSuffix.orderFrom(cut) >= trueOrd) continue;

      const earlierSet = new Set(ord.slice(0, k));
      const earlierCubies = [];
      const suffixSet = new Set(ord.slice(k));
      const suffixCubies = [];
      for (let pi = 0; pi < decomp.pieces.length; pi++) {
        const p = decomp.pieces[pi];
        if (earlierSet.has(p.groupKey)) {
          for (let ci = 0; ci < p.cubieIndices.length; ci++) earlierCubies.push(p.cubieIndices[ci]);
        } else if (suffixSet.has(p.groupKey)) {
          for (let ci = 0; ci < p.cubieIndices.length; ci++) suffixCubies.push(p.cubieIndices[ci]);
        }
      }
      const fixesEarlier = (cs) => {
        for (let i = 0; i < earlierCubies.length; i++) {
          const ci = earlierCubies[i];
          if (cs.perm[ci] !== ci || cs.rot[ci] !== 0) return false;
        }
        return true;
      };
      const touchesSuffix = (cs) => {
        for (let i = 0; i < suffixCubies.length; i++) {
          const ci = suffixCubies[i];
          if (cs.perm[ci] !== ci || cs.rot[ci] !== 0) return true;
        }
        return false;
      };

      const existingExprs = new Set(guideOut.candidates.map((c) => c.exprText));
      const commitHits = (hits) => {
        hits.sort((a, b) => a.rawOuter.length - b.rawOuter.length);
        for (let hi = 0; hi < hits.length && bsgsSuffix.orderFrom(cut) < trueOrd; hi++) {
          const { cs, rawOuter, p48 } = hits[hi];
          if (bsgsSuffix.contains(p48)) continue;
          const expr = makeBaseExpr(rawOuter);
          const pa = analyzeCompactPieceState(cs, decomp);
          if (pa.isIdentity) continue;
          const serialized = serializeCandidate(
            expr,
            cs,
            pa,
            computeExtraParityBits(cs),
            pa.byGroup.get('corners')?.affectedCount ? packCornerTwists(cs) : 0,
          );
          if (!serialized || existingExprs.has(serialized.exprText)) continue;
          existingExprs.add(serialized.exprText);
          guideOut.candidates.push(serialized);
          permCache.set(serialized.exprText, p48);
          bsgsSuffix.addGenerators(expandPerms48(p48));
          addedAny = true;
        }
      };

      if (!allowMitm) {
        const hits = [];
        const maxPairs = Math.min(candPool.length, 60);
        for (let i = 0; i < maxPairs; i++) {
          const A = candPool[i];
          for (let j = 0; j < maxPairs; j++) {
            if (i === j) continue;
            const B = candPool[j];
            const trials = [
              { cs: composeCompact(A.cs, B.cs), makeMoves: () => [...A.outer, ...B.outer] },
              { cs: composeCompact(A.cs, B.inv), makeMoves: () => [...A.outer, ...B.invOuter] },
              {
                cs: conjugateByCompact(A.cs, B.cs, A.inv),
                makeMoves: () => [...A.outer, ...B.outer, ...A.invOuter],
              },
              {
                cs: commutatorCompact(A.cs, B.cs, A.inv, B.inv),
                makeMoves: () => [...A.outer, ...B.outer, ...A.invOuter, ...B.invOuter],
              },
            ];
            for (let ti = 0; ti < trials.length; ti++) {
              const { cs, makeMoves } = trials[ti];
              if (!fixesEarlier(cs) || !touchesSuffix(cs)) continue;
              const rawOuter = simplifySequence(makeMoves());
              if (rawOuter.length === 0 || rawOuter.length > 160) continue;
              const p48 = movesToPerm48(rawOuter);
              if (bsgsSuffix.contains(p48)) continue;
              hits.push({ cs, rawOuter, p48 });
            }
          }
        }
        commitHits(hits);
      } else {
        // Lazy-move depth-2 MITM on `earlierSig`: only simplify moves on bucket collisions
        const earlierSig = (cs) => {
          let s = '';
          for (let i = 0; i < earlierCubies.length; i++) {
            const ci = earlierCubies[i];
            s += `${cs.perm[ci]}:${cs.rot[ci]},`;
          }
          return s;
        };
        const suffixSig = (cs) => {
          let s = '';
          for (let i = 0; i < suffixCubies.length; i++) {
            const ci = suffixCubies[i];
            s += `${cs.perm[ci]}:${cs.rot[ci]},`;
          }
          return s;
        };

        const mitmPool = candPool.slice(0, 45);
        const byEarlier = new Map();
        const addEntry = (cs, estLen, parts) => {
          const es = earlierSig(cs);
          const ss = suffixSig(cs);
          let arr = byEarlier.get(es);
          if (!arr) {
            arr = [];
            byEarlier.set(es, arr);
          }
          for (let i = 0; i < arr.length; i++) {
            if (arr[i].ss === ss) {
              if (estLen < arr[i].estLen) {
                arr[i].cs = cs;
                arr[i].estLen = estLen;
                arr[i].parts = parts;
              }
              return;
            }
          }
          if (arr.length < 6) arr.push({ cs, estLen, parts, ss });
        };

        addEntry(COMPACT_IDENTITY, 0, []);
        for (let i = 0; i < mitmPool.length; i++) {
          const A = mitmPool[i];
          addEntry(A.cs, A.outer.length, [A.outer]);
          addEntry(A.inv, A.invOuter.length, [A.invOuter]);
        }
        for (let i = 0; i < mitmPool.length; i++) {
          const A = mitmPool[i];
          for (let j = 0; j < mitmPool.length; j++) {
            const B = mitmPool[j];
            const estLen = A.outer.length + B.outer.length;
            if (estLen > 64) continue;
            addEntry(composeCompact(A.cs, B.cs), estLen, [A.outer, B.outer]);
            addEntry(composeCompact(A.cs, B.inv), estLen, [A.outer, B.invOuter]);
            addEntry(composeCompact(A.inv, B.cs), estLen, [A.invOuter, B.outer]);
            addEntry(composeCompact(A.inv, B.inv), estLen, [A.invOuter, B.invOuter]);
          }
        }

        const materialize = (parts) =>
          parts.length === 0
            ? []
            : parts.length === 1
              ? parts[0]
              : [...parts[0], ...parts[1]];

        const mitmHits = [];
        for (const arr of byEarlier.values()) {
          if (arr.length < 2) continue;
          for (let i = 0; i < arr.length; i++) {
            for (let j = i + 1; j < arr.length; j++) {
              const diff = composeCompact(arr[i].cs, invertCompact(arr[j].cs));
              if (!fixesEarlier(diff) || !touchesSuffix(diff)) continue;
              const rawOuter = simplifySequence([
                ...materialize(arr[i].parts),
                ...invertSequence(materialize(arr[j].parts)),
              ]);
              if (rawOuter.length === 0 || rawOuter.length > 160) continue;
              const p48 = movesToPerm48(rawOuter);
              if (bsgsSuffix.contains(p48)) continue;
              mitmHits.push({ cs: diff, rawOuter, p48 });
            }
          }
        }
        commitHits(mitmHits);
      }
    }

    const finalEval = addedAny ? evaluateOrderStabilizers(ord) : evalRes;
    return { resolved: !finalEval.coupled && finalEval.gaps.length === 0, evalRes: finalEval };
  };

  // Pass B1: Fast 1-step synthesis across ranked orders
  let bestResidual = initialEval;
  const b1Limit = Math.min(rankedOrders.length, 12);
  for (let ri = 0; ri < b1Limit; ri++) {
    const ord = rankedOrders[ri];
    const evalRes = evalCache.get(ri);
    const { resolved, evalRes: afterEval } = tryRescueOnOrder(ord, evalRes, false);
    evalCache.set(ri, afterEval);
    if (resolved) {
      guideOut.defaultStageOrder = ord;
      return;
    }
    if (ri === 0) bestResidual = afterEval;
  }

  // Pass B2: Lazy depth-2 MITM synthesis only if B1 couldn't resolve any ordering
  const b2Limit = Math.min(rankedOrders.length, 6);
  for (let ri = 0; ri < b2Limit; ri++) {
    const ord = rankedOrders[ri];
    const evalRes = evalCache.get(ri);
    const { resolved, evalRes: afterEval } = tryRescueOnOrder(ord, evalRes, true);
    if (resolved) {
      guideOut.defaultStageOrder = ord;
      return;
    }
    if (ri === 0) bestResidual = afterEval;
  }

  // Phase C: If any gap still remains on every order, attach honest metadata for the UI note
  if (!bestResidual.coupled && bestResidual.gaps.length > 0) {
    guideOut.stabilizerGapKeys = bestResidual.gaps.map((g) => g.stageKey);
  }
}

// --- Phase 3: Instant Stage Curation (Runs on Main Thread on Reorder!) ---

function classifyStageRole(ge) {
  const lens = ge.cycles.map((c) => c.length);
  const ip = ge.inPlace.length;

  if (lens.length === 1 && lens[0] === 3 && ip === 0) return '3-cycle';
  if (lens.length === 0 && ip > 0) return 'orientation';
  if (lens.length === 1 && lens[0] === 2 && ip === 0) return '2-swap';
  if (lens.length === 2 && lens[0] === 2 && lens[1] === 2 && ip === 0) return 'double-swap';
  return 'multi-cycle';
}

export function formatStageHeadline(
  ge,
  meta,
  invertCycles = false,
  { nameMap = null, mirrorTwists = false } = {},
) {
  const parts = [];
  const mapName = (n) => (nameMap && nameMap[n] ? nameMap[n] : n);
  const orientCycle = (c) => {
    const mapped = nameMap ? c.map(mapName) : c;
    return invertCycles && mapped.length >= 3 ? [mapped[0], ...mapped.slice(1).reverse()] : mapped;
  };
  const flipTwist = Boolean(invertCycles) !== Boolean(mirrorTwists);
  const formatInPlace = (name, idx) => {
    const mapped = mapName(name);
    if (meta.kind === 'corner' && ge.inPlaceTwists && ge.inPlaceTwists[idx]) {
      const tw = ge.inPlaceTwists[idx];
      const arrow = flipTwist ? (tw === 1 ? '↺' : '↻') : (tw === 1 ? '↻' : '↺');
      return `${mapped} ${arrow}`;
    }
    return mapped;
  };

  if (ge.cycles.length === 1 && ge.cycles[0].length === 3 && ge.inPlace.length === 0) {
    parts.push(`Cycles 3 ${meta.pluralLabel}: ${orientCycle(ge.cycles[0]).join(' → ')}`);
  } else if (ge.cycles.length === 0 && ge.inPlace.length > 0) {
    const verb =
      meta.kind === 'corner'
        ? 'Twists'
        : meta.kind === 'edge'
          ? 'Flips'
          : 'Reorients';
    const noun = ge.inPlace.length === 1 ? meta.singularLabel : meta.pluralLabel;
    parts.push(
      `${verb} ${ge.inPlace.length} ${noun} in place: ${ge.inPlace.map(formatInPlace).join(', ')}`,
    );
  } else if (
    ge.cycles.length === 2 &&
    ge.cycles[0].length === 2 &&
    ge.cycles[1].length === 2 &&
    ge.inPlace.length === 0
  ) {
    parts.push(
      `Swaps 2 pairs of ${meta.pluralLabel}: ${ge.cycles[0].map(mapName).join(' ↔ ')}, ${ge.cycles[1].map(mapName).join(' ↔ ')}`,
    );
  } else if (ge.cycles.length === 1 && ge.cycles[0].length === 2 && ge.inPlace.length === 0) {
    parts.push(`Swaps 2 ${meta.pluralLabel}: ${ge.cycles[0].map(mapName).join(' ↔ ')}`);
  } else {
    const cycStrs = ge.cycles.map((c) =>
      c.length === 2 ? c.map(mapName).join(' ↔ ') : orientCycle(c).join(' → '),
    );
    if (cycStrs.length > 0) {
      parts.push(`Moves ${meta.pluralLabel}: ${cycStrs.join('; ')}`);
    }
    if (ge.inPlace.length > 0) {
      const verb = meta.kind === 'corner' ? 'twists' : meta.kind === 'edge' ? 'flips' : 'orients';
      parts.push(`${verb} ${ge.inPlace.map(formatInPlace).join(', ')}`);
    }
  }
  return parts.join(' · ');
}

function describeStageAlgorithm(candidate, stageKey, stageMeta, laterStageKeys) {
  const meta = stageMeta[stageKey];
  const ge = candidate.groupEffects[stageKey];
  const headline = formatStageHeadline(ge, meta, false);
  const isStageSelfInverse = candidate.isSelfInverse || Boolean(ge.isSelfInverse);
  const invHeadline = isStageSelfInverse ? headline : formatStageHeadline(ge, meta, true);

  // Note any later-stage side effects clearly
  const sideEffects = [];
  for (const lk of laterStageKeys) {
    const lge = candidate.groupEffects[lk];
    if (lge && lge.affectedCount > 0) {
      const lm = stageMeta[lk];
      sideEffects.push(
        `${lge.affectedCount} ${lge.affectedCount === 1 ? lm.singularLabel : lm.pluralLabel}`,
      );
    }
  }

  return {
    headline,
    invHeadline,
    sideEffectNote:
      sideEffects.length > 0 ? `Also moves ${sideEffects.join(' & ')} (solved in later stages)` : null,
  };
}

/**
 * Given the synthesized guide data and a stage ordering, curate the essential
 * 1-4 cleanest algorithms per stage. Instant (< 5ms).
 */
export function curateStages(guideData, stageOrder, options = {}) {
  if (guideData.status !== 'ready') return [];
  const { skipGroupClosure = false, skipExtras = false } = options;

  const { stageMeta, candidates } = guideData;
  const order = stageOrder && stageOrder.length > 0 ? stageOrder : guideData.defaultStageOrder;

  const curated = order.map((stageKey, idx) => {
    const meta = stageMeta[stageKey];
    const earlierKeys = order.slice(0, idx);
    const laterKeys = order.slice(idx + 1);

    // Filter to candidates that preserve ALL earlier stages and touch THIS stage
    const valid = candidates.filter((c) => {
      if (!c.groupEffects[stageKey]) return false;
      for (const ek of earlierKeys) {
        if (c.groupEffects[ek]) return false;
      }
      return true;
    });

    const isPure = (c) => laterKeys.every((lk) => !c.groupEffects[lk]);

    // Rank candidates valid for this stage (all preserve earlier stages 0..idx-1!).
    // On earlier stages (when later stages aren't solved yet), prefer short/simple
    // algs even if they disturb later stages, giving only a modest preference to
    // completely pure algs so a 5-move block swap beats a 31-move pure block swap.
    const stageScore = (c) => {
      const stageCount = c.groupEffects[stageKey].affectedCount;
      const pureBonus = isPure(c) ? 0 : 8;
      return stageCount * 100 + c.cost + c.rawMoves.length * 0.5 + pureBonus;
    };

    const validSorted = valid
      .slice()
      .sort((a, b) => stageScore(a) - stageScore(b) || a.rawMoves.length - b.rawMoves.length);
    const pureSorted = validSorted.filter(isPure);

    const picked = [];
    const pickedExprs = new Set();

    const addBest = (list, roleFilter, tag) => {
      for (const c of list) {
        if (pickedExprs.has(c.exprText)) continue;
        const role = classifyStageRole(c.groupEffects[stageKey]);
        if (roleFilter && role !== roleFilter) continue;
        pickedExprs.add(c.exprText);
        const desc = describeStageAlgorithm(c, stageKey, stageMeta, laterKeys);
        picked.push({
          ...c,
          role,
          tag,
          isPure: isPure(c),
          headline: desc.headline,
            invHeadline: desc.invHeadline,
          sideEffectNote: desc.sideEffectNote,
        });
        return true;
      }
      return false;
    };

    const oriTag =
      meta.kind === 'corner' ? 'twist' : meta.kind === 'edge' ? 'flip' : 'orient';

    // On the final stage, validSorted === pureSorted.
    // On earlier stages, validSorted balances shortness with purity.
    const primaryPool = laterKeys.length === 0 ? pureSorted : validSorted;

    const has3Cycle = addBest(primaryPool, '3-cycle', '3-cycle');
    const hasOri = addBest(primaryPool, 'orientation', oriTag);
    // If the surgical 2-piece orientation alg is long (>= 36m) and a much shorter
    // orientation alg exists (<= 55% of its raw moves), include the shorter option too
    // (or replace in-place if it affects <= as many pieces, e.g. Bandaged Fortress 180m -> 75m).
    if (hasOri && (meta.kind === 'corner' || meta.kind === 'edge')) {
      const oriIdx = picked.length - 1;
      const oriAlg = picked[oriIdx];
      if (oriAlg.rawMoves.length >= 36) {
        const oriCount = oriAlg.groupEffects[stageKey].inPlace.length;
        const maxAltLen = Math.floor(oriAlg.rawMoves.length * 0.55);
        let bestAlt = null;
        for (let i = 0; i < primaryPool.length; i++) {
          const c = primaryPool[i];
          if (pickedExprs.has(c.exprText)) continue;
          if (classifyStageRole(c.groupEffects[stageKey]) !== 'orientation') continue;
          if (c.rawMoves.length > maxAltLen) continue;
          if (
            !bestAlt ||
            c.rawMoves.length < bestAlt.rawMoves.length ||
            (c.rawMoves.length === bestAlt.rawMoves.length &&
              c.groupEffects[stageKey].inPlace.length <
                bestAlt.groupEffects[stageKey].inPlace.length)
          ) {
            bestAlt = c;
          }
        }
        if (bestAlt) {
          const desc = describeStageAlgorithm(bestAlt, stageKey, stageMeta, laterKeys);
          const altEntry = {
            ...bestAlt,
            role: 'orientation',
            tag: oriTag,
            isPure: isPure(bestAlt),
            headline: desc.headline,
            invHeadline: desc.invHeadline,
            sideEffectNote: desc.sideEffectNote,
          };
          if (bestAlt.groupEffects[stageKey].inPlace.length <= oriCount) {
            pickedExprs.delete(oriAlg.exprText);
            pickedExprs.add(bestAlt.exprText);
            picked[oriIdx] = altEntry;
          } else {
            pickedExprs.add(bestAlt.exprText);
            picked.push(altEntry);
          }
        }
      }
    }
    // When a 3-cycle is already picked, don't unconditionally lock in a very long (>= 36m)
    // 2-swap if a short odd-parity alg (<= 12m, e.g. 1-move U on Facing Quads) is available;
    // let the GF(2) parity pass choose the cleanest parity fix instead.
    const best2Swap = primaryPool.find(
      (c) => !pickedExprs.has(c.exprText) && classifyStageRole(c.groupEffects[stageKey]) === '2-swap',
    );
    const deferLong2Swap =
      has3Cycle &&
      best2Swap &&
      best2Swap.rawMoves.length >= 36 &&
      primaryPool.some((c) => {
        if (c.rawMoves.length > 12) return false;
        const ge = c.groupEffects[stageKey];
        let odd = 0;
        for (let ci = 0; ci < ge.cycles.length; ci++) odd ^= (ge.cycles[ci].length - 1) & 1;
        return odd === 1;
      });
    const hasSwap =
      (!deferLong2Swap && addBest(primaryPool, '2-swap', 'swap')) ||
      addBest(primaryPool, 'double-swap', '2+2 swap');

    if (!has3Cycle && !hasSwap) {
      addBest(primaryPool, 'multi-cycle', 'cycle') ||
        (!hasOri && addBest(primaryPool, null, 'mover'));
    }

    // --- Reachability & Disjoint-Orbit Coverage ---
    // 1. Hard reachability: detect disjoint piece orbits within `valid` (pieces that
    //    cannot mix via any stage-safe setup). If a non-symmetric orbit has zero curated
    //    algorithms touching it, add the cleanest algorithm covering that orbit.
    // 2. Soft reachability: if pieces remain unreachable from curated slots via easy
    //    1-move shape-preserving setups (or Aut(cube)), add up to 2 concise helper algs
    //    covering those hard-to-reach pieces directly.
    let disjointOrbitCount = 0;
    if (picked.length > 0 && primaryPool.length > 1) {
      const symMap = meta.symClassByName || {};
      const easyMap = meta.easyClassByName || {};

      const touchedNames = (c) => {
        const ge = c.groupEffects[stageKey];
        const names = [];
        for (const cyc of ge.cycles) for (const n of cyc) names.push(n);
        for (const n of ge.inPlace) names.push(n);
        return names;
      };

      const roleToTag = (role) => {
        if (role === '3-cycle') return '3-cycle';
        if (role === 'orientation') return oriTag;
        if (role === '2-swap') return 'swap';
        if (role === 'double-swap') return '2+2 swap';
        if (role === 'multi-cycle') return 'cycle';
        return 'mover';
      };

      const pushCandidate = (c, tagOverride = null) => {
        if (pickedExprs.has(c.exprText)) return false;
        pickedExprs.add(c.exprText);
        const role = classifyStageRole(c.groupEffects[stageKey]);
        const desc = describeStageAlgorithm(c, stageKey, stageMeta, laterKeys);
        picked.push({
          ...c,
          role,
          tag: tagOverride || roleToTag(role),
          isPure: isPure(c),
          headline: desc.headline,
            invHeadline: desc.invHeadline,
          sideEffectNote: desc.sideEffectNote,
        });
        return true;
      };

      // Union-Find over pieces moved by stage-valid candidates in `primaryPool`
      const ufParent = new Map();
      const ufFind = (x) => {
        if (!ufParent.has(x)) ufParent.set(x, x);
        while (ufParent.get(x) !== x) {
          ufParent.set(x, ufParent.get(ufParent.get(x)));
          x = ufParent.get(x);
        }
        return x;
      };
      const ufUnion = (a, b) => {
        const ra = ufFind(a);
        const rb = ufFind(b);
        if (ra !== rb) ufParent.set(ra, rb);
      };

      for (let i = 0; i < primaryPool.length; i++) {
        const ge = primaryPool[i].groupEffects[stageKey];
        for (const cyc of ge.cycles) {
          ufFind(cyc[0]);
          for (let j = 1; j < cyc.length; j++) ufUnion(cyc[0], cyc[j]);
        }
        for (const ip of ge.inPlace) ufFind(ip);
      }

      const orbitMap = new Map();
      for (const name of ufParent.keys()) {
        const root = ufFind(name);
        let list = orbitMap.get(root);
        if (!list) {
          list = [];
          orbitMap.set(root, list);
        }
        list.push(name);
      }
      const orbits = Array.from(orbitMap.values());

      const getCoveredClasses = (classMap) => {
        const covered = new Set();
        for (const a of picked) {
          for (const n of touchedNames(a)) {
            covered.add(classMap[n] !== undefined ? classMap[n] : n);
          }
        }
        return covered;
      };

      // Count distinct non-symmetric orbits (modulo Aut(cube))
      const orbitSymKeys = new Set(
        orbits.map((orb) =>
          Array.from(new Set(orb.map((n) => (symMap[n] !== undefined ? symMap[n] : n))))
            .sort()
            .join(','),
        ),
      );
      disjointOrbitCount = orbitSymKeys.size;

      // Pass 1: Cover every uncovered non-symmetric disjoint orbit
      let extraOrbitsAdded = 0;
      for (const orb of orbits) {
        if (extraOrbitsAdded >= 3) break;
        const symCovered = getCoveredClasses(symMap);
        const isOrbitCovered = orb.some((n) =>
          symCovered.has(symMap[n] !== undefined ? symMap[n] : n),
        );
        if (isOrbitCovered) continue;

        const orbSet = new Set(orb);
        const bestForOrbit = primaryPool.find(
          (c) => !pickedExprs.has(c.exprText) && touchedNames(c).some((n) => orbSet.has(n)),
        );
        if (bestForOrbit && pushCandidate(bestForOrbit)) {
          extraOrbitsAdded++;
        }
      }

      // Pass 2: Connected-component bridging under actual 1-move shape-preserving setups
      // + Aut(cube)-conjugated curated cycles. Note: Aut(cube) conjugates a cycle (a b c)
      // into (s(a) s(b) s(c)) rather than moving a -> s(a), so we conjugate cycles by symMaps
      // rather than falsely merging Aut-equivalent slices (e.g. 3 Stripes' three 3-edge slices).
      const moveEasyMap = meta.moveEasyClassByName || {};
      const symMaps = meta.symMaps && meta.symMaps.length > 0 ? meta.symMaps : [null];

      const buildConnUF = () => {
        const cp = new Map();
        const cFind = (x) => {
          if (!cp.has(x)) cp.set(x, x);
          while (cp.get(x) !== x) {
            cp.set(x, cp.get(cp.get(x)));
            x = cp.get(x);
          }
          return x;
        };
        const cUnion = (a, b) => {
          const ra = cFind(a);
          const rb = cFind(b);
          if (ra !== rb) cp.set(ra, rb);
        };

        // Union pieces directly movable into each other by 1-move shape-preserving turns
        const byMoveEasy = new Map();
        for (const n of ufParent.keys()) {
          cFind(n);
          const ec = moveEasyMap[n] !== undefined ? moveEasyMap[n] : n;
          const prev = byMoveEasy.get(ec);
          if (prev !== undefined) cUnion(prev, n);
          else byMoveEasy.set(ec, n);
        }

        // Union pieces connected by Aut(cube)-conjugated cycles of already-picked algorithms
        for (const a of picked) {
          const ge = a.groupEffects[stageKey];
          for (const cyc of ge.cycles) {
            for (let s = 0; s < symMaps.length; s++) {
              const sm = symMaps[s];
              const p0 = sm && sm[cyc[0]] !== undefined ? sm[cyc[0]] : cyc[0];
              for (let k = 1; k < cyc.length; k++) {
                const pk = sm && sm[cyc[k]] !== undefined ? sm[cyc[k]] : cyc[k];
                cUnion(p0, pk);
              }
            }
          }
        }
        return { cFind };
      };

      const allValidPieces = Array.from(ufParent.keys());
      let softAdded = 0;
      while (softAdded < 3 && picked.length < 6) {
        const { cFind } = buildConnUF();

        // Check if any true orbit is still split into >= 2 disconnected components under easy setups
        let hasSplitOrbit = false;
        for (const orb of orbits) {
          if (orb.length < 2) continue;
          const r0 = cFind(orb[0]);
          for (let k = 1; k < orb.length; k++) {
            if (cFind(orb[k]) !== r0) {
              hasSplitOrbit = true;
              break;
            }
          }
          if (hasSplitOrbit) break;
        }

        const easyCovered = getCoveredClasses(easyMap);
        const hardPieces = new Set(
          allValidPieces.filter(
            (n) => !easyCovered.has(easyMap[n] !== undefined ? easyMap[n] : n),
          ),
        );

        if (!hasSplitOrbit && hardPieces.size === 0) break;

        let bestHelper = null;
        let bestHelperScore = Infinity;
        for (let i = 0; i < primaryPool.length; i++) {
          const c = primaryPool[i];
          if (pickedExprs.has(c.exprText)) continue;
          if (!hasSplitOrbit && c.rawMoves.length > 48) continue;
          if (hasSplitOrbit && c.rawMoves.length > 72) continue;

          // Count how many distinct connUF components within the same true orbit `c`
          // (and its Aut(cube) conjugates) merges
          let merges = 0;
          const ge = c.groupEffects[stageKey];
          const localMerged = new Map();
          const mFind = (x) => {
            const baseR = cFind(x);
            if (!localMerged.has(baseR)) localMerged.set(baseR, baseR);
            let cur = baseR;
            while (localMerged.get(cur) !== cur) cur = localMerged.get(cur);
            return cur;
          };
          for (const cyc of ge.cycles) {
            for (let s = 0; s < symMaps.length; s++) {
              const sm = symMaps[s];
              const p0 = sm && sm[cyc[0]] !== undefined ? sm[cyc[0]] : cyc[0];
              for (let k = 1; k < cyc.length; k++) {
                const pk = sm && sm[cyc[k]] !== undefined ? sm[cyc[k]] : cyc[k];
                if (ufFind(p0) !== ufFind(pk)) continue;
                const rA = mFind(p0);
                const rB = mFind(pk);
                if (rA !== rB) {
                  localMerged.set(rB, rA);
                  merges++;
                }
              }
            }
          }

          // Also count newly covered hard-to-reach easy-classes
          const newClasses = new Set();
          for (const n of touchedNames(c)) {
            if (hardPieces.has(n)) {
              newClasses.add(easyMap[n] !== undefined ? easyMap[n] : n);
            }
          }

          if (merges === 0 && newClasses.size === 0) continue;

          const score = stageScore(c) - merges * 120 - newClasses.size * 55;
          if (score < bestHelperScore) {
            bestHelperScore = score;
            bestHelper = c;
          }
        }

        if (!bestHelper || !pushCandidate(bestHelper)) break;
        softAdded++;
      }
    }

    // If a stage has NO stage-preserving algs at all, check whether the stabilizer of
    // earlier stages already fixes this stage (solved automatically) vs truly coupled.
    const noteParts = [];
    let solvedAutomatically = false;
    if (meta.movableCount === 0) {
      noteParts.push(
        `None of these ${meta.pluralLabel} moved in any discovered sequence — they appear locked in place.`,
      );
    } else if (picked.length === 0) {
      if (
        !skipGroupClosure &&
        earlierKeys.length > 0 &&
        candidates.length > 0 &&
        guideData.stageFaceletSlots
      ) {
        const baseOrder = [];
        const seenSlots = new Set();
        const pushStageFacelets = (gk) => {
          const slots = guideData.stageFaceletSlots[gk];
          if (!slots) return;
          for (let i = 0; i < slots.length; i++) {
            const fi = slots[i];
            if (!seenSlots.has(fi)) {
              seenSlots.add(fi);
              baseOrder.push(fi);
            }
          }
        };
        for (let e = 0; e < earlierKeys.length; e++) pushStageFacelets(earlierKeys[e]);
        const earlierEnd = baseOrder.length;
        pushStageFacelets(stageKey);
        const stageEnd = baseOrder.length;
        if (earlierEnd > 0 && stageEnd > earlierEnd) {
          for (let fi = 0; fi < 48; fi++) {
            if (!seenSlots.has(fi)) baseOrder.push(fi);
          }

          const { easyMove1, getPerm48, expandPerms48 } = createPerm48Expander(
            guideData.autSymIds,
            guideData.easySetupMoves,
          );
          const bsgsG = createStageBSGS(48, baseOrder);
          const allGens = [];
          for (let i = 0; i < easyMove1.length; i++) allGens.push(easyMove1[i].p);
          for (let i = 0; i < candidates.length; i++) {
            const expanded = expandPerms48(getPerm48(candidates[i]));
            for (let j = 0; j < expanded.length; j++) allGens.push(expanded[j]);
          }
          bsgsG.addGenerators(allGens);
          if (bsgsG.orderFrom(earlierEnd) === bsgsG.orderFrom(stageEnd)) {
            solvedAutomatically = true;
            noteParts.push('Solved automatically once earlier stages are solved.');
          }
        }
      }

      if (!solvedAutomatically) {
        // Find cleanest overall candidate touching this stage (even if it touches earlier stages)
        const coupled = candidates
          .filter((c) => c.groupEffects[stageKey])
          .sort((a, b) => a.totalAffectedPieces - b.totalAffectedPieces || a.cost - b.cost);
        if (coupled.length > 0) {
          const best = coupled[0];
          const otherKeys = order.filter((k) => k !== stageKey && best.groupEffects[k]);
          const desc = describeStageAlgorithm(best, stageKey, stageMeta, otherKeys);
          picked.push({
            ...best,
            role: classifyStageRole(best.groupEffects[stageKey]),
            tag: 'coupled',
            isPure: false,
            headline: desc.headline,
            invHeadline: desc.invHeadline,
            sideEffectNote: `Coupled — also moves ${otherKeys
              .map((k) => `${best.groupEffects[k].affectedCount} ${stageMeta[k].pluralLabel}`)
              .join(' & ')}`,
          });
          noteParts.push(
            `Coupled with earlier stages — no sequence leaves all earlier stages untouched (try moving this stage earlier if possible).`,
          );
        }
      }
    } else {
      if (disjointOrbitCount >= 2) {
        noteParts.push(
          `${disjointOrbitCount} independent piece orbits in this stage — sequences below cover each orbit.`,
        );
      }
      if (meta.stuckNames.length > 0) {
        noteParts.push(`Locked in place: ${meta.stuckNames.join(', ')}.`);
      }
      if (
        guideData.stabilizerGapKeys &&
        guideData.stabilizerGapKeys.includes(stageKey) &&
        guideData.defaultStageOrder &&
        order.length === guideData.defaultStageOrder.length &&
        order.every((k, i) => k === guideData.defaultStageOrder[i])
      ) {
        noteParts.push(
          'Rare parity/orientation edge case: if you hit a state not reachable by these sequences alone, backtrack one move into an earlier stage to clear it.',
        );
      }
    }
    const note = noteParts.length > 0 ? noteParts.join(' ') : null;

    return {
      stageKey,
      index: idx,
      title: meta.groupLabel,
      totalCount: meta.totalCount,
      movableCount: meta.movableCount,
      stuckNames: meta.stuckNames,
      algorithms: picked,
      solvedAutomatically,
      note,
    };
  });

  // --- Stage-by-Stage (Upper-Triangular) GF(2) Parity-Span Completeness Pass ---
  // Walk backward from the final stage `k = order.length - 1` down to `0` so that at
  // every stage `k`, the curated algorithms in stages `k..end` span the EXACT same
  // GF(2) parity subspace as all candidates preserving earlier stages `0..k-1`.
  // That guarantees a solver never hits a parity dead-end after finishing earlier stages
  // (e.g., Bar & Edge, 2 Edges, Bridge, Loop, Big Block, Equator).
  const parityVecOf = (c) => {
    let bits = 0;
    for (let i = 0; i < order.length; i++) {
      const gk = order[i];
      const ge = c.groupEffects[gk];
      if (!ge) continue;
      let odd = 0;
      for (let ci = 0; ci < ge.cycles.length; ci++) {
        odd ^= (ge.cycles[ci].length - 1) & 1;
      }
      if (gk === BAR_EDGE_CENTER_KEY) {
        odd ^= ge.inPlace.length & 1;
      }
      if (odd) bits |= 1 << i;
    }
    if (c.extraParityBits) {
      bits |= c.extraParityBits << order.length;
    }
    return bits;
  };

  const reduceGF2 = (vec, basis) => {
    let v = vec;
    for (let i = 0; i < basis.length; i++) {
      const b = basis[i];
      if ((v ^ b) < v) v ^= b;
    }
    return v;
  };

  const insertGF2 = (vec, basis) => {
    const r = reduceGF2(vec, basis);
    if (r === 0) return false;
    basis.push(r);
    basis.sort((a, b) => b - a);
    return true;
  };

  const trueSuffixBasis = [];
  const curatedSuffixBasis = [];

  for (let k = order.length - 1; k >= 0; k--) {
    const stageKey = order[k];
    const earlierKeys = order.slice(0, k);
    const laterKeys = order.slice(k + 1);
    const stage = curated[k];

    // Add already-curated algorithms at stage `k` to the suffix parity span
    for (let aIdx = 0; aIdx < stage.algorithms.length; aIdx++) {
      insertGF2(parityVecOf(stage.algorithms[aIdx]), curatedSuffixBasis);
    }

    // Collect candidates touching stage `k` while preserving all earlier stages `0..k-1`
    const stageValid = [];
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (!c.groupEffects[stageKey]) continue;
      let touchesEarlier = false;
      for (let e = 0; e < earlierKeys.length; e++) {
        if (c.groupEffects[earlierKeys[e]]) {
          touchesEarlier = true;
          break;
        }
      }
      if (touchesEarlier) continue;
      stageValid.push(c);
      insertGF2(parityVecOf(c), trueSuffixBasis);
    }

    while (curatedSuffixBasis.length < trueSuffixBasis.length) {
      let bestParityCand = null;
      let bestParityScore = Infinity;

      for (let i = 0; i < stageValid.length; i++) {
        const c = stageValid[i];
        const pv = parityVecOf(c);
        if (reduceGF2(pv, curatedSuffixBasis) === 0) continue;

        const role = classifyStageRole(c.groupEffects[stageKey]);
        const roleBonus = role === '2-swap' ? -20 : 0;
        const score =
          c.groupEffects[stageKey].affectedCount * 20 +
          c.cost +
          c.rawMoves.length * 0.5 +
          roleBonus;
        if (
          score < bestParityScore ||
          (score === bestParityScore &&
            bestParityCand &&
            c.rawMoves.length < bestParityCand.rawMoves.length)
        ) {
          bestParityScore = score;
          bestParityCand = c;
        }
      }

      if (!bestParityCand) break;

      const isPureCand = laterKeys.every((lk) => !bestParityCand.groupEffects[lk]);
      const role = classifyStageRole(bestParityCand.groupEffects[stageKey]);
      const desc = describeStageAlgorithm(bestParityCand, stageKey, stageMeta, laterKeys);

      if (!stage.algorithms.some((a) => a.exprText === bestParityCand.exprText)) {
        stage.algorithms.push({
          ...bestParityCand,
          role,
          tag: role === '2-swap' ? 'swap' : 'parity',
          isPure: isPureCand,
          headline: desc.headline,
            invHeadline: desc.invHeadline,
          sideEffectNote: desc.sideEffectNote,
        });
      }
      insertGF2(parityVecOf(bestParityCand), curatedSuffixBasis);
    }
  }

  // --- GF(3) Corner-Orientation Span Pass ---
  // On 4-corner faces (e.g. U-layer or conjugated 4-cycles), a diagonal 2-corner twist
  // preserves t_a + t_c ≡ 0 (mod 3) under U/U2 setups, generating only 9 of 27 orientations
  // (index 3). Check the exact GF(3) twist rank closed under Aut + 1-move setups + picked
  // cycles; prefer a 1-for-1 upgrade to an adjacent/3-corner twist (0 extra algs!), or add
  // a complementary twist / twisting mover when needed.
  const cornerStageIdx = order.indexOf('corners');
  if (cornerStageIdx >= 0) {
    const stage = curated[cornerStageIdx];
    const meta = stageMeta.corners;
    const isCoupledCorner = stage.algorithms.some((a) => a.tag === 'coupled');
    const cNames = meta && meta.pieceNames ? meta.pieceNames : [];
    const nC = cNames.length;

    if (!isCoupledCorner && nC >= 3) {
      const nameToIdx = new Map(cNames.map((nm, i) => [nm, i]));
      const permArrays = [];
      const seenPermKeys = new Set();
      const pushPerm = (arr) => {
        const key = arr.join(',');
        if (!seenPermKeys.has(key)) {
          seenPermKeys.add(key);
          permArrays.push(arr);
        }
      };
      const mapToPerm = (m) => {
        const arr = new Uint8Array(nC);
        for (let i = 0; i < nC; i++) {
          const img = m[cNames[i]];
          arr[i] = img !== undefined && nameToIdx.has(img) ? nameToIdx.get(img) : i;
        }
        return arr;
      };
      for (const sm of meta.symMaps || []) pushPerm(mapToPerm(sm));
      for (const mm of meta.moveEasyMaps || []) pushPerm(mapToPerm(mm));
      for (const a of stage.algorithms) {
        const ge = a.groupEffects.corners;
        if (!ge || ge.cycles.length === 0) continue;
        const arr = new Uint8Array(nC);
        for (let i = 0; i < nC; i++) arr[i] = i;
        for (const cyc of ge.cycles) {
          for (let j = 0; j < cyc.length; j++) {
            const src = nameToIdx.get(cyc[j]);
            const dst = nameToIdx.get(cyc[(j + 1) % cyc.length]);
            if (src !== undefined && dst !== undefined) arr[src] = dst;
          }
        }
        pushPerm(arr);
      }

      const earlierKeys = order.slice(0, cornerStageIdx);
      const laterKeys = order.slice(cornerStageIdx + 1);
      const isPureCand = (c) => laterKeys.every((lk) => !c.groupEffects[lk]);
      const cornerScore = (c) =>
        c.groupEffects.corners.affectedCount * 100 +
        c.cost +
        c.rawMoves.length * 0.5 +
        (isPureCand(c) ? 0 : 8);

      const validCorners = candidates
        .filter((c) => {
          if (!c.groupEffects.corners) return false;
          for (let e = 0; e < earlierKeys.length; e++) {
            if (c.groupEffects[earlierKeys[e]]) return false;
          }
          return laterKeys.length === 0 ? isPureCand(c) : true;
        })
        .sort((a, b) => cornerScore(a) - cornerScore(b) || a.rawMoves.length - b.rawMoves.length);

      const pureTwists = validCorners.filter(
        (c) => c.groupEffects.corners.cycles.length === 0 && c.cornerTwistPacked,
      );

      if (pureTwists.length > 0) {
        const trueOriRank = computeGF3ClosureRank(
          pureTwists.map((c) => c.cornerTwistPacked),
          nC,
          permArrays,
        );
        const curPureIndices = [];
        for (let i = 0; i < stage.algorithms.length; i++) {
          const a = stage.algorithms[i];
          if (a.groupEffects.corners.cycles.length === 0 && a.cornerTwistPacked) {
            curPureIndices.push(i);
          }
        }
        let curPacked = curPureIndices.map((i) => stage.algorithms[i].cornerTwistPacked);
        let curRank = computeGF3ClosureRank(curPacked, nC, permArrays);

        // Step 1: Try a clean 1-for-1 upgrade (e.g. swap diagonal 2-twist -> adjacent 2-twist)
        if (curRank < trueOriRank && curPureIndices.length === 1) {
          const oldIdx = curPureIndices[0];
          const oldAlg = stage.algorithms[oldIdx];
          let bestUpgrade = null;
          let bestUpgradeRank = curRank;
          for (let i = 0; i < pureTwists.length; i++) {
            const c = pureTwists[i];
            if (stage.algorithms.some((a) => a.exprText === c.exprText)) continue;
            if (c.rawMoves.length > Math.max(64, oldAlg.rawMoves.length + 28)) continue;
            const rk = computeGF3ClosureRank([c.cornerTwistPacked], nC, permArrays);
            if (rk > bestUpgradeRank) {
              bestUpgradeRank = rk;
              bestUpgrade = c;
              if (rk === trueOriRank) break;
            }
          }
          if (bestUpgrade) {
            const desc = describeStageAlgorithm(bestUpgrade, 'corners', stageMeta, laterKeys);
            stage.algorithms[oldIdx] = {
              ...bestUpgrade,
              role: 'orientation',
              tag: 'twist',
              isPure: isPureCand(bestUpgrade),
              headline: desc.headline,
            invHeadline: desc.invHeadline,
              sideEffectNote: desc.sideEffectNote,
            };
            curPacked = [bestUpgrade.cornerTwistPacked];
            curRank = bestUpgradeRank;
          }
        }

        // Step 2: If still below full GF(3) rank, append complementary twist(s)
        let extraTwists = 0;
        while (curRank < trueOriRank && extraTwists < 2) {
          let bestAdd = null;
          let bestAddRank = curRank;
          for (let i = 0; i < pureTwists.length; i++) {
            const c = pureTwists[i];
            if (stage.algorithms.some((a) => a.exprText === c.exprText)) continue;
            const rk = computeGF3ClosureRank([...curPacked, c.cornerTwistPacked], nC, permArrays);
            if (rk > bestAddRank) {
              bestAddRank = rk;
              bestAdd = c;
              if (rk === trueOriRank) break;
            }
          }
          if (!bestAdd) break;
          const desc = describeStageAlgorithm(bestAdd, 'corners', stageMeta, laterKeys);
          stage.algorithms.push({
            ...bestAdd,
            role: 'orientation',
            tag: 'twist',
            isPure: isPureCand(bestAdd),
            headline: desc.headline,
            invHeadline: desc.invHeadline,
            sideEffectNote: desc.sideEffectNote,
          });
          curPacked.push(bestAdd.cornerTwistPacked);
          curRank = bestAddRank;
          extraTwists++;
        }
      } else {
        // No pure corner twist exists: ensure curated corner movers span the full GF(3)
        // corner-twist subspace of `validCorners` (e.g. 0x18C000C7F and 0x108180840D8423).
        const twistingMovers = validCorners.filter((c) => c.cornerTwistPacked);
        if (twistingMovers.length > 0) {
          const trueMoverRank = computeGF3ClosureRank(
            twistingMovers.map((c) => c.cornerTwistPacked),
            nC,
            permArrays,
          );
          const curPacked = stage.algorithms
            .filter((a) => a.cornerTwistPacked)
            .map((a) => a.cornerTwistPacked);
          let curRank = computeGF3ClosureRank(curPacked, nC, permArrays);
          let extra = 0;
          while (curRank < trueMoverRank && extra < 2) {
            let bestAdd = null;
            let bestAddRank = curRank;
            for (let i = 0; i < twistingMovers.length; i++) {
              const c = twistingMovers[i];
              if (stage.algorithms.some((a) => a.exprText === c.exprText)) continue;
              const rk = computeGF3ClosureRank([...curPacked, c.cornerTwistPacked], nC, permArrays);
              if (rk > bestAddRank) {
                bestAddRank = rk;
                bestAdd = c;
                if (rk === trueMoverRank) break;
              }
            }
            if (!bestAdd) break;
            const role = classifyStageRole(bestAdd.groupEffects.corners);
            const desc = describeStageAlgorithm(bestAdd, 'corners', stageMeta, laterKeys);
            stage.algorithms.push({
              ...bestAdd,
              role,
              tag: 'twist',
              isPure: isPureCand(bestAdd),
              headline: desc.headline,
            invHeadline: desc.invHeadline,
              sideEffectNote: desc.sideEffectNote,
            });
            curPacked.push(bestAdd.cornerTwistPacked);
            curRank = bestAddRank;
            extra++;
          }
        }
      }
    }
  }

  // --- Exact 48-Facelet Suffix BSGS Completeness Pass ---
  // Walks backward from the final stage `k = order.length - 1` down to `0` using a single
  // incremental 48-facelet Schreier-Sims BSGS (~1-2ms). Guarantees that at every stage `k`,
  // Stages `k..end` (+ Aut(cube) + 1-2 move easy setups) generate the EXACT same 48-facelet
  // puzzle subgroup as all stage-preserving candidates in `guideData.candidates`.
  if (!skipGroupClosure && candidates.length > 1) {
    const { getPerm48, expandPerms48 } = createPerm48Expander(
      guideData.autSymIds,
      guideData.easySetupMoves,
    );

    const bsgsSuffix = createStageBSGS(48);

    for (let k = order.length - 1; k >= 0; k--) {
      const stageKey = order[k];
      const stage = curated[k];
      if (stage.solvedAutomatically) continue;
      const meta = stageMeta[stageKey];
      const earlierKeys = order.slice(0, k);
      const laterKeys = order.slice(k + 1);
      const isPureCand = (c) => laterKeys.every((lk) => !c.groupEffects[lk]);
      const stageScore = (c) =>
        c.groupEffects[stageKey].affectedCount * 100 +
        c.cost +
        c.rawMoves.length * 0.5 +
        (isPureCand(c) ? 0 : 8);

      // Batch-register all already-curated algorithms at stage `k` into the suffix BSGS
      const stageBatch = [];
      for (let i = 0; i < stage.algorithms.length; i++) {
        const expanded = expandPerms48(getPerm48(stage.algorithms[i]));
        for (let j = 0; j < expanded.length; j++) stageBatch.push(expanded[j]);
      }
      if (stageBatch.length > 0) bsgsSuffix.addGenerators(stageBatch);

      if (stage.algorithms.some((a) => a.tag === 'coupled')) continue;

      const stageValid = candidates
        .filter((c) => {
          if (!c.groupEffects[stageKey]) return false;
          for (let e = 0; e < earlierKeys.length; e++) {
            if (c.groupEffects[earlierKeys[e]]) return false;
          }
          return true;
        })
        .sort((a, b) => stageScore(a) - stageScore(b) || a.rawMoves.length - b.rawMoves.length);

      const oriTag =
        meta.kind === 'corner' ? 'twist' : meta.kind === 'edge' ? 'flip' : 'orient';
      const roleToTag = (role) => {
        if (role === '3-cycle') return '3-cycle';
        if (role === 'orientation') return oriTag;
        if (role === '2-swap') return 'swap';
        if (role === 'double-swap') return '2+2 swap';
        if (role === 'multi-cycle') return 'cycle';
        return 'mover';
      };

      let extraAdded = 0;
      while (extraAdded < 4) {
        let missing = null;
        for (let i = 0; i < stageValid.length; i++) {
          const c = stageValid[i];
          if (stage.algorithms.some((a) => a.exprText === c.exprText)) continue;
          const cp = getPerm48(c);
          if (!bsgsSuffix.contains(cp)) {
            missing = { c, cp };
            break;
          }
        }
        if (!missing) break;

        const { c, cp } = missing;
        const role = classifyStageRole(c.groupEffects[stageKey]);
        const desc = describeStageAlgorithm(c, stageKey, stageMeta, laterKeys);
        stage.algorithms.push({
          ...c,
          role,
          tag: roleToTag(role),
          isPure: isPureCand(c),
          headline: desc.headline,
            invHeadline: desc.invHeadline,
          sideEffectNote: desc.sideEffectNote,
        });
        bsgsSuffix.addGenerators(expandPerms48(cp));
        extraAdded++;
      }
    }
  }

  // --- Optional Extra Algorithms per Stage (for on-demand "Show more" in UI) ---
  // Prioritize small, low-support cycles/swaps/flips touching pieces or piece slots not yet
  // directly covered by the shown algorithms (so a solver with little scratch space gets
  // surgical alternatives on different pieces first, before larger multi-cycles).
  if (!skipGroupClosure && !skipExtras) {
    const MAX_EXTRAS = 24;
    for (let k = 0; k < order.length; k++) {
      const stageKey = order[k];
      const stage = curated[k];
      if (stage.solvedAutomatically) {
        stage.extraAlgorithms = [];
        continue;
      }
      const meta = stageMeta[stageKey];
      const earlierKeys = order.slice(0, k);
      const laterKeys = order.slice(k + 1);
      const isCoupledStage = stage.algorithms.some((a) => a.tag === 'coupled');
      const isPureCand = (c) => laterKeys.every((lk) => !c.groupEffects[lk]);
      const shownExprs = new Set(stage.algorithms.map((a) => a.exprText));

      const oriTag =
        meta.kind === 'corner' ? 'twist' : meta.kind === 'edge' ? 'flip' : 'orient';
      const roleToTag = (role) => {
        if (role === '3-cycle') return '3-cycle';
        if (role === 'orientation') return oriTag;
        if (role === '2-swap') return 'swap';
        if (role === 'double-swap') return '2+2 swap';
        if (role === 'multi-cycle') return 'cycle';
        return 'mover';
      };

      const touchedListOf = (c) => {
        const ge = c.groupEffects[stageKey];
        const names = [];
        for (const ch of ge.cycles) for (const nm of ch) names.push(nm);
        for (const nm of ge.inPlace) names.push(nm);
        return names;
      };
      const slotKeyOf = (c) => {
        const ge = c.groupEffects[stageKey];
        const names = touchedListOf(c).sort();
        return `${classifyStageRole(ge)}:${isPureCand(c) ? 1 : 0}:${names.join(',')}`;
      };

      // Strongly favor low-support (small cycle / 2-swap / 2-twist / 2+2 swap) and short moves
      const extraScore = (c) => {
        const ge = c.groupEffects[stageKey];
        return (
          ge.affectedCount * 65 +
          c.rawMoves.length * 1.4 +
          c.cost +
          (isPureCand(c) ? 0 : 18)
        );
      };

      const pool = candidates
        .filter((c) => {
          if (shownExprs.has(c.exprText)) return false;
          if (!c.groupEffects[stageKey]) return false;
          if (!isCoupledStage) {
            for (let e = 0; e < earlierKeys.length; e++) {
              if (c.groupEffects[earlierKeys[e]]) return false;
            }
          }
          return true;
        })
        .sort((a, b) => extraScore(a) - extraScore(b));

      const coveredPieces = new Set();
      for (const a of stage.algorithms) {
        for (const nm of touchedListOf(a)) coveredPieces.add(nm);
      }
      const seenSlots = new Set(stage.algorithms.map(slotKeyOf));
      const pickedExtras = [];
      const pickedSet = new Set();

      const take = (c) => {
        if (pickedSet.has(c.exprText)) return false;
        pickedSet.add(c.exprText);
        for (const nm of touchedListOf(c)) coveredPieces.add(nm);
        seenSlots.add(slotKeyOf(c));
        const role = classifyStageRole(c.groupEffects[stageKey]);
        if (isCoupledStage) {
          const otherKeys = order.filter((ok) => ok !== stageKey && c.groupEffects[ok]);
          const desc = describeStageAlgorithm(c, stageKey, stageMeta, otherKeys);
          pickedExtras.push({
            ...c,
            role,
            tag: 'coupled',
            isPure: false,
            headline: desc.headline,
            invHeadline: desc.invHeadline,
            sideEffectNote:
              otherKeys.length > 0
                ? `Coupled — also moves ${otherKeys
                    .map((ok) => `${c.groupEffects[ok].affectedCount} ${stageMeta[ok].pluralLabel}`)
                    .join(' & ')}`
                : null,
          });
        } else {
          const desc = describeStageAlgorithm(c, stageKey, stageMeta, laterKeys);
          pickedExtras.push({
            ...c,
            role,
            tag: roleToTag(role),
            isPure: isPureCand(c),
            headline: desc.headline,
            invHeadline: desc.invHeadline,
            sideEffectNote: desc.sideEffectNote,
          });
        }
        return true;
      };

      // Round 1: small low-support algs (<= 4 pieces) touching pieces NOT yet covered by shown algs
      for (let i = 0; i < pool.length && pickedExtras.length < MAX_EXTRAS; i++) {
        const c = pool[i];
        if (c.groupEffects[stageKey].affectedCount > 4) continue;
        if (touchedListOf(c).some((nm) => !coveredPieces.has(nm))) take(c);
      }
      // Round 2: remaining low-support algs (<= 4 pieces) on unseen piece-slot sets, smallest first
      for (let i = 0; i < pool.length && pickedExtras.length < MAX_EXTRAS; i++) {
        const c = pool[i];
        if (c.groupEffects[stageKey].affectedCount > 4) continue;
        if (!seenSlots.has(slotKeyOf(c))) take(c);
      }
      // Round 3: any remaining unseen piece-slot sets (larger cycles/orientations), smallest first
      for (let i = 0; i < pool.length && pickedExtras.length < MAX_EXTRAS; i++) {
        if (!seenSlots.has(slotKeyOf(pool[i]))) take(pool[i]);
      }
      // Round 4: fill any remaining slots in extraScore order
      for (let i = 0; i < pool.length && pickedExtras.length < MAX_EXTRAS; i++) {
        take(pool[i]);
      }

      stage.extraAlgorithms = pickedExtras;
    }
  }

  return curated;
}
