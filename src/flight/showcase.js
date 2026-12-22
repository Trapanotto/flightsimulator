import { add, mul, basis, clamp, damp, sub } from '../engine/math.js'

// A bounded preview track. The selected spawn is reconstructed independently on launch.
export class Showcase {
  constructor(f, start) {
    this.time = 0
    this.start = start
    this.phase = 0
    this.cruise = !start && f.spec.id === 'falcon'
    this.heading = f.heading + (start ? 0 : this.cruise ? 1.045 : 0.78)
    this.alt = f.pos[1]
    this.radius = clamp(f.spec.cruise * 15, 810, 2080)
  }
  update(f, dt, world) {
    const a = f.spec,
      t = (this.time += dt)
    const speed = Math.min(a.cruise * 0.77, 107)
    if (f.onGround) return
    if (this.start === 2) {
      // The preview follows a slow approach. Ease into a hold for the last few metres.
      const d = 2450 * (1 - Math.exp((-speed * t) / 2450))
      f.pos = [Math.sin(this.heading) * d, this.alt - d * 0.059, -Math.cos(this.heading) * d]
      f.roll = 0.036 * Math.sin(0.81 * t)
      f.pitch = -0.032 + 0.01 * Math.sin(0.42 * t)
      return
    }
    const rate = speed / this.radius
    const u = (this.phase += dt * rate)
    const angle = this.heading + u + 0.052 * Math.sin(2 * u)
    const radius = this.radius
    const x = radius * (Math.cos(this.heading) - Math.cos(angle))
    const z = radius * (Math.sin(this.heading) - Math.sin(angle))
    const height = world.elevation([x, 0, z])?.h ?? f.ground
    const ahead =
      world.elevation([x + Math.sin(angle) * 420, 0, z - Math.cos(angle) * 420])?.h ?? height
    const target = Math.max(this.alt + 41 * Math.sin(t * 0.133), ahead + 280, height + 230)
    f.pos = [x, Math.max(height + 120, damp(f.pos[1], target, 0.53, dt)), z]
    const bank = Math.atan((speed * rate) / 9.81)
    f.heading = angle
    f.roll = bank + 0.129 * Math.cos(t * 0.4) + 0.036 * Math.sin(t * 0.813)
    if (this.cruise)
      f.roll =
        bank * (1 - Math.exp(-t * 0.095)) + 0.146 * Math.cos(t * 0.27) + 0.036 * Math.sin(t * 0.813)
    f.pitch =
      (a.id === 'heli' ? -0.078 : 0.041) + 0.036 * Math.cos(t * 0.206) + 0.011 * Math.sin(t * 1.09)
    f.systems.roll = 0.14 * Math.sin(t * 0.4)
    f.systems.pitch = 0.095 * Math.cos(t * 0.31)
  }
  camera(f, aspect, zoom, yaw, tilt, elapsed) {
    const a = f.spec,
      ground = f.onGround,
      t = elapsed ?? this.time,
      telephoto = !ground && (this.cruise || elapsed != null)
    const offset = ground
      ? 0.85 + 0.79 * Math.sin(0.127 * t) + 0.036 * t
      : telephoto
        ? 0.914 + 0.48 * Math.sin(t * 0.137) + 0.19 * Math.sin(t * 0.066)
        : 0.78 + 0.62 * Math.sin(t * 0.185) + 0.24 * Math.sin(t * 0.091)
    const framing = {
      falcon: telephoto ? 0.895 : 1.12,
      extra: 1.07,
      sport: 1.19,
      twin: 1.19,
      bi: 1.29,
      heli: 1.26,
      sail: 1.13,
      liner: 1.08,
      jet: 1.08,
    }
    const size = Math.max(a.length, a.span * 0.82)
    const motion = (ground ? 1.04 : 1.08) + 0.077 * Math.cos(0.304 * t) - 0.051 * Math.sin(0.56 * t)
    const lens = telephoto ? 0.267 + 0.041 * (1 - Math.cos(t * 0.124)) : 0.39
    const distance =
      ((elapsed == null ? (this.cruise ? 1.29 : 1.17) : 1) *
        ((0.39 / lens) * ((framing[a.id] || 1) * motion * size * zoom))) /
      Math.min(0.75, 0.46 * aspect)
    /** @type {{ r: number[], u: number[], f: number[], aspect: number, tan: number, pos?: number[] }} */
    const cam = {
      ...basis(
        f.heading + yaw - offset,
        clamp(
          (ground
            ? -0.169 - 0.088 * Math.sin(0.31 * t)
            : telephoto
              ? -0.039 - 0.041 * Math.sin(0.173 * t)
              : -0.041 - 0.063 * Math.sin(0.263 * t)) + tilt,
          -1.29,
          ground ? -0.055 : 0.74,
        ),
        ground ? 0 : 0.041 * Math.sin(0.19 * t),
      ),
      aspect,
      tan: lens,
    }
    const dx =
      aspect < 1
        ? 0
        : telephoto
          ? (elapsed == null ? 0.158 : 0.261) + 0.055 * Math.cos(0.27 * t)
          : 0.174 + 0.049 * Math.cos(0.34 * t)
    cam.pos = sub(
      f.pos,
      add(
        mul(cam.f, distance),
        add(
          mul(cam.r, dx * distance * cam.tan * aspect),
          mul(
            cam.u,
            (aspect < 1
              ? 0.42
              : telephoto
                ? -0.008 + 0.057 * Math.sin(0.29 * t)
                : 0.15 + 0.049 * Math.sin(t * 0.439)) *
              distance *
              cam.tan,
          ),
        ),
      ),
    )
    cam.pos[1] = Math.max(f.ground + 0.68, cam.pos[1])
    return { cam, dir: basis(f.heading, f.pitch, f.roll) }
  }
}
