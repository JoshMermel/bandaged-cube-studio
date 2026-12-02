# Bandaged Cube Studio

A zero-dependency web app for solving undocumented bandaged **3×3×3**, **4×4×4**, and **5×5×5** Rubik's cubes. Paste a hex signature (54-bit for 3×3×3, 108-bit for 4×4×4, 192-bit for 5×5×5) or click/drag seams on the 2D net and get:

1. **Restore Shape** — Bidirectional BFS shortest path from a scrambled bandaged shape back to your solved shape (with 24-rotation canonicalization on 4×4×4), paired with an interactive step-through 3D player.
2. **Solving Guide** — Automatically decomposes your cube into rigid piece stages (bandaged blocks, unbandaged corners, edges/midges/wings, and indistinguishable 4×4×4 / 5×5×5 centers), picks the lowest-coupling stage order (including Cage-aware ordering on 4×4×4 and 5×5×5, with instant manual `↑`/`↓` reordering), verifies completeness via Schreier-Sims BSGS, and synthesizes concise, human-structured sequences (`(A) × k`, `[A, B]`, `[A : B]`) with drag-to-orbit 3D previews and one-click Twizzle links.

## Notation

- **Outer face turns:** `B L U R D F` (clockwise), `'` (counter-clockwise), `2` (180°).
- **Middle slices** (3×3×3 and 5×5×5 Solving Guide, when legal and net-zero center rotation): `M` (follows `L`), `E` (follows `D`), `S` (follows `F`).
- **4×4×4 & 5×5×5 wide and inner-slice turns:** `Rw/Lw/Uw/Dw/Fw/Bw` (2-layer wide turns), `2R/2L/2U/2D/2F/2B` (single inner slices, matching WCA/Twizzle SiGN).
- **Structured formulas:**
  - `[A, B]` = `A B A' B'` (commutator)
  - `[A : B]` = `A B A'` (conjugate)
  - `(A) × k` = repeat `A` `k` times

## Running Locally

Serve the repository root with any static HTTP server (required for ES modules and the module Web Worker):

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000`.

## Running Tests

Requires Node.js 20+ (zero external dependencies):

```bash
npm test
```

## Architecture

### 3×3×3 Engine & Shared Shell
- `src/cube.js` — 54-bit `BigInt` bandaged cube model, 2D net bond layout, face blocker masks, precompiled shift-and-mask turns, WCA slice expansion/folding, and single-pass $O(N)$ sequence simplification.
- `src/symmetry.js` — Exact 3D bond coordinates and full 48-element octahedral symmetry group ($O_h$).
- `src/cubie.js` — 3×3×3 cubie simulator plus a compact 26-cubie typed-array state engine ($SO(3) \cap O_h$ lookup tables) for fast composition, commutators, orders, and symmetry conjugation.
- `src/solver.js` — Bidirectional BFS shortest-path solver and randomized out-and-back walks.
- `src/guide.js` — Rigid piece decomposition, node-budgeted BFS loop harvesting, structured commutator/power/orientation synthesis, symmetry orbit deduplication, auto stage ordering, and instant stage curation.
- `src/cube3d.js` — Zero-dependency Canvas 2D seamless bandaged 3D renderer (face-first planar rendering, auto-aimed piece highlighting with colored centers, and animated step player).
- `src/net-ui.js` — Interactive 3×3×3 SVG cube net component.
- `src/worker.js` — Module Web Worker running 3×3×3, 4×4×4, and 5×5×5 cubeshape search and progressive (`fast → deep`) guide synthesis off the main thread.
- `src/app.js` — Application controller, 3×3×3 / 4×4×4 / 5×5×5 puzzle switcher, and URL hash state synchronization.

### 4×4×4 Engine (`src/4x4/`)
- `src/4x4/cube4.js` — 108-bit `BigInt` surface bond model (9 disjoint 12-bond cut masks), precompiled shift-and-mask turns for all 54 outer/wide/inner-slice moves, 4×4 net geometry, and sequence simplification/folding.
- `src/4x4/symmetry4.js` — 48-element $O_h$ symmetry group with L1-cached 12-bit $D_4$ lookup tables for fast 24-rotation canonicalization, rigid-block topology invariants, and sound static + dynamic implied-bond closure.
- `src/4x4/cubie4.js` — 56-cubie typed-array engine with zero-allocation scratch ops, per-orbit canceling powers, and indistinguishable free-center color equivalence.
- `src/4x4/solver4.js` — Flat zero-GC TypedArray bidirectional BFS (~29 bytes/node) with 24-rotation canonicalization.
- `src/4x4/guide4.js` — Rigid piece decomposition, inner-slice & conjugate seeding, Cage-aware stage ordering, and exact 72-point Schreier-Sims BSGS completeness verification modulo $(S_4)^6$ free-center swaps.
- `src/4x4/cube3d4.js` & `src/4x4/net-ui4.js` — Seamless 4×4×4 Canvas 2D renderer (with 3-slab animated outer/wide/inner-slice turns and world-space face medallions) and 144-seam interactive SVG net.

### 5×5×5 Engine (`src/5x5/`)
- `src/5x5/cube5.js` — 192-bit `BigInt` surface bond model (12 disjoint 16-bond cut masks), precompiled shift-and-mask turns for all 63 outer/wide/inner/middle-slice moves, and 240-seam net geometry.
- `src/5x5/symmetry5.js` — Full 48-element $O_h$ symmetry group (lazy 6-bit chunk tables), rigid-block topology invariants, and sound static + dynamic implied-bond closure with multi-center core anchoring.
- `src/5x5/cubie5.js` — 98-cubie typed-array engine with dual indistinguishable-center equivalence modulo $(S_4)^6 \times (S_4)^6$ (X-centers and +-centers) plus full 3D cubie simulation helpers.
- `src/5x5/solver5.js` — Flat zero-GC TypedArray bidirectional BFS (~39 bytes/node, fixed-center frame).
- `src/5x5/guide5.js` — Rigid piece decomposition, hidden inner-slice unlocking, Cage-aware stage ordering (`Blocks → Corners → Midges → Wings → +-centers → X-centers`), and exact 120-point Schreier-Sims BSGS verification modulo $(S_4)^6 \times (S_4)^6$.
- `src/5x5/cube3d5.js` & `src/5x5/net-ui5.js` — Seamless 5×5×5 Canvas 2D renderer (with 3-slab animated outer/wide/inner/middle-slice turns) and 240-seam interactive SVG net with click-and-drag seam painting.

## Credits & License

By [Josh Mermelstein](https://joshmermelstein.com/). Released under the [MIT License](LICENSE).
