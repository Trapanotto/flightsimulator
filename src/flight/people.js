import { jumpPose } from './skydiver-pose.js'
import { add, orient, basis, mul, damp, clamp, mix } from '../engine/math.js'

// Interior dimensions are game geometry in local metres. Positive z is aft.
export const cabins = {
  liner: [30, 3, 1.85, 2.21, 0.83, 13.3],
  twin: [6, 1, 1.11, 1.9, 1.08, 4.95],
  jet: [5, 1, 1.07, 1.81, 1.19, 5.18],
  heli: [2, 1, 0.985, 1.59, 0.92, 2.24],
  sport: [2, 1, 0.72, 1.42, 0.84, 1.64],
  falcon: [2, 1, 0.72, 1.23, 1.03, 1.2],
  extra: [1, 1, 0.59, 1.16, 0.92, 0.59],
  bi: [1, 1, 0.627, 1.37, 0.87, 0.94],
  sail: [1, 1, 0.575, 1.17, 0.94, 1.69],
}
export function axes(keys) {
  const axis = (a, b) => Number(keys.has(a)) - Number(keys.has(b))
  return [axis('KeyW', 'KeyS'), axis('KeyD', 'KeyA'), keys.has('ShiftLeft') || keys.has('ShiftRight')]
}
export class Cabin {
  constructor(f) {
    this.kind = 'cabin'
    this.tbm = f.spec.id === 'falcon'
    const [rows, seats, width, height, pitch, front] = cabins[f.spec.id]
    const compact = width < 0.9
    this.rows = rows
    this.seats = seats
    this.width = width
    this.height = height
    this.pitch = pitch
    this.front = front
    this.compact = compact
    this.end = 0.72 + rows * pitch
    this.startYaw = Math.PI
    this.x = this.z = this.phase = 0
    this.eye = height * 0.756
    this.local = basis(this.startYaw)
    this.seatWidth = compact ? width * 0.9 : (width - 0.37) / seats
  }
  move(keys, yaw, dt) {
    const [forward, right, fast] = axes(keys)
    const d =
      (dt * (this.compact ? 0.68 : fast ? 2.78 : 1.45)) / Math.max(1, Math.hypot(forward, right))
    const dz = (-Math.cos(yaw) * forward + Math.sin(yaw) * right) * d
    const dx = (Math.sin(yaw) * forward + Math.cos(yaw) * right) * d
    const limit = this.compact ? 0.056 : 0.228
    const next = clamp(
      this.z + dz,
      this.tbm ? 0.48 : -0.32,
      this.tbm ? this.front + 1.246 : this.end - 0.25,
    )
    if (Math.abs(this.x) <= limit || next < 0.36 || next > this.end - 0.52) this.z = next
    const range =
      !this.compact && (this.z < 0.36 || this.z > this.end - 0.52) ? this.width - 0.22 : limit
    this.x = clamp(this.x + dx, -range, range)
    this.phase += Math.hypot(dx, dz) * 5.2
    this.eye = damp(
      this.eye,
      (this.tbm ? 1.133 : Math.min(this.height * 0.708, 1.68)) +
        (forward || right ? 0.017 * Math.sin(this.phase) : 0),
      9,
      dt,
    )
  }
  camera(f, dir, yaw, tilt, zoom, aspect) {
    const local = (this.local = basis(yaw, tilt))
    this.pos = [this.x, this.eye, this.z]
    return {
      r: orient(dir, local.r),
      u: orient(dir, local.u),
      f: orient(dir, local.f),
      pos: add(f.pos, orient(dir, [this.x, this.eye - this.height * 0.43, this.z - this.front])),
      tan: 0.655 * zoom,
      aspect,
    }
  }
}

// Descent, canopy inflation and ground movement use the same local world as the aircraft.
export class Jumper {
  constructor(f) {
    this.kind = 'jump'
    const orientation = f.attitude || basis(f.heading, f.pitch, f.roll)
    this.pos = add(f.pos, orient(orientation, [-Math.max(1.9, f.spec.length * 0.075), 0.28, 0]))
    /** @type {number[]} */
    this.velocity = add(
      mul(f.path?.f || basis(f.heading, f.gamma).f, f.speed),
      mul(orientation.r, -4.8),
    )
    this.velocity[1] = f.vs
    this.heading = f.heading
    this.ground = f.ground
    this.time = this.inflation = this.bank = 0
    this.deployed = this.landed = this.failed = false
    this.external = true
    this.brake = this.surge = 0
  }
  open() {
    if (!this.landed) this.deployed = true
  }
  get agl() {
    return Math.max(0, this.pos[1] - this.ground)
  }
  step(dt, keys, settings, ground) {
    this.ground = ground
    if (this.landed || this.failed) return
    this.time += dt
    const [forward, steer] = axes(keys)
    const control = steer || Number(keys.has('ArrowRight')) - Number(keys.has('ArrowLeft'))
    if (
      (settings.autoChute ?? settings.assist) &&
      this.agl < Math.max(290, Math.abs(this.velocity[1]) * 5)
    )
      this.open()
    // Lines extend first. Drag and steering build as the cells pressurise.
    if (this.deployed) this.inflation = clamp(this.inflation + dt * 0.44)
    const fraction = clamp((this.inflation - 0.24) / 0.76)
    const k = fraction * fraction * (3 - 2 * fraction)
    const previous = this.brake
    this.brake = damp(this.brake, k * Math.max(0, -forward), 3.6, dt)
    this.surge = Math.min(
      1,
      this.surge * Math.exp(-dt * 1.14) + Math.max(0, this.brake - previous) * 1.6,
    )
    this.bank = damp(this.bank, control * 0.49, 3.4, dt)
    this.heading += dt * this.bank * (1.9 - 0.51 * k)
    const speed = (1 - k) * (9 + 8 * forward) + k * (11 + 3 * Math.max(0, forward) - 5.8 * this.brake)
    const wind = settings.wind || 0
    this.velocity[0] = damp(
      this.velocity[0],
      Math.sin(this.heading) * speed + wind * (settings.live?.axis[0] ?? 1),
      0.59 + k * 1.46,
      dt,
    )
    this.velocity[2] = damp(
      this.velocity[2],
      -Math.cos(this.heading) * speed + (settings.live?.axis[1] ?? 0.17) * wind,
      0.59 + k * 1.46,
      dt,
    )
    const v = this.velocity[1]
    const terminal = 54 + forward * 8
    this.velocity[1] +=
      dt *
      ((1 - k) * (-9.81 - (9.81 * v * Math.abs(v)) / terminal ** 2) +
        k *
          clamp((-4.45 - forward * 0.94 + this.surge * 2.8 - 4.7 * this.bank ** 2 - v) * 3.56, -16, 40))
    this.pos = add(this.pos, mul(this.velocity, dt))
    if (this.pos[1] <= ground + 0.96) {
      this.impact = Math.abs(this.velocity[1])
      this.failed = this.impact > 9 || this.inflation < 0.72
      this.landed = !this.failed
      this.pos[1] = ground + 0.96
      this.velocity = [0, 0, 0]
    }
  }
  camera(world, keys, yaw, tilt, zoom, aspect, dt, obstacles) {
    if (this.landed) {
      const [forward, right, fast] = axes(keys)
      const look = basis(this.heading + yaw)
      const stride = (dt * (fast ? 4 : 1.79)) / Math.max(1, Math.hypot(forward, right))
      const target = add(this.pos, add(mul(look.f, forward * stride), mul(look.r, right * stride)))
      const h = world.elevation(target)?.h
      if (
        h != null &&
        Math.abs(h - this.ground) < 1.8 &&
        (!obstacles || obstacles.walking(this.pos, target))
      ) {
        this.pos = target
        this.ground = h
        this.pos[1] = h + 0.96
      }
      return {
        ...basis(this.heading + yaw, tilt),
        aspect,
        tan: 0.56 * zoom,
        pos: add(this.pos, [0, 0.7, 0]),
      }
    }
    // Pull back as the lines extend, before the inflated wing fills the frame.
    const t = clamp(this.inflation / 0.46)
    const opening = t * t * (3 - 2 * t)
    const banked = basis(this.heading, 0, this.bank)
    if (!this.external) {
      const head = jumpPose(this).helmet
      const eye = orient(banked, add(head.pos, mul(head.f, 0.102)))
      const view = basis(
        this.heading + yaw,
        clamp(tilt - mix(0.55, 0.13, opening), -1.51, 1.51),
        this.bank * 0.52,
      )
      return { ...view, pos: add(this.pos, eye), aspect, tan: 0.66 * zoom }
    }
    const b = basis(
      this.heading + yaw + (0.27 - this.bank * 0.28) * (1 - opening),
      clamp(tilt - mix(0.68, 0.14, opening), -1.5, 1.5),
      this.bank * 0.11,
    )
    const stretch = Math.sin(Math.PI * clamp((this.inflation - 0.2) / 0.51))
    const focus = add(this.pos, mul(banked.u, mix(0.12, 2.44, opening) + 0.72 * stretch))
    const distance = ((mix(3.22, 9.36, opening) + 1.22 * stretch) * zoom) / Math.min(1, aspect / 1.07)
    const pos = add(focus, mul(b.f, -distance))
    pos[1] = Math.max((world.elevation(pos)?.h ?? this.ground) + 0.58, pos[1])
    return { ...b, pos, aspect, tan: 0.49 }
  }
}
