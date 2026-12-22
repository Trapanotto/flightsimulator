import test from 'node:test'
import assert from 'node:assert/strict'
import { towerAnchor, zurichTowers } from '../src/world/old-town.js'
import { localGrid } from '../src/engine/math.js'
import { architecture } from '../src/world/architecture.js'
import { places } from '../src/flight/data.js'

test('Vier Kirchtürme bleiben beim Wechsel des Fluggebiets an ihrer Weltposition', () => {
  const origins = ['Limmat', 'Zürich', 'Zürichsee'].map((name) => places.find((p) => p.name === name))
  assert.equal(zurichTowers.length, 4)
  for (const { lon, lat } of origins) {
    const grid = localGrid(lon, lat)
    for (const [i, [, lng, lt, top, tx, tz, clock]] of zurichTowers.entries()) {
      const [x, , z] = grid.pos(lng, lt)
      const expected = grid.pos(tx, tz, clock)
      const anchor = towerAnchor(grid, x, z, top)
      assert.equal(anchor.kind, 4 + i)
      assert.deepEqual([anchor.x, anchor.clock, anchor.z], expected)
      assert.equal(towerAnchor(grid, x + 5, z, top), undefined)
      assert.equal(towerAnchor(grid, x, z, top - 6), undefined)
    }
  }
})

test('Wahrzeichen erhalten keine zufälligen Kamine und behalten ihre eigenen Turmkoordinaten', () => {
  for (const [i, [, lon, lat, top, tx, tz, clock]] of zurichTowers.entries()) {
    const grid = localGrid(lon, lat)
    const points = [
      -12,
      top,
      -12,
      0,
      12,
      top,
      -12,
      0,
      12,
      top,
      12,
      0,
      -12,
      top,
      12,
      0,
      0,
      top - 40,
      0,
      0,
    ]
    const indices = [0, 2, 1, 0, 3, 2, 0, 1, 4]
    const { vertices, indices: result } = architecture(points, indices, {}, 'tower', grid)
    assert.deepEqual([...result], indices)
    assert.equal(vertices.length, 50)
    const [x, , z] = grid.pos(tx, tz)
    for (let j = 0; j < vertices.length; j += 10) {
      assert.equal(vertices[j + 9], 4 + i)
      assert.deepEqual(
        [vertices[j + 7], vertices[j + 4], vertices[j + 8]],
        [x, clock, z].map(Math.fround),
      )
    }
    assert.equal(architecture(points, indices, {}, 'tower').vertices[9], 0)
  }
})
