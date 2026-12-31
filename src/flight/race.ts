// Ring course logic. The courses are laid out beforehand by scripts/plan_courses.ts.
import type { AircraftSpec, FlightState } from '../core/contracts.ts'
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
export type RaceEvent =
  | { type: 'passed' | 'missed'; index: number; count: number; time: number }
  | { type: 'finished'; time: number; missed: number; best: boolean; bestTime: number }

/** Seconds added per missed ring. */
const PENALTY = 5

export const ringRadius = (spec: AircraftSpec) => 30 + spec.cruise * 0.4

/** Rings from flat x, y, z triples, each facing along the line between its neighbours. */
export function toRings(flat: readonly number[], spec: AircraftSpec): Ring[] {
  const at = (i: number): Vec3 => [flat[i * 3], flat[i * 3 + 1], flat[i * 3 + 2]]
  const n = flat.length / 3
  return Array.from({ length: n }, (_, i) => {
    const a = at(Math.max(0, i - 1))
    const b = at(Math.min(n - 1, i + 1))
    const d: Vec3 = [b[0] - a[0], (b[1] - a[1]) * 0.5, b[2] - a[2]]
    const l = Math.hypot(...d)
    return {
      pos: at(i),
      dir: [d[0] / l, d[1] / l, d[2] / l],
      radius: ringRadius(spec),
      hit: -1,
      missed: false,
    }
  })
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
  readonly rings: Ring[]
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
  private readonly last: Vec3 = [0, 0, 0]
  private fresh = true

  constructor(id: string, rings: Ring[]) {
    this.key = `tfs-rings.${id}`
    this.best = load(this.key)
    this.rings = rings
  }

  /** Call once per frame after Flight.step. */
  update(dt: number, state: FlightState): RaceEvent | null {
    this.clock += dt
    if (this.finished) return null
    if (this.next > 0) this.time += dt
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
    return along > radius * 3 ? this.advance(ring, true) : null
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
}
