// Untextured test massif. Fractal ridges give the shader faces, saddles,
// shadows and several kilometres of changing pixel footprint in one view.
export function massif() {
  const size = 385
  const step = 12000 / (size - 1)
  const v = new Float32Array(6 * size * size)
  const indices = new Uint32Array(6 * (size - 1) ** 2)
  const hash = (x, z) => {
    let h = Math.imul(x, 254039) ^ Math.imul(z, 2235911)
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b)
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296
  }
  const mix = (a, b, t) => a + (b - a) * t
  function sample(x, z) {
    const a = Math.floor(x),
      b = Math.floor(z)
    return mix(
      mix(hash(a, b), hash(a + 1, b), x - a),
      mix(hash(a, b + 1), hash(a + 1, b + 1), x - a),
      z - b,
    )
  }
  function height(x, z) {
    let u = (x + 7183) / 3361,
      w = (z - 3677) / 3361
    let y = 1430 + Math.abs(x + 740 * Math.cos(z * 0.0014)) * 0.15
    y += 1200 * Math.exp(-(((z + 4100 + x * 0.43) / 1430) ** 2))
    for (let i = 0; i < 8; i++) {
      y += (0.369 - Math.abs(0.5 - sample(u, w))) * 2350 * 0.52 ** i
      const a = u * 1.864 + w * 0.944
      w = w * 1.864 - u * 0.944
      u = a
    }
    return y
  }
  let n = 0
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const p = j * size + i,
        x = i * step - 6000,
        z = j * step + 44 - 12000
      const dx = height(x + step, z) - height(x - step, z),
        dz = height(x, z + step) - height(x, z - step)
      const len = Math.hypot(dx, dz, 2 * step)
      v.set([i * step, height(x, z), j * step, -dx / len, (2 * step) / len, -dz / len], 6 * p)
      if (i && j) {
        indices.set([p - size - 1, p - 1, p - size, p - 1, p, p - size], n)
        n += 6
      }
    }
  return { v, indices, count: n, low: 500, high: 5000 }
}
