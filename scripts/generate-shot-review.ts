import fs from 'node:fs'
import path from 'node:path'
import { chromium } from '@playwright/test'
import {
  BALL_DIAMETER,
  BALL_RADIUS,
  BALL_STYLES,
  CUSHION_THICKNESS,
  HALF_LENGTH,
  HALF_WIDTH,
  MAX_BALL_X,
  MAX_BALL_Y,
  POCKETS,
  RAIL_FRAME_WIDTH,
  SVG_SCALE,
  SVG_VIEWBOX,
  describePower,
  describeSpin,
  tableToSvg,
  type Layout,
  type Point,
} from '../src/table'
import { recommendShot, type ShotRecommendation } from '../src/recommender'

interface ReviewCase {
  id: string
  title: string
  category: string
  layout: Layout
  notes?: string
}

const REVIEW_CASES: ReviewCase[] = [
  {
    id: '01-easy-straight',
    title: '01. Easy straight shot + 2-ball lookahead',
    category: 'Direct pot',
    layout: {
      balls: [
        { id: 'cue', position: { x: 0.2, y: 0.1 } },
        { id: 1, position: { x: 0.72, y: 0.36 } },
        { id: 2, position: { x: 0.5, y: -0.3 } },
        { id: 3, position: { x: -0.45, y: -0.22 } },
      ],
    },
  },
  {
    id: '02-scratch-avoidance',
    title: '02. Straight-in corner with scratch risk',
    category: 'Scratch avoidance',
    layout: {
      balls: [
        { id: 'cue', position: { x: 0.3, y: 0.15 } },
        { id: 9, position: { x: 0.86, y: 0.43 } },
      ],
    },
  },
  {
    id: '03-gentle-cut-1rail',
    title: '03. Gentle 20° cut with natural 1-rail shape',
    category: 'Direct pot',
    layout: {
      balls: [
        { id: 'cue', position: { x: 0.05, y: -0.1 } },
        { id: 1, position: { x: 0.72, y: 0.3 } },
        { id: 2, position: { x: -0.5, y: -0.25 } },
      ],
    },
  },
  {
    id: '04-medium-cut-40deg',
    title: '04. Medium 40° cut into top-right corner',
    category: 'Direct pot',
    layout: {
      balls: [
        { id: 'cue', position: { x: 0.25, y: -0.25 } },
        { id: 2, position: { x: 0.72, y: 0.28 } },
        { id: 3, position: { x: -0.35, y: 0.25 } },
        { id: 4, position: { x: -0.8, y: -0.3 } },
      ],
    },
  },
  {
    id: '05-thin-cut-corner',
    title: '05. Thin 55° cut into corner pocket',
    category: 'Direct pot',
    layout: {
      balls: [
        { id: 'cue', position: { x: 0.52, y: -0.35 } },
        { id: 3, position: { x: 0.85, y: 0.12 } },
        { id: 4, position: { x: -0.4, y: 0.25 } },
      ],
    },
  },
  {
    id: '06-side-pocket-follow',
    title: '06. Side pocket pot with follow shape',
    category: 'Side pocket',
    layout: {
      balls: [
        { id: 'cue', position: { x: -0.55, y: -0.12 } },
        { id: 1, position: { x: -0.1, y: 0.25 } },
        { id: 2, position: { x: 0.68, y: -0.2 } },
        { id: 3, position: { x: 0.8, y: 0.35 } },
      ],
    },
  },
  {
    id: '07-draw-back-centre',
    title: '07. Draw back to centre table for next ball',
    category: 'Draw position',
    layout: {
      balls: [
        { id: 'cue', position: { x: 0.12, y: 0.06 } },
        { id: 1, position: { x: 0.68, y: 0.34 } },
        { id: 2, position: { x: -0.75, y: -0.36 } },
      ],
    },
  },
  {
    id: '08-follow-forward',
    title: '08. Smooth follow forward to bottom-right',
    category: 'Follow position',
    layout: {
      balls: [
        { id: 'cue', position: { x: -0.4, y: 0.24 } },
        { id: 1, position: { x: 0.5, y: 0.44 } },
        { id: 2, position: { x: 0.88, y: -0.3 } },
      ],
    },
  },
  {
    id: '09-long-table-shot',
    title: '09. Long full-table pot from kitchen',
    category: 'Long shot',
    layout: {
      balls: [
        { id: 'cue', position: { x: -0.92, y: -0.2 } },
        { id: 1, position: { x: 0.65, y: 0.32 } },
        { id: 2, position: { x: 0.5, y: -0.32 } },
      ],
    },
  },
  {
    id: '10-ob-frozen-rail',
    title: '10. Object ball frozen to top rail',
    category: 'Rail shot',
    layout: {
      balls: [
        { id: 'cue', position: { x: -0.25, y: 0.3 } },
        { id: 1, position: { x: 0.55, y: MAX_BALL_Y } },
        { id: 2, position: { x: 0.4, y: -0.3 } },
      ],
    },
  },
  {
    id: '11-cb-frozen-rail',
    title: '11. Cue ball frozen to head rail',
    category: 'Rail shot',
    layout: {
      balls: [
        { id: 'cue', position: { x: -MAX_BALL_X, y: 0.05 } },
        { id: 1, position: { x: -0.35, y: 0.32 } },
        { id: 2, position: { x: 0.45, y: -0.2 } },
      ],
    },
  },
  {
    id: '12-one-rail-vs-five-rail',
    title: '12. Simplicity choice: 1-rail follow over hard multi-rail draw',
    category: 'Route simplicity',
    layout: {
      balls: [
        { id: 'cue', position: { x: 0.0, y: 0.25 } },
        { id: 1, position: { x: 0.8, y: 0.42 } },
        { id: 2, position: { x: 0.55, y: -0.25 } },
      ],
    },
  },
  {
    id: '13-avoid-cluster',
    title: '13. Pot cleanly while avoiding mid-table traffic',
    category: 'Traffic avoidance',
    layout: {
      balls: [
        { id: 'cue', position: { x: -0.45, y: -0.1 } },
        { id: 1, position: { x: 0.52, y: 0.25 } },
        { id: 2, position: { x: 0.42, y: -0.32 } },
        { id: 6, position: { x: 0.12, y: 0.02 } },
        { id: 7, position: { x: 0.12, y: -0.07 } },
      ],
    },
  },
  {
    id: '14-endgame-789',
    title: '14. 9-ball endgame (7-8-9 pattern)',
    category: '3-ball run-out',
    layout: {
      balls: [
        { id: 'cue', position: { x: -0.22, y: -0.05 } },
        { id: 7, position: { x: -0.78, y: 0.32 } },
        { id: 8, position: { x: -0.08, y: 0.22 } },
        { id: 9, position: { x: 0.72, y: -0.34 } },
      ],
    },
  },
  {
    id: '15-midrack-10ball',
    title: '15. 10-ball mid-rack (4-5-6-10)',
    category: 'Multi-ball',
    layout: {
      balls: [
        { id: 'cue', position: { x: -0.58, y: 0.24 } },
        { id: 4, position: { x: 0.05, y: -0.22 } },
        { id: 5, position: { x: 0.72, y: -0.3 } },
        { id: 6, position: { x: 0.65, y: 0.35 } },
        { id: 10, position: { x: -0.7, y: -0.32 } },
      ],
    },
  },
  {
    id: '16-last-ball-easy',
    title: '16. Last ball (9-ball): safest pot, position irrelevant',
    category: 'Last ball',
    layout: {
      balls: [
        { id: 'cue', position: { x: -0.1, y: -0.15 } },
        { id: 9, position: { x: 0.72, y: -0.36 } },
      ],
    },
  },
  {
    id: '17-last-ball-choice',
    title: '17. Last ball (10-ball): choosing corner vs side pocket',
    category: 'Last ball',
    layout: {
      balls: [
        { id: 'cue', position: { x: -0.5, y: -0.2 } },
        { id: 10, position: { x: 0.08, y: 0.28 } },
      ],
    },
  },
  {
    id: '18-blocked-legal-hit',
    title: '18. Reachable target with all pockets blocked (legal hit only)',
    category: 'Legal hit only',
    layout: {
      balls: [
        { id: 'cue', position: { x: -0.5, y: 0 } },
        { id: 1, position: { x: 0.0, y: 0 } },
        { id: 2, position: { x: 0.32, y: 0.16 } },
        { id: 3, position: { x: 0.32, y: -0.16 } },
        { id: 4, position: { x: 0.0, y: 0.25 } },
        { id: 5, position: { x: 0.0, y: -0.25 } },
        { id: 6, position: { x: -0.32, y: 0.16 } },
        { id: 7, position: { x: -0.32, y: -0.16 } },
      ],
    },
  },
  {
    id: '19-kick-1rail-long',
    title: '19. Snookered behind 3-ball wall: 1-rail long-rail kick',
    category: '1-rail kick',
    layout: {
      balls: [
        { id: 'cue', position: { x: -0.6, y: 0 } },
        { id: 1, position: { x: 0.6, y: 0 } },
        { id: 2, position: { x: -0.35, y: 0 } },
        { id: 3, position: { x: -0.35, y: BALL_DIAMETER + 0.015 } },
        { id: 4, position: { x: -0.35, y: -(BALL_DIAMETER + 0.015) } },
      ],
    },
  },
  {
    id: '20-kick-1rail-short',
    title: '20. Snookered along rail: 1-rail kick off end rail',
    category: '1-rail kick',
    layout: {
      balls: [
        { id: 'cue', position: { x: 0.2, y: 0.35 } },
        { id: 1, position: { x: 0.35, y: -0.32 } },
        { id: 2, position: { x: 0.26, y: 0.04 } },
        { id: 3, position: { x: 0.33, y: 0.04 } },
        { id: 4, position: { x: 0.19, y: 0.04 } },
      ],
    },
  },
  {
    id: '21-kick-2rail-deep',
    title: '21. Deep snooker behind crescent shield: 2-rail kick',
    category: '2-rail kick',
    layout: {
      balls: [
        { id: 'cue', position: { x: -0.9, y: -0.35 } },
        { id: 1, position: { x: 0.92, y: 0.38 } },
        { id: 2, position: { x: 0.72, y: 0.46 } },
        { id: 3, position: { x: 0.72, y: 0.36 } },
        { id: 4, position: { x: 0.74, y: 0.26 } },
        { id: 5, position: { x: 0.8, y: 0.18 } },
        { id: 6, position: { x: 0.89, y: 0.14 } },
        { id: 7, position: { x: 0.8, y: 0.54 } },
        { id: 8, position: { x: 0.98, y: 0.14 } },
        { id: 9, position: { x: 0.4, y: 0.0 } },
      ],
    },
  },
  {
    id: '22-tight-pocket-combo-avoid',
    title: '22. Cut shot near side pocket with scratch watch',
    category: 'Scratch avoidance',
    layout: {
      balls: [
        { id: 'cue', position: { x: -0.65, y: 0.15 } },
        { id: 1, position: { x: 0.02, y: -0.12 } },
        { id: 2, position: { x: 0.75, y: 0.22 } },
      ],
    },
  },
]

function ptsToPolyline(points: readonly Point[]): string {
  return points
    .map((p) => {
      const s = tableToSvg(p)
      return `${s.x.toFixed(1)},${s.y.toFixed(1)}`
    })
    .join(' ')
}

function renderShotSvg(layout: Layout, rec: ShotRecommendation): string {
  const playX = -HALF_LENGTH * SVG_SCALE
  const playY = -HALF_WIDTH * SVG_SCALE
  const playW = HALF_LENGTH * 2 * SVG_SCALE
  const playH = HALF_WIDTH * 2 * SVG_SCALE
  const cushionPad = CUSHION_THICKNESS * SVG_SCALE
  const railPad = RAIL_FRAME_WIDTH * SVG_SCALE
  const ballR = BALL_RADIUS * SVG_SCALE

  const longDiamonds = [-0.9525, -0.635, -0.3175, 0.3175, 0.635, 0.9525]
  const shortDiamonds = [-0.3175, 0, 0.3175]
  const dLong = (HALF_WIDTH + CUSHION_THICKNESS + (RAIL_FRAME_WIDTH - CUSHION_THICKNESS) * 0.5) * SVG_SCALE
  const dShort = (HALF_LENGTH + CUSHION_THICKNESS + (RAIL_FRAME_WIDTH - CUSHION_THICKNESS) * 0.5) * SVG_SCALE

  const parts: string[] = []
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${SVG_VIEWBOX}" width="920" height="512" style="background:#0b1411;display:block;">`,
  )
  parts.push(`<defs>`)
  for (const b of layout.balls) {
    if (BALL_STYLES[b.id].striped) {
      const pos = tableToSvg(b.position)
      parts.push(`<clipPath id="clip-${b.id}"><circle cx="${pos.x}" cy="${pos.y}" r="${ballR}"/></clipPath>`)
    }
  }
  parts.push(`</defs>`)

  // Frame, cushions, cloth
  parts.push(
    `<rect x="${playX - railPad}" y="${playY - railPad}" width="${playW + railPad * 2}" height="${playH + railPad * 2}" rx="56" fill="#462a19" stroke="#1a0f08" stroke-width="8"/>`,
  )
  parts.push(
    `<rect x="${playX - cushionPad}" y="${playY - cushionPad}" width="${playW + cushionPad * 2}" height="${playH + cushionPad * 2}" rx="18" fill="#0d3d2c" stroke="#08281d" stroke-width="4"/>`,
  )
  parts.push(`<rect x="${playX}" y="${playY}" width="${playW}" height="${playH}" fill="#145c43" stroke="#0a3325" stroke-width="3"/>`)

  // Diamonds
  for (const x of longDiamonds) {
    const sx = x * SVG_SCALE
    parts.push(`<circle cx="${sx}" cy="${-dLong}" r="9" fill="#e2d4b7"/>`)
    parts.push(`<circle cx="${sx}" cy="${dLong}" r="9" fill="#e2d4b7"/>`)
  }
  for (const y of shortDiamonds) {
    const sy = -y * SVG_SCALE
    parts.push(`<circle cx="${-dShort}" cy="${sy}" r="9" fill="#e2d4b7"/>`)
    parts.push(`<circle cx="${dShort}" cy="${sy}" r="9" fill="#e2d4b7"/>`)
  }

  // Pockets
  for (const p of POCKETS) {
    const pos = tableToSvg(p.center)
    const r = p.radius * SVG_SCALE
    parts.push(`<circle cx="${pos.x}" cy="${pos.y}" r="${r + 8}" fill="#1f140d"/>`)
    parts.push(`<circle cx="${pos.x}" cy="${pos.y}" r="${r}" fill="#050707" stroke="#3c2a1e" stroke-width="4"/>`)
  }

  // Next 2 balls lookahead (lighter)
  if (rec.nextTwoBalls) {
    rec.nextTwoBalls.forEach((step, idx) => {
      const op = idx === 0 ? 0.42 : 0.25
      parts.push(`<g opacity="${op}">`)
      if (step.objectPath.length >= 2) {
        parts.push(
          `<polyline points="${ptsToPolyline(step.objectPath)}" fill="none" stroke="#fde047" stroke-width="6" stroke-linecap="round"/>`,
        )
      }
      if (step.cuePath.length >= 2) {
        parts.push(
          `<polyline points="${ptsToPolyline(step.cuePath)}" fill="none" stroke="#e2e8f0" stroke-width="5" stroke-dasharray="10 14" stroke-linecap="round"/>`,
        )
      }
      parts.push(`</g>`)
    })
  }

  // Landing zone
  if (rec.landingZone && rec.landingZone.length >= 3) {
    parts.push(
      `<polygon points="${ptsToPolyline(rec.landingZone)}" fill="rgba(56,189,248,0.24)" stroke="rgba(125,211,252,0.8)" stroke-width="4" stroke-dasharray="10 6"/>`,
    )
  }

  // Main simulated paths
  if (rec.simulation) {
    const obPath = rec.targetBallId !== null ? (rec.simulation.paths[String(rec.targetBallId)] ?? []) : []
    const cbPath = rec.simulation.paths['cue'] ?? []
    if (obPath.length >= 2) {
      parts.push(
        `<polyline points="${ptsToPolyline(obPath)}" fill="none" stroke="#facc15" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>`,
      )
    }
    if (cbPath.length >= 2) {
      parts.push(
        `<polyline points="${ptsToPolyline(cbPath)}" fill="none" stroke="#ffffff" stroke-width="8" stroke-dasharray="2 18" stroke-linecap="round" stroke-linejoin="round"/>`,
      )
    }
  }

  // Ghost ball
  if (rec.ghostBall) {
    const g = tableToSvg(rec.ghostBall)
    parts.push(
      `<circle cx="${g.x}" cy="${g.y}" r="${ballR}" fill="rgba(255,255,255,0.14)" stroke="#ffffff" stroke-width="4" stroke-dasharray="10 8"/>`,
    )
    parts.push(`<circle cx="${g.x}" cy="${g.y}" r="5" fill="#ffffff"/>`)
  }

  // Balls
  for (const b of layout.balls) {
    const style = BALL_STYLES[b.id]
    const pos = tableToSvg(b.position)
    parts.push(
      `<circle cx="${pos.x}" cy="${pos.y}" r="${ballR}" fill="${style.striped ? '#f7f5ee' : style.color}" stroke="${b.id === 8 ? '#64748b' : '#111827'}" stroke-width="3"/>`,
    )
    if (style.striped) {
      parts.push(
        `<rect x="${pos.x - ballR}" y="${pos.y - ballR * 0.56}" width="${ballR * 2}" height="${ballR * 1.12}" fill="${style.color}" clip-path="url(#clip-${b.id})"/>`,
      )
    }
    if (b.id !== 'cue') {
      parts.push(`<circle cx="${pos.x}" cy="${pos.y}" r="${ballR * 0.48}" fill="#ffffff"/>`)
      parts.push(
        `<text x="${pos.x}" y="${pos.y + ballR * 0.2}" text-anchor="middle" font-size="${b.id === 10 ? ballR * 0.54 : ballR * 0.64}" font-weight="800" fill="#111111" font-family="system-ui, sans-serif">${b.id}</text>`,
      )
    } else {
      parts.push(`<circle cx="${pos.x}" cy="${pos.y}" r="${ballR * 0.14}" fill="#dc2626"/>`)
    }
  }

  parts.push(`</svg>`)
  return parts.join('\n')
}

async function main() {
  const outDir = path.resolve('docs/shot-review')
  fs.mkdirSync(outDir, { recursive: true })

  const browser = await chromium.launch(
    process.platform === 'win32' ? { channel: 'msedge' } : {},
  )
  const page = await browser.newPage({ viewport: { width: 920, height: 512 } })

  const mdLines: string[] = [
    '# Shot Recommender Review (22 Layouts)',
    '',
    'Generated directly from the physics-based shot recommender (`recommendShot`). Every path, ghost ball, landing area, and next-two-ball line is simulated with the calibrated 9 ft `tailuge/billiards` engine.',
    '',
    'Legend: **Yellow solid line** = object ball path · **White dotted line** = cue ball path · **Dashed white circle** = ghost ball · **Blue shaded area** = approximate cue-ball landing zone · **Faded lines** = rough next-two-ball plan.',
    '',
  ]

  for (const c of REVIEW_CASES) {
    const rec = recommendShot(c.layout)
    const svg = renderShotSvg(c.layout, rec)
    const pngPath = path.join(outDir, `${c.id}.png`)
    await page.setContent(`<!doctype html><html><body style="margin:0;background:#0b1411;">${svg}</body></html>`)
    await page.screenshot({ path: pngPath, clip: { x: 0, y: 0, width: 920, height: 512 } })

    const spinText = rec.strike ? describeSpin(rec.strike.tipsRight, rec.strike.tipsHigh) : '—'
    const powerText = rec.strike
      ? `${Math.round(rec.strike.power)}/10, ${describePower(rec.strike.power)}`
      : '—'
    const rails = rec.simulation ? rec.simulation.cueBallRailContacts : 0
    const nextCount = rec.nextTwoBalls ? rec.nextTwoBalls.length : 0

    console.log(
      `${c.id}: kind=${rec.kind} | power=${powerText} | spin=${spinText} | rails=${rails} | next=${nextCount} | ${Math.round(rec.computeTimeMs)}ms`,
    )

    mdLines.push(`## ${c.title}`)
    mdLines.push('')
    mdLines.push(`![${c.title}](shot-review/${c.id}.png)`)
    mdLines.push('')
    mdLines.push(`- **Type:** \`${rec.kind}\` — ${rec.label}`)
    mdLines.push(`- **Spin:** ${spinText}`)
    mdLines.push(`- **Power:** ${powerText}`)
    mdLines.push(`- **Cue ball rails:** ${rails} | **Lookahead balls planned:** ${nextCount} | **Compute:** ${Math.round(rec.computeTimeMs)} ms`)
    mdLines.push(`- **Reason:** ${rec.reason}`)
    if (c.notes) {
      mdLines.push(`- **Review note:** ${c.notes}`)
    }
    mdLines.push('')
  }

  await browser.close()
  fs.writeFileSync(path.resolve('docs/shot-review.md'), mdLines.join('\n'), 'utf8')
  console.log('Wrote docs/shot-review.md and 22 PNG screenshots in docs/shot-review/')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
