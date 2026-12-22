import test from 'node:test'
import assert from 'node:assert/strict'
import { cliffMesh, splitTerrainTile } from '../src/world/cliff-mesh.js'
import { SnowCover, snowClimate } from '../src/engine/snow-cover.js'
import { architecture } from '../src/world/architecture.js'
import { groundSeeds } from '../src/world/ground-cover.js'

function wall() {
  const v = []
  const norm = Math.hypot(1, 2)
  for (const z of [0, 32]) for (const x of [0, 32]) v.push(x, 1670 + 2 * z, z, 0, 1 / norm, -2 / norm)
  return { v: new Float32Array(v), indices: new Uint16Array([0, 2, 1, 1, 2, 3]), count: 6, high: 1734 }
}
test('Eine Wurzel auf der Diagonale wird genau einmal gesetzt', () => {
  const t = wall()
  t.indices.set([0, 2, 3, 0, 3, 1])
  for (let i = 1; i < t.v.length; i += 6) t.v[i] = 1470
  const seeds = groundSeeds({ terrain: t, x0: 0, z0: 0 }, null, 16, 16, 32)
  const ids = new Set()
  for (let k = 0; k < seeds.length; k += 6) ids.add(seeds[k] + '/' + seeds[k + 2])
  assert.equal(ids.size, seeds.length / 6)
  assert.ok(ids.has('0.0009765625/0.0009765625'))
})
test('Felswände teilen die Innenkanten, lassen die Ränder und Kollisionsdaten unverändert', () => {
  const t = wall(),
    original = structuredClone(t)
  const m = cliffMesh(t, 32, 32, 17)
  assert.deepEqual(t, original)
  assert.ok(m.indices.length > 600)
  assert.ok(m.v.length / 7 <= 9604)
  const edges = new Map()
  let raised = 0
  for (let k = 0; k < m.v.length; k += 7) {
    const [x, y, z, , , , weight] = m.v.subarray(k, k + 7)
    assert.equal(y, 1670 + z * 2)
    if (x === 0 || z === 0 || x === 32 || z === 32) assert.equal(weight, 0)
    else if (weight > 0) raised++
  }
  assert.ok(raised > 50)
  for (let k = 0; k < m.indices.length; k++) {
    const a = m.indices[k],
      b = m.indices[k % 3 === 2 ? k - 2 : k + 1]
    const key = Math.min(a, b) * 10000 + Math.max(a, b)
    edges.set(key, (edges.get(key) ?? 0) + 1)
  }
  for (const [key, count] of edges) {
    if (count === 2) continue
    assert.equal(count, 1)
    const a = Math.floor(key / 10000) * 7,
      b = (key % 10000) * 7
    assert.ok([0, 2].some((i) => m.v[a + i] === m.v[b + i] && [0, 32].includes(m.v[a + i])))
  }
})
test('Flache, kleine und ferne Kacheln behalten das bisherige Dreiecksnetz', () => {
  const t = wall()
  assert.equal(cliffMesh(t, 32, 32, 12), null)
  assert.equal(cliffMesh({ ...t, high: 320 }, 32, 32, 17), null)
  for (let k = 4; k < t.v.length; k += 6) t.v[k] = 1
  assert.equal(cliffMesh(t, 32, 32, 17), null)
})
test('LOD wechselt bei einem kleinen Gegenkurs nicht sofort wieder zurück', () => {
  const t = { height: 500, threshold: 0.5, distance: 1040 }
  assert.equal(splitTerrainTile(t), false)
  assert.equal(splitTerrainTile({ ...t, divided: true }), true)
  assert.equal(splitTerrainTile({ ...t, divided: true, distance: 1200 }), false)
  assert.equal(splitTerrainTile({ ...t, distance: 900 }), true)
  assert.equal(splitTerrainTile({ ...t, distance: 900, eco: true }), false)
})
const clear = { weather: 0, hour: 14 }
const winter = {
  weather: 3,
  hour: 14,
  live: { elevation: 1200, temperature: -3, snow: true, rain: 0.85 },
}
test('Die Schneegrenze folgt der Beobachtungshöhe und reagiert auf Temperatur', () => {
  const cold = snowClimate(winter)
  const warm = snowClimate({ ...winter, live: { ...winter.live, snow: false, temperature: 9 } })
  assert.ok(cold[0] < 1200 && warm[0] > 2200)
  assert.ok(cold[1] > warm[1])
  assert.ok(snowClimate({ weather: 6 })[3] === 1)
})
test('Schnee setzt sich allmählich und taut langsamer als er sich ansammelt', () => {
  const grid = {},
    s = new SnowCover()
  const initial = [...s.step(grid, clear, 0)]
  assert.deepEqual(s.step(grid, winter, 0), initial)
  const first = [...s.step(grid, winter, 1)]
  const thick = [...s.step(grid, winter, 91)]
  assert.ok(initial[1] < first[1] && first[1] < thick[1])
  const thaw = [...s.step(grid, clear, 92)]
  assert.ok(thick[1] - thaw[1] < first[1] - initial[1])
  assert.deepEqual(s.step({}, clear, 93), initial)
  assert.deepEqual(s.step(grid, winter, 0), snowClimate(winter))
})
test('Ein gemessener Giebel erhält einen Balkon mit Pfosten, Dachblenden und Bepflanzung', () => {
  const points = [],
    indices = []
  for (const z of [0, -12])
    for (const [x, y] of [
      [-8, 0],
      [8, 0],
      [8, 6.7],
      [0, 10.1],
      [-8, 6.7],
    ])
      points.push(x, 1470 + y, z, 0)
  indices.push(0, 1, 2, 2, 4, 0, 2, 3, 4, 5, 7, 6, 5, 9, 7, 7, 9, 8)
  for (let i = 0; i < 5; i++) {
    const j = (i + 1) % 5
    indices.push(i, i + 5, j, i + 5, j + 5, j)
  }
  const house = architecture(
    points,
    indices,
    { EGID: [451207], GESAMTHOEHE: [10.1], DACH_MIN: [6.7], DACH_MAX: [10.1] },
    'chalet',
  )
  assert.ok(house.vertices.every(Number.isFinite))
  const kinds = new Set()
  for (let k = 9; k < house.vertices.length; k += 10) kinds.add(house.vertices[k])
  for (const k of [16, 17, 18, 19, 20]) assert.ok(kinds.has(k))
  assert.ok(house.indices.every((k) => k < house.vertices.length / 10))
})
