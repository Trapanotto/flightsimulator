import { gearLayout } from '../aircraft/undercarriage.js'
import { apronFor } from '../world/apron.js'
import { angle, clamp, mix } from './math.js'

// Contact geometry mirrors runningGear(). The main bogies on the airliner
// leave four narrow tracks. The glider carries a single centre wheel.
export function contacts(spec) {
  if (spec.id === 'heli') return []
  const { r, x, z, nose } = gearLayout(spec)
  const wheels = []
  const add = (side, aft, radius, main) =>
    wheels.push({ side, aft, radius, main, trail: null, carry: 0 })
  if (spec.id === 'sail') add(0, z, r, true)
  else {
    const dual = spec.id === 'liner'
    for (const sign of [-1, 1]) {
      for (const off of dual ? [-0.566, 0.566] : [0]) add(sign * x + off * r, z, r, true)
    }
    const tail = ['extra', 'bi'].includes(spec.id)
    const aft = (tail ? 3.96 : dual ? -3.329 : -3.29) * spec.length * 0.1
    for (const off of dual ? [-0.48, 0.48] : [0]) add(off * nose, aft, nose, false)
  }
  return wheels
}
export function hardSurface(strip, x, z) {
  if (!strip) return false
  const { inside, along, side } = strip.relative(x, z)
  if (inside) return true
  const p = apronFor(strip.code)
  if (!p) return false
  const { lane, half, exits, dock, spacing, width, depth } = p
  if (Math.abs(side - lane) < half && along >= exits[0] && along <= exits[3]) return true
  if (
    side * lane >= 0 &&
    Math.abs(side) <= Math.abs(lane) &&
    exits.some((e) => Math.abs(e - along) < half)
  )
    return true
  if (side <= 0 && side >= -width && Math.abs(along - dock) < half) return true
  return (
    Math.abs(-side - width - 0.5 * depth) < depth &&
    Math.abs(along - dock - 2.04 * spacing) < 2.52 * spacing
  )
}
const snapshot = (f) => ({
  x: f.pos[0],
  z: f.pos[2],
  time: f.time,
  heading: f.heading,
  speed: f.speed,
  ground: f.ground,
  pitch: f.pitch,
  roll: f.roll,
  wheelSpeed: f.wheelSpeed * f.wheelRadius,
  onGround: f.onGround,
})
const height = (world, x, z, fallback) => world.visibleSurface([x, 0, z])?.h ?? fallback

export const mist = 0,
  drop = 1,
  smoke = 2,
  dust = 3
// Closed form linear drag. The launch vector is in world space, so a tyre
// turning on the runway never rotates or drags its old wake along with it.
export function particleAt(p, now, wind) {
  const age = now - p.born
  const t = age / p.life
  if (t >= 1 || t < 0) return null
  const drag = p.drag
  const loss = Math.exp(-drag * age)
  const drift = (1 - loss) / drag
  const w = wind * 0.76
  const x = p.x + p.vx * drift + w * (age - drift)
  const z = p.z + p.vz * drift + 0.17 * w * (age - drift)
  const y = p.y + p.vy * drift - ((age - drift) * p.gravity) / drag
  if (y < p.floor - 0.01) return null
  const vx = p.vx * loss + w * (1 - loss),
    vz = p.vz * loss + 0.17 * w * (1 - loss)
  const vy = p.vy * loss - ((1 - loss) * p.gravity) / drag
  return {
    x,
    y,
    z,
    vx,
    vy,
    vz,
    t,
    kind: p.kind,
    r: p.size + p.grow * age,
    opacity: p.opacity,
    seed: p.seed,
    floor: p.floor,
    wake: p.wake,
  }
}

export class GroundWake {
  constructor() {
    this.parts = []
    this.tracks = []
    this.samples = []
  }
  reset(f) {
    this.last = snapshot(f)
    this.f = f
    this.parts.length = this.tracks.length = this.samples.length = 0
    this.wheels = contacts(f.spec)
    this.seed = 7021
    this.shock = null
    this.lastHit = f.touchdown
    this.rotorCarry = 0
  }
  random() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0
    return this.seed / 4294967296
  }
  emit(kind, point, dx, dz, ahead, side, up, drag, gravity, life, size, grow, opacity) {
    const { x, y, z, time } = point
    this.parts.push({
      kind,
      x,
      z,
      y: y + 0.035 + this.random() * 0.046,
      born: time,
      floor: y,
      vx: dx * ahead - dz * side,
      vz: dz * ahead + dx * side,
      vy: up,
      drag,
      gravity,
      life,
      size,
      grow,
      opacity,
      seed: this.random() * 61.8,
    })
  }
  wheelSpray(p, dx, dz, w, speed, scale, quality) {
    const force = clamp((speed - 2) / 40)
    const size = clamp(w.radius / 0.292, 0.48, 1.74)
    const lateral = Math.sign(w.side) || (this.random() < 0.5 ? 1 : -1)
    const rnd = () => this.random()
    const spread = (rnd() - 0.24) * lateral * speed * 0.136
    const power = scale * Math.sqrt(force) * (w.main ? 1 : 0.47)
    // Droplets leave the moving contact patch on a ballistic trajectory.
    // Entrained fine spray slows quickly, spreads and follows the wind.
    this.emit(
      mist,
      p,
      dx,
      dz,
      speed * (0.12 + 0.32 * rnd()),
      spread,
      (0.29 + 0.71 * rnd()) * speed * 0.136,
      3.2 + 2 * rnd(),
      1.12,
      (0.26 + 0.65 * rnd()) * (0.36 + 0.64 * force),
      (0.115 + 0.094 * rnd()) * size,
      (1.56 + 1.92 * rnd()) * (0.34 + 0.66 * force) * (w.main ? 1 : 0.73),
      power * (0.113 + 0.066 * rnd()),
    )
    // Local spray axis, retained in world coordinates after a course change.
    this.parts[this.parts.length - 1].wake = [dx, -0.071, dz]
    for (let i = 0; i < quality + 1; i++) {
      const side = (rnd() - 0.28) * lateral * speed * 0.192
      this.emit(
        drop,
        p,
        dx,
        dz,
        speed * (rnd() * 0.52 - 0.195),
        side,
        0.28 + speed * (0.025 + 0.107 * rnd()),
        1.31,
        9.81,
        0.49 + 0.43 * rnd(),
        (0.004 + 0.009 * rnd()) * Math.sqrt(size),
        0,
        power * (0.25 + 0.28 * rnd()),
      )
    }
  }
  tyreSmoke(p, dx, dz, slip, speed, radius) {
    const rnd = () => this.random()
    const plume = clamp(radius / 0.322, 0.53, 1.33)
    this.emit(
      smoke,
      p,
      dx,
      dz,
      speed * (rnd() * 0.117 - 0.024),
      (rnd() - 0.5) * 3,
      0.52 + 2.36 * rnd(),
      1.76,
      -0.49,
      1.4 + 1.94 * rnd(),
      (0.07 + 0.14 * rnd()) * plume,
      (0.55 + rnd() * 1.25) * plume,
      slip * (0.28 + 0.369 * rnd()),
    )
  }
  wash(f, world, wet, dt, quality) {
    const alt = Math.max(0, f.pos[1] - f.spec.clearance - f.ground)
    const thrust = clamp((f.systems.spool - 0.56) * 2.28) * clamp((f.throttle - 0.2) * 2.52)
    const strength = thrust * Math.pow(clamp(1 - alt / 13), 1.6) * clamp(1 - f.speed / 40)
    if (strength < 0.035) return
    this.rotorCarry += dt * strength * (132 + quality * 67)
    while (this.rotorCarry >= 1) {
      this.rotorCarry--
      const a = 2 * Math.PI * this.random(),
        dx = Math.cos(a),
        dz = Math.sin(a)
      const r = (0.245 + this.random() * 0.205) * f.spec.span + alt * 0.15
      const x = f.pos[0] + r * dx,
        z = f.pos[2] + r * dz
      const surface = hardSurface(world.runway, x, z)
      const p = { time: f.time, x, z, y: height(world, x, z, f.ground) }
      const dustLevel = wet ? 0.248 : surface ? 0.061 : 0.247
      this.emit(
        wet ? mist : dust,
        p,
        dx,
        dz,
        (10 + this.random() * 13) * strength,
        0.5 + 4 * this.random(),
        1.14 + 3.5 * this.random(),
        2.2,
        0.64,
        0.56 + 0.8 * this.random(),
        0.18 + 0.46 * this.random(),
        1.42 + 0.86 * this.random(),
        dustLevel * Math.sqrt(strength),
      )
      if (wet)
        this.emit(
          drop,
          p,
          dx,
          dz,
          9 * strength,
          0.12,
          1 + this.random() * 2.3,
          1.4,
          9.81,
          0.72,
          0.011,
          0,
          0.39 * strength,
        )
    }
  }
  roll(p, world, wet, dt, quality) {
    const speed = p.speed
    const dx = Math.sin(p.heading),
      dz = -Math.cos(p.heading)
    const shock = this.shock
    const timeSince = shock ? p.time - shock.time : Infinity
    for (const w of this.wheels) {
      const lift = -w.aft * Math.sin(p.pitch) - w.side * Math.sin(p.roll)
      const load = 1 - clamp((lift - 0.032) / 0.143)
      if (load < 0.02) {
        w.trail = null
        continue
      }
      const x = p.x - w.aft * dx - w.side * dz,
        z = p.z - w.aft * dz + w.side * dx
      const hit = { x, z, y: height(world, x, z, p.ground), time: p.time }
      const paved = hardSurface(world.runway, x, z)
      // Spin-up dissipates slip energy during a short pulse. Apply the
      // same exponential time scale as Flight.wheelSpeed (27 per second).
      const skid = shock && timeSince >= 0 && w.main ? shock.force * Math.exp(-27 * timeSince) : 0
      const speedLoad = clamp((speed - 2) / 14) * load
      const wetness = wet ? clamp((speed - 3) / 18) * load : 0
      if (paved && (skid > 0.009 || wetness > 0.02)) {
        const start = w.trail
        const intensity = wet ? wetness * 0.36 : clamp(Math.sqrt(skid) * load * 1.12)
        if (start && start.wet === wet) {
          this.tracks.push({
            a: start,
            b: hit,
            dx,
            dz,
            width: w.radius * 0.59,
            wet,
            life: wet ? 1.27 : 114,
            alpha0: start.alpha,
            alpha1: intensity,
          })
        }
        w.trail = { ...hit, alpha: intensity, wet }
      } else w.trail = null
      const step = speed * dt
      if (!wet && paved && skid < 0.021) continue
      w.carry += step * (wet ? 2.46 + 0.66 * quality : paved ? 5.46 : 1.46)
      while (w.carry >= 1) {
        w.carry--
        const lag = this.random() * dt
        const emission = {
          ...hit,
          x: x - dx * speed * lag,
          z: z - dz * speed * lag,
          time: p.time - lag,
        }
        if (wet) this.wheelSpray(emission, dx, dz, w, speed, speedLoad * (paved ? 1 : 0.62), quality)
        else if (paved) this.tyreSmoke(emission, dx, dz, Math.sqrt(skid) * load, speed, w.radius)
        else
          this.emit(
            dust,
            emission,
            dx,
            dz,
            0.105 * speed,
            (this.random() - 0.5) * 3.5,
            0.28 + this.random() * 1.91,
            2.67,
            0.21,
            0.68 + this.random(),
            0.12,
            0.91,
            0.19 * speedLoad,
          )
      }
    }
  }
  update(f, world, settings, state) {
    if (this.f !== f || this.last.time > f.time || state === 'home' || f.crashed) {
      if (this.f !== f || this.parts.length || this.tracks.length || this.last.time > f.time)
        this.reset(f)
      return
    }
    const last = this.last,
      dt = f.time - last.time
    if (dt <= 0 || state !== 'flight') return
    const wet = settings.airMass
      ? settings.airMass.wet > 0.28
      : settings.weather === 3 || settings.weather === 5
    const quality = settings.quality
    this.last = snapshot(f)
    if (
      dt > 1.5 ||
      Math.hypot(f.pos[0] - last.x, f.pos[2] - last.z) > Math.max(30, f.speed * dt + 11)
    ) {
      this.reset(f)
      return
    }
    if (f.touchdown !== this.lastHit) {
      this.lastHit = f.touchdown
      const slip = clamp((f.speed - last.wheelSpeed) / 38)
      this.shock = f.touchdown
        ? { time: f.touchdown.time, force: slip * (0.37 + 0.21 * Math.abs(f.touchdown.vs)) }
        : null
    }
    if (f.spec.id === 'heli') this.wash(f, world, wet, dt, quality)
    else if (f.onGround && f.gearPos >= 0.82 && f.speed > 2) {
      const steps = Math.max(1, Math.round(dt * 120))
      for (let i = 1; i <= steps; i++) {
        const t = i / steps,
          now = last.time + t * dt
        if (!last.onGround && (!f.touchdown || now < f.touchdown.time - 0.00001)) continue
        const p = {
          time: now,
          x: mix(last.x, f.pos[0], t),
          z: mix(last.z, f.pos[2], t),
          heading: last.heading + t * angle(f.heading - last.heading),
          pitch: mix(last.pitch, f.pitch, t),
          roll: mix(last.roll, f.roll, t),
          speed: mix(last.speed, f.speed, t),
          ground: mix(last.ground, f.ground, t),
        }
        this.roll(p, world, wet, dt / steps, quality)
      }
    } else for (const w of this.wheels) w.trail = null
    // The simulation clock stops in the pause menu. Bound memory even
    // during long circuits, repeated landings and fast-forward tests.
    if (this.tracks.length) {
      this.tracks = this.tracks.filter((t) => f.time - t.b.time < t.life)
      if (this.tracks.length > 1720) this.tracks.splice(0, this.tracks.length - 1720)
    }
    this.samples.length = 0
    if (this.parts.length) {
      const limit = [790, 1690, 2760, 3800][
        quality === 3 ? 3 : quality === 2 ? 2 : quality === 1 ? 1 : 0
      ]
      if (this.parts.length > limit) this.parts.splice(0, this.parts.length - limit)
      let next = 0
      for (const p of this.parts) {
        const sample = particleAt(p, f.time, settings.wind)
        if (!sample) continue
        this.samples.push(sample)
        this.parts[next++] = p
      }
      this.parts.length = next
    }
  }
}
