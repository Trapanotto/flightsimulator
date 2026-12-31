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
    /** @type {{ osc: OscillatorNode | AudioBufferSourceNode, filter: BiquadFilterNode, pulse: GainNode, gain: GainNode, lfo: OscillatorNode | null, lfoDepth: GainNode | null, dc: ConstantSourceNode | null } | null} */
    this.voice = null
  }
  ensure(ctx, out, buffer) {
    if (this.voice) return this.voice
    const osc = buffer ? ctx.createBufferSource() : ctx.createOscillator()
    if (buffer) {
      osc.buffer = buffer
      osc.loop = true
    } else {
      osc.type = 'triangle'
      osc.frequency.value = 600
    }
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 2200
    const pulse = ctx.createGain()
    pulse.gain.value = 0
    const gain = ctx.createGain()
    gain.gain.value = 0
    /** @type {OscillatorNode | null} */
    let lfo = null
    /** @type {GainNode | null} */
    let lfoDepth = null
    /** @type {ConstantSourceNode | null} */
    let dc = null
    if (typeof ctx.createConstantSource === 'function') {
      const oscLfo = ctx.createOscillator()
      oscLfo.type = 'square'
      oscLfo.frequency.value = 2
      const depth = ctx.createGain()
      depth.gain.value = 0
      const bias = ctx.createConstantSource()
      bias.offset.value = 1
      oscLfo.connect(depth).connect(pulse.gain)
      bias.connect(pulse.gain)
      oscLfo.start()
      bias.start()
      lfo = oscLfo
      lfoDepth = depth
      dc = bias
    } else {
      pulse.gain.value = 1
    }
    osc.connect(filter).connect(pulse).connect(gain).connect(out)
    osc.start()
    this.voice = { osc, filter, pulse, gain, lfo, lfoDepth, dc }
    return this.voice
  }
  mute(ctx) {
    if (this.voice && ctx) {
      this.voice.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.025)
    }
  }
  stop() {
    const v = this.voice
    if (!v) return
    this.voice = null
    for (const node of [v.osc, v.lfo, v.dc]) {
      try {
        node?.stop()
      } catch {}
    }
    for (const node of [v.osc, v.filter, v.pulse, v.gain, v.lfo, v.lfoDepth, v.dc]) {
      try {
        node?.disconnect()
      } catch {}
    }
  }
  update(ctx, out, f, active, level, now, buffer = null) {
    if (f?.spec?.id !== 'sail') {
      this.stop()
      return
    }
    const enabled = Boolean(
      ctx && out && active && !f.onGround && !f.crashed && f.systems?.screens !== false && level > 0.01,
    )
    const g = f?.systems?.fleet
    const varioMs = g ? (g.net ? g.netto : g.compensate ? g.total : g.raw) : (f?.vs ?? 0)
    const p = varioAudioParams(varioMs, enabled)
    if (p.mode === 'silent') {
      if (this.voice && ctx) {
        this.voice.gain.gain.setTargetAtTime(0, now, 0.025)
      }
      return
    }
    if (buffer && this.voice && 'frequency' in this.voice.osc) this.stop()
    const voice = this.ensure(ctx, out, buffer)
    const sampled = 'playbackRate' in voice.osc
    if ('playbackRate' in voice.osc) voice.osc.playbackRate.setTargetAtTime(p.freqHz / 1003, now, 0.02)
    else voice.osc.frequency.setTargetAtTime(p.freqHz, now, 0.02)
    voice.gain.gain.setTargetAtTime(p.gain * level * (sampled ? 3.9 : 1), now, 0.02)
    if (voice.lfo && voice.lfoDepth && voice.dc) {
      if (p.mode === 'lift' && p.rateHz > 0) {
        voice.lfo.frequency.setTargetAtTime(p.rateHz, now, 0.03)
        voice.lfoDepth.gain.setTargetAtTime(0.5, now, 0.015)
        voice.dc.offset.setTargetAtTime(0.5, now, 0.015)
      } else {
        voice.lfoDepth.gain.setTargetAtTime(0, now, 0.015)
        voice.dc.offset.setTargetAtTime(1, now, 0.015)
      }
    }
  }
}
