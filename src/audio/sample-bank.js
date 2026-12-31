import { clamp } from '../engine/math.js'
import { loopFamilyFor } from './engine-loops.js'

// A load is never awaited on the flight or audio thread. Keep the original
// synthesizer available during download and on browsers without a FLAC decoder.
export class SampleBank {
  constructor(ctx, out, fx, echo) {
    this.ctx = ctx
    this.out = out
    this.fx = fx
    this.echo = echo
    this.buffers = new Map()
    this.voices = new Map()
  }
  buffer(name) {
    if (!this.buffers.has(name)) {
      this.buffers.set(name, null)
      fetch(import.meta.env.BASE_URL + 'audio/' + name + '.flac')
        .then((r) => {
          if (!r.ok) throw Error(r.statusText)
          return r.arrayBuffer()
        })
        .then((data) => this.ctx.decodeAudioData(data))
        .then((b) => this.buffers.set(name, b))
        .catch(() => {
          // Allow a later flight to recover after a connection outage.
          setTimeout(() => this.buffers.delete(name), 60000)
        })
    }
    return this.buffers.get(name)
  }
  preload(names) {
    for (const name of names) this.buffer(name)
  }
  hit(name, level, pan = 0, wait = 0, rate = 1, dest = this.fx, span = 0, endRate = rate) {
    const buffer = this.buffer(name)
    if (!buffer) return false
    const ctx = this.ctx
    const at = ctx.currentTime + wait
    const src = ctx.createBufferSource()
    const env = ctx.createGain()
    const stereo = ctx.createStereoPanner()
    src.buffer = buffer
    stereo.pan.value = clamp(pan, -1, 1)
    src.playbackRate.setValueAtTime(rate, at)
    env.gain.value = level
    if (span) {
      src.playbackRate.exponentialRampToValueAtTime(endRate, at + span)
      env.gain.setValueAtTime(0, at)
      env.gain.linearRampToValueAtTime(level, at + 0.005)
      env.gain.setValueAtTime(level, at + span * 0.68)
      env.gain.linearRampToValueAtTime(0, at + span)
    }
    src.connect(env).connect(stereo).connect(dest)
    src.start(at)
    if (span) src.stop(at + span)
    return true
  }
  cue(start, end, delay, span, level, horn = false, dest = this.out) {
    const hz = horn ? 1163 : 1046.5
    return this.hit(
      horn ? 'buzzer' : 'bell',
      level * (horn ? 2.3 : 1.55),
      0,
      delay,
      start / hz,
      dest,
      span,
      end / hz,
    )
  }
  loop(name, level, rate, pan, cutoff, slot = '') {
    if (!(level > 0.0001)) return false
    const buffer = this.buffer(name)
    if (!buffer) return false
    const key = name + slot
    const ctx = this.ctx
    let voice = this.voices.get(key)
    const t = ctx.currentTime
    if (!voice) {
      const src = ctx.createBufferSource()
      src.buffer = buffer
      src.loop = true
      const filter = ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.Q.value = -3
      const stereo = ctx.createStereoPanner()
      const gain = ctx.createGain()
      gain.gain.value = 0
      src.connect(filter).connect(stereo).connect(gain).connect(this.out)
      if (slot && slot !== 'traffic') gain.connect(this.echo)
      // Decorrelation between the two nacelles even at identical RPM.
      src.start(t, slot === 'R' ? buffer.duration * 0.41 : 0)
      voice = { src, filter, stereo, gain }
      src.playbackRate.value = rate
      filter.frequency.value = cutoff
      stereo.pan.value = pan
      this.voices.set(key, voice)
    }
    voice.active = true
    voice.src.playbackRate.setTargetAtTime(rate, t, 0.079)
    voice.filter.frequency.setTargetAtTime(cutoff, t, 0.09)
    voice.stereo.pan.setTargetAtTime(pan, t, 0.05)
    voice.gain.gain.setTargetAtTime(level, t, 0.066)
    return true
  }
  finishFrame() {
    for (const [key, voice] of this.voices) {
      if (!voice.active) {
        const t = this.ctx.currentTime
        voice.gain.gain.setTargetAtTime(0, t, 0.032)
        voice.src.stop(t + 0.26)
        this.voices.delete(key)
      }
      voice.active = false
    }
  }
}

export function mixEngines(bank, s, f, enclosure) {
  const family = loopFamilyFor(s.id)
  const pair = s.jetSources || s.id === 'twin'
  const level = s.motor * s.distance * (1 - 0.38 * enclosure) * (pair ? 0.68 : 1)
  const cutoff = (12800 - 11500 * enclosure) * (1 - 0.43 * s.rear)
  const center = s.pan * (1 - 0.45 * s.leak) + s.entryPan * 0.45 * s.leak
  let heard = false
  for (const side of pair ? [-1, 1] : [0]) {
    const slot = side === 1 ? 'R' : 'L'
    const pan = clamp(center + side * (s.stereo ?? 0.49), -1, 1)
    const motor = (name, gain, rate) => {
      if (bank.loop(name, gain * level, clamp(rate, 0.24, 2), pan, cutoff, slot)) heard = true
    }
    const p = s.power
    if (family === 'piston') {
      const shaft = s.shaft || (14 + 30 * p) * s.spool
      const blend = clamp((shaft - 16) / 14)
      motor('idle', s.spool * 0.58 * Math.sqrt(1 - blend), shaft / 14.1)
      motor('piston', s.spool * (0.56 + 0.62 * p) * Math.sqrt(blend), shaft / 33.3)
    } else if (family === 'prop') {
      const e = f.systems.fleet?.engines?.[side === 1 ? 1 : 0]
      const rpm = e?.rpm ?? s.shaft * 60
      const spool = f.wreck ? 0 : (e?.shaft ?? s.spool)
      const load = e?.output ?? p
      motor('blade', spool * (0.45 + 0.66 * load), rpm / 1950)
      motor(
        'prop',
        spool * (0.23 + 0.48 * load) * (1 - 0.23 * s.axis),
        (0.6 + 0.48 * Math.sqrt(load)) * spool,
      )
    } else if (family === 'rotor') {
      const nr = f.wreck ? 0 : (f.systems.fleet?.nr ?? s.spool)
      motor('rotor', nr * (0.62 + 0.61 * p), nr)
      motor('turbine', s.spool * (0.09 + 0.1 * p), 0.68 + p * 0.31)
    } else if (family === 'fan') {
      const fan = side > 0 ? s.fanR : s.fanL
      const core = side > 0 ? s.coreR : s.coreL
      const flame = side > 0 ? s.flameR : s.flameL
      const liner = s.id === 'liner'
      motor('turbine', clamp(core * 1.6) * (0.38 - 0.22 * fan), 0.34 + 0.88 * core)
      motor(
        liner ? 'liner' : 'fan',
        (0.32 * fan + 0.88 * flame) * (1 + 0.19 * s.axis),
        (liner ? 0.34 : 0.42) + 0.76 * fan,
      )
      if (f.systems.fleet?.reverse) motor('reverse', flame, 0.61 + 0.53 * fan)
    }
  }
  return heard
}

const strikes = { latch: 0.62, link: 0.5, stop: 0.83, step: 0.43, tyre: 1.12, shock: 0.67, chirp: 0.23 }

export function mixSurroundings(bank, s, enclosure) {
  const { air, roll, environment: env } = s
  const outside = 1 - 0.78 * enclosure
  const cutoff = 13500 - 11400 * enclosure
  const layer = (name, gain, rate = 1, pan = 0, hz = cutoff) =>
    bank.loop(name, gain * env, rate, pan, hz)
  const wind = layer(
    'wind',
    (0.15 * s.wind + air * (s.jump ? 1.05 : 0.46)) * outside,
    0.72 + air * 0.37,
  )
  layer('air', air * (s.id === 'sail' ? 0.67 : 0.23) + 0.11 * s.whistle, 0.57 + air * 0.49, 0, 9400)
  layer('buffet', air * s.rough * 0.59, 0.61 + air * 0.36, 0, 2800)
  const rain = layer('rain', s.rain * (0.77 + 0.22 * enclosure), 0.96 + air * 0.13, 0, 11000)
  const apron = layer('apron', s.apron * 0.146 * outside)
  const fire = layer('fire', s.fire * 1.35 * s.distance, 0.95, s.pan)
  const wheels = layer(
    s.grass ? 'grass' : 'roll',
    Math.sqrt(roll) * (s.grass ? 0.68 : 0.43),
    0.48 + roll * 0.8,
  )
  layer('brake', Math.sqrt(roll) * s.brake * 0.26, 0.6 + 0.59 * roll)
  const flap = layer('flap', Math.abs(s.flapDrive) * 0.17, 0.85 + 0.05 * s.flapDrive, 0.16)
  const gear = layer('gear', Math.abs(s.gearPump) * 0.33, 0.62 + s.gearPos * 0.13, -0.09)
  const door = layer(
    'door',
    Math.abs(s.motion) * s.doorGain * 0.24,
    0.8 + 0.1 * s.motion,
    s.entryPan,
    8300,
  )
  // Attenuate only the corresponding synthesized sound when its file is ready.
  s.windDetail = wind ? 0.28 : 1
  s.wheelDetail = wheels ? 0.38 : 1
  if (rain) s.rain *= 0.32
  if (apron) s.apron *= 0.18
  if (fire) s.fire *= 0.5
  if (flap) s.flapDrive *= 0.23
  if (gear) s.gearPump *= 0.29
  if (door) s.motion *= 0.24
  for (const e of s.events) {
    e.sampled = bank.hit(e.type, e.gain * strikes[e.type], e.pan, e.delay, 0.96 + 0.08 * Math.random())
  }
}
