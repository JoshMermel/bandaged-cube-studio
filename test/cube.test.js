import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ALL_BONDS_MASK,
  BLOCKERS,
  BOND_COUNT,
  CENTER_CORE_INDICES,
  CENTER_EDGE_INDICES,
  EDGE_CORNER_INDICES,
  FACES,
  FACE_CENTER_BOND,
  FACE_CYCLES,
  applyQuarterTurn,
  applySequence,
  canDoTurn,
  canonicalOrder,
  centerCoreBondCount,
  centerEdgeBondCount,
  doTurn,
  edgeCornerBondCount,
  explorerUrl,
  formatCubeHex,
  getBit,
  makeBitSet,
  oppositeTurn,
  parseCubeHex,
  popcount,
  setBit,
  simplifySequence,
} from '../src/cube.js';
import { NET_FACES } from '../src/net-ui.js';

function referenceApplyCycles(cube, cycles) {
  let out = cube;
  for (const perm of cycles) {
    const start = getBit(out, perm[0]);
    for (let i = 0; i < perm.length - 1; i++) {
      out = setBit(out, perm[i], getBit(out, perm[i + 1]));
    }
    out = setBit(out, perm[perm.length - 1], start);
  }
  return out;
}

test('blockers and bond categories cleanly partition all 54 bonds', () => {
  let blockerUnion = 0n;
  for (const face of FACES) {
    assert.equal(popcount(BLOCKERS[face]), 9);
    assert.equal(blockerUnion & BLOCKERS[face], 0n, `${face} overlaps another blocker`);
    blockerUnion |= BLOCKERS[face];
  }
  assert.equal(blockerUnion, ALL_BONDS_MASK);

  const allCategorized = [
    ...CENTER_CORE_INDICES,
    ...CENTER_EDGE_INDICES,
    ...EDGE_CORNER_INDICES,
  ];
  assert.equal(allCategorized.length, BOND_COUNT);
  assert.equal(new Set(allCategorized).size, BOND_COUNT);
  assert.equal(makeBitSet(allCategorized), ALL_BONDS_MASK);
});

test('NET_FACES matches bond geometry (centers, center-edge 1x, edge-corner 2x)', () => {
  const seamCounts = new Map();
  const seenCenters = new Map();

  for (const def of NET_FACES) {
    assert.equal(def.centerBond, FACE_CENTER_BOND[def.face]);
    seenCenters.set(def.face, def.centerBond);

    for (const row of def.vEdges) {
      for (const bondId of row) {
        seamCounts.set(bondId, (seamCounts.get(bondId) ?? 0) + 1);
      }
    }
    for (const row of def.hEdges) {
      for (const bondId of row) {
        seamCounts.set(bondId, (seamCounts.get(bondId) ?? 0) + 1);
      }
    }
  }

  assert.equal(seenCenters.size, 6);
  for (const idx of CENTER_CORE_INDICES) {
    assert.equal(seamCounts.has(idx), false, `center-core bond ${idx} should not be a seam`);
  }
  for (const idx of CENTER_EDGE_INDICES) {
    assert.equal(seamCounts.get(idx), 1, `center-edge bond ${idx} should appear once`);
  }
  for (const idx of EDGE_CORNER_INDICES) {
    assert.equal(seamCounts.get(idx), 2, `edge-corner bond ${idx} should appear twice`);
  }
});

test('compiled fast turns match reference cycle permutation for all faces and modifiers', () => {
  const sampleCubes = [
    0n,
    ALL_BONDS_MASK,
    0x15555555555555n,
    0x2aaaaaaaaaaaaan,
    0x3f00f00f00f00fn,
    ...Array.from({ length: BOND_COUNT }, (_, i) => 1n << BigInt(i)),
  ];

  for (const cube of sampleCubes) {
    for (const face of FACES) {
      const ref1 = referenceApplyCycles(cube, FACE_CYCLES[face]);
      const ref2 = referenceApplyCycles(ref1, FACE_CYCLES[face]);
      const ref3 = referenceApplyCycles(ref2, FACE_CYCLES[face]);
      const ref4 = referenceApplyCycles(ref3, FACE_CYCLES[face]);

      assert.equal(ref4, cube, `${face}^4 should be identity`);
      assert.equal(applyQuarterTurn(cube, face), ref1);
      assert.equal(doTurn(cube, face), ref1);
      assert.equal(doTurn(cube, `${face}2`), ref2);
      assert.equal(doTurn(cube, `${face}'`), ref3);
    }
  }
});

test('doTurn rejects invalid turn names', () => {
  assert.throws(() => doTurn(0n, '0'));
  assert.throws(() => doTurn(0n, 'X'));
  assert.throws(() => doTurn(0n, ''));
  assert.equal(canDoTurn(0n, '0'), false);
});

test('opposite faces commute and adjacent faces satisfy cube bond group relations', () => {
  const cube = 0x123456789abcdfn & ALL_BONDS_MASK;

  // Opposite faces commute
  assert.equal(doTurn(doTurn(cube, 'R'), 'L'), doTurn(doTurn(cube, 'L'), 'R'));
  assert.equal(doTurn(doTurn(cube, 'U'), 'D'), doTurn(doTurn(cube, 'D'), 'U'));
  assert.equal(doTurn(doTurn(cube, 'F'), 'B'), doTurn(doTurn(cube, 'B'), 'F'));

  // (R U R' U')^3 = id on unblocked cube bonds
  let state = cube;
  for (let i = 0; i < 3; i++) {
    for (const m of ['R', 'U', "R'", "U'"]) {
      state = doTurn(state, m);
    }
  }
  assert.equal(state, cube);
});

test('bond counters and popcount work accurately across 54 bits', () => {
  assert.equal(popcount(0n), 0);
  assert.equal(popcount(ALL_BONDS_MASK), 54);
  assert.equal(centerCoreBondCount(ALL_BONDS_MASK), 6);
  assert.equal(centerEdgeBondCount(ALL_BONDS_MASK), 24);
  assert.equal(edgeCornerBondCount(ALL_BONDS_MASK), 24);

  const single = makeBitSet([0, 3, 29, 53]);
  assert.equal(centerCoreBondCount(single), 1);
  assert.equal(centerEdgeBondCount(single), 1);
  assert.equal(edgeCornerBondCount(single), 2);
});

test('simplifySequence and canonicalOrder simplify moves without mutating input', () => {
  const input = ['D', 'U', "D'", "U'"];
  const snapshot = input.slice();
  assert.deepEqual(simplifySequence(input), []);
  assert.deepEqual(input, snapshot);

  assert.deepEqual(simplifySequence(['R', 'R']), ['R2']);
  assert.deepEqual(simplifySequence(['R', 'R', 'R']), ["R'"]);
  assert.deepEqual(simplifySequence(['R', 'R', 'R', 'R']), []);
  assert.deepEqual(simplifySequence(['L', 'R', "L'"]), ['R']);
  assert.deepEqual(simplifySequence(['B', 'F', 'B', 'F']), ['F2', 'B2']);
  assert.deepEqual(simplifySequence(['U', 'R', "L'", 'F', "F'", 'L', "R'", "U'"]), []);
  assert.deepEqual(simplifySequence(['M', 'L', "M'", 'R']), ['R', 'L']);
  assert.deepEqual(canonicalOrder(['D', 'U', 'L', 'R', 'B', 'F']), [
    'U',
    'D',
    'R',
    'L',
    'F',
    'B',
  ]);
  assert.equal(oppositeTurn('U'), "U'");
  assert.equal(oppositeTurn("U'"), 'U');
  assert.equal(oppositeTurn('U2'), 'U2');
});

test('parseCubeHex and formatCubeHex handle valid and invalid inputs', () => {
  assert.equal(parseCubeHex('0x0'), 0n);
  assert.equal(parseCubeHex('0x3fffffffffffff'), ALL_BONDS_MASK);
  assert.equal(parseCubeHex('ff'), 255n);
  assert.equal(formatCubeHex(255n), '0xff');
  assert.equal(parseCubeHex('0x40000000000000'), null); // 55 bits -> out of range
  assert.equal(parseCubeHex(''), null);
  assert.equal(parseCubeHex('not-hex'), null);
});

test('applySequence throws on blocked turn', () => {
  const rLocked = makeBitSet([FACE_CENTER_BOND.R]);
  assert.throws(() => applySequence(rLocked, ['R']));
  assert.equal(applySequence(rLocked, ['L', 'U']), doTurn(doTurn(rLocked, 'L'), 'U'));
});

test('explorerUrl builds Bandaged Cube Explorer deep-links', () => {
  assert.equal(
    explorerUrl(0x108bf0846005a1n),
    'https://joshmermelstein.com/bandaged-cube-explorer/?id=0x108bf0846005a1',
  );
  assert.equal(
    explorerUrl(0x88000b42fb5a1n, { ignoreOrientation: true }),
    'https://joshmermelstein.com/bandaged-cube-explorer/?id=0x88000b42fb5a1&ignore_orientation=true',
  );
});
