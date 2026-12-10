# Morning Report — Pool Practice App

All three build phases (Shared Virtual Table, Drill Planner + Physics Shot Helper, and Club/Photo Tracing/PWA) are complete, verified, and pushed.

---

## 1. Repository Link & How to Run the App

- **Public GitHub repository:** https://github.com/siahjinhim/pool-practice-app-web
- **Licence:** GNU GPL v3.0 (`LICENSE`), crediting [`tailuge/billiards`](https://github.com/tailuge/billiards) at commit `8de2f6da2350857ed2c8886eb583b7024cc456df`.

### Exact steps to run it on your computer

You need Node.js (version 20+) installed.

```bash
git clone https://github.com/siahjinhim/pool-practice-app-web.git
cd pool-practice-app-web
npm install
npm run dev
```

Then open the local web address shown in the terminal (usually `http://localhost:5173`).
*(On Windows PowerShell if script execution is restricted, run `npm.cmd install` and `npm.cmd run dev` instead of `npm`.)*

---

## 2. What Works (and How I Checked It)

- **Shared 9 ft virtual pool table:** True-to-scale 2D SVG table (`2.54 m × 1.27 m` playing surface, `0.028575 m` ball radius, six pockets, rails, diamonds), cue ball + balls 1–10 in standard colours and stripes, drag/tap ball tray, non-overlapping placement that allows rail-frozen and ball-frozen positions, touch lift offset so your finger does not hide the ball on a phone, undo/redo/clear, and versioned saved layouts.
  - *Checked with:* 7 geometry/history unit tests, live mouse-drag checks, and desktop + phone E2E tests.
- **Physics engine (`tailuge/billiards` @ `8de2f6da2350857ed2c8886eb583b7024cc456df`):** Ported headless behind one small `simulate(layout, strike, aimAngle)` interface, calibrated for a 9 ft pool table with medium cloth, 1–10 power scale, and verified right/left side-spin direction.
  - *Checked with:* All 9 automated test groups covering every Section 4.5 rule (throw tolerance, left/right cut directions, stun/follow/draw tangent bending, straight shot stop/draw/follow, rail rebound angle, right/left spin rail rebound, no ball/rail tunneling, strict step-by-step energy non-gain, and mirrored layout symmetry).
- **Shot Helper:** Runs in a Web Worker (~0.05–2.8 s) so the page never freezes. Recommends one shot with object ball path, dotted cue ball path, ghost ball, shaded landing area from perturbation re-simulations, cue-ball spin diagram + plain-English spin & power labels, template-written explanation sentence, faded next-two-ball position plan, 1-rail and 2-rail kicks when snookered (labelled approximate), legal-hit-only fallback when pockets are blocked, and honest "no shot" when boxed in.
  - *Checked with:* 11 recommender unit tests (every recommendation independently re-simulated to verify it does what the screen claims), 22 visually inspected shot diagrams in `docs/shot-review.md`, and live desktop + phone browser tests.
- **Drill Planner:** Completely independent of physics (enforced by an ESLint import boundary). Includes 10 original starter drills (stop, follow, draw, 1-rail position, short 3-ball run-outs), create/edit/duplicate/delete/search/filter/favourite, drawing tools for solid/dotted cue & object paths with bends, target zones, table notes, shared spin & power display, success goals, practice attempt logging & history, client-side reference image compression + EXIF/location stripping (enabled after drawing and shown below the drill), IndexedDB persistence across reloads, JSON export/import with bad-file validation, and "Open in Shot Helper".
  - *Checked with:* Unit tests, live browser stress tests (2400×1600 photo compressed to ~9 KB JPEG, corrupt/overlapping JSON imports rejected cleanly, reload persistence verified), and E2E tests on desktop & phone.
- **Photo Tracing:** Manual on-device table tracing (photo is never uploaded) with 4-corner perspective homography, live magnifier loupe, cloth-contact tapping reminder, side/end view toggle, 180° rotate, and swap-sides controls.
  - *Checked with:* 3D pinhole perspective projection unit tests for both side and end views (< 1 mm accuracy), plus live E2E tests using generated end-view and side-view perspective table images.
- **Accounts, Sharing, Responsive Phone Layout & PWA:** Full Supabase SQL migrations (`supabase/migrations/0001_club_schema_and_rls.sql`, `0002_storage_rules.sql`) enforcing invite-only Google access, private-by-default drills, creator-only edit, creator/admin delete, private-to-owner attempt logs, and visibility-matched private Storage images. Works fully offline in local mode when `.env` is not set, includes "Move my local drills into my account", responsive phone/computer design (tested down to `360px` wide with zero horizontal overflow), and home-screen install manifest + service worker.
  - *Checked with:* 6 permission & SQL migration verification unit tests, live offline mode checks, and PWA manifest check.
- **Full verification & bug-hunting:**
  - Two consecutive clean bug-hunting passes found zero serious bugs and zero browser console errors.
  - Fresh clone from GitHub passed `npm ci`, `typecheck`, `lint`, `test` (40/40 passed), `build`, and `test:e2e` (8/8 passed across desktop & phone).

---

## 3. What Doesn't Work, Is Untested, or Is Blocked

- **Live Supabase / Google sign-in & live PostgreSQL RLS execution (blocked on accounts & Docker):** Docker is not installed on this computer and setting up Supabase + Google OAuth requires your own accounts, so I did not create online accounts or deploy the site. The SQL migrations, RLS policies, private Storage rules, and permission logic were verified via automated unit/static tests (`src/cloud/permissions.test.ts`), and the local-mode fallback was tested in the browser, but live Google sign-in and live PostgreSQL RLS should be verified once you complete `docs/setup-online.md`.
- **GitHub Actions workflow auto-push (blocked by CLI token scope):** Your signed-in `gh` token has `repo` scope but not `workflow` scope, so GitHub refused pushing `.github/workflows/ci.yml`. Per your brief, I removed it from the commit and saved the exact workflow file at `docs/ci-workflow.yml.txt`. All checks that the workflow runs were verified locally and from a fresh clone.

---

## 4. Decisions Made for You

- **Repository name:** `pool-practice-app` already existed as a private repo under your account, so I created a new public repo named `pool-practice-app-web` and left your existing private repo untouched. All commits use your GitHub no-reply email address.
- **Zero `three.js` dependency:** Replaced `three.js`'s `Vector3` inside the vendored physics code with a small ~140-line `Vector3` class (`src/physics/vendor/vec3.ts`) so the Web Worker stays tiny (~50 kB) and fast.
- **Physics tuning:** Calibrated medium 9 ft cloth at `mu = 0.016` and `muS = 0.14`, scaled throw-compensation aim adjustments by cue-to-object distance (so long shots stay accurate), fixed `forceRoll()` so mechanical energy never increases on sliding-to-rolling transitions, and kept all shot-selection weights in one easy-to-edit file (`src/recommender/weights.ts`).
- **Windows compatibility:** Added a `rollup` WebAssembly override (`@rollup/wasm-node`) in `package.json` so Vite and Vitest run cleanly under Windows Application Control without changing any system settings. Playwright automatically uses Microsoft Edge locally on Windows and standard Chromium on Linux/CI.
- **Visual design:** Dark emerald/charcoal palette designed to be low-glare and easy to read in a dim pool hall, with large 44 px+ touch targets and non-sticky mobile navigation.

---

## 5. What You Need to Do (in Order)

1. **Check `docs/shot-review.md`:** Look through all 22 shot pictures and the Spin / Power / Reason notes. I flagged Shots **07** (soft follow vs draw on a diagonal), **09** (thin follow-up angle after long pot), and **19/21** (approximate kicks) for your eye — if you want to adjust shot preferences (e.g. preferring draw or softer/firmer speeds), all weights are in `src/recommender/weights.ts`.
2. **Try the app locally:** Run `npm install` and `npm run dev` (or `npm.cmd` in PowerShell), test placing layouts in the Shot Helper, try a couple of starter drills, and test Photo Trace with a real photo of your table.
3. **Enable GitHub Actions CI (optional, 1 minute):** On GitHub, create `.github/workflows/ci.yml` and paste in the contents of `docs/ci-workflow.yml.txt` so every future push runs typecheck, lint, unit tests, build, and Playwright tests automatically.
4. **Set up free online club sharing when ready:** Follow the numbered beginner steps in `docs/setup-online.md` to create your free Supabase project, run the two SQL migration files, turn on Google sign-in, make yourself admin, put the app online on Cloudflare Pages or Netlify, and invite your club members.
