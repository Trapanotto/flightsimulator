import { add, sub, mul, norm, dot, cross, orient, clamp } from '../engine/math.js'

// Keep just the render mesh's metre coordinates and original index array.
// Small blocks of consecutive Draco triangles have spatial coherence.
const block = 24 * 3
export function solid(vertices, indices, stride = 10) {
  const xyz = new Float32Array((vertices.length / stride) * 3)
  for (let i = 0, j = 0; i < vertices.length; i += stride) {
    xyz[j++] = vertices[i]
    xyz[j++] = vertices[i + 1]
    xyz[j++] = vertices[i + 2]
  }
  const bounds = new Float32Array((1 + Math.ceil(indices.length / block)) * 6)
  let g0 = Infinity,
    g1 = Infinity,
    g2 = Infinity,
    g3 = -Infinity,
    g4 = -Infinity,
    g5 = -Infinity
  for (let start = 0, b = 6; start < indices.length; start += block, b += 6) {
    const last = Math.min(indices.length, start + block)
    let b0 = Infinity,
      b1 = Infinity,
      b2 = Infinity,
      b3 = -Infinity,
      b4 = -Infinity,
      b5 = -Infinity
    for (let i = start; i < last; i++) {
      const j = 3 * indices[i]
      const x = xyz[j],
        y = xyz[j + 1],
        z = xyz[j + 2]
      if (x < b0) b0 = x
      if (x > b3) b3 = x
      if (y < b1) b1 = y
      if (y > b4) b4 = y
      if (z < b2) b2 = z
      if (z > b5) b5 = z
    }
    bounds[b] = b0
    bounds[b + 1] = b1
    bounds[b + 2] = b2
    bounds[b + 3] = b3
    bounds[b + 4] = b4
    bounds[b + 5] = b5
    if (b0 < g0) g0 = b0
    if (b1 < g1) g1 = b1
    if (b2 < g2) g2 = b2
    if (b3 > g3) g3 = b3
    if (b4 > g4) g4 = b4
    if (b5 > g5) g5 = b5
  }
  bounds[0] = g0
  bounds[1] = g1
  bounds[2] = g2
  bounds[3] = g3
  bounds[4] = g4
  bounds[5] = g5
  return { xyz, indices, bounds }
}

export function close(bounds, p, d, i = 0) {
  return (
    Math.abs(p[1] - (bounds[i + 1] + bounds[i + 4]) * 0.5) <=
      d + (bounds[i + 4] - bounds[i + 1]) * 0.5 &&
    p[0] >= bounds[i] - d &&
    p[0] <= bounds[i + 3] + d &&
    p[2] >= bounds[i + 2] - d &&
    p[2] <= bounds[i + 5] + d
  )
}

export function collectTriangles(out, mesh, origin, r, name) {
  const { xyz, indices, bounds } = mesh
  if (!close(bounds, origin, r)) return
  for (let i = 6, start = 0; i < bounds.length; i += 6, start += block) {
    if (!close(bounds, origin, r, i)) continue
    const last = Math.min(indices.length, start + block)
    for (let j = start; j < last; j += 3) {
      const a = 3 * indices[j],
        b = 3 * indices[j + 1],
        c = 3 * indices[j + 2]
      let k = 0
      for (; k < 3; k++) {
        if (
          Math.min(xyz[a + k], xyz[b + k], xyz[c + k]) > origin[k] + r ||
          Math.max(xyz[a + k], xyz[b + k], xyz[c + k]) < origin[k] - r
        )
          break
      }
      if (k === 3)
        triangle(
          out,
          [xyz[a], xyz[a + 1], xyz[a + 2]],
          [xyz[b], xyz[b + 1], xyz[b + 2]],
          [xyz[c], xyz[c + 1], xyz[c + 2]],
          name,
        )
    }
  }
}

function triangle(out, a, b, c, name) {
  const lo = [Math.min(a[0], b[0], c[0]), Math.min(a[1], b[1], c[1]), Math.min(a[2], b[2], c[2])]
  const hi = [Math.max(a[0], b[0], c[0]), Math.max(a[1], b[1], c[1]), Math.max(a[2], b[2], c[2])]
  out.push({ a, b, c, lo, hi, name })
}

export function solidBox(out, name, center, axes, w, h, d) {
  const p = []
  for (let k = 0; k < 8; k++)
    p.push(
      add(
        center,
        orient(axes, [k & 1 ? w / 2 : -w / 2, k & 2 ? h / 2 : -h / 2, k & 4 ? d / 2 : -d / 2]),
      ),
    )
  for (const [a, b, c, d] of [
    [0, 1, 2, 3],
    [4, 5, 6, 7],
    [0, 2, 4, 6],
    [1, 3, 5, 7],
    [0, 1, 4, 5],
    [2, 3, 6, 7],
  ]) {
    triangle(out, p[a], p[b], p[c], name)
    triangle(out, p[c], p[b], p[d], name)
  }
}

const axes = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]
// Swept separating axis test, in the local frame of the moving component.
// The allowed times must overlap on all 13 triangle vs box axes.
export function sweepBox(a, b, c, half, v, maxTime = 1) {
  let enter = -Infinity,
    leave = maxTime,
    normal = null
  function test(axis) {
    const x = dot(axis, a),
      y = dot(axis, b),
      z = dot(axis, c)
    const r = Math.abs(axis[0]) * half[0] + Math.abs(axis[1]) * half[1] + Math.abs(axis[2]) * half[2]
    let lo = Math.min(x, y, z) - r,
      hi = Math.max(x, y, z) + r
    const rate = dot(axis, v)
    if (Math.abs(rate) < 1e-9) return lo <= 0 && hi >= 0
    lo /= rate
    hi /= rate
    if (rate < 0) {
      const tmp = lo
      lo = hi
      hi = tmp
    }
    if (lo > enter) {
      enter = lo
      normal = rate > 0 ? mul(axis, -1) : axis
    }
    leave = Math.min(leave, hi)
    return leave >= Math.max(0, enter)
  }
  for (const axis of axes) if (!test(axis)) return
  const edges = [sub(b, a), sub(c, b), sub(a, c)]
  const face = cross(edges[0], edges[1])
  if (dot(face, face) < 1e-12 || !test(face)) return
  for (const e of edges) for (const axis of axes) if (!test(cross(e, axis))) return
  if (!normal || leave <= 0) return
  if (enter < 0) {
    // Allow motion out of a small penetration (tile appeared, pose changed).
    if (dot(face, a) * dot(face, v) <= 0) return
  }
  return { t: Math.max(0, enter), n: norm(normal) }
}

function closestPoint(a, b, c, p) {
  const x = sub(b, a),
    y = sub(c, a),
    v = sub(p, a)
  const xx = dot(x, x),
    yy = dot(y, y),
    xy = dot(x, y)
  const inv = 1 / (xx * yy - xy * xy)
  const u = (yy * dot(v, x) - xy * dot(v, y)) * inv,
    w = (xx * dot(v, y) - xy * dot(v, x)) * inv
  if (u >= 0 && w >= 0 && u + w <= 1) return add(a, add(mul(x, u), mul(y, w)))
  let q,
    dist = Infinity
  for (const [s, t] of [
    [a, b],
    [b, c],
    [c, a],
  ]) {
    const e = sub(t, s)
    const trial = add(s, mul(e, clamp(dot(sub(p, s), e) / dot(e, e))))
    const d = sub(p, trial)
    if (dot(d, d) < dist) {
      q = trial
      dist = dot(d, d)
    }
  }
  return q
}

const local = (dir, v) => [dot(dir.r, v), dot(dir.u, v), -dot(dir.f, v)]
export function sweep(triangles, pos, dir, offset, parts, margin = 0) {
  if (!triangles.length || dot(offset, offset) < 1e-16) return
  const speed = local(dir, offset)
  let best
  for (const part of parts) {
    const center = add(pos, orient(dir, part.center))
    const radius = part.radius + margin
    const end = add(center, offset)
    for (const tri of triangles) {
      let k = 0
      for (; k < 3; k++)
        if (
          tri.lo[k] > Math.max(center[k], end[k]) + radius ||
          tri.hi[k] < Math.min(center[k], end[k]) - radius
        )
          break
      if (k < 3) continue
      const a = local(dir, sub(tri.a, center)),
        b = local(dir, sub(tri.b, center)),
        c = local(dir, sub(tri.c, center))
      const hit = sweepBox(
        a,
        b,
        c,
        margin ? part.half.map((h) => h + margin) : part.half,
        speed,
        best?.t,
      )
      if (!hit || (best && hit.t >= best.t)) continue
      const target = add(center, mul(offset, hit.t))
      best = {
        t: hit.t,
        point: closestPoint(tri.a, tri.b, tri.c, target),
        normal: orient(dir, hit.n),
        name: part.name,
        obstacle: tri.name,
      }
    }
  }
  return best
}
