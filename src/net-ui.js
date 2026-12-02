// Interactive SVG net component for a bandaged 3x3x3 cube.
//
// Pure geometry data (NET_FACES) is exported separately so unit tests can
// verify bond placement against src/cube.js without needing a DOM.

import { NET_FACES, getBit, setBit, toggleBit } from './cube.js';
import { cubieSlotName } from './cubie.js';
import { stickerToCubie } from './symmetry.js';

export { NET_FACES };

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

/**
 * Interactive SVG cube net widget.
 * Holds a 54-bit BigInt state and notifies `onChange(newState)` on user toggle.
 */
export class CubeNet {
  constructor(container, { initialState = 0n, onChange = null, label = 'Bandaged cube' } = {}) {
    this.container = container;
    this.state = initialState;
    this.onChange = onChange;
    this.label = label;

    // Direct map from bond index (0..53) -> array of SVG group elements.
    // Eliminates repeated DOM queries and keeps paired edge-corner seams in sync.
    this.bondGroups = new Map();
    // Ordered list of focusable SVG controls ({ el, cx, cy }) for roving tabindex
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
    this.state = toggleBit(this.state, bondId);
    this._syncBond(bondId);
    if (this.onChange) {
      this.onChange(this.state);
    }
  }

  _setBondQuiet(bondId, val) {
    if (getBit(this.state, bondId) === val) return;
    this.state = setBit(this.state, bondId, val);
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
      // Prefer controls closely aligned with the chosen direction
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

  _registerBondGroup(bondId, group, cx, cy, { isSeam = true } = {}) {
    let list = this.bondGroups.get(bondId);
    if (!list) {
      list = [];
      this.bondGroups.set(bondId, list);
    }
    list.push(group);

    const ctrlIdx = this.controls.length;
    this.controls.push({ el: group, cx, cy });
    group.setAttribute('tabindex', ctrlIdx === 0 ? '0' : '-1');

    if (isSeam) {
      group.setAttribute('data-seam-bond', String(bondId));
      group.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        this._setActiveControl(ctrlIdx);
        const nextVal = !getBit(this.state, bondId);
        this._paintTarget = nextVal;
        this._paintDirty = false;
        this._setBondQuiet(bondId, nextVal);
      });
      group.addEventListener('pointerenter', () => {
        this._setHover(bondId, true);
        if (this._paintTarget !== null) {
          this._setBondQuiet(bondId, this._paintTarget);
        }
      });
      group.addEventListener('pointerleave', () => this._setHover(bondId, false));
    } else {
      group.addEventListener('click', () => {
        this._setActiveControl(ctrlIdx);
        this._toggleBond(bondId);
      });
      group.addEventListener('pointerenter', () => this._setHover(bondId, true));
      group.addEventListener('pointerleave', () => this._setHover(bondId, false));
    }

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
  }

  _setHover(bondId, hovered) {
    const groups = this.bondGroups.get(bondId);
    if (!groups) return;
    for (const g of groups) {
      g.classList.toggle('is-hovered', hovered);
    }
  }

  _syncBond(bondId) {
    const bonded = getBit(this.state, bondId);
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
    const CELL = 30;
    const FACE_SIZE = CELL * 3; // 90
    const GAP = 4;
    const PAD = 6;
    const HIT = 16;

    const width = PAD * 2 + FACE_SIZE * 4 + GAP * 3;
    const height = PAD * 2 + FACE_SIZE * 3 + GAP * 2;

    const svg = svgEl('svg', {
      viewBox: `0 0 ${width} ${height}`,
      class: 'cube-net-svg',
      role: 'group',
      'aria-label': this.label,
    });

    for (const def of NET_FACES) {
      const fx = PAD + def.col * (FACE_SIZE + GAP);
      const fy = PAD + def.row * (FACE_SIZE + GAP);

      const faceGroup = svgEl('g', { class: `cube-face ${def.colorClass}` });

      // Face background rectangle (stickers share a continuous fill when bonded)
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

      // Center-core lock button (middle sticker)
      const cx = fx + CELL;
      const cy = fy + CELL;
      const centerGroup = svgEl('g', {
        class: 'bond-control center-control',
        role: 'button',
        'aria-label': `Lock ${def.face} center to core`,
      });

      centerGroup.appendChild(
        svgEl('rect', {
          x: cx + 2,
          y: cy + 2,
          width: CELL - 4,
          height: CELL - 4,
          rx: 4,
          class: 'center-hit',
        }),
      );

      const faceLabel = svgEl('text', {
        x: cx + CELL / 2,
        y: cy + CELL / 2 + 1,
        class: 'face-label',
      });
      faceLabel.textContent = def.face;
      centerGroup.appendChild(faceLabel);

      // Crisp X mark shown when center is bonded to core
      const lockMark = svgEl('g', { class: 'center-lock-mark' });
      lockMark.appendChild(
        svgEl('line', {
          x1: cx + 7,
          y1: cy + 7,
          x2: cx + CELL - 7,
          y2: cy + CELL - 7,
        }),
      );
      lockMark.appendChild(
        svgEl('line', {
          x1: cx + CELL - 7,
          y1: cy + 7,
          x2: cx + 7,
          y2: cy + CELL - 7,
        }),
      );
      centerGroup.appendChild(lockMark);

      this._registerBondGroup(def.centerBond, centerGroup, cx + CELL / 2, cy + CELL / 2, {
        isSeam: false,
      });
      faceGroup.appendChild(centerGroup);

      // Vertical seams (3 rows x 2 columns)
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 2; c++) {
          const bondId = def.vEdges[r][c];
          const x = fx + (c + 1) * CELL;
          const y1 = fy + r * CELL;
          const y2 = y1 + CELL;
          const pieceA = cubieSlotName(stickerToCubie(def.face, r, c));
          const pieceB = cubieSlotName(stickerToCubie(def.face, r, c + 1));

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

      // Horizontal seams (2 rows x 3 columns)
      for (let r = 0; r < 2; r++) {
        for (let c = 0; c < 3; c++) {
          const bondId = def.hEdges[r][c];
          const y = fy + (r + 1) * CELL;
          const x1 = fx + c * CELL;
          const x2 = x1 + CELL;
          const pieceA = cubieSlotName(stickerToCubie(def.face, r, c));
          const pieceB = cubieSlotName(stickerToCubie(def.face, r + 1, c));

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

      // Outer border drawn last so corners stay crisp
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
