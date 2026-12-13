import { banks } from './promenade.js'
import { profile, riverFrame, spans, waterLevel } from './limmat.js'

// Bridge solids share the building vertex format, so the main, mirror,
// shadow and collision passes all see the same deck and open arches.
export function bridgeGeometry(grid, b) {
  const { x, z, k } = riverFrame(grid)
  const v = [],
    t = []
  const road = b === spans[1],
    r = b.width / 2,
    L = b.length
  const pt = (s, h, u) => [
    x + k * (b.start[0] + s * b.cos - u * b.sin),
    h + profile(b, s),
    z + b.start[1] + s * b.sin + u * b.cos,
  ]
  // 8 granite, 9 trim, 10 iron, 11 paving, 12 light, 13 asphalt, 14 paint.
  const face = (kind, ...points) => {
    const n = v.length / 10
    for (const [s, h, u] of points) {
      const [a, y, c] = pt(s, h, u)
      v.push(a, y, c, 0.4, waterLevel, 0, 0, a - s, c - u, kind)
    }
    t.push(n, n + 1, n + 2, n, n + 2, n + 3)
  }
  const beam = (s, e, lo, hi, left, right, m, lo2 = lo, hi2 = hi) => {
    for (const u of [left, right]) face(m, [s, lo, u], [s, hi, u], [e, hi2, u], [e, lo2, u])
    for (const [a, b] of [
      [lo, lo2],
      [hi, hi2],
    ])
      face(m, [s, a, left], [e, b, left], [e, b, right], [s, a, right])
    for (const [at, a, b] of [
      [s, lo, hi],
      [e, lo2, hi2],
    ])
      face(m, [at, a, left], [at, b, left], [at, b, right], [at, a, right])
  }
  const pitch = L / b.arches
  for (let i = 0; i <= b.arches; i++) {
    const s = i * pitch
    beam(s - 0.86, s + 0.86, -6, -0.42, -r - 0.12, r + 0.12, 8)
    beam(s - 1, s + 1, -4.9, -3, -r - 0.33, r + 0.33, 9)
    if (i === b.arches) break
    const underside = (u) => -0.98 - (road ? 1.22 : 2.57) * Math.pow(2 * u - 1, 2)
    const step = pitch / 16
    for (let j = 0; j < 16; j++) {
      const a = s + j * step,
        e = a + step,
        lo = underside(j / 16),
        end = underside((j + 1) / 16)
      face(8, [a, lo, -r], [e, end, -r], [e, end, r], [a, lo, r])
      for (const d of [-1, 1]) {
        const u = d * r
        face(8, [a, lo, u], [e, end, u], [e, -0.4, u], [a, -0.4, u])
        face(
          j % 2 ? 9 : 8,
          [a, lo, u + d * 0.026],
          [e, end, u + d * 0.026],
          [e, end + 0.38, u + d * 0.026],
          [a, lo + 0.38, u + d * 0.026],
        )
      }
    }
    const e = s + pitch
    beam(s, e, -0.44, 0, -r - 0.19, r + 0.19, road ? 13 : 11)
    for (const d of [-1, 1]) {
      const u = d * (r - 0.21)
      const inner = d * (r - (road ? 3.45 : 2.2))
      beam(s, e, -0.18, 0.126, inner, d * (r + 0.21), 9)
      beam(s, e, 0.126, 0.32, u - 0.155, u + 0.155, 8)
      for (const h of [0.62, 1.08]) beam(s, e, h, h + 0.06, u - 0.059, u + 0.059, 10)
      const count = Math.ceil(pitch / 1.44)
      for (let j = 0; j < count; j++) {
        const at = s + (j * pitch) / count
        beam(at - 0.051, at + 0.051, 0.32, 1.1, u - 0.067, u + 0.067, 10)
      }
      if (road) {
        // Suspension cable at each mast, contact wire at the pantograph.
        const rail = d * 1.444
        beam(s, e, 5.608, 5.644, rail - 0.022, rail + 0.022, 10)
        beam(s, e, 6.16, 6.19, rail - 0.018, rail + 0.018, 10)
        beam(s - 0.03, s + 0.03, 6.12, 6.17, 0, u, 10)
        for (let k = 0; k < 4; k++) {
          const at = s + (pitch * k) / 4
          beam(at - 0.017, at + 0.017, 5.606, 6.18, rail - 0.017, rail + 0.017, 10)
        }
        for (const offset of [0.68, 2.12])
          beam(s, e, 0.024, 0.067, d * offset, d * (offset + 0.088), 10)
        beam(s, e, 0.015, 0.027, d * 3.21, d * 3.31, 14)
        for (let j = 0; j < 5; j++)
          beam(s + (pitch * j) / 5, s + (pitch * j) / 5 + 2.75, 0.016, 0.027, d * 6.95, d * 7.1, 14)
      }
    }
  }
  if (road) {
    // Carry the track and the painted surface past the ends of the bridge.
    for (const sign of [-1, 1]) {
      const a = sign < 0 ? 0 : L
      const end = a + sign * (sign < 0 ? 47 : 33)
      const lift = b.height + (sign < 0 ? 0.51 : 0.21) - profile(b, end)
      beam(a, end, -1, 0, -r, r, 13, lift - 1, lift)
      for (const d of [-1, 1]) {
        beam(a, end, 0, 0.118, d * (r - 3.45), d * r, 9, lift, lift + 0.118)
        for (const t of [0.68, 2.12])
          beam(a, end, 0.024, 0.067, d * t, d * (t + 0.088), 10, lift + 0.024, lift + 0.067)
        beam(a, end, 0.014, 0.03, d * 3.21, d * 3.31, 14, lift + 0.014, lift + 0.03)
        beam(a, end, 5.608, 5.644, d * 1.444 - 0.022, d * 1.444 + 0.022, 10, lift + 5.608, lift + 5.644)
        beam(
          end - 0.12,
          end + 0.12,
          lift - 1,
          lift + 6.32,
          d * (r - 1) - 0.104,
          d * (r - 1) + 0.104,
          10,
        )
        beam(end - 0.041, end + 0.041, lift + 5.65, lift + 5.703, 0, d * (r - 1), 10)
      }
    }
  }
  for (const side of [-1, 1]) {
    const u = side * (r - 0.21)
    for (let i = 0; i <= b.arches; i++) {
      const s = pitch * i
      const post = (w, lo, hi, m) => beam(s - w, s + w, lo, hi, u - w, u + w, m)
      post(0.52, 0.13, 1.14, 8)
      post(0.59, 1.14, 1.27, 9)
      post(0.145, 1.27, 1.78, 10)
      const h = road ? 7.36 : 4.66
      post(0.075, 1.78, h, 10)
      post(0.36, h - 0.12, h + 0.02, 10)
      post(0.264, h + 0.02, h + 0.65, 12)
      post(0.35, h + 0.65, h + 0.74, 10)
      post(0.166, h + 0.74, h + 0.91, 10)
    }
  }
  if (!road) {
    // Continue the stone footways past the abutments, across the quay lanes.
    for (const side of [-1, 1]) {
      const start = side < 0 ? 0 : L
      const end = start + side * (side < 0 ? 18 : 15)
      const lift = b.height + (side < 0 ? 0.19 : -0.46) - profile(b, end)
      beam(start, end, -1.24, 0, -r, r, 11, lift - 1.24, lift)
      for (const d of [-1, 1]) {
        beam(start, end, 0, 0.126, d * (r - 2.2), d * r, 9, lift, lift + 0.126)
      }
    }
  }
  // The photographed shore stretches vertically on the river banks.
  // Cap the steep sections with stone.
  if (!road) {
    const bank = (x1, z1, x2, z2, h1, h2) => {
      const length = Math.hypot(x2 - x1, z2 - z1)
      const cos = (x2 - x1) / length,
        sin = (z2 - z1) / length
      const point = (a, u, h) => {
        const dx = x1 + a * cos - u * sin - b.start[0],
          dz = z1 + a * sin + u * cos - b.start[1]
        const s = dx * b.cos + dz * b.sin
        return [s, h - profile(b, s), dz * b.cos - dx * b.sin]
      }
      const box = (s, e, l, r, lo, hi, m, low2 = lo, high2 = hi) => {
        for (const u of [l, r])
          face(m, point(s, u, lo), point(e, u, low2), point(e, u, high2), point(s, u, hi))
        face(m, point(s, l, hi), point(s, r, hi), point(e, r, high2), point(e, l, high2))
        for (const [at, a, b] of [
          [s, lo, hi],
          [e, low2, high2],
        ])
          face(m, point(at, l, a), point(at, r, a), point(at, r, b), point(at, l, b))
      }
      box(0, length, -0.82, 0.82, 403, h1, 8, 403, h2)
      box(0, length, -0.97, 0.97, h1, h1 + 0.24, 9, h2, h2 + 0.24)
      const land = x1 < -70 ? 1 : -1
      box(-0.24, length + 0.24, land * 0.77, land * 6.16, h1 - 1.4, h1 + 0.15, 11, h2 - 1.4, h2 + 0.15)
      box(-0.24, length + 0.24, land * 5.95, land * 6.28, h1 - 0.26, h1 + 0.24, 9, h2 - 0.26, h2 + 0.24)
      // Slope the service lane, flush drain and kerb to the tops of
      // the pavement. Extend the outer rail around the bridge approaches.
      const edge = (lo, hi) => [Math.min(lo * land, hi * land), Math.max(lo * land, hi * land)]
      box(-0.28, length + 0.28, ...edge(6.23, 11.86), h1 - 0.52, h1 + 0.08, 13, h2 - 0.52, h2 + 0.08)
      box(-0.22, length + 0.22, ...edge(6.26, 6.47), h1 + 0.07, h1 + 0.1, 10, h2 + 0.07, h2 + 0.1)
      box(-0.19, length + 0.19, ...edge(11.86, 15.92), h1 - 0.74, h1 + 0.18, 11, h2 - 0.74, h2 + 0.18)
      const top = (s) => h1 + ((h2 - h1) * s) / length + 0.15
      for (let s = 12; s < length - 9; s += 32) {
        const h = top(s)
        const l = land * 1.55
        box(s - 0.17, s + 0.17, l - 0.17, l + 0.17, h - 0.12, h + 0.54, 10)
        box(s - 0.063, s + 0.063, l - 0.063, l + 0.063, h + 0.53, h + 3.95, 10)
        box(s - 0.21, s + 0.21, l - 0.21, l + 0.21, h + 3.89, h + 4.02, 10)
        box(s - 0.175, s + 0.175, l - 0.175, l + 0.175, h + 4.02, h + 4.46, 12)
        for (const d of [-1, 1])
          for (const e of [-1, 1])
            box(
              s + d * 0.173 - 0.017,
              s + d * 0.173 + 0.017,
              l + e * 0.173 - 0.017,
              l + e * 0.173 + 0.017,
              h + 4.02,
              h + 4.46,
              10,
            )
        box(s - 0.26, s + 0.26, l - 0.26, l + 0.26, h + 4.46, h + 4.55, 10)
        box(s - 0.09, s + 0.09, l - 0.09, l + 0.09, h + 4.54, h + 4.71, 10)
        const seat = s + 4,
          base = top(seat)
        for (const at of [seat - 0.79, seat + 0.79])
          box(at - 0.045, at + 0.045, ...edge(4.72, 5.3), base - 0.09, base + 0.45, 10)
        for (let k = 0; k < 4; k++) {
          const b = 4.69 + 0.156 * k
          box(seat - 1.12, seat + 1.12, ...edge(b, b + 0.136), base + 0.44, base + 0.51, 15)
        }
        for (const at of [seat - 0.78, seat + 0.78])
          box(at - 0.048, at + 0.048, ...edge(5.25, 5.32), base + 0.44, base + 1.04, 10)
        for (const y of [0.68, 0.84])
          box(seat - 1.12, seat + 1.12, ...edge(5.2, 5.26), base + y, base + y + 0.136, 15)
      }
      for (let s = 2; s < length - 1; s += 6) {
        const h = h1 + ((h2 - h1) * s) / length + 0.24
        box(s - 0.12, s + 0.12, -0.14, 0.14, h, h + 0.46, 10)
      }
    }
    for (const line of banks) {
      for (let i = 1; i < line.length; i++) {
        const [x, z, h] = line[i - 1],
          [u, v, w] = line[i]
        bank(x, z, u, v, h, w)
      }
    }
  }
  return { vertices: new Float32Array(v), indices: new Uint32Array(t) }
}
