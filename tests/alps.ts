// The baked elevation data as a synchronous Ground for tests, decoded on demand.
import { existsSync, readFileSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'
import type { Ground } from '../src/core/contracts.ts'
import { ROOT_X0, ROOT_Y0, ROOT_Z, worldToTile } from '../src/core/geo.ts'
import { clamp } from '../src/core/math.ts'
import { decodeRefine, decodeRoot, predict, TILE } from '../src/world/height-codec.ts'

const dir = new URL('../public/h/', import.meta.url)
const SIDE = 257
const load = (name: string) => {
  const b = inflateRawSync(readFileSync(new URL(name, dir)))
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
}

/** level 13 is what high tiers load near the camera, 12 the lowest tier. */
export function alps(level = 13): Ground {
  const root = decodeRoot(load('root.bin'))
  type Block = { grid: Float32Array; shore: Int8Array | null }
  const blocks = new Map<string, Block>()
  const cut = (g: Float32Array, width: number, x: number, y: number) => {
    const t = new Float32Array(TILE * TILE)
    for (let j = 0; j < TILE; j++)
      t.set(g.subarray((y + j) * width + x, (y + j) * width + x + TILE), j * TILE)
    return t
  }
  const block = (z: number, x: number, y: number): Block => {
    const key = `${z}/${x}/${y}`
    let b = blocks.get(key)
    if (!b) {
      const parent =
        z === ROOT_Z
          ? cut(root, 513, (x - ROOT_X0) * 128, (y - ROOT_Y0) * 128)
          : cut(block(z - 1, x >> 1, y >> 1).grid, SIDE, (x & 1) * 128, (y & 1) * 128)
      b = existsSync(new URL(key + '.bin', dir))
        ? decodeRefine(load(key + '.bin'), parent)
        : { grid: predict(parent), shore: null }
      blocks.set(key, b)
    }
    return b
  }
  const z = level - 1
  const n = 2 ** (z - ROOT_Z)
  let last = { x: -1, y: -1, b: null as Block | null }
  const at = (wx: number, wz: number) => {
    const t = worldToTile(z, wx, wz)
    const tx = clamp(t[0], ROOT_X0 * n, (ROOT_X0 + 4) * n - 1e-6)
    const ty = clamp(t[1], ROOT_Y0 * n, (ROOT_Y0 + 3) * n - 1e-6)
    const x = Math.floor(tx)
    const y = Math.floor(ty)
    if (last.x !== x || last.y !== y) last = { x, y, b: block(z, x, y) }
    return { b: last.b!, u: (tx - x) * 256, v: (ty - y) * 256 }
  }
  return {
    heightAt(wx, wz) {
      const { b, u, v } = at(wx, wz)
      const i = Math.min(255, Math.floor(u))
      const j = Math.min(255, Math.floor(v))
      const k = j * SIDE + i
      const g = b.grid
      const a = u - i
      return (
        (g[k] * (1 - a) + g[k + 1] * a) * (1 - v + j) +
        (g[k + SIDE] * (1 - a) + g[k + SIDE + 1] * a) * (v - j)
      )
    },
    waterAt(wx, wz) {
      const { b, u, v } = at(wx, wz)
      return !!b.shore && b.shore[Math.round(v) * SIDE + Math.round(u)] > 0
    },
    levelAt: () => level,
  }
}
