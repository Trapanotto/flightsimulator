import { basis, orient, add, sub, mul, dot, cross, norm, clamp } from '../engine/math.js'

// Contact geometry in aircraft coordinates. Wheels use the normal landing model.
export function strike(f, groundAt) {
  const a = f.spec,
    l = a.length,
    heli = a.id === 'heli'
  const b = f.attitude ?? basis(f.heading, f.pitch, f.roll)
  const wingY = heli ? 0.16 : a.id === 'sport' ? 0.07 : -0.012
  /** @type {Array<[string, number, number, number]>} */
  const points = [
    ['Nase', 0, -0.02, -0.48],
    ['Heck', 0, 0.02, 0.481],
    ['Leitwerk', 0, 0.181, 0.429],
    ['links', -a.span * 0.49, wingY, heli ? -0.18 : 0.014],
    ['rechts', a.span * 0.49, wingY, heli ? -0.18 : 0.014],
  ]
  let deepest = 0,
    result = null
  for (const [name, x, y, z] of points) {
    const point = add(f.pos, orient(b, [x, l * y, l * z]))
    const h = groundAt(point)
    if (h != null && h - point[1] > deepest + 0.025) {
      deepest = h - point[1]
      result = { point, name }
    }
  }
  return result
}

function surface(sample, p, fallback) {
  const h = sample(p) ?? fallback
  const dx = sample([p[0] + 1.4, p[1], p[2]]) ?? h
  const dz = sample([p[0], p[1], p[2] + 1.4]) ?? h
  return { h, n: norm([h - dx, 1.4, h - dz]) }
}
export function velocity(f, wind = 0, axis = [1, 0.17]) {
  if (f.spec.id === 'heli' && Number.isFinite(f.systems?.fleet?.vx)) {
    return [f.systems.fleet.vx + wind * axis[0], f.vs, f.systems.fleet.vz + wind * axis[1]]
  }
  const v = mul(f.path?.f ?? basis(f.heading, f.spec.id === 'heli' ? 0 : f.gamma).f, f.speed)
  return [v[0] + wind * axis[0], f.vs, v[2] + wind * axis[1]]
}
export function impactType(f, sample, wind, axis = [1, 0.17]) {
  const contact = f.contact ?? {
    name: f.gearPos < 0.82 ? 'Rumpf' : 'Fahrwerk',
    point: [f.pos[0], f.ground, f.pos[2]],
  }
  const n = contact.normal ?? surface(sample, contact.point, f.ground).n
  const v = velocity(f, f.onGround ? 0 : wind, axis)
  const normal = Math.max(0, -dot(v, n))
  const speed = Math.hypot(...v)
  const wing = ['links', 'rechts'].includes(contact.name)
  const severity = clamp(
    (normal - 4) * 0.033 +
      Math.max(0, speed - 29) * 0.005 +
      (wing ? 0.29 : 0) +
      (Math.abs(f.roll) > 0.6 ? 0.25 : 0),
  )
  const level = severity > 0.55 ? 2 : severity > 0.235 ? 1 : 0
  return { severity, level, contact, n, v, normal, speed }
}

// Partition the actual skin triangles. UVs and normals stay attached to the debris.
export function splitAirframe(model, f, hit) {
  const a = f.spec,
    l = a.length,
    parts = new Map(),
    sideHit = hit.contact.name
  function group(x, y, z, gear) {
    const side = x < 0 ? 'links' : 'rechts',
      width = Math.abs(x) / a.span
    if (gear) return 'gear' + (z < -0.17 * l ? 'nose' : side)
    if (hit.level === 0) return 'core'
    if (a.id === 'heli' && y > 0.142 * l) return 'rotor' + side
    if (z > l * 0.266 && width < 0.23) return 'tail'
    if (
      width > 0.105 &&
      (hit.level === 2 || sideHit === side || !['links', 'rechts'].includes(sideHit))
    ) {
      if (width > 0.329 && hit.level === 2) return 'tip' + side
      if (['liner', 'twin', 'jet'].includes(a.id) && y < -0.041 * l && width < 0.249)
        return 'engine' + side
      return 'wing' + side
    }
    if (z < -0.244 * l && hit.level === 2) return 'nose'
    return 'core'
  }
  const vertices = [],
    indices = []
  function append(shape, gear = false, pivot = null) {
    const start = vertices.length / 12
    const c = Math.cos(f.spin),
      s = Math.sin(f.spin)
    for (let i = 0; i < shape.v.length; i += 12) {
      const row = shape.v.slice(i, i + 12)
      if (gear) row[1] *= Math.max(0.36, f.gearPos)
      if (pivot) {
        const [x, y, z] = row,
          rx = c * x - s * y,
          ry = s * x + c * y
        const q = add(pivot, a.id === 'heli' ? [rx, z, ry] : [rx, ry, z])
        row.splice(0, 3, ...q)
      }
      vertices.push(...row)
    }
    for (let i = 0; i < shape.i.length; i += 3) {
      const a = start + shape.i[i],
        b = start + shape.i[i + 1],
        c = start + shape.i[i + 2]
      // Assign both triangles of each quad to the same piece.
      const off = i - (i % 6)
      const avg = (k) =>
        (vertices[12 * (start + shape.i[off]) + k] + vertices[12 * (start + shape.i[off + 4]) + k]) *
        0.5
      const name = group(avg(0), avg(1), avg(2), gear)
      if (!parts.has(name))
        parts.set(name, {
          name,
          faces: [],
          lo: [Infinity, Infinity, Infinity],
          hi: [-Infinity, -Infinity, -Infinity],
        })
      const piece = parts.get(name)
      piece.faces.push(a, b, c)
      for (const vertex of [a, b, c]) {
        for (let k = 0; k < 3; k++) {
          const v = vertices[12 * vertex + k]
          piece.lo[k] = Math.min(piece.lo[k], v)
          piece.hi[k] = Math.max(piece.hi[k], v)
        }
      }
    }
  }
  append(model.geometry.body)
  if (f.gearPos > 0.04) append(model.geometry.gear, true)
  for (const pivot of model.pivots) append(model.geometry.rotor, false, pivot)
  for (const p of parts.values()) {
    p.center = mul(add(p.lo, p.hi), 0.5)
    p.half = mul(sub(p.hi, p.lo), 0.5)
    p.start = indices.length
    p.count = p.faces.length
    for (const i of p.faces) indices.push(i)
    delete p.faces
    // Store actual extreme points to support a tumbling piece on sloping terrain.
    p.hull = []
    for (let x = -1; x <= 1; x++)
      for (let y = -1; y <= 1; y++)
        for (let z = -1; z <= 1; z++) {
          if (x === 0 && y === 0 && z === 0) continue
          let best = -Infinity,
            id = 0
          for (let i = p.start; i < p.start + p.count; i += 3) {
            const off = indices[i] * 12
            const d = vertices[off] * x + vertices[off + 1] * y + vertices[off + 2] * z
            if (d > best) {
              best = d
              id = off
            }
          }
          p.hull.push(sub(vertices.slice(id, id + 3), p.center))
        }
  }
  return {
    parts: [...parts.values()],
    vertices: new Float32Array(vertices),
    indices: new Uint32Array(indices),
  }
}
function tumble(b, omega, dt) {
  const rotate = (v) => norm(add(v, mul(cross(omega, v), dt)))
  const r = rotate(b.r),
    f = norm(cross(rotate(b.u), r))
  return { r, f, u: cross(r, f) }
}
export class Impact {
  constructor(f, model, sample, settings) {
    const axis = settings.airMass?.axis ?? settings.live?.axis ?? [1, 0.17]
    this.hit = impactType(f, sample, settings.wind, axis)
    this.sample = sample
    this.wet = settings.airMass ? settings.airMass.wet > 0.28 : [3, 5].includes(settings.weather)
    this.age = 0
    this.particles = []
    this.size = Math.max(f.spec.length, f.spec.span)
    this.seed = 107 + Math.floor(f.speed * 97)
    this.origin = this.hit.contact.point.slice()
    this.wind = mul([axis[0], 0, axis[1]], settings.wind ?? 0)
    this.heading = Math.atan2(this.hit.v[0], -this.hit.v[2])
    this.geometry = splitAirframe(model, f, this.hit)
    this.pieces = this.geometry.parts
    const b = f.attitude ?? basis(f.heading, f.pitch, f.roll)
    const { severity: k, v, n, normal } = this.hit
    for (const p of this.pieces) {
      const central = p.name === 'core'
      if (central) this.core = p
      p.pos = add(f.pos, orient(b, p.center))
      p.dir = b
      const outward = norm(orient(b, p.center))
      const scatter = central ? 0 : (0.9 + 9 * k) * this.rand()
      const forward = add(v, mul(n, normal))
      p.v = add(
        mul(forward, central ? 0.91 - 0.41 * k : 0.52 + 0.43 * this.rand()),
        add(mul(n, Math.min(5, normal * 0.086) + scatter * 0.46), mul(outward, scatter)),
      )
      p.omega = add(mul(b.r, f.pitchRate * 0.2), mul(b.f, f.rollRate * 0.4))
      if (!central)
        p.omega = add(
          p.omega,
          mul([this.rand() - 0.5, this.rand() - 0.5, this.rand() - 0.5], 3.3 + 8 * k),
        )
      else p.omega = add(add(p.omega, mul(cross(n, forward), -0.031 * k)), mul(b.r, -1.63 * k))
      p.ground = surface(sample, p.pos, f.ground)
      p.refresh = 0
      p.drag = central ? 0.014 + 0.026 * k : 0.032 + this.rand() * 0.055
      p.radius = Math.max(0.11, Math.hypot(...p.half))
      p.lastDust = 0
    }
    this.core ??= this.pieces[0]
    this.fire = this.hit.level === 2 && f.spec.thrust > 0 && f.systems.tank > 0
    this.burst(this.hit.contact.point, 23 + Math.floor(k * (this.fire ? 14 : 58)), v, k)
    this.nextFire = 0.07
    if (this.fire) {
      // A short-lived, expanding volume remains at the fuel spill, separate
      // from the burning wreckage that keeps sliding along the surface.
      this.radius = (2.25 + 0.34 * Math.cbrt(f.systems.tank)) * (0.63 + 0.37 * k)
      this.drift = mul(add(v, mul(n, normal)), 0.23)
      this.updateFireball()
      const src = add(this.origin, mul(n, 0.45))
      for (let i = 0; i < 64; i++) {
        const dir = norm(add([this.rand() - 0.5, this.rand() * 0.32, this.rand() - 0.5], mul(n, 0.07)))
        const spark = i >= 12
        this.particles.push({
          pos: src.slice(),
          v: add(mul(dir, (spark ? 35 : 11) * (0.38 + this.rand())), this.drift),
          age: 0,
          life: spark ? 0.43 + this.rand() * 1.56 : 0.47 + this.rand() * 0.68,
          scale: spark ? 0.65 + this.rand() : 0.4 + this.rand() * 0.66,
          kind: spark ? 1 : 2,
          spark,
          ground: this.origin[1] - 0.15,
        })
      }
    }
  }
  updateFireball() {
    const t = this.age
    const expansion = 1 - Math.exp(-6.2 * t)
    const rise = this.radius * (0.1 + 0.25 * expansion + 0.68 * t)
    const drift = add(mul(this.drift, expansion * 0.41), mul(this.wind, t * (1 - Math.exp(-0.48 * t))))
    const center = add(add(this.origin, drift), [0, rise, 0])
    this.ball = [...center, this.radius * (0.08 + expansion * 0.95 + t * 0.16)]
    this.flash = 2.15 * Math.exp(-t * 11) + 0.78 * Math.exp(-t * t * 3.8)
    this.glow = (0.37 + 0.06 * Math.sin(t * 17) + 0.046 * Math.sin(t * 41)) * (1 - Math.exp(-t * 6))
  }
  rand() {
    this.seed = (Math.imul(1664525, this.seed) + 1013904223) >>> 0
    return this.seed / 4294967296
  }
  burst(point, count, v, k) {
    const under = this.sample(point) ?? point[1]
    for (let i = 0; i < count && this.particles.length < 240; i++) {
      const spark = !this.wet && this.rand() < 0.36
      const speed = (spark ? 21 : 8) * (0.28 + k)
      this.particles.push({
        pos: [point[0], under + 0.11, point[2]],
        v: add(
          mul(v, this.rand() * 0.25),
          mul([this.rand() - 0.5, 0.19 + 0.57 * this.rand(), this.rand() - 0.5], speed),
        ),
        spark,
        kind: 0,
        age: 0,
        life: (0.34 + this.rand()) * (spark ? 0.69 : 1.62),
        scale: 0.42 + this.rand() * 0.88,
        ground: under,
      })
    }
  }
  step(dt) {
    this.age += dt
    for (const p of this.pieces) {
      if (p.sleep) continue
      const speed = Math.hypot(...p.v)
      p.v = mul(p.v, Math.exp(-dt * p.drag * speed))
      p.v[1] -= 9.81 * dt
      p.pos = add(p.pos, mul(p.v, dt))
      p.dir = tumble(p.dir, p.omega, dt)
      // Retain the contact plane for the first part of the breakup, even
      // when the moving camera drops the source mesh out of the draw list.
      const hit = this.hit.contact
      if (hit.obstacle && this.age < 2.8) {
        const away = hit.normal
        const rel = sub(p.pos, hit.point)
        const depth = dot(rel, away)
        if (depth < p.radius && dot(rel, rel) - depth * depth < this.size * this.size) {
          let gap = depth
          for (const vertex of p.hull) gap = Math.min(gap, depth + dot(orient(p.dir, vertex), away))
          if (gap < 0) {
            p.pos = add(p.pos, mul(away, -gap))
            p.v = sub(p.v, mul(away, 1.17 * Math.min(0, dot(p.v, away))))
          }
        }
      }
      if (this.age >= p.refresh) {
        p.ground = surface(this.sample, p.pos, p.ground.h)
        p.refresh = this.age + Math.min(0.075, 0.67 / (1 + speed))
        p.anchor = p.pos.slice()
      }
      const { h, n } = p.ground
      const height =
        h - (n[0] * (p.pos[0] - p.anchor[0]) + n[2] * (p.pos[2] - p.anchor[2])) / Math.max(0.14, n[1])
      const local = [dot(p.dir.r, n), dot(p.dir.u, n), -dot(p.dir.f, n)]
      let support = p.hull[0],
        floor = dot(local, support)
      for (const point of p.hull) {
        const d = dot(local, point)
        if (d < floor) {
          floor = d
          support = point
        }
      }
      const penetration = (height - p.pos[1]) * n[1] - floor
      if (penetration > 0) {
        p.pos = add(p.pos, mul(n, penetration))
        const lever = orient(p.dir, support),
          vn = dot(p.v, n),
          tangent = sub(p.v, mul(n, vn)),
          slip = Math.hypot(...tangent)
        const friction = (this.wet ? 4.5 : 7.1) * dt + 0.41 * Math.max(0, -vn)
        p.v = add(
          mul(tangent, Math.max(0, 1 - friction / (slip + 0.0001))),
          mul(n, vn < -0.95 ? -vn * 0.162 : Math.max(0, vn)),
        )
        const impulse = Math.max(0, -vn - dot(cross(p.omega, lever), n))
        p.omega = mul(
          add(p.omega, mul(cross(lever, n), (Math.min(3, impulse) * 1.19) / (p.radius * p.radius))),
          Math.exp(-dt * (slip < 1 ? 14 : 3.8)),
        )
        if (speed > 3 && this.age - p.lastDust > 0.082) {
          this.burst(add(p.pos, lever), p === this.core ? 4 : 1, p.v, Math.min(0.74, speed / 77))
          p.lastDust = this.age
        }
        if (speed < 0.24 && Math.hypot(...p.omega) < 0.2 && this.age > 0.45 && n[1] > 0.74)
          p.sleep = true
      }
    }
    if (this.fire) this.updateFireball()
    if (this.fire && this.age >= this.nextFire) {
      this.nextFire = this.age + 0.049
      const scale = this.radius / 5.2
      for (let i = 0; i < 6; i++) {
        const smoke = i === 0 || i === 1
        const spark = i === 5
        const spill = i === 0 && this.age < 1.45
        const center = spill ? this.ball : this.core.pos
        const spread = scale * (spill ? 4.9 : 2.35)
        const motion = spill ? this.drift : this.core.v
        const v = add(mul(motion, 0.26), [
          this.rand() * 3 - 1.5,
          this.rand() * 2 + 2.8,
          this.rand() * 3 - 1.5,
        ])
        this.particles.push({
          pos: add(center, [
            (this.rand() - 0.5) * spread,
            smoke ? 1.25 * scale : 0,
            (this.rand() - 0.5) * spread,
          ]),
          v: mul(v, spark ? 2.2 : 1),
          age: 0,
          life: smoke ? 2.5 + this.rand() : 0.4 + 0.49 * this.rand(),
          scale: (smoke ? 1.57 : spark ? 0.52 : 0.78) * scale * (0.75 + this.rand() * 0.55),
          kind: smoke ? 3 : spark ? 1 : 2,
          spark,
          ground: center[1] - 2 * scale,
        })
      }
    }
    for (const p of this.particles) {
      p.age += dt
      p.pos = add(p.pos, mul(p.v, dt))
      const drag = Math.exp(-dt * (p.spark ? 0.69 : p.kind === 3 ? 0.47 : 2.23))
      const advection = p.spark ? 0 : p.kind === 3 ? 1 : 0.28
      p.v = add(mul(p.v, drag), mul(this.wind, (1 - drag) * advection))
      p.v[1] += dt * (p.spark ? -9.81 : p.kind === 3 ? 1.98 : p.kind === 2 ? 3.1 : 0.22)
      if (p.pos[1] < p.ground) p.age = p.life
    }
    this.particles = this.particles.filter((p) => p.age < p.life)
  }
  camera(aspect) {
    const t = this.age,
      a = this.heading - 0.92 - 0.27 * Math.min(1, t / 4)
    const offset = this.fire ? sub(this.ball, this.core.pos) : [0, 0, 0]
    const tracking = Math.exp(-t * t * 0.79)
    const d =
      (Math.max(12, this.size * 1.24) + Math.min(8, t * 3) + tracking * Math.hypot(...offset) * 0.45) /
      Math.min(1, aspect / 1.16)
    const focus = add(add(this.core.pos, mul(offset, 0.46 * tracking)), [0, this.fire ? 1.1 : 0.47, 0])
    const pos = add(focus, [-Math.sin(a) * d, 0.39 * d, Math.cos(a) * d])
    pos[1] = Math.max(pos[1], (this.sample(pos) ?? 0) + 3)
    const pitch = Math.atan2(focus[1] - pos[1], d)
    return { ...basis(a, pitch), pos, aspect, tan: 0.48 }
  }
}
