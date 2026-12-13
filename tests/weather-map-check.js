// Run in a separate WebGL2 context after the timed views. Never reads
// from the simulator's colour, depth or weather attachments.
export function checkAtlas(FrontAtlas, frontField, atlasSize) {
  const gl = document.createElement('canvas').getContext('webgl2')
  const atlas = new FrontAtlas(gl)
  const motion = [0, 0, 0, 10]
  const channels = ['cloud', 'rain', 'fog', 'wet']
  let maxError = 0,
    total = 0,
    overlap = 0,
    crossings = 0,
    errorSum = 0,
    checked = 0
  const read = (x, y, width, height) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, atlas.fbo)
    const bytes = new Uint8Array(width * height * 4)
    gl.readPixels(x, y, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    return bytes
  }
  for (let i = -4; i <= 4; i++) {
    const a = i * 44500,
      b = Math.sin(i * 0.5) * 155000
    const x = (a - 0.26 * b) / 1.0676,
      z = (b + 0.26 * a) / 1.0676
    const [oa, ob] = atlas.update([x, 2300, z], motion)
    const first = atlasSize / 2 - 128
    const bytes = read(first, first, 256, 256)
    for (let j = 0; j < 256; j += 3)
      for (let k = 0; k < 256; k += 3) {
        const sa = oa + (k - 127.5) * 93.75,
          sb = ob + (j - 127.5) * 93.75
        const sample = frontField((sa - 0.26 * sb) / 1.0676, (sb + 0.26 * sa) / 1.0676)
        channels.forEach((key, c) => {
          const diff = Math.abs(sample[key] - bytes[(j * 256 + k) * 4 + c] / 255)
          maxError = Math.max(diff, maxError)
          errorSum += diff
          total++
        })
      }
    const tx = oa + 12000
    const [oa2, ob2] = atlas.update(
      [(tx - 0.26 * ob) / 1.0676, 2300, (ob + 0.26 * tx) / 1.0676],
      motion,
    )
    if (oa2 !== tx || ob2 !== ob) throw Error('Offset')
    const next = read(first - 128, first, 256, 256)
    for (let p = 0; p < bytes.length; p++) {
      overlap = Math.max(overlap, Math.abs(next[p] - bytes[p]))
      checked++
    }
    crossings++
  }
  return {
    maxError,
    meanError: errorSum / total,
    checked,
    total,
    overlap,
    crossings,
    err: gl.getError(),
    lost: gl.isContextLost(),
  }
}
