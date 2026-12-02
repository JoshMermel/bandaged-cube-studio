// 3D bandaged 4x4x4 Rubik's cube renderer:
// - Face-first planar rendering for static/draggable cubes so bonded blocks
//   span continuously across seams with ZERO gray anti-aliasing hairlines.
// - Multi-slab half-space rendering during animated turns in Cube3DPlayer4
//   (supports outer faces, 2-layer wide cuts Rw/Lw/Uw/Dw/Fw/Bw, and inner
//   single slices 2R/2L/2U/2D/2F/2B).

import { FACE_COLORS } from '../cubie.js';
import {
  COORDS_4,
  FACE_NORMALS_4,
  bondBetweenCubies4,
  doTurn4,
  getBit4,
  oppositeTurn4,
  parseMove4,
  turnAmount4,
} from './cube4.js';
import {
  applyMoveToCubies4,
  createSolvedFullState4,
  getFullStateAfterMoves4,
  isCubieSolved4,
} from './cubie4.js';

export { createSolvedFullState4, getFullStateAfterMoves4 };

const PLASTIC_COLOR = [20, 22, 26];
const MUTED_COLOR = [126, 132, 142];

const FACE_BASES = Object.freeze([
  { dir: 'U', n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] },
  { dir: 'D', n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
  { dir: 'F', n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
  { dir: 'B', n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0] },
  { dir: 'R', n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] },
  { dir: 'L', n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
]);

const DEFAULT_YAW = -0.62;
const DEFAULT_PITCH = 0.48;
const CAMERA_DIST = 9.4; // generous framing for [-2,+2]^3 without clipping corners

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

function moveAngle4(move) {
  const amt = turnAmount4(move);
  if (amt === 1) return -Math.PI / 2;
  if (amt === 2) return -Math.PI;
  return Math.PI / 2;
}

function moveAxisAndLayers4(move) {
  const parsed = parseMove4(move);
  if (!parsed) throw new Error(`Invalid 4x4x4 move: ${move}`);
  const { base } = parsed;
  if (base.length === 1) {
    return { axis: FACE_NORMALS_4[base], dots: [3] };
  }
  if (base[1] === 'w') {
    return { axis: FACE_NORMALS_4[base[0]], dots: [1, 3] };
  }
  return { axis: FACE_NORMALS_4[base[1]], dots: [1] };
}

function moveFaceDir4(move) {
  const parsed = parseMove4(move);
  if (!parsed) return null;
  const { base } = parsed;
  if (base.length === 1) return base;
  return base[1] === 'w' ? base[0] : base[1];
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

function hasBondBetween4(bonds, a, b) {
  const id = bondBetweenCubies4(a, b);
  return id >= 0 && getBit4(bonds, id);
}

/**
 * Draw crisp world-space face-orientation medallions (U/D/F/B/R/L) at the
 * center of each visible 4x4x4 face. Because 4x4x4 has no fixed center cubies,
 * anchoring each badge to its spatial face direction keeps orientation clear
 * even on Centers-stage previews, after wide/inner turns, or while orbiting.
 */
function drawSpatialFaceBadges4(
  ctx,
  cam,
  lightDir,
  cx,
  cy,
  focal,
  { mutedFullDirs = null, compactDirs = null, activeFaceDir = null } = {},
) {
  const BADGE_DIST = 2.025;
  for (let f = 0; f < FACE_BASES.length; f++) {
    const { dir, n, u, v } = FACE_BASES[f];
    const faceCenter = scale3(n, BADGE_DIST);
    const toCam = [
      cam.camPos[0] - faceCenter[0],
      cam.camPos[1] - faceCenter[1],
      cam.camPos[2] - faceCenter[2],
    ];
    const facing = dot(n, normalize(toCam));
    if (facing <= 0.20) continue;

    const alpha = facing >= 0.38 ? 1 : (facing - 0.20) / 0.18;
    const pCtr = projectPoint(faceCenter, cam, cx, cy, focal);
    const pU = projectPoint(add3(faceCenter, u), cam, cx, cy, focal);
    const pV = projectPoint(add3(faceCenter, v), cam, cx, cy, focal);
    const unitPx = Math.max(
      Math.hypot(pU[0] - pCtr[0], pU[1] - pCtr[1]),
      Math.hypot(pV[0] - pCtr[0], pV[1] - pCtr[1]),
    );

    let r;
    if (mutedFullDirs && mutedFullDirs.has(dir)) {
      r = Math.max(7.2, Math.min(9.6, unitPx * 0.37));
    } else if (compactDirs && compactDirs.has(dir)) {
      r = Math.max(5.8, Math.min(7.4, unitPx * 0.28));
    } else {
      r = Math.max(7.0, Math.min(10.5, unitPx * 0.26));
    }

    const shade = 0.80 + 0.20 * Math.max(0, dot(n, lightDir));
    const fill = shadeRgb(FACE_COLORS[dir], shade);
    const isActive = activeFaceDir === dir;

    ctx.save();
    ctx.globalAlpha = alpha;

    if (isActive) {
      ctx.beginPath();
      ctx.arc(pCtr[0], pCtr[1], r + 2.2, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(pCtr[0], pCtr[1], r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = isActive ? '#111827' : 'rgba(20, 22, 26, 0.82)';
    ctx.lineWidth = isActive ? 1.8 : 1.3;
    ctx.stroke();

    const fontSize = Math.max(8, Math.min(12.5, r * 1.24));
    ctx.font = `700 ${fontSize.toFixed(1)}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = dir === 'U' || dir === 'D' || dir === 'L' ? '#111827' : '#ffffff';
    ctx.fillText(dir, pCtr[0], pCtr[1] + 0.45);

    ctx.restore();
  }
}

/**
 * Draw a static (non-turning) 3D bandaged 4x4x4 cube using face-first planar drawing.
 */
function drawStaticCube4FaceFirst(
  ctx,
  cubies,
  bonds,
  {
    yaw,
    pitch,
    cx,
    cy,
    focal,
    dimUntouched = false,
    highlightHomeKeys = null,
    showFaceLabels = true,
    activeFaceDir = null,
  },
) {
  const cam = makeCameraFrame(yaw, pitch);
  const lightDir = normalize(
    add3(scale3(cam.forward, -0.78), add3(scale3(cam.up, 0.45), scale3(cam.right, 0.32))),
  );

  const byPos = new Map();
  for (let i = 0; i < cubies.length; i++) {
    const c = cubies[i];
    byPos.set(`${c.pos[0]},${c.pos[1]},${c.pos[2]}`, c);
  }

  const FACE_DIST = 2.0;
  const LIFT = 2.004;
  const STICKER = 0.415;
  const OVERLAP = 0.34;
  const mutedFullDirs = dimUntouched ? new Set() : null;
  const compactDirs = dimUntouched ? new Set() : null;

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

    // 1. Single dark-plastic background for the entire 4x4 face
    const plastic = shadeRgb(PLASTIC_COLOR, shade);
    drawQuad(ctx, rectOnPlane(FACE_DIST, -2.0, 2.0, -2.0, 2.0), plastic, cam, cx, cy, focal, plastic, 1.0);

    // Integer cubie position of slot (iu, iv) in {-3,-1,+1,+3}^2 on this face
    const slotPos = (iu, iv) => add3(scale3(n, 3), add3(scale3(u, iu), scale3(v, iv)));
    const mutedFill = shadeRgb(MUTED_COLOR, shade);

    const isSlotMuted = (iu, iv) => {
      if (!dimUntouched) return false;
      const p = slotPos(iu, iv);
      const cubie = byPos.get(`${p[0]},${p[1]},${p[2]}`);
      if (!cubie) return true;
      if (highlightHomeKeys) {
        return !highlightHomeKeys.has(`${cubie.home[0]},${cubie.home[1]},${cubie.home[2]}`);
      }
      return isCubieSolved4(cubie);
    };

    const slotColor = (iu, iv) => {
      if (isSlotMuted(iu, iv)) return mutedFill;
      const p = slotPos(iu, iv);
      const cubie = byPos.get(`${p[0]},${p[1]},${p[2]}`);
      const code = cubie ? cubie.stickers[dir] : dir;
      return shadeRgb(FACE_COLORS[code], shade);
    };

    // 2. Draw all 16 base stickers
    for (let ui = 0; ui < 4; ui++) {
      const iu = COORDS_4[ui];
      const su = iu * 0.5;
      for (let vi = 0; vi < 4; vi++) {
        const iv = COORDS_4[vi];
        const sv = iv * 0.5;
        const fill = slotColor(iu, iv);
        drawQuad(
          ctx,
          rectOnPlane(LIFT, su - STICKER, su + STICKER, sv - STICKER, sv + STICKER),
          fill,
          cam,
          cx,
          cy,
          focal,
        );
      }
    }

    // 3. Continuous cross-seam bridges along U (between COORDS_4[ui] and COORDS_4[ui+1])
    for (let ui = 0; ui < 3; ui++) {
      const iu = COORDS_4[ui];
      const iuNext = COORDS_4[ui + 1];
      const su = iu * 0.5;
      for (let vi = 0; vi < 4; vi++) {
        const iv = COORDS_4[vi];
        const sv = iv * 0.5;
        const pA = slotPos(iu, iv);
        const pB = slotPos(iuNext, iv);
        if (!hasBondBetween4(bonds, pA, pB)) continue;
        const fill = slotColor(iu, iv);
        drawQuad(
          ctx,
          rectOnPlane(LIFT, su + OVERLAP, su + 1 - OVERLAP, sv - STICKER, sv + STICKER),
          fill,
          cam,
          cx,
          cy,
          focal,
        );
      }
    }

    // 4. Continuous cross-seam bridges along V (between COORDS_4[vi] and COORDS_4[vi+1])
    for (let ui = 0; ui < 4; ui++) {
      const iu = COORDS_4[ui];
      const su = iu * 0.5;
      for (let vi = 0; vi < 3; vi++) {
        const iv = COORDS_4[vi];
        const ivNext = COORDS_4[vi + 1];
        const sv = iv * 0.5;
        const pA = slotPos(iu, iv);
        const pB = slotPos(iu, ivNext);
        if (!hasBondBetween4(bonds, pA, pB)) continue;
        const fill = slotColor(iu, iv);
        drawQuad(
          ctx,
          rectOnPlane(LIFT, su - STICKER, su + STICKER, sv + OVERLAP, sv + 1 - OVERLAP),
          fill,
          cam,
          cx,
          cy,
          focal,
        );
      }
    }

    // 5. Continuous 2x2 interior corner fills when all 4 bonds of a 2x2 square exist
    for (let ui = 0; ui < 3; ui++) {
      const iu = COORDS_4[ui];
      const iuNext = COORDS_4[ui + 1];
      const su = iu * 0.5;
      for (let vi = 0; vi < 3; vi++) {
        const iv = COORDS_4[vi];
        const ivNext = COORDS_4[vi + 1];
        const sv = iv * 0.5;
        const p00 = slotPos(iu, iv);
        const p10 = slotPos(iuNext, iv);
        const p01 = slotPos(iu, ivNext);
        const p11 = slotPos(iuNext, ivNext);
        if (
          hasBondBetween4(bonds, p00, p10) &&
          hasBondBetween4(bonds, p00, p01) &&
          hasBondBetween4(bonds, p10, p11) &&
          hasBondBetween4(bonds, p01, p11)
        ) {
          const fill = slotColor(iu, iv);
          drawQuad(
            ctx,
            rectOnPlane(LIFT, su + OVERLAP, su + 1 - OVERLAP, sv + OVERLAP, sv + 1 - OVERLAP),
            fill,
            cam,
            cx,
            cy,
            focal,
          );
        }
      }
    }

    if (dimUntouched) {
      const allCentersMuted =
        isSlotMuted(-1, -1) &&
        isSlotMuted(1, -1) &&
        isSlotMuted(-1, 1) &&
        isSlotMuted(1, 1);
      if (allCentersMuted) mutedFullDirs.add(dir);
      else compactDirs.add(dir);
    }
  }

  if (dimUntouched || showFaceLabels) {
    drawSpatialFaceBadges4(ctx, cam, lightDir, cx, cy, focal, {
      mutedFullDirs,
      compactDirs,
      activeFaceDir,
    });
  }
}

function bestCameraForMovedCubies4(cubies, highlightHomeKeys = null) {
  let sx = 0, sy = 0, sz = 0, count = 0;
  for (let i = 0; i < cubies.length; i++) {
    const c = cubies[i];
    const match = highlightHomeKeys
      ? highlightHomeKeys.has(`${c.home[0]},${c.home[1]},${c.home[2]}`)
      : !isCubieSolved4(c);
    if (match) {
      sx += c.pos[0];
      sy += c.pos[1];
      sz += c.pos[2];
      count++;
    }
  }
  if (count === 0 && highlightHomeKeys) {
    return bestCameraForMovedCubies4(cubies, null);
  }
  if (count === 0) return { yaw: DEFAULT_YAW, pitch: DEFAULT_PITCH };

  const ox = sx + 0.05 >= 0 ? 1 : -1;
  const oy = sy + 0.05 >= 0 ? 1 : -1;
  const oz = sz + 0.05 >= 0 ? 1 : -1;
  const negYaw = Math.atan2(ox * 0.72, oz);
  return {
    yaw: -negYaw,
    pitch: oy > 0 ? DEFAULT_PITCH : -DEFAULT_PITCH,
  };
}

/**
 * Lightweight, click-draggable 3D bandaged 4x4x4 cube preview widget.
 */
export function attachDraggableCube3D4(
  canvas,
  stateOrCubies,
  bonds,
  {
    width = 126,
    height = 112,
    dimUntouched = false,
    highlightHomeKeys = null,
    showFaceLabels = true,
  } = {},
) {
  let cubies = Array.isArray(stateOrCubies) ? stateOrCubies : stateOrCubies.cubies;
  let activeHighlightKeys = highlightHomeKeys;
  let labelsVisible = showFaceLabels;
  let initialCam = dimUntouched
    ? bestCameraForMovedCubies4(cubies, activeHighlightKeys)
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
    drawStaticCube4FaceFirst(ctx, cubies, bonds, {
      yaw,
      pitch,
      cx: width / 2,
      cy: height / 2,
      focal: Math.min(width, height) * 1.44,
      dimUntouched,
      highlightHomeKeys: activeHighlightKeys,
      showFaceLabels: labelsVisible,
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
    setShowFaceLabels(show) {
      labelsVisible = Boolean(show);
      render();
    },
    setState(nextState, { highlightHomeKeys: nextHighlight, recenter = false } = {}) {
      cubies = Array.isArray(nextState) ? nextState : nextState.cubies;
      if (nextHighlight !== undefined) {
        activeHighlightKeys = nextHighlight;
      }
      if (recenter && dimUntouched) {
        initialCam = bestCameraForMovedCubies4(cubies, activeHighlightKeys);
        yaw = initialCam.yaw;
        pitch = initialCam.pitch;
      }
      render();
    },
  };
}

// --- Animated Layer-Turn Drawing (Cube3DPlayer4) ---

function drawCubiePlastic4(ctx, cubie, animAxis, animAngle, cam, lightDir, cx, cy, focal) {
  const pos = scale3(cubie.pos, 0.5);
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
    drawQuad(ctx, [p00, p10, p11, p01], plastic, cam, cx, cy, focal, plastic, 0.75);
  }
}

function drawSlabStickersSeamless4(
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
  const baseRgbFor = (c, code) => {
    if (!dimUntouched) return FACE_COLORS[code];
    const muted = highlightHomeKeys
      ? !highlightHomeKeys.has(`${c.home[0]},${c.home[1]},${c.home[2]}`)
      : isCubieSolved4(c);
    return muted ? MUTED_COLOR : FACE_COLORS[code];
  };

  const STICKER = 0.415;
  const LIFT = 0.504;
  const OVERLAP = 0.34;

  for (let f = 0; f < FACE_BASES.length; f++) {
    const { dir, n, u, v } = FACE_BASES[f];
    const worldN = animAxis ? rotateAroundAxis(n, animAxis, animAngle) : n;
    const faceRef = xform(scale3(n, 2.0));
    const toCam = [
      cam.camPos[0] - faceRef[0],
      cam.camPos[1] - faceRef[1],
      cam.camPos[2] - faceRef[2],
    ];
    if (dot(worldN, toCam) <= 0) continue;

    const shade = 0.78 + 0.22 * Math.max(0, dot(worldN, lightDir));

    const rectOnCubie = (intPos, u0, u1, v0, v1) => {
      const pos = scale3(intPos, 0.5);
      return [
        xform(add3(pos, add3(scale3(n, LIFT), add3(scale3(u, u0), scale3(v, v0))))),
        xform(add3(pos, add3(scale3(n, LIFT), add3(scale3(u, u1), scale3(v, v0))))),
        xform(add3(pos, add3(scale3(n, LIFT), add3(scale3(u, u1), scale3(v, v1))))),
        xform(add3(pos, add3(scale3(n, LIFT), add3(scale3(u, u0), scale3(v, v1))))),
      ];
    };

    for (let i = 0; i < group.length; i++) {
      const c = group[i];
      const code = c.stickers[dir];
      if (!code) continue;
      const fill = shadeRgb(baseRgbFor(c, code), shade);
      drawQuad(ctx, rectOnCubie(c.pos, -STICKER, STICKER, -STICKER, STICKER), fill, cam, cx, cy, focal);
    }

    // Continuous cross-seam bridges within this slab (step-2 integer neighbors!)
    const u2 = scale3(u, 2);
    const v2 = scale3(v, 2);
    for (let i = 0; i < group.length; i++) {
      const c = group[i];
      const code = c.stickers[dir];
      if (!code) continue;
      const fill = shadeRgb(baseRgbFor(c, code), shade);

      const pU = add3(c.pos, u2);
      const cU = byPos.get(`${pU[0]},${pU[1]},${pU[2]}`);
      if (cU && hasBondBetween4(bonds, c.pos, pU)) {
        drawQuad(ctx, rectOnCubie(c.pos, OVERLAP, 1 - OVERLAP, -STICKER, STICKER), fill, cam, cx, cy, focal);
      }

      const pV = add3(c.pos, v2);
      const cV = byPos.get(`${pV[0]},${pV[1]},${pV[2]}`);
      if (cV && hasBondBetween4(bonds, c.pos, pV)) {
        drawQuad(ctx, rectOnCubie(c.pos, -STICKER, STICKER, OVERLAP, 1 - OVERLAP), fill, cam, cx, cy, focal);
      }

      if (cU && cV && hasBondBetween4(bonds, c.pos, pU) && hasBondBetween4(bonds, c.pos, pV)) {
        const pUV = add3(pU, v2);
        if (
          byPos.has(`${pUV[0]},${pUV[1]},${pUV[2]}`) &&
          hasBondBetween4(bonds, pU, pUV) &&
          hasBondBetween4(bonds, pV, pUV)
        ) {
          drawQuad(ctx, rectOnCubie(c.pos, OVERLAP, 1 - OVERLAP, OVERLAP, 1 - OVERLAP), fill, cam, cx, cy, focal);
        }
      }
    }
  }
}

/**
 * Interactive 3D bandaged 4x4x4 cube canvas + algorithm player.
 */
export class Cube3DPlayer4 {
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
    this.cubies = createSolvedFullState4().cubies;

    this.moves = [];
    this.stepIndex = 0;

    this.playing = false;
    this.speed = 1;
    this.showFaceLabels = options.showFaceLabels !== false;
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

  setShowFaceLabels(show) {
    this.showFaceLabels = Boolean(show);
    this.render();
  }

  setBaseShape(bondBits) {
    this.pause();
    this.anim = null;
    this.baseBonds = bondBits;
    this.currentBonds = bondBits;
    this.cubies = createSolvedFullState4().cubies;
    this.stepIndex = 0;
    this._notifyStep();
    this.render();
  }

  setAlgorithm(moves, { autoplay = false } = {}) {
    this.pause();
    this.anim = null;
    this.moves = Array.isArray(moves) ? moves.slice() : [];
    this.currentBonds = this.baseBonds;
    this.cubies = createSolvedFullState4().cubies;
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
    this.cubies = createSolvedFullState4().cubies;
    this.currentBonds = this.baseBonds;
    for (let i = 0; i < clamped; i++) {
      const m = this.moves[i];
      applyMoveToCubies4(this.cubies, m);
      this.currentBonds = doTurn4(this.currentBonds, m);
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
    this._startMoveAnim(oppositeTurn4(prevMove), -1);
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
    if (this.playing) this.pause();
    else this.play();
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
    applyMoveToCubies4(this.cubies, move);
    this.currentBonds = doTurn4(this.currentBonds, move);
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

    if (!this.anim) {
      drawStaticCube4FaceFirst(ctx, this.cubies, this.currentBonds, {
        yaw: this.yaw,
        pitch: this.pitch,
        cx,
        cy,
        focal,
        dimUntouched: this.dimUntouched,
        highlightHomeKeys: this.highlightHomeKeys,
        showFaceLabels: this.showFaceLabels,
      });
      ctx.restore();
      return;
    }

    const t = Math.max(0, Math.min(1, (now - this.anim.startTime) / this.anim.duration));
    const { axis: animAxis, dots } = moveAxisAndLayers4(this.anim.move);
    const animAngle = easeInOutCubic(t) * moveAngle4(this.anim.move);
    const cam = makeCameraFrame(this.yaw, this.pitch);
    const lightDir = normalize(
      add3(scale3(cam.forward, -0.78), add3(scale3(cam.up, 0.45), scale3(cam.right, 0.32))),
    );

    const drawSlab = (group, rotating) => {
      if (group.length === 0) return;
      const axis = rotating ? animAxis : null;
      const angle = rotating ? animAngle : 0;
      const items = group.map((cubie) => {
        const wpos = scale3(cubie.pos, 0.5);
        const center = rotating ? rotateAroundAxis(wpos, animAxis, animAngle) : wpos;
        const dx = center[0] - cam.camPos[0];
        const dy = center[1] - cam.camPos[1];
        const dz = center[2] - cam.camPos[2];
        return { cubie, distSq: dx * dx + dy * dy + dz * dz };
      });
      items.sort((a, b) => b.distSq - a.distSq);

      for (let i = 0; i < items.length; i++) {
        drawCubiePlastic4(ctx, items[i].cubie, axis, angle, cam, lightDir, cx, cy, focal);
      }
      drawSlabStickersSeamless4(ctx, group, axis, angle, this.currentBonds, cam, lightDir, cx, cy, focal, {
        dimUntouched: this.dimUntouched,
        highlightHomeKeys: this.highlightHomeKeys,
      });
    };

    // Partition into up to 3 slabs along animAxis: back (< minD), moving (in dots), front (> maxD)
    const minD = Math.min(...dots);
    const maxD = Math.max(...dots);
    const back = [];
    const moving = [];
    const front = [];
    for (let i = 0; i < this.cubies.length; i++) {
      const c = this.cubies[i];
      const d = dot(c.pos, animAxis);
      if (d < minD) back.push(c);
      else if (d > maxD) front.push(c);
      else moving.push(c);
    }

    const camSide = dot(cam.camPos, animAxis);
    if (camSide >= 0) {
      drawSlab(back, false);
      drawSlab(moving, true);
      drawSlab(front, false);
    } else {
      drawSlab(front, false);
      drawSlab(moving, true);
      drawSlab(back, false);
    }

    if (this.dimUntouched || this.showFaceLabels) {
      let mutedFullDirs = null;
      let compactDirs = null;
      if (this.dimUntouched) {
        mutedFullDirs = new Set();
        compactDirs = new Set();
        const byPos = new Map();
        for (let i = 0; i < this.cubies.length; i++) {
          const c = this.cubies[i];
          byPos.set(`${c.pos[0]},${c.pos[1]},${c.pos[2]}`, c);
        }
        const isMutedAt = (p) => {
          const cubie = byPos.get(`${p[0]},${p[1]},${p[2]}`);
          if (!cubie) return true;
          if (this.highlightHomeKeys) {
            return !this.highlightHomeKeys.has(`${cubie.home[0]},${cubie.home[1]},${cubie.home[2]}`);
          }
          return isCubieSolved4(cubie);
        };
        for (let f = 0; f < FACE_BASES.length; f++) {
          const { dir, n, u, v } = FACE_BASES[f];
          const slotPos = (iu, iv) => add3(scale3(n, 3), add3(scale3(u, iu), scale3(v, iv)));
          const allCentersMuted =
            isMutedAt(slotPos(-1, -1)) &&
            isMutedAt(slotPos(1, -1)) &&
            isMutedAt(slotPos(-1, 1)) &&
            isMutedAt(slotPos(1, 1));
          if (allCentersMuted) mutedFullDirs.add(dir);
          else compactDirs.add(dir);
        }
      }
      drawSpatialFaceBadges4(ctx, cam, lightDir, cx, cy, focal, {
        mutedFullDirs,
        compactDirs,
        activeFaceDir: this.dimUntouched ? null : moveFaceDir4(this.anim.move),
      });
    }

    ctx.restore();
  }
}
