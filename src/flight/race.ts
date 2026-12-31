// Ring course logic: a flyable chain of rings laid through the valleys around a place.
import type { AircraftSpec, FlightState, Ground } from '../core/contracts.ts'
import { BOUNDS } from '../core/geo.ts'
import { clamp } from '../core/math.ts'
import type { Vec3 } from '../core/math.ts'

export interface Ring {
  pos: Vec3
  /** Unit flight direction through the ring. */
  dir: Vec3
  radius: number
  /** Course clock at which the ring was passed or missed, -1 before. */
  hit: number
  missed: boolean
}
export interface CourseStart {
  x: number
  z: number
  alt: number
  /** Radians. */
  heading: number
}
export type RaceEvent =
  | { type: 'passed' | 'missed'; index: number; count: number; time: number }
  | { type: 'finished'; time: number; missed: number; best: boolean; bestTime: number }

const RINGS = 9
/** Search steps between two rings. */
const LEG = 3
const BEAM = 12
/** Seconds added per missed ring. */
export const PENALTY = 5

interface Node {
  x: number
  y: number
  z: number
  h: number
  turn: number
  cost: number
  from: Node | null
}

/** Beam search over headings, one search step per iteration so that it can be spread over frames. */
export function* planSteps(
  ground: Ground,
  start: CourseStart,
  spec: AircraftSpec,
): Generator<void, Ring[]> {
  const v = spec.cruise
  // Turn radius at an easy 35 degrees of bank with margin.
  const turning = (1.35 * v * v) / (9.81 * Math.tan(0.6))
  const step = Math.max(900, v * 16, turning * 0.7) / LEG
  const maxTurn = step / turning
  const clear = 110 + v * 0.8
  const radius = 30 + v * 0.4
  const up = step * 0.055
  const down = step * 0.11
  const samples = Math.ceil(step / 220)
  let beam: Node[] = [
    { x: start.x, y: start.alt, z: start.z, h: start.heading, turn: 0, cost: 0, from: null },
  ]
  for (let i = 0; i < RINGS * LEG; i++) {
    const next: Node[] = []
    for (const n of beam)
      for (let o = -2; o <= 2; o++) {
        // The run-up to the first ring stays straight ahead.
        const turn = i < 2 ? o * 0.05 : clamp((o / 2) * maxTurn, -0.45, 0.45)
        const h = n.h + turn
        const s = Math.sin(h)
        const c = -Math.cos(h)
        const x = n.x + s * step
        const z = n.z + c * step
        let floor = -1e9
        let here = 0
        for (let k = 1; k <= samples; k++) {
          const d = (k / samples) * step
          here = ground.heightAt(n.x + s * d, n.z + c * d)
          floor = Math.max(floor, here)
        }
        const y = clamp(
          clamp(n.y, floor + clear, Math.max(floor, here) + clear + 260),
          n.y - down,
          n.y + up,
        )
        const lack = Math.max(0, floor + clear - y)
        const side = 500 + v * 2
        const walls =
          clamp((ground.heightAt(x - c * side, z + s * side) - y) / 400, -0.5, 1) +
          clamp((ground.heightAt(x + c * side, z - s * side) - y) / 400, -0.5, 1)
        const m = 5000
        const out = x < BOUNDS[0] + m || z < BOUNDS[1] + m || x > BOUNDS[2] - m || z > BOUNDS[3] - m
        const cost =
          n.cost +
          lack * 0.4 +
          floor * 0.0025 -
          walls * 0.35 +
          (Math.abs(turn - n.turn) / maxTurn) * 0.25 +
          (out ? 1e4 : 0)
        next.push({ x, y, z, h, turn, cost, from: n })
      }
    next.sort((a, b) => a.cost - b.cost)
    // Keep the beam diverse: skip nodes that end up almost at the same place.
    beam = []
    for (const n of next) {
      if (beam.length >= BEAM) break
      if (beam.every((b) => Math.hypot(b.x - n.x, b.z - n.z) > step * 0.12)) beam.push(n)
    }
    yield
  }
  const path: Node[] = []
  for (let n: Node | null = beam[0]; n; n = n.from) path.unshift(n)
  const rings: Ring[] = []
  for (let i = LEG; i < path.length; i += LEG) {
    const n = path[i]
    const a = path[i - 1]
    const b = path[i + 1] ?? n
    const d: Vec3 = [b.x - a.x, (b.y - a.y) * 0.5, b.z - a.z]
    const l = Math.hypot(...d)
    const y = Math.max(n.y, ground.heightAt(n.x, n.z) + clear * 0.8)
    rings.push({
      pos: [n.x, y, n.z],
      dir: [d[0] / l, d[1] / l, d[2] / l],
      radius,
      hit: -1,
      missed: false,
    })
  }
  return rings
}

export function planCourse(ground: Ground, start: CourseStart, spec: AircraftSpec): Ring[] {
  const plan = planSteps(ground, start, spec)
  for (;;) {
    const r = plan.next()
    if (r.done) return r.value
  }
}

const load = (key: string) => {
  try {
    return Number(localStorage.getItem(key)) || 0
  } catch {
    return 0
  }
}
const save = (key: string, v: number) => {
  try {
    localStorage.setItem(key, v.toFixed(2))
  } catch {
    // Private mode: the best time lives for this session only.
  }
}

export class Race {
  rings: Ring[] = []
  /** Index of the ring to fly through next; rings.length when finished. */
  next = 0
  /** Race time in seconds including penalties, running from the first ring. */
  time = 0
  missed = 0
  finished = false
  /** Best time in seconds, 0 = none yet. */
  best: number
  /** Free-running clock for the ring animation. */
  clock = 0
  private readonly key: string
  private readonly ground: Ground
  private plan: Generator<void, Ring[]> | null
  private readonly last: Vec3 = [0, 0, 0]
  private fresh = true
  private check = 0

  constructor(placeId: string, start: CourseStart, spec: AircraftSpec, ground: Ground, spread = false) {
    this.key = `rings.${placeId}.${spec.id}`
    this.best = load(this.key)
    this.ground = ground
    this.plan = planSteps(ground, start, spec)
    if (!spread) while (!this.prepare());
  }

  /** Runs one slice of the path search (well below 1 ms); true once the rings exist. */
  prepare(): boolean {
    if (!this.plan) return true
    const r = this.plan.next()
    if (!r.done) return false
    this.rings = r.value
    this.plan = null
    return true
  }

  restart() {
    this.next = this.time = this.missed = 0
    this.finished = false
    this.fresh = true
    for (const r of this.rings) {
      r.hit = -1
      r.missed = false
    }
  }

  /** Call once per frame after Flight.step. */
  update(dt: number, state: FlightState): RaceEvent | null {
    this.clock += dt
    if (!this.prepare() || this.finished) return null
    if (this.next > 0) this.time += dt
    this.clearTerrain(dt)
    const { last } = this
    const p = state.pos
    const ring = this.rings[this.next]
    const { pos: c, dir: d, radius } = ring
    const x = p[0] - c[0]
    const y = p[1] - c[1]
    const z = p[2] - c[2]
    const along = x * d[0] + y * d[1] + z * d[2]
    const mx = p[0] - last[0]
    const my = p[1] - last[1]
    const mz = p[2] - last[2]
    const moved = mx * d[0] + my * d[1] + mz * d[2]
    const before = along - moved
    const jump = this.fresh || mx * mx + my * my + mz * mz > 1e6
    last[0] = p[0]
    last[1] = p[1]
    last[2] = p[2]
    this.fresh = false
    if (jump) return null
    if (before < 0 && along >= 0) {
      const t = along / Math.max(moved, 1e-6)
      if (Math.hypot(x - mx * t, y - my * t, z - mz * t) <= radius * 1.05)
        return this.advance(ring, false)
    }
    return along > radius * 3 && this.next > 0 ? this.advance(ring, true) : null
  }

  private advance(ring: Ring, missed: boolean): RaceEvent {
    ring.hit = this.clock
    ring.missed = missed
    if (missed) {
      this.missed++
      this.time += PENALTY
    }
    const index = this.next++
    const { time, rings } = this
    if (this.next < rings.length)
      return { type: missed ? 'missed' : 'passed', index, count: rings.length, time }
    this.finished = true
    const record = !this.best || time < this.best
    if (record) {
      this.best = time
      save(this.key, time)
    }
    return { type: 'finished', time, missed: this.missed, best: record, bestTime: this.best }
  }

  /** Finer terrain may reveal higher ground: lift one ring per frame where needed. */
  private clearTerrain(dt: number) {
    this.check = (this.check + 1) % this.rings.length
    const r = this.rings[this.check]
    if (this.check < this.next) return
    const lack = this.ground.heightAt(r.pos[0], r.pos[2]) + r.radius + 40 - r.pos[1]
    if (lack > 0) r.pos[1] += Math.min(lack, 60 * dt * this.rings.length)
  }
}
