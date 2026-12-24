import test from 'node:test'
import assert from 'node:assert/strict'
import { localGrid, basis } from '../src/engine/math.js'
import {
  vectorIndex,
  vectorURL,
  vectorRect,
  districts,
  StreamPace,
  districtLimits,
} from '../src/world/district-grid.js'
import { decodeFootprints, insetRing, shells } from '../src/world/footprints.js'
function ring(a) {
  return a.map(([x, y]) => ({ x, y }))
}
function box(x, y, w, h) {
  return ring([
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
    [x, y],
  ])
}
function feature(rings, render_height, render_min_height = 0, id = 7) {
  return { rings, id, properties: { render_height, render_min_height } }
}
test('Vektorkacheln schliessen im lokalen Meterkoordinatensystem bündig an', () => {
  for (const [lon, lat] of [
    [8.5467, 47.35482],
    [7.4507, 46.948],
    [9.87, 46.53],
  ]) {
    const grid = localGrid(lon, lat),
      [ix, iy] = vectorIndex(lon, lat)
    const [x, z, w, h] = vectorRect(ix, iy, grid)
    assert.ok(x <= 0 && x + w > 0 && z <= 0 && z + h > 0)
    assert.ok(Math.abs(x + w - vectorRect(ix + 1, iy, grid)[0]) < 1e-6)
    assert.ok(Math.abs(z + h - vectorRect(ix, iy + 1, grid)[1]) < 1e-6)
    const cam = { pos: [0, 640, 0], ...basis(0) }
    for (const q of [0, 1, 2]) {
      const batch = districts(grid, cam, q, [0, -1, 105])
      assert.ok(batch.length <= districtLimits[q])
      assert.ok(batch.some((t) => t.key === ix + '/' + iy))
      assert.equal(new Set(batch.map((t) => t.url)).size, batch.length)
      assert.ok(batch[0].score < batch.at(-1).score)
    }
  }
})
test('Die Dachfläche lässt den Innenhof offen und die Messposition liegt im Gebäude', () => {
  const outer = box(0, 0, 100, 100),
    hole = box(20, 20, 60, 60).reverse()
  const { count, vertices: v, indices } = shells([feature([outer, hole], 18)])
  assert.equal(count, 1)
  assert.ok(v[2] < 20 || v[2] > 80 || v[3] < 20 || v[3] > 80)
  let area = 0
  for (let i = 0; i < indices.length; i += 3) {
    const a = 6 * indices[i],
      b = 6 * indices[i + 1],
      c = 6 * indices[i + 2]
    assert.ok(Math.max(a, b, c) < v.length)
    if (v[a + 4] !== 180 || v[b + 4] !== 180 || v[c + 4] !== 180) continue
    area += Math.abs((v[b] - v[a]) * (v[c + 1] - v[a + 1]) - (v[b + 1] - v[a + 1]) * (v[c] - v[a])) / 2
  }
  assert.equal(area, 6400)
})
test('Firsthöhe, aufgeständerte Bauten und Randkacheln erhalten korrekte Geometrie', () => {
  const home = box(800, 200, 35, 28)
  const blocks = shells(Array.from({ length: 12 }, (_, i) => feature([home], 13, 0, i + 1)))
  assert.equal(blocks.count, 12)
  const ys = blocks.vertices.filter((_, i) => i % 6 === 4)
  assert.equal(Math.max(...ys), 130)
  assert.ok(ys.some((h) => h > 0 && h < 130))
  const elevated = shells([
    feature([home], 18, 9),
    feature([home], undefined),
    feature([box(-60, -70, 18, 15)], 9),
  ])
  assert.equal(elevated.count, 1)
  assert.equal(elevated.underside, 1)
  assert.ok(elevated.vertices.filter((_, i) => i % 6 === 4).every((h) => h === 180 || h === 90))
  assert.equal(elevated.stops.at(-1), elevated.indices.length)
})
test('Die Ladepriorität reagiert auf das Übertragungstempo und erholt sich', () => {
  const pace = new StreamPace()
  for (let i = 0; i < 3; i++) pace.record(2200, 129000)
  assert.ok(pace.slow)
  assert.equal(pace.workers, 1)
  assert.equal(pace.detail, 2)
  for (let i = 0; i < 20; i++) pace.record(76, 132000)
  assert.equal(pace.slow, false)
  assert.equal(pace.workers, 3)
  assert.equal(pace.detail, 4)
})
test(
  'Live · Gebäudehöhen und Baumpositionen am Zürcher Hauptbahnhof',
  { skip: !process.env.LIVE },
  async () => {
    const response = await fetch(vectorURL(...vectorIndex(8.5385, 47.3771)), {
      signal: AbortSignal.timeout(16000),
    })
    assert.equal(response.status, 200)
    const geometry = decodeFootprints(await response.arrayBuffer())
    assert.ok(geometry.count > 1500)
    assert.ok(geometry.trees.length > 400)
    assert.ok(geometry.indices.every((i) => i < geometry.vertices.length / 6))
    assert.ok(geometry.vertices.some((x, i) => i % 6 === 4 && x > 250))
  },
)
test('Winklige Häuser erhalten ein Walmdach innerhalb ihres Grundrisses', () => {
  const outline = ring([
    [100, 100],
    [180, 100],
    [180, 140],
    [140, 140],
    [140, 190],
    [100, 190],
    [100, 100],
  ])
  const { vertices, indices } = shells(
    Array.from({ length: 12 }, (_, i) => feature([outline], 14, 0, i + 1)),
  )
  const points = []
  for (let i = 0; i < vertices.length; i += 6) points.push([...vertices.subarray(i, i + 6)])
  const eaves = points.filter((p) => p[4] > 0 && p[4] < 140)
  assert.ok(eaves.length >= 6)
  const deck = points.filter((p) => p[4] === 140 && p[0] > 100 && p[0] < 180)
  assert.ok(deck.some(([x, y]) => x < 140 && y > 140 && y < 190))
  assert.ok(indices.every((i) => i < points.length))
  // A wing narrower than twice the inset must be refused, not folded over.
  assert.equal(insetRing([0, 0, 60, 0, 60, 10, 0, 10], 8), null)
  assert.deepEqual(insetRing([0, 0, 60, 0, 60, 40, 0, 40], 8), [8, 8, 52, 8, 52, 32, 8, 32])
  assert.deepEqual(insetRing([0, 0, 0, 40, 60, 40, 60, 0], 8), [8, 8, 8, 32, 52, 32, 52, 8])
})
