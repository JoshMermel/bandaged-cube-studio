// Application controller for Bandaged Cube Studio.
// Shared solved puzzle at the top feeds both:
//   1. Restore Shape (cubeshape shortest-path solver + 3D step player)
//   2. Solving Guide (auto-synthesized, stage-ordered structured sequences)

import {
  FACES,
  canDoTurn,
  doTurn,
  explorerUrl,
  formatCubeHex,
  getUnblockedFaces,
  invertSequence,
  parseCubeHex,
  popcount,
  simplifySequence,
  twizzleUrl,
} from './cube.js';
import {
  Cube3DPlayer,
  attachDraggableCube3D,
  createSolvedState,
  getStateAfterMoves,
} from './cube3d.js';
import { conjugateCubeState } from './cubie.js';
import { curateStages, formatStageHeadline } from './guide.js';
import { CubeNet } from './net-ui.js';
import { analyzeShapespace } from './solver.js';
import {
  CUBE_SYMMETRIES,
  applySymmetryToExpr,
  applySymmetryToSequence,
  buildPieceNameSymMap,
  describeCubeSymmetries,
} from './symmetry.js';

const EXPLORER_MAX_STATES = 500;

class WorkerRunner {
  constructor() {
    this.worker = null;
    this.requestId = 0;
    this.activeReject = null;
  }

  _ensureWorker() {
    if (!this.worker) {
      this.worker = new Worker(new URL('./worker.js', import.meta.url), {
        type: 'module',
      });
    }
    return this.worker;
  }

  cancel() {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    if (this.activeReject) {
      const reject = this.activeReject;
      this.activeReject = null;
      reject(new DOMException('Search cancelled', 'AbortError'));
    }
  }

  run(type, payload, onProgress = null) {
    if (this.activeReject) {
      this.cancel();
    }

    const worker = this._ensureWorker();
    const id = ++this.requestId;

    return new Promise((resolve, reject) => {
      this.activeReject = reject;

      worker.onmessage = (event) => {
        const msg = event.data;
        if (msg.id !== id) return;
        if (msg.type === 'progress') {
          if (onProgress) onProgress(msg.progress);
        } else if (msg.type === 'result') {
          this.activeReject = null;
          resolve(msg.result);
        } else if (msg.type === 'error') {
          this.activeReject = null;
          reject(new Error(msg.error));
        }
      };

      worker.onerror = (err) => {
        this.activeReject = null;
        this.worker = null;
        reject(new Error(err.message || 'Worker error'));
      };

      worker.postMessage({ id, type, payload });
    });
  }
}

/**
 * Wires a cube net + B L U R D F face-turn buttons + hex input + Copy + Clear.
 */
function createCubeEditor({
  netEl,
  turnsEl,
  hexInputEl,
  copyBtnEl,
  clearBtnEl,
  label,
  initialState = 0n,
  onChange,
}) {
  const turnButtons = new Map();
  for (const face of FACES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'turn-chip';
    btn.textContent = face;
    btn.title = `Turn ${face} CW (Shift+click or right-click for ${face}')`;

    btn.addEventListener('click', (e) => {
      const state = net.getState();
      if (!canDoTurn(state, face)) return;
      net.setState(doTurn(state, e.shiftKey ? `${face}'` : face));
    });

    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const state = net.getState();
      if (!canDoTurn(state, face)) return;
      net.setState(doTurn(state, `${face}'`));
    });

    turnButtons.set(face, btn);
    turnsEl.appendChild(btn);
  }

  function syncChrome(state) {
    hexInputEl.value = formatCubeHex(state);
    hexInputEl.classList.remove('is-invalid');
    for (const face of FACES) {
      turnButtons.get(face).disabled = !canDoTurn(state, face);
    }
  }

  const net = new CubeNet(netEl, {
    initialState,
    label,
    onChange: (state) => {
      syncChrome(state);
      if (onChange) onChange(state);
    },
  });

  function commitHexInput() {
    const parsed = parseCubeHex(hexInputEl.value);
    if (parsed === null) {
      hexInputEl.classList.add('is-invalid');
      return;
    }
    hexInputEl.classList.remove('is-invalid');
    if (parsed !== net.getState()) {
      net.setState(parsed);
    } else {
      hexInputEl.value = formatCubeHex(parsed);
    }
  }

  hexInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitHexInput();
      hexInputEl.blur();
    }
  });
  hexInputEl.addEventListener('blur', commitHexInput);
  hexInputEl.addEventListener('input', () => {
    const parsed = parseCubeHex(hexInputEl.value);
    hexInputEl.classList.toggle('is-invalid', hexInputEl.value.trim() !== '' && parsed === null);
  });

  copyBtnEl.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(formatCubeHex(net.getState()));
      copyBtnEl.textContent = 'Copied';
      setTimeout(() => {
        copyBtnEl.textContent = 'Copy';
      }, 1000);
    } catch {
      hexInputEl.select();
    }
  });

  clearBtnEl.addEventListener('click', () => {
    net.setState(0n);
  });

  syncChrome(net.getState());

  return {
    getState: () => net.getState(),
    setState: (state, opts) => {
      net.setState(state, opts);
      syncChrome(net.getState());
    },
  };
}

function createPlayerUI({
  canvasEl,
  resetCamBtn,
  tokensEl,
  controlsEl,
  btnStart,
  btnPrev,
  btnPlay,
  btnNext,
  btnEnd,
  speedSelect,
  stepLabelEl,
  twizzleLinkEl,
}) {
  let currentMoves = [];

  const player = new Cube3DPlayer(canvasEl, {
    onStepChange: ({ stepIndex, totalSteps, playing }) => {
      btnPlay.textContent = playing ? '⏸ Pause' : '▶ Play';
      stepLabelEl.textContent = `${stepIndex} / ${totalSteps}`;

      const chips = tokensEl.children;
      for (let i = 0; i < chips.length; i++) {
        chips[i].classList.toggle('is-done', i < stepIndex);
        chips[i].classList.toggle('is-current', i === stepIndex && stepIndex < totalSteps);
      }
    },
  });

  resetCamBtn.addEventListener('click', () => player.resetCamera());
  btnStart.addEventListener('click', () => player.goToStep(0));
  btnPrev.addEventListener('click', () => player.stepBackward());
  btnPlay.addEventListener('click', () => player.togglePlay());
  btnNext.addEventListener('click', () => player.stepForward());
  btnEnd.addEventListener('click', () => player.goToStep(currentMoves.length));
  speedSelect.addEventListener('change', () => player.setSpeed(speedSelect.value));

  function setBaseShape(bondBits) {
    player.setBaseShape(bondBits);
  }

  function loadAlgorithm(moves) {
    currentMoves = Array.isArray(moves) ? moves.slice() : [];
    tokensEl.replaceChildren();

    if (currentMoves.length === 0) {
      tokensEl.hidden = true;
      controlsEl.hidden = true;
      twizzleLinkEl.hidden = true;
      player.setAlgorithm([], { autoplay: false });
      return;
    }

    currentMoves.forEach((move, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'move-token';
      btn.textContent = move;
      btn.title = `Jump after move ${idx + 1} (${move})`;
      btn.addEventListener('click', () => player.goToStep(idx + 1));
      tokensEl.appendChild(btn);
    });

    tokensEl.hidden = false;
    controlsEl.hidden = false;
    twizzleLinkEl.href = twizzleUrl(currentMoves);
    twizzleLinkEl.hidden = false;

    player.setAlgorithm(currentMoves, { autoplay: false });
  }

  return { player, setBaseShape, loadAlgorithm };
}

function readUrlState() {
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  return {
    tab: params.get('tab') === 'restore' ? 'restore' : 'guide',
    solved: parseCubeHex(params.get('s') || '') ?? 0n,
    scrambled: parseCubeHex(params.get('c') || '') ?? null,
  };
}

function writeUrlState({ tab, solved, scrambled }) {
  const params = new URLSearchParams();
  params.set('tab', tab);
  if (solved !== 0n) params.set('s', formatCubeHex(solved));
  if (tab === 'restore' && scrambled !== solved) {
    params.set('c', formatCubeHex(scrambled));
  }
  const nextHash = `#${params.toString()}`;
  if (window.location.hash !== nextHash) {
    history.replaceState(null, '', nextHash);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const initial = readUrlState();
  let activeTab = initial.tab;
  let solvedCube = initial.solved;

  // --- Shared Solved Puzzle Editor ---
  const solvedHexBadge = document.getElementById('solved-hex-badge');
  const solvedBrief = document.getElementById('solved-brief');
  const solvedExplorerLink = document.getElementById('solved-explorer-link');
  const solvedToggleBtn = document.getElementById('solved-toggle-btn');
  const solvedEditorEl = document.getElementById('solved-editor');
  const solved3dHost = document.getElementById('solved-3d-host');

  function renderSolvedPreview(state) {
    solvedHexBadge.textContent = formatCubeHex(state);
    const bonds = popcount(state);
    const free = getUnblockedFaces(state).length;
    const shapeStats = analyzeShapespace(state, { maxNodes: EXPLORER_MAX_STATES });
    const shapeText = shapeStats.isExact
      ? ` · ${shapeStats.componentSize} ${shapeStats.componentSize === 1 ? 'shape' : 'shapes'}`
      : '';
    solvedBrief.textContent = `${bonds} ${bonds === 1 ? 'bond' : 'bonds'} · ${free}/6 faces free${shapeText}`;

    const canExplore = shapeStats.isExact && shapeStats.componentSize >= 2;
    solvedExplorerLink.hidden = !canExplore;
    if (canExplore) {
      solvedExplorerLink.href = explorerUrl(state);
    }

    solved3dHost.replaceChildren();
    const canvas = document.createElement('canvas');
    attachDraggableCube3D(canvas, createSolvedState(), state, {
      width: 176,
      height: 152,
      dimUntouched: false,
    });
    solved3dHost.appendChild(canvas);
  }

  solvedToggleBtn.addEventListener('click', () => {
    const collapsed = !solvedEditorEl.hidden;
    solvedEditorEl.hidden = collapsed;
    solvedToggleBtn.textContent = collapsed ? 'edit puzzle' : 'hide editor';
    solvedToggleBtn.setAttribute('aria-expanded', String(!collapsed));
  });

  // --- Tab 1: Restore Shape ---
  const csResultEl = document.getElementById('cs-result');
  const csStatusEl = document.getElementById('cs-status');
  const csCancelBtn = document.getElementById('cs-cancel-btn');
  const csRunner = new WorkerRunner();
  let csTimer = null;

  const csPlayerUI = createPlayerUI({
    canvasEl: document.getElementById('cs-canvas'),
    resetCamBtn: document.getElementById('cs-reset-cam'),
    tokensEl: document.getElementById('cs-move-tokens'),
    controlsEl: document.getElementById('cs-player-controls'),
    btnStart: document.getElementById('cs-btn-start'),
    btnPrev: document.getElementById('cs-btn-prev'),
    btnPlay: document.getElementById('cs-btn-play'),
    btnNext: document.getElementById('cs-btn-next'),
    btnEnd: document.getElementById('cs-btn-end'),
    speedSelect: document.getElementById('cs-speed'),
    stepLabelEl: document.getElementById('cs-step-label'),
    twizzleLinkEl: document.getElementById('cs-twizzle-link'),
  });

  const csEditor = createCubeEditor({
    netEl: document.getElementById('cs-net'),
    turnsEl: document.getElementById('cs-turns'),
    hexInputEl: document.getElementById('cs-hex'),
    copyBtnEl: document.getElementById('cs-copy'),
    clearBtnEl: document.getElementById('cs-clear'),
    label: 'Current scrambled shape',
    initialState: initial.scrambled ?? 0n,
    onChange: (state) => {
      csPlayerUI.setBaseShape(state);
      scheduleRestoreSolve();
      syncUrl();
    },
  });

  document.getElementById('cs-from-solved').addEventListener('click', () => {
    csEditor.setState(solvedCube);
  });

  csCancelBtn.addEventListener('click', () => {
    clearTimeout(csTimer);
    csRunner.cancel();
    csCancelBtn.hidden = true;
    csStatusEl.textContent = 'cancelled';
  });

  function scheduleRestoreSolve() {
    clearTimeout(csTimer);
    csRunner.cancel();
    csCancelBtn.hidden = true;
    csPlayerUI.loadAlgorithm([]);
    csTimer = setTimeout(runRestoreSolve, 120);
  }

  async function runRestoreSolve() {
    const scrambled = csEditor.getState();
    const target = solvedCube;

    csStatusEl.textContent = 'searching…';
    csCancelBtn.hidden = false;

    try {
      const res = await csRunner.run(
        'cubeshape',
        { cube1: scrambled.toString(), cube2: target.toString() },
        ({ depth, visited }) => {
          csStatusEl.textContent = `depth ${depth} (${visited.toLocaleString()} states)`;
        },
      );

      csCancelBtn.hidden = true;
      if (scrambled !== csEditor.getState() || target !== solvedCube) return;

      csPlayerUI.setBaseShape(scrambled);
      if (res.status === 'equal') {
        csStatusEl.textContent = '';
        csResultEl.textContent = 'Already in solved shape';
        csPlayerUI.loadAlgorithm([]);
      } else if (res.status === 'found') {
        csStatusEl.textContent = `${res.moves.length} ${res.moves.length === 1 ? 'move' : 'moves'}`;
        csResultEl.textContent = res.moves.join(' ');
        csPlayerUI.loadAlgorithm(res.moves);
      } else {
        csStatusEl.textContent = '';
        csResultEl.textContent = res.reason || 'No path found';
        csPlayerUI.loadAlgorithm([]);
      }
    } catch (err) {
      if (err.name === 'AbortError') return;
      csCancelBtn.hidden = true;
      csStatusEl.textContent = '';
      csResultEl.textContent = `Error: ${err.message}`;
      csPlayerUI.loadAlgorithm([]);
    }
  }

  // --- Tab 2: Solving Guide ---
  const guideStatusEl = document.getElementById('guide-status');
  const guideFixedNoteEl = document.getElementById('guide-fixed-note');
  const guidePreviewNoteEl = document.getElementById('guide-preview-note');
  const guideSymNoteEl = document.getElementById('guide-sym-note');
  const guideCancelBtn = document.getElementById('guide-cancel-btn');
  const guideStagesEl = document.getElementById('guide-stages');

  const guideRunner = new WorkerRunner();
  let guideTimer = null;
  let guideData = null;
  let stageOrder = [];
  let guideCubeBuiltFor = null;

  guideCancelBtn.addEventListener('click', () => {
    clearTimeout(guideTimer);
    guideRunner.cancel();
    guideCancelBtn.hidden = true;
    guideStatusEl.textContent = 'Search cancelled.';
  });

  function scheduleGuideBuild() {
    clearTimeout(guideTimer);
    guideRunner.cancel();
    guideCancelBtn.hidden = true;
    guideFixedNoteEl.hidden = true;
    guidePreviewNoteEl.hidden = true;
    guideSymNoteEl.hidden = true;
    guideData = null;
    stageOrder = [];
    guideCubeBuiltFor = null;
    guideStagesEl.replaceChildren();

    if (activeTab !== 'guide') {
      guideStatusEl.textContent = 'Puzzle updated — switch to Solving Guide to generate.';
      return;
    }

    guideStatusEl.textContent = 'Analyzing puzzle…';
    guideTimer = setTimeout(() => runGuideBuild(), 180);
  }

  async function runGuideBuild() {
    const cube = solvedCube;
    guideCancelBtn.hidden = false;
    guideStatusEl.textContent = 'Analyzing puzzle…';

    try {
      const data = await guideRunner.run(
        'guide',
        { cube: cube.toString() },
        ({ detail }) => {
          guideStatusEl.textContent = detail;
        },
      );

      guideCancelBtn.hidden = true;
      if (cube !== solvedCube) return;

      guideData = data;
      guideCubeBuiltFor = cube;
      stageOrder =
        stageOrder.length === data.defaultStageOrder.length &&
        stageOrder.every((k) => data.defaultStageOrder.includes(k))
          ? stageOrder
          : data.defaultStageOrder.slice();

      renderGuide();
    } catch (err) {
      if (err.name === 'AbortError') return;
      guideCancelBtn.hidden = true;
      guideStatusEl.textContent = `Error: ${err.message}`;
    }
  }

  function renderGuide() {
    guideStagesEl.replaceChildren();
    if (!guideData) return;

    if (
      guideData.status === 'locked' ||
      guideData.status === 'trivial' ||
      guideData.status === 'no_loops'
    ) {
      guideStatusEl.textContent = guideData.reason;
      guideFixedNoteEl.hidden = true;
      guidePreviewNoteEl.hidden = true;
      guideSymNoteEl.hidden = true;
      return;
    }

    const stages = curateStages(guideData, stageOrder);
    const totalShown = stages.reduce((acc, s) => acc + s.algorithms.length, 0);

    guideStatusEl.textContent =
      `${stages.length} solving ${stages.length === 1 ? 'stage' : 'stages'} · ` +
      `${totalShown} curated ${totalShown === 1 ? 'sequence' : 'sequences'}`;
    guidePreviewNoteEl.hidden = totalShown === 0;

    const symInfo = describeCubeSymmetries(guideData.autSymIds);
    if (symInfo && totalShown > 0) {
      guideSymNoteEl.textContent = symInfo.summary;
      guideSymNoteEl.hidden = false;
    } else {
      guideSymNoteEl.hidden = true;
    }

    if (guideData.fixedBlockLabels && guideData.fixedBlockLabels.length > 0) {
      guideFixedNoteEl.textContent = `Fixed: ${guideData.fixedBlockLabels.join(', ')}`;
      guideFixedNoteEl.hidden = false;
    } else {
      guideFixedNoteEl.hidden = true;
    }

    const cube = guideData.cubeHex ? BigInt(guideData.cubeHex) : guideCubeBuiltFor;

    stages.forEach((stage, sIdx) => {
      const sec = document.createElement('section');
      sec.className = 'stage-section';

      const header = document.createElement('div');
      header.className = 'stage-header';

      const titleGroup = document.createElement('div');
      titleGroup.className = 'stage-title-group';

      const h3 = document.createElement('h3');
      h3.className = 'stage-title';
      h3.textContent = `Stage ${sIdx + 1}: ${stage.title}`;

      const countSpan = document.createElement('span');
      countSpan.className = 'mono-meta';
      countSpan.textContent = `${stage.movableCount}/${stage.totalCount} movable`;

      titleGroup.append(h3, countSpan);

      const orderCtrl = document.createElement('div');
      orderCtrl.className = 'stage-order-controls';

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'order-btn';
      upBtn.textContent = '↑';
      upBtn.title = 'Solve this stage earlier';
      upBtn.disabled = sIdx === 0;
      upBtn.addEventListener('click', () => {
        const next = stageOrder.slice();
        [next[sIdx - 1], next[sIdx]] = [next[sIdx], next[sIdx - 1]];
        stageOrder = next;
        renderGuide();
      });

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'order-btn';
      downBtn.textContent = '↓';
      downBtn.title = 'Solve this stage later';
      downBtn.disabled = sIdx === stages.length - 1;
      downBtn.addEventListener('click', () => {
        const next = stageOrder.slice();
        [next[sIdx], next[sIdx + 1]] = [next[sIdx + 1], next[sIdx]];
        stageOrder = next;
        renderGuide();
      });

      orderCtrl.append(upBtn, downBtn);
      header.append(titleGroup, orderCtrl);
      sec.appendChild(header);

      if (stage.note) {
        const noteP = document.createElement('p');
        noteP.className = 'stage-note';
        noteP.textContent = stage.note;
        sec.appendChild(noteP);
      }

      if (stage.algorithms.length > 0) {
        const ul = document.createElement('ul');
        ul.className = 'guide-alg-list';

        const buildAlgItem = (alg, isExtra = false) => {
          const li = document.createElement('li');
          li.className = isExtra ? 'guide-alg-item is-extra-alg' : 'guide-alg-item';

          // Left: muted-gray 3D draggable cube highlighting ONLY moved pieces in this stage
          const col3d = document.createElement('div');
          col3d.className = 'alg-3d-col';
          const canvas = document.createElement('canvas');
          const postState = getStateAfterMoves(alg.rawMoves, 1);
          const stageGe = alg.groupEffects[stage.stageKey];
          const stageMetaObj = guideData.stageMeta[stage.stageKey];
          const cubieKeysByName = stageMetaObj?.pieceCubieKeysByName;
          const buildHighlightKeys = (nameMap = null) => {
            const keys = new Set();
            if (stageGe && cubieKeysByName) {
              const addName = (name) => {
                const mapped = nameMap && nameMap[name] ? nameMap[name] : name;
                for (const k of cubieKeysByName[mapped] || []) keys.add(k);
              };
              for (const cyc of stageGe.cycles) {
                for (const name of cyc) addName(name);
              }
              for (const name of stageGe.inPlace) addName(name);
            }
            return keys.size > 0 ? keys : null;
          };
          const preview3d = attachDraggableCube3D(canvas, postState, cube, {
            width: 146,
            height: 124,
            dimUntouched: true,
            highlightHomeKeys: buildHighlightKeys(null),
          });
          col3d.appendChild(canvas);

          // Right: plain-English description + structured notation + invert/mirror/expand/copy
          const colInfo = document.createElement('div');
          colInfo.className = 'alg-info-col';

          const headlineRow = document.createElement('div');
          headlineRow.className = 'alg-headline-row';

          const headline = document.createElement('div');
          headline.className = 'alg-headline';
          headline.textContent = alg.headline;

          const roleTag = document.createElement('span');
          roleTag.className = 'alg-role-tag';
          roleTag.textContent = alg.isPure ? `${alg.tag} · pure` : alg.tag;

          headlineRow.append(headline, roleTag);

          const exprEl = document.createElement('div');
          exprEl.className = 'alg-expr';
          exprEl.textContent = alg.exprText;

          colInfo.append(headlineRow, exprEl);

          if (alg.sideEffectNote) {
            const sideEl = document.createElement('div');
            sideEl.className = 'alg-side-note';
            sideEl.textContent = alg.sideEffectNote;
            colInfo.appendChild(sideEl);
          }

          const actionsRow = document.createElement('div');
          actionsRow.className = 'alg-actions-row';

          // Build deduplicated stage-distinct symmetry variants (identity, proper rotations, mirrors)
          const symVariants = [{ sym: CUBE_SYMMETRIES[0], nameMap: null }];
          const autSymIds = guideData.autSymIds || [];
          if (autSymIds.length > 1 && stageGe && cubieKeysByName) {
            const allStageCubieKeys = new Set();
            for (const keys of Object.values(cubieKeysByName)) {
              for (let i = 0; i < keys.length; i++) allStageCubieKeys.add(keys[i]);
            }
            const stageSig = (st) => {
              const parts = [];
              for (let i = 0; i < st.cubies.length; i++) {
                const c = st.cubies[i];
                const hk = `${c.home[0]},${c.home[1]},${c.home[2]}`;
                if (!allStageCubieKeys.has(hk)) continue;
                const dirs = Object.keys(c.stickers).sort();
                parts.push(`${hk}@${c.pos[0]},${c.pos[1]},${c.pos[2]}:${dirs.map((d) => c.stickers[d]).join('')}`);
              }
              return parts.join('|');
            };
            const seenSigs = new Set([stageSig(postState)]);
            const orderedAuts = autSymIds
              .map((id) => CUBE_SYMMETRIES[id])
              .filter((s) => s && !s.isIdentity)
              .sort((a, b) => Number(a.isMirror) - Number(b.isMirror));
            for (let i = 0; i < orderedAuts.length; i++) {
              const sym = orderedAuts[i];
              // O(26) conjugation of postState avoids re-simulating alg.rawMoves per symmetry
              const sig = stageSig(conjugateCubeState(postState, sym));
              if (seenSigs.has(sig)) continue;
              seenSigs.add(sig);
              symVariants.push({
                sym,
                nameMap: buildPieceNameSymMap(cubieKeysByName, sym),
              });
            }
          }

          let isInverted = false;
          let symIdx = 0;
          let invRawMoves = null;
          const getInvRawMoves = () => {
            if (!invRawMoves) invRawMoves = simplifySequence(invertSequence(alg.rawMoves));
            return invRawMoves;
          };
          const getActiveMoves = () => {
            const baseMoves = isInverted ? getInvRawMoves() : alg.rawMoves;
            const sym = symVariants[symIdx].sym;
            return sym.isIdentity ? baseMoves : applySymmetryToSequence(baseMoves, sym);
          };
          const getActiveExpr = () => {
            const baseExpr = isInverted && alg.invExprText ? alg.invExprText : alg.exprText;
            const sym = symVariants[symIdx].sym;
            return sym.isIdentity ? baseExpr : applySymmetryToExpr(baseExpr, sym);
          };

          const lenSpan = document.createElement('span');
          lenSpan.textContent = `${alg.rawMoves.length}m raw`;
          actionsRow.appendChild(lenSpan);

          let expandBtn = null;
          let rawBox = null;
          const rawStrInit = alg.rawMoves.join(' ');
          const hasStructuredInv =
            Boolean(alg.invExprText) &&
            (alg.invExprText.includes('[') || alg.invExprText.includes('('));
          if (alg.exprText !== rawStrInit || hasStructuredInv) {
            expandBtn = document.createElement('button');
            expandBtn.type = 'button';
            expandBtn.className = 'btn-link';
            expandBtn.textContent = 'expand moves';
            expandBtn.hidden = alg.exprText === rawStrInit;
            expandBtn.addEventListener('click', () => {
              if (!rawBox) return;
              rawBox.hidden = !rawBox.hidden;
              expandBtn.textContent = rawBox.hidden ? 'expand moves' : 'hide moves';
            });
            actionsRow.appendChild(expandBtn);

            rawBox = document.createElement('div');
            rawBox.className = 'alg-raw-box';
            rawBox.hidden = true;
            rawBox.textContent = rawStrInit;
          }

          let twz = null;
          let invertBtn = null;
          let symBtn = null;

          const formatSymBtnLabel = () => {
            const total = symVariants.length;
            if (total === 2) {
              const isMir = symVariants[1].sym.isMirror;
              if (symIdx === 0) return isMir ? 'mirror' : 're-orient';
              return isMir ? 'mirrored' : 're-oriented';
            }
            const curSym = symVariants[symIdx].sym;
            if (symIdx === 0) {
              const hasRot = symVariants.some((v, idx) => idx > 0 && !v.sym.isMirror);
              const hasMir = symVariants.some((v, idx) => idx > 0 && v.sym.isMirror);
              const prefix =
                hasRot && hasMir ? 're-orient / mirror' : hasMir ? 'mirror' : 're-orient';
              return `${prefix} (1/${total})`;
            }
            return `${curSym.isMirror ? 'mirrored' : 'rotated'} (${symIdx + 1}/${total})`;
          };

          const syncCardView = ({ recenter = false } = {}) => {
            const variant = symVariants[symIdx];
            const activeMoves = getActiveMoves();
            const activeRawStr = activeMoves.join(' ');
            const rawExpr = getActiveExpr();
            const activeExpr =
              !rawExpr.includes('[') && !rawExpr.includes('(') ? activeRawStr : rawExpr;
            exprEl.textContent = activeExpr;
            headline.textContent =
              stageGe && stageMetaObj
                ? formatStageHeadline(stageGe, stageMetaObj, isInverted, {
                    nameMap: variant.nameMap,
                    mirrorTwists: variant.sym.isMirror,
                  })
                : isInverted
                  ? alg.invHeadline || alg.headline
                  : alg.headline;
            lenSpan.textContent = `${activeMoves.length}m raw`;
            if (rawBox) {
              rawBox.textContent = activeRawStr;
              const isFlat = activeExpr === activeRawStr;
              if (expandBtn) expandBtn.hidden = isFlat;
              if (isFlat) {
                rawBox.hidden = true;
                if (expandBtn) expandBtn.textContent = 'expand moves';
              }
            }
            if (twz) twz.href = twizzleUrl(activeExpr);
            preview3d.setState(getStateAfterMoves(activeMoves, 1), {
              highlightHomeKeys: buildHighlightKeys(variant.nameMap),
              recenter,
            });
            if (invertBtn) invertBtn.textContent = isInverted ? 'original' : 'invert';
            if (symBtn) symBtn.textContent = formatSymBtnLabel();
          };

          const isStageSelfInverse = alg.isSelfInverse || Boolean(stageGe?.isSelfInverse);
          if (!isStageSelfInverse && alg.invExprText) {
            invertBtn = document.createElement('button');
            invertBtn.type = 'button';
            invertBtn.className = 'btn-link';
            invertBtn.textContent = 'invert';
            invertBtn.title = 'Show the inverse sequence and reversed 3D effect';
            invertBtn.addEventListener('click', () => {
              isInverted = !isInverted;
              syncCardView({ recenter: false });
            });
            actionsRow.appendChild(invertBtn);
          }

          if (symVariants.length > 1) {
            symBtn = document.createElement('button');
            symBtn.type = 'button';
            symBtn.className = 'btn-link';
            symBtn.textContent = formatSymBtnLabel();
            symBtn.title =
              symVariants.length === 2 && symVariants[1].sym.isMirror
                ? 'Show the mirrored sequence and 3D effect'
                : 'Cycle through symmetry-equivalent orientations and mirrors of this sequence';
            symBtn.addEventListener('click', () => {
              symIdx = (symIdx + 1) % symVariants.length;
              syncCardView({ recenter: true });
            });
            actionsRow.appendChild(symBtn);
          }

          const copyBtn = document.createElement('button');
          copyBtn.type = 'button';
          copyBtn.className = 'btn-link';
          copyBtn.textContent = 'copy';
          copyBtn.addEventListener('click', async () => {
            try {
              await navigator.clipboard.writeText(getActiveMoves().join(' '));
              copyBtn.textContent = 'copied';
              setTimeout(() => {
                copyBtn.textContent = 'copy';
              }, 1000);
            } catch {
              // Ignore clipboard errors
            }
          });
          actionsRow.appendChild(copyBtn);

          twz = document.createElement('a');
          twz.href = twizzleUrl(alg.exprText);
          twz.target = '_blank';
          twz.rel = 'noopener noreferrer';
          twz.className = 'btn-link';
          twz.textContent = 'twizzle ↗';
          actionsRow.appendChild(twz);

          colInfo.appendChild(actionsRow);
          if (rawBox) colInfo.appendChild(rawBox);

          li.append(col3d, colInfo);
          return li;
        };

        for (const alg of stage.algorithms) {
          ul.appendChild(buildAlgItem(alg, false));
        }

        sec.appendChild(ul);

        const extras = stage.extraAlgorithms || [];
        if (extras.length > 0) {
          const BATCH = 4;
          let shownExtra = 0;

          const moreRow = document.createElement('div');
          moreRow.className = 'stage-more-row';

          const moreBtn = document.createElement('button');
          moreBtn.type = 'button';
          moreBtn.className = 'btn-flat';

          const hideBtn = document.createElement('button');
          hideBtn.type = 'button';
          hideBtn.className = 'btn-link';
          hideBtn.textContent = 'hide extra';
          hideBtn.hidden = true;

          const syncMoreControls = () => {
            const rem = extras.length - shownExtra;
            if (rem > 0) {
              const step = Math.min(BATCH, rem);
              moreBtn.textContent = `+ show ${step} more (${rem} available)`;
              moreBtn.hidden = false;
            } else {
              moreBtn.hidden = true;
            }
            hideBtn.hidden = shownExtra === 0;
          };

          moreBtn.addEventListener('click', () => {
            const nextEnd = Math.min(extras.length, shownExtra + BATCH);
            for (let i = shownExtra; i < nextEnd; i++) {
              ul.appendChild(buildAlgItem(extras[i], true));
            }
            shownExtra = nextEnd;
            syncMoreControls();
          });

          hideBtn.addEventListener('click', () => {
            ul.querySelectorAll('.is-extra-alg').forEach((el) => el.remove());
            shownExtra = 0;
            syncMoreControls();
          });

          syncMoreControls();
          moreRow.append(moreBtn, hideBtn);
          sec.appendChild(moreRow);
        }
      }

      guideStagesEl.appendChild(sec);
    });
  }

  // --- Wire Solved Cube Editor ---
  createCubeEditor({
    netEl: document.getElementById('solved-net'),
    turnsEl: document.getElementById('solved-turns'),
    hexInputEl: document.getElementById('solved-hex'),
    copyBtnEl: document.getElementById('solved-copy'),
    clearBtnEl: document.getElementById('solved-clear'),
    label: 'Solved bandaged cube',
    initialState: solvedCube,
    onChange: (nextSolved) => {
      solvedCube = nextSolved;
      renderSolvedPreview(nextSolved);
      scheduleRestoreSolve();
      scheduleGuideBuild();
      syncUrl();
    },
  });

  // --- Tabs ---
  const tabRestore = document.getElementById('tab-restore');
  const tabGuide = document.getElementById('tab-guide');
  const panelRestore = document.getElementById('panel-restore');
  const panelGuide = document.getElementById('panel-guide');

  function activateTab(name) {
    activeTab = name;
    const isRestore = name === 'restore';
    tabRestore.classList.toggle('is-active', isRestore);
    tabRestore.setAttribute('aria-selected', String(isRestore));
    tabGuide.classList.toggle('is-active', !isRestore);
    tabGuide.setAttribute('aria-selected', String(!isRestore));
    panelRestore.hidden = !isRestore;
    panelGuide.hidden = isRestore;

    if (isRestore) {
      csPlayerUI.player.render();
    } else if (guideCubeBuiltFor !== solvedCube) {
      scheduleGuideBuild();
    }
    syncUrl();
  }

  tabRestore.addEventListener('click', () => activateTab('restore'));
  tabGuide.addEventListener('click', () => activateTab('guide'));

  function syncUrl() {
    writeUrlState({
      tab: activeTab,
      solved: solvedCube,
      scrambled: csEditor.getState(),
    });
  }

  // Initial render
  renderSolvedPreview(solvedCube);
  csPlayerUI.setBaseShape(csEditor.getState());
  runRestoreSolve();
  activateTab(initial.tab);

  // Register offline-capable network-first service worker (PWA)
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
});
