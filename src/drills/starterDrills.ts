import { DRILL_SCHEMA_VERSION, type Drill } from './types'

const STARTER_DATE = '2026-01-01T00:00:00.000Z'

/**
 * 10 original starter drills covering stop, follow, draw, one-rail position,
 * and short 3-ball run-outs for 9-ball and 10-ball on a 9 ft table.
 */
export const STARTER_DRILLS: readonly Drill[] = [
  {
    schemaVersion: DRILL_SCHEMA_VERSION,
    id: 'starter-01-short-stop',
    name: '1. Clean Short Stop Shot',
    instructions:
      'Pot the 1-ball straight into the top-right corner and stop the cue ball dead in the target circle. Adjust tip height slightly below centre so the cue ball arrives sliding rather than rolling.',
    difficulty: 'beginner',
    tags: ['stop', 'fundamentals', 'straight'],
    visibility: 'private',
    layout: {
      balls: [
        { id: 'cue', position: { x: 0.25, y: 0.125 } },
        { id: 1, position: { x: 0.74, y: 0.37 } },
      ],
    },
    paths: [
      {
        id: 'p1',
        kind: 'cue',
        style: 'dotted',
        points: [
          { x: 0.25, y: 0.125 },
          { x: 0.69, y: 0.345 },
        ],
      },
      {
        id: 'p2',
        kind: 'object',
        style: 'solid',
        points: [
          { x: 0.74, y: 0.37 },
          { x: 1.24, y: 0.61 },
        ],
      },
    ],
    targetZones: [
      { id: 'z1', center: { x: 0.69, y: 0.345 }, radiusX: 0.08, radiusY: 0.08, label: 'Stop here' },
    ],
    notes: [{ id: 'n1', position: { x: 0.48, y: 0.45 }, text: 'Keep cue level' }],
    strike: { tipsRight: 0, tipsHigh: -1, power: 4 },
    goal: { targetSuccesses: 8, outOfTries: 10 },
    referenceImages: [],
    isStarter: true,
    createdAt: STARTER_DATE,
    updatedAt: STARTER_DATE,
  },
  {
    schemaVersion: DRILL_SCHEMA_VERSION,
    id: 'starter-02-long-stop',
    name: '2. Long-Distance Stop Shot',
    instructions:
      'A longer straight shot down the table into the bottom-right corner. Because the cue ball picks up forward roll over distance, use a lower hit and firm, smooth stroke to stop it cleanly.',
    difficulty: 'beginner',
    tags: ['stop', 'stroke', 'straight'],
    visibility: 'private',
    layout: {
      balls: [
        { id: 'cue', position: { x: -0.7, y: 0.12 } },
        { id: 1, position: { x: 0.52, y: -0.34 } },
      ],
    },
    paths: [
      {
        id: 'p1',
        kind: 'cue',
        style: 'dotted',
        points: [
          { x: -0.7, y: 0.12 },
          { x: 0.46, y: -0.32 },
        ],
      },
      {
        id: 'p2',
        kind: 'object',
        style: 'solid',
        points: [
          { x: 0.52, y: -0.34 },
          { x: 1.24, y: -0.61 },
        ],
      },
    ],
    targetZones: [
      { id: 'z1', center: { x: 0.46, y: -0.32 }, radiusX: 0.1, radiusY: 0.1, label: 'Stop zone' },
    ],
    notes: [{ id: 'n1', position: { x: -0.1, y: 0.2 }, text: 'Smooth follow-through' }],
    strike: { tipsRight: 0, tipsHigh: -1.5, power: 6 },
    goal: { targetSuccesses: 6, outOfTries: 10 },
    referenceImages: [],
    isStarter: true,
    createdAt: STARTER_DATE,
    updatedAt: STARTER_DATE,
  },
  {
    schemaVersion: DRILL_SCHEMA_VERSION,
    id: 'starter-03-natural-follow',
    name: '3. Controlled Follow Forward',
    instructions:
      'Pot the 1-ball into the top-right corner with smooth top spin so the cue ball rolls forward into the landing zone for a simple shot on the 2-ball into the bottom-right corner.',
    difficulty: 'beginner',
    tags: ['follow', 'position', 'fundamentals'],
    visibility: 'private',
    layout: {
      balls: [
        { id: 'cue', position: { x: -0.35, y: 0.2 } },
        { id: 1, position: { x: 0.48, y: 0.42 } },
        { id: 2, position: { x: 0.85, y: -0.32 } },
      ],
    },
    paths: [
      {
        id: 'p1',
        kind: 'object',
        style: 'solid',
        points: [
          { x: 0.48, y: 0.42 },
          { x: 1.24, y: 0.61 },
        ],
      },
      {
        id: 'p2',
        kind: 'cue',
        style: 'dotted',
        points: [
          { x: -0.35, y: 0.2 },
          { x: 0.43, y: 0.41 },
          { x: 0.72, y: 0.22 },
        ],
      },
    ],
    targetZones: [
      { id: 'z1', center: { x: 0.72, y: 0.22 }, radiusX: 0.16, radiusY: 0.14, label: 'Shape for 2' },
    ],
    notes: [],
    strike: { tipsRight: 0, tipsHigh: 1.5, power: 4 },
    goal: { targetSuccesses: 7, outOfTries: 10 },
    referenceImages: [],
    isStarter: true,
    createdAt: STARTER_DATE,
    updatedAt: STARTER_DATE,
  },
  {
    schemaVersion: DRILL_SCHEMA_VERSION,
    id: 'starter-04-controlled-draw',
    name: '4. Controlled Straight Draw',
    instructions:
      'Pot the 1-ball into the top-right corner and draw the cue ball straight back into the centre zone for a clean angle on the 2-ball into the bottom-left corner.',
    difficulty: 'intermediate',
    tags: ['draw', 'position', 'cue-ball-control'],
    visibility: 'private',
    layout: {
      balls: [
        { id: 'cue', position: { x: 0.1, y: 0.05 } },
        { id: 1, position: { x: 0.68, y: 0.34 } },
        { id: 2, position: { x: -0.72, y: -0.35 } },
      ],
    },
    paths: [
      {
        id: 'p1',
        kind: 'object',
        style: 'solid',
        points: [
          { x: 0.68, y: 0.34 },
          { x: 1.24, y: 0.61 },
        ],
      },
      {
        id: 'p2',
        kind: 'cue',
        style: 'dotted',
        points: [
          { x: 0.1, y: 0.05 },
          { x: 0.63, y: 0.315 },
          { x: -0.05, y: -0.02 },
        ],
      },
    ],
    targetZones: [
      { id: 'z1', center: { x: -0.05, y: -0.02 }, radiusX: 0.18, radiusY: 0.14, label: 'Draw landing' },
    ],
    notes: [{ id: 'n1', position: { x: 0.35, y: -0.22 }, text: 'Accelerate smoothly through the ball' }],
    strike: { tipsRight: 0, tipsHigh: -2, power: 6 },
    goal: { targetSuccesses: 6, outOfTries: 10 },
    referenceImages: [],
    isStarter: true,
    createdAt: STARTER_DATE,
    updatedAt: STARTER_DATE,
  },
  {
    schemaVersion: DRILL_SCHEMA_VERSION,
    id: 'starter-05-side-pocket-follow',
    name: '5. Side Pocket Angle & Follow',
    instructions:
      'Cut the 1-ball gently into the top side pocket and let natural follow carry the cue ball across the middle of the table to line up the 2-ball in the bottom-right corner.',
    difficulty: 'beginner',
    tags: ['follow', 'side-pocket', 'angle'],
    visibility: 'private',
    layout: {
      balls: [
        { id: 'cue', position: { x: -0.52, y: -0.15 } },
        { id: 1, position: { x: -0.12, y: 0.24 } },
        { id: 2, position: { x: 0.72, y: -0.22 } },
      ],
    },
    paths: [
      {
        id: 'p1',
        kind: 'object',
        style: 'solid',
        points: [
          { x: -0.12, y: 0.24 },
          { x: 0.0, y: 0.63 },
        ],
      },
      {
        id: 'p2',
        kind: 'cue',
        style: 'dotted',
        points: [
          { x: -0.52, y: -0.15 },
          { x: -0.14, y: 0.19 },
          { x: 0.28, y: 0.08 },
        ],
      },
    ],
    targetZones: [
      { id: 'z1', center: { x: 0.28, y: 0.08 }, radiusX: 0.18, radiusY: 0.15, label: 'Mid-table zone' },
    ],
    notes: [],
    strike: { tipsRight: 0, tipsHigh: 1, power: 4 },
    goal: { targetSuccesses: 7, outOfTries: 10 },
    referenceImages: [],
    isStarter: true,
    createdAt: STARTER_DATE,
    updatedAt: STARTER_DATE,
  },
  {
    schemaVersion: DRILL_SCHEMA_VERSION,
    id: 'starter-06-one-rail-side',
    name: '6. One-Rail Position Off the Long Rail',
    instructions:
      'Pot the 1-ball into the top-right corner and send the cue ball cleanly off the top rail back toward the middle of the table for an easy shot on the 2-ball into the bottom-left corner.',
    difficulty: 'intermediate',
    tags: ['one-rail', 'position', 'angle'],
    visibility: 'private',
    layout: {
      balls: [
        { id: 'cue', position: { x: 0.1, y: -0.12 } },
        { id: 1, position: { x: 0.72, y: 0.3 } },
        { id: 2, position: { x: -0.62, y: -0.3 } },
      ],
    },
    paths: [
      {
        id: 'p1',
        kind: 'object',
        style: 'solid',
        points: [
          { x: 0.72, y: 0.3 },
          { x: 1.24, y: 0.61 },
        ],
      },
      {
        id: 'p2',
        kind: 'cue',
        style: 'dotted',
        points: [
          { x: 0.1, y: -0.12 },
          { x: 0.67, y: 0.27 },
          { x: 0.32, y: 0.605 },
          { x: 0.05, y: 0.12 },
        ],
      },
    ],
    targetZones: [
      { id: 'z1', center: { x: 0.05, y: 0.12 }, radiusX: 0.2, radiusY: 0.16, label: '1-rail target' },
    ],
    notes: [{ id: 'n1', position: { x: 0.34, y: 0.5 }, text: 'Natural rail rebound' }],
    strike: { tipsRight: 0, tipsHigh: 0, power: 5 },
    goal: { targetSuccesses: 7, outOfTries: 10 },
    referenceImages: [],
    isStarter: true,
    createdAt: STARTER_DATE,
    updatedAt: STARTER_DATE,
  },
  {
    schemaVersion: DRILL_SCHEMA_VERSION,
    id: 'starter-07-one-rail-end',
    name: '7. One-Rail Position Off the Foot Rail',
    instructions:
      'Pot the 1-ball into the top-right corner with soft follow so the cue ball touches the foot rail once and drifts into the ideal line for the 2-ball in the bottom-right corner.',
    difficulty: 'intermediate',
    tags: ['one-rail', 'follow', 'position'],
    visibility: 'private',
    layout: {
      balls: [
        { id: 'cue', position: { x: 0.05, y: 0.32 } },
        { id: 1, position: { x: 0.78, y: 0.44 } },
        { id: 2, position: { x: 0.78, y: -0.34 } },
      ],
    },
    paths: [
      {
        id: 'p1',
        kind: 'object',
        style: 'solid',
        points: [
          { x: 0.78, y: 0.44 },
          { x: 1.24, y: 0.61 },
        ],
      },
      {
        id: 'p2',
        kind: 'cue',
        style: 'dotted',
        points: [
          { x: 0.05, y: 0.32 },
          { x: 0.72, y: 0.42 },
          { x: 1.24, y: 0.14 },
          { x: 0.56, y: -0.02 },
        ],
      },
    ],
    targetZones: [
      { id: 'z1', center: { x: 0.56, y: -0.02 }, radiusX: 0.18, radiusY: 0.16, label: 'Drop in here' },
    ],
    notes: [],
    strike: { tipsRight: 0, tipsHigh: 1, power: 4 },
    goal: { targetSuccesses: 7, outOfTries: 10 },
    referenceImages: [],
    isStarter: true,
    createdAt: STARTER_DATE,
    updatedAt: STARTER_DATE,
  },
  {
    schemaVersion: DRILL_SCHEMA_VERSION,
    id: 'starter-08-3ball-classic',
    name: '8. Short 3-Ball Run-Out: Centre Table',
    instructions:
      'Run the 1, 2, and 3 in order. Play a gentle stop/stun on the 1 into top-right, roll smoothly off the 2 into bottom-right, and finish the 3 in the bottom-left corner.',
    difficulty: 'beginner',
    tags: ['3-ball', 'run-out', 'patterns'],
    visibility: 'private',
    layout: {
      balls: [
        { id: 'cue', position: { x: -0.1, y: 0.02 } },
        { id: 1, position: { x: 0.58, y: 0.32 } },
        { id: 2, position: { x: 0.62, y: -0.26 } },
        { id: 3, position: { x: -0.68, y: -0.32 } },
      ],
    },
    paths: [
      {
        id: 'p1',
        kind: 'object',
        style: 'solid',
        points: [
          { x: 0.58, y: 0.32 },
          { x: 1.24, y: 0.61 },
        ],
      },
      {
        id: 'p2',
        kind: 'cue',
        style: 'dotted',
        points: [
          { x: -0.1, y: 0.02 },
          { x: 0.53, y: 0.3 },
          { x: 0.36, y: 0.04 },
        ],
      },
    ],
    targetZones: [
      { id: 'z1', center: { x: 0.36, y: 0.04 }, radiusX: 0.18, radiusY: 0.15, label: 'After 1-ball' },
    ],
    notes: [{ id: 'n1', position: { x: -0.45, y: 0.36 }, text: 'Keep cue near centre' }],
    strike: { tipsRight: 0, tipsHigh: -1, power: 4 },
    goal: { targetSuccesses: 6, outOfTries: 10 },
    referenceImages: [],
    isStarter: true,
    createdAt: STARTER_DATE,
    updatedAt: STARTER_DATE,
  },
  {
    schemaVersion: DRILL_SCHEMA_VERSION,
    id: 'starter-09-3ball-endgame',
    name: '9. 3-Ball Endgame (7-8-9 Pattern)',
    instructions:
      'Practice closing out a rack: pot the 7 in the top-left corner, come off the top rail for the 8 in the top side pocket, and drift naturally for the 9 in the bottom-right corner.',
    difficulty: 'intermediate',
    tags: ['3-ball', 'run-out', 'one-rail', '9-ball'],
    visibility: 'private',
    layout: {
      balls: [
        { id: 'cue', position: { x: -0.22, y: -0.05 } },
        { id: 7, position: { x: -0.78, y: 0.32 } },
        { id: 8, position: { x: -0.08, y: 0.22 } },
        { id: 9, position: { x: 0.72, y: -0.34 } },
      ],
    },
    paths: [
      {
        id: 'p1',
        kind: 'object',
        style: 'solid',
        points: [
          { x: -0.78, y: 0.32 },
          { x: -1.24, y: 0.61 },
        ],
      },
      {
        id: 'p2',
        kind: 'cue',
        style: 'dotted',
        points: [
          { x: -0.22, y: -0.05 },
          { x: -0.73, y: 0.29 },
          { x: -0.45, y: 0.605 },
          { x: -0.25, y: -0.15 },
        ],
      },
    ],
    targetZones: [
      { id: 'z1', center: { x: -0.25, y: -0.15 }, radiusX: 0.2, radiusY: 0.16, label: 'Angle on 8' },
    ],
    notes: [{ id: 'n1', position: { x: 0.48, y: 0.12 }, text: 'Stay on the right side of the 8' }],
    strike: { tipsRight: 0, tipsHigh: 0, power: 5 },
    goal: { targetSuccesses: 5, outOfTries: 10 },
    referenceImages: [],
    isStarter: true,
    createdAt: STARTER_DATE,
    updatedAt: STARTER_DATE,
  },
  {
    schemaVersion: DRILL_SCHEMA_VERSION,
    id: 'starter-10-3ball-finesse',
    name: '10. Tight 3-Ball Finesse Finish (8-9-10)',
    instructions:
      'All three balls sit on the foot half of the table. Use soft speed and accurate angles to clear 8, 9, and 10 without bumping neighbouring balls.',
    difficulty: 'advanced',
    tags: ['3-ball', 'run-out', 'finesse', '10-ball'],
    visibility: 'private',
    layout: {
      balls: [
        { id: 'cue', position: { x: 0.05, y: -0.05 } },
        { id: 8, position: { x: 0.68, y: 0.34 } },
        { id: 9, position: { x: 0.52, y: -0.36 } },
        { id: 10, position: { x: 0.94, y: -0.06 } },
      ],
    },
    paths: [
      {
        id: 'p1',
        kind: 'object',
        style: 'solid',
        points: [
          { x: 0.68, y: 0.34 },
          { x: 1.24, y: 0.61 },
        ],
      },
      {
        id: 'p2',
        kind: 'cue',
        style: 'dotted',
        points: [
          { x: 0.05, y: -0.05 },
          { x: 0.63, y: 0.31 },
          { x: 0.34, y: -0.08 },
        ],
      },
    ],
    targetZones: [
      { id: 'z1', center: { x: 0.34, y: -0.08 }, radiusX: 0.16, radiusY: 0.14, label: 'Soft shape on 9' },
    ],
    notes: [{ id: 'n1', position: { x: 0.82, y: 0.12 }, text: 'Keep speed soft' }],
    strike: { tipsRight: 0, tipsHigh: -1, power: 3 },
    goal: { targetSuccesses: 5, outOfTries: 10 },
    referenceImages: [],
    isStarter: true,
    createdAt: STARTER_DATE,
    updatedAt: STARTER_DATE,
  },
]
