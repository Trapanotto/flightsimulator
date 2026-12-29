import test from 'node:test'
import assert from 'node:assert/strict'
import { sampleTerrain } from '../src/world/quantized.js'
import { fractureField, gradientVolume } from '../src/world/terrain-material.js'
import { rasterLakes } from '../src/world/lakes.js'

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

test('gradientVolume unterstützt 32³-Rauschvolumen für Mobilgeräte', () => {
  const data = new Uint8Array(32 ** 3)
  for (let i = 0; i < data.length; i++) data[i] = (i * 37) & 255
  const out = gradientVolume(data, 32)
  assert.equal(out.length, data.length * 4)
  assert.equal(out[0], data[0])
  // Check central difference on x-axis at index 1: (data[2] - data[0] + 256) >> 1
  assert.equal(out[5], (256 + data[2] - data[0]) >> 1)
})

test('rasterLakes nutzt 256 px im lowPower-Modus (4× weniger Aufwand als 512 px)', () => {
  if (typeof OffscreenCanvas === 'undefined') return
  const lake = {
    id: 60,
    name: 'Testsee',
    h: 406,
    west: 8.4,
    east: 8.7,
    south: 47.2,
    north: 47.5,
    rings: [new Float64Array([8.4, 47.2, 8.7, 47.2, 8.7, 47.5, 8.4, 47.5, 8.4, 47.2])],
  }
  const mesh = { v: new Float32Array(0) }
  const low = rasterLakes([lake], mesh, 536, 358, 10, 2000, 2000, true)
  const hi = rasterLakes([lake], mesh, 536, 358, 10, 2000, 2000, false)
  assert.equal(low?.size, 256)
  assert.equal(hi?.size, 512)
})

test('fractureField erzeugt kompakte 128×128-Textur für Mobilgeräte', () => {
  const f = fractureField(128)
  assert.equal(f.length, 128 * 128 * 4)
  let min = 255
  let max = 0
  for (let i = 0; i < f.length; i += 4) {
    if (f[i] < min) min = f[i]
    if (f[i] > max) max = f[i]
  }
  assert.ok(max - min > 100)
})
