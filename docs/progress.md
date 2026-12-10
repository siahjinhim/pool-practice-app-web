# Pool Practice App — Build Progress

## Repository & Setup
- [x] Create new public GitHub repo (`https://github.com/siahjinhim/pool-practice-app-web`, since `pool-practice-app` already existed as a private repo)
- [x] Configure local git no-reply email (`75484422+siahjinhim@users.noreply.github.com`)
- [x] Add `LICENSE` (GPL-3.0), `README.md`, `.gitignore`, `docs/brief.md`, `docs/progress.md`
- [ ] Scaffold TypeScript (strict), React, Vite, Vitest, ESLint, Playwright
- [ ] Add GitHub Actions CI (or `docs/ci-workflow.yml.txt` if token lacks `workflow` scope)

## Phase 1: Shared Virtual Table
- [ ] Core types (`BallId`, `Point`, `Layout`, `CueStrike`, versioned schema) in metres
- [ ] True-to-scale 9 ft SVG table (2.54 m × 1.27 m, 6 pockets, rails, diamonds)
- [ ] Cue ball + balls 1–10 with standard colors, numbers, stripes
- [ ] Drag from tray, move on table, remove from table
- [ ] Collision/boundary enforcement (no overlap, allow frozen to rail/balls)
- [ ] Undo, redo, clear table
- [ ] Mouse & touch support with finger-offset lifting on touch
- [ ] Saved layouts in browser storage (versioned)

## Phase 2a: Physics Engine (`tailuge/billiards` @ `8de2f6da2350857ed2c8886eb583b7024cc456df`)
- [ ] Port simulation core cleanly behind `simulate(layout, strike, aimAngle)` interface (no 3D/view/network deps)
- [ ] Calibrate for 9 ft pool table (`R = 0.028575`, mass `0.17`, `X = 1.27`, `Y = 0.635`, tuned `mu`, pocket geometry, cushion height, 1–10 power scale, side spin sign fix)
- [ ] Pass all Section 4.5 automated physics rules tests

## Phase 2b: Shot Recommender & Shot Helper UI
- [ ] Direct pot search with throw/spin aim compensation and candidate filtering
- [ ] 1-rail and 2-rail kick search when snookered + legal-hit-only fallback
- [ ] Weighted scoring (single clearly named config file), last-ball safest pot mode
- [ ] Shaded landing area via perturbation re-simulation
- [ ] Next-two-ball lookahead plan
- [ ] Web Worker execution (~3 s target)
- [ ] Recommender automated tests (straight, blocked, 1-rail kick, 2-rail kick, scratch avoidance, last ball, 1-rail vs 5-rail, re-simulation verification)
- [ ] Shot Helper UI (object path, dotted cue path, ghost ball, shaded landing zone, spin cue-ball graphic + words, power 1–10 + label, template reason, lighter next-2-ball plan, approximate notice)

## Phase 2c: Drill Planner
- [ ] Drill data model (versioned, independent of physics)
- [ ] Create, edit, duplicate, delete, search, filter drills
- [ ] Draw cue/object paths (solid/dotted, optional bends), target zones, text notes
- [ ] Optional spin & power using shared display
- [ ] Success goal + attempt logging & history
- [ ] Reference images (client-side compress, strip EXIF/location, display below drill)
- [ ] IndexedDB persistence + JSON export/import
- [ ] "Open in Shot Helper" button

## Checkpoint: Shot Review
- [ ] Generate 20+ varied layouts (including kicks) with screenshots in `docs/shot-review.md`
- [ ] Inspect every picture against Sections 4.3 & 4.5; fix physics/selection issues

## Phase 3: Club Version
- [ ] Photo tracing (4 corner pockets, cloth-contact ball placement, homography, magnifier, orientation swap/rotate, on-device only, perspective tests with known ground truth)
- [ ] Accounts & sharing (Supabase SQL migrations, RLS policies, Storage rules, `.env.example`, local mode fallback, invite-only Google sign-in, admin panel, favourites/copy, local-to-cloud migration, backup export notice, `docs/setup-online.md`)
- [ ] Phone & computer responsive layouts, dim pool hall dark theme, large touch targets
- [ ] PWA manifest & service worker (installable to home screen)
- [ ] ~10 original starter drills (stop, follow, draw, 1-rail position, 3-ball run-outs)

## Verification & Bug Hunting
- [ ] Open and test live app across all flows (desktop & phone) with screenshots
- [ ] Bug-hunting pass #1 (clean)
- [ ] Bug-hunting pass #2 (clean)
- [ ] Fresh clone verification (typecheck, lint, unit tests, e2e tests, production build)
- [ ] Write `docs/morning-report.md`

## Decisions Made
- **Repo name:** Created `pool-practice-app-web` because `pool-practice-app` already existed as a private repository under the user's account; left the existing private repo untouched.
- **Node/npm on Windows:** Using `npm.cmd` / `npx.cmd` in PowerShell to avoid altering the system's PowerShell ExecutionPolicy.
- **GitHub Actions workflow scope:** `gh auth status` shows token scopes `'gist', 'read:org', 'repo'` (no `workflow` scope). Will attempt or save workflow as `docs/ci-workflow.yml.txt` per Section 10 if GitHub rejects `.github/workflows/ci.yml`.
- **Docker/Local Supabase:** Docker is not installed on this machine; will test Supabase SQL migrations, RLS rules, and permission logic via automated static/unit verification tests and document what remains untested until a live Supabase project is created.

## Known Bugs / Blockers
- None yet.

## Next Step
Initial commit & push of LICENSE/README/.gitignore/docs, then scaffold Vite + React + TS strict + Vitest + ESLint + Playwright.
