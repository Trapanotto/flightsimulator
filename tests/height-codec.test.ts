import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import { inflateRawSync } from 'node:zlib'
import { lonLatToWorld, worldToTile } from '../src/core/geo.ts'
import { runways } from '../src/core/places.ts'
import * as codec from '../src/world/height-codec.ts'

const load = (name: string) => {
  const b = inflateRawSync(readFileSync(new URL(`../public/h/${name}`, import.meta.url)))
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer
}
const root = codec.decodeRoot(load('root.bin'))
const index = codec.parseIndex(load('index.bin'))
const S = 257

type Node = { grid: Float32Array; shore: Int8Array | null }
const cache = new Map<string, Node>()
/** The 257 grid of a parent tile, decoded through its ancestors like in the game. */
function node(z: number, x: number, y: number): Node {
  const key = `${z}/${x}/${y}`
  let n = cache.get(key)
  if (n) return n
  const parent = new Float32Array(codec.TILE ** 2)
  const above = z > 8 ? node(z - 1, x >> 1, y >> 1).grid : root
  const w = z > 8 ? S : 513
  const ox = z > 8 ? (x & 1) * 128 : (x - 132) * 128
  const oy = z > 8 ? (y & 1) * 128 : (y - 89) * 128
  for (let j = 0; j < 129; j++)
    for (let i = 0; i < 129; i++) parent[j * 129 + i] = above[(oy + j) * w + ox + i]
  n = index.has(z, x, y)
    ? codec.decodeRefine(load(`${key}.bin`), parent)
    : { grid: codec.predict(parent), shore: null }
  cache.set(key, n)
  return n
}
/** Nearest z13 sample to a world position. */
function at(wx: number, wz: number, z = 12) {
  const [tx, ty] = worldToTile(z, wx, wz)
  const n = node(z, Math.floor(tx), Math.floor(ty))
  const i = Math.round((ty % 1) * 256) * S + Math.round((tx % 1) * 256)
  return { h: n.grid[i], shore: n.shore ? n.shore[i] : -127 }
}

test('refine round trip stays within half a quantiser', () => {
  const p = { fine: 4, coarse: 32, shift: 4 }
  const target = (i: number) =>
    Math.round(64 * (900 + 500 * Math.sin((i % S) / 19) * Math.cos(i / S / 23)))
  const shore = new Int8Array(S * S).fill(-127)
  for (let i = 40 * S; i < 60 * S; i++) shore[i] = 5
  const parent = new Float32Array(129 * 129)
  const g = new Int32Array(S * S)
  for (let k = 0; k < parent.length; k++) {
    const i = 2 * (Math.floor(k / 129) * S + (k % 129))
    g[i] = target(i)
    parent[k] = g[i] / 64
  }
  const low = new Uint8Array(codec.SAMPLES)
  const escapes: number[] = []
  let n = 0
  codec.refine(g, shore, 0, p, (i, predicted, q) => {
    const k = Math.round((target(i) - predicted) / q)
    const r = codec.zigzag(k)
    low[n++] = Math.min(r, 255)
    if (r >= 255) escapes.push(r & 255, r >> 8)
    assert.ok(Math.abs(predicted + k * q - target(i)) <= q / 2)
    return predicted + k * q
  })
  assert.equal(n, codec.SAMPLES)
  const delta = shore.map((v, i) => {
    const x = i % S
    const w = x ? shore[i - 1] : i ? shore[i - S] : 0
    const north = i >= S ? shore[i - S] : w
    return v - codec.med(w, north, x && i >= S ? shore[i - S - 1] : north)
  })
  const file = Uint8Array.from([1, p.fine, p.coarse, p.shift, ...delta, ...low, ...escapes])
  const out = codec.decodeRefine(file.buffer, parent)
  assert.deepEqual(out.shore, shore)
  assert.deepEqual(
    out.grid,
    Float32Array.from(g, (v) => v / 64),
  )
})

test('neighbours share identical edges', () => {
  let pairs = 0
  let mixed = 0
  const check = (z: number, x: number, y: number) => {
    const a = node(z, x, y)
    const east = node(z, x + 1, y)
    const south = node(z, x, y + 1)
    if (index.has(z, x, y) !== index.has(z, x + 1, y)) mixed++
    for (let k = 0; k < S; k++) {
      assert.equal(a.grid[k * S + 256], east.grid[k * S], `${z}/${x}/${y} east ${k}`)
      assert.equal(a.grid[256 * S + k], south.grid[k], `${z}/${x}/${y} south ${k}`)
      if (a.shore && east.shore) assert.equal(a.shore[k * S + 256], east.shore[k * S])
      if (a.shore && south.shore) assert.equal(a.shore[256 * S + k], south.shore[k])
    }
    pairs += 2
  }
  for (let y = 89; y < 91; y++) for (let x = 132; x < 135; x++) check(8, x, y)
  for (let y = 716; y < 719; y++) for (let x = 1066; x < 1069; x++) check(11, x, y)
  for (let y = 1436; y < 1440; y++) for (let x = 2120; x < 2138; x++) check(12, x, y)
  assert.ok(pairs > 100 && mixed > 0, `${pairs} pairs, ${mixed} next to a missing file`)
})

test('index is complete and errors are monotone', () => {
  for (let z = 8; z <= 12; z++) {
    const n = 2 ** (z - 8)
    for (let y = 89 * n; y < 92 * n; y++) {
      for (let x = 132 * n; x < 136 * n; x++) {
        const file = new URL(`../public/h/${z}/${x}/${y}.bin`, import.meta.url)
        assert.equal(index.has(z, x, y), existsSync(file))
        if (z < 12) assert.ok(index.has(z, x, y))
        if (z > 8 && index.has(z, x, y)) {
          assert.ok(index.error(z, x, y) <= index.error(z - 1, x >> 1, y >> 1))
        }
      }
    }
  }
  assert.equal(index.has(12, 0, 0), false)
})

test('Matterhorn, Lake Thun and the runways', () => {
  let top = 0
  const [mx, mz] = lonLatToWorld(7.6586, 45.9764)
  for (let y = -400; y <= 400; y += 25)
    for (let x = -400; x <= 400; x += 25) top = Math.max(top, at(mx + x, mz + y).h)
  assert.ok(top > 4400 && top < 4500, `Matterhorn ${top}`)

  for (const [lon, lat] of [
    [7.7, 46.69],
    [7.72, 46.685],
    [7.67, 46.72],
  ]) {
    const p = at(...lonLatToWorld(lon, lat))
    assert.ok(Math.abs(p.h - 557.67) < 0.5, `Lake Thun ${p.h}`)
    assert.ok(p.shore > 0)
    assert.ok(at(...lonLatToWorld(lon, lat), 9).shore > 0)
  }

  for (const r of runways) {
    const h: number[] = []
    for (let s = 0; s <= r.length; s += 30) {
      const t = s / r.length
      const p = at(r.start[0] + (r.end[0] - r.start[0]) * t, r.start[1] + (r.end[1] - r.start[1]) * t)
      assert.ok(p.shore < 0, `${r.code} is dry`)
      h.push(p.h)
    }
    const slope = (h.at(-1)! - h[0]) / (h.length - 1)
    h.forEach((v, k) => assert.ok(Math.abs(v - h[0] - slope * k) < 0.5, `${r.code} straight at ${k}`))
    if (r.code === 'LSZS') assert.ok(Math.abs(h[0] - 1707) < 12, `Samedan ${h[0]}`)
  }
})
