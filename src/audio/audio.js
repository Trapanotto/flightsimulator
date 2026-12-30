import { clamp } from '../engine/math.js'
import { acousticScene, valleyAcoustics } from './acoustic-scene.js'
import { FlightMixer } from './acoustics.js'
import { CalloutTracker, playCallout } from './callouts.js'
import { playRadioTransmission } from './atc-radio.js'
import { buildEngineLoop, loopFamilyFor } from './engine-loops.js'
import { GliderVarioAudio } from './vario.js'
import processorURL from './acoustics.js?url'

export function cancelSpeech() {
  try {
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel()
  } catch {
    // Ignore restricted/headless SpeechSynthesis implementations.
  }
}

export class EngineAudio {
  constructor() {
    this.callouts = new CalloutTracker()
    this.vario = new GliderVarioAudio()
    this.lastEnvelopeUntil = -Infinity
    /** @type {Map<string, AudioBuffer>} */
    this.loopBuffers = new Map()
    /** @type {{ family: string, src: AudioBufferSourceNode, gain: GainNode, filter: BiquadFilterNode } | null} */
    this.loopVoice = null
  }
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
    // Stereo early-reflection / slapback bus for alpine valleys and canyons.
    const send = ctx.createGain()
    send.gain.value = 0
    const mkTap = (panValue, delaySec) => {
      const delay = ctx.createDelay(0.5)
      delay.delayTime.value = delaySec
      const lp = ctx.createBiquadFilter()
      lp.type = 'lowpass'
      lp.frequency.value = 1400
      lp.Q.value = 0.7
      const fb = ctx.createGain()
      fb.gain.value = 0.2
      const panner = ctx.createStereoPanner()
      panner.pan.value = panValue
      send.connect(delay).connect(lp).connect(panner).connect(out)
      lp.connect(fb).connect(delay)
      return { delay, lp, fb }
    }
    const left = mkTap(-0.65, 0.14)
    const right = mkTap(0.65, 0.167)
    this.valleyBus = { send, left, right }
    this.samples = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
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
      if (this.valleyBus) unit.connect(this.valleyBus.send)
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
    if (this.valleyBus) unit.connect(this.valleyBus.send)
    this.processor = unit
  }
  mute() {
    cancelSpeech()
    if (!this.ctx) return
    this.out.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02)
    if (this.loopVoice) this.loopVoice.gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.03)
    if (this.valleyBus) this.valleyBus.send.gain.setTargetAtTime(0, this.ctx.currentTime, 0.03)
    this.vario.mute(this.ctx)
  }
  suspend() {
    this.mute()
    if (this.ctx && this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {})
    }
  }
  resume() {
    if (this.ctx && (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted')) {
      this.ctx.resume().catch(() => {})
    }
  }
  ensureLoop(family) {
    const ctx = this.ctx
    if (!ctx) return null
    if (this.loopVoice?.family === family) return this.loopVoice
    if (this.loopVoice) {
      try {
        this.loopVoice.src.stop()
      } catch {}
      this.loopVoice.src.disconnect()
      this.loopVoice.filter.disconnect()
      this.loopVoice.gain.disconnect()
      this.loopVoice = null
    }
    let buf = this.loopBuffers.get(family)
    if (!buf) {
      const rate = Math.min(24000, ctx.sampleRate || 24000)
      const data = buildEngineLoop(family, rate)
      buf = ctx.createBuffer(2, data.left.length, rate)
      buf.getChannelData(0).set(data.left)
      buf.getChannelData(1).set(data.right)
      this.loopBuffers.set(family, buf)
    }
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.loop = true
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 1800
    const gain = ctx.createGain()
    gain.gain.value = 0
    src.connect(filter).connect(gain).connect(this.out)
    if (this.valleyBus) gain.connect(this.valleyBus.send)
    src.start()
    this.loopVoice = { family, src, gain, filter }
    return this.loopVoice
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
      bestDx = 0,
      bestDy = 0,
      bestDz = 0
    const cx = cam.pos[0],
      cy = cam.pos[1],
      cz = cam.pos[2]
    for (const a of targets) {
      const dx = a.pos[0] - cx,
        dy = a.pos[1] - cy,
        dz = a.pos[2] - cz
      const dist = Math.hypot(dx, dy, dz)
      if (dist < near) {
        near = dist
        target = a
        bestDx = dx
        bestDy = dy
        bestDz = dz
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
    const panDot = cam.r[0] * bestDx + cam.r[1] * bestDy + cam.r[2] * bestDz
    set(voice.pan.pan, clamp(panDot / Math.max(1, near), -1, 1))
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
    else src.start(t, Math.random() * 1.5)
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
  radio(msg, s) {
    if (!this.ctx || !this.out || !msg || !s?.sound || s.atc === false) return
    playRadioTransmission(
      this.ctx,
      this.out,
      msg,
      clamp(s.callouts ?? 0.8),
      clamp(s.volume ?? 1),
      this.samples,
    )
  }
  chime(kind) {
    if (!this.ctx || !this.fx) return
    if (kind === 'bullseye') {
      this.burst(659, 659, 0.11, 0.18, 0, 0, true)
      this.burst(880, 880, 0.12, 0.19, 0, 0.08, true)
      this.burst(1319, 1319, 0.24, 0.2, 0, 0.16, true)
    } else if (kind === 'pass') {
      this.burst(587, 587, 0.11, 0.16, 0, 0, true)
      this.burst(880, 880, 0.18, 0.17, 0, 0.09, true)
    } else if (kind === 'miss') {
      this.burst(280, 240, 0.18, 0.15, 0, 0, true)
      this.burst(195, 165, 0.24, 0.14, 0, 0.14, true)
    } else if (kind === 'finish') {
      this.burst(523, 523, 0.14, 0.19, 0, 0, true)
      this.burst(659, 659, 0.14, 0.19, 0, 0.1, true)
      this.burst(784, 784, 0.14, 0.2, 0, 0.2, true)
      this.burst(1047, 1047, 0.36, 0.22, 0, 0.3, true)
    }
  }
  alert(severity, impact = false) {
    if (!this.ctx || !this.fx) return
    if (impact) this.burst(115, 42, 0.42, 1.4, 0)
    if (severity === 'warning') {
      this.burst(880, 880, 0.14, 0.18, 0, 0, true)
      this.burst(660, 660, 0.16, 0.18, 0, 0.16, true)
    } else {
      this.burst(520, 520, 0.18, 0.14, 0, 0, true)
    }
  }
  update(f, s, mode, view, person, cam, targets, runway, brake = 0, valley = null) {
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
      if (this.loopVoice) this.loopVoice.gain.gain.setTargetAtTime(0, t, 0.05)
      if (this.valleyBus) this.valleyBus.send.gain.setTargetAtTime(0, t, 0.05)
      this.vario.mute(this.ctx)
      return
    }
    const cabin = person?.kind === 'cabin',
      jump = person?.kind === 'jump',
      walk = person?.kind === 'walk'
    const prev = this.last
    const { state, next } = acousticScene(f, s, view, person, cam, runway, brake, playing ? prev : null)
    const inside = state.inside > 0.5
    // Hybrid sample layer blended beneath the real-time AudioWorklet synth.
    const family = loopFamilyFor(f.spec.id)
    const loop = this.ensureLoop(family)
    if (loop) {
      const power = clamp(state.power ?? f.throttle ?? 0)
      const spool = f.wreck ? 0 : clamp(state.spool ?? 0)
      const pitchBase =
        family === 'rotor'
          ? 0.92 + 0.1 * power
          : family === 'air'
            ? 0.65 + clamp(state.air ?? 0) * 0.9
            : family === 'fan'
              ? 0.62 + power * 0.85
              : 0.58 + power * 0.92
      loop.src.playbackRate.setTargetAtTime(
        clamp(pitchBase * Math.max(0.35, family === 'air' ? 1 : spool), 0.35, 2.2),
        t,
        0.08,
      )
      loop.filter.frequency.setTargetAtTime(
        inside ? (family === 'air' ? 1400 : 820 + 680 * power) : 3400 + 2200 * power,
        t,
        0.09,
      )
      const level =
        family === 'air'
          ? clamp(state.air ?? 0) * (s.environment ?? 0.86) * 0.16
          : clamp(s.motor ?? 1) * clamp(state.distance ?? 1) * spool * (0.14 + 0.14 * power)
      loop.gain.gain.setTargetAtTime(playing ? level : 0, t, 0.08)
    }
    this.flyby(cam, targets, state.inside - 0.84 * state.leak)
    this.send(state)
    if (this.valleyBus) {
      const echo = valleyAcoustics(cam?.pos ?? f.pos, f.ground, valley, state.inside, state.leak)
      const bus = this.valleyBus
      bus.send.gain.setTargetAtTime(playing ? echo.wet * clamp(s.environment ?? 0.86) : 0, t, 0.14)
      bus.left.delay.delayTime.setTargetAtTime(echo.delaySec, t, 0.14)
      bus.right.delay.delayTime.setTargetAtTime(clamp(echo.delaySec * 1.19, 0.075, 0.35), t, 0.14)
      bus.left.fb.gain.setTargetAtTime(echo.feedback, t, 0.14)
      bus.right.fb.gain.setTargetAtTime(echo.feedback, t, 0.14)
      bus.left.lp.frequency.setTargetAtTime(echo.cutoffHz, t, 0.14)
      bus.right.lp.frequency.setTargetAtTime(echo.cutoffHz, t, 0.14)
    }
    // Cockpit GPWS & radio-altimeter callouts.
    const calloutLevel = typeof s.callouts === 'number' ? s.callouts : s.callouts === false ? 0 : 0.9
    this.vario.update(this.ctx, this.out, f, playing && inside, calloutLevel, t)
    if (playing && inside && calloutLevel > 0.01) {
      const event = this.callouts.update(f, f.time)
      if (event) {
        f.callout = { text: event.text, priority: event.priority, until: f.time + 2.1 }
        playCallout(this.ctx, this.out, event, calloutLevel, volume)
      }
      if (
        f.callout &&
        (f.callout.text === 'OVER-G' || f.callout.text === 'OVERSPEED') &&
        f.time < f.callout.until &&
        f.callout.until !== this.lastEnvelopeUntil
      ) {
        this.lastEnvelopeUntil = f.callout.until
        playCallout(
          this.ctx,
          this.out,
          {
            id: f.callout.text === 'OVER-G' ? 'overg' : 'overspeed',
            text: f.callout.text,
            priority: 3,
            speech: f.callout.text === 'OVER-G' ? 'Over G' : 'Overspeed',
          },
          calloutLevel,
          volume,
        )
      }
    } else if (!playing) {
      this.callouts.reset()
    }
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
