import { apronFor, localPosition } from '../world/apron-layout.js'
import { step } from '../engine/math.js'

// Include the landing corridor, entire runway and local taxi layout, even
// when they fall behind the camera. Test oriented rectangles against the
// geographic tile footprint, including a tile crossed only at its corner.
export const approachLOD = 13
const zones = new WeakMap()
function coverage(strip) {
  if (zones.has(strip)) return zones.get(strip)
  const base = apronFor(strip.code)
  const half = strip.width * 0.5 + 45
  const near = base ? -base.width - base.depth - 35 : -half
  const far = base ? Math.max(half, base.lane + 45) : half
  function area(a, b, left, right) {
    const [x, z] = localPosition(strip, (a + b) * 0.5, (left + right) * 0.5)
    const u = (b - a) * 0.5,
      v = (right - left) * 0.5
    const w = Math.abs(strip.dx) * u + Math.abs(strip.dz) * v
    const h = Math.abs(strip.dz) * u + Math.abs(strip.dx) * v
    return { x, z, u, v, w, h }
  }
  const parts = [area(-1920, 0, -215, 215), area(-60, strip.length + 100, near, far)]
  zones.set(strip, parts)
  return parts
}
export function priorityTile(strip, { x0, z0, w, h }) {
  const ax = Math.abs(strip.dx),
    az = Math.abs(strip.dz)
  for (const c of coverage(strip)) {
    const dx = x0 + w * 0.5 - c.x,
      dz = z0 + h * 0.5 - c.z
    if (Math.abs(dx) > w * 0.5 + c.w || Math.abs(dz) > h * 0.5 + c.h) continue
    if (Math.abs(dx * strip.dx + dz * strip.dz) > c.u + (w * ax + h * az) * 0.5) continue
    if (Math.abs(dz * strip.dx - dx * strip.dz) <= c.v + (w * az + h * ax) * 0.5) return true
  }
  return false
}
export function airportTiles(strip, grid) {
  const z = approachLOD,
    d = step(z)
  const set = new Set()
  for (const { x, z: n, w, h } of coverage(strip)) {
    const [west, north] = grid.geo([x - w, 0, n - h])
    const [east, south] = grid.geo([x + w, 0, n + h])
    for (let i = Math.floor((west + 180) / d); i <= Math.floor((east + 180) / d); i++)
      for (let j = Math.floor((90 - north) / d); j <= Math.floor((90 - south) / d); j++)
        if (priorityTile(strip, grid.tile(z, i, j))) set.add(z + '/' + i + '/' + j)
  }
  return [...set]
}

// Pause before flying or rolling onto unresolved terrain. Don't change
// altitude, mark a touchdown or resume without the player.
export function incompleteApproach(route, flight, ground, world) {
  if (!route?.final || route.finished || (flight.onGround && !route.result)) return false
  const dest = route.path.dest
  const { along, side } = dest.relative(flight.pos[0], flight.pos[2])
  if (
    along < -1800 ||
    along > dest.length ||
    Math.abs(side) > 520 ||
    flight.pos[1] > route.path.pts.at(-1).alt + 220
  )
    return false
  if ((ground?.z ?? 0) < approachLOD) return true
  if (world.coverage && !world.coverage(dest).ready) return true
  for (const s of [0, 450]) {
    const h = world.elevation([dest.x + dest.dx * s, 0, dest.z + dest.dz * s])
    if ((h?.z ?? 0) < approachLOD) return true
  }
  return false
}
