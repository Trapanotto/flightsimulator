import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeTile, ringArea } from '../src/world/mvt.ts'

// A minimal encoder, so the test does not depend on the network.
const varint = (n: number): number[] =>
  n > 127 ? [(n % 128) + 128, ...varint(Math.floor(n / 128))] : [n]
const bytes = (field: number, b: number[]) => [...varint(field * 8 + 2), ...varint(b.length), ...b]
const str = (field: number, s: string) => bytes(field, [...new TextEncoder().encode(s)])
const zz = (n: number) => varint(n < 0 ? -n * 2 - 1 : n * 2)
const f64 = (n: number) => [...new Uint8Array(new Float64Array([n]).buffer)]

export function tile() {
  const square = [
    9,
    ...zz(10),
    ...zz(20),
    26,
    ...zz(300),
    ...zz(0),
    ...zz(0),
    ...zz(100),
    ...zz(-300),
    ...zz(0),
    15,
  ]
  const point = [9, ...zz(-5), ...zz(7)]
  return new Uint8Array(
    bytes(3, [
      ...str(1, 'building'),
      ...bytes(2, [...bytes(2, [0, 0, 1, 1]), 24, 3, ...bytes(4, square)]),
      ...bytes(2, [...bytes(2, [0, 2]), 24, 1, ...bytes(4, point)]),
      ...str(3, 'class'),
      ...str(3, 'render_height'),
      ...bytes(4, str(1, 'tower')),
      ...bytes(4, [25, ...f64(12.5)]),
      ...bytes(4, [48, ...zz(-3)]),
      ...[40, ...varint(4096)],
      ...[120, 2],
    ]).concat(bytes(3, str(1, 'other'))),
  )
}

test('decodes polygons, points, tags and unknown fields', () => {
  const [layer, ...rest] = decodeTile(tile(), ['building'])
  assert.equal(rest.length, 0)
  assert.equal(layer.extent, 4096)
  assert.deepEqual(layer.features[0].tags, { class: 'tower', render_height: 12.5 })
  assert.deepEqual(layer.features[0].parts, [[10, 20, 310, 20, 310, 120, 10, 120]])
  assert.equal(ringArea(layer.features[0].parts[0]), 30000)
  assert.deepEqual(layer.features[1], { type: 1, tags: { class: -3 }, parts: [[-5, 7]] })
})

test('filters before reading geometry and rejects truncated data', () => {
  assert.equal(decodeTile(tile(), ['building'], (_, t) => t.class === 'tower')[0].features.length, 1)
  assert.throws(() => decodeTile(tile().subarray(0, 60), ['building']))
})
