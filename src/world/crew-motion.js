import { apronStart } from './apron.js'
import { clamp, mix } from '../engine/math.js'

const wrap = (d, n) => d - Math.floor(d / n) * n
const smooth = (x) => clamp(x) ** 2 * (3 - 2 * clamp(x))

// Service traffic uses a closed track parametrised by distance, including
// the bends. Trailer couplings keep a constant spacing when the tug brakes.
export class ServiceLoop {
  constructor(plan, active = false) {
    // Keep E5/S5 and its entire approach clear, even when the first
    // visible frame finds a tug halfway round the service road.
    this.a = plan.dock + 1.09 * plan.spacing
    this.b = -plan.width - plan.depth * 0.53
    this.radius = Math.min(22, plan.depth * 0.329)
    this.straight = 3.24 * plan.spacing - 2 * this.radius
    if (active) {
      // Dedicate the eastern service road to stand 8 while the two
      // adjacent bays are being towed or entered by moving aircraft.
      this.a = plan.dock + 3.21 * plan.spacing
      this.radius = 12
      this.straight = 1.19 * plan.spacing - 2 * this.radius
    }
    this.half = this.straight + Math.PI * this.radius
    this.length = 2 * this.half
  }
  at(distance) {
    let t = wrap(distance, this.length)
    const first = t < this.half
    if (!first) t -= this.half
    const sign = first ? 1 : -1
    const x = this.a + this.radius + (first ? 0 : this.straight)
    const r = this.radius
    if (t < this.straight) return { a: x + sign * t, b: this.b + sign * r, yaw: first ? 0 : Math.PI }
    const u = (t - this.straight) / r
    return {
      a: x + sign * (this.straight + r * Math.sin(u)),
      b: this.b + sign * r * Math.cos(u),
      yaw: (first ? 0 : Math.PI) - u,
    }
  }
  consist(distance) {
    const units = []
    for (const offset of [0, 3.45, 6.63, 9.81]) units.push(this.at(distance - offset))
    return units
  }
}

export function aircraftNearStand(strip, u, ground) {
  const { along: a, side: b } = strip.relative(u.aircraft[0], u.aircraft[2])
  // contactFrame.z is one tenth of the selected aircraft's length.
  const length = (u.contactFrame?.[2] ?? 1.1) * 10
  if (ground === undefined || u.aircraft[1] - ground > Math.max(8, length * 0.25)) return null
  const x = u.contactFrame?.[0] ?? 0,
    z = u.contactFrame?.[1] ?? 0
  const projection = -z * strip.dz - x * strip.dx
  return { a, b, inbound: projection < -0.55, radius: Math.max(8.8, length * 0.61 + 2.6), length }
}
export function guidance(code, plane, time) {
  const { along, side } = apronStart(code)
  const lateral = plane ? plane.a - along : 0,
    remaining = plane ? plane.b - side : Infinity
  const reach = plane?.inbound && Math.abs(lateral) < 20 && remaining < 67 && remaining > -17
  const incoming = !!reach
  const stopped = incoming && remaining <= 1
  const off = incoming && Math.abs(lateral) > 1.4
  const mode = !incoming ? 'idle' : stopped ? 'stop' : off ? (lateral > 0 ? 'left' : 'right') : 'ahead'
  const speed = 4.46 - 0.94 * smooth(1 - remaining / 9)
  const wave = 0.5 + 0.5 * Math.cos(time * speed)
  const left = off && lateral > 0,
    right = off && lateral <= 0
  const halt = incoming ? smooth((2.7 - remaining) / 1.7) : 0
  // The guide stands beyond the stop line, with the light sticks clear of
  // the spinner in the left part of the pilot's forward view.
  const clearance = Math.max(10.2, (plane?.length ?? 0) * 0.5 + 4.6)
  // The marshaller only steps back a few metres inside the stand.
  const b = side - clearance + clamp(remaining + 1.5, -3.8, 0)
  const a = along - 2.85
  const yaw = Math.PI * 0.5 - (incoming ? Math.atan2(plane.a - a, Math.max(2, plane.b - b)) : 0)
  return { a, b, yaw, mode, halt, left, right, wave, remaining, incoming }
}

export class GroundServices {
  constructor(plan, active) {
    this.loop = new ServiceLoop(plan, active)
    this.trains = [0.32, 0.79].map((fraction) => ({
      d: fraction * this.loop.length,
      speed: 3.6,
      waiting: false,
      /** @type {any[]} */
      units: [],
    }))
    this.walkTime = 0
    this.prev = null
  }
  step(time, plane) {
    const dt = clamp(time - (this.time ?? time), 0, 0.15)
    this.time = time
    const prior = this.prev
    if (plane) {
      const moving = prior && dt > 0 && Math.hypot(prior.a - plane.a, prior.b - plane.b) < 20 * dt
      this.prev = {
        ...plane,
        va: moving ? mix(prior.va, (plane.a - prior.a) / dt, 1 - Math.exp(-dt * 6)) : 0,
        vb: moving ? mix(prior.vb, (plane.b - prior.b) / dt, 1 - Math.exp(-dt * 6)) : 0,
      }
    } else this.prev = null
    const u = this.prev
    for (const t of this.trains) {
      const other = this.trains[0] === t ? this.trains[1] : this.trains[0]
      let room = wrap(other.d - t.d, this.loop.length) - 16
      if (u) {
        // A moving aircraft reserves a short corridor ahead of its current
        // position. Limit the tug's speed by available stopping distance.
        const f = this.loop.at(t.d)
        const near = Math.hypot(f.a - u.a, f.b - u.b) < u.radius + 54
        if (near) {
          const va = u.va,
            vb = u.vb
          const reach = va * va + vb * vb
          for (let d = 0; d <= 18; d += 0.75) {
            const p = this.loop.at(t.d + d)
            const k = clamp(((p.a - u.a) * va + (p.b - u.b) * vb) / (reach + 0.001), 0, 3.2)
            const closest = Math.hypot(p.a - u.a - va * k, p.b - u.b - vb * k)
            if (closest < u.radius + 2.6) {
              // If the cab has already crossed the centre of the conflict,
              // clear the crossing instead of leaving trailers on the line.
              const passed = (p.a - u.a) * Math.cos(f.yaw) + (p.b - u.b) * Math.sin(f.yaw) > 0
              if (d === 0 && passed) break
              room = Math.min(room, d - 1.5)
              break
            }
          }
        }
      }
      const limit = Math.min(4.6, Math.sqrt(4.1 * Math.max(0, room)))
      t.speed = clamp(limit, Math.max(0, t.speed - 3.9 * dt), t.speed + 1.37 * dt)
      t.d = wrap(t.d + Math.min(t.speed * dt, Math.max(0, room)), this.loop.length)
      t.waiting = limit < 0.1
      t.units = this.loop.consist(t.d)
    }
    const nearWalker =
      u &&
      Math.hypot(this.loop.a + this.loop.radius + this.loop.straight * 0.47 - u.a, this.loop.b - u.b) <
        u.radius + 16
    if (!nearWalker) this.walkTime += dt
    return this.trains
  }
}

export function peopleAt(plan, guide, time, walkTime, active) {
  const { stands, spacing } = plan,
    lead = stands[0],
    jet = stands[1]
  const a = lead.a - 0.31 * spacing,
    b = lead.b + 13.5
  const walk = wrap(walkTime, 22),
    along = walk < 11 ? walk : 22 - walk
  const turn = smooth((walk - 9.8) / 1.2) - smooth((walk - 20.8) / 1.2)
  const move = 1 - Math.sin(Math.PI * turn) ** 2
  return [
    { ...guide, role: 'guide', scale: 1, phase: time },
    { a, b, yaw: -0.33 * Math.PI, role: 'radio', scale: 0.968, phase: time + 0.67 },
    { a: jet.a + 4.63, b: jet.b - 4.19, yaw: -0.28, role: 'radio', scale: 1.035, phase: time + 3.8 },
    {
      a: stands[2].a - 0.41 * spacing + 1.26 * Math.min(10.4, along),
      b: active ? -plan.width - plan.depth + 3 : stands[2].b + 4.73,
      yaw: Math.PI * turn,
      role: 'walk',
      scale: 1.015,
      phase: walkTime,
      move,
    },
    {
      a: stands[3].a - 5.77,
      b: stands[3].b + 2.1,
      yaw: 1.15,
      role: 'inspect',
      scale: 0.987,
      phase: time + 4.4,
    },
  ]
}
