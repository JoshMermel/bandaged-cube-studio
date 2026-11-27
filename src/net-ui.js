// Interactive SVG net component for a bandaged 3x3x3 cube.
//
// Pure geometry data (NET_FACES) is exported separately so unit tests can
// verify bond placement against src/cube.js without needing a DOM.

import { NET_FACES, getBit, toggleBit } from './cube.js';
import { FACE_HEX_COLORS } from './cubie.js';
import { stickerToCubie } from './symmetry.js';

export { NET_FACES };

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Render a compact, non-interactive 2D sticker net SVG showing the post-alg
 * state of all 54 stickers (with bonded seams hidden, optional dimming of
 * unchanged stickers, and optional center-orientation tick marks).
 */
export function renderMiniNetSVG(
  stateOrCubies,
  bonds,
  { dimSolved = true, trackCenters = false } = {},
) {
  const cubies = Array.isArray(stateOrCubies) ? stateOrCubies : stateOrCubies.cubies;
  const centerOri =
    trackCenters && !Array.isArray(stateOrCubies) ? stateOrCubies.centerOri : null;

  const byPos = new Map();
  for (let i = 0; i < cubies.length; i++) {
    const c = cubies[i];
    byPos.set(`${c.pos[0]},${c.pos[1]},${c.pos[2]}`, c);
  }

  const CELL = 10;
  const FACE = CELL * 3; // 30
  const GAP = 2;
  const PAD = 3;
  const width = PAD * 2 + FACE * 4 + GAP * 3;
  const height = PAD * 2 + FACE * 3 + GAP * 2;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    class: 'mini-net-svg',
    role: 'img',
    'aria-label': 'Post-algorithm 6-face sticker state',
  });

  for (const def of NET_FACES) {
    const fx = PAD + def.col * (FACE + GAP);
    const fy = PAD + def.row * (FACE + GAP);

    // Draw each of the 9 stickers colored by the piece currently at that slot
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const coord = stickerToCubie(def.face, r, c);
        const cubie = byPos.get(`${coord[0]},${coord[1]},${coord[2]}`);
        const faceCode = cubie ? cubie.stickers[def.face] : def.face;
        const isCenter = r === 1 && c === 1;
        const centerRotated = isCenter && centerOri && centerOri[def.face] !== 0;
        const isSolvedPiece =
          !centerRotated &&
          (!cubie ||
            (cubie.pos[0] === cubie.home[0] &&
              cubie.pos[1] === cubie.home[1] &&
              cubie.pos[2] === cubie.home[2] &&
              faceCode === def.face));

        svg.appendChild(
          svgEl('rect', {
            x: fx + c * CELL,
            y: fy + r * CELL,
            width: CELL,
            height: CELL,
            fill: FACE_HEX_COLORS[faceCode] || '#cccccc',
            opacity: dimSolved && isSolvedPiece ? '0.28' : '1',
          }),
        );
      }
    }

    // Draw ONLY unbonded internal seams
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 2; c++) {
        if (getBit(bonds, def.vEdges[r][c])) continue;
        const x = fx + (c + 1) * CELL;
        svg.appendChild(
          svgEl('line', {
            x1: x,
            y1: fy + r * CELL,
            x2: x,
            y2: fy + (r + 1) * CELL,
            stroke: '#1b222c',
            'stroke-width': 0.9,
          }),
        );
      }
    }

    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 3; c++) {
        if (getBit(bonds, def.hEdges[r][c])) continue;
        const y = fy + (r + 1) * CELL;
        svg.appendChild(
          svgEl('line', {
            x1: fx + c * CELL,
            y1: y,
            x2: fx + (c + 1) * CELL,
            y2: y,
            stroke: '#1b222c',
            'stroke-width': 0.9,
          }),
        );
      }
    }

    // Center lock mark if bonded to core
    if (getBit(bonds, def.centerBond)) {
      const cx = fx + CELL;
      const cy = fy + CELL;
      svg.appendChild(
        svgEl('line', {
          x1: cx + 2.5,
          y1: cy + 2.5,
          x2: cx + CELL - 2.5,
          y2: cy + CELL - 2.5,
          stroke: '#111827',
          'stroke-width': 1.2,
        }),
      );
      svg.appendChild(
        svgEl('line', {
          x1: cx + CELL - 2.5,
          y1: cy + 2.5,
          x2: cx + 2.5,
          y2: cy + CELL - 2.5,
          stroke: '#111827',
          'stroke-width': 1.2,
        }),
      );
    }

    // Center orientation tick (0=up, 1=right, 2=down, 3=left)
    if (centerOri) {
      const ori = centerOri[def.face] || 0;
      const mx = fx + CELL * 1.5;
      const my = fy + CELL * 1.5;
      const dx = ori === 1 ? 3.8 : ori === 3 ? -3.8 : 0;
      const dy = ori === 0 ? -3.8 : ori === 2 ? 3.8 : 0;
      svg.appendChild(
        svgEl('line', {
          x1: mx,
          y1: my,
          x2: mx + dx,
          y2: my + dy,
          stroke: ori === 0 ? 'rgba(17, 24, 39, 0.35)' : '#111827',
          'stroke-width': ori === 0 ? 1.0 : 1.5,
          'stroke-linecap': 'round',
        }),
      );
    }

    // Outer face border
    svg.appendChild(
      svgEl('rect', {
        x: fx,
        y: fy,
        width: FACE,
        height: FACE,
        fill: 'none',
        stroke: '#1b222c',
        'stroke-width': 1.1,
      }),
    );
  }

  return svg;
}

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

    this._render();
    this._syncAll();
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

  _registerBondGroup(bondId, group) {
    let list = this.bondGroups.get(bondId);
    if (!list) {
      list = [];
      this.bondGroups.set(bondId, list);
    }
    list.push(group);

    group.addEventListener('click', () => this._toggleBond(bondId));
    group.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        this._toggleBond(bondId);
      }
    });
    group.addEventListener('pointerenter', () => this._setHover(bondId, true));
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
    const HIT = 14;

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
        tabindex: '0',
        role: 'button',
        'aria-label': `Lock ${def.face} center to core (bond ${def.centerBond})`,
      });

      centerGroup.appendChild(
        svgEl('rect', {
          x: cx + 3,
          y: cy + 3,
          width: CELL - 6,
          height: CELL - 6,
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

      this._registerBondGroup(def.centerBond, centerGroup);
      faceGroup.appendChild(centerGroup);

      // Vertical seams (3 rows x 2 columns)
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 2; c++) {
          const bondId = def.vEdges[r][c];
          const x = fx + (c + 1) * CELL;
          const y1 = fy + r * CELL;
          const y2 = y1 + CELL;

          const g = svgEl('g', {
            class: 'bond-control seam-control',
            tabindex: '0',
            role: 'button',
            'aria-label': `${def.face} face bond ${bondId}`,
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
              y: y1 + 3,
              width: HIT,
              height: CELL - 6,
              class: 'bond-hit',
            }),
          );

          this._registerBondGroup(bondId, g);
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

          const g = svgEl('g', {
            class: 'bond-control seam-control',
            tabindex: '0',
            role: 'button',
            'aria-label': `${def.face} face bond ${bondId}`,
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
              x: x1 + 3,
              y: y - HIT / 2,
              width: CELL - 6,
              height: HIT,
              class: 'bond-hit',
            }),
          );

          this._registerBondGroup(bondId, g);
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

    this.container.replaceChildren(svg);
  }
}
