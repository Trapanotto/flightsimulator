import { add } from '../engine/math.js'

// A slot corresponds to one pivot in the panel vertex buffer. The mesh,
// hour hand, minute hand and separate altitude drums share one draw call.
const ivory = [0.935, 0.935, 0.829],
  orange = [0.989, 0.354, 0.071],
  brass = [0.68, 0.56, 0.39, 3]
export const skyDrives = {
  speed: [0, [86, 4.1, 21]],
  altimeter: [1, [68, 2, 4, orange], [52, 6, 13], [88, 3.6, 21]],
  vertical: [4, [86, 4, 21]],
  rpm: [5, [86, 4, 21]],
  clock: [6, [50, 4, 21], [79, 3, 21], [87, 1.6, 21, orange]],
}
export function dialDrive(shape, origin, radius, [slot, ...hands]) {
  const unit = radius / 100
  for (const [index, [length, width, tail, tint = ivory]] of hands.entries()) {
    const z = 0.00065 * index
    const at = (x, y, d) => add(origin, [x * unit, y * unit, z + d])
    const material = [...tint, 20 + slot + index]
    const offset = (u, v, p) => [(p[0] - origin[0]) * 2048, (p[1] - origin[1]) * 2048]
    const blade = (x, y, w, d, b, h, m) =>
      shape.surface(
        1,
        1,
        (u, v) => at(x + (y - x) * u, (v - 0.5) * 2 * (w + (d - w) * u), b + (h - b) * v),
        m,
        offset,
      )
    const counter = [0.522, 0.536, 0.538, 20 + slot + index]
    blade(-tail, 0, width, width * 0.87, 0, 0, counter)
    blade(0, length * 0.86, width * 0.89, width * 0.61, 0, 0, material)
    blade(length * 0.86, length, width * 0.61, 0.54, 0, 0, material)
    for (const side of [-1, 1])
      shape.surface(
        1,
        1,
        (u, v) => at(u * length * 0.86, side * width * (0.89 - 0.28 * u), v * 0.0005 - 0.00049),
        counter,
        offset,
      )
  }
  // Annular washer, knurled metal collet and central screw head.
  const hub = [origin[0], origin[1], origin[2] + hands.length * 0.00065]
  for (const [h, r, next, mat] of /** @type {any[]} */ ([
    [0, 10, 9, [0.038, 0.042, 0.052]],
    [0.0005, 9, 7, brass],
    [0.001, 7, 2, [0.074, 0.078, 0.086]],
    [0.0015, 2, 0, brass],
  ])) {
    shape.tube(add(hub, [0, 0, h]), add(hub, [0, 0, h + 0.0005]), unit * r, mat, unit * next, 24)
  }
}
export function fleetDrive(dial, index) {
  const key = dial[0]
  if (key === 'att' || key === 'hdg') return null
  return key === 'alt' || key === 'm' ? [index, [52, 6, 18], [87, 3.7, 18]] : [index, [87, 3.7, 18]]
}
