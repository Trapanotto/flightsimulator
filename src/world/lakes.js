import { shoreMargin, shoreField, shoalWidth } from './shore-field.js'
import { step, clamp } from '../engine/math.js'

// BAFU VECTOR25 lake outlines, see scripts/lakes.js. A few reference levels
// are matched to the smooth water surfaces in the streamed terrain at z14.
// In particular, the feature for Lugano has an incompatible height attribute.
const measured = new Map([
  [17, 270.58],
  [24, 372.13],
  [60, 405.94],
  [64, 557.67],
  [66, 563.78],
])
export function unpackLakes(rows) {
  return rows.flatMap(([id, name, alt, shapes]) =>
    shapes.map((shape) => {
      let west = 180,
        south = 90,
        east = -180,
        north = -90
      const rings = shape.map((deltas) => {
        const ring = new Float64Array(deltas.length)
        let x = 0,
          y = 0
        for (let i = 0; i < deltas.length; i += 2) {
          x += deltas[i]
          y += deltas[i + 1]
          const lon = (ring[i] = x * 1e-6),
            lat = (ring[i + 1] = y * 1e-6)
          west = Math.min(west, lon)
          east = Math.max(east, lon)
          south = Math.min(south, lat)
          north = Math.max(north, lat)
        }
        return ring
      })
      return { id, name, h: measured.get(id) ?? alt, west, south, east, north, rings }
    }),
  )
}
export function lakeContains(lake, lon, lat) {
  if (lake.west > lon || lake.east < lon || lake.south > lat || lake.north < lat) return false
  let inside = false
  for (const r of lake.rings) {
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      if (
        r[i + 1] > lat !== r[j + 1] > lat &&
        lon < r[i] + ((lat - r[i + 1]) * (r[j] - r[i])) / (r[j + 1] - r[i + 1])
      )
        inside = !inside
    }
  }
  return inside
}

export async function readLakes() {
  const response = await fetch(import.meta.env.BASE_URL + 'seen.bin')
  if (!response.ok || !response.body) throw Error('Seendaten fehlen')
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'))
  return unpackLakes(await new Response(stream).json())
}
export function tileBounds(z, x, y) {
  const d = step(z),
    west = x * d - 180,
    north = 90 - y * d
  return { west, north, east: west + d, south: north - d, d }
}
export function lakeCandidates(lakes, { west, east, south, north }) {
  return lakes.filter((s) => s.east >= west && s.west <= east && s.south <= north && s.north >= south)
}

// Rasterize in the terrain worker, always from the original rings. Shorelines
// therefore stay anchored when a parent switches to its detailed children.
const scratch = new Map()
export function rasterLakes(lakes, t, x, y, z, w, h, lowPower = false) {
  const bounds = tileBounds(z, x, y)
  const candidates = lakeCandidates(lakes, bounds)
  if (!candidates.length) return null
  const size = lowPower || z >= 16 ? 256 : 512
  // Include the neighbouring shoreline when it lies just outside this
  // tile. The crop below keeps texture dimensions and UVs unchanged.
  const pad = shoreMargin(size, w, h)
  const stride = size + 2 * pad
  if (!scratch.has(stride)) {
    scratch.set(stride, {
      ctx: new OffscreenCanvas(stride, stride).getContext('2d', { willReadFrequently: true }),
      distance: new Float32Array(stride * stride),
    })
  }
  const { ctx, distance } = scratch.get(stride)
  ctx.clearRect(0, 0, stride, stride)
  const factor = size / bounds.d
  for (const lake of candidates) {
    ctx.beginPath()
    for (const ring of lake.rings) {
      for (let i = 0; i < ring.length; i += 2) {
        const px = pad + (ring[i] - bounds.west) * factor,
          py = pad + (bounds.north - ring[i + 1]) * factor
        if (i === 0) ctx.moveTo(px, py)
        else ctx.lineTo(px, py)
      }
      ctx.closePath()
    }
    ctx.fillStyle = 'rgb(' + lake.id + ',0,0)'
    ctx.fill('evenodd')
  }
  const pixels = ctx.getImageData(0, 0, stride, stride).data
  let count = 0
  const coverage = new Uint8Array(size * size)
  const ids = new Uint8Array(size * size)
  const histogram = new Uint32Array(256)
  for (let py = 0; py < size; py++) {
    const outRow = py * size
    const inRow = (py + pad) * stride + pad
    for (let px = 0; px < size; px++) {
      const i = outRow + px
      const a = pixels[4 * (inRow + px) + 3]
      coverage[i] = a
      if (a > 127) {
        const id = pixels[4 * (inRow + px)]
        ids[i] = id
        histogram[id]++
        count++
      }
    }
  }
  if (!count) return null
  const level = new Float32Array(256)
  let largest = 0
  for (const c of candidates) {
    level[c.id] = c.h
    if (histogram[c.id] > histogram[largest]) largest = c.id
  }
  const v = t.v
  const pixel = (x, max) => clamp(Math.floor((x / max) * size), 0, size - 1)
  // Keep shore cliffs, islands, bridges, mesh skirts and mismatched reservoirs.
  for (let i = 0; i < v.length; i += 6) {
    const k = pixel(v[i + 2], h) * size + pixel(v[i], w)
    const height = level[ids[k]]
    if (height && coverage[k] > 220 && Math.abs(v[i + 1] - height) < 1.8) {
      v[i + 1] = height
      v[i + 3] = v[i + 5] = 0
      v[i + 4] = 1
    }
  }
  const foam = new Uint8Array(size * size * 2)
  const dx = w / size,
    dz = h / size
  const coast = shoreField(distance, pixels, stride, dx, dz)
  const half = 0.5 * Math.min(dx, dz)
  for (let py = 0; py < size; py++) {
    const outRow = py * size
    const inRow = (py + pad) * stride + pad
    for (let px = 0; px < size; px++) {
      const i = outRow + px
      const cov = coverage[i]
      foam[i * 2] = cov
      if (coast && cov) {
        foam[i * 2 + 1] = Math.round(255 * clamp(1 - (distance[inRow + px] - half) / shoalWidth))
      }
    }
  }
  // R already distinguishes land from water. Reuse G for the dry half of
  // the shoreline at close range without expanding the texture or transfer.
  if (!lowPower && coast && z >= 14 && shoreField(distance, pixels, stride, dx, dz, true)) {
    for (let py = 0; py < size; py++) {
      const outRow = py * size
      const inRow = (py + pad) * stride + pad
      for (let px = 0; px < size; px++) {
        const i = outRow + px
        if (coverage[i]) continue
        foam[i * 2 + 1] = Math.round(255 * clamp(1 - (distance[inRow + px] - half) / shoalWidth))
      }
    }
  }
  return {
    size,
    pixels: foam,
    id: largest,
    level: level[largest],
    fraction: histogram[largest] / coverage.length,
  }
}
