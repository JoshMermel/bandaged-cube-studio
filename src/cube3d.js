// 3D bandaged 3x3x3 Rubik's cube renderer:
// - Face-first planar rendering for static/draggable cubes so bonded blocks
//   span continuously across seams with ZERO gray anti-aliasing hairlines.
// - Two-pass half-space rendering during animated turns in Cube3DPlayer.
// - Lightweight click-draggable 3D preview widget (DraggableCube3D).

import {
  FACE_CENTER_BOND,
  doTurn,
  getBit,
  oppositeTurn,
  turnAmount,
} from './cube.js';
import {
  FACE_COLORS,
  FACE_HEX_COLORS,
  analyzeCubeEffect,
  analyzeLoopPowers,
  analyzePermutation,
  applyMoveToCubies,
  applyMoveToState,
  applySequenceToCubies,
  applySequenceToState,
  createSolvedCenterOri,
  createSolvedCubies,
  createSolvedState,
  getCubiesAfterMoves,
  getStateAfterMoves,
  isCubieSolved,
} from './cubie.js';
import { FACE_NORMALS, bondBetweenCubies } from './symmetry.js';

export {
  FACE_COLORS,
  FACE_HEX_COLORS,
  analyzeCubeEffect,
  analyzeLoopPowers,
  analyzePermutation,
  applyMoveToCubies,
  applyMoveToState,
  applySequenceToCubies,
  applySequenceToState,
  createSolvedCenterOri,
  createSolvedCubies,
  createSolvedState,
  getCubiesAfterMoves,
  getStateAfterMoves,
};

const PLASTIC_COLOR = [20, 22, 26];
const MUTED_COLOR = [126, 132, 142];

// Each face's local orthonormal basis (n, u, v) where u x v = n.
const FACE_BASES = Object.freeze([
  { dir: 'U', n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] },
  { dir: 'D', n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
  { dir: 'F', n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
  { dir: 'B', n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0] },
  { dir: 'R', n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] },
  { dir: 'L', n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
]);

const DEFAULT_YAW = -0.62;       // U, F, R
const DEFAULT_PITCH = 0.48;
const CAMERA_DIST = 7.4;

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function add3(a, b) {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function scale3(v, s) {
  return [v[0] * s, v[1] * s, v[2] * s];
}

function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function normalize(v) {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function rotateAroundAxis(v, axis, angle) {
  if (angle === 0) return v;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const d = dot(v, axis);
  const cr = cross(axis, v);
  return [
    v[0] * c + cr[0] * s + axis[0] * d * (1 - c),
    v[1] * c + cr[1] * s + axis[1] * d * (1 - c),
    v[2] * c + cr[2] * s + axis[2] * d * (1 - c),
  ];
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function shadeRgb(rgb, factor) {
  const r = Math.max(0, Math.min(255, Math.round(rgb[0] * factor)));
  const g = Math.max(0, Math.min(255, Math.round(rgb[1] * factor)));
  const b = Math.max(0, Math.min(255, Math.round(rgb[2] * factor)));
  return `rgb(${r},${g},${b})`;
}

function moveAngle(move) {
  const amt = turnAmount(move);
  if (amt === 1) return -Math.PI / 2;
  if (amt === 2) return -Math.PI;
  return Math.PI / 2;
}

function makeCameraFrame(yaw, pitch) {
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);

  const camPos = [
    CAMERA_DIST * cp * Math.sin(-yaw),
    CAMERA_DIST * sp,
    CAMERA_DIST * cp * Math.cos(-yaw),
  ];

  const forward = normalize(scale3(camPos, -1));
  const worldUp = [0, 1, 0];
  const right = normalize(cross(forward, worldUp));
  const up = cross(right, forward);

  return { camPos, forward, right, up };
}

function projectPoint(pt, cam, cx, cy, focal) {
  const rel = [pt[0] - cam.camPos[0], pt[1] - cam.camPos[1], pt[2] - cam.camPos[2]];
  const vx = dot(rel, cam.right);
  const vy = dot(rel, cam.up);
  const vz = dot(rel, cam.forward);
  const s = focal / vz;
  return [cx + vx * s, cy - vy * s];
}

function drawQuad(ctx, pts3d, fillStyle, cam, cx, cy, focal, strokeStyle = null, lineWidth = 0.75) {
  ctx.beginPath();
  for (let i = 0; i < pts3d.length; i++) {
    const [px, py] = projectPoint(pts3d[i], cam, cx, cy, focal);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = fillStyle;
  ctx.fill();
  if (strokeStyle) {
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

function hasBondBetween(bonds, a, b) {
  const id = bondBetweenCubies(a, b);
  return id >= 0 && getBit(bonds, id);
}

/**
 * Draw a static (non-turning) 3D bandaged cube using face-first planar drawing.
 *
 * Because each visible face draws ONE dark plastic background followed by all 9
 * stickers and continuous cross-seam bridge quads spanning from inside sticker A
 * to inside sticker B, there is NO polygon edge at bonded seams — eliminating
 * dark anti-aliasing hairlines completely.
 */
function drawStaticCubeFaceFirst(
  ctx,
  cubies,
  bonds,
  {
    yaw,
    pitch,
    cx,
    cy,
    focal,
    lockLineWidth = 2.0,
    centerOri = null,
    dimUntouched = false,
    highlightHomeKeys = null,
  },
) {
  const cam = makeCameraFrame(yaw, pitch);
  // Light follows camera slightly up-right so dragging around to the back stays evenly lit
  const lightDir = normalize(
    add3(scale3(cam.forward, -0.78), add3(scale3(cam.up, 0.45), scale3(cam.right, 0.32))),
  );

  // Index cubies by 3D integer position
  const byPos = new Map();
  for (let i = 0; i < cubies.length; i++) {
    const c = cubies[i];
    byPos.set(`${c.pos[0]},${c.pos[1]},${c.pos[2]}`, c);
  }

  const FACE_DIST = 1.5;
  const LIFT = 1.503;
  const STICKER = 0.415; // bold dark cut (0.17 wide) between unbonded stickers
  const OVERLAP = 0.34;  // bridges span well inside both neighboring stickers

  for (let f = 0; f < FACE_BASES.length; f++) {
    const { dir, n, u, v } = FACE_BASES[f];
    const faceCenter = scale3(n, FACE_DIST);
    const toCam = [
      cam.camPos[0] - faceCenter[0],
      cam.camPos[1] - faceCenter[1],
      cam.camPos[2] - faceCenter[2],
    ];
    if (dot(n, toCam) <= 0) continue;

    const shade = 0.78 + 0.22 * Math.max(0, dot(n, lightDir));

    const ptOnPlane = (dist, su, sv) =>
      add3(scale3(n, dist), add3(scale3(u, su), scale3(v, sv)));

    const rectOnPlane = (dist, u0, u1, v0, v1) => [
      ptOnPlane(dist, u0, v0),
      ptOnPlane(dist, u1, v0),
      ptOnPlane(dist, u1, v1),
      ptOnPlane(dist, u0, v1),
    ];

    // 1. Single crisp dark-plastic background for the entire 3x3 face
    const plastic = shadeRgb(PLASTIC_COLOR, shade);
    drawQuad(ctx, rectOnPlane(FACE_DIST, -1.5, 1.5, -1.5, 1.5), plastic, cam, cx, cy, focal, plastic, 1.0);

    // Helper: 3D integer position of slot (iu, iv) in {-1, 0, +1}^2 on this face
    const slotPos = (iu, iv) => add3(n, add3(scale3(u, iu), scale3(v, iv)));
    const mutedFill = shadeRgb(MUTED_COLOR, shade);

    const isSlotMuted = (iu, iv) => {
      if (!dimUntouched) return false;
      const p = slotPos(iu, iv);
      const cubie = byPos.get(`${p[0]},${p[1]},${p[2]}`);
      if (!cubie) return true;
      if (highlightHomeKeys) {
        return !highlightHomeKeys.has(`${cubie.home[0]},${cubie.home[1]},${cubie.home[2]}`);
      }
      return isCubieSolved(cubie);
    };
    const slotColor = (iu, iv) => {
      if (isSlotMuted(iu, iv)) return mutedFill;
      const p = slotPos(iu, iv);
      const cubie = byPos.get(`${p[0]},${p[1]},${p[2]}`);
      const code = cubie ? cubie.stickers[dir] : dir;
      return shadeRgb(FACE_COLORS[code], shade);
    };

    // 2. Draw all 9 base stickers
    for (let iu = -1; iu <= 1; iu++) {
      for (let iv = -1; iv <= 1; iv++) {
        const fill = slotColor(iu, iv);
        drawQuad(
          ctx,
          rectOnPlane(LIFT, iu - STICKER, iu + STICKER, iv - STICKER, iv + STICKER),
          fill,
          cam,
          cx,
          cy,
          focal,
        );
      }
    }

    // 3. Continuous cross-seam bridges along U (between iu and iu + 1)
    for (let iu = -1; iu <= 0; iu++) {
      for (let iv = -1; iv <= 1; iv++) {
        const pA = slotPos(iu, iv);
        const pB = slotPos(iu + 1, iv);
        if (!hasBondBetween(bonds, pA, pB)) continue;
        const fill = slotColor(iu, iv);
        drawQuad(
          ctx,
          rectOnPlane(LIFT, iu + OVERLAP, iu + 1 - OVERLAP, iv - STICKER, iv + STICKER),
          fill,
          cam,
          cx,
          cy,
          focal,
        );
      }
    }

    // 4. Continuous cross-seam bridges along V (between iv and iv + 1)
    for (let iu = -1; iu <= 1; iu++) {
      for (let iv = -1; iv <= 0; iv++) {
        const pA = slotPos(iu, iv);
        const pB = slotPos(iu, iv + 1);
        if (!hasBondBetween(bonds, pA, pB)) continue;
        const fill = slotColor(iu, iv);
        drawQuad(
          ctx,
          rectOnPlane(LIFT, iu - STICKER, iu + STICKER, iv + OVERLAP, iv + 1 - OVERLAP),
          fill,
          cam,
          cx,
          cy,
          focal,
        );
      }
    }

    // 5. Continuous 2x2 interior corner fills when all 4 bonds of a 2x2 face block exist
    for (let iu = -1; iu <= 0; iu++) {
      for (let iv = -1; iv <= 0; iv++) {
        const p00 = slotPos(iu, iv);
        const p10 = slotPos(iu + 1, iv);
        const p01 = slotPos(iu, iv + 1);
        const p11 = slotPos(iu + 1, iv + 1);
        if (
          hasBondBetween(bonds, p00, p10) &&
          hasBondBetween(bonds, p00, p01) &&
          hasBondBetween(bonds, p10, p11) &&
          hasBondBetween(bonds, p01, p11)
        ) {
          const fill = slotColor(iu, iv);
          drawQuad(
            ctx,
            rectOnPlane(LIFT, iu + OVERLAP, iu + 1 - OVERLAP, iv + OVERLAP, iv + 1 - OVERLAP),
            fill,
            cam,
            cx,
            cy,
            focal,
          );
        }
      }
    }

    // 5b. Colored center orientation badge with face letter (U/D/F/B/R/L) on muted centers
    if (dimUntouched && isSlotMuted(0, 0)) {
      const badgeR = 0.34;
      const liftBadge = LIFT + 0.003;
      const ctrPos = slotPos(0, 0);
      const ctrCubie = byPos.get(`${ctrPos[0]},${ctrPos[1]},${ctrPos[2]}`);
      const ctrCode = (ctrCubie && ctrCubie.stickers[dir]) || dir;
      const badgeFill = shadeRgb(FACE_COLORS[ctrCode], shade);
      drawQuad(
        ctx,
        rectOnPlane(liftBadge, -badgeR, badgeR, -badgeR, badgeR),
        badgeFill,
        cam,
        cx,
        cy,
        focal,
        'rgba(20, 22, 26, 0.45)',
        0.75,
      );

      // Draw crisp face letter centered on the badge when the face isn't edge-on
      const facing = dot(n, normalize(toCam));
      if (facing > 0.28 && !getBit(bonds, FACE_CENTER_BOND[dir])) {
        const pCtr = projectPoint(ptOnPlane(liftBadge + 0.002, 0, 0), cam, cx, cy, focal);
        const pU = projectPoint(ptOnPlane(liftBadge + 0.002, badgeR, 0), cam, cx, cy, focal);
        const pV = projectPoint(ptOnPlane(liftBadge + 0.002, 0, badgeR), cam, cx, cy, focal);
        const halfPx =
          0.5 *
          (Math.hypot(pU[0] - pCtr[0], pU[1] - pCtr[1]) +
            Math.hypot(pV[0] - pCtr[0], pV[1] - pCtr[1]));
        const fontSize = Math.max(7.5, Math.min(11, halfPx * 1.45));
        ctx.save();
        ctx.font = `700 ${fontSize.toFixed(1)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = ctrCode === 'U' || ctrCode === 'D' || ctrCode === 'L' ? '#111827' : '#ffffff';
        ctx.fillText(ctrCode, pCtr[0], pCtr[1] + 0.4);
        ctx.restore();
      }
    }

    // 6. Center-core lock X mark
    if (getBit(bonds, FACE_CENTER_BOND[dir])) {
      const s = 0.24;
      const liftX = 1.508;
      const a1 = projectPoint(ptOnPlane(liftX, -s, -s), cam, cx, cy, focal);
      const a2 = projectPoint(ptOnPlane(liftX, s, s), cam, cx, cy, focal);
      const c1 = projectPoint(ptOnPlane(liftX, s, -s), cam, cx, cy, focal);
      const c2 = projectPoint(ptOnPlane(liftX, -s, s), cam, cx, cy, focal);
      ctx.beginPath();
      ctx.moveTo(a1[0], a1[1]);
      ctx.lineTo(a2[0], a2[1]);
      ctx.moveTo(c1[0], c1[1]);
      ctx.lineTo(c2[0], c2[1]);
      ctx.strokeStyle = '#111827';
      ctx.lineWidth = lockLineWidth;
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    // 7. Center orientation tick (when tracking center orientation)
    if (centerOri) {
      const ori = centerOri[dir] || 0;
      const du = ori === 1 ? 0.34 : ori === 3 ? -0.34 : 0;
      const dv = ori === 0 ? 0.34 : ori === 2 ? -0.34 : 0;
      const liftO = 1.51;
      const pStart = projectPoint(ptOnPlane(liftO, 0, 0), cam, cx, cy, focal);
      const pEnd = projectPoint(ptOnPlane(liftO, du, dv), cam, cx, cy, focal);
      ctx.beginPath();
      ctx.moveTo(pStart[0], pStart[1]);
      ctx.lineTo(pEnd[0], pEnd[1]);
      ctx.strokeStyle = ori === 0 ? 'rgba(17, 24, 39, 0.32)' : '#111827';
      ctx.lineWidth = ori === 0 ? 1.4 : 2.2;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
  }
}

/**
 * Pick an isometric octant camera angle (yaw, pitch) facing the centroid of
 * all non-solved cubies so highlighted pieces are immediately visible.
 */
function bestCameraForMovedCubies(cubies, highlightHomeKeys = null) {
  let sx = 0, sy = 0, sz = 0, count = 0;
  for (let i = 0; i < cubies.length; i++) {
    const c = cubies[i];
    const match = highlightHomeKeys
      ? highlightHomeKeys.has(`${c.home[0]},${c.home[1]},${c.home[2]}`)
      : !isCubieSolved(c);
    if (match) {
      sx += c.pos[0];
      sy += c.pos[1];
      sz += c.pos[2];
      count++;
    }
  }
  if (count === 0 && highlightHomeKeys) {
    return bestCameraForMovedCubies(cubies, null);
  }
  if (count === 0) return { yaw: DEFAULT_YAW, pitch: DEFAULT_PITCH };

  // Prefer UFR (+1, +1, +1) on ties by adding a tiny bias
  const ox = sx + 0.05 >= 0 ? 1 : -1;
  const oy = sy + 0.05 >= 0 ? 1 : -1;
  const oz = sz + 0.05 >= 0 ? 1 : -1;

  // Camera sits along (sin(-yaw), sin(pitch), cos(-yaw))
  const negYaw = Math.atan2(ox * 0.72, oz);
  return {
    yaw: -negYaw,
    pitch: oy > 0 ? DEFAULT_PITCH : -DEFAULT_PITCH,
  };
}

/**
 * Render a lightweight, click-draggable 3D bandaged cube preview into `canvas`.
 * Drag to orbit freely (360°), double-click to reset view.
 */
export function attachDraggableCube3D(
  canvas,
  stateOrCubies,
  bonds,
  {
    width = 126,
    height = 112,
    trackCenters = false,
    dimUntouched = false,
    highlightHomeKeys = null,
  } = {},
) {
  let cubies = Array.isArray(stateOrCubies) ? stateOrCubies : stateOrCubies.cubies;
  let centerOri =
    trackCenters && !Array.isArray(stateOrCubies) ? stateOrCubies.centerOri : null;

  let activeHighlightKeys = highlightHomeKeys;
  let initialCam = dimUntouched
    ? bestCameraForMovedCubies(cubies, activeHighlightKeys)
    : { yaw: DEFAULT_YAW, pitch: DEFAULT_PITCH };
  let yaw = initialCam.yaw;
  let pitch = initialCam.pitch;
  let drag = null;

  const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  canvas.classList.add('cube3d-mini-canvas');
  canvas.title = 'Drag to orbit · Double-click to reset';

  const ctx = canvas.getContext('2d');

  function render() {
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);
    drawStaticCubeFaceFirst(ctx, cubies, bonds, {
      yaw,
      pitch,
      cx: width / 2,
      cy: height / 2,
      focal: Math.min(width, height) * 1.42,
      lockLineWidth: 1.8,
      centerOri,
      dimUntouched,
      highlightHomeKeys: activeHighlightKeys,
    });
    ctx.restore();
  }

  canvas.addEventListener('pointerdown', (e) => {
    drag = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add('is-dragging');
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag.x = e.clientX;
    drag.y = e.clientY;
    yaw += dx * 0.013;
    pitch = Math.max(-1.45, Math.min(1.45, pitch + dy * 0.013));
    render();
  });

  const endDrag = (e) => {
    if (!drag || drag.pointerId !== e.pointerId) return;
    drag = null;
    canvas.classList.remove('is-dragging');
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('dblclick', () => {
    yaw = initialCam.yaw;
    pitch = initialCam.pitch;
    render();
  });

  render();
  return {
    render,
    getCamera() {
      return { yaw, pitch };
    },
    setState(nextState, { highlightHomeKeys: nextHighlight, recenter = false } = {}) {
      cubies = Array.isArray(nextState) ? nextState : nextState.cubies;
      centerOri = trackCenters && !Array.isArray(nextState) ? nextState.centerOri : null;
      if (nextHighlight !== undefined) {
        activeHighlightKeys = nextHighlight;
      }
      if (recenter && dimUntouched) {
        initialCam = bestCameraForMovedCubies(cubies, activeHighlightKeys);
        yaw = initialCam.yaw;
        pitch = initialCam.pitch;
      }
      render();
    },
  };
}

// --- Animated Layer-Turn Drawing (used only mid-turn in Cube3DPlayer) ---

function drawCubiePlastic(ctx, cubie, animAxis, animAngle, cam, lightDir, cx, cy, focal) {
  const pos = cubie.pos;
  const xform = (pt) => (animAxis ? rotateAroundAxis(pt, animAxis, animAngle) : pt);
  const HALF = 0.5;

  for (let b = 0; b < FACE_BASES.length; b++) {
    const { n, u, v } = FACE_BASES[b];
    const worldN = animAxis ? rotateAroundAxis(n, animAxis, animAngle) : n;
    const faceCenter = xform(add3(pos, scale3(n, HALF)));
    const toCam = [
      cam.camPos[0] - faceCenter[0],
      cam.camPos[1] - faceCenter[1],
      cam.camPos[2] - faceCenter[2],
    ];
    if (dot(worldN, toCam) <= 0) continue;

    const shade = 0.78 + 0.22 * Math.max(0, dot(worldN, lightDir));
    const p00 = xform(add3(pos, add3(scale3(n, HALF), add3(scale3(u, -HALF), scale3(v, -HALF)))));
    const p10 = xform(add3(pos, add3(scale3(n, HALF), add3(scale3(u, HALF), scale3(v, -HALF)))));
    const p11 = xform(add3(pos, add3(scale3(n, HALF), add3(scale3(u, HALF), scale3(v, HALF)))));
    const p01 = xform(add3(pos, add3(scale3(n, HALF), add3(scale3(u, -HALF), scale3(v, HALF)))));
    const plastic = shadeRgb(PLASTIC_COLOR, shade);
    drawQuad(ctx, [p00, p10, p11, p01], plastic, cam, cx, cy, focal, plastic, 0.8);
  }
}

function drawHalfStickersSeamless(
  ctx,
  group,
  animAxis,
  animAngle,
  bonds,
  cam,
  lightDir,
  cx,
  cy,
  focal,
  { dimUntouched = false, highlightHomeKeys = null } = {},
) {
  const xform = (pt) => (animAxis ? rotateAroundAxis(pt, animAxis, animAngle) : pt);
  const byPos = new Map();
  for (let i = 0; i < group.length; i++) {
    const c = group[i];
    byPos.set(`${c.pos[0]},${c.pos[1]},${c.pos[2]}`, c);
  }
  const isCubieMuted = (c) =>
    dimUntouched &&
    (highlightHomeKeys
      ? !highlightHomeKeys.has(`${c.home[0]},${c.home[1]},${c.home[2]}`)
      : isCubieSolved(c));
  const baseRgbFor = (c, code) => (isCubieMuted(c) ? MUTED_COLOR : FACE_COLORS[code]);

  const STICKER = 0.415;
  const LIFT = 0.504;
  const OVERLAP = 0.34;

  for (let f = 0; f < FACE_BASES.length; f++) {
    const { dir, n, u, v } = FACE_BASES[f];
    const worldN = animAxis ? rotateAroundAxis(n, animAxis, animAngle) : n;
    const faceRef = xform(scale3(n, 1.5));
    const toCam = [
      cam.camPos[0] - faceRef[0],
      cam.camPos[1] - faceRef[1],
      cam.camPos[2] - faceRef[2],
    ];
    if (dot(worldN, toCam) <= 0) continue;

    const shade = 0.78 + 0.22 * Math.max(0, dot(worldN, lightDir));

    const rectOnCubie = (pos, u0, u1, v0, v1) => [
      xform(add3(pos, add3(scale3(n, LIFT), add3(scale3(u, u0), scale3(v, v0))))),
      xform(add3(pos, add3(scale3(n, LIFT), add3(scale3(u, u1), scale3(v, v0))))),
      xform(add3(pos, add3(scale3(n, LIFT), add3(scale3(u, u1), scale3(v, v1))))),
      xform(add3(pos, add3(scale3(n, LIFT), add3(scale3(u, u0), scale3(v, v1))))),
    ];

    // Base stickers on this face belonging to cubies in `group`
    for (let i = 0; i < group.length; i++) {
      const c = group[i];
      const code = c.stickers[dir];
      if (!code) continue;
      const fill = shadeRgb(baseRgbFor(c, code), shade);
      drawQuad(ctx, rectOnCubie(c.pos, -STICKER, STICKER, -STICKER, STICKER), fill, cam, cx, cy, focal);
    }

    // Continuous cross-seam bridges within `group`
    for (let i = 0; i < group.length; i++) {
      const c = group[i];
      const code = c.stickers[dir];
      if (!code) continue;
      const fill = shadeRgb(baseRgbFor(c, code), shade);

      const pU = add3(c.pos, u);
      const cU = byPos.get(`${pU[0]},${pU[1]},${pU[2]}`);
      if (cU && hasBondBetween(bonds, c.pos, pU)) {
        drawQuad(ctx, rectOnCubie(c.pos, OVERLAP, 1 - OVERLAP, -STICKER, STICKER), fill, cam, cx, cy, focal);
      }

      const pV = add3(c.pos, v);
      const cV = byPos.get(`${pV[0]},${pV[1]},${pV[2]}`);
      if (cV && hasBondBetween(bonds, c.pos, pV)) {
        drawQuad(ctx, rectOnCubie(c.pos, -STICKER, STICKER, OVERLAP, 1 - OVERLAP), fill, cam, cx, cy, focal);
      }

      if (cU && cV && hasBondBetween(bonds, c.pos, pU) && hasBondBetween(bonds, c.pos, pV)) {
        const pUV = add3(pU, v);
        if (byPos.has(`${pUV[0]},${pUV[1]},${pUV[2]}`) && hasBondBetween(bonds, pU, pUV) && hasBondBetween(bonds, pV, pUV)) {
          drawQuad(ctx, rectOnCubie(c.pos, OVERLAP, 1 - OVERLAP, OVERLAP, 1 - OVERLAP), fill, cam, cx, cy, focal);
        }
      }
    }

    // Center orientation badge, face letter, and center-core lock X (drawn on top of stickers & bridges)
    for (let i = 0; i < group.length; i++) {
      const c = group[i];
      const isCenter =
        Math.abs(c.pos[0]) + Math.abs(c.pos[1]) + Math.abs(c.pos[2]) === 1 &&
        dot(c.pos, n) === 1;
      if (!isCenter) continue;

      if (isCubieMuted(c)) {
        const badgeR = 0.34;
        const liftBadge = LIFT + 0.003;
        const ctrCode = c.stickers[dir] || dir;
        const badgeFill = shadeRgb(FACE_COLORS[ctrCode], shade);
        const badgeQuad = [
          xform(add3(c.pos, add3(scale3(n, liftBadge), add3(scale3(u, -badgeR), scale3(v, -badgeR))))),
          xform(add3(c.pos, add3(scale3(n, liftBadge), add3(scale3(u, badgeR), scale3(v, -badgeR))))),
          xform(add3(c.pos, add3(scale3(n, liftBadge), add3(scale3(u, badgeR), scale3(v, badgeR))))),
          xform(add3(c.pos, add3(scale3(n, liftBadge), add3(scale3(u, -badgeR), scale3(v, badgeR))))),
        ];
        drawQuad(ctx, badgeQuad, badgeFill, cam, cx, cy, focal, 'rgba(20, 22, 26, 0.45)', 0.75);

        const facing = dot(worldN, normalize(toCam));
        if (facing > 0.28 && !getBit(bonds, FACE_CENTER_BOND[dir])) {
          const liftText = liftBadge + 0.002;
          const pCtr = projectPoint(xform(add3(c.pos, scale3(n, liftText))), cam, cx, cy, focal);
          const pU = projectPoint(xform(add3(c.pos, add3(scale3(n, liftText), scale3(u, badgeR)))), cam, cx, cy, focal);
          const pV = projectPoint(xform(add3(c.pos, add3(scale3(n, liftText), scale3(v, badgeR)))), cam, cx, cy, focal);
          const halfPx = 0.5 * (Math.hypot(pU[0] - pCtr[0], pU[1] - pCtr[1]) + Math.hypot(pV[0] - pCtr[0], pV[1] - pCtr[1]));
          const fontSize = Math.max(7.5, Math.min(11, halfPx * 1.45));
          ctx.save();
          ctx.font = `700 ${fontSize.toFixed(1)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = ctrCode === 'U' || ctrCode === 'D' || ctrCode === 'L' ? '#111827' : '#ffffff';
          ctx.fillText(ctrCode, pCtr[0], pCtr[1] + 0.4);
          ctx.restore();
        }
      }

      if (getBit(bonds, FACE_CENTER_BOND[dir])) {
        const s = 0.24;
        const liftX = 0.509;
        const a1 = projectPoint(xform(add3(c.pos, add3(scale3(n, liftX), add3(scale3(u, -s), scale3(v, -s))))), cam, cx, cy, focal);
        const a2 = projectPoint(xform(add3(c.pos, add3(scale3(n, liftX), add3(scale3(u, s), scale3(v, s))))), cam, cx, cy, focal);
        const c1 = projectPoint(xform(add3(c.pos, add3(scale3(n, liftX), add3(scale3(u, s), scale3(v, -s))))), cam, cx, cy, focal);
        const c2 = projectPoint(xform(add3(c.pos, add3(scale3(n, liftX), add3(scale3(u, -s), scale3(v, s))))), cam, cx, cy, focal);
        ctx.beginPath();
        ctx.moveTo(a1[0], a1[1]);
        ctx.lineTo(a2[0], a2[1]);
        ctx.moveTo(c1[0], c1[1]);
        ctx.lineTo(c2[0], c2[1]);
        ctx.strokeStyle = '#111827';
        ctx.lineWidth = 2.4;
        ctx.lineCap = 'round';
        ctx.stroke();
      }
      break;
    }
  }
}

/**
 * Interactive 3D bandaged cube canvas + algorithm player (used in Cubeshape Solver).
 */
export class Cube3DPlayer {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onStepChange = options.onStepChange || null;

    this.yaw = options.yaw ?? DEFAULT_YAW;
    this.pitch = options.pitch ?? DEFAULT_PITCH;
    this.dimUntouched = Boolean(options.dimUntouched);
    this.highlightHomeKeys = options.highlightHomeKeys || null;

    this.baseBonds = 0n;
    this.currentBonds = 0n;
    this.cubies = createSolvedCubies();

    this.moves = [];
    this.stepIndex = 0;

    this.playing = false;
    this.speed = 1;
    this.anim = null;
    this._rafId = null;

    this._drag = null;
    this._bindPointerEvents();

    if (typeof ResizeObserver !== 'undefined') {
      this._resizeObserver = new ResizeObserver(() => this.render());
      this._resizeObserver.observe(canvas);
    }

    this.render();
  }

  _bindPointerEvents() {
    this._onPointerDown = (e) => {
      this._drag = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
      this.canvas.setPointerCapture(e.pointerId);
      this.canvas.classList.add('is-dragging');
    };

    this._onPointerMove = (e) => {
      if (!this._drag || this._drag.pointerId !== e.pointerId) return;
      const dx = e.clientX - this._drag.x;
      const dy = e.clientY - this._drag.y;
      this._drag.x = e.clientX;
      this._drag.y = e.clientY;

      this.yaw += dx * 0.01;
      this.pitch = Math.max(-1.45, Math.min(1.45, this.pitch + dy * 0.01));
      this.render();
    };

    this._onPointerUp = (e) => {
      if (!this._drag || this._drag.pointerId !== e.pointerId) return;
      this._drag = null;
      this.canvas.classList.remove('is-dragging');
    };
    this.canvas.addEventListener('pointerdown', this._onPointerDown);
    this.canvas.addEventListener('pointermove', this._onPointerMove);
    this.canvas.addEventListener('pointerup', this._onPointerUp);
    this.canvas.addEventListener('pointercancel', this._onPointerUp);
  }

  destroy() {
    this.pause();
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    if (this._resizeObserver) {
      this._resizeObserver.disconnect();
      this._resizeObserver = null;
    }
    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    this.canvas.removeEventListener('pointermove', this._onPointerMove);
    this.canvas.removeEventListener('pointerup', this._onPointerUp);
    this.canvas.removeEventListener('pointercancel', this._onPointerUp);
  }

  resetCamera() {
    this.yaw = DEFAULT_YAW;
    this.pitch = DEFAULT_PITCH;
    this.render();
  }

  setHighlight(highlightHomeKeys) {
    this.highlightHomeKeys = highlightHomeKeys || null;
    this.render();
  }

  setSpeed(mult) {
    this.speed = Math.max(0.25, Math.min(4, Number(mult) || 1));
  }

  setBaseShape(bondBits) {
    this.pause();
    this.anim = null;
    this.baseBonds = bondBits;
    this.currentBonds = bondBits;
    this.cubies = createSolvedCubies();
    this.stepIndex = 0;
    this._notifyStep();
    this.render();
  }

  setAlgorithm(moves, { autoplay = false } = {}) {
    this.pause();
    this.anim = null;
    this.moves = Array.isArray(moves) ? moves.slice() : [];
    this.currentBonds = this.baseBonds;
    this.cubies = createSolvedCubies();
    this.stepIndex = 0;
    this._notifyStep();
    this.render();
    if (autoplay && this.moves.length > 0) {
      this.play();
    }
  }

  goToStep(targetIndex) {
    this.pause();
    this.anim = null;
    const clamped = Math.max(0, Math.min(this.moves.length, targetIndex));
    this.cubies = createSolvedCubies();
    this.currentBonds = this.baseBonds;
    for (let i = 0; i < clamped; i++) {
      const m = this.moves[i];
      applyMoveToCubies(this.cubies, m);
      this.currentBonds = doTurn(this.currentBonds, m);
    }
    this.stepIndex = clamped;
    this._notifyStep();
    this.render();
  }

  stepForward() {
    if (this.anim) this._finishAnimImmediately();
    if (this.stepIndex >= this.moves.length) return false;
    this._startMoveAnim(this.moves[this.stepIndex], +1);
    return true;
  }

  stepBackward() {
    if (this.anim) this._finishAnimImmediately();
    if (this.stepIndex <= 0) return false;
    const prevMove = this.moves[this.stepIndex - 1];
    this._startMoveAnim(oppositeTurn(prevMove), -1);
    return true;
  }

  play() {
    if (this.moves.length === 0) return;
    if (this.stepIndex >= this.moves.length) {
      this.goToStep(0);
    }
    this.playing = true;
    this._notifyStep();
    if (!this.anim) {
      this._startMoveAnim(this.moves[this.stepIndex], +1);
    }
  }

  pause() {
    this.playing = false;
    this._notifyStep();
  }

  togglePlay() {
    if (this.playing) {
      this.pause();
    } else {
      this.play();
    }
  }

  _notifyStep() {
    if (this.onStepChange) {
      this.onStepChange({
        stepIndex: this.stepIndex,
        totalSteps: this.moves.length,
        playing: this.playing,
        currentBonds: this.currentBonds,
      });
    }
  }

  _startMoveAnim(move, direction) {
    const isDouble = move.endsWith('2');
    const baseMs = isDouble ? 420 : 300;
    this.anim = {
      move,
      direction,
      startTime: performance.now(),
      duration: baseMs / this.speed,
    };
    this._scheduleFrame();
  }

  _finishAnimImmediately() {
    if (!this.anim) return;
    const { move, direction } = this.anim;
    this.anim = null;
    applyMoveToCubies(this.cubies, move);
    this.currentBonds = doTurn(this.currentBonds, move);
    this.stepIndex += direction;
    this._notifyStep();
  }

  _scheduleFrame() {
    if (this._rafId !== null) return;
    this._rafId = requestAnimationFrame((now) => {
      this._rafId = null;
      this._tick(now);
    });
  }

  _tick(now) {
    if (this.anim) {
      const elapsed = now - this.anim.startTime;
      if (elapsed >= this.anim.duration) {
        this._finishAnimImmediately();
        this.render();
        if (this.playing) {
          if (this.stepIndex < this.moves.length) {
            this._startMoveAnim(this.moves[this.stepIndex], +1);
          } else {
            this.playing = false;
            this._notifyStep();
          }
        }
        return;
      }
      this.render(now);
      this._scheduleFrame();
    } else {
      this.render(now);
    }
  }

  render(now = performance.now()) {
    const canvas = this.canvas;
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(160, Math.round(rect.width || 240));
    const cssH = Math.max(160, Math.round(rect.height || 210));
    const dpr = window.devicePixelRatio || 1;

    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }

    const ctx = this.ctx;
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);

    const cx = cssW / 2;
    const cy = cssH / 2;
    const focal = Math.min(cssW, cssH) * 1.48;

    // At rest: use the exact face-first seamless planar renderer
    if (!this.anim) {
      drawStaticCubeFaceFirst(ctx, this.cubies, this.currentBonds, {
        yaw: this.yaw,
        pitch: this.pitch,
        cx,
        cy,
        focal,
        lockLineWidth: 2.3,
        dimUntouched: this.dimUntouched,
        highlightHomeKeys: this.highlightHomeKeys,
      });
      ctx.restore();
      return;
    }

    // Mid-turn: split by cut plane, draw plastic first then seamless stickers per half
    const t = Math.max(0, Math.min(1, (now - this.anim.startTime) / this.anim.duration));
    const animAxis = FACE_NORMALS[this.anim.move[0]];
    const animAngle = easeInOutCubic(t) * moveAngle(this.anim.move);
    const cam = makeCameraFrame(this.yaw, this.pitch);
    const lightDir = normalize(
      add3(scale3(cam.forward, -0.78), add3(scale3(cam.up, 0.45), scale3(cam.right, 0.32))),
    );

    const drawHalf = (group, rotating) => {
      const axis = rotating ? animAxis : null;
      const angle = rotating ? animAngle : 0;
      const items = group.map((cubie) => {
        const center = rotating ? rotateAroundAxis(cubie.pos, animAxis, animAngle) : cubie.pos;
        const dx = center[0] - cam.camPos[0];
        const dy = center[1] - cam.camPos[1];
        const dz = center[2] - cam.camPos[2];
        return { cubie, distSq: dx * dx + dy * dy + dz * dz };
      });
      items.sort((a, b) => b.distSq - a.distSq);

      // Pass 1: all dark plastic cubie bodies in this half
      for (let i = 0; i < items.length; i++) {
        drawCubiePlastic(ctx, items[i].cubie, axis, angle, cam, lightDir, cx, cy, focal);
      }
      // Pass 2: all stickers + continuous cross-seam bridges on top
      drawHalfStickersSeamless(ctx, group, axis, angle, this.currentBonds, cam, lightDir, cx, cy, focal, {
        dimUntouched: this.dimUntouched,
        highlightHomeKeys: this.highlightHomeKeys,
      });
    };

    const turning = [];
    const stationary = [];
    for (let i = 0; i < this.cubies.length; i++) {
      const c = this.cubies[i];
      if (dot(c.pos, animAxis) === 1) turning.push(c);
      else stationary.push(c);
    }

    if (dot(cam.camPos, animAxis) > 0.5) {
      drawHalf(stationary, false);
      drawHalf(turning, true);
    } else {
      drawHalf(turning, true);
      drawHalf(stationary, false);
    }

    ctx.restore();
  }
}
