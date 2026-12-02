import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ALL_BONDS_MASK_4,
  CUTS_4,
  applySequence4,
  bondBetweenCubies4,
  canDoTurn4,
  doTurn4,
  isVisibleCubie4,
  oppositeTurn4,
  popcount4,
  setBit4,
} from '../src/4x4/cube4.js';
import {
  analyzeCompactPieceState4,
  buildGuideData4,
  curateStages4,
  decomposeBandagedPieces4,
  formatStageHeadline4,
} from '../src/4x4/guide4.js';
import { getCompactStateAfterMoves4 } from '../src/4x4/cubie4.js';
import { analyzeShapespace4, findShortestPath4 } from '../src/4x4/solver4.js';
import { applySymmetryToCube4, getShapeAutomorphisms4 } from '../src/4x4/symmetry4.js';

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

// All six 2x2 face centers fused (locks middle cuts -> 3x3x3-like move group!)
function makeFusedCenters4() {
  return (
    bondBox4([3], [-1, 1], [-1, 1]) |
    bondBox4([-3], [-1, 1], [-1, 1]) |
    bondBox4([-1, 1], [3], [-1, 1]) |
    bondBox4([-1, 1], [-3], [-1, 1]) |
    bondBox4([-1, 1], [-1, 1], [3]) |
    bondBox4([-1, 1], [-1, 1], [-3])
  );
}

// Classic 4x4x4 Fuse: one 2x2x2 corner block at DBL (locks L, D, B; leaves R, U, F, Rw, Uw, Fw)
function makeFuse4() {
  return bondBox4([-3, -1], [-3, -1], [-3, -1]);
}

// 4x4x4 Double Fuse: two opposite 2x2x2 corner blocks at DBL and UFR (locks all 6 outer faces? No, leaves Rw, Uw, Fw? Wait: DBL locks L,D,B; UFR locks R,U,F -> leaves ONLY Rw, Uw, Fw = 2x2x2-like!)
// More interesting: 2x2x2 at DBL + 2x1x1 bar at UFR (shape-shifting!)
function makeFusePlusBar4() {
  return bondBox4([-3, -1], [-3, -1], [-3, -1]) | bondBox4([1, 3], [3], [3]);
}

// Asymmetric 4x4x4: 2x2x2 at DBL + two 2x1x1 wing-wing dedges (UFr+UFl, UBr+UBl)
function makeFuseWithDedges4() {
  return (
    bondBox4([-3, -1], [-3, -1], [-3, -1]) |
    bondBox4([-1, 1], [3], [3]) |
    bondBox4([-1, 1], [3], [-3])
  );
}

// 4x4x4 Bicube-style: four 2x2x1 blocks placed cleanly around the cube
function makeFour2x2x1Blocks4() {
  return (
    bondBox4([-3, -1], [-3, -1], [-3]) |
    bondBox4([1, 3], [-3, -1], [-3]) |
    bondBox4([-3, -1], [1, 3], [3]) |
    bondBox4([1, 3], [1, 3], [3])
  );
}

function assertEveryStageAlgIsLegalAndPreservesEarlier(cube, stages) {
  const earlierKeys = new Set();
  const decomp = decomposeBandagedPieces4(cube);

  for (const st of stages) {
    assert.ok(st.algorithms.length > 0, `Stage ${st.stageKey} should have at least one algorithm`);
    for (const alg of st.algorithms) {
      // 1. Every move is legal and returns exact shape
      const endShape = applySequence4(cube, alg.rawMoves);
      assert.equal(
        endShape,
        cube,
        `Alg "${alg.exprText}" (${alg.rawMoves.join(' ')}) did not preserve 4x4x4 shape`,
      );
      // 2. Re-simulate 56-cubie state and confirm it does not disturb earlier stages
      if (alg.tag !== 'coupled') {
        const sim = getCompactStateAfterMoves4(alg.rawMoves);
        const pa = analyzeCompactPieceState4(sim, decomp);
        for (const ek of earlierKeys) {
          const g = pa.byGroup.get(ek);
          assert.ok(
            !g || g.affectedCount === 0,
            `Alg "${alg.exprText}" in stage ${st.stageKey} disturbed earlier stage ${ek}`,
          );
        }
      }
    }
    earlierKeys.add(st.stageKey);
  }
}

test('4x4x4 center analyzer reports Nicklas [2R, U\' 2L\' U] as a full honest 3-cycle (while ignoring pure same-face spins)', () => {
  const decomp = decomposeBandagedPieces4(0n);
  assert.equal(decomp.pieces.length, 56);

  const nicklas = getCompactStateAfterMoves4(['2R', "U'", "2L'", 'U', "2R'", "U'", '2L', 'U']);
  const pa = analyzeCompactPieceState4(nicklas, decomp);
  assert.equal(pa.byGroup.size, 1);
  const cg = pa.byGroup.get('centers');
  assert.ok(cg);
  assert.equal(cg.affectedCount, 3);
  assert.equal(cg.cycles.length, 1);
  assert.equal(cg.cycles[0].length, 3);

  // Pure same-face U center spin still has zero visible center effect
  const uTurn = analyzeCompactPieceState4(getCompactStateAfterMoves4(['U']), decomp);
  assert.equal(uTurn.byGroup.has('centers'), false);

  // Commutator [B 2R' B', U' 2L U] is a 2+2 center swap (cross-face + same-face):
  // both 2-cycles must be shown so the same-face swap isn't hidden on a scrambled cube!
  const swap22 = analyzeCompactPieceState4(
    getCompactStateAfterMoves4(['B', "2R'", "B'", "U'", '2L', 'U', 'B', '2R', "B'", "U'", "2L'", 'U']),
    decomp,
  );
  assert.equal(swap22.byGroup.size, 1);
  const cg22 = swap22.byGroup.get('centers');
  assert.equal(cg22.cycles.length, 2);
  assert.equal(cg22.affectedCount, 4);
});

test('buildGuideData4 handles locked 4x4x4 cleanly', () => {
  const res = buildGuideData4(ALL_BONDS_MASK_4, { depth: 'fast' });
  assert.equal(res.status, 'locked');
});

test('Unbandaged 4x4x4 guide picks Cage order, achieves 0 BSGS missing, and includes center 3-cycle & wing parity', () => {
  const guide = buildGuideData4(0n, { depth: 'fast' });
  assert.equal(guide.status, 'ready');
  // Cage order solves centers AFTER wings to dodge the OLL parity wall!
  const wIdx = guide.defaultStageOrder.indexOf('wings');
  const cIdx = guide.defaultStageOrder.indexOf('centers');
  assert.ok(wIdx >= 0 && cIdx > wIdx, `Expected wings before centers, got ${guide.defaultStageOrder}`);

  const stages = curateStages4(guide, guide.defaultStageOrder);
  assertEveryStageAlgIsLegalAndPreservesEarlier(0n, stages);

  for (const s of stages) {
    assert.equal(s.isCoupled, false, `Stage ${s.stageKey} unexpectedly coupled`);
    assert.equal(s.bsgsMissing, 0, `Stage ${s.stageKey} had ${s.bsgsMissing} BSGS missing`);
  }

  // Centers stage should have an 8-move center 3-cycle (Nicklas!)
  const centerStage = stages.find((s) => s.stageKey === 'centers');
  assert.ok(centerStage.algorithms.some((a) => a.tag === '3-cycle' && a.rawMoves.length <= 8));

  // Wings stage should have an odd-parity wing mover (dodging 15-move OLL parity!)
  const wingStage = stages.find((s) => s.stageKey === 'wings');
  assert.ok(wingStage.algorithms.some((a) => a.oddByGroup.wings));
});

test('4x4x4 Fuse (2x2x2 DBL block) synthesizes complete verified guide with 0 BSGS missing', () => {
  const cube = makeFuse4();
  const guide = buildGuideData4(cube, { depth: 'fast' });
  assert.equal(guide.status, 'ready');
  const stages = curateStages4(guide, guide.defaultStageOrder);
  assertEveryStageAlgIsLegalAndPreservesEarlier(cube, stages);

  for (const s of stages) {
    assert.equal(s.isCoupled, false, `Stage ${s.stageKey} coupled on 4x4x4 Fuse`);
    assert.equal(s.bsgsMissing, 0, `Stage ${s.stageKey} missing BSGS generators on 4x4x4 Fuse`);
  }
});

test('4x4x4 Fused Centers (3x3x3-like outer-only) synthesizes verified guide with 0 BSGS missing', () => {
  const cube = makeFusedCenters4();
  const guide = buildGuideData4(cube, { depth: 'fast' });
  assert.equal(guide.status, 'ready');
  const stages = curateStages4(guide, guide.defaultStageOrder);
  assertEveryStageAlgIsLegalAndPreservesEarlier(cube, stages);

  for (const s of stages) {
    assert.equal(s.isCoupled, false, `Stage ${s.stageKey} coupled on Fused Centers`);
    assert.equal(s.bsgsMissing, 0, `Stage ${s.stageKey} missing BSGS generators on Fused Centers`);
  }
});

test('Shape-shifting bandaged 4x4x4 puzzles produce legal verified solving guides with exact index 1', () => {
  for (const [name, cube] of [
    ['Fuse + 2x1x1 bar', makeFusePlusBar4()],
    ['Fuse + 2 dedges', makeFuseWithDedges4()],
    ['Four 2x2x1 slabs', makeFour2x2x1Blocks4()],
  ]) {
    const guide = buildGuideData4(cube, { depth: 'fast' });
    assert.equal(guide.status, 'ready', `${name} should produce a guide`);
    const stages = curateStages4(guide, guide.defaultStageOrder);
    assertEveryStageAlgIsLegalAndPreservesEarlier(cube, stages);
    for (const s of stages) {
      assert.equal(s.bsgsMissing, 0, `${name} stage ${s.stageKey} had BSGS missing`);
      assert.equal(s.trueGroupIndex, 1n, `${name} stage ${s.stageKey} had trueGroupIndex ${s.trueGroupIndex}`);
    }
  }
});

test('Ai Cube (four tetrahedral 2x2x2 blocks) matches exact shapespace, exact group order, Restore Shape, and index-1 guide', () => {
  const aiCube =
    bondBox4([1, 3], [1, 3], [1, 3]) |
    bondBox4([-3, -1], [1, 3], [-3, -1]) |
    bondBox4([-3, -1], [-3, -1], [1, 3]) |
    bondBox4([1, 3], [-3, -1], [-3, -1]);

  // Exact structural invariants: 36 bonds, T_d tetrahedral symmetry (24 automorphisms)
  assert.equal(popcount4(aiCube), 36);
  assert.equal(getShapeAutomorphisms4(aiCube).length, 24);

  // Exact shapespace: 35 fixed-DBL shapes = C(7,4), 7 modulo 24 rotations, diameter 3
  const ssRot = analyzeShapespace4(aiCube, { ignoreOrientation: true, maxNodes: 10_000 });
  const ssFix = analyzeShapespace4(aiCube, { ignoreOrientation: false, maxNodes: 10_000 });
  assert.equal(ssRot.isExact, true);
  assert.equal(ssRot.componentSize, 7);
  assert.equal(ssRot.maxDistance, 3);
  assert.equal(ssFix.isExact, true);
  assert.equal(ssFix.componentSize, 35);
  assert.equal(ssFix.maxDistance, 3);

  // Restore Shape on 5 random legal 10-move scrambles
  let seed = 0xA1C0BE44;
  const rng = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const suf = ['', '2', "'"];
  for (let t = 0; t < 5; t++) {
    let cur = aiCube;
    let last = null;
    for (let step = 0; step < 10; step++) {
      const legal = CUTS_4.filter((c) => c !== last && canDoTurn4(cur, c));
      const cut = legal[Math.floor(rng() * legal.length)];
      cur = doTurn4(cur, cut + suf[Math.floor(rng() * 3)]);
      last = cut;
    }
    const res = findShortestPath4(cur, aiCube, { ignoreOrientation: true });
    assert.ok(res.status === 'found' || res.status === 'equal');
    assert.ok(res.moves.length <= 3);
    assert.equal(applySequence4(cur, res.moves), applySymmetryToCube4(aiCube, res.targetRotIdx));
  }

  // Exact mathematical visible group order of the Ai Cube:
  //   (4! * 4! * 3^7) * 12! * (12! / 2^6) = 4,516,117,373,152,788,480,000
  const EXPECTED_AI_ORDER = 4516117373152788480000n;
  const guide = buildGuideData4(aiCube, { depth: 'deep' });
  assert.equal(guide.status, 'ready');
  assert.equal(guide.visibleGroupOrder, EXPECTED_AI_ORDER);

  // Verify BOTH auto order AND traditional blocks-first Cage order achieve exact index 1!
  for (const order of [
    guide.defaultStageOrder,
    ['block:2×2×2:1C3W3M', 'corners', 'wings', 'centers'],
  ]) {
    const stages = curateStages4(guide, order);
    assertEveryStageAlgIsLegalAndPreservesEarlier(aiCube, stages);
    for (const s of stages) {
      assert.equal(s.isCoupled, false, `Ai Cube stage ${s.stageKey} unexpectedly coupled`);
      assert.equal(s.bsgsMissing, 0, `Ai Cube stage ${s.stageKey} had BSGS missing`);
      assert.equal(s.trueGroupIndex, 1n, `Ai Cube stage ${s.stageKey} had trueGroupIndex ${s.trueGroupIndex}`);
    }
  }
});

test('4x4x4 usability audit regressions: conjugate power factoring, center ranking, self-inverse flips, arrows, and fixed labels', () => {
  const cube = 0x80000800000013000000013013n; // 2x2x2 DBL + 2x1x1 UF + 2x1x1 U-r
  const guide = buildGuideData4(cube, { depth: 'deep' });
  assert.equal(guide.status, 'ready');

  // 1. Immovable vs fixed-in-solved-shape separation
  assert.ok(
    guide.immovableBlockLabels.some((l) => l.includes('2×2×2') && l.includes('DBL')),
    `Expected DBL 2x2x2 in immovableBlockLabels: ${guide.immovableBlockLabels}`,
  );
  assert.ok(
    !guide.immovableBlockLabels.some((l) => l.includes('U-r')),
    `Movable U-r block must not be marked immovable: ${guide.immovableBlockLabels}`,
  );
  assert.ok(
    guide.fixedInSolvedLabels.some((l) => l.includes('2×1×1') && l.includes('U-r')),
    `Expected U-r 2x1x1 in fixedInSolvedLabels: ${guide.fixedInSolvedLabels}`,
  );

  // 2. Default order picks clean Cage order (corners -> wings -> centers), index 1, short algs
  assert.deepEqual(guide.defaultStageOrder, ['block:2×1×1:0C2W0M', 'corners', 'wings', 'centers']);
  const stages = curateStages4(guide, guide.defaultStageOrder);
  assertEveryStageAlgIsLegalAndPreservesEarlier(cube, stages);
  for (const s of stages) {
    assert.equal(s.isCoupled, false);
    assert.equal(s.bsgsMissing, 0);
    assert.equal(s.trueGroupIndex, 1n);
  }

  // 3. Stage 1 order-2 2x1x1 UF flip is detected as self-inverse
  const blockStage = stages[0];
  assert.equal(blockStage.algorithms.length, 1);
  assert.equal(blockStage.algorithms[0].isSelfInverse, true);

  // 4. Centers stage ranks 12-move 3-cycle commutator first (not a 16m power loop or 36m double-5-cycle)
  const centerStage = stages.find((s) => s.stageKey === 'centers');
  assert.ok(centerStage);
  assert.equal(centerStage.algorithms[0].tag, '3-cycle');
  assert.ok(
    centerStage.algorithms[0].rawMoves.length <= 12,
    `Expected <=12m center 3-cycle first, got ${centerStage.algorithms[0].rawMoves.length}m (${centerStage.algorithms[0].exprText})`,
  );
  for (const alg of centerStage.algorithms) {
    assert.ok(
      alg.rawMoves.length <= 16,
      `Unexpected bloated center alg ${alg.rawMoves.length}m: ${alg.exprText}`,
    );
  }

  // 5. No candidate uses an unfactored boundary-cancelling power `(X ... X') × k`
  const powerRe = /\(([^()[\]]+)\)\s*×\s*\d+/g;
  for (const c of guide.candidates) {
    let m;
    while ((m = powerRe.exec(c.exprText)) !== null) {
      const toks = m[1].trim().split(/\s+/);
      if (toks.length >= 3) {
        assert.notEqual(
          toks[0],
          oppositeTurn4(toks[toks.length - 1]),
          `Unfactored conjugate inside power: "${c.exprText}"`,
        );
      }
    }
  }

  // 6. Headlines include piece noun on 2+2 swaps and use ↔ for 2-cycles in multi-cycle headlines
  const cornerMeta = guide.stageMeta.corners;
  const swap22 = formatStageHeadline4(
    { kind: 'corner', cycles: [['UBL', 'DBR'], ['UFL', 'DFR']], inPlace: [], affectedCount: 4 },
    cornerMeta,
  );
  assert.equal(swap22, 'Swaps unbandaged corners UBL ↔ DBR and UFL ↔ DFR');

  const mixed = formatStageHeadline4(
    { kind: 'wing', cycles: [['FLd', 'DBr', 'FRu'], ['UBl', 'URf']], inPlace: [], affectedCount: 5 },
    guide.stageMeta.wings,
  );
  assert.equal(mixed, 'Cycles unbandaged wings (FLd → DBr → FRu) (UBl ↔ URf)');

  // 7. Commutator outer-conjugate factoring & per-stage setup tips on 0x13800000813013
  const bCube = 0x13800000813013n;
  const bGuide = buildGuideData4(bCube, { depth: 'deep' });
  const bStages = curateStages4(bGuide, bGuide.defaultStageOrder);
  const bWings = bStages.find((s) => s.stageKey === 'wings');
  const bCenters = bStages.find((s) => s.stageKey === 'centers');
  assert.ok(bWings && bCenters);
  assert.ok(
    bWings.algorithms.some((a) => a.exprText.startsWith('[Rw2 : [')),
    `Expected [Rw2 : [A, B]] factored wing commutator, got: ${bWings.algorithms.map((a) => a.exprText).join(', ')}`,
  );
  assert.ok(
    bCenters.setupMoves.includes('2U') && bCenters.setupMoves.includes('2F'),
    `Expected 2U and 2F in 4x4 center setupMoves, got: ${bCenters.setupMoves}`,
  );
  assert.ok(bCenters.commutatorTip, 'Expected commutatorTip on 4x4 slice-commutator centers stage');

  // 8. Round 2 asymmetric 4x4 (DBL + 3 monochrome center bars): setupMoves cover Ldf & prefer quarter turns
  const r2Cube = 0x400200400000013000000013013n;
  const r2Guide = buildGuideData4(r2Cube, { depth: 'deep' });
  const r2Stages = curateStages4(r2Guide, r2Guide.defaultStageOrder);
  const r2Centers = r2Stages.find((s) => s.stageKey === 'centers');
  assert.ok(r2Centers);
  assert.ok(
    r2Centers.setupMoves.includes("U 2R U'"),
    `Expected quarter-turn setup U 2R U' in 4x4 centers setupMoves, got: ${r2Centers.setupMoves}`,
  );
  assert.ok(
    r2Centers.setupMoveDetails.some((d) => d.fullEffect.includes('Ldf')),
    `Expected Ldf to be covered by 4x4 centers setupMoveDetails: ${JSON.stringify(r2Centers.setupMoveDetails)}`,
  );

  // 9. Round 3 no-anchor 4x4 (4-fold symmetry): Aut-expanded setups cover Ldb & cross-face center 2-swap promoted
  const r3Cube = 0x108000880000c00000003011n;
  const r3Guide = buildGuideData4(r3Cube, { depth: 'deep' });
  const r3Stages = curateStages4(r3Guide, r3Guide.defaultStageOrder);
  const r3Centers = r3Stages.find((s) => s.stageKey === 'centers');
  assert.ok(r3Centers);
  assert.equal(
    r3Centers.algorithms[0].tag,
    'swap',
    `Expected 8m cross-face center 2-swap ranked #1, got ${r3Centers.algorithms[0].tag} (${r3Centers.algorithms[0].exprText})`,
  );
  assert.ok(
    r3Centers.setupMoveDetails.some((d) => d.fullEffect.includes('Ldb')),
    `Expected Aut-expanded setups to cover Ldb on 4x4-R3A: ${JSON.stringify(r3Centers.setupMoveDetails)}`,
  );
});

test('Expert solver feedback regressions: Burr 4 labels, AI 4x4 free Stage-1 re-grip, Bricks 4x4 wing flip & same-face centers', () => {
  // 1. Burr 4: four colliding 2x1x1 block types must get unique role-disambiguated stage names
  {
    const burr = 0xf00009f9f0f000000000000f0fn;
    const guide = buildGuideData4(burr, { depth: 'deep' });
    assert.equal(guide.status, 'ready');
    const stages = curateStages4(guide, guide.defaultStageOrder);
    const labels = stages.map((s) => s.label);
    assert.equal(new Set(labels).size, 4, `Expected 4 distinct stage labels on Burr 4, got ${labels}`);
    for (const role of ['center', 'edge', 'corner-wing', 'wing-center']) {
      assert.ok(
        labels.some((l) => l.includes(role)),
        `Expected a Burr 4 stage label containing "${role}", got ${labels}`,
      );
    }
    for (const s of stages) {
      assert.equal(s.bsgsMissing, 0);
      assert.equal(s.trueGroupIndex, 1n);
    }
    // Corner-wing 2x1x1 blocks cannot flip in place, so their 3-cycle must not say "(with flips)"
    const cwStage = stages.find((s) => s.label.includes('corner-wing'));
    assert.ok(cwStage);
    assert.ok(
      cwStage.algorithms.every((a) => !a.headline.includes('(with flips)')),
      `Non-orientable corner-wing block falsely annotated with flips: ${cwStage.algorithms.map((a) => a.headline)}`,
    );
  }

  // 2. AI 4x4 variant: single symmetric 2x2x2 block at Stage 1 is a free whole-cube re-grip,
  //    and moving it down to Stage 2 restores its in-place orientation algorithm with index 1.
  {
    const ai = 0xffffff000000fffn;
    const guide = buildGuideData4(ai, { depth: 'deep' });
    assert.equal(guide.status, 'ready');
    const stages = curateStages4(guide, guide.defaultStageOrder);
    assert.equal(stages[0].stageKey, 'block:2×2×2:1C3W3M');
    assert.equal(stages[0].isFreeRegrip, true);
    assert.equal(stages[0].solvedAutomatically, true);
    assert.equal(stages[0].algorithms.length, 0);
    for (const s of stages) {
      assert.equal(s.bsgsMissing, 0);
      assert.equal(s.trueGroupIndex, 1n);
    }

    // Reordering Stage 1 -> Stage 2 restores the orientation algorithm and keeps index 1
    const movedOrder = guide.defaultStageOrder.slice();
    [movedOrder[0], movedOrder[1]] = [movedOrder[1], movedOrder[0]];
    const movedStages = curateStages4(guide, movedOrder);
    assert.equal(movedStages[1].stageKey, 'block:2×2×2:1C3W3M');
    assert.ok(!movedStages[1].isFreeRegrip);
    assert.ok(movedStages[1].algorithms.length > 0);
    assert.equal(movedStages[1].trueGroupIndex, 1n);
  }

  // 3. Grigr's Bricks 4x4: Stage 3 (wings) surfaces both a 3-cycle and a pure 2-wing dedge flip
  //    with a reordering tip, and Stage 4 (centers) annotates same-face companion swaps.
  {
    const bricks = 0xfff8f1e0e03f000fc0000707n;
    const guide = buildGuideData4(bricks, { depth: 'deep' });
    assert.equal(guide.status, 'ready');
    const stages = curateStages4(guide, guide.defaultStageOrder);
    assertEveryStageAlgIsLegalAndPreservesEarlier(bricks, stages);
    for (const s of stages) {
      assert.equal(s.bsgsMissing, 0);
      assert.equal(s.trueGroupIndex, 1n);
    }

    const wingStage = stages.find((s) => s.stageKey === 'wings');
    assert.ok(wingStage);
    assert.ok(
      wingStage.algorithms.some((a) => a.tag === '3-cycle'),
      `Expected explicit wing 3-cycle above the fold on Bricks 4x4, got ${wingStage.algorithms.map((a) => a.tag)}`,
    );
    const pureFlip = wingStage.algorithms.find((a) => a.tag === 'swap' && a.isPure);
    assert.ok(
      pureFlip,
      `Expected pure 2-wing flip above the fold on Bricks 4x4, got ${wingStage.algorithms.map((a) => a.headline)}`,
    );
    assert.ok(
      pureFlip.parityNote && pureFlip.parityNote.includes('↑'),
      `Expected stage-reordering tip on long wing parity fix, got "${pureFlip.parityNote}"`,
    );

    const centerStage = stages.find((s) => s.stageKey === 'centers');
    assert.ok(centerStage);
    assert.ok(
      centerStage.algorithms[0].headline.includes('(+ same-face '),
      `Expected same-face companion center swap annotation, got "${centerStage.algorithms[0].headline}"`,
    );
  }
});
