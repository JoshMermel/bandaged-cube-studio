// 48-element octahedral symmetry group (O_h), 24-rotation canonicalization,
// and sound static + dynamic implied-bond closure for bandaged 4x4x4 cubes.

import {
  ALL_BONDS_MASK_4,
  BLOCKERS_4,
  BOND_COUNT_4,
  BOND_POSITIONS_4,
  COORDS_4,
  CUTS_4,
  CUT_CYCLES_4,
  FACE_NORMALS_4,
  OUTER_FACES_4,
  applyQuarterTurn4,
  bondAtMidpoint4,
  bondBetweenCubies4,
  doTurn4,
  getBit4,
  getUnblockedCuts4,
  isVisibleCubie4,
  setBit4,
  simplifySequence4,
} from './cube4.js';

const NORMAL_TO_FACE_4 = new Map(
  Object.entries(FACE_NORMALS_4).map(([f, v]) => [v.join(','), f]),
);

function applyMat3(mat, v) {
  return [
    mat[0][0] * v[0] + mat[0][1] * v[1] + mat[0][2] * v[2],
    mat[1][0] * v[0] + mat[1][1] * v[1] + mat[1][2] * v[2],
    mat[2][0] * v[0] + mat[2][1] * v[1] + mat[2][2] * v[2],
  ];
}

function mulMat3(a, b) {
  return [
    [
      a[0][0] * b[0][0] + a[0][1] * b[1][0] + a[0][2] * b[2][0],
      a[0][0] * b[0][1] + a[0][1] * b[1][1] + a[0][2] * b[2][1],
      a[0][0] * b[0][2] + a[0][1] * b[1][2] + a[0][2] * b[2][2],
    ],
    [
      a[1][0] * b[0][0] + a[1][1] * b[1][0] + a[1][2] * b[2][0],
      a[1][0] * b[0][1] + a[1][1] * b[1][1] + a[1][2] * b[2][1],
      a[1][0] * b[0][2] + a[1][1] * b[1][2] + a[1][2] * b[2][2],
    ],
    [
      a[2][0] * b[0][0] + a[2][1] * b[1][0] + a[2][2] * b[2][0],
      a[2][0] * b[0][1] + a[2][1] * b[1][1] + a[2][2] * b[2][1],
      a[2][0] * b[0][2] + a[2][1] * b[1][2] + a[2][2] * b[2][2],
    ],
  ];
}

function transposeMat3(m) {
  return [
    [m[0][0], m[1][0], m[2][0]],
    [m[0][1], m[1][1], m[2][1]],
    [m[0][2], m[1][2], m[2][2]],
  ];
}

function det3(m) {
  return (
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
  );
}

function mat3Key(m) {
  return `${m[0][0]},${m[0][1]},${m[0][2]},${m[1][0]},${m[1][1]},${m[1][2]},${m[2][0]},${m[2][1]},${m[2][2]}`;
}

function buildOctahedralSymmetries4() {
  const perms = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ];
  const signs = [1, -1];
  const syms = [];

  for (const p of perms) {
    for (const s0 of signs) {
      for (const s1 of signs) {
        for (const s2 of signs) {
          const mat = [
            [0, 0, 0],
            [0, 0, 0],
            [0, 0, 0],
          ];
          mat[0][p[0]] = s0;
          mat[1][p[1]] = s1;
          mat[2][p[2]] = s2;

          const isMirror = det3(mat) < 0;
          const isIdentity =
            !isMirror && mat[0][0] === 1 && mat[1][1] === 1 && mat[2][2] === 1;

          const bondMap = new Uint8Array(BOND_COUNT_4);
          for (let i = 0; i < BOND_COUNT_4; i++) {
            const np = applyMat3(mat, BOND_POSITIONS_4[i]);
            bondMap[i] = bondAtMidpoint4(np[0], np[1], np[2]);
          }

          const faceMap = {};
          for (const f of OUTER_FACES_4) {
            const nf = applyMat3(mat, FACE_NORMALS_4[f]);
            faceMap[f] = NORMAL_TO_FACE_4.get(nf.join(','));
          }

          // Exact move conjugation g * m * g^-1 for outer, wide, and inner-slice turns.
          // Reflections reverse turn handedness (' <-> '').
          const moveMap = {};
          const addBase = (srcBase, dstBase) => {
            if (isMirror) {
              moveMap[srcBase] = `${dstBase}'`;
              moveMap[`${srcBase}'`] = dstBase;
              moveMap[`${srcBase}2`] = `${dstBase}2`;
            } else {
              moveMap[srcBase] = dstBase;
              moveMap[`${srcBase}'`] = `${dstBase}'`;
              moveMap[`${srcBase}2`] = `${dstBase}2`;
            }
          };

          for (const f of OUTER_FACES_4) {
            const tf = faceMap[f];
            addBase(f, tf);
            addBase(`${f}w`, `${tf}w`);
            addBase(`2${f}`, `2${tf}`);
          }

          syms.push({
            id: 0,
            mat,
            isMirror,
            isIdentity,
            bondMap,
            faceMap: Object.freeze(faceMap),
            moveMap: Object.freeze(moveMap),
          });
        }
      }
    }
  }

  // Place identity at index 0, proper rotations at 0..23, mirrors at 24..47.
  syms.sort((a, b) => {
    if (a.isIdentity !== b.isIdentity) return a.isIdentity ? -1 : 1;
    if (a.isMirror !== b.isMirror) return a.isMirror ? 1 : -1;
    return 0;
  });
  for (let i = 0; i < syms.length; i++) {
    syms[i].id = i;
    Object.freeze(syms[i]);
  }
  return Object.freeze(syms);
}

export const CUBE_SYMMETRIES_4 = buildOctahedralSymmetries4();
export const PROPER_ROTATIONS_4 = Object.freeze(CUBE_SYMMETRIES_4.slice(0, 24));

const SYM_INDEX_BY_KEY_4 = new Map(
  CUBE_SYMMETRIES_4.map((s) => [mat3Key(s.mat), s.id]),
);

// Group multiplication & inverse tables for the 24 proper rotations (0..23):
//   ROT_MUL_4[a * 24 + b] = index of (mat(b) * mat(a))  [apply a, then apply b]
export const ROT_MUL_4 = new Uint8Array(24 * 24);
export const ROT_INV_4 = new Uint8Array(24);
for (let a = 0; a < 24; a++) {
  ROT_INV_4[a] = SYM_INDEX_BY_KEY_4.get(mat3Key(transposeMat3(PROPER_ROTATIONS_4[a].mat)));
  for (let b = 0; b < 24; b++) {
    ROT_MUL_4[a * 24 + b] = SYM_INDEX_BY_KEY_4.get(
      mat3Key(mulMat3(PROPER_ROTATIONS_4[b].mat, PROPER_ROTATIONS_4[a].mat)),
    );
  }
}

// Ultra-fast 12-bit per-cut lookup tables for all 48 O_h symmetries.
// Because BONDS_4 is grouped into 9 contiguous 12-bit cut blocks (cut k occupies
// bits [12*k .. 12*k+11]) and every octahedral symmetry maps each cut plane as a
// whole onto another cut plane via one of only <= 8 D_4 12-bit permutations,
// we deduplicate the 4096-entry Uint16Array tables (~64 KB total) and perform
// zero-BigInt early-exit MSB-first comparisons in canonicalizeRotation4!
const PERM12_TABLE_BY_KEY = new Map();
const PERM12_TABLES = [];
// For each symmetry s in 0..47 and output cut k in 0..8:
//   SYM_CUT_SRC[s * 9 + k] = input cut index (0..8) mapped to output cut k
//   SYM_CUT_TBL[s * 9 + k] = table index into PERM12_TABLES
const SYM_CUT_SRC_4 = new Uint8Array(48 * 9);
const SYM_CUT_TBL_4 = new Uint8Array(48 * 9);

for (let s = 0; s < 48; s++) {
  const bMap = CUBE_SYMMETRIES_4[s].bondMap;
  // Invert bondMap: invMap[dst] = src
  const invMap = new Uint8Array(BOND_COUNT_4);
  for (let src = 0; src < BOND_COUNT_4; src++) {
    invMap[bMap[src]] = src;
  }
  for (let dstCut = 0; dstCut < 9; dstCut++) {
    const baseDst = dstCut * 12;
    const srcCut = (invMap[baseDst] / 12) | 0;
    const localSrcOfDst = new Uint8Array(12);
    for (let bit = 0; bit < 12; bit++) {
      localSrcOfDst[bit] = invMap[baseDst + bit] - srcCut * 12;
    }
    const key = localSrcOfDst.join(',');
    let tblIdx = PERM12_TABLE_BY_KEY.get(key);
    if (tblIdx === undefined) {
      const tbl = new Uint16Array(4096);
      for (let v = 0; v < 4096; v++) {
        let out = 0;
        for (let bit = 0; bit < 12; bit++) {
          if ((v >>> localSrcOfDst[bit]) & 1) out |= 1 << bit;
        }
        tbl[v] = out;
      }
      tblIdx = PERM12_TABLES.length;
      PERM12_TABLES.push(tbl);
      PERM12_TABLE_BY_KEY.set(key, tblIdx);
    }
    SYM_CUT_SRC_4[s * 9 + dstCut] = srcCut;
    SYM_CUT_TBL_4[s * 9 + dstCut] = tblIdx;
  }
}

// Also map each (rotIdx in 0..23, cutIdx in 0..8) -> destination cutIdx in 0..8
export const ROT_CUT_MAP_4 = new Uint8Array(24 * 9);
for (let r = 0; r < 24; r++) {
  for (let dstCut = 0; dstCut < 9; dstCut++) {
    ROT_CUT_MAP_4[r * 9 + SYM_CUT_SRC_4[r * 9 + dstCut]] = dstCut;
  }
}

const _chunksScratch = new Uint16Array(9);
const _bestChunksScratch = new Uint16Array(9);

function assembleChunks4(c0, c1, c2, c3, c4, c5, c6, c7, c8) {
  const lo = BigInt((c0 | (c1 << 12) | ((c2 & 0x3f) << 24)) >>> 0);
  const mid1 = BigInt((((c2 >>> 6) | (c3 << 6) | (c4 << 18)) & 0x3fffffff) >>> 0);
  const mid2 = BigInt(((c5 | (c6 << 12) | ((c7 & 0x3f) << 24)) >>> 0));
  const hi = BigInt(((c7 >>> 6) | (c8 << 6)) >>> 0);
  return lo | (mid1 << 30n) | (mid2 << 60n) | (hi << 90n);
}

/**
 * Transform a 108-bit 4x4x4 bond bitset by an octahedral symmetry `sym` (or id).
 */
export function applySymmetryToCube4(cube, symOrId) {
  const id = typeof symOrId === 'number' ? symOrId : symOrId.id;
  if (id === 0 || cube === 0n) return cube;

  const lo30 = Number(cube & 0x3fffffffn);
  const mid30 = Number((cube >> 30n) & 0x3fffffffn);
  const hi30 = Number((cube >> 60n) & 0x3fffffffn);
  const top18 = Number((cube >> 90n) & 0x3ffffn);

  _chunksScratch[0] = lo30 & 0xfff;
  _chunksScratch[1] = (lo30 >>> 12) & 0xfff;
  _chunksScratch[2] = ((lo30 >>> 24) & 0x3f) | ((mid30 & 0x3f) << 6);
  _chunksScratch[3] = (mid30 >>> 6) & 0xfff;
  _chunksScratch[4] = (mid30 >>> 18) & 0xfff;
  _chunksScratch[5] = hi30 & 0xfff;
  _chunksScratch[6] = (hi30 >>> 12) & 0xfff;
  _chunksScratch[7] = ((hi30 >>> 24) & 0x3f) | ((top18 & 0x3f) << 6);
  _chunksScratch[8] = (top18 >>> 6) & 0xfff;

  const off = id * 9;
  const o0 = PERM12_TABLES[SYM_CUT_TBL_4[off + 0]][_chunksScratch[SYM_CUT_SRC_4[off + 0]]];
  const o1 = PERM12_TABLES[SYM_CUT_TBL_4[off + 1]][_chunksScratch[SYM_CUT_SRC_4[off + 1]]];
  const o2 = PERM12_TABLES[SYM_CUT_TBL_4[off + 2]][_chunksScratch[SYM_CUT_SRC_4[off + 2]]];
  const o3 = PERM12_TABLES[SYM_CUT_TBL_4[off + 3]][_chunksScratch[SYM_CUT_SRC_4[off + 3]]];
  const o4 = PERM12_TABLES[SYM_CUT_TBL_4[off + 4]][_chunksScratch[SYM_CUT_SRC_4[off + 4]]];
  const o5 = PERM12_TABLES[SYM_CUT_TBL_4[off + 5]][_chunksScratch[SYM_CUT_SRC_4[off + 5]]];
  const o6 = PERM12_TABLES[SYM_CUT_TBL_4[off + 6]][_chunksScratch[SYM_CUT_SRC_4[off + 6]]];
  const o7 = PERM12_TABLES[SYM_CUT_TBL_4[off + 7]][_chunksScratch[SYM_CUT_SRC_4[off + 7]]];
  const o8 = PERM12_TABLES[SYM_CUT_TBL_4[off + 8]][_chunksScratch[SYM_CUT_SRC_4[off + 8]]];

  return assembleChunks4(o0, o1, o2, o3, o4, o5, o6, o7, o8);
}

/**
 * Compute the canonical (lexicographically minimum) 108-bit representation of
 * `cube` across all 24 proper cube rotations, returning `{ cube, rotIdx }` such
 * that `applySymmetryToCube4(inputCube, rotIdx) === cube`.
 *
 * Uses MSB-first 12-bit chunk early-exit over L1-cached D_4 lookup tables
 * (zero intermediate BigInt allocations).
 */
export function canonicalizeRotation4(cube) {
  if (cube === 0n || cube === ALL_BONDS_MASK_4) {
    return { cube, rotIdx: 0 };
  }

  const lo30 = Number(cube & 0x3fffffffn);
  const mid30 = Number((cube >> 30n) & 0x3fffffffn);
  const hi30 = Number((cube >> 60n) & 0x3fffffffn);
  const top18 = Number((cube >> 90n) & 0x3ffffn);

  const c = _chunksScratch;
  c[0] = lo30 & 0xfff;
  c[1] = (lo30 >>> 12) & 0xfff;
  c[2] = ((lo30 >>> 24) & 0x3f) | ((mid30 & 0x3f) << 6);
  c[3] = (mid30 >>> 6) & 0xfff;
  c[4] = (mid30 >>> 18) & 0xfff;
  c[5] = hi30 & 0xfff;
  c[6] = (hi30 >>> 12) & 0xfff;
  c[7] = ((hi30 >>> 24) & 0x3f) | ((top18 & 0x3f) << 6);
  c[8] = (top18 >>> 6) & 0xfff;

  const best = _bestChunksScratch;
  for (let k = 0; k < 9; k++) best[k] = c[k];
  let bestRot = 0;

  for (let r = 1; r < 24; r++) {
    const off = r * 9;
    // MSB-first early exit starting from cut 8 (Fw) down to cut 0 (B)
    let cmp = 0;
    let k = 8;
    for (; k >= 0; k--) {
      const val = PERM12_TABLES[SYM_CUT_TBL_4[off + k]][c[SYM_CUT_SRC_4[off + k]]];
      const bv = best[k];
      if (val !== bv) {
        cmp = val < bv ? -1 : 1;
        if (cmp < 0) {
          best[k] = val;
          for (let j = k - 1; j >= 0; j--) {
            best[j] = PERM12_TABLES[SYM_CUT_TBL_4[off + j]][c[SYM_CUT_SRC_4[off + j]]];
          }
          bestRot = r;
        }
        break;
      }
    }
  }

  if (bestRot === 0) return { cube, rotIdx: 0 };
  return {
    cube: assembleChunks4(
      best[0], best[1], best[2], best[3], best[4], best[5], best[6], best[7], best[8],
    ),
    rotIdx: bestRot,
  };
}

/**
 * Transform a 4x4x4 move sequence by symmetry `sym` and simplify.
 */
export function applySymmetryToSequence4(moves, sym) {
  if (sym.isIdentity) return simplifySequence4(moves);
  const map = sym.moveMap;
  const out = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) {
    out[i] = map[moves[i]];
  }
  return simplifySequence4(out);
}

/**
 * Transform a structured 4x4x4 algorithm expression (`[A, B]`, `[A : B]`, `(A) × k`,
 * outer/wide/inner-slice moves) by an octahedral symmetry `sym`.
 */
export function applySymmetryToExpr4(exprText, sym) {
  if (!exprText || sym.isIdentity) return exprText;
  const map = sym.moveMap;
  return exprText.replace(/(?:2[UDFBRL]|[UDFBRL]w?)(?:2|')?/g, (tok) => map[tok] ?? tok);
}

/**
 * Map every piece name in a stage (via `pieceCubieKeysByName`) to its image
 * piece name under symmetry `sym`.
 */
export function buildPieceNameSymMap4(pieceCubieKeysByName, sym) {
  if (!pieceCubieKeysByName || sym.isIdentity) return null;
  const keyToName = new Map();
  for (const [name, keys] of Object.entries(pieceCubieKeysByName)) {
    for (let i = 0; i < keys.length; i++) keyToName.set(keys[i], name);
  }
  const m = sym.mat;
  const nameMap = {};
  for (const [name, keys] of Object.entries(pieceCubieKeysByName)) {
    if (!keys || keys.length === 0) {
      nameMap[name] = name;
      continue;
    }
    const [x, y, z] = keys[0].split(',').map(Number);
    const nx = m[0][0] * x + m[0][1] * y + m[0][2] * z;
    const ny = m[1][0] * x + m[1][1] * y + m[1][2] * z;
    const nz = m[2][0] * x + m[2][1] * y + m[2][2] * z;
    nameMap[name] = keyToName.get(`${nx},${ny},${nz}`) || name;
  }
  return nameMap;
}

/**
 * Summarize a 4x4x4 puzzle's automorphism group (`autSymIds`) for human display.
 */
export function describeCubeSymmetries4(autSymIds) {
  if (!autSymIds || autSymIds.length <= 1) return null;
  const auts = autSymIds.map((id) => CUBE_SYMMETRIES_4[id]).filter(Boolean);
  if (auts.length <= 1) return null;

  const rotations = auts.filter((s) => !s.isMirror);
  const mirrors = auts.filter((s) => s.isMirror);

  const describeMirrorPlane = (sym) => {
    const fm = sym.faceMap;
    const pairs = [];
    const seen = new Set();
    for (const f of ['L', 'R', 'U', 'D', 'F', 'B']) {
      const tf = fm[f];
      if (tf !== f && !seen.has(f) && !seen.has(tf)) {
        seen.add(f);
        seen.add(tf);
        pairs.push(`${f} ↔ ${tf}`);
      }
    }
    if (pairs.length === 1) return pairs[0];
    if (pairs.length === 2) return pairs.join(', ');
    return 'point-symmetric';
  };

  let summary;
  if (rotations.length === 1 && mirrors.length === 1) {
    const plane = describeMirrorPlane(mirrors[0]);
    summary =
      plane === 'point-symmetric'
        ? 'Point-symmetric — sequences also work mirrored.'
        : `Mirror-symmetric (${plane}) — sequences also work mirrored.`;
  } else if (mirrors.length === 0) {
    summary = `Rotationally symmetric (${rotations.length} orientations) — sequences also work re-oriented.`;
  } else {
    summary = `Symmetric (${rotations.length} orientations & mirrors) — sequences also work re-oriented or mirrored.`;
  }

  return {
    total: auts.length,
    orientations: rotations.length,
    mirrors: mirrors.length,
    summary,
  };
}

/**
 * Returns all symmetries g in O_h (0..47) that preserve `cube` (g(cube) === cube).
 */
export function getShapeAutomorphisms4(cube) {
  const auts = [];
  for (let i = 0; i < 48; i++) {
    if (applySymmetryToCube4(cube, i) === cube) {
      auts.push(CUBE_SYMMETRIES_4[i]);
    }
  }
  return auts;
}

// --- Sound Implied-Bond Closure for 4x4x4 ---

const CUT_SLOT_NEXT_4 = Object.freeze(
  Object.fromEntries(
    CUTS_4.map((cut) => {
      const next = new Uint8Array(BOND_COUNT_4);
      for (let i = 0; i < BOND_COUNT_4; i++) next[i] = i;
      for (const cycle of CUT_CYCLES_4[cut]) {
        const len = cycle.length;
        for (let i = 0; i < len; i++) {
          const dst = cycle[i];
          const src = cycle[(i + 1) % len];
          next[src] = dst;
        }
      }
      return [cut, next];
    }),
  ),
);

const CUT_BLOCKS_SLOT_4 = Object.freeze(
  Object.fromEntries(
    CUTS_4.map((cut) => {
      const flags = new Uint8Array(BOND_COUNT_4);
      const mask = BLOCKERS_4[cut];
      for (let i = 0; i < BOND_COUNT_4; i++) {
        if ((mask & (1n << BigInt(i))) !== 0n) flags[i] = 1;
      }
      return [cut, flags];
    }),
  ),
);

const CUBIE_DIRS_4 = Object.freeze([
  [2, 0, 0],
  [-2, 0, 0],
  [0, 2, 0],
  [0, -2, 0],
  [0, 0, 2],
  [0, 0, -2],
]);

// Map visible cubie (x,y,z) in {-3,-1,+1,+3}^3 to index 0..63 in 4x4x4 grid
function gridIdx4(x, y, z) {
  return (((x + 3) >> 1) << 4) | (((y + 3) >> 1) << 2) | ((z + 3) >> 1);
}

/**
 * Sound, zero-search static implied-bond closure for 4x4x4 (< 0.1 ms):
 * 1. Closes all intra-component adjacent surface cubie bonds (rigid-body transitivity).
 * 2. If all 9 cuts are blocked, closes all 108 bonds.
 * Never removes any legal move sequence.
 */
export function staticCloseImpliedBonds4(cube) {
  let out = cube;
  let prev = -1n;

  while (out !== prev) {
    prev = out;
    if (getUnblockedCuts4(out).length === 0) {
      return ALL_BONDS_MASK_4;
    }

    const compOf = new Int8Array(64).fill(-1);
    let cid = 0;

    for (let xi = 0; xi < 4; xi++) {
      const x = COORDS_4[xi];
      for (let yi = 0; yi < 4; yi++) {
        const y = COORDS_4[yi];
        for (let zi = 0; zi < 4; zi++) {
          const z = COORDS_4[zi];
          if (!isVisibleCubie4(x, y, z)) continue;
          const startIdx = gridIdx4(x, y, z);
          if (compOf[startIdx] !== -1) continue;

          const queue = [[x, y, z]];
          compOf[startIdx] = cid;

          for (let h = 0; h < queue.length; h++) {
            const c = queue[h];
            for (let di = 0; di < CUBIE_DIRS_4.length; di++) {
              const d = CUBIE_DIRS_4[di];
              const nx = c[0] + d[0];
              const ny = c[1] + d[1];
              const nz = c[2] + d[2];
              if (nx < -3 || nx > 3 || ny < -3 || ny > 3 || nz < -3 || nz > 3) continue;
              if (!isVisibleCubie4(nx, ny, nz)) continue;
              const nIdx = gridIdx4(nx, ny, nz);
              if (compOf[nIdx] !== -1) continue;
              const b = bondBetweenCubies4(c, [nx, ny, nz]);
              if (b >= 0 && getBit4(out, b)) {
                compOf[nIdx] = cid;
                queue.push([nx, ny, nz]);
              }
            }
          }

          // Close all adjacent pairs inside the same rigid component
          for (let qi = 0; qi < queue.length; qi++) {
            const c = queue[qi];
            for (let di = 0; di < CUBIE_DIRS_4.length; di++) {
              const d = CUBIE_DIRS_4[di];
              const nx = c[0] + d[0];
              const ny = c[1] + d[1];
              const nz = c[2] + d[2];
              if (nx < -3 || nx > 3 || ny < -3 || ny > 3 || nz < -3 || nz > 3) continue;
              if (!isVisibleCubie4(nx, ny, nz)) continue;
              const nIdx = gridIdx4(nx, ny, nz);
              if (compOf[nIdx] === cid) {
                const b = bondBetweenCubies4(c, [nx, ny, nz]);
                if (b >= 0) out = setBit4(out, b, true);
              }
            }
          }

          cid++;
        }
      }
    }
  }

  return out;
}

/**
 * Canonical sorted multiset signature of all multi-cubie rigid block shapes
 * and compositions (e.g. "2×2×1:1C2W1M,2×1×1:1C1W0M"). Strictly invariant under
 * every legal 4x4x4 move — catches impossible Restore Shape pairs in < 0.1 ms.
 */
export function getBlockTopologySignature4(cube) {
  const compOf = new Int8Array(64).fill(-1);
  const blocks = [];

  for (let xi = 0; xi < 4; xi++) {
    const x = COORDS_4[xi];
    for (let yi = 0; yi < 4; yi++) {
      const y = COORDS_4[yi];
      for (let zi = 0; zi < 4; zi++) {
        const z = COORDS_4[zi];
        if (!isVisibleCubie4(x, y, z)) continue;
        const startIdx = gridIdx4(x, y, z);
        if (compOf[startIdx] !== -1) continue;

        const queue = [[x, y, z]];
        compOf[startIdx] = 1;
        let minX = x, maxX = x, minY = y, maxY = y, minZ = z, maxZ = z;
        let nC = 0, nW = 0, nM = 0;

        for (let h = 0; h < queue.length; h++) {
          const c = queue[h];
          const outer =
            (Math.abs(c[0]) === 3 ? 1 : 0) +
            (Math.abs(c[1]) === 3 ? 1 : 0) +
            (Math.abs(c[2]) === 3 ? 1 : 0);
          if (outer === 3) nC++;
          else if (outer === 2) nW++;
          else nM++;

          if (c[0] < minX) minX = c[0];
          if (c[0] > maxX) maxX = c[0];
          if (c[1] < minY) minY = c[1];
          if (c[1] > maxY) maxY = c[1];
          if (c[2] < minZ) minZ = c[2];
          if (c[2] > maxZ) maxZ = c[2];

          for (let di = 0; di < CUBIE_DIRS_4.length; di++) {
            const d = CUBIE_DIRS_4[di];
            const nx = c[0] + d[0];
            const ny = c[1] + d[1];
            const nz = c[2] + d[2];
            if (nx < -3 || nx > 3 || ny < -3 || ny > 3 || nz < -3 || nz > 3) continue;
            if (!isVisibleCubie4(nx, ny, nz)) continue;
            const nIdx = gridIdx4(nx, ny, nz);
            if (compOf[nIdx] !== -1) continue;
            const b = bondBetweenCubies4(c, [nx, ny, nz]);
            if (b >= 0 && getBit4(cube, b)) {
              compOf[nIdx] = 1;
              queue.push([nx, ny, nz]);
            }
          }
        }

        if (queue.length >= 2) {
          const d0 = ((maxX - minX) >> 1) + 1;
          const d1 = ((maxY - minY) >> 1) + 1;
          const d2 = ((maxZ - minZ) >> 1) + 1;
          const dims = [d0, d1, d2].sort((a, b) => b - a);
          blocks.push(`${queue.length}:${dims[0]}x${dims[1]}x${dims[2]}:${nC}C${nW}W${nM}M`);
        }
      }
    }
  }

  blocks.sort();
  return blocks.join('|');
}

const INV_TURN_MOVES_4 = Object.freeze(
  CUTS_4.map((cut) => Object.freeze([`${cut}'`, `${cut}2`, cut])),
);

/**
 * Returns the list of non-identity proper rotation indices (1..23) that fix
 * `cube`, or `null` if `cube` has trivial proper rotational symmetry.
 */
function getProperRotAuts4(cube) {
  if (cube === 0n || cube === ALL_BONDS_MASK_4) return null;

  const lo30 = Number(cube & 0x3fffffffn);
  const mid30 = Number((cube >> 30n) & 0x3fffffffn);
  const hi30 = Number((cube >> 60n) & 0x3fffffffn);
  const top18 = Number((cube >> 90n) & 0x3ffffn);

  const c = _chunksScratch;
  c[0] = lo30 & 0xfff;
  c[1] = (lo30 >>> 12) & 0xfff;
  c[2] = ((lo30 >>> 24) & 0x3f) | ((mid30 & 0x3f) << 6);
  c[3] = (mid30 >>> 6) & 0xfff;
  c[4] = (mid30 >>> 18) & 0xfff;
  c[5] = hi30 & 0xfff;
  c[6] = (hi30 >>> 12) & 0xfff;
  c[7] = ((hi30 >>> 24) & 0x3f) | ((top18 & 0x3f) << 6);
  c[8] = (top18 >>> 6) & 0xfff;

  let auts = null;
  for (let r = 1; r < 24; r++) {
    const off = r * 9;
    let same = true;
    for (let k = 8; k >= 0; k--) {
      if (PERM12_TABLES[SYM_CUT_TBL_4[off + k]][c[SYM_CUT_SRC_4[off + k]]] !== c[k]) {
        same = false;
        break;
      }
    }
    if (same) {
      if (!auts) auts = [r];
      else auts.push(r);
    }
  }
  return auts;
}

/**
 * Sound, idempotent, move-equivariant static + dynamic implied-bond closure for 4x4x4.
 *
 * Adds every bond between adjacent surface cubies proven never to be cut along
 * any reachable legal move sequence:
 *   Pass 1: Fast deterministic random witness walks (32 walks x 16 steps, < 1 ms)
 *           eliminating non-implied bonds on large lightly-bandaged shapespaces.
 *   Pass 2: Exact rotation-canonicalized shapespace BFS (up to `maxCanonicalShapes`
 *           canonical shapes, equivalent to up to 24x fixed-orientation states)
 *           followed by exact backward bitmask pullback across all 108 slots at once.
 *
 * Because Pass 2 decides all 108 bonds simultaneously on the complete rotation-modulo
 * connected component (or returns `cur` unchanged if `|V / SO(3)| > maxCanonicalShapes`,
 * a component invariant), `closeImpliedBonds4` is guaranteed sound, idempotent
 * (`closure(closure(x)) === closure(x)`), and move-equivariant
 * (`closure(g(x)) === g(closure(x))` for every legal move sequence `g`).
 */
export function closeImpliedBonds4(cube, options = {}) {
  const { maxCanonicalShapes = 4_000 } = options;

  const cur = staticCloseImpliedBonds4(cube);
  if (cur === ALL_BONDS_MASK_4) return cur;

  const initialUnblocked = getUnblockedCuts4(cur);
  if (initialUnblocked.length === 0) return ALL_BONDS_MASK_4;

  let provenNotImplied = 0n;
  for (let i = 0; i < initialUnblocked.length; i++) {
    provenNotImplied |= BLOCKERS_4[initialUnblocked[i]];
  }

  const candidates = [];
  for (let b = 0; b < BOND_COUNT_4; b++) {
    if (!getBit4(cur, b) && !getBit4(provenNotImplied, b)) {
      candidates.push(b);
    }
  }
  if (candidates.length === 0) return cur;

  // Pass 1: Fast deterministic random witness walks (32 walks x 16 steps) tracking
  // all surviving candidate slots simultaneously. Cuts >99% of non-implied bonds on
  // large lightly-bandaged shapespaces in < 1 ms before Pass 2 ever allocates a Map!
  let remainingCount = candidates.length;
  {
    let seed = Number(cur & 0x7fffffffn) ^ Number((cur >> 31n) & 0x7fffffffn) ^ 0x51a7c0de;
    const rng = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    const walkSlots = new Uint8Array(candidates.length);

    for (let w = 0; w < 32 && remainingCount > 0; w++) {
      let state = cur;
      let lastCut = -1;
      for (let bi = 0; bi < candidates.length; bi++) walkSlots[bi] = candidates[bi];

      for (let step = 0; step < 16 && remainingCount > 0; step++) {
        let nLegal = 0;
        let chosen = -1;
        for (let ci = 0; ci < 9; ci++) {
          if (ci === lastCut) continue;
          if ((state & BLOCKERS_4[CUTS_4[ci]]) === 0n) {
            nLegal++;
            if (rng() * nLegal < 1) chosen = ci;
          }
        }
        if (chosen < 0) break;
        lastCut = chosen;
        const cut = CUTS_4[chosen];
        const blocksSlot = CUT_BLOCKS_SLOT_4[cut];

        for (let bi = 0; bi < candidates.length; bi++) {
          const b = candidates[bi];
          if (getBit4(provenNotImplied, b)) continue;
          if (blocksSlot[walkSlots[bi]]) {
            provenNotImplied |= 1n << BigInt(b);
            remainingCount--;
          }
        }
        if (remainingCount === 0) break;

        const turns = 1 + ((rng() * 3) | 0);
        const nextMap = CUT_SLOT_NEXT_4[cut];
        for (let t = 0; t < turns; t++) {
          state = applyQuarterTurn4(state, cut);
          for (let bi = 0; bi < candidates.length; bi++) {
            walkSlots[bi] = nextMap[walkSlots[bi]];
          }
        }
      }
    }
  }

  if (remainingCount === 0) return cur;

  // Compact list of candidates still surviving after Pass 1 for witness early-exit in Pass 2
  const remCands = [];
  for (let i = 0; i < candidates.length; i++) {
    const b = candidates[i];
    if (!getBit4(provenNotImplied, b)) remCands.push(b);
  }
  const nRem = remCands.length;
  const remCut = new Uint8Array(nRem);
  let remAlive = nRem;

  // Pass 2: Explore the full rotation-canonicalized connected component V / SO(3)
  // up to `maxCanonicalShapes`, tracking witness slots on the fly for instant early
  // exit when all surviving candidates are cut. If the component exceeds the cap,
  // return `cur` conservatively (because |V / SO(3)| is invariant across the component,
  // this preserves exact idempotence and move-equivariance).
  const { cube: rootCanon, rotIdx: rootRot } = canonicalizeRotation4(cur);
  const rootBondMap = PROPER_ROTATIONS_4[rootRot].bondMap;
  const initRemSlots = new Uint8Array(nRem);
  for (let i = 0; i < nRem; i++) initRemSlots[i] = rootBondMap[remCands[i]];

  const canonToIdx = new Map([[rootCanon, 0]]);
  const shapes = [rootCanon];
  const nodeRemSlots = [initRemSlots];
  const autsByNode = [getProperRotAuts4(rootCanon)];
  const cuttable = [0n];
  const inEdges = [[]];

  for (let u = 0; u < shapes.length; u++) {
    const state = shapes[u];
    const uSlots = nodeRemSlots[u];
    let localCut = 0n;

    for (let ci = 0; ci < 9; ci++) {
      const cut = CUTS_4[ci];
      if ((state & BLOCKERS_4[cut]) !== 0n) continue;
      localCut |= BLOCKERS_4[cut];

      // Witness check: mark any surviving candidate whose tracked slot crosses this cut
      const blocksSlot = CUT_BLOCKS_SLOT_4[cut];
      for (let bi = 0; bi < nRem; bi++) {
        if (!remCut[bi] && blocksSlot[uSlots[bi]]) {
          remCut[bi] = 1;
          remAlive--;
          if (remAlive === 0) return cur;
        }
      }

      const nextMap = CUT_SLOT_NEXT_4[cut];
      let ns = state;
      let curSlots = uSlots;
      for (let t = 0; t < 3; t++) {
        ns = applyQuarterTurn4(ns, cut);
        const turnSlots = new Uint8Array(nRem);
        for (let bi = 0; bi < nRem; bi++) turnSlots[bi] = nextMap[curSlots[bi]];
        curSlots = turnSlots;

        const { cube: vCanon, rotIdx: stepRot } = canonicalizeRotation4(ns);
        let v = canonToIdx.get(vCanon);
        if (v === undefined) {
          if (shapes.length >= maxCanonicalShapes) {
            return cur;
          }
          v = shapes.length;
          canonToIdx.set(vCanon, v);
          shapes.push(vCanon);
          if (stepRot === 0) {
            nodeRemSlots.push(turnSlots);
          } else {
            const rMap = PROPER_ROTATIONS_4[stepRot].bondMap;
            const rotSlots = new Uint8Array(nRem);
            for (let bi = 0; bi < nRem; bi++) rotSlots[bi] = rMap[turnSlots[bi]];
            nodeRemSlots.push(rotSlots);
          }
          autsByNode.push(getProperRotAuts4(vCanon));
          cuttable.push(0n);
          inEdges.push([]);
        }
        inEdges[v].push((u << 9) | (ci << 5) | (t << 3), ROT_INV_4[stepRot]);
      }
    }

    const au = autsByNode[u];
    if (au && localCut !== 0n) {
      let sym = localCut;
      for (let ai = 0; ai < au.length; ai++) {
        sym |= applySymmetryToCube4(localCut, au[ai]);
      }
      localCut = sym;
    }
    cuttable[u] = localCut;
  }

  // Exact backward bitmask propagation across all 108 bond slots simultaneously.
  const nNodes = shapes.length;
  const inQueue = new Uint8Array(nNodes);
  const queue = [];
  for (let i = 0; i < nNodes; i++) {
    if (cuttable[i] !== 0n) {
      inQueue[i] = 1;
      queue.push(i);
    }
  }

  for (let head = 0; head < queue.length; head++) {
    const v = queue[head];
    inQueue[v] = 0;
    const mv = cuttable[v];
    const edges = inEdges[v];

    for (let ei = 0; ei < edges.length; ei += 2) {
      const packed = edges[ei];
      const invRot = edges[ei + 1];
      const u = packed >>> 9;
      const ci = (packed >>> 5) & 15;
      const t = (packed >>> 3) & 3;

      const unrot = invRot === 0 ? mv : applySymmetryToCube4(mv, invRot);
      const pulled = doTurn4(unrot, INV_TURN_MOVES_4[ci][t]);

      if ((pulled & ~cuttable[u]) !== 0n) {
        let updated = cuttable[u] | pulled;
        const au = autsByNode[u];
        if (au) {
          let sym = updated;
          for (let ai = 0; ai < au.length; ai++) {
            sym |= applySymmetryToCube4(updated, au[ai]);
          }
          updated = sym;
        }
        cuttable[u] = updated;
        if (!inQueue[u]) {
          inQueue[u] = 1;
          queue.push(u);
        }
      }
    }
  }

  const rootInvRot = ROT_INV_4[rootRot];
  const rootCuttable =
    rootInvRot === 0 ? cuttable[0] : applySymmetryToCube4(cuttable[0], rootInvRot);

  return cur | (ALL_BONDS_MASK_4 & ~rootCuttable);
}
