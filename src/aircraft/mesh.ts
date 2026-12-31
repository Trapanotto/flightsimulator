// Small procedural modelling kit: grids with smooth normals, lofts, aerofoil
// panels, lathes and sweeps. Every solid is closed and faces outwards.
import { cross, normalize, type Vec3 } from '../core/math.ts'
import { PART, STRIDE, type Hinge, type MeshData } from './layout.ts'

/** z, centre height, half width, height above and below the centre, exponent, inward lean of the upper half. */
export type Station = readonly [number, number, number, number, number, number, number?]
/** Leading edge point, chord, absolute thickness, camber as a fraction of the chord. */
export interface Section {
  p: Vec3
  c: number
  t: number
  m?: number
}
type Radius = number | readonly [number, number]

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const mix = (a: number, b: number, t: number) => a + (b - a) * t

/** Monotone cubic interpolation of rows of numbers over t. */
function pchip(ts: number[], rows: readonly number[][], t: number, k: number): number[] {
  const slope = (i: number, d: number) => (rows[i + 1][d] - rows[i][d]) / (ts[i + 1] - ts[i])
  const tangent = (i: number, d: number) => {
    if (i === 0) return slope(0, d)
    if (i === ts.length - 1) return slope(i - 1, d)
    const a = slope(i - 1, d)
    const b = slope(i, d)
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b)
  }
  const h = ts[k + 1] - ts[k]
  const s = (t - ts[k]) / h
  const s2 = s * s
  const s3 = s2 * s
  return rows[k].map(
    (p, d) =>
      p * (2 * s3 - 3 * s2 + 1) +
      rows[k + 1][d] * (3 * s2 - 2 * s3) +
      h * (tangent(k, d) * (s3 - 2 * s2 + s) + tangent(k + 1, d) * (s3 - s2)),
  )
}

export class Builder {
  readonly pos: number[] = []
  readonly nrm: number[] = []
  readonly tag: number[] = []
  readonly idx: number[] = []
  readonly hinges: (Hinge | undefined)[] = []
  mat = 0
  part = 0
  /** Detail factor: 1 = phones, about 2 = high end. */
  readonly q: number
  constructor(q: number) {
    this.q = q
  }
  seg(n: number, min = 4) {
    return Math.max(min, Math.round((n * this.q) / 2) * 2)
  }

  /**
   * (nu+1) x (nv+1) points. Orientation: 1 = du x dv points outwards, a point =
   * chosen so that the surface faces away from it. Returns the first index.
   */
  grid(nu: number, nv: number, f: (u: number, v: number) => Vec3, orient: 1 | Vec3 = 1, wrap = false) {
    const p: Vec3[] = []
    for (let v = 0; v <= nv; v++) for (let u = 0; u <= nu; u++) p.push(f(wrap && u === nu ? 0 : u, v))
    const at = (u: number, v: number) => p[v * (nu + 1) + u]
    const n: Vec3[] = []
    for (let v = 0; v <= nv; v++)
      for (let u = 0; u <= nu; u++) {
        const u0 = u > 0 ? u - 1 : wrap ? nu - 1 : 0
        const u1 = u < nu ? u + 1 : wrap ? 1 : nu
        const c = cross(
          [0, 0, 0],
          sub(at(u1, v), at(u0, v)),
          sub(at(u, Math.min(nv, v + 1)), at(u, Math.max(0, v - 1))),
        )
        n.push(Math.hypot(...c) < 1e-10 ? [0, 0, 0] : normalize(c))
      }
    // Poles take the mean of the neighbouring row, isolated degenerate points their neighbour.
    for (let v = 0; v <= nv; v++) {
      const row = v * (nu + 1)
      const near = (v ? v - 1 : 1) * (nu + 1)
      const mean: Vec3 = [0, 0, 0]
      for (let u = 0; u <= nu; u++) for (let k = 0; k < 3; k++) mean[k] += n[near + u][k]
      normalize(mean)
      for (let u = 0; u <= nu; u++) if (Math.hypot(...n[row + u]) < 0.5) n[row + u] = [...mean]
    }
    let sign = 1
    if (orient !== 1) {
      let volume = 0
      for (let v = 0; v < nv; v++)
        for (let u = 0; u < nu; u++) {
          const a = sub(at(u, v), orient)
          const c = cross([0, 0, 0], sub(at(u + 1, v), at(u, v + 1)), sub(at(u + 1, v + 1), at(u, v)))
          volume += a[0] * c[0] + a[1] * c[1] + a[2] * c[2]
        }
      if (volume < 0) sign = -1
    }
    const base = this.pos.length / 3
    const first = this.idx.length
    for (let i = 0; i < p.length; i++) {
      this.pos.push(...p[i])
      this.nrm.push(n[i][0] * sign, n[i][1] * sign, n[i][2] * sign)
      this.tag.push(this.mat, this.part)
    }
    for (let v = 0; v < nv; v++)
      for (let u = 0; u < nu; u++) {
        const a = base + v * (nu + 1) + u
        const b = a + 1
        const c = a + nu + 1
        const d = c + 1
        if (sign > 0) this.idx.push(a, b, c, b, d, c)
        else this.idx.push(a, c, b, b, c, d)
      }
    return first
  }

  /** Body along z from super-elliptic cross sections. Returns index offsets for a z range. */
  loft(stations: readonly Station[], around: number, step: number, offset: Vec3 = [0, 0, 0]) {
    const rows = stations.map((s) => [...s.slice(0, 6), s[6] ?? 0] as number[])
    const ts = [0]
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1]
      const b = rows[i]
      ts.push(ts[i - 1] + Math.hypot(b[0] - a[0], b[2] - a[2], b[3] - a[3], b[4] - a[4]) + 1e-4)
    }
    const list: number[][] = []
    for (let k = 0; k + 1 < ts.length; k++) {
      const n = Math.max(2, Math.round(((ts[k + 1] - ts[k]) / step) * this.q))
      for (let i = k ? 1 : 0; i <= n; i++) list.push(pchip(ts, rows, mix(ts[k], ts[k + 1], i / n), k))
    }
    // The end stations are points.
    for (const end of [list[0], list[list.length - 1]]) end[2] = end[3] = end[4] = 0
    const nu = this.seg(around, 8)
    const mid = list[list.length >> 1]
    const first = this.grid(
      nu,
      list.length - 1,
      (u, v) => {
        const [z, yc, w, up, down, e, lean] = list[v]
        const a = (u / nu) * 2 * Math.PI - Math.PI / 2
        const c = Math.cos(a)
        const s = Math.sin(a)
        const h = Math.sign(s) * Math.abs(s) ** (2 / e)
        const x =
          Math.abs(c) < 1e-9
            ? 0
            : w * Math.sign(c) * Math.abs(c) ** (2 / e) * (1 - lean * Math.max(0, h) ** 1.5)
        return [x + offset[0], yc + h * (h > 0 ? up : down) + offset[1], z + offset[2]]
      },
      [offset[0], mid[1] + offset[1], mid[0] + offset[2]],
      true,
    )
    const row = (z: number) =>
      Math.max(
        0,
        list.findIndex((r) => r[0] >= z),
      )
    return {
      first,
      slice: (z0: number, z1: number) =>
        [first + row(z0) * nu * 6, (row(z1) - row(z0)) * nu * 6] as const,
    }
  }

  /** Aerofoil body between sections; fore/aft parts are split at the hinge line. */
  panel(
    secs: readonly Section[],
    dir: Vec3,
    range: 'full' | 'fore' | 'aft',
    hinge: [Vec3, Vec3] | null,
    n: number,
  ) {
    const nu = this.seg(n, 8)
    const half = nu / 2
    const arc = Math.max(2, Math.round(nu / 8))
    const span = secs.length - 1
    const thick = (x: number) =>
      5 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1015 * x ** 4)
    const loops = secs.map((s, i) => {
      let xh = 1
      if (hinge) {
        // Hinge line parametrised by span so that it stays straight.
        const a = hinge[0]
        const b = hinge[1]
        const k = Math.abs(b[0] - a[0]) > Math.abs(b[1] - a[1]) ? 0 : 1
        xh = (mix(a[2], b[2], (s.p[k] - a[k]) / (b[k] - a[k] || 1)) - s.p[2]) / s.c
      }
      const pts: Vec3[] = []
      const put = (z: number, h: number) =>
        pts.push([s.p[0] + dir[0] * h, s.p[1] + dir[1] * h, s.p[2] + z])
      const camber = (x: number) => (s.m ?? 0) * s.c * 4 * x * (1 - x)
      for (let j = 0; j <= nu; j++) {
        const up = j <= half
        const k = up ? j : nu - j
        const sign = up ? 1 : -1
        if (range === 'aft') {
          const flat = half - arc
          if (k <= flat) {
            const x = 1 - (1 - xh) * (k / flat)
            put(x * s.c, camber(x) + sign * s.t * thick(x))
          } else {
            const a = ((k - flat) / arc) * (Math.PI / 2)
            const r = s.t * thick(xh)
            put(xh * s.c - r * Math.sin(a), camber(xh) + sign * r * Math.cos(a))
          }
        } else {
          const x = xh * (1 - k / half) ** 2
          put(x * s.c, camber(x) + sign * s.t * thick(x))
        }
      }
      return { pts, i }
    })
    const mid: Vec3 = [0, 0, 0]
    for (const l of loops)
      for (const p of l.pts) for (let k = 0; k < 3; k++) mid[k] += p[k] / (loops.length * (nu + 1))
    this.grid(nu, span, (u, v) => loops[v].pts[u], mid)
    this.grid(1, span, (u, v) => loops[v].pts[u ? nu : 0], mid)
    for (const v of [0, span]) this.grid(1, half, (u, k) => loops[v].pts[u ? nu - k : k], mid)
  }

  /**
   * Wing, tailplane or fin. `cuts` are movable surfaces between two span
   * positions with the hinge at the given chord fraction.
   */
  wing(
    secs: readonly Section[],
    dir: Vec3,
    n: number,
    cuts: readonly { a: number; b: number; h: number; part: number; mat?: number }[] = [],
    tip = 0.12,
  ) {
    const k = dir[0] ? 1 : 0
    const side = Math.sign(secs[secs.length - 1].p[k])
    const s = (q: Section) => q.p[k] * side
    const at = (x: number): Section => {
      let i = 0
      while (i < secs.length - 2 && s(secs[i + 1]) < x) i++
      const a = secs[i]
      const b = secs[i + 1]
      const t = (x - s(a)) / (s(b) - s(a))
      const l = (p: number, q: number) => mix(p, q, t)
      return {
        p: [l(a.p[0], b.p[0]), l(a.p[1], b.p[1]), l(a.p[2], b.p[2])],
        c: l(a.c, b.c),
        t: l(a.t, b.t),
        m: l(a.m ?? 0, b.m ?? 0),
      }
    }
    const span = (a: number, b: number) => {
      const list = [at(a)]
      const inner = secs.map(s).filter((x) => x > a + 0.01 && x < b - 0.01)
      let last = a
      for (const x of [...inner, b]) {
        const m = Math.max(1, Math.round((x - last) * this.q * 0.7))
        for (let i = 1; i <= m; i++) list.push(at(mix(last, x, i / m)))
        last = x
      }
      return list
    }
    const end = s(secs[secs.length - 1])
    let from = s(secs[0])
    for (const c of cuts) {
      if (c.a > from + 0.01) this.panel(span(from, c.a), dir, 'full', null, n)
      const point = (x: number): Vec3 => {
        const q = at(x)
        const m = (q.m ?? 0) * q.c * 4 * c.h * (1 - c.h)
        return [q.p[0] + dir[0] * m, q.p[1] + dir[1] * m, q.p[2] + c.h * q.c]
      }
      const line: [Vec3, Vec3] = [point(c.a), point(c.b)]
      const [part, mat] = [this.part, this.mat]
      this.panel(span(c.a, c.b), dir, 'fore', line, n)
      this.part = c.part
      this.mat = c.mat ?? mat
      this.panel(span(c.a + 0.008, c.b - 0.008), dir, 'aft', line, n * 0.7)
      const axis = normalize(sub(line[1], line[0]))
      if (axis[k] < 0) for (let i = 0; i < 3; i++) axis[i] *= -1
      this.hinges[c.part] ??= { origin: line[0], axis }
      this.part = part
      this.mat = mat
      from = c.b
    }
    // Rounded tip: chord and thickness follow a quarter ellipse.
    const list = end > from + 0.01 ? span(from, end) : [at(end)]
    const e = at(end)
    const d = at(end - 0.1)
    const steps = this.seg(5, 4)
    for (let i = 1; i <= steps; i++) {
      const a = (i / steps) * (Math.PI / 2) * 0.985
      const grow = Math.sin(a) * tip
      const f = Math.cos(a)
      const c = e.c * (0.55 + 0.45 * f)
      const l = (p: number, q: number) => q + (q - p) * grow * 10
      list.push({
        p: [l(d.p[0], e.p[0]), l(d.p[1], e.p[1]), e.p[2] + (e.c - c) * 0.62],
        c,
        t: e.t * Math.max(f, 0.03),
        m: e.m,
      })
    }
    this.panel(list, dir, 'full', null, n)
  }

  /** Surface of revolution about x or z through o; [along, radius] pairs, split at sharp corners. */
  lathe(o: Vec3, axis: 'x' | 'z', around: number, profile: readonly (readonly [number, number])[]) {
    const nu = this.seg(around, 8)
    const runs: (readonly [number, number])[][] = [[profile[0]]]
    for (let i = 1; i < profile.length; i++) {
      const run = runs[runs.length - 1]
      run.push(profile[i])
      if (i + 1 < profile.length) {
        const a = Math.atan2(profile[i][1] - profile[i - 1][1], profile[i][0] - profile[i - 1][0])
        const b = Math.atan2(profile[i + 1][1] - profile[i][1], profile[i + 1][0] - profile[i][0])
        if (Math.cos(a - b) < 0.62) runs.push([profile[i]])
      }
    }
    for (const run of runs)
      this.grid(
        nu,
        run.length - 1,
        (u, v) => {
          const a = (u / nu) * 2 * Math.PI
          const [l, r] = run[v]
          const c = Math.cos(a) * r
          const s = Math.sin(a) * r
          return axis === 'z' ? [o[0] + c, o[1] + s, o[2] + l] : [o[0] + l, o[1] + c, o[2] + s]
        },
        1,
        true,
      )
  }

  /** Elliptic tube along a path; `flat` is the direction of the first radius. */
  sweep(path: readonly Vec3[], radii: readonly Radius[], around: number, flat: Vec3 = [0, 0, 1]) {
    const nu = this.seg(around, 6)
    const last = path.length - 1
    const frames = path.map((p, i) => {
      const t = normalize(sub(path[Math.min(last, i + 1)], path[Math.max(0, i - 1)]))
      const b = normalize(cross([0, 0, 0], t, flat))
      return { p, a: cross([0, 0, 0], b, t), b, r: radii[Math.min(i, radii.length - 1)] }
    })
    const rows = [{ ...frames[0], r: 0 as Radius }, ...frames, { ...frames[last], r: 0 as Radius }]
    const mid: Vec3 = [0, 1, 2].map((k) => (path[0][k] + path[last][k]) / 2) as Vec3
    this.grid(
      nu,
      rows.length - 1,
      (u, v) => {
        const { p, a, b, r } = rows[v]
        const [ra, rb] = typeof r === 'number' ? [r, r] : r
        const t = (u / nu) * 2 * Math.PI
        const c = Math.cos(t) * ra
        const s = Math.sin(t) * rb
        return [p[0] + a[0] * c + b[0] * s, p[1] + a[1] * c + b[1] * s, p[2] + a[2] * c + b[2] * s]
      },
      mid,
      true,
    )
  }

  /** Propeller blade pointing along the angle in the xy plane. */
  blade(hub: Vec3, angle: number, rows: readonly (readonly [number, number, number])[]) {
    const nu = this.seg(10, 8)
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    const list = [
      [rows[0][0], 0, rows[0][2]] as const,
      ...rows,
      [rows[rows.length - 1][0] + 0.004, 0, rows[rows.length - 1][2]] as const,
    ]
    this.grid(
      nu,
      list.length - 1,
      (u, v) => {
        const [r, chord, twist] = list[v]
        const a = (u / nu) * 2 * Math.PI
        const x = (Math.cos(a) * chord) / 2
        const y = Math.sin(a) * chord * mix(0.3, 0.05, Math.min(1, v / 4))
        const t = x * Math.cos(twist) - y * Math.sin(twist)
        const z = x * Math.sin(twist) + y * Math.cos(twist)
        return [hub[0] + c * r - s * t, hub[1] + s * r + c * t, hub[2] - z]
      },
      [hub[0] + c * rows[rows.length >> 1][0], hub[1] + s * rows[rows.length >> 1][0], hub[2]],
      true,
    )
  }
}

/** Sample distances of the occlusion cones in cells. */
const REACH = [2.7, 4.6, 7.8]

/**
 * Packs the mesh and bakes ambient occlusion with short cones through a
 * blurred occupancy volume.
 */
export function pack(b: Builder, glazing: readonly [number, number]): MeshData {
  const { pos, nrm, tag, idx } = b
  const count = pos.length / 3
  const lo: Vec3 = [1e9, 1e9, 1e9]
  const hi: Vec3 = [-1e9, -1e9, -1e9]
  for (let i = 0; i < pos.length; i++) {
    lo[i % 3] = Math.min(lo[i % 3], pos[i])
    hi[i % 3] = Math.max(hi[i % 3], pos[i])
  }
  const cell = Math.max(hi[0] - lo[0], hi[2] - lo[2]) / 76
  const [nx, ny, nz] = [0, 1, 2].map((k) => Math.ceil((hi[k] - lo[k]) / cell) + 9)
  let volume = new Float32Array(nx * ny * nz)
  const grid = (v: number, k: number) => (v - lo[k]) / cell + 4
  const far = (a: number, b: number) =>
    Math.hypot(pos[a] - pos[b], pos[a + 1] - pos[b + 1], pos[a + 2] - pos[b + 2])
  for (let i = 0; i < idx.length; i += 3) {
    const part = tag[idx[i] * 2 + 1]
    if (part >= PART.prop) continue
    // Start at the corner opposite the longest edge, so that slivers need few samples.
    let p = idx[i] * 3
    let q = idx[i + 1] * 3
    let r = idx[i + 2] * 3
    for (let k = 0; k < 2 && !(far(q, r) >= far(p, q) && far(q, r) >= far(p, r)); k++)
      [p, q, r] = [q, r, p]
    const nu = Math.ceil((far(p, q) / cell) * 1.5) || 1
    const nv = Math.ceil((far(p, r) / cell) * 1.5) || 1
    const o0 = pos[p]
    const o1 = pos[p + 1]
    const o2 = pos[p + 2]
    for (let u = 0; u <= nu; u++)
      for (let v = 0; v <= nv * (1 - u / nu); v++) {
        const s = u / nu
        const t = v / nv
        const x = Math.round(grid(o0 + (pos[q] - o0) * s + (pos[r] - o0) * t, 0))
        const y = Math.round(grid(o1 + (pos[q + 1] - o1) * s + (pos[r + 1] - o1) * t, 1))
        const z = Math.round(grid(o2 + (pos[q + 2] - o2) * s + (pos[r + 2] - o2) * t, 2))
        volume[x + nx * (y + ny * z)] = 1
      }
  }
  for (const d of [1, nx, nx * ny]) {
    const out = new Float32Array(volume.length)
    for (let i = d; i < volume.length - d; i++)
      out[i] = volume[i] * 0.5 + (volume[i - d] + volume[i + d]) * 0.25
    volume = out
  }
  const nxy = nx * ny
  const sample = (x: number, y: number, z: number) => {
    const i = Math.floor(x)
    const j = Math.floor(y)
    const k = Math.floor(z)
    if (i < 0 || j < 0 || k < 0 || i > nx - 2 || j > ny - 2 || k > nz - 2) return 0
    const f = x - i
    const g = y - j
    const o = i + nx * j + nxy * k
    const p = o + nxy
    const near = mix(mix(volume[o], volume[o + 1], f), mix(volume[o + nx], volume[o + nx + 1], f), g)
    const far = mix(mix(volume[p], volume[p + 1], f), mix(volume[p + nx], volume[p + nx + 1], f), g)
    return mix(near, far, z - k)
  }
  // One cone along the normal and six around it.
  const cones = Array.from({ length: 7 }, (_, d) => {
    const a = (d * Math.PI) / 3
    return d < 6 ? [0.6, 0.8 * Math.cos(a), 0.8 * Math.sin(a), 0.6] : [1, 0, 0, 1]
  })
  const vertices = new ArrayBuffer(count * STRIDE)
  const f32 = new Float32Array(vertices)
  const i16 = new Int16Array(vertices)
  const u8 = new Uint8Array(vertices)
  for (let i = 0; i < count; i++) {
    const n: Vec3 = [nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]]
    const t = normalize(cross([0, 0, 0], n, Math.abs(n[1]) > 0.7 ? [1, 0, 0] : [0, 1, 0]))
    const s = cross([0, 0, 0], n, t)
    const x = grid(pos[i * 3], 0)
    const y = grid(pos[i * 3 + 1], 1)
    const z = grid(pos[i * 3 + 2], 2)
    let open = 0
    for (const [f, c, e, weight] of cones) {
      const dx = n[0] * f + t[0] * c + s[0] * e
      const dy = n[1] * f + t[1] * c + s[1] * e
      const dz = n[2] * f + t[2] * c + s[2] * e
      let light = weight
      for (const r of REACH) light *= 1 - Math.min(1, sample(x + dx * r, y + dy * r, z + dz * r) * 0.9)
      open += light
    }
    f32.set([pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]], i * 6)
    i16.set(
      [n[0] * 32767, n[1] * 32767, n[2] * 32767, (0.25 + 0.75 * (open / 4.6)) * 32767],
      i * 12 + 6,
    )
    u8.set([tag[i * 2], tag[i * 2 + 1]], i * STRIDE + 20)
  }
  return { vertices, indices: new Uint16Array(idx), hinges: b.hinges, glazing }
}
