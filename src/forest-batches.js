// A tile may straddle a whole valley. Keep a single buffer but split dense
// stands so one nearby trunk doesn't force branch meshes on the far slope.
export function partitionForest(points) {
  if (points.length < 4 * 160) return { points }
  const cells = new Map()
  for (let i = 0; i < points.length; i += 4) {
    const key = Math.floor(points[i] / 144) * 65536 + Math.floor(points[i + 2] / 144)
    let cell = cells.get(key)
    if (!cell) {
      cell = {
        lo: [Infinity, Infinity, Infinity],
        hi: [-Infinity, -Infinity, -Infinity],
        height: 0,
        items: [],
      }
      cells.set(key, cell)
    }
    for (let j = 0; j < 3; j++) {
      cell.lo[j] = Math.min(cell.lo[j], points[i + j])
      cell.hi[j] = Math.max(cell.hi[j], points[i + j])
    }
    cell.height = Math.max(cell.height, points[i + 3])
    cell.items.push(i)
  }
  if (cells.size === 1) return { points }
  const sorted = new Float32Array(points.length),
    groups = []
  let cursor = 0
  for (const key of Array.from(cells.keys()).sort((a, b) => a - b)) {
    const { lo, hi, height, items } = cells.get(key)
    groups.push({
      start: cursor / 4,
      count: items.length,
      mid: lo.map((x, i) => (x + hi[i]) * 0.5),
      radius: Math.hypot(...hi.map((x, i) => x - lo[i])) * 0.5 + height * 1.2 + 1,
    })
    for (const index of items) for (let j = 0; j < 4; j++) sorted[cursor++] = points[index + j]
  }
  return { points: sorted, groups }
}

// Merge consecutive stands of equal detail. Bounds include the entire
// moving crown so the cull does not slice trees along the screen edge.
export function drawStands(groups, camera, range, detailRange, submit) {
  const { r, u, f, pos, tan, aspect } = camera
  const tx = tan * aspect,
    sx = Math.sqrt(1 + tx * tx),
    sy = Math.sqrt(1 + tan * tan)
  let start = 0,
    count = 0,
    far = false
  for (const { mid, radius, start: first, count: trees } of groups) {
    const x = mid[0] - pos[0],
      y = mid[1] - pos[1],
      z = mid[2] - pos[2]
    const depth = x * f[0] + y * f[1] + z * f[2]
    if (
      depth + radius <= 0 ||
      Math.abs(x * r[0] + y * r[1] + z * r[2]) > depth * tx + radius * sx ||
      Math.abs(x * u[0] + y * u[1] + z * u[2]) > depth * tan + radius * sy ||
      x * x + z * z > (range + radius) ** 2
    )
      continue
    const coarse = x * x + y * y + z * z > (detailRange + radius) ** 2
    if (count && (start + count !== first || far !== coarse)) {
      submit(start, count, far)
      count = 0
    }
    if (!count) start = first
    count += trees
    far = coarse
  }
  if (count) submit(start, count, far)
}
