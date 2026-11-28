import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ALL_BONDS_MASK,
  ALL_MOVES,
  CENTER_CORE_INDICES,
  FACE_CENTER_BOND,
  applySequence,
  doTurn,
  invertSequence,
  makeBitSet,
} from '../src/cube.js';
import {
  analyzeCubeEffect,
  analyzeLoopPowers,
  analyzePermutation,
  conjugateCubeState,
  getCubiesAfterMoves,
  getStateAfterMoves,
  invertCubeState,
  serializeCubeState,
} from '../src/cubie.js';
import {
  analyzeShapespace,
  clusterLoopsByEffect,
  findSystematicLoops,
  getCubeSummary,
  isConjugateLoop,
} from '../src/solver.js';
import {
  BOND_POSITIONS,
  CUBE_SYMMETRIES,
  applySymmetryToCube,
  applySymmetryToExpr,
  applySymmetryToSequence,
  buildPieceNameSymMap,
  closeImpliedBonds,
  describeCubeSymmetries,
  bondBetweenCubies,
  clusterLoops,
  getShapeAutomorphisms,
  staticCloseImpliedBonds,
} from '../src/symmetry.js';

test('all 54 bond 3D coordinates are unique and round-trip via bondBetweenCubies', () => {
  assert.equal(BOND_POSITIONS.length, 54);
  const seen = new Set(BOND_POSITIONS.map((p) => p.join(',')));
  assert.equal(seen.size, 54);

  // Core to U center (0,1,0) must equal FACE_CENTER_BOND.U (37)
  assert.equal(bondBetweenCubies([0, 0, 0], [0, 1, 0]), FACE_CENTER_BOND.U);
  // Non-adjacent cubies return -1
  assert.equal(bondBetweenCubies([-1, -1, -1], [1, 1, 1]), -1);
});

test('all 48 octahedral symmetries commute with all 18 face turns (864 checks)', () => {
  assert.equal(CUBE_SYMMETRIES.length, 48);
  const sample = 0x123456789abcdfn & ALL_BONDS_MASK;

  for (const sym of CUBE_SYMMETRIES) {
    for (const move of ALL_MOVES) {
      const lhs = applySymmetryToCube(doTurn(sample, move), sym);
      const rhs = doTurn(applySymmetryToCube(sample, sym), sym.moveMap[move]);
      assert.equal(lhs, rhs, `Symmetry ${sym.id} failed commutation on move ${move}`);
    }
  }
});

test('getShapeAutomorphisms computes exact symmetry group sizes', () => {
  // Unbandaged cube has full O_h symmetry (48)
  assert.equal(getShapeAutomorphisms(0n).length, 48);
  // Fully bonded cube also has 48
  assert.equal(getShapeAutomorphisms(ALL_BONDS_MASK).length, 48);
  // Single face center locked -> D_4 symmetry (order 8)
  assert.equal(getShapeAutomorphisms(makeBitSet([FACE_CENTER_BOND.U])).length, 8);
  // 2x2x2 block in DFL corner has S_3 symmetry around the DFL-URB diagonal (order 6)
  // Bonds internal to the 2x2x2 block (x in {-1,0}, y in {-1,0}, z in {0,1}):
  const d = [];
  for (let x = -1; x <= 0; x++) {
    for (let y = -1; y <= 0; y++) {
      for (let z = 0; z <= 1; z++) {
        if (x + 1 <= 0) d.push(bondBetweenCubies([x, y, z], [x + 1, y, z]));
        if (y + 1 <= 0) d.push(bondBetweenCubies([x, y, z], [x, y + 1, z]));
        if (z + 1 <= 1) d.push(bondBetweenCubies([x, y, z], [x, y, z + 1]));
      }
    }
  }
  const true222 = makeBitSet(d);
  assert.equal(getShapeAutomorphisms(true222).length, 6);
});

test('clusterLoops groups inverse and symmetry-equivalent loops properly', () => {
  // Cube with only U center locked (|Aut| = 8: rotations around Y + vertical mirrors)
  const uLocked = makeBitSet([FACE_CENTER_BOND.U]);
  const loops = [
    ['R', 'F', "R'", "F'"],
    ['F', 'R', "F'", "R'"], // inverse of R F R' F'
    ['L', 'F', "L'", "F'"], // mirror of R F R' F'
    ['B', 'R', "B'", "R'"], // 90° Y-rotation of R F R' F'
  ];

  const none = clusterLoops(loops, uLocked, 'none');
  assert.equal(none.clusters.length, 4);

  const invOnly = clusterLoops(loops, uLocked, 'inverse');
  assert.equal(invOnly.clusters.length, 3);

  const fullSym = clusterLoops(loops, uLocked, 'symmetry');
  assert.equal(fullSym.automorphismCount, 8);
  assert.equal(fullSym.clusters.length, 1);
  assert.equal(fullSym.clusters[0].variants.length, 3);
});

test('findSystematicLoops finds valid shortest loops and respects conjugate filter', () => {
  // Bandaged cube with a 2x2x2 block in DFL + extra seams
  const cube = makeBitSet([1, 2, 3, 4, 6, 13, 14, 17, 22, 23, 25]);
  const res = findSystematicLoops(cube, {
    maxLength: 6,
    maxLoops: 50,
    clusterMode: 'symmetry',
    includeConjugates: true,
  });

  assert.equal(res.status, 'done');
  assert.ok(res.clusters.length > 0, 'Should find systematic loops');

  for (const cluster of res.clusters) {
    assert.ok(cluster.representative.length >= 1 && cluster.representative.length <= 6);
    assert.equal(applySequence(cube, cluster.representative), cube);
    for (const v of cluster.variants) {
      assert.equal(applySequence(cube, v.moves), cube);
    }
  }

  // Filtering out conjugates must exclude any loop with X ... X'
  const noConj = findSystematicLoops(cube, {
    maxLength: 6,
    maxLoops: 50,
    clusterMode: 'none',
    includeConjugates: false,
  });
  for (const cluster of noConj.clusters) {
    assert.equal(isConjugateLoop(cluster.representative), false);
  }

  // Locked cube returns locked status cleanly
  const locked = findSystematicLoops(makeBitSet(CENTER_CORE_INDICES), { maxLength: 6 });
  assert.equal(locked.status, 'locked');
  assert.deepEqual(locked.clusters, []);
});

test('analyzeShapespace computes exact component stats for small components and caps large ones', () => {
  // Fully locked cube: component size 1, maxDistance 0, 1 dead end
  const locked = makeBitSet(CENTER_CORE_INDICES);
  const lockedStats = analyzeShapespace(locked);
  assert.equal(lockedStats.componentSize, 1);
  assert.equal(lockedStats.isExact, true);
  assert.equal(lockedStats.maxDistance, 0);
  assert.equal(lockedStats.deadEndCount, 1);

  // Cube with only U free and 1 bond on U (bond 42): rotating U cycles through 4 shapes!
  const uOnly = makeBitSet([
    FACE_CENTER_BOND.B,
    FACE_CENTER_BOND.L,
    FACE_CENTER_BOND.R,
    FACE_CENTER_BOND.D,
    FACE_CENTER_BOND.F,
    42,
  ]);
  const uStats = analyzeShapespace(uOnly);
  assert.equal(uStats.componentSize, 4);
  assert.equal(uStats.isExact, true);
  assert.equal(uStats.maxDistance, 1);
  assert.equal(uStats.deadEndCount, 4);
  assert.equal(uStats.avgUnblockedFaces, 1);

  // Summary helper
  const summary = getCubeSummary(uOnly);
  assert.equal(summary.totalBonds, 6);
  assert.equal(summary.centerCore, 5);
  assert.equal(summary.edgeCorner, 1);
  assert.deepEqual(summary.unblockedFaces, ['U']);
});

test('3D cubie simulation matches standard 3x3x3 group identities', () => {
  // Single sexy move (R U R' U') affects 4 corners and 3 edges
  const sexy = analyzeCubeEffect(['R', 'U', "R'", "U'"]);
  assert.equal(sexy.isIdentity, false);
  assert.equal(sexy.movedCorners, 4);
  assert.equal(sexy.movedEdges, 3);

  // (R U R' U')^6 is the exact 3x3x3 identity!
  const sixSexy = Array.from({ length: 6 }, () => ['R', 'U', "R'", "U'"]).flat();
  assert.equal(analyzeCubeEffect(sixSexy).isIdentity, true);

  // (R U)^105 is the exact 3x3x3 identity!
  const ru105 = Array.from({ length: 105 }, () => ['R', 'U']).flat();
  assert.equal(analyzeCubeEffect(ru105).isIdentity, true);

  // (R U)^35 is NOT identity (verifies full 105 order, not a smaller divisor!)
  const ru35 = Array.from({ length: 35 }, () => ['R', 'U']).flat();
  assert.equal(analyzeCubeEffect(ru35).isIdentity, false);
});

test('analyzeLoopPowers computes exact order and cycle cancellations', () => {
  // Sexy move (R U R' U') has order 6:
  // x1: two 2-swaps of corners (2C+2C) + 3-cycle of edges (3E)
  // x2: 2-swaps cancel into twists (or solve), leaving 3E (+ corner twists if non-zero)
  // x3: 3-cycle of edges cancels completely -> pure corners only!
  const sexy = analyzeLoopPowers(['R', 'U', "R'", "U'"]);
  assert.equal(sexy.order, 6);
  assert.deepEqual(sexy.base.cornerCycles, [2, 2]);
  assert.deepEqual(sexy.base.edgeCycles, [3]);

  const pow3 = sexy.powers.find((p) => p.power === 3);
  assert.ok(pow3, 'Expected divisor power x3 for R U R\' U\'');
  assert.equal(pow3.analysis.affectedEdges, 0, 'x3 should cancel the 3-edge cycle completely');
  assert.equal(pow3.analysis.isPureCorners, true);

  // (R U) has order 105: x15 cancels 3- and 5-cycles leaving pure 7-edge cycle!
  const ru = analyzeLoopPowers(['R', 'U']);
  assert.equal(ru.order, 105);
  const ru15 = analyzePermutation(getCubiesAfterMoves(['R', 'U'], 15));
  assert.equal(ru15.affectedCorners, 0);
  assert.deepEqual(ru15.edgeCycles, [7]);
  assert.equal(ru15.isPureEdges, true);
});

test('O(26) state inversion and octahedral conjugation match move simulation across all 48 symmetries', () => {
  const sample = ['R', 'U', "F'", 'L2', 'D', "B'"];
  const baseState = getStateAfterMoves(sample, 1);

  // Check inverse state matches simulating invertSequence(sample)
  const directInv = invertCubeState(baseState);
  const simInv = getStateAfterMoves(invertSequence(sample), 1);
  assert.equal(
    serializeCubeState(directInv, { trackCenters: true }),
    serializeCubeState(simInv, { trackCenters: true }),
  );

  // Check all 48 symmetries (both stickers and center orientations!)
  for (const sym of CUBE_SYMMETRIES) {
    const directConj = conjugateCubeState(baseState, sym);
    const simConj = getStateAfterMoves(applySymmetryToSequence(sample, sym), 1);
    assert.equal(
      serializeCubeState(directConj, { trackCenters: true }),
      serializeCubeState(simConj, { trackCenters: true }),
      `Conjugation mismatch on symmetry ${sym.id} (mirror=${sym.isMirror})`,
    );
  }
});

test('trackCenters toggle distinguishes pure center twists from no-op loops', () => {
  // (R U R' U) * 5 is the classic supercube 180° U-center twist (all corners & edges solved!)
  const uCenter180 = Array.from({ length: 5 }, () => ['R', 'U', "R'", 'U']).flat();

  // Standard 3x3x3: treated as identity (no-op)
  const std = analyzeCubeEffect(uCenter180, { trackCenters: false });
  assert.equal(std.isIdentity, true);

  // Supercube mode: pure U 180° center twist, order 2!
  const sup = analyzeCubeEffect(uCenter180, { trackCenters: true });
  assert.equal(sup.isIdentity, false);
  assert.equal(sup.isPureCenters, true);
  assert.deepEqual(sup.rotatedCenters, [{ face: 'U', ori: 2 }]);
  assert.equal(analyzeLoopPowers(uCenter180, { trackCenters: true }).order, 2);

  // No-op filtering respects trackCenters
  const hiddenStd = clusterLoopsByEffect([uCenter180], 0n, {
    mode: 'symmetry',
    trackCenters: false,
    hideNoOps: true,
  });
  assert.equal(hiddenStd.clusters.length, 0);
  assert.equal(hiddenStd.filteredNoOpCount, 1);

  const keptSuper = clusterLoopsByEffect([uCenter180], 0n, {
    mode: 'symmetry',
    trackCenters: true,
    hideNoOps: true,
  });
  assert.equal(keptSuper.clusters.length, 1);
  assert.equal(keptSuper.filteredNoOpCount, 0);
});

test('clusterLoopsByEffect groups different-length same-effect algs together with shortest first', () => {
  // (R U R' U') has order 6, so (U R U' R')^5 produces the EXACT same 3x3x3 state (including centers!)
  const shortAlg = ['R', 'U', "R'", "U'"];
  const longSameEffect = Array.from({ length: 5 }, () => ['U', 'R', "U'", "R'"]).flat();
  const invAlg = ['U', 'R', "U'", "R'"];

  // Mode 'effect': groups shortAlg and longSameEffect, keeps invAlg separate
  const byEffect = clusterLoopsByEffect([longSameEffect, shortAlg, invAlg], 0n, {
    mode: 'effect',
    trackCenters: false,
    hideNoOps: true,
  });
  assert.equal(byEffect.clusters.length, 2);
  const first = byEffect.clusters.find((c) => c.representative.join(' ') === "R U R' U'");
  assert.ok(first);
  assert.equal(first.variants.length, 1);
  assert.equal(first.variants[0].relation, 'same effect');
  assert.equal(first.variants[0].moves.length, 20);

  // Mode 'inverse': all three collapse into 1 cluster (shortest representative + inverse + same effect)
  const byInv = clusterLoopsByEffect([longSameEffect, shortAlg, invAlg], 0n, {
    mode: 'inverse',
    trackCenters: false,
    hideNoOps: true,
  });
  assert.equal(byInv.clusters.length, 1);
  assert.equal(byInv.clusters[0].representative.length, 4);
  assert.equal(byInv.clusters[0].variants.length, 2);
});

test('all 48 octahedral symmetries commute with WCA slice moves (M, E, S) and structured expressions', () => {
  const sliceMoves = ['M', 'M2', "M'", 'E', 'E2', "E'", 'S', 'S2', "S'"];
  for (const sym of CUBE_SYMMETRIES) {
    for (const mv of sliceMoves) {
      const mapped = applySymmetryToSequence([mv], sym);
      assert.equal(mapped.length, 1);
      const viaMap = serializeCubeState(getStateAfterMoves(mapped, 1), { trackCenters: false });
      const viaConj = serializeCubeState(conjugateCubeState(getStateAfterMoves([mv], 1), sym), {
        trackCenters: false,
      });
      assert.equal(viaMap, viaConj, `Slice symmetry mismatch for sym=${sym.id} move=${mv} -> ${mapped[0]}`);
    }
  }

  // Mirror across L <-> R
  const lrMirror = CUBE_SYMMETRIES.find(
    (s) =>
      s.isMirror &&
      s.faceMap.L === 'R' &&
      s.faceMap.R === 'L' &&
      s.faceMap.U === 'U' &&
      s.faceMap.F === 'F',
  );
  assert.ok(lrMirror);
  assert.equal(applySymmetryToExpr("[U L U', F' U F]", lrMirror), "[U' R' U, F U' F']");
  assert.equal(applySymmetryToExpr("(E F') × 4", lrMirror), "(E' F) × 4");
  assert.equal(applySymmetryToExpr("U2 F M F2 M' F U2", lrMirror), "U2 F' M F2 M' F' U2");

  // describeCubeSymmetries covers asymmetric, mirror-only, rotation-only, and full symmetry
  assert.equal(describeCubeSymmetries([0]), null);
  const fuseInfo = describeCubeSymmetries(getShapeAutomorphisms(0xb40d85a0n).map((s) => s.id));
  assert.equal(fuseInfo.orientations, 3);
  assert.equal(fuseInfo.mirrors, 3);
  assert.match(fuseInfo.summary, /3 orientations & mirrors/);

  const clockInfo = describeCubeSymmetries(getShapeAutomorphisms(0x20n).map((s) => s.id));
  assert.equal(clockInfo.orientations, 1);
  assert.equal(clockInfo.mirrors, 1);
  assert.match(clockInfo.summary, /Mirror-symmetric/);

  const bicubeFuseInfo = describeCubeSymmetries(
    getShapeAutomorphisms(0x60000b43f85a1n).map((s) => s.id),
  );
  assert.equal(bicubeFuseInfo.orientations, 3);
  assert.equal(bicubeFuseInfo.mirrors, 0);
  assert.match(bicubeFuseInfo.summary, /Rotationally symmetric \(3 orientations\)/);
});

test('staticCloseImpliedBonds and closeImpliedBonds close static & dynamic implied bonds soundly', () => {
  // 1. Canonical cubes stay unchanged
  for (const canonical of [0n, 0xb40d85a0n, 0x30500000140000n, 0x20180180c00806n]) {
    assert.equal(staticCloseImpliedBonds(canonical), canonical);
    assert.equal(closeImpliedBonds(canonical), canonical);
  }
  // Non-canonical 0x8900cc5a0 is missing its 3 center-core bonds (D=16, R=26, B=29)
  assert.equal(staticCloseImpliedBonds(0x8900cc5a0n), 0x8b40dc5a0n);
  assert.equal(closeImpliedBonds(0x8900cc5a0n), 0x8b40dc5a0n);

  // 2. 2x2x1 square drawn with only 3 of 4 seams closes the 4th seam and restores mirror symmetry
  const sq3 = makeBitSet([
    bondBetweenCubies([0, 1, 0], [0, 1, 1]),
    bondBetweenCubies([0, 1, 0], [1, 1, 0]),
    bondBetweenCubies([0, 1, 1], [1, 1, 1]),
  ]);
  const sq4 = sq3 | (1n << BigInt(bondBetweenCubies([1, 1, 0], [1, 1, 1])));
  assert.equal(getShapeAutomorphisms(sq3).length, 1);
  assert.equal(staticCloseImpliedBonds(sq3), sq4);
  assert.equal(closeImpliedBonds(sq3), sq4);
  assert.equal(getShapeAutomorphisms(sq4).length, 2);

  // 3. 2x2x2 block entered without the 3 center-core dots closes all 3 core bonds
  const outer222 = [];
  for (let x = -1; x <= 0; x++) {
    for (let y = -1; y <= 0; y++) {
      for (let z = 0; z <= 1; z++) {
        if (x === 0 && y === 0 && z === 0) continue;
        if (x + 1 <= 0 && !(x + 1 === 0 && y === 0 && z === 0)) {
          outer222.push(bondBetweenCubies([x, y, z], [x + 1, y, z]));
        }
        if (y + 1 <= 0 && !(x === 0 && y + 1 === 0 && z === 0)) {
          outer222.push(bondBetweenCubies([x, y, z], [x, y + 1, z]));
        }
        if (z + 1 <= 1 && !(x === 0 && y === 0 && z + 1 === 0)) {
          outer222.push(bondBetweenCubies([x, y, z], [x, y, z + 1]));
        }
      }
    }
  }
  const noCore222 = makeBitSet(outer222);
  const full222 = closeImpliedBonds(noCore222);
  assert.equal(staticCloseImpliedBonds(noCore222), full222);
  assert.equal(getShapeAutomorphisms(full222).length, 6);

  // 4. Dynamic implied bonds: hidden 6-fold symmetry (0x168080200 -> 0x1681b0b40)
  // and dynamically locked 5-face slab (0x208000b400264 -> 0x3ffc01ffe00fff)
  const dynSym = closeImpliedBonds(0x168080200n);
  assert.equal(dynSym, 0x1681b0b40n);
  assert.equal(getShapeAutomorphisms(dynSym).length, 6);

  const dynSlab = closeImpliedBonds(0x208000b400264n);
  assert.equal(dynSlab, 0x3ffc01ffe00fffn);
  assert.equal(getShapeAutomorphisms(dynSlab).length, 16);

  // 5. Locked cube closes to ALL_BONDS_MASK
  assert.equal(closeImpliedBonds(makeBitSet(CENTER_CORE_INDICES)), ALL_BONDS_MASK);
});
