// High-speed compact TypedArray bidirectional BFS Restore Shape solver for
// bandaged 5x5x5 cubes (fixed-center frame, 12 physical cuts, 192-bit states).
//
// Because 5x5x5 has 6 fixed face centers, no 24-way rotational canonicalization
// is needed per node — each state occupies only ~38 bytes in flat TypedArrays
// (3 x BigUint64Array for exact 192 bits + parent/move/depth/hash).

import {
  BLOCKERS_5,
  BOND_CATEGORY_LIST_5,
  CANONICAL_FORBIDDEN_AFTER_5,
  CUTS_5,
  applyQuarterTurn5,
  formatTurn5,
  getUnblockedCuts5,
  oppositeTurn5,
  popcount5,
} from './cube5.js';
import {
  closeImpliedBonds5,
  getBlockTopologySignature5,
} from './symmetry5.js';

const MASK64 = (1n << 64n) - 1n;

// Flat 36-entry move index for compact parent-pointer reconstruction (12 cuts x 3 dirs)
const MOVE_INDEX_STR_5 = [];
const MOVE_INDEX_CUT_5 = [];
for (let ci = 0; ci < CUTS_5.length; ci++) {
  const cut = CUTS_5[ci];
  for (let dir = 1; dir <= 3; dir++) {
    MOVE_INDEX_STR_5.push(formatTurn5(cut, dir));
    MOVE_INDEX_CUT_5.push(cut);
  }
}

/**
 * Compact open-addressed hash table storing 192-bit 5x5x5 cube states in flat
 * TypedArrays (~38 bytes/node, zero JS object/BigInt-map GC pressure).
 */
class CompactCubeTable5 {
  constructor(maxEntries) {
    const cap = Math.max(256, maxEntries);
    let mask = 1;
    while (mask < cap * 2) mask <<= 1;
    this.mask = mask - 1;
    this.head = new Int32Array(mask).fill(-1);
    this.w0 = new BigUint64Array(cap);
    this.w1 = new BigUint64Array(cap);
    this.w2 = new BigUint64Array(cap);
    this.parent = new Int32Array(cap);
    this.move = new Uint8Array(cap);
    this.depth = new Uint8Array(cap);
    this.next = new Int32Array(cap);
    this.size = 0;
    this.cap = cap;
  }

  _hash(a, b, c) {
    // Fast 32-bit avalanche mix over all 192 bits
    const x = Number((a ^ (a >> 32n) ^ b ^ (b >> 32n) ^ c ^ (c >> 32n)) & 0xffffffffn);
    let h = x >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
    return (h ^ (h >>> 16)) & this.mask;
  }

  find(cube) {
    const a = cube & MASK64;
    const b = (cube >> 64n) & MASK64;
    const c = (cube >> 128n) & MASK64;
    const bucket = this._hash(a, b, c);
    for (let idx = this.head[bucket]; idx !== -1; idx = this.next[idx]) {
      if (this.w0[idx] === a && this.w1[idx] === b && this.w2[idx] === c) {
        return idx;
      }
    }
    return -1;
  }

  insert(cube, parentIdx, moveIdx, depth) {
    const a = cube & MASK64;
    const b = (cube >> 64n) & MASK64;
    const c = (cube >> 128n) & MASK64;
    const bucket = this._hash(a, b, c);
    for (let idx = this.head[bucket]; idx !== -1; idx = this.next[idx]) {
      if (this.w0[idx] === a && this.w1[idx] === b && this.w2[idx] === c) {
        return -1; // already present
      }
    }
    const id = this.size;
    if (id >= this.cap) return -2; // full
    this.size = id + 1;
    this.w0[id] = a;
    this.w1[id] = b;
    this.w2[id] = c;
    this.parent[id] = parentIdx;
    this.move[id] = moveIdx;
    this.depth[id] = depth;
    this.next[id] = this.head[bucket];
    this.head[bucket] = id;
    return id;
  }

  getCube(id) {
    return this.w0[id] | (this.w1[id] << 64n) | (this.w2[id] << 128n);
  }

  reconstructPath(id, reverse = false) {
    const moves = [];
    let cur = id;
    while (this.parent[cur] !== -1) {
      const mv = MOVE_INDEX_STR_5[this.move[cur]];
      moves.push(reverse ? oppositeTurn5(mv) : mv);
      cur = this.parent[cur];
    }
    if (!reverse) moves.reverse();
    return moves;
  }
}

export function checkImpossibilityInvariants5(cube1, cube2) {
  if (popcount5(cube1) !== popcount5(cube2)) {
    return 'Different total number of bonds — these 5×5×5 shapes cannot be reached from one another.';
  }
  for (let i = 0; i < BOND_CATEGORY_LIST_5.length; i++) {
    const mask = BOND_CATEGORY_LIST_5[i];
    if (popcount5(cube1 & mask) !== popcount5(cube2 & mask)) {
      return 'Incompatible bond categories — these 5×5×5 shapes cannot be reached from one another.';
    }
  }
  if (getBlockTopologySignature5(cube1) !== getBlockTopologySignature5(cube2)) {
    return 'Different rigid block shapes — these 5×5×5 shapes cannot be reached from one another.';
  }
  return null;
}

/**
 * Find the shortest legal 12-cut path transforming 5x5x5 `startCube` into `targetCube`
 * using bidirectional BFS in flat TypedArrays.
 */
export function findShortestPath5(startCube, targetCube, options = {}) {
  const { maxNodes = 400000, onProgress = null } = options;
  const s0 = closeImpliedBonds5(startCube);
  const t0 = closeImpliedBonds5(targetCube);

  if (s0 === t0) {
    return { status: 'equal', moves: [], visited: 1, depth: 0 };
  }

  const impossible = checkImpossibilityInvariants5(s0, t0);
  if (impossible) {
    return { status: 'impossible', moves: null, visited: 0, depth: 0, reason: impossible };
  }

  if (getUnblockedCuts5(s0).length === 0 || getUnblockedCuts5(t0).length === 0) {
    return {
      status: 'impossible',
      moves: null,
      visited: 2,
      depth: 0,
      reason: 'One of the 5×5×5 shapes is completely locked.',
    };
  }

  const halfCap = Math.max(512, Math.floor(maxNodes / 2) + 16);
  const fwd = new CompactCubeTable5(halfCap);
  const bwd = new CompactCubeTable5(halfCap);

  fwd.insert(s0, -1, 255, 0);
  bwd.insert(t0, -1, 255, 0);

  let fwdStart = 0;
  let fwdEnd = 1;
  let bwdStart = 0;
  let bwdEnd = 1;
  let fwdDepth = 0;
  let bwdDepth = 0;

  while (fwdStart < fwdEnd && bwdStart < bwdEnd) {
    const fwdFrontierSize = fwdEnd - fwdStart;
    const bwdFrontierSize = bwdEnd - bwdStart;
    const expandFwd = fwdFrontierSize <= bwdFrontierSize;

    const cur = expandFwd ? fwd : bwd;
    const other = expandFwd ? bwd : fwd;
    const layerStart = expandFwd ? fwdStart : bwdStart;
    const layerEnd = expandFwd ? fwdEnd : bwdEnd;
    const nextDepth = (expandFwd ? fwdDepth : bwdDepth) + 1;

    for (let idx = layerStart; idx < layerEnd; idx++) {
      const state = cur.getCube(idx);
      const prevMove = cur.move[idx];
      const forbidden = prevMove === 255 ? null : CANONICAL_FORBIDDEN_AFTER_5[MOVE_INDEX_CUT_5[prevMove]];

      for (let ci = 0; ci < CUTS_5.length; ci++) {
        const cut = CUTS_5[ci];
        if (forbidden && forbidden.has(cut)) continue;
        if ((state & BLOCKERS_5[cut]) !== 0n) continue;

        for (let dir = 1; dir <= 3; dir++) {
          const ns = applyQuarterTurn5(state, cut, dir);
          const mvIdx = ci * 3 + (dir - 1);

          const otherId = other.find(ns);
          if (otherId !== -1) {
            // Met in the middle!
            const partA = cur.reconstructPath(idx, !expandFwd);
            const midMove = MOVE_INDEX_STR_5[mvIdx];
            const partB = other.reconstructPath(otherId, expandFwd);
            const moves = expandFwd
              ? [...partA, midMove, ...partB]
              : [...partB, oppositeTurn5(midMove), ...partA];
            return {
              status: 'found',
              moves,
              visited: fwd.size + bwd.size,
              depth: fwdDepth + bwdDepth + 1,
            };
          }

          const ins = cur.insert(ns, idx, mvIdx, nextDepth);
          if (ins === -2 || fwd.size + bwd.size >= maxNodes) {
            return {
              status: 'limit',
              moves: null,
              visited: fwd.size + bwd.size,
              depth: fwdDepth + bwdDepth,
              reason: `Search limit reached (${(fwd.size + bwd.size).toLocaleString()} states).`,
            };
          }
        }
      }
    }

    if (expandFwd) {
      fwdStart = layerEnd;
      fwdEnd = fwd.size;
      fwdDepth = nextDepth;
    } else {
      bwdStart = layerEnd;
      bwdEnd = bwd.size;
      bwdDepth = nextDepth;
    }

    if (onProgress) {
      onProgress({
        depth: fwdDepth + bwdDepth,
        visited: fwd.size + bwd.size,
      });
    }
  }

  return {
    status: 'impossible',
    moves: null,
    visited: fwd.size + bwd.size,
    depth: fwdDepth + bwdDepth,
    reason: 'Exhausted the reachable 5×5×5 shapespace component — target shape is unreachable.',
  };
}

/**
 * Analyze the reachable shapespace component of a 5x5x5 cube up to `maxNodes`.
 */
export function analyzeShapespace5(inputCube, { maxNodes = 500 } = {}) {
  const start = closeImpliedBonds5(inputCube);
  if (getUnblockedCuts5(start).length === 0) {
    return { componentSize: 1, maxDepth: 0, isExact: true };
  }
  const visited = new Set([start]);
  let frontier = [start];
  let depth = 0;

  while (frontier.length > 0) {
    const next = [];
    for (let i = 0; i < frontier.length; i++) {
      const s = frontier[i];
      for (let ci = 0; ci < CUTS_5.length; ci++) {
        const cut = CUTS_5[ci];
        if ((s & BLOCKERS_5[cut]) !== 0n) continue;
        for (let dir = 1; dir <= 3; dir++) {
          const ns = applyQuarterTurn5(s, cut, dir);
          if (!visited.has(ns)) {
            if (visited.size >= maxNodes) {
              return { componentSize: visited.size, maxDepth: depth + 1, isExact: false };
            }
            visited.add(ns);
            next.push(ns);
          }
        }
      }
    }
    if (next.length > 0) depth++;
    frontier = next;
  }

  return { componentSize: visited.size, maxDepth: depth, isExact: true };
}

/**
 * Generate randomized out-and-back shape-preserving loops from `startCube` for
 * guide synthesis on high-diameter / large shapespaces.
 */
export function randomOutAndBack5(startCube, { trials = 60, maxLen = 10, rng = Math.random } = {}) {
  const loops = [];
  const seen = new Set();

  for (let t = 0; t < trials; t++) {
    let cur = startCube;
    const path = [];
    let prevCut = null;
    for (let step = 0; step < maxLen; step++) {
      const forbidden = prevCut ? CANONICAL_FORBIDDEN_AFTER_5[prevCut] : null;
      const legal = [];
      for (let ci = 0; ci < CUTS_5.length; ci++) {
        const cut = CUTS_5[ci];
        if (forbidden && forbidden.has(cut)) continue;
        if ((cur & BLOCKERS_5[cut]) === 0n) legal.push(cut);
      }
      if (legal.length === 0) break;
      const cut = legal[Math.floor(rng() * legal.length)];
      const dir = 1 + Math.floor(rng() * 3);
      cur = applyQuarterTurn5(cur, cut, dir);
      path.push(formatTurn5(cut, dir));
      prevCut = cut;

      if (cur === startCube) {
        const key = path.join(' ');
        if (!seen.has(key)) {
          seen.add(key);
          loops.push(path.slice());
        }
        break;
      }
    }
  }
  return loops;
}
