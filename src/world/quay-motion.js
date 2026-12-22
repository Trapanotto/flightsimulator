import { clamp } from '../engine/math.js'
import { deckAt, spans, waterLevel } from './limmat.js'

const road = spans[1]
const foot = spans[0]
const wrap = (v, period) => v - period * Math.floor(v / period)
const fade = (d) => {
  const t = clamp(d)
  return t * t * (3 - 2 * t)
}
const random = (i) => wrap(Math.sin(42.136 * i + 71.3) * 47361.31, 1)

// Track and sidewalk use the same piecewise linear profile as the actual deck.
export function crossSection(b, s, u) {
  return [b.start[0] + s * b.cos - u * b.sin, b.start[1] + s * b.sin + u * b.cos]
}
// Two directions on the centre pair of tracks. Each carriage sits on
// its own two bogies and aligns with their chord on the convex deck.
export function tramCars(time) {
  const units = []
  for (let sign of [-1, 1]) {
    const station = wrap(time * 9.4 + (sign > 0 ? 167 : 178), 429) - 128
    const fadeEnds = fade(Math.min(station + 65, road.length + 76 - station) / 29)
    if (!fadeEnds) continue
    for (let i = 0; i < 3; i++) {
      const s = sign > 0 ? station - i * 10.04 : road.length - station + i * 10.04
      const u = 1.444 * sign
      const [x, z] = crossSection(road, s, u)
      const at = (v) => deckAt(road, v)
      const front = at(s + sign * 3.28),
        rear = at(s - sign * 3.28)
      const last = i === 2
      const direction = last ? -sign : sign
      units.push({
        model: i === 1 ? 'middle' : 'cab',
        x,
        y: (front + rear) * 0.5 + 0.06,
        z,
        cos: road.cos * direction,
        sin: road.sin * direction,
        tilt: ((front - rear) / 6.56) * (last ? -1 : 1),
        scale: 1,
        alpha: fadeEnds,
        seed: last ? -sign * 2 : sign,
        phase: 0,
        part: i,
        sign,
        s,
      })
    }
  }
  return units
}

export function walkers(time, night) {
  const people = []
  for (const b of spans) {
    const walkway = b === road ? 11.87 : 4.18
    for (const side of [-1, 1])
      for (const dir of [-1, 1]) {
        const n = b === foot ? 8 : 6
        for (let i = 0; i < n; i++) {
          const id = 211 * side + dir * 49 + i + (b === road ? 21 : 101)
          const seed = random(id)
          const v = (b === road ? 1.46 : 1.23) + dir * 0.061 + side * 0.043
          const d = wrap(time * v + ((i + random(id * 3) * 0.76) * b.length) / n, b.length)
          const s = dir === 1 ? d : b.length - d
          const alpha = fade(Math.min(s, b.length - s) / 4.5) * fade((1 - seed - night * 0.69) * 12)
          if (!alpha) continue
          const [x, z] = crossSection(b, s, walkway * side + 0.454 * dir)
          const scale = 0.91 + random(id * 4) * 0.156
          const phase = wrap(((time * v) / (1.49 * scale) + seed) * Math.PI * 2, 2 * Math.PI)
          const y = deckAt(b, s)
          people.push({
            model: 'walk',
            x,
            y: y + 0.126,
            z,
            cos: b.cos * dir,
            sin: b.sin * dir,
            tilt: 0,
            scale,
            phase,
            alpha,
            seed,
          })
        }
      }
  }
  return people
}

// Pontoons at the former moorings in the aerial imagery.
export const floats = [
  [-103, -112, 21, 0.11],
  [-103, -80, 28, 0.08],
  [-103, -56, 25, 0.09],
  [-106, 32, 37, 0.08],
  [-108, 117, 26, 0.09],
  [-104, 146, 18, 0.11],
  [-9, -67, 18, 2.83],
  [5, -39, 20, 2.83],
  [15, -13, 24, 2.83],
  [23, 12, 19, 2.83],
]
export function marina(time, withBoats = true) {
  const boats = []
  for (const [i, [x, z, l, yaw]] of floats.entries()) {
    const cos = Math.cos(yaw),
      sin = Math.sin(yaw)
    boats.push({
      model: 'jetty',
      x,
      y: waterLevel,
      z,
      cos,
      sin,
      tilt: 0,
      scale: l,
      alpha: 1,
      seed: i,
      phase: 0,
    })
    if (!withBoats) continue
    for (let j = 0; j < Math.floor((l - 3) / 3.42); j++) {
      const seed = random(i * 31 + j),
        side = random(99 * i + j) > 0.53 ? 1 : -1
      if (seed < 0.115) continue
      const scale = 0.82 + 0.29 * random(i * 51 + j)
      const phase = time * 1.57 + seed * 9
      const a = 5 + j * 3.42,
        u = (3.62 * scale + 1.34) * side
      const heading = yaw + (side * Math.PI) / 2 + Math.sin(phase * 0.42) * 0.055
      boats.push({
        model: 'skiff',
        x: x + a * cos - u * sin,
        y: waterLevel + 0.057 * Math.sin(phase),
        z: z + a * sin + u * cos,
        cos: Math.cos(heading),
        sin: Math.sin(heading),
        tilt: 0.022 * Math.sin(phase + 0.87),
        scale,
        alpha: 1,
        seed,
        phase,
      })
    }
  }
  return boats
}
