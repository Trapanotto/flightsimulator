// Browser test only. Exercise the normal terrain decoder, LOD, collision and
// runway paths without a network or a warmed HTTP cache. A single cross section
// is swept sideways from the nearest leg. This is NOT an actual map of the Alps.
import { waitForLink } from './interruptions.js'
import { clamp, mix } from '../src/engine/math.js'
import { tour, track } from '../src/flight/voyage.js'
import heights from './zurich-samedan.json'

const route = track(tour())
function height(x, z) {
  let best = Infinity,
    s = 0
  for (let i = 1; i < route.pts.length; i++) {
    const a = route.pts[i - 1],
      b = route.pts[i]
    const dx = b.x - a.x,
      dz = b.z - a.z
    const t = clamp(((x - a.x) * dx + (z - a.z) * dz) / (b.d * b.d))
    const dist = (x - a.x - t * dx) ** 2 + (z - a.z - t * dz) ** 2
    if (dist < best) {
      best = dist
      s = a.at + t * b.d
    }
  }
  if (s < 3700) return 424
  if (route.total - s < 1300) return 1707
  const sample = (s / route.total) * (heights.length - 1),
    idx = Math.floor(sample)
  return mix(heights[idx], heights[idx + 1], sample - idx)
}

// Little-endian quantized mesh. Reorder the vertices in first-use order
// so every new index in the high-water-mark stream is represented by zero.
function tile(level, col, row) {
  const { x0, z0, w, h } = route.grid.tile(level, col, 2 ** level - 1 - row)
  const divisions = level <= 11 ? 16 : 8,
    stride = divisions + 1
  const n = stride * stride,
    triangles = 2 * divisions * divisions
  const offset = 92 + 6 * n
  const buffer = new ArrayBuffer(offset + 4 + 6 * triangles + 16)
  const view = new DataView(buffer)
  view.setFloat32(28, 3276.7, true)
  view.setUint32(88, n, true)
  view.setUint32(offset, triangles, true)
  const indices = new Uint16Array(buffer, offset + 4, 3 * triangles)
  const streams = new Uint16Array(buffer, 92, 3 * n)
  const last = [0, 0, 0],
    ids = new Map()
  let cursor = 0
  function vertex(index) {
    if (ids.has(index)) {
      indices[cursor++] = ids.size - ids.get(index)
      return
    }
    indices[cursor++] = 0
    const u = (index % stride) / divisions,
      v = Math.floor(index / stride) / divisions
    const values = [u * 32767, (1 - v) * 32767, height(x0 + u * w, z0 + v * h) * 10]
    for (let channel = 0; channel < 3; channel++) {
      const value = Math.round(values[channel])
      const delta = value - last[channel]
      streams[channel * n + ids.size] = (delta << 1) ^ (delta >> 31)
      last[channel] = value
    }
    ids.set(index, ids.size)
  }
  for (let j = 0; j < divisions; j++)
    for (let i = 0; i < divisions; i++) {
      const a = j * stride + i,
        b = a + stride
      for (const v of [a, b, a + 1, a + 1, b, b + 1]) vertex(v)
    }
  return buffer
}

// Use a visibly neutral test pattern. No attributed aerial or map imagery
// is substituted in a normal build.
let photo
export async function replayFetch(url, { signal }) {
  signal.throwIfAborted()
  await waitForLink(signal)
  signal.throwIfAborted()
  const key = new URL(url).pathname
  const match = key.match(/\/(\d+)\/(\d+)\/(\d+)\.terrain$/)
  if (match) {
    const [z, x, y] = match.slice(1).map(Number)
    if (window.delayThreshold && z === 13) {
      const { x0, z0, w, h } = route.grid.tile(z, x, 2 ** z - 1 - y)
      const dx = route.dest.x - x0,
        dz = route.dest.z - z0
      if (dx >= 0 && dz >= 0 && dx <= w && dz <= h) {
        // Simulate one late response. Cancel normally if the pilot diverts.
        await new Promise((resolve, reject) => {
          window.releaseThreshold = resolve
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        })
      }
    }
    return new Response(tile(z, x, y))
  }
  if (key.endsWith('.jpeg')) {
    if (!photo) {
      const canvas = new OffscreenCanvas(64, 64)
      const c = canvas.getContext('2d')
      c.fillStyle = '#586864'
      c.fillRect(0, 0, 64, 64)
      c.strokeStyle = '#687973'
      c.strokeRect(0, 0, 64, 64)
      photo = canvas.convertToBlob()
    }
    return new Response(await photo)
  }
  return new Response(null, { status: 404 })
}
