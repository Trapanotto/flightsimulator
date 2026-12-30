import { add, sub, mul, basis, orient, clamp, RAD, dot } from '../engine/math.js'
import { fleet } from '../flight/data.js'

// Fictional corridors in the local east/up/south frame. Each stream is a
// sequence of flights on the same track. Wraps take place outside the
// visible disc and coordinates stay fixed when the observer changes course.
const types = new Map(fleet.map((a) => [a.id, a]))
const interval = 0.195
const lifetime = 112
const period = 128000
const spacing = period * 0.5
const density = [0.76, 0.88, 1, 1, 0.94, 1, 0.97]

export function condensation(f, weather) {
  if (f.crashed || f.onGround || !f.spec.thrust || !f.systems?.running || f.speed < 48) return 0
  const altitude = f.pos[1]
  const jet = f.spec.id === 'liner' || f.spec.id === 'jet'
  const floor = [8030, 7730, 7420, 7160, 7560, 7000, 7280][weather] + (jet ? 0 : 415)
  return clamp((altitude - floor) / 930) * density[weather] * (jet ? 1 : 0.59)
}

export function exhausts(spec) {
  const size = spec.length * 0.1
  const p = {
    liner: [1.54, -0.718, 0.235],
    jet: [1.025, 0.452, 3.372],
    twin: [2.33, -0.246, -0.4],
    falcon: [0.458, -0.32, -3.32],
  }[spec.id]
  return p ? [mul(p, size), mul([-p[0], p[1], p[2]], size)] : [[0, -0.24, -0.31 * spec.length]]
}

export class Wake {
  constructor(spec, seed) {
    this.ports = exhausts(spec)
    this.jet = spec.id === 'liner' || spec.id === 'jet'
    this.seed = seed
    this.samples = []
    this.count = 0
  }
  push(pos, axes, t, strength) {
    const list = this.samples
    const last = list.at(-1)
    if (last && t - last.t < interval - 0.00001) return
    if (last && (t - last.t > 1.5 || Math.hypot(...sub(pos, last.pos)) > 400)) list.length = 0
    // Preserve detached trails after the engines stop.
    if (!strength && !list.length) return
    list.push({
      pos: pos.slice(),
      t,
      n: this.count++,
      strength,
      points: this.ports.map((p) => add(pos, orient(axes, p))),
    })
    while (list.length && t - list[0].t > lifetime) list.shift()
  }
  seedPath(pos, axes, speed, now, strength, duration) {
    if (!strength) return
    for (let i = Math.floor(duration / interval); i > 0; i--) {
      const age = i * interval
      this.push(sub(pos, mul(axes.f, speed * age)), axes, now - age, strength)
    }
  }
}

function lane(index, id, origin, heading, speed) {
  const spec = types.get(id)
  const dir = basis(heading)
  return {
    spec,
    origin,
    dir,
    speed,
    heading,
    flights: [0, 1].map((i) => ({
      spec,
      id: 'AL' + (201 + index * 16 + i * 3),
      dir,
      heading,
      speed,
      systems: { running: true },
      wake: new Wake(spec, index * 5 + i),
      pos: origin,
      cycle: null,
    })),
  }
}

export class Traffic {
  reset(f, now) {
    this.lanes = []
    this.targets = []
    this.own = new Wake(f.spec, 73)
    this.start = now
    this.prime = true
    const axes = basis(f.heading)
    const stream = (id, forward, right, alt, course, speed) => {
      const anchor = add(mul(axes.f, forward), mul(axes.r, right))
      anchor[1] = alt
      this.lanes.push(lane(this.lanes.length, id, anchor, f.heading + course * RAD, speed))
    }
    const high = f.pos[1] > 8200
    // Passing traffic at different levels. Keep one crossing in front at
    // cruise and a lower turboprop on a separate straight track.
    stream(
      'liner',
      high ? 480 : 18400,
      high ? -163 : -980,
      high ? 9290 : 9850,
      high ? 4 : 68,
      high ? 182 : 227,
    )
    stream('liner', high ? 3750 : 23800, high ? 2130 : 10970, 10540, -72, 218)
    stream('jet', 14300, -14250, 11160, 132, 201)
    stream('liner', -17500, 18200, 9680, -35, 219)
    stream('jet', 25000, 7200, 8900, -145, 189)
    stream('liner', -8600, -25400, 11600, 16, 228)
    stream('liner', 27600, -16400, 10170, -125, 222)
    stream('jet', 6500, 3600, 6810, -26, 175)
    stream('liner', -9300, 13600, 7380, 148, 205)
    if (high) stream('liner', -640, -470, 9380, 167, 202)
    if (!high) {
      stream('twin', 1770, -640, Math.max(1460, f.pos[1] + 315), 86, 108)
      stream('jet', 4500, 1950, Math.max(3500, f.pos[1] + 620), -96, 146)
    }
  }
  update(f, axes, now, settings, groundAt) {
    if (this.prime && settings.trails)
      this.own.seedPath(f.pos, axes, f.speed, now, condensation(f, settings.weather), 82)
    this.prime = false
    if (settings.trails) this.own.push(f.pos, axes, now, condensation(f, settings.weather))
    else this.own.samples.length = 0
    this.targets.length = 0
    for (const track of this.lanes) {
      const { dir, origin, speed } = track
      const observer = dot(sub(f.pos, origin), dir.f)
      for (let i = 0; i < track.flights.length; i++) {
        const a = track.flights[i]
        if (!settings.traffic) {
          a.cycle = null
          a.wake.samples.length = 0
          continue
        }
        const along = (now - this.start) * speed + i * spacing
        const cycle = Math.round((observer + 13200 - along) / period)
        const d = along + cycle * period
        a.pos = add(origin, mul(dir.f, d))
        if (origin[1] < 5100) {
          const ahead = groundAt(add(a.pos, mul(dir.f, 1700))) ?? 0
          const terrain = groundAt(a.pos) ?? 0
          a.pos[1] = Math.max(origin[1], terrain + 275, ahead + 340)
        }
        a.distance = Math.hypot(...sub(a.pos, f.pos))
        if (a.distance > 54000) {
          a.cycle = null
          continue
        }
        const rate = condensation(a, settings.weather)
        if (a.cycle !== cycle || !settings.trails) {
          a.wake.samples.length = 0
          if (settings.trails) a.wake.seedPath(a.pos, dir, speed, now, rate, lifetime)
          a.cycle = cycle
        }
        if (settings.trails) a.wake.push(a.pos, dir, now, rate)
        this.targets.push(a)
      }
    }
    return this.targets
  }
}
