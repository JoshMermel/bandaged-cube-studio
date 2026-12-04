// Application controller for Bandaged Cube Studio (3x3x3, 4x4x4, and 5x5x5).
// Shared solved puzzle at the top feeds both:
//   1. Restore Shape (cubeshape shortest-path solver + 3D step player)
//   2. Solving Guide (auto-synthesized, stage-ordered structured sequences)

import { buildFinderCatalog } from './alg-finder.js';
import {
  doTurn,
  expandSlicesToOuterMoves,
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

import {
  doTurn4,
  formatCubeHex4,
  getUnblockedCuts4,
  invertSequence4,
  parseCubeHex4,
  popcount4,
  simplifySequence4,
  twizzleUrl4,
} from './4x4/cube4.js';
import {
  Cube3DPlayer4,
  attachDraggableCube3D4,
  createSolvedFullState4,
  getFullStateAfterMoves4,
} from './4x4/cube3d4.js';
import { conjugateFullState4 } from './4x4/cubie4.js';
import { curateStages4, formatStageHeadline4 } from './4x4/guide4.js';
import { CubeNet4 } from './4x4/net-ui4.js';
import { analyzeShapespace4 } from './4x4/solver4.js';
import {
  CUBE_SYMMETRIES_4,
  applySymmetryToExpr4,
  applySymmetryToSequence4,
  buildPieceNameSymMap4,
  describeCubeSymmetries4,
} from './4x4/symmetry4.js';

import {
  doTurn5,
  formatCubeHex5,
  getUnblockedCuts5,
  invertSequence5,
  parseCubeHex5,
  popcount5,
  simplifySequence5,
  twizzleUrl5,
} from './5x5/cube5.js';
import {
  Cube3DPlayer5,
  attachDraggableCube3D5,
  createSolvedFullState5,
  getFullStateAfterMoves5,
} from './5x5/cube3d5.js';
import { conjugateFullState5 } from './5x5/cubie5.js';
import { curateStages5, formatStageHeadline5 } from './5x5/guide5.js';
import { CubeNet5 } from './5x5/net-ui5.js';
import { analyzeShapespace5 } from './5x5/solver5.js';
import {
  CUBE_SYMMETRIES_5,
  applySymmetryToExpr5,
  applySymmetryToSequence5,
  buildPieceNameSymMap5,
  describeCubeSymmetries5,
} from './5x5/symmetry5.js';

const EXPLORER_MAX_STATES = 500;

const PUZZLES = {
  '3x3': {
    id: '3x3',
    totalCuts: 6,
    cutUnit: 'faces',
    scrambleSteps: 14,
    setupHint:
      'Click or drag across seams on the net to bandage adjacent pieces, click centers to lock them to the core, or paste a hex code. Both tools below automatically use this solved shape.',
    footerNotationHtml:
      'Notation: <code>[A, B]</code> = <code>A B A\' B\'</code>, <code>[A : B]</code> = <code>A B A\'</code>, <code>(A) × k</code> = repeat <code>k</code> times, <code>M/E/S</code> = middle slices, <code>↻</code>/<code>↺</code> = CW/CCW corner twist; <code>U</code> = white (3D) / grey (net).',
    doTurn,
    formatCubeHex,
    parseCubeHex,
    popcount,
    getUnblockedList: getUnblockedFaces,
    invertSequence,
    simplifySequence,
    twizzleUrl,
    explorerUrl,
    analyzeShapespace: (s) => analyzeShapespace(s, { maxNodes: EXPLORER_MAX_STATES }),
    createNet: (el, opts) => new CubeNet(el, opts),
    createPlayer: (canvas, opts) => new Cube3DPlayer(canvas, opts),
    preparePlayerMoves: (moves) => expandSlicesToOuterMoves(moves).moves,
    attachDraggable3D: attachDraggableCube3D,
    createSolvedState,
    getStateAfterMoves,
    conjugateCubeState,
    symmetries: CUBE_SYMMETRIES,
    applySymmetryToSequence,
    applySymmetryToExpr,
    buildPieceNameSymMap,
    describeCubeSymmetries,
    curateStages,
    formatStageHeadline,
  },
  '4x4': {
    id: '4x4',
    totalCuts: 9,
    cutUnit: 'cuts',
    scrambleSteps: 10,
    setupHint:
      'Click or drag across seams on the 4×4 net to bandage adjacent pieces, or paste a 108-bit hex code. Both tools below automatically use this solved shape.',
    footerNotationHtml:
      'Notation: <code>Rw/Uw/Fw</code> = 2-layer wide turns, <code>2R..2B</code> = inner single slices, <code>[A, B]</code> = <code>A B A\' B\'</code>, <code>[A : B]</code> = <code>A B A\'</code>, <code>(A) × k</code> = repeat <code>k</code> times, <code>↻</code>/<code>↺</code> = CW/CCW corner twist. Pieces: <code>UFR</code> corner, <code>UFr</code> wing, <code>Ufr</code> center, <code>U-f</code> 2×1×1 block (lowercase = adjacent faces); <code>U</code> = white (3D) / grey (net).',
    doTurn: doTurn4,
    formatCubeHex: formatCubeHex4,
    parseCubeHex: parseCubeHex4,
    popcount: popcount4,
    getUnblockedList: getUnblockedCuts4,
    invertSequence: invertSequence4,
    simplifySequence: simplifySequence4,
    twizzleUrl: twizzleUrl4,
    explorerUrl: null,
    analyzeShapespace: (s) =>
      analyzeShapespace4(s, { ignoreOrientation: true, maxNodes: EXPLORER_MAX_STATES }),
    createNet: (el, opts) => new CubeNet4(el, opts),
    createPlayer: (canvas, opts) => new Cube3DPlayer4(canvas, opts),
    preparePlayerMoves: (moves) => moves,
    attachDraggable3D: attachDraggableCube3D4,
    createSolvedState: createSolvedFullState4,
    getStateAfterMoves: getFullStateAfterMoves4,
    conjugateCubeState: conjugateFullState4,
    symmetries: CUBE_SYMMETRIES_4,
    applySymmetryToSequence: applySymmetryToSequence4,
    applySymmetryToExpr: applySymmetryToExpr4,
    buildPieceNameSymMap: buildPieceNameSymMap4,
    describeCubeSymmetries: describeCubeSymmetries4,
    curateStages: curateStages4,
    formatStageHeadline: formatStageHeadline4,
  },
  '5x5': {
    id: '5x5',
    totalCuts: 12,
    cutUnit: 'cuts',
    scrambleSteps: 8,
    setupHint:
      'Click or drag across seams on the 5×5 net to bandage adjacent pieces, or paste a 192-bit hex code. Both tools below automatically use this solved shape.',
    footerNotationHtml:
      'Notation: <code>Rw..Bw</code> = 2-layer wide turns, <code>2R..2B</code> = inner single slices, <code>M/E/S</code> = middle slices, <code>[A, B]</code> = <code>A B A\' B\'</code>, <code>[A : B]</code> = <code>A B A\'</code>, <code>(A) × k</code> = repeat <code>k</code> times, <code>↻</code>/<code>↺</code> = CW/CCW corner twist. Pieces: <code>UFR</code> corner, <code>UF</code> midge, <code>UFr</code> wing, <code>Uf</code> +-center, <code>Ufr</code> x-center, <code>U-f</code> block; <code>U</code> = white (3D) / grey (net).',
    doTurn: doTurn5,
    formatCubeHex: formatCubeHex5,
    parseCubeHex: parseCubeHex5,
    popcount: popcount5,
    getUnblockedList: getUnblockedCuts5,
    invertSequence: invertSequence5,
    simplifySequence: simplifySequence5,
    twizzleUrl: twizzleUrl5,
    explorerUrl: null,
    analyzeShapespace: (s) => analyzeShapespace5(s, { maxNodes: EXPLORER_MAX_STATES }),
    createNet: (el, opts) => new CubeNet5(el, opts),
    createPlayer: (canvas, opts) => new Cube3DPlayer5(canvas, opts),
    preparePlayerMoves: (moves) => moves,
    attachDraggable3D: attachDraggableCube3D5,
    createSolvedState: createSolvedFullState5,
    getStateAfterMoves: getFullStateAfterMoves5,
    conjugateCubeState: conjugateFullState5,
    symmetries: CUBE_SYMMETRIES_5,
    applySymmetryToSequence: applySymmetryToSequence5,
    applySymmetryToExpr: applySymmetryToExpr5,
    buildPieceNameSymMap: buildPieceNameSymMap5,
    describeCubeSymmetries: describeCubeSymmetries5,
    curateStages: curateStages5,
    formatStageHeadline: formatStageHeadline5,
  },
};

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

  run(type, payload, onProgress = null, onPartial = null) {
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
        } else if (msg.type === 'partial') {
          if (onPartial) onPartial(msg.result);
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
 * Wires a puzzle-switchable cube net + hex input + Undo + Copy + Clear.
 */
function createCubeEditor({
  netEl,
  hexInputEl,
  applyBtnEl,
  undoBtnEl,
  copyBtnEl,
  clearBtnEl,
  label,
  initialPuzzle,
  initialState = 0n,
  onChange,
}) {
  let P = initialPuzzle;
  let net = null;
  let lastState = initialState;
  const undoStack = [];
  const MAX_UNDO = 60;
  let suppressHistory = false;

  function syncUndoBtn() {
    if (undoBtnEl) undoBtnEl.disabled = undoStack.length === 0;
  }

  function syncApplyBtn() {
    if (!applyBtnEl || !net) return;
    const parsed = P.parseCubeHex(hexInputEl.value);
    const hasPendingValid = parsed !== null && parsed !== net.getState();
    applyBtnEl.hidden = !hasPendingValid;
  }

  function pushUndo(prevState) {
    if (undoStack.length > 0 && undoStack[undoStack.length - 1] === prevState) return;
    undoStack.push(prevState);
    if (undoStack.length > MAX_UNDO) undoStack.shift();
    syncUndoBtn();
  }

  function syncChrome(state) {
    hexInputEl.value = P.formatCubeHex(state);
    hexInputEl.classList.remove('is-invalid');
    if (applyBtnEl) applyBtnEl.hidden = true;
    syncUndoBtn();
  }

  function mountPuzzle(nextPuzzle, nextState) {
    if (net && typeof net.destroy === 'function') {
      net.destroy();
    }
    P = nextPuzzle;
    undoStack.length = 0;
    lastState = nextState;

    net = P.createNet(netEl, {
      initialState: nextState,
      label,
      onChange: (state) => {
        if (!suppressHistory && state !== lastState) {
          pushUndo(lastState);
        }
        lastState = state;
        syncChrome(state);
        if (onChange) onChange(state);
      },
    });
    syncChrome(net.getState());
  }

  function applyState(state, { silent = false, recordHistory = true } = {}) {
    if (state === net.getState()) {
      syncChrome(state);
      return;
    }
    const prev = suppressHistory;
    suppressHistory = !recordHistory;
    try {
      net.setState(state, { silent });
      if (silent) {
        if (recordHistory) pushUndo(lastState);
        lastState = state;
      }
      syncChrome(net.getState());
    } finally {
      suppressHistory = prev;
    }
  }

  function undo() {
    if (undoStack.length === 0) return;
    const prevState = undoStack.pop();
    applyState(prevState, { recordHistory: false });
  }

  if (undoBtnEl) {
    undoBtnEl.addEventListener('click', undo);
  }

  // Support Ctrl+Z / Cmd+Z while focus is within this editor's net/controls
  const scopeEl = netEl.closest('.editor-left, .panel') || netEl;
  scopeEl.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
      if (document.activeElement === hexInputEl) return;
      if (undoStack.length > 0) {
        e.preventDefault();
        undo();
      }
    }
  });

  function commitHexInput() {
    const parsed = P.parseCubeHex(hexInputEl.value);
    if (parsed === null) {
      hexInputEl.classList.add('is-invalid');
      if (applyBtnEl) applyBtnEl.hidden = true;
      return;
    }
    hexInputEl.classList.remove('is-invalid');
    if (applyBtnEl) applyBtnEl.hidden = true;
    if (parsed !== net.getState()) {
      net.setState(parsed);
    } else {
      hexInputEl.value = P.formatCubeHex(parsed);
    }
  }

  if (applyBtnEl) {
    applyBtnEl.addEventListener('click', commitHexInput);
  }
  hexInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitHexInput();
      hexInputEl.blur();
    }
  });
  hexInputEl.addEventListener('blur', commitHexInput);
  hexInputEl.addEventListener('paste', () => {
    setTimeout(() => {
      const parsed = P.parseCubeHex(hexInputEl.value);
      if (parsed !== null) {
        commitHexInput();
      } else {
        hexInputEl.classList.toggle('is-invalid', hexInputEl.value.trim() !== '');
        syncApplyBtn();
      }
    }, 0);
  });
  hexInputEl.addEventListener('input', () => {
    const parsed = P.parseCubeHex(hexInputEl.value);
    hexInputEl.classList.toggle('is-invalid', hexInputEl.value.trim() !== '' && parsed === null);
    syncApplyBtn();
  });

  copyBtnEl.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(P.formatCubeHex(net.getState()));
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

  mountPuzzle(initialPuzzle, initialState);

  return {
    getState: () => net.getState(),
    setState: (state, opts) => applyState(state, opts),
    setPuzzle: (nextPuzzle, nextState) => {
      mountPuzzle(nextPuzzle, nextState);
    },
    undo,
  };
}

function createPlayerUI({
  canvasEl,
  toggleLabelsBtn,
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
  copyAlgBtnEl,
  twizzleLinkEl,
  initialPuzzle,
}) {
  let P = initialPuzzle;
  let currentMoves = [];
  let player = null;
  let showFaceLabels = true;

  function syncLabelsToggle() {
    if (!toggleLabelsBtn) return;
    const supported = Boolean(player && typeof player.setShowFaceLabels === 'function');
    toggleLabelsBtn.hidden = !supported;
    if (supported) {
      toggleLabelsBtn.textContent = showFaceLabels ? 'hide labels' : 'show labels';
    }
  }

  function mountPlayer(nextPuzzle) {
    if (player && typeof player.destroy === 'function') {
      player.destroy();
    }
    P = nextPuzzle;
    player = P.createPlayer(canvasEl, {
      showFaceLabels,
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
    player.setSpeed(speedSelect.value);
    syncLabelsToggle();
  }

  if (toggleLabelsBtn) {
    toggleLabelsBtn.addEventListener('click', () => {
      showFaceLabels = !showFaceLabels;
      player?.setShowFaceLabels?.(showFaceLabels);
      syncLabelsToggle();
    });
  }
  resetCamBtn.addEventListener('click', () => player?.resetCamera());
  btnStart.addEventListener('click', () => player?.goToStep(0));
  btnPrev.addEventListener('click', () => player?.stepBackward());
  btnPlay.addEventListener('click', () => player?.togglePlay());
  btnNext.addEventListener('click', () => player?.stepForward());
  btnEnd.addEventListener('click', () => player?.goToStep(currentMoves.length));
  speedSelect.addEventListener('change', () => player?.setSpeed(speedSelect.value));
  if (copyAlgBtnEl) {
    copyAlgBtnEl.addEventListener('click', async () => {
      if (currentMoves.length === 0) return;
      try {
        await navigator.clipboard.writeText(currentMoves.join(' '));
        copyAlgBtnEl.textContent = 'copied';
        setTimeout(() => {
          copyAlgBtnEl.textContent = 'copy';
        }, 1000);
      } catch {
        // Ignore clipboard errors
      }
    });
  }

  function setBaseShape(bondBits) {
    player?.setBaseShape(bondBits);
  }

  function loadAlgorithm(moves) {
    currentMoves = Array.isArray(moves) ? moves.slice() : [];
    tokensEl.replaceChildren();

    if (currentMoves.length === 0) {
      tokensEl.hidden = true;
      controlsEl.hidden = true;
      if (copyAlgBtnEl) copyAlgBtnEl.hidden = true;
      twizzleLinkEl.hidden = true;
      player?.setAlgorithm([], { autoplay: false });
      return;
    }

    currentMoves.forEach((move, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'move-token';
      btn.textContent = move;
      btn.title = `Jump after move ${idx + 1} (${move})`;
      btn.addEventListener('click', () => player?.goToStep(idx + 1));
      tokensEl.appendChild(btn);
    });

    tokensEl.hidden = false;
    controlsEl.hidden = false;
    if (copyAlgBtnEl) {
      copyAlgBtnEl.textContent = 'copy';
      copyAlgBtnEl.hidden = false;
    }
    twizzleLinkEl.href = P.twizzleUrl(currentMoves);
    twizzleLinkEl.hidden = false;

    player?.setAlgorithm(currentMoves, { autoplay: false });
  }

  mountPlayer(initialPuzzle);

  return {
    getPlayer: () => player,
    setPuzzle: (nextPuzzle, baseShape) => {
      mountPlayer(nextPuzzle);
      setBaseShape(baseShape);
      loadAlgorithm([]);
    },
    setBaseShape,
    loadAlgorithm,
  };
}

function readUrlState() {
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const pVal = params.get('p');
  const puzzleId =
    pVal === '5' || pVal === '5x5'
      ? '5x5'
      : pVal === '4' || pVal === '4x4'
        ? '4x4'
        : '3x3';
  const P = PUZZLES[puzzleId];
  const solved = P.parseCubeHex(params.get('s') || '') ?? 0n;
  const scrambled = P.parseCubeHex(params.get('c') || '') ?? null;
  const rawTab = params.get('tab');
  const tab =
    rawTab === 'restore' ? 'restore' : rawTab === 'finder' ? 'finder' : 'guide';
  return {
    puzzleId,
    tab,
    solved,
    scrambled,
  };
}

function writeUrlState({ puzzleId, tab, solved, scrambled }) {
  const P = PUZZLES[puzzleId];
  const params = new URLSearchParams();
  if (puzzleId === '4x4') params.set('p', '4');
  else if (puzzleId === '5x5') params.set('p', '5');
  params.set('tab', tab);
  if (solved !== 0n) params.set('s', P.formatCubeHex(solved));
  if (scrambled !== solved) {
    params.set('c', P.formatCubeHex(scrambled));
  }
  const nextHash = `#${params.toString()}`;
  if (window.location.hash !== nextHash) {
    history.replaceState(null, '', nextHash);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const initial = readUrlState();
  let activePuzzleId = initial.puzzleId;
  let P = PUZZLES[activePuzzleId];
  let activeTab = initial.tab;
  let solvedCube = initial.solved;

  // Remember each puzzle's solved & scrambled state across switcher toggles
  const savedStateByPuzzle = {
    '3x3': {
      solved: activePuzzleId === '3x3' ? initial.solved : 0n,
      scrambled: activePuzzleId === '3x3' ? (initial.scrambled ?? initial.solved) : 0n,
    },
    '4x4': {
      solved: activePuzzleId === '4x4' ? initial.solved : 0n,
      scrambled: activePuzzleId === '4x4' ? (initial.scrambled ?? initial.solved) : 0n,
    },
    '5x5': {
      solved: activePuzzleId === '5x5' ? initial.solved : 0n,
      scrambled: activePuzzleId === '5x5' ? (initial.scrambled ?? initial.solved) : 0n,
    },
  };

  // --- Puzzle Switcher Controls ---
  const puzzleBtn3 = document.getElementById('puzzle-btn-3x3');
  const puzzleBtn4 = document.getElementById('puzzle-btn-4x4');
  const puzzleBtn5 = document.getElementById('puzzle-btn-5x5');
  const setupHintEl = document.getElementById('setup-hint');
  const footerNotationEl = document.getElementById('footer-notation');
  const csCanvasEl = document.getElementById('cs-canvas');

  // --- Shared Solved Puzzle Editor ---
  const solvedHexBadge = document.getElementById('solved-hex-badge');
  const solvedBrief = document.getElementById('solved-brief');
  const solvedExplorerLink = document.getElementById('solved-explorer-link');
  const solvedToggleBtn = document.getElementById('solved-toggle-btn');
  const solvedEditorEl = document.getElementById('solved-editor');
  const solved3dHost = document.getElementById('solved-3d-host');

  const csScrambleBtn = document.getElementById('cs-scramble');

  function renderSolvedPreview(state) {
    const hexStr = P.formatCubeHex(state);
    solvedHexBadge.textContent = hexStr;
    solvedHexBadge.title = hexStr;
    const bonds = P.popcount(state);
    const freeList = P.getUnblockedList(state);
    const free = freeList.length;
    const freeDetail =
      free > 0 && free < P.totalCuts ? ` (${freeList.join(' ')})` : '';
    const shapeStats = P.analyzeShapespace(state);
    const shapeText = shapeStats.isExact
      ? ` · ${shapeStats.componentSize} ${shapeStats.componentSize === 1 ? 'shape' : 'shapes'}`
      : '';
    const briefText = `${bonds} ${bonds === 1 ? 'bond' : 'bonds'} · ${free}/${P.totalCuts} ${P.cutUnit} free${freeDetail}${shapeText}`;
    solvedBrief.textContent = briefText;
    solvedBrief.title = briefText;

    if (csScrambleBtn) {
      const canScramble =
        free > 0 && (!shapeStats.isExact || shapeStats.componentSize >= 2);
      csScrambleBtn.disabled = !canScramble;
      csScrambleBtn.hidden = !canScramble;
    }

    const canExplore = Boolean(P.explorerUrl) && shapeStats.isExact && shapeStats.componentSize >= 2;
    solvedExplorerLink.hidden = !canExplore;
    if (canExplore) {
      solvedExplorerLink.href = P.explorerUrl(state);
    }

    solved3dHost.replaceChildren();
    const canvas = document.createElement('canvas');
    const isBig = activePuzzleId !== '3x3';
    P.attachDraggable3D(canvas, P.createSolvedState(), state, {
      width: isBig ? 224 : 176,
      height: isBig ? 192 : 152,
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
    toggleLabelsBtn: document.getElementById('cs-toggle-labels'),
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
    copyAlgBtnEl: document.getElementById('cs-copy-alg'),
    twizzleLinkEl: document.getElementById('cs-twizzle-link'),
    initialPuzzle: P,
  });

  const csEditor = createCubeEditor({
    netEl: document.getElementById('cs-net'),
    hexInputEl: document.getElementById('cs-hex'),
    applyBtnEl: document.getElementById('cs-apply'),
    undoBtnEl: document.getElementById('cs-undo'),
    copyBtnEl: document.getElementById('cs-copy'),
    clearBtnEl: document.getElementById('cs-clear'),
    label: 'Current scrambled shape',
    initialPuzzle: P,
    initialState: initial.scrambled ?? initial.solved,
    onChange: (state) => {
      savedStateByPuzzle[activePuzzleId].scrambled = state;
      csPlayerUI.setBaseShape(state);
      scheduleRestoreSolve();
      syncUrl();
    },
  });

  function randomLegalScrambleFrom(baseCube, steps) {
    const mods = ['', "'", '2'];
    let best = baseCube;
    for (let attempt = 0; attempt < 6; attempt++) {
      let cur = baseCube;
      let prevBase = null;
      for (let i = 0; i < steps; i++) {
        const free = P.getUnblockedList(cur);
        if (free.length === 0) break;
        const choices = free.length > 1 && prevBase ? free.filter((c) => c !== prevBase) : free;
        const base = choices[Math.floor(Math.random() * choices.length)];
        const mv = base + mods[Math.floor(Math.random() * 3)];
        cur = P.doTurn(cur, mv);
        prevBase = base;
      }
      best = cur;
      if (cur !== baseCube && cur !== csEditor.getState()) break;
    }
    return best;
  }

  if (csScrambleBtn) {
    csScrambleBtn.addEventListener('click', () => {
      const scrambled = randomLegalScrambleFrom(solvedCube, P.scrambleSteps);
      if (scrambled !== csEditor.getState()) {
        csEditor.setState(scrambled);
      }
    });
  }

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
    const puzzleAtStart = activePuzzleId;
    const scrambled = csEditor.getState();
    const target = solvedCube;

    csStatusEl.textContent = 'searching…';
    csCancelBtn.hidden = false;

    try {
      const res = await csRunner.run(
        'cubeshape',
        {
          puzzle: puzzleAtStart,
          cube1: scrambled.toString(),
          cube2: target.toString(),
        },
        ({ depth, visited }) => {
          csStatusEl.textContent = `depth ${depth} (${visited.toLocaleString()} states)`;
        },
      );

      csCancelBtn.hidden = true;
      if (puzzleAtStart !== activePuzzleId || scrambled !== csEditor.getState() || target !== solvedCube) {
        return;
      }

      csPlayerUI.setBaseShape(scrambled);
      const isRotated = Boolean(res.targetRotIdx && res.targetRotIdx !== 0);
      if (res.status === 'equal') {
        csStatusEl.textContent = '';
        csResultEl.hidden = false;
        csResultEl.textContent = isRotated
          ? 'Already in solved shape (rotated)'
          : 'Already in solved shape';
        csPlayerUI.loadAlgorithm([]);
      } else if (res.status === 'found') {
        const moveText = `${res.moves.length} ${res.moves.length === 1 ? 'move' : 'moves'}`;
        csStatusEl.textContent = isRotated ? `${moveText} · rotated` : moveText;
        csResultEl.hidden = true;
        csResultEl.textContent = '';
        csPlayerUI.loadAlgorithm(res.moves);
      } else {
        csStatusEl.textContent = '';
        csResultEl.hidden = false;
        csResultEl.textContent = res.reason || 'No path found';
        csPlayerUI.loadAlgorithm([]);
      }
    } catch (err) {
      if (err.name === 'AbortError') return;
      csCancelBtn.hidden = true;
      csStatusEl.textContent = '';
      csResultEl.hidden = false;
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
  const GUIDE_CACHE_MAX = 8;
  const guideCache = new Map();
  let guideTimer = null;
  let guideData = null;
  let stageOrder = [];
  let guideCubeBuiltFor = null;
  let guidePuzzleBuiltFor = null;
  let guideCubeBuildingFor = null;
  let guidePuzzleBuildingFor = null;
  let guideRefining = false;
  let guideRefineDetail = '';
  const guideUiState = {
    shownExtraByStage: new Map(),
    cardStateByKey: new Map(),
    activeSetupByStage: new Map(),
  };

  function resetGuideUiState() {
    guideUiState.shownExtraByStage.clear();
    guideUiState.cardStateByKey.clear();
    guideUiState.activeSetupByStage.clear();
  }

  function getCachedGuide(puzzleId, cube) {
    const key = `${puzzleId}:${cube.toString()}`;
    const hit = guideCache.get(key);
    if (!hit) return null;
    // Refresh LRU order
    guideCache.delete(key);
    guideCache.set(key, hit);
    return hit;
  }

  function putCachedGuide(puzzleId, cube, data) {
    const keys = [`${puzzleId}:${cube.toString()}`];
    if (data && data.cubeHex) {
      const closedKey = `${puzzleId}:${BigInt(data.cubeHex).toString()}`;
      if (closedKey !== keys[0]) keys.push(closedKey);
    }
    for (const key of keys) {
      if (guideCache.has(key)) guideCache.delete(key);
      guideCache.set(key, data);
    }
    while (guideCache.size > GUIDE_CACHE_MAX) {
      const oldestKey = guideCache.keys().next().value;
      guideCache.delete(oldestKey);
    }
  }

  guideCancelBtn.addEventListener('click', () => {
    clearTimeout(guideTimer);
    guideRunner.cancel();
    guideCancelBtn.hidden = true;
    guideCubeBuildingFor = null;
    guidePuzzleBuildingFor = null;
    guideRefining = false;
    guideRefineDetail = '';
    if (guideData) {
      renderGuide();
    } else {
      guideStagesEl.style.minHeight = '';
      guideStatusEl.textContent = 'Search cancelled.';
    }
  });

  function scheduleGuideBuild() {
    clearTimeout(guideTimer);
    guideRunner.cancel();
    guideCancelBtn.hidden = true;
    guideCubeBuildingFor = null;
    guidePuzzleBuildingFor = null;
    guideRefining = false;
    guideRefineDetail = '';
    guideFixedNoteEl.hidden = true;
    guidePreviewNoteEl.hidden = true;
    guideSymNoteEl.hidden = true;
    guideData = null;
    stageOrder = [];
    guideCubeBuiltFor = null;
    guidePuzzleBuiltFor = null;
    resetGuideUiState();
    if (activeTab === 'guide') {
      const prevHeight = guideStagesEl.offsetHeight;
      if (prevHeight > 0) {
        guideStagesEl.style.minHeight = `${prevHeight}px`;
      }
    } else {
      guideStagesEl.style.minHeight = '';
    }
    guideStagesEl.replaceChildren();

    if (activeTab === 'restore') {
      guideStatusEl.textContent = 'Puzzle updated — switch to Solving Guide to generate.';
      if (typeof syncFinderCatalog === 'function') syncFinderCatalog();
      return;
    }

    const cached = getCachedGuide(activePuzzleId, solvedCube);
    if (cached) {
      guideData = cached;
      guideCubeBuiltFor = solvedCube;
      guidePuzzleBuiltFor = activePuzzleId;
      stageOrder = cached.defaultStageOrder ? cached.defaultStageOrder.slice() : [];
      renderGuide();
      if (typeof syncFinderCatalog === 'function') syncFinderCatalog();
      return;
    }

    guideCubeBuildingFor = solvedCube;
    guidePuzzleBuildingFor = activePuzzleId;
    guideStatusEl.textContent = 'Analyzing puzzle…';
    if (typeof syncFinderCatalog === 'function') syncFinderCatalog();
    guideTimer = setTimeout(() => runGuideBuild(), 180);
  }

  async function runGuideBuild() {
    const puzzleAtStart = activePuzzleId;
    const cube = solvedCube;

    const cached = getCachedGuide(puzzleAtStart, cube);
    if (cached) {
      guideCancelBtn.hidden = true;
      guideCubeBuildingFor = null;
      guidePuzzleBuildingFor = null;
      guideRefining = false;
      guideRefineDetail = '';
      guideData = cached;
      guideCubeBuiltFor = cube;
      guidePuzzleBuiltFor = puzzleAtStart;
      stageOrder = cached.defaultStageOrder ? cached.defaultStageOrder.slice() : [];
      renderGuide();
      if (typeof syncFinderCatalog === 'function') syncFinderCatalog();
      return;
    }

    const useProgressive = puzzleAtStart === '4x4' || puzzleAtStart === '5x5';
    guideCancelBtn.hidden = false;
    guideCubeBuildingFor = cube;
    guidePuzzleBuildingFor = puzzleAtStart;
    guideRefining = false;
    guideRefineDetail = '';
    guideStatusEl.textContent = 'Analyzing puzzle…';
    if (typeof syncFinderCatalog === 'function') syncFinderCatalog();

    try {
      const data = await guideRunner.run(
        'guide',
        { puzzle: puzzleAtStart, cube: cube.toString(), progressive: useProgressive },
        ({ detail }) => {
          if (puzzleAtStart !== activePuzzleId || cube !== solvedCube) return;
          if (!guideRefining) {
            guideStatusEl.textContent = detail;
            if (activeTab === 'finder' && !guideData) {
              finderStatusEl.textContent = detail;
            }
          } else if (detail) {
            guideRefineDetail = detail.replace(/\.+$/, '').replace(/…$/, '');
            if (guideStatusEl.dataset.baseStatus) {
              guideStatusEl.textContent = `${guideStatusEl.dataset.baseStatus} · refining: ${guideRefineDetail}…`;
            }
          }
        },
        (fastData) => {
          if (puzzleAtStart !== activePuzzleId || cube !== solvedCube) return;
          guideData = fastData;
          guideCubeBuiltFor = cube;
          guidePuzzleBuiltFor = puzzleAtStart;
          stageOrder = fastData.defaultStageOrder ? fastData.defaultStageOrder.slice() : [];
          guideRefining = true;
          guideRefineDetail = '';
          renderGuide();
          if (typeof syncFinderCatalog === 'function') syncFinderCatalog();
        },
      );

      putCachedGuide(puzzleAtStart, cube, data);
      guideCancelBtn.hidden = true;
      guideCubeBuildingFor = null;
      guidePuzzleBuildingFor = null;
      guideRefining = false;
      guideRefineDetail = '';
      if (puzzleAtStart !== activePuzzleId || cube !== solvedCube) return;

      const prevOrder = stageOrder;
      guideData = data;
      guideCubeBuiltFor = cube;
      guidePuzzleBuiltFor = puzzleAtStart;
      stageOrder =
        prevOrder.length === (data.defaultStageOrder?.length || 0) &&
        prevOrder.every((k) => data.defaultStageOrder.includes(k))
          ? prevOrder
          : data.defaultStageOrder
            ? data.defaultStageOrder.slice()
            : [];

      renderGuide();
      if (typeof syncFinderCatalog === 'function') syncFinderCatalog();
    } catch (err) {
      if (err.name === 'AbortError') return;
      guideCancelBtn.hidden = true;
      guideCubeBuildingFor = null;
      guidePuzzleBuildingFor = null;
      guideRefining = false;
      guideRefineDetail = '';
      guideStagesEl.style.minHeight = '';
      guideStatusEl.textContent = `Error: ${err.message}`;
      if (typeof syncFinderCatalog === 'function') syncFinderCatalog();
    }
  }

  const activeGuidePlayers = new Set();

  function destroyGuidePlayers() {
    for (const p of activeGuidePlayers) {
      p.destroy();
    }
    activeGuidePlayers.clear();
  }

  function renderGuide({ focusStageKey = null, focusDir = null } = {}) {
    destroyGuidePlayers();
    guideStagesEl.replaceChildren();
    if (!guideData) {
      guideStagesEl.style.minHeight = '';
      return;
    }

    if (
      guideData.status === 'locked' ||
      guideData.status === 'trivial' ||
      guideData.status === 'no_loops'
    ) {
      guideStagesEl.style.minHeight = '';
      guideStatusEl.textContent = guideData.reason;
      guideFixedNoteEl.hidden = true;
      guidePreviewNoteEl.hidden = true;
      guideSymNoteEl.hidden = true;
      return;
    }

    const stages = P.curateStages(guideData, stageOrder);
    const totalShown = stages.reduce((acc, s) => acc + s.algorithms.length, 0);

    const baseStatus =
      `${stages.length} solving ${stages.length === 1 ? 'stage' : 'stages'} · ` +
      `${totalShown} curated ${totalShown === 1 ? 'sequence' : 'sequences'}`;
    guideStatusEl.dataset.baseStatus = baseStatus;
    guideStatusEl.textContent = guideRefining
      ? `${baseStatus} · refining${guideRefineDetail ? `: ${guideRefineDetail}` : ''}…`
      : baseStatus;
    guidePreviewNoteEl.hidden = totalShown === 0;

    const symInfo = P.describeCubeSymmetries(guideData.autSymIds);
    if (symInfo && totalShown > 0) {
      guideSymNoteEl.textContent = symInfo.summary;
      guideSymNoteEl.hidden = false;
    } else {
      guideSymNoteEl.hidden = true;
    }

    const immov = guideData.immovableBlockLabels || [];
    const uniqueSlot = guideData.fixedInSolvedLabels || [];
    if (immov.length > 0 || uniqueSlot.length > 0) {
      const fixedParts = [];
      if (immov.length > 0) fixedParts.push(`Immovable: ${immov.join(', ')}`);
      if (uniqueSlot.length > 0) fixedParts.push(`Fixed in solved shape: ${uniqueSlot.join(', ')}`);
      guideFixedNoteEl.textContent = fixedParts.join(' · ');
      guideFixedNoteEl.title =
        'Immovable blocks cannot turn at all. Pieces fixed in solved shape can move while scrambled, but only fit one home slot once cubeshape is restored.';
      guideFixedNoteEl.hidden = false;
    } else if (guideData.fixedBlockLabels && guideData.fixedBlockLabels.length > 0) {
      guideFixedNoteEl.textContent = `Fixed: ${guideData.fixedBlockLabels.join(', ')}`;
      guideFixedNoteEl.title = '';
      guideFixedNoteEl.hidden = false;
    } else {
      guideFixedNoteEl.hidden = true;
    }

    const cube = guideData.cubeHex ? BigInt(guideData.cubeHex) : guideCubeBuiltFor;
    const SYMS = P.symmetries;
    let focusTarget = null;

    stages.forEach((stage, sIdx) => {
      const sec = document.createElement('section');
      sec.className = 'stage-section';

      const header = document.createElement('div');
      header.className = 'stage-header';

      const titleGroup = document.createElement('div');
      titleGroup.className = 'stage-title-group';

      const h3 = document.createElement('h3');
      h3.className = 'stage-title';
      h3.textContent = `Stage ${sIdx + 1}: ${stage.title || stage.label}`;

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
      upBtn.setAttribute('aria-label', `Move ${stage.title || stage.label} earlier`);
      upBtn.disabled = sIdx === 0;
      upBtn.addEventListener('click', () => {
        const next = stageOrder.slice();
        [next[sIdx - 1], next[sIdx]] = [next[sIdx], next[sIdx - 1]];
        stageOrder = next;
        renderGuide({ focusStageKey: stage.stageKey, focusDir: 'up' });
      });

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'order-btn';
      downBtn.textContent = '↓';
      downBtn.title = 'Solve this stage later';
      downBtn.setAttribute('aria-label', `Move ${stage.title || stage.label} later`);
      downBtn.disabled = sIdx === stages.length - 1;
      downBtn.addEventListener('click', () => {
        const next = stageOrder.slice();
        [next[sIdx], next[sIdx + 1]] = [next[sIdx + 1], next[sIdx]];
        stageOrder = next;
        renderGuide({ focusStageKey: stage.stageKey, focusDir: 'down' });
      });

      if (focusStageKey && stage.stageKey === focusStageKey) {
        if (focusDir === 'up') {
          focusTarget = upBtn.disabled ? downBtn : upBtn;
        } else {
          focusTarget = downBtn.disabled ? upBtn : downBtn;
        }
      }

      orderCtrl.append(upBtn, downBtn);
      header.append(titleGroup, orderCtrl);
      sec.appendChild(header);

      if (stage.note) {
        const noteP = document.createElement('p');
        noteP.className = 'stage-note';
        noteP.textContent = stage.note;
        sec.appendChild(noteP);
      }

      const setupDetails =
        stage.setupMoveDetails && stage.setupMoveDetails.length > 0
          ? stage.setupMoveDetails
          : (stage.setupMoves || []).map((m) => ({ move: m, effect: '', fullEffect: '', isMulti: false }));

      const stageMetaObjForSetup = guideData.stageMeta[stage.stageKey];
      const stageCubieKeys = stageMetaObjForSetup?.pieceCubieKeysByName || null;
      const pieceNameByHomeKey = new Map();
      if (stageCubieKeys) {
        for (const [pName, keys] of Object.entries(stageCubieKeys)) {
          for (let ki = 0; ki < keys.length; ki++) {
            pieceNameByHomeKey.set(keys[ki], pName);
          }
        }
      }

      const stageCardSyncFns = new Set();
      let activeSetupCache = null;

      const buildSetupNameMap = (invMoves) => {
        if (pieceNameByHomeKey.size === 0) return null;
        const stInv = P.getStateAfterMoves(P.preparePlayerMoves(invMoves), 1);
        const map = {};
        for (let ci = 0; ci < stInv.cubies.length; ci++) {
          const c = stInv.cubies[ci];
          const hk = `${c.home[0]},${c.home[1]},${c.home[2]}`;
          const srcName = pieceNameByHomeKey.get(hk);
          if (!srcName) continue;
          const pk = `${c.pos[0]},${c.pos[1]},${c.pos[2]}`;
          const dstName = pieceNameByHomeKey.get(pk);
          if (dstName) map[srcName] = dstName;
        }
        return map;
      };

      const computeActiveStageSetup = () => {
        const saved = guideUiState.activeSetupByStage.get(stage.stageKey);
        if (!saved || !saved.baseStr) return null;
        const rawBase = saved.baseStr.split(/\s+/).filter(Boolean);
        if (rawBase.length === 0) return null;
        const moves = saved.inverted ? P.invertSequence(rawBase) : rawBase;
        const invMoves = P.invertSequence(moves);
        const label = moves.join(' ');
        const isSelfInv = rawBase.join(' ') === P.invertSequence(rawBase).join(' ');
        return {
          baseStr: saved.baseStr,
          inverted: Boolean(saved.inverted),
          isSelfInv,
          moves,
          invMoves,
          label,
          nameMap: buildSetupNameMap(invMoves),
        };
      };

      // Validate saved setup still belongs to this stage's available pills
      const savedSetupInit = guideUiState.activeSetupByStage.get(stage.stageKey);
      if (savedSetupInit && !setupDetails.some((it) => it.move === savedSetupInit.baseStr)) {
        guideUiState.activeSetupByStage.delete(stage.stageKey);
      }
      activeSetupCache = computeActiveStageSetup();
      const getActiveStageSetup = () => activeSetupCache;

      if (setupDetails.length > 0 || stage.commutatorTip) {
        const tipP = document.createElement('p');
        tipP.className = 'stage-tip';
        if (setupDetails.length > 0) {
          const lbl = document.createElement('span');
          lbl.textContent = 'Useful setup moves [setup : alg]: ';
          lbl.title =
            'Click a setup move to preview [setup : alg] on every sequence below (click again to clear). Even if the setup temporarily moves earlier-stage pieces, undoing it restores them cleanly whenever the sequence leaves earlier stages fixed.';
          tipP.appendChild(lbl);

          const pillBtns = [];
          let setupCtrlWrap = null;
          let invertSetupBtn = null;

          const refreshSetupUI = ({ notifyCards = true } = {}) => {
            activeSetupCache = computeActiveStageSetup();
            for (const { btn, item } of pillBtns) {
              const isAct = Boolean(activeSetupCache && activeSetupCache.baseStr === item.move);
              btn.classList.toggle('is-active', isAct);
              btn.setAttribute('aria-pressed', String(isAct));
              btn.textContent = isAct ? activeSetupCache.label : item.move;
              const baseTitle = item.fullEffect ? `Moves ${item.fullEffect}. ` : '';
              btn.title = isAct
                ? `${baseTitle}Click to turn off [${activeSetupCache.label} : alg] preview`
                : `${baseTitle}Click to preview [${item.move} : alg] on this stage`;
            }
            if (setupCtrlWrap) {
              setupCtrlWrap.hidden = !activeSetupCache;
            }
            if (invertSetupBtn && activeSetupCache) {
              invertSetupBtn.hidden = activeSetupCache.isSelfInv;
              const flipped = P.invertSequence(activeSetupCache.moves).join(' ');
              invertSetupBtn.textContent = `flip (${flipped})`;
              invertSetupBtn.title = `Switch setup to ${flipped}`;
            }
            if (notifyCards) {
              for (const syncFn of stageCardSyncFns) {
                syncFn({ recenter: true });
              }
            }
          };

          setupDetails.forEach((item, idx) => {
            if (idx > 0) tipP.appendChild(document.createTextNode(', '));
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'setup-pill';
            btn.textContent = item.move;
            btn.setAttribute('aria-pressed', 'false');
            btn.addEventListener('click', () => {
              const cur = guideUiState.activeSetupByStage.get(stage.stageKey);
              if (cur && cur.baseStr === item.move) {
                guideUiState.activeSetupByStage.delete(stage.stageKey);
              } else {
                guideUiState.activeSetupByStage.set(stage.stageKey, {
                  baseStr: item.move,
                  inverted: false,
                });
              }
              refreshSetupUI({ notifyCards: true });
            });
            pillBtns.push({ btn, item });
            tipP.appendChild(btn);
            if (item.isMulti && item.effect) {
              const effSpan = document.createElement('span');
              effSpan.className = 'setup-effect';
              effSpan.textContent = ` (${item.effect})`;
              tipP.appendChild(effSpan);
            }
          });

          setupCtrlWrap = document.createElement('span');
          setupCtrlWrap.className = 'setup-active-controls';
          setupCtrlWrap.hidden = true;

          invertSetupBtn = document.createElement('button');
          invertSetupBtn.type = 'button';
          invertSetupBtn.className = 'btn-link';
          invertSetupBtn.addEventListener('click', () => {
            const cur = guideUiState.activeSetupByStage.get(stage.stageKey);
            if (!cur) return;
            guideUiState.activeSetupByStage.set(stage.stageKey, {
              baseStr: cur.baseStr,
              inverted: !cur.inverted,
            });
            refreshSetupUI({ notifyCards: true });
          });

          const clearSetupBtn = document.createElement('button');
          clearSetupBtn.type = 'button';
          clearSetupBtn.className = 'btn-link';
          clearSetupBtn.textContent = 'clear';
          clearSetupBtn.title = 'Turn off setup conjugate preview';
          clearSetupBtn.addEventListener('click', () => {
            guideUiState.activeSetupByStage.delete(stage.stageKey);
            refreshSetupUI({ notifyCards: true });
          });

          setupCtrlWrap.append(invertSetupBtn, clearSetupBtn);
          tipP.appendChild(setupCtrlWrap);
          refreshSetupUI({ notifyCards: false });

          if (stage.commutatorTip) tipP.appendChild(document.createTextNode(' · '));
        }
        if (stage.commutatorTip) {
          tipP.appendChild(document.createTextNode(stage.commutatorTip));
        }
        sec.appendChild(tipP);
      }

      if (stage.algorithms.length > 0) {
        const ul = document.createElement('ul');
        ul.className = 'guide-alg-list';

        const buildAlgItem = (alg, isExtra = false) => {
          const isBig = activePuzzleId !== '3x3';
          const li = document.createElement('li');
          li.className =
            'guide-alg-item' +
            (isBig ? ' is-4x4' : '') +
            (isExtra ? ' is-extra-alg' : '');

          const col3d = document.createElement('div');
          col3d.className = 'alg-3d-col';
          const canvas = document.createElement('canvas');
          const postState = P.getStateAfterMoves(alg.rawMoves, 1);
          const stageGe = alg.groupEffects[stage.stageKey];
          const invStageGe = alg.invGroupEffects?.[stage.stageKey] || null;
          const stageMetaObj = guideData.stageMeta[stage.stageKey];
          const cubieKeysByName = stageMetaObj?.pieceCubieKeysByName;
          const buildHighlightKeys = (nameMap = null, ge = stageGe) => {
            const keys = new Set();
            if (ge && cubieKeysByName) {
              const addName = (name) => {
                const mapped = nameMap && nameMap[name] ? nameMap[name] : name;
                for (const k of cubieKeysByName[mapped] || []) keys.add(k);
              };
              for (const cyc of ge.cycles) {
                for (const name of cyc) addName(name);
              }
              for (const name of ge.inPlace) addName(name);
            }
            return keys.size > 0 ? keys : null;
          };
          const preview3d = P.attachDraggable3D(canvas, postState, cube, {
            width: isBig ? 196 : 146,
            height: isBig ? 168 : 124,
            dimUntouched: true,
            highlightHomeKeys: buildHighlightKeys(null),
          });
          col3d.appendChild(canvas);

          const colInfo = document.createElement('div');
          colInfo.className = 'alg-info-col';

          const headlineRow = document.createElement('div');
          headlineRow.className = 'alg-headline-row';

          const headline = document.createElement('div');
          headline.className = 'alg-headline';
          headline.textContent = alg.headline;

          const roleTag = document.createElement('span');
          roleTag.className = 'alg-role-tag';
          const roleParts = [alg.tag];
          const isOddStage =
            stage.stageKey !== 'centers' &&
            stage.stageKey !== 'xcenters' &&
            stage.stageKey !== 'tcenters';
          const isOddParityAlg =
            Boolean(alg.isParityFix) || (isOddStage && Boolean(alg.oddByGroup?.[stage.stageKey]));
          if (isOddParityAlg && alg.tag !== 'parity') roleParts.push('parity');
          if (alg.isPure) roleParts.push('pure');
          roleTag.textContent = roleParts.join(' · ');

          headlineRow.append(headline, roleTag);

          const exprEl = document.createElement('div');
          exprEl.className = 'alg-expr';
          exprEl.textContent = alg.exprText;

          colInfo.append(headlineRow, exprEl);

          if (alg.parityNote) {
            const parityEl = document.createElement('div');
            parityEl.className = 'alg-side-note';
            parityEl.textContent = alg.parityNote;
            colInfo.appendChild(parityEl);
          }

          if (alg.sideEffectNote) {
            const sideEl = document.createElement('div');
            sideEl.className = 'alg-side-note';
            sideEl.textContent = alg.sideEffectNote;
            colInfo.appendChild(sideEl);
          }

          const actionsRow = document.createElement('div');
          actionsRow.className = 'alg-actions-row';

          const isStageSelfInverse = alg.isSelfInverse || Boolean(stageGe?.isSelfInverse);
          let invRawMoves = null;
          const getInvRawMoves = () => {
            if (!invRawMoves) invRawMoves = P.simplifySequence(P.invertSequence(alg.rawMoves));
            return invRawMoves;
          };

          // Build deduplicated stage-distinct symmetry variants (excluding mirrors identical to forward or inverse!)
          const symVariants = [{ sym: SYMS[0], nameMap: null }];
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
            if (!isStageSelfInverse && alg.invExprText) {
              seenSigs.add(stageSig(P.getStateAfterMoves(getInvRawMoves(), 1)));
            }
            const orderedAuts = autSymIds
              .map((id) => SYMS[id])
              .filter((s) => s && !s.isIdentity)
              .sort((a, b) => Number(a.isMirror) - Number(b.isMirror));
            for (let i = 0; i < orderedAuts.length; i++) {
              const sym = orderedAuts[i];
              const sig = stageSig(P.conjugateCubeState(postState, sym));
              if (seenSigs.has(sig)) continue;
              seenSigs.add(sig);
              symVariants.push({
                sym,
                nameMap: P.buildPieceNameSymMap(cubieKeysByName, sym),
              });
            }
          }

          const cardStateKey = `${stage.stageKey}::${alg.exprText}`;
          const savedCard = guideUiState.cardStateByKey.get(cardStateKey);
          let isInverted =
            Boolean(savedCard?.isInverted) && !isStageSelfInverse && Boolean(alg.invExprText);
          let symIdx =
            savedCard && savedCard.symIdx < symVariants.length ? savedCard.symIdx : 0;
          const persistCardState = () => {
            const expandedRaw = Boolean(rawBox && !rawBox.hidden);
            if (!isInverted && symIdx === 0 && !expandedRaw) {
              guideUiState.cardStateByKey.delete(cardStateKey);
            } else {
              guideUiState.cardStateByKey.set(cardStateKey, {
                isInverted,
                symIdx,
                expandedRaw,
              });
            }
          };
          const getActiveMoves = () => {
            const baseMoves = isInverted ? getInvRawMoves() : alg.rawMoves;
            const sym = symVariants[symIdx].sym;
            const coreMoves = sym.isIdentity
              ? baseMoves
              : P.applySymmetryToSequence(baseMoves, sym);
            const activeSetup = getActiveStageSetup();
            if (!activeSetup) return coreMoves;
            return P.simplifySequence([
              ...activeSetup.moves,
              ...coreMoves,
              ...activeSetup.invMoves,
            ]);
          };
          const getActiveExpr = () => {
            const baseExpr = isInverted && alg.invExprText ? alg.invExprText : alg.exprText;
            const sym = symVariants[symIdx].sym;
            const coreExpr = sym.isIdentity ? baseExpr : P.applySymmetryToExpr(baseExpr, sym);
            const activeSetup = getActiveStageSetup();
            if (!activeSetup) return coreExpr;
            return `[${activeSetup.label} : ${coreExpr}]`;
          };
          const getCombinedNameMap = (variant) => {
            const activeSetup = getActiveStageSetup();
            if (!activeSetup || !activeSetup.nameMap) return variant.nameMap;
            if (!variant.nameMap) return activeSetup.nameMap;
            const composed = {};
            for (const orig of Object.keys(activeSetup.nameMap)) {
              const afterSym = variant.nameMap[orig] || orig;
              composed[orig] = activeSetup.nameMap[afterSym] || afterSym;
            }
            for (const orig of Object.keys(variant.nameMap)) {
              if (!(orig in composed)) {
                const afterSym = variant.nameMap[orig];
                composed[orig] = activeSetup.nameMap[afterSym] || afterSym;
              }
            }
            return composed;
          };

          const lenSpan = document.createElement('span');
          const formatLenText = (n) => `${n} ${n === 1 ? 'move' : 'moves'}`;
          lenSpan.textContent = formatLenText(alg.rawMoves.length);
          lenSpan.title = 'Expanded move count after simplifying cancellations';
          actionsRow.appendChild(lenSpan);

          let animWrap = null;
          let animPlayer = null;
          let animMoveLabel = null;
          let animStepLabel = null;
          let animPlayBtn = null;
          let animMoves = [];

          const stopInlineAnim = () => {
            if (animPlayer) {
              animPlayer.destroy();
              activeGuidePlayers.delete(animPlayer);
              animPlayer = null;
            }
            if (animWrap) {
              animWrap.remove();
              animWrap = null;
            }
            animMoveLabel = null;
            animStepLabel = null;
            animPlayBtn = null;
            animMoves = [];
            canvas.hidden = false;
            animateBtn.textContent = '▶ animate';
            animateBtn.title = 'Play this sequence step by step on the 3D cube';
            animateBtn.setAttribute('aria-pressed', 'false');
          };

          const startInlineAnim = ({ autoplay = true } = {}) => {
            stopInlineAnim();
            canvas.hidden = true;
            animMoves = P.preparePlayerMoves(getActiveMoves());

            animWrap = document.createElement('div');
            animWrap.className = 'alg-anim-wrap';

            const animCanvas = document.createElement('canvas');
            animCanvas.className = 'alg-anim-canvas';
            animCanvas.style.width = `${isBig ? 196 : 164}px`;
            animCanvas.style.height = `${isBig ? 168 : 160}px`;
            animCanvas.setAttribute('aria-label', 'Animated 3D sequence playback');

            const ctrlBar = document.createElement('div');
            ctrlBar.className = 'alg-anim-controls';

            const mkBtn = (label, title, onClick) => {
              const b = document.createElement('button');
              b.type = 'button';
              b.className = 'alg-anim-btn';
              b.textContent = label;
              b.title = title;
              b.addEventListener('click', onClick);
              return b;
            };

            const btnStart = mkBtn('⏮', 'Jump to start', () => animPlayer?.goToStep(0));
            const btnPrev = mkBtn('◀', 'Step back', () => animPlayer?.stepBackward());
            animPlayBtn = mkBtn('▶', 'Play / Pause', () => animPlayer?.togglePlay());
            const btnNext = mkBtn('▶|', 'Step forward', () => animPlayer?.stepForward());
            const btnEnd = mkBtn('⏭', 'Jump to end', () => animPlayer?.goToStep(animMoves.length));

            const statusRow = document.createElement('div');
            statusRow.className = 'alg-anim-status';
            animStepLabel = document.createElement('span');
            animStepLabel.className = 'mono-meta';
            animStepLabel.textContent = `0 / ${animMoves.length}`;
            animMoveLabel = document.createElement('span');
            animMoveLabel.className = 'alg-anim-move';
            statusRow.append(animStepLabel, animMoveLabel);

            ctrlBar.append(btnStart, btnPrev, animPlayBtn, btnNext, btnEnd);
            animWrap.append(animCanvas, ctrlBar, statusRow);
            col3d.appendChild(animWrap);

            const variant = symVariants[symIdx];
            const activeGe = isInverted && invStageGe ? invStageGe : stageGe;
            const cam = preview3d.getCamera ? preview3d.getCamera() : {};
            animPlayer = P.createPlayer(animCanvas, {
              showFaceLabels: true,
              dimUntouched: true,
              highlightHomeKeys: buildHighlightKeys(getCombinedNameMap(variant), activeGe),
              yaw: cam.yaw,
              pitch: cam.pitch,
              onStepChange: ({ stepIndex, totalSteps, playing }) => {
                if (animPlayBtn) animPlayBtn.textContent = playing ? '⏸' : '▶';
                if (animStepLabel) animStepLabel.textContent = `${stepIndex} / ${totalSteps}`;
                if (animMoveLabel) {
                  if (stepIndex < animMoves.length) {
                    animMoveLabel.textContent = `next: ${animMoves[stepIndex]}`;
                  } else if (totalSteps > 0) {
                    animMoveLabel.textContent = 'done';
                  } else {
                    animMoveLabel.textContent = '';
                  }
                }
              },
            });
            activeGuidePlayers.add(animPlayer);
            animPlayer.setBaseShape(cube);
            animPlayer.setAlgorithm(animMoves, { autoplay });

            animateBtn.textContent = 'stop animation';
            animateBtn.title = 'Return to highlighted result preview';
            animateBtn.setAttribute('aria-pressed', 'true');
          };

          const animateBtn = document.createElement('button');
          animateBtn.type = 'button';
          animateBtn.className = 'btn-link';
          animateBtn.textContent = '▶ animate';
          animateBtn.title = 'Play this sequence step by step on the 3D cube';
          animateBtn.setAttribute('aria-pressed', 'false');
          animateBtn.addEventListener('click', () => {
            if (animPlayer) stopInlineAnim();
            else startInlineAnim({ autoplay: true });
          });
          actionsRow.appendChild(animateBtn);
          li._cleanup = stopInlineAnim;

          const rawStrInit = alg.rawMoves.join(' ');
          const expandBtn = document.createElement('button');
          expandBtn.type = 'button';
          expandBtn.className = 'btn-link';
          const initExpanded = Boolean(savedCard?.expandedRaw) && alg.exprText !== rawStrInit;
          expandBtn.textContent = initExpanded ? 'hide moves' : 'expand moves';
          expandBtn.hidden = alg.exprText === rawStrInit;
          expandBtn.addEventListener('click', () => {
            rawBox.hidden = !rawBox.hidden;
            expandBtn.textContent = rawBox.hidden ? 'expand moves' : 'hide moves';
            persistCardState();
          });
          actionsRow.appendChild(expandBtn);

          const rawBox = document.createElement('div');
          rawBox.className = 'alg-raw-box';
          rawBox.hidden = !initExpanded;
          rawBox.textContent = rawStrInit;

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
            const combinedNameMap = getCombinedNameMap(variant);
            const activeMoves = getActiveMoves();
            const activeRawStr = activeMoves.join(' ');
            const rawExpr = getActiveExpr();
            const activeExpr =
              !rawExpr.includes('[') && !rawExpr.includes('(') ? activeRawStr : rawExpr;
            exprEl.textContent = activeExpr;
            const activeGe = isInverted && invStageGe ? invStageGe : stageGe;
            const headlineInv = isInverted && !invStageGe;
            headline.textContent =
              activeGe && stageMetaObj
                ? P.formatStageHeadline(activeGe, stageMetaObj, headlineInv, {
                    nameMap: combinedNameMap,
                    mirrorTwists: variant.sym.isMirror,
                  })
                : isInverted
                  ? alg.invHeadline || alg.headline
                  : alg.headline;
            lenSpan.textContent = formatLenText(activeMoves.length);
            rawBox.textContent = activeRawStr;
            const isFlat = activeExpr === activeRawStr;
            expandBtn.hidden = isFlat;
            if (isFlat) {
              rawBox.hidden = true;
              expandBtn.textContent = 'expand moves';
            }
            if (twz) twz.href = P.twizzleUrl(activeExpr);
            const hlKeys = buildHighlightKeys(combinedNameMap, activeGe);
            preview3d.setState(P.getStateAfterMoves(activeMoves, 1), {
              highlightHomeKeys: hlKeys,
              recenter,
            });
            if (animPlayer) {
              animMoves = P.preparePlayerMoves(activeMoves);
              animPlayer.setHighlight?.(hlKeys);
              animPlayer.setBaseShape(cube);
              animPlayer.setAlgorithm(animMoves, { autoplay: false });
            }
            if (invertBtn) {
              invertBtn.textContent = isInverted ? 'original' : 'invert';
              invertBtn.title = isInverted
                ? 'Return to the forward sequence and 3D effect'
                : 'Show the inverse sequence and reversed 3D effect';
            }
            if (symBtn) symBtn.textContent = formatSymBtnLabel();
          };
          stageCardSyncFns.add(syncCardView);
          li._cleanup = () => {
            stageCardSyncFns.delete(syncCardView);
            stopInlineAnim();
          };

          if (!isStageSelfInverse && alg.invExprText) {
            invertBtn = document.createElement('button');
            invertBtn.type = 'button';
            invertBtn.className = 'btn-link';
            invertBtn.textContent = 'invert';
            invertBtn.title = 'Show the inverse sequence and reversed 3D effect';
            invertBtn.addEventListener('click', () => {
              isInverted = !isInverted;
              persistCardState();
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
              persistCardState();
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
          twz.href = P.twizzleUrl(alg.exprText);
          twz.target = '_blank';
          twz.rel = 'noopener noreferrer';
          twz.className = 'btn-link';
          twz.textContent = 'twizzle ↗';
          actionsRow.appendChild(twz);

          colInfo.appendChild(actionsRow);
          if (rawBox) colInfo.appendChild(rawBox);

          if (isInverted || symIdx !== 0 || getActiveStageSetup()) {
            syncCardView({ recenter: false });
          }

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
          let shownExtra = Math.min(
            extras.length,
            guideUiState.shownExtraByStage.get(stage.stageKey) || 0,
          );
          for (let i = 0; i < shownExtra; i++) {
            ul.appendChild(buildAlgItem(extras[i], true));
          }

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
            guideUiState.shownExtraByStage.set(stage.stageKey, shownExtra);
            syncMoreControls();
          });

          hideBtn.addEventListener('click', () => {
            ul.querySelectorAll('.is-extra-alg').forEach((el) => {
              el._cleanup?.();
              el.remove();
            });
            shownExtra = 0;
            guideUiState.shownExtraByStage.delete(stage.stageKey);
            syncMoreControls();
          });

          syncMoreControls();
          moreRow.append(moreBtn, hideBtn);
          sec.appendChild(moreRow);
        }
      }

      guideStagesEl.appendChild(sec);
    });

    guideStagesEl.style.minHeight = '';

    if (focusTarget && !focusTarget.disabled) {
      focusTarget.focus();
    }
  }

  // --- Tab 3: Alg Finder ---
  const finderCatalogMetaEl = document.getElementById('finder-catalog-meta');
  const finderEmptyNoticeEl = document.getElementById('finder-empty-notice');
  const finderFormEl = document.getElementById('finder-form');
  const finderOpGroupEl = document.getElementById('finder-op-group');
  const finderStage1LabelEl = document.getElementById('finder-stage1-label');
  const finderReverseBtn = document.getElementById('finder-reverse-btn');
  const finderStage1El = document.getElementById('finder-stage1');
  const finderPieces1RowEl = document.getElementById('finder-pieces1-row');
  const finderPair2WrapEl = document.getElementById('finder-pair2-wrap');
  const finderStage2El = document.getElementById('finder-stage2');
  const finderPieces2RowEl = document.getElementById('finder-pieces2-row');
  const finderTwistWrapEl = document.getElementById('finder-twist-wrap');
  const finderTwistDirEl = document.getElementById('finder-twist-dir');
  const finderOriWrapEl = document.getElementById('finder-ori-wrap');
  const finderIgnoreOriEl = document.getElementById('finder-ignore-ori');
  const finderPreserveListEl = document.getElementById('finder-preserve-list');
  const finderTarget3dEl = document.getElementById('finder-target-3d');
  const finderTargetSummaryEl = document.getElementById('finder-target-summary');
  const finderSearchBtn = document.getElementById('finder-search-btn');
  const finderCancelBtn = document.getElementById('finder-cancel-btn');
  const finderStatusEl = document.getElementById('finder-status');
  const finderDiagEl = document.getElementById('finder-diag');
  const finderResultsEl = document.getElementById('finder-results');

  const finderRunner = new WorkerRunner();
  const activeFinderPlayers = new Set();
  let finderCatalog = null;
  let finderCatalogKey = '';
  let finderOp = '3-cycle';
  let finderStage1Key = '';
  let finderStage2Key = '';
  let finderPieces1 = [];
  let finderPieces2 = [];
  let finderUncheckedPreserve = new Set();
  let finderCanSearchDeeper = false;

  function syncFinderSearchBtn() {
    finderSearchBtn.textContent = finderCanSearchDeeper
      ? 'Search Deeper (~5s)'
      : 'Find Algorithms';
  }

  function destroyFinderPlayers() {
    for (const p of activeFinderPlayers) p.destroy();
    activeFinderPlayers.clear();
  }

  function clearFinderResults(statusText = 'Pick a target case and click Find Algorithms.') {
    finderRunner.cancel();
    finderCanSearchDeeper = false;
    syncFinderSearchBtn();
    finderCancelBtn.hidden = true;
    finderSearchBtn.disabled = !finderCatalog || finderCatalog.status !== 'ready';
    destroyFinderPlayers();
    finderResultsEl.replaceChildren();
    finderDiagEl.hidden = true;
    finderDiagEl.classList.remove('is-impossible');
    finderDiagEl.replaceChildren();
    finderStatusEl.textContent = statusText;
  }

  function getFinderEligibleStages(op) {
    if (!finderCatalog || !finderCatalog.stages) return [];
    return finderCatalog.stages.filter((s) => {
      if (op === '3-cycle') return s.maxOrbitSize >= 3;
      if (op === '2-swap' || op === '2+2-swap') return s.maxOrbitSize >= 2;
      if (op === '2-flip') return s.canFlip;
      if (op === '2-twist') return s.canTwist;
      return false;
    });
  }

  function pickDefaultPieces(stage, count, exclude = new Set()) {
    if (!stage || stage.pieces.length === 0) return [];
    // Prefer pieces from the largest orbit so the default selection is always feasible!
    const byOrbit = new Map();
    for (const p of stage.pieces) {
      if (exclude.has(p.name)) continue;
      if (!byOrbit.has(p.orbitId)) byOrbit.set(p.orbitId, []);
      byOrbit.get(p.orbitId).push(p);
    }
    const orbits = Array.from(byOrbit.values()).sort((a, b) => b.length - a.length);
    const pool = orbits[0] || stage.pieces.filter((p) => !exclude.has(p.name));

    // For centers, pick distinct face colors when possible so default isn't a same-color swap
    if (stage.isCenterLike && pool.length >= count) {
      const picked = [];
      const usedFaces = new Set();
      for (const p of pool) {
        const f = p.name[0];
        if (!usedFaces.has(f)) {
          picked.push(p.name);
          usedFaces.add(f);
          if (picked.length === count) return picked;
        }
      }
      for (const p of pool) {
        if (!picked.includes(p.name)) {
          picked.push(p.name);
          if (picked.length === count) return picked;
        }
      }
    }
    return pool.slice(0, count).map((p) => p.name);
  }

  function buildFinderHighlightKeys(names, stageKeys) {
    if (!guideData || !guideData.stageMeta) return null;
    const keys = new Set();
    for (const sk of stageKeys) {
      const map = guideData.stageMeta[sk]?.pieceCubieKeysByName;
      if (!map) continue;
      for (const name of names) {
        for (const k of map[name] || []) keys.add(k);
      }
    }
    return keys.size > 0 ? keys : null;
  }

  function getFinderSummaryText() {
    if (finderOp === '3-cycle' && finderPieces1.length === 3) {
      return `${finderPieces1[0]} → ${finderPieces1[1]} → ${finderPieces1[2]}`;
    }
    if (finderOp === '2-swap' && finderPieces1.length === 2) {
      return `${finderPieces1[0]} ↔ ${finderPieces1[1]}`;
    }
    if (finderOp === '2+2-swap' && finderPieces1.length === 2 && finderPieces2.length === 2) {
      return `(${finderPieces1[0]} ↔ ${finderPieces1[1]}) (${finderPieces2[0]} ↔ ${finderPieces2[1]})`;
    }
    if (finderOp === '2-flip' && finderPieces1.length === 2) {
      return `Flip ${finderPieces1[0]}⇄, ${finderPieces1[1]}⇄`;
    }
    if (finderOp === '2-twist' && finderPieces1.length === 2) {
      const dir = finderTwistDirEl.value;
      if (dir === 'cw-ccw') return `Twist ${finderPieces1[0]}↻, ${finderPieces1[1]}↺`;
      if (dir === 'ccw-cw') return `Twist ${finderPieces1[0]}↺, ${finderPieces1[1]}↻`;
      return `Twist ${finderPieces1[0]}, ${finderPieces1[1]} (either)`;
    }
    return '';
  }

  function renderFinderTargetPreview() {
    finderTarget3dEl.replaceChildren();
    finderTargetSummaryEl.textContent = getFinderSummaryText();
    if (!finderCatalog || finderCatalog.status !== 'ready' || !guideData) return;

    const cube = guideData.cubeHex ? BigInt(guideData.cubeHex) : solvedCube;
    const names = finderOp === '2+2-swap' ? [...finderPieces1, ...finderPieces2] : finderPieces1;
    const sks = finderOp === '2+2-swap' ? [finderStage1Key, finderStage2Key] : [finderStage1Key];
    const hlKeys = buildFinderHighlightKeys(names, sks);

    const canvas = document.createElement('canvas');
    const isBig = activePuzzleId !== '3x3';
    P.attachDraggable3D(canvas, P.createSolvedState(), cube, {
      width: isBig ? 142 : 118,
      height: isBig ? 122 : 102,
      dimUntouched: true,
      highlightHomeKeys: hlKeys,
    });
    finderTarget3dEl.appendChild(canvas);
  }

  function renderFinderPreserveCheckboxes() {
    finderPreserveListEl.replaceChildren();
    if (!finderCatalog || !finderCatalog.stages) return;

    const targetKeys = new Set([finderStage1Key]);
    if (finderOp === '2+2-swap' && finderStage2Key) targetKeys.add(finderStage2Key);

    for (const st of finderCatalog.stages) {
      const isTarget = targetKeys.has(st.stageKey);
      const lbl = document.createElement('label');
      lbl.className = `finder-check-label${isTarget ? ' is-locked' : ''}`;
      if (isTarget) {
        lbl.title = 'Non-target pieces in the selected stage always stay fixed';
      }
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = st.stageKey;
      cb.checked = isTarget ? true : !finderUncheckedPreserve.has(st.stageKey);
      cb.disabled = isTarget;
      cb.addEventListener('change', () => {
        if (cb.checked) finderUncheckedPreserve.delete(st.stageKey);
        else finderUncheckedPreserve.add(st.stageKey);
        finderCanSearchDeeper = false;
        syncFinderSearchBtn();
      });
      const text = document.createElement('span');
      text.textContent = st.label;
      lbl.append(cb, text);
      finderPreserveListEl.appendChild(lbl);
    }
  }

  function renderPieceDropdownRow(container, stage, selectedNames, separator, onPick) {
    container.replaceChildren();
    if (!stage) return;
    selectedNames.forEach((curName, idx) => {
      if (idx > 0 && separator) {
        const sep = document.createElement('span');
        sep.className = 'finder-arrow';
        sep.textContent = separator;
        container.appendChild(sep);
      }
      const sel = document.createElement('select');
      sel.className = 'flat-select';
      sel.setAttribute('aria-label', `Piece ${idx + 1}`);
      for (const p of stage.pieces) {
        const opt = document.createElement('option');
        opt.value = p.name;
        opt.textContent = p.name;
        if (p.name === curName) opt.selected = true;
        sel.appendChild(opt);
      }
      sel.addEventListener('change', () => {
        onPick(idx, sel.value);
      });
      container.appendChild(sel);
    });
  }

  function renderFinderControls() {
    if (!finderCatalog || finderCatalog.status !== 'ready') return;

    const supported = new Set(finderCatalog.supportedOps);
    if (!supported.has(finderOp)) {
      finderOp = finderCatalog.supportedOps[0] || '3-cycle';
    }

    finderOpGroupEl.querySelectorAll('.finder-op-btn').forEach((btn) => {
      const op = btn.dataset.op;
      const isSupported = supported.has(op);
      btn.disabled = !isSupported;
      const active = op === finderOp;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const eligible = getFinderEligibleStages(finderOp);
    if (eligible.length === 0) {
      finderFormEl.hidden = true;
      finderEmptyNoticeEl.hidden = false;
      finderEmptyNoticeEl.textContent = 'No movable piece groups support this pattern on this puzzle.';
      return;
    }

    finderFormEl.hidden = false;
    finderEmptyNoticeEl.hidden = true;

    if (!eligible.some((s) => s.stageKey === finderStage1Key)) {
      finderStage1Key = eligible[0].stageKey;
    }
    const stage1 = eligible.find((s) => s.stageKey === finderStage1Key) || eligible[0];

    finderStage1El.replaceChildren();
    for (const s of eligible) {
      const opt = document.createElement('option');
      opt.value = s.stageKey;
      opt.textContent = `${s.label} (${s.pieces.length})`;
      if (s.stageKey === stage1.stageKey) opt.selected = true;
      finderStage1El.appendChild(opt);
    }

    const need1 = finderOp === '3-cycle' ? 3 : 2;
    const valid1Names = new Set(stage1.pieces.map((p) => p.name));
    if (
      finderPieces1.length !== need1 ||
      new Set(finderPieces1).size !== need1 ||
      finderPieces1.some((n) => !valid1Names.has(n))
    ) {
      finderPieces1 = pickDefaultPieces(stage1, need1);
    }

    finderStage1LabelEl.textContent = finderOp === '2+2-swap' ? 'First swap' : 'Piece type';
    finderReverseBtn.hidden = finderOp !== '3-cycle';

    const sep1 =
      finderOp === '3-cycle' ? '→' : finderOp === '2-flip' || finderOp === '2-twist' ? '&' : '↔';
    renderPieceDropdownRow(finderPieces1RowEl, stage1, finderPieces1, sep1, (idx, val) => {
      const prev = finderPieces1[idx];
      const dupIdx = finderPieces1.indexOf(val);
      if (dupIdx !== -1 && dupIdx !== idx) {
        finderPieces1[dupIdx] = prev;
      }
      finderPieces1[idx] = val;
      renderFinderControls();
    });

    // Pair 2 for 2+2-swap
    const isDouble = finderOp === '2+2-swap';
    finderPair2WrapEl.hidden = !isDouble;
    if (isDouble) {
      if (!eligible.some((s) => s.stageKey === finderStage2Key)) {
        // Default pair 2 to a second non-center stage if available (great for PLL parity!), else stage1
        const alt = eligible.find((s) => s.stageKey !== stage1.stageKey && !s.isCenterLike);
        finderStage2Key = alt ? alt.stageKey : stage1.stageKey;
      }
      const stage2 = eligible.find((s) => s.stageKey === finderStage2Key) || stage1;

      finderStage2El.replaceChildren();
      for (const s of eligible) {
        const opt = document.createElement('option');
        opt.value = s.stageKey;
        opt.textContent = `${s.label} (${s.pieces.length})`;
        if (s.stageKey === stage2.stageKey) opt.selected = true;
        finderStage2El.appendChild(opt);
      }

      const valid2Names = new Set(stage2.pieces.map((p) => p.name));
      const excl = stage2.stageKey === stage1.stageKey ? new Set(finderPieces1) : new Set();
      if (
        finderPieces2.length !== 2 ||
        finderPieces2[0] === finderPieces2[1] ||
        finderPieces2.some((n) => !valid2Names.has(n) || excl.has(n))
      ) {
        finderPieces2 = pickDefaultPieces(stage2, 2, excl);
      }

      renderPieceDropdownRow(finderPieces2RowEl, stage2, finderPieces2, '↔', (idx, val) => {
        const prev = finderPieces2[idx];
        const dupIdx = finderPieces2.indexOf(val);
        if (dupIdx !== -1 && dupIdx !== idx) {
          finderPieces2[dupIdx] = prev;
        }
        finderPieces2[idx] = val;
        renderFinderControls();
      });
    }

    finderTwistWrapEl.hidden = finderOp !== '2-twist';
    const showOri =
      (finderOp === '3-cycle' || finderOp === '2-swap' || finderOp === '2+2-swap') &&
      (stage1.isOrientable ||
        (isDouble && eligible.find((s) => s.stageKey === finderStage2Key)?.isOrientable));
    finderOriWrapEl.hidden = !showOri;

    renderFinderPreserveCheckboxes();
    renderFinderTargetPreview();
    finderCanSearchDeeper = false;
    syncFinderSearchBtn();
    finderSearchBtn.disabled = false;
  }

  function syncFinderCatalog() {
    const nextKey = guideData
      ? `${activePuzzleId}:${guideData.cubeHex}:${guideData.status}:${guideData.candidates?.length || 0}`
      : `${activePuzzleId}:pending`;

    if (!guideData) {
      finderCatalog = null;
      finderCatalogKey = nextKey;
      finderFormEl.hidden = true;
      finderEmptyNoticeEl.hidden = false;
      finderEmptyNoticeEl.textContent =
        guideCubeBuildingFor !== null
          ? 'Analyzing puzzle first — controls will appear in a moment…'
          : 'Switch here or update the puzzle above to analyze movable pieces.';
      finderCatalogMetaEl.textContent = '';
      clearFinderResults('Waiting for puzzle analysis…');
      return;
    }

    if (guideData.status !== 'ready') {
      finderCatalog = null;
      finderCatalogKey = nextKey;
      finderFormEl.hidden = true;
      finderEmptyNoticeEl.hidden = false;
      finderEmptyNoticeEl.textContent = guideData.reason || 'No movable pieces on this puzzle.';
      finderCatalogMetaEl.textContent = '';
      clearFinderResults(guideData.reason || 'Puzzle has no solvable cycles.');
      return;
    }

    if (nextKey === finderCatalogKey && finderCatalog) return;
    const puzzleChanged = !finderCatalogKey.startsWith(`${activePuzzleId}:${guideData.cubeHex}:`);
    finderCatalogKey = nextKey;
    finderCatalog = buildFinderCatalog(activePuzzleId, solvedCube, guideData);

    const totalMovable = finderCatalog.stages.reduce((acc, s) => acc + s.pieces.length, 0);
    finderCatalogMetaEl.textContent = `${totalMovable} movable pieces · ${finderCatalog.stages.length} ${finderCatalog.stages.length === 1 ? 'group' : 'groups'}`;

    if (puzzleChanged) {
      finderUncheckedPreserve.clear();
      clearFinderResults('Pick a target case and click Find Algorithms.');
    }

    if (finderCatalog.supportedOps.length === 0) {
      finderFormEl.hidden = true;
      finderEmptyNoticeEl.hidden = false;
      finderEmptyNoticeEl.textContent = 'No movable cycles or flips found on this bandaged puzzle.';
      return;
    }

    renderFinderControls();
  }

  function renderFinderResults(res) {
    destroyFinderPlayers();
    finderResultsEl.replaceChildren();
    finderDiagEl.hidden = true;
    finderDiagEl.classList.remove('is-impossible');
    finderDiagEl.replaceChildren();

    if (res.status === 'impossible' || res.status === 'not_found' || res.status === 'error') {
      finderStatusEl.textContent =
        res.status === 'impossible'
          ? 'Impossible on this puzzle'
          : res.status === 'not_found'
            ? `No match (${res.elapsedMs}ms)`
            : 'Invalid selection';
      finderDiagEl.hidden = false;
      if (res.status === 'impossible') finderDiagEl.classList.add('is-impossible');

      const title = document.createElement('div');
      title.className = 'finder-diag-title';
      title.textContent = res.reason || 'Could not find an algorithm.';
      finderDiagEl.appendChild(title);

      if (res.suggestion) {
        const sug = document.createElement('div');
        sug.className = 'finder-diag-suggestion';
        sug.textContent = res.suggestion;
        finderDiagEl.appendChild(sug);
      }
      return;
    }

    const list = res.results || [];
    finderStatusEl.textContent = `Found ${list.length} ${list.length === 1 ? 'algorithm' : 'algorithms'} in ${res.elapsedMs}ms`;

    const cube = guideData?.cubeHex ? BigInt(guideData.cubeHex) : solvedCube;
    const isBig = activePuzzleId !== '3x3';
    const sks = finderOp === '2+2-swap' ? [finderStage1Key, finderStage2Key] : [finderStage1Key];
    const hlKeys = buildFinderHighlightKeys(res.highlightNames || [], sks);

    for (const alg of list) {
      const li = document.createElement('li');
      li.className = isBig ? 'guide-alg-item is-4x4' : 'guide-alg-item';

      const col3d = document.createElement('div');
      col3d.className = 'alg-3d-col';

      const canvas = document.createElement('canvas');
      const postState = P.getStateAfterMoves(alg.rawMoves, 1);
      const preview3d = P.attachDraggable3D(canvas, postState, cube, {
        width: isBig ? 196 : 146,
        height: isBig ? 168 : 124,
        dimUntouched: true,
        highlightHomeKeys: hlKeys,
      });
      col3d.appendChild(canvas);

      const colInfo = document.createElement('div');
      colInfo.className = 'alg-info-col';

      const headlineRow = document.createElement('div');
      headlineRow.className = 'alg-headline-row';

      const headline = document.createElement('div');
      headline.className = 'alg-headline';
      headline.textContent = res.targetSummary;

      const roleTag = document.createElement('span');
      roleTag.className = 'alg-role-tag';
      roleTag.textContent = alg.methodLabel;

      headlineRow.append(headline, roleTag);
      colInfo.appendChild(headlineRow);

      const exprEl = document.createElement('div');
      exprEl.className = 'alg-expr';
      exprEl.textContent = alg.exprText;
      colInfo.appendChild(exprEl);

      const sideEl = document.createElement('div');
      sideEl.className = 'alg-side-note';
      sideEl.textContent = alg.sideEffects;
      colInfo.appendChild(sideEl);

      const actionsRow = document.createElement('div');
      actionsRow.className = 'alg-actions-row';

      const lenSpan = document.createElement('span');
      lenSpan.textContent = `${alg.moveCount} ${alg.moveCount === 1 ? 'move' : 'moves'}`;
      actionsRow.appendChild(lenSpan);

      // Inline 3D animator (identical to Solving Guide cards)
      let animPlayer = null;
      let animWrap = null;
      let animPlayBtn = null;
      let animStepLabel = null;
      let animMoveLabel = null;
      let animMoves = [];

      const stopInlineAnim = () => {
        if (animPlayer) {
          animPlayer.destroy();
          activeFinderPlayers.delete(animPlayer);
          animPlayer = null;
        }
        if (animWrap) {
          animWrap.remove();
          animWrap = null;
        }
        canvas.hidden = false;
        animateBtn.textContent = '▶ animate';
        animateBtn.setAttribute('aria-pressed', 'false');
      };

      const startInlineAnim = () => {
        stopInlineAnim();
        canvas.hidden = true;
        animMoves = P.preparePlayerMoves(alg.rawMoves);

        animWrap = document.createElement('div');
        animWrap.className = 'alg-anim-wrap';

        const animCanvas = document.createElement('canvas');
        animCanvas.className = 'alg-anim-canvas';
        animCanvas.style.width = `${isBig ? 196 : 164}px`;
        animCanvas.style.height = `${isBig ? 168 : 160}px`;
        animCanvas.setAttribute('aria-label', 'Animated 3D sequence playback');

        const ctrlBar = document.createElement('div');
        ctrlBar.className = 'alg-anim-controls';
        const mkBtn = (label, title, onClick) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'alg-anim-btn';
          b.textContent = label;
          b.title = title;
          b.addEventListener('click', onClick);
          return b;
        };

        const btnStart = mkBtn('⏮', 'Jump to start', () => animPlayer?.goToStep(0));
        const btnPrev = mkBtn('◀', 'Step back', () => animPlayer?.stepBackward());
        animPlayBtn = mkBtn('▶', 'Play / Pause', () => animPlayer?.togglePlay());
        const btnNext = mkBtn('▶|', 'Step forward', () => animPlayer?.stepForward());
        const btnEnd = mkBtn('⏭', 'Jump to end', () => animPlayer?.goToStep(animMoves.length));

        const statusRow = document.createElement('div');
        statusRow.className = 'alg-anim-status';
        animStepLabel = document.createElement('span');
        animStepLabel.className = 'mono-meta';
        animStepLabel.textContent = `0 / ${animMoves.length}`;
        animMoveLabel = document.createElement('span');
        animMoveLabel.className = 'alg-anim-move';
        statusRow.append(animStepLabel, animMoveLabel);

        ctrlBar.append(btnStart, btnPrev, animPlayBtn, btnNext, btnEnd);
        animWrap.append(animCanvas, ctrlBar, statusRow);
        col3d.appendChild(animWrap);

        const cam = preview3d.getCamera ? preview3d.getCamera() : {};
        animPlayer = P.createPlayer(animCanvas, {
          showFaceLabels: true,
          dimUntouched: true,
          highlightHomeKeys: hlKeys,
          yaw: cam.yaw,
          pitch: cam.pitch,
          onStepChange: ({ stepIndex, totalSteps, playing }) => {
            if (animPlayBtn) animPlayBtn.textContent = playing ? '⏸' : '▶';
            if (animStepLabel) animStepLabel.textContent = `${stepIndex} / ${totalSteps}`;
            if (animMoveLabel) {
              animMoveLabel.textContent =
                stepIndex < animMoves.length
                  ? `next: ${animMoves[stepIndex]}`
                  : totalSteps > 0
                    ? 'done'
                    : '';
            }
          },
        });
        activeFinderPlayers.add(animPlayer);
        animPlayer.setBaseShape(cube);
        animPlayer.setAlgorithm(animMoves, { autoplay: true });

        animateBtn.textContent = 'stop animation';
        animateBtn.setAttribute('aria-pressed', 'true');
      };

      const animateBtn = document.createElement('button');
      animateBtn.type = 'button';
      animateBtn.className = 'btn-link';
      animateBtn.textContent = '▶ animate';
      animateBtn.setAttribute('aria-pressed', 'false');
      animateBtn.addEventListener('click', () => {
        if (animPlayer) stopInlineAnim();
        else startInlineAnim();
      });
      actionsRow.appendChild(animateBtn);

      const rawStr = alg.rawMoves.join(' ');
      let rawBox = null;
      if (alg.exprText !== rawStr) {
        const expandBtn = document.createElement('button');
        expandBtn.type = 'button';
        expandBtn.className = 'btn-link';
        expandBtn.textContent = 'expand moves';
        rawBox = document.createElement('div');
        rawBox.className = 'alg-raw-box';
        rawBox.hidden = true;
        rawBox.textContent = rawStr;
        expandBtn.addEventListener('click', () => {
          rawBox.hidden = !rawBox.hidden;
          expandBtn.textContent = rawBox.hidden ? 'expand moves' : 'hide moves';
        });
        actionsRow.appendChild(expandBtn);
      }

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn-link';
      copyBtn.textContent = 'copy';
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(rawStr);
          copyBtn.textContent = 'copied';
          setTimeout(() => {
            copyBtn.textContent = 'copy';
          }, 1000);
        } catch {
          // Ignore clipboard errors
        }
      });
      actionsRow.appendChild(copyBtn);

      const twz = document.createElement('a');
      twz.href = P.twizzleUrl(alg.exprText);
      twz.target = '_blank';
      twz.rel = 'noopener noreferrer';
      twz.className = 'btn-link';
      twz.textContent = 'twizzle ↗';
      actionsRow.appendChild(twz);

      colInfo.appendChild(actionsRow);
      if (rawBox) colInfo.appendChild(rawBox);

      li.append(col3d, colInfo);
      finderResultsEl.appendChild(li);
    }
  }

  async function runFinderSearch() {
    if (!guideData || guideData.status !== 'ready' || !finderCatalog) return;

    const isDeep = finderCanSearchDeeper;
    const puzzleAtStart = activePuzzleId;
    const cubeAtStart = solvedCube;
    const preserveStageKeys = finderCatalog.stages
      .filter((s) => {
        if (s.stageKey === finderStage1Key) return true;
        if (finderOp === '2+2-swap' && s.stageKey === finderStage2Key) return true;
        return !finderUncheckedPreserve.has(s.stageKey);
      })
      .map((s) => s.stageKey);

    const targetSpec = {
      op: finderOp,
      stageKey: finderStage1Key,
      pieces: finderPieces1.slice(),
      ...(finderOp === '2+2-swap'
        ? { stageKey2: finderStage2Key, pieces2: finderPieces2.slice() }
        : {}),
      ...(finderOp === '2-twist' ? { twistDir: finderTwistDirEl.value } : {}),
      ignoreOrientation: finderIgnoreOriEl.checked,
      preserveStageKeys,
    };

    finderSearchBtn.disabled = true;
    finderCancelBtn.hidden = false;
    finderStatusEl.textContent = isDeep ? 'Searching deeper…' : 'Searching…';
    finderDiagEl.hidden = true;

    try {
      const res = await finderRunner.run(
        'find_alg',
        {
          puzzle: puzzleAtStart,
          cube: cubeAtStart.toString(),
          guideData,
          targetSpec,
          maxResults: 6,
          deep: isDeep,
        },
        ({ detail }) => {
          if (puzzleAtStart !== activePuzzleId || cubeAtStart !== solvedCube) return;
          if (detail) finderStatusEl.textContent = detail;
        },
      );
      if (puzzleAtStart !== activePuzzleId || cubeAtStart !== solvedCube) return;
      finderSearchBtn.disabled = false;
      finderCancelBtn.hidden = true;
      finderCanSearchDeeper =
        !isDeep && (res.status === 'found' || res.status === 'not_found');
      syncFinderSearchBtn();
      renderFinderResults(res);
    } catch (err) {
      if (err.name === 'AbortError') return;
      finderSearchBtn.disabled = false;
      finderCancelBtn.hidden = true;
      syncFinderSearchBtn();
      finderStatusEl.textContent = `Error: ${err.message}`;
    }
  }

  finderOpGroupEl.addEventListener('click', (e) => {
    const btn = e.target.closest('.finder-op-btn');
    if (!btn || btn.disabled) return;
    finderOp = btn.dataset.op;
    renderFinderControls();
  });

  finderStage1El.addEventListener('change', () => {
    finderStage1Key = finderStage1El.value;
    finderPieces1 = [];
    renderFinderControls();
  });

  finderStage2El.addEventListener('change', () => {
    finderStage2Key = finderStage2El.value;
    finderPieces2 = [];
    renderFinderControls();
  });

  finderReverseBtn.addEventListener('click', () => {
    if (finderOp === '3-cycle' && finderPieces1.length === 3) {
      finderPieces1 = [finderPieces1[0], finderPieces1[2], finderPieces1[1]];
      renderFinderControls();
    }
  });

  finderTwistDirEl.addEventListener('change', () => {
    finderCanSearchDeeper = false;
    syncFinderSearchBtn();
    renderFinderTargetPreview();
  });
  finderIgnoreOriEl.addEventListener('change', () => {
    finderCanSearchDeeper = false;
    syncFinderSearchBtn();
  });
  finderSearchBtn.addEventListener('click', runFinderSearch);
  finderCancelBtn.addEventListener('click', () => {
    finderRunner.cancel();
    finderCancelBtn.hidden = true;
    finderSearchBtn.disabled = false;
    finderStatusEl.textContent = 'Search cancelled.';
  });

  // --- Wire Solved Cube Editor ---
  const solvedEditor = createCubeEditor({
    netEl: document.getElementById('solved-net'),
    hexInputEl: document.getElementById('solved-hex'),
    applyBtnEl: document.getElementById('solved-apply'),
    undoBtnEl: document.getElementById('solved-undo'),
    copyBtnEl: document.getElementById('solved-copy'),
    clearBtnEl: document.getElementById('solved-clear'),
    label: 'Solved bandaged cube',
    initialPuzzle: P,
    initialState: solvedCube,
    onChange: (nextSolved) => {
      const prevSolved = solvedCube;
      solvedCube = nextSolved;
      savedStateByPuzzle[activePuzzleId].solved = nextSolved;
      if (csEditor.getState() === prevSolved) {
        csEditor.setState(nextSolved, { silent: true, recordHistory: false });
        savedStateByPuzzle[activePuzzleId].scrambled = nextSolved;
        csPlayerUI.setBaseShape(nextSolved);
      }
      renderSolvedPreview(nextSolved);
      scheduleRestoreSolve();
      scheduleGuideBuild();
      syncUrl();
    },
  });

  // --- Puzzle Switcher Handler ---
  function syncPuzzleChrome() {
    const is3 = activePuzzleId === '3x3';
    const is4 = activePuzzleId === '4x4';
    const is5 = activePuzzleId === '5x5';
    puzzleBtn3.classList.toggle('is-active', is3);
    puzzleBtn3.setAttribute('aria-pressed', String(is3));
    puzzleBtn4.classList.toggle('is-active', is4);
    puzzleBtn4.setAttribute('aria-pressed', String(is4));
    if (puzzleBtn5) {
      puzzleBtn5.classList.toggle('is-active', is5);
      puzzleBtn5.setAttribute('aria-pressed', String(is5));
    }
    csCanvasEl.classList.toggle('is-4x4', !is3);
    setupHintEl.textContent = P.setupHint;
    footerNotationEl.innerHTML = P.footerNotationHtml;
  }

  function switchPuzzle(nextId, { overrideSolved = null, overrideScrambled = null } = {}) {
    if (nextId === activePuzzleId && overrideSolved === null && overrideScrambled === null) return;

    // Save current puzzle state before switching
    savedStateByPuzzle[activePuzzleId].solved = solvedCube;
    savedStateByPuzzle[activePuzzleId].scrambled = csEditor.getState();

    activePuzzleId = nextId;
    P = PUZZLES[activePuzzleId];

    const saved = savedStateByPuzzle[activePuzzleId];
    solvedCube = overrideSolved !== null ? overrideSolved : saved.solved;
    const nextScrambled = overrideScrambled !== null ? overrideScrambled : saved.scrambled;
    saved.solved = solvedCube;
    saved.scrambled = nextScrambled;

    clearTimeout(csTimer);
    csRunner.cancel();
    clearTimeout(guideTimer);
    guideRunner.cancel();
    destroyGuidePlayers();
    finderRunner.cancel();
    destroyFinderPlayers();
    guideStagesEl.style.minHeight = '';
    guideCubeBuildingFor = null;
    guidePuzzleBuildingFor = null;
    guideRefining = false;
    guideRefineDetail = '';

    syncPuzzleChrome();
    solvedEditor.setPuzzle(P, solvedCube);
    csEditor.setPuzzle(P, nextScrambled);
    csPlayerUI.setPuzzle(P, nextScrambled);

    renderSolvedPreview(solvedCube);
    runRestoreSolve();
    scheduleGuideBuild();
    syncUrl();
  }

  puzzleBtn3.addEventListener('click', () => switchPuzzle('3x3'));
  puzzleBtn4.addEventListener('click', () => switchPuzzle('4x4'));
  if (puzzleBtn5) puzzleBtn5.addEventListener('click', () => switchPuzzle('5x5'));

  // --- Tabs ---
  const tabRestore = document.getElementById('tab-restore');
  const tabGuide = document.getElementById('tab-guide');
  const tabFinder = document.getElementById('tab-finder');
  const panelRestore = document.getElementById('panel-restore');
  const panelGuide = document.getElementById('panel-guide');
  const panelFinder = document.getElementById('panel-finder');

  function activateTab(name) {
    activeTab = name;
    const isRestore = name === 'restore';
    const isGuide = name === 'guide';
    const isFinder = name === 'finder';

    tabRestore.classList.toggle('is-active', isRestore);
    tabRestore.setAttribute('aria-selected', String(isRestore));
    tabGuide.classList.toggle('is-active', isGuide);
    tabGuide.setAttribute('aria-selected', String(isGuide));
    tabFinder.classList.toggle('is-active', isFinder);
    tabFinder.setAttribute('aria-selected', String(isFinder));

    panelRestore.hidden = !isRestore;
    panelGuide.hidden = !isGuide;
    panelFinder.hidden = !isFinder;

    if (!isGuide) {
      for (const p of activeGuidePlayers) p.pause();
    }
    if (!isFinder) {
      for (const p of activeFinderPlayers) p.pause();
    }

    if (isRestore) {
      csPlayerUI.getPlayer()?.render();
    } else {
      const alreadyBuilt =
        guideCubeBuiltFor === solvedCube && guidePuzzleBuiltFor === activePuzzleId && !guideRefining;
      const alreadyBuilding =
        guideCubeBuildingFor === solvedCube && guidePuzzleBuildingFor === activePuzzleId;
      if (!alreadyBuilt && !alreadyBuilding) {
        scheduleGuideBuild();
      }
      if (isFinder) {
        syncFinderCatalog();
      }
    }
    syncUrl();
  }

  tabRestore.addEventListener('click', () => activateTab('restore'));
  tabGuide.addEventListener('click', () => activateTab('guide'));
  tabFinder.addEventListener('click', () => activateTab('finder'));

  function syncUrl() {
    writeUrlState({
      puzzleId: activePuzzleId,
      tab: activeTab,
      solved: solvedCube,
      scrambled: csEditor.getState(),
    });
  }

  window.addEventListener('hashchange', () => {
    const next = readUrlState();
    if (next.puzzleId !== activePuzzleId) {
      switchPuzzle(next.puzzleId, {
        overrideSolved: next.solved,
        overrideScrambled: next.scrambled ?? next.solved,
      });
    } else {
      if (next.solved !== solvedCube) solvedEditor.setState(next.solved);
      const nextScrambled = next.scrambled ?? next.solved;
      if (nextScrambled !== csEditor.getState()) {
        csEditor.setState(nextScrambled);
      }
    }
    if (next.tab !== activeTab) activateTab(next.tab);
  });

  // Initial render
  syncPuzzleChrome();
  renderSolvedPreview(solvedCube);
  csPlayerUI.setBaseShape(csEditor.getState());
  runRestoreSolve();
  activateTab(initial.tab);

  // Register offline-capable network-first service worker (PWA)
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
});
