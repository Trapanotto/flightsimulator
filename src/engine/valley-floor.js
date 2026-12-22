import { airports } from '../flight/data.js'
import { basinLevels } from '../world/basin-levels.js'

/** @type {Array<[number, number, number]>} */
const stations = [
  ...basinLevels.map(([a, b, c]) => /** @type {[number, number, number]} */ ([a, b, c])),
  ...Object.values(airports).map((a) => /** @type {[number, number, number]} */ ([a[2], a[3], a[5]])),
]

// The reference floor is a geographic interpolation independent of altitude,
// terrain LOD and the departure airport. A smooth 4 km core around each
// station prevents discontinuities when crossing watersheds.
export function valleyFloor(grid, pos) {
  if (!grid) return 575
  const [lon, lat] = grid.geo(pos)
  let sum = 0,
    height = 0
  const east = 111.32 * Math.cos((lat * Math.PI) / 180)
  for (const station of stations) {
    const x = (station[0] - lon) * east,
      z = (station[1] - lat) * 111.15
    const d = x * x + z * z + 16
    const w = 1 / (d * d)
    sum += w
    height += w * station[2]
  }
  return height / sum
}

export function valleyGradient(grid, eye, floor) {
  const [x, , z] = eye
  const bound = (v) => Math.max(-0.034, Math.min(0.034, v / 8600))
  const dx = valleyFloor(grid, [x + 4300, 0, z]) - valleyFloor(grid, [x - 4300, 0, z])
  const dz = valleyFloor(grid, [x, 0, z + 4300]) - valleyFloor(grid, [x, 0, z - 4300])
  return [floor - 575, bound(dx), bound(dz)]
}
