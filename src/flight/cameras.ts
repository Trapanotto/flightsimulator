// Chase, cockpit and orbit cameras plus the slow glide behind the start screen.
// Positions hang rigidly on the interpolated aircraft; only directions, distance
// and field of view are smoothed, so the aircraft never jitters on screen.
import type { AircraftSpec, CameraState, FlightState, Ground } from '../core/contracts.ts'
import {
  DEG,
  clamp,
  damp,
  lerp,
  quatFromEuler,
  quatMul,
  quatNormalize,
  rotate,
  smoothstep,
} from '../core/math.ts'
import type { Quat, Vec3 } from '../core/math.ts'

type CameraMode = 'chase' | 'cockpit' | 'orbit'
const MODES: readonly CameraMode[] = ['chase', 'cockpit', 'orbit']

/** Attitude looking along f (unit) with the given up hint. */
function lookRotation(out: Quat, f: Vec3, up: Vec3): Quat {
  const bx = -f[0]
  const by = -f[1]
  const bz = -f[2]
  let rx = up[1] * bz - up[2] * by
  let ry = up[2] * bx - up[0] * bz
  let rz = up[0] * by - up[1] * bx
  const l = Math.hypot(rx, ry, rz) || 1
  rx /= l
  ry /= l
  rz /= l
  const ux = by * rz - bz * ry
  const uy = bz * rx - bx * rz
  const uz = bx * ry - by * rx
  // Largest-component extraction keeps this stable for every attitude.
  const t = rx + uy + bz
  if (t > 0) {
    const s = Math.sqrt(t + 1) * 2
    out[0] = (uz - by) / s
    out[1] = (bx - rz) / s
    out[2] = (ry - ux) / s
    out[3] = s / 4
  } else if (rx > uy && rx > bz) {
    const s = Math.sqrt(1 + rx - uy - bz) * 2
    out[0] = s / 4
    out[1] = (ux + ry) / s
    out[2] = (bx + rz) / s
    out[3] = (uz - by) / s
  } else if (uy > bz) {
    const s = Math.sqrt(1 + uy - rx - bz) * 2
    out[0] = (ux + ry) / s
    out[1] = s / 4
    out[2] = (by + uz) / s
    out[3] = (bx - rz) / s
  } else {
    const s = Math.sqrt(1 + bz - rx - uy) * 2
    out[0] = (bx + rz) / s
    out[1] = (by + uz) / s
    out[2] = s / 4
    out[3] = (ry - ux) / s
  }
  return quatNormalize(out)
}
function approach(q: Quat, to: Quat, k: number) {
  const s = q[0] * to[0] + q[1] * to[1] + q[2] * to[2] + q[3] * to[3] < 0 ? -k : k
  for (let i = 0; i < 4; i++) q[i] = q[i] * (1 - k) + to[i] * s
  quatNormalize(q)
}

export class Cameras {
  mode: CameraMode = 'chase'
  /** Width / height of the view; 0 = take it from the window. */
  aspect = 0

  private fresh = true
  private time = 0
  private readonly last: Vec3 = [0, 0, 0]
  // Two cascaded low-passes form one critically damped filter.
  private readonly q1: Quat = [0, 0, 0, 1]
  private readonly q2: Quat = [0, 0, 0, 1]
  private pace = 0
  private lift = 0
  private yaw = 0
  private tilt = 0
  private idle = 0
  private orbitYaw = 0
  private orbitTilt = 0
  private shake = 0
  /** Slow offsets that let the aircraft swing out in turns and pull ahead when it accelerates. */
  private swayX = 0
  private swayY = 0
  private surge = 0
  private speed = 0
  /** Seconds since the crash. */
  private after = 0
  private menuY = NaN
  // Scratch.
  private readonly f: Vec3 = [0, 0, 0]
  private readonly u: Vec3 = [0, 0, 0]
  private readonly o: Vec3 = [0, 0, 0]
  private readonly t: Quat = [0, 0, 0, 1]
  private readonly l: Quat = [0, 0, 0, 1]

  next() {
    this.mode = MODES[(MODES.indexOf(this.mode) + 1) % MODES.length]
    this.snap()
  }

  /** Drops all smoothing, e.g. after a reset. Jumps of the aircraft do this by themselves. */
  snap() {
    this.fresh = true
  }

  private view() {
    return this.aspect || (globalThis.innerWidth || 16) / (globalThis.innerHeight || 9)
  }
  /** Landscape view angle turned into fovY; tall screens keep a useful width. */
  private fov(base: number) {
    return Math.min(84 * DEG, Math.max(base, 2 * Math.atan((Math.tan(base / 2) * 0.66) / this.view())))
  }

  update(
    dt: number,
    state: FlightState,
    spec: AircraftSpec,
    ground: Ground,
    look: [number, number],
    out: CameraState,
  ) {
    const h = Math.min(dt, 0.1)
    const { pos, rot, vel } = state
    const { last, f, u, o, t, l } = this
    this.time += h
    if (Math.hypot(pos[0] - last[0], pos[1] - last[1], pos[2] - last[2]) > 60 + state.airspeed * 0.5)
      this.fresh = true
    for (let i = 0; i < 3; i++) last[i] = pos[i]
    const fresh = this.fresh
    this.fresh = false
    if (fresh) {
      this.yaw = this.tilt = this.lift = this.shake = 0
      this.swayX = this.swayY = this.surge = 0
      this.speed = state.airspeed
      this.orbitYaw = state.heading + 0.6
      this.orbitTilt = -0.18
    }

    const pace = clamp(
      (state.airspeed - spec.cruise * 0.4) / (spec.maxSpeed - spec.cruise * 0.4),
      0,
      1.2,
    )
    this.pace = fresh ? pace : lerp(this.pace, pace, damp(1.2, h))
    const rough = state.crashed
      ? 0
      : state.stall * 0.9 +
        (state.onGround ? Math.min(state.airspeed / 60, 1) * 0.5 : 0) +
        smoothstep(1, 1.12, state.airspeed / spec.maxSpeed) * 0.7 +
        0.1 * Math.min(1, state.airspeed / 60) * (0.6 + 0.4 * Math.sin(this.time * 0.37))
    this.shake += (rough - this.shake) * damp(5, h)

    const dragged = look[0] !== 0 || look[1] !== 0
    if (this.mode === 'orbit') {
      this.orbitYaw += look[0] + (dragged ? 0 : 0.05 * h)
      this.orbitTilt = clamp(this.orbitTilt + look[1], -1.35, 0.5)
    } else {
      this.idle = dragged ? 0 : this.idle + h
      this.yaw = clamp(this.yaw + look[0], -2.7, 2.7)
      this.tilt = clamp(this.tilt + look[1], -1, 1)
      if (this.idle > 1.2) {
        const k = 1 - damp(2.5, h)
        this.yaw *= k
        this.tilt *= k
      }
    }
    look[0] = look[1] = 0

    if (this.mode === 'cockpit' && !state.crashed) {
      rotate(o, rot, spec.eye)
      for (let i = 0; i < 3; i++) out.pos[i] = pos[i] + o[i]
      quatFromEuler(l, this.yaw, this.tilt - 0.035, 0)
      quatMul(out.rot, rot, l)
      this.jolt(out.rot, 0.0045)
      out.fovY = this.fov(lerp(62, 68, this.pace) * DEG)
      out.near = 0.5
      return
    }

    // Far enough that the wings cover about a third of a wide and half of a tall screen.
    const aspect = this.view()
    const share = lerp(0.56, 0.36, smoothstep(0.5, 1.6, aspect))
    const wide = Math.tan(this.fov(56 * DEG) / 2) * aspect
    const base = Math.max(spec.chase, spec.span / 2 / (share * wide))
    this.after = state.crashed ? this.after + h : 0
    let side = 0
    let distance: number
    let height: number
    if (state.crashed) {
      // Step back, look down on the site and circle slowly.
      quatFromEuler(t, state.heading + this.yaw + this.after * 0.05, this.tilt - 0.38, 0)
      if (fresh) for (let i = 0; i < 4; i++) this.q2[i] = t[i]
      approach(this.q2, t, damp(3, h))
      for (let i = 0; i < 4; i++) this.q1[i] = out.rot[i] = this.q2[i]
      distance = base * lerp(1.5, 8, smoothstep(0, 1.8, this.after))
      height = 0
      out.fovY = this.fov(50 * DEG)
    } else if (this.mode === 'orbit') {
      quatFromEuler(out.rot, this.orbitYaw, this.orbitTilt, 0)
      distance = base * 1.25
      height = 0
      out.fovY = this.fov(48 * DEG)
    } else {
      // Look between nose and flight path; lean with the aircraft, fully when inverted.
      f[0] = 0
      f[1] = 0
      f[2] = -1
      rotate(f, rot, f)
      if (state.airspeed > 8) {
        const w = 0.45 * smoothstep(8, 25, state.airspeed)
        for (let i = 0; i < 3; i++) f[i] = lerp(f[i], vel[i] / state.airspeed, w)
        const n = Math.hypot(f[0], f[1], f[2])
        if (n > 0.2) for (let i = 0; i < 3; i++) f[i] /= n
        else rotate(f, rot, [0, 0, -1])
      }
      u[0] = 0
      u[1] = 1
      u[2] = 0
      rotate(u, rot, u)
      const level = 0.6 * smoothstep(-0.2, 0.6, u[1]) * (1 - smoothstep(0.6, 0.92, Math.abs(f[1])))
      for (let i = 0; i < 3; i++) u[i] *= 1 - level
      u[1] += level
      lookRotation(t, f, u)
      if (fresh) for (let i = 0; i < 4; i++) this.q1[i] = this.q2[i] = t[i]
      const k = damp(9, h)
      approach(this.q1, t, k)
      approach(this.q2, this.q1, k)
      quatFromEuler(l, this.yaw, this.tilt - 0.09, 0)
      quatMul(out.rot, this.q2, l)
      out.fovY = this.fov(lerp(50, 64, this.pace) * DEG)
      rotate(o, rot, state.omega)
      this.swayX += (clamp(o[1] * 0.5, -0.1, 0.1) - this.swayX) * damp(1.8, h)
      this.swayY += (clamp(state.omega[0] * 0.25, -0.05, 0.05) - this.swayY) * damp(2.2, h)
      if (h > 0) {
        const gain = state.crashed ? 0 : (state.airspeed - this.speed) / h
        this.surge += (clamp(gain * 0.012, -0.06, 0.1) - this.surge) * damp(1.5, h)
        this.speed = state.airspeed
      }
      distance = base * lerp(0.94, 1.14, this.pace) * (1 + this.surge)
      // Just below the middle of the screen.
      height = distance * (0.26 * Math.tan(out.fovY / 2) - this.swayY)
      side = distance * this.swayX
    }
    o[0] = side
    o[1] = height
    o[2] = distance
    rotate(o, out.rot, o)
    for (let i = 0; i < 3; i++) out.pos[i] = pos[i] + o[i]

    // Rise over terrain near the camera and halfway to the aircraft, tilting down to keep the subject.
    const at = ground.heightAt(out.pos[0], out.pos[2]) + 2.5 - out.pos[1]
    const mid = ground.heightAt(pos[0] + o[0] / 2, pos[2] + o[2] / 2) + 0.6 - (pos[1] + out.pos[1]) / 2
    const need = Math.max(0, at, mid * 2)
    this.lift =
      need > this.lift || fresh
        ? lerp(this.lift, need, fresh ? 1 : damp(12, h))
        : lerp(this.lift, need, damp(2, h))
    const lift = Math.max(this.lift, at)
    if (lift > 0.01) {
      out.pos[1] += lift
      const a = Math.atan2(lift, distance) * 0.8
      t[0] = Math.sin(-a / 2)
      t[1] = t[2] = 0
      t[3] = Math.cos(a / 2)
      quatMul(out.rot, out.rot, t)
    }
    this.jolt(out.rot, 0.0022)
    out.near = 2
  }

  /** Smooth pseudo-random rotation, never a position offset. */
  private jolt(q: Quat, size: number) {
    const s = this.shake * size
    if (s < 1e-5) return
    const { t } = this
    const a = this.time
    t[0] = s * (Math.sin(a * 23.1) + 0.6 * Math.sin(a * 37.7 + 1))
    t[1] = s * 0.6 * (Math.sin(a * 19.3 + 2) + 0.5 * Math.sin(a * 41.3))
    t[2] = s * 0.8 * Math.sin(a * 16.7 + 4)
    t[3] = 1
    quatMul(q, q, t)
    quatNormalize(q)
  }

  /** Slow glide around (x, z) for the start screen; heading in radians. */
  menu(
    dt: number,
    time: number,
    x: number,
    z: number,
    alt: number,
    heading: number,
    ground: Ground,
    out: CameraState,
  ) {
    const s = Math.sin(heading)
    const c = -Math.cos(heading)
    const side = Math.sin(time * 0.043) * 520
    const ahead = Math.sin(time * 0.029) * 380
    const px = x + s * ahead - c * side
    const pz = z + c * ahead + s * side
    const y = Math.max(alt + Math.sin(time * 0.037) * 45, ground.heightAt(px, pz) + 140)
    // A place change jumps, terrain that streams in is eased.
    const jump = Math.hypot(px - out.pos[0], pz - out.pos[2]) > 1500
    this.menuY =
      Number.isNaN(this.menuY) || jump ? y : lerp(this.menuY, y, damp(0.8, Math.min(dt, 0.1)))
    out.pos[0] = px
    out.pos[1] = this.menuY
    out.pos[2] = pz
    // Turning against the drift keeps the subject in frame.
    quatFromEuler(
      out.rot,
      heading - Math.sin(time * 0.043) * 0.09,
      -0.07 + Math.sin(time * 0.031) * 0.015,
      Math.cos(time * 0.043) * 0.02,
    )
    out.fovY = this.fov(52 * DEG)
    out.near = 2
    this.fresh = true
  }
}
