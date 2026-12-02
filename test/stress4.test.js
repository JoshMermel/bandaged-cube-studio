import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BOND_COUNT_4,
  CUTS_4,
  applySequence4,
  bondBetweenCubies4,
  canDoTurn4,
  doTurn4,
  getUnblockedCuts4,
  invertSequence4,
  isVisibleCubie4,
  parseCubeHex4,
  popcount4,
  setBit4,
  simplifySequence4,
} from '../src/4x4/cube4.js';
import {
  analyzeCompactPieceState4,
  buildGuideData4,
  curateStages4,
  decomposeBandagedPieces4,
  formatStageHeadline4,
} from '../src/4x4/guide4.js';
import {
  createSolvedFullState4,
  getCompactStateAfterMoves4,
  getFullStateAfterMoves4,
} from '../src/4x4/cubie4.js';
import { analyzeShapespace4, findShortestPath4 } from '../src/4x4/solver4.js';
import {
  CUBE_SYMMETRIES_4,
  applySymmetryToCube4,
  applySymmetryToSequence4,
  buildPieceNameSymMap4,
  closeImpliedBonds4,
} from '../src/4x4/symmetry4.js';

function bondBox(xs, ys, zs) {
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

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function randomLegalScramble(cube, steps, rng) {
  let cur = cube;
  const moves = [];
  let prevBase = null;
  for (let i = 0; i < steps; i++) {
    const cuts = getUnblockedCuts4(cur).filter((c) => c !== prevBase);
    if (cuts.length === 0) break;
    const base = cuts[Math.floor(rng() * cuts.length)];
    const mods = ['', "'", '2'];
    const mv = base + mods[Math.floor(rng() * mods.length)];
    cur = doTurn4(cur, mv);
    moves.push(mv);
    prevBase = base;
  }
  return { scrambled: cur, moves };
}

function assertUniqueReadableNames(cube, label) {
  const decomp = decomposeBandagedPieces4(cube);
  const seen = new Set();
  for (const p of decomp.pieces) {
    assert.ok(p.name && p.name.length > 0, `${label}: empty piece name`);
    assert.ok(!p.name.includes('..'), `${label}: cryptic range name "${p.name}"`);
    assert.ok(!seen.has(p.name), `${label}: duplicate piece name "${p.name}"`);
    seen.add(p.name);
  }
  return decomp;
}

const SOLVED_STICKER_BY_POS_4 = new Map(
  createSolvedFullState4().cubies.map((c) => [`${c.pos[0]},${c.pos[1]},${c.pos[2]}`, c.stickers]),
);

function changesVisibleSticker4(moves) {
  const full = getFullStateAfterMoves4(moves, 1);
  for (let i = 0; i < full.cubies.length; i++) {
    const c = full.cubies[i];
    const ref = SOLVED_STICKER_BY_POS_4.get(`${c.pos[0]},${c.pos[1]},${c.pos[2]}`);
    for (const dir of Object.keys(c.stickers)) {
      if (c.stickers[dir] !== ref[dir]) return true;
    }
  }
  return false;
}

function assertGuideInvariants(cube, label, { depth = 'fast', requireExactIndex = false } = {}) {
  const closed = closeImpliedBonds4(cube);
  // Idempotence of implied-bond closure
  assert.equal(closeImpliedBonds4(closed), closed, `${label}: closeImpliedBonds4 not idempotent`);

  const decomp = assertUniqueReadableNames(closed, label);
  const data = buildGuideData4(closed, { depth });
  assert.ok(
    ['ready', 'locked', 'trivial', 'no_loops'].includes(data.status),
    `${label}: unexpected guide status ${data.status}`,
  );
  if (data.status !== 'ready') return { data, stages: [], decomp };

  const stages = curateStages4(data, data.defaultStageOrder);
  assert.ok(stages.length > 0, `${label}: ready guide has 0 stages`);

  // Check every stage note avoids "Immovable:" jargon and has valid metadata
  for (const st of stages) {
    if (st.note) {
      assert.ok(!st.note.includes('Immovable:'), `${label}: legacy "Immovable:" in note "${st.note}"`);
      assert.ok(!st.note.includes('..'), `${label}: cryptic ".." in note "${st.note}"`);
    }
    const meta = data.stageMeta[st.stageKey];
    assert.ok(meta, `${label}: missing stageMeta for ${st.stageKey}`);
    // Verify symmetry piece-name maps stay bijective for every automorphism
    for (const symId of data.autSymIds || []) {
      const sym = CUBE_SYMMETRIES_4[symId];
      if (!sym || sym.isIdentity) continue;
      const map = buildPieceNameSymMap4(meta.pieceCubieKeysByName, sym);
      const vals = new Set(Object.values(map));
      assert.equal(
        vals.size,
        Object.keys(meta.pieceCubieKeysByName).length,
        `${label}: symmetry ${symId} name map is not bijective on ${st.stageKey}`,
      );
    }

    // Verify every curated & extra algorithm is 100% legal, shape-preserving, and visibly non-identity
    const allAlgs = [...st.algorithms, ...(st.extraAlgorithms || [])];
    for (const alg of allAlgs) {
      assert.ok(alg.rawMoves.length > 0, `${label}: empty rawMoves in ${alg.exprText}`);
      assert.ok(
        changesVisibleSticker4(alg.rawMoves),
        `${label}: alg "${alg.exprText}" (${alg.headline}) changes zero visible stickers`,
      );
      const after = applySequence4(closed, alg.rawMoves);
      assert.equal(after, closed, `${label}: alg "${alg.exprText}" did not preserve shape`);
      // Also verify first non-identity automorphism image is legal & shape-preserving
      for (const symId of (data.autSymIds || []).slice(1, 4)) {
        const sym = CUBE_SYMMETRIES_4[symId];
        const symMoves = applySymmetryToSequence4(alg.rawMoves, sym);
        assert.equal(
          applySequence4(closed, symMoves),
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
        `${label}: stage ${st.stageKey} has trueGroupIndex=${st.trueGroupIndex} (expected 1n)`,
      );
    }
  }

  return { data, stages, decomp };
}

test('4x4x4 block naming is unique, readable, and avoids cryptic DBl..Dbl ranges', () => {
  // 1. Ai Cube: four 2x2x2 corner octants -> UFR, UBL, DFL, DBR
  const aiCube =
    bondBox([1, 3], [1, 3], [1, 3]) |
    bondBox([-3, -1], [1, 3], [-3, -1]) |
    bondBox([-3, -1], [-3, -1], [1, 3]) |
    bondBox([1, 3], [-3, -1], [-3, -1]);
  const aiBlocks = decomposeBandagedPieces4(aiCube)
    .pieces.filter((p) => p.kind === 'block')
    .map((p) => p.name)
    .sort();
  assert.deepEqual(aiBlocks, ['DBR', 'DFL', 'UBL', 'UFR']);

  // 2. D-face B-edge 2x2x1 slab (the exact shape that previously rendered as "DBl..Dbl")
  const dbSlab = bondBox([-1, 1], [-3], [-3, -1]);
  const dbBlock = decomposeBandagedPieces4(dbSlab).pieces.find((p) => p.kind === 'block');
  assert.equal(dbBlock.name, 'D-B');

  // 3. Fused centers: 6 distinct "<face> center" blocks
  const fusedCenters =
    bondBox([3], [-1, 1], [-1, 1]) |
    bondBox([-3], [-1, 1], [-1, 1]) |
    bondBox([-1, 1], [3], [-1, 1]) |
    bondBox([-1, 1], [-3], [-1, 1]) |
    bondBox([-1, 1], [-1, 1], [3]) |
    bondBox([-1, 1], [-1, 1], [-3]);
  const centerNames = decomposeBandagedPieces4(fusedCenters)
    .pieces.filter((p) => p.kind === 'block')
    .map((p) => p.name)
    .sort();
  assert.deepEqual(centerNames, [
    'B center',
    'D center',
    'F center',
    'L center',
    'R center',
    'U center',
  ]);

  // 4. Two different blocks sharing the same base face-half name (2x2x1 and 4x2x1 on opposite/same faces)
  //    plus two complementary L-3 pieces inside the same 2x2x1 bounding box -> MUST be unique!
  const l3A =
    setBit4(0n, bondBetweenCubies4([3, 3, 3], [1, 3, 3]), true) |
    setBit4(0n, bondBetweenCubies4([3, 3, 3], [3, 3, 1]), true);
  // Second L-3 on the same U face in the back-right 2x2x1, plus another block sharing U-FR shape
  const mixed =
    l3A |
    bondBox([-1, 1], [-3], [-3, -1]) |
    bondBox([-3, 3], [-3], [1, 3]);
  assertUniqueReadableNames(mixed, 'mixed-colliding');
});

test('Hard manually constructed 4x4x4 bandaging schemes pass guide, Restore Shape, and BSGS', () => {
  const hardCases = [
    {
      name: '2x2x2-embedded (all 8 octants bonded -> pure 2x2x2 on Rw/Uw/Fw)',
      cube:
        bondBox([1, 3], [1, 3], [1, 3]) |
        bondBox([-3, -1], [1, 3], [1, 3]) |
        bondBox([1, 3], [-3, -1], [1, 3]) |
        bondBox([-3, -1], [-3, -1], [1, 3]) |
        bondBox([1, 3], [1, 3], [-3, -1]) |
        bondBox([-3, -1], [1, 3], [-3, -1]) |
        bondBox([1, 3], [-3, -1], [-3, -1]) |
        bondBox([-3, -1], [-3, -1], [-3, -1]),
      depth: 'deep',
      requireExactIndex: true,
    },
    {
      name: '3x3x3 Giant Fuse corner block (only U, F, R outer cuts free)',
      cube: bondBox([-3, -1, 1], [-3, -1, 1], [-3, -1, 1]),
      depth: 'deep',
      requireExactIndex: true,
    },
    {
      name: '2x2x3 Extended Fuse block (asymmetric outer + wide cuts)',
      cube: bondBox([-3, -1], [-3, -1], [-3, -1, 1]),
      depth: 'deep',
      requireExactIndex: true,
    },
    {
      name: '2x2x4 Full Column on BL (Rw/Fw/U/D/R/F free, no Uw)',
      cube: bondBox([-3, -1], [-3, -1, 1, 3], [-3, -1]),
      depth: 'deep',
      requireExactIndex: true,
    },
    {
      name: '4 Slabs (four 2x2x1 slabs on F and B)',
      cube:
        bondBox([-3, -1], [-3, -1], [-3]) |
        bondBox([1, 3], [-3, -1], [-3]) |
        bondBox([-3, -1], [1, 3], [3]) |
        bondBox([1, 3], [1, 3], [3]),
      depth: 'deep',
      requireExactIndex: true,
    },
    {
      name: 'D-B edge-center slab + U-FR corner slab + paired UF wings',
      cube:
        bondBox([-1, 1], [-3], [-3, -1]) |
        bondBox([1, 3], [3], [1, 3]) |
        bondBox([-1, 1], [3], [3]),
      depth: 'fast',
      requireExactIndex: false,
    },
    {
      name: 'Half-layer 4x4x2 block on D (only U, Uw, and outer/wide turns respecting D-half)',
      cube: bondBox([-3, -1, 1, 3], [-3, -1], [-3, -1, 1, 3]),
      depth: 'fast',
      requireExactIndex: true,
    },
    {
      name: 'Shape-shifting dual 2x2x1 staggered bars (forces multi-move loops)',
      cube:
        bondBox([1, 3], [3], [1, 3]) |
        bondBox([-3, -1], [-3], [-3, -1]) |
        bondBox([3], [-1, 1], [-1, 1]) |
        bondBox([-3], [-1, 1], [1, 3]),
      depth: 'fast',
      requireExactIndex: false,
    },
  ];

  const rng = makeRng(20260404);
  for (const tc of hardCases) {
    const { data, stages } = assertGuideInvariants(tc.cube, tc.name, {
      depth: tc.depth,
      requireExactIndex: tc.requireExactIndex,
    });

    // Verify Restore Shape round-trip from a 4-move random scramble
    const closed = closeImpliedBonds4(tc.cube);
    const { scrambled, moves } = randomLegalScramble(closed, 4, rng);
    if (moves.length > 0) {
      const res = findShortestPath4(scrambled, closed, {
        ignoreOrientation: true,
        maxNodes: 40000,
      });
      assert.ok(
        res.status === 'found' || res.status === 'equal',
        `${tc.name}: Restore Shape failed (${res.status}: ${res.reason})`,
      );
      if (res.status === 'found') {
        assert.ok(
          res.moves.length <= moves.length,
          `${tc.name}: Restore Shape returned ${res.moves.length}m > scramble ${moves.length}m`,
        );
        const solvedBack = applySequence4(scrambled, res.moves);
        assert.equal(
          solvedBack,
          applySymmetryToCube4(closed, res.targetRotIdx),
          `${tc.name}: Restore Shape moves did not reach target orientation`,
        );
      }
    }

    // Extra spot-checks on 2x2x2-embedded: 8 uniquely named octants, 0 free corners/wings/centers
    if (tc.name.startsWith('2x2x2-embedded')) {
      assert.equal(stages.length, 1);
      assert.equal(stages[0].totalCount, 8);
      assert.equal(data.visibleGroupOrder, 88179840n);
    }
  }
});

test('closeImpliedBonds4 regression: multi-step implied closures reach fixpoint in one call', () => {
  const cases = [
    {
      raw: 0x10000004d80400e80c80800000n,
      expectedBonds: 38,
      expectedShapes: 150,
    },
    {
      raw: 0x10000040800017010000013113n,
      expectedBonds: 25,
      expectedShapes: 1120,
    },
  ];

  const rng = makeRng(20260410);
  for (const tc of cases) {
    const closed = closeImpliedBonds4(tc.raw);
    assert.equal(popcount4(closed), tc.expectedBonds);
    assert.equal(closeImpliedBonds4(closed), closed, 'closure must be idempotent');

    const rawStats = analyzeShapespace4(tc.raw);
    const closedStats = analyzeShapespace4(closed);
    assert.equal(rawStats.componentSize, tc.expectedShapes);
    assert.equal(closedStats.componentSize, tc.expectedShapes);

    // 40 legal scrambles directly from the raw shape must all restore cleanly
    for (let i = 0; i < 40; i++) {
      const { scrambled, moves } = randomLegalScramble(tc.raw, 6, rng);
      const res = findShortestPath4(scrambled, tc.raw, {
        ignoreOrientation: true,
        maxNodes: 40000,
      });
      assert.ok(
        res.status === 'found' || res.status === 'equal',
        `Expected found/equal for raw scramble #${i}, got ${res.status}: ${res.reason}`,
      );
      if (res.status === 'found') {
        assert.ok(res.moves.length <= moves.length);
        assert.equal(
          closeImpliedBonds4(applySequence4(scrambled, res.moves)),
          applySymmetryToCube4(closed, res.targetRotIdx),
        );
      }
    }
  }
});

test('closeImpliedBonds4 property test: idempotence, soundness, and move equivariance over 250 random shapes', () => {
  const rng = makeRng(555011);
  let checkedMoves = 0;
  let checkedRestore = 0;

  for (let trial = 0; trial < 250; trial++) {
    let raw = 0n;
    // Focus heavily on the 11..18 bond danger zone where partial closures happen
    const count = trial < 180 ? 11 + Math.floor(rng() * 8) : 3 + Math.floor(rng() * 18);
    for (let i = 0; i < count; i++) {
      raw = setBit4(raw, Math.floor(rng() * BOND_COUNT_4), true);
    }

    const closed = closeImpliedBonds4(raw);
    assert.equal(
      closeImpliedBonds4(closed),
      closed,
      `trial #${trial}: closeImpliedBonds4 is not idempotent`,
    );

    const cuts = getUnblockedCuts4(raw);
    if (cuts.length > 0) {
      const mv = cuts[Math.floor(rng() * cuts.length)] + ['', "'", '2'][Math.floor(rng() * 3)];
      assert.equal(
        canDoTurn4(closed, mv),
        true,
        `trial #${trial}: closure blocked legal move ${mv}`,
      );
      const movedRaw = doTurn4(raw, mv);
      const movedClosed = doTurn4(closed, mv);
      assert.equal(
        closeImpliedBonds4(movedRaw),
        movedClosed,
        `trial #${trial}: closeImpliedBonds4 is not equivariant under ${mv}`,
      );
      checkedMoves++;

      if (trial % 5 === 0) {
        const { scrambled, moves } = randomLegalScramble(raw, 4, rng);
        if (moves.length > 0) {
          const res = findShortestPath4(scrambled, raw, {
            ignoreOrientation: true,
            maxNodes: 25000,
          });
          assert.ok(
            res.status === 'found' || res.status === 'equal',
            `trial #${trial}: Restore Shape failed on raw scramble (${res.status}: ${res.reason})`,
          );
          checkedRestore++;
        }
      }
    }
  }

  assert.ok(checkedMoves >= 200, `Expected >= 200 move-equivariance checks, got ${checkedMoves}`);
  assert.ok(checkedRestore >= 35, `Expected >= 35 raw restore checks, got ${checkedRestore}`);
});

test('Seeded fuzz suite: 36 diverse random bandaged 4x4x4 puzzles satisfy all invariants', () => {
  const rng = makeRng(133742);
  let readyCount = 0;
  let restoreChecked = 0;

  for (let trial = 0; trial < 36; trial++) {
    let cube = 0n;
    const regime = trial % 4;

    if (regime === 0) {
      // Sparse random individual bonds (4..10 bonds)
      const count = 4 + Math.floor(rng() * 7);
      for (let i = 0; i < count; i++) {
        cube = setBit4(cube, Math.floor(rng() * BOND_COUNT_4), true);
      }
    } else if (regime === 1) {
      // Random small rectangular blocks (2..4 blocks of size 1x2x1 or 2x2x1)
      const nBlocks = 2 + Math.floor(rng() * 3);
      const axisPairs = [[-3, -1], [-1, 1], [1, 3]];
      const singleVals = [-3, -1, 1, 3];
      for (let b = 0; b < nBlocks; b++) {
        const dims = [
          rng() < 0.6 ? axisPairs[Math.floor(rng() * 3)] : [singleVals[Math.floor(rng() * 4)]],
          rng() < 0.6 ? axisPairs[Math.floor(rng() * 3)] : [singleVals[Math.floor(rng() * 4)]],
          rng() < 0.6 ? axisPairs[Math.floor(rng() * 3)] : [singleVals[Math.floor(rng() * 4)]],
        ];
        // Ensure block lies on the cube surface (at least one axis includes ±3)
        if (
          !dims[0].includes(3) && !dims[0].includes(-3) &&
          !dims[1].includes(3) && !dims[1].includes(-3) &&
          !dims[2].includes(3) && !dims[2].includes(-3)
        ) {
          dims[Math.floor(rng() * 3)] = rng() < 0.5 ? [-3] : [3];
        }
        cube |= bondBox(dims[0], dims[1], dims[2]);
      }
    } else if (regime === 2) {
      // One 2x2x2 corner block + 3..8 random extra bonds
      const sx = rng() < 0.5 ? [-3, -1] : [1, 3];
      const sy = rng() < 0.5 ? [-3, -1] : [1, 3];
      const sz = rng() < 0.5 ? [-3, -1] : [1, 3];
      cube = bondBox(sx, sy, sz);
      const extra = 3 + Math.floor(rng() * 6);
      for (let i = 0; i < extra; i++) {
        cube = setBit4(cube, Math.floor(rng() * BOND_COUNT_4), true);
      }
    } else {
      // Mirror-symmetric random bandaged 4x4x4 (3..6 random bonds + their X-mirror)
      const sym = CUBE_SYMMETRIES_4.find((s) => s.isMirror && s.faceMap.L === 'R');
      const count = 3 + Math.floor(rng() * 4);
      for (let i = 0; i < count; i++) {
        cube = setBit4(cube, Math.floor(rng() * BOND_COUNT_4), true);
      }
      cube |= applySymmetryToCube4(cube, sym.id);
    }

    const label = `fuzz#${trial}(regime=${regime})`;
    const { data } = assertGuideInvariants(cube, label, { depth: 'fast' });
    if (data.status === 'ready') readyCount++;

    const closed = closeImpliedBonds4(cube);
    if (getUnblockedCuts4(closed).length > 0) {
      const { scrambled, moves } = randomLegalScramble(closed, 3, rng);
      if (moves.length > 0) {
        const res = findShortestPath4(scrambled, closed, {
          ignoreOrientation: true,
          maxNodes: 20000,
        });
        assert.ok(
          res.status === 'found' || res.status === 'equal',
          `${label}: Restore Shape failed (${res.status})`,
        );
        if (res.status === 'found') {
          assert.ok(res.moves.length <= moves.length, `${label}: non-optimal restore path`);
          assert.equal(
            applySequence4(scrambled, res.moves),
            applySymmetryToCube4(closed, res.targetRotIdx),
            `${label}: restore moves failed verification`,
          );
        }
        restoreChecked++;
      }
    }
  }

  assert.ok(readyCount >= 18, `Expected at least 18 ready fuzzed puzzles, got ${readyCount}`);
  assert.ok(restoreChecked >= 18, `Expected at least 18 restore checks, got ${restoreChecked}`);
});

test('Adversarial 4x4x4 regressions: pure-center blocks, BSGS spanning, reordered BSGS, and auto-solved stages', () => {
  // 1. Domino 4x4 (0xf09000000000000000000000): must NOT emit visually-identity same-face center-bar swaps
  {
    const { stages } = assertGuideInvariants(0xf09000000000000000000000n, 'Domino-4x4', {
      depth: 'fast',
      requireExactIndex: true,
    });
    assert.ok(
      !stages.some((s) => s.stageKey === 'block:2×1×1:0C0W2M'),
      'Domino 4x4 should not have a stage for invisible same-face center-bar swaps',
    );
  }

  // 2. 0x800294100000800008: BSGS spanning pass retains longer corner-twisting generators (trueGroupIndex === 1n)
  {
    assertGuideInvariants(0x800294100000800008n, 'CornerTwistSpan-4x4', {
      depth: 'fast',
      requireExactIndex: true,
    });
  }

  // 3. 0x80000200909400020: reversed user stage order still achieves bsgsMissing === 0
  {
    const data = buildGuideData4(0x80000200909400020n, { depth: 'fast' });
    assert.equal(data.status, 'ready');
    const revStages = curateStages4(data, data.defaultStageOrder.slice().reverse());
    for (const s of revStages) {
      assert.equal(s.bsgsMissing, 0, `Reversed order stage ${s.stageKey} had bsgsMissing=${s.bsgsMissing}`);
    }
  }

  // 4. 0x9800d0432008000001013002200: final centers stage is auto-solved, not mislabeled as coupled
  {
    const data = buildGuideData4(0x9800d0432008000001013002200n, { depth: 'deep' });
    assert.equal(data.status, 'ready');
    const stages = curateStages4(data, data.defaultStageOrder);
    const centers = stages.find((s) => s.stageKey === 'centers');
    assert.ok(centers, 'Expected centers stage');
    assert.equal(centers.isCoupled, false, 'Auto-solved centers stage should not be labeled coupled');
    assert.equal(centers.solvedAutomatically, true);
    assert.equal(centers.algorithms.length, 0);
    assert.equal(centers.trueGroupIndex, 1n);
  }

  // 5. Inverted 4x4x4 center algorithms (e.g. Nicklas 3-cycle across 2 faces)
  //    expose full 3-cycle `headline` and exact reversed `invHeadline` matching the actual inverse cycle
  {
    const data = buildGuideData4(0n, { depth: 'fast' });
    const stages = curateStages4(data, data.defaultStageOrder);
    const centers = stages.find((s) => s.stageKey === 'centers');
    const nicklas = centers.algorithms.find((a) => a.tag === '3-cycle');
    assert.ok(nicklas, 'Expected center 3-cycle on unbandaged 4x4x4');
    assert.equal(nicklas.groupEffects.centers.cycles[0].length, 3);
    assert.equal(nicklas.isSelfInverse, false, 'Center 3-cycle is not self-inverse');
    assert.notEqual(nicklas.invHeadline, nicklas.headline, '3-cycle invHeadline should reverse direction');
    const invMoves = simplifySequence4(invertSequence4(nicklas.rawMoves));
    const invPa = analyzeCompactPieceState4(
      getCompactStateAfterMoves4(invMoves),
      decomposeBandagedPieces4(0n),
    );
    const invCg = invPa.byGroup.get('centers');
    assert.equal(invCg.cycles[0].length, 3);
    const actualInvGe = {
      kind: invCg.kind,
      cycles: invCg.cycles.map((ch) => ch.map((p) => p.name)),
      inPlace: [],
      affectedCount: invCg.affectedCount,
    };
    const expectedInvHeadline = formatStageHeadline4(actualInvGe, data.stageMeta.centers, false);
    assert.equal(nicklas.invHeadline, expectedInvHeadline);
  }

  // 6. Uppercase 0X prefix parses cleanly
  assert.equal(parseCubeHex4('  0X0000fF  '), 0xffn);

  // 7. 0x66a6606000000000000000000 with wings moved last picks a clean pure 2-wing swap
  //    labeled as parity, and surfaces the shorter 12-cycle shortcut first in extraAlgorithms
  {
    const data = buildGuideData4(0x66a6606000000000000000000n, { depth: 'deep' });
    assert.equal(data.status, 'ready');
    const wingsLast = [...data.defaultStageOrder.filter((k) => k !== 'wings'), 'wings'];
    const stages = curateStages4(data, wingsLast);
    const wings = stages.find((s) => s.stageKey === 'wings');
    assert.ok(wings, 'Expected wings stage');
    assert.equal(wings.bsgsMissing, 0);
    assert.equal(wings.trueGroupIndex, 1n);
    const parityAlg = wings.algorithms.find((a) => a.isParityFix);
    assert.ok(parityAlg, 'Expected explicit parity algorithm');
    assert.equal(parityAlg.tag, 'swap', `Expected pure 2-wing swap, got ${parityAlg.tag}: ${parityAlg.exprText}`);
    assert.ok(parityAlg.parityNote && parityAlg.parityNote.includes('parity'));
    assert.ok(wings.extraAlgorithms[0]?.isParityFix, 'Expected shorter parity shortcut first in extras');
  }
});
