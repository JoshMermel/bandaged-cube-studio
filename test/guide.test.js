import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CENTER_CORE_INDICES,
  applySequence,
  expandSlicesToOuterMoves,
  foldOuterPairsToSlices,
  invertSequence,
  makeBitSet,
} from '../src/cube.js';
import {
  commutatorCompact,
  commutatorCubeState,
  composeCompact,
  composeCubeStates,
  computeCompactOrder,
  conjugateCompactSym,
  conjugateCubeState,
  getCompactStateAfterMoves,
  getStateAfterMoves,
  invertCompact,
  invertCubeState,
  powerCompact,
  powerCubeState,
  serializeCompact,
  serializeCubeState,
} from '../src/cubie.js';
import {
  analyzePieceState,
  buildGuideData,
  computeStateOrder,
  curateStages,
  decomposeBandagedPieces,
} from '../src/guide.js';
import { CUBE_SYMMETRIES, applySymmetryToSequence, bondBetweenCubies } from '../src/symmetry.js';

function boxBonds(x0, x1, y0, y1, z0, z1) {
  const bs = [];
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) {
        if (x + 1 <= x1) bs.push(bondBetweenCubies([x, y, z], [x + 1, y, z]));
        if (y + 1 <= y1) bs.push(bondBetweenCubies([x, y, z], [x, y + 1, z]));
        if (z + 1 <= z1) bs.push(bondBetweenCubies([x, y, z], [x, y, z + 1]));
      }
    }
  }
  return bs;
}

test('CompactState typed-array engine matches full cubie simulator across all ops and 48 symmetries', () => {
  const seqA = ['R', 'U', "R'", 'F', "M'", 'U2', 'M'];
  const seqB = ['U', 'B2', "L'", 'D', 'F2'];

  const fullA = getStateAfterMoves(seqA, 1);
  const fullB = getStateAfterMoves(seqB, 1);
  const cmpA = getCompactStateAfterMoves(seqA);
  const cmpB = getCompactStateAfterMoves(seqB);

  const decomp = decomposeBandagedPieces(0x2c6605en);
  const assertSameEffect = (cmp, full, label) => {
    const paC = analyzePieceState(cmp, decomp);
    const paF = analyzePieceState(full, decomp);
    assert.equal(paC.totalAffectedPieces, paF.totalAffectedPieces, label);
    assert.equal(paC.totalAffectedCubies, paF.totalAffectedCubies, label);
    assert.equal(computeCompactOrder(cmp, 120).order, computeStateOrder(full, 120).order, label);
  };

  assertSameEffect(cmpA, fullA, 'seqA');
  assertSameEffect(composeCompact(cmpA, cmpB), composeCubeStates(fullA, fullB), 'compose');
  assertSameEffect(invertCompact(cmpA), invertCubeState(fullA), 'invert');
  assertSameEffect(powerCompact(cmpA, 5), powerCubeState(fullA, 5), 'power');
  assertSameEffect(commutatorCompact(cmpA, cmpB), commutatorCubeState(fullA, fullB), 'commutator');

  // Verify all 48 octahedral symmetries (24 rotations + 24 mirrors) match sequence conjugation
  const outerSeq = ['R', 'U', "R'", 'F', 'D2', "L'"];
  const cmpOuter = getCompactStateAfterMoves(outerSeq);
  for (const sym of CUBE_SYMMETRIES) {
    const conjSeq = applySymmetryToSequence(outerSeq, sym);
    assert.equal(
      serializeCompact(conjugateCompactSym(cmpOuter, sym)),
      serializeCompact(getCompactStateAfterMoves(conjSeq)),
      `Compact symmetry mismatch for sym ${sym.id} (mirror=${sym.isMirror})`,
    );
  }
});

test('O(26) state composition, powers, and commutators match full move simulation', () => {
  const a = ['R', 'U', "R'", 'F'];
  const b = ['U', 'B2', "L'"];
  const stA = getStateAfterMoves(a, 1);
  const stB = getStateAfterMoves(b, 1);

  assert.equal(
    serializeCubeState(composeCubeStates(stA, stB), { trackCenters: true }),
    serializeCubeState(getStateAfterMoves([...a, ...b], 1), { trackCenters: true }),
  );

  assert.equal(
    serializeCubeState(powerCubeState(stA, 5), { trackCenters: true }),
    serializeCubeState(getStateAfterMoves(a, 5), { trackCenters: true }),
  );

  const commSeq = [...a, ...b, ...invertSequence(a), ...invertSequence(b)];
  assert.equal(
    serializeCubeState(commutatorCubeState(stA, stB), { trackCenters: true }),
    serializeCubeState(getStateAfterMoves(commSeq, 1), { trackCenters: true }),
  );
});

test('decomposeBandagedPieces identifies fixed blocks, movable pairs, corners, and edges', () => {
  const cube = makeBitSet([
    ...boxBonds(-1, 0, -1, 0, 0, 1), // 2x2x2 fixed DFL block
    bondBetweenCubies([1, 1, 1], [1, 1, 0]), // UFR+UR 2x1x1 block
    bondBetweenCubies([-1, 1, -1], [0, 1, -1]), // UBL+UB 2x1x1 block
  ]);

  const decomp = decomposeBandagedPieces(cube);
  assert.equal(decomp.fixedBlocks.length, 1);
  assert.equal(decomp.fixedBlocks[0].shape, '2×2×2');

  const blocks = decomp.pieces.filter((p) => p.kind === 'block');
  const corners = decomp.pieces.filter((p) => p.kind === 'corner');
  const edges = decomp.pieces.filter((p) => p.kind === 'edge');

  assert.equal(blocks.length, 2);
  assert.equal(corners.length, 5); // 8 - 1 (in 2x2x2) - 2 (in pairs) = 5
  assert.equal(edges.length, 7);   // 12 - 3 (in 2x2x2) - 2 (in pairs) = 7
});

test('buildGuideData + curateStages produces verified stage-preserving algorithms on real bandaged cubes', () => {
  const cube = 0x2c6605en; // 7-cubie DFL fixed + 2 movable 2x1x1 blocks + 5 free corners + 6 free edges
  const data = buildGuideData(cube, { depth: 'fast' });

  assert.equal(data.status, 'ready');
  assert.equal(data.defaultStageOrder.length, 3);

  const stages = curateStages(data, data.defaultStageOrder);
  assert.equal(stages.length, 3);

  const decomp = decomposeBandagedPieces(cube);

  // Every curated algorithm must legally preserve the bandaged shape AND preserve earlier stages!
  for (let sIdx = 0; sIdx < stages.length; sIdx++) {
    const stage = stages[sIdx];
    const earlierKeys = data.defaultStageOrder.slice(0, sIdx);
    assert.ok(stage.algorithms.length >= 1, `Expected algorithms for stage ${stage.title}`);

    for (const alg of stage.algorithms) {
      assert.equal(applySequence(cube, alg.rawMoves), cube);
      const st = getStateAfterMoves(alg.rawMoves, 1);
      const pa = analyzePieceState(st, decomp);
      assert.equal(pa.isIdentity, false);

      if (alg.tag !== 'coupled') {
        for (const ek of earlierKeys) {
          const stat = pa.byGroup.get(ek);
          assert.equal(stat ? stat.affectedCount : 0, 0, `Stage ${sIdx + 1} alg should not disturb earlier stage ${ek}`);
        }
      }
    }
  }

  // Reordering stages (e.g. swapping Free edges before Free corners) works cleanly
  const swappedOrder = [
    data.defaultStageOrder[0],
    data.defaultStageOrder[2],
    data.defaultStageOrder[1],
  ];
  const reordered = curateStages(data, swappedOrder);
  assert.equal(reordered[1].stageKey, data.defaultStageOrder[2]);
  assert.ok(reordered[1].algorithms.length >= 1);
  assert.ok(reordered[2].algorithms.length >= 1);
});

test('buildGuideData handles completely locked cube cleanly', () => {
  const locked = makeBitSet(CENTER_CORE_INDICES);
  const data = buildGuideData(locked, { depth: 'fast' });
  assert.equal(data.status, 'locked');
  assert.deepEqual(curateStages(data, []), []);
});

test('buildGuideData traverses high-diameter narrow corridors like 0x2003fd00041830', () => {
  // Diameter-127 puzzle whose first non-trivial cycle is 166 moves long (depth 82-83)!
  const cube = 0x2003fd00041830n;
  const data = buildGuideData(cube, { depth: 'fast' });
  assert.equal(data.status, 'ready');
  assert.ok(data.candidates.length >= 1, 'Should discover the deep 166-move cycle');

  const stages = curateStages(data, data.defaultStageOrder);
  assert.equal(stages.length, 1, 'Locked corner/edge groups should be folded out of stages');
  for (const alg of stages[0].algorithms) {
    assert.equal(applySequence(cube, alg.rawMoves), cube);
  }
});

test('buildGuideData detects pure shape-shifting puzzles with trivial piece group', () => {
  const cube = 0x210b0118c00c5an;
  const data = buildGuideData(cube, { depth: 'fast' });
  assert.equal(data.status, 'trivial');
  assert.equal(data.exploredShapes, 116);
});

test('auto-solved stages on 0x10840000000C03 are not mislabeled as coupled', () => {
  const cube = 0x10840000000c03n;
  const data = buildGuideData(cube, { depth: 'fast' });
  assert.equal(data.status, 'ready');
  const stages = curateStages(data, data.defaultStageOrder);
  assert.equal(
    stages.some((s) => s.algorithms.some((a) => a.tag === 'coupled')),
    false,
    'Should not emit coupled stage-breaking algorithms',
  );
  const cornersStage = stages.find((s) => s.stageKey === 'corners');
  assert.ok(cornersStage, 'Expected corners stage');
  assert.equal(cornersStage.solvedAutomatically, true);
  assert.equal(cornersStage.algorithms.length, 0);
  assert.deepEqual(cornersStage.extraAlgorithms, []);
  assert.match(cornersStage.note, /Solved automatically/i);
  for (const s of stages) {
    if (!s.solvedAutomatically) {
      assert.ok(s.algorithms.length >= 1, `Stage "${s.title}" should have at least 1 algorithm`);
    }
  }
});

test('computeStateOrder matches exact group order on corners and edges', () => {
  const cases = [
    [['R', 'U', "R'", "U'"], 6],
    [['R2', 'U2'], 6],
    [['R', 'U2', "R'", 'U2'], 15],
    [['B', 'L2', "B'", 'L2'], 15],
    [['R', 'U'], 105],
    [['F', 'R', "F'", "R'"], 6],
  ];
  for (const [moves, expectedOrder] of cases) {
    const st = getStateAfterMoves(moves, 1);
    const { order } = computeStateOrder(st, 120);
    assert.equal(order, expectedOrder, `Expected order ${expectedOrder} for ${moves.join(' ')}`);
  }
});

test('auto-selected defaultStageOrder eliminates avoidable coupling on Sexy Move (0x168001FC3FBFE1)', () => {
  const cube = 0x168001fc3fbfe1n;
  const data = buildGuideData(cube, { depth: 'fast' });
  assert.equal(data.status, 'ready');
  assert.deepEqual(data.defaultStageOrder, ['edges', 'corners']);
  const stages = curateStages(data, data.defaultStageOrder);
  assert.equal(stages.some((s) => s.algorithms.some((a) => a.tag === 'coupled')), false);
});

test('power extraction before >8-piece reject uncouples 0x10818085ADB42D', () => {
  const cube = 0x10818085adb42dn;
  const data = buildGuideData(cube, { depth: 'fast' });
  assert.equal(data.status, 'ready');
  const stages = curateStages(data, data.defaultStageOrder);
  assert.equal(stages.some((s) => s.algorithms.some((a) => a.tag === 'coupled')), false);
  for (const s of stages) {
    for (const alg of s.algorithms) {
      assert.equal(applySequence(cube, alg.rawMoves), cube);
    }
  }
});

test('WCA slice moves (M, E, S) match fixed-center outer expansions and fold cleanly', () => {
  const sliceSeqs = [
    ["M'", 'U2', 'M', 'U2'],
    ["M'", 'U', "M'", 'U', "M'", 'U', "M'", 'U'],
    ["E'", 'R2', 'E', 'R2'],
    ['S', 'U2', "S'", 'U2'],
    ['M2', 'U', 'M2', "U'"],
  ];

  for (const seq of sliceSeqs) {
    const expanded = expandSlicesToOuterMoves(seq);
    assert.equal(expanded.netIdentity, true, `Expected net identity for ${seq.join(' ')}`);

    const sliceState = getStateAfterMoves(seq, 1);
    const outerState = getStateAfterMoves(expanded.moves, 1);
    assert.equal(
      serializeCubeState(sliceState, { trackCenters: false }),
      serializeCubeState(outerState, { trackCenters: false }),
      `Slice state mismatch for ${seq.join(' ')} vs ${expanded.moves.join(' ')}`,
    );

    const refolded = foldOuterPairsToSlices(expanded.moves);
    assert.ok(refolded.length <= expanded.moves.length);
    assert.equal(
      serializeCubeState(getStateAfterMoves(refolded, 1), { trackCenters: false }),
      serializeCubeState(outerState, { trackCenters: false }),
    );
  }
});

test('classic small-N cubes (Rubik’s, Fuse, Clock) find short cycles AND pure edge flips', () => {
  for (const [name, cube] of [
    ['Rubik’s', 0x0n],
    ['Fuse', 0xb40d85a0n],
    ['Clock', 0x20n],
  ]) {
    const data = buildGuideData(cube, { depth: 'fast' });
    assert.equal(data.status, 'ready');
    const stages = curateStages(data, data.defaultStageOrder);
    const edgeStage = stages.find((s) => s.stageKey === 'edges');
    const cornerStage = stages.find((s) => s.stageKey === 'corners');

    assert.ok(cornerStage.algorithms.some((a) => a.tag === '3-cycle'), `${name}: expected corner 3-cycle`);
    assert.ok(edgeStage.algorithms.some((a) => a.tag === '3-cycle'), `${name}: expected edge 3-cycle`);
    const edgeFlip = edgeStage.algorithms.find((a) => a.tag === 'flip');
    assert.ok(edgeFlip, `${name}: expected pure edge flip`);
    assert.ok(edgeFlip.rawMoves.length <= 50, `${name}: expected concise edge flip (<=50m), got ${edgeFlip.rawMoves.length}m`);

    for (const s of stages) {
      for (const alg of s.algorithms) {
        assert.equal(applySequence(cube, alg.rawMoves), cube, `${name}: illegal ${alg.exprText}`);
        // Expanded rawMoves must match reported groupEffects
        const st = getStateAfterMoves(alg.rawMoves, 1);
        const pa = analyzePieceState(st, decomposeBandagedPieces(cube));
        assert.equal(pa.totalAffectedPieces, alg.totalAffectedPieces, `${name}: effect mismatch for ${alg.exprText}`);
      }
    }
  }
});

test('disjoint piece orbits, bridging, and GF(2) parity are covered on Cross River, Split Road Stripe, Big Block, and Lioh', () => {
  // Cross River: Free edges covers both the E-slice and U-layer symmetry classes + odd corner parity
  const crossRiver = 0xc7fn;
  const gCR = buildGuideData(crossRiver);
  const sCR = curateStages(gCR, gCR.defaultStageOrder);
  const crEdges = sCR.find((s) => s.stageKey === 'edges');
  const crEasy = gCR.stageMeta.edges.easyClassByName;
  const crCoveredEasy = new Set();
  for (const a of crEdges.algorithms) {
    for (const cyc of a.groupEffects.edges.cycles) for (const n of cyc) crCoveredEasy.add(crEasy[n]);
    for (const n of a.groupEffects.edges.inPlace) crCoveredEasy.add(crEasy[n]);
  }
  assert.ok(
    crCoveredEasy.has(crEasy.UL) && crCoveredEasy.has(crEasy.BL),
    'Cross River edges should cover both U-layer and middle-layer easy-setup classes',
  );
  // Odd parity must be present in Cross River corners
  const crCorners = sCR.find((s) => s.stageKey === 'corners');
  assert.ok(
    crCorners.algorithms.some((a) => a.groupEffects.corners.cycles.reduce((p, c) => p ^ ((c.length - 1) & 1), 0) === 1),
    'Cross River corners should include an odd-parity algorithm',
  );

  // Split Road Stripe: 2x1x1 blocks splits into 3-block orbit and 2-block orbit {DBR+DB, UFR+UF}
  const splitRoadStripe = 0x10863084218421n;
  const gSRS = buildGuideData(splitRoadStripe);
  const sSRS = curateStages(gSRS, gSRS.defaultStageOrder);
  const srsBlocks = sSRS.find((s) => s.stageKey.startsWith('block:'));
  const srsTouched = new Set();
  for (const a of srsBlocks.algorithms) {
    const ge = a.groupEffects[srsBlocks.stageKey];
    for (const cyc of ge.cycles) for (const n of cyc) srsTouched.add(n);
    for (const n of ge.inPlace) srsTouched.add(n);
  }
  assert.ok(
    srsTouched.has('DBR+DB') || srsTouched.has('UFR+UF'),
    `Split Road Stripe blocks should cover the separate {DBR+DB, UFR+UF} orbit, got [${[...srsTouched].join(', ')}]`,
  );

  // Big Block (0xB5ADB5AD): Stage 1 includes an odd-parity mover so 50% of scrambles aren't blocked
  const gBB = buildGuideData(0xb5adb5adn);
  const sBB = curateStages(gBB, gBB.defaultStageOrder);
  const bbFirst = sBB[0];
  assert.ok(
    bbFirst.algorithms.some(
      (a) => a.groupEffects[bbFirst.stageKey].cycles.reduce((p, c) => p ^ ((c.length - 1) & 1), 0) === 1,
    ),
    'Big Block Stage 1 should include an odd-parity algorithm',
  );

  // Lioh (0x10000000000461): orders 2x1x1 blocks before 3x1x1 so all 3 2x1x1 blocks are reachable
  const gLioh = buildGuideData(0x10000000000461n);
  const sLioh = curateStages(gLioh, gLioh.defaultStageOrder);
  const liohB2 = sLioh.find((s) => s.stageKey.startsWith('block:2'));
  const liohB2Touched = new Set();
  for (const a of liohB2.algorithms) {
    for (const cyc of a.groupEffects[liohB2.stageKey].cycles) for (const n of cyc) liohB2Touched.add(n);
  }
  assert.equal(liohB2Touched.size, 3, 'Lioh should reach all 3 movable 2x1x1 blocks');

  // 2 Edges (0x30000000000003) & Equator (0x300C0000000C03): 3x1x1 bar-roll GF(2) parity bit
  const g2E = buildGuideData(0x30000000000003n);
  const s2E = curateStages(g2E, g2E.defaultStageOrder);
  const s2EPostBlock = s2E.find((s) => !s.stageKey.startsWith('block:'));
  assert.ok(
    s2EPostBlock.algorithms.some(
      (a) =>
        a.extraParityBits === 0 &&
        a.groupEffects[s2EPostBlock.stageKey].cycles.reduce((p, c) => p ^ ((c.length - 1) & 1), 0) === 1,
    ),
    '2 Edges should include an unrolled odd-parity swap (decoupled from bar roll)',
  );

  const gEq = buildGuideData(0x300c0000000c03n);
  const sEq = curateStages(gEq, gEq.defaultStageOrder);
  assert.ok(
    sEq.some((s) => s.algorithms.some((a) => (a.extraParityBits & 1) === 1)),
    'Equator should include a 3x1x1 bar-roll generator',
  );

  // GF(3) corner-orientation span: 0x180000C1C must NOT get trapped on a diagonal-only
  // 2-corner twist ({UFL, UBR} or {UBL, UFR}), and 0x18C000C7F must include a twisting mover
  const gDiag = buildGuideData(0x180000c1cn);
  const sDiag = curateStages(gDiag, gDiag.defaultStageOrder);
  const diagCorners = sDiag.find((s) => s.stageKey === 'corners');
  const diagTwists = diagCorners.algorithms.filter(
    (a) => a.groupEffects.corners.cycles.length === 0 && a.cornerTwistPacked,
  );
  assert.ok(diagTwists.length >= 1, '0x180000C1C should have a pure corner twist');
  const hasNonDiagTwist = diagTwists.some((a) => {
    const ip = a.groupEffects.corners.inPlace;
    if (ip.length !== 2) return true;
    const shared = [...ip[0]].filter((ch) => ip[1].includes(ch)).length;
    return shared === 2; // adjacent corners on the U-face
  });
  assert.ok(hasNonDiagTwist, '0x180000C1C should pick an adjacent or 3-corner twist (not diagonal-only)');

  const gTwMover = buildGuideData(0x18c000c7fn);
  const sTwMover = curateStages(gTwMover, gTwMover.defaultStageOrder);
  const twMoverCorners = sTwMover.find((s) => s.stageKey === 'corners');
  assert.ok(
    twMoverCorners.algorithms.some((a) => a.cornerTwistPacked !== 0),
    '0x18C000C7F should include a corner-twisting mover when no pure twist exists',
  );

  // Rubik's cube (0x0) stays concise (no extra reachability bloat when all pieces are 1-move reachable)
  const g0 = buildGuideData(0x0n);
  const s0 = curateStages(g0, g0.defaultStageOrder);
  assert.ok(s0.every((s) => s.algorithms.length <= 3), 'Rubik’s stages should stay concise (<= 3 algs)');
});

test('curateStages provides diverse, verified extraAlgorithms for per-stage Show More', () => {
  for (const hex of [0x8900cc5a0n, 0x0n]) {
    const g = buildGuideData(hex);
    const stages = curateStages(g, g.defaultStageOrder);
    let totalExtras = 0;
    for (let k = 0; k < stages.length; k++) {
      const s = stages[k];
      const earlier = g.defaultStageOrder.slice(0, k);
      const shown = new Set(s.algorithms.map((a) => a.exprText));
      assert.ok(Array.isArray(s.extraAlgorithms), 'extraAlgorithms should be an array');
      totalExtras += s.extraAlgorithms.length;
      for (const a of s.extraAlgorithms) {
        assert.ok(!shown.has(a.exprText), `extra alg ${a.exprText} duplicates a primary alg`);
        assert.equal(applySequence(hex, a.rawMoves), hex, `extra alg ${a.exprText} must preserve shape`);
        for (const ek of earlier) {
          assert.equal(a.groupEffects[ek], undefined, `extra alg ${a.exprText} must preserve earlier stage ${ek}`);
        }
      }
    }
    assert.ok(totalExtras > 0, `0x${hex.toString(16)} should have extraAlgorithms available`);
  }
});

test('0x30500000140000 ranks shorter 36m corner twist first, avoids duplicate mover, and provides valid invExprText', () => {
  const cube = 0x30500000140000n;
  const g = buildGuideData(cube);
  const stages = curateStages(g, g.defaultStageOrder);
  const corners = stages.find((s) => s.stageKey === 'corners');
  const cornerTwist = corners.algorithms.find((a) => a.tag === 'twist');
  assert.ok(cornerTwist, 'expected corner twist on 0x30500000140000');
  assert.equal(corners.algorithms[0].tag, 'twist', '36m corner twist should rank first');
  assert.ok(
    cornerTwist.rawMoves.length <= 36,
    `expected <= 36m corner twist on top, got ${cornerTwist.rawMoves.length}m`,
  );
  assert.equal(cornerTwist.isSelfInverse, false, '2-corner twist is not self-inverse');
  assert.ok(cornerTwist.invExprText, 'non-self-inverse alg should have invExprText');
  assert.match(cornerTwist.headline, /↻/, '2-corner twist headline should show CW arrow ↻');
  assert.match(cornerTwist.headline, /↺/, '2-corner twist headline should show CCW arrow ↺');
  assert.notEqual(
    cornerTwist.invHeadline,
    cornerTwist.headline,
    '2-corner twist invHeadline should flip ↻ and ↺',
  );
  // In the blocks-first ordering, corners is twist-only (should not append a duplicate [mover]),
  // and Stage 1 (180° 3x1x1 block orient) & Stage 2 (2+2 block swap) are stage-self-inverse
  const blocksFirst = curateStages(g, [
    'block:3×1×1:2C1E0M',
    'block:2×1×1:1C1E0M',
    'corners',
    'edges',
  ]);
  const bfCorners = blocksFirst.find((s) => s.stageKey === 'corners');
  assert.equal(bfCorners.algorithms.length, 1, '2-corner twist-only stage should not append duplicate mover');
  assert.equal(
    blocksFirst[0].algorithms[0].groupEffects[blocksFirst[0].stageKey].isSelfInverse,
    true,
    '180° 3x1x1 block reorientation should be marked stage-self-inverse',
  );
  assert.equal(
    blocksFirst[1].algorithms[0].groupEffects[blocksFirst[1].stageKey].isSelfInverse,
    true,
    '2+2 block swap should be marked stage-self-inverse even when later stages are order > 2',
  );
  // 2+2 edge swap should be self-inverse
  const edges = stages.find((s) => s.stageKey === 'edges');
  const dswap = edges.algorithms.find((a) => a.tag === '2+2 swap');
  assert.equal(dswap.isSelfInverse, true, '2+2 edge swap should be marked self-inverse');
  const cyc3 = edges.algorithms.find((a) => a.tag === '3-cycle');
  assert.equal(cyc3.isSelfInverse, false, '3-cycle should not be self-inverse');
  assert.notEqual(cyc3.invHeadline, cyc3.headline, '3-cycle invHeadline should reverse arrows');
});

test('chooseBestStageOrder evaluates all permutations for guide compactness (Lioh flips edges before corners, Plate keeps corners before edges)', () => {
  const gLioh = buildGuideData(0x10000000000461n);
  assert.ok(
    gLioh.defaultStageOrder.indexOf('edges') < gLioh.defaultStageOrder.indexOf('corners'),
    `Lioh should place edges before corners for a much shorter guide, got ${gLioh.defaultStageOrder.join(' -> ')}`,
  );
  const gPlate = buildGuideData(0x5adn);
  assert.ok(
    gPlate.defaultStageOrder.indexOf('corners') < gPlate.defaultStageOrder.indexOf('edges'),
    `Plate should keep corners before edges, got ${gPlate.defaultStageOrder.join(' -> ')}`,
  );
  // Equator should achieve zero stabilizer gaps with concise algorithms (<= 16m max)
  const gEq = buildGuideData(0x300c0000000c03n);
  assert.equal(gEq.stabilizerGapKeys, undefined, 'Equator should have zero stabilizer gaps');
  const eqStages = curateStages(gEq, gEq.defaultStageOrder);
  const eqMaxRaw = Math.max(...eqStages.flatMap((s) => s.algorithms.map((a) => a.rawMoves.length)));
  assert.ok(eqMaxRaw <= 16, `Equator should have concise algorithms (<= 16m), got ${eqMaxRaw}m`);
  // Repeated short triggers and flattened base*base products should never be outscored by longer algs
  const eqEdges = eqStages.find((s) => s.stageKey === 'edges');
  const eqDswap = eqEdges.algorithms.find((a) => a.tag === '2+2 swap');
  assert.ok(eqDswap && eqDswap.rawMoves.length <= 4, `Equator edge 2+2 swap should be <= 4m, got ${eqDswap?.rawMoves.length}m`);
  // 0x20180180C00806 should achieve zero stabilizer gaps with concise algorithms (<= 35m)
  const gMitm = buildGuideData(0x20180180c00806n);
  assert.equal(gMitm.stabilizerGapKeys, undefined, '0x20180180C00806 should have zero stabilizer gaps');
  const mitmStages = curateStages(gMitm, gMitm.defaultStageOrder);
  const mitmMaxRaw = Math.max(
    ...mitmStages.flatMap((s) => s.algorithms.map((a) => a.rawMoves.length)),
  );
  assert.ok(
    mitmMaxRaw <= 35,
    `0x20180180C00806 should have concise rescued algorithms (<= 35m), got max ${mitmMaxRaw}m`,
  );

  // On-demand orientation rescue should find concise depth-3/4 & MITM flips/twists
  const gTriple = buildGuideData(0x10018085a005adn);
  const tStages = curateStages(gTriple, gTriple.defaultStageOrder);
  const tEdgeFlip = tStages.find((s) => s.stageKey === 'edges').algorithms.find((a) => a.tag === 'flip');
  const tCornerTwist = tStages.find((s) => s.stageKey === 'corners').algorithms.find((a) => a.tag === 'twist');
  assert.ok(tEdgeFlip && tEdgeFlip.rawMoves.length <= 18, `Triple Block edge flip should be <= 18m, got ${tEdgeFlip?.rawMoves.length}m`);
  assert.ok(tCornerTwist && tCornerTwist.rawMoves.length <= 24, `Triple Block corner twist should be <= 24m, got ${tCornerTwist?.rawMoves.length}m`);

  const gB42 = buildGuideData(0xb4200c63n);
  const b42Corners = curateStages(gB42, gB42.defaultStageOrder).find((s) => s.stageKey === 'corners');
  const b42Twist = b42Corners.algorithms.find((a) => a.tag === 'twist');
  assert.ok(b42Twist && b42Twist.rawMoves.length <= 12, `0xB4200C63 corner twist should be <= 12m, got ${b42Twist?.rawMoves.length}m`);

  // Shapespace MITM should find non-decomposable short bandaged algs (0x180000F5B20381 132m -> 14m)
  const gSS = buildGuideData(0x180000f5b20381n);
  const ssEdges = curateStages(gSS, gSS.defaultStageOrder).find((s) => s.stageKey === 'edges');
  const ssCyc = ssEdges.algorithms.find((a) => a.tag === '3-cycle');
  assert.ok(ssCyc && ssCyc.rawMoves.length <= 20, `0x180000F5B20381 edge 3-cycle should be <= 20m, got ${ssCyc?.rawMoves.length}m`);

  // Heavily-cancelling conjugate products (e.g. 0x28000000c14) should pre-expand cleanly
  const gCancel = buildGuideData(0x28000000c14n);
  const cancelStages = curateStages(gCancel, gCancel.defaultStageOrder);
  const b211 = cancelStages.find((s) => s.stageKey === 'block:2×1×1:1C1E0M');
  const dswap211 = b211.algorithms.find((a) => a.tag === '2+2 swap');
  assert.ok(dswap211 && dswap211.rawMoves.length <= 13);
  assert.ok(
    !dswap211.exprText.includes('] ['),
    `Heavily-cancelling conjugate product should pre-expand, got ${dswap211.exprText}`,
  );
});

test('buildGuideData silently canonicalizes non-canonical inputs with implied bonds', () => {
  // 0x168080200 has 6 dynamic implied bonds; closing them unlocks 6-fold symmetry
  const rawCube = 0x168080200n;
  const g = buildGuideData(rawCube);
  assert.equal(g.status, 'ready');
  assert.equal(g.cubeHex, '0x1681b0b40');
  assert.equal(g.autSymIds.length, 6);

  // Every synthesized algorithm must remain 100% legal and shape-preserving on the ORIGINAL input mask!
  const stages = curateStages(g, g.defaultStageOrder);
  for (const s of stages) {
    for (const a of s.algorithms) {
      assert.equal(
        applySequence(rawCube, a.rawMoves),
        rawCube,
        `alg ${a.exprText} must preserve original non-canonical input shape`,
      );
    }
  }
});
