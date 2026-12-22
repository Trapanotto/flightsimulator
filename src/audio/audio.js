import { clamp, sub, dot } from '../engine/math.js'
import { acousticScene } from './acoustic-scene.js'
import { FlightMixer } from './acoustics.js'
import processorURL from './acoustics.js?url'

export class EngineAudio {
  async start() {
    if (this.ctx) {
      await this.ctx.resume()
      return this.ready
    }
    const ctx = (this.ctx = new AudioContext({ latencyHint: 'interactive' }))
    const out = (this.out = ctx.createGain())
    out.gain.value = 0
    const limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = -9
    limiter.ratio.value = 6
    limiter.knee.value = 9
    limiter.attack.value = 0.005
    limiter.release.value = 0.215
    out.connect(limiter).connect(ctx.destination)
    this.fx = ctx.createGain()
    this.fx.connect(out)
    this.samples = ctx.createBuffer(1, ctx.sampleRate * 5, ctx.sampleRate)
    const data = this.samples.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
    this.traffic = this.passing()
    const resumed = ctx.resume()
    this.ready = this.install(ctx)
    await Promise.all([resumed, this.ready])
  }
  async install(ctx) {
    try {
      await ctx.audioWorklet.addModule(processorURL)
      const unit = new AudioWorkletNode(ctx, 'alpine-propulsion', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      })
      unit.onprocessorerror = () => {
        unit.disconnect()
        this.fallback(ctx)
      }
      this.send = (state) => unit.port.postMessage(state)
      this.processor = unit
      unit.connect(this.out)
    } catch {
      this.fallback(ctx)
    }
  }
  fallback(ctx) {
    // Fallback for local HTTP origins lacking AudioWorklet.
    const dsp = new FlightMixer(ctx.sampleRate)
    const unit = ctx.createScriptProcessor(1024, 0, 2)
    unit.onaudioprocess = ({ outputBuffer: b }) => dsp.process(b.getChannelData(0), b.getChannelData(1))
    this.send = (state) => dsp.set(state)
    unit.connect(this.out)
    this.processor = unit
  }
  mute() {
    if (!this.ctx) return
    this.out.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02)
  }
  passing() {
    const ctx = this.ctx
    const pan = ctx.createStereoPanner(),
      level = ctx.createGain()
    level.gain.value = 0
    level.connect(pan).connect(this.fx)
    const noise = ctx.createBufferSource(),
      body = ctx.createBiquadFilter(),
      tone = ctx.createOscillator(),
      gain = ctx.createGain()
    noise.buffer = this.samples
    noise.loop = true
    body.type = 'bandpass'
    body.Q.value = 0.69
    noise.connect(body).connect(level)
    gain.gain.value = 0.041
    tone.connect(gain).connect(level)
    noise.start()
    tone.start()
    return { level, pan, body, tone }
  }
  flyby(cam, targets, enclosure) {
    const voice = this.traffic,
      now = this.ctx.currentTime
    let near = 4600,
      target = null,
      delta
    for (const a of targets) {
      const rel = sub(a.pos, cam.pos)
      const dist = Math.hypot(...rel)
      if (dist < near) {
        near = dist
        target = a
        delta = rel
      }
    }
    const set = (p, v) => p.setTargetAtTime(v, now, 0.099)
    if (!target) {
      set(voice.level.gain, 0)
      voice.id = null
      return
    }
    const closing = target.id === voice.id ? (voice.last - near) / Math.max(0.04, now - voice.time) : 0
    const shift = 343 / (343 - clamp(closing, -220, 161))
    set(voice.pan.pan, clamp(dot(cam.r, delta) / Math.max(1, near), -1, 1))
    set(
      voice.level.gain,
      (((1 - 0.71 * enclosure) * 1.78) / (1 + (near / 275) ** 1.27)) * (1 - near / 4600),
    )
    set(voice.body.frequency, shift * (272 + 763 / (1 + near / 450)))
    set(voice.tone.frequency, (target.spec.id === 'twin' ? 117 : 179) * shift)
    Object.assign(voice, { id: target.id, last: near, time: now })
  }
  burst(freq, end, span, level, pan = 0, wait = 0, tone = false) {
    if (!this.ctx) return
    const ctx = this.ctx,
      t = ctx.currentTime + wait
    const env = ctx.createGain(),
      stereo = ctx.createStereoPanner()
    const src = tone ? ctx.createOscillator() : ctx.createBufferSource()
    /** @type {OscillatorNode | BiquadFilterNode} */
    let shape
    if (tone) {
      shape = /** @type {OscillatorNode} */ (src)
    } else {
      const buf = /** @type {AudioBufferSourceNode} */ (src)
      const bp = ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.Q.value = 0.91
      buf.buffer = this.samples
      buf.loop = true
      buf.connect(bp)
      shape = bp
    }
    shape.frequency.setValueAtTime(freq, t)
    shape.frequency.exponentialRampToValueAtTime(end, t + span)
    env.gain.setValueAtTime(0.00001, t)
    env.gain.exponentialRampToValueAtTime(Math.max(0.0001, level), t + Math.min(0.007, span * 0.14))
    env.gain.exponentialRampToValueAtTime(0.00001, t + span)
    stereo.pan.value = pan
    shape.connect(env).connect(stereo).connect(this.fx)
    if (tone) src.start(t)
    else src.start(t, Math.random() * 3)
    src.stop(t + span + 0.01)
  }
  click(id) {
    const pan = ['master', 'fuel', 'engine'].includes(id) ? -0.35 : 0.27
    this.burst(2650, 1510, 0.049, 0.48, pan)
    this.burst(470, 185, 0.103, 0.5, pan, 0.021)
    if (id === 'parking') this.burst(135, 69, 0.29, 0.24, pan, 0.04, true)
  }
  thunder(distance, pan) {
    const ctx = this.ctx
    if (!ctx) return
    const stereo = ctx.createStereoPanner()
    stereo.pan.value = pan * 0.76
    stereo.connect(this.fx)
    for (const [freq, delay, life] of [
      [166, 0, 1.14],
      [85, 0.112, 2.76],
      [71, 0.464, 3.37],
      [49, 1.25, 4.28],
    ]) {
      const start = ctx.currentTime + delay
      const noise = ctx.createBufferSource(),
        band = ctx.createBiquadFilter(),
        gain = ctx.createGain()
      noise.buffer = this.samples
      noise.loop = true
      band.type = 'bandpass'
      band.Q.value = 0.86
      band.frequency.setValueAtTime(freq, start)
      band.frequency.exponentialRampToValueAtTime(freq * 0.54, start + life)
      gain.gain.setValueAtTime(0.001, start)
      gain.gain.exponentialRampToValueAtTime(
        1.78 * Math.exp(-distance / 5500) + 0.022,
        start + 0.12 + delay * 0.29,
      )
      gain.gain.exponentialRampToValueAtTime(0.001, start + life)
      noise.connect(band).connect(gain).connect(stereo)
      noise.start(start, delay)
      noise.stop(start + life)
    }
  }
  impact(strength, settings) {
    if (!settings.sound || !this.ctx) return
    const ctx = this.ctx
    for (const [freq, wait, span, level] of [
      [73, 0, 2.36, 3.16],
      [119, 0, 1.2, 1.94],
      [1260, 0.018, 0.45, 0.33],
      [312, 0.113, 0.52, 0.41],
      [2210, 0.214, 0.33, 0.19],
      [650, 0.32, 1.46, 0.18],
    ]) {
      const noise = ctx.createBufferSource(),
        bp = ctx.createBiquadFilter(),
        env = ctx.createGain()
      const t = ctx.currentTime + wait
      noise.buffer = this.samples
      bp.type = 'bandpass'
      bp.frequency.setValueAtTime(freq, t)
      bp.frequency.exponentialRampToValueAtTime(freq * 0.35, t + span)
      env.gain.setValueAtTime(0.0001, t)
      env.gain.exponentialRampToValueAtTime(level * (0.35 + 0.65 * strength), t + 0.008)
      env.gain.exponentialRampToValueAtTime(0.0001, t + span)
      noise.connect(bp).connect(env).connect(this.fx)
      noise.start(t, wait * 2)
      noise.stop(t + span)
    }
  }
  update(f, s, mode, view, person, cam, targets, runway, brake = 0) {
    if (!this.ctx || !this.send) return
    const t = this.ctx.currentTime
    const playing = mode === 'flight' || mode === 'impact'
    const active = s.sound && !document.hidden && (playing || mode === 'home')
    const volume = clamp(s.volume)
    this.out.gain.setTargetAtTime(active ? volume * (mode === 'home' ? 0.29 : 1) : 0, t, 0.041)
    this.fx.gain.setTargetAtTime(s.environment, t, 0.075)
    if (!active) {
      this.last = null
      this.traffic.id = null
      return
    }
    const cabin = person?.kind === 'cabin',
      jump = person?.kind === 'jump',
      walk = person?.kind === 'walk'
    const prev = this.last
    const { state, next } = acousticScene(f, s, view, person, cam, runway, brake, playing ? prev : null)
    const inside = state.inside > 0.5
    this.flyby(cam, targets, state.inside - 0.84 * state.leak)
    this.send(state)
    const foot = person && (walk || cabin) ? Math.floor(person.phase / Math.PI) : null
    if (playing && prev?.flight === f) {
      if (foot !== null && prev.foot !== null && prev.foot !== foot) {
        const side = (foot % 2 ? 1 : -1) * 0.275
        this.burst(cabin ? 158 : 215, 69, 0.237, cabin ? 0.73 : 0.54, side)
        this.burst(cabin ? 722 : 1280, 389, 0.157, cabin ? 0.125 : 0.199, side, 0.035)
        this.burst(471, 212, 0.114, 0.167, side, 0.091)
      }
      if (prev.cabin !== cabin && !jump && !f.systems.tbm) {
        this.burst(196, 55, 0.38, 0.97, 0.46)
        this.burst(1405, 440, 0.157, 0.34, 0.43, 0.027)
      }
      if (!prev.deployed && person?.deployed) {
        this.burst(179, 39, 1.58, 2.6)
        this.burst(1587, 254, 0.88, 0.67, 0.48, 0.05)
      }
      if (f.systems.engine === 'starting' && prev.engine !== 'starting')
        this.burst(423, 653, 1.83, 0.57, -0.13)
      if (prev.engine === 'starting' && f.systems.running) this.burst(86, 210, 1.59, 1.26)
      if (prev.stall !== f.stall && f.stall && inside && f.systems.master)
        this.burst(908, 895, 0.63, 0.068, 0, 0, true)
    }
    this.last = {
      ...next,
      foot,
      cabin,
      engine: f.systems.engine,
      stall: f.stall,
      deployed: person?.deployed,
    }
  }
}
