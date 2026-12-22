import { test } from 'node:test'
import assert from 'node:assert/strict'
import { groundSeeds } from '../src/world/ground-cover.js'
import { fractureField } from '../src/world/terrain-material.js'
import { shoreField } from '../src/world/shore-field.js'

function plane(x0, w) {
  const v = []
  for (const x of [0, w])
    for (const z of [0, 64]) v.push(x, 1500 + (x + x0) * 0.25 + (z - 32) * 0.5, z, 0, 1, 0)
  return { x0, z0: -32, terrain: { v: new Float32Array(v), indices: [0, 1, 2, 2, 1, 3], count: 6 } }
}
function scatter(t, x = 0, strip) {
  const seeds = groundSeeds(t, strip, x, 0, 32)
  const seen = new Map()
  for (let k = 0; k < seeds.length; k += 6) {
    const [x, y, z, key, dx, dz] = seeds.subarray(k, k + 6)
    assert.ok(Math.abs(1500 + x * 0.25 + z * 0.5 - y) < 0.0001)
    assert.equal(dx, 0.25)
    assert.equal(dz, 0.5)
    const id = x + '/' + z
    assert.ok(!seen.has(id), 'Jede Wurzel darf nur auf einem Dreieck stehen')
    seen.set(id, key)
  }
  return seen
}
test('Gras und Geröll bleiben beim Wechsel auf zwei Kindkacheln fixiert', () => {
  const big = scatter(plane(-32, 64))
  const left = scatter(plane(-32, 32)),
    right = scatter(plane(0, 32))
  assert.ok(big.size > 6000)
  assert.deepEqual(big, new Map([...left, ...right]))
  const shifted = scatter(plane(-32, 64), 8)
  for (const [pos, seed] of big) {
    const [x, z] = pos.split('/').map(Number)
    if (Math.hypot(x, z) < 11) assert.equal(shifted.get(pos), seed)
  }
})
test('Pistenachse, Randstreifen und steile Flächen bleiben frei', () => {
  assert.equal(scatter(plane(-32, 64), 0, [-100, 0, 1, 0, 200, 50, 0]).size, 0)
  const t = plane(-32, 64)
  for (let i = 0; i < t.terrain.v.length; i += 6) t.terrain.v[i + 1] += 3 * t.terrain.v[i]
  assert.equal(scatter(t).size, 0)
})
test('Trockene und nasse Uferseite verwenden dieselben Meterabstände', () => {
  const side = 20,
    rgba = new Uint8ClampedArray(side * side * 4)
  for (let i = 0; i < side * side; i++) rgba[4 * i + 3] = i % side < 10 ? 255 : 0
  const water = new Float32Array(side * side),
    land = new Float32Array(side * side)
  assert.ok(shoreField(water, rgba, side, 1.5, 1))
  assert.ok(shoreField(land, rgba, side, 1.5, 1, true))
  for (let i = 0; i < 10; i++) {
    assert.equal(water[i], (10 - i) * 1.5)
    assert.equal(water[i], land[19 - i])
    assert.equal(land[i], 0)
  }
})
test('Die Bruchflächen sind reproduzierbar und enthalten gerichtete Kanten', () => {
  const buffer = fractureField(64)
  assert.deepEqual(buffer, fractureField(64))
  let range = 0
  for (let i = 0; i < buffer.length; i += 4) {
    const n = Math.hypot(buffer[i + 2] - 127.5, buffer[i + 3] - 127.5)
    assert.ok(Math.abs(n - 127.5) < 1)
    if (buffer[i] < 32) range++
  }
  assert.ok(range > 250 && range < 2048)
})
