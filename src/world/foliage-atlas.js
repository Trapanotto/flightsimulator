import { whileCompiling } from '../engine/gl.js'

// Boughs and leaf sprays, drawn once at start-up. Every needle and leaf is a
// separate stroke: red holds its brightness, green and blue the tilt of its
// surface, alpha the cover. Layers: spruce, larch, two broadleaf sprays.
export const foliageUnit = 31
const size = 512
const layers = 4

function dice(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const byte = (x) => Math.round(255 * Math.max(0, Math.min(1, x)))
const ink = (value, x, y) => `rgb(${byte(value)},${byte(0.5 + 0.5 * x)},${byte(0.5 + 0.5 * y)})`

function stroke(c, x, y, angle, length, width, value, tilt = angle) {
  c.strokeStyle = ink(value, Math.cos(tilt) * 0.8, Math.sin(tilt) * 0.8)
  c.lineWidth = width
  c.beginPath()
  c.moveTo(x, y)
  c.lineTo(x + Math.cos(angle) * length, y + Math.sin(angle) * length)
  c.stroke()
}

// A twig bends towards the tip of its bough and carries needles on both
// sides. Larch bears them in loose tufts instead.
function twig(c, rand, x, y, angle, length, bend, value, larch, depth) {
  const step = larch ? 9 : 2.6
  const n = Math.max(2, Math.round(length / step))
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const heading = angle + bend * t
    if (larch) {
      for (let k = 0; k < 11; k++) {
        const a = rand() * Math.PI * 2
        stroke(c, x, y, a, 6 + 6 * rand(), 1.9, value * (0.75 + 0.55 * rand()))
      }
      stroke(c, x, y, heading, step + 1, 2, 0.24)
    } else {
      const reach = (5 + 3.5 * rand()) * (1 - 0.6 * t * t)
      for (const side of [-1, 1])
        stroke(
          c,
          x,
          y,
          heading + side * (0.62 + 0.3 * rand()),
          reach,
          1.9,
          value * (0.7 + 0.35 * t + 0.32 * rand()),
          heading + side * 1.3,
        )
    }
    if (depth && i > 1 && i < n - 1 && i % (larch ? 2 : 9) === 0) {
      const side = (i / (larch ? 2 : 9)) % 2 ? 1 : -1
      const rest = length * (1 - t) * 0.4 + 5
      twig(c, rand, x, y, heading + side * 0.72, rest, -side * 0.24, value * 0.93, larch, 0)
    }
    x += Math.cos(heading) * step
    y += Math.sin(heading) * step
  }
}

// The bough grows from the lower edge of the picture to its upper edge.
function bough(c, rand, larch) {
  const pairs = larch ? 11 : 12
  for (let i = 0; i < pairs; i++) {
    const t = (i + 0.4 * rand()) / pairs
    for (const side of [-1, 1]) {
      const y = 500 - 468 * t
      const x = 256 + 7 * Math.sin(t * 5)
      const reach = 236 * Math.pow(1 - t, 0.72) * Math.min(1, 0.36 + 3.2 * t) * (0.7 + 0.36 * rand())
      const lean = 0.88 + 0.24 * rand() - 0.22 * t
      const value = 0.37 + 0.13 * t + 0.13 * rand()
      twig(c, rand, x, y, -Math.PI / 2 + side * lean, reach, -side * 0.42, value, larch, 1)
    }
  }
  if (larch) stroke(c, 256, 506, -Math.PI / 2, 470, 4, 0.2)
  twig(c, rand, 256, 500, -Math.PI / 2, 484, 0, 0.5, larch, 0)
}

function leaf(c, x, y, angle, length, value) {
  const dx = Math.cos(angle) * length
  const dy = Math.sin(angle) * length
  for (const side of [-1, 1]) {
    // Both halves of the blade fold along the midrib and catch the light
    // differently.
    const nx = Math.cos(angle + side * 1.57) * 0.75
    const ny = Math.sin(angle + side * 1.57) * 0.75
    c.fillStyle = ink(value * (side > 0 ? 1.08 : 0.9), nx, ny)
    c.beginPath()
    c.moveTo(x, y)
    c.quadraticCurveTo(
      x + dx * 0.45 - side * dy * 0.42,
      y + dy * 0.45 + side * dx * 0.42,
      x + dx,
      y + dy,
    )
    c.closePath()
    c.fill()
  }
}
function spray(c, rand, sprigs) {
  const items = []
  for (let i = 0; i < sprigs; i++) {
    const a = i * 2.39996 + rand()
    const r = 176 * Math.sqrt((i + 0.4) / sprigs) * (0.78 + 0.36 * rand())
    items.push([256 + Math.cos(a) * r, 256 + Math.sin(a) * r, a, rand()])
  }
  // Rear leaves first: they lie in the shade of those drawn over them.
  for (let layer = 0; layer < 3; layer++)
    for (const [x, y, a, s] of items) {
      const n = 7
      for (let k = 0; k < n; k++) {
        const t = k / (n - 1)
        const heading = a + (s - 0.5) * 1.6
        const px = x + Math.cos(heading) * (t - 0.4) * 62 + (rand() - 0.5) * 20
        const py = y + Math.sin(heading) * (t - 0.4) * 62 + (rand() - 0.5) * 20
        const turn = heading + (k % 2 ? 1 : -1) * (0.95 - 0.5 * t) + (rand() - 0.5) * 0.7
        leaf(c, px, py, turn, 19 + 12 * rand(), (0.27 + 0.1 * layer) * (0.8 + 0.45 * rand()))
      }
    }
}

// Averaging alpha thins out fine needles until distant boughs dissolve.
// Rescale each level so that the same share of it passes the cut-off.
export function coverageLevels(data, width, cutoff = 0.5) {
  const share = (level, scale) => {
    let n = 0
    for (let i = 3; i < level.length; i += 4) if (level[i] * scale >= cutoff * 255) n++
    return (4 * n) / level.length
  }
  const target = share(data, 1)
  const levels = [data]
  let raw = data
  for (let w = width; w > 1; w /= 2) {
    const h = w / 2
    const next = new Uint8ClampedArray(h * h * 4)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < h; x++) {
        const at = [0, 4, 4 * w, 4 * w + 4].map((o) => (2 * y * w + 2 * x) * 4 + o)
        const sum = at.reduce((s, i) => s + raw[i + 3], 0)
        const to = (y * h + x) * 4
        for (let k = 0; k < 3; k++)
          next[to + k] = sum
            ? at.reduce((s, i) => s + raw[i + k] * raw[i + 3], 0) / sum
            : at.reduce((s, i) => s + raw[i + k], 0) / 4
        next[to + 3] = sum / 4
      }
    raw = next
    let low = 0.25
    let high = 8
    for (let i = 0; i < 12; i++) {
      const mid = (low + high) / 2
      if (share(next, mid) < target) low = mid
      else high = mid
    }
    const level = next.slice()
    if (h >= 8) for (let i = 3; i < level.length; i += 4) level[i] *= high
    levels.push(level)
  }
  return levels
}

// Give empty texels the colour of their surroundings, so filtering does not
// draw a dark outline around each needle.
function bleed(data) {
  const mean = [0, 0, 0]
  let n = 0
  for (let i = 0; i < data.length; i += 4)
    if (data[i + 3] > 127) {
      for (let k = 0; k < 3; k++) mean[k] += data[i + k]
      n++
    }
  for (let i = 0; i < data.length; i += 4)
    if (data[i + 3] < 8) for (let k = 0; k < 3; k++) data[i + k] = mean[k] / Math.max(1, n)
}

export function foliageAtlas(gl) {
  let canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const c = canvas.getContext('2d', { willReadFrequently: true })
  c.lineCap = 'round'
  const tex = gl.createTexture()
  gl.activeTexture(gl.TEXTURE0 + foliageUnit)
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex)
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 10, gl.RGBA8, size, size, layers)
  const draw = (layer) => {
    if (gl.isContextLost()) return
    gl.activeTexture(gl.TEXTURE0 + foliageUnit)
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    c.clearRect(0, 0, size, size)
    const rand = dice(71 + 13 * layer)
    if (layer < 2) bough(c, rand, layer === 1)
    else spray(c, rand, layer === 2 ? 30 : 22)
    const { data } = c.getImageData(0, 0, size, size)
    bleed(data)
    coverageLevels(data, size).forEach((level, i) => {
      const w = size >> i
      const bytes = new Uint8Array(level.buffer)
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, i, 0, 0, layer, w, w, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
    })
    gl.activeTexture(gl.TEXTURE0)
    if (layer === layers - 1) canvas = null
  }
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic')
  if (aniso) gl.texParameterf(gl.TEXTURE_2D_ARRAY, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4)
  gl.activeTexture(gl.TEXTURE0)
  for (let layer = 0; layer < layers; layer++) whileCompiling(gl, () => draw(layer))
  return tex
}
