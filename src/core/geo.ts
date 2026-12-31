// World frame: Web Mercator scaled to true metres at LAT0. x east, y up, z south.
// Conformal and aligned with the XYZ tile grid, so tiles are axis-aligned squares.
export const LAT0 = 46.8
export const LON0 = 8.2
const EARTH = 40075016.68557849
const K = Math.cos((LAT0 * Math.PI) / 180)
export const WORLD = EARTH * K

const mercX = (lon: number) => (lon + 180) / 360
const mercY = (lat: number) => (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2
const MX0 = mercX(LON0)
const MY0 = mercY(LAT0)

/** Coverage of the baked elevation data: root tiles at ROOT_Z. */
export const ROOT_Z = 8
export const ROOT_X0 = 132
export const ROOT_Y0 = 89
export const ROOT_NX = 4
export const ROOT_NY = 3

export const lonLatToWorld = (lon: number, lat: number): [x: number, z: number] => [
  (mercX(lon) - MX0) * WORLD,
  (mercY(lat) - MY0) * WORLD,
]
export const worldToLonLat = (x: number, z: number): [lon: number, lat: number] => [
  (x / WORLD + MX0) * 360 - 180,
  (Math.atan(Math.sinh(Math.PI * (1 - 2 * (z / WORLD + MY0)))) * 180) / Math.PI,
]
/** Edge length of a tile at zoom z in world metres (z8 107 km, z13 3.35 km). */
export const tileSize = (z: number) => WORLD / 2 ** z
/** North-west corner of a tile in world metres. */
export const tileOrigin = (z: number, tx: number, ty: number): [x: number, z: number] => [
  (tx / 2 ** z - MX0) * WORLD,
  (ty / 2 ** z - MY0) * WORLD,
]
/** Fractional tile coordinates of a world position. */
export const worldToTile = (z: number, x: number, wz: number): [tx: number, ty: number] => [
  (x / WORLD + MX0) * 2 ** z,
  (wz / WORLD + MY0) * 2 ** z,
]
/** Playable bounds in world metres [minX, minZ, maxX, maxZ]. */
export const BOUNDS: readonly [number, number, number, number] = [
  ...tileOrigin(ROOT_Z, ROOT_X0, ROOT_Y0),
  ...tileOrigin(ROOT_Z, ROOT_X0 + ROOT_NX, ROOT_Y0 + ROOT_NY),
]
