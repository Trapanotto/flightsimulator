import { RAD, DEG } from '../engine/math.js'

const n = 16384
export function vectorIndex(lon, lat) {
  return [
    Math.floor(((lon + 180) * n) / 360),
    Math.floor(((1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) * n) / 2),
  ]
}
export function vectorRect(x, y, grid) {
  const lat = (row) => Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / n))) * DEG
  const north = lat(y)
  return [
    ((x * 360) / n - 180 - grid.lon) * grid.east,
    (grid.lat - north) * grid.north,
    (360 / n) * grid.east,
    (north - lat(y + 1)) * grid.north,
  ]
}
export function vectorURL(x, y) {
  return (
    'https://vectortiles0.geo.admin.ch/tiles/ch.swisstopo.base.vt/v1.0.0/14/' + x + '/' + y + '.pbf'
  )
}

export const cityHorizon = [3200, 6100, 8300, 11200]
export const districtLimits = [13, 30, 49, 68]
export function districts(grid, cam, quality, motion) {
  const q = quality === 3 ? 3 : quality === 2 ? 2 : quality === 1 ? 1 : 0
  const [lon, lat] = grid.geo(cam.pos)
  const [x, y] = vectorIndex(lon, lat)
  const range = cityHorizon[q],
    reach = Math.ceil(range / 1500) + 1
  const tiles = []
  for (let a = x - reach; a <= x + reach; a++)
    for (let b = y - reach; b <= y + reach; b++) {
      const rect = vectorRect(a, b, grid)
      const dx = rect[0] + rect[2] / 2 - cam.pos[0],
        dz = rect[1] + rect[3] / 2 - cam.pos[2]
      const d = Math.hypot(dx, dz),
        radius = Math.hypot(rect[2], rect[3]) * 0.5
      const view = cam.f[0] * dx + cam.f[2] * dz
      const lead = Math.max(0, dx * motion[0] + dz * motion[1]) * Math.min(1, Math.abs(motion[2]) / 115)
      if (d - radius > range || (d > 3100 && view + radius < d * 0.38 && lead < d * 0.76)) continue
      const score = d - 0.51 * Math.max(view, lead * 0.84, 0) + Math.max(0, -view) * 0.36
      tiles.push({ key: a + '/' + b, url: vectorURL(a, b), rect, radius, score })
    }
  return tiles.sort((a, b) => a.score - b.score).slice(0, districtLimits[q])
}

// Tune parallel requests to actual transfer time. A cold or constrained link
// gives the terrain and the first ring priority over finer roofs behind it.
export class StreamPace {
  constructor() {
    this.ms = 0
    this.samples = 0
    this.latency = 0
  }
  record(ms, bytes) {
    if (bytes < 16000 || ms < 8) return
    const normalized = (ms * 112000) / Math.max(52000, bytes)
    this.latency = this.samples ? this.latency * 0.7 + ms * 0.3 : ms
    this.ms = this.samples ? this.ms * 0.74 + normalized * 0.26 : normalized
    this.samples++
  }
  get slow() {
    return this.samples > 1 && (this.ms > 250 || this.latency > 382)
  }
  get workers() {
    return this.slow ? 1 : this.samples > 3 && this.ms < 187 ? 3 : 2
  }
  get detail() {
    return this.ms > 720 ? 2 : 4
  }
}
