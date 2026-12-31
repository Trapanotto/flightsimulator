import { clamp } from '../engine/math.js'
import { clampQuality } from '../core/quality.js'
export const limits = [
  [76, 0],
  [210, 56],
  [346, 94],
  [480, 145],
]
export const ranges = [1300, 2680, 3860, 4950]
export function tilePriority({ quality, forward, motion }, dx, dz, tree) {
  const dist = Math.hypot(dx, dz)
  const range = ranges[clampQuality(quality)] * (tree ? 0.69 : 1)
  const look = forward[0] * dx + forward[2] * dz
  const lead = clamp(motion[2] / 135) * Math.max(0, dx * motion[0] + dz * motion[1])
  if (dist > range + lead * 0.24 || (dist > range * 0.52 && Math.max(look, lead) < dist * 0.18))
    return Infinity
  // Retain an omnidirectional inner ring even during an abrupt pan.
  return dist - Math.max(look * 0.43, lead * 0.52, 0) + (tree ? Math.min(210, dist * 0.27) : 0)
}
// When the request budget runs out before the nominal viewing radius, infer
// the actual edge along each tile's azimuth from the same weighted distances
// used for selection. The shader interpolates across the whole interval in m.
export function visibilityRange(scan, dx, dz, edge) {
  const cap = ranges[clampQuality(scan.quality)]
  const distance = Math.hypot(dx, dz)
  if (!(edge > 0) || distance < 1) return cap
  const weight = tilePriority(scan, dx, dz, false) / distance
  return Math.min(cap, Math.max(620, edge / Math.max(0.48, weight) + 85))
}
export function updateRange(tile, target, now) {
  if (!tile.range) {
    tile.range = target
    tile.rangeTime = tile.highTime = now
  }
  // Preserve the previous distance in a quick glance away and back.
  const dt = clamp((now - tile.rangeTime) / 1000, 0, 0.09)
  tile.rangeTime = now
  if (target >= tile.range) tile.highTime = now
  if (target >= tile.range || now - tile.highTime > 1550) {
    tile.range += (target - tile.range) * (1 - Math.exp(-dt * (target > tile.range ? 3.5 : 1.6)))
  }
  return tile.range
}
export function smooth(t) {
  t = clamp(t)
  return t * t * (3 - 2 * t)
}
// Late geometry near the camera gets a longer material transition.
// Preserve the shorter transition for tiles acquired ahead of the aircraft.
export function arrivalDuration(distance, speed) {
  const near = 1 - smooth((distance - 100) / 720)
  return 1380 + near * (770 - 330 * clamp(speed / 130))
}
export function envelope(t, now) {
  const u = smooth((now - t.changed) / (t.wanted ? (t.intro ?? 1380) : 2200))
  return t.start + (Number(t.wanted) - t.start) * u
}
export function retarget(t, wanted, now) {
  if (wanted) t.last = now
  if (t.wanted === wanted || (!wanted && now - t.last < 3500)) return
  t.start = envelope(t, now)
  t.changed = now
  t.wanted = wanted
}
export function cityHeight(agl) {
  return 1 - smooth((agl - 1480) / 1020)
}
