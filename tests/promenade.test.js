import test from 'node:test'
import assert from 'node:assert/strict'
import { districtStyle } from '../src/world/street-windows.js'
import { banks, shoreWalkers } from '../src/world/promenade.js'
import { localGrid } from '../src/engine/math.js'
import { architecture } from '../src/world/architecture.js'
import { arrivalDuration, envelope } from '../src/world/stream-city.js'
test('Zürich, Bern und Luzern · Altstadtstile bleiben auch beim Streckenflug stabil', () => {
  for (const grid of [localGrid(8.54, 47.36), localGrid(9.8, 46.52)]) {
    for (const [lon, lat, kind] of [
      [8.543, 47.37, -1],
      [7.45, 46.948, -2],
      [8.306, 47.053, -1],
      [8.53, 47.49, 0],
    ]) {
      const [x, , z] = grid.pos(lon, lat)
      assert.equal(districtStyle(grid, x, z, 24), kind)
      assert.equal(districtStyle(grid, x, z, 52), 0)
      const { vertices } = architecture(
        [x, 410, z, 0, x, 425, z, 0, x + 10, 425, z, 0, x + 10, 410, z, 0],
        [0, 1, 2, 0, 2, 3],
        {},
        'tile',
        grid,
      )
      for (let i = 9; i < 40; i += 10) assert.equal(vertices[i], kind)
    }
  }
})
test('Späte Gebäude in der Nähe blenden langsamer ein als früh geladene Häuser', () => {
  const fade = arrivalDuration(40, 45)
  assert.ok(fade > 1900)
  assert.equal(arrivalDuration(850, 82), 1380)
  const tile = { start: 0, changed: 0, wanted: true, intro: fade }
  assert.ok(envelope(tile, 690) < 0.31)
  assert.equal(envelope(tile, fade), 1)
})
test('Limmat · Füsse bleiben auf den geneigten Wegen, auch an den Segmentenden', () => {
  const segments = banks.flatMap((path) =>
    path.slice(1).map(([u, v, h], i) => {
      const [x, z, y] = path[i],
        d = Math.hypot(u - x, v - z)
      return { x, y, z, d, cos: (u - x) / d, sin: (v - z) / d, slope: (h - y) / d }
    }),
  )
  assert.ok(shoreWalkers(12, 0).length > 40)
  assert.ok(shoreWalkers(12, 1).length < shoreWalkers(12, 0).length)
  for (let i = 0; i < 80; i++)
    for (const p of shoreWalkers(i * 2.3, 0)) {
      assert.ok(
        segments.some((a) => {
          const dx = p.x - a.x,
            dz = p.z - a.z
          const s = dx * a.cos + dz * a.sin,
            off = Math.abs(dz * a.cos - dx * a.sin)
          return (
            s >= -1e-6 &&
            s <= a.d + 1e-6 &&
            off > 2.45 &&
            off < 3.91 &&
            Math.abs(p.y - 0.15 - a.y - s * a.slope) < 1e-6
          )
        }),
      )
    }
})
