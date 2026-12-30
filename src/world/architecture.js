// swissBUILDINGS3D splits a building over several material primitives. Join
// those by _BATCHID before deriving a local coordinate system and floor heights.
import { add, sub, mul, norm, cross } from '../engine/math.js'
import { districtStyle } from './street-windows.js'
import { towerAnchor } from './old-town.js'
import { considerWall, veranda } from './chalet.js'
export function buildingSeed(key) {
  let h = 2166136261
  for (const c of String(key)) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

export function architecture(points, indices, table, source, grid) {
  const buildings = new Map()
  let lastId = NaN,
    lastB = null
  for (let i = 0; i < points.length; i += 4) {
    const id = points[i + 3]
    let b = id === lastId ? lastB : buildings.get(id)
    if (!b) {
      b = { lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity], area: 0 }
      buildings.set(id, b)
    }
    lastId = id
    lastB = b
    const px = points[i],
      py = points[i + 1],
      pz = points[i + 2]
    const lo = b.lo,
      hi = b.hi
    if (px < lo[0]) lo[0] = px
    if (px > hi[0]) hi[0] = px
    if (py < lo[1]) lo[1] = py
    if (py > hi[1]) hi[1] = py
    if (pz < lo[2]) lo[2] = pz
    if (pz > hi[2]) hi[2] = pz
  }
  for (const [id, b] of buildings) {
    const key =
      table.EGID?.[id] > 0
        ? table.EGID[id]
        : table.UUID?.[id] || table['gml:id']?.[id] || source + '#' + id
    const seed = buildingSeed(key)
    const { lo, hi } = b
    const height = Number(table.GESAMTHOEHE?.[id])
    const rise = Number(table.DACH_MAX?.[id]) - Number(table.DACH_MIN?.[id])
    // Measured heights use the local vertical datum, the mesh is ellipsoidal.
    // Only use differences between values from the same datum.
    const base = height > 1 && height < hi[1] - lo[1] + 1 ? hi[1] - height : lo[1]
    const eave = rise >= 0 && rise < hi[1] - base - 1 ? hi[1] - rise : hi[1]
    b.info = [
      seed,
      base,
      eave,
      Math.sqrt((hi[0] - lo[0]) * (hi[2] - lo[2])),
      (lo[0] + hi[0]) * 0.5,
      (lo[2] + hi[2]) * 0.5,
    ]
    b.kind = districtStyle(grid, b.info[4], b.info[5], hi[1] - base)
    const tower = towerAnchor(grid, b.info[4], b.info[5], hi[1])
    if (tower) {
      b.info[1] = tower.clock
      b.info[4] = tower.x
      b.info[5] = tower.z
      b.kind = tower.kind
    }
  }
  const vertices = []
  lastId = NaN
  lastB = null
  for (let i = 0; i < points.length; i += 4) {
    const id = points[i + 3]
    const b = id === lastId ? lastB : buildings.get(id)
    lastId = id
    lastB = b
    const info = b.info
    vertices.push(
      points[i],
      points[i + 1],
      points[i + 2],
      info[0],
      info[1],
      info[2],
      info[3],
      info[4],
      info[5],
      b.kind ?? 0,
    )
  }

  // Use the incenter and inscribed radius of a real roof triangle. This
  // keeps the entire footprint of each additional solid on its roof facet.
  for (let i = 0; i < indices.length; i += 3) {
    const a4 = indices[i] * 4,
      b4 = indices[i + 1] * 4,
      c4 = indices[i + 2] * 4
    const group = buildings.get(points[a4 + 3])
    if (group.kind > 0) continue
    if (group.info[3] < 7 || group.hi[1] - group.info[1] < 4) continue
    const ay = points[a4 + 1],
      by = points[b4 + 1],
      cy = points[c4 + 1]
    const y = (ay + by + cy) / 3
    const nearRoof = y >= group.hi[1] - 6 && y >= group.info[2] - 0.6
    if (!nearRoof && (group.kind || group.hi[1] - group.info[2] < 0.63)) continue
    const ax = points[a4],
      az = points[a4 + 2],
      bx = points[b4],
      bz = points[b4 + 2],
      cx = points[c4],
      cz = points[c4 + 2]
    const ux = bx - ax,
      uy = by - ay,
      uz = bz - az
    const vx = cx - ax,
      vy = cy - ay,
      vz = cz - az
    const nx = uy * vz - uz * vy,
      ny = uz * vx - ux * vz,
      nz = ux * vy - uy * vx
    const area = Math.abs(ny)
    if (area < 0.021 * Math.hypot(nx, nz)) considerWall(group, [ax, ay, az], [bx, by, bz], [cx, cy, cz])
    if (!nearRoof || group.info[0] < 0.18) continue
    if (area <= Math.max(group.area, 19) || area < 0.69 * Math.hypot(nx, ny, nz)) continue
    const la = Math.hypot(bx - cx, by - cy, bz - cz),
      lb = Math.hypot(vx, vy, vz),
      lc = Math.hypot(ux, uy, uz),
      sum = la + lb + lc
    const radius = area / sum
    if (radius < 0.85) continue
    const invSum = 1 / sum
    const center = [
      (ax * la + bx * lb + cx * lc) * invSum,
      (ay * la + by * lb + cy * lc) * invSum,
      (az * la + bz * lb + cz * lc) * invSum,
    ]
    const sign = Math.sign(ny)
    const normal = norm([nx * sign, ny * sign, nz * sign])
    const axis = norm(lc > lb ? [ux, uy, uz] : [vx, vy, vz])
    group.area = area
    group.roof = { center, radius, normal, axis }
  }
  let verandas = 0
  for (const { info, roof, wall } of buildings.values()) {
    if (!roof && !wall) continue
    function block(origin, x, z, y, kind) {
      const base = vertices.length / 10
      for (let k = 0; k < 8; k++) {
        const p = add(
          add(origin, mul(x, k & 1 ? 1 : -1)),
          add(mul(z, k & 2 ? 1 : -1), mul(y, k & 4 ? 1 : 0)),
        )
        vertices.push(...p, ...info, kind)
      }
      for (const [a, b, c, d] of [
        [4, 5, 6, 7],
        [0, 1, 4, 5],
        [1, 3, 5, 7],
        [3, 2, 7, 6],
        [2, 0, 6, 4],
      ])
        indices.push(base + a, base + b, base + c, base + b, base + d, base + c)
      if (kind >= 16) indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3)
    }
    if (wall && verandas < 30) {
      veranda(info, wall, block)
      verandas++
    }
    if (!roof) continue
    const { center, radius, normal, axis } = roof
    if (normal[1] > 0.997 || info[0] > 0.81) {
      const w = Math.min(2.95, radius * 0.68),
        rooflight = info[0] > 0.58
      block(
        sub(center, mul(normal, 0.12)),
        mul(axis, w),
        mul(cross(normal, axis), w * 0.62),
        mul(normal, rooflight ? 0.36 : 0.87),
        rooflight ? 2 : 3,
      )
    } else {
      const x = mul(norm([axis[0], 0, axis[2]]), 0.35)
      const z = [-x[2] * 0.73, 0, x[0] * 0.73]
      const h = 1.08 + info[0] * 0.91
      block(sub(center, [0, 0.65, 0]), x, z, [0, h + 0.65, 0], 1)
      block(add(center, [0, h, 0]), mul(x, 1.24), mul(z, 1.31), [0, 0.14, 0], 3)
      if (info[0] > 0.35) {
        for (const side of [-1, 1]) {
          const p = add(add(center, [0, h + 0.14, 0]), mul(x, 0.505 * side))
          block(p, mul(x, 0.286), mul(z, 0.41), [0, 0.294, 0], 1)
          block(add(p, [0, 0.284, 0]), mul(x, 0.35), mul(z, 0.474), [0, 0.07, 0], 3)
        }
      }
    }
  }
  return {
    vertices: new Float32Array(vertices),
    indices: new Uint32Array(indices),
    count: buildings.size,
  }
}
