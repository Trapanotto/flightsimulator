import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  APRON,
  bilinear,
  buildCells,
  buildSurface,
  detailNoise,
  padBlock,
  padRoot,
  SIDE,
  tileKey,
  TilePool,
  type PoolEntry,
} from '../src/world/tile-pool.ts'

const hill = (x: number, z: number) =>
  900 + 400 * Math.sin(x / 31) * Math.cos(z / 23) + 60 * Math.sin(x / 3 + z / 5)

/** Block whose north-west sample is (x0, z0), with the border taken from the same function. */
function block(x0: number, z0: number) {
  const grid = new Float32Array(SIDE * SIDE)
  for (let j = 0; j < SIDE; j++)
    for (let i = 0; i < SIDE; i++) grid[j * SIDE + i] = hill(x0 + i, z0 + j)
  const apron = new Float32Array(4 * APRON * 129)
  for (let side = 0, k = 0; side < 4; side++) {
    for (let r = 1; r <= APRON; r++) {
      const across = side & 1 ? 256 + 2 * r : -2 * r
      for (let i = 0; i < 129; i++)
        apron[k++] = side < 2 ? hill(x0 + 2 * i, z0 + across) : hill(x0 + across, z0 + 2 * i)
    }
  }
  return { grid, surface: buildSurface(padBlock(grid, apron), 1, null) }
}

test('tile keys are unique and exact', () => {
  const keys = new Set<number>()
  for (const z of [8, 13, 17])
    for (const x of [0, 131071]) for (const y of [0, 5, 131071]) keys.add(tileKey(z, x, y))
  assert.equal(keys.size, 18)
  for (const k of keys) assert.ok(Number.isSafeInteger(k))
})

test('the pool evicts the least recently used tile and never one in use', () => {
  const pool = new TilePool<PoolEntry>(3)
  for (let i = 0; i < 3; i++) pool.insert({ key: i, layer: pool.allocate(9), used: 5 + i })
  assert.equal(pool.allocate(5), -1)
  const layer = pool.allocate(7)
  assert.equal(layer, 0)
  assert.equal(pool.get(0), undefined)
  // The freed layer stays free until it is filled.
  assert.equal(pool.allocate(0), layer)
  pool.insert({ key: 9, layer, used: 8 })
  pool.begin()
  pool.touch(pool.get(9)!, 10)
  pool.touch(pool.get(9)!, 10)
  assert.equal(pool.busy, 1)
  assert.equal(pool.map.size, 3)
})

test('neighbouring blocks have identical normals on the shared edge', () => {
  const west = block(0, 0).surface
  const east = block(256, 0).surface
  const south = block(0, 256).surface
  for (let k = 1; k < SIDE - 1; k++) {
    for (let c = 0; c < 2; c++) {
      assert.ok(Math.abs(west[(k * SIDE + 256) * 4 + c] - east[k * SIDE * 4 + c]) <= 1)
      assert.ok(Math.abs(west[(256 * SIDE + k) * 4 + c] - south[k * 4 + c]) <= 1)
    }
  }
})

test('normals follow the slope and flat ground is neutral', () => {
  const grid = new Float32Array(SIDE * SIDE)
  for (let i = 0; i < grid.length; i++) grid[i] = i % SIDE
  const pad = padBlock(grid, new Float32Array(4 * APRON * 129))
  const s = buildSurface(pad, 1, null)
  const k = (100 * SIDE + 100) * 4
  assert.ok(Math.abs(s[k] / 127.5 - 1 + Math.SQRT1_2) < 0.01)
  assert.ok(Math.abs(s[k + 1] - 127.5) <= 1)
  assert.equal(s[k + 2], 0)
  assert.ok(Math.abs(s[k + 3] - 127) <= 1)
})

test('bilinear lookup and cell bounds agree with the grid', () => {
  const { grid } = block(40, 10)
  assert.equal(bilinear(grid, 12, 200), grid[200 * SIDE + 12])
  assert.equal(bilinear(grid, 256, 256), grid[SIDE * SIDE - 1])
  const middle = (grid[0] + grid[1] + grid[SIDE] + grid[SIDE + 1]) / 4
  assert.ok(Math.abs(bilinear(grid, 0.5, 0.5) - middle) < 1e-3)
  const cells = buildCells(grid)
  for (let n = 0; n < 500; n++) {
    const u = (n * 37.7) % 256
    const v = (n * 91.3) % 256
    const c = (Math.floor(v / 16) * 16 + Math.floor(u / 16)) * 2
    const h = bilinear(grid, u, v)
    assert.ok(h >= cells[c] - 1e-3 && h <= cells[c + 1] + 1e-3)
  }
})

test('root blocks cover the root grid, the missing row is clamped', () => {
  const root = new Float32Array(513 * 385)
  for (let i = 0; i < root.length; i++) root[i] = i
  const { grid } = padRoot(root, 256, -128)
  assert.equal(grid[128 * SIDE], 256)
  assert.equal(grid[0], 256)
  assert.equal(grid[256 * SIDE + 256], 128 * 513 + 512)
})

test('detail noise is balanced and tiles', () => {
  const n = 128
  const d = detailNoise(n)
  let sum = 0
  let seam = 0
  let step = 0
  for (let y = 0; y < n; y++) {
    seam += Math.abs(d[y * n * 4 + 2] - d[(y * n + n - 1) * 4 + 2])
    for (let x = 1; x < n; x++) {
      sum += d[(y * n + x) * 4 + 2]
      step += Math.abs(d[(y * n + x) * 4 + 2] - d[(y * n + x - 1) * 4 + 2])
    }
  }
  assert.ok(Math.abs(sum / (n * (n - 1)) - 128) < 25)
  assert.ok(seam / n < (step / (n * (n - 1))) * 2)
})
