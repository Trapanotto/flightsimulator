// Lays the ring courses through the real terrain: node scripts/plan_courses.ts writes src/flight/courses.json.
// Run again after changing places, aircraft cruise speeds or elevation data; tests/world-flight.test.ts checks the result.
// Then npm run format.
import { writeFileSync } from 'node:fs'
import { aircraft } from '../src/aircraft/specs.ts'
import type { AircraftSpec, Ground } from '../src/core/contracts.ts'
import { BOUNDS, lonLatToWorld } from '../src/core/geo.ts'
import { clamp, DEG } from '../src/core/math.ts'
import { places } from '../src/core/places.ts'
import { ringRadius } from '../src/flight/race.ts'

interface CourseStart {
  x: number
  z: number
  alt: number
  /** Radians. */
  heading: number
}
interface Node {
  x: number
  y: number
  z: number
  h: number
  turn: number
  cost: number
  from: Node | null
}
const RINGS = 9
/** Search steps between two rings. */
const LEG = 3
const BEAM = 300
/** Seconds of cruise to the first ring. */
const RUN_UP = 14

/** Beam search over headings; returns the ring centres as flat x, y, z triples. */
export function planCourse(ground: Ground, start: CourseStart, spec: AircraftSpec): number[] {
  const v = spec.cruise
  // Turn radius at an easy 35 degrees of bank with margin.
  const turning = (1.2 * v * v) / (9.81 * Math.tan(0.6))
  const long = Math.max(900, v * 16, turning * 0.7) / LEG
  // The next ring has to be on the screen after passing one.
  const maxTurn = Math.min(long / turning, 0.3)
  const climb = clamp((spec.thrust / (spec.mass * 9.81)) * 0.25, 0, 0.12)
  const clear = ringRadius(spec) + 60 + v * 0.4
  let beam: Node[] = [
    { x: start.x, y: start.alt, z: start.z, h: start.heading, turn: 0, cost: 0, from: null },
  ]
  for (let i = 0; i < RINGS * LEG; i++) {
    // Straight and level to the first ring: a beginner passes it hands off.
    const run = i < LEG
    const step = run ? (v * RUN_UP) / LEG : long
    const samples = Math.ceil(step / 60)
    const next: Node[] = []
    for (const n of beam)
      for (let o = run ? 0 : -3; o <= (run ? 0 : 3); o++) {
        const turn = (o / 3) * maxTurn
        const h = n.h + turn
        const s = Math.sin(h)
        const c = -Math.cos(h)
        const x = n.x + s * step
        const z = n.z + c * step
        let floor = -1e9
        for (let k = 1; k <= samples; k++) {
          const d = (k / samples) * step
          for (const side of [-40, 0, 40])
            floor = Math.max(floor, ground.heightAt(n.x + s * d - c * side, n.z + c * d + s * side))
        }
        const side = 500 + v * 2
        const left = ground.heightAt(x - c * side, z + s * side)
        const right = ground.heightAt(x + c * side, z - s * side)
        const m = 15000
        const out = x < BOUNDS[0] + m || z < BOUNDS[1] + m || x > BOUNDS[2] - m || z > BOUNDS[3] - m
        // Follow the ground, stay level, or climb early for what lies ahead.
        for (const slope of run ? [0] : [-1, 0, climb]) {
          const y =
            slope < 0
              ? clamp(
                  clamp(n.y, floor + clear, floor + clear + 180),
                  n.y - step * 0.08,
                  n.y + step * climb,
                )
              : n.y + step * slope
          let lack = Math.max(0, floor + clear - y)
          if (i % LEG === LEG - 1) {
            // Pilots cut the corner: the straight line from ring to ring has to be clear as well.
            let a = n
            for (let k = 1; k < LEG; k++) a = a.from!
            for (let k = 0; k <= 1; k += 0.02) {
              const under = ground.heightAt(a.x + (x - a.x) * k, a.z + (z - a.z) * k)
              lack = Math.max(lack, under + clear - 30 - (a.y + (y - a.y) * k))
            }
          }
          const walls = clamp((left - y) / 400, -0.5, 1) + clamp((right - y) / 400, -0.5, 1)
          // A leg that neither bends nor dives is dull; too much of it is hard work.
          const bend = Math.abs(h - (n.from?.h ?? h)) / maxTurn
          const cost =
            n.cost +
            lack * 0.4 +
            (y - floor - clear) * 0.002 +
            floor * 0.001 -
            walls * 0.35 +
            (Math.abs(turn - n.turn) / maxTurn) * 0.25 +
            (turn / maxTurn) ** 2 * 0.2 -
            (run ? 0 : Math.min(bend, 1) * 0.45) +
            (out ? 1e4 : 0)
          next.push({ x, y, z, h, turn, cost, from: n })
        }
      }
    next.sort((a, b) => a.cost - b.cost)
    // Keep the beam diverse: skip nodes that end up almost at the same place.
    beam = []
    for (const n of next) {
      if (beam.length >= BEAM) break
      if (beam.every((b) => Math.hypot(b.x - n.x, b.z - n.z) > step * 0.2 || Math.abs(b.y - n.y) > 60))
        beam.push(n)
    }
  }
  const rings: number[] = []
  for (let n: Node | null = beam[0], i = RINGS * LEG; n; n = n.from, i--)
    if (i && i % LEG === 0) rings.unshift(...[n.x, n.y, n.z].map(Math.round))
  return rings
}

if (import.meta.main) {
  const { alps } = await import('../tests/alps.ts')
  const ground = alps()
  const out: Record<string, number[]> = {}
  for (const p of places)
    for (const a of aircraft) {
      const [x, z] = lonLatToWorld(p.lon, p.lat)
      const rings = planCourse(ground, { x, z, alt: p.alt, heading: p.heading * DEG }, a)
      out[`${p.id}.${a.id}`] = rings
    }
  const file = new URL('../src/flight/courses.json', import.meta.url)
  writeFileSync(file, JSON.stringify(out).replaceAll('],', '],\n') + '\n')
}
