// Piece-based Solving Guide synthesizer for arbitrary bandaged 5x5x5 cubes.
//
// Pipeline:
// 1. Decompose the 98 visible surface cubies (+ core) into rigid connected pieces:
//    fixed blocks, movable bandaged blocks, unbandaged corners (8), midges (12),
//    wings (24), +-centers (24), and x-centers (24) with dual indistinguishable-
//    center equivalence modulo (S_4)^6 x (S_4)^6.
// 2. Harvest short base shapespace loops via node-budgeted BFS on the 12 cuts,
//    randomized out-and-back walks, free inner single slices (2R..2B), free
//    WCA middle slices (M, E, S), and short 3-move conjugates.
// 3. Synthesize structured algorithms: base loops, per-orbit canceling powers
//    (A) × k, commutators [A, B], products A B, level-2 commutators [[A, B], C],
//    and conjugates [S : core].
// 4. Deduplicate modulo Aut(cube) x {id, inv} AND indistinguishable x-/+-centers.
// 5. Choose optimal Cage-aware stage ordering (blocks -> corners -> midges ->
//    wings -> +-centers -> x-centers) and certify exact completeness via a
//    120-point Schreier-Sims BSGS modulo (S_4)^6 x (S_4)^6 with greedy
//    maximum-new-orbit-coverage selection.

import {
  ALL_BASE_MOVES_5,
  BLOCKERS_5,
  CANONICAL_FORBIDDEN_AFTER_5,
  COORDS_5,
  CUTS_5,
  EXTENDED_BLOCKERS_5,
  INNER_SLICES_5,
  MIDDLE_SLICES_5,
  OUTER_FACES_5,
  applyQuarterTurn5,
  bondBetweenCubies5,
  canDoTurn5,
  doTurn5,
  formatCubeHex5,
  formatTurn5,
  getBit5,
  getUnblockedCuts5,
  invertSequence5,
  isVisibleCubie5,
  oppositeTurn5,
  simplifySequence5,
} from './cube5.js';
import {
  CENTER_HOME_FACE_5,
  COMPACT_CORNER_TWIST_5,
  COMPACT_IDENTITY_5,
  COMPACT_MOVES_5,
  CUBIE_CHIRALITY_5,
  CUBIE_COUNT_5,
  CUBIE_INDEX_BY_KEY_5,
  CUBIE_KIND_CODE_5,
  SOLVED_CUBIES_5,
  cloneCompact5,
  commutatorCompactInto5,
  composeCompact5,
  composeCompactInto5,
  computeCancelingPowers5,
  conjugateByCompact5,
  conjugateCompactSym5,
  cubieSlotName5,
  getCompactStateAfterMoves5,
  invertCompact5,
  isVisuallyIdentityCompact5,
  powerCompact5,
  powerCompactInto5,
  serializeVisibleCompact5,
} from './cubie5.js';
import { randomOutAndBack5 } from './solver5.js';
import {
  CUBE_SYMMETRIES_5,
  PROPER_ROTATIONS_5,
  applySymmetryToSequence5,
  buildPieceNameSymMap5,
  closeImpliedBonds5,
  getShapeAutomorphisms5,
} from './symmetry5.js';

function posKey3(p) {
  return `${p[0]},${p[1]},${p[2]}`;
}

function applyMat3Simple(m, v) {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

// --- Geometric Block Shape & Guaranteed-Unique Human Naming ---

function describeBlockShape5(coords) {
  let minX = 3, maxX = -3, minY = 3, maxY = -3, minZ = 3, maxZ = -3;
  for (let i = 0; i < coords.length; i++) {
    const [x, y, z] = coords[i];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const dims = [maxX - minX + 1, maxY - minY + 1, maxZ - minZ + 1].sort((a, b) => b - a);
  const count = coords.length;
  let visibleVol = 0;
  for (let x = minX; x <= maxX; x++) {
    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        if (isVisibleCubie5(x, y, z)) visibleVol++;
      }
    }
  }
  if (count === visibleVol) return `${dims[0]}×${dims[1]}×${dims[2]}`;
  if (count === 3 && dims[0] === 2 && dims[1] === 2 && dims[2] === 1) return 'L-3';
  return `${count}-cubie`;
}

function axisExtent5(min, max, posUpper, negUpper, posLower, negLower) {
  if (min === max) {
    if (min === 2) return { kind: 'outer', text: posUpper };
    if (min === -2) return { kind: 'outer', text: negUpper };
    if (min === 0) return { kind: 'mid', text: '' };
    return { kind: 'inner', text: min > 0 ? posLower : negLower };
  }
  if (min === -2 && max === 2) return { kind: 'full', text: '' };
  if (min === -1 && max === 1) return { kind: 'mid', text: '' };
  if (min >= 0 && max === 2) return { kind: 'pos', text: posUpper };
  if (min === -2 && max <= 0) return { kind: 'neg', text: negUpper };
  if (max === 2 && min === -1) return { kind: 'pos', text: posUpper };
  if (min === -2 && max === 1) return { kind: 'neg', text: negUpper };
  return { kind: 'inner', text: min + max > 0 ? posLower : min + max < 0 ? negLower : '' };
}

function describePieceLocation5(coords) {
  let minX = 3, maxX = -3, minY = 3, maxY = -3, minZ = 3, maxZ = -3;
  for (let i = 0; i < coords.length; i++) {
    const [x, y, z] = coords[i];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  const axes = [
    axisExtent5(minY, maxY, 'U', 'D', 'u', 'd'),
    axisExtent5(minZ, maxZ, 'F', 'B', 'f', 'b'),
    axisExtent5(minX, maxX, 'R', 'L', 'r', 'l'),
  ];

  const outer = axes.filter((a) => a.kind === 'outer').map((a) => a.text).join('');
  const nonOuter = axes.filter((a) => a.kind !== 'outer');
  const detail = nonOuter.map((a) => a.text).join('');

  if (outer.length === 2) {
    if (detail) return `${outer}-${detail}`;
    return nonOuter[0].kind === 'full' ? `${outer} edge` : outer;
  }
  if (outer.length === 1) {
    if (detail) return `${outer}-${detail}`;
    if (nonOuter.every((a) => a.kind === 'mid')) return `${outer} center`;
    if (nonOuter.every((a) => a.kind === 'full')) return `${outer} face`;
    return `${outer} slab`;
  }
  if (detail) return detail;

  const ranked = coords.map((c) => {
    const idx = CUBIE_INDEX_BY_KEY_5.get(posKey3(c));
    return { kind: CUBIE_KIND_CODE_5[idx], name: cubieSlotName5(c) };
  });
  ranked.sort((a, b) => a.kind - b.kind || a.name.localeCompare(b.name));
  return `${ranked[0].name} block`;
}

function describeBlockRole5(c, m, w, fc, xc, tc) {
  const hasE = m + w > 0;
  const hasCen = fc + xc + tc > 0;
  if (c === 0 && !hasE && hasCen) {
    if (fc > 0) return 'fixed-center';
    if (xc > 0 && tc === 0) return 'X-center';
    if (tc > 0 && xc === 0) return '+-center';
    return 'center';
  }
  if (c === 0 && hasE && !hasCen) {
    if (m > 0 && w === 0) return 'midge';
    if (w > 0 && m === 0) return 'wing';
    return 'edge';
  }
  if (c > 0 && !hasE && !hasCen) return 'corner';
  if (c > 0 && hasE && !hasCen) return 'corner-edge';
  if (c === 0 && hasE && hasCen) return 'edge-center';
  if (c > 0 && !hasE && hasCen) return 'corner-center';
  return 'corner';
}

function formatBlockComp5(c, m, w, fc, xc, tc) {
  const parts = [];
  if (c > 0) parts.push(`${c}C`);
  if (m > 0) parts.push(`${m}M`);
  if (w > 0) parts.push(`${w}W`);
  if (fc > 0) parts.push(`${fc}F`);
  if (xc > 0) parts.push(`${xc}X`);
  if (tc > 0) parts.push(`${tc}T`);
  return parts.join('·');
}

const CUBIE_DIRS_5 = Object.freeze([
  [1, 0, 0], [-1, 0, 0],
  [0, 1, 0], [0, -1, 0],
  [0, 0, 1], [0, 0, -1],
]);

/**
 * Decompose a bandaged 5x5x5 cube into rigid connected pieces:
 *   fixedBlocks, movable blocks, corners, midges, wings, +-centers, x-centers.
 *   freeCenterFlags[i]: 1 = free indistinguishable x-center or +-center,
 *                       2 = fixed face center belonging to a movable block (track rotation).
 */
export function decomposeBandagedPieces5(cube) {
  const visited = new Uint8Array(CUBIE_COUNT_5);
  const pieces = [];
  const fixedBlocks = [];
  const pieceByCubieIdx = new Array(CUBIE_COUNT_5).fill(null);
  const freeCenterFlags = new Uint8Array(CUBIE_COUNT_5);

  let nextId = 0;

  for (let startIdx = 0; startIdx < CUBIE_COUNT_5; startIdx++) {
    if (visited[startIdx]) continue;
    const startCoord = SOLVED_CUBIES_5[startIdx].home;

    const compCoords = [startCoord];
    const cubieIndices = [startIdx];
    visited[startIdx] = 1;

    for (let head = 0; head < compCoords.length; head++) {
      const cur = compCoords[head];
      for (let di = 0; di < CUBIE_DIRS_5.length; di++) {
        const d = CUBIE_DIRS_5[di];
        const nx = cur[0] + d[0];
        const ny = cur[1] + d[1];
        const nz = cur[2] + d[2];
        if (nx < -2 || nx > 2 || ny < -2 || ny > 2 || nz < -2 || nz > 2) continue;
        if (!isVisibleCubie5(nx, ny, nz)) continue;
        const nIdx = CUBIE_INDEX_BY_KEY_5.get(posKey3([nx, ny, nz]));
        if (visited[nIdx]) continue;
        const bondId = bondBetweenCubies5(cur, [nx, ny, nz]);
        if (bondId >= 0 && getBit5(cube, bondId)) {
          visited[nIdx] = 1;
          compCoords.push([nx, ny, nz]);
          cubieIndices.push(nIdx);
        }
      }
    }

    let cCnt = 0, mCnt = 0, wCnt = 0, fcCnt = 0, xcCnt = 0, tcCnt = 0;
    for (let i = 0; i < cubieIndices.length; i++) {
      const ci = cubieIndices[i];
      const kc = CUBIE_KIND_CODE_5[ci];
      if (kc === 0) cCnt++;
      else if (kc === 1) mCnt++;
      else if (kc === 2) wCnt++;
      else if (kc === 3) fcCnt++;
      else if (kc === 4) xcCnt++;
      else tcCnt++;
    }

    // Single unbonded fixed face center: skip
    if (cubieIndices.length === 1 && fcCnt === 1) {
      continue;
    }

    // Permanently fixed to core (spanning >= 2 fixed face centers)
    if (fcCnt >= 2) {
      const shape = describeBlockShape5(compCoords);
      fixedBlocks.push({
        shape,
        size: cubieIndices.length,
        label: `${shape} (${describePieceLocation5(compCoords)})`,
        cubieIndices,
      });
      continue;
    }

    if (cubieIndices.length === 1) {
      const ci = cubieIndices[0];
      const kc = CUBIE_KIND_CODE_5[ci];
      if (kc === 4 || kc === 5) freeCenterFlags[ci] = 1;

      const metaByKind = {
        0: ['corner', 'corners', 'Unbandaged corners', 'unbandaged corner', 'unbandaged corners'],
        1: ['midge', 'midges', 'Unbandaged midges', 'unbandaged midge', 'unbandaged midges'],
        2: ['wing', 'wings', 'Unbandaged wings', 'unbandaged wing', 'unbandaged wings'],
        4: ['xcenter', 'xcenters', 'Unbandaged X-centers', 'unbandaged X-center', 'unbandaged X-centers'],
        5: ['tcenter', 'tcenters', 'Unbandaged +-centers', 'unbandaged +-center', 'unbandaged +-centers'],
      };
      const [kind, groupKey, groupLabel, singularLabel, pluralLabel] = metaByKind[kc];

      const piece = {
        id: nextId++,
        kind,
        groupKey,
        groupLabel,
        singularLabel,
        pluralLabel,
        size: 1,
        shape: '1×1×1',
        name: SOLVED_CUBIES_5[ci].name,
        anchorCubieIdx: ci,
        cubieIndices,
      };
      pieces.push(piece);
      pieceByCubieIdx[ci] = piece;
    } else {
      const shape = describeBlockShape5(compCoords);
      const groupKey = `block:${shape}:${cCnt}C${mCnt}M${wCnt}W${fcCnt}F${xcCnt}X${tcCnt}T`;
      // Prefer non-fcenter cubie as anchor (corner > midge > wing > tcenter > xcenter > fcenter)
      const anchorRank = (idx) => {
        const kc = CUBIE_KIND_CODE_5[idx];
        return kc === 3 ? 6 : kc;
      };
      cubieIndices.sort((a, b) => anchorRank(a) - anchorRank(b) || a - b);

      // Detect monochrome pure-center blocks (only center cubies, all on a single face color):
      // rotating them in place or swapping congruent ones on the same face is visually invisible!
      let isMonoCenter = cCnt === 0 && mCnt === 0 && wCnt === 0;
      let monoFace = -1;
      if (isMonoCenter) {
        monoFace = CENTER_HOME_FACE_5[cubieIndices[0]];
        for (let i = 1; i < cubieIndices.length; i++) {
          if (CENTER_HOME_FACE_5[cubieIndices[i]] !== monoFace) {
            isMonoCenter = false;
            monoFace = -1;
            break;
          }
        }
      }

      for (let i = 0; i < cubieIndices.length; i++) {
        const ci = cubieIndices[i];
        const kc = CUBIE_KIND_CODE_5[ci];
        if (isMonoCenter) {
          if (kc === 4 || kc === 5) freeCenterFlags[ci] = 1;
        } else if (kc === 3) {
          freeCenterFlags[ci] = 2;
        }
      }

      const piece = {
        id: nextId++,
        kind: 'block',
        isMonoCenter,
        monoFace,
        groupKey,
        groupLabel: `${shape} blocks`,
        singularLabel: `${shape} block`,
        pluralLabel: `${shape} blocks`,
        size: cubieIndices.length,
        shape,
        name: describePieceLocation5(compCoords),
        anchorCubieIdx: cubieIndices[0],
        cubieIndices,
      };
      pieces.push(piece);
      for (let i = 0; i < cubieIndices.length; i++) {
        pieceByCubieIdx[cubieIndices[i]] = piece;
      }
    }
  }

  // Guarantee strictly unique names across all pieces
  const byName = new Map();
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    let list = byName.get(p.name);
    if (!list) {
      list = [];
      byName.set(p.name, list);
    }
    list.push(p);
  }
  const usedNames = new Set(byName.keys());
  for (const [baseName, list] of byName.entries()) {
    if (list.length <= 1) continue;
    const distinctShapes = new Set(list.map((p) => p.shape));
    if (distinctShapes.size === list.length) {
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        if (p.kind !== 'block') continue;
        const cand = `${baseName} [${p.shape}]`;
        if (!usedNames.has(cand)) {
          p.name = cand;
          usedNames.add(cand);
          continue;
        }
        const fb = `${baseName} (${SOLVED_CUBIES_5[p.anchorCubieIdx].name})`;
        p.name = fb;
        usedNames.add(fb);
      }
      continue;
    }
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (p.kind !== 'block') continue;
      let cand = `${baseName} (${SOLVED_CUBIES_5[p.anchorCubieIdx].name})`;
      let suffix = 2;
      while (usedNames.has(cand)) {
        cand = `${baseName} (${SOLVED_CUBIES_5[p.anchorCubieIdx].name}#${suffix++})`;
      }
      p.name = cand;
      usedNames.add(cand);
    }
  }

  // Disambiguate stage labels whenever distinct block compositions share a bounding shape
  const blockGroupsByShape = new Map();
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    if (p.kind !== 'block') continue;
    let gMap = blockGroupsByShape.get(p.shape);
    if (!gMap) {
      gMap = new Map();
      blockGroupsByShape.set(p.shape, gMap);
    }
    let entry = gMap.get(p.groupKey);
    if (!entry) {
      let c = 0, m = 0, w = 0, fc = 0, xc = 0, tc = 0;
      for (let k = 0; k < p.cubieIndices.length; k++) {
        const kc = CUBIE_KIND_CODE_5[p.cubieIndices[k]];
        if (kc === 0) c++;
        else if (kc === 1) m++;
        else if (kc === 2) w++;
        else if (kc === 3) fc++;
        else if (kc === 4) xc++;
        else tc++;
      }
      entry = {
        role: describeBlockRole5(c, m, w, fc, xc, tc),
        comp: formatBlockComp5(c, m, w, fc, xc, tc),
        list: [],
      };
      gMap.set(p.groupKey, entry);
    }
    entry.list.push(p);
  }
  for (const [shape, gMap] of blockGroupsByShape.entries()) {
    if (gMap.size <= 1) continue;
    const roleCounts = new Map();
    for (const entry of gMap.values()) {
      roleCounts.set(entry.role, (roleCounts.get(entry.role) || 0) + 1);
    }
    for (const entry of gMap.values()) {
      const qual =
        roleCounts.get(entry.role) > 1 ? `${entry.role} (${entry.comp})` : entry.role;
      for (let i = 0; i < entry.list.length; i++) {
        const p = entry.list[i];
        p.groupLabel = `${shape} ${qual} blocks`;
        p.singularLabel = `${shape} ${qual} block`;
        p.pluralLabel = `${shape} ${qual} blocks`;
      }
    }
  }

  return {
    pieces,
    fixedBlocks,
    pieceByCubieIdx,
    freeCenterFlags,
  };
}

// --- Monochromatic-Run Piece State Analyzer ---

const _paVis5 = new Uint8Array(128);

export function analyzeCompactPieceState5(state, decomp) {
  const { pieces, pieceByCubieIdx } = decomp;
  const perm = state.perm;
  const rot = state.rot;
  const nPieces = pieces.length;
  const visited = _paVis5;
  visited.fill(0, 0, nPieces);
  const byGroup = new Map();
  let sameFaceByGroup = null;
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

    if (p.kind === 'xcenter' || p.kind === 'tcenter' || p.isMonoCenter) {
      // Trace physical cycle of free centers (or monochrome pure-center blocks):
      //   - Ignore in-place rotations and pure same-face cycles (visually invisible).
      //   - Keep full honest cycles whenever >= 2 distinct faces are involved (e.g.,
      //     [F' 2D2 F, M2] = 3-cycle Bd -> Fu -> Fl instead of hiding Fl as a 2-swap).
      if (nextId === pIdx) {
        visited[pIdx] = 1;
        continue;
      }
      const rawChain = [];
      let curId = pIdx;
      while (!visited[curId]) {
        visited[curId] = 1;
        const cp = pieces[curId];
        rawChain.push(cp);
        const target = pieceByCubieIdx[perm[cp.anchorCubieIdx]];
        curId = target ? target.id : curId;
      }
      let spansMultipleFaces = false;
      const f0 = CENTER_HOME_FACE_5[rawChain[0].anchorCubieIdx];
      for (let k = 1; k < rawChain.length; k++) {
        if (CENTER_HOME_FACE_5[rawChain[k].anchorCubieIdx] !== f0) {
          spansMultipleFaces = true;
          break;
        }
      }
      if (rawChain.length >= 2) {
        if (spansMultipleFaces) {
          const g = getGroupStat(p);
          g.cycles.push(rawChain);
          g.affectedCount += rawChain.length;
          totalAffectedPieces += rawChain.length;
          for (let k = 0; k < rawChain.length; k++) totalAffectedCubies += rawChain[k].size;
        } else {
          // Hold same-face center cycles aside: ignored when this center stage has no
          // cross-face movement (preserves already-solved centers), but surfaced when
          // this same center stage also moves across faces (e.g. (Bdl <-> Ubr)(Dfl <-> Dfr)).
          if (!sameFaceByGroup) sameFaceByGroup = new Map();
          let list = sameFaceByGroup.get(p.groupKey);
          if (!list) {
            list = [];
            sameFaceByGroup.set(p.groupKey, list);
          }
          list.push(rawChain);
        }
      }
      continue;
    }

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
    if (chain.length >= 2) {
      const g = getGroupStat(p);
      g.cycles.push(chain);
      g.affectedCount += chain.length;
      totalAffectedPieces += chain.length;
      for (let k = 0; k < chain.length; k++) totalAffectedCubies += chain[k].size;
    }
  }

  if (sameFaceByGroup) {
    for (const [gk, list] of sameFaceByGroup.entries()) {
      const g = byGroup.get(gk);
      if (!g) continue; // Only pure same-face cycles on this center stage -> visually untouched!
      for (let i = 0; i < list.length; i++) {
        const ch = list[i];
        g.cycles.push(ch);
        g.affectedCount += ch.length;
        totalAffectedPieces += ch.length;
        for (let k = 0; k < ch.length; k++) totalAffectedCubies += ch[k].size;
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

// --- Structured Expression Tree (same clean AST as 3x3x3 and 4x4x4) ---

function makeRawExpr5(moves) {
  return { kind: 'raw', moves, cost: moves.length };
}

function peelOuterConjugate5(moves) {
  let l = 0;
  let r = moves.length - 1;
  const setup = [];
  while (l + 1 < r && moves[l] === oppositeTurn5(moves[r])) {
    setup.push(moves[l]);
    l++;
    r--;
  }
  if (setup.length === 0 || r < l) return null;
  return { setup, core: moves.slice(l, r + 1) };
}

function makePowerExpr5(base, k) {
  if (base.kind === 'conj') {
    return makeConjExpr5(base.setup, makePowerExpr5(base.core, k));
  }
  if (base.kind === 'raw') {
    const peeled = peelOuterConjugate5(base.moves);
    if (peeled) {
      return makeConjExpr5(
        makeRawExpr5(peeled.setup),
        makePowerExpr5(makeRawExpr5(peeled.core), k),
      );
    }
  }
  return { kind: 'power', base, k, cost: base.cost + 2 + Math.ceil(Math.log2(k + 1)) };
}

function factorExactCommutatorParts5(moves) {
  const n = moves.length;
  if (n < 4 || n % 2 !== 0) return null;
  const half = n / 2;
  for (let aLen = 1; aLen < half; aLen++) {
    const bLen = half - aLen;
    let ok = true;
    for (let i = 0; i < aLen; i++) {
      if (moves[half + i] !== oppositeTurn5(moves[aLen - 1 - i])) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    for (let i = 0; i < bLen; i++) {
      if (moves[half + aLen + i] !== oppositeTurn5(moves[aLen + bLen - 1 - i])) {
        ok = false;
        break;
      }
    }
    if (ok) {
      return { a: moves.slice(0, aLen), b: moves.slice(aLen, half) };
    }
  }
  return null;
}

function makeCommExpr5(a, b) {
  // Fast O(1) common outer conjugate factoring: [S A S', S B S'] = [S : [A, B]]
  if (a.kind === 'raw' && b.kind === 'raw') {
    const am = a.moves;
    const bm = b.moves;
    if (
      am.length >= 3 &&
      bm.length >= 3 &&
      am[0] === bm[0] &&
      am[0] === oppositeTurn5(am[am.length - 1]) &&
      bm[0] === oppositeTurn5(bm[bm.length - 1])
    ) {
      let k = 0;
      const maxK = Math.min((am.length - 1) >> 1, (bm.length - 1) >> 1);
      while (
        k < maxK &&
        am[k] === bm[k] &&
        am[k] === oppositeTurn5(am[am.length - 1 - k]) &&
        bm[k] === oppositeTurn5(bm[bm.length - 1 - k])
      ) {
        k++;
      }
      if (k >= 1) {
        return makeConjExpr5(
          makeRawExpr5(am.slice(0, k)),
          makeCommExpr5(
            makeRawExpr5(am.slice(k, am.length - k)),
            makeRawExpr5(bm.slice(k, bm.length - k)),
          ),
        );
      }
    }
  } else if (
    a.kind === 'conj' &&
    b.kind === 'conj' &&
    a.setup.kind === 'raw' &&
    b.setup.kind === 'raw' &&
    a.setup.moves.length > 0 &&
    b.setup.moves.length > 0 &&
    a.setup.moves[0] === b.setup.moves[0]
  ) {
    const sa = a.setup.moves;
    const sb = b.setup.moves;
    let k = 0;
    const maxK = Math.min(sa.length, sb.length);
    while (k < maxK && sa[k] === sb[k]) k++;
    if (k >= 1) {
      const remA = k === sa.length ? a.core : makeConjExpr5(makeRawExpr5(sa.slice(k)), a.core);
      const remB = k === sb.length ? b.core : makeConjExpr5(makeRawExpr5(sb.slice(k)), b.core);
      return makeConjExpr5(makeRawExpr5(sa.slice(0, k)), makeCommExpr5(remA, remB));
    }
  }
  return { kind: 'comm', a, b, cost: a.cost + b.cost + 2 };
}

function polishExpr5(expr) {
  if (!expr) return expr;
  if (expr.kind === 'conj') {
    const core = polishExpr5(expr.core);
    return core === expr.core ? expr : makeConjExpr5(expr.setup, core);
  }
  if (expr.kind === 'power') {
    const base = polishExpr5(expr.base);
    return base === expr.base ? expr : makePowerExpr5(base, expr.k);
  }
  if (expr.kind === 'comm') {
    const raw = expandExprRaw5(expr);
    const simp = simplifySequence5(raw);
    if (simp.length < raw.length) {
      const peeled = peelOuterConjugate5(simp);
      if (peeled) {
        const innerParts = factorExactCommutatorParts5(peeled.core);
        if (innerParts) {
          return makeConjExpr5(
            makeRawExpr5(peeled.setup),
            makeCommExpr5(makeRawExpr5(innerParts.a), makeRawExpr5(innerParts.b)),
          );
        }
      }
      const parts = factorExactCommutatorParts5(simp);
      if (parts) {
        return makeCommExpr5(makeRawExpr5(parts.a), makeRawExpr5(parts.b));
      }
    }
  }
  return expr;
}

function makeConjExpr5(setup, core) {
  return { kind: 'conj', setup, core, cost: setup.cost + core.cost + 1.5 };
}

function makeProdExpr5(a, b) {
  if (a.kind === 'raw' && b.kind === 'raw') {
    const simp = simplifySequence5([...a.moves, ...b.moves]);
    if (simp.length < a.moves.length + b.moves.length) {
      return makeRawExpr5(simp);
    }
  }
  return { kind: 'prod', a, b, cost: a.cost + b.cost + 0.5 };
}

function expandExprRaw5(expr) {
  switch (expr.kind) {
    case 'raw':
      return expr.moves.slice();
    case 'power': {
      const base = expandExprRaw5(expr.base);
      const out = [];
      for (let i = 0; i < expr.k; i++) out.push(...base);
      return out;
    }
    case 'comm': {
      const a = expandExprRaw5(expr.a);
      const b = expandExprRaw5(expr.b);
      return [...a, ...b, ...invertSequence5(a), ...invertSequence5(b)];
    }
    case 'conj': {
      const s = expandExprRaw5(expr.setup);
      const c = expandExprRaw5(expr.core);
      return [...s, ...c, ...invertSequence5(s)];
    }
    case 'prod':
      return [...expandExprRaw5(expr.a), ...expandExprRaw5(expr.b)];
    default:
      return [];
  }
}

function expandExprMoves5(expr) {
  return simplifySequence5(expandExprRaw5(expr));
}

function formatExprText5(expr) {
  switch (expr.kind) {
    case 'raw':
      return expr.moves.join(' ');
    case 'power': {
      const inner = formatExprText5(expr.base);
      return `(${inner}) × ${expr.k}`;
    }
    case 'comm':
      return `[${formatExprText5(expr.a)}, ${formatExprText5(expr.b)}]`;
    case 'conj':
      return `[${formatExprText5(expr.setup)} : ${formatExprText5(expr.core)}]`;
    case 'prod':
      return `${formatExprText5(expr.a)} ${formatExprText5(expr.b)}`;
    default:
      return '';
  }
}

function invertExpr5(expr) {
  switch (expr.kind) {
    case 'raw':
      return makeRawExpr5(invertSequence5(expr.moves));
    case 'power':
      return makePowerExpr5(invertExpr5(expr.base), expr.k);
    case 'comm':
      return makeCommExpr5(expr.b, expr.a);
    case 'conj':
      return makeConjExpr5(expr.setup, invertExpr5(expr.core));
    case 'prod':
      return makeProdExpr5(invertExpr5(expr.b), invertExpr5(expr.a));
    default:
      return expr;
  }
}

function formatInvertedExprText5(expr) {
  return formatExprText5(invertExpr5(expr));
}

function isLegalShapePreserving5(cube, rawMoves) {
  let cur = cube;
  for (let i = 0; i < rawMoves.length; i++) {
    const m = rawMoves[i];
    if (!canDoTurn5(cur, m)) return false;
    cur = doTurn5(cur, m);
  }
  return cur === cube;
}

// --- 120-Point Schreier-Sims BSGS Verifier (modulo (S_4)^6 x (S_4)^6) ---
// Point layout (N = 120):
//   0..23:   8 corners x 3 facelets (cubie indices 0..7)
//   24..47: 12 midges  x 2 facelets (cubie indices 8..19)
//   48..71: 24 wings                (cubie indices 20..43)
//   72..95: 24 x-centers            (cubie indices 50..73)
//   96..119: 24 +-centers           (cubie indices 74..97)

const N_BSGS_5 = 120;
const DIR_ORDER_6 = Object.freeze(['U', 'D', 'F', 'B', 'R', 'L']);
const NORMAL_TO_DIR_5 = new Map([
  ['0,1,0', 'U'], ['0,-1,0', 'D'],
  ['0,0,1', 'F'], ['0,0,-1', 'B'],
  ['1,0,0', 'R'], ['-1,0,0', 'L'],
]);
const FACE_NORMAL_VEC_5 = Object.freeze({
  U: [0, 1, 0], D: [0, -1, 0],
  F: [0, 0, 1], B: [0, 0, -1],
  R: [1, 0, 0], L: [-1, 0, 0],
});

const CORNER_SLOTS_5 = []; // 8 corners (cubie idx 0..7)
const MIDGE_SLOTS_5 = [];  // 12 midges (cubie idx 8..19)
const CORNER_FACELETS_5 = [];
const MIDGE_FACELETS_5 = [];

for (let ci = 0; ci < 8; ci++) {
  const c = SOLVED_CUBIES_5[ci];
  CORNER_SLOTS_5.push(ci);
  CORNER_FACELETS_5.push(DIR_ORDER_6.filter((d) => c.stickers[d]));
}
for (let ci = 8; ci < 20; ci++) {
  const c = SOLVED_CUBIES_5[ci];
  MIDGE_SLOTS_5.push(ci);
  MIDGE_FACELETS_5.push(DIR_ORDER_6.filter((d) => c.stickers[d]));
}

// Precompute corner & midge facelet local destination offsets under all 24 proper rotations
// For corner ci (0..7) moving to dst (0..7) with rot r (0..23):
//   CORNER_DEST_OFFSET[ci * 24 * 3 + r * 3 + f] = index (0..2) in CORNER_FACELETS_5[dst]
// Wait: dst's sticker dirs depend on dst! Precompute exact destination dir index in DIR_ORDER_6!
const CORNER_FACELET_DEST_5 = new Uint8Array(8 * 8 * 24 * 3);
for (let src = 0; src < 8; src++) {
  const srcDirs = CORNER_FACELETS_5[src];
  for (let dst = 0; dst < 8; dst++) {
    const dstDirs = CORNER_FACELETS_5[dst];
    for (let r = 0; r < 24; r++) {
      const m = PROPER_ROTATIONS_5[r].mat;
      for (let f = 0; f < 3; f++) {
        const nv = applyMat3Simple(m, FACE_NORMAL_VEC_5[srcDirs[f]]);
        const nd = NORMAL_TO_DIR_5.get(`${nv[0]},${nv[1]},${nv[2]}`);
        const df = dstDirs.indexOf(nd);
        CORNER_FACELET_DEST_5[((src * 8 + dst) * 24 + r) * 3 + f] = df >= 0 ? df : 0;
      }
    }
  }
}

const MIDGE_FACELET_DEST_5 = new Uint8Array(12 * 12 * 24 * 2);
for (let src = 0; src < 12; src++) {
  const srcDirs = MIDGE_FACELETS_5[src];
  for (let dst = 0; dst < 12; dst++) {
    const dstDirs = MIDGE_FACELETS_5[dst];
    for (let r = 0; r < 24; r++) {
      const m = PROPER_ROTATIONS_5[r].mat;
      for (let f = 0; f < 2; f++) {
        const nv = applyMat3Simple(m, FACE_NORMAL_VEC_5[srcDirs[f]]);
        const nd = NORMAL_TO_DIR_5.get(`${nv[0]},${nv[1]},${nv[2]}`);
        const df = dstDirs.indexOf(nd);
        MIDGE_FACELET_DEST_5[((src * 12 + dst) * 24 + r) * 2 + f] = df >= 0 ? df : 0;
      }
    }
  }
}

function compactStateToPerm120(state) {
  const p = state.perm;
  const r = state.rot;
  const out = new Uint8Array(N_BSGS_5);

  // 8 corners (cubie 0..7) -> points 0..23
  for (let i = 0; i < 8; i++) {
    const dst = p[i];
    const base = ((i * 8 + dst) * 24 + r[i]) * 3;
    out[i * 3] = dst * 3 + CORNER_FACELET_DEST_5[base];
    out[i * 3 + 1] = dst * 3 + CORNER_FACELET_DEST_5[base + 1];
    out[i * 3 + 2] = dst * 3 + CORNER_FACELET_DEST_5[base + 2];
  }
  // 12 midges (cubie 8..19) -> points 24..47
  for (let i = 0; i < 12; i++) {
    const ci = 8 + i;
    const dst = p[ci] - 8;
    const base = ((i * 12 + dst) * 24 + r[ci]) * 2;
    out[24 + i * 2] = 24 + dst * 2 + MIDGE_FACELET_DEST_5[base];
    out[24 + i * 2 + 1] = 24 + dst * 2 + MIDGE_FACELET_DEST_5[base + 1];
  }
  // 24 wings (cubie 20..43) -> points 48..71
  for (let i = 0; i < 24; i++) {
    out[48 + i] = 48 + (p[20 + i] - 20);
  }
  // 24 x-centers (cubie 50..73) -> points 72..95
  for (let i = 0; i < 24; i++) {
    out[72 + i] = 72 + (p[50 + i] - 50);
  }
  // 24 +-centers (cubie 74..97) -> points 96..119
  for (let i = 0; i < 24; i++) {
    out[96 + i] = 96 + (p[74 + i] - 74);
  }
  return out;
}

// Symmetry conjugation on 120 points (for expanding generators by Aut(cube))
const SYM_PERM120_MAP_5 = new Array(48);
const SYM_PERM120_INV_5 = new Array(48);
for (let s = 0; s < 48; s++) {
  const m = CUBE_SYMMETRIES_5[s].mat;
  const map = new Uint8Array(N_BSGS_5);
  const inv = new Uint8Array(N_BSGS_5);

  for (let i = 0; i < 8; i++) {
    const np = applyMat3Simple(m, SOLVED_CUBIES_5[i].home);
    const dst = CUBIE_INDEX_BY_KEY_5.get(posKey3(np));
    const srcDirs = CORNER_FACELETS_5[i];
    const dstDirs = CORNER_FACELETS_5[dst];
    for (let f = 0; f < 3; f++) {
      const nv = applyMat3Simple(m, FACE_NORMAL_VEC_5[srcDirs[f]]);
      const nd = NORMAL_TO_DIR_5.get(`${nv[0]},${nv[1]},${nv[2]}`);
      const df = dstDirs.indexOf(nd);
      map[i * 3 + f] = dst * 3 + df;
    }
  }
  for (let i = 0; i < 12; i++) {
    const ci = 8 + i;
    const np = applyMat3Simple(m, SOLVED_CUBIES_5[ci].home);
    const dst = CUBIE_INDEX_BY_KEY_5.get(posKey3(np)) - 8;
    const srcDirs = MIDGE_FACELETS_5[i];
    const dstDirs = MIDGE_FACELETS_5[dst];
    for (let f = 0; f < 2; f++) {
      const nv = applyMat3Simple(m, FACE_NORMAL_VEC_5[srcDirs[f]]);
      const nd = NORMAL_TO_DIR_5.get(`${nv[0]},${nv[1]},${nv[2]}`);
      const df = dstDirs.indexOf(nd);
      map[24 + i * 2 + f] = 24 + dst * 2 + df;
    }
  }
  for (let i = 0; i < 24; i++) {
    const np = applyMat3Simple(m, SOLVED_CUBIES_5[20 + i].home);
    map[48 + i] = 48 + (CUBIE_INDEX_BY_KEY_5.get(posKey3(np)) - 20);
  }
  for (let i = 0; i < 24; i++) {
    const np = applyMat3Simple(m, SOLVED_CUBIES_5[50 + i].home);
    map[72 + i] = 72 + (CUBIE_INDEX_BY_KEY_5.get(posKey3(np)) - 50);
  }
  for (let i = 0; i < 24; i++) {
    const np = applyMat3Simple(m, SOLVED_CUBIES_5[74 + i].home);
    map[96 + i] = 96 + (CUBIE_INDEX_BY_KEY_5.get(posKey3(np)) - 74);
  }
  for (let i = 0; i < N_BSGS_5; i++) inv[map[i]] = i;
  SYM_PERM120_MAP_5[s] = map;
  SYM_PERM120_INV_5[s] = inv;
}

function mulPerm(a, b) {
  const n = a.length;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = b[a[i]];
  return out;
}

function invPerm(p) {
  const n = p.length;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[p[i]] = i;
  return out;
}

function isIdPerm(p) {
  for (let i = 0; i < p.length; i++) if (p[i] !== i) return false;
  return true;
}

function conjPerm120(x, g, gInv) {
  const out = new Uint8Array(N_BSGS_5);
  for (let i = 0; i < N_BSGS_5; i++) out[i] = g[x[gInv[i]]];
  return out;
}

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

  const siftA = new Uint8Array(n);
  const siftB = new Uint8Array(n);
  const schBuf = new Uint8Array(n);

  const computeMask = (p) => {
    let m0 = 0, m1 = 0, m2 = 0, m3 = 0;
    for (let i = 0; i < n; i++) {
      if (p[i] !== i) {
        if (i < 32) m0 |= 1 << i;
        else if (i < 64) m1 |= 1 << (i - 32);
        else if (i < 96) m2 |= 1 << (i - 64);
        else m3 |= 1 << (i - 96);
      }
    }
    return [m0, m1, m2, m3];
  };
  const idMask = [0, 0, 0, 0];

  const base = [];
  const gens = [];
  const genMasks = [];
  const trans = [];
  const transInv = [];
  const transMasks = [];
  const orbitPts = [];
  const checkedGens = [];

  if (fixedBase) {
    for (let lvl = 0; lvl < fixedBase.length; lvl++) {
      const pt = fixedBase[lvl];
      base.push(pt);
      gens.push([]);
      genMasks.push([]);
      const tr = new Array(n).fill(null);
      const trInv = new Array(n).fill(null);
      const trM = new Array(n).fill(null);
      tr[pt] = id;
      trInv[pt] = id;
      trM[pt] = idMask;
      trans.push(tr);
      transInv.push(trInv);
      transMasks.push(trM);
      orbitPts.push([pt]);
      checkedGens.push(new Int32Array(n));
    }
  }

  const extendOrbit = (lvl, newGen) => {
    const tr = trans[lvl];
    const trInv = transInv[lvl];
    const trM = transMasks[lvl];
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
        trM[img] = computeMask(prod);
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
          trM[img] = computeMask(prod);
          pts.push(img);
          queue.push(img);
        }
      }
    }
  };

  const siftInPlace = (perm) => {
    let cur = siftA;
    let next = siftB;
    cur.set(perm);
    for (let lvl = 0; lvl < base.length; lvl++) {
      const bPt = base[lvl];
      const img = cur[bPt];
      if (img === bPt) continue;
      const uInv = transInv[lvl][img];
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
    const gMask = computeMask(g);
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
      genMasks.push([]);
      const tr = new Array(n).fill(null);
      const trInv = new Array(n).fill(null);
      const trM = new Array(n).fill(null);
      tr[moved] = id;
      trInv[moved] = id;
      trM[moved] = idMask;
      trans.push(tr);
      transInv.push(trInv);
      transMasks.push(trM);
      orbitPts.push([moved]);
      checkedGens.push(new Int32Array(n));
    }
    for (let k = 0; k <= lvl; k++) {
      gens[k].push(g);
      genMasks[k].push(gMask);
      extendOrbit(k, g);
    }
    return true;
  };

  const close = () => {
    let changed = true;
    while (changed) {
      changed = false;
      for (let lvl = base.length - 1; lvl >= 0; lvl--) {
        const bPt = base[lvl];
        const pts = orbitPts[lvl];
        const tr = trans[lvl];
        const trInv = transInv[lvl];
        const trM = transMasks[lvl];
        const gList = gens[lvl];
        const gMList = genMasks[lvl];
        const chk = checkedGens[lvl];
        for (let t = 0; t < pts.length; t++) {
          const pt = pts[t];
          const u = tr[pt];
          const um = trM[pt];
          const isBasePt = pt === bPt;
          const startGi = chk[pt];
          const endGi = gList.length;
          if (startGi >= endGi) continue;
          for (let gi = startGi; gi < endGi; gi++) {
            chk[pt] = gi + 1;
            const g = gList[gi];
            if (isBasePt) {
              // u === id: if g fixes bPt, schBuf = g ∈ G^(lvl+1), already sifts to id!
              if (g[pt] === pt) continue;
            } else {
              // Exact disjoint-support short-circuit:
              // supp(u) ∩ supp(g) = ∅ => u*g*u^-1 = g ∈ G^(lvl+1) (0 loops, 100% exact!)
              const gm = gMList[gi];
              if (((um[0] & gm[0]) | (um[1] & gm[1]) | (um[2] & gm[2]) | (um[3] & gm[3])) === 0) {
                continue;
              }
            }
            const repInv = trInv[g[pt]];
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
      let addedAny = false;
      let pending = 0;
      for (let i = 0; i < rawGens.length; i++) {
        const { rem, dropLvl } = siftInPlace(rawGens[i]);
        if (!isId(rem)) {
          insertGen(dropLvl, rem);
          addedAny = true;
          pending++;
          // Incremental closure avoids dumping dozens of redundant generators
          // into level 0 before the subgroup is closed (5-8x speedup on large groups!)
          if (pending >= 3) {
            close();
            pending = 0;
          }
        }
      }
      if (pending > 0) close();
      return addedAny;
    },
    contains(g) {
      const { rem } = siftInPlace(g);
      return isId(rem);
    },
    orderFrom(start = 0) {
      let ord = 1n;
      for (let i = start; i < base.length; i++) {
        ord *= BigInt(orbitPts[i].length);
      }
      return ord;
    },
  };
}

function cubieToPt120List5(ci) {
  if (ci < 8) return [ci * 3, ci * 3 + 1, ci * 3 + 2];
  if (ci < 20) return [24 + (ci - 8) * 2, 24 + (ci - 8) * 2 + 1];
  if (ci < 44) return [48 + (ci - 20)];
  if (ci < 50) return []; // fixed face center
  if (ci < 74) return [72 + (ci - 50)];
  return [96 + (ci - 74)];
}

function buildIndistCenterGens120(decomp, orbitRoot = null) {
  const gens = [];
  const addTranspositions = (cubieOffset, ptOffset) => {
    // Group free indistinguishable centers by (face, G-orbit) so we never introduce
    // phantom transpositions between disjoint G-orbits (which would explode <G, K>
    // and break auto-solved detection on partial-slice groups like <2U, 2F, 2R>!).
    const buckets = new Map();
    for (let i = 0; i < 24; i++) {
      const ci = cubieOffset + i;
      if (decomp.freeCenterFlags[ci] === 1 && decomp.pieceByCubieIdx[ci]?.size === 1) {
        const pt = ptOffset + i;
        const f = CENTER_HOME_FACE_5[ci];
        const key = orbitRoot ? f * 256 + orbitRoot[pt] : f;
        let list = buckets.get(key);
        if (!list) {
          list = [];
          buckets.set(key, list);
        }
        list.push(pt);
      }
    }
    for (const pts of buckets.values()) {
      for (let k = 0; k < pts.length - 1; k++) {
        const p = new Uint8Array(N_BSGS_5);
        for (let j = 0; j < N_BSGS_5; j++) p[j] = j;
        p[pts[k]] = pts[k + 1];
        p[pts[k + 1]] = pts[k];
        gens.push(p);
      }
    }
  };
  addTranspositions(50, 72); // free x-centers
  addTranspositions(74, 96); // free +-centers

  // Also include visually-invisible symmetries of monochrome pure-center blocks
  // (restricted to the same G-orbits):
  //   1. In-place rotations of a monochrome center block onto itself on its face
  //   2. Swaps of two congruent monochrome center blocks on the same face
  const monoBlocks = decomp.pieces.filter((p) => p.isMonoCenter);
  for (let i = 0; i < monoBlocks.length; i++) {
    const p = monoBlocks[i];
    const pSet = new Set(p.cubieIndices);
    for (let r = 1; r < 24; r++) {
      const m = PROPER_ROTATIONS_5[r].mat;
      let mapsSelf = true;
      const imgMap = [];
      for (let k = 0; k < p.cubieIndices.length; k++) {
        const ci = p.cubieIndices[k];
        const np = applyMat3Simple(m, SOLVED_CUBIES_5[ci].home);
        const dst = CUBIE_INDEX_BY_KEY_5.get(posKey3(np));
        if (!pSet.has(dst)) {
          mapsSelf = false;
          break;
        }
        imgMap.push([ci, dst]);
      }
      if (mapsSelf) {
        const perm = new Uint8Array(N_BSGS_5);
        for (let j = 0; j < N_BSGS_5; j++) perm[j] = j;
        let moved = false;
        let sameOrbit = true;
        for (let k = 0; k < imgMap.length; k++) {
          const srcPts = cubieToPt120List5(imgMap[k][0]);
          const dstPts = cubieToPt120List5(imgMap[k][1]);
          if (srcPts.length === 1 && dstPts.length === 1 && srcPts[0] !== dstPts[0]) {
            if (orbitRoot && orbitRoot[srcPts[0]] !== orbitRoot[dstPts[0]]) {
              sameOrbit = false;
              break;
            }
            perm[srcPts[0]] = dstPts[0];
            moved = true;
          }
        }
        if (moved && sameOrbit) gens.push(perm);
      }
    }
    for (let j = i + 1; j < monoBlocks.length; j++) {
      const q = monoBlocks[j];
      if (q.groupKey !== p.groupKey || q.monoFace !== p.monoFace) continue;
      const qSet = new Set(q.cubieIndices);
      for (let r = 1; r < 24; r++) {
        const m = PROPER_ROTATIONS_5[r].mat;
        let mapsPQ = true;
        const pairs = [];
        for (let k = 0; k < p.cubieIndices.length; k++) {
          const ci = p.cubieIndices[k];
          const np = applyMat3Simple(m, SOLVED_CUBIES_5[ci].home);
          const dst = CUBIE_INDEX_BY_KEY_5.get(posKey3(np));
          if (!qSet.has(dst)) {
            mapsPQ = false;
            break;
          }
          pairs.push([ci, dst]);
        }
        if (mapsPQ) {
          const perm = new Uint8Array(N_BSGS_5);
          for (let t = 0; t < N_BSGS_5; t++) perm[t] = t;
          let sameOrbit = true;
          for (let k = 0; k < pairs.length; k++) {
            const sp = cubieToPt120List5(pairs[k][0]);
            const dp = cubieToPt120List5(pairs[k][1]);
            if (sp.length === 1 && dp.length === 1) {
              if (orbitRoot && orbitRoot[sp[0]] !== orbitRoot[dp[0]]) {
                sameOrbit = false;
                break;
              }
              perm[sp[0]] = dp[0];
              perm[dp[0]] = sp[0];
            }
          }
          if (sameOrbit) {
            gens.push(perm);
            break;
          }
        }
      }
    }
  }

  return gens;
}

// --- Stage Headline & Summary Formatting ---

function formatGroupEffectSummary5(ge) {
  const parts = [];
  for (let i = 0; i < ge.cycles.length; i++) {
    const cyc = ge.cycles[i];
    parts.push(`(${cyc.length === 2 ? cyc.join(' ↔ ') : cyc.join(' → ')})`);
  }
  if (ge.inPlace.length > 0) {
    parts.push(`orient ${ge.inPlace.join(', ')}`);
  }
  return parts.join(' ');
}

function pieceOuterAxisMask5(p) {
  let minX = 3, maxX = -3, minY = 3, maxY = -3, minZ = 3, maxZ = -3;
  for (let i = 0; i < p.cubieIndices.length; i++) {
    const [x, y, z] = SOLVED_CUBIES_5[p.cubieIndices[i]].home;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  let mask = 0;
  if (minX === maxX && Math.abs(minX) === 2) mask |= 1;
  if (minY === maxY && Math.abs(minY) === 2) mask |= 2;
  if (minZ === maxZ && Math.abs(minZ) === 2) mask |= 4;
  return mask;
}

function isPieceSelfOrientable5(p) {
  if (p.kind === 'corner' || p.kind === 'midge') return true;
  if (p.kind !== 'block' || p.isMonoCenter) return false;
  const set = new Set(p.cubieIndices);
  for (let r = 1; r < 24; r++) {
    const m = PROPER_ROTATIONS_5[r].mat;
    let ok = true;
    for (let i = 0; i < p.cubieIndices.length; i++) {
      const [x, y, z] = SOLVED_CUBIES_5[p.cubieIndices[i]].home;
      const nx = m[0][0] * x + m[0][1] * y + m[0][2] * z;
      const ny = m[1][0] * x + m[1][1] * y + m[1][2] * z;
      const nz = m[2][0] * x + m[2][1] * y + m[2][2] * z;
      const dst = CUBIE_INDEX_BY_KEY_5.get(`${nx},${ny},${nz}`);
      if (dst === undefined || !set.has(dst)) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

function classifyCycleReorientation5(chain, state) {
  if (!chain || chain.length < 2) return null;
  const p0 = chain[0];
  if (p0.kind !== 'block' && p0.kind !== 'midge') return null;
  if (p0.isMonoCenter) return null;
  if (!isPieceSelfOrientable5(p0)) return null;

  const mask0 = pieceOuterAxisMask5(p0);
  const pop = ((mask0 & 1) ? 1 : 0) + ((mask0 & 2) ? 1 : 0) + ((mask0 & 4) ? 1 : 0);
  const isTwoFace = pop === 2;
  if (isTwoFace && chain.every((p) => pieceOuterAxisMask5(p) === mask0)) {
    const axes = [];
    if (mask0 & 1) axes.push(0);
    if (mask0 & 2) axes.push(1);
    if (mask0 & 4) axes.push(2);
    const [axA, axB] = axes;
    for (let i = 0; i < chain.length; i++) {
      const m = PROPER_ROTATIONS_5[state.rot[chain[i].anchorCubieIdx]].mat;
      if (m[axB][axA] !== 0) return 'flips';
    }
  }

  const pL = powerCompact5(state, chain.length);
  for (let i = 0; i < p0.cubieIndices.length; i++) {
    const ci = p0.cubieIndices[i];
    if (pL.perm[ci] !== ci || pL.rot[ci] !== 0) {
      return isTwoFace ? 'flips' : 'reorient';
    }
  }
  return null;
}

function isSameFaceCenterChain5(chain) {
  if (!chain || chain.length < 2) return false;
  const f0 = CENTER_HOME_FACE_5[chain[0].anchorCubieIdx];
  for (let i = 1; i < chain.length; i++) {
    if (CENTER_HOME_FACE_5[chain[i].anchorCubieIdx] !== f0) return false;
  }
  return true;
}

export function formatStageHeadline5(ge, meta, inverted = false, opts = {}) {
  const { nameMap = null, mirrorTwists = false } = opts;
  const mapName = (n) => (nameMap && nameMap[n] ? nameMap[n] : n);
  const labelSing = meta.singularLabel;
  const labelPlur = meta.pluralLabel;

  const parts = [];
  if (ge.cycles.length > 0) {
    const sfFlags = ge.sameFaceFlags || null;
    const crossCycles = [];
    const sameCycles = [];
    for (let i = 0; i < ge.cycles.length; i++) {
      if (sfFlags && sfFlags[i]) sameCycles.push(ge.cycles[i]);
      else crossCycles.push(ge.cycles[i]);
    }
    const primaryCycles = crossCycles.length > 0 ? crossCycles : ge.cycles;
    const extraSameCycles = crossCycles.length > 0 ? sameCycles : [];

    const cycParts = [];
    for (let i = 0; i < primaryCycles.length; i++) {
      const cyc = primaryCycles[i].map(mapName);
      const ordered = inverted ? [cyc[0], ...cyc.slice(1).reverse()] : cyc;
      if (ordered.length === 2) {
        cycParts.push(`Swap ${ordered[0]} ↔ ${ordered[1]}`);
      } else {
        cycParts.push(`${ordered.length}-cycle ${ordered.join(' → ')}`);
      }
    }
    let cycStr = cycParts.join(' · ');
    if (extraSameCycles.length > 0) {
      const sameText = extraSameCycles
        .map((c) => {
          const mapped = c.map(mapName);
          const seq = inverted && mapped.length > 2 ? [mapped[0], ...mapped.slice(1).reverse()] : mapped;
          return seq.length === 2 ? seq.join(' ↔ ') : seq.join(' → ');
        })
        .join(', ');
      cycStr += ` (+ same-face ${sameText})`;
    } else if (ge.cycleReorientKind) {
      cycStr += ge.cycleReorientKind === 'flips' ? ' (with flips)' : ' (with reorientation)';
    }
    parts.push(cycStr);
  }
  if (ge.inPlace.length > 0) {
    if (meta.groupKey === 'corners' && ge.cornerTwists) {
      const items = ge.inPlace.map((origName) => {
        const mapped = mapName(origName);
        let tw = ge.cornerTwists[origName] || 0;
        if (inverted && tw !== 0) tw = 3 - tw;
        if (mirrorTwists && tw !== 0) tw = 3 - tw;
        return tw === 1 ? `${mapped}↻` : tw === 2 ? `${mapped}↺` : mapped;
      });
      parts.push(`Twist ${items.join(', ')}`);
    } else if (meta.groupKey === 'midges') {
      parts.push(`Flip ${ge.inPlace.map(mapName).join(', ')}`);
    } else if (ge.cornerTwists) {
      const items = ge.inPlace.map((origName) => {
        const mapped = mapName(origName);
        let tw = ge.cornerTwists[origName] || 0;
        if (inverted && tw !== 0) tw = 3 - tw;
        if (mirrorTwists && tw !== 0) tw = 3 - tw;
        return tw === 1 ? `${mapped}↻` : tw === 2 ? `${mapped}↺` : mapped;
      });
      parts.push(`Orient ${items.join(', ')}`);
    } else {
      parts.push(`Orient ${ge.inPlace.map(mapName).join(', ')}`);
    }
  }
  if (parts.length === 0) return `Affect ${labelPlur}`;
  return `${parts.join(' · ')} (${ge.affectedCount === 1 ? labelSing : labelPlur})`;
}

// --- Stage Curation & Greedy Maximum-New-Orbit BSGS Verification ---

function buildGeneratorExpander5(autSymIds, easySetupMoves) {
  const symIds = autSymIds && autSymIds.length > 0 ? autSymIds : [0];
  const easyPerms = (easySetupMoves || []).map((mv) => {
    const p = compactStateToPerm120(COMPACT_MOVES_5[mv]);
    return { p, inv: invPerm(p) };
  });

  return (perm120) => {
    const expanded = [];
    for (let si = 0; si < symIds.length; si++) {
      const sId = symIds[si];
      const sp = sId === 0 ? perm120 : conjPerm120(perm120, SYM_PERM120_MAP_5[sId], SYM_PERM120_INV_5[sId]);
      expanded.push(sp);
      for (let ei = 0; ei < easyPerms.length; ei++) {
        expanded.push(conjPerm120(sp, easyPerms[ei].p, easyPerms[ei].inv));
      }
    }
    return expanded;
  };
}

function stageEffectsEqual5(a, b) {
  if (!a || !b) return false;
  if (a.cycles.length !== b.cycles.length || a.inPlace.length !== b.inPlace.length) return false;
  const canonCycle = (cyc) => {
    let minIdx = 0;
    for (let i = 1; i < cyc.length; i++) if (cyc[i] < cyc[minIdx]) minIdx = i;
    return [...cyc.slice(minIdx), ...cyc.slice(0, minIdx)].join('>');
  };
  const ca = a.cycles.map(canonCycle).sort();
  const cb = b.cycles.map(canonCycle).sort();
  for (let i = 0; i < ca.length; i++) if (ca[i] !== cb[i]) return false;
  const ia = a.inPlace.slice().sort();
  const ib = b.inPlace.slice().sort();
  for (let i = 0; i < ia.length; i++) if (ia[i] !== ib[i]) return false;
  if (ia.length > 0 && a.inPlaceSelfInverse === false) return false;
  if (a.cornerTwists || b.cornerTwists) {
    const ta = a.cornerTwists || {};
    const tb = b.cornerTwists || {};
    for (let i = 0; i < ia.length; i++) {
      if ((ta[ia[i]] || 0) !== (tb[ia[i]] || 0)) return false;
    }
  }
  return true;
}

export function curateStages5(guideData, stageOrder, options = {}) {
  const { skipGroupClosure = false, evalContext = null } = options;
  const { stageMeta, candidates, autSymIds, easySetupMoves, indistCenterGens } = guideData;
  const needAutoSolved = !skipGroupClosure || Boolean(evalContext);
  let expander = null;
  if (needAutoSolved) {
    if (evalContext?.expander) {
      expander = evalContext.expander;
    } else {
      expander = buildGeneratorExpander5(autSymIds, easySetupMoves);
      if (evalContext) evalContext.expander = expander;
    }
  }

  // Precompute per-stage 120-point sets and K_stage orders (for exact auto-solved detection)
  let stagePtsMap = evalContext?.stagePtsMap || null;
  let indistOrderByStage = evalContext?.indistOrderByStage || null;
  if (needAutoSolved && !stagePtsMap) {
    stagePtsMap = new Map();
    indistOrderByStage = {};
    if (guideData.decomp && indistCenterGens) {
      for (const p of guideData.decomp.pieces) {
        let arr = stagePtsMap.get(p.groupKey);
        if (!arr) {
          arr = [];
          stagePtsMap.set(p.groupKey, arr);
        }
        for (let i = 0; i < p.cubieIndices.length; i++) {
          const pts = cubieToPt120List5(p.cubieIndices[i]);
          for (let j = 0; j < pts.length; j++) arr.push(pts[j]);
        }
      }
      for (const [gk, pts] of stagePtsMap.entries()) {
        const ptSet = new Set(pts);
        const stageKGens = indistCenterGens.filter((g) => {
          for (let i = 0; i < N_BSGS_5; i++) {
            if (g[i] !== i && !ptSet.has(i)) return false;
          }
          return true;
        });
        if (stageKGens.length > 0) {
          const kb = createStageBSGS(N_BSGS_5);
          kb.addGenerators(stageKGens);
          indistOrderByStage[gk] = kb.orderFrom(0);
        } else {
          indistOrderByStage[gk] = 1n;
        }
      }
    }
    if (evalContext) {
      evalContext.stagePtsMap = stagePtsMap;
      evalContext.indistOrderByStage = indistOrderByStage;
    }
  }

  const earlierKeys = new Set();
  const stages = [];

  for (let sIdx = 0; sIdx < stageOrder.length; sIdx++) {
    const stageKey = stageOrder[sIdx];
    const meta = stageMeta[stageKey];
    if (!meta) continue;

    // Eligible candidates: affect `stageKey` AND leave all `earlierKeys` untouched!
    const eligible = [];
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      const ge = c.groupEffects[stageKey];
      if (!ge || ge.affectedCount === 0) continue;

      let disturbsEarlier = false;
      for (const ek of earlierKeys) {
        if (c.groupEffects[ek] && c.groupEffects[ek].affectedCount > 0) {
          disturbsEarlier = true;
          break;
        }
      }
      if (disturbsEarlier) continue;

      let disturbedLater = 0;
      let disturbedLaterGroups = 0;
      for (const [gk, g] of Object.entries(c.groupEffects)) {
        if (gk !== stageKey && g.affectedCount > 0) {
          disturbedLater += g.affectedCount;
          disturbedLaterGroups++;
        }
      }
      const isPure = disturbedLater === 0;
      const crossCycles = ge.sameFaceFlags
        ? ge.cycles.filter((_, idx) => !ge.sameFaceFlags[idx])
        : ge.cycles;
      const activeCycles = crossCycles.length > 0 ? crossCycles : ge.cycles;
      const isCycle3 = activeCycles.length === 1 && activeCycles[0].length === 3 && ge.inPlace.length === 0;
      const isSwap2 = activeCycles.length === 1 && activeCycles[0].length === 2 && ge.inPlace.length === 0;
      const isDoubleSwap =
        activeCycles.length === 2 && activeCycles[0].length === 2 && activeCycles[1].length === 2 && ge.inPlace.length === 0;
      const isPureOrient = ge.cycles.length === 0 && ge.inPlace.length > 0;
      const isOdd = Boolean(c.oddByGroup[stageKey]);

      let tag = 'cycle';
      if (isPureOrient) tag = stageKey === 'corners' ? 'twist' : stageKey === 'midges' ? 'flip' : 'orient';
      else if (isSwap2) tag = '2-swap';
      else if (isCycle3) tag = '3-cycle';
      else if (isDoubleSwap) tag = '2+2 swap';
      else if (isOdd) tag = 'parity';

      const effectiveAffected = ge.sameFaceFlags
        ? ge.cycles.reduce((acc, cyc, idx) => acc + (ge.sameFaceFlags[idx] ? 0 : cyc.length), ge.inPlace.length)
        : ge.affectedCount;
      const purityBonus = isPure ? 0 : 2 + disturbedLaterGroups * 1.8;
      const simplicityScore =
        c.rawMoves.length * 0.85 +
        c.cost * 0.5 +
        purityBonus +
        effectiveAffected * 2.5 +
        (isCycle3 || isSwap2 || isPureOrient ? -6 : 0);

      const invGe = c.invGroupEffects?.[stageKey] || null;
      const isSelfInverse = invGe
        ? stageEffectsEqual5(ge, invGe)
        : ge.inPlace.length === 0 && ge.cycles.every((cyc) => cyc.length === 2);

      eligible.push({
        ...c,
        tag,
        isPure,
        isPureStage: isPure,
        disturbedLater,
        disturbedLaterGroups,
        simplicityScore,
        isSelfInverse,
        headline: formatStageHeadline5(ge, meta, false),
        invHeadline: invGe
          ? formatStageHeadline5(invGe, meta, false)
          : formatStageHeadline5(ge, meta, true),
        sideEffectNote:
          disturbedLater > 0
            ? `Also moves ${disturbedLater} later-stage ${disturbedLater === 1 ? 'piece' : 'pieces'}.`
            : null,
        stageEffect: formatGroupEffectSummary5(ge),
      });
    }

    eligible.sort((a, b) => a.simplicityScore - b.simplicityScore || a.cost - b.cost);

    const picked = [];
    const pickedSet = new Set();
    const pick = (cand) => {
      if (!cand || pickedSet.has(cand.exprText)) return false;
      picked.push(cand);
      pickedSet.add(cand.exprText);
      return true;
    };

    // 1. Best primary mover (3-cycle / 2-swap / clean small cycle)
    const primary = eligible.find((c) => c.groupEffects[stageKey].cycles.length > 0);
    pick(primary);

    // 1b. If the primary mover is a 2+2 swap or multi-cycle, surface an explicit 3-cycle above the fold
    if (
      primary &&
      primary.tag !== '3-cycle' &&
      primary.tag !== '2-swap' &&
      meta.movableCount >= 3
    ) {
      const clean3Cycle = eligible.find(
        (c) => c.tag === '3-cycle' && c.rawMoves.length <= 45 && !pickedSet.has(c.exprText),
      );
      pick(clean3Cycle);
    }

    // 2. Orientation generator (corner twist / midge flip / block orient)
    const orientAlg = eligible.find(
      (c) => c.groupEffects[stageKey].cycles.length === 0 && c.groupEffects[stageKey].inPlace.length > 0,
    );
    pick(orientAlg);

    // 3. Odd-parity generator (if any odd-parity alg exists for this stage — e.g. 1m 2R for Cage wings!)
    if (stageKey !== 'xcenters' && stageKey !== 'tcenters') {
      const hasOddAlready = picked.some((c) => c.oddByGroup[stageKey]);
      if (!hasOddAlready) {
        const isSameDedgeWingFlip5 = (c) => {
          if (stageKey !== 'wings' || c.tag !== '2-swap') return false;
          const cyc = c.groupEffects[stageKey]?.cycles?.[0];
          return cyc && cyc.length === 2 && cyc[0].slice(0, 2) === cyc[1].slice(0, 2);
        };
        const oddScore5 = (c) =>
          c.groupEffects[stageKey].affectedCount * 12 +
          c.cost * 0.5 +
          c.rawMoves.length * 0.85 +
          c.disturbedLaterGroups * 3 -
          (c.rawMoves.length <= 4 ? 35 : 0) -
          (isSameDedgeWingFlip5(c) ? 10 : 0);
        const oddAlg = eligible
          .filter((c) => c.oddByGroup[stageKey])
          .sort((a, b) => oddScore5(a) - oddScore5(b) || a.rawMoves.length - b.rawMoves.length)[0];
        if (oddAlg) {
          const aff = oddAlg.groupEffects[stageKey].affectedCount;
          const reorderTip =
            sIdx > 0 && (oddAlg.rawMoves.length >= 24 || (aff >= 4 && oddAlg.rawMoves.length >= 15))
              ? ' Tip: moving this stage earlier with ↑ may yield a shorter parity fix.'
              : '';
          pick(
            reorderTip
              ? {
                  ...oddAlg,
                  isParityFix: true,
                  parityNote:
                    (aff <= 2
                      ? 'Fixes odd parity (3-cycles alone stay even).'
                      : 'Fixes odd parity (3-cycles alone stay even; use before placing pieces or clean up with 3-cycles).') +
                    reorderTip,
                }
              : oddAlg,
          );
        }
      }
    }

    // 4. Bridging generator if multiple easy-setup classes exist
    const easyMap = meta.easyClassByName || {};
    const totalEasyClasses = new Set(Object.values(easyMap)).size;
    if (totalEasyClasses > 1 && picked.length > 0) {
      const coveredClasses = new Set();
      const recordCov = (alg) => {
        const ge = alg.groupEffects[stageKey];
        for (const cyc of ge.cycles) for (const n of cyc) coveredClasses.add(easyMap[n] ?? n);
        for (const n of ge.inPlace) coveredClasses.add(easyMap[n] ?? n);
      };
      for (const p of picked) recordCov(p);

      const bridging = eligible.find((c) => {
        if (pickedSet.has(c.exprText)) return false;
        const ge = c.groupEffects[stageKey];
        for (const cyc of ge.cycles) {
          for (const n of cyc) if (!coveredClasses.has(easyMap[n] ?? n)) return true;
        }
        for (const n of ge.inPlace) {
          if (!coveredClasses.has(easyMap[n] ?? n)) return true;
        }
        return false;
      });
      if (bridging) pick(bridging);
    }

    // 5. Fallback if no stage-preserving algorithm exists: check via exact 120-pt BSGS
    //    whether stabilizing earlier stages automatically solves this stage visually!
    let isCoupled = false;
    let solvedAutomatically = false;
    if (picked.length === 0) {
      const anyTouches = candidates.some(
        (c) => c.groupEffects[stageKey] && c.groupEffects[stageKey].affectedCount > 0,
      );
      if (anyTouches) {
        if (
          needAutoSolved &&
          earlierKeys.size > 0 &&
          expander &&
          indistCenterGens &&
          guideData.decomp
        ) {
          const cacheKey = evalContext
            ? `${Array.from(earlierKeys).sort().join('\0')}\x01${stageKey}`
            : null;
          if (evalContext && evalContext.autoSolvedCache.has(cacheKey)) {
            solvedAutomatically = evalContext.autoSolvedCache.get(cacheKey);
          } else {
            const baseOrder = [];
            const seenPts = new Uint8Array(N_BSGS_5);
            for (const ek of earlierKeys) {
              const pts = stagePtsMap.get(ek) || [];
              for (let i = 0; i < pts.length; i++) {
                if (!seenPts[pts[i]]) {
                  seenPts[pts[i]] = 1;
                  baseOrder.push(pts[i]);
                }
              }
            }
            const earlierEnd = baseOrder.length;
            const curPts = stagePtsMap.get(stageKey) || [];
            for (let i = 0; i < curPts.length; i++) {
              if (!seenPts[curPts[i]]) {
                seenPts[curPts[i]] = 1;
                baseOrder.push(curPts[i]);
              }
            }
            const stageEnd = baseOrder.length;
            if (stageEnd > earlierEnd) {
              for (let pt = 0; pt < N_BSGS_5; pt++) {
                if (!seenPts[pt]) baseOrder.push(pt);
              }
              const bsgsG = createStageBSGS(N_BSGS_5, baseOrder);
              bsgsG.addGenerators(indistCenterGens);
              let allGens = evalContext?.allGens || null;
              if (!allGens) {
                allGens = [];
                for (let i = 0; i < candidates.length; i++) {
                  const exp = expander(candidates[i].perm120);
                  for (let j = 0; j < exp.length; j++) allGens.push(exp[j]);
                }
                if (evalContext) evalContext.allGens = allGens;
              }
              bsgsG.addGenerators(allGens);
              const kStage = indistOrderByStage[stageKey] || 1n;
              if (bsgsG.orderFrom(earlierEnd) === bsgsG.orderFrom(stageEnd) * kStage) {
                solvedAutomatically = true;
              }
            }
            if (evalContext) evalContext.autoSolvedCache.set(cacheKey, solvedAutomatically);
          }
        }

        if (!solvedAutomatically) {
          isCoupled = true;
          const fallback = candidates
            .filter((c) => c.groupEffects[stageKey] && c.groupEffects[stageKey].affectedCount > 0)
            .sort((a, b) => a.cost - b.cost)[0];
          if (fallback) {
            const fbGe = fallback.groupEffects[stageKey];
            const fbInvGe = fallback.invGroupEffects?.[stageKey] || null;
            picked.push({
              ...fallback,
              tag: 'coupled',
              isPure: false,
              isPureStage: false,
              disturbedLater: 0,
              headline: formatStageHeadline5(fbGe, meta, false),
              invHeadline: fbInvGe
                ? formatStageHeadline5(fbInvGe, meta, false)
                : formatStageHeadline5(fbGe, meta, true),
              sideEffectNote: 'Disturbs earlier stages — try reordering this stage earlier with ↑.',
              isSelfInverse: false,
              stageEffect: formatGroupEffectSummary5(fbGe),
            });
          }
        }
      }
    }

    const noteParts = [];
    if (solvedAutomatically) {
      noteParts.push('Solved automatically once earlier stages are solved.');
    } else if (isCoupled) {
      noteParts.push('No sequence moves these pieces without disturbing earlier stages — use ↑ to move this stage earlier.');
    } else if ((stageKey === 'xcenters' || stageKey === 'tcenters') && sIdx > 0) {
      noteParts.push('Same-color center swaps are treated as solved (standard 5×5×5 color equivalence).');
    }
    if (meta.stuckNames && meta.stuckNames.length > 0) {
      noteParts.push(`Fixed in place: ${meta.stuckNames.join(', ')}.`);
    }

    let poolUncoveredCount = 0;
    if (meta.movableCount >= 2 && !isCoupled && !solvedAutomatically) {
      const easyMap = meta.easyClassByName || {};
      const poolCovered = new Set();
      for (let i = 0; i < eligible.length; i++) {
        const ge = eligible[i].groupEffects[stageKey];
        if (!ge) continue;
        for (const cyc of ge.cycles) {
          for (const n of cyc) poolCovered.add(easyMap[n] ?? n);
        }
        for (const n of ge.inPlace) poolCovered.add(easyMap[n] ?? n);
      }
      const stuck = new Set(meta.stuckNames);
      for (const name of Object.keys(easyMap)) {
        if (!stuck.has(name) && !poolCovered.has(easyMap[name])) poolUncoveredCount++;
      }
    }

    stages.push({
      stageKey,
      title: meta.groupLabel,
      label: meta.groupLabel,
      kind: meta.kind,
      movableCount: meta.movableCount,
      totalCount: meta.totalCount,
      stuckNames: meta.stuckNames,
      note: noteParts.length > 0 ? noteParts.join(' ') : null,
      isCoupled,
      solvedAutomatically,
      poolUncoveredCount,
      algorithms: picked,
      eligiblePool: eligible,
      bsgsMissing: 0,
    });

    earlierKeys.add(stageKey);
  }

  // Exact 120-point BSGS verification + greedy maximum-new-orbit augmentation!
  if (!skipGroupClosure && expander && indistCenterGens) {
    const suffixBSGS = createStageBSGS(N_BSGS_5);
    suffixBSGS.addGenerators(indistCenterGens);

    for (let sIdx = stages.length - 1; sIdx >= 0; sIdx--) {
      const stage = stages[sIdx];
      if (stage.solvedAutomatically) continue;
      const addedKeys = new Set(stage.algorithms.map((a) => a.exprText));

      for (let i = 0; i < stage.algorithms.length; i++) {
        const alg = stage.algorithms[i];
        if (alg.tag === 'coupled') continue;
        suffixBSGS.addGenerators(expander(alg.perm120));
      }

      const meta = stageMeta[stage.stageKey];
      const easyMap = meta?.easyClassByName || {};
      const coveredClasses = new Set();
      const recordAlgClasses = (alg) => {
        const ge = alg.groupEffects?.[stage.stageKey];
        if (!ge) return;
        for (let ci = 0; ci < ge.cycles.length; ci++) {
          const cyc = ge.cycles[ci];
          for (let j = 0; j < cyc.length; j++) coveredClasses.add(easyMap[cyc[j]] ?? cyc[j]);
        }
        for (let j = 0; j < ge.inPlace.length; j++) {
          coveredClasses.add(easyMap[ge.inPlace[j]] ?? ge.inPlace[j]);
        }
      };
      for (let i = 0; i < stage.algorithms.length; i++) recordAlgClasses(stage.algorithms[i]);

      const countNewClasses = (cand) => {
        const ge = cand.groupEffects?.[stage.stageKey];
        if (!ge) return 0;
        const fresh = new Set();
        for (let ci = 0; ci < ge.cycles.length; ci++) {
          const cyc = ge.cycles[ci];
          for (let j = 0; j < cyc.length; j++) {
            const cls = easyMap[cyc[j]] ?? cyc[j];
            if (!coveredClasses.has(cls)) fresh.add(cls);
          }
        }
        for (let j = 0; j < ge.inPlace.length; j++) {
          const cls = easyMap[ge.inPlace[j]] ?? ge.inPlace[j];
          if (!coveredClasses.has(cls)) fresh.add(cls);
        }
        return fresh.size;
      };

      const maxBsgsAdd = 10;
      let added = 0;
      while (added < maxBsgsAdd) {
        let bestCand = null;
        let bestScore = Infinity;
        for (let i = 0; i < stage.eligiblePool.length; i++) {
          const cand = stage.eligiblePool[i];
          if (addedKeys.has(cand.exprText)) continue;
          if (suffixBSGS.contains(cand.perm120)) continue;
          const fresh = countNewClasses(cand);
          const score = (cand.rawMoves.length * 0.6 + cand.cost * 0.6) / (1 + fresh * 1.5);
          if (score < bestScore) {
            bestScore = score;
            bestCand = cand;
          }
        }
        if (!bestCand) break;
        stage.algorithms.push(bestCand);
        addedKeys.add(bestCand.exprText);
        suffixBSGS.addGenerators(expander(bestCand.perm120));
        recordAlgClasses(bestCand);
        added++;
      }

      let missing = 0;
      for (let i = 0; i < stage.eligiblePool.length; i++) {
        if (!suffixBSGS.contains(stage.eligiblePool[i].perm120)) missing++;
      }
      stage.bsgsMissing = missing;
    }

    if (guideData.fullGroupOrder && guideData.fullGroupOrder > 0n) {
      const curOrder = suffixBSGS.orderFrom(0);
      const trueGroupIndex =
        curOrder > 0n && guideData.fullGroupOrder % curOrder === 0n
          ? guideData.fullGroupOrder / curOrder
          : 0n;
      for (let i = 0; i < stages.length; i++) {
        stages[i].trueGroupIndex = trueGroupIndex;
      }
    }
  }

  // Attach human-friendly per-stage setup moves & commutator variation tips
  if (!skipGroupClosure) {
    const SLICE_COMM_RE_5 = /\[(?:(?:2[UDFBRL]|[MES])[2']?,\s*[^,\]]+|[^,\]]+,\s*(?:2[UDFBRL]|[MES])[2']?)\]/;
    const formatSetupSummary = (cycles) => {
      if (!cycles || cycles.length === 0) return { short: '', full: '' };
      const fmtCyc = (c) => (c.length === 2 ? c.join('↔') : c.join('→'));
      const full = cycles.map((c) => `(${fmtCyc(c)})`).join(' ');
      const ordered = cycles.slice().sort((a, b) => b.length - a.length);
      const shown = [];
      let totalNames = 0;
      for (let i = 0; i < ordered.length; i++) {
        if (shown.length >= 2 && (shown.length >= 3 || totalNames + ordered[i].length > 10)) break;
        shown.push(ordered[i]);
        totalNames += ordered[i].length;
      }
      const short =
        (shown.length === 1 ? fmtCyc(shown[0]) : shown.map((c) => `(${fmtCyc(c)})`).join(' ')) +
        (ordered.length > shown.length ? ' …' : '');
      return { short, full };
    };
    const nonIdSyms = (guideData.autSymIds || [])
      .filter((id) => id !== 0)
      .map((id) => CUBE_SYMMETRIES_5[id])
      .filter(Boolean);
    const cubeBig = guideData.cubeHex ? BigInt(guideData.cubeHex) : null;
    const seenEarlier = new Set();
    for (let sIdx = 0; sIdx < stages.length; sIdx++) {
      const stage = stages[sIdx];
      const sk = stage.stageKey;
      const meta = stageMeta[sk];
      const setupMoves = [];
      const setupMoveDetails = [];
      let commutatorTip = null;
      if (!stage.solvedAutomatically && !stage.isCoupled && stage.movableCount >= 3 && stage.algorithms.length > 0) {
        const isCenterStage = sk === 'xcenters' || sk === 'tcenters' || meta?.isMonoCenter;
        const earlierCenters = [];
        if (!isCenterStage) {
          for (const ek of seenEarlier) {
            if (ek === 'xcenters' || ek === 'tcenters' || stageMeta[ek]?.isMonoCenter) {
              earlierCenters.push(ek);
            }
          }
        }
        const symNameMaps =
          nonIdSyms.length > 0 && meta?.pieceCubieKeysByName
            ? nonIdSyms.map((sym) => ({ sym, map: buildPieceNameSymMap5(meta.pieceCubieKeysByName, sym) }))
            : [];
        const safeSetup = (c) => {
          if (!c.groupEffects[sk]?.affectedCount) return false;
          for (let i = 0; i < earlierCenters.length; i++) {
            if (c.groupEffects[earlierCenters[i]]?.affectedCount) return false;
          }
          return true;
        };
        const namesOf = (ge) => {
          const out = [];
          if (!ge) return out;
          for (const cyc of ge.cycles) for (const n of cyc) out.push(n);
          for (const n of ge.inPlace) out.push(n);
          return out;
        };
        // Seed `reached` from the #1 primary clean mover so setups always show how to
        // transport every other movable piece into the primary workhorse alg!
        const cleanMovers = stage.algorithms.filter(
          (a) => a.tag === '3-cycle' || a.tag === '2-swap' || a.tag === '2+2 swap',
        );
        const primarySeed = cleanMovers[0] || stage.algorithms[0];
        const reached = new Set();
        for (const n of namesOf(primarySeed.groupEffects[sk])) {
          reached.add(n);
        }

        // Tier 1: ALL distinct 1-move shape-preserving setups directly from easySetupMoves
        // PLUS shape-preserving M/E/S middle slices (valid conjugate setups [M : alg]!)
        const used1Base = new Set();
        const oneMoveCycles = [];
        const easyList = (guideData.easySetupMoves || []).slice();
        if (cubeBig !== null) {
          for (let mi = 0; mi < MIDDLE_SLICES_5.length; mi++) {
            const ms = MIDDLE_SLICES_5[mi];
            if ((cubeBig & EXTENDED_BLOCKERS_5[ms]) !== 0n) continue;
            if (doTurn5(cubeBig, ms) === cubeBig) easyList.push(ms);
            else if (doTurn5(cubeBig, `${ms}2`) === cubeBig) easyList.push(`${ms}2`);
          }
        }
        const easySet = new Set(easyList);
        for (let i = 0; i < easyList.length; i++) {
          const mv = easyList[i];
          const base = mv.replace(/[2']$/, '');
          if (used1Base.has(base)) continue;
          const disp = easySet.has(base) ? base : mv;
          used1Base.add(base);
          if (!guideData.decomp || !COMPACT_MOVES_5[disp]) continue;
          const pa1 = analyzeCompactPieceState5(COMPACT_MOVES_5[disp], guideData.decomp);
          const g1 = pa1.byGroup.get(sk);
          if (!g1 || g1.affectedCount === 0) continue;
          let touchesEarlierCenter = false;
          for (let ci = 0; ci < earlierCenters.length; ci++) {
            if (pa1.byGroup.get(earlierCenters[ci])?.affectedCount) {
              touchesEarlierCenter = true;
              break;
            }
          }
          if (touchesEarlierCenter) continue;
          const cycs = g1.cycles.map((ch) => ch.map((p) => p.name));
          if (setupMoves.length < 4) {
            setupMoves.push(disp);
            const sum = formatSetupSummary(cycs);
            setupMoveDetails.push({ move: disp, effect: sum.short, fullEffect: sum.full, isMulti: false });
          }
          oneMoveCycles.push(cycs);
        }
        const propagateEasy = () => {
          let changed = true;
          while (changed) {
            changed = false;
            for (const cycs of oneMoveCycles) {
              for (const cyc of cycs) {
                if (cyc.some((n) => reached.has(n))) {
                  for (const n of cyc) {
                    if (!reached.has(n)) {
                      reached.add(n);
                      changed = true;
                    }
                  }
                }
              }
            }
          }
        };
        propagateEasy();

        // Tier 2: shortest 2..5 move bridging setups (expanded under Aut(cube) so symmetry
        // images cover pieces missed by symmetry-deduplicated candidates!)
        const rawShort = candidates
          .filter((c) => c.rawMoves.length >= 2 && c.rawMoves.length <= 5 && safeSetup(c))
          .sort((a, b) => a.rawMoves.length - b.rawMoves.length || a.cost - b.cost);
        const expandedPool = [];
        const seenPoolMove = new Set();
        const pushPoolItem = (moveStr, len, cost, cycles) => {
          if (seenPoolMove.has(moveStr)) return;
          seenPoolMove.add(moveStr);
          expandedPool.push({ moveStr, len, cost, cycles });
        };
        for (let i = 0; i < rawShort.length; i++) {
          const c = rawShort[i];
          const cycs = c.groupEffects[sk].cycles;
          pushPoolItem(c.rawMoves.join(' '), c.rawMoves.length, c.cost, cycs);
          for (let si = 0; si < symNameMaps.length; si++) {
            const { sym, map } = symNameMaps[si];
            const symMoves = applySymmetryToSequence5(c.rawMoves, sym);
            const symCycs = cycs.map((cyc) => cyc.map((n) => map[n] || n));
            pushPoolItem(symMoves.join(' '), symMoves.length, c.cost + 0.01, symCycs);
          }
        }
        const usedSetupStr = new Set(setupMoves);
        while (reached.size < stage.movableCount && setupMoves.length < 6) {
          let best = null;
          let bestScore = -Infinity;
          for (let i = 0; i < expandedPool.length; i++) {
            const item = expandedPool[i];
            if (usedSetupStr.has(item.moveStr)) continue;
            let hitsReached = false;
            let newCount = 0;
            let hasOrder3Plus = false;
            for (const cyc of item.cycles) {
              if (cyc.length >= 3) hasOrder3Plus = true;
              let cycHasReached = false;
              let cycNew = 0;
              for (const n of cyc) {
                if (reached.has(n)) cycHasReached = true;
                else cycNew++;
              }
              if (cycHasReached && cycNew > 0) {
                hitsReached = true;
                newCount += cycNew;
              }
            }
            if (newCount === 0) continue;
            const sc =
              (hitsReached ? 1000 : 0) -
              item.len * 30 +
              Math.min(newCount, 6) * 3 +
              (hasOrder3Plus ? 8 : 0);
            if (sc > bestScore) {
              bestScore = sc;
              best = item;
            }
          }
          if (!best) break;
          usedSetupStr.add(best.moveStr);
          setupMoves.push(best.moveStr);
          const sum = formatSetupSummary(best.cycles);
          setupMoveDetails.push({ move: best.moveStr, effect: sum.short, fullEffect: sum.full, isMulti: true });
          for (const cyc of best.cycles) for (const n of cyc) reached.add(n);
          propagateEasy();
        }

        const tipParts = [];
        if (stage.algorithms.some((a) => a.tag !== 'coupled' && SLICE_COMM_RE_5.test(a.exprText))) {
          tipParts.push(
            'On [A, B] slice commutators, changing the single-slice turn (e.g. 2U ↔ 2U\' ↔ 2U2 or E ↔ E\' ↔ E2) cycles other pieces in the same slice ring.',
          );
        }
        if (isCenterStage && stage.algorithms.some((a) => a.tag === '2+2 swap')) {
          tipParts.push('On a 2+2 center swap, matching colors on one pair gives a fast 2-swap.');
        }
        if (tipParts.length > 0) commutatorTip = tipParts.join(' ');
      }
      stage.setupMoves = setupMoves;
      stage.setupMoveDetails = setupMoveDetails;
      stage.commutatorTip = commutatorTip;
      seenEarlier.add(sk);
    }
  }

  return stages.map(({ eligiblePool, ...rest }) => {
    if (rest.solvedAutomatically) {
      return { ...rest, extraAlgorithms: [] };
    }
    return {
      ...rest,
      extraAlgorithms: eligiblePool
        .filter((c) => !rest.algorithms.some((a) => a.exprText === c.exprText))
        .slice(0, 8),
    };
  });
}

// --- Stage Order Optimization (Cage-Aware Hill Climber) ---

function generatePermutations(arr) {
  if (arr.length <= 1) return [arr.slice()];
  const result = [];
  for (let i = 0; i < arr.length; i++) {
    const rest = generatePermutations([...arr.slice(0, i), ...arr.slice(i + 1)]);
    for (let j = 0; j < rest.length; j++) result.push([arr[i], ...rest[j]]);
  }
  return result;
}

function countInversions(order, naturalIndex) {
  let inv = 0;
  for (let i = 0; i < order.length; i++) {
    for (let j = i + 1; j < order.length; j++) {
      if (naturalIndex.get(order[i]) > naturalIndex.get(order[j])) inv++;
    }
  }
  return inv;
}

function chooseBestStageOrder5(naturalOrder, guideData) {
  if (naturalOrder.length <= 1) {
    return { bestOrder: naturalOrder, rankedOrders: [naturalOrder] };
  }
  const naturalIndex = new Map(naturalOrder.map((k, i) => [k, i]));
  const { stageMeta, candidates } = guideData;

  const globalHasOdd = {};
  for (let i = 0; i < naturalOrder.length; i++) {
    const gk = naturalOrder[i];
    if (gk === 'xcenters' || gk === 'tcenters') continue;
    globalHasOdd[gk] = candidates.some((c) => c.oddByGroup[gk]);
  }

  const evalContext = { autoSolvedCache: new Map() };
  const scoreCache = new Map();
  let evalCount = 0;

  const evalOrder = (ord) => {
    const key = ord.join('\0');
    const cached = scoreCache.get(key);
    if (cached) return cached;
    evalCount++;
    const stages = curateStages5(guideData, ord, { skipGroupClosure: true, evalContext });
    let coupled = 0;
    let bigCoupled = 0;
    let missingOddParity = 0;
    let uncoveredMovable = 0;
    let totalRaw = 0;
    let maxRaw = 0;
    let totalAlgs = 0;

    for (let i = 0; i < stages.length; i++) {
      const s = stages[i];
      if (s.isCoupled) {
        coupled++;
        if (s.movableCount >= 3) bigCoupled++;
      } else {
        if (globalHasOdd[s.stageKey] && !s.algorithms.some((a) => a.oddByGroup[s.stageKey])) {
          missingOddParity++;
        }
        uncoveredMovable += s.poolUncoveredCount || 0;
      }
      for (let ai = 0; ai < s.algorithms.length; ai++) {
        const len = s.algorithms[ai].rawMoves.length;
        totalAlgs++;
        totalRaw += len;
        if (len > maxRaw) maxRaw = len;
      }
    }

    const sc = {
      coupled,
      bigCoupled,
      missingOddParity,
      uncoveredMovable,
      compactScore: totalRaw + maxRaw * 1.5 + totalAlgs * 4,
      inversions: countInversions(ord, naturalIndex),
    };
    scoreCache.set(key, sc);
    return sc;
  };

  const compareScore = (a, b) =>
    a.coupled - b.coupled ||
    a.bigCoupled - b.bigCoupled ||
    a.missingOddParity - b.missingOddParity ||
    a.uncoveredMovable - b.uncoveredMovable ||
    a.compactScore - b.compactScore ||
    a.inversions - b.inversions;

  if (naturalOrder.length <= 4) {
    const perms = generatePermutations(naturalOrder);
    const scored = perms.map((ord) => ({ ord, sc: evalOrder(ord) }));
    scored.sort((a, b) => compareScore(a.sc, b.sc));
    return { bestOrder: scored[0].ord, rankedOrders: scored.map((x) => x.ord) };
  }

  const compareDefects = (a, b) =>
    a.coupled - b.coupled ||
    a.bigCoupled - b.bigCoupled ||
    a.missingOddParity - b.missingOddParity ||
    a.uncoveredMovable - b.uncoveredMovable;

  const hasDefect = (sc) =>
    sc.coupled > 0 || sc.bigCoupled > 0 || sc.missingOddParity > 0 || sc.uncoveredMovable > 0;

  // First try adjacent-swap hill climbing from naturalOrder; if it already achieves
  // zero coupling/parity/coverage defects, keep that pedagogical Cage/block order.
  let globalBest = naturalOrder.slice();
  let globalBestSc = evalOrder(globalBest);
  {
    let improved = true;
    while (improved) {
      improved = false;
      for (let i = 0; i < globalBest.length - 1; i++) {
        const trial = globalBest.slice();
        const tmp = trial[i];
        trial[i] = trial[i + 1];
        trial[i + 1] = tmp;
        const sc = evalOrder(trial);
        if (compareScore(sc, globalBestSc) < 0) {
          globalBest = trial;
          globalBestSc = sc;
          improved = true;
        }
      }
    }
  }
  if (!hasDefect(globalBestSc)) {
    return { bestOrder: globalBest, rankedOrders: [globalBest] };
  }

  // Multi-start relocation hill climbing to dodge plateaus on >4 stages when defects remain
  const isCenterLike = (k) => k === 'xcenters' || k === 'tcenters' || Boolean(stageMeta[k]?.isMonoCenter);
  const touchCount = new Map(
    naturalOrder.map((k) => [
      k,
      candidates.filter((c) => c.groupEffects[k] && c.groupEffects[k].affectedCount > 0).length,
    ]),
  );
  const starts = [];
  const seenStarts = new Set();
  const addStart = (ord) => {
    const k = ord.join('\0');
    if (!seenStarts.has(k)) {
      seenStarts.add(k);
      starts.push(ord);
    }
  };
  addStart(globalBest.slice());
  addStart([
    ...naturalOrder.filter(isCenterLike),
    ...naturalOrder.filter((k) => !isCenterLike(k)),
  ]);
  addStart(naturalOrder.slice().reverse());
  addStart(
    naturalOrder
      .slice()
      .sort((a, b) => touchCount.get(a) - touchCount.get(b) || naturalIndex.get(a) - naturalIndex.get(b)),
  );
  for (const seedInit of [0x9e3779b9, 0x85ebca6b, 0xc2b2ae35]) {
    const arr = naturalOrder.slice();
    let seed = seedInit >>> 0;
    for (let i = arr.length - 1; i > 0; i--) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const j = seed % (i + 1);
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    addStart(arr);
  }

  const MAX_EVALS = 1500;
  for (let sIdx = 0; sIdx < starts.length; sIdx++) {
    if (sIdx > 0 && evalCount >= MAX_EVALS) break;
    let best = starts[sIdx].slice();
    let bestSc = evalOrder(best);
    let improved = true;
    let passes = 0;
    while (improved && passes < 12 && evalCount < MAX_EVALS) {
      improved = false;
      passes++;
      for (let i = 0; i < best.length && evalCount < MAX_EVALS; i++) {
        for (let j = 0; j < best.length && evalCount < MAX_EVALS; j++) {
          if (i === j) continue;
          const trial = best.slice();
          const [moved] = trial.splice(i, 1);
          trial.splice(j, 0, moved);
          const sc = evalOrder(trial);
          if (compareScore(sc, bestSc) < 0) {
            best = trial;
            bestSc = sc;
            improved = true;
            break;
          }
        }
      }
    }
    if (compareDefects(bestSc, globalBestSc) < 0) {
      globalBest = best;
      globalBestSc = bestSc;
    }
  }
  return { bestOrder: globalBest, rankedOrders: [globalBest] };
}

// --- Main Entry Point: buildGuideData5 ---

/**
 * Synthesize structured solving guide data for any bandaged 5x5x5 cube.
 */
export function buildGuideData5(inputCube, options = {}) {
  const { depth = 'deep', onProgress = null } = options;
  const isDeep = depth !== 'fast';
  const cube = closeImpliedBonds5(inputCube);
  const decomp = decomposeBandagedPieces5(cube);

  if (getUnblockedCuts5(cube).length === 0) {
    return {
      status: 'locked',
      cubeHex: formatCubeHex5(cube),
      decomp,
      defaultStageOrder: [],
      candidates: [],
      baseLoopCount: 0,
      reason: 'All 12 cuts are blocked — no turns are possible on this 5×5×5 cube.',
    };
  }

  const budget = isDeep
    ? {
        bfsShapes: 1200,
        bfsDepth: 6,
        walkTrials: 70,
        walkLen: 10,
        basePoolLimit: 96,
        commTop: 60,
        prodTop: 46,
        lvl2A: 42,
        lvl2B: 22,
        conjCores: 18,
        conjSetups: 14,
      }
    : {
        bfsShapes: 360,
        bfsDepth: 5,
        walkTrials: 32,
        walkLen: 8,
        basePoolLimit: 56,
        commTop: 36,
        prodTop: 28,
        lvl2A: 24,
        lvl2B: 14,
        conjCores: 12,
        conjSetups: 10,
      };

  const auts = getShapeAutomorphisms5(cube);
  const freeCenterFlags = decomp.freeCenterFlags;

  if (onProgress) onProgress({ phase: 'harvest', detail: 'Harvesting 5×5×5 base loops…' });

  // 1. Harvest short shape-preserving base loops
  const harvested = [];
  const harvestedKeys = new Set();
  const totalPieceGroups5 = new Set(decomp.pieces.map((p) => p.groupKey)).size;
  const touchedGroups5 = new Set();

  const tryHarvest = (moves, onlyNewGroup = false) => {
    const simp = simplifySequence5(moves);
    if (simp.length === 0) return false;
    if (!isLegalShapePreserving5(cube, simp)) return false;
    const state = getCompactStateAfterMoves5(simp);
    if (isVisuallyIdentityCompact5(state, freeCenterFlags)) return false;
    const visKey = serializeVisibleCompact5(state, freeCenterFlags);
    if (harvestedKeys.has(visKey)) return false;
    const pa = analyzeCompactPieceState5(state, decomp);
    let hasNewGroup = false;
    for (const [gk, ge] of pa.byGroup.entries()) {
      if (ge.affectedCount > 0 && !touchedGroups5.has(gk)) {
        hasNewGroup = true;
      }
    }
    if (onlyNewGroup && !hasNewGroup) return false;
    harvestedKeys.add(visKey);
    for (const [gk, ge] of pa.byGroup.entries()) {
      if (ge.affectedCount > 0) touchedGroups5.add(gk);
    }
    harvested.push({
      expr: makeRawExpr5(simp),
      state,
      visKey,
    });
    return true;
  };

  // 1a. Seed 1-move shape-preserving cuts, inner single slices (2R..2B), and middle slices (M/E/S)
  const free1Moves = [];
  for (let i = 0; i < ALL_BASE_MOVES_5.length; i++) {
    const base = ALL_BASE_MOVES_5[i];
    if ((cube & EXTENDED_BLOCKERS_5[base]) !== 0n) continue;
    if (doTurn5(cube, base) === cube) {
      tryHarvest([base]);
      tryHarvest([`${base}2`]);
      tryHarvest([`${base}'`]);
      free1Moves.push(base, `${base}2`, `${base}'`);
    } else if (doTurn5(cube, `${base}2`) === cube) {
      tryHarvest([`${base}2`]);
      free1Moves.push(`${base}2`);
    }
  }

  // 1b. Seed 3-move conjugates [A : B] (crucial for [2R, U' 2L' U], [2R, U' M' U], [R U R', D]!)
  const conjOuterPool = [];
  const conjCorePool = [];
  for (let i = 0; i < ALL_BASE_MOVES_5.length; i++) {
    const base = ALL_BASE_MOVES_5[i];
    if ((cube & EXTENDED_BLOCKERS_5[base]) !== 0n) continue;
    if (doTurn5(cube, base) === cube) {
      if (base.length === 1 && OUTER_FACES_5.includes(base)) {
        conjOuterPool.push(base, `${base}'`, `${base}2`);
      }
      conjCorePool.push(base, `${base}'`, `${base}2`);
    }
  }
  if (conjOuterPool.length === 0) {
    // All 6 outer faces blocked (e.g., all 6 centers core-locked): use free inner slices as conjugate setups
    for (let i = 0; i < INNER_SLICES_5.length; i++) {
      const base = INNER_SLICES_5[i];
      if ((cube & EXTENDED_BLOCKERS_5[base]) === 0n && doTurn5(cube, base) === cube) {
        conjOuterPool.push(base, `${base}'`, `${base}2`);
      }
    }
  }
  // Cap conjugate seeding to keep fast mode snappy on unbandaged 5x5x5
  const maxOuter = isDeep ? 18 : 12;
  const maxCore = isDeep ? 36 : 24;
  for (let oi = 0; oi < Math.min(conjOuterPool.length, maxOuter); oi++) {
    const s = conjOuterPool[oi];
    const sInv = oppositeTurn5(s);
    const sFace = s[0] === '2' ? s[1] : s[0];
    for (let ci = 0; ci < Math.min(conjCorePool.length, maxCore); ci++) {
      const c = conjCorePool[ci];
      const cFace = c[0] === '2' ? c[1] : c[0];
      if (sFace === cFace) continue;
      tryHarvest([s, c, sInv]);
    }
  }

  // 1c. Anytime time-budgeted shapespace BFS on the 12 physical cuts
  const visitedShapes = new Map([[cube, { parent: null, move: null, depth: 0 }]]);
  let frontier = [cube];
  let exploredShapes = 1;
  let fullyExplored = true;

  const reconstruct = (s) => {
    const path = [];
    let cur = s;
    while (true) {
      const info = visitedShapes.get(cur);
      if (!info || !info.move) break;
      path.push(info.move);
      cur = info.parent;
    }
    path.reverse();
    return path;
  };

  let extStartDepth = budget.bfsDepth;
  const extFrontier = [];
  for (let d = 0; d < budget.bfsDepth && frontier.length > 0; d++) {
    const next = [];
    for (let fi = 0; fi < frontier.length; fi++) {
      const s = frontier[fi];
      const info = visitedShapes.get(s);
      const forbidden = info.move ? CANONICAL_FORBIDDEN_AFTER_5[info.move.replace(/[2']$/, '')] : null;
      const pathSoFar = d === 0 ? [] : null;
      let parentCapped = false;

      // Unlock hidden inner slices (2R..2B) that become free after a short setup!
      if (d > 0 && d <= 3) {
        let pathCache = null;
        for (let si = 0; si < INNER_SLICES_5.length; si++) {
          const sl = INNER_SLICES_5[si];
          if ((cube & EXTENDED_BLOCKERS_5[sl]) === 0n) continue; // already free at root
          if ((s & EXTENDED_BLOCKERS_5[sl]) !== 0n) continue;
          if (doTurn5(s, sl) === s) {
            if (!pathCache) pathCache = reconstruct(s);
            const invP = invertSequence5(pathCache);
            tryHarvest([...pathCache, sl, ...invP]);
            tryHarvest([...pathCache, `${sl}2`, ...invP]);
          } else if (doTurn5(s, `${sl}2`) === s) {
            if (!pathCache) pathCache = reconstruct(s);
            tryHarvest([...pathCache, `${sl}2`, ...invertSequence5(pathCache)]);
          }
        }
      }

      for (let ci = 0; ci < CUTS_5.length; ci++) {
        const cut = CUTS_5[ci];
        if (forbidden && forbidden.has(cut)) continue;
        if ((s & BLOCKERS_5[cut]) !== 0n) continue;

        for (let dir = 1; dir <= 3; dir++) {
          const ns = applyQuarterTurn5(s, cut, dir);
          const mv = formatTurn5(cut, dir);
          if (ns === cube) {
            const loop = pathSoFar ? [...pathSoFar, mv] : [...reconstruct(s), mv];
            tryHarvest(loop);
          } else if (!visitedShapes.has(ns)) {
            if (exploredShapes < budget.bfsShapes) {
              visitedShapes.set(ns, { parent: s, move: mv, depth: d + 1 });
              exploredShapes++;
              next.push(ns);
            } else {
              fullyExplored = false;
              if (!parentCapped) {
                extFrontier.push(s);
                if (d < extStartDepth) extStartDepth = d;
                parentCapped = true;
              }
            }
          } else if ((d < 3 || harvested.length < 32) && harvested.length < budget.basePoolLimit * 2) {
            // Re-converged path creates a valid loop via target inverse!
            const pA = reconstruct(s);
            const pB = reconstruct(ns);
            tryHarvest([...pA, mv, ...invertSequence5(pB)]);
          }
        }
      }
    }
    frontier = next;
  }

  // 1c-ext. High-diameter narrow corridor fallback: if few loops were found within
  // the standard BFS budget (or some piece groups remain untouched at shallow depth),
  // continue expanding frontier to catch deeper unlocking cycles!
  const needGroupUnlock = touchedGroups5.size < totalPieceGroups5;
  if (
    (harvested.length < 12 || needGroupUnlock) &&
    (frontier.length > 0 || extFrontier.length > 0)
  ) {
    if (extFrontier.length > 0) {
      frontier = frontier.length > 0 ? [...extFrontier, ...frontier] : extFrontier;
    }
    const extMaxShapes = harvested.length < 12 ? (isDeep ? 15000 : 4500) : 4500;
    const extMaxDepth = harvested.length < 12 ? (isDeep ? 12 : 8) : 6;
    const extLoopCap = needGroupUnlock ? 240 : 24;
    for (
      let d = extStartDepth;
      d < extMaxDepth &&
      frontier.length > 0 &&
      harvested.length < extLoopCap &&
      (harvested.length < 12 || touchedGroups5.size < totalPieceGroups5);
      d++
    ) {
      const next = [];
      for (
        let fi = 0;
        fi < frontier.length &&
        harvested.length < extLoopCap &&
        (harvested.length < 12 || touchedGroups5.size < totalPieceGroups5);
        fi++
      ) {
        const s = frontier[fi];
        const info = visitedShapes.get(s);
        const forbidden = info.move ? CANONICAL_FORBIDDEN_AFTER_5[info.move.replace(/[2']$/, '')] : null;
        for (let ci = 0; ci < CUTS_5.length; ci++) {
          const cut = CUTS_5[ci];
          if (forbidden && forbidden.has(cut)) continue;
          if ((s & BLOCKERS_5[cut]) !== 0n) continue;
          for (let dir = 1; dir <= 3; dir++) {
            const ns = applyQuarterTurn5(s, cut, dir);
            const mv = formatTurn5(cut, dir);
            if (ns === cube) {
              tryHarvest([...reconstruct(s), mv], harvested.length >= 24);
            } else if (!visitedShapes.has(ns)) {
              if (exploredShapes < extMaxShapes) {
                visitedShapes.set(ns, { parent: s, move: mv, depth: d + 1 });
                exploredShapes++;
                next.push(ns);
              } else {
                fullyExplored = false;
              }
            } else {
              const pA = reconstruct(s);
              const pB = reconstruct(ns);
              tryHarvest([...pA, mv, ...invertSequence5(pB)], harvested.length >= 24);
            }
          }
        }
      }
      frontier = next;
    }
  }
  if (frontier.length > 0) fullyExplored = false;

  // 1d. Randomized out-and-back walks for deeper shapespaces
  let seed = Number((cube ^ (cube >> 64n) ^ (cube >> 128n)) & 0xffffffffn) || 55555;
  const rng = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const walkLoops = randomOutAndBack5(cube, {
    trials: budget.walkTrials,
    maxLen: budget.walkLen,
    rng,
  });
  for (let i = 0; i < walkLoops.length; i++) tryHarvest(walkLoops[i]);

  if (harvested.length === 0) {
    return {
      status: fullyExplored ? 'trivial' : 'no_loops',
      cubeHex: formatCubeHex5(cube),
      decomp,
      defaultStageOrder: [],
      candidates: [],
      baseLoopCount: 0,
      reason: fullyExplored
        ? 'No piece-moving shape-preserving loops exist on this 5×5×5 puzzle.'
        : 'Could not find a shape-preserving loop within the search budget.',
    };
  }

  // 2. Synthesize structured candidates (powers, commutators, products, level-2 comms, conjugates)
  if (onProgress) onProgress({ phase: 'synthesize', detail: 'Synthesizing 5×5×5 commutators & powers…' });

  const candidateMap = new Map();
  const basePool = [];

  // Zero-alloc quick filter: require all 6 fixed centers (44..49) to stay on their
  // home faces (fixed-center frame!) and count moved visible cubies.
  const preservesFixedCenters5 = (state) => {
    const p = state.perm;
    for (let ci = 44; ci < 50; ci++) {
      if (p[ci] !== ci) return false;
    }
    return true;
  };

  const quickCheckState5 = (state, maxTotalAffected) => {
    const p = state.perm;
    const r = state.rot;
    for (let ci = 44; ci < 50; ci++) {
      if (p[ci] !== ci) return -1;
    }
    let moved = 0;
    for (let i = 0; i < CUBIE_COUNT_5; i++) {
      const kc = CUBIE_KIND_CODE_5[i];
      if (kc === 3 && freeCenterFlags[i] !== 2) continue;
      if (freeCenterFlags[i] === 1) {
        if (CENTER_HOME_FACE_5[p[i]] !== CENTER_HOME_FACE_5[i]) moved++;
      } else if (p[i] !== i || r[i] !== 0) {
        moved++;
      }
      if (moved > maxTotalAffected) return -1;
    }
    return moved;
  };

  const registerCandidate = (expr, state, { maxAffected = 24, extractPowers = true } = {}) => {
    const quick = quickCheckState5(state, maxAffected);
    if (quick <= 0) return null;

    const visKey = serializeVisibleCompact5(state, freeCenterFlags);
    const existing = candidateMap.get(visKey);
    if (existing) {
      if (expr.cost < existing.expr.cost) existing.expr = expr;
      return existing;
    }

    const pa = analyzeCompactPieceState5(state, decomp);
    if (pa.isIdentity) return null;

    const cloned = cloneCompact5(state);
    const entry = { expr, state: cloned, visKey, pa };
    candidateMap.set(visKey, entry);

    if (extractPowers && expr.cost <= 22) {
      const { powers } = computeCancelingPowers5(cloned, freeCenterFlags, {
        maxPower: 20,
        onlyReducing: true,
      });
      const scratch = { perm: new Uint8Array(CUBIE_COUNT_5), rot: new Uint8Array(CUBIE_COUNT_5) };
      for (let pi = 0; pi < powers.length; pi++) {
        const k = powers[pi];
        powerCompactInto5(cloned, k, scratch);
        if (quickCheckState5(scratch, 18) > 0) {
          registerCandidate(makePowerExpr5(expr, k), scratch, {
            maxAffected: 18,
            extractPowers: false,
          });
        }
      }
    }
    return entry;
  };

  // Seed harvested base loops: prioritize both shortest loops AND compact low-impact
  // loops (such as unlocked inner-slice conjugates like Bw Lw2 2D Lw2 Bw') so symmetry
  // copies of short wide loops never crowd out deeper stage-separating generators!
  harvested.sort((a, b) => a.expr.cost - b.expr.cost || a.visKey.localeCompare(b.visKey));
  const compactHarvested = [];
  const compactGroups = new Set();
  const missingGroupHarvested = [];
  for (let i = 0; i < harvested.length; i++) {
    const h = harvested[i];
    const entry = registerCandidate(h.expr, h.state, { maxAffected: CUBIE_COUNT_5, extractPowers: true });
    if (entry && entry.pa.totalAffectedPieces <= 20) {
      compactHarvested.push(h);
      for (const [gk, ge] of entry.pa.byGroup.entries()) {
        if (ge.affectedCount > 0) compactGroups.add(gk);
      }
    } else if (entry) {
      h._pa = entry.pa;
    }
  }
  for (let i = 0; i < harvested.length; i++) {
    const h = harvested[i];
    if (!h._pa) continue;
    let unlocksMissing = false;
    for (const [gk, ge] of h._pa.byGroup.entries()) {
      if (ge.affectedCount > 0 && !compactGroups.has(gk)) {
        compactGroups.add(gk);
        unlocksMissing = true;
      }
    }
    if (unlocksMissing) missingGroupHarvested.push(h);
    delete h._pa;
  }
  const basePoolKeys = new Set();
  const pushBase = (h, forcePin = false) => {
    if ((!forcePin && basePool.length >= budget.basePoolLimit) || basePoolKeys.has(h.visKey)) {
      return false;
    }
    basePoolKeys.add(h.visKey);
    basePool.push(h);
    return true;
  };
  for (let i = 0; i < Math.min(compactHarvested.length, 24); i++) pushBase(compactHarvested[i]);
  for (let i = 0; i < missingGroupHarvested.length; i++) pushBase(missingGroupHarvested[i], true);

  // Pass 1b: BSGS generator-spanning pass over ALL harvested loops (modulo Aut(cube) & K_orbit)
  // so extra loops never crowd out algebraically independent generators from basePool!
  {
    const autSymIdsInit = auts.map((s) => s.id);
    const harvestedPerms = new Array(harvested.length);
    const orbParent = new Int32Array(N_BSGS_5);
    for (let i = 0; i < N_BSGS_5; i++) orbParent[i] = i;
    const orbFind = (x) => {
      while (orbParent[x] !== x) {
        orbParent[x] = orbParent[orbParent[x]];
        x = orbParent[x];
      }
      return x;
    };
    const orbUnion = (a, b) => {
      const ra = orbFind(a);
      const rb = orbFind(b);
      if (ra !== rb) orbParent[rb] = ra;
    };
    for (let i = 0; i < harvested.length; i++) {
      if (!preservesFixedCenters5(harvested[i].state)) continue;
      const perm = compactStateToPerm120(harvested[i].state);
      harvestedPerms[i] = perm;
      for (let si = 0; si < autSymIdsInit.length; si++) {
        const map = SYM_PERM120_MAP_5[autSymIdsInit[si]];
        for (let pt = 0; pt < N_BSGS_5; pt++) {
          if (perm[pt] !== pt) orbUnion(map[pt], map[perm[pt]]);
        }
      }
    }
    const initOrbitRoot = new Uint8Array(N_BSGS_5);
    for (let i = 0; i < N_BSGS_5; i++) initOrbitRoot[i] = orbFind(i);
    const initIndist = buildIndistCenterGens120(decomp, initOrbitRoot);
    const spanBSGS = createStageBSGS(N_BSGS_5);
    spanBSGS.addGenerators(initIndist);
    const symExp =
      autSymIdsInit.length > 1 ? buildGeneratorExpander5(autSymIdsInit, []) : null;

    for (let i = 0; i < basePool.length; i++) {
      if (!preservesFixedCenters5(basePool[i].state)) continue;
      const p = compactStateToPerm120(basePool[i].state);
      spanBSGS.addGenerators(symExp ? symExp(p) : [p]);
    }
    for (let i = 0; i < harvested.length; i++) {
      const h = harvested[i];
      if (basePoolKeys.has(h.visKey)) continue;
      const p120 = harvestedPerms[i];
      if (!p120 || spanBSGS.contains(p120)) continue;
      spanBSGS.addGenerators(symExp ? symExp(p120) : [p120]);
      pushBase(h, true);
    }
  }

  for (let i = 0; i < harvested.length; i++) pushBase(harvested[i]);

  // Round 1: Commutators [A, B] on basePool
  const scratchA = { perm: new Uint8Array(CUBIE_COUNT_5), rot: new Uint8Array(CUBIE_COUNT_5) };
  const nComm = Math.min(basePool.length, budget.commTop);
  for (let i = 0; i < nComm; i++) {
    const a = basePool[i];
    for (let j = i + 1; j < nComm; j++) {
      const b = basePool[j];
      commutatorCompactInto5(a.state, b.state, scratchA);
      const q = quickCheckState5(scratchA, 32);
      if (q > 0) {
        registerCandidate(makeCommExpr5(a.expr, b.expr), scratchA, {
          maxAffected: 32,
          extractPowers: q <= 24,
        });
      }
    }
  }

  // Round 1b: Intermediate-shape commutators [shortLoop, freeTurn] where `freeTurn`
  // temporarily parks a bandaged block off `shortLoop`'s turns (e.g. [F' R' F, U2]!).
  {
    const mods = ['', "'", '2'];
    const parkingTurns = [];
    for (let ci = 0; ci < CUTS_5.length; ci++) {
      const cut = CUTS_5[ci];
      if (!canDoTurn5(cube, cut)) continue;
      for (let mi = 0; mi < 3; mi++) {
        const mv = cut + mods[mi];
        const ns = doTurn5(cube, mv);
        if (ns !== cube && COMPACT_MOVES_5[mv]) {
          parkingTurns.push({ mv, nextShape: ns, state: COMPACT_MOVES_5[mv], expr: makeRawExpr5([mv]) });
        }
      }
    }
    if (parkingTurns.length > 0) {
      const shortLoops = basePool
        .map((b) => ({ b, moves: b.moves || expandExprMoves5(b.expr) }))
        .filter((x) => x.moves.length <= 5)
        .slice(0, 24);
      for (let i = 0; i < shortLoops.length; i++) {
        const { b: a, moves: aMoves } = shortLoops[i];
        for (let j = 0; j < parkingTurns.length; j++) {
          const t = parkingTurns[j];
          if (!isLegalShapePreserving5(t.nextShape, aMoves)) continue;
          commutatorCompactInto5(a.state, t.state, scratchA);
          const q = quickCheckState5(scratchA, 32);
          if (q > 0) {
            registerCandidate(makeCommExpr5(a.expr, t.expr), scratchA, {
              maxAffected: 32,
              extractPowers: q <= 20,
            });
          }
        }
      }
    }
  }

  // Round 2: Short products A B and A B^-1 (unlocks conjugated inner slices like 2D = Dw D'!)
  const nProd = Math.min(basePool.length, budget.prodTop);
  const invBase = new Array(nProd);
  for (let i = 0; i < nProd; i++) invBase[i] = invertCompact5(basePool[i].state);

  for (let i = 0; i < nProd; i++) {
    const a = basePool[i];
    for (let j = i + 1; j < nProd; j++) {
      const b = basePool[j];
      composeCompactInto5(a.state, b.state, scratchA);
      let q = quickCheckState5(scratchA, 28);
      if (q > 0) {
        registerCandidate(makeProdExpr5(a.expr, b.expr), scratchA, {
          maxAffected: 28,
          extractPowers: true,
        });
      }
      composeCompactInto5(a.state, invBase[j], scratchA);
      q = quickCheckState5(scratchA, 28);
      if (q > 0) {
        registerCandidate(makeProdExpr5(a.expr, invertExpr5(b.expr)), scratchA, {
          maxAffected: 28,
          extractPowers: true,
        });
      }
    }
  }

  // Round 3: Level-2 commutators [C, B] (also [C1, C2] among compact cores <= 16 pieces!)
  const cleanPool = Array.from(candidateMap.values())
    .filter((e) => e.pa.totalAffectedPieces <= 16 && e.expr.cost <= 20)
    .sort((a, b) => a.pa.totalAffectedPieces - b.pa.totalAffectedPieces || a.expr.cost - b.expr.cost)
    .slice(0, budget.lvl2A);

  const nLvl2B = Math.min(basePool.length, budget.lvl2B);
  for (let i = 0; i < cleanPool.length; i++) {
    const c = cleanPool[i];
    for (let j = 0; j < nLvl2B; j++) {
      const b = basePool[j];
      commutatorCompactInto5(c.state, b.state, scratchA);
      const q = quickCheckState5(scratchA, 18);
      if (q > 0) {
        registerCandidate(makeCommExpr5(c.expr, b.expr), scratchA, {
          maxAffected: 18,
          extractPowers: q <= 14,
        });
      }
    }
    for (let j = i + 1; j < Math.min(cleanPool.length, 20); j++) {
      const c2 = cleanPool[j];
      commutatorCompactInto5(c.state, c2.state, scratchA);
      const q = quickCheckState5(scratchA, 16);
      if (q > 0) {
        registerCandidate(makeCommExpr5(c.expr, c2.expr), scratchA, {
          maxAffected: 16,
          extractPowers: q <= 12,
        });
      }
    }
  }

  // Round 4: Conjugates [S : core] of best pure 2-/3-piece cores by short base setups (bridging!)
  const bestCores = Array.from(candidateMap.values())
    .filter((e) => e.pa.totalAffectedPieces <= 4 && e.pa.byGroup.size === 1)
    .sort((a, b) => a.expr.cost - b.expr.cost)
    .slice(0, budget.conjCores);
  const setupPool = basePool.slice(0, budget.conjSetups);

  for (let ci = 0; ci < bestCores.length; ci++) {
    const core = bestCores[ci];
    for (let si = 0; si < setupPool.length; si++) {
      const setup = setupPool[si];
      const conjState = conjugateByCompact5(setup.state, core.state);
      const q = quickCheckState5(conjState, 8);
      if (q > 0) {
        registerCandidate(makeConjExpr5(setup.expr, core.expr), conjState, {
          maxAffected: 8,
          extractPowers: false,
        });
      }
    }
  }

  // Round 5: Orientation extraction (corners, midges, & orientable blocks) + wing 2-swap cancellation
  {
    const orientableGroups5 = new Set();
    for (let i = 0; i < decomp.pieces.length; i++) {
      const p = decomp.pieces[i];
      if (p.kind === 'corner' || p.kind === 'midge' || (p.kind === 'block' && !p.isMonoCenter)) {
        orientableGroups5.add(p.groupKey);
      }
    }
    const snapEntries = Array.from(candidateMap.values());
    for (const gk of orientableGroups5) {
      const bySupport = new Map();
      for (let i = 0; i < snapEntries.length; i++) {
        const e = snapEntries[i];
        if (e.pa.byGroup.size !== 1 || e.pa.totalAffectedPieces > 4) continue;
        const g = e.pa.byGroup.get(gk);
        if (!g || g.cycles.length === 0) continue;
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
        if (list.length < 8) list.push(e);
      }
      for (const list of bySupport.values()) {
        if (list.length < 2) continue;
        const withInv = list.map((e) => ({ ...e, invState: invertCompact5(e.state) }));
        for (let i = 0; i < withInv.length; i++) {
          for (let j = i + 1; j < withInv.length; j++) {
            composeCompactInto5(withInv[i].state, withInv[j].state, scratchA);
            if (quickCheckState5(scratchA, 12) > 0) {
              registerCandidate(makeProdExpr5(withInv[i].expr, withInv[j].expr), scratchA, {
                maxAffected: 12,
                extractPowers: false,
              });
            }
            composeCompactInto5(withInv[i].state, withInv[j].invState, scratchA);
            if (quickCheckState5(scratchA, 12) > 0) {
              registerCandidate(
                makeProdExpr5(withInv[i].expr, invertExpr5(withInv[j].expr)),
                scratchA,
                { maxAffected: 12, extractPowers: false },
              );
            }
          }
        }
      }
    }

    // Wing 2-swap cancellation if odd wing candidates exist without a pure 2-wing swap
    let hasPureWing2Swap = false;
    const oddWingPool = [];
    const evenWingPool = [];
    for (let i = 0; i < snapEntries.length; i++) {
      const e = snapEntries[i];
      const wg = e.pa.byGroup.get('wings');
      if (!wg || wg.affectedCount === 0) continue;
      let onlyWingOrCenter = true;
      for (const gk of e.pa.byGroup.keys()) {
        if (gk !== 'wings' && gk !== 'tcenters' && gk !== 'xcenters') {
          onlyWingOrCenter = false;
          break;
        }
      }
      if (!onlyWingOrCenter) continue;
      let odd = 0;
      for (let ci = 0; ci < wg.cycles.length; ci++) odd ^= (wg.cycles[ci].length - 1) & 1;
      if (odd) {
        if (e.pa.byGroup.size === 1 && wg.cycles.length === 1 && wg.cycles[0].length === 2) {
          hasPureWing2Swap = true;
          break;
        }
        if (wg.affectedCount <= 6) oddWingPool.push(e);
      } else if (wg.affectedCount <= 4) {
        evenWingPool.push(e);
      }
    }
    if (!hasPureWing2Swap && oddWingPool.length > 0 && evenWingPool.length > 0) {
      oddWingPool.sort((a, b) => a.expr.cost - b.expr.cost);
      evenWingPool.sort((a, b) => a.expr.cost - b.expr.cost);
      const topOdd = oddWingPool.slice(0, 6);
      const topEven = evenWingPool.slice(0, 20).map((e) => ({ ...e, invState: invertCompact5(e.state) }));
      for (let i = 0; i < topOdd.length; i++) {
        const o = topOdd[i];
        for (let j = 0; j < topEven.length; j++) {
          const ev = topEven[j];
          for (let inv = 0; inv < 2; inv++) {
            composeCompactInto5(o.state, inv ? ev.invState : ev.state, scratchA);
            const pa = analyzeCompactPieceState5(scratchA, decomp);
            const wg = pa.byGroup.get('wings');
            if (wg && wg.cycles.length === 1 && wg.cycles[0].length === 2) {
              let ok = true;
              for (const gk of pa.byGroup.keys()) {
                if (gk !== 'wings' && gk !== 'tcenters' && gk !== 'xcenters') {
                  ok = false;
                  break;
                }
              }
              if (ok) {
                registerCandidate(
                  makeProdExpr5(o.expr, inv ? invertExpr5(ev.expr) : ev.expr),
                  scratchA,
                  { maxAffected: 16, extractPowers: false },
                );
              }
            }
          }
        }
      }
    }
  }

  // 3. Deduplicate modulo Aut(cube) x {id, inv} & verify legality
  if (onProgress) onProgress({ phase: 'verify', detail: 'Verifying 5×5×5 stages with 120-pt BSGS…' });

  const sortedEntries = Array.from(candidateMap.values());
  const movedPieceIds = new Set();
  for (let i = 0; i < sortedEntries.length; i++) {
    for (const g of sortedEntries[i].pa.byGroup.values()) {
      for (const ch of g.cycles) for (const p of ch) movedPieceIds.add(p.id);
      for (const p of g.inPlace) movedPieceIds.add(p.id);
    }
  }
  sortedEntries.sort((a, b) => a.expr.cost - b.expr.cost || a.visKey.localeCompare(b.visKey));

  const seenOrbits = new Set();
  const survivors = [];
  for (let i = 0; i < sortedEntries.length; i++) {
    const entry = sortedEntries[i];
    if (seenOrbits.has(entry.visKey)) continue;
    let expr = entry.expr;
    let rawMoves = expandExprMoves5(expr);
    if (rawMoves.length === 0 || !isLegalShapePreserving5(cube, rawMoves)) continue;
    const polished = polishExpr5(expr);
    if (polished !== expr) {
      const pMoves = expandExprMoves5(polished);
      if (pMoves.length === rawMoves.length && isLegalShapePreserving5(cube, pMoves)) {
        expr = polished;
        rawMoves = pMoves;
      }
    }

    survivors.push({ ...entry, expr, rawMoves });
    const inv = invertCompact5(entry.state);
    if (auts.length === 1) {
      seenOrbits.add(entry.visKey);
      seenOrbits.add(serializeVisibleCompact5(inv, freeCenterFlags));
    } else {
      for (let s = 0; s < auts.length; s++) {
        const sym = auts[s];
        seenOrbits.add(serializeVisibleCompact5(conjugateCompactSym5(entry.state, sym), freeCenterFlags));
        seenOrbits.add(serializeVisibleCompact5(conjugateCompactSym5(inv, sym), freeCenterFlags));
      }
    }
  }

  // 4. Stage metadata & natural Cage order:
  //    blocks (largest first) -> corners -> midges -> wings -> +-centers -> x-centers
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

  // Distinguish truly immovable blocks (never moved by any legal cut or intermediate step)
  // from blocks that CAN move during scrambles but have only one home slot in solved shape.
  const transientlyMovedCubies = new Uint8Array(CUBIE_COUNT_5);
  const markMovedInState = (st) => {
    for (let ci = 0; ci < CUBIE_COUNT_5; ci++) {
      if (st.perm[ci] !== ci || st.rot[ci] !== 0) transientlyMovedCubies[ci] = 1;
    }
  };
  const freeCutsAtStart = getUnblockedCuts5(cube);
  for (let i = 0; i < freeCutsAtStart.length; i++) {
    const st = COMPACT_MOVES_5[freeCutsAtStart[i]];
    if (st) markMovedInState(st);
  }
  for (let i = 0; i < basePool.length; i++) {
    const mvs = basePool[i].moves || expandExprMoves5(basePool[i].expr);
    let curSt = COMPACT_IDENTITY_5;
    for (let j = 0; j < mvs.length; j++) {
      const stepSt = COMPACT_MOVES_5[mvs[j]];
      if (!stepSt) continue;
      curSt = composeCompact5(curSt, stepSt);
      markMovedInState(curSt);
    }
  }

  const immovableBlocks = [...decomp.fixedBlocks];
  const fixedInSolvedBlocks = [];
  const activeGroups = [];
  for (const info of groupInfoMap.values()) {
    if (info.movablePieces.length === 0) {
      if (info.kind === 'block') {
        for (const p of info.allPieces) {
          const movedEver = p.cubieIndices.some((ci) => transientlyMovedCubies[ci] === 1);
          const entry = {
            shape: p.shape,
            size: p.size,
            label: `${p.shape} (${p.name})`,
            cubieIndices: p.cubieIndices,
          };
          if (movedEver) fixedInSolvedBlocks.push(entry);
          else immovableBlocks.push(entry);
        }
      } else {
        const movedEver = info.allPieces.some((p) =>
          p.cubieIndices.some((ci) => transientlyMovedCubies[ci] === 1),
        );
        const entry = {
          shape: '1×1×1',
          size: 1,
          label: `${info.allPieces.length} ${info.allPieces.length === 1 ? info.singularLabel : info.pluralLabel}`,
          cubieIndices: [],
        };
        if (movedEver) fixedInSolvedBlocks.push(entry);
        else immovableBlocks.push(entry);
      }
      continue;
    }
    activeGroups.push(info);
  }
  const empiricallyFixedBlocks = [...immovableBlocks, ...fixedInSolvedBlocks];

  const kindRank = (k) =>
    k === 'block' ? 0 : k === 'corner' ? 1 : k === 'midge' ? 2 : k === 'wing' ? 3 : k === 'tcenter' ? 4 : 5;
  activeGroups.sort(
    (a, b) =>
      kindRank(a.kind) - kindRank(b.kind) ||
      b.pieceSize - a.pieceSize ||
      a.groupLabel.localeCompare(b.groupLabel),
  );

  // Easy 1-move shape-preserving setup moves (only fixed-center-preserving moves;
  // M/E/S are still used as basePool commutator builders, and their conjugations [M : X]
  // are legal when M preserves shape, so include only cuts + inner slices in easySetupMoves!)
  const easySetupMoves = [];
  const easyStates = [];
  const easyCandidates = [...CUTS_5, ...INNER_SLICES_5];
  for (let i = 0; i < easyCandidates.length; i++) {
    const base = easyCandidates[i];
    if ((cube & EXTENDED_BLOCKERS_5[base]) !== 0n) continue;
    if (doTurn5(cube, base) === cube) {
      easySetupMoves.push(base, `${base}2`, `${base}'`);
      easyStates.push(COMPACT_MOVES_5[base]);
    } else if (doTurn5(cube, `${base}2`) === cube) {
      easySetupMoves.push(`${base}2`);
      easyStates.push(COMPACT_MOVES_5[`${base}2`]);
    }
  }

  const buildEasyClasses = (groupPieces) => {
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
      for (let i = 0; i < auts.length; i++) {
        const sym = auts[i];
        if (sym.isIdentity) continue;
        const np = applyMat3Simple(sym.mat, SOLVED_CUBIES_5[p.anchorCubieIdx].home);
        const mappedIdx = CUBIE_INDEX_BY_KEY_5.get(posKey3(np));
        const target = decomp.pieceByCubieIdx[mappedIdx];
        if (target && target.groupKey === p.groupKey) union(p.name, target.name);
      }
      for (let i = 0; i < easyStates.length; i++) {
        const target = decomp.pieceByCubieIdx[easyStates[i].perm[p.anchorCubieIdx]];
        if (target && target.groupKey === p.groupKey) union(p.name, target.name);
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

  const stageMeta = {};
  const naturalOrder = [];
  for (let i = 0; i < activeGroups.length; i++) {
    const info = activeGroups[i];
    naturalOrder.push(info.groupKey);
    const pieceCubieKeysByName = {};
    for (let pi = 0; pi < info.allPieces.length; pi++) {
      const p = info.allPieces[pi];
      pieceCubieKeysByName[p.name] = p.cubieIndices.map((ci) => posKey3(SOLVED_CUBIES_5[ci].home));
    }
    stageMeta[info.groupKey] = {
      groupKey: info.groupKey,
      groupLabel: info.groupLabel,
      singularLabel: info.singularLabel,
      pluralLabel: info.pluralLabel,
      kind: info.kind,
      isMonoCenter: Boolean(info.allPieces[0]?.isMonoCenter),
      totalCount: info.allPieces.length,
      movableCount: info.movablePieces.length,
      stuckNames: info.stuckPieces.map((p) => p.name),
      easyClassByName: buildEasyClasses(info.allPieces),
      pieceCubieKeysByName,
    };
  }

  const monoCenterGroupKeys = new Set();
  for (let i = 0; i < decomp.pieces.length; i++) {
    const p = decomp.pieces[i];
    if (p.kind === 'xcenter' || p.kind === 'tcenter' || p.isMonoCenter) {
      monoCenterGroupKeys.add(p.groupKey);
    }
  }

  const serializeGroupEffects = (pa, st, invSt = null) => {
    const geMap = {};
    const oddMap = {};
    for (const [gk, g] of pa.byGroup.entries()) {
      const cycles = g.cycles.map((ch) => ch.map((p) => p.name));
      const inPlace = g.inPlace.map((p) => p.name);
      const geObj = {
        kind: g.kind,
        cycles,
        inPlace,
        affectedCount: g.affectedCount,
      };
      if (monoCenterGroupKeys.has(gk) && g.cycles.length > 1) {
        const flags = g.cycles.map((ch) => isSameFaceCenterChain5(ch));
        if (flags.some(Boolean) && flags.some((f) => !f)) {
          geObj.sameFaceFlags = flags;
        }
      } else if ((g.kind === 'block' || g.kind === 'midge') && !monoCenterGroupKeys.has(gk) && g.cycles.length > 0) {
        let reorientKind = null;
        for (let ci = 0; ci < g.cycles.length; ci++) {
          const rk = classifyCycleReorientation5(g.cycles[ci], st);
          if (rk) {
            reorientKind = rk;
            if (rk === 'flips') break;
          }
        }
        if (reorientKind) geObj.cycleReorientKind = reorientKind;
      }
      if (invSt && g.inPlace.length > 0) {
        let inPlaceSelfInverse = true;
        for (let k = 0; k < g.inPlace.length && inPlaceSelfInverse; k++) {
          const idxs = g.inPlace[k].cubieIndices;
          for (let j = 0; j < idxs.length; j++) {
            const ci = idxs[j];
            if (st.perm[ci] !== invSt.perm[ci] || st.rot[ci] !== invSt.rot[ci]) {
              inPlaceSelfInverse = false;
              break;
            }
          }
        }
        geObj.inPlaceSelfInverse = inPlaceSelfInverse;
      }
      if ((gk === 'corners' || g.kind === 'block') && g.inPlace.length > 0) {
        const cornerTwists = {};
        for (let k = 0; k < g.inPlace.length; k++) {
          const p = g.inPlace[k];
          let ci = -1;
          if (gk === 'corners') {
            ci = p.anchorCubieIdx;
          } else {
            let cornerCount = 0;
            for (let j = 0; j < p.cubieIndices.length; j++) {
              if (CUBIE_KIND_CODE_5[p.cubieIndices[j]] === 0) {
                ci = p.cubieIndices[j];
                cornerCount++;
              }
            }
            if (cornerCount !== 1 || st.perm[ci] !== ci) ci = -1;
          }
          if (ci >= 0) {
            const tw = COMPACT_CORNER_TWIST_5[st.rot[ci] * 2 + CUBIE_CHIRALITY_5[ci]];
            if (tw !== 0) cornerTwists[p.name] = tw;
          }
        }
        if (Object.keys(cornerTwists).length > 0) geObj.cornerTwists = cornerTwists;
      }
      geMap[gk] = geObj;
      let odd = 0;
      for (let ci = 0; ci < cycles.length; ci++) odd ^= (cycles[ci].length - 1) & 1;
      if (odd) oddMap[gk] = 1;
    }
    return { geMap, oddMap };
  };

  const candidates = survivors.map((s) => {
    const invState = invertCompact5(s.state);
    const { geMap: groupEffects, oddMap: oddByGroup } = serializeGroupEffects(s.pa, s.state, invState);
    const invPa = analyzeCompactPieceState5(invState, decomp);
    const { geMap: invGroupEffects } = serializeGroupEffects(invPa, invState);

    return {
      exprText: formatExprText5(s.expr),
      invExprText: formatInvertedExprText5(s.expr),
      rawMoves: s.rawMoves,
      cost: s.expr.cost,
      totalAffectedPieces: s.pa.totalAffectedPieces,
      groupEffects,
      invGroupEffects,
      oddByGroup,
      perm120: compactStateToPerm120(s.state),
    };
  });

  const autSymIds = auts.map((s) => s.id);
  const fullPerms = [];
  for (let i = 0; i < harvested.length; i++) {
    if (preservesFixedCenters5(harvested[i].state)) {
      fullPerms.push(compactStateToPerm120(harvested[i].state));
    }
  }
  for (let i = 0; i < candidates.length; i++) {
    fullPerms.push(candidates[i].perm120);
  }

  // Compute exact 120-point G-orbits (closed under Aut(cube) conjugation of G!)
  // so K_orbit only swaps indistinguishable centers that actually share a G-orbit.
  const orbParent = new Int32Array(N_BSGS_5);
  for (let i = 0; i < N_BSGS_5; i++) orbParent[i] = i;
  const orbFind = (x) => {
    while (orbParent[x] !== x) {
      orbParent[x] = orbParent[orbParent[x]];
      x = orbParent[x];
    }
    return x;
  };
  const orbUnion = (a, b) => {
    const ra = orbFind(a);
    const rb = orbFind(b);
    if (ra !== rb) orbParent[rb] = ra;
  };
  for (let pi = 0; pi < fullPerms.length; pi++) {
    const perm = fullPerms[pi];
    for (let si = 0; si < autSymIds.length; si++) {
      const map = SYM_PERM120_MAP_5[autSymIds[si]];
      for (let i = 0; i < N_BSGS_5; i++) {
        if (perm[i] !== i) orbUnion(map[i], map[perm[i]]);
      }
    }
  }
  const orbitRoot = new Uint8Array(N_BSGS_5);
  for (let i = 0; i < N_BSGS_5; i++) orbitRoot[i] = orbFind(i);

  const indistCenterGens = buildIndistCenterGens120(decomp, orbitRoot);

  // Compute exact TRUE fixed-center-preserving reachable group order (modulo K_orbit),
  // closing under Aut(cube) conjugation so deduplicated candidates contribute all symmetry images!
  const fullBSGS = createStageBSGS(N_BSGS_5);
  fullBSGS.addGenerators(indistCenterGens);
  fullBSGS.addGenerators(fullPerms);
  if (autSymIds.length > 1) {
    const symExp = buildGeneratorExpander5(autSymIds, []);
    const symExtras = [];
    for (let i = 0; i < fullPerms.length; i++) {
      const ex = symExp(fullPerms[i]);
      for (let j = 1; j < ex.length; j++) symExtras.push(ex[j]);
    }
    if (symExtras.length > 0) fullBSGS.addGenerators(symExtras);
  }
  const fullGroupOrder = fullBSGS.orderFrom(0);

  const indistBSGS = createStageBSGS(N_BSGS_5);
  indistBSGS.addGenerators(indistCenterGens);
  const indistCenterOrder = indistBSGS.orderFrom(0);

  const partialGuide = {
    status: 'ready',
    cubeHex: formatCubeHex5(cube),
    fixedBlockLabels: empiricallyFixedBlocks.map((b) => b.label),
    immovableBlockLabels: immovableBlocks.map((b) => b.label),
    fixedInSolvedLabels: fixedInSolvedBlocks.map((b) => b.label),
    decomp: {
      ...decomp,
      fixedBlocks: empiricallyFixedBlocks,
    },
    stageMeta,
    candidates,
    autSymIds,
    easySetupMoves,
    indistCenterGens,
    fullGroupOrder,
    visibleGroupOrder: indistCenterOrder > 0n ? fullGroupOrder / indistCenterOrder : fullGroupOrder,
    baseLoopCount: basePool.length,
    exploredShapes,
    fullyExplored,
  };

  const { bestOrder, rankedOrders } = chooseBestStageOrder5(naturalOrder, partialGuide);

  return {
    ...partialGuide,
    naturalStageOrder: naturalOrder,
    defaultStageOrder: bestOrder,
    rankedStageOrders: rankedOrders,
  };
}
