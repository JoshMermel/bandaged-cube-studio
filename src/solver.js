// Shapespace search algorithms for bandaged 3x3x3 cubes:
// - Bidirectional BFS (Meet-in-the-Middle) shortest-path solver
// - Systematic BFS fundamental-cycle loop finder
// - Randomized out-and-back loop finder
// - Symmetry-based loop clustering & bounded shapespace statistics

import {
  BLOCKERS,
  CANONICAL_FORBIDDEN_AFTER,
  FACES,
  applyQuarterTurn,
  centerCoreBondCount,
  centerCoreBondsMask,
  centerEdgeBondCount,
  doTurn,
  edgeCornerBondCount,
  getUnblockedFaces,
  invertSequence,
  oppositeTurn,
  popcount,
  simplifySequence,
} from './cube.js';
import {
  analyzePermutation,
  conjugateCubeState,
  getStateAfterMoves,
  invertCubeState,
  serializeCubeState,
} from './cubie.js';
import { closeImpliedBonds, getShapeAutomorphisms } from './symmetry.js';

export const DEFAULT_MAX_NODES = 1_500_000;

function shuffleInPlace(array, rng = Math.random) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = array[i];
    array[i] = array[j];
    array[j] = tmp;
  }
  return array;
}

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

function reconstructPath(meetState, fwdSeen, bwdSeen) {
  const fwdMoves = reconstructForwardPath(meetState, fwdSeen);

  const bwdMoves = [];
  let cur = meetState;
  while (true) {
    const entry = bwdSeen.get(cur);
    if (!entry || entry.parent === null) break;
    bwdMoves.push(oppositeTurn(entry.move));
    cur = entry.parent;
  }

  return fwdMoves.concat(bwdMoves);
}

/**
 * Compute instant, zero-search summary stats for a single cube configuration.
 */
export function getCubeSummary(cube) {
  const unblockedFaces = getUnblockedFaces(cube);
  return {
    totalBonds: popcount(cube),
    centerCore: centerCoreBondCount(cube),
    centerEdge: centerEdgeBondCount(cube),
    edgeCorner: edgeCornerBondCount(cube),
    unblockedFaces,
    automorphismCount: getShapeAutomorphisms(cube).length,
  };
}

/**
 * Explore the connected component of `cube` in shapespace up to `maxNodes` states
 * to compute component size, eccentricity (max distance), depth distribution,
 * dead-end count, and average turnable faces.
 */
export function analyzeShapespace(cube, options = {}) {
  const { maxNodes = 50_000, onProgress = null } = options;

  const summary = getCubeSummary(cube);
  const visited = new Set([cube]);
  let frontier = [{ state: cube, lastFace: null }];
  const depthCounts = [1];

  let deadEndCount = summary.unblockedFaces.length <= 1 ? 1 : 0;
  let totalUnblockedSum = summary.unblockedFaces.length;
  let capped = false;

  while (frontier.length > 0) {
    const nextFrontier = [];

    for (let i = 0; i < frontier.length; i++) {
      const { state, lastFace } = frontier[i];
      const forbiddenOpposite =
        lastFace !== null ? CANONICAL_FORBIDDEN_AFTER[lastFace] : undefined;

      for (let f = 0; f < FACES.length; f++) {
        const face = FACES[f];
        if (face === lastFace || face === forbiddenOpposite) continue;
        if ((state & BLOCKERS[face]) !== 0n) continue;

        const t1 = applyQuarterTurn(state, face);
        const t2 = applyQuarterTurn(t1, face);
        const t3 = applyQuarterTurn(t2, face);
        const nextStates = [t1, t2, t3];

        for (let k = 0; k < 3; k++) {
          const nextState = nextStates[k];
          if (visited.has(nextState)) continue;

          if (visited.size >= maxNodes) {
            capped = true;
            break;
          }

          visited.add(nextState);
          const unblockedCount = getUnblockedFaces(nextState).length;
          totalUnblockedSum += unblockedCount;
          if (unblockedCount <= 1) deadEndCount++;

          nextFrontier.push({ state: nextState, lastFace: face });
        }

        if (capped) break;
      }

      if (capped) break;
    }

    if (nextFrontier.length > 0) {
      depthCounts.push(nextFrontier.length);
    }

    if (onProgress) {
      onProgress({
        visited: visited.size,
        depth: depthCounts.length - 1,
      });
    }

    if (capped) break;
    frontier = nextFrontier;
  }

  return {
    ...summary,
    componentSize: visited.size,
    isExact: !capped,
    maxDistance: depthCounts.length - 1,
    depthCounts,
    deadEndCount,
    avgUnblockedFaces: visited.size > 0 ? totalUnblockedSum / visited.size : 0,
  };
}

/**
 * Find a shortest move sequence (in HTM / face-turn metric) transforming
 * `cube1` into `cube2` via bidirectional BFS.
 */
export function findShortestPath(rawCube1, rawCube2, options = {}) {
  const {
    randomize = false,
    maxNodes = DEFAULT_MAX_NODES,
    onProgress = null,
    rng = Math.random,
  } = options;

  if (rawCube1 === rawCube2) {
    return { status: 'equal', moves: [], visited: 0 };
  }

  const cube1 = closeImpliedBonds(rawCube1);
  const cube2 = closeImpliedBonds(rawCube2);

  if (cube1 === cube2) {
    return { status: 'equal', moves: [], visited: 0 };
  }

  // Fast-reject invariants before allocating search structures.
  if (centerCoreBondsMask(cube1) !== centerCoreBondsMask(cube2)) {
    const reason =
      centerCoreBondCount(cube1) !== centerCoreBondCount(cube2)
        ? 'Cubes have different numbers of center-core bonds'
        : 'Cubes have center-core bonds on different faces';
    return { status: 'impossible', moves: null, reason, visited: 0 };
  }
  if (centerEdgeBondCount(cube1) !== centerEdgeBondCount(cube2)) {
    return {
      status: 'impossible',
      moves: null,
      reason: 'Cubes have different numbers of center-edge bonds',
      visited: 0,
    };
  }
  if (edgeCornerBondCount(cube1) !== edgeCornerBondCount(cube2)) {
    return {
      status: 'impossible',
      moves: null,
      reason: 'Cubes have different numbers of edge-corner bonds',
      visited: 0,
    };
  }

  const fwdSeen = new Map([[cube1, { parent: null, move: null }]]);
  const bwdSeen = new Map([[cube2, { parent: null, move: null }]]);

  let fwdFrontier = [{ state: cube1, lastFace: null }];
  let bwdFrontier = [{ state: cube2, lastFace: null }];
  let fwdDepth = 0;
  let bwdDepth = 0;

  const faceOrder = FACES.slice();
  const turnOrder = [0, 1, 2];

  // Stop as soon as EITHER frontier is empty: if one component is exhausted
  // without intersecting the other, no path can exist.
  while (fwdFrontier.length > 0 && bwdFrontier.length > 0) {
    const visited = fwdSeen.size + bwdSeen.size;
    if (visited >= maxNodes) {
      return {
        status: 'limit',
        moves: null,
        reason: `Search limit reached after exploring ${visited.toLocaleString()} states`,
        visited,
      };
    }

    const expandForward = fwdFrontier.length <= bwdFrontier.length;
    const activeFrontier = expandForward ? fwdFrontier : bwdFrontier;
    const activeSeen = expandForward ? fwdSeen : bwdSeen;
    const otherSeen = expandForward ? bwdSeen : fwdSeen;

    const nextFrontier = [];

    for (let i = 0; i < activeFrontier.length; i++) {
      const { state, lastFace } = activeFrontier[i];
      const forbiddenOpposite =
        lastFace !== null ? CANONICAL_FORBIDDEN_AFTER[lastFace] : undefined;

      if (randomize) {
        shuffleInPlace(faceOrder, rng);
      }

      for (let f = 0; f < faceOrder.length; f++) {
        const face = faceOrder[f];
        if (face === lastFace || face === forbiddenOpposite) continue;
        if ((state & BLOCKERS[face]) !== 0n) continue;

        const t1 = applyQuarterTurn(state, face);
        const t2 = applyQuarterTurn(t1, face);
        const t3 = applyQuarterTurn(t2, face);

        const nextStates = [t1, t2, t3];
        const nextMoves = [face, `${face}2`, `${face}'`];

        if (randomize) {
          shuffleInPlace(turnOrder, rng);
        }

        for (let k = 0; k < 3; k++) {
          const idx = randomize ? turnOrder[k] : k;
          const nextState = nextStates[idx];

          if (activeSeen.has(nextState)) continue;

          const move = nextMoves[idx];
          activeSeen.set(nextState, { parent: state, move });

          if (otherSeen.has(nextState)) {
            const moves = reconstructPath(nextState, fwdSeen, bwdSeen);
            return {
              status: 'found',
              moves,
              visited: fwdSeen.size + bwdSeen.size,
            };
          }

          nextFrontier.push({ state: nextState, lastFace: face });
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
      fwdFrontier = nextFrontier;
      fwdDepth++;
    } else {
      bwdFrontier = nextFrontier;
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
    reason: 'No path found between these shapes',
    visited: fwdSeen.size + bwdSeen.size,
  };
}

/**
 * Group an array of loop move sequences by actual 3x3x3 cube state effect
 * (optionally modulo shape automorphisms Aut(cube) and/or state inversion,
 * and optionally filtering out no-op / identity loops).
 *
 * When multiple algorithms have the same effect (or symmetric/inverse effect),
 * all of them are kept in the same cluster with the shortest sequence promoted
 * to `representative` and longer/symmetric alternatives listed in `variants`.
 *
 * @param {string[][]} loops
 * @param {bigint} cube
 * @param {{
 *   mode?: 'symmetry' | 'inverse' | 'effect' | 'none',
 *   trackCenters?: boolean,
 *   hideNoOps?: boolean,
 * }} options
 */
export function clusterLoopsByEffect(loops, cube, options = {}) {
  const {
    mode = 'symmetry',
    trackCenters = false,
    hideNoOps = true,
  } = options;

  const auts = getShapeAutomorphisms(cube);
  const identitySym = auts.find((s) => s.isIdentity);
  const activeSyms = mode === 'symmetry' ? auts : [identitySym];
  const includeInverse = mode === 'symmetry' || mode === 'inverse';

  // Deduplicate exact move strings and optionally filter no-op (identity) loops
  const uniqueEntries = [];
  const seenMoveStr = new Set();
  let filteredNoOpCount = 0;

  for (const rawMoves of loops) {
    const moves = simplifySequence(rawMoves);
    if (moves.length === 0) continue;
    const moveKey = moves.join(' ');
    if (seenMoveStr.has(moveKey)) continue;
    seenMoveStr.add(moveKey);

    const state = getStateAfterMoves(moves, 1);
    const analysis = analyzePermutation(state, { trackCenters });
    if (hideNoOps && analysis.isIdentity) {
      filteredNoOpCount++;
      continue;
    }
    const stateKey = serializeCubeState(state, { trackCenters });
    uniqueEntries.push({ moves, moveKey, state, stateKey });
  }

  if (mode === 'none') {
    uniqueEntries.sort(
      (a, b) => a.moves.length - b.moves.length || a.moveKey.localeCompare(b.moveKey),
    );
    return {
      automorphismCount: auts.length,
      filteredNoOpCount,
      totalBeforeClustering: uniqueEntries.length,
      clusters: uniqueEntries.map((e) => ({
        representative: e.moves,
        variants: [],
        orbitSize: 1,
      })),
    };
  }

  // Group entries by canonical state orbit key under activeSyms x {id, inv}
  const clusterMap = new Map();

  for (const entry of uniqueEntries) {
    const invState = includeInverse ? invertCubeState(entry.state) : null;
    const orbitSet = new Set();
    let canonicalKey = null;

    for (let i = 0; i < activeSyms.length; i++) {
      const sym = activeSyms[i];
      const tKey = serializeCubeState(conjugateCubeState(entry.state, sym), {
        trackCenters,
      });
      orbitSet.add(tKey);
      if (canonicalKey === null || tKey < canonicalKey) {
        canonicalKey = tKey;
      }

      if (invState) {
        const tiKey = serializeCubeState(conjugateCubeState(invState, sym), {
          trackCenters,
        });
        orbitSet.add(tiKey);
        if (tiKey < canonicalKey) {
          canonicalKey = tiKey;
        }
      }
    }

    let cluster = clusterMap.get(canonicalKey);
    if (!cluster) {
      cluster = {
        entries: [],
        orbitSize: orbitSet.size,
      };
      clusterMap.set(canonicalKey, cluster);
    }
    cluster.entries.push(entry);
  }

  const clusters = [];
  for (const cluster of clusterMap.values()) {
    // Shortest move sequence becomes representative; tie-break lexicographically
    cluster.entries.sort(
      (a, b) => a.moves.length - b.moves.length || a.moveKey.localeCompare(b.moveKey),
    );
    const rep = cluster.entries[0];
    const repInvState = includeInverse ? invertCubeState(rep.state) : null;

    // Map transformed stateKey -> simplest relation label relative to `rep`
    const relationByStateKey = new Map();
    relationByStateKey.set(rep.stateKey, 'same effect');

    if (repInvState) {
      const invKey = serializeCubeState(repInvState, { trackCenters });
      if (!relationByStateKey.has(invKey)) {
        relationByStateKey.set(invKey, 'inverse');
      }
    }

    for (let i = 0; i < activeSyms.length; i++) {
      const sym = activeSyms[i];
      if (sym.isIdentity) continue;
      const baseLabel = sym.isMirror ? 'mirror' : 'rotation';
      const tKey = serializeCubeState(conjugateCubeState(rep.state, sym), {
        trackCenters,
      });
      if (!relationByStateKey.has(tKey)) {
        relationByStateKey.set(tKey, baseLabel);
      }
      if (repInvState) {
        const tiKey = serializeCubeState(conjugateCubeState(repInvState, sym), {
          trackCenters,
        });
        if (!relationByStateKey.has(tiKey)) {
          relationByStateKey.set(tiKey, `${baseLabel} + inverse`);
        }
      }
    }

    const variants = cluster.entries.slice(1).map((e) => ({
      moves: e.moves,
      relation: relationByStateKey.get(e.stateKey) || 'equivalent',
    }));

    clusters.push({
      representative: rep.moves,
      variants,
      orbitSize: cluster.orbitSize,
    });
  }

  clusters.sort(
    (a, b) =>
      a.representative.length - b.representative.length ||
      a.representative.join(' ').localeCompare(b.representative.join(' ')),
  );

  return {
    automorphismCount: auts.length,
    filteredNoOpCount,
    totalBeforeClustering: uniqueEntries.length,
    clusters,
  };
}

/**
 * Returns true if the move sequence is a conjugate (X ... X'), meaning its
 * first and last moves cancel as a setup/undo pair around an inner loop.
 */
export function isConjugateLoop(moves) {
  return moves.length >= 3 && moves[0] === oppositeTurn(moves[moves.length - 1]);
}

/**
 * Systematically discover shortest fundamental loops starting and ending at
 * `cube` via breadth-first exploration of non-tree edges up to `maxLength` moves.
 */
export function findSystematicLoops(cube, options = {}) {
  const {
    maxLength = 10,
    maxLoops = 200,
    maxNodes = 150_000,
    clusterMode = 'symmetry',
    includeConjugates = true,
    trackCenters = false,
    hideNoOps = true,
    onProgress = null,
  } = options;

  const safeMaxLen = Math.max(1, Math.min(20, Math.floor(Number(maxLength) || 10)));
  const safeMaxLoops = Math.max(1, Math.min(1000, Math.floor(Number(maxLoops) || 200)));

  if (getUnblockedFaces(cube).length === 0) {
    return {
      status: 'locked',
      mode: 'systematic',
      loops: [],
      clusters: [],
      filteredNoOpCount: 0,
      automorphismCount: getShapeAutomorphisms(cube).length,
      visited: 1,
      truncated: false,
      reason: 'All faces are blocked — no turns are possible',
    };
  }

  // BFS tree: state -> { parent, move, depth }
  const seen = new Map([[cube, { parent: null, move: null, depth: 0 }]]);
  let frontier = [{ state: cube, lastFace: null, depth: 0 }];

  const maxExpandDepth = Math.floor((safeMaxLen - 1) / 2);

  const uniqueRawLoops = new Map();
  let truncated = false;

  for (let d = 0; d <= maxExpandDepth && frontier.length > 0; d++) {
    const nextFrontier = [];

    for (let i = 0; i < frontier.length; i++) {
      const { state, lastFace, depth } = frontier[i];
      const forbiddenOpposite =
        lastFace !== null ? CANONICAL_FORBIDDEN_AFTER[lastFace] : undefined;

      for (let f = 0; f < FACES.length; f++) {
        const face = FACES[f];
        if (face === lastFace || face === forbiddenOpposite) continue;
        if ((state & BLOCKERS[face]) !== 0n) continue;

        const t1 = applyQuarterTurn(state, face);
        const t2 = applyQuarterTurn(t1, face);
        const t3 = applyQuarterTurn(t2, face);

        const nextStates = [t1, t2, t3];
        const nextMoves = [face, `${face}2`, `${face}'`];

        for (let k = 0; k < 3; k++) {
          const nextState = nextStates[k];
          const move = nextMoves[k];
          const existing = seen.get(nextState);

          if (!existing) {
            if (seen.size >= maxNodes) {
              truncated = true;
              continue;
            }
            seen.set(nextState, { parent: state, move, depth: depth + 1 });
            if (depth + 1 <= maxExpandDepth) {
              nextFrontier.push({ state: nextState, lastFace: face, depth: depth + 1 });
            }
          } else {
            if (depth + 1 + existing.depth > safeMaxLen) continue;

            const pathU = reconstructForwardPath(state, seen);
            const pathV = reconstructForwardPath(nextState, seen);
            const cycle = simplifySequence(
              pathU.concat([move], invertSequence(pathV)),
            );

            if (cycle.length === 0 || cycle.length > safeMaxLen) continue;
            if (!includeConjugates && isConjugateLoop(cycle)) continue;

            const key = cycle.join(' ');
            if (!uniqueRawLoops.has(key)) {
              uniqueRawLoops.set(key, cycle);
              if (uniqueRawLoops.size >= safeMaxLoops * 8) {
                truncated = true;
                break;
              }
            }
          }
        }

        if (truncated) break;
      }

      if (truncated) break;
    }

    if (onProgress) {
      onProgress({
        depth: d + 1,
        maxDepth: maxExpandDepth + 1,
        visited: seen.size,
        found: uniqueRawLoops.size,
      });
    }

    if (truncated) break;
    frontier = nextFrontier;
  }

  const allLoops = Array.from(uniqueRawLoops.values()).sort(
    (a, b) => a.length - b.length || a.join(' ').localeCompare(b.join(' ')),
  );

  const clustered = clusterLoopsByEffect(allLoops, cube, {
    mode: clusterMode,
    trackCenters,
    hideNoOps,
  });
  const clusters = clustered.clusters.slice(0, safeMaxLoops).map((c) => ({
    ...c,
    isConjugate: isConjugateLoop(c.representative),
  }));

  if (clustered.clusters.length > safeMaxLoops) {
    truncated = true;
  }

  return {
    status: 'done',
    mode: 'systematic',
    loops: allLoops,
    clusters,
    totalUniqueBeforeClustering: clustered.totalBeforeClustering,
    filteredNoOpCount: clustered.filteredNoOpCount,
    automorphismCount: clustered.automorphismCount,
    visited: seen.size,
    truncated,
  };
}

const SUFFIXES = ['', '2', "'"];

/**
 * Perform a random legal walk of up to `dist` moves from `cube`, then find a
 * randomized shortest path back to `cube`, returning the simplified loop.
 */
export function randomOutAndBack(cube, dist, options = {}) {
  const { maxNodes = 250_000, rng = Math.random } = options;

  let current = cube;
  let lastFace = null;
  const outPath = [];

  for (let step = 0; step < dist; step++) {
    const unblocked = getUnblockedFaces(current);
    const candidates =
      lastFace === null
        ? unblocked
        : unblocked.filter((face) => face !== lastFace);

    if (candidates.length === 0) {
      break;
    }

    const face = candidates[Math.floor(rng() * candidates.length)];
    const suffix = SUFFIXES[Math.floor(rng() * 3)];
    const move = face + suffix;

    current = doTurn(current, move);
    outPath.push(move);
    lastFace = face;
  }

  if (outPath.length === 0) {
    return { moves: [], hitLimit: false };
  }

  if (current === cube) {
    return { moves: simplifySequence(outPath), hitLimit: false };
  }

  const back = findShortestPath(current, cube, {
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

  return {
    moves: simplifySequence(outPath.concat(back.moves)),
    hitLimit: false,
  };
}

/**
 * Run multiple randomized out-and-back trials to discover unique loops in the
 * shapespace of `cube`, optionally clustered by shape symmetry / inversion.
 */
export function findLoops(cube, options = {}) {
  const {
    pathLen = 10,
    trials = 10,
    maxNodesPerTrial = 250_000,
    clusterMode = 'symmetry',
    includeConjugates = true,
    trackCenters = false,
    hideNoOps = true,
    onProgress = null,
    rng = Math.random,
  } = options;

  const safePathLen = Math.max(1, Math.min(200, Math.floor(Number(pathLen) || 1)));
  const safeTrials = Math.max(1, Math.min(500, Math.floor(Number(trials) || 1)));

  if (getUnblockedFaces(cube).length === 0) {
    return {
      status: 'locked',
      mode: 'random',
      loops: [],
      clusters: [],
      filteredNoOpCount: 0,
      automorphismCount: getShapeAutomorphisms(cube).length,
      trialsRun: 0,
      hitLimitCount: 0,
      reason: 'All faces are blocked — no turns are possible',
    };
  }

  const seenAlgs = new Map();
  let hitLimitCount = 0;

  for (let i = 0; i < safeTrials; i++) {
    const { moves, hitLimit } = randomOutAndBack(cube, safePathLen, {
      maxNodes: maxNodesPerTrial,
      rng,
    });
    if (hitLimit) {
      hitLimitCount++;
    }
    if (moves.length > 0 && (includeConjugates || !isConjugateLoop(moves))) {
      const key = moves.join(' ');
      if (!seenAlgs.has(key)) {
        seenAlgs.set(key, moves);
      }
    }

    if (onProgress) {
      onProgress({
        completed: i + 1,
        total: safeTrials,
        found: seenAlgs.size,
      });
    }
  }

  const loops = Array.from(seenAlgs.values()).sort(
    (a, b) => a.length - b.length || a.join(' ').localeCompare(b.join(' ')),
  );

  const clustered = clusterLoopsByEffect(loops, cube, {
    mode: clusterMode,
    trackCenters,
    hideNoOps,
  });
  const clusters = clustered.clusters.map((c) => ({
    ...c,
    isConjugate: isConjugateLoop(c.representative),
  }));

  return {
    status: 'done',
    mode: 'random',
    loops,
    clusters,
    totalUniqueBeforeClustering: clustered.totalBeforeClustering,
    filteredNoOpCount: clustered.filteredNoOpCount,
    automorphismCount: clustered.automorphismCount,
    trialsRun: safeTrials,
    hitLimitCount,
  };
}
