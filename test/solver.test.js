import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ALL_MOVES,
  CENTER_CORE_INDICES,
  FACE_CENTER_BOND,
  applySequence,
  canDoTurn,
  doTurn,
  makeBitSet,
} from '../src/cube.js';
import { findLoops, findShortestPath, randomOutAndBack } from '../src/solver.js';

// Simple deterministic PRNG (mulberry32) for reproducible tests.
function makeRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Reference unpruned single-direction BFS for verifying exact shortest path lengths.
function referenceShortestDistance(start, goal, maxDepth = 5) {
  if (start === goal) return 0;
  const seen = new Set([start]);
  let frontier = [start];
  for (let depth = 1; depth <= maxDepth; depth++) {
    const next = [];
    for (const state of frontier) {
      for (const move of ALL_MOVES) {
        if (!canDoTurn(state, move)) continue;
        const turned = doTurn(state, move);
        if (turned === goal) return depth;
        if (!seen.has(turned)) {
          seen.add(turned);
          next.push(turned);
        }
      }
    }
    frontier = next;
  }
  return null;
}

test('findShortestPath handles equal cubes and impossible invariants', () => {
  const c = makeBitSet([0, 3, 12]);
  const eq = findShortestPath(c, c);
  assert.equal(eq.status, 'equal');
  assert.deepEqual(eq.moves, []);

  // Different center-core counts
  const cc1 = makeBitSet([FACE_CENTER_BOND.U]);
  const cc0 = 0n;
  assert.equal(findShortestPath(cc1, cc0).status, 'impossible');

  // Same center-core count (1 each) but on DIFFERENT faces -> still impossible!
  const ccU = makeBitSet([FACE_CENTER_BOND.U]);
  const ccD = makeBitSet([FACE_CENTER_BOND.D]);
  const diffFace = findShortestPath(ccU, ccD);
  assert.equal(diffFace.status, 'impossible');
  assert.equal(diffFace.visited, 0);

  // Different center-edge or edge-corner counts
  assert.equal(findShortestPath(makeBitSet([3]), makeBitSet([3, 5])).status, 'impossible');
  assert.equal(findShortestPath(makeBitSet([0]), makeBitSet([0, 1])).status, 'impossible');
});

function randomLegalWalk(start, steps, rng) {
  let state = start;
  let lastFace = null;
  for (let i = 0; i < steps; i++) {
    const legal = ALL_MOVES.filter((m) => m[0] !== lastFace && canDoTurn(state, m));
    if (legal.length === 0) break;
    const move = legal[Math.floor(rng() * legal.length)];
    state = doTurn(state, move);
    lastFace = move[0];
  }
  return state;
}

test('findShortestPath finds optimal legal paths matching reference BFS', () => {
  const rng = makeRng(2026);
  // Moderately bandaged starting cube with bonds across multiple faces.
  const start = makeBitSet([1, 2, 3, 4, 6, 13, 14, 17, 22, 23, 25, 43, 45, 48]);

  let testedPairs = 0;
  for (let steps = 1; steps <= 5; steps++) {
    for (let trial = 0; trial < 4; trial++) {
      const goal = randomLegalWalk(start, steps, rng);
      if (goal === start) continue;

      const res = findShortestPath(start, goal);
      assert.equal(res.status, 'found');
      assert.equal(applySequence(start, res.moves), goal);

      const refDist = referenceShortestDistance(start, goal, steps);
      assert.equal(
        res.moves.length,
        refDist,
        `Expected optimal length ${refDist} (walk ${steps}), got ${res.moves.length} (${res.moves.join(' ')})`,
      );
      testedPairs++;
    }
  }
  assert.ok(testedPairs >= 15, `Expected at least 15 non-trivial pairs, tested ${testedPairs}`);
});

test('findShortestPath stops immediately when the smaller component is exhausted', () => {
  // Construct two cubes with IDENTICAL bond category counts (0 center-core, 6 center-edge, 0 edge-corner):
  // cube1 has 1 center-edge bond blocking EACH of the 6 faces -> completely locked (component size 1).
  // cube2 puts all 6 center-edge bonds on just 2 faces -> huge connected component.
  const cube1 = makeBitSet([8, 6, 34, 5, 13, 3]); // blocks B, L, U, R, D, F respectively
  const cube2 = makeBitSet([3, 23, 25, 45, 5, 15]); // only blocks F, R, D -> B, L, U free!

  const res = findShortestPath(cube1, cube2);
  assert.equal(res.status, 'not_found');
  // Must terminate immediately once cube1's 1-node frontier empties (NOT exhaust cube2!)
  assert.ok(res.visited <= 20, `Expected quick termination, visited ${res.visited}`);
});

test('findShortestPath respects maxNodes limit', () => {
  const rng = makeRng(999);
  const start = makeBitSet([1, 2, 3, 4, 6, 13, 14, 17, 22, 23, 25, 43, 45, 48]);
  const goal = randomLegalWalk(start, 12, rng);
  assert.notEqual(goal, start);

  const unconstrained = findShortestPath(start, goal);
  assert.equal(unconstrained.status, 'found');
  assert.ok(unconstrained.visited > 5, `Expected > 5 visited states, got ${unconstrained.visited}`);

  const limited = findShortestPath(start, goal, { maxNodes: 4 });
  assert.equal(limited.status, 'limit');
  assert.equal(limited.moves, null);
});

test('findLoops handles fully locked cube cleanly without bogus moves', () => {
  const locked = makeBitSet(CENTER_CORE_INDICES);
  const res = findLoops(locked, { pathLen: 10, trials: 5 });
  assert.equal(res.status, 'locked');
  assert.deepEqual(res.loops, []);

  const walk = randomOutAndBack(locked, 10);
  assert.deepEqual(walk.moves, []);
});

test('findLoops handles single-turnable-face cube without invalid moves', () => {
  // Lock 5 centers; leave only U free.
  const onlyU = makeBitSet([
    FACE_CENTER_BOND.B,
    FACE_CENTER_BOND.L,
    FACE_CENTER_BOND.R,
    FACE_CENTER_BOND.D,
    FACE_CENTER_BOND.F,
  ]);
  const res = findLoops(onlyU, { pathLen: 8, trials: 10, rng: makeRng(42) });
  assert.equal(res.status, 'done');
  for (const moves of res.loops) {
    assert.ok(moves.length > 0);
    assert.equal(applySequence(onlyU, moves), onlyU);
  }
});

test('findLoops returns valid, unique, sorted loops returning to starting shape', () => {
  // Bandaged cube with a 2x2x2 block in DFL (leaves U, R, B free)
  const block222 = makeBitSet([1, 2, 3, 4, 6, 13, 14, 17, 22, 23, 25]);
  const res = findLoops(block222, { pathLen: 6, trials: 20, rng: makeRng(1234) });
  assert.equal(res.status, 'done');
  assert.ok(res.loops.length > 0, 'Expected at least one loop');

  const seen = new Set();
  for (let i = 0; i < res.loops.length; i++) {
    const moves = res.loops[i];
    assert.ok(moves.length > 0);
    assert.equal(applySequence(block222, moves), block222);

    const key = moves.join(' ');
    assert.equal(seen.has(key), false, `Duplicate loop returned: ${key}`);
    seen.add(key);

    if (i > 0) {
      assert.ok(res.loops[i - 1].length <= moves.length, 'Loops should be sorted by length');
    }
  }
});

test('findLoops safely clamps bad pathLen and trials values', () => {
  const cube = makeBitSet([0, 1, 2, 3, 4, 12, 13, 14]);
  const res = findLoops(cube, { pathLen: -5, trials: '', rng: makeRng(7) });
  assert.equal(res.status, 'done');
  assert.equal(res.trialsRun, 1);
});
