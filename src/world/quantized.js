import { clamp } from '../engine/math.js'

// Quantized Mesh 1.0 stores three delta-coded streams and high-water-mark indices.
// The shader expects texture coordinates measured from the north-west corner.
export function decodeTerrain(buffer, width, depth) {
  const dv = new DataView(buffer)
  const low = dv.getFloat32(24, true),
    high = dv.getFloat32(28, true)
  const n = dv.getUint32(88, true)
  if (!n || n > 500000 || 92 + 6 * n >= buffer.byteLength) throw Error('Ungültiges Geländemodell')
  const q = new Uint16Array(buffer, 92, n * 3)
  for (let j = 0; j < 3; j++) {
    let last = 0
    for (let i = j * n; i < (j + 1) * n; i++) {
      const a = q[i]
      last += (a >> 1) ^ -(a & 1)
      q[i] = last
    }
  }
  const Index = n > 65536 ? Uint32Array : Uint16Array
  let pos = 92 + 6 * n
  if (Index === Uint32Array) pos = (pos + 3) & ~3
  const count = dv.getUint32(pos, true) * 3
  const data = new Index(buffer, pos + 4, count)
  let top = 0
  for (let i = 0; i < count; i++) {
    const code = data[i]
    data[i] = top - code
    if (code === 0) top++
  }
  pos += 4 + data.byteLength
  const edges = []
  let extra = 0
  for (let k = 0; k < 4; k++) {
    const len = dv.getUint32(pos, true)
    const edge = new Index(buffer, pos + 4, len)
    pos += 4 + edge.byteLength
    edge.sort((a, b) => (k % 2 ? q[a] - q[b] : q[a + n] - q[b + n]))
    edges.push(edge)
    extra += len
  }
  const v = new Float32Array((n + extra) * 6)
  const indices = new (n + extra > 65535 ? Uint32Array : Uint16Array)(count + 6 * extra)
  indices.set(data)
  for (let i = 0; i < n; i++) {
    v[i * 6] = (q[i] / 32767) * width
    // The supplied heights already match Swiss airport elevations.
    v[i * 6 + 1] = low + ((high - low) * q[i + 2 * n]) / 32767
    v[i * 6 + 2] = (1 - q[i + n] / 32767) * depth
  }
  for (let i = 0; i < count; i += 3) {
    const a = data[i] * 6,
      b = data[i + 1] * 6,
      c = data[i + 2] * 6
    const bx = v[b] - v[a],
      by = v[b + 1] - v[a + 1],
      bz = v[b + 2] - v[a + 2]
    const cx = v[c] - v[a],
      cy = v[c + 1] - v[a + 1],
      cz = v[c + 2] - v[a + 2]
    const x = by * cz - bz * cy,
      y = bz * cx - bx * cz,
      z = bx * cy - by * cx
    v[a + 3] += x
    v[a + 4] += y
    v[a + 5] += z
    v[b + 3] += x
    v[b + 4] += y
    v[b + 5] += z
    v[c + 3] += x
    v[c + 4] += y
    v[c + 5] += z
  }
  for (let i = 0; i < n * 6; i += 6) {
    const r = 1 / (Math.sqrt(v[i + 3] ** 2 + v[i + 4] ** 2 + v[i + 5] ** 2) || 1)
    v[i + 3] *= r
    v[i + 4] *= r
    v[i + 5] *= r
  }
  // Short skirts cover differences between adjacent mesh resolutions.
  let j = n,
    write = count
  for (const edge of edges) {
    for (let i = 0; i < edge.length; i++, j++) {
      const a = edge[i]
      v.set(v.subarray(a * 6, a * 6 + 6), j * 6)
      v[j * 6 + 1] -= clamp(depth * 0.024, 6, 280)
      if (i === 0) continue
      indices[write++] = edge[i - 1]
      indices[write++] = a
      indices[write++] = j
      indices[write++] = edge[i - 1]
      indices[write++] = j
      indices[write++] = j - 1
    }
  }
  return { v, indices: indices.subarray(0, write), count, low, high }
}

// Use exactly the same triangles for collision and rendering.
// Heights are asked for by every car, boat and wheel in every frame. After a
// few questions a tile sorts its triangles into a grid. Each cell keeps their
// order, so that the first hit is the same as in a search of the whole tile.
const cells = 24
const directories = new WeakMap()
function directory({ v, indices, count }) {
  let x0 = Infinity,
    z0 = Infinity,
    x1 = -Infinity,
    z1 = -Infinity
  for (let i = 0; i < count; i++) {
    const a = indices[i] * 6
    x0 = Math.min(x0, v[a])
    x1 = Math.max(x1, v[a])
    z0 = Math.min(z0, v[a + 2])
    z1 = Math.max(z1, v[a + 2])
  }
  const sx = cells / Math.max(1e-6, x1 - x0),
    sz = cells / Math.max(1e-6, z1 - z0)
  const cell = (value) => Math.max(0, Math.min(cells - 1, Math.floor(value)))
  const tris = count / 3
  const bounds = new Uint8Array(tris * 4),
    start = new Uint32Array(cells * cells + 1)
  for (let k = 0; k < tris; k++) {
    const t3 = k * 3
    const a = indices[t3] * 6,
      b = indices[t3 + 1] * 6,
      c = indices[t3 + 2] * 6
    const va = v[a],
      vb = v[b],
      vc = v[c]
    const left = va < vb ? (va < vc ? va : vc) : vb < vc ? vb : vc
    const right = va > vb ? (va > vc ? va : vc) : vb > vc ? vb : vc
    const wa = v[a + 2],
      wb = v[b + 2],
      wc = v[c + 2]
    const back = wa < wb ? (wa < wc ? wa : wc) : wb < wc ? wb : wc
    const front = wa > wb ? (wa > wc ? wa : wc) : wb > wc ? wb : wc
    // The hit test accepts points just outside an edge.
    const px = (right - left) * 1e-4 + 1e-4,
      pz = (front - back) * 1e-4 + 1e-4
    const k4 = k * 4
    bounds[k4] = cell((left - px - x0) * sx)
    bounds[k4 + 1] = cell((right + px - x0) * sx)
    bounds[k4 + 2] = cell((back - pz - z0) * sz)
    bounds[k4 + 3] = cell((front + pz - z0) * sz)
  }
  for (let k = 0; k < tris; k++) {
    const k4 = k * 4
    const col0 = bounds[k4],
      col1 = bounds[k4 + 1],
      row0 = bounds[k4 + 2],
      row1 = bounds[k4 + 3]
    for (let row = row0; row <= row1; row++) {
      const base = row * cells
      for (let col = col0; col <= col1; col++) start[base + col + 1]++
    }
  }
  for (let n = 0; n < cells * cells; n++) start[n + 1] += start[n]
  const list = new Uint32Array(start[cells * cells]),
    next = start.slice()
  for (let k = 0; k < tris; k++) {
    const k4 = k * 4
    const col0 = bounds[k4],
      col1 = bounds[k4 + 1],
      row0 = bounds[k4 + 2],
      row1 = bounds[k4 + 3]
    const t3 = k * 3
    for (let row = row0; row <= row1; row++) {
      const base = row * cells
      for (let col = col0; col <= col1; col++) list[next[base + col]++] = t3
    }
  }
  return { start, list, find: (x, z) => cell((z - z0) * sz) * cells + cell((x - x0) * sx) }
}
export function sampleTerrain(terrain, x, z) {
  const { v, indices, count } = terrain
  let entry = directories.get(terrain)
  if (entry?.v !== v || entry.indices !== indices || entry.count !== count)
    directories.set(terrain, (entry = { v, indices, count, asked: 0 }))
  if (!entry.map && ++entry.asked > 6 && count > 90) entry.map = directory(terrain)
  const { map } = entry
  const n = map ? map.find(x, z) : 0
  const end = map ? map.start[n + 1] : count / 3
  for (let k = map ? map.start[n] : 0; k < end; k++) {
    const i = map ? map.list[k] : k * 3
    const a = indices[i] * 6,
      b = indices[i + 1] * 6,
      c = indices[i + 2] * 6
    const ax = v[a],
      az = v[a + 2]
    const bx = v[b] - ax,
      bz = v[b + 2] - az,
      cx = v[c] - ax,
      cz = v[c + 2] - az
    const d = bx * cz - bz * cx
    if (Math.abs(d) < 1e-10) continue
    const t = ((x - ax) * cz - (z - az) * cx) / d,
      u = ((z - az) * bx - (x - ax) * bz) / d
    if (t >= -1e-5 && u >= -1e-5 && t + u <= 1.00001)
      return v[a + 1] * (1 - t - u) + v[b + 1] * t + v[c + 1] * u
  }
  return null
}
