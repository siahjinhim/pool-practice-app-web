/**
 * Shot recommender scoring weights and tuning bands.
 * All weights live in this one file so shot preferences are transparent and easy to tune.
 *
 * Lower total score = better (easier, safer, simpler) shot.
 *
 * Preference priority order from Section 4.3:
 * 1. Easier pot (cut angle, distance, pocket angle)
 * 2. No scratch risk & makeable position on next ball
 * 3. Fewer cue ball rail contacts
 * 4. Softer speed
 * 5. Less side spin
 */
export const SHOT_WEIGHTS = {
  // 1. Pot difficulty (band-smoothed so tiny pot differences never beat a much simpler cue route)
  potCutAngleWeight: 38, // multiplied by (cutDeg / 75)^1.7
  potCueToObjDistWeight: 14, // per metre
  potObjToPocketDistWeight: 18, // per metre
  potSidePocketAnglePenalty: 22, // extra cost when cutting tightly into a side pocket
  potAimMarginBonus: -14, // reward when aim ± tolerance still pockets cleanly

  // 2. Scratch risk & next-ball position
  scratchPerturbationPenalty: 160, // heavy penalty per perturbed simulation that scratches
  nextBallUnmakeablePenalty: 68, // penalty when next ball has no clean direct pot
  nextBallCutWeight: 26, // scaled by (nextCutDeg / 75)^1.5
  nextBallDistWeight: 10, // per metre from cue stop to next ball
  nextBallTooClosePenalty: 14, // when cue finishes jammed within 14 cm of next ball
  nextBallRailFrozenPenalty: 10, // when cue finishes stuck right on a rail
  lookaheadSecondBallBonus: -12, // reward when the ball after next is also makeable
  lookaheadPerBallBonus: -7, // reward per additional ball cleanly planned in full-table run-out
  lookaheadFullClearBonus: -16, // extra bonus when the entire remaining table runs out cleanly
  disturbancePenalty: 58, // strong penalty for unintentionally bumping other balls

  // 3. Fewer cue ball rail contacts (strongly prevents 5-rail draw beating 1-rail follow!)
  railContactLinear: 9, // per rail contact
  railContactQuadratic: 5.5, // extra cost for multi-rail routes (railCount^2)

  // 4. Softer speed (strong extra cost for hard power shots >= 7)
  powerLinear: 3.2, // per power unit above 2
  highPowerExtra: 6.5, // per power unit above 6 (squared)

  // 5. Less side spin (and less extreme vertical spin)
  sideSpinWeight: 7.5, // per tip of left/right English
  extremeVerticalSpinWeight: 2.8, // per tip beyond 1.5 tips high/low
} as const

/** Thresholds & search limits */
export const SEARCH_LIMITS = {
  maxDirectCutDeg: 74,
  maxSidePocketAngleFromNormalDeg: 56,
  clearanceMarginM: 0.002,
  perturbationPowerDelta: 0.35,
  perturbationSpinDelta: 0.3,
  perturbationAimDeltaRad: 0.005,
  /** Thresholds marking a direct pot as a "low-percentage / tough cut" where a Safety option should also be offered */
  toughPotLongCutDeg: 40,
  toughPotLongObjDistM: 0.85,
  toughPotLongCueDistM: 1.05,
  toughPotThinCutDeg: 54,
  toughPotThinObjDistM: 0.45,
  toughPotSideAngleDeg: 40,
  toughPotMinStaticDifficulty: 42,
} as const
