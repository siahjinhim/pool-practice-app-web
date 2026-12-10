# Pool Practice App

A free, open-source web app for 9-ball and 10-ball pool players, built around a shared 9 ft virtual pool table.

## Features

- **Shared 9 ft virtual pool table**: True-to-scale 2D table (2.54 m × 1.27 m playing surface) with cue ball and balls 1–10, drag-and-drop placement, touch-friendly dragging, undo/redo, and clear table.
- **Drill planner**: Create, edit, duplicate, search, filter, and practice drills with drawn cue/object ball paths, target zones, table notes, spin/power indicators, reference images (compressed with metadata stripped), attempt history logs, and JSON export/import.
- **Shot helper**: Place balls on the table and get a physics-simulated shot recommendation showing object ball path, dotted cue ball path, ghost ball aim point, spin diagram, power (1–10), shaded landing area, next-two-ball position plan, and 1-rail / 2-rail kick suggestions when snookered.
- **Photo tracing**: Trace a real table photo (from end or side view) by tapping the four corner pockets and ball contact points to copy a layout onto the virtual table.
- **Club sharing (optional)**: Works completely offline in local mode with no login. Optionally connect to a free Supabase project for invite-only Google sign-in and sharing drills with your pool club (see [`docs/setup-online.md`](docs/setup-online.md)).

## Running locally (for beginners)

You need [Node.js](https://nodejs.org/) (version 20 or newer) installed on your computer.

1. Download or clone this repository:
   ```bash
   git clone https://github.com/siahjinhim/pool-practice-app-web.git
   cd pool-practice-app-web
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Start the app:
   ```bash
   npm run dev
   ```
4. Open the local address printed in your terminal (usually `http://localhost:5173`).

### Optional: online club mode

Without any configuration, the app runs in local mode and saves everything in your browser. To enable invite-only club accounts and shared drills on the free Supabase tier, follow [`docs/setup-online.md`](docs/setup-online.md).

## Running checks

```bash
npm run typecheck
npm run lint
npm run test
npm run build
npm run test:e2e
```

## Licence and credits

This project is licensed under the **GNU General Public License v3.0 (GPL-3.0)** — see [`LICENSE`](LICENSE).

### Physics engine credit

The pool ball physics simulation is adapted from [`tailuge/billiards`](https://github.com/tailuge/billiards) (commit `8de2f6da2350857ed2c8886eb583b7024cc456df`), licensed under GPL-3.0. All credit for the original rigid-body cushion, ball collision, spin, and rolling/sliding simulation goes to the author of `tailuge/billiards`.
