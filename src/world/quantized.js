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
    for (const k of [a, b, c]) {
      v[k + 3] += x
      v[k + 4] += y
      v[k + 5] += z
    }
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
export function sampleTerrain({ v, indices, count }, x, z) {
  for (let i = 0; i < count; i += 3) {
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
