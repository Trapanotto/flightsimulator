import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dominantLake, mirrorView } from '../src/engine/mirror.js'
import { basis, cameraMatrix, sub } from '../src/engine/math.js'
import { shoreField, shoreMargin, shoalWidth } from '../src/world/shore-field.js'

test('Spiegelbild hält den Uferpunkt auch bei Rückenflug fest', () => {
  const map = (matrix, p) =>
    [0, 1, 2].map((i) => matrix[i] * p[0] + matrix[i + 3] * p[1] + matrix[i + 6] * p[2])
  for (const roll of [0, 1.34, -1.57, Math.PI]) {
    const u = { eye: [91, 657, 81], view: cameraMatrix(basis(1.3, -0.6, roll)), lens: [0.77, 0.43] }
    const target = [435, 508, -94]
    const lake = mirrorView(u, target[1])
    assert.deepEqual(lake.eye, [91, 359, 81])
    assert.deepEqual(map(lake.view, sub(target, lake.eye)), map(u.view, sub(target, u.eye)))
    assert.ok(lake.lens[0] > u.lens[0])
    assert.ok(Math.abs(lake.lens[0] / u.lens[0] - lake.lens[1] / u.lens[1]) < 1e-12)
  }
})

test('Nur bei klarer Überlegenheit wechselt die Spiegelebene zwischen zwei Seen', () => {
  const tile = (x0, level, id, fraction) => ({
    x0,
    z0: -1350,
    w: 500,
    h: 500,
    water: { level, id, fraction },
  })
  const cam = { pos: [0, 600, 0], ...basis(0, -0.1) }
  const left = tile(-500, 500, 1, 0.75),
    right = tile(0, 501, 2, 0.77)
  assert.equal(dominantLake([left, right], cam), 501)
  assert.equal(dominantLake([right, left], cam, 500), 500)
  right.water.fraction = 0.95
  assert.equal(dominantLake([left, right], cam, 500), 501)
  assert.equal(dominantLake([], cam, 501), null)
})

test('Flachwasser bleibt über Kachelgrenzen und Zoomstufen in Metern verankert', () => {
  for (const dx of [0.5, 1, 2, 4]) {
    const size = 64,
      pad = shoreMargin(size, dx * size, dx * size * 1.34)
    const side = size + 2 * pad
    assert.ok(pad * dx > shoalWidth)
    const field = new Float32Array(side * side),
      rgba = new Uint8ClampedArray(side * side * 4)
    const start = pad - Math.round(6 / dx)
    for (let i = 0; i < field.length; i++) rgba[i * 4 + 3] = i % side >= start ? 255 : 0
    assert.ok(shoreField(field, rgba, side, dx, dx * 1.34))
    for (let i = pad; i < pad + size; i++) {
      const d = field[pad * side + i] - 0.5 * dx
      const actual = Math.max(0, shoalWidth - d)
      assert.equal(actual, Math.max(0, shoalWidth - dx * (i - start + 0.5)))
    }
  }
})

test('Inseln, diagonale Ufer und offene Seeflächen', () => {
  const side = 17,
    field = new Float32Array(side * side)
  const rgba = new Uint8Array(side * side * 4).fill(255)
  assert.equal(shoreField(field, rgba, side, 3, 4), false)
  const island = 8 * side + 8
  rgba[island * 4 + 3] = 0
  assert.ok(shoreField(field, rgba, side, 3, 4))
  for (const direction of [-1, 1]) {
    assert.equal(field[island + direction], 3)
    assert.equal(field[island + direction * side], 4)
    for (const sign of [-1, 1]) assert.equal(field[island + sign + direction * side], 5)
  }
})
