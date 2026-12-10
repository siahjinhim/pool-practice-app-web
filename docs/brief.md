# Build a pool practice app (drills + shot helper)

You are building a free, open-source web app for pool players. I play 9-ball and 10-ball. I am not necessarily a programmer, so explain choices and setup steps in plain English.

Read this whole brief before writing code. The product decisions in it are settled, so don't reopen them.

**I will be asleep while you work.** Build Phases 1, 2 and 3 without waiting for me. Don't ask questions or stop for approval. Choose sensible defaults, write them down, and keep going until the finish line in section 9 is met. Section 10 explains how to work unattended.

## 1. What the app does

The app has two main features that share one virtual pool table:

1. **Drill planner.** Draw, save, find and practise drills. It needs no physics.
2. **Shot helper.** I enter a table layout. The app recommends the easiest sensible shot, with the spin, the power, and a dotted line for the cue ball's path.

It is a practice tool, not for live use during matches. I will use it first, then invite 30-50 members of my pool club.

### Fixed constraints

- **Cost:** it must run at no cost, using free tiers only. No paid APIs, paid AI or paid hosting.
- **Platform:** a web app. Computer first, then phone browsers, installable to the home screen.
- **Licence:** the project is open source under GPL-3.0, because it reuses a GPL-3.0 physics engine.
- **Table:** 9 ft only, standard ball colours, medium cloth speed.
- **Games:** 9-ball and 10-ball. The lowest-numbered ball on the table must always be hit first.
- **Language:** English only.

### Not in version 1

Live camera tracking, automatic ball recognition, jump shots, bank shots, combinations, caroms, safeties, 8-ball, other table sizes, skill settings, success percentages, comments, likes, Elo and leaderboards.

Do not build these or add placeholder screens for them.

## 2. Shared virtual table

Build this first, as one reusable component for both features.

- Top-down 9 ft table drawn to scale, with six pockets, rails and diamonds.
- Cue ball plus balls 1-10, in standard colours with numbers and stripes.
- Drag balls from a tray onto the table, move them, and remove them.
- Balls cannot overlap or sit outside the playing surface. Let balls sit frozen to a rail or to each other.
- Undo, redo and clear table.
- Works with mouse and touch. On a phone, dragging must not hide the ball under the finger.
- Pure 2D. SVG is recommended. No 3D view is needed.

**One coordinate system everywhere:** metres, origin at the table centre, x along the long side, y along the short side. The playing surface is 2.54 m x 1.27 m between cushion noses. Ball radius is 0.028575 m. Store layouts in these units, never in pixels.

Suggested core types (improve them if you have a good reason):

```ts
type BallId = "cue" | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10
type Point = { x: number; y: number }           // metres from table centre
type Layout = { balls: { id: BallId; position: Point }[] }  // each id at most once
type CueStrike = { tipsRight: number; tipsHigh: number; power: number } // negative = left / low; power 1-10
```

Give saved data a version number so that old drills still open after future changes.

## 3. Drill planner

Each drill contains:

- Name, written instructions, difficulty and tags
- Ball layout
- Drawn cue ball path and object ball path lines, as dotted or solid lines with optional bends
- Target zones for where the cue ball should finish
- Text notes placed on the table
- Optional spin and power, using the same display as the shot helper
- A success goal, such as "7 out of 10"
- Optional extra reference images, uploaded after the drill is drawn

The drawing is always the main content. An uploaded image is only an extra reference and never replaces the drawing. Compress images before saving, remove location and other metadata, and show them below the drill.

I can create, edit, duplicate, delete, search and filter drills. I can also log attempts (date, successes out of tries, optional note) and see my history for each drill.

Include a button that opens any drill's layout in the shot helper.

## 4. Shot helper

### 4.1 What the user sees

After I place the balls and press "Suggest a shot", show **one** recommended shot:

- The object ball's path to the pocket
- The cue ball's full path as a **dotted line**, including rail contacts
- A shaded area showing roughly where the cue ball will stop
- The ghost ball position, so I know where to aim
- **Spin:** a dot on a cue ball picture, with words such as "one tip low, half a tip left"
- **Power:** 1-10 with a description, such as "4/10, soft"
- One short sentence explaining why this shot was chosen, written from templates and not by an AI model
- A rough position plan for the next two balls, visually lighter than the main shot

If I miss the planned position, I can move the cue ball and ask again. Tell the user that paths are approximate.

### 4.2 Physics decides, not a language model

Every path must come from the physics simulation. Never draw a guessed or decorative line. If no valid shot is found, say so.

### 4.3 How to choose a shot

**Step 1: check what is possible.** Find the lowest-numbered ball. Check whether the cue ball can reach it directly, allowing for ball width and blocking balls.

**Step 2a: it can be reached.** For each pocket, check that the object ball's route is clear and the cut angle is possible. Simulate a range of speeds and spins. Adjust the aim so that the object ball still goes in after throw and spin are included.

Reject a candidate if:

- the cue ball hits a different ball first
- the cue ball is pocketed
- the object ball does not go in, or only goes in off a rail or another ball
- it disturbs other balls in a way that ruins the next shot

**Step 2b: it is snookered.** Find a **1-rail kick**. If none works, find a **2-rail kick**. The goal is a legal hit: contact the lowest ball first, then pocket a ball or have any ball reach a rail. Pocketing a ball is a bonus. Label kicks "approximate". Do not suggest jump shots.

**Step 2c: it can be reached but has no direct pot.** Say "no good pot found". If a legal hit is possible, show the simplest one and label it as a legal hit only.

**Step 3: choose the easiest.** Prefer, in this order:

1. An easier pot: not too thin, not too long, with a good pocket angle
2. No scratch risk, and a cue ball position that leaves a makeable shot on the next ball
3. Fewer cue ball rail contacts
4. Softer speed
5. Less side spin

Example: if follow with one rail and hard draw with five rails both reach position, always choose the one-rail follow. The five-rail shot needs far too much power to be a sensible recommendation.

Don't apply this as a rigid sort where a tiny difference in pot difficulty beats a much simpler cue ball route. Use bands or a weighted score, keep the weights in one clearly named place, and make them easy to tune. For the last ball, position no longer matters, so choose the safest pot. Do not show a success percentage.

**Shaded area:** re-simulate the chosen shot with small changes to speed, spin and aim, and draw a region around the stopping points.

**Next two balls:** for the best few candidates, look ahead from where the cue ball stops. Use a simpler search and keep it general.

### 4.4 Physics engine

Reuse the simulation code from https://github.com/tailuge/billiards (TypeScript, GPL-3.0). Reviewed at commit `8de2f6da2350857ed2c8886eb583b7024cc456df`. Use that commit so these notes stay accurate, keep the licence and credit the author.

Take only the simulation, not the game, its 3D view or its networking. Put it behind one small interface, so it can be replaced later:

```ts
simulate(layout, strike, aimAngle) -> { paths per ball, events, final positions, pocketed balls }
```

Run the search in a Web Worker so that the page never freezes. Aim for a suggestion within about 3 seconds on an ordinary laptop.

**What I found by running this code outside a browser page:**

- The simulation is in `src/model`. `Table.advance(dt)` steps it, `cueStrike()` in `src/model/physics/physics.ts` creates the shot, and `table.outcome` records collisions, cushions and pots. The original step is `dt = 0.001953125`.
- It runs without graphics: `Ball` and `Table` skip their visual parts when `document` is undefined, as in Node or a Web Worker. Some model files still import view code, which you should untangle.
- **Its defaults are not a 9 ft pool table.** The default ball radius is 0.03275 and mass 0.23. I used radius 0.028575, mass 0.17 and rolling friction (`mu`) 0.01. Treat 0.01 as a starting value to tune.
- Table and pocket sizes are calculated from the ball radius when the module loads. After changing the radius, set the table size and call `PocketGeometry.scaleToRadius(R)`.
- `TableGeometry.tableX` and `tableY` are the limits for the ball's **centre**. Use `1.27 - R` and `0.635 - R`. Set `X = 1.27` and `Y = 0.635`.
- Constants and table geometry are global and changeable. Set them once at startup.
- `maxPower` is calculated from the original radius at load time. Define your own 1-10 power scale in metres per second.
- **Side spin is reversed from what you may expect:** in my test, a positive `offset.x` acted as **left** spin. Convert it in one place and test it.
- Strike offsets are fractions of the ball radius, limited to about 0.45. Use 3 tips = 0.45 as a starting scale.
- A centre-ball hit does not always stop the cue ball. Over distance it picks up forward roll, so a stop shot needs a low hit. Spin advice must come from the simulation.
- Check that pocket sizes and cushion height suit a pool table, since some values may come from carom or snooker settings.

### 4.5 No impossible reactions

It's fine if a line is slightly off. It is **not** fine if a ball reacts in a way that cannot happen. Write automated tests for these rules:

- The object ball leaves along the line between the two ball centres at contact, allowing a few degrees for throw.
- Cue ball contacts the object ball's **left** side (seen from behind the cue ball): the object ball goes **right** and the cue ball first goes **left**. The mirror case is also true.
- A stun shot, with no forward or back spin at contact, leaves close to the tangent line.
- Follow bends forward from the tangent line. Draw bends back.
- On a straight shot: draw comes back, stun stops almost dead, and follow goes forward.
- With no side spin, the cue ball leaves a rail on the opposite side of the perpendicular from where it came.
- Right spin into a rail straight on makes the cue ball rebound to the shooter's right. Left spin does the opposite.
- Balls never pass through each other or the rails.
- Balls never gain energy from a collision or a rail.
- Mirrored layouts give mirrored results.

Also test the recommender with fixed layouts: an easy straight shot, a blocked path, a 1-rail kick, a 2-rail kick, an obvious scratch to avoid, the last ball, and the one-rail versus five-rail choice. Check every recommendation by simulating it again and confirming that it does what the screen claims.

## 5. Photo tracing (Phase 3)

This is a quick way to copy a real table into the app. It is manual, not automatic recognition.

1. I take or choose a photo of the table.
2. I tap the four corner pockets, in an order the app shows me.
3. I tap each ball and pick its number. Ask me to tap where the ball touches the cloth, because tapping the top of the ball shifts its position.
4. The app corrects the photo's angle and places the balls on the virtual table.
5. I drag balls to fix any mistakes.

Photos may be taken from the end or the side of the table, so include a way to swap or rotate the orientation. Include a magnifier for accurate tapping.

Tracing happens on the device. The traced photo is never uploaded unless I choose to attach it to a drill as a reference image.

## 6. Accounts and sharing (Phase 3)

- Google sign-in, invite-only. Having a Google account alone must not give access.
- Supabase free plan for accounts, database and image storage. Free static hosting for the app.
- The creator chooses whether each drill is **private** (only them) or **public** (signed-in club members only, never the open internet). New drills start as private.
- Only the creator can edit a drill. The creator or an admin can delete it.
- Members can save a public drill as a favourite or make their own copy.
- Attempt logs are visible only to the person who made them.
- A drill's reference images follow the same visibility as the drill.
- I am the admin. I can invite members, remove members and remove drills.
- Members can export their own drills. The admin can export all drills as a backup. Tell members that this backup includes private drills.

Enforce these permissions in the database and storage rules, not only by hiding buttons. Test that one member cannot read or change another member's private drills, images or attempts.

**You cannot finish the online setup without me**, because the Supabase project and the Google sign-in need my accounts. Build and test everything up to that point:

- Write the full database schema, permission rules and storage rules as migration files.
- Test them against a local Supabase if Docker is available. If it isn't, test what you can another way and clearly list what remains untested.
- Read connection settings from environment variables, with a safe `.env.example`. Without those settings, the app must still work fully in local mode with no login.
- Write `docs/setup-online.md`: numbered beginner steps for creating the Supabase project, setting up Google sign-in, making me admin, inviting a member and putting the app online.

Do not create online accounts, and do not put the app online yourself.

Check the current free-tier limits before writing those steps. Supabase free projects can pause after about a week of low activity, so explain how to restart one. Never put secret keys in the code or the browser.

## 7. Build phases

**Phase 1: shared table.** Virtual table, ball placement and saved layouts.

**Phase 2: drill planner and shot helper.** These are independent after Phase 1, so build them side by side. No login. Save data in the browser (IndexedDB), and include export and import.

**Checkpoint: review your own shots, then continue.** Create at least 20 varied example layouts, including kicks, and save a picture of each suggestion in `docs/shot-review.md` with the spin, power and reason. Look at every picture and compare it with sections 4.3 and 4.5. Fix impossible reactions, and fix choices where a clearly simpler shot was available. Then start Phase 3. I will check the same page when I wake up, so mark any shot you are unsure about.

**Phase 3: club version.** Accounts, sharing, photo tracing, phone layout, home screen install, and moving my local drills into my account. Add about 10 original starter drills covering stop, follow, draw, one-rail position and short 3-ball run-outs. Do not copy layouts from books or paid courses.

**Later, not now:** basic safeties, automatic ball recognition from photos, then Elo, leaderboards and personal milestones such as break-and-runs. Keep the code tidy enough to add these.

## 8. Technical guidance

- TypeScript in strict mode, React and Vite are recommended. Use Vitest for logic tests and Playwright for the main user flows.
- Keep four parts separate: table and layout, drills, physics, and shot recommendation. Drills must not depend on physics.
- Keep the code simple. Add no libraries or layers without a clear need.
- The design should be clean and easy to read in a dim pool hall, with large touch targets.
- Include a README with setup instructions for a beginner, the GPL-3.0 licence and credit to the physics engine.

## 9. Finish line

You are finished only when every item below is true, or is listed as blocked with the reason and what you tried.

**Features**

- I can place balls, get a suggestion and see the dotted path, spin, power, landing area and the plan for the next two balls.
- When snookered, I get a kick suggestion or an honest "none found".
- I can create, edit, find and practise drills, attach reference images, and export and import. Everything is still there after reloading the page.
- Photo tracing works from end and side photos. Test it with generated images of a table in perspective, where the correct ball positions are known.
- Accounts, sharing and permissions are built and tested as far as possible without my accounts.
- The app works at phone and computer sizes, and about 10 starter drills are included.

**Quality**

- All physics rules in section 4.5 and all recommender tests pass.
- Type checks, linting, unit tests, browser tests and the production build all pass from a fresh clone of the repo.
- You have opened the app and used every main flow yourself, at both phone and computer sizes, and looked at screenshots. Passing tests alone is not enough.
- There are no errors in the browser console and no known serious bugs.
- Two complete bug-hunting passes in a row (section 10) found nothing serious.

## 10. Working unattended overnight

### GitHub repo

- First check that `git` and the GitHub CLI (`gh`) are installed and signed in.
- Create a **new public** repo called `pool-practice-app` under my signed-in account. If that name is taken, add a short suffix. Never reuse, change or delete any of my other repos.
- Add the GPL-3.0 licence, README and `.gitignore` first. Save this brief as `docs/brief.md`.
- The repo is public, so never commit secrets, `.env` files, my email address or other personal details. Use my GitHub no-reply address for commits, set for this repo only.
- Commit small working steps with clear messages and push often. Never force-push.
- Set up GitHub Actions to run the checks on every push, and fix it when it fails.
- If GitHub refuses the workflow file because the sign-in lacks the `workflow` permission, remove that file from the unpushed commits, save it as `docs/ci-workflow.yml.txt`, keep pushing everything else, and tell me how to enable it. Run the same checks locally instead.
- If GitHub is not signed in or stops working, keep working with local commits and tell me in the final report.

### Work loop

Keep `docs/progress.md` up to date with a checklist of every requirement, your decisions, known bugs and the next step. If your session restarts or your memory is shortened, read this brief and that file first, then continue.

Repeat until the finish line is met:

1. Pick the most important unfinished item. Do risky physics and shot selection work before visual polish.
2. Build it, with tests for its important behaviour.
3. Run all the checks and try the feature in the real app.
4. Fix what you find, including the cause and not just the symptom. Add a test for each bug.
5. Commit, push and update the progress file.

When all the features are built, do **bug-hunting passes**. In each pass, go through this brief line by line against the running app, then try to break it: odd layouts, frozen balls, balls near pockets, one ball left, no possible shot, fast repeated clicks, huge images, bad import files, reloads and small screens. Fix what you find and start another pass.

### Don't stop early, and don't fake progress

- Don't end your turn just to summarise, ask permission or offer next steps. If unfinished work isn't blocked, carry on.
- If something fails three times, stop repeating it. Try a different approach. If it is still stuck, record it as blocked and move to other work, then come back to it once at the end.
- Never delete, skip or weaken a test to make it pass. Change a test only if it contradicts this brief, and record why.
- Never use fake results, hidden errors or placeholder features to make something look finished.
- When the finish line is met, stop. Don't invent extra features.

### Safety limits

- Work only inside this project's folder. Don't change or delete my other files or my system settings.
- Spend no money, start no trials, and enter no payment details.
- Install only well-known packages that the project needs, inside the project.
- If a step needs my password, account or approval, skip it, record it and continue with other work.

### Morning report

Finish with a short plain-English report, also saved as `docs/morning-report.md`:

1. The repo link and exact steps to run the app
2. What works, and how you checked it
3. What doesn't work, is untested or is blocked
4. Decisions you made for me
5. What I need to do, in order, starting with checking `docs/shot-review.md`

Don't claim something works unless you ran it.

**Begin now.** Create the repo, write the checklist in `docs/progress.md`, and start building. Don't wait for a reply.
