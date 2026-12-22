// Two chamfer passes in metres. A narrow border from the original lake
// polygon keeps the shallow-water profile continuous across tile boundaries.
// The field is temporary; only a single byte per texel goes to the GPU.
export const shoalWidth = 21
export function shoreMargin(size, width, height) {
  return 2 + 4 * Math.ceil((shoalWidth * size) / (4 * Math.min(width, height)))
}
export function shoreField(distance, rgba, side, dx, dz, inland = false) {
  const diag = Math.hypot(dx, dz)
  const cap = shoalWidth + Math.max(dx, dz)
  let hasLand = false
  for (let i = 0; i < side * side; i++) {
    const a = inland ? 255 - rgba[4 * i + 3] : rgba[4 * i + 3]
    if (a === 255) distance[i] = cap
    else {
      distance[i] = (a / 255) * Math.min(dx, dz)
      hasLand = true
    }
  }
  if (!hasLand) return false
  for (let y = 0; y < side; y++) {
    let i = y * side
    for (let x = 0; x < side; x++, i++) {
      if (distance[i] === 0) continue
      let d = distance[i]
      if (x > 0) d = Math.min(d, distance[i - 1] + dx)
      if (y > 0) {
        d = Math.min(d, distance[i - side] + dz)
        if (x > 0) d = Math.min(d, distance[i - side - 1] + diag)
        if (x + 1 < side) d = Math.min(d, distance[i - side + 1] + diag)
      }
      distance[i] = d
    }
  }
  for (let y = side - 1; y >= 0; y--) {
    let i = y * side + side - 1
    for (let x = side - 1; x >= 0; x--, i--) {
      if (distance[i] === 0) continue
      let d = distance[i]
      if (x + 1 < side) d = Math.min(d, distance[i + 1] + dx)
      if (y + 1 < side) {
        d = Math.min(d, distance[i + side] + dz)
        if (x > 0) d = Math.min(d, distance[i + side - 1] + diag)
        if (x + 1 < side) d = Math.min(d, distance[i + side + 1] + diag)
      }
      distance[i] = d
    }
  }
  return true
}
