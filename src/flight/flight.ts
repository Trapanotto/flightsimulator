// Flight dynamics: real aerodynamic forces on a rigid body, steered by a
// fly-by-wire law that turns stick input into body rates. No DOM, no GL.
import type {
  AircraftSpec,
  ControlInput,
  FlightEvent,
  FlightState,
  Ground,
  Runway,
} from '../core/contracts.ts'
import {
  DEG,
  clamp,
  eulerFromQuat,
  lerp,
  quatFromEuler,
  quatNormalize,
  smoothstep,
} from '../core/math.ts'
import type { Quat, Vec3 } from '../core/math.ts'
import { BOUNDS } from '../core/geo.ts'
import { runways } from '../core/places.ts'

export const G = 9.80665
const RHO0 = 1.225
const H = 1 / 120
/** Longest frame that is simulated in full; anything beyond slows time down. */
const MAX_FRAME = 0.25

/** Air density relative to sea level. */
export const density = (alt: number) => Math.max(0.05, 1 - 2.25577e-5 * alt) ** 4.2559

/** Quantities derived from a spec once. */
interface Derived {
  /** Zero-lift angle of attack, placing the nose about 1.5 degrees up in cruise. */
  zeroLift: number
  /** Stall speed at sea level, clean. */
  stallSpeed: number
  /** Exponent of the thrust curve so that level top speed equals spec.maxSpeed. */
  thrustExp: number
  thrustZero: number
}
function derive(spec: AircraftSpec): Derived {
  const w = spec.mass * G
  const q = (v: number) => 0.5 * RHO0 * v * v * spec.wingArea
  const clCruise = w / q(spec.cruise)
  const thrustZero = Math.max(spec.thrustZeroSpeed, spec.maxSpeed * 1.12)
  const cl = w / q(spec.maxSpeed)
  const need = (q(spec.maxSpeed) * (spec.cd0 + spec.induced * cl * cl)) / spec.thrust
  const thrustExp =
    need < 0.98 ? clamp(Math.log(1 - need) / Math.log(spec.maxSpeed / thrustZero), 0.35, 8) : 8
  return {
    zeroLift: 1.5 * DEG - clCruise / spec.clAlpha,
    stallSpeed: Math.sqrt((2 * w) / (RHO0 * spec.wingArea * spec.clMax)),
    thrustExp,
    thrustZero,
  }
}
/** Full-throttle thrust in newtons. */
const thrustAt = (spec: AircraftSpec, d: Derived, v: number, rho: number) =>
  spec.thrust *
  (spec.propeller ? 1.13 * rho - 0.13 : rho ** 0.8) *
  (1 - (clamp(v, 0, d.thrustZero) / d.thrustZero) ** d.thrustExp)

/** Softens partial stick on aircraft quicker than `calm` rad/s; full travel keeps the full rate. */
const tame = (stick: number, rate: number, calm: number) =>
  stick * lerp(stick * stick, 1, Math.min(1, calm / rate))

type ResetOptions =
  { x: number; z: number; alt: number; heading: number; speed: number } | { runway: Runway }

export class Flight {
  /** Interpolated state for rendering, cameras and instruments. */
  readonly state: FlightState
  onEvent: ((e: FlightEvent) => void) | null = null
  readonly spec: AircraftSpec
  readonly derived: Derived
  private readonly ground: Ground

  private acc = 0
  private readonly p: Vec3 = [0, 0, 0]
  private readonly p0: Vec3 = [0, 0, 0]
  private readonly v: Vec3 = [0, 0, 0]
  private readonly q: Quat = [0, 0, 0, 1]
  private readonly q0: Quat = [0, 0, 0, 1]
  /** Body rates x, y, z. */
  private wx = 0
  private wy = 0
  private wz = 0
  /** Total acceleration of the previous substep, for the path rate. */
  private ax = 0
  private ay = 0
  private az = 0
  private holdPitch = 0
  private holdBank = 0
  private time = 0
  // Ground plane below the aircraft.
  private gh = 0
  private gx = 0
  private gz = 0
  private level = -1
  private airTime = 0
  private rolled = false
  private afloat = false
  private tick = 0
  /** The path meets the ground within seconds; helps unless the stick is fully deflected. */
  private low = false
  private readonly nose: number
  private readonly tail: number
  private readonly tip: number

  constructor(spec: AircraftSpec, ground: Ground) {
    this.spec = spec
    this.ground = ground
    this.derived = derive(spec)
    this.nose = -spec.length * 0.48
    this.tail = spec.length * 0.48
    this.tip = spec.span / 2
    this.state = {
      pos: [0, 0, 0],
      vel: [0, 0, 0],
      rot: [0, 0, 0, 1],
      omega: [0, 0, 0],
      airspeed: 0,
      verticalSpeed: 0,
      heading: 0,
      pitch: 0,
      bank: 0,
      agl: 0,
      gForce: 1,
      aoa: 0,
      stall: 0,
      onGround: false,
      crashed: false,
      throttle: 0,
      gear: 1,
      flaps: 0,
      surfaces: { aileron: 0, elevator: 0, rudder: 0 },
    }
  }

  /** Throttle for level unaccelerated flight, clean. */
  trimThrottle(speed: number, alt: number) {
    const { spec } = this
    const rho = density(alt)
    const qS = 0.5 * RHO0 * rho * speed * speed * spec.wingArea
    const cl = (spec.mass * G) / qS
    const drag = qS * (spec.cd0 + spec.induced * cl * cl)
    return clamp(drag / Math.max(1, thrustAt(spec, this.derived, speed, rho)), 0, 1)
  }

  /**
   * Places the aircraft in trimmed flight or at a runway threshold.
   * state.throttle then holds the matching lever position for Input.reset().
   */
  reset(o: ResetOptions) {
    const { spec, state, p, v } = this
    let heading: number
    let pitch: number
    let bank = 0
    let speed = 0
    const runway = 'runway' in o
    state.onGround = false
    this.level = -1
    if (runway) {
      heading = o.runway.heading
      const inset = spec.length * 0.5 + 8
      p[0] = o.runway.start[0] + Math.sin(heading) * inset
      p[2] = o.runway.start[1] - Math.cos(heading) * inset
      this.sample()
      p[1] = this.gh + spec.gearHeight
      pitch = Math.atan(this.gx * Math.sin(heading) - this.gz * Math.cos(heading))
      bank = -Math.atan(this.gx * Math.cos(heading) + this.gz * Math.sin(heading))
      state.throttle = 0
    } else {
      heading = o.heading
      p[0] = o.x
      p[2] = o.z
      this.sample()
      p[1] = this.level < 0 ? o.alt : Math.max(o.alt, this.gh + 150)
      const rho = density(p[1])
      speed = Math.max(o.speed, (this.derived.stallSpeed * 1.25) / Math.sqrt(rho))
      const cl = (spec.mass * G) / (0.5 * RHO0 * rho * speed * speed * spec.wingArea)
      pitch = this.derived.zeroLift + cl / spec.clAlpha
      state.throttle = this.trimThrottle(speed, p[1])
    }
    v[0] = Math.sin(heading) * speed
    v[1] = 0
    v[2] = -Math.cos(heading) * speed
    quatFromEuler(this.q, heading, pitch, bank)
    this.wx = this.wy = this.wz = this.ax = this.ay = this.az = 0
    this.holdPitch = pitch
    this.holdBank = 0
    this.acc = this.time = 0
    this.airTime = 0
    this.rolled = this.afloat = this.low = false
    state.gear = runway || !spec.retractable ? 1 : 0
    state.flaps = 0
    state.crashed = false
    state.onGround = runway
    state.gForce = 1
    state.aoa = pitch
    state.stall = 0
    state.surfaces.aileron = state.surfaces.elevator = state.surfaces.rudder = 0
    this.store()
    this.publish(1)
  }

  step(dt: number, input: ControlInput) {
    if (!(dt > 0)) return
    if (!this.state.crashed) {
      this.acc += Math.min(dt, MAX_FRAME)
      while (this.acc >= H) {
        this.acc -= H
        this.store()
        this.substep(input)
        if (this.state.crashed) {
          this.store()
          break
        }
      }
    }
    this.publish(this.state.crashed ? 1 : this.acc / H)
  }

  private store() {
    for (let i = 0; i < 3; i++) this.p0[i] = this.p[i]
    for (let i = 0; i < 4; i++) this.q0[i] = this.q[i]
  }

  private publish(t: number) {
    const { state: s, p, p0, q, q0, v } = this
    for (let i = 0; i < 3; i++) {
      s.pos[i] = lerp(p0[i], p[i], t)
      s.vel[i] = v[i]
    }
    const sign = q[0] * q0[0] + q[1] * q0[1] + q[2] * q0[2] + q[3] * q0[3] < 0 ? -1 : 1
    for (let i = 0; i < 4; i++) s.rot[i] = lerp(q0[i] * sign, q[i], t)
    quatNormalize(s.rot)
    s.omega[0] = this.wx
    s.omega[1] = this.wy
    s.omega[2] = this.wz
    s.airspeed = Math.hypot(v[0], v[1], v[2])
    s.verticalSpeed = v[1]
    const e = eulerFromQuat(s.rot)
    s.heading = e[0]
    s.pitch = e[1]
    s.bank = e[2]
    s.agl = Math.max(0, s.pos[1] - this.gh - this.spec.gearHeight)
  }

  /** Ground plane under the aircraft; absorbs jumps when finer terrain arrives. */
  private sample() {
    const { ground, p } = this
    const level = ground.levelAt(p[0], p[2])
    const h = ground.heightAt(p[0], p[2])
    if (level !== this.level) {
      const clearance = p[1] - this.gh
      if (this.level >= 0 || this.state.onGround) {
        if (this.state.onGround || p[1] - h < Math.min(clearance, 60))
          p[1] = h + Math.min(clearance, 120)
      } else if (level >= 0 && p[1] < h + 150) p[1] = h + 150
      this.level = level
    }
    this.gh = h
    if (p[1] - h < 60) {
      const e = 4
      this.gx = (ground.heightAt(p[0] + e, p[2]) - ground.heightAt(p[0] - e, p[2])) / (2 * e)
      this.gz = (ground.heightAt(p[0], p[2] + e) - ground.heightAt(p[0], p[2] - e)) / (2 * e)
    } else this.gx = this.gz = 0
  }

  private terrainAhead() {
    const { p, v, ground } = this
    for (let t = 2; t <= 6; t += 2)
      if (ground.heightAt(p[0] + v[0] * t, p[2] + v[2] * t) + 12 > p[1] + v[1] * t)
        return this.level >= 0
    return false
  }

  private emit(e: FlightEvent) {
    this.onEvent?.(e)
  }

  private crash(water: boolean) {
    this.state.crashed = true
    this.v[0] = this.v[1] = this.v[2] = 0
    this.wx = this.wy = this.wz = 0
    this.p[1] = Math.max(this.p[1], this.gh + 0.4)
    this.emit({ type: 'crash', water })
  }

  private substep(input: ControlInput) {
    const { spec, state: s, derived: d, p, v, q } = this
    const m = spec.mass
    this.time += H
    const inPitch = clamp(input.pitch || 0, -1, 1)
    const inRoll = clamp(input.roll || 0, -1, 1)
    const inYaw = clamp(input.yaw || 0, -1, 1)
    const lever = clamp(input.throttle || 0, 0, 1)
    s.throttle += (lever - s.throttle) * H * (spec.propeller ? 3 : 1.1)
    const gearTarget = !spec.retractable || input.gear || s.onGround ? 1 : 0
    s.gear += clamp(gearTarget - s.gear, -H / 3, H / 3)
    s.flaps += clamp(clamp(input.flaps || 0, 0, 1) - s.flaps, -H / 3, H / 3)

    // Body axes in world space: r right, u up, b back.
    const [x, y, z, w] = q
    const rx = 1 - 2 * (y * y + z * z)
    const ry = 2 * (x * y + w * z)
    const rz = 2 * (x * z - w * y)
    const ux = 2 * (x * y - w * z)
    const uy = 1 - 2 * (x * x + z * z)
    const uz = 2 * (y * z + w * x)
    const bx = 2 * (x * z + w * y)
    const by = 2 * (y * z - w * x)
    const bz = 1 - 2 * (x * x + y * y)

    const V = Math.hypot(v[0], v[1], v[2])
    const rho = density(p[1])
    const qS = 0.5 * RHO0 * rho * V * V * spec.wingArea
    const agl = p[1] - this.gh

    // Aerodynamics.
    let alpha = 0
    let beta = 0
    let load = 0 // lift in units of clMax
    let stall = 0
    const clMax = spec.clMax + 0.4 * s.flaps
    const clAlpha = spec.clAlpha
    const zeroLift = d.zeroLift - (0.35 * s.flaps) / clAlpha
    // Perpendicular (lift, side) acceleration and drag deceleration.
    let nx = 0
    let ny = 0
    let nz = 0
    let drag = 0
    if (V > 0.5) {
      const vr = v[0] * rx + v[1] * ry + v[2] * rz
      const vu = v[0] * ux + v[1] * uy + v[2] * uz
      const vb = v[0] * bx + v[1] * by + v[2] * bz
      alpha = Math.atan2(-vu, -vb)
      beta = Math.asin(clamp(vr / V, -1, 1))
      load = (clAlpha * (alpha - zeroLift)) / clMax
      const weak = load < 0 ? 1.35 : 1 // less lift is available upside down
      load *= weak
      const mag = Math.abs(load)
      stall = smoothstep(1.12, 1.9, mag)
      const attached = ((clMax / weak) * load) / (1 + Math.min(mag, 3) ** 8) ** 0.125
      let cl = lerp(attached, 1.05 * Math.sin(2 * alpha), stall)
      const height = Math.max(0, agl) / spec.span
      const ge = height < 2 ? (16 * height) ** 2 / (1 + (16 * height) ** 2) : 1
      cl *= 1 + 0.12 * (1 - ge)
      const sa = Math.sin(alpha)
      const sb = Math.sin(beta)
      const over = Math.max(0, V / spec.maxSpeed - 1)
      let cd =
        spec.cd0 *
          (1 +
            1.2 * s.flaps +
            (spec.retractable ? 0.8 * s.gear : 0) +
            14 * sb * sb +
            25 * over * over) +
        spec.induced * cl * cl * ge
      cd += stall * 1.3 * sa * sa
      drag = (qS * cd) / m
      // Lift acts along right x velocity, side force along velocity x lift.
      let lx = ry * v[2] - rz * v[1]
      let ly = rz * v[0] - rx * v[2]
      let lz = rx * v[1] - ry * v[0]
      const ll = Math.hypot(lx, ly, lz) || 1
      lx /= ll
      ly /= ll
      lz /= ll
      const L = (qS * cl) / m
      const Y = (-qS * 0.7 * sb) / m / V
      nx = lx * L + (v[1] * lz - v[2] * ly) * Y
      ny = ly * L + (v[2] * lx - v[0] * lz) * Y
      nz = lz * L + (v[0] * ly - v[1] * lx) * Y
    }
    const T = (s.throttle * thrustAt(spec, d, V, rho)) / m
    // Everything along the path or constant: thrust, gravity, drag.
    const k = V > 0.5 ? Math.min(drag / V, 1 / H) : 0
    let fx = -bx * T - v[0] * k
    let fy = -by * T - v[1] * k
    let fz = -bz * T - v[2] * k
    // Specific force along body up, felt as g.
    let felt = (nx + fx) * ux + (ny + fy) * uy + (nz + fz) * uz
    fy -= G

    // Rates that keep the angle of attack and sideslip constant along the path.
    const iv = 1 / Math.max(V * V, 150)
    const px = (v[1] * this.az - v[2] * this.ay) * iv
    const py = (v[2] * this.ax - v[0] * this.az) * iv
    const pz = (v[0] * this.ay - v[1] * this.ax) * iv
    const pathX = clamp(px * rx + py * ry + pz * rz, -3, 3)
    const pathY = clamp(px * ux + py * uy + pz * uz, -3, 3)

    // Attitude.
    const nose = clamp(-by, -1, 1)
    const theta = Math.asin(nose)
    const cosTheta = Math.hypot(ry, uy)
    const bank = Math.atan2(-ry, uy)
    const vRatio = V / spec.cruise
    const rate = clamp(vRatio * 1.35, 0.15, 1)
    const authority = clamp(vRatio * vRatio * rho * 2.6, 0.05, 1.2)
    const vStall = d.stallSpeed / Math.sqrt(rho)
    let cx: number
    let cy: number
    let cz: number
    const pullActive = Math.abs(inPitch) > 0.02
    if (s.onGround) {
      // Rotation is limited to protect the tail; hands off, full power lifts off by itself.
      const auto = !pullActive && lever > 0.6 && V > vStall * 1.18 && !this.afloat
      const limit = (12 * DEG - theta) * 3
      if (auto) this.holdPitch = 7 * DEG
      else this.holdPitch = theta
      cx = auto
        ? clamp((7 * DEG - theta) * 3, -0.1, 0.3)
        : pullActive
          ? inPitch * spec.pitchRate * rate
          : theta > 1.5 * DEG
            ? -0.08
            : 0
      cx = Math.min(cx, limit)
      const steer = clamp(inYaw + inRoll, -1, 1)
      const turn = Math.min(V / (spec.length * 0.9), 0.6, 3.5 / Math.max(V, 1))
      cy = -steer * turn - beta * smoothstep(3, 12, V)
      cz = 0
      this.holdBank = 0
    } else {
      const upright = smoothstep(0.15, 0.45, uy)
      // Pitch rate that keeps the nose where it is while turning.
      const keep = clamp((this.wy * ry) / Math.max(uy, 0.3), -1, 1) * upright
      // Partial deflection stays inside a gentle envelope, full deflection leaves it.
      const pull = Math.abs(inPitch)
      const free = smoothstep(0.8, 0.95, pull)
      if (this.tick++ % 12 === 0) this.low = lever > 0.25 && V > vStall * 1.5 && this.terrainAhead()
      if (pullActive) {
        cx = tame(inPitch, spec.pitchRate, 1.1) * spec.pitchRate * rate
        if (uy > 0.3) {
          if (inPitch > 0) cx = Math.min(cx, Math.max(0, 40 * DEG - theta) * 2 + free * 9)
          else {
            const floor = this.low ? 3 * DEG : -Math.min(35 * DEG, 55 / V)
            cx = Math.max(
              cx,
              clamp((floor - theta) * 2, -9, this.low ? 0.4 * spec.pitchRate : 0) - free * 9,
            )
          }
        }
        cx += keep
        this.holdPitch = theta + ((this.wx * uy - this.wy * ry) / Math.max(cosTheta, 0.3)) * 0.12
      } else {
        if (this.holdPitch > 25 * DEG) this.holdPitch -= 0.12 * H
        if (this.holdPitch < -Math.min(20 * DEG, 26 / Math.max(V, 1))) this.holdPitch += 0.12 * H
        if (V > spec.maxSpeed * 1.03) this.holdPitch += 0.06 * H
        const want = clamp(
          (this.holdPitch - theta) * 2.2,
          -0.45 * spec.pitchRate,
          0.45 * spec.pitchRate,
        )
        if (this.low) this.holdPitch = Math.min(this.holdPitch + 0.5 * H, 20 * DEG)
        // Steep bank or vertical: follow the ballistic path, pull out once the nose is down.
        const out = 0.45 * smoothstep(-0.6, 0, uy) * smoothstep(0.2, 0.6, -nose)
        const calm = zeroLift + (out * clMax) / clAlpha
        cx = lerp(pathX + 1.5 * (calm - alpha), keep + (want * cosTheta) / Math.max(uy, 0.3), upright)
      }
      // Angle of attack and load factor protection; only full deflection reaches the stall.
      const unit = Math.max(qS * clMax, 1) / (m * G)
      const slow = smoothstep(0, 0.5, uy) * (1 - smoothstep(1.4, 1.9, V / vStall))
      const soft = pullActive ? lerp(0.93, 1.4, free * slow) : 0.78
      const hi = Math.min(soft, spec.maxG / unit)
      const lo = -Math.min(soft * 0.7, (0.45 * spec.maxG) / unit)
      const span = clMax / clAlpha
      const top = pathX + 3.5 * (zeroLift + hi * span - alpha)
      const bottom = pathX + 3.5 * (zeroLift + lo * span - alpha)
      if (cx > top) {
        cx = top
        // Out of speed: let the nose come down to a safe attitude and keep it there.
        if (!pullActive && this.holdPitch > 2 * DEG) this.holdPitch -= 0.1 * H
      } else if (cx < bottom) cx = bottom
      cx = clamp(cx, -spec.pitchRate * 1.2, spec.pitchRate * 1.2)

      cy = pathY - 1.8 * (beta + 0.2 * inYaw)
      cy = clamp(cy, -spec.yawRate * 1.5, spec.yawRate * 1.5)

      if (Math.abs(inRoll) > 0.02) {
        let turn = Math.abs(tame(inRoll, spec.rollRate, 2)) * spec.rollRate * rate
        const over = bank * Math.sign(inRoll)
        if (over > 0 && over < 80 * DEG)
          turn = Math.min(
            turn,
            Math.max(0, 62 * DEG - over) * 3 +
              // Only an aerobatic aircraft rolls over at full stick.
              (spec.rollRate > 4 ? smoothstep(0.8, 0.95, Math.abs(inRoll)) * 9 : 0),
          )
        cz = -Math.sign(inRoll) * turn
        this.holdBank = bank
      } else {
        const a = Math.abs(this.holdBank)
        this.holdBank *= 1 - 0.5 * H * (1 - smoothstep(7 * DEG, 14 * DEG, a))
        if (a > 38 * DEG) this.holdBank -= Math.sign(this.holdBank) * 0.6 * H
        const calm =
          smoothstep(0.25, 0.5, cosTheta) * (1 - smoothstep(0.15, 0.5, pull) * smoothstep(0.6, 1, a))
        if (calm < 0.5) this.holdBank = bank
        let err = this.holdBank - bank
        if (err > Math.PI) err -= 2 * Math.PI
        else if (err < -Math.PI) err += 2 * Math.PI
        cz = -clamp(err * 2, -0.5, 0.5) * spec.rollRate * calm
      }
      // Wing drop in the stall, soft and slowly alternating.
      const deep = stall * smoothstep(5, 15, V)
      cz +=
        deep * (0.35 * Math.sin(this.time * 1.3 + 0.6) + 0.12 * Math.sin(this.time * 7.1)) - beta * deep
    }
    // Enough elevator to rotate on the wheels at flying speed.
    const lift = s.onGround ? Math.max(authority, 0.9 * smoothstep(0.75, 1.05, V / vStall)) : authority
    const ix = clamp((H * lift) / 0.16, 0, 1)
    const iy = clamp((H * (s.onGround ? 0.8 : authority)) / 0.25, 0, 1)
    const iz = clamp((H * authority) / 0.13, 0, 1)
    const surf = s.surfaces
    surf.elevator += (clamp(inPitch * 0.8 + (cx - this.wx) * 0.5, -1, 1) - surf.elevator) * 12 * H
    surf.aileron += (clamp(inRoll * 0.8 - (cz - this.wz) * 0.3, -1, 1) - surf.aileron) * 12 * H
    surf.rudder += (clamp(inYaw * 0.8 - (cy - this.wy) * 0.4, -1, 1) - surf.rudder) * 12 * H
    this.wx += (cx - this.wx) * ix
    this.wy += (cy - this.wy) * iy
    this.wz += (cz - this.wz) * iz

    // Ground contact.
    this.sample()
    const reach = Math.max(spec.span, spec.length) * 0.7 + spec.gearHeight
    let touching = 0
    const wasGround = s.onGround
    if (p[1] - this.gh < reach && (this.level >= 0 || wasGround)) {
      const inv = 1 / Math.hypot(this.gx, 1, this.gz)
      const gnx = -this.gx * inv
      const gny = inv
      const gnz = -this.gz * inv
      const water = this.ground.waterAt(p[0], p[2])
      const height = (p[1] - this.gh) * inv
      // Ground normal in body axes.
      const nr = gnx * rx + gny * ry + gnz * rz
      const nu = gnx * ux + gny * uy + gnz * uz
      const nb = gnx * bx + gny * by + gnz * bz
      const vn = v[0] * gnx + v[1] * gny + v[2] * gnz
      const wheels = s.gear > 0.9
      const sag = 0.11
      const h0 = spec.gearHeight
      let push = 0
      let hit = false
      // 0 nose wheel, 1 and 2 mains, then nose, tail, wing tips and belly.
      for (let i = wheels && !water ? 0 : 3; i < 8; i++) {
        let X = 0
        let Y = 0
        let Z = 0
        let share = 0.4
        if (i < 3) {
          Y = -h0 - sag
          if (i === 0) {
            Z = -spec.length * 0.28
            share = 0.0968
          } else {
            X = (i === 1 ? -1 : 1) * Math.max(0.9, spec.span * 0.13)
            Z = spec.length * 0.03
            share = 0.4516
          }
        } else if (i === 3) {
          Y = -h0 * 0.25
          Z = this.nose
        } else if (i === 4) {
          Y = h0 * 0.1
          Z = this.tail
        } else if (i < 7) {
          Y = -h0 * 0.1
          X = i === 5 ? -this.tip : this.tip
        } else Y = -h0 * 0.45
        const depth = -(height + X * nr + Y * nu + Z * nb)
        if (depth <= 0) continue
        // Closing speed of the contact point along the ground normal.
        const close =
          -vn -
          (this.wy * Z - this.wz * Y) * nr -
          (this.wz * X - this.wx * Z) * nu -
          (this.wx * Y - this.wy * X) * nb
        const wheel = i < 3
        if (!wheel) hit = true
        if (close > (wheel ? 6.5 : i === 7 ? 4 : 3) || gny < 0.72 || nu < 0.35) return this.crash(water)
        const stiff = (G * share) / sag
        let f = stiff * depth * (depth > 0.35 ? 1 + (depth - 0.35) * 8 : 1)
        f += close * share * (close > 0 ? 11 : 7)
        if (f <= 0) continue
        f = Math.min(f, 60)
        push += f
        touching++
        // Torque r x n per unit mass over the squared radii of gyration.
        this.wx += ((Y * nb - Z * nu) * f * H) / (spec.length * 0.2) ** 2
        this.wy += ((Z * nr - X * nb) * f * H) / (spec.length * 0.25) ** 2
        this.wz += ((X * nu - Y * nr) * f * H) / (spec.span * 0.16) ** 2
      }
      if (push > 0) {
        felt += push * nu
        // Friction in the ground plane, split into along and across the nose.
        let dx = -bx + nb * gnx
        let dy = -by + nb * gny
        let dz = -bz + nb * gnz
        const dl = Math.hypot(dx, dy, dz) || 1
        dx /= dl
        dy /= dl
        dz /= dl
        const sx = dy * gnz - dz * gny
        const sy = dz * gnx - dx * gnz
        const sz = dx * gny - dy * gnx
        const along = v[0] * dx + v[1] * dy + v[2] * dz
        const across = v[0] * sx + v[1] * sy + v[2] * sz
        const park = lever < 0.03 && V < 1.5
        let mu = hit ? 0.45 : onRunway(p[0], p[2]) ? 0.02 : 0.06
        if (input.brake || park) mu = Math.max(mu, 0.5)
        // After landing an idle lever brakes gently by itself.
        else if (this.rolled && lever < 0.05) mu = Math.max(mu, 0.2)
        if (water) mu = 0.6
        const grip = mu * push
        const fa = clamp(-along / H, -grip, grip)
        const fs = clamp(-across * 25, -0.8 * push, 0.8 * push)
        fx += gnx * push + dx * fa + sx * fs
        fy += gny * push + dy * fa + sy * fs
        fz += gnz * push + dz * fa + sz * fs
        if (!wasGround && this.airTime > 0.4) {
          this.emit({ type: 'touchdown', sink: Math.max(0, -vn), water })
          this.rolled = true
        }
        if (water) this.afloat = true
      }
      // Never tunnel through the ground.
      if (height < h0 * 0.2) p[1] = this.gh + (h0 * 0.2) / inv
    }
    s.onGround = touching > 0 || (wasGround && this.airTime < 0.1)
    this.airTime = touching > 0 ? 0 : this.airTime + H
    if (s.onGround && V < 0.4 && this.rolled && (lever < 0.1 || input.brake)) {
      this.rolled = false
      if (this.afloat) return this.crash(true)
      this.emit({ type: 'stopped' })
    }
    if (this.afloat && V < 1.5) return this.crash(true)

    // Perpendicular forces only turn the velocity, so they do no work.
    let ex = v[0] + nx * H
    let ey = v[1] + ny * H
    let ez = v[2] + nz * H
    const e = Math.hypot(ex, ey, ez)
    if (e > 1e-6 && V > 0.5) {
      ex *= V / e
      ey *= V / e
      ez *= V / e
    }
    v[0] = ex + fx * H
    v[1] = ey + fy * H
    v[2] = ez + fz * H
    p[0] += (ex + v[0]) * 0.5 * H
    p[1] += (ey + v[1]) * 0.5 * H
    p[2] += (ez + v[2]) * 0.5 * H
    this.ax = nx + fx
    this.ay = ny + fy
    this.az = nz + fz

    // Attitude integration: q' = q * omega / 2.
    this.wx = clamp(this.wx, -8, 8)
    this.wy = clamp(this.wy, -8, 8)
    this.wz = clamp(this.wz, -8, 8)
    const hx = this.wx * 0.5 * H
    const hy = this.wy * 0.5 * H
    const hz = this.wz * 0.5 * H
    q[0] = x + w * hx + y * hz - z * hy
    q[1] = y + w * hy + z * hx - x * hz
    q[2] = z + w * hz + x * hy - y * hx
    q[3] = w - x * hx - y * hy - z * hz
    quatNormalize(q)

    s.gForce += (felt / G - s.gForce) * 10 * H
    s.aoa = alpha
    s.stall = V > 5 && !s.onGround ? smoothstep(0.88, 1.15, Math.abs(load)) : 0
  }
}

const EDGE = 9000
/**
 * Flies a gentle turn back near the edge of the map by overriding the roll command.
 * `active` is the result of the previous call and keeps the turn going until it is complete.
 */
export function turnBack(s: FlightState, c: ControlInput, active: boolean) {
  const [x, , z] = s.pos
  const edge = active ? EDGE * 2.5 : EDGE
  const dx = x < BOUNDS[0] + edge ? 1 : x > BOUNDS[2] - edge ? -1 : 0
  const dz = z < BOUNDS[1] + edge ? 1 : z > BOUNDS[3] - edge ? -1 : 0
  if ((!dx && !dz) || s.crashed || s.onGround) return false
  let err = Math.atan2(dx, -dz) - s.heading
  err -= 2 * Math.PI * Math.round(err / (2 * Math.PI))
  if (Math.abs(err) < (active ? 3 : 75) * DEG && (!active || Math.abs(s.bank) < 6 * DEG)) return false
  c.roll = clamp((clamp(err * 1.2, -40 * DEG, 40 * DEG) - s.bank) * 1.6, -0.7, 0.7)
  return true
}

/** True on one of the known hard runways. */
function onRunway(x: number, z: number) {
  for (const r of runways) {
    const dx = x - r.start[0]
    const dz = z - r.start[1]
    const s = Math.sin(r.heading)
    const c = -Math.cos(r.heading)
    const along = dx * s + dz * c
    if (along > -30 && along < r.length + 30 && Math.abs(dx * c - dz * s) < r.width / 2 + 3) return true
  }
  return false
}
