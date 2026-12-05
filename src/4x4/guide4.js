// Piece-based Solving Guide synthesizer for arbitrary bandaged 4x4x4 cubes.
//
// Pipeline:
// 1. Decompose the 56 visible cubies into rigid connected pieces:
//    movable bandaged blocks, free corners, free wings, and free centers
//    (with indistinguishable same-color center equivalence).
// 2. Harvest short base shapespace loops via node-budgeted BFS on the 9 cuts,
//    randomized out-and-back walks, free inner single-slice seeding (2R..2B),
//    and short 3-move conjugates.
// 3. Synthesize structured algorithms: base loops, per-orbit canceling powers
//    (A) × k, commutators [A, B], products A B, level-2 commutators [[A, B], C],
//    conjugates [S : core], and corner orientation extraction.
// 4. Deduplicate modulo Aut(cube) x {id, inv} AND indistinguishable free centers.
// 5. Choose optimal Cage-aware stage ordering (defaulting naturally to
//    blocks -> corners -> wings -> centers to dodge the 4x4x4 OLL parity wall
//    whenever possible) and verify exact stage-stabilizer completeness via a
//    72-point Schreier-Sims BSGS modulo (S_4)^6 free-center swaps.

import {
  BLOCKERS_4,
  CANONICAL_FORBIDDEN_AFTER_4,
  COORDS_4,
  CUTS_4,
  EXTENDED_BLOCKERS_4,
  INNER_SLICES_4,
  OUTER_FACES_4,
  applyQuarterTurn4,
  applySequence4,
  bondBetweenCubies4,
  canDoTurn4,
  doTurn4,
  expandMovesToCuts4,
  foldCutsToInnerSlices4,
  formatCubeHex4,
  getBit4,
  getUnblockedCuts4,
  invertSequence4,
  isVisibleCubie4,
  moveBase4,
  oppositeTurn4,
  simplifySequence4,
} from './cube4.js';
import {
  CENTER_HOME_FACE_4,
  COMPACT_CORNER_TWIST_4,
  COMPACT_IDENTITY_4,
  CUBIE_CHIRALITY_4,
  CUBIE_COUNT_4,
  CUBIE_INDEX_BY_KEY_4,
  CUBIE_KIND_CODE_4,
  SOLVED_CUBIES_4,
  cloneCompact4,
  commutatorCompact4,
  commutatorCompactInto4,
  composeCompact4,
  composeCompactInto4,
  computeCancelingPowers4,
  conjugateByCompact4,
  conjugateCompactSym4,
  cubieSlotName4,
  getCompactStateAfterMoves4,
  invertCompact4,
  isVisuallyIdentityCompact4,
  powerCompact4,
  powerCompactInto4,
  serializeCompact4,
  serializeVisibleCompact4,
} from './cubie4.js';
import { randomOutAndBack4 } from './solver4.js';
import {
  CUBE_SYMMETRIES_4,
  PROPER_ROTATIONS_4,
  applySymmetryToSequence4,
  buildPieceNameSymMap4,
  closeImpliedBonds4,
  getShapeAutomorphisms4,
} from './symmetry4.js';

function posKey3(p) {
  return `${p[0]},${p[1]},${p[2]}`;
}

function describeBlockShape4(coords) {
  let minX = 4, maxX = -4, minY = 4, maxY = -4, minZ = 4, maxZ = -4;
  for (let i = 0; i < coords.length; i++) {
    const [x, y, z] = coords[i];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const dims = [
    ((maxX - minX) >> 1) + 1,
    ((maxY - minY) >> 1) + 1,
    ((maxZ - minZ) >> 1) + 1,
  ].sort((a, b) => b - a);
  const count = coords.length;
  // Count visible surface cubies inside the bounding box (excluding hidden inner 2x2x2 core)
  let visibleVol = 0;
  for (let x = minX; x <= maxX; x += 2) {
    for (let y = minY; y <= maxY; y += 2) {
      for (let z = minZ; z <= maxZ; z += 2) {
        if (isVisibleCubie4(x, y, z)) visibleVol++;
      }
    }
  }
  if (count === visibleVol) return `${dims[0]}×${dims[1]}×${dims[2]}`;
  if (count === 3 && dims[0] === 2 && dims[1] === 2 && dims[2] === 1) return 'L-3';
  return `${count}-cubie`;
}

function axisExtent4(min, max, posUpper, negUpper, posLower, negLower) {
  if (min === max) {
    if (min === 3) return { kind: 'outer', text: posUpper };
    if (min === -3) return { kind: 'outer', text: negUpper };
    return { kind: 'inner', text: min > 0 ? posLower : negLower };
  }
  if (min === 1 && max === 3) return { kind: 'half', text: posUpper };
  if (min === -3 && max === -1) return { kind: 'half', text: negUpper };
  if (min === -1 && max === 1) return { kind: 'mid', text: '' };
  if (min === -1 && max === 3) return { kind: 'three', text: posUpper };
  if (min === -3 && max === 1) return { kind: 'three', text: negUpper };
  return { kind: 'full', text: '' };
}

function describePieceLocation4(coords) {
  let minX = 4, maxX = -4, minY = 4, maxY = -4, minZ = 4, maxZ = -4;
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
    axisExtent4(minY, maxY, 'U', 'D', 'u', 'd'),
    axisExtent4(minZ, maxZ, 'F', 'B', 'f', 'b'),
    axisExtent4(minX, maxX, 'R', 'L', 'r', 'l'),
  ];

  const outer = axes.filter((a) => a.kind === 'outer').map((a) => a.text).join('');
  const nonOuter = axes.filter((a) => a.kind !== 'outer');
  const detail = nonOuter.map((a) => a.text).join('');

  if (outer.length === 2) {
    // Lies along a single cube edge (e.g. UF wings, UF-R corner+wing, UF full)
    if (detail) return `${outer}-${detail}`;
    return nonOuter[0].kind === 'full' ? `${outer} edge` : outer;
  }
  if (outer.length === 1) {
    // Lies flat on a single outer face (e.g. U center, U-FR, D-B, U face)
    if (detail) return `${outer}-${detail}`;
    if (nonOuter.every((a) => a.kind === 'mid')) return `${outer} center`;
    if (nonOuter.every((a) => a.kind === 'full')) return `${outer} face`;
    return `${outer} slab`;
  }

  // 3D block spanning multiple layers (e.g. UFR 2x2x2 octant, BL 2x2x4 column)
  if (detail) return detail;

  // Fallback for full-cube-spanning irregular blocks: use primary anchor cubie
  const ranked = coords.map((c) => {
    const idx = CUBIE_INDEX_BY_KEY_4.get(posKey3(c));
    return { kind: CUBIE_KIND_CODE_4[idx], name: cubieSlotName4(c) };
  });
  ranked.sort((a, b) => a.kind - b.kind || a.name.localeCompare(b.name));
  return `${ranked[0].name} block`;
}

function describeBlockRole4(c, w, m) {
  if (c === 0 && w === 0 && m > 0) return 'center';
  if (c === 0 && w > 0 && m === 0) return 'edge';
  if (c > 0 && w === 0 && m === 0) return 'corner';
  if (c > 0 && w > 0 && m === 0) return 'corner-wing';
  if (c === 0 && w > 0 && m > 0) return 'wing-center';
  if (c > 0 && w === 0 && m > 0) return 'corner-center';
  return 'corner';
}

function formatBlockComp4(c, w, m) {
  const parts = [];
  if (c > 0) parts.push(`${c}C`);
  if (w > 0) parts.push(`${w}W`);
  if (m > 0) parts.push(`${m}M`);
  return parts.join('·');
}

const CUBIE_DIRS_4 = Object.freeze([
  [2, 0, 0], [-2, 0, 0],
  [0, 2, 0], [0, -2, 0],
  [0, 0, 2], [0, 0, -2],
]);

/**
 * Decompose a bandaged 4x4x4 cube into rigid connected components on the 56
 * visible surface cubies (blocks, free corners, free wings, free centers).
 */
export function decomposeBandagedPieces4(cube) {
  const visited = new Uint8Array(CUBIE_COUNT_4);
  const pieces = [];
  const fixedBlocks = [];
  const pieceByCubieIdx = new Array(CUBIE_COUNT_4).fill(null);
  const freeCenterFlags = new Uint8Array(CUBIE_COUNT_4);

  let nextId = 0;

  for (let startIdx = 0; startIdx < CUBIE_COUNT_4; startIdx++) {
    if (visited[startIdx]) continue;
    const startCoord = SOLVED_CUBIES_4[startIdx].home;

    const compCoords = [startCoord];
    const cubieIndices = [startIdx];
    visited[startIdx] = 1;

    for (let head = 0; head < compCoords.length; head++) {
      const cur = compCoords[head];
      for (let di = 0; di < CUBIE_DIRS_4.length; di++) {
        const d = CUBIE_DIRS_4[di];
        const nx = cur[0] + d[0];
        const ny = cur[1] + d[1];
        const nz = cur[2] + d[2];
        if (nx < -3 || nx > 3 || ny < -3 || ny > 3 || nz < -3 || nz > 3) continue;
        if (!isVisibleCubie4(nx, ny, nz)) continue;
        const nIdx = CUBIE_INDEX_BY_KEY_4.get(posKey3([nx, ny, nz]));
        if (visited[nIdx]) continue;
        const bondId = bondBetweenCubies4(cur, [nx, ny, nz]);
        if (bondId >= 0 && getBit4(cube, bondId)) {
          visited[nIdx] = 1;
          compCoords.push([nx, ny, nz]);
          cubieIndices.push(nIdx);
        }
      }
    }

    let cornerCount = 0;
    let wingCount = 0;
    let centerCount = 0;
    for (let i = 0; i < cubieIndices.length; i++) {
      const k = CUBIE_KIND_CODE_4[cubieIndices[i]];
      if (k === 0) cornerCount++;
      else if (k === 1) wingCount++;
      else centerCount++;
    }

    if (cubieIndices.length === 1) {
      const ci = cubieIndices[0];
      const kind = cornerCount === 1 ? 'corner' : wingCount === 1 ? 'wing' : 'center';
      if (kind === 'center') freeCenterFlags[ci] = 1;

      const groupKey =
        kind === 'corner' ? 'corners' : kind === 'wing' ? 'wings' : 'centers';
      const groupLabel =
        kind === 'corner'
          ? 'Unbandaged corners'
          : kind === 'wing'
            ? 'Unbandaged wings'
            : 'Unbandaged centers';
      const singularLabel =
        kind === 'corner'
          ? 'unbandaged corner'
          : kind === 'wing'
            ? 'unbandaged wing'
            : 'unbandaged center';
      const pluralLabel =
        kind === 'corner'
          ? 'unbandaged corners'
          : kind === 'wing'
            ? 'unbandaged wings'
            : 'unbandaged centers';

      const piece = {
        id: nextId++,
        kind,
        groupKey,
        groupLabel,
        singularLabel,
        pluralLabel,
        size: 1,
        shape: '1×1×1',
        name: SOLVED_CUBIES_4[ci].name,
        anchorCubieIdx: ci,
        cubieIndices,
      };
      pieces.push(piece);
      pieceByCubieIdx[ci] = piece;
    } else {
      const shape = describeBlockShape4(compCoords);
      const groupKey = `block:${shape}:${cornerCount}C${wingCount}W${centerCount}M`;
      const isPureCenterBlock = cornerCount === 0 && wingCount === 0 && centerCount > 0;
      if (isPureCenterBlock) {
        for (let i = 0; i < cubieIndices.length; i++) {
          freeCenterFlags[cubieIndices[i]] = 1;
        }
      }
      // Pick deterministic anchor cubie (corner > wing > center)
      cubieIndices.sort(
        (a, b) => CUBIE_KIND_CODE_4[a] - CUBIE_KIND_CODE_4[b] || a - b,
      );
      const piece = {
        id: nextId++,
        kind: 'block',
        isPureCenterBlock,
        groupKey,
        groupLabel: `${shape} blocks`,
        singularLabel: `${shape} block`,
        pluralLabel: `${shape} blocks`,
        size: cubieIndices.length,
        shape,
        name: describePieceLocation4(compCoords),
        anchorCubieIdx: cubieIndices[0],
        cubieIndices,
      };
      pieces.push(piece);
      for (let i = 0; i < cubieIndices.length; i++) {
        pieceByCubieIdx[cubieIndices[i]] = piece;
      }
    }
  }

  // Guarantee strictly unique names across all pieces (important for asymmetric
  // blocks sharing a face/octant, and required for 1-to-1 symmetry mapping).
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
    // Try disambiguating by shape first if shapes differ within the colliding group
    const distinctShapes = new Set(list.map((p) => p.shape));
    if (distinctShapes.size === list.length) {
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        const cand = p.kind === 'block' ? `${baseName} [${p.shape}]` : baseName;
        if (!usedNames.has(cand)) {
          p.name = cand;
          usedNames.add(cand);
          continue;
        }
        const fallback = `${baseName} (${SOLVED_CUBIES_4[p.anchorCubieIdx].name})`;
        p.name = fallback;
        usedNames.add(fallback);
      }
      continue;
    }
    // Otherwise disambiguate with each component's unique anchor cubie slot
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (p.kind !== 'block') continue;
      let cand = `${baseName} (${SOLVED_CUBIES_4[p.anchorCubieIdx].name})`;
      let suffix = 2;
      while (usedNames.has(cand)) {
        cand = `${baseName} (${SOLVED_CUBIES_4[p.anchorCubieIdx].name}#${suffix++})`;
      }
      p.name = cand;
      usedNames.add(cand);
    }
  }

  // Disambiguate stage labels whenever distinct block compositions share a bounding shape
  // (e.g. Burr 4's four 2×1×1 block types: center, edge, corner-wing, wing-center).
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
      let c = 0, w = 0, m = 0;
      for (let k = 0; k < p.cubieIndices.length; k++) {
        const kc = CUBIE_KIND_CODE_4[p.cubieIndices[k]];
        if (kc === 0) c++;
        else if (kc === 1) w++;
        else m++;
      }
      entry = { role: describeBlockRole4(c, w, m), comp: formatBlockComp4(c, w, m), list: [] };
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

const _paVisited4 = new Uint8Array(64);

/**
 * Analyze how a shape-preserving compact 4x4x4 state permutes and orients the
 * rigid bandaged pieces of `decomp`, applying exact indistinguishable-color
 * equivalence to free unbandaged centers.
 */
export function analyzeCompactPieceState4(state, decomp) {
  const { pieces, pieceByCubieIdx } = decomp;
  const perm = state.perm;
  const rot = state.rot;
  const nPieces = pieces.length;
  const visited = _paVisited4;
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

    if (p.kind === 'center' || p.isPureCenterBlock) {
      // Trace physical cycle of free centers (or pure-center monochromatic blocks):
      //   - Ignore in-place rotations and pure same-face cycles (every piece on the same face)
      //     since those are visually invisible on a standard colored cube.
      //   - When a cycle spans >= 2 distinct faces (e.g. Nicklas U1 -> F1 -> U2 -> U1),
      //     report the FULL honest 3-cycle so solvers see every slot touched on a
      //     partially solved cube (and the 3D preview highlights all 3 centers).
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
      const f0 = CENTER_HOME_FACE_4[rawChain[0].anchorCubieIdx];
      for (let k = 1; k < rawChain.length; k++) {
        if (CENTER_HOME_FACE_4[rawChain[k].anchorCubieIdx] !== f0) {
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
          totalAffectedCubies += rawChain.length * p.size;
        } else {
          // Hold same-face center cycles aside: ignored when the center stage has no
          // cross-face movement (so already-solved centers stay untouched), but surfaced
          // whenever this same center stage also has cross-face movement (e.g. a 2+2
          // swap like (Bdl <-> Ubr)(Dfl <-> Dfr) while solving scrambled centers).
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
      if (p.kind === 'wing') continue; // Wings cannot flip in place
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

function peelOuterConjugate4(moves) {
  let l = 0;
  let r = moves.length - 1;
  const setup = [];
  while (l + 1 < r) {
    if (moves[l] === oppositeTurn4(moves[r])) {
      setup.push(moves[l]);
      l++;
      r--;
    } else {
      break;
    }
  }
  if (setup.length === 0 || r < l) return null;
  return { setup, core: moves.slice(l, r + 1) };
}

function factorConjugate4(moves) {
  const peeled = peelOuterConjugate4(moves);
  if (!peeled || peeled.setup.length < 2) return null;
  return peeled;
}

function factorExactCommutatorParts4(moves) {
  const n = moves.length;
  if (n < 4 || n % 2 !== 0) return null;
  const half = n / 2;
  for (let aLen = 1; aLen < half; aLen++) {
    const bLen = half - aLen;
    let ok = true;
    for (let i = 0; i < aLen; i++) {
      if (moves[half + i] !== oppositeTurn4(moves[aLen - 1 - i])) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    for (let i = 0; i < bLen; i++) {
      if (moves[half + aLen + i] !== oppositeTurn4(moves[aLen + bLen - 1 - i])) {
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

function factorExactCommutator4(moves) {
  if (moves.length < 6) return null;
  const parts = factorExactCommutatorParts4(moves);
  return parts ? `[${parts.a.join(' ')}, ${parts.b.join(' ')}]` : null;
}

function factorExactPower4(moves) {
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

function isStructuredText(text) {
  return text !== null && (text.includes('[') || text.includes('('));
}

function makeBaseExpr4(moves) {
  const simplified = foldCutsToInnerSlices4(simplifySequence4(moves));
  const factored = factorConjugate4(simplified);
  if (factored && factored.setup.length >= 3) {
    const canonicalMoves = [...factored.setup, ...factored.core, ...invertSequence4(factored.setup)];
    const corePow = factorExactPower4(factored.core);
    const coreText = (corePow && corePow.text) || factored.core.join(' ');
    return {
      type: 'base',
      moves: canonicalMoves,
      estMoves: canonicalMoves.length,
      text: `[${factored.setup.join(' ')} : ${coreText}]`,
      cost: 10 + factored.setup.length * 1.5 + factored.core.length * 1.0,
    };
  }
  const peeled = peelOuterConjugate4(simplified);
  const peeledPow = peeled ? factorExactPower4(peeled.core) : null;
  const pow = factorExactPower4(simplified);
  const text =
    (peeledPow && `[${peeled.setup.join(' ')} : ${peeledPow.text}]`) ||
    (pow && pow.k >= 3 && pow.text) ||
    factorExactCommutator4(simplified) ||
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

function makePowerExpr4(inner, k) {
  if (inner.type === 'conj') {
    const corePow = makePowerExpr4(inner.core, k);
    const estMoves = inner.setup.length * 2 + corePow.estMoves;
    const cost = Math.min(10 + estMoves, corePow.cost + inner.setup.length * 1.5 + 1.0);
    return { type: 'conj', setup: inner.setup, core: corePow, estMoves, text: null, cost };
  }
  if (
    inner.type === 'base' ||
    (inner.type === 'product' && inner.a.type === 'base' && inner.b.type === 'base')
  ) {
    const flatMoves =
      inner.type === 'base'
        ? inner.moves
        : foldCutsToInnerSlices4(
            simplifySequence4([
              ...inner.a.moves,
              ...(inner.invertB ? invertSequence4(inner.b.moves) : inner.b.moves),
            ]),
          );
    const peeled = peelOuterConjugate4(flatMoves);
    if (peeled) {
      const coreExpr = makeBaseExpr4(peeled.core);
      const corePow = makePowerExpr4(coreExpr, k);
      const estMoves = peeled.setup.length * 2 + corePow.estMoves;
      const cost = Math.min(10 + estMoves, corePow.cost + peeled.setup.length * 1.5 + 1.0);
      return { type: 'conj', setup: peeled.setup, core: corePow, estMoves, text: null, cost };
    }
  }
  const estMoves = inner.estMoves * k;
  const rawCost = inner.cost + 2 + k * 1.2 + estMoves * 0.3;
  const isFlatBase =
    inner.type === 'base' ||
    (inner.type === 'product' && inner.a.type === 'base' && inner.b.type === 'base');
  const cost = isFlatBase ? Math.min(10 + estMoves, rawCost) : rawCost;
  return { type: 'power', inner, k, estMoves, text: null, cost };
}

function makeCommExpr4(a, b, invertB = false) {
  // Fast O(1) common outer conjugate factoring: [S A S', S B S'] = [S : [A, B]]
  if (a.type === 'base' && b.type === 'base') {
    const am = a.moves;
    const bm = invertB ? invertSequence4(b.moves) : b.moves;
    if (am.length >= 3 && bm.length >= 3 && am[0] === bm[0] && am[0] === oppositeTurn4(am[am.length - 1]) && bm[0] === oppositeTurn4(bm[bm.length - 1])) {
      let k = 0;
      const maxK = Math.min((am.length - 1) >> 1, (bm.length - 1) >> 1);
      while (
        k < maxK &&
        am[k] === bm[k] &&
        am[k] === oppositeTurn4(am[am.length - 1 - k]) &&
        bm[k] === oppositeTurn4(bm[bm.length - 1 - k])
      ) {
        k++;
      }
      if (k >= 1) {
        const setup = am.slice(0, k);
        const coreA = makeBaseExpr4(am.slice(k, am.length - k));
        const coreB = makeBaseExpr4(bm.slice(k, bm.length - k));
        const innerComm = makeCommExpr4(coreA, coreB, false);
        const estMoves = setup.length * 2 + innerComm.estMoves;
        const cost = innerComm.cost + setup.length * 1.5 + 1.0;
        return { type: 'conj', setup, core: innerComm, estMoves, text: null, cost };
      }
    }
  } else if (a.type === 'conj' && b.type === 'conj' && a.setup.length > 0 && b.setup.length > 0 && a.setup[0] === b.setup[0]) {
    let k = 0;
    const maxK = Math.min(a.setup.length, b.setup.length);
    while (k < maxK && a.setup[k] === b.setup[k]) k++;
    if (k >= 1) {
      const setup = a.setup.slice(0, k);
      const remA =
        k === a.setup.length
          ? a.core
          : { type: 'conj', setup: a.setup.slice(k), core: a.core, estMoves: a.estMoves - 2 * k, text: null, cost: a.cost - k * 1.5 };
      const remB =
        k === b.setup.length
          ? b.core
          : { type: 'conj', setup: b.setup.slice(k), core: b.core, estMoves: b.estMoves - 2 * k, text: null, cost: b.cost - k * 1.5 };
      const innerComm = makeCommExpr4(remA, remB, invertB);
      const estMoves = setup.length * 2 + innerComm.estMoves;
      const cost = innerComm.cost + setup.length * 1.5 + 1.0;
      return { type: 'conj', setup, core: innerComm, estMoves, text: null, cost };
    }
  }
  const isNested = a.type !== 'base' || b.type !== 'base';
  const estMoves = 2 * (a.estMoves + b.estMoves);
  return {
    type: 'comm',
    a,
    b,
    invertB,
    estMoves,
    text: null,
    cost: (isNested ? 16 : 4) + (a.cost + b.cost) * 0.55 + estMoves * 0.25,
  };
}

function expandExprRaw4(expr) {
  if (expr.type === 'base') return expr.moves.slice();
  if (expr.type === 'conj') {
    return [...expr.setup, ...expandExprRaw4(expr.core), ...invertSequence4(expr.setup)];
  }
  if (expr.type === 'power') {
    const inner = expandExprRaw4(expr.inner);
    const out = [];
    for (let i = 0; i < expr.k; i++) out.push(...inner);
    return out;
  }
  if (expr.type === 'comm') {
    const a = expandExprRaw4(expr.a);
    const bRaw = expandExprRaw4(expr.b);
    const b = expr.invertB ? invertSequence4(bRaw) : bRaw;
    return [...a, ...b, ...invertSequence4(a), ...invertSequence4(b)];
  }
  if (expr.type === 'product') {
    const a = expandExprRaw4(expr.a);
    const bRaw = expandExprRaw4(expr.b);
    const b = expr.invertB ? invertSequence4(bRaw) : bRaw;
    return [...a, ...b];
  }
  return [];
}

function polishExpr4(expr) {
  if (!expr) return expr;
  if (expr.type === 'conj') {
    const core = polishExpr4(expr.core);
    if (core === expr.core) return expr;
    return { ...expr, core, text: null };
  }
  if (expr.type === 'power') {
    const inner = polishExpr4(expr.inner);
    if (inner !== expr.inner) return makePowerExpr4(inner, expr.k);
    return expr;
  }
  if (expr.type === 'comm') {
    const raw = expandExprRaw4(expr);
    const simp = foldCutsToInnerSlices4(simplifySequence4(raw));
    if (simp.length < raw.length) {
      const peeled = peelOuterConjugate4(simp);
      if (peeled) {
        const innerParts = factorExactCommutatorParts4(peeled.core);
        if (innerParts) {
          const innerComm = makeCommExpr4(makeBaseExpr4(innerParts.a), makeBaseExpr4(innerParts.b), false);
          return {
            type: 'conj',
            setup: peeled.setup,
            core: innerComm,
            estMoves: simp.length,
            text: null,
            cost: Math.min(expr.cost, innerComm.cost + peeled.setup.length * 1.5 + 1.0),
          };
        }
      }
      const parts = factorExactCommutatorParts4(simp);
      if (parts) {
        const shorter = makeCommExpr4(makeBaseExpr4(parts.a), makeBaseExpr4(parts.b), false);
        return { ...shorter, cost: Math.min(expr.cost, shorter.cost) };
      }
    }
  }
  return expr;
}

function makeProductExpr4(a, b, invertB = false) {
  const estMoves = a.estMoves + b.estMoves;
  if (a.type === 'base' && b.type === 'base') {
    const hasStructured = isStructuredText(a.text) || isStructuredText(b.text);
    const cost = hasStructured
      ? Math.min(10 + estMoves, a.cost - 10 + (b.cost - 10) + 11.5)
      : 10 + estMoves;
    return { type: 'product', a, b, invertB, estMoves, text: null, cost };
  }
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

function formatExprText4(expr) {
  if (expr.text !== null) return expr.text;
  if (expr.type === 'conj') {
    expr.text = `[${expr.setup.join(' ')} : ${formatExprText4(expr.core)}]`;
  } else if (expr.type === 'power') {
    expr.text = `(${formatExprText4(expr.inner)}) × ${expr.k}`;
  } else if (expr.type === 'comm') {
    const bText = expr.invertB ? formatInvertedExprText4(expr.b) : formatExprText4(expr.b);
    expr.text = `[${formatExprText4(expr.a)}, ${bText}]`;
  } else if (expr.type === 'product') {
    const aText = formatExprText4(expr.a);
    const bText = expr.invertB ? formatInvertedExprText4(expr.b) : formatExprText4(expr.b);
    if (
      expr.a.type === 'base' &&
      expr.b.type === 'base' &&
      !isStructuredText(aText) &&
      !isStructuredText(bText)
    ) {
      const bMoves = expr.invertB ? invertSequence4(expr.b.moves) : expr.b.moves;
      expr.text = makeBaseExpr4([...expr.a.moves, ...bMoves]).text;
    } else {
      expr.text = `${aText} ${bText}`;
    }
  } else {
    expr.text = '';
  }
  return expr.text;
}

function formatInvertedExprText4(expr) {
  if (expr.type === 'base') {
    return makeBaseExpr4(invertSequence4(expr.moves)).text;
  }
  if (expr.type === 'conj') {
    return `[${expr.setup.join(' ')} : ${formatInvertedExprText4(expr.core)}]`;
  }
  if (expr.type === 'power') {
    return `(${formatInvertedExprText4(expr.inner)}) × ${expr.k}`;
  }
  if (expr.type === 'comm') {
    const first = expr.invertB ? formatInvertedExprText4(expr.b) : formatExprText4(expr.b);
    return `[${first}, ${formatExprText4(expr.a)}]`;
  }
  if (expr.type === 'product') {
    const first = expr.invertB ? formatExprText4(expr.b) : formatInvertedExprText4(expr.b);
    const second = formatInvertedExprText4(expr.a);
    if (
      expr.a.type === 'base' &&
      expr.b.type === 'base' &&
      !isStructuredText(first) &&
      !isStructuredText(second)
    ) {
      const bMoves = expr.invertB ? expr.b.moves : invertSequence4(expr.b.moves);
      const aMoves = invertSequence4(expr.a.moves);
      return makeBaseExpr4([...bMoves, ...aMoves]).text;
    }
    return `${first} ${second}`;
  }
  return '';
}

export function expandExprMoves4(expr) {
  if (expr.type === 'base') return expr.moves.slice();
  if (expr.type === 'conj') {
    const core = expandExprMoves4(expr.core);
    return simplifySequence4([...expr.setup, ...core, ...invertSequence4(expr.setup)]);
  }
  if (expr.type === 'power') {
    const inner = expandExprMoves4(expr.inner);
    const out = [];
    for (let i = 0; i < expr.k; i++) out.push(...inner);
    return simplifySequence4(out);
  }
  if (expr.type === 'comm') {
    const a = expandExprMoves4(expr.a);
    const bRaw = expandExprMoves4(expr.b);
    const b = expr.invertB ? invertSequence4(bRaw) : bRaw;
    return simplifySequence4([...a, ...b, ...invertSequence4(a), ...invertSequence4(b)]);
  }
  if (expr.type === 'product') {
    const a = expandExprMoves4(expr.a);
    const bRaw = expandExprMoves4(expr.b);
    const b = expr.invertB ? invertSequence4(bRaw) : bRaw;
    return simplifySequence4([...a, ...b]);
  }
  return [];
}

// --- Phase 1: Base Shapespace Loop Harvesting ---

function reconstructForwardPath4(state, seenMap) {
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

function isLegalShapePreserving4(cube, moves) {
  let state = cube;
  for (let i = 0; i < moves.length; i++) {
    if (!canDoTurn4(state, moves[i])) return false;
    state = doTurn4(state, moves[i]);
  }
  return state === cube;
}

function harvestBaseLoops4(cube, decomp, { bfsMaxNodes, bfsTargetLoops, randomTrials, randomMaxLen, onProgress }) {
  const byStateKey = new Map();
  const seenMoveKeys = new Set();
  const seenGroups = new Set();
  const totalPieceGroups = new Set(decomp.pieces.map((p) => p.groupKey)).size;

  const registerLoop = (rawMoves) => {
    const moves = simplifySequence4(rawMoves);
    if (moves.length === 0) return;
    const moveKey = moves.join(' ');
    if (seenMoveKeys.has(moveKey)) return;
    seenMoveKeys.add(moveKey);

    const state = getCompactStateAfterMoves4(moves);
    const key = serializeCompact4(state);
    const existing = byStateKey.get(key);
    if (existing && moves.length >= existing.moves.length) return;

    const pa = analyzeCompactPieceState4(state, decomp);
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
      invState: invertCompact4(state),
      affectedCubies: pa.totalAffectedCubies,
      groupsTouched,
    });
  };

  // 1a. Node-budgeted BFS fundamental cycles on the 9 canonical cuts
  const seen = new Map([[cube, { parent: null, move: null, depth: 0 }]]);
  let frontier = [{ state: cube, lastCut: null, depth: 0 }];
  let depth = 0;
  let hitNodeCap = false;
  let hitLoopCap = false;
  const innerLoopCap = bfsTargetLoops * 3;
  const hardLoopCap = bfsTargetLoops * 6;
  const absoluteLoopCap = bfsTargetLoops * 10;

  while (frontier.length > 0 && !hitLoopCap) {
    const nextFrontier = [];

    for (let i = 0; i < frontier.length; i++) {
      const { state, lastCut, depth: d } = frontier[i];
      const forbidden = lastCut !== null ? CANONICAL_FORBIDDEN_AFTER_4[lastCut] : null;

      for (let ci = 0; ci < CUTS_4.length; ci++) {
        const cut = CUTS_4[ci];
        if (forbidden && forbidden.includes(cut)) continue;
        if ((state & BLOCKERS_4[cut]) !== 0n) continue;

        const t1 = applyQuarterTurn4(state, cut);
        const t2 = applyQuarterTurn4(t1, cut);
        const t3 = applyQuarterTurn4(t2, cut);
        const nextStates = [t1, t2, t3];
        const nextMoves = [cut, `${cut}2`, `${cut}'`];

        for (let k = 0; k < 3; k++) {
          const ns = nextStates[k];
          const mv = nextMoves[k];
          const existing = seen.get(ns);

          if (!existing) {
            if (seen.size >= bfsMaxNodes) {
              hitNodeCap = true;
              continue;
            }
            seen.set(ns, { parent: state, move: mv, depth: d + 1 });
            nextFrontier.push({ state: ns, lastCut: cut, depth: d + 1 });
          } else {
            const pathU = reconstructForwardPath4(state, seen);
            const pathV = reconstructForwardPath4(ns, seen);
            const cycle = pathU.concat([mv], invertSequence4(pathV));
            registerLoop(cycle);
            const allFound = seenGroups.size >= totalPieceGroups;
            const cap = allFound ? innerLoopCap : hardLoopCap;
            if (byStateKey.size >= absoluteLoopCap || (d >= 2 && byStateKey.size >= cap)) {
              hitLoopCap = true;
              break;
            }
          }
        }
        if (hitLoopCap) break;
      }
      if (hitLoopCap) break;
    }

    depth++;
    if (onProgress) {
      onProgress({
        phase: 'harvest',
        detail: `Harvested ${byStateKey.size} base loops (depth ${depth}, ${seen.size.toLocaleString()} shapes)...`,
      });
    }
    frontier = nextFrontier;
  }

  const fullyExplored = !hitNodeCap && !hitLoopCap && frontier.length === 0;

  // 1b. Randomized out-and-back walks if shapespace wasn't fully explored
  // When BFS already saturated `hitLoopCap` without hitting `hitNodeCap`, only
  // run a light supplemental sample instead of full randomTrials.
  const effectiveRandomTrials = !fullyExplored && randomTrials > 0
    ? (hitNodeCap ? randomTrials : Math.min(randomTrials, 18))
    : 0;
  if (effectiveRandomTrials > 0) {
    let seed = Number(cube & 0x7fffffffn) ^ Number((cube >> 31n) & 0x7fffffffn) ^ 0x44441337;
    const rng = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const lengths = [4, 6, 8, 10, 12, 16, Math.min(20, randomMaxLen)];
    for (let t = 0; t < effectiveRandomTrials; t++) {
      const dist = lengths[t % lengths.length];
      const { moves } = randomOutAndBack4(cube, dist, { maxNodes: 35_000, rng });
      if (moves.length > 0 && isLegalShapePreserving4(cube, moves)) {
        registerLoop(moves);
      }
    }
  }

  // 1c. Seed 1-move shape-preserving physical inner slices (2R..2B) and
  // opposite wide turns (Lw, Dw, Bw) so classic 4x4x4 commutators like
  // [2R, U' 2L' U] (center 2-swap), [2L', U R' U'] (wing 3-cycle), and
  // 2R2 U2 2R2 Uw2 2R2 Uw2 (PLL parity) emerge natively at level 1!
  const extraBases = [...INNER_SLICES_4, 'Lw', 'Dw', 'Bw'];
  for (let i = 0; i < extraBases.length; i++) {
    const base = extraBases[i];
    if ((cube & EXTENDED_BLOCKERS_4[base]) !== 0n) continue;
    const t1 = doTurn4(cube, base);
    if (t1 === cube) {
      registerLoop([base]);
      registerLoop([`${base}2`]);
      registerLoop([`${base}'`]);
    } else if (doTurn4(cube, `${base}2`) === cube) {
      registerLoop([`${base}2`]);
    }
  }

  return {
    loops: Array.from(byStateKey.values()),
    exploredShapes: seen.size,
    fullyExplored,
  };
}

// --- 72-Point Schreier-Sims BSGS (24 corner facelets + 24 wings + 24 centers) ---

const FACELET72_SLOTS = [];
const CORNER_FACELET_IDX = new Map();
const SLOTS72_BY_CUBIE = Array.from({ length: CUBIE_COUNT_4 }, () => []);

for (let ci = 0; ci < CUBIE_COUNT_4; ci++) {
  const c = SOLVED_CUBIES_4[ci];
  if (c.kind !== 'corner') continue;
  const pk = posKey3(c.home);
  for (const dir of Object.keys(c.stickers).sort()) {
    const idx = FACELET72_SLOTS.length;
    CORNER_FACELET_IDX.set(`${pk}:${dir}`, idx);
    FACELET72_SLOTS.push({ kind: 'corner', ci, pos: c.home, dir });
    SLOTS72_BY_CUBIE[ci].push(idx);
  }
}
// Points 24..47: 24 wings
const WING_TO_PT72 = new Int8Array(CUBIE_COUNT_4).fill(-1);
for (let ci = 0; ci < CUBIE_COUNT_4; ci++) {
  if (SOLVED_CUBIES_4[ci].kind !== 'wing') continue;
  const idx = FACELET72_SLOTS.length;
  WING_TO_PT72[ci] = idx;
  FACELET72_SLOTS.push({ kind: 'wing', ci, pos: SOLVED_CUBIES_4[ci].home });
  SLOTS72_BY_CUBIE[ci].push(idx);
}
// Points 48..71: 24 centers
const CENTER_TO_PT72 = new Int8Array(CUBIE_COUNT_4).fill(-1);
for (let ci = 0; ci < CUBIE_COUNT_4; ci++) {
  if (SOLVED_CUBIES_4[ci].kind !== 'center') continue;
  const idx = FACELET72_SLOTS.length;
  CENTER_TO_PT72[ci] = idx;
  FACELET72_SLOTS.push({ kind: 'center', ci, pos: SOLVED_CUBIES_4[ci].home });
  SLOTS72_BY_CUBIE[ci].push(idx);
}

const FACE_NORMAL_BY_DIR = Object.freeze({
  U: [0, 1, 0], D: [0, -1, 0], F: [0, 0, 1], B: [0, 0, -1], R: [1, 0, 0], L: [-1, 0, 0],
});
const DIR_BY_NORMAL_KEY = new Map(
  Object.entries(FACE_NORMAL_BY_DIR).map(([d, v]) => [v.join(','), d]),
);

function applyMat3Simple(m, v) {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

// Precomputed zero-allocation lookup table for corner facelets in compactStateToPerm72:
//   CORNER_FACELET_DEST[dstCornerOrdinal * 24 * 6 + rotIdx * 6 + dirCode] = target facelet index (0..23)
const DIR_CODE_4 = Object.freeze({ U: 0, D: 1, F: 2, B: 3, R: 4, L: 5 });
const CORNER_ORD_BY_CUBIE = new Int8Array(CUBIE_COUNT_4).fill(-1);
{
  let ord = 0;
  for (let ci = 0; ci < CUBIE_COUNT_4; ci++) {
    if (SOLVED_CUBIES_4[ci].kind === 'corner') CORNER_ORD_BY_CUBIE[ci] = ord++;
  }
}
const CORNER_FACELET_DEST_72 = new Uint8Array(8 * 24 * 6);
const FACELET72_CUBIE_IDX = new Uint8Array(72);
const FACELET72_DIR_CODE = new Uint8Array(24);
for (let i = 0; i < 72; i++) {
  FACELET72_CUBIE_IDX[i] = FACELET72_SLOTS[i].ci;
  if (i < 24) FACELET72_DIR_CODE[i] = DIR_CODE_4[FACELET72_SLOTS[i].dir];
}
{
  const DIRS = ['U', 'D', 'F', 'B', 'R', 'L'];
  for (let dstCi = 0; dstCi < CUBIE_COUNT_4; dstCi++) {
    const ord = CORNER_ORD_BY_CUBIE[dstCi];
    if (ord < 0) continue;
    const dstPosKey = posKey3(SOLVED_CUBIES_4[dstCi].home);
    for (let r = 0; r < 24; r++) {
      const rotMat = CUBE_SYMMETRIES_4[r].mat;
      for (let d = 0; d < 6; d++) {
        const newN = applyMat3Simple(rotMat, FACE_NORMAL_BY_DIR[DIRS[d]]);
        const newDir = DIR_BY_NORMAL_KEY.get(newN.join(','));
        const target = CORNER_FACELET_IDX.get(`${dstPosKey}:${newDir}`);
        CORNER_FACELET_DEST_72[(ord * 24 + r) * 6 + d] = target ?? 0;
      }
    }
  }
}

export function compactStateToPerm72(state) {
  const perm = new Uint8Array(72);
  const p = state.perm;
  const r = state.rot;

  for (let i = 0; i < 24; i++) {
    const ci = FACELET72_CUBIE_IDX[i];
    const dstOrd = CORNER_ORD_BY_CUBIE[p[ci]];
    perm[i] = CORNER_FACELET_DEST_72[(dstOrd * 24 + r[ci]) * 6 + FACELET72_DIR_CODE[i]];
  }
  for (let i = 24; i < 48; i++) {
    perm[i] = WING_TO_PT72[p[FACELET72_CUBIE_IDX[i]]];
  }
  for (let i = 48; i < 72; i++) {
    perm[i] = CENTER_TO_PT72[p[FACELET72_CUBIE_IDX[i]]];
  }
  return perm;
}

function mul72(a, b) {
  const o = new Uint8Array(72);
  for (let i = 0; i < 72; i++) o[i] = b[a[i]];
  return o;
}

function inv72(a) {
  const o = new Uint8Array(72);
  for (let i = 0; i < 72; i++) o[a[i]] = i;
  return o;
}

// Conjugation g^-1 * x * g (matches conjugateCompactSym4: perm[g[i]] = g[x[i]])
function conj72(g, gInv, x) {
  const o = new Uint8Array(72);
  for (let i = 0; i < 72; i++) o[i] = g[x[gInv[i]]];
  return o;
}

const SYM_PERM72 = CUBE_SYMMETRIES_4.map((sym) => {
  const m = sym.mat;
  const fMap = sym.faceMap;
  const perm = new Uint8Array(72);
  for (let i = 0; i < 72; i++) {
    const slot = FACELET72_SLOTS[i];
    const np = applyMat3Simple(m, slot.pos);
    const dstCi = CUBIE_INDEX_BY_KEY_4.get(posKey3(np));
    if (slot.kind === 'corner') {
      perm[i] = CORNER_FACELET_IDX.get(`${posKey3(np)}:${fMap[slot.dir]}`);
    } else if (slot.kind === 'wing') {
      perm[i] = WING_TO_PT72[dstCi];
    } else {
      perm[i] = CENTER_TO_PT72[dstCi];
    }
  }
  return { p: perm, inv: inv72(perm) };
});

/**
 * Exact Schreier-Sims BSGS on n points (adapted for 72-point 4x4x4 groups).
 */
export function createStageBSGS(n, fixedBase = null) {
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

  // Support bitmasks: 32-bit word chunks covering up to n points (3 words for n = 72)
  const maskWords = Math.ceil(n / 32);
  const computeMask = (p) => {
    const m = new Int32Array(maskWords);
    for (let i = 0; i < n; i++) {
      if (p[i] !== i) m[i >> 5] |= 1 << (i & 31);
    }
    return m;
  };
  const idMask = new Int32Array(maskWords);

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
              // supp(u) ∩ supp(g) = ∅ => u*g*u^-1 = g ∈ G^(lvl+1)
              const gm = gMList[gi];
              let overlap = 0;
              for (let w = 0; w < maskWords; w++) overlap |= um[w] & gm[w];
              if (overlap === 0) continue;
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
      let added = false;
      let pending = 0;
      for (let i = 0; i < rawGens.length; i++) {
        const { rem, dropLvl } = siftInPlace(rawGens[i]);
        if (!isId(rem)) {
          insertGen(dropLvl, rem);
          added = true;
          pending++;
          if (pending >= 3) {
            close();
            pending = 0;
          }
        }
      }
      if (pending > 0) close();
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

/**
 * Build the transposition generators of the indistinguishable center subgroup
 * K_orbit <= (S_4)^6 for a given 4x4x4 decomposition, grouped by
 * `(piece.groupKey, face, G-orbit)` so K factors as an exact direct product
 * across stages and never introduces phantom transpositions between disjoint G-orbits.
 */
function buildIndistCenterGens72(decomp, orbitRoot = null) {
  const byGroupFace = new Map();
  for (let ci = 0; ci < CUBIE_COUNT_4; ci++) {
    if (decomp.freeCenterFlags[ci] !== 1) continue;
    const p = decomp.pieceByCubieIdx[ci];
    const pt = CENTER_TO_PT72[ci];
    const orb = orbitRoot ? orbitRoot[pt] : 0;
    const key = `${p ? p.groupKey : 'centers'}:${CENTER_HOME_FACE_4[ci]}:${orb}`;
    let list = byGroupFace.get(key);
    if (!list) {
      list = [];
      byGroupFace.set(key, list);
    }
    list.push(pt);
  }
  const gens = [];
  for (const pts of byGroupFace.values()) {
    for (let i = 1; i < pts.length; i++) {
      const p = new Uint8Array(72);
      for (let k = 0; k < 72; k++) p[k] = k;
      p[pts[0]] = pts[i];
      p[pts[i]] = pts[0];
      gens.push(p);
    }
  }
  return gens;
}

const CUBIE_TO_PTS72 = Array.from({ length: CUBIE_COUNT_4 }, (_, ci) => {
  const k = CUBIE_KIND_CODE_4[ci];
  if (k === 1) return [WING_TO_PT72[ci]];
  if (k === 2) return [CENTER_TO_PT72[ci]];
  const out = [];
  for (let pt = 0; pt < 24; pt++) {
    if (FACELET72_CUBIE_IDX[pt] === ci) out.push(pt);
  }
  return out;
});

function buildStagePoints72(decomp, orbitRoot = null) {
  const byStage = {};
  const indistOrderByStage = {};
  const stageFaceOrbitCounts = new Map();
  for (let i = 0; i < decomp.pieces.length; i++) {
    const p = decomp.pieces[i];
    const gk = p.groupKey;
    if (!byStage[gk]) byStage[gk] = [];
    for (let j = 0; j < p.cubieIndices.length; j++) {
      const ci = p.cubieIndices[j];
      const pts = CUBIE_TO_PTS72[ci];
      for (let k = 0; k < pts.length; k++) byStage[gk].push(pts[k]);
      if (decomp.freeCenterFlags[ci] === 1) {
        const orb = orbitRoot ? orbitRoot[CENTER_TO_PT72[ci]] : 0;
        const key = `${gk}:${CENTER_HOME_FACE_4[ci]}:${orb}`;
        stageFaceOrbitCounts.set(key, (stageFaceOrbitCounts.get(key) || 0) + 1);
      }
    }
  }
  const fact = [1n, 1n, 2n, 6n, 24n];
  for (const gk of Object.keys(byStage)) indistOrderByStage[gk] = 1n;
  for (const [key, cnt] of stageFaceOrbitCounts.entries()) {
    if (cnt <= 1) continue;
    const gk = key.slice(0, key.lastIndexOf(':', key.lastIndexOf(':') - 1));
    if (indistOrderByStage[gk] !== undefined) {
      indistOrderByStage[gk] *= fact[cnt];
    }
  }
  return { byStage, indistOrderByStage };
}

// --- Stage Role Classification & Curation ---

function classifyStageRole4(ge) {
  const crossCycles = ge.sameFaceFlags
    ? ge.cycles.filter((_, i) => !ge.sameFaceFlags[i])
    : ge.cycles;
  const activeCycles = crossCycles.length > 0 ? crossCycles : ge.cycles;
  const cycLens = activeCycles.map((c) => c.length);
  const inPlace = ge.inPlace.length;

  if (cycLens.length === 0 && inPlace > 0) {
    return ge.kind === 'corner' ? 'twist' : 'orient';
  }
  if (cycLens.length === 1 && cycLens[0] === 3 && inPlace === 0) return '3-cycle';
  if (cycLens.length === 1 && cycLens[0] === 2 && inPlace === 0) return 'swap';
  if (cycLens.length === 2 && cycLens[0] === 2 && cycLens[1] === 2 && inPlace === 0) {
    return '2+2 swap';
  }
  return 'cycle';
}

function formatGroupEffectSummary4(ge) {
  const parts = [];
  if (ge.cycles.length > 0) {
    parts.push(
      ge.cycles.map((c) => `(${c.length === 2 ? c.join(' ↔ ') : c.join(' → ')})`).join(' '),
    );
  }
  if (ge.inPlace.length > 0) {
    const verb = ge.kind === 'corner' ? 'twist' : 'orient';
    parts.push(`${verb} ${ge.inPlace.join(', ')}`);
  }
  return parts.join(' · ');
}

function pieceOuterAxisMask4(p) {
  let minX = 4, maxX = -4, minY = 4, maxY = -4, minZ = 4, maxZ = -4;
  for (let i = 0; i < p.cubieIndices.length; i++) {
    const [x, y, z] = SOLVED_CUBIES_4[p.cubieIndices[i]].home;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  let mask = 0;
  if (minX === maxX && Math.abs(minX) === 3) mask |= 1;
  if (minY === maxY && Math.abs(minY) === 3) mask |= 2;
  if (minZ === maxZ && Math.abs(minZ) === 3) mask |= 4;
  return mask;
}

function isPieceSelfOrientable4(p) {
  if (p.kind === 'corner') return true;
  if (p.kind !== 'block' || p.isPureCenterBlock) return false;
  const set = new Set(p.cubieIndices);
  for (let r = 1; r < 24; r++) {
    const m = PROPER_ROTATIONS_4[r].mat;
    let ok = true;
    for (let i = 0; i < p.cubieIndices.length; i++) {
      const [x, y, z] = SOLVED_CUBIES_4[p.cubieIndices[i]].home;
      const nx = m[0][0] * x + m[0][1] * y + m[0][2] * z;
      const ny = m[1][0] * x + m[1][1] * y + m[1][2] * z;
      const nz = m[2][0] * x + m[2][1] * y + m[2][2] * z;
      const dst = CUBIE_INDEX_BY_KEY_4.get(`${nx},${ny},${nz}`);
      if (dst === undefined || !set.has(dst)) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

function classifyCycleReorientation4(chain, state) {
  if (!chain || chain.length < 2) return null;
  const p0 = chain[0];
  if (p0.kind !== 'block' || p0.isPureCenterBlock) return null;
  if (!isPieceSelfOrientable4(p0)) return null;

  // 1. Check coplanar 2-axis swap (symmetry-invariant edge-block flip detector)
  const mask0 = pieceOuterAxisMask4(p0);
  const pop = ((mask0 & 1) ? 1 : 0) + ((mask0 & 2) ? 1 : 0) + ((mask0 & 4) ? 1 : 0);
  const isTwoFace = pop === 2;
  if (isTwoFace && chain.every((p) => pieceOuterAxisMask4(p) === mask0)) {
    const axes = [];
    if (mask0 & 1) axes.push(0);
    if (mask0 & 2) axes.push(1);
    if (mask0 & 4) axes.push(2);
    const [axA, axB] = axes;
    for (let i = 0; i < chain.length; i++) {
      const m = PROPER_ROTATIONS_4[state.rot[chain[i].anchorCubieIdx]].mat;
      if (m[axB][axA] !== 0) return 'flips';
    }
  }

  // 2. Check cycle order > piece cycle length (100% symmetry-invariant net reorientation)
  const pL = powerCompact4(state, chain.length);
  for (let i = 0; i < p0.cubieIndices.length; i++) {
    const ci = p0.cubieIndices[i];
    if (pL.perm[ci] !== ci || pL.rot[ci] !== 0) {
      return isTwoFace ? 'flips' : 'reorient';
    }
  }
  return null;
}

function isSameFaceCenterChain4(chain) {
  if (!chain || chain.length < 2) return false;
  const f0 = CENTER_HOME_FACE_4[chain[0].anchorCubieIdx];
  for (let i = 1; i < chain.length; i++) {
    if (CENTER_HOME_FACE_4[chain[i].anchorCubieIdx] !== f0) return false;
  }
  return true;
}

/**
 * Human-readable headline for a 4x4x4 stage algorithm card (supports live
 * inversion and symmetry remapping via `nameMap` / `mirrorTwists`).
 */
export function formatStageHeadline4(
  ge,
  meta,
  inverted = false,
  { nameMap = null, mirrorTwists = false } = {},
) {
  const mapName = (n) => (nameMap && nameMap[n] ? nameMap[n] : n);
  const nounSing = meta?.singularLabel || 'piece';
  const nounPlur = meta?.pluralLabel || 'pieces';
  const noun = (k) => (k === 1 ? nounSing : nounPlur);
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

    let cycHeadline = '';
    if (primaryCycles.length === 1 && primaryCycles[0].length === 2) {
      const [a, b] = primaryCycles[0].map(mapName);
      cycHeadline = `Swaps ${nounPlur} ${a} ↔ ${b}`;
    } else if (
      primaryCycles.length === 2 &&
      primaryCycles[0].length === 2 &&
      primaryCycles[1].length === 2
    ) {
      const [a, b] = primaryCycles[0].map(mapName);
      const [c, d] = primaryCycles[1].map(mapName);
      cycHeadline = `Swaps ${nounPlur} ${a} ↔ ${b} and ${c} ↔ ${d}`;
    } else if (primaryCycles.length === 1 && primaryCycles[0].length === 3) {
      const raw = primaryCycles[0].map(mapName);
      const seq = inverted ? [raw[0], raw[2], raw[1]] : raw;
      cycHeadline = `3-cycles ${nounPlur} ${seq.join(' → ')}`;
    } else {
      const cycText = primaryCycles
        .map((c) => {
          const mapped = c.map(mapName);
          const seq = inverted && mapped.length > 2 ? [mapped[0], ...mapped.slice(1).reverse()] : mapped;
          return `(${seq.length === 2 ? seq.join(' ↔ ') : seq.join(' → ')})`;
        })
        .join(' ');
      cycHeadline = `Cycles ${nounPlur} ${cycText}`;
    }

    if (extraSameCycles.length > 0) {
      const sameText = extraSameCycles
        .map((c) => {
          const mapped = c.map(mapName);
          const seq = inverted && mapped.length > 2 ? [mapped[0], ...mapped.slice(1).reverse()] : mapped;
          return seq.length === 2 ? seq.join(' ↔ ') : seq.join(' → ');
        })
        .join(', ');
      cycHeadline += ` (+ same-face ${sameText})`;
    } else if (ge.cycleReorientKind) {
      cycHeadline += ge.cycleReorientKind === 'flips' ? ' (with flips)' : ' (with reorientation)';
    }

    parts.push(cycHeadline);
  }

  if (ge.inPlace.length > 0) {
    const names = ge.inPlace.map((n) => {
      const mn = mapName(n);
      const tw = ge.cornerTwists && ge.cornerTwists[n];
      if (!tw) return mn;
      const flip = Boolean(inverted) !== Boolean(mirrorTwists);
      const eff = flip ? (3 - tw) % 3 : tw;
      return eff === 1 ? `${mn} ↻` : `${mn} ↺`;
    });
    const verb = ge.kind === 'corner' ? 'Twists' : 'Reorients';
    parts.push(`${verb} ${names.length} ${noun(names.length)} in place (${names.join(', ')})`);
  }

  return parts.join('; ') || `Affects ${nounPlur}`;
}

function createPerm72Expander(autSymIds, easySetupMoves) {
  const autSyms =
    autSymIds && autSymIds.length > 0
      ? autSymIds.map((id) => SYM_PERM72[id])
      : [SYM_PERM72[0]];
  const easyPerms = (easySetupMoves || []).map((mv) => {
    const p = compactStateToPerm72(getCompactStateAfterMoves4([mv]));
    return { p, inv: inv72(p) };
  });

  return function expand(basePerm) {
    const out = [];
    for (let i = 0; i < autSyms.length; i++) {
      const s = autSyms[i];
      const sp = conj72(s.p, s.inv, basePerm);
      out.push(sp);
      for (let j = 0; j < easyPerms.length; j++) {
        const e = easyPerms[j];
        out.push(conj72(e.p, e.inv, sp));
      }
    }
    return out;
  };
}

/**
 * Curate concise, complete stage-by-stage algorithms for any chosen `stageOrder`
 * on a built 4x4x4 guideData object.
 */
export function curateStages4(guideData, stageOrder, options = {}) {
  const { skipGroupClosure = false, evalContext = null } = options;
  if (!guideData || guideData.status !== 'ready') return [];

  const { stageMeta, candidates, autSymIds, easySetupMoves, indistCenterGens } = guideData;
  const needAutoSolved = !skipGroupClosure || Boolean(evalContext);
  let expander = null;
  if (needAutoSolved) {
    if (evalContext?.expander) {
      expander = evalContext.expander;
    } else {
      expander = createPerm72Expander(autSymIds, easySetupMoves);
      if (evalContext) evalContext.expander = expander;
    }
  }

  const stages = [];
  const earlierKeys = new Set();

  for (let sIdx = 0; sIdx < stageOrder.length; sIdx++) {
    const stageKey = stageOrder[sIdx];
    const meta = stageMeta[stageKey];
    const laterKeys = new Set(stageOrder.slice(sIdx + 1));

    // On 4x4x4 (no fixed centers), if Stage 1 is a single piece whose reachable
    // in-place orientations are all realized by proper whole-cube rotations in Aut(cube),
    // the solver can simply hold that piece as their reference (0 moves needed).
    if (sIdx === 0 && meta.freeRegripSymIds && meta.freeRegripSymIds.length > 1) {
      stages.push({
        stageKey,
        title: meta.groupLabel,
        label: meta.groupLabel,
        kind: meta.kind,
        movableCount: meta.movableCount,
        totalCount: meta.totalCount,
        stuckNames: meta.stuckNames,
        note: `Orient by holding this ${meta.singularLabel} as your reference — rotating the whole cube preserves this shape, so no algorithm is needed.`,
        isCoupled: false,
        solvedAutomatically: true,
        isFreeRegrip: true,
        regripSymIds: meta.freeRegripSymIds,
        poolUncoveredCount: 0,
        algorithms: [],
        eligiblePool: [],
        shortParityAlt: null,
        bsgsMissing: 0,
      });
      earlierKeys.add(stageKey);
      continue;
    }

    // Eligible candidates: affect `stageKey`, do NOT affect any earlier stage!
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
      if (!disturbsEarlier) {
        eligible.push(c);
      }
    }

    // Score eligible candidates for this stage:
    // prefer fewer disturbed later groups, pure/clean role, smaller affected count, lower cost
    const scored = eligible.map((c) => {
      const ge = c.groupEffects[stageKey];
      const tag = classifyStageRole4(ge);
      let disturbedLater = 0;
      const disturbedLaterNames = [];
      for (const lk of laterKeys) {
        if (c.groupEffects[lk] && c.groupEffects[lk].affectedCount > 0) {
          disturbedLater++;
          disturbedLaterNames.push(stageMeta[lk]?.groupLabel?.toLowerCase() || lk);
        }
      }
      const isPureStage = disturbedLater === 0;
      const invGe = c.invGroupEffects?.[stageKey] || null;
      const headline = formatStageHeadline4(ge, meta, false);
      const invHeadline = invGe
        ? formatStageHeadline4(invGe, meta, false)
        : formatStageHeadline4(ge, meta, true);
      const sideEffectNote =
        disturbedLaterNames.length > 0
          ? `Also disturbs later ${disturbedLaterNames.join(' & ')}`
          : null;
      const isSelfInverse =
        !invGe &&
        (ge.inPlace.length === 0 || Boolean(ge.inPlaceSelfInverse)) &&
        ge.cycles.every((cyc) => cyc.length <= 2);
      const roleRank =
        tag === '3-cycle' || tag === 'swap'
          ? 0
          : tag === '2+2 swap'
            ? 1
            : tag === 'twist' || tag === 'orient'
              ? 2
              : 3;
      const effectiveAffected = ge.sameFaceFlags
        ? ge.cycles.reduce((acc, cyc, idx) => acc + (ge.sameFaceFlags[idx] ? 0 : cyc.length), ge.inPlace.length)
        : ge.affectedCount;
      const score =
        disturbedLater * 4 +
        roleRank * 8 +
        effectiveAffected * 3.5 +
        c.cost * 0.5 +
        c.rawMoves.length * 0.85;
      return {
        ...c,
        tag,
        isPure: isPureStage,
        isPureStage,
        disturbedLater,
        headline,
        invHeadline,
        sideEffectNote,
        isSelfInverse,
        stageEffect: formatGroupEffectSummary4(ge),
        stageScore: score,
      };
    });

    scored.sort((a, b) => a.stageScore - b.stageScore || a.rawMoves.length - b.rawMoves.length);

    const picked = [];
    const pickedSet = new Set();
    const pick = (cand) => {
      if (pickedSet.has(cand.exprText)) return false;
      pickedSet.add(cand.exprText);
      picked.push(cand);
      return true;
    };

    // 1. Pick best primary mover (3-cycle / swap / 2+2 swap / cycle)
    const primaryMover = scored.find(
      (c) => c.tag === '3-cycle' || c.tag === 'swap' || c.tag === '2+2 swap' || c.tag === 'cycle',
    );
    if (primaryMover) pick(primaryMover);

    // 1b. If the primary mover is a 2+2 swap or multi-cycle, surface an explicit 3-cycle
    // above the fold when available so solvers don't have to derive 3-cycles by hand.
    if (
      primaryMover &&
      primaryMover.tag !== '3-cycle' &&
      primaryMover.tag !== 'swap' &&
      meta.movableCount >= 3
    ) {
      const clean3Cycle = scored.find(
        (c) => c.tag === '3-cycle' && c.rawMoves.length <= 45 && !pickedSet.has(c.exprText),
      );
      if (clean3Cycle) pick(clean3Cycle);
    }

    // 2. If stage is odd-permutation capable (wings, corners, blocks), ensure an odd mover is picked!
    // Balance raw length, structured trigger cost, and affected piece count so clean
    // surgical 2-swaps (especially same-dedge wing flips like DFl <-> DFr) beat messy
    // 6-piece triple swaps, while 1-4m Cage-order shortcuts (like `2R` or `Fw2 U Fw2`)
    // still win when centers come later.
    let shortParityAlt = null;
    const hasOddInEligible = scored.some((c) => c.oddByGroup[stageKey]);
    const hasOddPicked = picked.some((c) => c.oddByGroup[stageKey]);
    if (hasOddInEligible && !hasOddPicked) {
      const oddCands = scored.filter((c) => c.oddByGroup[stageKey]);
      const isSameDedgeWingFlip = (c) => {
        if (stageKey !== 'wings' || c.tag !== 'swap') return false;
        const cyc = c.groupEffects[stageKey]?.cycles?.[0];
        return cyc && cyc.length === 2 && cyc[0].slice(0, 2) === cyc[1].slice(0, 2);
      };
      const oddScore = (c) =>
        c.groupEffects[stageKey].affectedCount * 12 +
        c.cost * 0.5 +
        c.rawMoves.length * 0.85 +
        c.disturbedLater * 4 -
        (c.rawMoves.length <= 4 ? 35 : 0) -
        (isSameDedgeWingFlip(c) ? 10 : 0);
      oddCands.sort((a, b) => oddScore(a) - oddScore(b) || a.rawMoves.length - b.rawMoves.length);
      if (oddCands[0]) {
        const chosen = oddCands[0];
        const aff = chosen.groupEffects[stageKey].affectedCount;
        const reorderTip =
          sIdx > 0 && (chosen.rawMoves.length >= 24 || (aff >= 4 && chosen.rawMoves.length >= 15))
            ? ' Tip: moving this stage earlier with ↑ may yield a shorter parity fix.'
            : '';
        pick({
          ...chosen,
          isParityFix: true,
          parityNote:
            (aff <= 2
              ? 'Fixes odd parity (3-cycles alone stay even).'
              : 'Fixes odd parity (3-cycles alone stay even; use before placing pieces or clean up with 3-cycles).') +
            reorderTip,
        });

        // If a much shorter multi-piece parity shortcut also exists, surface it first in "+ show more"
        const shortestOdd = oddCands
          .slice()
          .sort(
            (a, b) =>
              a.rawMoves.length - b.rawMoves.length ||
              a.groupEffects[stageKey].affectedCount - b.groupEffects[stageKey].affectedCount,
          )[0];
        if (
          shortestOdd &&
          shortestOdd.exprText !== chosen.exprText &&
          shortestOdd.rawMoves.length <= chosen.rawMoves.length * 0.65
        ) {
          shortParityAlt = {
            ...shortestOdd,
            isParityFix: true,
            parityNote: 'Shorter odd-parity shortcut (best used before placing remaining pieces).',
          };
        }
      }
    }

    // 3. If stage has pure orientation algs (corners / orientable blocks), pick best one
    const bestOri = scored.find((c) => c.tag === 'twist' || c.tag === 'orient');
    if (bestOri) pick(bestOri);

    // 4. Pick secondary distinct movers while uncovered easy-setup classes remain (up to 3 algs)
    if (picked.length < 3) {
      const coveredClasses = new Set();
      const easyMap = meta.easyClassByName || {};
      const recordCov = (c) => {
        const ge = c.groupEffects[stageKey];
        for (const cyc of ge.cycles) {
          for (const n of cyc) coveredClasses.add(easyMap[n] ?? n);
        }
        for (const n of ge.inPlace) coveredClasses.add(easyMap[n] ?? n);
      };
      for (const p of picked) recordCov(p);

      // Prefer candidates that reach uncovered easy-setup classes
      while (picked.length < 3) {
        const bridging = scored.find((c) => {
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
        if (!bridging) break;
        pick(bridging);
        recordCov(bridging);
      }
    }

    // 4b. If multiple physical 1-move setup orbits exist (ignoring mirror symmetries),
    // promote a short 3-cycle that bridges two distinct physical orbits when none is picked yet!
    if (meta.moveClassByName && picked.length > 0 && picked.length < 4 && stageKey === 'wings') {
      const mMap = meta.moveClassByName;
      const orbitIdsOf = (alg) => {
        const s = new Set();
        const ge = alg.groupEffects[stageKey];
        if (!ge) return s;
        for (const cyc of ge.cycles) for (const n of cyc) if (mMap[n] !== undefined) s.add(mMap[n]);
        return s;
      };
      const hasMultiOrbit3Cycle = picked.some((a) => a.tag === '3-cycle' && orbitIdsOf(a).size >= 2);
      if (!hasMultiOrbit3Cycle) {
        const bridge3 = scored.find(
          (c) => !pickedSet.has(c.exprText) && c.tag === '3-cycle' && c.rawMoves.length <= 12 && orbitIdsOf(c).size >= 2,
        );
        if (bridge3) pick(bridge3);
      }
    }

    // 5. Fallback if no stage-preserving algorithm exists: check via exact 72-point
    // BSGS whether stabilizing all earlier stages automatically solves this stage
    // visually (modulo K_stage) vs truly coupled.
    let isCoupled = false;
    let solvedAutomatically = false;
    if (picked.length === 0) {
      const anyCandidateTouches = candidates.some(
        (c) => c.groupEffects[stageKey] && c.groupEffects[stageKey].affectedCount > 0,
      );
      if (anyCandidateTouches) {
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
            let stagePts72 = evalContext?.stagePts72 || null;
            if (!stagePts72) {
              stagePts72 = buildStagePoints72(
                guideData.decomp,
                guideData.orbitRoot || null,
              );
              if (evalContext) evalContext.stagePts72 = stagePts72;
            }
            const { byStage, indistOrderByStage } = stagePts72;
            const baseOrder = [];
            const seenPts = new Uint8Array(72);
            const pushStagePts = (gk) => {
              const pts = byStage[gk];
              if (!pts) return;
              for (let i = 0; i < pts.length; i++) {
                const pt = pts[i];
                if (!seenPts[pt]) {
                  seenPts[pt] = 1;
                  baseOrder.push(pt);
                }
              }
            };
            for (const ek of earlierKeys) pushStagePts(ek);
            const earlierEnd = baseOrder.length;
            pushStagePts(stageKey);
            const stageEnd = baseOrder.length;
            if (earlierEnd > 0 && stageEnd > earlierEnd) {
              for (let pt = 0; pt < 72; pt++) {
                if (!seenPts[pt]) baseOrder.push(pt);
              }
              const bsgsG = createStageBSGS(72, baseOrder);
              bsgsG.addGenerators(indistCenterGens);
              let allGens = evalContext?.allGens || null;
              if (!allGens) {
                allGens = [];
                for (let i = 0; i < candidates.length; i++) {
                  const exp = expander(candidates[i].perm72);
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
            picked.push({
              ...fallback,
              tag: 'coupled',
              isPure: false,
              isPureStage: false,
              disturbedLater: 0,
              headline: formatStageHeadline4(fbGe, meta, false),
              invHeadline: formatStageHeadline4(fbGe, meta, true),
              sideEffectNote: 'Disturbs earlier stages — try reordering this stage earlier with ↑.',
              isSelfInverse: false,
              stageEffect: formatGroupEffectSummary4(fbGe),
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
    } else if (stageKey === 'centers' && sIdx > 0) {
      noteParts.push('Same-color center swaps are treated as solved (standard 4×4×4 color equivalence).');
    }
    if (meta.stuckNames && meta.stuckNames.length > 0) {
      noteParts.push(`Fixed in place: ${meta.stuckNames.join(', ')}.`);
    }

    let poolUncoveredCount = 0;
    if (meta.movableCount >= 2 && !isCoupled && !solvedAutomatically) {
      const easyMap = meta.easyClassByName || {};
      const poolCovered = new Set();
      for (let i = 0; i < scored.length; i++) {
        const ge = scored[i].groupEffects[stageKey];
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
      eligiblePool: scored,
      shortParityAlt,
      bsgsMissing: 0,
    });

    earlierKeys.add(stageKey);
  }

  // Exact 72-point BSGS stage-stabilizer verification & automatic augmentation!
  // Walk backward from the final stage to the first stage: at each stage s,
  // verify that <curated[s..], Aut(cube), easySetups, indistCenterGens> generates
  // EVERY eligible candidate of stage s! Also compare the final suffix group
  // order against the TRUE full reachable group order (modulo K = indistCenterGens)
  // so `trueGroupIndex` (1n = exact 100% completeness) is certified mathematically.
  if (!skipGroupClosure && expander && indistCenterGens) {
    const suffixBSGS = createStageBSGS(72);
    suffixBSGS.addGenerators(indistCenterGens);

    for (let sIdx = stages.length - 1; sIdx >= 0; sIdx--) {
      const stage = stages[sIdx];
      if (stage.solvedAutomatically) continue;
      const addedKeys = new Set(stage.algorithms.map((a) => a.exprText));

      for (let i = 0; i < stage.algorithms.length; i++) {
        const alg = stage.algorithms[i];
        if (alg.tag === 'coupled') continue;
        suffixBSGS.addGenerators(expander(alg.perm72));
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
      for (let i = 0; i < stage.algorithms.length; i++) {
        recordAlgClasses(stage.algorithms[i]);
      }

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

      let added = 0;
      while (added < 12) {
        let bestCand = null;
        let bestScore = Infinity;
        for (let i = 0; i < stage.eligiblePool.length; i++) {
          const cand = stage.eligiblePool[i];
          if (addedKeys.has(cand.exprText)) continue;
          if (suffixBSGS.contains(cand.perm72)) continue;
          const fresh = countNewClasses(cand);
          const score = (cand.rawMoves.length * 0.85 + cand.cost * 0.5) / (1 + fresh * 1.5);
          if (score < bestScore) {
            bestScore = score;
            bestCand = cand;
          }
        }
        if (!bestCand) break;
        stage.algorithms.push(bestCand);
        addedKeys.add(bestCand.exprText);
        suffixBSGS.addGenerators(expander(bestCand.perm72));
        recordAlgClasses(bestCand);
        added++;
      }

      let missing = 0;
      for (let i = 0; i < stage.eligiblePool.length; i++) {
        if (!suffixBSGS.contains(stage.eligiblePool[i].perm72)) missing++;
      }
      stage.bsgsMissing = missing;
    }

    if (stages[0]?.isFreeRegrip && stages[0].regripSymIds) {
      const regripPerms = [];
      for (let i = 0; i < stages[0].regripSymIds.length; i++) {
        const id = stages[0].regripSymIds[i];
        if (id > 0) regripPerms.push(SYM_PERM72[id].p);
      }
      if (regripPerms.length > 0) suffixBSGS.addGenerators(regripPerms);
    }

    const refGroupOrder =
      stages[0]?.isFreeRegrip && stages[0].regripSymIds
        ? guideData.fullGroupOrderWithRegrip?.[stages[0].regripSymIds.join(',')] ||
          guideData.fullGroupOrder
        : guideData.fullGroupOrder;

    if (refGroupOrder && refGroupOrder > 0n) {
      const curOrder = suffixBSGS.orderFrom(0);
      const trueGroupIndex =
        curOrder > 0n && refGroupOrder % curOrder === 0n
          ? refGroupOrder / curOrder
          : 0n;
      for (let i = 0; i < stages.length; i++) {
        stages[i].trueGroupIndex = trueGroupIndex;
      }
    }
  }

  // Attach human-friendly per-stage setup moves & commutator variation tips
  if (!skipGroupClosure) {
    const SLICE_COMM_RE_4 = /\[(?:2[UDFBRL][2']?,\s*[^,\]]+|[^,\]]+,\s*2[UDFBRL][2']?)\]/;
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
      .map((id) => CUBE_SYMMETRIES_4[id])
      .filter(Boolean);
    const seenEarlier = new Set();
    for (let sIdx = 0; sIdx < stages.length; sIdx++) {
      const stage = stages[sIdx];
      const sk = stage.stageKey;
      const meta = stageMeta[sk];
      const setupMoves = [];
      const setupMoveDetails = [];
      let commutatorTip = null;
      if (!stage.solvedAutomatically && !stage.isCoupled && stage.movableCount >= 3 && stage.algorithms.length > 0) {
        const isCenterStage = sk === 'centers' || meta?.kind === 'center' || meta?.isPureCenter;
        const earlierCenters = [];
        if (!isCenterStage) {
          for (const ek of seenEarlier) {
            if (ek === 'centers' || stageMeta[ek]?.kind === 'center' || stageMeta[ek]?.isPureCenter) {
              earlierCenters.push(ek);
            }
          }
        }
        const symNameMaps =
          nonIdSyms.length > 0 && meta?.pieceCubieKeysByName
            ? nonIdSyms.map((sym) => ({ sym, map: buildPieceNameSymMap4(meta.pieceCubieKeysByName, sym) }))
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
          (a) => a.tag === '3-cycle' || a.tag === 'swap' || a.tag === '2+2 swap',
        );
        const primarySeed = cleanMovers[0] || stage.algorithms[0];
        const reached = new Set();
        for (const n of namesOf(primarySeed.groupEffects[sk])) {
          reached.add(n);
        }

        // Tier 1: ALL distinct 1-move shape-preserving setups directly from easySetupMoves
        const used1Base = new Set();
        const oneMoveCycles = [];
        const easyList = guideData.easySetupMoves || [];
        const easySet = new Set(easyList);
        for (let i = 0; i < easyList.length; i++) {
          const mv = easyList[i];
          const base = mv.replace(/[2']$/, '');
          if (used1Base.has(base)) continue;
          const disp = easySet.has(base) ? base : mv;
          used1Base.add(base);
          if (!guideData.decomp) continue;
          const pa1 = analyzeCompactPieceState4(getCompactStateAfterMoves4([disp]), guideData.decomp);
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
        // images like D 2B' D' cover pieces missed by symmetry-deduplicated candidates!)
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
            const symMoves = applySymmetryToSequence4(c.rawMoves, sym);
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
        if (stage.algorithms.some((a) => a.tag !== 'coupled' && SLICE_COMM_RE_4.test(a.exprText))) {
          tipParts.push(
            'On [A, B] slice commutators, changing the single-slice turn (e.g. 2U ↔ 2U\' ↔ 2U2) cycles other pieces in the same slice ring.',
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

  return stages.map(({ eligiblePool, shortParityAlt, ...rest }) => {
    if (rest.solvedAutomatically) {
      return { ...rest, extraAlgorithms: [] };
    }
    const shownExprs = new Set(rest.algorithms.map((a) => a.exprText));
    const extras = [];
    if (shortParityAlt && !shownExprs.has(shortParityAlt.exprText)) {
      extras.push(shortParityAlt);
      shownExprs.add(shortParityAlt.exprText);
    }
    for (let i = 0; i < eligiblePool.length && extras.length < 8; i++) {
      const c = eligiblePool[i];
      if (!shownExprs.has(c.exprText)) {
        extras.push(c);
        shownExprs.add(c.exprText);
      }
    }
    return { ...rest, extraAlgorithms: extras };
  });
}

// --- Stage Order Optimization (Cage-Aware!) ---

function generatePermutations(arr) {
  if (arr.length <= 1) return [arr.slice()];
  const result = [];
  for (let i = 0; i < arr.length; i++) {
    const rest = generatePermutations([...arr.slice(0, i), ...arr.slice(i + 1)]);
    for (let j = 0; j < rest.length; j++) {
      result.push([arr[i], ...rest[j]]);
    }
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

function chooseBestStageOrder4(naturalOrder, guideData) {
  if (naturalOrder.length <= 1) {
    return { bestOrder: naturalOrder, rankedOrders: [naturalOrder] };
  }

  const naturalIndex = new Map(naturalOrder.map((k, i) => [k, i]));
  const { stageMeta, candidates } = guideData;

  const evalContext = { autoSolvedCache: new Map() };
  const scoreCache = new Map();
  let evalCount = 0;

  const evalOrder = (ord) => {
    const key = ord.join('\0');
    const cached = scoreCache.get(key);
    if (cached) return cached;
    evalCount++;
    const stages = curateStages4(guideData, ord, { skipGroupClosure: true, evalContext });
    let coupled = 0;
    let bigCoupled = 0;
    let missingOddParity = 0;
    let uncoveredMovable = 0;
    let totalRaw = 0;
    let maxRaw = 0;
    let totalAlgs = 0;

    // Check GF(2) suffix parity coverage across all stages (catches Reduction order
    // losing odd wing parity after solving centers first!)
    const globalHasOdd = {};
    for (let i = 0; i < ord.length; i++) {
      const gk = ord[i];
      if (gk === 'centers') continue; // Free centers are always even modulo same-color swaps
      globalHasOdd[gk] = candidates.some((c) => c.oddByGroup[gk]);
    }

    for (let i = 0; i < stages.length; i++) {
      const s = stages[i];
      if (s.isCoupled) {
        coupled++;
        if (s.movableCount >= 3) bigCoupled++;
      } else {
        // Check if stage has odd parity globally but NO odd-parity alg in this stage!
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

  if (naturalOrder.length <= 5) {
    const perms = generatePermutations(naturalOrder);
    const scored = perms.map((ord) => ({ ord, sc: evalOrder(ord) }));
    scored.sort((a, b) => compareScore(a.sc, b.sc));
    return {
      bestOrder: scored[0].ord,
      rankedOrders: scored.map((x) => x.ord),
    };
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

  // For >5 stages with remaining defects, run multi-start relocation hill climbing to dodge plateaus
  const isCenterLike = (k) => k === 'centers' || Boolean(stageMeta[k]?.isMonoCenter);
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

// --- Main Entry Point: buildGuideData4 ---

/**
 * Synthesize structured solving guide data for any bandaged 4x4x4 cube.
 */
export function buildGuideData4(inputCube, options = {}) {
  const { depth = 'deep', onProgress = null } = options;
  const isDeep = depth !== 'fast';
  const cube = closeImpliedBonds4(inputCube);
  const decomp = decomposeBandagedPieces4(cube);

  if (getUnblockedCuts4(cube).length === 0) {
    return {
      status: 'locked',
      cubeHex: formatCubeHex4(cube),
      decomp,
      defaultStageOrder: [],
      candidates: [],
      baseLoopCount: 0,
      reason: 'All 9 cuts are blocked — no turns are possible on this 4×4×4 cube.',
    };
  }

  const budget = isDeep
    ? {
        bfsMaxNodes: 90_000,
        bfsTargetLoops: 650,
        randomTrials: 120,
        randomMaxLen: 16,
        basePoolLimit: 220,
        commLimit: 150,
        commInvLimit: 80,
        prodLimit: 90,
        prodInvLimit: 55,
        nestedBaseLimit: 75,
        nestedCleanLimit: 60,
      }
    : {
        bfsMaxNodes: 8_000,
        bfsTargetLoops: 110,
        randomTrials: 24,
        randomMaxLen: 12,
        basePoolLimit: 85,
        commLimit: 60,
        commInvLimit: 30,
        prodLimit: 36,
        prodInvLimit: 24,
        nestedBaseLimit: 32,
        nestedCleanLimit: 24,
      };

  const {
    loops: harvested,
    exploredShapes,
    fullyExplored,
  } = harvestBaseLoops4(cube, decomp, {
    ...budget,
    onProgress,
  });

  if (harvested.length === 0) {
    if (fullyExplored) {
      return {
        status: 'trivial',
        cubeHex: formatCubeHex4(cube),
        decomp,
        defaultStageOrder: [],
        candidates: [],
        baseLoopCount: 0,
        exploredShapes,
        reason: `Restoring cubeshape solves this 4×4×4 puzzle completely (explored all ${exploredShapes.toLocaleString()} reachable shapes).`,
      };
    }
    return {
      status: 'no_loops',
      cubeHex: formatCubeHex4(cube),
      decomp,
      defaultStageOrder: [],
      candidates: [],
      baseLoopCount: 0,
      exploredShapes,
      reason: 'No non-trivial shape-preserving 4×4×4 sequences found within the search budget.',
    };
  }

  // Track empirically movable pieces
  const movedPieceIds = new Set();
  for (let i = 0; i < harvested.length; i++) {
    const pa = analyzeCompactPieceState4(harvested[i].state, decomp);
    for (const g of pa.byGroup.values()) {
      for (const ch of g.cycles) for (const p of ch) movedPieceIds.add(p.id);
      for (const p of g.inPlace) movedPieceIds.add(p.id);
    }
  }

  // Stratified basePool selection: ensure every movable piece group and inner
  // slice gets short representatives in basePool.
  harvested.sort((a, b) => a.moves.length - b.moves.length || a.affectedCubies - b.affectedCubies);

  const selectedSet = new Set();
  const selected = [];
  const addToPool = (h) => {
    if (selectedSet.has(h)) return false;
    selectedSet.add(h);
    selected.push(h);
    return true;
  };

  // Pass 0: Prioritize 1-move shape-preserving turns (deduplicating X / X' pairs
  // since commutator synthesis [A, B] & [A, B'] already tests both directions!)
  const seenOneMoveInv = new Set();
  for (let i = 0; i < harvested.length; i++) {
    const h = harvested[i];
    if (h.moves.length !== 1) continue;
    const mv = h.moves[0];
    if (seenOneMoveInv.has(mv)) continue;
    seenOneMoveInv.add(mv);
    seenOneMoveInv.add(oppositeTurn4(mv));
    addToPool(h);
  }

  // Pass 1: Up to 8 shortest loops per movable group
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
    for (let i = 0; i < touching.length && added < 8; i++) {
      if (addToPool(touching[i])) added++;
    }
  }

  // Pass 1b: Compute exact 72-point G-orbits (closed under Aut(cube) conjugation of G!)
  // so K_orbit only swaps indistinguishable centers that actually share a G-orbit,
  // then run BSGS generator-spanning pass over ALL harvested loops.
  const auts = getShapeAutomorphisms4(cube);
  const autSymIds = auts.map((s) => s.id);
  const harvestedPerms = new Array(harvested.length);
  for (let i = 0; i < harvested.length; i++) {
    harvestedPerms[i] = compactStateToPerm72(harvested[i].state);
  }
  const orbParent = new Int32Array(72);
  for (let i = 0; i < 72; i++) orbParent[i] = i;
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
  for (let pi = 0; pi < harvestedPerms.length; pi++) {
    const perm = harvestedPerms[pi];
    for (let si = 0; si < autSymIds.length; si++) {
      const map = SYM_PERM72[autSymIds[si]].p;
      for (let i = 0; i < 72; i++) {
        if (perm[i] !== i) orbUnion(map[i], map[perm[i]]);
      }
    }
  }
  const orbitRoot = new Uint8Array(72);
  for (let i = 0; i < 72; i++) orbitRoot[i] = orbFind(i);

  const indistCenterGens = buildIndistCenterGens72(decomp, orbitRoot);
  const fullBSGS = createStageBSGS(72);
  fullBSGS.addGenerators(indistCenterGens);
  const seedPerms = [];
  for (let i = 0; i < selected.length; i++) {
    seedPerms.push(compactStateToPerm72(selected[i].state));
  }
  fullBSGS.addGenerators(seedPerms);
  for (let i = 0; i < harvested.length; i++) {
    const h = harvested[i];
    if (selectedSet.has(h)) continue;
    const p72 = harvestedPerms[i];
    if (!fullBSGS.contains(p72)) {
      fullBSGS.addGenerators([p72]);
      addToPool(h);
    }
  }
  if (autSymIds.length > 1) {
    const symExp = createPerm72Expander(autSymIds, []);
    const symExtras = [];
    for (let i = 0; i < selected.length; i++) {
      const ex = symExp(compactStateToPerm72(selected[i].state));
      for (let j = 1; j < ex.length; j++) symExtras.push(ex[j]);
    }
    if (symExtras.length > 0) fullBSGS.addGenerators(symExtras);
  }
  const essentialCount = selected.length;

  // Pass 2: Fill remaining slots
  for (let i = 0; i < harvested.length && selected.length < budget.basePoolLimit; i++) {
    addToPool(harvested[i]);
  }

  const basePool = selected.map((h) => ({
    ...h,
    expr: makeBaseExpr4(h.moves),
  }));

  // 1d. Enrich basePool with short 3-move conjugates X · Y · X' of 1-move
  // shape-preserving turns (prioritizing inner-slice conjugates like U' 2L' U
  // and U 2R' U', plus outer conjugates like U R' U').
  // This makes classic 4x4x4 commutators like [2R, U' 2L' U] (8m center 2-swap)
  // and [2L', U R' U'] (8m wing 3-cycle) level-1 commutators!
  const baseKeys = new Set(basePool.map((b) => serializeCompact4(b.state)));
  {
    const oneMove = basePool.filter((b) => b.moves.length === 1);
    const quarterOuter = oneMove.filter(
      (b) => !b.moves[0].endsWith('2') && moveBase4(b.moves[0]).length === 1,
    );
    const setups = quarterOuter.length > 0
      ? quarterOuter
      : oneMove.filter((b) => !b.moves[0].endsWith('2'));

    // Prioritize inner slices (2R..2B) first, then outer turns, then wide turns
    const targets = oneMove.slice().sort((a, b) => {
      const rank = (m) => {
        const mb = moveBase4(m);
        if (mb[0] === '2') return 0;
        if (mb.length === 1) return 1;
        return 2;
      };
      return rank(a.moves[0]) - rank(b.moves[0]);
    });

    const conjExtras = [];
    const maxConj = isDeep ? 64 : 36;
    const seenConjInv = new Set();

    for (let j = 0; j < targets.length && conjExtras.length < maxConj; j++) {
      const y = targets[j];
      const yb = moveBase4(y.moves[0]);
      for (let i = 0; i < setups.length && conjExtras.length < maxConj; i++) {
        const x = setups[i];
        const xb = moveBase4(x.moves[0]);
        if (xb === yb) continue;
        // Try both X Y X' and X' Y X (e.g. U 2L U' AND U' 2L U!)
        for (const dir of [0, 1]) {
          if (conjExtras.length >= maxConj) break;
          const xMv = dir === 0 ? x.moves[0] : oppositeTurn4(x.moves[0]);
          const xInvMv = oppositeTurn4(xMv);
          const moves = simplifySequence4([xMv, y.moves[0], xInvMv]);
          if (moves.length !== 3) continue;
          const mKey = moves.join(' ');
          if (seenConjInv.has(mKey)) continue;
          if (!isLegalShapePreserving4(cube, moves)) continue;
          const xSt = dir === 0 ? x.state : x.invState;
          const xInvSt = dir === 0 ? x.invState : x.state;
          const st = conjugateByCompact4(xSt, y.state, xInvSt);
          const key = serializeCompact4(st);
          if (baseKeys.has(key)) continue;
          baseKeys.add(key);
          seenConjInv.add(mKey);
          seenConjInv.add(invertSequence4(moves).join(' '));
          const pa = analyzeCompactPieceState4(st, decomp);
          if (pa.isIdentity) continue;
          conjExtras.push({
            moves,
            state: st,
            invState: invertCompact4(st),
            affectedCubies: pa.totalAffectedCubies,
            groupsTouched: Array.from(pa.byGroup.keys()).filter(
              (gk) => pa.byGroup.get(gk).affectedCount > 0,
            ),
            expr: makeBaseExpr4(moves),
          });
        }
      }
    }
    // Insert conjugates right after 1-move turns so they land inside commSlice!
    // Never truncate Pass 0 / Pass 1 / Pass 1b essential BSGS spanners.
    const insertPos = basePool.findIndex((b) => b.moves.length > 1);
    if (insertPos === -1) basePool.push(...conjExtras);
    else basePool.splice(insertPos, 0, ...conjExtras);
    const maxPool = Math.max(budget.basePoolLimit, essentialCount + conjExtras.length);
    if (basePool.length > maxPool) {
      basePool.length = maxPool;
    }
  }

  // Deduplicated candidate pool keyed by visible color-aware 56-cubie state!
  // Precompute integer group IDs per piece for zero-allocation pre-filtering.
  const bestByVisible = new Map();
  const freeCenterFlags = decomp.freeCenterFlags;
  const groupKeyToBit = new Map();
  const pieceGroupBit = new Uint32Array(decomp.pieces.length);
  for (let i = 0; i < decomp.pieces.length; i++) {
    const gk = decomp.pieces[i].groupKey;
    let bit = groupKeyToBit.get(gk);
    if (bit === undefined) {
      bit = 1 << Math.min(30, groupKeyToBit.size);
      groupKeyToBit.set(gk, bit);
    }
    pieceGroupBit[i] = bit;
  }

  // Zero-allocation fast pre-filter on a scratch state:
  //   returns 2 if visually identity (skip consider AND powers!)
  //   returns 1 if >10 affected pieces across >=2 groups (skip consider, still check powers!)
  //   returns 0 if clean low-support candidate
  const quickCheckState = (state) => {
    const pieces = decomp.pieces;
    const perm = state.perm;
    const rot = state.rot;
    let affected = 0;
    let gMask = 0;
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      const ci = p.anchorCubieIdx;
      let moved = false;
      if (p.kind === 'center' || p.isPureCenterBlock) {
        if (CENTER_HOME_FACE_4[ci] !== CENTER_HOME_FACE_4[perm[ci]]) moved = true;
      } else if (p.kind === 'wing') {
        if (perm[ci] !== ci) moved = true;
      } else if (p.kind === 'corner') {
        if (perm[ci] !== ci || rot[ci] !== 0) moved = true;
      } else {
        const idxs = p.cubieIndices;
        for (let k = 0; k < idxs.length; k++) {
          const c = idxs[k];
          if (perm[c] !== c || rot[c] !== 0) {
            moved = true;
            break;
          }
        }
      }
      if (moved) {
        affected++;
        gMask |= pieceGroupBit[i];
        if (affected > 10 && (gMask & (gMask - 1)) !== 0) return 1;
      }
    }
    return affected === 0 ? 2 : 0;
  };

  const consider = (expr, state, isScratch = false) => {
    const quick = expr.type === 'base' ? (isVisuallyIdentityCompact4(state, freeCenterFlags) ? 2 : 0) : quickCheckState(state);
    if (quick !== 0) return null;

    const visKey = serializeVisibleCompact4(state, freeCenterFlags);
    const existing = bestByVisible.get(visKey);
    if (existing && existing.expr.cost <= expr.cost) return existing;

    const pa = analyzeCompactPieceState4(state, decomp);
    if (pa.isIdentity) return null;

    const numGroupsTouched = pa.byGroup.size;
    if (expr.type !== 'base' && pa.totalAffectedPieces > 10 && numGroupsTouched > 1) {
      return null;
    }

    const entry = {
      expr,
      state: isScratch ? cloneCompact4(state) : state,
      visKey,
      pa,
      numGroupsTouched,
      maxPowerChecked: existing ? existing.maxPowerChecked : 0,
    };
    bestByVisible.set(visKey, entry);
    return entry;
  };

  // Single reusable scratch buffers for zero-allocation commutator, product, & power sweeps
  const scratchState = {
    perm: new Uint8Array(CUBIE_COUNT_4),
    rot: new Uint8Array(CUBIE_COUNT_4),
  };
  const powScratchState = {
    perm: new Uint8Array(CUBIE_COUNT_4),
    rot: new Uint8Array(CUBIE_COUNT_4),
  };

  const considerWithPowers = (expr, state, maxPower, isScratch = false) => {
    const quick = expr.type === 'base' ? (isVisuallyIdentityCompact4(state, freeCenterFlags) ? 2 : 0) : quickCheckState(state);
    if (quick === 2) return null;

    const entry = quick === 0 ? consider(expr, state, isScratch) : null;
    if (entry && entry.expr !== expr && entry.maxPowerChecked >= maxPower) {
      return entry;
    }
    if (entry && maxPower > entry.maxPowerChecked) {
      entry.maxPowerChecked = maxPower;
    }
    const exps = computeCancelingPowers4(state, decomp, maxPower, { onlyReducing: quick === 1 });
    for (let i = 0; i < exps.length; i++) {
      const k = exps[i];
      if (expr.type !== 'base' && expr.estMoves * k > 160) continue;
      powerCompactInto4(state, k, powScratchState.perm, powScratchState.rot);
      consider(makePowerExpr4(expr, k), powScratchState, true);
    }
    return entry;
  };

  // 2a. Base loops + per-orbit canceling powers
  for (let i = 0; i < basePool.length; i++) {
    const b = basePool[i];
    considerWithPowers(b.expr, b.state, 48, false);
  }

  // 2a-park. Intermediate-shape commutators [shortLoop, freeTurn] where `freeTurn`
  // temporarily parks a bandaged block off `shortLoop`'s turns (e.g. [F' R' F, U2]!).
  {
    const mods = ['', "'", '2'];
    const parkingTurns = [];
    for (let ci = 0; ci < CUTS_4.length; ci++) {
      const cut = CUTS_4[ci];
      if (!canDoTurn4(cube, cut)) continue;
      for (let mi = 0; mi < 3; mi++) {
        const mv = cut + mods[mi];
        const ns = doTurn4(cube, mv);
        if (ns !== cube) {
          const st = getCompactStateAfterMoves4([mv]);
          parkingTurns.push({
            mv,
            nextShape: ns,
            expr: makeBaseExpr4([mv]),
            state: st,
            invState: invertCompact4(st),
          });
        }
      }
    }
    if (parkingTurns.length > 0) {
      const shortBases = basePool.filter((b) => b.moves.length <= 5).slice(0, 24);
      for (let i = 0; i < shortBases.length; i++) {
        const a = shortBases[i];
        for (let j = 0; j < parkingTurns.length; j++) {
          const t = parkingTurns[j];
          if (!isLegalShapePreserving4(t.nextShape, a.moves)) continue;
          commutatorCompactInto4(a.state, t.state, a.invState, t.invState, scratchState.perm, scratchState.rot);
          considerWithPowers(makeCommExpr4(a.expr, t.expr, false), scratchState, 16, true);
        }
      }
    }
  }

  if (onProgress) {
    onProgress({
      phase: 'synthesize',
      detail: `Synthesizing 4×4×4 commutators from ${basePool.length} loops...`,
    });
  }

  // 2b. Level-1 commutators [A, B] & [A, B'] + canceling powers
  const commSlice = basePool.slice(0, budget.commLimit);
  for (let i = 0; i < commSlice.length; i++) {
    const a = commSlice[i];
    for (let j = i + 1; j < commSlice.length; j++) {
      const b = commSlice[j];
      commutatorCompactInto4(a.state, b.state, a.invState, b.invState, scratchState.perm, scratchState.rot);
      considerWithPowers(makeCommExpr4(a.expr, b.expr, false), scratchState, 24, true);

      if (i < budget.commInvLimit && j < budget.commInvLimit) {
        commutatorCompactInto4(a.state, b.invState, a.invState, b.state, scratchState.perm, scratchState.rot);
        considerWithPowers(makeCommExpr4(a.expr, b.expr, true), scratchState, 16, true);
      }
    }
  }

  // 2c. Products A · B & A · B' + canceling powers
  const prodLimit = Math.min(basePool.length, budget.prodLimit);
  const shortProd = Math.min(basePool.length, isDeep ? 32 : 16);
  for (let i = 0; i < prodLimit; i++) {
    const a = basePool[i];
    const jMax = i < shortProd ? basePool.length : prodLimit;
    for (let j = i + 1; j < jMax; j++) {
      const b = basePool[j];
      composeCompactInto4(a.state, b.state, scratchState.perm, scratchState.rot);
      considerWithPowers(makeProductExpr4(a.expr, b.expr, false), scratchState, 24, true);
      if (i < shortProd || (i < budget.prodInvLimit && j < budget.prodInvLimit)) {
        composeCompactInto4(a.state, b.invState, scratchState.perm, scratchState.rot);
        considerWithPowers(makeProductExpr4(a.expr, b.expr, true), scratchState, 16, true);
      }
    }
  }

  // 2d. Level-2 commutators [clean, B] & [clean, B'] from stratified clean pool
  if (onProgress) {
    onProgress({
      phase: 'nested',
      detail: 'Refining low-support 4×4×4 sequences…',
    });
  }
  const allBest = Array.from(bestByVisible.values());
  const allSmall = allBest.filter(
    (e) => e.pa.totalAffectedPieces >= 2 && e.pa.totalAffectedPieces <= 8,
  );
  const cleanChosen = new Set();
  const cleanList = [];
  const addClean = (e) => {
    if (cleanChosen.has(e)) return false;
    cleanChosen.add(e);
    cleanList.push(e);
    return true;
  };

  for (const gk of allGroups) {
    const pureG = allSmall
      .filter((e) => e.numGroupsTouched === 1 && e.pa.byGroup.get(gk)?.affectedCount > 0)
      .sort((a, b) => a.pa.totalAffectedPieces - b.pa.totalAffectedPieces || a.expr.cost - b.expr.cost);
    for (let i = 0; i < pureG.length && i < 6; i++) addClean(pureG[i]);
  }
  allSmall.sort((a, b) => a.pa.totalAffectedPieces - b.pa.totalAffectedPieces || a.expr.cost - b.expr.cost);
  for (let i = 0; i < allSmall.length && cleanList.length < budget.nestedCleanLimit; i++) {
    addClean(allSmall[i]);
  }

  const cleanPool = cleanList.map((e) => ({ ...e, invState: invertCompact4(e.state) }));
  const nestedBases = basePool.slice(0, budget.nestedBaseLimit);
  const nestedInvLimit = Math.min(cleanPool.length, isDeep ? 28 : 14);
  for (let i = 0; i < cleanPool.length; i++) {
    const clean = cleanPool[i];
    for (let j = 0; j < nestedBases.length; j++) {
      const b = nestedBases[j];
      commutatorCompactInto4(clean.state, b.state, clean.invState, b.invState, scratchState.perm, scratchState.rot);
      considerWithPowers(makeCommExpr4(clean.expr, b.expr, false), scratchState, 12, true);
      if (i < nestedInvLimit && j < nestedInvLimit) {
        commutatorCompactInto4(clean.state, b.invState, clean.invState, b.state, scratchState.perm, scratchState.rot);
        considerWithPowers(makeCommExpr4(clean.expr, b.expr, true), scratchState, 10, true);
      }
    }
  }

  // 2d-conj: Short conjugates [S : clean] of top pure low-support algs
  {
    const conjSetups = basePool
      .filter((b) => b.moves.length <= 5)
      .slice(0, 14)
      .map((s) => ({ ...s, invMoves: invertSequence4(s.moves) }));
    if (conjSetups.length > 0) {
      const conjCores = Array.from(bestByVisible.values())
        .filter(
          (e) =>
            e.numGroupsTouched === 1 &&
            e.pa.totalAffectedPieces <= 4 &&
            e.expr.estMoves <= 16,
        )
        .sort((a, b) => a.expr.cost - b.expr.cost)
        .slice(0, 16);
      for (let ci = 0; ci < conjCores.length; ci++) {
        const core = conjCores[ci];
        const coreMoves = expandExprMoves4(core.expr);
        for (let si = 0; si < conjSetups.length; si++) {
          const s = conjSetups[si];
          const st = conjugateByCompact4(s.state, core.state, s.invState);
          const visKey = serializeVisibleCompact4(st, freeCenterFlags);
          const existing = bestByVisible.get(visKey);
          if (existing && existing.expr.cost <= 10 + coreMoves.length + s.moves.length * 1.5) {
            continue;
          }
          consider(makeBaseExpr4([...s.moves, ...coreMoves, ...s.invMoves]), st);
        }
      }
    }
  }

  // 2e. Orientation extraction (multiply same-support pure cycles on corners and orientable blocks)
  const orientableGroups4 = Array.from(allGroups).filter((gk) => {
    if (gk === 'corners') return true;
    if (!gk.startsWith('block:')) return false;
    const sample = decomp.pieces.find((p) => p.groupKey === gk);
    return sample && !sample.isPureCenterBlock;
  });
  for (let gi = 0; gi < orientableGroups4.length; gi++) {
    const gk = orientableGroups4[gi];
    const bySupport = new Map();
    for (const e of bestByVisible.values()) {
      if (e.numGroupsTouched !== 1 || e.pa.totalAffectedPieces > 4) continue;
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
      if (list.length < 10) list.push(e);
    }
    for (const list of bySupport.values()) {
      if (list.length < 2) continue;
      const withInv = list.map((e) => ({ ...e, invState: invertCompact4(e.state) }));
      for (let i = 0; i < withInv.length; i++) {
        for (let j = i + 1; j < withInv.length; j++) {
          consider(
            makeProductExpr4(withInv[i].expr, withInv[j].expr, false),
            composeCompact4(withInv[i].state, withInv[j].state),
          );
          consider(
            makeProductExpr4(withInv[i].expr, withInv[j].expr, true),
            composeCompact4(withInv[i].state, withInv[j].invState),
          );
        }
      }
    }
  }

  // 2f. Targeted wing 2-swap cancellation (if odd wing algs exist without a pure 2-wing swap)
  if (allGroups.has('wings')) {
    let hasPureWing2Swap = false;
    const oddWingPool = [];
    const evenWingPool = [];
    for (const e of bestByVisible.values()) {
      const wg = e.pa.byGroup.get('wings');
      if (!wg || wg.affectedCount === 0) continue;
      const onlyWingOrCenter =
        e.numGroupsTouched === 1 ||
        (e.numGroupsTouched === 2 && e.pa.byGroup.has('centers'));
      if (!onlyWingOrCenter) continue;
      let odd = 0;
      for (let ci = 0; ci < wg.cycles.length; ci++) odd ^= (wg.cycles[ci].length - 1) & 1;
      if (odd) {
        if (e.numGroupsTouched === 1 && wg.cycles.length === 1 && wg.cycles[0].length === 2) {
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
      const topEven = evenWingPool.slice(0, 24).map((e) => ({ ...e, invState: invertCompact4(e.state) }));
      for (let i = 0; i < topOdd.length; i++) {
        const o = topOdd[i];
        for (let j = 0; j < topEven.length; j++) {
          const ev = topEven[j];
          for (let inv = 0; inv < 2; inv++) {
            composeCompactInto4(
              o.state,
              inv ? ev.invState : ev.state,
              scratchState.perm,
              scratchState.rot,
            );
            const pa = analyzeCompactPieceState4(scratchState, decomp);
            const wg = pa.byGroup.get('wings');
            if (
              wg &&
              wg.cycles.length === 1 &&
              wg.cycles[0].length === 2 &&
              (pa.byGroup.size === 1 || (pa.byGroup.size === 2 && pa.byGroup.has('centers')))
            ) {
              consider(makeProductExpr4(o.expr, ev.expr, Boolean(inv)), scratchState, true);
            }
          }
        }
      }
    }
  }

  // 3. Cheapest-First Symmetry + Inverse Orbit Deduplication (modulo Aut(cube) & free centers)
  if (onProgress) {
    onProgress({
      phase: 'dedup',
      detail: 'Deduplicating & verifying 4×4×4 sequences…',
    });
  }
  const sortedEntries = Array.from(bestByVisible.values());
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

    // Verify expanded moves are 100% legal and shape-preserving on `cube`!
    let expr = entry.expr;
    let rawMoves = expandExprMoves4(expr);
    if (rawMoves.length === 0 || !isLegalShapePreserving4(cube, rawMoves)) continue;
    const polished = polishExpr4(expr);
    if (polished !== expr) {
      const pMoves = expandExprMoves4(polished);
      if (pMoves.length === rawMoves.length && isLegalShapePreserving4(cube, pMoves)) {
        expr = polished;
        rawMoves = pMoves;
      }
    }

    survivors.push({ ...entry, expr, rawMoves });
    const inv = invertCompact4(entry.state);
    if (auts.length === 1) {
      seenOrbits.add(entry.visKey);
      seenOrbits.add(serializeVisibleCompact4(inv, freeCenterFlags));
    } else {
      for (let s = 0; s < auts.length; s++) {
        const sym = auts[s];
        seenOrbits.add(serializeVisibleCompact4(conjugateCompactSym4(entry.state, sym), freeCenterFlags));
        seenOrbits.add(serializeVisibleCompact4(conjugateCompactSym4(inv, sym), freeCenterFlags));
      }
    }
  }

  // 4. Build Stage Metadata & Natural Cage Order:
  //    movable blocks (largest first) -> free corners -> free wings -> free centers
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
  const transientlyMovedCubies = new Uint8Array(CUBIE_COUNT_4);
  const markMovedInState = (st) => {
    for (let ci = 0; ci < CUBIE_COUNT_4; ci++) {
      if (st.perm[ci] !== ci || st.rot[ci] !== 0) transientlyMovedCubies[ci] = 1;
    }
  };
  const freeCutsAtStart = getUnblockedCuts4(cube);
  for (let i = 0; i < freeCutsAtStart.length; i++) {
    markMovedInState(getCompactStateAfterMoves4([freeCutsAtStart[i]]));
  }
  for (let i = 0; i < basePool.length; i++) {
    const mvs = basePool[i].moves;
    let curSt = COMPACT_IDENTITY_4;
    for (let j = 0; j < mvs.length; j++) {
      curSt = composeCompact4(curSt, getCompactStateAfterMoves4([mvs[j]]));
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

  // Natural Cage order: blocks (largest first) -> corners -> wings -> centers
  const kindRank = (k) => (k === 'block' ? 0 : k === 'corner' ? 1 : k === 'wing' ? 2 : 3);
  activeGroups.sort(
    (a, b) =>
      kindRank(a.kind) - kindRank(b.kind) ||
      b.pieceSize - a.pieceSize ||
      a.groupLabel.localeCompare(b.groupLabel),
  );

  // Easy 1-move shape-preserving setup moves (for connectivity & BSGS expansion)
  const easySetupMoves = [];
  const easyStates = [];
  const allSingleCheck = [...CUTS_4, ...INNER_SLICES_4, 'Lw', 'Dw', 'Bw'];
  for (let i = 0; i < allSingleCheck.length; i++) {
    const base = allSingleCheck[i];
    if ((cube & EXTENDED_BLOCKERS_4[base]) !== 0n) continue;
    if (doTurn4(cube, base) === cube) {
      easySetupMoves.push(base, `${base}2`, `${base}'`);
      easyStates.push(getCompactStateAfterMoves4([base]));
    } else if (doTurn4(cube, `${base}2`) === cube) {
      easySetupMoves.push(`${base}2`);
      easyStates.push(getCompactStateAfterMoves4([`${base}2`]));
    }
  }

  const buildEasyClasses = (groupPieces, includeSyms = true) => {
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
      if (includeSyms) {
        for (let i = 0; i < auts.length; i++) {
          const sym = auts[i];
          if (sym.isIdentity) continue;
          const np = applyMat3Simple(sym.mat, SOLVED_CUBIES_4[p.anchorCubieIdx].home);
          const mappedIdx = CUBIE_INDEX_BY_KEY_4.get(posKey3(np));
          const target = decomp.pieceByCubieIdx[mappedIdx];
          if (target && target.groupKey === p.groupKey) union(p.name, target.name);
        }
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
      pieceCubieKeysByName[p.name] = p.cubieIndices.map((ci) => posKey3(SOLVED_CUBIES_4[ci].home));
    }
    stageMeta[info.groupKey] = {
      groupKey: info.groupKey,
      groupLabel: info.groupLabel,
      singularLabel: info.singularLabel,
      pluralLabel: info.pluralLabel,
      kind: info.kind,
      isPureCenter: Boolean(info.allPieces[0]?.isPureCenterBlock),
      totalCount: info.allPieces.length,
      movableCount: info.movablePieces.length,
      stuckNames: info.stuckPieces.map((p) => p.name),
      easyClassByName: buildEasyClasses(info.allPieces, true),
      moveClassByName: buildEasyClasses(info.allPieces, false),
      pieceCubieKeysByName,
    };
  }

  // Materialize plain serializable candidate objects
  const pureCenterGroupKeys = new Set();
  for (let i = 0; i < decomp.pieces.length; i++) {
    const p = decomp.pieces[i];
    if (p.kind === 'center' || p.isPureCenterBlock) pureCenterGroupKeys.add(p.groupKey);
  }

  const canonicalCycleSig = (cycles) =>
    cycles
      .map((cyc) => {
        let minIdx = 0;
        for (let i = 1; i < cyc.length; i++) {
          if (cyc[i] < cyc[minIdx]) minIdx = i;
        }
        return [...cyc.slice(minIdx), ...cyc.slice(0, minIdx)].join('>');
      })
      .sort()
      .join('|');

  const candidates = survivors.map((s) => {
    const groupEffects = {};
    const oddByGroup = {};
    let touchesColorCenter = false;
    const invState = invertCompact4(s.state);
    for (const [gk, g] of s.pa.byGroup.entries()) {
      if (pureCenterGroupKeys.has(gk)) touchesColorCenter = true;
      const cycles = g.cycles.map((ch) => ch.map((p) => p.name));
      const inPlace = g.inPlace.map((p) => p.name);
      const geObj = {
        kind: g.kind,
        cycles,
        inPlace,
        affectedCount: g.affectedCount,
      };
      if (pureCenterGroupKeys.has(gk) && g.cycles.length > 1) {
        const flags = g.cycles.map((ch) => isSameFaceCenterChain4(ch));
        if (flags.some(Boolean) && flags.some((f) => !f)) {
          geObj.sameFaceFlags = flags;
        }
      } else if (g.kind === 'block' && !pureCenterGroupKeys.has(gk) && g.cycles.length > 0) {
        let reorientKind = null;
        for (let ci = 0; ci < g.cycles.length; ci++) {
          const rk = classifyCycleReorientation4(g.cycles[ci], s.state);
          if (rk) {
            reorientKind = rk;
            if (rk === 'flips') break;
          }
        }
        if (reorientKind) geObj.cycleReorientKind = reorientKind;
      }
      if (g.inPlace.length > 0) {
        let inPlaceSelfInverse = true;
        for (let k = 0; k < g.inPlace.length && inPlaceSelfInverse; k++) {
          const idxs = g.inPlace[k].cubieIndices;
          for (let j = 0; j < idxs.length; j++) {
            const ci = idxs[j];
            if (s.state.perm[ci] !== invState.perm[ci] || s.state.rot[ci] !== invState.rot[ci]) {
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
              if (CUBIE_KIND_CODE_4[p.cubieIndices[j]] === 0) {
                ci = p.cubieIndices[j];
                cornerCount++;
              }
            }
            if (cornerCount !== 1 || s.state.perm[ci] !== ci) ci = -1;
          }
          if (ci >= 0) {
            const tw = COMPACT_CORNER_TWIST_4[s.state.rot[ci] * 2 + CUBIE_CHIRALITY_4[ci]];
            if (tw !== 0) cornerTwists[p.name] = tw;
          }
        }
        if (Object.keys(cornerTwists).length > 0) geObj.cornerTwists = cornerTwists;
      }
      groupEffects[gk] = geObj;
      let odd = 0;
      for (let ci = 0; ci < cycles.length; ci++) {
        odd ^= (cycles[ci].length - 1) & 1;
      }
      if (odd) oddByGroup[gk] = 1;
    }

    // For monochromatic-contracted center/pure-center stages, inverting the physical
    // cycle (e.g. Nicklas Dbr -> Ufr -> Dbl) can change WHICH center slot on a face
    // visibly changes color (Ufr <-> Dbl forward vs Ufr <-> Dbr inverted). Store exact
    // `invGroupEffects` whenever it differs from simply reversing the forward cycles!
    let invGroupEffects = null;
    if (touchesColorCenter) {
      const invPa = analyzeCompactPieceState4(invState, decomp);
      for (const gk of pureCenterGroupKeys) {
        const fwdGe = groupEffects[gk];
        const invG = invPa.byGroup.get(gk);
        if (!fwdGe || !invG) continue;
        const invCycles = invG.cycles.map((ch) => ch.map((p) => p.name));
        const revFwdCycles = fwdGe.cycles.map((cyc) => cyc.slice().reverse());
        if (canonicalCycleSig(invCycles) !== canonicalCycleSig(revFwdCycles)) {
          if (!invGroupEffects) invGroupEffects = {};
          const invGeObj = {
            kind: invG.kind,
            cycles: invCycles,
            inPlace: invG.inPlace.map((p) => p.name),
            affectedCount: invG.affectedCount,
          };
          if (invG.cycles.length > 1) {
            const flags = invG.cycles.map((ch) => isSameFaceCenterChain4(ch));
            if (flags.some(Boolean) && flags.some((f) => !f)) {
              invGeObj.sameFaceFlags = flags;
            }
          }
          invGroupEffects[gk] = invGeObj;
        }
      }
    }

    // Also compute exact corner twist vector (for diagnostics & GF(3) checks)
    let cornerTwistNonZero = false;
    if (groupEffects.corners) {
      for (let i = 0; i < decomp.pieces.length; i++) {
        const p = decomp.pieces[i];
        if (p.kind !== 'corner') continue;
        const ci = p.anchorCubieIdx;
        if (s.state.perm[ci] === ci && s.state.rot[ci] !== 0) {
          const tw = COMPACT_CORNER_TWIST_4[s.state.rot[ci] * 2 + CUBIE_CHIRALITY_4[ci]];
          if (tw !== 0) cornerTwistNonZero = true;
        }
      }
    }

    const candObj = {
      exprText: formatExprText4(s.expr),
      invExprText: formatInvertedExprText4(s.expr),
      rawMoves: s.rawMoves,
      cost: s.expr.cost,
      totalAffectedPieces: s.pa.totalAffectedPieces,
      groupEffects,
      oddByGroup,
      cornerTwistNonZero,
      perm72: compactStateToPerm72(s.state),
    };
    if (invGroupEffects) candObj.invGroupEffects = invGroupEffects;
    return candObj;
  });

  // Reuse the exact TRUE reachable group order (modulo K_orbit = indistCenterGens) computed
  // across all harvested base loops during Pass 1b so curateStages4 certifies index = 1n!
  if (onProgress) {
    onProgress({
      phase: 'bsgs',
      detail: 'Certifying 4×4×4 group coverage & stage order…',
    });
  }
  const fullGroupOrder = fullBSGS.orderFrom(0);

  // Detect single-piece stages whose in-place reorientations are all realized by
  // proper whole-cube rotations in Aut(cube) (free re-grip when solved as Stage 1!).
  let fullGroupOrderWithRegrip = null;
  const properAutIds = autSymIds.filter((id) => id < 24);
  if (properAutIds.length > 1) {
    const regripKeyToIds = new Map();
    for (let i = 0; i < activeGroups.length; i++) {
      const info = activeGroups[i];
      if (info.allPieces.length !== 1 || info.movablePieces.length !== 1) continue;
      const p = info.allPieces[0];
      if (p.kind === 'center' || p.isPureCenterBlock) continue;
      const pPts = [];
      for (let k = 0; k < p.cubieIndices.length; k++) {
        const pts = CUBIE_TO_PTS72[p.cubieIndices[k]];
        for (let j = 0; j < pts.length; j++) pPts.push(pts[j]);
      }
      if (pPts.length === 0) continue;
      const pPtSet = new Set(pPts);
      const fixingIds = [];
      const rotSigs = new Set();
      for (let si = 0; si < properAutIds.length; si++) {
        const id = properAutIds[si];
        const sp = SYM_PERM72[id].p;
        let mapsSelf = true;
        for (let k = 0; k < pPts.length; k++) {
          if (!pPtSet.has(sp[pPts[k]])) {
            mapsSelf = false;
            break;
          }
        }
        if (mapsSelf) {
          fixingIds.push(id);
          rotSigs.add(pPts.map((pt) => sp[pt]).join(','));
        }
      }
      if (fixingIds.length <= 1) continue;
      let allCovered = true;
      let sawTouching = false;
      for (let ci = 0; ci < candidates.length; ci++) {
        const c = candidates[ci];
        if (!c.groupEffects[info.groupKey] || c.groupEffects[info.groupKey].affectedCount === 0) {
          continue;
        }
        sawTouching = true;
        const sig = pPts.map((pt) => c.perm72[pt]).join(',');
        if (!rotSigs.has(sig)) {
          allCovered = false;
          break;
        }
      }
      if (sawTouching && allCovered) {
        stageMeta[info.groupKey].freeRegripSymIds = fixingIds;
        regripKeyToIds.set(fixingIds.join(','), fixingIds);
      }
    }

    if (regripKeyToIds.size > 0) {
      fullGroupOrderWithRegrip = {};
      for (const [key, ids] of regripKeyToIds.entries()) {
        const regripPerms = ids.filter((id) => id > 0).map((id) => SYM_PERM72[id].p);
        if (regripPerms.every((rp) => fullBSGS.contains(rp))) {
          fullGroupOrderWithRegrip[key] = fullGroupOrder;
        } else {
          const augBSGS = createStageBSGS(72);
          augBSGS.addGenerators(indistCenterGens);
          for (let i = 0; i < candidates.length; i++) {
            augBSGS.addGenerators([candidates[i].perm72]);
          }
          if (autSymIds.length > 1) {
            const symExp = createPerm72Expander(autSymIds, []);
            const symEx = [];
            for (let i = 0; i < candidates.length; i++) {
              const ex = symExp(candidates[i].perm72);
              for (let j = 1; j < ex.length; j++) symEx.push(ex[j]);
            }
            if (symEx.length > 0) augBSGS.addGenerators(symEx);
          }
          augBSGS.addGenerators(regripPerms);
          fullGroupOrderWithRegrip[key] = augBSGS.orderFrom(0);
        }
      }
    }
  }

  const indistBSGS = createStageBSGS(72);
  indistBSGS.addGenerators(indistCenterGens);
  const indistCenterOrder = indistBSGS.orderFrom(0);

  const partialGuide = {
    status: 'ready',
    cubeHex: formatCubeHex4(cube),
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
    orbitRoot,
    fullGroupOrder,
    ...(fullGroupOrderWithRegrip ? { fullGroupOrderWithRegrip } : {}),
    visibleGroupOrder: indistCenterOrder > 0n ? fullGroupOrder / indistCenterOrder : fullGroupOrder,
    baseLoopCount: basePool.length,
    exploredShapes,
    fullyExplored,
  };

  const { bestOrder, rankedOrders } = chooseBestStageOrder4(naturalOrder, partialGuide);

  return {
    ...partialGuide,
    naturalStageOrder: naturalOrder,
    defaultStageOrder: bestOrder,
    rankedStageOrders: rankedOrders,
  };
}
