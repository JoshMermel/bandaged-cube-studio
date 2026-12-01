// Shapespace search algorithms for bandaged 4x4x4 cubes:
// - Flat zero-GC TypedArray open-addressed hash table (~29 bytes/node vs ~220 B/node in Map<BigInt>)
// - Bidirectional BFS (Meet-in-the-Middle) shortest-path solver with optional
//   24-rotation canonicalization and fast 4-category + block-topology invariants
// - Bounded shapespace component analyzer
// - Randomized out-and-back loop finder for Solving Guide harvesting

import {
  BLOCKERS_4,
  CANONICAL_FORBIDDEN_AFTER_4,
  CUTS_4,
  OUTER_FACES_4,
  applyQuarterTurn4,
  centerCenterBondCount4,
  cornerWingBondCount4,
  doTurn4,
  getUnblockedCuts4,
  invertSequence4,
  moveBase4,
  oppositeTurn4,
  popcount4,
  simplifySequence4,
  wingCenterBondCount4,
  wingWingBondCount4,
} from './cube4.js';
import {
  PROPER_ROTATIONS_4,
  ROT_CUT_MAP_4,
  ROT_INV_4,
  ROT_MUL_4,
  applySymmetryToSequence4,
  canonicalizeRotation4,
  closeImpliedBonds4,
  getBlockTopologySignature4,
  getShapeAutomorphisms4,
} from './symmetry4.js';

export const DEFAULT_MAX_NODES_4 = 1_500_000;

// Dense 0..53 physical move index table for compact 16-bit BFS parent metadata
const ALL_PHYS_MOVES_4 = Object.freeze(
  OUTER_FACES_4.flatMap((f) => [
    f, `${f}2`, `${f}'`,
    `${f}w`, `${f}w2`, `${f}w'`,
    `2${f}`, `2${f}2`, `2${f}'`,
  ]),
);
const PHYS_MOVE_TO_ID_4 = new Map(ALL_PHYS_MOVES_4.map((m, i) => [m, i]));
const NO_MOVE_ID = 63;

// --- Flat Zero-GC TypedArray Hash Table for 108-bit 4x4x4 Cube States ---
// Each inserted node occupies:
//   keys:   4 x Uint32 = 16 bytes (bits 0..31, 32..63, 64..95, 96..107)
//   parent: 1 x Int32  =  4 bytes (-1 for root)
//   meta:   1 x Uint16 =  2 bytes (moveId [0..63] | (cumRot [0..23] << 6))
//   buckets: Int32Array open-addressed table (load <= 0.6 -> ~6.7 bytes/node)
// Total: ~29 bytes/node (7.5x smaller than JS Map<BigInt, Object>, zero GC churn!).

function hashCubeWords(w0, w1, w2, w3) {
  let h =
    Math.imul(w0 ^ 0x9e3779b1, 0x85ebca6b) ^
    Math.imul(w1 ^ 0xc2b2ae35, 0x27d4eb2f) ^
    Math.imul(w2 ^ 0x165667b1, 0x85ebca6b) ^
    Math.imul(w3, 0x9e3779b9);
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  return h >>> 0;
}

class CompactCubeTable4 {
  constructor(initialCap = 256, { storeParents = true } = {}) {
    let cap = 64;
    while (cap < initialCap) cap <<= 1;
    this.cap = cap;
    this.size = 0;
    this.storeParents = storeParents;

    this.keys = new Uint32Array(cap * 4);
    this.parent = storeParents ? new Int32Array(cap) : null;
    this.meta = storeParents ? new Uint16Array(cap) : null;

    this.bucketCap = cap << 1;
    this.bucketMask = this.bucketCap - 1;
    this.buckets = new Int32Array(this.bucketCap);
  }

  _growStorage() {
    const nextCap = this.cap << 1;
    const nextKeys = new Uint32Array(nextCap * 4);
    nextKeys.set(this.keys);
    this.keys = nextKeys;
    if (this.storeParents) {
      const nextParent = new Int32Array(nextCap);
      nextParent.set(this.parent);
      this.parent = nextParent;
      const nextMeta = new Uint16Array(nextCap);
      nextMeta.set(this.meta);
      this.meta = nextMeta;
    }
    this.cap = nextCap;
  }

  _rehash() {
    const nextBucketCap = this.bucketCap << 1;
    const mask = nextBucketCap - 1;
    const nextBuckets = new Int32Array(nextBucketCap);
    const keys = this.keys;

    for (let idx = 0; idx < this.size; idx++) {
      const kOff = idx << 2;
      let slot =
        hashCubeWords(keys[kOff], keys[kOff + 1], keys[kOff + 2], keys[kOff + 3]) & mask;
      while (nextBuckets[slot] !== 0) {
        slot = (slot + 1) & mask;
      }
      nextBuckets[slot] = idx + 1;
    }

    this.bucketCap = nextBucketCap;
    this.bucketMask = mask;
    this.buckets = nextBuckets;
  }

  findWords(w0, w1, w2, w3) {
    const mask = this.bucketMask;
    const buckets = this.buckets;
    const keys = this.keys;
    let slot = hashCubeWords(w0, w1, w2, w3) & mask;

    while (true) {
      const entry = buckets[slot];
      if (entry === 0) return -1;
      const idx = entry - 1;
      const kOff = idx << 2;
      if (
        keys[kOff] === w0 &&
        keys[kOff + 1] === w1 &&
        keys[kOff + 2] === w2 &&
        keys[kOff + 3] === w3
      ) {
        return idx;
      }
      slot = (slot + 1) & mask;
    }
  }

  find(cube) {
    const w0 = Number(cube & 0xffffffffn);
    const w1 = Number((cube >> 32n) & 0xffffffffn);
    const w2 = Number((cube >> 64n) & 0xffffffffn);
    const w3 = Number((cube >> 96n) & 0xfffn);
    return this.findWords(w0, w1, w2, w3);
  }

  /**
   * Insert `cube` if absent. Returns `{ idx, inserted }`.
   */
  insert(cube, parentIdx = -1, moveId = NO_MOVE_ID, cumRot = 0) {
    const w0 = Number(cube & 0xffffffffn);
    const w1 = Number((cube >> 32n) & 0xffffffffn);
    const w2 = Number((cube >> 64n) & 0xffffffffn);
    const w3 = Number((cube >> 96n) & 0xfffn);

    if (this.size * 10 >= this.bucketCap * 6) {
      this._rehash();
    }

    const mask = this.bucketMask;
    const buckets = this.buckets;
    const keys = this.keys;
    let slot = hashCubeWords(w0, w1, w2, w3) & mask;

    while (true) {
      const entry = buckets[slot];
      if (entry === 0) break;
      const idx = entry - 1;
      const kOff = idx << 2;
      if (
        keys[kOff] === w0 &&
        keys[kOff + 1] === w1 &&
        keys[kOff + 2] === w2 &&
        keys[kOff + 3] === w3
      ) {
        return { idx, inserted: false };
      }
      slot = (slot + 1) & mask;
    }

    if (this.size >= this.cap) {
      this._growStorage();
    }
    const idx = this.size++;
    const kOff = idx << 2;
    this.keys[kOff] = w0;
    this.keys[kOff + 1] = w1;
    this.keys[kOff + 2] = w2;
    this.keys[kOff + 3] = w3;
    if (this.storeParents) {
      this.parent[idx] = parentIdx;
      this.meta[idx] = (moveId & 63) | ((cumRot & 31) << 6);
    }
    this.buckets[slot] = idx + 1;
    return { idx, inserted: true };
  }

  getCube(idx) {
    const kOff = idx << 2;
    const keys = this.keys;
    return (
      BigInt(keys[kOff]) |
      (BigInt(keys[kOff + 1]) << 32n) |
      (BigInt(keys[kOff + 2]) << 64n) |
      (BigInt(keys[kOff + 3]) << 96n)
    );
  }

  getMove(idx) {
    const id = this.meta[idx] & 63;
    return id === NO_MOVE_ID ? null : ALL_PHYS_MOVES_4[id];
  }

  getCumRot(idx) {
    return (this.meta[idx] >>> 6) & 31;
  }
}

function shuffleInPlace(array, rng = Math.random) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = array[i];
    array[i] = array[j];
    array[j] = tmp;
  }
  return array;
}

/**
 * Instant, zero-search summary stats for a 4x4x4 bandaged configuration.
 */
export function getCubeSummary4(cube) {
  const unblockedCuts = getUnblockedCuts4(cube);
  return {
    totalBonds: popcount4(cube),
    cornerWing: cornerWingBondCount4(cube),
    wingWing: wingWingBondCount4(cube),
    wingCenter: wingCenterBondCount4(cube),
    centerCenter: centerCenterBondCount4(cube),
    unblockedCuts,
    automorphismCount: getShapeAutomorphisms4(cube).length,
  };
}

/**
 * Explore the connected component of `cube` in 4x4x4 shapespace up to `maxNodes`
 * states (optionally modulo the 24 proper cube rotations) using flat TypedArrays.
 */
export function analyzeShapespace4(rawCube, options = {}) {
  const { maxNodes = 50_000, ignoreOrientation = true, onProgress = null } = options;
  const cube = closeImpliedBonds4(rawCube);
  const summary = getCubeSummary4(cube);

  const startState = ignoreOrientation ? canonicalizeRotation4(cube).cube : cube;
  const visited = new CompactCubeTable4(Math.min(maxNodes, 1024), { storeParents: false });
  visited.insert(startState);

  let frontierIdx = [0];
  let frontierLastCut = [-1];
  const depthCounts = [1];

  let deadEndCount = summary.unblockedCuts.length <= 1 ? 1 : 0;
  let totalUnblockedSum = summary.unblockedCuts.length;
  let capped = false;

  while (frontierIdx.length > 0) {
    const nextIdx = [];
    const nextLastCut = [];

    for (let i = 0; i < frontierIdx.length; i++) {
      const state = visited.getCube(frontierIdx[i]);
      const lastCutIdx = frontierLastCut[i];
      const forbidden =
        !ignoreOrientation && lastCutIdx >= 0
          ? CANONICAL_FORBIDDEN_AFTER_4[CUTS_4[lastCutIdx]]
          : null;

      for (let c = 0; c < 9; c++) {
        const cut = CUTS_4[c];
        if (ignoreOrientation && c === lastCutIdx) continue;
        if (forbidden && forbidden.includes(cut)) continue;
        if ((state & BLOCKERS_4[cut]) !== 0n) continue;

        const t1 = applyQuarterTurn4(state, cut);
        const t2 = applyQuarterTurn4(t1, cut);
        const t3 = applyQuarterTurn4(t2, cut);
        const rawNext = [t1, t2, t3];

        for (let k = 0; k < 3; k++) {
          let nextState;
          let stepRot = 0;
          if (ignoreOrientation) {
            const canon = canonicalizeRotation4(rawNext[k]);
            nextState = canon.cube;
            stepRot = canon.rotIdx;
          } else {
            nextState = rawNext[k];
          }

          if (visited.find(nextState) !== -1) continue;
          if (visited.size >= maxNodes) {
            capped = true;
            break;
          }

          const { idx } = visited.insert(nextState);
          const unblockedCount = getUnblockedCuts4(nextState).length;
          totalUnblockedSum += unblockedCount;
          if (unblockedCount <= 1) deadEndCount++;

          nextIdx.push(idx);
          nextLastCut.push(ignoreOrientation ? ROT_CUT_MAP_4[stepRot * 9 + c] : c);
        }

        if (capped) break;
      }

      if (capped) break;
    }

    if (nextIdx.length > 0) {
      depthCounts.push(nextIdx.length);
    }

    if (onProgress) {
      onProgress({
        visited: visited.size,
        depth: depthCounts.length - 1,
      });
    }

    if (capped) break;
    frontierIdx = nextIdx;
    frontierLastCut = nextLastCut;
  }

  return {
    ...summary,
    ignoreOrientation,
    componentSize: visited.size,
    isExact: !capped,
    maxDistance: depthCounts.length - 1,
    depthCounts,
    deadEndCount,
    avgUnblockedCuts: visited.size > 0 ? totalUnblockedSum / visited.size : 0,
  };
}

function reconstructTableMoves(table, meetIdx) {
  const moves = [];
  let cur = meetIdx;
  while (cur >= 0) {
    const mv = table.getMove(cur);
    if (mv === null) break;
    moves.push(mv);
    cur = table.parent[cur];
  }
  moves.reverse();
  return moves;
}

function reconstructFixedPath(fwdTable, fwdIdx, bwdTable, bwdIdx) {
  const fwdMoves = reconstructTableMoves(fwdTable, fwdIdx);
  const bwdMoves = [];
  let cur = bwdIdx;
  while (cur >= 0) {
    const mv = bwdTable.getMove(cur);
    if (mv === null) break;
    bwdMoves.push(oppositeTurn4(mv));
    cur = bwdTable.parent[cur];
  }
  return fwdMoves.concat(bwdMoves);
}

function reconstructRotPath(fwdTable, fwdIdx, bwdTable, bwdIdx) {
  const fwdMoves = reconstructTableMoves(fwdTable, fwdIdx);
  const bwdMoves = reconstructTableMoves(bwdTable, bwdIdx);

  const fwdCumRot = fwdTable.getCumRot(fwdIdx);
  const bwdCumRot = bwdTable.getCumRot(bwdIdx);

  // S_fwd(cube1) = R_f^-1(meetCanon) = (R_f^-1 ∘ R_b)(S_bwd(cube2))
  // So conj(T, inv(S_bwd))(S_fwd(cube1)) = T(cube2), where T = R_f^-1 ∘ R_b.
  const targetRotIdx = ROT_MUL_4[bwdCumRot * 24 + ROT_INV_4[fwdCumRot]];
  const invBwd = invertSequence4(bwdMoves);
  const conjInvBwd =
    targetRotIdx === 0
      ? invBwd
      : applySymmetryToSequence4(invBwd, PROPER_ROTATIONS_4[targetRotIdx]);

  return {
    moves: simplifySequence4(fwdMoves.concat(conjInvBwd)),
    targetRotIdx,
  };
}

/**
 * Find a shortest legal single-cut move sequence transforming 4x4x4 `rawCube1`
 * into `rawCube2` (or any of its 24 proper cube rotations when
 * `ignoreOrientation` is true, the default for 4x4x4) via flat TypedArray
 * bidirectional BFS.
 */
export function findShortestPath4(rawCube1, rawCube2, options = {}) {
  const {
    ignoreOrientation = true,
    randomize = false,
    maxNodes = DEFAULT_MAX_NODES_4,
    onProgress = null,
    rng = Math.random,
  } = options;

  if (rawCube1 === rawCube2) {
    return { status: 'equal', moves: [], targetRotIdx: 0, visited: 0 };
  }

  const cube1 = closeImpliedBonds4(rawCube1);
  const cube2 = closeImpliedBonds4(rawCube2);

  if (cube1 === cube2) {
    return { status: 'equal', moves: [], targetRotIdx: 0, visited: 0 };
  }

  // Fast-reject all 4 exact surface bond-category invariants before allocating BFS
  if (cornerWingBondCount4(cube1) !== cornerWingBondCount4(cube2)) {
    return {
      status: 'impossible',
      moves: null,
      reason: 'Cubes have different numbers of corner-wing bonds',
      visited: 0,
    };
  }
  if (wingWingBondCount4(cube1) !== wingWingBondCount4(cube2)) {
    return {
      status: 'impossible',
      moves: null,
      reason: 'Cubes have different numbers of wing-wing bonds',
      visited: 0,
    };
  }
  if (wingCenterBondCount4(cube1) !== wingCenterBondCount4(cube2)) {
    return {
      status: 'impossible',
      moves: null,
      reason: 'Cubes have different numbers of wing-center bonds',
      visited: 0,
    };
  }
  if (centerCenterBondCount4(cube1) !== centerCenterBondCount4(cube2)) {
    return {
      status: 'impossible',
      moves: null,
      reason: 'Cubes have different numbers of center-center bonds',
      visited: 0,
    };
  }

  // Exact rigid-block multiset invariant (< 0.1 ms): catches impossible pairs
  // even when all 4 bond-category counts match!
  if (getBlockTopologySignature4(cube1) !== getBlockTopologySignature4(cube2)) {
    return {
      status: 'impossible',
      moves: null,
      reason: 'Cubes have different rigid block shapes',
      visited: 0,
    };
  }

  const cutIndices = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  const turnOrder = [0, 1, 2];

  if (ignoreOrientation) {
    const c1 = canonicalizeRotation4(cube1);
    const c2 = canonicalizeRotation4(cube2);
    if (c1.cube === c2.cube) {
      const targetRotIdx = ROT_MUL_4[c2.rotIdx * 24 + ROT_INV_4[c1.rotIdx]];
      return { status: 'equal', moves: [], targetRotIdx, visited: 0 };
    }

    const fwdSeen = new CompactCubeTable4(512);
    const bwdSeen = new CompactCubeTable4(512);
    fwdSeen.insert(c1.cube, -1, NO_MOVE_ID, c1.rotIdx);
    bwdSeen.insert(c2.cube, -1, NO_MOVE_ID, c2.rotIdx);

    let fwdFrontierIdx = [0];
    let fwdFrontierCut = [-1];
    let bwdFrontierIdx = [0];
    let bwdFrontierCut = [-1];
    let fwdDepth = 0;
    let bwdDepth = 0;

    while (fwdFrontierIdx.length > 0 && bwdFrontierIdx.length > 0) {
      const visited = fwdSeen.size + bwdSeen.size;
      if (visited >= maxNodes) {
        return {
          status: 'limit',
          moves: null,
          reason: `Search limit reached after exploring ${visited.toLocaleString()} states`,
          visited,
        };
      }

      const expandForward = fwdFrontierIdx.length <= bwdFrontierIdx.length;
      const activeFrontierIdx = expandForward ? fwdFrontierIdx : bwdFrontierIdx;
      const activeFrontierCut = expandForward ? fwdFrontierCut : bwdFrontierCut;
      const activeSeen = expandForward ? fwdSeen : bwdSeen;
      const otherSeen = expandForward ? bwdSeen : fwdSeen;

      const nextIdx = [];
      const nextCut = [];

      for (let i = 0; i < activeFrontierIdx.length; i++) {
        const curIdx = activeFrontierIdx[i];
        const lastCutIdx = activeFrontierCut[i];
        const state = activeSeen.getCube(curIdx);
        const curCumRot = activeSeen.getCumRot(curIdx);
        const invCumSym = PROPER_ROTATIONS_4[ROT_INV_4[curCumRot]];

        if (randomize) shuffleInPlace(cutIndices, rng);

        for (let ci = 0; ci < 9; ci++) {
          const cutIdx = cutIndices[ci];
          if (cutIdx === lastCutIdx) continue;
          const cut = CUTS_4[cutIdx];
          if ((state & BLOCKERS_4[cut]) !== 0n) continue;

          const t1 = applyQuarterTurn4(state, cut);
          const t2 = applyQuarterTurn4(t1, cut);
          const t3 = applyQuarterTurn4(t2, cut);
          const rawNext = [t1, t2, t3];
          const cutMoves = [cut, `${cut}2`, `${cut}'`];

          if (randomize) shuffleInPlace(turnOrder, rng);

          for (let k = 0; k < 3; k++) {
            const mIdx = randomize ? turnOrder[k] : k;
            const { cube: nextCanon, rotIdx: stepRot } = canonicalizeRotation4(rawNext[mIdx]);
            if (activeSeen.find(nextCanon) !== -1) continue;

            const physMove = invCumSym.moveMap[cutMoves[mIdx]];
            const physMoveId = PHYS_MOVE_TO_ID_4.get(physMove);
            const nextCumRot = ROT_MUL_4[curCumRot * 24 + stepRot];
            const { idx: newIdx } = activeSeen.insert(nextCanon, curIdx, physMoveId, nextCumRot);

            const otherIdx = otherSeen.find(nextCanon);
            if (otherIdx !== -1) {
              const { moves, targetRotIdx } = expandForward
                ? reconstructRotPath(fwdSeen, newIdx, bwdSeen, otherIdx)
                : reconstructRotPath(fwdSeen, otherIdx, bwdSeen, newIdx);
              return {
                status: 'found',
                moves,
                targetRotIdx,
                visited: fwdSeen.size + bwdSeen.size,
              };
            }

            nextIdx.push(newIdx);
            nextCut.push(ROT_CUT_MAP_4[stepRot * 9 + cutIdx]);
          }

          if (fwdSeen.size + bwdSeen.size >= maxNodes) {
            const total = fwdSeen.size + bwdSeen.size;
            return {
              status: 'limit',
              moves: null,
              reason: `Search limit reached after exploring ${total.toLocaleString()} states`,
              visited: total,
            };
          }
        }
      }

      if (expandForward) {
        fwdFrontierIdx = nextIdx;
        fwdFrontierCut = nextCut;
        fwdDepth++;
      } else {
        bwdFrontierIdx = nextIdx;
        bwdFrontierCut = nextCut;
        bwdDepth++;
      }

      if (onProgress) {
        onProgress({
          depth: fwdDepth + bwdDepth,
          visited: fwdSeen.size + bwdSeen.size,
        });
      }
    }

    return {
      status: 'not_found',
      moves: null,
      reason: 'No path found between these 4×4×4 shapes',
      visited: fwdSeen.size + bwdSeen.size,
    };
  }

  // Exact fixed-orientation bidirectional BFS on the 9 canonical cuts
  const fwdSeen = new CompactCubeTable4(512);
  const bwdSeen = new CompactCubeTable4(512);
  fwdSeen.insert(cube1, -1, NO_MOVE_ID, 0);
  bwdSeen.insert(cube2, -1, NO_MOVE_ID, 0);

  let fwdFrontierIdx = [0];
  let fwdFrontierCut = [-1];
  let bwdFrontierIdx = [0];
  let bwdFrontierCut = [-1];
  let fwdDepth = 0;
  let bwdDepth = 0;

  while (fwdFrontierIdx.length > 0 && bwdFrontierIdx.length > 0) {
    const visited = fwdSeen.size + bwdSeen.size;
    if (visited >= maxNodes) {
      return {
        status: 'limit',
        moves: null,
        reason: `Search limit reached after exploring ${visited.toLocaleString()} states`,
        visited,
      };
    }

    const expandForward = fwdFrontierIdx.length <= bwdFrontierIdx.length;
    const activeFrontierIdx = expandForward ? fwdFrontierIdx : bwdFrontierIdx;
    const activeFrontierCut = expandForward ? fwdFrontierCut : bwdFrontierCut;
    const activeSeen = expandForward ? fwdSeen : bwdSeen;
    const otherSeen = expandForward ? bwdSeen : fwdSeen;

    const nextIdx = [];
    const nextCut = [];

    for (let i = 0; i < activeFrontierIdx.length; i++) {
      const curIdx = activeFrontierIdx[i];
      const lastCutIdx = activeFrontierCut[i];
      const state = activeSeen.getCube(curIdx);
      const forbidden =
        lastCutIdx >= 0 ? CANONICAL_FORBIDDEN_AFTER_4[CUTS_4[lastCutIdx]] : null;

      if (randomize) shuffleInPlace(cutIndices, rng);

      for (let ci = 0; ci < 9; ci++) {
        const cutIdx = cutIndices[ci];
        const cut = CUTS_4[cutIdx];
        if (forbidden && forbidden.includes(cut)) continue;
        if ((state & BLOCKERS_4[cut]) !== 0n) continue;

        const t1 = applyQuarterTurn4(state, cut);
        const t2 = applyQuarterTurn4(t1, cut);
        const t3 = applyQuarterTurn4(t2, cut);
        const nextStates = [t1, t2, t3];
        const nextMoves = [cut, `${cut}2`, `${cut}'`];

        if (randomize) shuffleInPlace(turnOrder, rng);

        for (let k = 0; k < 3; k++) {
          const mIdx = randomize ? turnOrder[k] : k;
          const nextState = nextStates[mIdx];
          if (activeSeen.find(nextState) !== -1) continue;

          const moveId = PHYS_MOVE_TO_ID_4.get(nextMoves[mIdx]);
          const { idx: newIdx } = activeSeen.insert(nextState, curIdx, moveId, 0);

          const otherIdx = otherSeen.find(nextState);
          if (otherIdx !== -1) {
            const moves = expandForward
              ? reconstructFixedPath(fwdSeen, newIdx, bwdSeen, otherIdx)
              : reconstructFixedPath(fwdSeen, otherIdx, bwdSeen, newIdx);
            return {
              status: 'found',
              moves,
              targetRotIdx: 0,
              visited: fwdSeen.size + bwdSeen.size,
            };
          }

          nextIdx.push(newIdx);
          nextCut.push(cutIdx);
        }

        if (fwdSeen.size + bwdSeen.size >= maxNodes) {
          const total = fwdSeen.size + bwdSeen.size;
          return {
            status: 'limit',
            moves: null,
            reason: `Search limit reached after exploring ${total.toLocaleString()} states`,
            visited: total,
          };
        }
      }
    }

    if (expandForward) {
      fwdFrontierIdx = nextIdx;
      fwdFrontierCut = nextCut;
      fwdDepth++;
    } else {
      bwdFrontierIdx = nextIdx;
      bwdFrontierCut = nextCut;
      bwdDepth++;
    }

    if (onProgress) {
      onProgress({
        depth: fwdDepth + bwdDepth,
        visited: fwdSeen.size + bwdSeen.size,
      });
    }
  }

  return {
    status: 'not_found',
    moves: null,
    reason: 'No fixed-orientation path found between these 4×4×4 shapes',
    visited: fwdSeen.size + bwdSeen.size,
  };
}

const SUFFIXES = ['', '2', "'"];

/**
 * Perform a random legal walk of up to `dist` moves from `cube` on the 9
 * canonical cuts, then find a randomized shortest fixed-orientation path back
 * to `cube`, returning the simplified shape-preserving loop.
 */
export function randomOutAndBack4(cube, dist, options = {}) {
  const { maxNodes = 80_000, rng = Math.random } = options;

  let current = cube;
  let lastCut = null;
  const outPath = [];

  for (let step = 0; step < dist; step++) {
    const unblocked = getUnblockedCuts4(current);
    const candidates =
      lastCut === null ? unblocked : unblocked.filter((c) => c !== lastCut);
    if (candidates.length === 0) break;

    const cut = candidates[Math.floor(rng() * candidates.length)];
    const move = cut + SUFFIXES[Math.floor(rng() * 3)];
    current = doTurn4(current, move);
    outPath.push(move);
    lastCut = cut;
  }

  if (outPath.length === 0) {
    return { moves: [], hitLimit: false };
  }
  if (current === cube) {
    return { moves: simplifySequence4(outPath), hitLimit: false };
  }

  const back = findShortestPath4(current, cube, {
    ignoreOrientation: false,
    randomize: true,
    maxNodes,
    rng,
  });

  if (back.status === 'limit') {
    return { moves: [], hitLimit: true };
  }
  if (back.status !== 'found' || !back.moves) {
    return { moves: [], hitLimit: false };
  }

  const combined = simplifySequence4(outPath.concat(back.moves));
  for (let i = 0; i < combined.length; i++) {
    if (!CUTS_4.includes(moveBase4(combined[i]))) {
      return { moves: [], hitLimit: false };
    }
  }
  return { moves: combined, hitLimit: false };
}
