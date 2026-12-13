// One public BAFU vector query at build-data time. The game uses this
// local water mask with streamed terrain and orthophotos.
import { gzipSync } from 'node:zlib'
import { readFileSync, writeFileSync } from 'node:fs'
const url =
  'https://api3.geo.admin.ch/rest/services/api/MapServer/identify?geometryType=esriGeometryEnvelope&geometry=5.4,45.6,10.95,47.99&imageDisplay=800,600,96&mapExtent=5.4,45.6,10.95,47.99&tolerance=0&layers=all:ch.bafu.vec25-seen&sr=4326&geometryFormat=geojson&returnGeometry=true&limit=200'
const { results } = process.argv[2]
  ? JSON.parse(readFileSync(process.argv[2], 'utf8'))
  : await (await fetch(url)).json()
function pack(ring) {
  let x = 0,
    y = 0
  return ring.flatMap(([lng, lat]) => {
    const u = Math.round(lng * 1e6),
      v = Math.round(lat * 1e6)
    const pair = [u - x, v - y]
    x = u
    y = v
    return pair
  })
}
if (!results?.length || results.length >= 200) throw Error('Seendaten auf Vollständigkeit prüfen')
const out = results.map(({ featureId, properties: p, geometry: g }) => {
  if (g.type !== 'MultiPolygon') throw Error('Geometrietyp')
  return [featureId, p.name, p.hoehenlage_muem, g.coordinates.map((poly) => poly.map(pack))]
})
const blob = gzipSync(JSON.stringify(out), { level: 9 })
writeFileSync(new URL('../public/seen.bin', import.meta.url), blob)
console.log(out.length, 'Seeobjekte in', blob.byteLength, 'Bytes')
