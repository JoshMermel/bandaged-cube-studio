// Interactive SVG net component for a bandaged 4x4x4 cube (108 unique surface bonds).
// Matches the exact visual style and API of src/net-ui.js (CubeNet).

import { NET_FACES_4, getBit4, setBit4, stickerToCubie4, toggleBit4 } from './cube4.js';
import { cubieSlotName4 } from './cubie4.js';

export { NET_FACES_4 };

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

/**
 * Interactive SVG 4x4x4 cube net widget.
 * Holds a 108-bit BigInt state and notifies `onChange(newState)` on user toggle.
 */
export class CubeNet4 {
  constructor(container, { initialState = 0n, onChange = null, label = 'Bandaged 4×4×4 cube' } = {}) {
    this.container = container;
    this.state = initialState;
    this.onChange = onChange;
    this.label = label;
    this.bondGroups = new Map();
    this.controls = [];
    this.activeControlIdx = 0;

    // Drag-to-paint seam state
    this._paintTarget = null; // null | boolean (true = bond, false = unbond)
    this._paintDirty = false;
    this._onWindowPointerUp = () => {
      if (this._paintTarget !== null) {
        this._paintTarget = null;
        if (this._paintDirty && this.onChange) {
          this._paintDirty = false;
          this.onChange(this.state);
        }
      }
    };

    this._render();
    this._syncAll();
    if (typeof window !== 'undefined') {
      window.addEventListener('pointerup', this._onWindowPointerUp);
      window.addEventListener('pointercancel', this._onWindowPointerUp);
    }
  }

  destroy() {
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointerup', this._onWindowPointerUp);
      window.removeEventListener('pointercancel', this._onWindowPointerUp);
    }
  }

  getState() {
    return this.state;
  }

  setState(newState, { silent = false } = {}) {
    if (this.state === newState) return;
    this.state = newState;
    this._syncAll();
    if (!silent && this.onChange) {
      this.onChange(this.state);
    }
  }

  _toggleBond(bondId) {
    this.state = toggleBit4(this.state, bondId);
    this._syncBond(bondId);
    if (this.onChange) {
      this.onChange(this.state);
    }
  }

  _setBondQuiet(bondId, val) {
    if (getBit4(this.state, bondId) === val) return;
    this.state = setBit4(this.state, bondId, val);
    this._syncBond(bondId);
    this._paintDirty = true;
  }

  _setActiveControl(idx, { focus = false } = {}) {
    if (idx < 0 || idx >= this.controls.length) return;
    const prev = this.controls[this.activeControlIdx];
    if (prev) prev.el.setAttribute('tabindex', '-1');
    this.activeControlIdx = idx;
    const next = this.controls[idx];
    next.el.setAttribute('tabindex', '0');
    if (focus) next.el.focus();
  }

  _moveFocusByArrow(fromIdx, key) {
    const cur = this.controls[fromIdx];
    if (!cur) return;
    let dxDir = 0;
    let dyDir = 0;
    if (key === 'ArrowRight') dxDir = 1;
    else if (key === 'ArrowLeft') dxDir = -1;
    else if (key === 'ArrowDown') dyDir = 1;
    else if (key === 'ArrowUp') dyDir = -1;
    else return;

    let bestIdx = -1;
    let bestScore = Infinity;
    for (let i = 0; i < this.controls.length; i++) {
      if (i === fromIdx) continue;
      const cand = this.controls[i];
      const dx = cand.cx - cur.cx;
      const dy = cand.cy - cur.cy;
      const along = dx * dxDir + dy * dyDir;
      if (along <= 1) continue;
      const perp = Math.abs(dx * dyDir - dy * dxDir);
      const score = along + perp * 2.5;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx !== -1) {
      this._setActiveControl(bestIdx, { focus: true });
    }
  }

  _registerBondGroup(bondId, group, cx, cy) {
    let list = this.bondGroups.get(bondId);
    if (!list) {
      list = [];
      this.bondGroups.set(bondId, list);
    }
    list.push(group);

    const ctrlIdx = this.controls.length;
    this.controls.push({ el: group, cx, cy });
    group.setAttribute('tabindex', ctrlIdx === 0 ? '0' : '-1');
    group.setAttribute('data-seam-bond', String(bondId));

    group.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      this._setActiveControl(ctrlIdx);
      const nextVal = !getBit4(this.state, bondId);
      this._paintTarget = nextVal;
      this._paintDirty = false;
      this._setBondQuiet(bondId, nextVal);
    });
    group.addEventListener('focus', () => {
      if (this.activeControlIdx !== ctrlIdx) {
        this._setActiveControl(ctrlIdx);
      }
    });
    group.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this._toggleBond(bondId);
      } else if (
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight'
      ) {
        e.preventDefault();
        this._moveFocusByArrow(ctrlIdx, e.key);
      } else if (e.key === 'Home') {
        e.preventDefault();
        this._setActiveControl(0, { focus: true });
      } else if (e.key === 'End') {
        e.preventDefault();
        this._setActiveControl(this.controls.length - 1, { focus: true });
      }
    });
    group.addEventListener('pointerenter', () => {
      this._setHover(bondId, true);
      if (this._paintTarget !== null) {
        this._setBondQuiet(bondId, this._paintTarget);
      }
    });
    group.addEventListener('pointerleave', () => this._setHover(bondId, false));
  }

  _setHover(bondId, hovered) {
    const groups = this.bondGroups.get(bondId);
    if (!groups) return;
    for (const g of groups) {
      g.classList.toggle('is-hovered', hovered);
    }
  }

  _syncBond(bondId) {
    const bonded = getBit4(this.state, bondId);
    const groups = this.bondGroups.get(bondId);
    if (!groups) return;
    for (const g of groups) {
      g.classList.toggle('is-bonded', bonded);
      g.setAttribute('aria-pressed', String(bonded));
    }
  }

  _syncAll() {
    for (const bondId of this.bondGroups.keys()) {
      this._syncBond(bondId);
    }
  }

  _render() {
    const CELL = 23;
    const FACE_SIZE = CELL * 4; // 92
    const GAP = 4;
    const PAD = 6;
    const HIT = 14;

    const width = PAD * 2 + FACE_SIZE * 4 + GAP * 3;
    const height = PAD * 2 + FACE_SIZE * 3 + GAP * 2;

    const svg = svgEl('svg', {
      viewBox: `0 0 ${width} ${height}`,
      class: 'cube-net-svg cube-net-4-svg',
      role: 'group',
      'aria-label': this.label,
    });

    for (const def of NET_FACES_4) {
      const fx = PAD + def.col * (FACE_SIZE + GAP);
      const fy = PAD + def.row * (FACE_SIZE + GAP);

      const faceGroup = svgEl('g', { class: `cube-face ${def.colorClass}` });

      // Continuous face background
      faceGroup.appendChild(
        svgEl('rect', {
          x: fx,
          y: fy,
          width: FACE_SIZE,
          height: FACE_SIZE,
          rx: 2,
          class: 'face-bg',
        }),
      );

      // Vertical seams (4 rows x 3 columns)
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 3; c++) {
          const bondId = def.vEdges[r][c];
          const x = fx + (c + 1) * CELL;
          const y1 = fy + r * CELL;
          const y2 = y1 + CELL;
          const pieceA = cubieSlotName4(stickerToCubie4(def.face, r, c));
          const pieceB = cubieSlotName4(stickerToCubie4(def.face, r, c + 1));

          const g = svgEl('g', {
            class: 'bond-control seam-control',
            role: 'button',
            'aria-label': `${def.face} face: bond ${pieceA} and ${pieceB}`,
          });

          g.appendChild(
            svgEl('line', {
              x1: x,
              y1: y1,
              x2: x,
              y2: y2,
              class: 'bond-line',
            }),
          );
          g.appendChild(
            svgEl('rect', {
              x: x - HIT / 2,
              y: y1 + 2,
              width: HIT,
              height: CELL - 4,
              class: 'bond-hit',
            }),
          );

          this._registerBondGroup(bondId, g, x, (y1 + y2) / 2);
          faceGroup.appendChild(g);
        }
      }

      // Horizontal seams (3 rows x 4 columns)
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 4; c++) {
          const bondId = def.hEdges[r][c];
          const y = fy + (r + 1) * CELL;
          const x1 = fx + c * CELL;
          const x2 = x1 + CELL;
          const pieceA = cubieSlotName4(stickerToCubie4(def.face, r, c));
          const pieceB = cubieSlotName4(stickerToCubie4(def.face, r + 1, c));

          const g = svgEl('g', {
            class: 'bond-control seam-control',
            role: 'button',
            'aria-label': `${def.face} face: bond ${pieceA} and ${pieceB}`,
          });

          g.appendChild(
            svgEl('line', {
              x1: x1,
              y1: y,
              x2: x2,
              y2: y,
              class: 'bond-line',
            }),
          );
          g.appendChild(
            svgEl('rect', {
              x: x1 + 2,
              y: y - HIT / 2,
              width: CELL - 4,
              height: HIT,
              class: 'bond-hit',
            }),
          );

          this._registerBondGroup(bondId, g, (x1 + x2) / 2, y);
          faceGroup.appendChild(g);
        }
      }

      // Crisp outer border on top
      faceGroup.appendChild(
        svgEl('rect', {
          x: fx,
          y: fy,
          width: FACE_SIZE,
          height: FACE_SIZE,
          rx: 2,
          class: 'face-border',
        }),
      );

      // Non-interactive centered face badge drawn cleanly above the center crosshair
      const badgeGroup = svgEl('g', { class: 'face-badge-4' });
      badgeGroup.appendChild(
        svgEl('circle', {
          cx: fx + FACE_SIZE / 2,
          cy: fy + FACE_SIZE / 2,
          r: 8.5,
          class: 'face-badge-4-bg',
        }),
      );
      const faceLabel = svgEl('text', {
        x: fx + FACE_SIZE / 2,
        y: fy + FACE_SIZE / 2 + 0.6,
        class: 'face-label face-label-4',
      });
      faceLabel.textContent = def.face;
      badgeGroup.appendChild(faceLabel);
      faceGroup.appendChild(badgeGroup);

      svg.appendChild(faceGroup);
    }

    svg.addEventListener('pointermove', (e) => {
      if (this._paintTarget === null || e.pointerType === 'mouse') return;
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const seam = el?.closest?.('[data-seam-bond]');
      if (seam) this._setBondQuiet(Number(seam.getAttribute('data-seam-bond')), this._paintTarget);
    });

    this.container.replaceChildren(svg);
  }
}
