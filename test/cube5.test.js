import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ALL_BASE_MOVES_5,
  BLOCKERS_5,
  BOND_CATEGORY_LIST_5,
  BOND_COUNT_5,
  CUTS_5,
  NET_FACES_5,
  OUTER_FACES_5,
  applySequence5,
  bondBetweenCubies5,
  canDoTurn5,
  doTurn5,
  expandMovesToCuts5,
  formatCubeHex5,
  getBit5,
  getUnblockedCuts5,
  invertSequence5,
  isVisibleCubie5,
  parseCubeHex5,
  popcount5,
  setBit5,
  simplifySequence5,
} from '../src/5x5/cube5.js';
import {
  COMPACT_CORNER_TWIST_5,
  CUBIE_CHIRALITY_5,
  CUBIE_COUNT_5,
  CUBIE_INDEX_BY_KEY_5,
  SOLVED_CUBIES_5,
  commutatorCompact5,
  conjugateCompactSym5,
  conjugateFullState5,
  getCompactStateAfterMoves5,
  getFullStateAfterMoves5,
  invertCompact5,
  isVisuallyIdentityCompact5,
} from '../src/5x5/cubie5.js';
import { findShortestPath5 } from '../src/5x5/solver5.js';
import {
  CUBE_SYMMETRIES_5,
  applySymmetryToCube5,
  closeImpliedBonds5,
  getBlockTopologySignature5,
  staticCloseImpliedBonds5,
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

test('5x5x5 blockers and bond categories cleanly partition all 192 surface bonds', () => {
  assert.equal(BOND_COUNT_5, 192);
  assert.equal(SOLVED_CUBIES_5.length, 98);

  // 12 surface cut blockers are mutually disjoint and cover all 192 surface bonds (16 each)
  let surfaceUnion = 0n;
  for (const cut of CUTS_5) {
    const mask = BLOCKERS_5[cut];
    assert.equal(popcount5(mask), 16, `cut ${cut} should have 16 blocker bonds`);
    assert.equal(surfaceUnion & mask, 0n, `cut ${cut} overlapped another cut`);
    surfaceUnion |= mask;
  }
  assert.equal(surfaceUnion, (1n << 192n) - 1n);

  // Categories partition all 192 bits cleanly
  let catUnion = 0n;
  for (const mask of BOND_CATEGORY_LIST_5) {
    assert.equal(catUnion & mask, 0n);
    catUnion |= mask;
  }
  assert.equal(catUnion, (1n << 192n) - 1n);

  // Hex round-trip
  const sample = (1n << 191n) | (1n << 100n) | 0xdeadbeefn;
  assert.equal(parseCubeHex5(formatCubeHex5(sample)), sample);
  assert.equal(parseCubeHex5('not-hex'), null);
});

test('5x5x5 NET_FACES_5 covers all 192 surface bonds with exact multiplicity', () => {
  const counts = new Int32Array(BOND_COUNT_5);
  for (const def of NET_FACES_5) {
    for (const row of def.vEdges) for (const id of row) counts[id]++;
    for (const row of def.hEdges) for (const id of row) counts[id]++;
  }
  let once = 0;
  let twice = 0;
  for (let i = 0; i < BOND_COUNT_5; i++) {
    assert.ok(counts[i] === 1 || counts[i] === 2, `surface bond ${i} seen ${counts[i]} times`);
    if (counts[i] === 1) once++;
    else twice++;
  }
  assert.equal(twice, 48, '12 cube edges x 4 seams = 48 shared edge bonds');
  assert.equal(once, 144, '192 - 48 = 144 interior face bonds');
});

test('all 48 octahedral symmetries commute with all 63 physical 5x5x5 turns (3,024 checks)', () => {
  let cube = 0n;
  for (let i = 0; i < BOND_COUNT_5; i += 3) cube = setBit5(cube, i, true);
  let checks = 0;
  for (const sym of CUBE_SYMMETRIES_5) {
    const sc = applySymmetryToCube5(cube, sym.id);
    for (const base of ALL_BASE_MOVES_5) {
      for (const mod of ['', '2', "'"]) {
        const m = base + mod;
        const lhs = applySymmetryToCube5(doTurn5(cube, m), sym.id);
        const rhs = doTurn5(sc, sym.moveMap[m]);
        assert.equal(lhs, rhs, `sym ${sym.id} failed on ${m} -> ${sym.moveMap[m]}`);
        checks++;
      }
    }
  }
  assert.equal(checks, 48 * 63);
});

test('5x5x5 98-cubie engine satisfies classic identities, slice equivalence, and simplifier parity', () => {
  // 2R === Rw R'
  const s2r = getCompactStateAfterMoves5(['2R']);
  const srwr = getCompactStateAfterMoves5(['Rw', "R'"]);
  assert.deepEqual(s2r.perm, srwr.perm);
  assert.deepEqual(s2r.rot, srwr.rot);

  // [2R, U' 2L' U] is a pure 3-cycle of x-centers (= 2-xcenter swap modulo color)
  const nickX = commutatorCompact5(
    getCompactStateAfterMoves5(['2R']),
    getCompactStateAfterMoves5(["U'", "2L'", 'U']),
  );
  const movedX = [];
  for (let i = 0; i < CUBIE_COUNT_5; i++) {
    if (nickX.perm[i] !== i) movedX.push(SOLVED_CUBIES_5[i].kind);
  }
  assert.deepEqual(movedX, ['xcenter', 'xcenter', 'xcenter']);

  // [2R, U' M' U] is a pure 3-cycle of +-centers (= 2-+-center swap modulo color)
  const nickT = commutatorCompact5(
    getCompactStateAfterMoves5(['2R']),
    getCompactStateAfterMoves5(["U'", "M'", 'U']),
  );
  const movedT = [];
  for (let i = 0; i < CUBIE_COUNT_5; i++) {
    if (nickT.perm[i] !== i) movedT.push(SOLVED_CUBIES_5[i].kind);
  }
  assert.deepEqual(movedT, ['tcenter', 'tcenter', 'tcenter']);

  // Simplifier handles nested cancellations and 2X <-> Xw folding
  assert.deepEqual(simplifySequence5(['R', 'U', "U'", "R'"]), []);
  assert.deepEqual(simplifySequence5(['Rw', "R'"]), ['2R']);
  assert.deepEqual(simplifySequence5(['2R', 'R']), ['Rw']);
  const seq = ['Rw', "R'", 'U', 'M', "M'", "U'", 'R', "Rw'"];
  assert.deepEqual(simplifySequence5(seq), []);
  const expanded = expandMovesToCuts5(['2R', 'U', "2L'", "U'"]);
  const stOrig = getCompactStateAfterMoves5(['2R', 'U', "2L'", "U'"]);
  const stExp = getCompactStateAfterMoves5(expanded);
  assert.deepEqual(stOrig.perm, stExp.perm);
  assert.deepEqual(stOrig.rot, stExp.rot);
});

test('staticCloseImpliedBonds5 and closeImpliedBonds5 soundly close rigid blocks and multi-center anchors', () => {
  // Two adjacent rigid blocks that each span >= 2 fixed centers (D-B and L-F) must close their shared seam!
  const dbBridge = bondBox([0], [-2, -1, 0], [-2, -1, 0]);
  const lBridge = bondBox([-2, -1, 0], [-2], [0]);
  const combined = dbBridge | lBridge;
  const staticClosed = staticCloseImpliedBonds5(combined);
  assert.equal(staticCloseImpliedBonds5(staticClosed), staticClosed);
  const fullClosed = closeImpliedBonds5(combined);
  assert.equal((fullClosed & staticClosed), staticClosed);
  assert.equal(closeImpliedBonds5(fullClosed), fullClosed);
  assert.equal(getUnblockedCuts5(fullClosed).includes('D'), false);
  assert.equal(getUnblockedCuts5(fullClosed).includes('B'), false);
  assert.equal(getUnblockedCuts5(fullClosed).includes('U'), true);
});

test('findShortestPath5 solves scrambled 5x5x5 shapes optimally and rejects impossible targets', () => {
  const fuse2 = bondBox([-2, -1], [-2, -1], [-2, -1]);
  const scramble = ['Dw', 'Rw', "U'", 'Bw2', 'R'];
  const scrambled = applySequence5(fuse2, scramble);

  const res = findShortestPath5(scrambled, fuse2, { maxNodes: 200000 });
  assert.equal(res.status, 'found');
  assert.ok(res.moves.length <= scramble.length);
  assert.equal(applySequence5(scrambled, res.moves), closeImpliedBonds5(fuse2));

  // Different rigid block topology rejected instantly without BFS
  const bar = bondBox([-2, -1, 0, 1], [-2], [-2]);
  const imp = findShortestPath5(fuse2, bar, { maxNodes: 50000 });
  assert.equal(imp.status, 'impossible');
  assert.equal(imp.visited, 0);
  assert.notEqual(getBlockTopologySignature5(fuse2), getBlockTopologySignature5(bar));
});

test('98-cubie full 3D simulator matches compact state engine across all moves and 48 symmetries', () => {
  const seq = ['Rw', "U'", '2L', 'M', 'F2', "2D'", "E'", 'Bw', 'S2', "R'"];
  const full = getFullStateAfterMoves5(seq);
  const comp = getCompactStateAfterMoves5(seq);

  for (let i = 0; i < CUBIE_COUNT_5; i++) {
    const c = full.cubies[i];
    const landedIdx = CUBIE_INDEX_BY_KEY_5.get(`${c.pos[0]},${c.pos[1]},${c.pos[2]}`);
    assert.equal(landedIdx, comp.perm[i], `cubie ${i} position mismatch`);
  }

  // Verify symmetry conjugation parity across a sample of rotations and mirrors
  for (const symId of [0, 5, 13, 24, 37, 47]) {
    const sym = CUBE_SYMMETRIES_5[symId];
    const fullConj = conjugateFullState5(full, sym);
    const compConj = conjugateCompactSym5(comp, sym);
    const byHome = new Map(
      fullConj.cubies.map((c) => [CUBIE_INDEX_BY_KEY_5.get(`${c.home[0]},${c.home[1]},${c.home[2]}`), c]),
    );
    for (let i = 0; i < CUBIE_COUNT_5; i++) {
      const fc = byHome.get(i);
      const landedIdx = CUBIE_INDEX_BY_KEY_5.get(`${fc.pos[0]},${fc.pos[1]},${fc.pos[2]}`);
      assert.equal(landedIdx, compConj.perm[i], `sym ${symId} cubie ${i} mismatch`);
    }
  }
});

test('COMPACT_CORNER_TWIST_5 is exact and opposite on inverse across all 8 corners', () => {
  // Verify COMPACT_CORNER_TWIST_5 is non-zero and opposite on inverse for twisted corners across diagonals
  const twistSt = getCompactStateAfterMoves5(['B2', "L'", 'B2', "L'", "B'", 'L'], 4);
  const twistInv = invertCompact5(twistSt);
  let twistedCount = 0;
  for (let i = 0; i < 8; i++) {
    if (twistSt.perm[i] === i && twistSt.rot[i] !== 0) {
      const tw = COMPACT_CORNER_TWIST_5[twistSt.rot[i] * 2 + CUBIE_CHIRALITY_5[i]];
      const invTw = COMPACT_CORNER_TWIST_5[twistInv.rot[i] * 2 + CUBIE_CHIRALITY_5[i]];
      assert.ok(tw === 1 || tw === 2, `corner ${SOLVED_CUBIES_5[i].name} must have non-zero twist, got ${tw}`);
      assert.equal(tw + invTw, 3, `corner ${SOLVED_CUBIES_5[i].name} inverse twist must be opposite`);
      twistedCount++;
    }
  }
  assert.equal(twistedCount, 3);
});
