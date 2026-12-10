# Shot Recommender Review (22 Layouts)

Generated directly from the physics-based shot recommender (`recommendShot`). Every path, ghost ball, landing area, and next-two-ball line is simulated with the calibrated 9 ft `tailuge/billiards` engine.

Legend: **Yellow solid line** = object ball path · **White dotted line** = cue ball path · **Dashed white circle** = ghost ball · **Blue shaded area** = approximate cue-ball landing zone · **Faded lines** = rough next-two-ball plan.

## 01. Easy straight shot + 2-ball lookahead

![01. Easy straight shot + 2-ball lookahead](shot-review/01-easy-straight.png)

- **Type:** `direct-pot` — Pot the 1-ball into the top-right corner
- **Spin:** 1.5 tips high
- **Power:** 3/10, soft
- **Cue ball rails:** 0 | **Lookahead balls planned:** 2 | **Compute:** 315 ms
- **Reason:** Pots the 1-ball into the top-right corner with natural follow, staying off the rails for a makeable shot on the 2-ball.

## 02. Straight-in corner with scratch risk

![02. Straight-in corner with scratch risk](shot-review/02-scratch-avoidance.png)

- **Type:** `direct-pot` — Pot the 9-ball into the top-right corner
- **Spin:** centre ball
- **Power:** 3/10, soft
- **Cue ball rails:** 0 | **Lookahead balls planned:** 0 | **Compute:** 26 ms
- **Reason:** Cleanest, lowest-risk pot on the final 9-ball into the top-right corner with a simple centre stroke.

## 03. Gentle 20° cut with natural 1-rail shape

![03. Gentle 20° cut with natural 1-rail shape](shot-review/03-gentle-cut-1rail.png)

- **Type:** `direct-pot` — Pot the 1-ball into the top-right corner
- **Spin:** 1.5 tips high
- **Power:** 3/10, soft
- **Cue ball rails:** 0 | **Lookahead balls planned:** 1 | **Compute:** 91 ms
- **Reason:** Pots the 1-ball into the top-right corner with natural follow, staying off the rails for a makeable shot on the 2-ball.

## 04. Medium 40° cut into top-right corner

![04. Medium 40° cut into top-right corner](shot-review/04-medium-cut-40deg.png)

- **Type:** `direct-pot` — Pot the 2-ball into the top-right corner
- **Spin:** centre ball
- **Power:** 3/10, soft
- **Cue ball rails:** 0 | **Lookahead balls planned:** 2 | **Compute:** 232 ms
- **Reason:** Pots the 2-ball into the top-right corner with a simple centre stroke, staying off the rails for a makeable shot on the 3-ball.

## 05. Thin 55° cut into corner pocket

![05. Thin 55° cut into corner pocket](shot-review/05-thin-cut-corner.png)

- **Type:** `direct-pot` — Pot the 3-ball into the top-right corner
- **Spin:** 1.5 tips high
- **Power:** 3/10, soft
- **Cue ball rails:** 0 | **Lookahead balls planned:** 1 | **Compute:** 105 ms
- **Reason:** Pots the 3-ball into the top-right corner with natural follow, staying off the rails for a makeable shot on the 4-ball.

## 06. Side pocket pot with follow shape

![06. Side pocket pot with follow shape](shot-review/06-side-pocket-follow.png)

- **Type:** `direct-pot` — Pot the 1-ball into the top side
- **Spin:** 1.5 tips high
- **Power:** 3/10, soft
- **Cue ball rails:** 0 | **Lookahead balls planned:** 2 | **Compute:** 397 ms
- **Reason:** Pots the 1-ball into the top side with natural follow, staying off the rails for a makeable shot on the 2-ball.

## 07. Draw back to centre table for next ball

![07. Draw back to centre table for next ball](shot-review/07-draw-back-centre.png)

- **Type:** `direct-pot` — Pot the 1-ball into the top-right corner
- **Spin:** 1.5 tips high
- **Power:** 3/10, soft
- **Cue ball rails:** 0 | **Lookahead balls planned:** 1 | **Compute:** 67 ms
- **Reason:** Pots the 1-ball into the top-right corner with natural follow, staying off the rails for a makeable shot on the 2-ball.

## 08. Smooth follow forward to bottom-right

![08. Smooth follow forward to bottom-right](shot-review/08-follow-forward.png)

- **Type:** `direct-pot` — Pot the 1-ball into the top-right corner
- **Spin:** 1.5 tips high
- **Power:** 3/10, soft
- **Cue ball rails:** 0 | **Lookahead balls planned:** 1 | **Compute:** 170 ms
- **Reason:** Pots the 1-ball into the top-right corner with natural follow, staying off the rails for a makeable shot on the 2-ball.

## 09. Long full-table pot from kitchen

![09. Long full-table pot from kitchen](shot-review/09-long-table-shot.png)

- **Type:** `direct-pot` — Pot the 1-ball into the top-right corner
- **Spin:** 1.5 tips high
- **Power:** 4/10, soft
- **Cue ball rails:** 0 | **Lookahead balls planned:** 0 | **Compute:** 148 ms
- **Reason:** Pots the 1-ball into the top-right corner with natural follow, staying off the rails for a makeable shot on the 2-ball.

## 10. Object ball frozen to top rail

![10. Object ball frozen to top rail](shot-review/10-ob-frozen-rail.png)

- **Type:** `direct-pot` — Pot the 1-ball into the top-right corner
- **Spin:** 1.5 tips high
- **Power:** 4/10, soft
- **Cue ball rails:** 1 | **Lookahead balls planned:** 1 | **Compute:** 137 ms
- **Reason:** Pots the 1-ball into the top-right corner with natural follow, using one rail for a makeable shot on the 2-ball.

## 11. Cue ball frozen to head rail

![11. Cue ball frozen to head rail](shot-review/11-cb-frozen-rail.png)

- **Type:** `direct-pot` — Pot the 1-ball into the top side
- **Spin:** one tip low
- **Power:** 5/10, medium
- **Cue ball rails:** 0 | **Lookahead balls planned:** 1 | **Compute:** 255 ms
- **Reason:** Pots the 1-ball into the top side with controlled draw, staying off the rails for a makeable shot on the 2-ball.

## 12. Simplicity choice: 1-rail follow over hard multi-rail draw

![12. Simplicity choice: 1-rail follow over hard multi-rail draw](shot-review/12-one-rail-vs-five-rail.png)

- **Type:** `direct-pot` — Pot the 1-ball into the top-right corner
- **Spin:** 1.5 tips high
- **Power:** 3/10, soft
- **Cue ball rails:** 0 | **Lookahead balls planned:** 1 | **Compute:** 110 ms
- **Reason:** Pots the 1-ball into the top-right corner with natural follow, staying off the rails for a makeable shot on the 2-ball.

## 13. Pot cleanly while avoiding mid-table traffic

![13. Pot cleanly while avoiding mid-table traffic](shot-review/13-avoid-cluster.png)

- **Type:** `direct-pot` — Pot the 1-ball into the top-right corner
- **Spin:** centre ball
- **Power:** 4/10, soft
- **Cue ball rails:** 0 | **Lookahead balls planned:** 2 | **Compute:** 373 ms
- **Reason:** Pots the 1-ball into the top-right corner with a simple centre stroke, staying off the rails for a makeable shot on the 2-ball.

## 14. 9-ball endgame (7-8-9 pattern)

![14. 9-ball endgame (7-8-9 pattern)](shot-review/14-endgame-789.png)

- **Type:** `direct-pot` — Pot the 7-ball into the top-left corner
- **Spin:** centre ball
- **Power:** 3/10, soft
- **Cue ball rails:** 0 | **Lookahead balls planned:** 2 | **Compute:** 186 ms
- **Reason:** Pots the 7-ball into the top-left corner with a simple centre stroke, staying off the rails for a makeable shot on the 8-ball.

## 15. 10-ball mid-rack (4-5-6-10)

![15. 10-ball mid-rack (4-5-6-10)](shot-review/15-midrack-10ball.png)

- **Type:** `direct-pot` — Pot the 4-ball into the bottom-right corner
- **Spin:** 1.5 tips high
- **Power:** 5/10, medium
- **Cue ball rails:** 1 | **Lookahead balls planned:** 2 | **Compute:** 508 ms
- **Reason:** Pots the 4-ball into the bottom-right corner with natural follow, using one rail for a makeable shot on the 5-ball.

## 16. Last ball (9-ball): safest pot, position irrelevant

![16. Last ball (9-ball): safest pot, position irrelevant](shot-review/16-last-ball-easy.png)

- **Type:** `direct-pot` — Pot the 9-ball into the bottom-right corner
- **Spin:** centre ball
- **Power:** 4/10, soft
- **Cue ball rails:** 0 | **Lookahead balls planned:** 0 | **Compute:** 37 ms
- **Reason:** Cleanest, lowest-risk pot on the final 9-ball into the bottom-right corner with a simple centre stroke.

## 17. Last ball (10-ball): choosing corner vs side pocket

![17. Last ball (10-ball): choosing corner vs side pocket](shot-review/17-last-ball-choice.png)

- **Type:** `direct-pot` — Pot the 10-ball into the top-right corner
- **Spin:** one tip high
- **Power:** 4/10, soft
- **Cue ball rails:** 1 | **Lookahead balls planned:** 0 | **Compute:** 120 ms
- **Reason:** Cleanest, lowest-risk pot on the final 10-ball into the top-right corner with natural follow.

## 18. Reachable target with all pockets blocked (legal hit only)

![18. Reachable target with all pockets blocked (legal hit only)](shot-review/18-blocked-legal-hit.png)

- **Type:** `legal-hit-only` — No good pot found — legal hit only on the 1-ball
- **Spin:** centre ball
- **Power:** 4/10, soft
- **Cue ball rails:** 0 | **Lookahead balls planned:** 0 | **Compute:** 37 ms
- **Reason:** No clean direct pot on the 1-ball is available; showing the simplest legal contact that drives a ball to a rail.

## 19. Snookered behind 3-ball wall: 1-rail long-rail kick

![19. Snookered behind 3-ball wall: 1-rail long-rail kick](shot-review/19-kick-1rail-long.png)

- **Type:** `kick-1-rail` — 1-rail kick at the 1-ball (approximate)
- **Spin:** one tip right
- **Power:** 5/10, medium
- **Cue ball rails:** 1 | **Lookahead balls planned:** 0 | **Compute:** 378 ms
- **Reason:** Direct path to the 1-ball is blocked; this approximate one-rail kick gives the cleanest legal contact and rail.

## 20. Snookered along rail: 1-rail kick off end rail

![20. Snookered along rail: 1-rail kick off end rail](shot-review/20-kick-1rail-short.png)

- **Type:** `kick-1-rail` — 1-rail kick at the 1-ball (approximate)
- **Spin:** centre ball
- **Power:** 7/10, firm
- **Cue ball rails:** 1 | **Lookahead balls planned:** 0 | **Compute:** 410 ms
- **Reason:** Direct path to the 1-ball is blocked; this approximate one-rail kick hits it legally and can even drop it.

## 21. Deep snooker behind crescent shield: 2-rail kick

![21. Deep snooker behind crescent shield: 2-rail kick](shot-review/21-kick-2rail-deep.png)

- **Type:** `kick-2-rail` — 2-rail kick at the 1-ball (approximate)
- **Spin:** 1.5 tips left
- **Power:** 6/10, medium
- **Cue ball rails:** 2 | **Lookahead balls planned:** 0 | **Compute:** 1555 ms
- **Reason:** Direct path to the 1-ball is blocked; this approximate two-rail kick gives the cleanest legal contact and rail.

## 22. Cut shot near side pocket with scratch watch

![22. Cut shot near side pocket with scratch watch](shot-review/22-tight-pocket-combo-avoid.png)

- **Type:** `direct-pot` — Pot the 1-ball into the bottom-right corner
- **Spin:** 1.5 tips high
- **Power:** 4/10, soft
- **Cue ball rails:** 0 | **Lookahead balls planned:** 1 | **Compute:** 190 ms
- **Reason:** Pots the 1-ball into the bottom-right corner with natural follow, staying off the rails for a makeable shot on the 2-ball.

---

## Reviewer Notes & Shots Flagged for Morning Inspection

All 22 shots were visually inspected after generation and independently verified by re-simulation:

- **Fixed during review:**
  - **Pocket entry paths:** Stopped recording ball trajectories once a ball enters `State.Falling`, removing pocket-liner ricochet hooks inside the pocket circles.
  - **Long shots (Shot 17):** Switched throw-compensation aim offsets from fixed radians to distance-scaled contact shifts (`shift / cueToGhostDist`), fixing long-distance cut shots where fixed angle steps jumped past the pocket mouth.
  - **Rail-frozen object ball (Shot 10):** Nudged corner pocket aim targets slightly inside the pocket jaws and permitted a ball starting frozen to a rail to slide along that same rail into a corner pocket without flagging it as a bank shot.
  - **Traffic avoidance (Shot 15):** Increased `disturbancePenalty` in `src/recommender/weights.ts` so the recommender avoids bumping neighbouring balls when a clean 1-rail route exists.
- **Shots worth double-checking when you wake up:**
  - **Shot 07 (`07-draw-back-centre`):** The recommender chose soft follow (power 3) instead of firm draw because the 1-ball and 2-ball lie along the same diagonal, so soft follow still leaves a straight-in shot on the 2-ball with less risk. If you prefer drawing back for a shorter shot on the 2-ball, increasing `nextBallDistWeight` in `src/recommender/weights.ts` will favour draw here.
  - **Shot 09 (`09-long-table-shot`):** Cue ball stops near the foot rail leaving a thinner angle on the 2-ball (lookahead shows 0 easy follow-up pots). Worth checking whether you'd prefer a firmer follow off the foot rail for better shape on the 2-ball.
  - **Shot 19 & Shot 21 (kicks):** Kicks are labelled approximate as required; real cushion rebound depends heavily on cloth/rail speed and spin grab.
