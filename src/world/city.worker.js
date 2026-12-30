import { architecture } from './architecture.js'
import { solid } from './solid.js'
import { tilePriority, limits } from './stream-city.js'
import createDecoder from 'draco3d/draco_decoder_nodejs.js'
import wasm from 'draco3d/draco_decoder.wasm?url'
import { RAD, DEG, cross, add, mul } from '../engine/math.js'

const decoderModule = fetch(wasm)
  .then((r) => r.arrayBuffer())
  .then((wasmBinary) => createDecoder({ wasmBinary }))
const manifests = new Map()
const reader = new TextDecoder()
const json = (buf, offset, size) =>
  JSON.parse(reader.decode(new Uint8Array(buf, offset, size)).replace(/\0+$/, ''))
const origin = 'https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/tileset.json'
const forests = 'https://3d.geo.admin.ch/ch.swisstopo.vegetation.3d/v1/tileset.json'
const _geo = new Float64Array(3)
function geodeticInto(x, y, z, out) {
  const e = 0.00669437999014,
    p = Math.hypot(x, y)
  let a = Math.atan2(z, p * (1 - e)),
    n = 6378137
  for (let k = 0; k < 4; k++) {
    const s = Math.sin(a)
    n = 6378137 / Math.sqrt(1 - e * s * s)
    a = Math.atan2(z + e * n * s, p)
  }
  out[0] = Math.atan2(y, x)
  out[1] = a
  out[2] = p / Math.cos(a) - n
}
function geodetic([x, y, z]) {
  geodeticInto(x, y, z, _geo)
  return [_geo[0], _geo[1], _geo[2]]
}
function trees(buffer, grid, start = 0, result = []) {
  const header = new DataView(buffer, start)
  if (header.getUint32(0, true) === 0x74706d63) {
    const children = header.getUint32(12, true)
    let child = 16
    for (let i = 0; i < children; i++) {
      const len = header.getUint32(child + 8, true)
      if (len < 16 || child + len > header.byteLength) throw Error('Ungültige CMPT-Kachel')
      trees(buffer, grid, start + child, result)
      child += len
    }
    return result
  }
  if (header.getUint32(0, true) !== 0x6d643369) throw Error('I3DM erwartet')
  const size = header.getUint32(12, true)
  const { INSTANCES_LENGTH: count, POSITION, SCALE } = json(buffer, start + 32, size)
  const pos = new Float32Array(buffer, start + 32 + size + POSITION.byteOffset, count * 3)
  const scale = new Float32Array(buffer, start + 32 + size + SCALE.byteOffset, count)
  for (let i = 0; i < count; i++) {
    const i3 = i * 3
    geodeticInto(pos[i3], pos[i3 + 1], pos[i3 + 2], _geo)
    const lon = _geo[0],
      lat = _geo[1],
      h = _geo[2]
    if (scale[i] < 1.4 || scale[i] > 57 || h < 100 || h > 2700) continue
    result.push(
      (lon * DEG - grid.lon) * grid.east,
      h - 0.7,
      (grid.lat - lat * DEG) * grid.north,
      scale[i],
    )
  }
  return result
}
function rotate(v, q) {
  if (q) {
    const u = mul(cross(q, v), 2)
    v = add(v, add(mul(u, q[3]), cross(q, u)))
  }
  // Convert glTF Y-up into the 3D Tiles Z-up reference frame.
  return [v[0], -v[2], v[1]]
}
function local(node, center, grid) {
  const [x, y, z] = node.translation || [0, 0, 0]
  const [lon, lat, height] = geodetic(add(center, [x, -z, y]))
  const offset = [(lon * DEG - grid.lon) * grid.east, height, (grid.lat - lat * DEG) * grid.north]
  const a = Math.cos(lon),
    b = Math.sin(lon),
    s = Math.sin(lat),
    c = Math.cos(lat)
  function transform(v) {
    const [x, y, z] = rotate(v, node.rotation)
    const east = -b * x + a * y,
      up = a * c * x + b * c * y + s * z,
      south = a * s * x + b * s * y - c * z
    return [east, up, south]
  }
  return { offset, x: transform([1, 0, 0]), y: transform([0, 1, 0]), z: transform([0, 0, 1]) }
}
async function decode(buffer, grid, url) {
  const dv = new DataView(buffer)
  const u = (i) => dv.getUint32(i, true)
  if (u(0) !== 0x6d643362) throw Error('B3DM erwartet')
  const { RTC_CENTER: center } = json(buffer, 28, u(12))
  const glb = 28 + u(12) + u(16) + u(20) + u(24)
  const table = u(20) ? json(buffer, 28 + u(12) + u(16), u(20)) : {}
  const doc = json(buffer, glb + 20, u(glb + 12))
  const bin = glb + 28 + u(glb + 12)
  const D = await decoderModule
  const decoder = new D.Decoder(),
    ids = new D.DracoFloat32Array(),
    pos = new D.DracoFloat32Array(),
    face = new D.DracoInt32Array()
  const vertices = [],
    indices = []
  try {
    for (const node of doc.nodes) {
      if (node.mesh == null) continue
      const xf = local(node, center, grid)
      for (const p of doc.meshes[node.mesh].primitives) {
        const compression = p.extensions?.KHR_draco_mesh_compression
        if (!compression) continue
        const view = doc.bufferViews[compression.bufferView]
        const bytes = new Int8Array(buffer, bin + (view.byteOffset || 0), view.byteLength)
        const data = new D.DecoderBuffer(),
          model = new D.Mesh()
        try {
          data.Init(bytes, bytes.length)
          const status = decoder.DecodeBufferToMesh(data, model)
          if (!status.ok()) continue
          const attr = decoder.GetAttributeByUniqueId(model, compression.attributes.POSITION)
          if (!decoder.GetAttributeFloatForAllPoints(model, attr, pos)) continue
          const bid = compression.attributes._BATCHID
          const hasIds =
            bid != null &&
            decoder.GetAttributeFloatForAllPoints(
              model,
              decoder.GetAttributeByUniqueId(model, bid),
              ids,
            )
          const base = vertices.length / 4
          const numPoints = model.num_points()
          const numFaces = model.num_faces()
          const ox = xf.offset[0],
            oy = xf.offset[1],
            oz = xf.offset[2]
          const xx = xf.x[0],
            xy = xf.x[1],
            xz = xf.x[2]
          const yx = xf.y[0],
            yy = xf.y[1],
            yz = xf.y[2]
          const zx = xf.z[0],
            zy = xf.z[1],
            zz = xf.z[2]
          for (let i = 0; i < numPoints; i++) {
            const i3 = i * 3
            const x = pos.GetValue(i3),
              y = pos.GetValue(i3 + 1),
              z = pos.GetValue(i3 + 2)
            vertices.push(
              ox + x * xx + y * yx + z * zx,
              oy + x * xy + y * yy + z * zy,
              oz + x * xz + y * yz + z * zz,
              hasIds ? ids.GetValue(i) : node.mesh,
            )
          }
          for (let i = 0; i < numFaces; i++) {
            decoder.GetFaceFromMesh(model, i, face)
            indices.push(base + face.GetValue(0), base + face.GetValue(1), base + face.GetValue(2))
          }
        } finally {
          D.destroy(model)
          D.destroy(data)
        }
      }
    }
  } finally {
    D.destroy(face)
    D.destroy(ids)
    D.destroy(pos)
    D.destroy(decoder)
  }
  return architecture(vertices, indices, table, url, grid)
}

// Traverse bounding regions in the worker. Keep a small number of regional
// manifests and only request mesh content close to the current aircraft.
function recent(key) {
  const root = manifests.get(key)
  manifests.delete(key)
  manifests.set(key, root)
  return root
}
function select(scan) {
  const { lon, lat, quality } = scan
  let tree = false
  const found = []
  const east = 111320 * Math.cos(lat * RAD),
    north = 111150
  function visit(node, url, dist = 0) {
    const r = node.boundingVolume?.region
    if (r) {
      const dx = (Math.max(r[0] * DEG, Math.min(lon, r[2] * DEG)) - lon) * east
      const dz = (lat - Math.max(r[1] * DEG, Math.min(lat, r[3] * DEG))) * north
      dist = tilePriority(scan, dx, dz, tree)
      if (!Number.isFinite(dist)) return
    }
    const uri = node.content?.uri || node.content?.url
    if (uri) {
      const resolved = new URL(uri, url)
      if (resolved.origin !== 'https://3d.geo.admin.ch') return
      const next = resolved.href
      if (manifests.has(next)) visit(recent(next), next, dist)
      else if (/\.(json|b3dm|i3dm)$/.test(next))
        found.push({ url: next, dist: dist - (next.endsWith('.json') ? 3000 : 0) })
    }
    for (const c of node.children || []) visit(c, url, dist)
  }
  const selected = []
  let edge = 0
  for (const root of quality === 0 ? [origin] : [origin, forests]) {
    tree = root === forests
    found.length = 0
    if (manifests.has(root)) visit(recent(root), root)
    else found.push({ url: root, dist: -4000 })
    const limit = limits[quality][+tree]
    found.sort((a, b) => a.dist - b.dist)
    if (!tree && found.length > limit) edge = found[limit].dist
    selected.push(...found.slice(0, limit))
  }
  return { list: selected.sort((a, b) => a.dist - b.dist), edge }
}
self.onmessage = async ({ data: m }) => {
  const { url, id } = m
  try {
    if (m.scan) {
      self.postMessage({ id, ...select(m.scan) })
    } else if (url.endsWith('.json')) {
      if (manifests.size >= 38) manifests.delete(manifests.keys().next().value)
      manifests.set(url, json(m.buffer, 0, m.buffer.byteLength).root)
      self.postMessage({ id, url, manifest: true })
    } else if (url.endsWith('.i3dm')) {
      const instances = new Float32Array(trees(m.buffer, m.grid))
      self.postMessage({ id, url, instances }, [instances.buffer])
    } else {
      const { vertices, indices, count } = await decode(m.buffer, m.grid, url)
      const collider = solid(vertices, indices)
      self.postMessage({ id, url, vertices, indices, count, collider }, [
        vertices.buffer,
        indices.buffer,
        collider.xyz.buffer,
        collider.bounds.buffer,
      ])
    }
  } catch (err) {
    self.postMessage({ id, url, error: String(err) })
  }
}
