import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BOND_COUNT_5,
  applySequence5,
  bondBetweenCubies5,
  doTurn5,
  formatTwizzleAlg5,
  getUnblockedCuts5,
  isVisibleCubie5,
  oppositeTurn5,
  setBit5,
} from '../src/5x5/cube5.js';
import {
  analyzeCompactPieceState5,
  buildGuideData5,
  curateStages5,
  decomposeBandagedPieces5,
  formatStageHeadline5,
} from '../src/5x5/guide5.js';
import { getCompactStateAfterMoves5 } from '../src/5x5/cubie5.js';
import { findShortestPath5 } from '../src/5x5/solver5.js';
import {
  CUBE_SYMMETRIES_5,
  applySymmetryToCube5,
  applySymmetryToSequence5,
  buildPieceNameSymMap5,
  closeImpliedBonds5,
} from '../src/5x5/symmetry5.js';

function bondBox(xs, ys, zs) {
  let cube = 0n;
  const coords = [];
  for (const x of xs) {
    for (const y of ys) {
      for (const z of zs) {
        if (isVisibleCubie5(x, y, z)) coords.push([x, y, z]);
      }
    }
  }
  for (let i = 0; i < coords.length; i++) {
    for (let j = i + 1; j < coords.length; j++) {
      const b = bondBetweenCubies5(coords[i], coords[j]);
      if (b >= 0) cube = setBit5(cube, b, true);
    }
  }
  return cube;
}

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function randomLegalScramble5(cube, steps, rng) {
  let cur = cube;
  const moves = [];
  let prevBase = null;
  for (let i = 0; i < steps; i++) {
    const cuts = getUnblockedCuts5(cur).filter((c) => c !== prevBase);
    if (cuts.length === 0) break;
    const base = cuts[Math.floor(rng() * cuts.length)];
    const mods = ['', "'", '2'];
    const mv = base + mods[Math.floor(rng() * mods.length)];
    cur = doTurn5(cur, mv);
    moves.push(mv);
    prevBase = base;
  }
  return { scrambled: cur, moves };
}

function assertGuide5Invariants(cube, label, { depth = 'fast', requireExactIndex = false } = {}) {
  const closed = closeImpliedBonds5(cube);
  assert.equal(closeImpliedBonds5(closed), closed, `${label}: closeImpliedBonds5 not idempotent`);

  const decomp = decomposeBandagedPieces5(closed);
  const seenNames = new Set();
  for (const p of decomp.pieces) {
    assert.ok(p.name && p.name.length > 0, `${label}: empty piece name`);
    assert.ok(!p.name.includes('..'), `${label}: cryptic range name "${p.name}"`);
    assert.ok(!seenNames.has(p.name), `${label}: duplicate piece name "${p.name}"`);
    seenNames.add(p.name);
  }

  const data = buildGuideData5(closed, { depth });
  assert.ok(['ready', 'locked', 'trivial', 'no_loops'].includes(data.status));
  if (data.status !== 'ready') return { data, stages: [], decomp };

  const stages = curateStages5(data, data.defaultStageOrder);
  assert.ok(stages.length > 0, `${label}: ready guide has 0 stages`);

  for (const st of stages) {
    const meta = data.stageMeta[st.stageKey];
    assert.ok(meta, `${label}: missing stageMeta for ${st.stageKey}`);
    if (st.note) {
      assert.ok(!st.note.includes('Immovable:'), `${label}: legacy "Immovable:" note`);
      assert.ok(!st.note.includes('..'), `${label}: cryptic ".." in note`);
    }

    // Symmetry piece-name bijection check
    for (const symId of (data.autSymIds || []).slice(1, 6)) {
      const sym = CUBE_SYMMETRIES_5[symId];
      const map = buildPieceNameSymMap5(meta.pieceCubieKeysByName, sym);
      assert.equal(
        new Set(Object.values(map)).size,
        Object.keys(meta.pieceCubieKeysByName).length,
        `${label}: sym(${symId}) map not bijective on ${st.stageKey}`,
      );
    }

    // Every curated and extra algorithm is 100% legal and shape-preserving
    const allAlgs = [...st.algorithms, ...(st.extraAlgorithms || [])];
    for (const alg of allAlgs) {
      assert.ok(alg.rawMoves.length > 0, `${label}: empty rawMoves in ${alg.exprText}`);
      assert.equal(
        applySequence5(closed, alg.rawMoves),
        closed,
        `${label}: alg "${alg.exprText}" did not preserve shape`,
      );
      for (const symId of (data.autSymIds || []).slice(1, 3)) {
        const sym = CUBE_SYMMETRIES_5[symId];
        const sm = applySymmetryToSequence5(alg.rawMoves, sym);
        assert.equal(
          applySequence5(closed, sm),
          closed,
          `${label}: sym(${symId}) of "${alg.exprText}" did not preserve shape`,
        );
      }
    }

    assert.equal(st.bsgsMissing, 0, `${label}: stage ${st.stageKey} has bsgsMissing=${st.bsgsMissing}`);
    if (requireExactIndex) {
      assert.equal(
        st.trueGroupIndex,
        1n,
        `${label}: stage ${st.stageKey} has trueGroupIndex=${st.trueGroupIndex}`,
      );
    }
  }

  return { data, stages, decomp };
}

test('Unbandaged 5x5x5 matches exact 75-digit Professor Cube visible group order and index 1', () => {
  const fact = (n) => {
    let r = 1n;
    for (let i = 2n; i <= BigInt(n); i++) r *= i;
    return r;
  };
  const expectedOrder =
    ((fact(8) * 3n ** 7n * fact(12) * 2n ** 11n) / 2n) *
    fact(24) *
    (fact(24) / 24n ** 6n) *
    (fact(24) / 24n ** 6n);

  const { data, stages } = assertGuide5Invariants(0n, 'Unbandaged 5x5x5', {
    depth: 'fast',
    requireExactIndex: true,
  });

  assert.equal(data.visibleGroupOrder, expectedOrder);
  assert.deepEqual(data.defaultStageOrder, ['corners', 'midges', 'wings', 'tcenters', 'xcenters']);
  assert.ok(stages.every((s) => !s.isCoupled));
});

test('Classic & hard manually constructed bandaged 5x5x5 puzzles pass BSGS and Restore Shape', () => {
  const cases = [
    {
      name: '2x2x2 Fuse (DBL)',
      cube: bondBox([-2, -1], [-2, -1], [-2, -1]),
      depth: 'fast',
      requireExactIndex: true,
    },
    {
      name: '3x3x3 Fuse (DBL)',
      cube: bondBox([-2, -1, 0], [-2, -1, 0], [-2, -1, 0]),
      depth: 'fast',
      requireExactIndex: true,
    },
    {
      name: '4x4x4 Giant Fuse (only U, F, R outer cuts free)',
      cube: bondBox([-2, -1, 0, 1], [-2, -1, 0, 1], [-2, -1, 0, 1]),
      depth: 'deep',
      requireExactIndex: true,
    },
    {
      name: 'Fused 3x3 Centers (exact classic 3x3x3 visible order)',
      cube:
        bondBox([-1, 0, 1], [2], [-1, 0, 1]) |
        bondBox([-1, 0, 1], [-2], [-1, 0, 1]) |
        bondBox([-1, 0, 1], [-1, 0, 1], [2]) |
        bondBox([-1, 0, 1], [-1, 0, 1], [-2]) |
        bondBox([2], [-1, 0, 1], [-1, 0, 1]) |
        bondBox([-2], [-1, 0, 1], [-1, 0, 1]),
      depth: 'fast',
      requireExactIndex: true,
      expectedOrder: 43252003274489856000n,
    },
    {
      name: '5x5x5 Ai-style (four tetrahedral 2x2x2 corners)',
      cube:
        bondBox([1, 2], [1, 2], [1, 2]) |
        bondBox([-2, -1], [1, 2], [-2, -1]) |
        bondBox([-2, -1], [-2, -1], [1, 2]) |
        bondBox([1, 2], [-2, -1], [-2, -1]),
      depth: 'deep',
      requireExactIndex: true,
      requireAllUncoupled: true,
    },
    {
      name: '2x2x5 Full Column on BL',
      cube: bondBox([-2, -1], [-2, -1, 0, 1, 2], [-2, -1]),
      depth: 'fast',
      requireExactIndex: true,
    },
    {
      name: '5x5x2 Half-Layer on D',
      cube: bondBox([-2, -1, 0, 1, 2], [-2, -1], [-2, -1, 0, 1, 2]),
      depth: 'fast',
      requireExactIndex: true,
    },
  ];

  const rng = makeRng(20260505);
  for (const tc of cases) {
    const { data, stages } = assertGuide5Invariants(tc.cube, tc.name, {
      depth: tc.depth,
      requireExactIndex: tc.requireExactIndex,
    });
    if (tc.expectedOrder) assert.equal(data.visibleGroupOrder, tc.expectedOrder);
    if (tc.requireAllUncoupled) {
      assert.ok(
        stages.every((s) => !s.isCoupled),
        `${tc.name}: expected all stages uncoupled`,
      );
    }

    const closed = closeImpliedBonds5(tc.cube);
    const { scrambled, moves } = randomLegalScramble5(closed, 4, rng);
    if (moves.length > 0) {
      const res = findShortestPath5(scrambled, closed, { maxNodes: 80000 });
      assert.ok(res.status === 'found' || res.status === 'equal', `${tc.name}: Restore Shape failed`);
      if (res.status === 'found') {
        assert.ok(res.moves.length <= moves.length);
        assert.equal(applySequence5(scrambled, res.moves), closed);
      }
    }
  }
});

test('Locked 5x5x5 cube is handled cleanly', () => {
  const locked = (1n << BigInt(BOND_COUNT_5)) - 1n;
  const data = buildGuideData5(locked, { depth: 'fast' });
  assert.equal(data.status, 'locked');
});

test('Seeded fuzz suite: 16 diverse random bandaged 5x5x5 puzzles satisfy all invariants', () => {
  const rng = makeRng(5551234);
  let readyCount = 0;
  let restoreChecked = 0;

  for (let trial = 0; trial < 16; trial++) {
    let cube = 0n;
    const regime = trial % 4;

    if (regime === 0) {
      // Sparse random bonds (5..14)
      const count = 5 + Math.floor(rng() * 10);
      for (let i = 0; i < count; i++) {
        cube = setBit5(cube, Math.floor(rng() * 192), true);
      }
    } else if (regime === 1) {
      // Random small rectangular blocks (2..4 blocks)
      const nBlocks = 2 + Math.floor(rng() * 3);
      const pairs = [[-2, -1], [-1, 0], [0, 1], [1, 2]];
      const singles = [-2, -1, 0, 1, 2];
      for (let b = 0; b < nBlocks; b++) {
        const dims = [
          rng() < 0.65 ? pairs[Math.floor(rng() * 4)] : [singles[Math.floor(rng() * 5)]],
          rng() < 0.65 ? pairs[Math.floor(rng() * 4)] : [singles[Math.floor(rng() * 5)]],
          rng() < 0.65 ? pairs[Math.floor(rng() * 4)] : [singles[Math.floor(rng() * 5)]],
        ];
        if (
          !dims[0].includes(2) && !dims[0].includes(-2) &&
          !dims[1].includes(2) && !dims[1].includes(-2) &&
          !dims[2].includes(2) && !dims[2].includes(-2)
        ) {
          dims[Math.floor(rng() * 3)] = rng() < 0.5 ? [-2] : [2];
        }
        cube |= bondBox(dims[0], dims[1], dims[2]);
      }
    } else if (regime === 2) {
      // One 2x2x2 or 3x3x3 corner block + 3..8 random bonds
      const big = rng() < 0.5;
      const posRange = big ? [0, 1, 2] : [1, 2];
      const negRange = big ? [-2, -1, 0] : [-2, -1];
      cube = bondBox(
        rng() < 0.5 ? negRange : posRange,
        rng() < 0.5 ? negRange : posRange,
        rng() < 0.5 ? negRange : posRange,
      );
      const extra = 3 + Math.floor(rng() * 6);
      for (let i = 0; i < extra; i++) {
        cube = setBit5(cube, Math.floor(rng() * 192), true);
      }
    } else {
      // Mirror-symmetric random bandaged 5x5x5
      const sym = CUBE_SYMMETRIES_5.find((s) => s.isMirror && s.faceMap.L === 'R');
      const count = 4 + Math.floor(rng() * 6);
      for (let i = 0; i < count; i++) {
        cube = setBit5(cube, Math.floor(rng() * 192), true);
      }
      cube |= applySymmetryToCube5(cube, sym.id);
    }

    const label = `fuzz5#${trial}(regime=${regime})`;
    const { data } = assertGuide5Invariants(cube, label, { depth: 'fast' });
    if (data.status === 'ready') readyCount++;

    const closed = closeImpliedBonds5(cube);
    if (getUnblockedCuts5(closed).length > 0) {
      const { scrambled, moves } = randomLegalScramble5(closed, 3, rng);
      if (moves.length > 0) {
        const res = findShortestPath5(scrambled, closed, { maxNodes: 30000 });
        assert.ok(res.status === 'found' || res.status === 'equal', `${label}: Restore Shape failed`);
        if (res.status === 'found') {
          assert.ok(res.moves.length <= moves.length, `${label}: non-optimal restore path`);
          assert.equal(applySequence5(scrambled, res.moves), closed, `${label}: restore moves failed`);
        }
        restoreChecked++;
      }
    }
  }

  assert.ok(readyCount >= 12, `Expected at least 12 ready fuzzed 5x5x5 puzzles, got ${readyCount}`);
  assert.ok(restoreChecked >= 12, `Expected at least 12 restore checks, got ${restoreChecked}`);
});

test('closeImpliedBonds5 property test: idempotence, soundness, and move equivariance over 150 random shapes', () => {
  const rng = makeRng(5550909);
  let checked = 0;
  for (let i = 0; i < 150; i++) {
    let cube = 0n;
    const count = 14 + Math.floor(rng() * 24);
    for (let k = 0; k < count; k++) {
      cube = setBit5(cube, Math.floor(rng() * BOND_COUNT_5), true);
    }
    const closed = closeImpliedBonds5(cube);
    assert.equal((closed & cube), cube, `shape#${i}: closure must be a superset of input`);
    assert.equal(closeImpliedBonds5(closed), closed, `shape#${i}: closure must be idempotent`);

    const rawCuts = getUnblockedCuts5(cube).sort();
    const closedCuts = getUnblockedCuts5(closed).sort();
    assert.deepEqual(closedCuts, rawCuts, `shape#${i}: closure must not block any legal cut`);

    if (rawCuts.length > 0) {
      checked++;
      const cut = rawCuts[Math.floor(rng() * rawCuts.length)];
      const mv = cut;
      const movedRaw = doTurn5(cube, mv);
      const movedClosed = doTurn5(closed, mv);
      assert.equal(
        closeImpliedBonds5(movedRaw),
        closeImpliedBonds5(movedClosed),
        `shape#${i}: closure must commute with legal turn ${mv}`,
      );
    }
  }
  assert.ok(checked >= 60, `Expected >= 60 non-locked random shapes checked, got ${checked}`);
});

test('Adversarial 5x5x5 regressions: auto-solved stages, monochrome center bars, inverse headlines, and K_orbit', () => {
  const bondCoords = (cube, coords) => {
    let c = cube;
    for (let i = 0; i < coords.length; i++) {
      for (let j = i + 1; j < coords.length; j++) {
        const b = bondBetweenCubies5(coords[i], coords[j]);
        if (b >= 0) c = setBit5(c, b, true);
      }
    }
    return c;
  };

  // 1. Super-Bicube (two 2x2x2 corners + four 3x2x1 bricks): pure surface-bonded 19-digit
  //    shape-shifter with exact auto-solved stages (NOT coupled!), high-diameter corridor, index 1!
  const superBicube =
    bondBox([-2, -1], [-2, -1], [-2, -1]) |
    bondBox([1, 2], [1, 2], [1, 2]) |
    bondBox([-1, 0, 1], [2], [-2, -1]) |
    bondBox([-1, 0, 1], [-2], [1, 2]) |
    bondBox([2], [-1, 0, 1], [-2, -1]) |
    bondBox([-2], [-1, 0, 1], [1, 2]);
  {
    const { data, stages } = assertGuide5Invariants(superBicube, 'Super-Bicube (2x 2x2x2 + 4x 3x2x1)', {
      depth: 'fast',
      requireExactIndex: true,
    });
    assert.ok(data.visibleGroupOrder > 10n ** 18n, 'Super-Bicube must traverse corridor to 19-digit group');
    assert.ok(stages.every((s) => !s.isCoupled), 'Super-Bicube: zero stages should be coupled');
    assert.ok(
      stages.some((s) => s.solvedAutomatically),
      'Super-Bicube: forced stages must be marked solvedAutomatically',
    );
  }

  // 2. Pure monochrome center bar (Ub-U-Uf): in-place rotation is invisible -> no spurious block stage
  const monoBar = bondCoords(0n, [[0, 2, -1], [0, 2, 0], [0, 2, 1]]);
  {
    const { stages } = assertGuide5Invariants(monoBar, 'Pure-Center-Bar 3x1 (Ub-U-Uf)', {
      depth: 'fast',
      requireExactIndex: true,
    });
    assert.ok(
      !stages.some((s) => s.stageKey.startsWith('block:')),
      'Pure monochrome center bar staying on U must not generate a spurious block stage',
    );
  }

  // 3. Two congruent monochrome 2x1x1 bars on U + one on F: cross-face travel IS a movable stage,
  //    corner twists have isSelfInverse === false, and contracted center 2-swaps have exact invHeadline!
  const multiMono = bondCoords(
    bondCoords(
      bondCoords(0n, [[-1, 2, 1], [0, 2, 1]]),
      [[0, 2, -1], [1, 2, -1]],
    ),
    [[0, 1, 2], [1, 1, 2]],
  );
  {
    const { stages } = assertGuide5Invariants(multiMono, 'Two Congruent Mono Bars U + 1 F', {
      depth: 'fast',
      requireExactIndex: true,
    });
    assert.ok(
      stages.some((s) => s.stageKey.startsWith('block:2×1×1:')),
      'Congruent mono bars able to swap between U and F must appear as a movable stage',
    );
    const cornerStage = stages.find((s) => s.stageKey === 'corners');
    const twistAlg = cornerStage?.algorithms.find((a) => a.tag === 'twist');
    if (twistAlg) {
      assert.equal(twistAlg.isSelfInverse, false, 'Corner twist must never be marked self-inverse');
    }
  }

  // 4. Additional hard adversarial configurations: 5x5x5 Domino, Almost-3x3x3 (1 Free Edge),
  //    4-Gen <R, Rw, U, Uw>, and Four 2x2x2 Blocks (Bandaged Half-Cube)
  const extraCases = [
    {
      name: '5x5x5 Domino (U/D outer + 180 sides via 1x2x1 equator bars)',
      cube:
        bondCoords(0n, [[2, 0, 2], [2, 1, 2]]) |
        bondCoords(0n, [[-2, 0, 2], [-2, 1, 2]]) |
        bondCoords(0n, [[2, 0, -2], [2, 1, -2]]) |
        bondCoords(0n, [[-2, 0, -2], [-2, 1, -2]]),
      depth: 'fast',
    },
    {
      name: '5x5x5 4-Gen <R, Rw, U, Uw>',
      cube: bondBox([-2, -1, 0], [-2, -1, 0], [-2, -1, 0, 1, 2]),
      depth: 'fast',
    },
    {
      name: 'Four 2x2x2 Blocks (Bandaged Half-Cube)',
      cube:
        bondBox([-2, -1], [-2, -1], [-2, -1]) |
        bondBox([-2, -1], [-2, -1], [1, 2]) |
        bondBox([1, 2], [-2, -1], [-2, -1]) |
        bondBox([-2, -1], [1, 2], [-2, -1]),
      depth: 'fast',
    },
    {
      name: 'Eight 2x2x2 Corners (Giant 3x3x3, wide-only)',
      cube:
        bondBox([-2, -1], [-2, -1], [-2, -1]) |
        bondBox([-2, -1], [-2, -1], [1, 2]) |
        bondBox([-2, -1], [1, 2], [-2, -1]) |
        bondBox([-2, -1], [1, 2], [1, 2]) |
        bondBox([1, 2], [-2, -1], [-2, -1]) |
        bondBox([1, 2], [-2, -1], [1, 2]) |
        bondBox([1, 2], [1, 2], [-2, -1]) |
        bondBox([1, 2], [1, 2], [1, 2]),
      depth: 'fast',
    },
    {
      name: '8 Symmetric Corner-Wing Pins (deep BSGS span regression)',
      cube:
        bondCoords(0n, [[2, 2, 2], [1, 2, 2]]) |
        bondCoords(0n, [[-2, 2, 2], [-1, 2, 2]]) |
        bondCoords(0n, [[2, -2, -2], [1, -2, -2]]) |
        bondCoords(0n, [[-2, -2, -2], [-1, -2, -2]]) |
        bondCoords(0n, [[2, -2, 2], [2, -2, 1]]) |
        bondCoords(0n, [[-2, -2, 2], [-2, -2, 1]]) |
        bondCoords(0n, [[2, 2, -2], [2, 2, -1]]) |
        bondCoords(0n, [[-2, 2, -2], [-2, 2, -1]]),
      depth: 'deep',
    },
    {
      name: 'Two Disconnected Core Bridges (R/L/Rw/Lw)',
      cube:
        bondBox([0], [0, 1, 2], [0, 1, 2]) |
        bondBox([0], [-2, -1, 0], [-2, -1, 0]),
      depth: 'fast',
    },
  ];
  for (const tc of extraCases) {
    const { data, stages } = assertGuide5Invariants(tc.cube, tc.name, {
      depth: tc.depth,
      requireExactIndex: true,
    });
    assert.ok(stages.every((s) => !s.isCoupled), `${tc.name}: expected zero coupled stages`);
    const revStages = curateStages5(data, [...data.defaultStageOrder].reverse());
    assert.equal(
      revStages.reduce((sum, s) => sum + (s.bsgsMissing || 0), 0),
      0,
      `${tc.name}: reversed order must have 0 bsgsMissing`,
    );
  }

  // 5. Full honest center 3-cycles (e.g. [F' 2D2 F, M2] = Bd -> Fu -> Fl, NOT a contracted 2-swap!)
  {
    const userCube = closeImpliedBonds5(0x100000001000000000000000101a001a100000c400n);
    const decomp = decomposeBandagedPieces5(userCube);
    const seq = ["F'", '2D2', 'F', 'M2', "F'", '2D2', 'F', 'M2'];
    assert.equal(applySequence5(userCube, seq), userCube);
    const pa = analyzeCompactPieceState5(getCompactStateAfterMoves5(seq), decomp);
    assert.equal(pa.byGroup.size, 1);
    const tc = pa.byGroup.get('tcenters');
    assert.ok(tc);
    assert.equal(tc.cycles.length, 1);
    assert.deepEqual(
      tc.cycles[0].map((p) => p.name),
      ['Bd', 'Fu', 'Fl'],
    );

    // Commutator [B 2R' B', U' 2L U] is a 2+2 X-center swap (Bdl <-> Ubr) + (Dfl <-> Dfr):
    // must surface the same-face Dfl <-> Dfr swap instead of hiding it as a fake 2-swap!
    const swap22Seq = ['B', "2R'", "B'", "U'", '2L', 'U', 'B', '2R', "B'", "U'", "2L'", 'U'];
    const pa22 = analyzeCompactPieceState5(
      getCompactStateAfterMoves5(swap22Seq),
      decomposeBandagedPieces5(0n),
    );
    assert.equal(pa22.byGroup.size, 1);
    const xc22 = pa22.byGroup.get('xcenters');
    assert.equal(xc22.cycles.length, 2);
    assert.equal(xc22.affectedCount, 4);
  }

  // 6. 5x5x5 power factoring never emits unfactored `(X ... X') × k` and twizzleUrl5 formats × / : / M-E-S
  {
    assert.equal(formatTwizzleAlg5('[U2 : (R2 F2) × 3]'), '[U2: (R2 F2)3]');
    assert.equal(formatTwizzleAlg5('[D2, M]'), '[D2, 3L]');
    assert.equal(formatTwizzleAlg5("[[D2, M'], 2U]"), "[[D2, 3L'], 2U]");
    assert.equal(formatTwizzleAlg5("[E2 : (S Rw M') × 3]"), "[3D2: (3F Rw 3L')3]");

    // Same-face companion center swap annotation in 5x5x5 headline
    const xcHeadline = formatStageHeadline5(
      {
        kind: 'xcenter',
        cycles: [['Bdl', 'Ubr'], ['Dfl', 'Dfr']],
        sameFaceFlags: [false, true],
        inPlace: [],
        affectedCount: 4,
      },
      { groupKey: 'xcenters', singularLabel: 'unbandaged X-center', pluralLabel: 'unbandaged X-centers' },
    );
    assert.equal(xcHeadline, 'Swap Bdl ↔ Ubr (+ same-face Dfl ↔ Dfr) (unbandaged X-centers)');

    // Colliding 2x1x1 block types on 5x5x5 get distinct role-disambiguated stage labels
    const mixedBlocks5 = bondBox([0, 1], [2], [2]) | bondBox([-1, 0], [2], [-1]);
    const mixedDecomp5 = decomposeBandagedPieces5(mixedBlocks5);
    const blockLabels5 = new Set(mixedDecomp5.pieces.filter((p) => p.kind === 'block').map((p) => p.groupLabel));
    assert.equal(blockLabels5.size, 2, `Expected 2 distinct 2x1x1 labels on 5x5x5, got ${[...blockLabels5]}`);

    const cube = bondBox([-2, -1], [-2, -1], [-2, -1]); // 2x2x2 DBL block on 5x5x5
    const data = buildGuideData5(cube, { depth: 'fast' });
    assert.equal(data.status, 'ready');
    assert.ok(Array.isArray(data.immovableBlockLabels));
    assert.ok(Array.isArray(data.fixedInSolvedLabels));
    const powerRe = /\(([^()[\]]+)\)\s*×\s*\d+/g;
    for (const c of data.candidates) {
      let m;
      while ((m = powerRe.exec(c.exprText)) !== null) {
        const toks = m[1].trim().split(/\s+/);
        if (toks.length >= 3) {
          assert.notEqual(
            toks[0],
            oppositeTurn5(toks[toks.length - 1]),
            `5x5x5 unfactored conjugate inside power: "${c.exprText}"`,
          );
        }
      }
    }
  }

  // 7. 5x5x5 blind-solve regressions on DBL 2x2x2 + UF 3x1x1:
  //    block twist arrows, short early-stage orient/twist/flip algs, clean [S', Dw'], and setup tips
  {
    const cube = 0x8000000080000000000000230000000000230023n;
    const data = buildGuideData5(cube, { depth: 'deep' });
    const stages = curateStages5(data, data.defaultStageOrder);
    const sBlock2 = stages.find((s) => s.stageKey.startsWith('block:2×2×2'));
    const sBlock3 = stages.find((s) => s.stageKey.startsWith('block:3×1×1'));
    const sCorners = stages.find((s) => s.stageKey === 'corners');
    const sMidges = stages.find((s) => s.stageKey === 'midges');
    const sXCenters = stages.find((s) => s.stageKey === 'xcenters');
    assert.ok(sBlock2 && sBlock3 && sCorners && sMidges && sXCenters);

    assert.ok(
      /[↻↺]/.test(sBlock2.algorithms[0].headline) && /[↻↺]/.test(sBlock2.algorithms[0].invHeadline),
      `Expected twist arrow on 2x2x2 block orient headline, got "${sBlock2.algorithms[0].headline}"`,
    );
    assert.notEqual(sBlock2.algorithms[0].headline, sBlock2.algorithms[0].invHeadline);
    assert.ok(
      sBlock3.algorithms[0].rawMoves.length <= 5,
      `Expected short Stage 2 UF orient alg, got ${sBlock3.algorithms[0].rawMoves.length}m`,
    );
    const twistAlg = sCorners.algorithms.find((a) => a.tag === 'twist');
    assert.ok(twistAlg && twistAlg.rawMoves.length <= 24, `Expected <=24m corner twist, got ${twistAlg?.rawMoves.length}m`);
    const flipAlg = sMidges.algorithms.find((a) => a.tag === 'flip');
    assert.ok(flipAlg && flipAlg.rawMoves.length <= 24, `Expected <=24m midge flip, got ${flipAlg?.rawMoves.length}m`);
    assert.ok(
      !sMidges.algorithms.some((a) => a.exprText === "[S', Dw' Bw']"),
      'Redundant commuting Bw\' should be stripped from [S\', Dw\']',
    );
    assert.ok(
      sXCenters.setupMoves.includes('2U') && sXCenters.setupMoves.includes('2F'),
      `Expected 2U and 2F in 5x5 xcenters setupMoves, got: ${sXCenters.setupMoves}`,
    );
    assert.ok(sXCenters.commutatorTip, 'Expected commutatorTip on 5x5 xcenters stage');
  }

  // 8. Round 2 asymmetric 5x5 (3x2x2 DBL-F + 2x1x1 UFR):
  //    [loop, freeTurn] corner 3-cycle, M/E setup moves, annotated setupMoveDetails, and non-pure wing commutatorTip
  {
    const r2Cube = 0x23000000278000000000270023n;
    const r2Data = buildGuideData5(r2Cube, { depth: 'deep' });
    const r2Stages = curateStages5(r2Data, r2Data.defaultStageOrder);
    const sCorners = r2Stages.find((s) => s.stageKey === 'corners');
    const sMidges = r2Stages.find((s) => s.stageKey === 'midges');
    const sWings = r2Stages.find((s) => s.stageKey === 'wings');
    const sTCenters = r2Stages.find((s) => s.stageKey === 'tcenters');
    assert.ok(sCorners && sMidges && sWings && sTCenters);

    assert.ok(
      sCorners.algorithms.some((a) => a.tag === '3-cycle' && a.rawMoves.length <= 10),
      `Expected short [loop, freeTurn] corner 3-cycle on 5x5-R2A, got: ${sCorners.algorithms.map((a) => `${a.rawMoves.length}m ${a.exprText}`).join(', ')}`,
    );
    assert.ok(
      sMidges.setupMoves.includes('M') && sMidges.setupMoves.includes('E'),
      `Expected M and E in 5x5 midges setupMoves, got: ${sMidges.setupMoves}`,
    );
    assert.ok(
      sTCenters.setupMoves.includes('M') && sTCenters.setupMoves.includes('E'),
      `Expected M and E in 5x5 tcenters setupMoves, got: ${sTCenters.setupMoves}`,
    );
    assert.ok(
      sWings.commutatorTip,
      'Expected commutatorTip on 5x5 wings stage with non-pure slice commutator [2U, Rw\' U\' Rw]',
    );
    assert.ok(
      sTCenters.setupMoveDetails.some((d) => d.isMulti && d.effect.length > 0),
      'Expected annotated multi-move setup details on 5x5 tcenters',
    );
  }

  // 9. Round 3 3-fold-symmetric 5x5 (DBL + 3 mono center bars):
  //    Aut-expanded setups cover all X-centers & 2+2 center swap tip surfaced
  {
    const r3Cube = 0x400000004000040000000000000000230000000000230023n;
    const r3Data = buildGuideData5(r3Cube, { depth: 'deep' });
    const r3Stages = curateStages5(r3Data, r3Data.defaultStageOrder);
    const sXCenters = r3Stages.find((s) => s.stageKey === 'xcenters');
    assert.ok(sXCenters);
    assert.ok(
      sXCenters.setupMoveDetails.length >= 2,
      `Expected Aut-expanded setups on 5x5-R3A xcenters, got: ${JSON.stringify(sXCenters.setupMoveDetails)}`,
    );
    assert.ok(
      sXCenters.commutatorTip && sXCenters.commutatorTip.includes('2+2 center swap'),
      `Expected 2+2 center swap tip on 5x5-R3A xcenters, got: ${sXCenters.commutatorTip}`,
    );
  }

  // 10. Tightly bandaged RUF-2 5x5 (0xe5a70000c423400004000000f7ef0000800042a3042f):
  //     1c-ext must preserve the unexpanded boundary so both fast and deep modes succeed with index 1!
  {
    const ruf2 = 0xe5a70000c423400004000000f7ef0000800042a3042fn;
    for (const depth of ['fast', 'deep']) {
      const g = buildGuideData5(ruf2, { depth });
      assert.equal(g.status, 'ready', `RUF-2 5x5 (${depth}) should be ready, got ${g.status}: ${g.reason}`);
      const st = curateStages5(g, g.defaultStageOrder);
      assert.ok(st.length > 0);
      for (const s of st) {
        assert.equal(s.bsgsMissing, 0, `RUF-2 5x5 (${depth}) stage ${s.stageKey} missing BSGS`);
        assert.equal(s.trueGroupIndex, 1n, `RUF-2 5x5 (${depth}) stage ${s.stageKey} index != 1`);
      }
    }
  }

  // 11. Cube3Plus's Corners Rubik V2 (0x1aff00001aff0000000000000000ffff00001affffffffff):
  //     depth-5 unlocking loops must be reached so 2x2x2 corner blocks, midges, wings, and centers
  //     appear as movable stages rather than being misclassified as fixed in solved shape.
  {
    const cube3Plus = 0x1aff00001aff0000000000000000ffff00001affffffffffn;
    for (const depth of ['fast', 'deep']) {
      const g = buildGuideData5(cube3Plus, { depth });
      assert.equal(g.status, 'ready');
      const st = curateStages5(g, g.defaultStageOrder);
      const keys = new Set(st.map((s) => s.stageKey));
      for (const expected of ['block:2×2×2:1C0M3W0F3X0T', 'block:2×2×2:0C1M1W0F2X2T', 'midges', 'tcenters']) {
        assert.ok(keys.has(expected), `Cube3Plus V2 (${depth}) missing stage ${expected}: ${[...keys]}`);
      }
      for (const s of st) {
        assert.equal(s.isCoupled, false, `Cube3Plus V2 (${depth}) stage ${s.stageKey} should not be coupled`);
        assert.equal(s.bsgsMissing, 0, `Cube3Plus V2 (${depth}) stage ${s.stageKey} missing BSGS`);
        assert.equal(s.trueGroupIndex, 1n, `Cube3Plus V2 (${depth}) stage ${s.stageKey} index != 1`);
      }
    }
  }
});
