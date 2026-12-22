import { localGrid } from '../engine/math.js'

// Local survey frame for the hand-traced banks and bridge centre lines.
// Both are kept in metres to avoid shifting the masonry when the origin changes.
const reference = localGrid(8.5434, 47.3684)
export const waterLevel = 405.94
export function riverFrame(grid) {
  const [x, , z] = grid.pos(reference.lon, reference.lat)
  return { x, z, k: grid.east / reference.east }
}

// Additional channel upstream of Rudolf-Brun-Brücke, ending at the lake.
// Leave Rathausbrücke, the town hall and the bathing platforms above water.
export function limmatChannel() {
  const banks = [
    [
      [-112, -580],
      [-105, -558],
      [-110, -465],
      [-116, -418],
      [-116, -397],
      [-71, -398],
      [-70, -417],
      [-69, -457],
      [-55, -459],
      [-55, -501],
      [-49, -577],
    ],
    [
      [-108, -342],
      [-110, -226],
      [-113, -166],
      [-102, -163],
      [-106, -91],
      [-105, -28],
      [-73, -27],
      [-73, 17],
      [-107, 17],
      [-106, 46],
      [-60, 51],
      [-53, 80],
      [-73, 104],
      [-108, 86],
      [-110, 136],
      [-104, 151],
      [-83, 167],
      [-69, 197],
      [38, 172],
      [46, 140],
      [47, 116],
      [35, 73],
      [13, 75],
      [7, 42],
      [30, 37],
      [10, -24],
      [-16, -85],
      [-30, -177],
      [-39, -211],
      [-45, -318],
      [-60, -325],
      [-67, -355],
      [-95, -353],
      [-96, -342],
    ],
  ]
  return banks.map((points) => {
    const ring = points.map(([x, z]) => reference.geo([x, 0, z]))
    const lon = ring.map((p) => p[0]),
      lat = ring.map((p) => p[1])
    return {
      id: 60,
      name: 'Limmat',
      h: waterLevel,
      west: Math.min(...lon),
      east: Math.max(...lon),
      north: Math.max(...lat),
      south: Math.min(...lat),
      rings: [new Float64Array(ring.flat())],
    }
  })
}

export const spans = [
  {
    name: 'Münsterbrücke',
    start: [-113, -164.2],
    end: [-30.4, -177.1],
    height: 410.37,
    width: 11,
    arches: 4,
    rise: 0.52,
  },
  {
    name: 'Quaibrücke',
    start: [-92, 179.7],
    end: [48, 144.5],
    height: 409.44,
    width: 28,
    arches: 5,
    rise: 0.64,
  },
].map((b) => {
  const dx = b.end[0] - b.start[0],
    dz = b.end[1] - b.start[1],
    length = Math.hypot(dx, dz)
  return { ...b, length, cos: dx / length, sin: dz / length }
})
export const profile = (b, s) => b.height + (b.rise * 4 * s * (b.length - s)) / (b.length * b.length)
// Match the coarse crossing by its endpoints, not a packed file offset.
export function quayRoad(grid, path) {
  if (path.length !== 2) return
  const frame = riverFrame(grid)
  const toWorld = ([x, z]) => ({ x: frame.x + x * frame.k, z: frame.z + z })
  const near = (p, x, z) => Math.hypot((p.x - frame.x) / frame.k - x, p.z - frame.z - z) < 3
  if (!near(path[0], -196, 240) || !near(path[1], 86, 140)) return
  const b = spans[1]
  path.splice(1, 0, ...[[-150, 209], [-128, 192], b.start, b.end, [65, 141]].map(toWorld))
  let length = 0
  for (let i = 1; i < path.length; i++) {
    length += Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z)
    path[i].d = length
  }
  return length
}
export function deckAt(b, s) {
  const interval = b.length / b.arches
  const t = Math.max(0, Math.min(b.arches, s / interval))
  const i = Math.min(b.arches - 1, Math.floor(t))
  if (s < 0) return b.height + 0.51 * Math.min(1, -s / 47)
  if (s > b.length) return b.height + 0.21 * Math.min(1, (s - b.length) / 33)
  return profile(b, i * interval) * (i + 1 - t) + profile(b, (i + 1) * interval) * (t - i)
}
export function roadSurface(frame, x, z, terrain) {
  const b = spans[1]
  const dz = z - frame.z - b.start[1]
  if (dz < -60 || dz > 25) return terrain
  const dx = (x - frame.x) / frame.k - b.start[0]
  const s = dx * b.cos + dz * b.sin
  const offset = Math.abs(dz * b.cos - dx * b.sin)
  if (offset > b.width / 2 || s < -56 || s > b.length + 42) return terrain
  const blend = Math.max(0, Math.min(1, 1 + (47 + s) / 9, 1 + (b.length + 33 - s) / 9))
  return terrain + blend * (deckAt(b, s) - terrain)
}
