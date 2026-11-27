# Bandaged Cube Studio

A zero-dependency web app for solving undocumented bandaged 3×3×3 Rubik's cubes. Paste a 54-bit hex signature (or click seams on the 2D net) and get:

1. **Restore Shape** — Bidirectional BFS shortest path (in outer-face HTM) from a scrambled bandaged shape back to your solved shape, with an interactive step-through 3D player.
2. **Solving Guide** — Automatically decomposes your cube into rigid piece stages (bandaged blocks, unbandaged corners, unbandaged edges), picks the lowest-coupling stage order (with instant manual `↑`/`↓` reordering), and synthesizes concise, human-structured sequences (`(A) × k`, `[A, B]`, `[A : B]`, `A · B`, plus WCA `M/E/S` slices when legal and shorter) with drag-to-orbit 3D previews and one-click Twizzle links.

## Notation

- Outer face turns: `B L U R D F` (clockwise), `'` (counter-clockwise), `2` (180°).
- Middle slices (Solving Guide only, when legal and net-zero center rotation): `M` (follows `L`), `E` (follows `D`), `S` (follows `F`).
- Structured formulas:
  - `[A, B]` = `A B A' B'` (commutator)
  - `[A : B]` = `A B A'` (conjugate)
  - `(A) × k` = repeat `A` `k` times
  - `A · B` = `A` followed by `B`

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

- `src/cube.js` — 54-bit `BigInt` bandaged cube model, 2D net bond layout, face blocker masks, precompiled shift-and-mask turns, WCA slice expansion/folding, and single-pass $O(N)$ sequence simplification.
- `src/symmetry.js` — Exact 3D bond coordinates and full 48-element octahedral symmetry group ($O_h$).
- `src/cubie.js` — 3×3×3 cubie simulator plus a compact 26-cubie typed-array state engine ($SO(3) \cap O_h$ lookup tables) for fast composition, commutators, orders, and symmetry conjugation.
- `src/solver.js` — Bidirectional BFS shortest-path solver and randomized out-and-back walks.
- `src/guide.js` — Rigid piece decomposition, node-budgeted BFS loop harvesting, structured commutator/power/orientation synthesis, symmetry orbit deduplication, auto stage ordering, and instant stage curation.
- `src/worker.js` — Module Web Worker running cubeshape search and guide synthesis off the main thread.
- `src/cube3d.js` — Zero-dependency Canvas 2D seamless bandaged 3D renderer (face-first planar rendering, auto-aimed piece highlighting with colored centers, and animated step player).
- `src/net-ui.js` — Interactive SVG cube net component.
- `src/app.js` — Application controller and URL hash state synchronization.

## Credits & License

By [Josh Mermelstein](https://joshmermelstein.com/). Released under the [MIT License](LICENSE).
