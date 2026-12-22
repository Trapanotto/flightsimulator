import { add, angle, basis, clamp, damp, mix, orient } from '../engine/math.js'
import { Cabin, axes } from './people.js'
import { Walk } from './walk.js'
import { skySeat } from '../aircraft/c172-cabin.js'

const ease = (t) => clamp(t) ** 2 * (3 - 2 * clamp(t))
// Camera positions are all relative to the aircraft, in metres. The seated
// endpoint is the same as the normal TBM cockpit eye.
const seat = [0, 0.982, -0.89, 0, -0.153, 0.596]
const aisle = [0, 0.612, 0.97, 0, -0.109, 0.652]
const threshold = [-0.61, 0.475, 1.096, Math.PI / 2, -0.15, 0.663]
const step = [-1.329, 0.325, 1.096, Math.PI / 2, -0.338, 0.641]
const bottom = [-2.343, 0.034, 1.114, Math.PI / 2, -0.253, 0.608]
const outside = [-3.53, 0.034, 2.495, 1.189, -0.011, 0.54]
export function boardingCamera(f, dir, frame, aspect) {
  const [x, y, z, yaw, pitch, tan] = frame,
    b = basis(yaw, pitch)
  return {
    pos: add(f.pos, orient(dir, [x, y, z])),
    f: orient(dir, b.f),
    u: orient(dir, b.u),
    r: orient(dir, b.r),
    tan,
    aspect,
  }
}
function blend(a, b, t) {
  const u = ease(t)
  return a.map((v, i) => (i === 3 ? v + angle(b[i] - v) * u : mix(v, b[i], u)))
}
export function moveHatch(f, dt) {
  const amount = clamp((f.hatch || 0) + (f.openHatch ? 1 : -1) * dt * 1.14)
  f.hatch = amount
  return ease(amount)
}
export function toggleHatch(f) {
  f.openHatch = !f.openHatch
  if (f.spec?.id === 'sport') return f.openHatch ? 'Pilotentür öffnet' : 'Pilotentür schliesst'
  return f.openHatch ? 'Tür öffnet · Treppe fährt aus' : 'Treppe fährt ein · Tür schliesst'
}

const skyPilot = [...skySeat, 0, -0.175, 0.596]
const skyAisle = [0, 0.884, -0.691, 0, -0.205, 0.655]
class SkyhawkCabin extends Cabin {
  constructor(f) {
    super(f)
    this.z = skyAisle[2] + this.front
    this.startYaw = skyAisle[3]
    this.startTilt = skyAisle[4]
    this.eye = skyAisle[1] + this.height * 0.43
  }
  move(keys, yaw, dt) {
    const [a, b] = axes(keys)
    const k = (0.66 * dt) / Math.max(1, Math.hypot(a, b)),
      x = this.x,
      z = this.z
    const next = clamp(
      z + k * (b * Math.sin(yaw) - a * Math.cos(yaw)),
      this.front - 1.647,
      this.front - 0.462,
    )
    const limit = 0.085 + 0.101 * ease((next - this.front + 1.11) / 0.28)
    this.z = next
    this.x = clamp(x + k * (a * Math.sin(yaw) + b * Math.cos(yaw)), -limit, limit)
    this.phase += Math.hypot(x - this.x, z - this.z) * 7
    this.eye = damp(
      this.eye,
      skyAisle[1] + 0.43 * this.height + (a || b ? 0.009 * Math.sin(this.phase) : 0),
      11,
      dt,
    )
  }
}

function skyhawkPath(f, start, walk, cabin, to, segment) {
  const h = 1.66 - f.spec.clearance + f.systems.compression
  const outside = [-3.534, h, -1.505, 1.543, -0.056, 0.54]
  const step = [-1.45, h, -1.424, 1.416, -0.284, 0.66]
  const sill = [-0.714, 0.598, -1.49, 1.344, -0.312, 0.688]
  const lean = [-0.129, 0.842, -1.534, 0.028, -0.267, 0.654]
  const middle = [0, 0.899, -1.209, 0, -0.274, 0.664]
  if (walk) {
    // Approach from ahead of the wing strut and behind the opening leaf.
    let here = start
    const route = (x, z) => {
      const d = Math.hypot(here[0] - x, here[2] - z)
      if (d > 0.09) {
        const next = [x, h, z, Math.atan2(-x, z + 1.51), -0.07, 0.566]
        segment(next, Math.max(0.38, d / 3.36), true)
        here = next
      }
    }
    if (start[0] > 0) {
      const nose = start[2] < 0.4
      route(Math.max(start[0], 3.49), start[2])
      route(3.49, nose ? -4.85 : 4.918)
      route(-3.49, nose ? -4.85 : 4.918)
    } else if (start[2] > -1.18 || start[2] < -2.435) {
      route(Math.min(start[0], -3.51), start[2])
    }
    if (here !== start) route(-3.49, -1.462)
    segment(
      step,
      Math.max(f.hatch > 0.99 ? 0.78 : 1.02, Math.hypot(here[0] - step[0], here[2] - step[2]) / 3.15),
      true,
    )
    segment(sill, 0.64, true)
    segment(lean, 0.657, true)
  }
  if (to === 'walk') {
    if (cabin) segment(middle, 0.57)
    segment([-0.191, 0.824, -1.491, -1.339, -0.286, 0.654], 0.617, true)
    segment([-0.347, 0.733, -1.474, -1.485, -0.506, 0.672], 0.451, true)
    segment([-0.779, 0.571, -1.476, -1.602, -0.589, 0.677], 0.536, true)
    segment([-1.523, h, -1.417, -1.836, -0.287, 0.653], 0.533, true)
    segment(outside, 1.18, true)
  } else if (to === 'cabin') {
    if (!walk) segment(lean, 0.446)
    segment(middle, 0.494)
    segment(skyAisle, 0.616)
  } else {
    if (cabin) {
      segment(middle, 0.608)
      segment(lean, 0.49)
    }
    // Wait for the leaf to settle as the head aligns above the pilot yoke.
    segment(skyPilot, walk ? 0.956 : 0.53)
  }
  if (to === 'cabin') return new SkyhawkCabin(f)
  if (to === 'walk')
    return Object.assign(new Walk(f.spec), {
      x: outside[0],
      z: outside[2],
      startYaw: outside[3],
      startTilt: outside[4],
    })
  return null
}
export class Boarding {
  constructor(f, source, to, yaw, tilt, zoom, initial = null) {
    this.to = to
    this.time = 0
    this.frames = []
    const walk = source?.kind === 'walk'
    const cabin = source?.kind === 'cabin'
    const skyhawk = f.spec.id === 'sport'
    const start =
      initial ??
      (walk
        ? [
            source.x,
            source.height - f.spec.clearance + f.systems.compression,
            source.z,
            yaw,
            tilt,
            0.54 * zoom,
          ]
        : cabin
          ? [
              source.x,
              source.eye - source.height * 0.43,
              source.z - source.front,
              yaw,
              tilt,
              0.655 * zoom,
            ]
          : skyhawk
            ? skyPilot
            : seat)
    this.current = start
    const segment = (to, duration, open = false) => this.frames.push({ to, duration, open })
    if (skyhawk) {
      this.target = skyhawkPath(f, start, walk, cabin, to, segment)
      return
    }
    if (to === 'walk') {
      if (!cabin) segment([0, 0.68, 0.01, -2.954, 0.052, 0.655], 0.64)
      segment([0, 0.595, 1.064, -1.57, -0.116, 0.654], 0.59, true)
      segment([-0.13, 0.558, 1.09, -1.57, -0.351, 0.663], 0.48, true)
      segment([-0.86, 0.444, 1.09, -1.57, -0.461, 0.663], 0.49, true)
      segment([-1.94, 0.048, 1.1, -1.57, -0.344, 0.613], 0.56, true)
      segment(outside, 0.84, true)
    } else {
      if (walk) {
        // Walk around the swept wing if the pilot has walked forward.
        const route = (x, z) => {
          const prev = this.frames.at(-1)?.to ?? start
          const dist = Math.hypot(x - prev[0], z - prev[2])
          if (dist > 0.06)
            segment(
              [x, 0.034, z, Math.atan2(-x, z - 1.09), -0.064, 0.567],
              Math.min(1.5, dist / 3),
              true,
            )
        }
        if (start[0] > 0) {
          if (start[2] < 3.1) route(Math.max(7.2, start[0]), start[2])
          route(7.2, 6.82)
          route(-3.83, 6.82)
        } else if (start[2] < 0.71) {
          route(Math.min(-7.16, start[0]), start[2])
          route(-7.16, 2.35)
        } else if (start[2] > 3.19) route(-3.85, Math.max(3.42, start[2]))
        segment(
          bottom,
          Math.max(
            f.hatch > 0.99 ? 0.54 : 0.96,
            Math.min(1.48, Math.hypot(start[0] + 2.34, start[2] - 1.1) / 3),
          ),
          true,
        )
        segment(step, 0.61, true)
        segment(threshold, 0.45, true)
        segment(aisle, 0.53, true)
      }
      if (to === 'seat') {
        segment([0, 0.617, 0.008, 0, -0.142, 0.63], 0.499)
        segment(seat, 0.628)
      } else if (!walk) {
        segment([0, 0.646, 0.018, Math.PI * 0.35, -0.111, 0.65], 0.57)
        segment(aisle, 0.559)
      }
    }
    this.target = to === 'seat' ? null : to === 'walk' ? new Walk(f.spec) : new Cabin(f)
    if (to === 'walk')
      Object.assign(this.target, {
        x: outside[0],
        z: outside[2],
        startYaw: outside[3],
        startTilt: outside[4],
      })
    if (to === 'cabin') {
      const target = /** @type {Cabin} */ (this.target)
      Object.assign(target, {
        z: aisle[2] + target.front,
        startYaw: 0,
        startTilt: aisle[4],
        eye: aisle[1] + target.height * 0.43,
      })
    }
  }
  step(f, dt) {
    const segment = this.frames[0]
    f.openHatch = segment.open
    moveHatch(f, dt)
    this.time += dt
    const p = clamp(this.time / segment.duration)
    const frame = blend(this.current, segment.to, p)
    if (p >= 1) {
      this.time -= segment.duration
      this.current = segment.to
      this.frames.shift()
    }
    if (!this.frames.length) {
      this.done = true
      f.openHatch = this.to === 'walk'
      if (this.to === 'seat') f.hatch = 0
    }
    return frame
  }
}
