// 3D bond coordinate geometry and full 48-element octahedral symmetry group (O_h)
// for bandaged 3x3x3 cubes.
//
// Right-handed 3D cube coordinates:
//   x in {-1 (L), 0, +1 (R)}
//   y in {-1 (D), 0, +1 (U)}
//   z in {-1 (B), 0, +1 (F)}
//
// Every bond i in [0, 53] connects two adjacent cubies a, b in {-1, 0, +1}^3
// and is uniquely identified by its doubled midpoint (a + b) in {-2,-1,0,1,2}^3.

import {
  BOND_COUNT,
  FACES,
  FACE_CENTER_BOND,
  NET_FACES,
  invertSequence,
  simplifySequence,
} from './cube.js';

export const FACE_NORMALS = Object.freeze({
  R: [1, 0, 0],
  L: [-1, 0, 0],
  U: [0, 1, 0],
  D: [0, -1, 0],
  F: [0, 0, 1],
  B: [0, 0, -1],
});

const NORMAL_TO_FACE = new Map(
  Object.entries(FACE_NORMALS).map(([f, v]) => [v.join(','), f]),
);

/**
 * Returns the 3D cubie coordinate [x, y, z] for sticker (r, c) on `face`
 * in the 2D net layout.
 */
export function stickerToCubie(face, r, c) {
  switch (face) {
    case 'U':
      return [c - 1, 1, r - 1];
    case 'B':
      return [c - 1, r - 1, -1];
    case 'F':
      return [c - 1, 1 - r, 1];
    case 'L':
      return [-1, c - 1, r - 1];
    case 'R':
      return [1, 1 - c, r - 1];
    case 'D':
      return [1 - c, -1, r - 1];
    default:
      throw new Error(`Unknown face: ${face}`);
  }
}

function posKey(x, y, z) {
  return `${x},${y},${z}`;
}

// Derive the 3D doubled-midpoint coordinate for all 54 bonds from NET_FACES.
const _bondPositions = new Array(BOND_COUNT).fill(null);
const _posToBond = new Map();

function _recordBond(bondId, a, b) {
  const pos = [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const key = posKey(pos[0], pos[1], pos[2]);
  if (_bondPositions[bondId]) {
    if (_bondPositions[bondId].join(',') !== key) {
      throw new Error(`Inconsistent 3D position for bond ${bondId}`);
    }
  } else {
    _bondPositions[bondId] = Object.freeze(pos);
    _posToBond.set(key, bondId);
  }
}

for (const [face, bondId] of Object.entries(FACE_CENTER_BOND)) {
  _recordBond(bondId, FACE_NORMALS[face], [0, 0, 0]);
}

for (const def of NET_FACES) {
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 2; c++) {
      _recordBond(
        def.vEdges[r][c],
        stickerToCubie(def.face, r, c),
        stickerToCubie(def.face, r, c + 1),
      );
    }
  }
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 3; c++) {
      _recordBond(
        def.hEdges[r][c],
        stickerToCubie(def.face, r, c),
        stickerToCubie(def.face, r + 1, c),
      );
    }
  }
}

export const BOND_POSITIONS = Object.freeze(_bondPositions);

/**
 * Returns the bond index (0..53) between two adjacent cubies a, b in {-1,0,+1}^3,
 * or -1 if they are not orthogonally adjacent.
 */
export function bondBetweenCubies(a, b) {
  const dist = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  if (dist !== 1) return -1;
  const key = posKey(a[0] + b[0], a[1] + b[1], a[2] + b[2]);
  return _posToBond.get(key) ?? -1;
}

// Generate all 48 octahedral symmetries (24 rotations + 24 reflections) of the cube.
function applyMat(mat, v) {
  return [
    mat[0][0] * v[0] + mat[0][1] * v[1] + mat[0][2] * v[2],
    mat[1][0] * v[0] + mat[1][1] * v[1] + mat[1][2] * v[2],
    mat[2][0] * v[0] + mat[2][1] * v[1] + mat[2][2] * v[2],
  ];
}

function det3(m) {
  return (
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
  );
}

function buildOctahedralSymmetries() {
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

  let id = 0;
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

          const bondMap = new Int8Array(BOND_COUNT);
          for (let i = 0; i < BOND_COUNT; i++) {
            const np = applyMat(mat, BOND_POSITIONS[i]);
            bondMap[i] = _posToBond.get(posKey(np[0], np[1], np[2]));
          }

          const faceMap = {};
          for (const f of FACES) {
            const nf = applyMat(mat, FACE_NORMALS[f]);
            faceMap[f] = NORMAL_TO_FACE.get(posKey(nf[0], nf[1], nf[2]));
          }

          const moveMap = {};
          for (const f of FACES) {
            const tf = faceMap[f];
            if (isMirror) {
              moveMap[f] = `${tf}'`;
              moveMap[`${f}'`] = tf;
              moveMap[`${f}2`] = `${tf}2`;
            } else {
              moveMap[f] = tf;
              moveMap[`${f}'`] = `${tf}'`;
              moveMap[`${f}2`] = `${tf}2`;
            }
          }
          // WCA middle slices: M follows L, E follows D, S follows F
          const SLICE_REF = [
            ['M', 'L'],
            ['E', 'D'],
            ['S', 'F'],
          ];
          const FACE_TO_SLICE = {
            L: ['M', false],
            R: ['M', true],
            D: ['E', false],
            U: ['E', true],
            F: ['S', false],
            B: ['S', true],
          };
          for (const [sl, refFace] of SLICE_REF) {
            const [targetSl, flippedAxis] = FACE_TO_SLICE[faceMap[refFace]];
            const flipSign = flippedAxis !== isMirror;
            moveMap[sl] = flipSign ? `${targetSl}'` : targetSl;
            moveMap[`${sl}'`] = flipSign ? targetSl : `${targetSl}'`;
            moveMap[`${sl}2`] = `${targetSl}2`;
          }

          syms.push(
            Object.freeze({
              id: id++,
              mat,
              isMirror,
              isIdentity,
              bondMap,
              faceMap: Object.freeze(faceMap),
              moveMap: Object.freeze(moveMap),
            }),
          );
        }
      }
    }
  }
  return Object.freeze(syms);
}

export const CUBE_SYMMETRIES = buildOctahedralSymmetries();

/**
 * Transform a 54-bit cube bitset by an octahedral symmetry `sym`.
 */
export function applySymmetryToCube(cube, sym) {
  if (sym.isIdentity) return cube;
  let out = 0n;
  const map = sym.bondMap;
  let bits = cube;
  let idx = 0;
  // Walk set bits quickly
  while (bits !== 0n) {
    if ((bits & 1n) !== 0n) {
      out |= 1n << BigInt(map[idx]);
    }
    bits >>= 1n;
    idx++;
  }
  return out;
}

/**
 * Transform a move sequence by symmetry `sym` and canonicalize commuting faces.
 */
export function applySymmetryToSequence(moves, sym) {
  const transformed = new Array(moves.length);
  const map = sym.moveMap;
  for (let i = 0; i < moves.length; i++) {
    transformed[i] = map[moves[i]];
  }
  return simplifySequence(transformed);
}

/**
 * Transform a structured algorithm expression (`[A, B]`, `[A : B]`, `(A) × k`,
 * outer & M/E/S slice moves) by an octahedral symmetry `sym`.
 */
export function applySymmetryToExpr(exprText, sym) {
  if (!exprText || sym.isIdentity) return exprText;
  const map = sym.moveMap;
  return exprText.replace(/(?<![A-Za-z])([UDFBRLMES](?:2|')?)/g, (tok) => map[tok] ?? tok);
}

/**
 * Map every piece name in a stage (via `pieceCubieKeysByName`) to its image
 * piece name under symmetry `sym`, plus the transformed cubie-key lookup.
 */
export function buildPieceNameSymMap(pieceCubieKeysByName, sym) {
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
 * Summarize a puzzle's automorphism group (`autSymIds`) for human display.
 * Returns null if the puzzle has no non-trivial symmetries.
 */
export function describeCubeSymmetries(autSymIds) {
  if (!autSymIds || autSymIds.length <= 1) return null;
  const auts = autSymIds.map((id) => CUBE_SYMMETRIES[id]).filter(Boolean);
  if (auts.length <= 1) return null;

  const rotations = auts.filter((s) => !s.isMirror); // includes identity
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
 * Returns all symmetries g in O_h that preserve `cube` (i.e. g(cube) === cube).
 */
export function getShapeAutomorphisms(cube) {
  const auts = [];
  for (let i = 0; i < CUBE_SYMMETRIES.length; i++) {
    const sym = CUBE_SYMMETRIES[i];
    if (applySymmetryToCube(cube, sym) === cube) {
      auts.push(sym);
    }
  }
  return auts;
}

function relationLabel(sym, inverted) {
  if (sym.isIdentity) {
    return inverted ? 'inverse' : 'identity';
  }
  const base = sym.isMirror ? 'mirror' : 'rotation';
  return inverted ? `${base} + inverse` : base;
}

/**
 * Group an array of loop move sequences by equivalence class under the
 * starting shape's symmetry group Aut(cube) and/or sequence inversion.
 *
 * @param {string[][]} loops
 * @param {bigint} cube
 * @param {'symmetry' | 'inverse' | 'none'} mode
 * @returns {{
 *   automorphismCount: number,
 *   clusters: Array<{
 *     representative: string[],
 *     variants: Array<{ moves: string[], relation: string }>,
 *     orbitSize: number,
 *   }>,
 * }}
 */
export function clusterLoops(loops, cube, mode = 'symmetry') {
  const auts = getShapeAutomorphisms(cube);
  const activeSyms = mode === 'symmetry' ? auts : [auts.find((s) => s.isIdentity)];
  const includeInverse = mode === 'symmetry' || mode === 'inverse';

  if (mode === 'none') {
    const sorted = loops
      .map((m) => simplifySequence(m))
      .filter((m) => m.length > 0)
      .sort((a, b) => a.length - b.length || a.join(' ').localeCompare(b.join(' ')));

    return {
      automorphismCount: auts.length,
      clusters: sorted.map((moves) => ({
        representative: moves,
        variants: [],
        orbitSize: 1,
      })),
    };
  }

  // Map canonical orbit key -> cluster info
  const clusterMap = new Map();

  for (const rawMoves of loops) {
    const moves = simplifySequence(rawMoves);
    if (moves.length === 0) continue;

    const invMoves = includeInverse ? simplifySequence(invertSequence(moves)) : null;

    // Build full orbit under activeSyms x {id, inv} to compute canonical key & orbit size
    const orbitSet = new Set();
    let canonicalKey = null;

    for (let i = 0; i < activeSyms.length; i++) {
      const sym = activeSyms[i];
      const t = applySymmetryToSequence(moves, sym);
      const tKey = t.join(' ');
      orbitSet.add(tKey);
      if (canonicalKey === null || tKey < canonicalKey) {
        canonicalKey = tKey;
      }
      if (invMoves) {
        const ti = applySymmetryToSequence(invMoves, sym);
        const tiKey = ti.join(' ');
        orbitSet.add(tiKey);
        if (tiKey < canonicalKey) {
          canonicalKey = tiKey;
        }
      }
    }

    const moveKey = moves.join(' ');
    let cluster = clusterMap.get(canonicalKey);
    if (!cluster) {
      cluster = {
        canonicalKey,
        discovered: new Map(), // moveKey -> moves
        orbitSize: orbitSet.size,
      };
      clusterMap.set(canonicalKey, cluster);
    }
    if (!cluster.discovered.has(moveKey)) {
      cluster.discovered.set(moveKey, moves);
    }
  }

  const clusters = [];
  for (const cluster of clusterMap.values()) {
    const allDiscovered = Array.from(cluster.discovered.values()).sort(
      (a, b) => a.length - b.length || a.join(' ').localeCompare(b.join(' ')),
    );
    const representative = allDiscovered[0];
    const repInv = includeInverse ? simplifySequence(invertSequence(representative)) : null;

    // Tag each discovered variant with its simplest symmetry relation to `representative`
    const relationByKey = new Map();
    for (let i = 0; i < activeSyms.length; i++) {
      const sym = activeSyms[i];
      const tKey = applySymmetryToSequence(representative, sym).join(' ');
      if (!relationByKey.has(tKey)) {
        relationByKey.set(tKey, relationLabel(sym, false));
      }
      if (repInv) {
        const tiKey = applySymmetryToSequence(repInv, sym).join(' ');
        if (!relationByKey.has(tiKey)) {
          relationByKey.set(tiKey, relationLabel(sym, true));
        }
      }
    }

    const variants = allDiscovered.slice(1).map((moves) => ({
      moves,
      relation: relationByKey.get(moves.join(' ')) || 'symmetric',
    }));

    clusters.push({
      representative,
      variants,
      orbitSize: cluster.orbitSize,
    });
  }

  clusters.sort(
    (a, b) =>
      a.representative.length - b.representative.length ||
      a.representative.join(' ').localeCompare(b.representative.join(' ')),
  );

  return {
    automorphismCount: auts.length,
    clusters,
  };
}
