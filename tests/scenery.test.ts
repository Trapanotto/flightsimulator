import assert from 'node:assert/strict'
import test from 'node:test'
import { tileOrigin, worldToTile } from '../src/core/geo.ts'
import { runways } from '../src/core/places.ts'
import { ringArea } from '../src/world/mvt.ts'
import { PAD, TILE_M, TREE_BYTES, VERTEX_BYTES } from '../src/world/scenery-format.ts'
import { buildTile, inset, orientedBox, triangulate } from '../src/world/scenery.worker.ts'

const varint = (n: number): number[] =>
  n > 127 ? [(n % 128) + 128, ...varint(Math.floor(n / 128))] : [n]
const field = (f: number, b: number[]) => [...varint(f * 8 + 2), ...varint(b.length), ...b]
const str = (f: number, s: string) => field(f, [...new TextEncoder().encode(s)])
const zz = (n: number) => varint(n < 0 ? -n * 2 - 1 : n * 2)
function layer(name: string, polygons: number[][], tags: [string, string | number][]) {
  const out = str(1, name)
  for (const p of polygons) {
    const g = [9, ...zz(p[0]), ...zz(p[1]), ...varint((p.length / 2 - 1) * 8 + 2)]
    for (let i = 2; i < p.length; i += 2) g.push(...zz(p[i] - p[i - 2]), ...zz(p[i + 1] - p[i - 1]))
    out.push(
      ...field(2, [
        ...field(
          2,
          tags.flatMap((_, i) => [i, i]),
        ),
        24,
        3,
        ...field(4, [...g, 15]),
      ]),
    )
  }
  for (const [k] of tags) out.push(...str(3, k))
  for (const [, v] of tags)
    out.push(...field(4, typeof v === 'string' ? str(1, v) : [40, ...varint(v)]))
  return field(3, out)
}
const request = { id: 1, x: 8549, y: 5783, minSize: 3, spacing: 9, imageZ: 16 }

const area = (p: number[], t: number[]) => {
  let a = 0
  for (let i = 0; i < t.length; i += 3)
    a += ringArea([0, 1, 2].flatMap((k) => [p[t[i + k] * 2], p[t[i + k] * 2 + 1]]))
  return a
}

test('triangulates concave polygons and holes without losing area', () => {
  const l = [0, 0, 10, 0, 10, 4, 4, 4, 4, 10, 0, 10]
  assert.equal(area(l, triangulate([l])), 64)
  const outer = [0, 0, 20, 0, 20, 20, 0, 20]
  const holes = [
    [4, 4, 4, 8, 8, 8, 8, 4],
    [12, 11, 12, 15, 16, 15, 16, 11],
  ]
  assert.equal(area([outer, ...holes].flat(), triangulate([outer, ...holes])), 400 - 32)
})

test('insets and boxes', () => {
  assert.deepEqual(inset([0, 0, 10, 0, 10, 10, 0, 10], 2), [2, 2, 8, 2, 8, 8, 2, 8])
  assert.equal(inset([0, 0, 10, 0, 10, 3, 0, 3], 2), null)
  const b = orientedBox([0, 0, 6, 6, 4, 8, -2, 2])
  assert.ok(Math.abs(b.long - 3 * Math.SQRT2) < 1e-9 && Math.abs(b.short - Math.SQRT2) < 1e-9)
})

test('builds houses and forests deterministically', () => {
  const bytes = new Uint8Array([
    ...layer(
      'building',
      [
        [1000, 1000, 1030, 1000, 1030, 1022, 1000, 1022],
        [1700, 1700, 1900, 1700, 1900, 1800, 1700, 1800],
      ],
      [['render_height', 11]],
    ),
    ...layer(
      'landcover',
      [[500, 500, 1500, 500, 1500, 1500, 500, 1500]],
      [
        ['class', 'wood'],
        ['subclass', 'forest'],
      ],
    ),
  ])
  const r = buildTile(bytes, request, null)
  assert.deepEqual(r, buildTile(bytes, request, null))
  assert.equal(r.boxes.length, 16)
  assert.ok(r.boxes[6] > r.boxes[14], 'largest building first')
  const vertices = r.vertices.length / VERTEX_BYTES
  assert.ok(r.indices.every((i) => i < vertices))
  assert.equal(r.indexEnd[0], r.indices.length)
  assert.equal(r.indexStart[0], 0)
  assert.ok(r.indexEnd[30] > 0 && r.indexEnd[30] < r.indices.length)
  const u16 = new Uint16Array(r.vertices.buffer)
  let top = 0
  for (let i = 0; i < vertices; i++) top = Math.max(top, u16[i * 6 + 2] / 100)
  assert.ok(top > 9 && top < 13.5, 'height near the attribute: ' + top)
  // (1000 units)^2 of forest at 9 m spacing
  const n = r.trees.length / TREE_BYTES
  const expected = (1000 * (TILE_M / 4096)) ** 2 / 81
  assert.ok(Math.abs(n - expected) < expected * 0.1, `${n} trees, expected ${expected}`)
  assert.equal(r.quadrants[4], n)
  assert.equal(r.cellStart.at(-1), n)
  const t16 = new Uint16Array(r.trees.buffer)
  const q = (TILE_M + 2 * PAD) / 65535
  const unit = TILE_M / 4096
  for (let i = 0; i < n; i++) {
    const x = (t16[i * 6] * q - PAD) / unit
    const z = (t16[i * 6 + 1] * q - PAD) / unit
    assert.ok(!(x > 1005 && x < 1025 && z > 1005 && z < 1017), 'no tree inside a house')
  }
})

test('keeps runways clear', () => {
  const r = runways.find((v) => v.code === 'LSMM')!
  const [mx, mz] = [(r.start[0] + r.end[0]) / 2, (r.start[1] + r.end[1]) / 2]
  const [tx, ty] = worldToTile(14, mx, mz).map(Math.floor)
  const [ox, oz] = tileOrigin(14, tx, ty)
  const all = new Uint8Array(
    layer('landcover', [[0, 0, 4096, 0, 4096, 4096, 0, 4096]], [['class', 'wood']]),
  )
  const out = buildTile(all, { ...request, x: tx, y: ty }, null)
  const t16 = new Uint16Array(out.trees.buffer)
  const q = (TILE_M + 2 * PAD) / 65535
  const dx = (r.end[0] - r.start[0]) / r.length
  const dz = (r.end[1] - r.start[1]) / r.length
  assert.ok(out.trees.length > 0)
  for (let i = 0; i < out.trees.length / TREE_BYTES; i++) {
    const x = ox + t16[i * 6] * q - PAD - r.start[0]
    const z = oz + t16[i * 6 + 1] * q - PAD - r.start[1]
    const along = x * dx + z * dz
    if (along > 0 && along < r.length) assert.ok(Math.abs(-x * dz + z * dx) > 149 + r.width / 2)
  }
})
