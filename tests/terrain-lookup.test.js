import test from 'node:test'
import assert from 'node:assert/strict'
import { sampleTerrain } from '../src/world/quantized.js'

test('Suchraster liefert dieselbe Höhe wie die vollständige Suche', () => {
  const v = [],
    indices = []
  const n = 40
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let j = 0; j <= n; j++)
    for (let i = 0; i <= n; i++) {
      const inner = i && j && i < n && j < n
      const dx = inner ? (random() - 0.5) * 8 : 0,
        dz = inner ? (random() - 0.5) * 8 : 0
      v.push(i * 20 + dx, 400 + 90 * random(), j * 20 + dz, 0, 1, 0)
      const a = j * (n + 1) + i
      if (i && j) indices.push(a - n - 2, a - 1, a, a - n - 2, a, a - n - 1)
    }
  const terrain = { v: new Float32Array(v), indices: new Uint32Array(indices), count: indices.length }
  // A new object for each question never reaches the grid.
  const whole = (x, z) => sampleTerrain({ ...terrain }, x, z)
  for (let i = 0; i < 1500; i++) {
    const x = i % 5 ? random() * 820 - 10 : 20 * Math.floor(random() * 41)
    const z = i % 7 ? random() * 820 - 10 : 20 * Math.floor(random() * 41)
    assert.equal(sampleTerrain(terrain, x, z), whole(x, z), `${x}, ${z}`)
  }
})
