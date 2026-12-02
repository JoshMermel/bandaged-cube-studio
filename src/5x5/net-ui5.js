// Interactive SVG net component for a bandaged 5x5x5 cube:
//   - 192 unique surface bonds (240 clickable seam segments across 6 faces)
//   - Supports BOTH single clicks AND smooth click-and-drag seam painting so
//     creating larger 5x5x5 blocks (like 3x3x3 blocks or 3x3 centers) is effortless!

import { NET_FACES_5, getBit5, setBit5, toggleBit5 } from './cube5.js';

export { NET_FACES_5 };

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

/**
 * Interactive SVG 5x5x5 cube net widget.
 * Holds a 192-bit BigInt surface-bond state and notifies `onChange(newState)` on user edits.
 */
export class CubeNet5 {
  constructor(container, { initialState = 0n, onChange = null, label = 'Bandaged 5×5×5 cube' } = {}) {
    this.container = container;
    this.state = initialState;
    this.onChange = onChange;
    this.label = label;
    this.bondGroups = new Map();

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
    this.state = toggleBit5(this.state, bondId);
    this._syncBond(bondId);
    if (this.onChange) {
      this.onChange(this.state);
    }
  }

  _setBondQuiet(bondId, val) {
    if (getBit5(this.state, bondId) === val) return;
    this.state = setBit5(this.state, bondId, val);
    this._syncBond(bondId);
    this._paintDirty = true;
  }

  _registerBondGroup(bondId, group, { isSeam = true } = {}) {
    let list = this.bondGroups.get(bondId);
    if (!list) {
      list = [];
      this.bondGroups.set(bondId, list);
    }
    list.push(group);

    if (isSeam) {
      group.setAttribute('data-seam-bond', String(bondId));
      // Pointerdown starts drag-painting seams immediately; single click works identically!
      group.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const nextVal = !getBit5(this.state, bondId);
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
      // Center-core lock button toggles on click
      group.addEventListener('click', () => this._toggleBond(bondId));
      group.addEventListener('pointerenter', () => this._setHover(bondId, true));
      group.addEventListener('pointerleave', () => this._setHover(bondId, false));
    }

    group.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this._toggleBond(bondId);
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
    const bonded = getBit5(this.state, bondId);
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
    const CELL = 19;
    const FACE_SIZE = CELL * 5; // 95
    const GAP = 4;
    const PAD = 6;
    const HIT = 10;

    const width = PAD * 2 + FACE_SIZE * 4 + GAP * 3;
    const height = PAD * 2 + FACE_SIZE * 3 + GAP * 2;

    const svg = svgEl('svg', {
      viewBox: `0 0 ${width} ${height}`,
      class: 'cube-net-svg cube-net-5-svg',
      role: 'group',
      'aria-label': this.label,
    });

    for (const def of NET_FACES_5) {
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

      // Crisp face label on the fixed center sticker (middle sticker r=2, c=2)
      const cx = fx + CELL * 2;
      const cy = fy + CELL * 2;
      const faceLabel = svgEl('text', {
        x: cx + CELL / 2,
        y: cy + CELL / 2 + 0.6,
        class: 'face-label face-label-5',
      });
      faceLabel.textContent = def.face;
      faceGroup.appendChild(faceLabel);

      // Vertical seams (5 rows x 4 columns)
      for (let r = 0; r < 5; r++) {
        for (let c = 0; c < 4; c++) {
          const bondId = def.vEdges[r][c];
          const x = fx + (c + 1) * CELL;
          const y1 = fy + r * CELL;
          const y2 = y1 + CELL;

          const g = svgEl('g', {
            class: 'bond-control seam-control',
            tabindex: '0',
            role: 'button',
            'aria-label': `${def.face} face 5×5 bond ${bondId}`,
          });

          g.appendChild(
            svgEl('line', {
              x1: x,
              y1: y1,
              x2: x,
              y2: y2,
              class: 'bond-line bond-line-5',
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

          this._registerBondGroup(bondId, g, { isSeam: true });
          faceGroup.appendChild(g);
        }
      }

      // Horizontal seams (4 rows x 5 columns)
      for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 5; c++) {
          const bondId = def.hEdges[r][c];
          const y = fy + (r + 1) * CELL;
          const x1 = fx + c * CELL;
          const x2 = x1 + CELL;

          const g = svgEl('g', {
            class: 'bond-control seam-control',
            tabindex: '0',
            role: 'button',
            'aria-label': `${def.face} face 5×5 bond ${bondId}`,
          });

          g.appendChild(
            svgEl('line', {
              x1: x1,
              y1: y,
              x2: x2,
              y2: y,
              class: 'bond-line bond-line-5',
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

          this._registerBondGroup(bondId, g, { isSeam: true });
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
