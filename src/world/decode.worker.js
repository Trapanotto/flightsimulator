import { decodeTerrain } from './quantized.js'
import { cliffMesh } from './cliff-mesh.js'
import { readLakes, rasterLakes } from './lakes.js'
import { limmatChannel } from './limmat.js'
// Reflection coverage is wider than the network available to lake ferries.
// Load seen.bin lazily on the first terrain tile decode instead of at worker boot.
let lakes = null
const getLakes = () =>
  (lakes ??= readLakes()
    .then((seen) => seen.concat(limmatChannel()))
    .catch((e) => {
      console.warn('Seen', e)
      return []
    }))
self.onmessage = async ({ data: { id, buffer, w, h, x, y, z, lowPower, preview } }) => {
  try {
    const header = new Uint8Array(buffer, 0, 2)
    if (header[0] === 31 && header[1] === 139) {
      buffer = await new Response(
        new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip')),
      ).arrayBuffer()
    }
    const t = decodeTerrain(buffer, w, h)
    const transfers = [t.v.buffer, t.indices.buffer]
    if (!(preview && z <= 10)) {
      try {
        t.water = rasterLakes(await getLakes(), t, x, y, z, w, h, !!lowPower)
        if (t.water) transfers.push(t.water.pixels.buffer)
      } catch (e) {
        console.warn('Ufermaske', e)
      }
    } else {
      t.water = null
    }
    t.cliffs = lowPower && z < 14 ? null : cliffMesh(t, w, h, z)
    if (t.cliffs) transfers.push(t.cliffs.v.buffer, t.cliffs.indices.buffer)
    self.postMessage({ id, t }, transfers)
  } catch (e) {
    self.postMessage({ id, error: e.message })
  }
}
