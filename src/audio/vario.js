import { clamp } from '../engine/math.js'

/**
 * Pure acoustic parameter mapping for the ASK 21 B audio variometer.
 * Lift produces a pulsing higher-pitched tone; strong sink produces a
 * steady low tone; neutral air stays silent inside the deadband.
 * @param {number} varioMs
 * @param {boolean} [active=true]
 * @returns {{ mode: 'silent' | 'lift' | 'sink', freqHz: number, gain: number, rateHz: number, duty: number }}
 */
export function varioAudioParams(varioMs, active = true) {
  if (!active || !Number.isFinite(varioMs)) {
    return { mode: 'silent', freqHz: 0, gain: 0, rateHz: 0, duty: 0 }
  }
  if (varioMs >= 0.35) {
    const strength = clamp((varioMs - 0.35) / 5.15, 0, 1)
    return {
      mode: 'lift',
      freqHz: Math.round(520 + strength * 980),
      gain: 0.045 + strength * 0.045,
      rateHz: 1.6 + strength * 4.4,
      duty: 0.45 + strength * 0.15,
    }
  }
  if (varioMs <= -1.5) {
    const strength = clamp((-varioMs - 1.5) / 4.5, 0, 1)
    return {
      mode: 'sink',
      freqHz: Math.round(330 - strength * 120),
      gain: 0.028 + strength * 0.032,
      rateHz: 0,
      duty: 1,
    }
  }
  return { mode: 'silent', freqHz: 0, gain: 0, rateHz: 0, duty: 0 }
}

/**
 * Lazy Web Audio synthesizer voice for the glider variometer.
 * Allocates nodes only once a glider is flown in the cockpit.
 */
export class GliderVarioAudio {
  constructor() {
    /** @type {{ osc: OscillatorNode, filter: BiquadFilterNode, gain: GainNode } | null} */
    this.voice = null
    this.phase = 0
    /** @type {number | null} */
    this.lastTime = null
  }
  ensure(ctx, out) {
    if (this.voice) return this.voice
    const osc = ctx.createOscillator()
    osc.type = 'triangle'
    osc.frequency.value = 600
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 2200
    const gain = ctx.createGain()
    gain.gain.value = 0
    osc.connect(filter).connect(gain).connect(out)
    osc.start()
    this.voice = { osc, filter, gain }
    return this.voice
  }
  mute(ctx) {
    if (this.voice && ctx) {
      this.voice.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.025)
    }
    this.lastTime = null
  }
  update(ctx, out, f, active, level, now) {
    const enabled = Boolean(
      ctx &&
      out &&
      active &&
      f?.spec?.id === 'sail' &&
      !f.onGround &&
      !f.crashed &&
      f.systems?.screens !== false &&
      level > 0.01,
    )
    const g = f?.systems?.fleet
    const varioMs = g ? (g.net ? g.netto : g.compensate ? g.total : g.raw) : (f?.vs ?? 0)
    const p = varioAudioParams(varioMs, enabled)
    if (p.mode === 'silent') {
      if (this.voice && ctx) {
        this.voice.gain.gain.setTargetAtTime(0, now, 0.025)
      }
      this.lastTime = now
      return
    }
    const voice = this.ensure(ctx, out)
    const dt = clamp(now - (this.lastTime ?? now), 0, 0.25)
    this.lastTime = now
    this.phase = p.rateHz > 0 ? (this.phase + dt * p.rateHz) % 1 : 0
    voice.osc.frequency.setTargetAtTime(p.freqHz, now, 0.02)
    const targetGain = p.mode === 'lift' ? (this.phase < p.duty ? p.gain * level : 0) : p.gain * level
    voice.gain.gain.setTargetAtTime(targetGain, now, 0.014)
  }
}
