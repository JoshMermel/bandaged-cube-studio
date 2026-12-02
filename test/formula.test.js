import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BOND_COUNT,
  applySequence,
  expandSlicesToOuterMoves,
  invertSequence,
  setBit,
  simplifySequence,
} from '../src/cube.js';
import { getCompactStateAfterMoves, serializeCompact } from '../src/cubie.js';
import { buildGuideData, curateStages } from '../src/guide.js';
import {
  CUBE_SYMMETRIES,
  applySymmetryToExpr,
  applySymmetryToSequence,
  closeImpliedBonds,
} from '../src/symmetry.js';

import {
  BOND_COUNT_4,
  applySequence4,
  invertSequence4,
  setBit4,
  simplifySequence4,
} from '../src/4x4/cube4.js';
import { getCompactStateAfterMoves4, serializeCompact4 } from '../src/4x4/cubie4.js';
import { buildGuideData4, curateStages4 } from '../src/4x4/guide4.js';
import {
  CUBE_SYMMETRIES_4,
  applySymmetryToExpr4,
  applySymmetryToSequence4,
  closeImpliedBonds4,
} from '../src/4x4/symmetry4.js';

import {
  BOND_COUNT_5,
  applySequence5,
  bondBetweenCubies5,
  invertSequence5,
  isVisibleCubie5,
  setBit5,
  simplifySequence5,
} from '../src/5x5/cube5.js';
import { getCompactStateAfterMoves5, serializeCompact5 } from '../src/5x5/cubie5.js';
import { buildGuideData5, curateStages5 } from '../src/5x5/guide5.js';
import {
  CUBE_SYMMETRIES_5,
  applySymmetryToExpr5,
  applySymmetryToSequence5,
  closeImpliedBonds5,
} from '../src/5x5/symmetry5.js';

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/**
 * Independent recursive-descent parser for displayed algorithm formulas:
 * supports nested `[A, B]` commutators, `[A : B]` conjugates, `(A) × k` powers,
 * and concatenated sequences.
 */
function parseDisplayedFormula(exprText, { invertSeq, movePattern }) {
  const tokenRegex = new RegExp(
    `\\s*([\\[\\],:()×]|${movePattern.source}|\\d+)`,
    'gy',
  );
  const tokens = [];
  let pos = 0;
  while (pos < exprText.length) {
    while (pos < exprText.length && /\s/.test(exprText[pos])) pos++;
    if (pos >= exprText.length) break;
    tokenRegex.lastIndex = pos;
    const m = tokenRegex.exec(exprText);
    if (!m) {
      throw new Error(`Unexpected token at index ${pos} in formula "${exprText}"`);
    }
    tokens.push(m[1]);
    pos = tokenRegex.lastIndex;
  }

  let idx = 0;
  const peek = () => tokens[idx];
  const take = (expected) => {
    const tok = tokens[idx++];
    if (expected !== undefined && tok !== expected) {
      throw new Error(`Expected "${expected}" but got "${tok}" in "${exprText}"`);
    }
    return tok;
  };

  const parseSeq = (stopSet) => {
    const out = [];
    while (idx < tokens.length && !stopSet.has(peek())) {
      const tok = peek();
      if (tok === '[') {
        take('[');
        const left = parseSeq(new Set([',', ':']));
        const sep = take();
        if (sep !== ',' && sep !== ':') {
          throw new Error(`Expected "," or ":" in "${exprText}", got "${sep}"`);
        }
        const right = parseSeq(new Set([']']));
        take(']');
        if (sep === ',') {
          out.push(...left, ...right, ...invertSeq(left), ...invertSeq(right));
        } else {
          out.push(...left, ...right, ...invertSeq(left));
        }
      } else if (tok === '(') {
        take('(');
        const inner = parseSeq(new Set([')']));
        take(')');
        take('×');
        const countTok = take();
        const k = Number(countTok);
        if (!Number.isInteger(k) || k < 1) {
          throw new Error(`Invalid repeat count "${countTok}" in "${exprText}"`);
        }
        for (let r = 0; r < k; r++) out.push(...inner);
      } else {
        out.push(take());
      }
    }
    return out;
  };

  const moves = parseSeq(new Set());
  assert.equal(idx, tokens.length, `Trailing unparsed tokens in "${exprText}"`);
  return moves;
}

const MOVE_3X3_RE = /[UDFBRLMES](?:2|')?/;
const MOVE_4X4_RE = /(?:2[UDFBRL]|[UDFBRL]w?)(?:2|')?/;
const MOVE_5X5_RE = /(?:2[UDFBRL]|[UDFBRL]w?|[MES])(?:2|')?/;

function verifyFormula3x3(exprText, expectedRawMoves, closedCube, label) {
  const parsed = parseDisplayedFormula(exprText, {
    invertSeq: invertSequence,
    movePattern: MOVE_3X3_RE,
  });
  const expParsed = expandSlicesToOuterMoves(parsed);
  const expRaw = expandSlicesToOuterMoves(expectedRawMoves);

  assert.equal(expParsed.netIdentity, true, `${label}: "${exprText}" did not return cube frame to identity`);
  assert.equal(
    applySequence(closedCube, expParsed.moves),
    closedCube,
    `${label}: parsed "${exprText}" is not legal & shape-preserving`,
  );
  assert.deepEqual(
    simplifySequence(expParsed.moves),
    simplifySequence(expRaw.moves),
    `${label}: parsed "${exprText}" does not match rawMoves "${expectedRawMoves.join(' ')}"`,
  );
  assert.equal(
    serializeCompact(getCompactStateAfterMoves(expParsed.moves)),
    serializeCompact(getCompactStateAfterMoves(expRaw.moves)),
    `${label}: cubie state mismatch for "${exprText}"`,
  );
}

function verifyFormula4x4(exprText, expectedRawMoves, closedCube, label) {
  const parsed = parseDisplayedFormula(exprText, {
    invertSeq: invertSequence4,
    movePattern: MOVE_4X4_RE,
  });

  assert.equal(
    applySequence4(closedCube, parsed),
    closedCube,
    `${label}: parsed "${exprText}" is not legal & shape-preserving`,
  );
  assert.equal(
    serializeCompact4(getCompactStateAfterMoves4(parsed)),
    serializeCompact4(getCompactStateAfterMoves4(expectedRawMoves)),
    `${label}: 56-cubie state mismatch for "${exprText}" vs "${expectedRawMoves.join(' ')}"`,
  );
}

test('Randomized 3x3x3 formula-replay: every exprText, invExprText, and symmetry image matches rawMoves', () => {
  const rng = makeRng(3332026);
  const puzzles = [
    0x0n, // unbandaged 3x3x3 (exercises slice folding M/E/S heavily)
    0x10840000000c03n, // round-1 coupled-stage regression cube
    0x8900cc5a0n, // symmetric bandaged cube
  ];
  for (let i = 0; i < 15; i++) {
    let c = 0n;
    const count = 3 + Math.floor(rng() * 10);
    for (let k = 0; k < count; k++) {
      c = setBit(c, Math.floor(rng() * BOND_COUNT), true);
    }
    puzzles.push(c);
  }

  let verifiedCount = 0;
  for (let pi = 0; pi < puzzles.length; pi++) {
    const closed = closeImpliedBonds(puzzles[pi]);
    const data = buildGuideData(closed, { depth: 'fast' });
    if (data.status !== 'ready') continue;

    const stages = curateStages(data, data.defaultStageOrder);
    const seen = new Set();
    const algs = [];
    for (const st of stages) {
      for (const a of [...st.algorithms, ...(st.extraAlgorithms || [])]) {
        if (!seen.has(a.exprText)) {
          seen.add(a.exprText);
          algs.push(a);
        }
      }
    }

    const symIds = (data.autSymIds || []).filter((id) => id !== 0).slice(0, 3);
    for (const alg of algs) {
      const label = `3x3#${pi}`;
      verifyFormula3x3(alg.exprText, alg.rawMoves, closed, `${label} fwd`);
      verifiedCount++;

      if (alg.invExprText) {
        const invRaw = simplifySequence(invertSequence(alg.rawMoves));
        verifyFormula3x3(alg.invExprText, invRaw, closed, `${label} inv`);
        verifiedCount++;
      }

      for (const symId of symIds) {
        const sym = CUBE_SYMMETRIES[symId];
        const symExpr = applySymmetryToExpr(alg.exprText, sym);
        const symRaw = applySymmetryToSequence(alg.rawMoves, sym);
        verifyFormula3x3(symExpr, symRaw, closed, `${label} sym(${symId})`);
        verifiedCount++;
      }
    }
  }

  assert.ok(verifiedCount >= 100, `Expected >= 100 verified 3x3x3 formulas, got ${verifiedCount}`);
});

test('Randomized 4x4x4 formula-replay: every exprText, invExprText, and symmetry image matches rawMoves', () => {
  const rng = makeRng(4442026);
  const puzzles = [
    0x0n, // unbandaged 4x4x4 (exercises 2R/2L/2U/2D/2F/2B + wide moves)
    0x10000004d80400e80c80800000n,
  ];
  for (let i = 0; i < 12; i++) {
    let c = 0n;
    const count = 4 + Math.floor(rng() * 11);
    for (let k = 0; k < count; k++) {
      c = setBit4(c, Math.floor(rng() * BOND_COUNT_4), true);
    }
    puzzles.push(c);
  }

  let verifiedCount = 0;
  for (let pi = 0; pi < puzzles.length; pi++) {
    const closed = closeImpliedBonds4(puzzles[pi]);
    const data = buildGuideData4(closed, { depth: 'fast' });
    if (data.status !== 'ready') continue;

    const stages = curateStages4(data, data.defaultStageOrder);
    const seen = new Set();
    const algs = [];
    for (const st of stages) {
      for (const a of [...st.algorithms, ...(st.extraAlgorithms || [])]) {
        if (!seen.has(a.exprText)) {
          seen.add(a.exprText);
          algs.push(a);
        }
      }
    }

    const symIds = (data.autSymIds || []).filter((id) => id !== 0).slice(0, 3);
    for (const alg of algs) {
      const label = `4x4#${pi}`;
      verifyFormula4x4(alg.exprText, alg.rawMoves, closed, `${label} fwd`);
      verifiedCount++;

      if (alg.invExprText) {
        const invRaw = simplifySequence4(invertSequence4(alg.rawMoves));
        verifyFormula4x4(alg.invExprText, invRaw, closed, `${label} inv`);
        verifiedCount++;
      }

      for (const symId of symIds) {
        const sym = CUBE_SYMMETRIES_4[symId];
        const symExpr = applySymmetryToExpr4(alg.exprText, sym);
        const symRaw = applySymmetryToSequence4(alg.rawMoves, sym);
        verifyFormula4x4(symExpr, symRaw, closed, `${label} sym(${symId})`);
        verifiedCount++;
      }
    }
  }

  assert.ok(verifiedCount >= 100, `Expected >= 100 verified 4x4x4 formulas, got ${verifiedCount}`);
});

function verifyFormula5x5(exprText, expectedRawMoves, closedCube, label) {
  const parsed = parseDisplayedFormula(exprText, {
    invertSeq: invertSequence5,
    movePattern: MOVE_5X5_RE,
  });

  assert.equal(
    applySequence5(closedCube, parsed),
    closedCube,
    `${label}: parsed "${exprText}" is not legal & shape-preserving`,
  );
  assert.equal(
    serializeCompact5(getCompactStateAfterMoves5(parsed)),
    serializeCompact5(getCompactStateAfterMoves5(expectedRawMoves)),
    `${label}: 98-cubie state mismatch for "${exprText}" vs "${expectedRawMoves.join(' ')}"`,
  );
}

test('Randomized 5x5x5 formula-replay: every exprText, invExprText, and symmetry image matches rawMoves', () => {
  const rng = makeRng(5552026);
  const bondBox5 = (xs, ys, zs) => {
    let cube = 0n;
    const coords = [];
    for (const x of xs)
      for (const y of ys)
        for (const z of zs)
          if (isVisibleCubie5(x, y, z)) coords.push([x, y, z]);
    for (let i = 0; i < coords.length; i++)
      for (let j = i + 1; j < coords.length; j++) {
        const b = bondBetweenCubies5(coords[i], coords[j]);
        if (b >= 0) cube = setBit5(cube, b, true);
      }
    return cube;
  };

  const puzzles = [
    0x0n, // unbandaged 5x5x5 (exercises M/E/S, 2R..2B, Rw..Bw)
    bondBox5([-2, -1], [-2, -1], [-2, -1]), // 2x2x2 Fuse
    bondBox5([-2, -1, 0], [-2, -1, 0], [-2, -1, 0]), // 3x3x3 Fuse
  ];
  for (let i = 0; i < 8; i++) {
    let c = 0n;
    const count = 5 + Math.floor(rng() * 12);
    for (let k = 0; k < count; k++) {
      c = setBit5(c, Math.floor(rng() * BOND_COUNT_5), true);
    }
    puzzles.push(c);
  }

  let verifiedCount = 0;
  for (let pi = 0; pi < puzzles.length; pi++) {
    const closed = closeImpliedBonds5(puzzles[pi]);
    const data = buildGuideData5(closed, { depth: 'fast' });
    if (data.status !== 'ready') continue;

    const stages = curateStages5(data, data.defaultStageOrder);
    const seen = new Set();
    const algs = [];
    for (const st of stages) {
      for (const a of [...st.algorithms, ...(st.extraAlgorithms || [])]) {
        if (!seen.has(a.exprText)) {
          seen.add(a.exprText);
          algs.push(a);
        }
      }
    }

    const symIds = (data.autSymIds || []).filter((id) => id !== 0).slice(0, 3);
    for (const alg of algs) {
      const label = `5x5#${pi}`;
      verifyFormula5x5(alg.exprText, alg.rawMoves, closed, `${label} fwd`);
      verifiedCount++;

      if (alg.invExprText) {
        const invRaw = simplifySequence5(invertSequence5(alg.rawMoves));
        verifyFormula5x5(alg.invExprText, invRaw, closed, `${label} inv`);
        verifiedCount++;
      }

      for (const symId of symIds) {
        const sym = CUBE_SYMMETRIES_5[symId];
        const symExpr = applySymmetryToExpr5(alg.exprText, sym);
        const symRaw = applySymmetryToSequence5(alg.rawMoves, sym);
        verifyFormula5x5(symExpr, symRaw, closed, `${label} sym(${symId})`);
        verifiedCount++;
      }
    }
  }

  assert.ok(verifiedCount >= 100, `Expected >= 100 verified 5x5x5 formulas, got ${verifiedCount}`);
});
