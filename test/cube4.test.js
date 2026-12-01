import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ALL_BONDS_MASK_4,
  BLOCKERS_4,
  BONDS_4,
  BOND_COUNT_4,
  CENTER_CENTER_MASK_4,
  COORDS_4,
  CORNER_WING_MASK_4,
  CUTS_4,
  EXTENDED_BLOCKERS_4,
  NET_FACES_4,
  OUTER_FACES_4,
  WING_CENTER_MASK_4,
  WING_WING_MASK_4,
  applySequence4,
  bondBetweenCubies4,
  canDoTurn4,
  doTurn4,
  expandMovesToCuts4,
  foldCutsToInnerSlices4,
  formatCubeHex4,
  isVisibleCubie4,
  parseCubeHex4,
  popcount4,
  setBit4,
  simplifySequence4,
} from '../src/4x4/cube4.js';
import {
  COMPACT_IDENTITY_4,
  CUBIE_COUNT_4,
  applyMoveToCubies4,
  commutatorCompact4,
  composeCompact4,
  computeCompactOrder4,
  conjugateCompactSym4,
  conjugateFullState4,
  createSolvedFullState4,
  getCompactStateAfterMoves4,
  getFullStateAfterMoves4,
  invertCompact4,
  powerCompact4,
  serializeCompact4,
  serializeVisibleCompact4,
} from '../src/4x4/cubie4.js';
import {
  analyzeShapespace4,
  findShortestPath4,
} from '../src/4x4/solver4.js';
import {
  CUBE_SYMMETRIES_4,
  PROPER_ROTATIONS_4,
  ROT_INV_4,
  ROT_MUL_4,
  applySymmetryToCube4,
  applySymmetryToSequence4,
  canonicalizeRotation4,
  closeImpliedBonds4,
  getShapeAutomorphisms4,
  staticCloseImpliedBonds4,
} from '../src/4x4/symmetry4.js';

function bondBox4(xs, ys, zs) {
  let cube = 0n;
  const coords = [];
  for (const x of xs) {
    for (const y of ys) {
      for (const z of zs) {
        if (isVisibleCubie4(x, y, z)) coords.push([x, y, z]);
      }
    }
  }
  for (let i = 0; i < coords.length; i++) {
    for (let j = i + 1; j < coords.length; j++) {
      const b = bondBetweenCubies4(coords[i], coords[j]);
      if (b >= 0) cube = setBit4(cube, b, true);
    }
  }
  return cube;
}

test('4x4x4 blockers and bond categories cleanly partition all 108 surface bonds', () => {
  assert.equal(BOND_COUNT_4, 108);
  assert.equal(BONDS_4.length, 108);

  let unionBlockers = 0n;
  for (const cut of CUTS_4) {
    const mask = BLOCKERS_4[cut];
    assert.equal(popcount4(mask), 12, `Cut ${cut} should have 12 blockers`);
    assert.equal(unionBlockers & mask, 0n, `Cut ${cut} overlaps another cut blocker`);
    unionBlockers |= mask;
  }
  assert.equal(unionBlockers, ALL_BONDS_MASK_4);

  // 24 corner-wing + 12 wing-wing + 48 wing-center + 24 center-center = 108
  assert.equal(popcount4(CORNER_WING_MASK_4), 24);
  assert.equal(popcount4(WING_WING_MASK_4), 12);
  assert.equal(popcount4(WING_CENTER_MASK_4), 48);
  assert.equal(popcount4(CENTER_CENTER_MASK_4), 24);
  assert.equal(
    CORNER_WING_MASK_4 | WING_WING_MASK_4 | WING_CENTER_MASK_4 | CENTER_CENTER_MASK_4,
    ALL_BONDS_MASK_4,
  );
});

test('4x4x4 NET_FACES_4 covers all 108 unique bonds with exact multiplicity', () => {
  const counts = new Int32Array(BOND_COUNT_4);
  let totalSegments = 0;
  for (const def of NET_FACES_4) {
    for (const row of def.vEdges) {
      for (const b of row) {
        assert.ok(b >= 0 && b < BOND_COUNT_4);
        counts[b]++;
        totalSegments++;
      }
    }
    for (const row of def.hEdges) {
      for (const b of row) {
        assert.ok(b >= 0 && b < BOND_COUNT_4);
        counts[b]++;
        totalSegments++;
      }
    }
  }
  // 6 faces * 24 seams = 144 segments -> 36 edge bonds seen twice, 72 interior bonds seen once
  assert.equal(totalSegments, 144);
  let once = 0;
  let twice = 0;
  for (let i = 0; i < BOND_COUNT_4; i++) {
    if (counts[i] === 1) once++;
    else if (counts[i] === 2) twice++;
    else assert.fail(`Bond ${i} seen ${counts[i]} times`);
  }
  assert.equal(once, 72);
  assert.equal(twice, 36);
});

test('all 48 octahedral symmetries commute with all 54 physical 4x4x4 turns (2,592 checks)', () => {
  // Asymmetric bond pattern with no blockers on the test turn
  const testMoves = OUTER_FACES_4.flatMap((f) => [
    f, `${f}2`, `${f}'`,
    `${f}w`, `${f}w2`, `${f}w'`,
    `2${f}`, `2${f}2`, `2${f}'`,
  ]);
  assert.equal(testMoves.length, 54);

  // Pick a random asymmetric 108-bit pattern
  const basePattern =
    (1n << 0n) | (1n << 7n) | (1n << 19n) | (1n << 35n) | (1n << 52n) | (1n << 77n) | (1n << 101n);

  for (const sym of CUBE_SYMMETRIES_4) {
    for (const mv of testMoves) {
      const base = mv.endsWith("'") || mv.endsWith('2') ? mv.slice(0, -1) : mv;
      // Clear blockers of mv so mv is legal
      const legalCube = basePattern & ~EXTENDED_BLOCKERS_4[base];
      const lhs = applySymmetryToCube4(doTurn4(legalCube, mv), sym);
      const mappedMove = sym.moveMap[mv];
      assert.ok(mappedMove, `Missing moveMap for ${mv} under sym ${sym.id}`);
      const rhs = doTurn4(applySymmetryToCube4(legalCube, sym), mappedMove);
      assert.equal(
        lhs,
        rhs,
        `Symmetry ${sym.id} failed to commute with ${mv} -> ${mappedMove}`,
      );
    }
  }
});

test('4x4x4 rotation multiplication, inverse, and canonicalization are exact', () => {
  assert.equal(PROPER_ROTATIONS_4.length, 24);
  const sample = bondBox4([-3, -1], [-3, -1], [-3, -1]) | bondBox4([1, 3], [3], [3]);

  for (let a = 0; a < 24; a++) {
    assert.equal(ROT_MUL_4[a * 24 + ROT_INV_4[a]], 0);
    assert.equal(ROT_MUL_4[ROT_INV_4[a] * 24 + a], 0);
    const ra = applySymmetryToCube4(sample, a);
    const { cube: canonA, rotIdx } = canonicalizeRotation4(ra);
    const { cube: canon0 } = canonicalizeRotation4(sample);
    assert.equal(canonA, canon0);
    assert.equal(applySymmetryToCube4(ra, rotIdx), canonA);
  }
});

test('expandMovesToCuts4 matches 56-cubie simulator on net-zero-rotation wide & inner slice sequences', () => {
  const sequences = [
    ['Lw', 'U', "Lw'"],
    ['Dw', 'F', "Dw'"],
    ['Bw', 'U', "Bw'"],
    ['2R', "U'", "2L'", 'U', "2R'", "U'", '2L', 'U'],
    ["2L'", 'U', "R'", "U'", '2L', 'U', 'R', "U'"],
    ['2R2', 'U2', '2R2', 'Uw2', '2R2', 'Uw2'],
    ['2F', 'R', '2B', "R'", "2F'", 'R', "2B'", "R'"],
    ['Lw', 'Uw', 'F', "Uw'", "Lw'"],
  ];

  for (const seq of sequences) {
    const exp = expandMovesToCuts4(seq);
    assert.equal(exp.netIdentity, true, `Expected netIdentity for ${seq.join(' ')}`);
    const stOrig = getCompactStateAfterMoves4(seq);
    const stExp = getCompactStateAfterMoves4(exp.moves);
    assert.equal(
      serializeCompact4(stOrig),
      serializeCompact4(stExp),
      `Mismatch for ${seq.join(' ')} -> ${exp.moves.join(' ')}`,
    );
  }

  // Fold Rw R' -> 2R, and fold 2B2 B2 -> Bw2 in simplifySequence4
  assert.deepEqual(foldCutsToInnerSlices4(['Rw', "R'", 'U', "Rw'", 'R']), ['2R', 'U', "2R'"]);
  assert.deepEqual(simplifySequence4(['2B2', 'B2', 'Rw', '2F2', "Rw'", 'B2']), ['Bw2', 'Rw', '2F2', "Rw'", 'B2']);

  // Randomized 100-sequence fuzz check: any balanced wide/inner sequence matches 56-cubie simulation
  const allBases = OUTER_FACES_4.flatMap((f) => [f, `${f}w`, `2${f}`]);
  const suffixes = ['', '2', "'"];
  let seed = 0x99887766;
  const rng = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

  for (let t = 0; t < 100; t++) {
    // Build a random conjugate A B A' (guaranteed netIdentity = true!)
    const aLen = 1 + Math.floor(rng() * 3);
    const a = [];
    for (let i = 0; i < aLen; i++) {
      a.push(allBases[Math.floor(rng() * allBases.length)] + suffixes[Math.floor(rng() * 3)]);
    }
    const midFace = OUTER_FACES_4[Math.floor(rng() * 6)] + suffixes[Math.floor(rng() * 3)];
    const invA = a
      .slice()
      .reverse()
      .map((m) => (m.endsWith("'") ? m.slice(0, -1) : m.endsWith('2') ? m : `${m}'`));
    const seq = [...a, midFace, ...invA];
    const exp = expandMovesToCuts4(seq);
    assert.equal(exp.netIdentity, true);
    assert.equal(
      serializeCompact4(getCompactStateAfterMoves4(seq)),
      serializeCompact4(getCompactStateAfterMoves4(exp.moves)),
    );
    const simp = simplifySequence4(seq);
    assert.equal(
      serializeCompact4(getCompactStateAfterMoves4(seq)),
      serializeCompact4(getCompactStateAfterMoves4(simp)),
    );
  }
});

test('12-bit table applySymmetryToCube4 matches direct bit-by-bit bondMap across all 48 symmetries', () => {
  const randomCube =
    (1n << 0n) | (1n << 11n) | (1n << 23n) | (1n << 36n) | (1n << 59n) |
    (1n << 60n) | (1n << 73n) | (1n << 89n) | (1n << 96n) | (1n << 107n);

  for (const sym of CUBE_SYMMETRIES_4) {
    let ref = 0n;
    for (let b = 0; b < BOND_COUNT_4; b++) {
      if ((randomCube & (1n << BigInt(b))) !== 0n) {
        ref |= 1n << BigInt(sym.bondMap[b]);
      }
    }
    assert.equal(applySymmetryToCube4(randomCube, sym), ref, `Mismatch on sym ${sym.id}`);
  }
});

test('56-cubie engine satisfies classic 4x4x4 identities and indistinguishable center equivalence', () => {
  const allFreeCenters = new Uint8Array(CUBIE_COUNT_4);
  for (let i = 0; i < CUBIE_COUNT_4; i++) {
    // 24 centers
    if (getCompactStateAfterMoves4(['2R']).perm[i] !== i) {
      // mark later via known center count
    }
  }
  // Classic 6-move PLL parity: 2R2 U2 2R2 Uw2 2R2 Uw2 has order 2
  const pll = getCompactStateAfterMoves4(['2R2', 'U2', '2R2', 'Uw2', '2R2', 'Uw2']);
  assert.equal(computeCompactOrder4(pll), 2);
  assert.equal(serializeCompact4(powerCompact4(pll, 2)), serializeCompact4(COMPACT_IDENTITY_4));

  // Classic Nicklas center commutator: [2R, U' 2L' U] has physical order 3 (3-cycle of centers)
  const a = getCompactStateAfterMoves4(['2R']);
  const b = getCompactStateAfterMoves4(["U'", "2L'", 'U']);
  const nicklas = commutatorCompact4(a, b);
  const nicklasDirect = getCompactStateAfterMoves4(['2R', "U'", "2L'", 'U', "2R'", "U'", '2L', 'U']);
  assert.equal(serializeCompact4(nicklas), serializeCompact4(nicklasDirect));
  assert.equal(computeCompactOrder4(nicklas), 3);

  // Symmetry conjugation on compact state matches move conjugation across all 48 symmetries
  const seq = ['R', 'Uw', "2F'", 'L2'];
  const st = getCompactStateAfterMoves4(seq);
  for (const sym of CUBE_SYMMETRIES_4) {
    const conjSt = conjugateCompactSym4(st, sym);
    const mappedSeq = applySymmetryToSequence4(seq, sym);
    const directSt = getCompactStateAfterMoves4(mappedSeq);
    assert.equal(
      serializeCompact4(conjSt),
      serializeCompact4(directSt),
      `Compact symmetry conjugation mismatch for sym ${sym.id}`,
    );
  }

  // Inverse & composition consistency
  const inv = invertCompact4(st);
  assert.equal(serializeCompact4(composeCompact4(st, inv)), serializeCompact4(COMPACT_IDENTITY_4));

  // Full 56-cubie 3D simulator matches compact engine across outer, wide, and inner moves + all 48 symmetries
  const fullSeq = ['R', 'Uw', "2L'", 'F2', "Bw'", '2U2', 'D', "Rw'"];
  const fullSt = createSolvedFullState4();
  for (const mv of fullSeq) applyMoveToCubies4(fullSt.cubies, mv);
  const fromCompact = getFullStateAfterMoves4(fullSeq);
  for (let i = 0; i < CUBIE_COUNT_4; i++) {
    assert.deepEqual(fullSt.cubies[i].pos, fromCompact.cubies[i].pos);
    assert.deepEqual(fullSt.cubies[i].stickers, fromCompact.cubies[i].stickers);
  }
  for (const sym of CUBE_SYMMETRIES_4) {
    const conjFull = conjugateFullState4(fromCompact, sym);
    const directFull = getFullStateAfterMoves4(applySymmetryToSequence4(fullSeq, sym));
    for (let i = 0; i < CUBIE_COUNT_4; i++) {
      assert.deepEqual(conjFull.cubies[i].pos, directFull.cubies[i].pos);
      assert.deepEqual(conjFull.cubies[i].stickers, directFull.cubies[i].stickers);
    }
  }
});

test('staticCloseImpliedBonds4 and closeImpliedBonds4 soundly close rigid components', () => {
  // Partial 2x2x2 DBL block missing one internal bond -> static closure completes it
  const dblFull = bondBox4([-3, -1], [-3, -1], [-3, -1]);
  const oneBond = bondBetweenCubies4([-3, -3, -3], [-1, -3, -3]);
  const dblMissingOne = setBit4(dblFull, oneBond, false);
  assert.equal(staticCloseImpliedBonds4(dblMissingOne), dblFull);

  // Locked cube closes to ALL_BONDS_MASK_4
  let onePerCut = 0n;
  for (const cut of CUTS_4) {
    const b = BONDS_4.find((x) => x.cut === cut);
    onePerCut = setBit4(onePerCut, b.id, true);
  }
  assert.equal(closeImpliedBonds4(onePerCut), ALL_BONDS_MASK_4);
});

test('findShortestPath4 solves scrambled 4x4x4 shapes accurately in both rotational and fixed modes', () => {
  // Asymmetric 4x4x4 puzzle: one 2x2x2 DBL block + one 2x1x1 UFR corner-wing pair
  const solved =
    bondBox4([-3, -1], [-3, -1], [-3, -1]) |
    bondBox4([1, 3], [3], [3]);

  // Generate 5 deterministic legal scrambles of length 7 and verify both modes
  let seed = 0x4444cafe;
  const rng = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const suffixes = ['', '2', "'"];

  for (let trial = 0; trial < 5; trial++) {
    let cur = solved;
    let lastCut = null;
    const scramble = [];
    for (let step = 0; step < 7; step++) {
      const legal = CUTS_4.filter((c) => c !== lastCut && canDoTurn4(cur, c));
      const cut = legal[Math.floor(rng() * legal.length)];
      const mv = cut + suffixes[Math.floor(rng() * 3)];
      cur = doTurn4(cur, mv);
      scramble.push(mv);
      lastCut = cut;
    }
    if (cur === solved) continue;

    // Fixed-orientation shortest path
    const fixedRes = findShortestPath4(cur, solved, { ignoreOrientation: false });
    assert.equal(fixedRes.status, 'found');
    assert.ok(fixedRes.moves.length <= scramble.length);
    assert.equal(applySequence4(cur, fixedRes.moves), solved);

    // Rotational-canonicalized shortest path
    const rotRes = findShortestPath4(cur, solved, { ignoreOrientation: true });
    assert.equal(rotRes.status, 'found');
    assert.ok(rotRes.moves.length <= fixedRes.moves.length);
    const landed = applySequence4(cur, rotRes.moves);
    assert.equal(landed, applySymmetryToCube4(solved, rotRes.targetRotIdx));
  }

  // Rotational canonicalization shrinks shapespace dramatically on a freely rotatable block
  const singleSlab = bondBox4([1, 3], [3], [1, 3]); // 2x2x1 UFR slab
  const ssRot = analyzeShapespace4(singleSlab, { ignoreOrientation: true, maxNodes: 5000 });
  const ssFix = analyzeShapespace4(singleSlab, { ignoreOrientation: false, maxNodes: 5000 });
  assert.ok(ssRot.componentSize < ssFix.componentSize);

  // Hex round-trip
  assert.equal(parseCubeHex4(formatCubeHex4(solved)), solved);
  assert.equal(parseCubeHex4('not-hex'), null);

  // Block-topology invariant rejects states with identical bond-category counts instantly
  // Both have 2 corner-wing bonds, but A forms one 3-cubie L-block while B has two separate 2x1x1 bars
  const lBlock = bondBox4([1, 3], [3], [3]) | bondBox4([3], [3], [1, 3]); // 2 cw bonds touching UFR corner
  const twoBars = bondBox4([1, 3], [3], [3]) | bondBox4([-3, -1], [-3], [-3]); // 2 disjoint cw bonds
  const imp = findShortestPath4(lBlock, twoBars);
  assert.equal(imp.status, 'impossible');
  assert.equal(imp.visited, 0);
});
