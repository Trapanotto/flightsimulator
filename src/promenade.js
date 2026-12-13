// The stonework, lampposts and walking paths share the same metre frame.
// Keep a separate path on each side of the bridge to leave the crossings free.
export const banks = [
  [
    [-106, -335, 408.15],
    [-109, -226, 408.1],
    [-111, -165, 409.93],
  ],
  [
    [-97, -163, 410.14],
    [-98, -146, 409.99],
    [-104, -95, 409.35],
    [-103, -31, 409.24],
  ],
  [
    [-44, -310, 408.38],
    [-38, -212, 408.68],
    [-31, -179, 409.63],
  ],
  [
    [-32, -176, 409.88],
    [-31, -157, 409.7],
    [-23, -110, 408.21],
    [-11, -67, 408.47],
    [11, -24, 408.69],
    [31, 36, 408.8],
  ],
]
const paths = banks.map((line) => {
  const pieces = []
  let length = 0
  for (let i = 1; i < line.length; i++) {
    const [x, z, y] = line[i - 1],
      [u, v, h] = line[i],
      d = Math.hypot(u - x, v - z)
    pieces.push({
      x,
      z,
      y,
      cos: (u - x) / d,
      sin: (v - z) / d,
      slope: (h - y) / d,
      at: length,
      end: length + d,
    })
    length += d
  }
  return { pieces, length, land: line[0][0] < -70 ? 1 : -1 }
})

export function shoreWalkers(time, night) {
  const actors = []
  for (const [k, path] of paths.entries()) {
    const { land, pieces, length } = path
    for (const dir of [-1, 1]) {
      const n = Math.max(2, Math.floor(length / 21))
      for (let j = 0; j < n; j++) {
        const seed = (j * 0.618034 + k * 0.172 + dir * 0.337 + 1) % 1
        // Same speed per lane so that nobody overtakes through another figure.
        const speed = 1.17 + 0.063 * k + 0.035 * dir
        const s =
          (((time * dir * speed + ((j + 0.17 + 0.68 * seed) * length) / n) % length) + length) % length
        const fade = Math.min(1, s / 6, (length - s) / 6, Math.max(0, (1 - seed - night * 0.64) * 8))
        if (fade <= 0) continue
        const seg = pieces.find((p) => s < p.end) ?? pieces.at(-1)
        const d = s - seg.at
        const lateral = land * (3.18 + dir * 0.618 + 0.085 * Math.sin(seed * 36))
        const scale = 0.91 + 0.16 * seed
        actors.push({
          model: 'walk',
          x: seg.x + seg.cos * d - seg.sin * lateral,
          z: seg.z + seg.sin * d + seg.cos * lateral,
          y: seg.y + seg.slope * d + 0.15,
          cos: seg.cos * dir,
          sin: seg.sin * dir,
          tilt: 0,
          scale,
          seed,
          phase: (((time * speed) / (1.49 * scale) + seed) % 1) * Math.PI * 2,
          alpha: fade * fade * (3 - 2 * fade),
        })
      }
    }
  }
  return actors
}
