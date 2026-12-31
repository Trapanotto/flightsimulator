// Offline synthesis of the sound loops. Pure functions without Web Audio. They are generators
// so that the caller can spread the work over many short slices; each returns finished samples.
export const RATE = 32000

export type Render = Generator<void, Float32Array<ArrayBuffer>>
const SLICE = 2048
const TAU = Math.PI * 2

/** Small deterministic generator (mulberry32): the same engine sounds the same every time. */
export function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Removes the offset and scales to the wanted effective level without passing the peak limit. */
export function level(x: Float32Array, rms: number, peak = 0.95) {
  let mean = 0
  for (const v of x) mean += v
  mean /= x.length
  let sum = 0
  let top = 0
  for (let i = 0; i < x.length; i++) {
    const v = (x[i] -= mean)
    sum += v * v
    top = Math.max(top, Math.abs(v))
  }
  const k = Math.min(rms / Math.sqrt(sum / x.length || 1), peak / (top || 1))
  for (let i = 0; i < x.length; i++) x[i] *= k
}

/** Filter pass over a loop: the first round only settles the state, so the seam stays smooth. */
function* loopFilter(x: Float32Array, step: (v: number) => number): Generator<void, void> {
  const warm = Math.min(x.length, 8192)
  for (let i = x.length - warm; i < x.length; i++) step(x[i])
  for (let i = 0; i < x.length; i++) {
    x[i] = step(x[i])
    if (i % SLICE === 0) yield
  }
}
const lowpass = (hz: number) => {
  const k = 1 - Math.exp((-TAU * hz) / RATE)
  let y = 0
  return (v: number) => (y += k * (v - y))
}
const highpass = (hz: number) => {
  const low = lowpass(hz)
  return (v: number) => v - low(v)
}
/** Resonant band pass (RBJ, constant peak). */
const resonator = (hz: number, q: number) => {
  const w = (TAU * hz) / RATE
  const a = Math.sin(w) / (2 * q)
  const b0 = a / (1 + a)
  const a1 = (-2 * Math.cos(w)) / (1 + a)
  const a2 = (1 - a) / (1 + a)
  let x1 = 0
  let x2 = 0
  let y1 = 0
  let y2 = 0
  return (v: number) => {
    const y = b0 * (v - x2) - a1 * y1 - a2 * y2
    x2 = x1
    x1 = v
    y2 = y1
    y1 = y
    return y
  }
}

export interface PistonOptions {
  cylinders: number
  /** Crankshaft speed the loop is rendered at; playback rate shifts it. */
  rpm: number
  /** 0 = throttled and soft, 1 = full load and hard. */
  load: number
  blades: number
  /** Engine cycles (two turns each) in the loop. */
  cycles: number
  seed: number
}
/**
 * Four-stroke engine: one pressure pulse per firing with small differences between the
 * cylinders and from cycle to cycle, exhaust noise riding on the pulses, pipe and cowling
 * resonances, and the blade passing of the propeller.
 */
export function* piston(o: PistonOptions): Render {
  const rnd = random(o.seed)
  const cycle = Math.round((RATE * 120) / o.rpm)
  const n = cycle * o.cycles
  const out = new Float32Array(n)
  const noise = new Float32Array(n)
  const strength = Array.from({ length: o.cylinders }, () => 0.8 + rnd() * 0.4)
  const offset = Array.from({ length: o.cylinders }, () => (rnd() - 0.5) * 0.035)
  const attack = RATE * (0.0011 - 0.0007 * o.load)
  const decay = RATE * (0.0042 - 0.0018 * o.load)
  const tail = Math.ceil(decay * 8)
  let work = 0
  for (let c = 0; c < o.cycles; c++) {
    for (let k = 0; k < o.cylinders; k++) {
      const rough = 0.05 + 0.1 * (1 - o.load)
      const at = Math.round(
        ((c + (k + offset[k] + (rnd() - 0.5) * 0.02) / o.cylinders + 1) * cycle) % n,
      )
      const gain = strength[k] * (1 + (rnd() - 0.5) * 2 * rough)
      for (let i = 0; i < tail; i++) {
        const e = (1 - Math.exp(-i / attack)) * Math.exp(-i / decay)
        const j = (at + i) % n
        out[j] += gain * e
        noise[j] += gain * e * (rnd() * 2 - 1)
      }
      if ((work += tail) > SLICE) {
        work = 0
        yield
      }
    }
  }
  const body = [resonator(92, 1.1), resonator(210, 1.6), resonator(430, 2), resonator(1050, 1.8)]
  const mix = [1.1, 1.2, 1.1 + 0.8 * o.load, 0.6 + 1.1 * o.load]
  const dull = lowpass(1000 + 3200 * o.load)
  const air = highpass(260)
  let i = 0
  const grit = 0.35 + 0.75 * o.load
  yield* loopFilter(out, (v) => {
    const x = v + grit * air(noise[i++ % n])
    let y = 0.12 * v
    for (let b = 0; b < 4; b++) y += mix[b] * body[b](x)
    return dull(y)
  })
  level(out, 0.2)
  // Propeller: rounded blade pulses with their own turbulence.
  const turns = o.cycles * 2 * o.blades
  const wash = new Float32Array(n)
  for (let j = 0; j < n; j++) {
    const p = Math.sin((Math.PI * turns * j) / n) ** 2
    const thump = p * p * p
    wash[j] = thump + 0.9 * thump * (rnd() * 2 - 1)
    if (j % SLICE === 0) yield
  }
  const soft = lowpass(850)
  const deep = highpass(45)
  yield* loopFilter(wash, (v) => soft(deep(v)))
  level(wash, 0.2)
  const prop = 0.35 + 0.35 * o.load
  for (let j = 0; j < n; j++) {
    out[j] = Math.tanh(1.5 * (out[j] + prop * wash[j]))
    if (j % SLICE === 0) yield
  }
  level(out, 0.2)
  return out
}

/** Noise between white (0) and strongly low-pitched (1), filtered to a band. */
export function* noiseLoop(seconds: number, low: number, high: number, seed: number, tilt = 0): Render {
  const rnd = random(seed)
  const out = new Float32Array(Math.round(seconds * RATE))
  for (let i = 0; i < out.length; i++) {
    out[i] = rnd() * 2 - 1
    if (i % SLICE === 0) yield
  }
  const l1 = lowpass(high)
  const l2 = lowpass(high * 1.4)
  const h1 = highpass(low)
  const h2 = highpass(low * 0.7)
  const t = lowpass(260)
  yield* loopFilter(out, (v) => {
    const x = h2(h1(l2(l1(v))))
    return tilt ? x * (1 - tilt) + t(x) * tilt * 4 : x
  })
  level(out, 0.2)
  return out
}

/** Fan of a turbofan at full speed: blade passing, its octave and faint shaft-order buzz. */
export function* fan(seconds: number, shaft: number, blades: number, seed: number): Render {
  const rnd = random(seed)
  const n = Math.round(seconds * RATE)
  const out = new Float32Array(n)
  const partials: [number, number][] = [
    [blades, 1],
    [blades * 2, 0.28],
    [blades * 1.37, 0.16],
  ]
  for (let k = 3; k < blades; k++) partials.push([k, 0.07 * rnd() + 0.015])
  for (const [order, gain] of partials) {
    // Whole number of periods, so the loop closes.
    const w = (TAU * Math.round(order * shaft * seconds)) / n
    const phase = rnd() * TAU
    const wobble = 1 + Math.floor(rnd() * 5)
    for (let i = 0; i < n; i++) {
      out[i] += gain * Math.sin(w * i + phase + 0.5 * Math.sin((TAU * wobble * i) / n))
      if (i % SLICE === 0) yield
    }
  }
  level(out, 0.2)
  return out
}

/** One-shot from a sample function of time in seconds; ends in silence. */
function* shot(seconds: number, peak: number, f: (t: number) => number): Render {
  const out = new Float32Array(Math.round(seconds * RATE))
  const fade = RATE * 0.02
  for (let i = 0; i < out.length; i++) {
    out[i] = f(i / RATE) * Math.min(1, i / 48, (out.length - 1 - i) / fade)
    if (i % SLICE === 0) yield
  }
  level(out, 1, peak)
  return out
}

export function chirp(): Render {
  const rnd = random(5)
  const a = resonator(1150, 5)
  const b = resonator(1900, 6)
  const dull = lowpass(2600)
  return shot(0.34, 0.5, (t) => {
    const n = rnd() * 2 - 1
    return (
      dull(a(n) + 0.6 * b(n)) * Math.exp(-t * 15) + 0.06 * Math.sin(TAU * 58 * t) * Math.exp(-t * 22)
    )
  })
}
export function thump(): Render {
  const rnd = random(6)
  const dull = lowpass(240)
  return shot(0.5, 0.8, (t) => {
    const knock = Math.sin(TAU * (46 * t + 1.2 * (1 - Math.exp(-t * 30))))
    return knock * Math.exp(-t * 13) + 1.6 * dull(rnd() * 2 - 1) * Math.exp(-t * 20)
  })
}
export function crash(): Render {
  const rnd = random(7)
  const rumble = lowpass(170)
  const metal = [resonator(410, 14), resonator(733, 18), resonator(1290, 20)]
  const dull = lowpass(3200)
  return shot(2.2, 0.85, (t) => {
    const n = rnd() * 2 - 1
    let m = 0
    for (const r of metal) m += r(n)
    return (
      dull(n) * 0.8 * Math.exp(-t * 9) + rumble(n) * 5 * Math.exp(-t * 2.4) + m * 1.5 * Math.exp(-t * 5)
    )
  })
}
export function splash(): Render {
  const rnd = random(8)
  const low = lowpass(420)
  const high = highpass(700)
  const dull = lowpass(3800)
  return shot(1.9, 0.7, (t) => {
    const n = rnd() * 2 - 1
    return low(n) * 4 * Math.exp(-t * 7) + dull(high(n)) * (1 - Math.exp(-t * 14)) * Math.exp(-t * 2.6)
  })
}
/** Two soft struck tones, a fifth apart. */
export const bell = (): Render =>
  shot(1.1, 0.5, (t) => {
    const note = (f: number, at: number) => {
      const s = t - at
      if (s < 0) return 0
      const rise = 1 - Math.exp(-s * 400)
      return (
        rise *
        (Math.sin(TAU * f * s) + 0.25 * Math.sin(TAU * f * 2.76 * s) * Math.exp(-s * 9)) *
        Math.exp(-s * 5)
      )
    }
    return note(587.33, 0) + note(880, 0.09)
  })
/** Electric actuator with a mechanical stop at the end. */
export function motor(seconds: number, hz: number): Render {
  const rnd = random(9)
  const dull = lowpass(900)
  return shot(seconds + 0.2, 0.5, (t) => {
    const run = Math.min(1, t * 12) * (t < seconds ? 1 : Math.exp(-(t - seconds) * 60))
    const p = TAU * hz * t
    const hum = 0.5 * Math.sin(p) + 0.3 * Math.sin(2 * p) + 0.16 * Math.sin(5 * p)
    const s = t - seconds
    const stop = s > 0 ? 1.7 * Math.sin(TAU * 88 * s) * Math.exp(-s * 32) : 0
    return run * (hum + 0.7 * dull(rnd() * 2 - 1)) + stop
  })
}
