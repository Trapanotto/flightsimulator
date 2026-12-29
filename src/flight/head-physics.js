import { clamp } from '../engine/math.js'

/**
 * Critically damped spring-mass model for subtle physical pilot head motion
 * inside the cockpit (G-load sag, bank lean, touchdown jolt, ground roll
 * rumble, stall buffet, turbulence, and birdstrike impact).
 */
export class HeadPhysics {
  constructor() {
    this.ox = 0
    this.oy = 0
    this.oz = 0
    this.vx = 0
    this.vy = 0
    this.vz = 0
    this.phase = 0
    /** @type {any} */
    this.lastTouch = null
    /** @type {number | null} */
    this.lastSpeed = null
    this.accelZ = 0
  }

  reset() {
    this.ox = 0
    this.oy = 0
    this.oz = 0
    this.vx = 0
    this.vy = 0
    this.vz = 0
    this.phase = 0
    this.lastTouch = null
    this.lastSpeed = null
    this.accelZ = 0
  }

  /**
   * @param {number} dt
   * @param {any} f
   * @param {any} [settings=null]
   * @param {number} [focus=0]
   * @returns {{ offset: [number, number, number], pitch: number }}
   */
  step(dt, f, settings = null, focus = 0) {
    if (!f || !(dt > 0) || settings?.headShake === false) {
      if (settings?.headShake === false) this.reset()
      return { offset: [0, 0, 0], pitch: 0 }
    }
    const h = Math.min(dt, 0.05)
    this.phase += h

    if (f.touchdown && f.touchdown !== this.lastTouch) {
      this.lastTouch = f.touchdown
      const sink = Math.abs(f.touchdown.vs ?? 1)
      this.vy -= clamp(sink * 0.12, 0.08, 0.45)
    }

    const load = Number.isFinite(f.load) ? f.load : 1
    const roll = Number.isFinite(f.roll) ? f.roll : 0
    const beta = Number.isFinite(f.beta) ? f.beta : 0
    const spd = Number.isFinite(f.speed) ? f.speed : 0
    const rawAccel = this.lastSpeed == null ? 0 : clamp((spd - this.lastSpeed) / h, -18, 18)
    this.lastSpeed = spd
    this.accelZ += (rawAccel - this.accelZ) * Math.min(1, h * 8)
    let targetX = clamp(roll * 0.012 + beta * 0.018, -0.018, 0.018)
    let targetY = clamp(-(load - 1) * 0.0085, -0.024, 0.022)
    let targetZ = clamp(-this.accelZ * 0.0014, -0.014, 0.014)

    const p = this.phase
    if (f.onGround && (f.speed ?? 0) > 1.5) {
      const r = clamp((f.speed ?? 0) / 45, 0, 1)
      targetY += Math.sin(p * 29) * 0.0022 * r + Math.sin(p * 17.3) * 0.0014 * r
      targetX += Math.sin(p * 13.7) * 0.0015 * r
    }

    const alpha = Number.isFinite(f.alpha) ? Math.abs(f.alpha) : 0
    const preStall = !f.onGround ? clamp((alpha - 0.17) / 0.06, 0, 1) : 0
    const gust = Number(settings?.airMass?.gust ?? 0)
    const shake =
      clamp(gust * 0.0045, 0, 0.009) +
      preStall * 0.0045 +
      (f.stall ? 0.0055 : 0) +
      clamp(Number(f.shakeImpulse ?? 0) * 0.016, 0, 0.016)
    if (shake > 0) {
      targetX += Math.sin(p * 37.1) * shake
      targetY += Math.sin(p * 43.7 + 1.1) * shake
      targetZ += Math.cos(p * 31.3 + 0.5) * shake * 0.5
    }

    const k = 78
    const d = 15.5
    this.vx += (k * (targetX - this.ox) - d * this.vx) * h
    this.vy += (k * (targetY - this.oy) - d * this.vy) * h
    this.vz += (k * (targetZ - this.oz) - d * this.vz) * h
    this.ox = clamp(this.ox + this.vx * h, -0.025, 0.025)
    this.oy = clamp(this.oy + this.vy * h, -0.032, 0.032)
    this.oz = clamp(this.oz + this.vz * h, -0.018, 0.018)

    const scale = 1 - 0.85 * clamp(focus, 0, 1)
    return {
      offset: [this.ox * scale, this.oy * scale, this.oz * scale],
      pitch: clamp(this.oy * 0.45, -0.016, 0.016) * scale,
    }
  }
}
