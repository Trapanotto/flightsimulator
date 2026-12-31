import type { AircraftSpec, FlightEvent, FlightState } from '../core/contracts.ts'
import { clamp, damp, lerp, smoothstep } from '../core/math.ts'
import {
  RATE,
  bell,
  chirp,
  crash,
  fan,
  motor,
  noiseLoop,
  piston,
  splash,
  thump,
  type Render,
} from './synth.ts'

type SoundEvent = FlightEvent | { type: 'ring' | 'gear' | 'flaps' }
interface Voice {
  gain: GainNode
  source: AudioBufferSourceNode
}
interface Engine {
  id: string
  /** Playback rate 1 corresponds to this speed (rpm, or share of full fan speed). */
  reference: number
  soft: Voice
  hard: Voice
  tone: Voice | null
  stop(): void
}

const VOLUME = 0.52
const GESTURES = ['pointerup', 'touchend', 'keydown'] as const
/** Shares the main thread: never more than about 3 ms at a time. */
async function render(job: Render): Promise<Float32Array<ArrayBuffer>> {
  let end = performance.now() + 3
  for (;;) {
    const step = job.next()
    if (step.done) return step.value
    if (performance.now() > end) {
      await new Promise((r) => setTimeout(r, 4))
      end = performance.now() + 3
    }
  }
}
const shots = {
  chirp,
  thump,
  crash,
  splash,
  bell,
  gear: () => motor(1.3, 96),
  flaps: () => motor(0.7, 128),
}

/** Engine and airflow sounds from synthesised loops; native audio nodes do all the running work. */
export class Sound {
  private context: AudioContext | null = null
  private master!: GainNode
  private cabin!: BiquadFilterNode
  private outside!: GainNode
  private wind: Voice | null = null
  private windBand!: BiquadFilterNode
  private buffet: Voice | null = null
  private roll: Voice | null = null
  private engine: Engine | null = null
  private engineWanted = ''
  private readonly buffers = new Map<string, Promise<AudioBuffer>>()
  private on = true
  private paused = false
  private dead = false
  private disposed = false
  private speed = 0
  private wait = 0
  private readonly wake = () => {
    const c = this.context
    // iOS leaves the context "interrupted" after a call or a trip to another app.
    if (c && this.audible && c.state !== 'running') void c.resume().catch(() => {})
  }

  private get audible() {
    return this.on && !this.paused && !document.hidden
  }
  get enabled() {
    return this.on
  }
  set enabled(v: boolean) {
    this.on = v
    this.apply()
  }

  /** Must run inside a user gesture the first time; later calls are harmless. */
  unlock() {
    if (this.disposed) return
    if (!this.context) {
      try {
        this.build(new AudioContext({ latencyHint: 'interactive' }))
      } catch {
        return
      }
      for (const type of GESTURES) addEventListener(type, this.wake, { passive: true })
      document.addEventListener('visibilitychange', this.apply)
    }
    this.wake()
  }

  suspend() {
    this.paused = true
    this.apply()
  }
  resume() {
    this.paused = false
    this.apply()
  }

  dispose() {
    this.disposed = true
    for (const type of GESTURES) removeEventListener(type, this.wake)
    document.removeEventListener('visibilitychange', this.apply)
    void this.context?.close().catch(() => {})
    this.context = null
  }

  update(dt: number, s: FlightState, spec: AircraftSpec, view: string) {
    const c = this.context
    if (!c || !this.on || this.paused) return
    if (!s.crashed) this.dead = false
    // Shaft speed follows throttle and airspeed with inertia.
    const flow = clamp(s.airspeed / spec.maxSpeed, 0, 1.2)
    const wanted = this.dead
      ? 0
      : spec.propeller
        ? 0.27 + 0.73 * s.throttle ** 0.7 * (0.84 + 0.16 * flow) + 0.16 * flow * (1 - s.throttle)
        : 0.24 + 0.76 * s.throttle ** 0.8
    this.speed += (Math.min(wanted, 1.06) - this.speed) * damp(spec.propeller ? 2.6 : 0.9, dt)
    this.wait -= dt
    if (this.wait > 0) return
    this.wait = 0.033

    const inside = view === 'cockpit'
    if (this.engineWanted !== spec.id) void this.loadEngine(spec)
    const set = (p: AudioParam, v: number, tau = 0.06) => p.setTargetAtTime(v, c.currentTime, tau)
    const n = this.speed
    const load = clamp(s.throttle * 0.85 + 0.15 * n, 0, 1)
    const e = this.engine
    if (e) {
      const alive = this.dead ? 0 : 1
      if (e.tone) {
        const rate = clamp(n, 0.2, 1.1)
        set(e.soft.source.playbackRate, 0.7 + 0.3 * rate)
        set(e.hard.source.playbackRate, 0.6 + 0.45 * rate)
        set(e.tone.source.playbackRate, rate)
        set(e.soft.gain.gain, alive * (0.09 + 0.2 * n))
        set(e.hard.gain.gain, alive * 1.0 * n ** 2.4)
        set(e.tone.gain.gain, alive * (0.03 + 0.035 * n) * (inside ? 0.7 : 1))
      } else {
        const rate = clamp((n * MAX_RPM) / e.reference, 0.22, 1.3)
        set(e.soft.source.playbackRate, rate)
        set(e.hard.source.playbackRate, rate)
        const hard = smoothstep(0.15, 0.95, load)
        const loud = alive * (0.42 + 0.5 * n)
        // Equal-power blend, the two loops are not correlated.
        set(e.soft.gain.gain, loud * Math.cos((hard * Math.PI) / 2))
        set(e.hard.gain.gain, loud * 1.05 * Math.sin((hard * Math.PI) / 2))
      }
    }
    const q = clamp(s.airspeed / 95, 0, 1.7)
    if (this.wind) {
      // Slip, load factor and high incidence make the airflow louder.
      const rough = 1 + 0.25 * clamp(Math.abs(s.gForce - 1), 0, 3) + 0.4 * s.stall
      set(this.windBand.frequency, 240 + 520 * q, 0.12)
      set(this.wind.gain.gain, Math.min(0.56, 0.42 * q ** 1.7 * rough) * (inside ? 1.1 : 0.85), 0.12)
    }
    if (this.buffet)
      set(this.buffet.gain.gain, s.onGround ? 0 : 0.95 * smoothstep(0.35, 1, s.stall), 0.09)
    if (this.roll) {
      const v = s.onGround && !this.dead ? clamp(s.airspeed / 38, 0, 1) : 0
      set(this.roll.gain.gain, 0.75 * Math.sqrt(v) * v ** 0.3, 0.05)
      set(this.roll.source.playbackRate, 0.55 + 0.75 * v)
    }
    set(this.cabin.frequency, inside ? 1500 : 15000, 0.1)
    set(this.outside.gain, inside ? 0.85 : 0.75, 0.1)
  }

  event(e: SoundEvent) {
    if (e.type === 'touchdown') {
      if (e.water) return this.play('splash', 0.6)
      this.play('chirp', clamp(0.35 + e.sink * 0.18, 0, 0.9))
      this.play('thump', clamp(0.15 + e.sink * 0.22, 0, 1))
    } else if (e.type === 'crash') {
      this.dead = true
      this.speed = 0
      this.silence()
      this.play(e.water ? 'splash' : 'crash', 1)
    } else if (e.type === 'ring') this.play('bell', 0.55)
    else if (e.type === 'gear') this.play('gear', 0.4)
    else if (e.type === 'flaps') this.play('flaps', 0.32)
  }

  private build(c: AudioContext) {
    this.context = c
    this.outside = c.createGain()
    this.cabin = c.createBiquadFilter()
    this.cabin.type = 'lowpass'
    this.cabin.frequency.value = 15000
    this.cabin.Q.value = 0.5
    // Only catches rare sums of loud events.
    const limiter = c.createDynamicsCompressor()
    limiter.threshold.value = -9
    limiter.knee.value = 6
    limiter.ratio.value = 14
    limiter.attack.value = 0.003
    limiter.release.value = 0.18
    this.master = c.createGain()
    this.master.gain.value = 0
    this.outside.connect(this.cabin).connect(limiter).connect(this.master).connect(c.destination)
    this.windBand = c.createBiquadFilter()
    this.windBand.type = 'bandpass'
    this.windBand.Q.value = 0.45
    this.windBand.connect(this.outside)
    void this.loadCommon().catch(() => {})
    this.apply()
  }

  private async loadCommon() {
    const wind = await this.buffer('wind', () => noiseLoop(5.3, 90, 5200, 21, 0.35))
    this.wind = this.voice(wind, this.windBand)
    this.roll = this.voice(await this.buffer('roll', () => noiseLoop(2.9, 32, 420, 22, 0.5)))
    this.buffet = this.voice(await this.buffer('buffet', () => noiseLoop(2.3, 17, 75, 23)))
    // Everything else is ready long before it is needed.
    for (const name of Object.keys(shots) as (keyof typeof shots)[])
      await this.buffer(name, shots[name])
  }

  private async loadEngine(spec: AircraftSpec) {
    this.engineWanted = spec.id
    this.engine?.stop()
    this.engine = null
    const id = spec.id
    const loops: [Promise<AudioBuffer>, Promise<AudioBuffer>, Promise<AudioBuffer> | null] =
      spec.propeller
        ? [
            this.buffer(id + '-soft', () =>
              piston({ ...PISTON[id === 'aero' ? 'aero' : 'trainer'], load: 0.12, seed: 3 }),
            ),
            this.buffer(id + '-hard', () =>
              piston({ ...PISTON[id === 'aero' ? 'aero' : 'trainer'], load: 0.95, seed: 4 }),
            ),
            null,
          ]
        : [
            this.buffer('jet-hiss', () => noiseLoop(3.7, 160, 4200, 31, 0.2)),
            this.buffer('jet-roar', () => noiseLoop(4.1, 38, 620, 32, 0.45)),
            this.buffer('jet-fan', () => fan(2, 122, 22, 33)),
          ]
    try {
      const [soft, hard, tone] = await Promise.all(loops)
      if (this.engineWanted !== id || !this.context) return
      const voices = [soft, hard, tone].map((b) => b && this.voice(b))
      this.engine = {
        id,
        reference: PISTON[id === 'aero' ? 'aero' : 'trainer'].rpm,
        soft: voices[0]!,
        hard: voices[1]!,
        tone: voices[2],
        stop: () => voices.forEach((v) => v && this.fadeOut(v)),
      }
    } catch {
      // No engine sound is better than no flight.
    }
  }

  private buffer(name: string, make: () => Render) {
    let b = this.buffers.get(name)
    if (!b) {
      b = render(make()).then((data) => {
        if (!this.context) throw new Error('closed')
        const buffer = this.context.createBuffer(1, data.length, RATE)
        buffer.copyToChannel(data, 0)
        return buffer
      })
      this.buffers.set(name, b)
    }
    return b
  }
  private voice(buffer: AudioBuffer, target: AudioNode = this.outside): Voice {
    const c = this.context!
    const source = c.createBufferSource()
    source.buffer = buffer
    source.loop = true
    const gain = c.createGain()
    gain.gain.value = 0
    source.connect(gain).connect(target)
    source.start(0, Math.random() * buffer.duration)
    return { gain, source }
  }
  private fadeOut(v: Voice) {
    const now = this.context?.currentTime ?? 0
    v.gain.gain.setTargetAtTime(0, now, 0.05)
    v.source.stop(now + 0.4)
    v.source.onended = () => v.gain.disconnect()
  }
  private silence() {
    const c = this.context
    if (!c) return
    const e = this.engine
    for (const v of [e?.soft, e?.hard, e?.tone, this.wind, this.roll, this.buffet])
      v?.gain.gain.setTargetAtTime(0, c.currentTime, 0.04)
  }
  private play(name: keyof typeof shots, volume: number) {
    if (!this.context || !this.on || this.paused) return
    const asked = performance.now()
    void this.buffer(name, shots[name])
      .then((buffer) => {
        const c = this.context
        if (!c || performance.now() - asked > 150) return
        const source = c.createBufferSource()
        source.buffer = buffer
        source.playbackRate.value = lerp(0.96, 1.04, Math.random())
        const gain = c.createGain()
        gain.gain.value = volume
        source.connect(gain).connect(this.outside)
        source.onended = () => gain.disconnect()
        source.start()
      })
      .catch(() => {})
  }

  /** Fades first, then stops the audio hardware, so nothing clicks and the battery rests. */
  private readonly apply = () => {
    const c = this.context
    if (!c) return
    const { audible } = this
    this.master.gain.setTargetAtTime(audible ? VOLUME : 0, c.currentTime, audible ? 0.12 : 0.04)
    if (audible) this.wake()
    else
      setTimeout(() => {
        if (this.context === c && !this.audible && c.state === 'running')
          void c.suspend().catch(() => {})
      }, 260)
  }
}

const MAX_RPM = 2700
const PISTON = {
  trainer: { cylinders: 4, rpm: 2300, blades: 2, cycles: 44 },
  aero: { cylinders: 6, rpm: 2500, blades: 3, cycles: 48 },
} as const
