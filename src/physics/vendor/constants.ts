/**
 * Adapted from https://github.com/tailuge/billiards (commit 8de2f6da2350857ed2c8886eb583b7024cc456df)
 * Licensed under GPL-3.0.
 */
export let mu = 0.0055 // Han rolling friction
export let muS = 0.126 // Han sliding friction
export let rho = 0.045 // Han spindown rate

export let m = 0.23
export let R = 0.03275
export const g = 9.8

// Mathavan cushion coefficient of restitution
export let ee = 0.85

// Mathavan coefficient (table)
export let μs = 0.2

// Mathavan coefficient (cushion)
export let μw = 0.175

export let Mz = 0
export let Mxy = 0
export let I = 0

export let e = 0.86 // Han cushion coefficient of restitution
export let muC = 0.85 // Han cushion friction

// Fixed angle of cushion contact point above ball center
export const sinθ = 2 / 5
export const cosθ = Math.sqrt(21) / 5

export const offCenterLimit = 0.45

refresh()

function refresh(): void {
  Mz = ((mu * m * g * 2) / 3) * rho
  Mxy = (7 / (5 * Math.sqrt(2))) * R * mu * m * g
  I = (2 / 5) * m * R * R
}

export function setR(val: number): void {
  R = val
  refresh()
}
export function setm(val: number): void {
  m = val
  refresh()
}
export function setmu(val: number): void {
  mu = val
  refresh()
}
export function setrho(val: number): void {
  rho = val
  refresh()
}
export function setmuS(val: number): void {
  muS = val
}
export function sete(val: number): void {
  e = val
}
export function setmuC(val: number): void {
  muC = val
}
export function setμs(val: number): void {
  μs = val
}
export function setμw(val: number): void {
  μw = val
}
export function setee(val: number): void {
  ee = val
}
