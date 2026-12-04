import test from 'node:test';
import assert from 'node:assert/strict';

import { buildGuideData } from '../src/guide.js';
import { buildGuideData4 } from '../src/4x4/guide4.js';
import { buildGuideData5 } from '../src/5x5/guide5.js';
import { buildFinderCatalog, findTargetAlgorithms } from '../src/alg-finder.js';
import {
  canDoTurn,
  doTurn,
  expandSlicesToOuterMoves,
} from '../src/cube.js';
import { getCompactStateAfterMoves } from '../src/cubie.js';
import { canDoTurn4, doTurn4 } from '../src/4x4/cube4.js';
import { getCompactStateAfterMoves4 } from '../src/4x4/cubie4.js';
import { canDoTurn5, doTurn5 } from '../src/5x5/cube5.js';
import { getCompactStateAfterMoves5 } from '../src/5x5/cubie5.js';

function verifyLegal3(cube, moves) {
  const exp = expandSlicesToOuterMoves(moves, { simplify: false }).moves;
  let cur = cube;
  for (const m of exp) {
    assert.equal(canDoTurn(cur, m), true, `Illegal 3x3 move ${m}`);
    cur = doTurn(cur, m);
  }
  assert.equal(cur, cube, '3x3 sequence must return to starting shape');
  return getCompactStateAfterMoves(exp);
}

function verifyLegal4(cube, moves) {
  let cur = cube;
  for (const m of moves) {
    assert.equal(canDoTurn4(cur, m), true, `Illegal 4x4 move ${m}`);
    cur = doTurn4(cur, m);
  }
  assert.equal(cur, cube, '4x4 sequence must return to starting shape');
  return getCompactStateAfterMoves4(moves);
}

function verifyLegal5(cube, moves) {
  let cur = cube;
  for (const m of moves) {
    assert.equal(canDoTurn5(cur, m), true, `Illegal 5x5 move ${m}`);
    cur = doTurn5(cur, m);
  }
  assert.equal(cur, cube, '5x5 sequence must return to starting shape');
  return getCompactStateAfterMoves5(moves);
}

test('3x3 Alg Finder: 3-cycle, 2-flip, 2-twist, 2+2 PLL parity, and GF(2) 2-swap parity diagnostics', () => {
  const cube = 0n;
  const g3 = buildGuideData(cube, { depth: 'deep' });
  const cat = buildFinderCatalog('3x3', cube, g3);

  assert.equal(cat.status, 'ready');
  assert.deepEqual(cat.supportedOps, ['3-cycle', '2-swap', '2+2-swap', '2-flip', '2-twist']);

  // Pure corner 3-cycle
  const rCyc = findTargetAlgorithms('3x3', cube, g3, {
    op: '3-cycle',
    stageKey: 'corners',
    pieces: ['UFR', 'UBL', 'DFR'],
    preserveStageKeys: ['corners', 'edges'],
  });
  assert.equal(rCyc.status, 'found');
  assert.ok(rCyc.results.length >= 1);
  assert.ok(rCyc.results[0].moveCount <= 12);
  verifyLegal3(cube, rCyc.results[0].rawMoves);

  // Impossible pure corner 2-swap (odd parity coupled to edges)
  const rImp = findTargetAlgorithms('3x3', cube, g3, {
    op: '2-swap',
    stageKey: 'corners',
    pieces: ['UFR', 'UBR'],
    preserveStageKeys: ['corners', 'edges'],
  });
  assert.equal(rImp.status, 'impossible');
  assert.match(rImp.suggestion, /Unbandaged edges/i);

  // Corner 2-swap becomes feasible when edges are unchecked under Preserve
  const rSwap = findTargetAlgorithms('3x3', cube, g3, {
    op: '2-swap',
    stageKey: 'corners',
    pieces: ['UFR', 'UBR'],
    preserveStageKeys: ['corners'],
  });
  assert.equal(rSwap.status, 'found');
  verifyLegal3(cube, rSwap.results[0].rawMoves);

  // Cross-stage 2+2 PLL parity (2 corners + 2 edges)
  const rPll = findTargetAlgorithms('3x3', cube, g3, {
    op: '2+2-swap',
    stageKey: 'corners',
    pieces: ['UFR', 'UBR'],
    stageKey2: 'edges',
    pieces2: ['UF', 'UR'],
    preserveStageKeys: ['corners', 'edges'],
  });
  assert.equal(rPll.status, 'found');
  verifyLegal3(cube, rPll.results[0].rawMoves);

  // Edge 2-flip
  const rFlip = findTargetAlgorithms('3x3', cube, g3, {
    op: '2-flip',
    stageKey: 'edges',
    pieces: ['UF', 'DR'],
    preserveStageKeys: ['corners', 'edges'],
  });
  assert.equal(rFlip.status, 'found');
  verifyLegal3(cube, rFlip.results[0].rawMoves);

  // Corner 2-twist (CW + CCW)
  const rTwist = findTargetAlgorithms('3x3', cube, g3, {
    op: '2-twist',
    stageKey: 'corners',
    pieces: ['UFR', 'DBL'],
    twistDir: 'cw-ccw',
    preserveStageKeys: ['corners', 'edges'],
  });
  assert.equal(rTwist.status, 'found');
  verifyLegal3(cube, rTwist.results[0].rawMoves);
});

test('4x4 bandaged Alg Finder: wing 3-cycle, center 3-cycle, center 2-swap, and synthesized wing 2-swap parity', () => {
  const cube = 0x13800000813013n;
  const g4 = buildGuideData4(cube, { depth: 'deep' });
  const cat = buildFinderCatalog('4x4', cube, g4);
  assert.equal(cat.status, 'ready');
  const allKeys = cat.stages.map((s) => s.stageKey);
  const nonCenterKeys = cat.stages.filter((s) => !s.isCenterLike).map((s) => s.stageKey);

  const wings = cat.stages.find((s) => s.stageKey === 'wings').pieces;
  const centers = cat.stages.find((s) => s.stageKey === 'centers').pieces;

  const rW3 = findTargetAlgorithms('4x4', cube, g4, {
    op: '3-cycle',
    stageKey: 'wings',
    pieces: [wings[0].name, wings[4].name, wings[8].name],
    preserveStageKeys: allKeys,
  });
  assert.equal(rW3.status, 'found');
  verifyLegal4(cube, rW3.results[0].rawMoves);

  const rC3 = findTargetAlgorithms('4x4', cube, g4, {
    op: '3-cycle',
    stageKey: 'centers',
    pieces: [centers[0].name, centers[4].name, centers[8].name],
    preserveStageKeys: allKeys,
  });
  assert.equal(rC3.status, 'found');
  verifyLegal4(cube, rC3.results[0].rawMoves);

  const rC2 = findTargetAlgorithms('4x4', cube, g4, {
    op: '2-swap',
    stageKey: 'centers',
    pieces: [centers[0].name, centers[8].name],
    preserveStageKeys: allKeys,
  });
  assert.equal(rC2.status, 'found');
  verifyLegal4(cube, rC2.results[0].rawMoves);

  // Wing 2-swap parity (4-cycle + 3-cycle synthesizer with centers unchecked)
  const rW2 = findTargetAlgorithms('4x4', cube, g4, {
    op: '2-swap',
    stageKey: 'wings',
    pieces: [wings[0].name, wings[1].name],
    preserveStageKeys: nonCenterKeys,
  });
  assert.equal(rW2.status, 'found');
  verifyLegal4(cube, rW2.results[0].rawMoves);

  // Pure wing 2-swap parity on asymmetric 4x4 (0x80000800000013000000013013: URf <-> URb preserving ALL stages!)
  const asymCube4 = 0x80000800000013000000013013n;
  const gAsym4 = buildGuideData4(asymCube4, { depth: 'deep' });
  const catAsym4 = buildFinderCatalog('4x4', asymCube4, gAsym4);
  const rPureWingParity = findTargetAlgorithms('4x4', asymCube4, gAsym4, {
    op: '2-swap',
    stageKey: 'wings',
    pieces: ['URf', 'URb'],
    preserveStageKeys: catAsym4.stages.map((s) => s.stageKey),
  });
  assert.equal(rPureWingParity.status, 'found');
  assert.equal(rPureWingParity.results[0].sideEffectCount, 0);
  verifyLegal4(asymCube4, rPureWingParity.results[0].rawMoves);
});

test('5x5 bandaged Alg Finder: x-center 3-cycle, wing 3-cycle, and synthesized wing 2-swap parity', () => {
  const cube = 0x8000000080000000000000230000000000230023n;
  const g5 = buildGuideData5(cube, { depth: 'deep' });
  const cat = buildFinderCatalog('5x5', cube, g5);
  assert.equal(cat.status, 'ready');
  const allKeys = cat.stages.map((s) => s.stageKey);
  const nonCenterKeys = cat.stages.filter((s) => !s.isCenterLike).map((s) => s.stageKey);

  const xc = cat.stages.find((s) => s.stageKey === 'xcenters').pieces;
  const wings = cat.stages.find((s) => s.stageKey === 'wings').pieces;

  const rX3 = findTargetAlgorithms('5x5', cube, g5, {
    op: '3-cycle',
    stageKey: 'xcenters',
    pieces: [xc[1].name, xc[7].name, xc[15].name],
    preserveStageKeys: allKeys,
  });
  assert.equal(rX3.status, 'found');
  verifyLegal5(cube, rX3.results[0].rawMoves);

  const rW3 = findTargetAlgorithms('5x5', cube, g5, {
    op: '3-cycle',
    stageKey: 'wings',
    pieces: [wings[0].name, wings[5].name, wings[10].name],
    preserveStageKeys: allKeys,
  });
  assert.equal(rW3.status, 'found');
  verifyLegal5(cube, rW3.results[0].rawMoves);

  const rW2 = findTargetAlgorithms('5x5', cube, g5, {
    op: '2-swap',
    stageKey: 'wings',
    pieces: [wings[0].name, wings[1].name],
    preserveStageKeys: nonCenterKeys,
  });
  assert.equal(rW2.status, 'found');
  verifyLegal5(cube, rW2.results[0].rawMoves);

  // RUF-2 5x5 tight-bandaged Alg Finder completeness across corners, midges, and wings
  const ruf2 = 0xe5a70000c423400004000000f7ef0000800042a3042fn;
  const gRuf2 = buildGuideData5(ruf2, { depth: 'deep' });
  const catRuf2 = buildFinderCatalog('5x5', ruf2, gRuf2);
  const ruf2Wings = catRuf2.stages.find((s) => s.stageKey === 'wings').pieces;

  const ruf2Checks = [
    {
      name: 'corner 2-twist (preserve corners)',
      spec: {
        op: '2-twist',
        stageKey: 'corners',
        pieces: ['UFL', 'UBL'],
        twistDir: 'cw-ccw',
        preserveStageKeys: ['corners'],
      },
    },
    {
      name: 'midge 2-flip (preserve midges)',
      spec: {
        op: '2-flip',
        stageKey: 'midges',
        pieces: ['UF', 'UB'],
        preserveStageKeys: ['midges'],
      },
    },
    {
      name: 'wing 2-swap (preserve wings)',
      spec: {
        op: '2-swap',
        stageKey: 'wings',
        pieces: ['UFl', 'UBl'],
        preserveStageKeys: ['wings'],
      },
    },
  ];
  for (const tc of ruf2Checks) {
    const res = findTargetAlgorithms('5x5', ruf2, gRuf2, tc.spec);
    assert.equal(res.status, 'found', `RUF-2 5x5 ${tc.name} failed: ${res.reason}`);
    assert.ok(res.results.length >= 1, `RUF-2 5x5 ${tc.name} returned 0 results`);
    verifyLegal5(ruf2, res.results[0].rawMoves);
  }

  // Deep mode ({ deep: true }) finds valid results cleanly without regressing
  const rDeep = findTargetAlgorithms(
    '5x5',
    ruf2,
    gRuf2,
    {
      op: '2-twist',
      stageKey: 'corners',
      pieces: ['UFL', 'UBL'],
      twistDir: 'cw-ccw',
      preserveStageKeys: ['corners'],
    },
    { deep: true },
  );
  assert.equal(rDeep.status, 'found');
  assert.ok(rDeep.results.length >= 1);
  verifyLegal5(ruf2, rDeep.results[0].rawMoves);
});
