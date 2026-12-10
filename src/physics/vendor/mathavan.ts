/**
 * Adapted from https://github.com/tailuge/billiards (commit 8de2f6da2350857ed2c8886eb583b7024cc456df)
 * Licensed under GPL-3.0.
 */
import { atan2, cos, sin, sqrt } from './utils'
import { cosθ, sinθ } from './constants'

export class Mathavan {
  P = 0
  WzI = 0

  vx = 0
  vy = 0

  ωx = 0
  ωy = 0
  ωz = 0

  s = 0
  φ = 0
  sʹ = 0
  φʹ = 0

  sinφ = 0
  cosφ = 0
  sinφʹ = 0
  cosφʹ = 0

  i = 0
  N = 100

  M = 0
  R = 0
  μs = 0
  μw = 0
  ee = 0

  constructor(M: number, R: number, ee: number, μs: number, μw: number) {
    this.configure(M, R, ee, μs, μw)
  }

  public configure(M: number, R: number, ee: number, μs: number, μw: number): void {
    this.M = M
    this.R = R
    this.ee = ee
    this.μs = μs
    this.μw = μw
  }

  private updateSlipSpeedsAndAngles(): void {
    const R = this.R

    const v_xI = this.vx + this.ωy * R * sinθ - this.ωz * R * cosθ
    const v_yI = -this.vy * sinθ + this.ωx * R

    const v_xC = this.vx - this.ωy * R
    const v_yC = this.vy + this.ωx * R

    this.s = sqrt(v_xI * v_xI + v_yI * v_yI)
    this.φ = atan2(v_yI, v_xI)
    if (this.φ < 0) {
      this.φ += 2 * Math.PI
    }
    this.sʹ = sqrt(v_xC * v_xC + v_yC * v_yC)
    this.φʹ = atan2(v_yC, v_xC)
    if (this.φʹ < 0) {
      this.φʹ += 2 * Math.PI
    }

    this.sinφ = sin(this.φ)
    this.cosφ = cos(this.φ)
    this.sinφʹ = sin(this.φʹ)
    this.cosφʹ = cos(this.φʹ)
  }

  public compressionPhase(): void {
    const ΔP = Math.max((this.M * this.vy) / this.N, 0.001)
    while (this.vy > 0) {
      this.updateSingleStep(ΔP)
    }
  }

  public restitutionPhase(targetWorkRebound: number): void {
    const ΔP = Math.max(targetWorkRebound / this.N, 0.001)
    this.WzI = 0
    while (this.WzI < targetWorkRebound) {
      this.updateSingleStep(ΔP)
    }
  }

  protected updateSingleStep(ΔP: number): void {
    this.updateSlipSpeedsAndAngles()
    const vyPrev = this.vy
    this.updateVelocity(ΔP)
    this.updateAngularVelocity(ΔP)
    this.updateWorkDone(ΔP, vyPrev)
    if (this.i++ > 10 * this.N) {
      throw new Error('Solution not found')
    }
  }

  private updateVelocity(ΔP: number): void {
    const μs = this.μs
    const μw = this.μw
    const M = this.M

    this.vx -=
      (1 / M) *
      (μw * this.cosφ + μs * this.cosφʹ * (sinθ + μw * this.sinφ * cosθ)) *
      ΔP
    this.vy -=
      (1 / M) *
      (cosθ -
        μw * sinθ * this.sinφ +
        μs * this.sinφʹ * (sinθ + μw * this.sinφ * cosθ)) *
      ΔP
  }

  private updateAngularVelocity(ΔP: number): void {
    const μs = this.μs
    const μw = this.μw
    const M = this.M
    const R = this.R

    this.ωx +=
      -(5 / (2 * M * R)) *
      (μw * this.sinφ + μs * this.sinφʹ * (sinθ + μw * this.sinφ * cosθ)) *
      ΔP
    this.ωy +=
      -(5 / (2 * M * R)) *
      (μw * this.cosφ * sinθ -
        μs * this.cosφʹ * (sinθ + μw * this.sinφ * cosθ)) *
      ΔP
    this.ωz += (5 / (2 * M * R)) * (μw * this.cosφ * cosθ) * ΔP
  }

  private updateWorkDone(ΔP: number, vyPrev: number): void {
    const ΔWzI = (ΔP / 2) * (Math.abs(vyPrev) + Math.abs(this.vy)) * cosθ
    this.WzI += ΔWzI
    this.P += ΔP
  }

  public solve(vx: number, vy: number, ωx: number, ωy: number, ωz: number): void {
    this.vx = vx
    this.vy = vy
    this.ωx = ωx
    this.ωy = ωy
    this.ωz = ωz
    this.WzI = 0
    this.P = 0
    this.i = 0

    this.compressionPhase()
    const targetWorkRebound = this.ee * this.ee * this.WzI
    this.restitutionPhase(targetWorkRebound)
  }
}
