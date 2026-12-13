// Offline 3D cellular noise, periodic in x,y,z. Regenerate with node scripts/cloud-volume.js.
// All octaves share a seed, but have independent randomly jittered cell centres.
import { writeFileSync } from 'node:fs'
let seed = 5297
const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
const n = 128,
  N = n * n * n
const texture = Buffer.alloc(3 * N)
function field(scale) {
  const s = scale + 2,
    sz = s ** 3
  const values = new Float32Array(scale ** 3 * 3)
  const points = new Float32Array(sz * 3)
  for (let i = 0; i < values.length; i++) values[i] = 0.065 + 0.87 * random()
  for (let k = -1; k <= scale; k++)
    for (let j = -1; j <= scale; j++)
      for (let i = -1; i <= scale; i++) {
        const off = 3 * (i + 1 + s * (j + 1 + s * (k + 1)))
        const idx =
          3 * (((i + scale) % scale) + scale * (((j + scale) % scale) + scale * ((k + scale) % scale)))
        points[off] = i + values[idx]
        points[off + 1] = j + values[idx + 1]
        points[off + 2] = k + values[idx + 2]
      }
  const out = new Float32Array(N)
  let index = 0
  for (let z = 0; z < n; z++)
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const u = ((x + 0.5) * scale) / n,
          v = ((y + 0.5) * scale) / n,
          w = ((z + 0.5) * scale) / n
        const start = 3 * (Math.floor(u) + s * (Math.floor(v) + s * Math.floor(w)))
        let d = 1.6
        for (let i = 0; i < 3; i++)
          for (let j = 0; j < 3; j++) {
            let off = start + 3 * s * (i * s + j)
            for (let end = off + 9; off < end; off += 3) {
              let dx = u - points[off],
                dy = v - points[off + 1],
                dz = w - points[off + 2]
              d = Math.min(d, dx * dx + dy * dy + dz * dz)
            }
          }
        out[index++] = Math.max(0, 1 - Math.sqrt(d) * 0.96)
      }
  return out
}
const bands = [4, 8, 16, 32, 64].map(field)
for (let i = 0; i < N; i++)
  for (let k = 0; k < 3; k++)
    texture[i * 3 + k] = Math.round(
      255 * (0.627 * bands[k][i] + 0.256 * bands[k + 1][i] + 0.117 * bands[k + 2][i]),
    )
writeFileSync(new URL('../public/cumulus.bin', import.meta.url), texture)
console.log(texture.byteLength, 'bytes')
