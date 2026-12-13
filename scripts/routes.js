// swissTLMRegio 2026, EPSG:2056. The original zipped SHP dataset is available
// via data.geo.admin.ch. Only the Road, Ship and Building layers are needed.
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'

function read(name, fn) {
  const root = join(process.argv[2] ?? '.playwright', 'swissTLMRegio_' + name)
  const geom = readFileSync(root + '.shp')
  const b = readFileSync(root + '.dbf')
  const fields = {}
  let pos = b.readUInt16LE(8) + 1
  for (let i = 32; i < b.readUInt16LE(8) - 1; i += 32) {
    const field = b
        .subarray(i, i + 11)
        .toString()
        .split('\0')[0],
      len = b[i + 16]
    fields[field] = [pos, pos + len]
    pos += len
  }
  let idx = 0
  for (let start = 100; start < geom.length; idx++) {
    const stride = idx * b.readUInt16LE(10)
    const get = (k) =>
      b
        .subarray(stride + fields[k][0], stride + fields[k][1])
        .toString()
        .trim()
    fn(geom, start + 8, get)
    start += 8 + geom.readInt32BE(start + 4) * 2
  }
}
// Polynomial approximation to the LV95 -> WGS84 transform. Metre-scale
// game coordinates are packed as signed angular offsets, 1e-5 degrees.
function geo(x, y) {
  const a = (x - 2600000) / 1e6,
    b = (y - 1200000) / 1e6
  return [
    Math.round(
      ((2.6779094 + 4.728982 * a + 0.791484 * a * b + 0.1306 * a * b * b - 0.0436 * a * a * a) *
        1000000) /
        3.6,
    ),
    Math.round(
      ((16.9023892 +
        3.238272 * b -
        0.270978 * a * a -
        0.002528 * b * b -
        0.0447 * a * a * b -
        0.014 * b * b * b) *
        1000000) /
        3.6,
    ),
  ]
}
const w = 4096,
  h = 3072
const settlements = new Uint8Array(w * h)
read('Building', (buf, p) => {
  const x = (buf.readDoubleLE(p + 4) + buf.readDoubleLE(p + 20)) * 0.5
  const y = (buf.readDoubleLE(p + 12) + buf.readDoubleLE(p + 28)) * 0.5
  const [a, b] = geo(x, y)
  const u = ((a - 525000) * w) / 600000,
    v = ((4810000 - b) * h) / 280000
  const tx = Math.floor(u),
    ty = Math.floor(v)
  if (tx < 2 || tx > w - 3 || ty < 2 || ty > h - 3) return
  for (let i = -2; i <= 2; i++)
    for (let j = -2; j <= 2; j++) {
      const id = tx + i + (ty + j) * w
      const length = (tx + i + 0.5 - u) ** 2 + (ty + j + 0.5 - v) ** 2
      settlements[id] = Math.min(255, settlements[id] + Math.round(103 * Math.exp(-length * 1.27)))
    }
})
const bytes = Buffer.alloc(24000000)
let at = 0,
  roads = 0,
  boats = 0
function emit(path, type) {
  if (path.length < 2) return
  let length = 0
  for (let j = 1; j < path.length; j++)
    length += Math.hypot((path[j][0] - path[j - 1][0]) * 0.76, (path[j][1] - path[j - 1][1]) * 1.11)
  if (length < (type === 3 ? 42 : 74)) return
  bytes.writeUInt16LE(path.length, at)
  bytes.writeUInt16LE(type, at + 2)
  bytes.writeInt32LE(path[0][0], at + 4)
  bytes.writeInt32LE(path[0][1], at + 8)
  at += 12
  for (let i = 1; i < path.length; i++) {
    for (let k = 0; k < 2; k++) {
      bytes.writeInt16LE(path[i][k] - path[i - 1][k], at)
      at += 2
    }
  }
  if (type === 3) boats++
  else roads++
}
for (const dataset of ['Road', 'Ship']) {
  read(dataset, (buf, p, get) => {
    const ship = dataset === 'Ship'
    const kind = get('OBJVAL')
    if (
      !ship &&
      (get('BANNED') === 'True' ||
        get('UNDERCONST') === '1' ||
        get('CONSTRUCT') === 'Tunnel' ||
        get('RST') !== 'Paved' ||
        !/^(HauptStr|Autob|Autostr|VerbindStr|NebenStr6)/.test(kind))
    )
      return
    const type = ship ? 3 : kind.startsWith('Auto') ? 2 : kind.startsWith('Haupt') ? 1 : 0
    const parts = buf.readInt32LE(p + 36)
    for (let j = 0; j < parts; j++) {
      const start = buf.readInt32LE(p + 44 + j * 4),
        end = j === parts - 1 ? buf.readInt32LE(p + 40) : buf.readInt32LE(p + 48 + j * 4)
      let path = []
      for (let i = start; i < end; i++) {
        const c = p + 44 + parts * 4 + i * 16
        const pt = geo(buf.readDoubleLE(c), buf.readDoubleLE(c + 8))
        if (pt[0] < 525000 || pt[0] > 1125000 || pt[1] < 4530000 || pt[1] > 4810000) {
          emit(path, type)
          path = []
          continue
        }
        const prev = path.at(-1)
        if (prev && Math.abs(prev[0] - pt[0]) + Math.abs(prev[1] - pt[1]) < 3 && i < end - 1) continue
        path.push(pt)
        if (
          path.length > 1 &&
          !ship &&
          Math.hypot((path[0][0] - pt[0]) * 0.76, (path[0][1] - pt[1]) * 1.11) > 2900
        ) {
          emit(path, type)
          path = [pt]
        }
      }
      emit(path, type)
    }
  })
}
for (const [name, data] of [
  ['routes', bytes.subarray(0, at)],
  ['settlements', settlements],
]) {
  const packed = gzipSync(data, { level: 9 })
  writeFileSync('public/' + name + '.bin', packed)
  console.log(name, packed.length)
}
console.log(roads, 'roads', boats, 'shipping lines')
