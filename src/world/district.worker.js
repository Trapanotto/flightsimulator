import { decodeFootprints } from './footprints.js'
self.onmessage = async ({ data: { key, buffer } }) => {
  try {
    const header = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 2))
    if (header[0] === 31 && header[1] === 139)
      buffer = await new Response(
        new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip')),
      ).arrayBuffer()
    const data = decodeFootprints(buffer)
    self.postMessage({ key, ...data }, [data.vertices.buffer, data.indices.buffer, data.trees.buffer])
  } catch (e) {
    self.postMessage({ key, error: String(e) })
  }
}
