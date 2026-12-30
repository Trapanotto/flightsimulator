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
function valleyFloorLonLat(lon, lat) {
  let sum = 0,
    height = 0
  const east = 111.32 * Math.cos((lat * Math.PI) / 180)
  for (let i = 0; i < stations.length; i++) {
    const station = stations[i]
    const x = (station[0] - lon) * east,
      z = (station[1] - lat) * 111.15
    const d = x * x + z * z + 16
    const w = 1 / (d * d)
    sum += w
    height += w * station[2]
  }
  return height / sum
}

export function valleyFloor(grid, pos) {
  if (!grid) return 575
  if (grid.east && grid.north) {
    return valleyFloorLonLat(grid.lon + pos[0] / grid.east, grid.lat - pos[2] / grid.north)
  }
  const [lon, lat] = grid.geo(pos)
  return valleyFloorLonLat(lon, lat)
}

/**
 * @param {any} grid
 * @param {ArrayLike<number>} eye
 * @param {number} floor
 * @param {number[] | Float32Array | null} [out]
 */
export function valleyGradient(grid, eye, floor, out = null) {
  let dx, dz
  if (grid && grid.east && grid.north) {
    const lon = grid.lon + eye[0] / grid.east
    const lat = grid.lat - eye[2] / grid.north
    const dLon = 4300 / grid.east
    const dLat = 4300 / grid.north
    dx = valleyFloorLonLat(lon + dLon, lat) - valleyFloorLonLat(lon - dLon, lat)
    // lat = grid.lat - z / grid.north, so z + 4300 is lat - dLat
    dz = valleyFloorLonLat(lon, lat - dLat) - valleyFloorLonLat(lon, lat + dLat)
  } else {
    const x = eye[0],
      z = eye[2]
    dx = valleyFloor(grid, [x + 4300, 0, z]) - valleyFloor(grid, [x - 4300, 0, z])
    dz = valleyFloor(grid, [x, 0, z + 4300]) - valleyFloor(grid, [x, 0, z - 4300])
  }
  const gx = Math.max(-0.034, Math.min(0.034, dx / 8600))
  const gz = Math.max(-0.034, Math.min(0.034, dz / 8600))
  if (out) {
    out[0] = floor - 575
    out[1] = gx
    out[2] = gz
    return out
  }
  return [floor - 575, gx, gz]
}
