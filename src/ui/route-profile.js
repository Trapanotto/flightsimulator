import { step } from '../engine/math.js'
import { decodeTerrain, sampleTerrain } from '../world/quantized.js'
import { request, terrainURL } from '../world/world.js'

// Bound the network and memory cost even while dragging many fixes.
// Query the same triangles as the world, in normalised tile coordinates.
const cache = new Map()
async function read(z, x, y, signal) {
  const key = terrainURL(z, x, y)
  if (cache.has(key)) {
    const tile = cache.get(key)
    cache.delete(key)
    cache.set(key, tile)
    return tile
  }
  // The planner is in the foreground. Its three workers must make progress
  // while the surrounding 3D scene streams in. Runway data still goes first.
  let data = await (await request(key, signal, 'high')).arrayBuffer()
  if (new Uint8Array(data)[0] === 31 && new Uint8Array(data)[1] === 139) {
    data = await new Response(
      new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')),
    ).arrayBuffer()
  }
  signal.throwIfAborted()
  const tile = decodeTerrain(data, 1, 1)
  if (cache.size >= 84) cache.delete(cache.keys().next().value)
  cache.set(key, tile)
  return tile
}
export async function samplePath(path, signal, zoom = 11) {
  const { pts, total } = path
  const n = Math.min(650, Math.max(150, Math.ceil(total / 350)))
  const samples = [],
    jobs = new Map()
  for (let i = 0, j = 1; i <= n; i++) {
    const distance = (i * total) / n
    while (j < pts.length - 1 && distance > pts[j].at) j++
    const a = pts[j - 1],
      b = pts[j]
    const t = b.d ? (distance - a.at) / b.d : 0
    const lon = a.lon + (b.lon - a.lon) * t,
      lat = a.lat + (b.lat - a.lat) * t
    const u = (lon + 180) / step(zoom),
      v = (90 - lat) / step(zoom)
    const x = Math.floor(u),
      y = Math.floor(v)
    const key = x + '/' + y
    if (!jobs.has(key)) jobs.set(key, { x, y, points: [] })
    const p = { distance, lon, lat, h: null }
    samples.push(p)
    jobs.get(key).points.push([p, u - x, v - y])
  }
  const queue = jobs.values()
  async function load() {
    for (const { x, y, points } of queue) {
      signal.throwIfAborted()
      try {
        const tile = await read(zoom, x, y, signal)
        for (const [p, u, v] of points) p.h = sampleTerrain(tile, u, v)
      } catch {
        signal.throwIfAborted()
      }
    }
  }
  await Promise.all([load(), load(), load()])
  return samples
}
