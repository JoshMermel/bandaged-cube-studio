// Full 48-element octahedral symmetry group (O_h) for the 5x5x5 bandaged cube:
//   - Exact commutation with all 63 physical moves (12 cuts + 6 inner slices + M/E/S)
//   - Fast lazy 6-bit chunk table for applySymmetryToCube5
//   - Sound static + dynamic implied-bond closure (closeImpliedBonds5)
//   - Rigid-block topology invariant signature for Restore Shape pruning

import {
  ALL_BASE_MOVES_5,
  BLOCKERS_5,
  BOND_COUNT_5,
  BOND_POSITIONS_5,
  COORDS_5,
  CUTS_5,
  FACE_NORMALS_5,
  OUTER_FACES_5,
  applyQuarterTurn5,
  bondBetweenCubies5,
  doTurn5,
  getBit5,
  getUnblockedCuts5,
  isVisibleCubie5,
  setBit5,
} from './cube5.js';

function applyMat3(m, v) {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

function det3(m) {
  return (
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
  );
}

function matKey(m) {
  return `${m[0][0]},${m[0][1]},${m[0][2]},${m[1][0]},${m[1][1]},${m[1][2]},${m[2][0]},${m[2][1]},${m[2][2]}`;
}

function generateOctahedralMatrices() {
  const perms = [
    [0, 1, 2], [0, 2, 1],
    [1, 0, 2], [1, 2, 0],
    [2, 0, 1], [2, 1, 0],
  ];
  const rots = [];
  const mirs = [];
  for (const p of perms) {
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const m = [
            [0, 0, 0],
            [0, 0, 0],
            [0, 0, 0],
          ];
          m[0][p[0]] = sx;
          m[1][p[1]] = sy;
          m[2][p[2]] = sz;
          if (det3(m) === 1) rots.push(m);
          else mirs.push(m);
        }
      }
    }
  }
  // Put identity strictly at index 0
  rots.sort((a, b) => {
    const aId = a[0][0] === 1 && a[1][1] === 1 && a[2][2] === 1 ? 0 : 1;
    const bId = b[0][0] === 1 && b[1][1] === 1 && b[2][2] === 1 ? 0 : 1;
    return aId - bId || matKey(a).localeCompare(matKey(b));
  });
  mirs.sort((a, b) => matKey(a).localeCompare(matKey(b)));
  return [...rots, ...mirs];
}

const BOND_INDEX_BY_KEY_5 = new Map();
for (let i = 0; i < BOND_COUNT_5; i++) {
  const p = BOND_POSITIONS_5[i];
  BOND_INDEX_BY_KEY_5.set(`${p[0]},${p[1]},${p[2]}`, i);
}

const FACE_BY_NORMAL_5 = new Map(
  OUTER_FACES_5.map((f) => {
    const n = FACE_NORMALS_5[f];
    return [`${n[0]},${n[1]},${n[2]}`, f];
  }),
);

// Middle slice M follows L, E follows D, S follows F
const SLICE_NORMAL_FACE_5 = Object.freeze({ M: 'L', E: 'D', S: 'F' });
const FACE_TO_SLICE_5 = Object.freeze({
  L: { slice: 'M', flip: false },
  R: { slice: 'M', flip: true },
  D: { slice: 'E', flip: false },
  U: { slice: 'E', flip: true },
  F: { slice: 'S', flip: false },
  B: { slice: 'S', flip: true },
});

function buildSymmetries5() {
  const mats = generateOctahedralMatrices();
  const syms = mats.map((mat, id) => {
    const isMirror = det3(mat) === -1;
    const isIdentity = id === 0;

    const faceMap = {};
    for (const f of OUTER_FACES_5) {
      const nv = applyMat3(mat, FACE_NORMALS_5[f]);
      faceMap[f] = FACE_BY_NORMAL_5.get(`${nv[0]},${nv[1]},${nv[2]}`);
    }

    const bondMap = new Uint8Array(BOND_COUNT_5);
    for (let i = 0; i < BOND_COUNT_5; i++) {
      const np = applyMat3(mat, BOND_POSITIONS_5[i]);
      const dst = BOND_INDEX_BY_KEY_5.get(`${np[0]},${np[1]},${np[2]}`);
      if (dst === undefined) {
        throw new Error(`Missing 5x5x5 symmetry bond destination for sym ${id} bond ${i}`);
      }
      bondMap[i] = dst;
    }

    const moveMap = {};
    for (const base of ALL_BASE_MOVES_5) {
      let targetBase;
      let flipDir = isMirror;

      if (base === 'M' || base === 'E' || base === 'S') {
        const mappedFace = faceMap[SLICE_NORMAL_FACE_5[base]];
        const info = FACE_TO_SLICE_5[mappedFace];
        targetBase = info.slice;
        if (info.flip) flipDir = !flipDir;
      } else if (base.length === 1) {
        targetBase = faceMap[base];
      } else if (base[1] === 'w') {
        targetBase = `${faceMap[base[0]]}w`;
      } else {
        targetBase = `2${faceMap[base[1]]}`;
      }

      moveMap[base] = flipDir ? `${targetBase}'` : targetBase;
      moveMap[`${base}'`] = flipDir ? targetBase : `${targetBase}'`;
      moveMap[`${base}2`] = `${targetBase}2`;
    }

    return Object.freeze({
      id,
      mat,
      isMirror,
      isIdentity,
      faceMap: Object.freeze(faceMap),
      bondMap,
      moveMap: Object.freeze(moveMap),
    });
  });

  return Object.freeze(syms);
}

export const CUBE_SYMMETRIES_5 = buildSymmetries5();
export const PROPER_ROTATIONS_5 = Object.freeze(CUBE_SYMMETRIES_5.slice(0, 24));

// Rotation multiplication & inverse tables (0..23)
const ROT_INDEX_BY_MAT_5 = new Map(PROPER_ROTATIONS_5.map((r, i) => [matKey(r.mat), i]));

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

export const ROT_MUL_5 = new Uint8Array(24 * 24);
export const ROT_INV_5 = new Uint8Array(24);
for (let a = 0; a < 24; a++) {
  for (let b = 0; b < 24; b++) {
    const prod = ROT_INDEX_BY_MAT_5.get(matKey(mulMat3(PROPER_ROTATIONS_5[a].mat, PROPER_ROTATIONS_5[b].mat)));
    ROT_MUL_5[a * 24 + b] = prod;
    if (prod === 0) ROT_INV_5[a] = b;
  }
}

// Fast lazy 6-bit chunk lookup table per symmetry (32 chunks x 64 entries = 2,048 BigInts)
const SYM_CHUNK_TABLES_5 = new Array(48).fill(null);

function getSymChunkTable5(symId) {
  let tbl = SYM_CHUNK_TABLES_5[symId];
  if (tbl) return tbl;
  const bondMap = CUBE_SYMMETRIES_5[symId].bondMap;
  tbl = new Array(32);
  for (let c = 0; c < 32; c++) {
    const baseBit = c * 6;
    const chunk = new Array(64);
    chunk[0] = 0n;
    const bitOut = new Array(6);
    for (let k = 0; k < 6; k++) {
      bitOut[k] = 1n << BigInt(bondMap[baseBit + k]);
    }
    for (let v = 1; v < 64; v++) {
      const lsb = v & -v;
      const bitIdx = Math.clz32(lsb) ^ 31;
      chunk[v] = chunk[v ^ lsb] | bitOut[bitIdx];
    }
    tbl[c] = chunk;
  }
  SYM_CHUNK_TABLES_5[symId] = tbl;
  return tbl;
}

export function applySymmetryToCube5(cube, symOrId) {
  const id = typeof symOrId === 'number' ? symOrId : symOrId.id;
  if (id === 0 || cube === 0n) return cube;
  const tbl = getSymChunkTable5(id);
  let out = 0n;
  let rem = cube;
  for (let c = 0; rem > 0n; c++) {
    const v = Number(rem & 63n);
    if (v !== 0) out |= tbl[c][v];
    rem >>= 6n;
  }
  return out;
}

export function applySymmetryToSequence5(moves, sym) {
  if (sym.isIdentity) return moves.slice();
  const map = sym.moveMap;
  const out = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) {
    out[i] = map[moves[i]] ?? moves[i];
  }
  return out;
}

export function applySymmetryToExpr5(exprText, sym) {
  if (!exprText || sym.isIdentity) return exprText;
  const map = sym.moveMap;
  return exprText.replace(/(?:2[UDFBRL]|[UDFBRL]w?|[MES])(2|')?/g, (tok) => map[tok] ?? tok);
}

export function getShapeAutomorphisms5(cube) {
  const auts = [];
  for (let i = 0; i < 48; i++) {
    if (applySymmetryToCube5(cube, i) === cube) {
      auts.push(CUBE_SYMMETRIES_5[i]);
    }
  }
  return auts;
}

export function buildPieceNameSymMap5(pieceCubieKeysByName, sym) {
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

export function describeCubeSymmetries5(autSymIds) {
  if (!autSymIds || autSymIds.length <= 1) return null;
  const auts = autSymIds.map((id) => CUBE_SYMMETRIES_5[id]).filter(Boolean);
  if (auts.length <= 1) return null;
  const rotations = auts.filter((s) => !s.isMirror);
  const mirrors = auts.filter((s) => s.isMirror);

  if (rotations.length === 1 && mirrors.length === 1) {
    const fm = mirrors[0].faceMap;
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
    const plane = pairs.length <= 2 ? pairs.join(', ') : 'point-symmetric';
    return {
      total: auts.length,
      orientations: 1,
      mirrors: 1,
      summary:
        plane === 'point-symmetric'
          ? 'Point-symmetric — sequences also work mirrored.'
          : `Mirror-symmetric (${plane}) — sequences also work mirrored.`,
    };
  }
  if (mirrors.length === 0) {
    return {
      total: auts.length,
      orientations: rotations.length,
      mirrors: 0,
      summary: `Rotationally symmetric (${rotations.length} orientations) — sequences also work re-oriented.`,
    };
  }
  return {
    total: auts.length,
    orientations: rotations.length,
    mirrors: mirrors.length,
    summary: `Symmetric (${rotations.length} orientations & mirrors) — sequences also work re-oriented or mirrored.`,
  };
}

// --- Static & Dynamic Sound Implied-Bond Closure for 5x5x5 ---

// Surface cubies (0..97) + Core node (index 98)
const SURFACE_CUBIES_5 = [];
const SURFACE_IDX_5 = new Map();
const FIXED_CENTER_INDICES_5 = [];

for (const x of COORDS_5) {
  for (const y of COORDS_5) {
    for (const z of COORDS_5) {
      if (!isVisibleCubie5(x, y, z)) continue;
      const idx = SURFACE_CUBIES_5.length;
      SURFACE_CUBIES_5.push([x, y, z]);
      SURFACE_IDX_5.set(`${x},${y},${z}`, idx);
      if (Math.abs(x) + Math.abs(y) + Math.abs(z) === 2) {
        FIXED_CENTER_INDICES_5.push(idx);
      }
    }
  }
}
const CORE_NODE_5 = SURFACE_CUBIES_5.length; // 98

const BOND_ENDPOINTS_5 = new Array(BOND_COUNT_5);
for (let i = 0; i < BOND_COUNT_5; i++) {
  const [dx, dy, dz] = BOND_POSITIONS_5[i];
  let a, b;
  if ((dx & 1) !== 0) {
    a = [(dx - 1) >> 1, dy >> 1, dz >> 1];
    b = [(dx + 1) >> 1, dy >> 1, dz >> 1];
  } else if ((dy & 1) !== 0) {
    a = [dx >> 1, (dy - 1) >> 1, dz >> 1];
    b = [dx >> 1, (dy + 1) >> 1, dz >> 1];
  } else {
    a = [dx >> 1, dy >> 1, (dz - 1) >> 1];
    b = [dx >> 1, dy >> 1, (dz + 1) >> 1];
  }
  BOND_ENDPOINTS_5[i] = [
    SURFACE_IDX_5.get(`${a[0]},${a[1]},${a[2]}`),
    SURFACE_IDX_5.get(`${b[0]},${b[1]},${b[2]}`),
  ];
}

const _ufParent5 = new Int16Array(CORE_NODE_5 + 1);
const _ufFCenterCount5 = new Uint8Array(CORE_NODE_5 + 1);

function ufFind5(x) {
  let r = x;
  while (_ufParent5[r] !== r) r = _ufParent5[r];
  while (_ufParent5[x] !== r) {
    const next = _ufParent5[x];
    _ufParent5[x] = r;
    x = next;
  }
  return r;
}

/**
 * Static implied-bond closure on the 99-node graph (98 visible cubies + core):
 *   1. If two adjacent cubies belong to the same connected component, their seam
 *      is statically implied.
 *   2. If a connected component spans >= 2 fixed face centers, it is permanently
 *      anchored to the core (since fixed centers cannot move relative to the core).
 */
export function staticCloseImpliedBonds5(cube) {
  if (cube === 0n) return 0n;
  for (let i = 0; i <= CORE_NODE_5; i++) {
    _ufParent5[i] = i;
    _ufFCenterCount5[i] = 0;
  }
  for (let i = 0; i < FIXED_CENTER_INDICES_5.length; i++) {
    _ufFCenterCount5[FIXED_CENTER_INDICES_5[i]] = 1;
  }

  let rem = cube;
  for (let b = 0; rem > 0n; b++) {
    if ((rem & 1n) !== 0n) {
      const [u, v] = BOND_ENDPOINTS_5[b];
      const ru = ufFind5(u);
      const rv = ufFind5(v);
      if (ru !== rv) {
        _ufParent5[rv] = ru;
        _ufFCenterCount5[ru] += _ufFCenterCount5[rv];
      }
    }
    rem >>= 1n;
  }

  // Anchor any component spanning >= 2 fixed centers to CORE_NODE_5
  const coreRoot = ufFind5(CORE_NODE_5);
  for (let i = 0; i < FIXED_CENTER_INDICES_5.length; i++) {
    const r = ufFind5(FIXED_CENTER_INDICES_5[i]);
    if (r !== coreRoot && _ufFCenterCount5[r] >= 2) {
      _ufParent5[r] = coreRoot;
    }
  }

  let out = cube;
  for (let b = 0; b < BOND_COUNT_5; b++) {
    if (getBit5(out, b)) continue;
    const [u, v] = BOND_ENDPOINTS_5[b];
    if (ufFind5(u) === ufFind5(v)) {
      out = setBit5(out, b, true);
    }
  }
  return out;
}

// Per-cut bond-slot destination maps (for dynamic implied-bond closure over all 12 cuts)
const CUT_SLOT_NEXT_5 = Object.freeze(
  Object.fromEntries(
    CUTS_5.map((cut) => {
      const next = new Uint8Array(BOND_COUNT_5);
      for (let i = 0; i < BOND_COUNT_5; i++) next[i] = i;
      const axis = FACE_NORMALS_5[cut[0]];
      const minD = cut.length === 1 ? 4 : 2;
      const maxD = 4;
      for (let i = 0; i < BOND_COUNT_5; i++) {
        const p = BOND_POSITIONS_5[i];
        const d = p[0] * axis[0] + p[1] * axis[1] + p[2] * axis[2];
        if (d < minD || d > maxD) continue;
        // Rotate CW 90 around axis
        const cr = [
          axis[1] * p[2] - axis[2] * p[1],
          axis[2] * p[0] - axis[0] * p[2],
          axis[0] * p[1] - axis[1] * p[0],
        ];
        const np = [
          axis[0] * d - cr[0],
          axis[1] * d - cr[1],
          axis[2] * d - cr[2],
        ];
        next[i] = BOND_INDEX_BY_KEY_5.get(`${np[0]},${np[1]},${np[2]}`);
      }
      return [cut, next];
    }),
  ),
);

const CUT_BLOCKER_SET_5 = Object.freeze(
  Object.fromEntries(
    CUTS_5.map((cut) => {
      const mask = BLOCKERS_5[cut];
      const arr = new Uint8Array(BOND_COUNT_5);
      for (let i = 0; i < BOND_COUNT_5; i++) {
        if (((mask >> BigInt(i)) & 1n) !== 0n) arr[i] = 1;
      }
      return [cut, arr];
    }),
  ),
);

/**
 * Sound implied-bond closure for 5x5x5:
 *   1. Static graph closure (rigid connected components + >=2 fixed-center core anchoring)
 *   2. Pass 1a: Bounded BFS (1,000 shapes) over the 12 physical cuts.
 *   3. Pass 2: Small-component slot-level BFS tracking `(shape << 8n) | BigInt(slot)`
 *      with immediate-break pruning and undirected connected-component memoization.
 */
export function closeImpliedBonds5(cube, { maxExplore = 1000 } = {}) {
  let cur = staticCloseImpliedBonds5(cube);
  if (cur === 0n) return 0n;

  for (let round = 0; round < 3; round++) {
    const baseCur = cur;
    const unblocked0 = getUnblockedCuts5(baseCur);
    if (unblocked0.length === 0) return (1n << BigInt(BOND_COUNT_5)) - 1n;

    // Pass 1a: bounded BFS on shapespace
    const visited = new Set([baseCur]);
    const queue = [baseCur];
    let immediateBreakMask = 0n;
    for (let i = 0; i < unblocked0.length; i++) {
      immediateBreakMask |= BLOCKERS_5[unblocked0[i]];
    }
    let capped = false;

    for (let head = 0; head < queue.length; head++) {
      const s = queue[head];
      for (let ci = 0; ci < CUTS_5.length; ci++) {
        const cut = CUTS_5[ci];
        if ((s & BLOCKERS_5[cut]) !== 0n) continue;
        for (let dir = 1; dir <= 3; dir++) {
          const ns = applyQuarterTurn5(s, cut, dir);
          if (!visited.has(ns)) {
            if (visited.size >= maxExplore) {
              capped = true;
              break;
            }
            visited.add(ns);
            queue.push(ns);
          }
        }
        if (capped) break;
      }
      if (capped) break;
    }

    if (!capped) {
      // Exhaustive! Check slot-level reachability for every unbonded slot on baseCur.
      let addedAny = false;
      const resolved = new Uint8Array(BOND_COUNT_5); // 1 = breaks, 2 = implied
      for (let b = 0; b < BOND_COUNT_5; b++) {
        if (resolved[b] || getBit5(baseCur, b)) continue;
        if (((immediateBreakMask >> BigInt(b)) & 1n) !== 0n) {
          resolved[b] = 1;
          continue;
        }

        let canBreak = false;
        const startKey = (baseCur << 8n) | BigInt(b);
        const sVis = new Set([startKey]);
        const sQueue = [baseCur, b];
        for (let h = 0; h < sQueue.length; h += 2) {
          const st = sQueue[h];
          const sl = sQueue[h + 1];
          for (let ci = 0; ci < CUTS_5.length; ci++) {
            const cut = CUTS_5[ci];
            if ((st & BLOCKERS_5[cut]) !== 0n) continue;
            if (CUT_BLOCKER_SET_5[cut][sl]) {
              canBreak = true;
              break;
            }
            const nextMap = CUT_SLOT_NEXT_5[cut];
            let ns = st;
            let nsl = sl;
            for (let dir = 1; dir <= 3; dir++) {
              ns = applyQuarterTurn5(ns, cut, 1);
              nsl = nextMap[nsl];
              const k = (ns << 8n) | BigInt(nsl);
              if (!sVis.has(k)) {
                sVis.add(k);
                sQueue.push(ns, nsl);
              }
            }
          }
          if (canBreak) break;
        }
        if (canBreak) {
          resolved[b] = 1;
        } else {
          for (let h = 0; h < sQueue.length; h += 2) {
            if (sQueue[h] === baseCur) {
              const sl = sQueue[h + 1];
              if (!resolved[sl]) {
                resolved[sl] = 2;
                if (!getBit5(cur, sl)) {
                  cur = setBit5(cur, sl, true);
                  addedAny = true;
                }
              }
            }
          }
        }
      }
      if (!addedAny) break;
      cur = staticCloseImpliedBonds5(cur);
      continue;
    }

    // Capped (> 1,000 shapes): stay strictly sound (keep static closure only).
    break;
  }

  return cur;
}

/**
 * Exact rigid-block topology invariant for Restore Shape rejection on 5x5x5:
 * Returns a canonical string describing the sorted multiset of rigid connected
 * components (size, bounding box dims, fixed-to-core flag, kind counts).
 * Every legal cut preserves rigid blocks up to 3D rotation!
 */
export function getBlockTopologySignature5(cube) {
  const closed = staticCloseImpliedBonds5(cube);
  if (closed === 0n) return '0';

  for (let i = 0; i <= CORE_NODE_5; i++) {
    _ufParent5[i] = i;
    _ufFCenterCount5[i] = 0;
  }
  for (let i = 0; i < FIXED_CENTER_INDICES_5.length; i++) {
    _ufFCenterCount5[FIXED_CENTER_INDICES_5[i]] = 1;
  }
  let rem = closed;
  for (let b = 0; rem > 0n; b++) {
    if ((rem & 1n) !== 0n) {
      const [u, v] = BOND_ENDPOINTS_5[b];
      const ru = ufFind5(u);
      const rv = ufFind5(v);
      if (ru !== rv) {
        _ufParent5[rv] = ru;
        _ufFCenterCount5[ru] += _ufFCenterCount5[rv];
      }
    }
    rem >>= 1n;
  }

  const coreRoot = ufFind5(CORE_NODE_5);
  for (let i = 0; i < FIXED_CENTER_INDICES_5.length; i++) {
    const r = ufFind5(FIXED_CENTER_INDICES_5[i]);
    if (r !== coreRoot && _ufFCenterCount5[r] >= 2) {
      _ufParent5[r] = coreRoot;
    }
  }
  const comps = new Map();
  for (let i = 0; i < CORE_NODE_5; i++) {
    const r = ufFind5(i);
    let list = comps.get(r);
    if (!list) {
      list = [];
      comps.set(r, list);
    }
    list.push(i);
  }

  const parts = [];
  for (const [r, list] of comps.entries()) {
    const isCore = r === coreRoot;
    if (list.length === 1 && !isCore) continue;
    let minX = 3, maxX = -3, minY = 3, maxY = -3, minZ = 3, maxZ = -3;
    for (let k = 0; k < list.length; k++) {
      const [x, y, z] = SURFACE_CUBIES_5[list[k]];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const dims = [maxX - minX + 1, maxY - minY + 1, maxZ - minZ + 1].sort((a, b) => b - a);
    parts.push(`${isCore ? 'C' : 'M'}${list.length}:${dims[0]}x${dims[1]}x${dims[2]}`);
  }
  parts.sort();
  return parts.join('|');
}
