# Pool Practice App — Build Progress

## Repository & Setup
- [x] Create new public GitHub repo (`https://github.com/siahjinhim/pool-practice-app-web`, since `pool-practice-app` already existed as a private repo)
- [x] Configure local git no-reply email (`75484422+siahjinhim@users.noreply.github.com`)
- [x] Add `LICENSE` (GPL-3.0), `README.md`, `.gitignore`, `docs/brief.md`, `docs/progress.md`
- [x] Scaffold TypeScript (strict), React, Vite, Vitest, ESLint, Playwright
- [x] Add GitHub Actions CI template in `docs/ci-workflow.yml.txt` (GitHub OAuth token lacked `workflow` scope; all checks run locally and verified from a fresh clone)

## Phase 1: Shared Virtual Table
- [x] Core types (`BallId`, `Point`, `Layout`, `CueStrike`, versioned schema) in metres
- [x] True-to-scale 9 ft SVG table (2.54 m × 1.27 m, 6 pockets, rails, diamonds)
- [x] Cue ball + balls 1–10 with standard colours, numbers, stripes
- [x] Drag from tray, move on table, remove from table
- [x] Collision/boundary enforcement (no overlap, allow frozen to rail/balls)
- [x] Undo, redo, clear table
- [x] Mouse & touch support with finger-offset lifting on touch
- [x] Saved layouts in browser storage (versioned)

## Phase 2a: Physics Engine (`tailuge/billiards` @ `8de2f6da2350857ed2c8886eb583b7024cc456df`)
- [x] Port simulation core cleanly behind `simulate(layout, strike, aimAngle)` interface (zero 3D/three/view/network deps)
- [x] Calibrate for 9 ft pool table (`R = 0.028575`, mass `0.17`, `X = 1.27`, `Y = 0.635`, `mu = 0.016`, `muS = 0.14`, pocket geometry, 1–10 power scale, single-place side spin sign fix, momentum-conserving rolling transition)
- [x] Pass all Section 4.5 automated physics rules tests

## Phase 2b: Shot Recommender & Shot Helper UI
- [x] Direct pot search with distance-scaled throw/spin aim compensation and candidate filtering
- [x] 1-rail and 2-rail kick search when snookered + legal-hit-only fallback
- [x] Weighted scoring in `src/recommender/weights.ts`, last-ball safest pot mode
- [x] Shaded landing area via perturbation re-simulation
- [x] Next-two-ball lookahead plan
- [x] Web Worker execution (~0.1–2.8 s depending on complexity)
- [x] Recommender automated tests (straight, blocked, 1-rail kick, 2-rail kick, scratch avoidance, last ball, 1-rail vs 5-rail, rail-frozen pot, long cut, frozen/pocket-jaw/boxed-in edge cases, re-simulation verification)
- [x] Shot Helper UI (object path, dotted cue path, ghost ball, shaded landing zone, spin cue-ball graphic + words, power 1–10 + label, template reason, lighter next-2-ball plan, approximate notice)

## Phase 2c: Drill Planner
- [x] Drill data model (versioned, independent of physics — enforced via ESLint `no-restricted-imports`)
- [x] Create, edit, duplicate, delete, search, filter drills
- [x] Draw cue/object paths (solid/dotted, optional bends), target zones, text notes
- [x] Optional spin & power using shared `SpinPowerDisplay`
- [x] Success goal + attempt logging & history
- [x] Reference images (client-side canvas compress, strip EXIF/location, display below drill after drill is drawn)
- [x] IndexedDB persistence + JSON export/import with malformed-file rejection
- [x] "Open in Shot Helper" button

## Checkpoint: Shot Review
- [x] Generate 22 varied layouts (including 1-rail & 2-rail kicks) with PNG screenshots in `docs/shot-review.md`
- [x] Visually inspect every picture against Sections 4.3 & 4.5; fixed pocket-entry path hooks, long-shot throw scaling, rail-frozen pots, and traffic avoidance

## Phase 3: Club Version
- [x] Photo tracing (4 corner pockets, cloth-contact ball placement prompt, projective homography, magnifier loupe, end/side & rotate/swap orientation, on-device only, perspective ground-truth tests < 1 mm)
- [x] Accounts & sharing (Supabase SQL migrations `0001` & `0002`, RLS policies, private Storage rules, `.env.example`, offline local mode fallback, invite-only Google sign-in, admin panel, favourites/copy, local-to-cloud migration, backup export notice, `docs/setup-online.md`)
- [x] Phone & computer responsive layouts, dim pool hall dark theme, large touch targets
- [x] PWA manifest & service worker (installable to home screen)
- [x] 10 original starter drills (stop, follow, draw, 1-rail position, short 3-ball run-outs)

## Verification & Bug Hunting
- [x] Live browser walkthrough across all flows (desktop & phone) with visual screenshot inspection
- [x] Initial bug-hunting fixes (PhotoTracer state update, blank new drill title, pill casing, mobile header)
- [x] Clean bug-hunting pass #1 (0 issues) + visual re-inspection
- [x] Clean bug-hunting pass #2 (0 issues)
- [x] Fresh clone verification (`npm ci`, `typecheck`, `lint`, `test`, `build`, `test:e2e`)
- [x] Write `docs/morning-report.md`

## Decisions Made
- **Repo name:** Created `pool-practice-app-web` because `pool-practice-app` already existed as a private repository under the user's account; left the existing private repo untouched.
- **No `three` dependency:** Replaced `three.js` `Vector3` in the vendored physics engine with a tiny zero-dependency `Vector3` (`src/physics/vendor/vec3.ts`), keeping the Web Worker bundle at ~50 kB.
- **Physics calibration:** Tuned `mu = 0.016` and `muS = 0.14` (medium worsted cloth), fixed `forceRoll()` to conserve angular momentum so energy decreases monotonically on every step, and negated `tipsRight` in one place (`strikeToVendorOffset`) to match real right/left rail spin.
- **Rollup WebAssembly override:** Configured `"overrides": { "rollup": "npm:@rollup/wasm-node@^4.35.0" }` so Vite and Vitest run cleanly on Windows systems with Application Control without modifying OS security settings.
- **Playwright channel:** Uses system Microsoft Edge on Windows locally (trusted by Application Control) and standard Playwright Chromium on Linux/CI.
- **GitHub Actions CI:** GitHub rejected `.github/workflows/ci.yml` because the CLI token lacks the `workflow` scope; saved the exact workflow to `docs/ci-workflow.yml.txt`.

## Untested / Blocked (Requires User Accounts or Docker)
- **Live Supabase / Google OAuth sign-in & live PostgreSQL RLS execution:** Docker is not installed on this machine and online Supabase/Google accounts require your personal logins. SQL migrations, RLS clauses, private bucket config, and permission matrix were verified via automated static/unit tests (`src/cloud/permissions.test.ts`), while live OAuth + live Postgres RLS remain to be verified once you follow `docs/setup-online.md`.
- **GitHub Actions workflow execution:** Needs you to copy `docs/ci-workflow.yml.txt` to `.github/workflows/ci.yml` in GitHub (or refresh CLI token with `workflow` scope).
