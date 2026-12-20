import React from 'react'
import { describePower, describeSpin } from './constants'
import type { CueStrike } from './types'

export type ContactStateLabel = 'draw' | 'stun' | 'rolling' | 'follow'

export interface SpinPowerDisplayProps {
  strike: CueStrike
  interactive?: boolean
  onChange?: (next: CueStrike) => void
  compact?: boolean
  /** Physics-verified arrival state of the cue ball at first contact with the object ball */
  contactState?: ContactStateLabel
}

function describeContactState(state: ContactStateLabel): string {
  switch (state) {
    case 'stun':
      return 'Arrives stun (90° tangent)'
    case 'rolling':
      return 'Arrives rolling (30° rule)'
    case 'follow':
      return 'Arrives with follow (overspin)'
    case 'draw':
      return 'Arrives with draw (backspin)'
  }
}

const MAX_TIPS = 3

/**
 * Shared spin & power display used by both Shot Helper and Drill Planner.
 * Shows a cue ball picture with tip contact dot, plain-English spin words,
 * and power 1-10 with description (e.g. "4/10, soft").
 */
export const SpinPowerDisplay: React.FC<SpinPowerDisplayProps> = ({
  strike,
  interactive = false,
  onChange,
  compact = false,
  contactState,
}) => {
  const size = compact ? 74 : 96
  const cx = size / 2
  const cy = size / 2
  const ballR = size * 0.42
  const maxDotR = ballR * 0.72 // corresponds to 3 tips (miscue limit)

  const clampedTipsRight = Math.max(-MAX_TIPS, Math.min(MAX_TIPS, strike.tipsRight))
  const clampedTipsHigh = Math.max(-MAX_TIPS, Math.min(MAX_TIPS, strike.tipsHigh))
  const mag = Math.hypot(clampedTipsRight, clampedTipsHigh)
  const scale = mag > MAX_TIPS ? MAX_TIPS / mag : 1
  const tx = clampedTipsRight * scale
  const ty = clampedTipsHigh * scale

  const dotX = cx + (tx / MAX_TIPS) * maxDotR
  const dotY = cy - (ty / MAX_TIPS) * maxDotR

  const handleBallPointer = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!interactive || !onChange) return
    const rect = e.currentTarget.getBoundingClientRect()
    const px = e.clientX - rect.left
    const py = e.clientY - rect.top
    const nx = ((px - cx) / maxDotR) * MAX_TIPS
    const ny = (-(py - cy) / maxDotR) * MAX_TIPS
    const m = Math.hypot(nx, ny)
    const s = m > MAX_TIPS ? MAX_TIPS / m : 1
    // Snap to 0.5-tip increments for tidy, usable input
    const tipsRight = Math.round(nx * s * 2) / 2
    const tipsHigh = Math.round(ny * s * 2) / 2
    onChange({ ...strike, tipsRight, tipsHigh })
  }

  const powerRounded = Math.max(1, Math.min(10, Math.round(strike.power)))
  const spinWords = describeSpin(tx, ty)
  const powerWords = `${powerRounded}/10, ${describePower(powerRounded)}`

  return (
    <div className={`spin-power-card ${compact ? 'spin-power-compact' : ''}`}>
      <div className="spin-ball-wrap">
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className={interactive ? 'spin-ball-svg interactive' : 'spin-ball-svg'}
          role="img"
          aria-label={`Cue ball strike: ${spinWords}`}
          onPointerDown={(e) => {
            if (!interactive) return
            e.currentTarget.setPointerCapture(e.pointerId)
            handleBallPointer(e)
          }}
          onPointerMove={(e) => {
            if (!interactive || e.buttons === 0) return
            handleBallPointer(e)
          }}
        >
          <defs>
            <radialGradient id="cueBallGrad" cx="35%" cy="30%" r="70%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="75%" stopColor="#ece8dc" />
              <stop offset="100%" stopColor="#c9c2b2" />
            </radialGradient>
          </defs>
          <circle cx={cx} cy={cy} r={ballR} fill="url(#cueBallGrad)" stroke="#1b2622" strokeWidth={2} />
          {/* Crosshair guides */}
          <line
            x1={cx - ballR * 0.78}
            y1={cy}
            x2={cx + ballR * 0.78}
            y2={cy}
            stroke="#9ca3af"
            strokeWidth={1}
            strokeDasharray="2 2"
          />
          <line
            x1={cx}
            y1={cy - ballR * 0.78}
            x2={cx}
            y2={cy + ballR * 0.78}
            stroke="#9ca3af"
            strokeWidth={1}
            strokeDasharray="2 2"
          />
          {/* Miscue limit ring */}
          <circle
            cx={cx}
            cy={cy}
            r={maxDotR}
            fill="none"
            stroke="#cbd5e1"
            strokeWidth={1}
            strokeDasharray="3 3"
          />
          {/* Strike tip dot */}
          <circle cx={dotX} cy={dotY} r={compact ? 5.5 : 6.5} fill="#dc2626" stroke="#ffffff" strokeWidth={2} />
        </svg>
        {interactive && (
          <button
            type="button"
            className="btn-link-sm"
            onClick={() => onChange?.({ ...strike, tipsRight: 0, tipsHigh: 0 })}
          >
            Centre
          </button>
        )}
      </div>

      <div className="spin-power-meta">
        <div className="spin-power-row">
          <span className="meta-label">Spin</span>
          <span className="meta-value" data-testid="spin-text">
            {spinWords}
          </span>
          {contactState && !interactive && (
            <span
              className={`contact-state-pill contact-state-${contactState}`}
              data-testid="contact-state-badge"
            >
              {describeContactState(contactState)}
            </span>
          )}
        </div>

        <div className="spin-power-row">
          <span className="meta-label">Power</span>
          <span className="meta-value" data-testid="power-text">
            {powerWords}
          </span>
        </div>

        {interactive ? (
          <label className="power-slider-label">
            <span className="sr-only">Power level</span>
            <input
              type="range"
              min={1}
              max={10}
              step={1}
              value={powerRounded}
              onChange={(e) => onChange?.({ ...strike, power: Number(e.target.value) })}
              className="power-slider"
            />
          </label>
        ) : (
          <div className="power-bar-track" aria-hidden="true">
            <div className="power-bar-fill" style={{ width: `${powerRounded * 10}%` }} />
          </div>
        )}
      </div>
    </div>
  )
}
