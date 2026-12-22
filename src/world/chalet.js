import { add, sub, mul, dot } from '../engine/math.js'

// Keep balconies on a measured vertical facade. A bounding box alone
// would put them across courtyards and the open side of L-shaped houses.
export function considerWall(group, A, B, C) {
  const [seed, base, eave, width, cx, cz] = group.info
  if (
    group.kind ||
    width < 7 ||
    width > 27 ||
    eave - base < 5.2 ||
    eave - base > 13.6 ||
    group.hi[1] - eave < 0.63 ||
    seed > (base > 630 ? 0.9 : 0.165)
  )
    return
  for (const [a, b, c] of [
    [A, B, C],
    [B, C, A],
    [C, A, B],
  ]) {
    if (Math.abs(a[1] - b[1]) > 0.12 || Math.abs(c[1] - a[1]) < 1.4) continue
    if (Math.min(Math.abs(a[1] - base), Math.abs(a[1] - eave)) > 0.43) continue
    const span = sub(b, a)
    const length = Math.hypot(span[0], span[2])
    if (length < 6.7 || length > 28) continue
    const center = mul(add(a, b), 0.5)
    let front = [-span[2] / length, 0, span[0] / length]
    const dir = dot(front, sub(center, [cx, base, cz]))
    if (Math.abs(dir) < 2) continue
    if (dir < 0) front = mul(front, -1)
    const score = length * (1 + 0.179 * front[2])
    const lateral = [front[2], 0, -front[0]]
    if (Math.abs(dot(sub(c, center), lateral)) > 0.53 * length) continue
    // A gable triangle supplies the actual ridge point as well as the eave.
    const peak = c[1] > eave + 1.4 && Math.abs(a[1] - eave) < 0.16 ? c : null
    if (group.wall?.score >= score + (peak ? 0.8 : 0)) continue
    group.wall = {
      center: [center[0], base, center[2]],
      front,
      lateral,
      length,
      peak,
      score: score + (peak ? 0.8 : 0),
    }
  }
}

export function veranda(info, wall, block) {
  const { front, lateral, length, center, peak } = wall
  const [seed, base, eave] = info
  const h = eave - base
  const floors = Math.max(2, Math.floor(h / (2.88 + ((seed * 81.173 + 0.372) % 1) * 0.56) + 0.5))
  const floor = h / floors
  const width = Math.min(length * 0.405, 5.65)
  const here = (x, y, z) => add(add(center, mul(lateral, x)), add(mul(front, z), [0, y, 0]))
  const beam = (x, y, z, w, rise, d, kind = 16) =>
    block(here(x, y, z), mul(lateral, w * 0.5), mul(front, d * 0.5), [0, rise, 0], kind)
  // A slab, fascia and projecting handrails with joinery, side returns
  // and individual posts. The infill is cut in the material at close range.
  beam(0, floor - 0.167, 0.534, 2 * width + 0.17, 0.167, 1.19)
  beam(0, floor + 0.898, 1.038, 2 * width + 0.2, 0.1, 0.156, 17)
  beam(0, floor + 0.127, 1.032, 2 * width, 0.739, 0.055, 18)
  for (let i = -2; i <= 2; i++) beam(i * width * 0.5, floor - 0.029, 1.028, 0.132, 0.966, 0.137, 17)
  for (const side of [-1, 1]) {
    beam(side * width, floor + 0.898, 0.502, 0.12, 0.1, 1.06, 17)
    beam(side * width, floor + 0.12, 0.502, 0.059, 0.738, 1.04, 18)
    beam(side * (length * 0.5 - 0.112), 0.118, 0.063, 0.189, h - 0.143, 0.193)
    beam(side * width * 0.49, floor + 0.523, 1.218, width * 0.584, 0.238, 0.259, 17)
    beam(side * width * 0.49, floor + 0.728, 1.218, width * 0.595, 0.206, 0.287, 19)
    beam(side * width * 0.82, floor - 0.395, 0.38, 0.178, 0.249, 0.848)
  }
  beam(0, h - 0.273, 0.082, length + 0.169, 0.251, 0.247, 17)
  if (peak) {
    for (const sign of [-1, 1]) {
      const delta = sub(peak, here(sign * length * 0.5, h, 0))
      const mid = sub(peak, mul(delta, 0.513))
      const start = add(mid, mul(front, 0.156))
      block(start, mul(delta, 0.514), mul(front, 0.343), [0, 0.195, 0], 16)
      block(add(start, [0, 0.181, 0]), mul(delta, 0.514), mul(front, 0.356), [0, 0.091, 0], 20)
    }
  }
}
