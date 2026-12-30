import { VectorTile, classifyRings } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import earcut from 'earcut'
import { buildingSeed } from './architecture.js'
// Pack two vertices per corner, shared between the sides and the triangulated
// roof. A point on the largest roof triangle samples terrain and detail coverage,
// even on a courtyard, a horseshoe or a concave footprint.
// Move every corner of a closed outline inwards by the same distance. Returns
// null where a narrow wing would turn inside out.
export function insetRing(coords, distance) {
  const n = coords.length / 2
  let turn = 0
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    turn += coords[2 * i] * coords[2 * j + 1] - coords[2 * j] * coords[2 * i + 1]
  }
  const side = Math.sign(turn)
  const edges = []
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const dx = coords[2 * j] - coords[2 * i],
      dy = coords[2 * j + 1] - coords[2 * i + 1],
      l = Math.hypot(dx, dy)
    if (l < 1) return null
    edges.push([dx / l, dy / l])
  }
  const out = []
  for (let i = 0; i < n; i++) {
    const [ax, ay] = edges[(i + n - 1) % n],
      [bx, by] = edges[i]
    const nx = -(ay + by) * side,
      ny = (ax + bx) * side
    const along = 1 + ax * bx + ay * by
    if (along < 0.25) return null
    out.push(coords[2 * i] + (nx * distance) / along, coords[2 * i + 1] + (ny * distance) / along)
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const dx = out[2 * j] - out[2 * i],
      dy = out[2 * j + 1] - out[2 * i + 1]
    if (dx * edges[i][0] + dy * edges[i][1] < 1) return null
  }
  return out.map(Math.round)
}
export function shells(features, extent = 4096) {
  const vertices = [],
    groups = [[], [], []],
    scale = 4096 / extent
  let count = 0,
    underside = 0
  for (const { rings, properties, id } of features) {
    const top = Number(properties.render_height),
      bottom = Number(properties.render_min_height || 0)
    if (
      !Number.isFinite(top) ||
      top <= Math.max(bottom, 1) ||
      top > 350 ||
      bottom < 0 ||
      !Number.isFinite(bottom)
    )
      continue
    for (const poly of classifyRings(rings)) {
      const coords = [],
        holes = []
      let xmin = Infinity,
        xmax = -Infinity,
        ymin = Infinity,
        ymax = -Infinity
      for (const ring of poly) {
        const end =
          ring.length -
          Number(ring[0].x === ring[ring.length - 1].x && ring[0].y === ring[ring.length - 1].y)
        if (end < 3) continue
        if (coords.length) holes.push(coords.length / 2)
        for (let i = 0; i < end; i++) {
          const x = Math.round(ring[i].x * scale),
            y = Math.round(ring[i].y * scale)
          coords.push(x, y)
          xmin = Math.min(xmin, x)
          xmax = Math.max(xmax, x)
          ymin = Math.min(ymin, y)
          ymax = Math.max(ymax, y)
        }
      }
      if (xmax <= 0 || ymax <= 0 || xmin >= 4096 || ymin >= 4096 || coords.length > 8192) continue
      const tris = earcut(coords, holes, 2)
      let max = 0,
        area = 0,
        mx = 0,
        my = 0
      for (let k = 0; k < tris.length; k += 3) {
        const a = tris[k] * 2,
          b = tris[k + 1] * 2,
          c = tris[k + 2] * 2
        const x = coords[a],
          y = coords[a + 1]
        const w = Math.abs(
          (coords[b] - x) * (coords[c + 1] - y) - (coords[c] - x) * (coords[b + 1] - y),
        )
        area += w
        if (w <= max) continue
        max = w
        mx = Math.round((x + coords[b] + coords[c]) / 3)
        my = Math.round((y + coords[b + 1] + coords[c + 1]) / 3)
      }
      if (max === 0 || (area < 108 && top < 9)) continue
      const score = Math.sqrt(area * 0.08) * top
      const group = score > 275 || top > 26 ? 0 : score > 62 ? 1 : 2
      const indices = groups[group]
      const base = vertices.length / 6
      const seed =
        Math.floor(buildingSeed(id || [xmin, ymin, xmax, ymax, top].join('/')) * 8192) + group * 8192
      // Heights in decimetres. Project the lower edge under the terrain so
      // stepped mountain slopes cannot leave the houses hanging above the ground.
      const hi = Math.round(top * 10),
        lo = bottom ? Math.round(bottom * 10) : -96
      let eave = hi
      let corner = 0
      if (coords.length === 8 && !bottom && top >= 4 && top < 27 && area < 9000 && seed % 11 > 2) {
        const ab = Math.hypot(coords[0] - coords[2], coords[1] - coords[3])
        const bc = Math.hypot(coords[2] - coords[4], coords[3] - coords[5])
        const short = Math.min(ab, bc)
        if (short > 8 && area > ab * bc * 1.47 && area < ab * bc * 2.6) {
          corner = ab < bc ? 1 : 0
          eave -= Math.round(Math.min(hi * 0.36, short * 1.08, 47))
        }
      }
      // Angled houses carry a hipped roof along all their eaves.
      let deck = null
      const angled = eave === hi && !holes.length && !bottom && coords.length <= 40
      if (angled && top >= 5 && top < 25 && area < 42000 && seed % 11 > 2) {
        for (const run of [13, 9, 6]) {
          deck = insetRing(coords, run)
          if (!deck) continue
          eave -= Math.round(Math.min(hi * 0.33, run * 3.4))
          break
        }
      }
      if (bottom) underside++
      for (let k = 0; k < coords.length; k += 2) {
        const x = coords[k],
          y = coords[k + 1]
        vertices.push(x, y, mx, my, eave, seed, x, y, mx, my, lo, seed)
      }
      if (deck) {
        const upper = vertices.length / 6,
          n = deck.length / 2
        for (let k = 0; k < n; k++) vertices.push(deck[2 * k], deck[2 * k + 1], mx, my, hi, seed)
        for (const j of tris) indices.push(upper + j)
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n
          indices.push(base + 2 * i, base + 2 * j, upper + i, base + 2 * j, upper + j, upper + i)
        }
      } else if (eave === hi) for (const j of tris) indices.push(base + j * 2)
      else {
        const a = 2 * (corner & 3),
          b = 2 * ((corner + 1) & 3),
          c = 2 * ((corner + 2) & 3),
          d = 2 * ((corner + 3) & 3)
        const hip = seed % 3 === 0 ? 0.16 : 0
        const ridge = (i, j, k, l) => {
          for (let axis = 0; axis < 2; axis++)
            vertices.push(
              Math.round(
                ((coords[i + axis] + coords[j + axis]) * (1 - hip) +
                  (coords[k + axis] + coords[l + axis]) * hip) *
                  0.5,
              ),
            )
          vertices.push(mx, my, hi, seed)
        }
        ridge(a, d, b, c)
        ridge(b, c, a, d)
        indices.push(
          base + a,
          base + b,
          base + 8,
          base + b,
          base + 9,
          base + 8,
          base + c,
          base + d,
          base + 9,
          base + d,
          base + 8,
          base + 9,
          base + d,
          base + a,
          base + 8,
          base + b,
          base + c,
          base + 9,
        )
      }
      let first = 0
      for (let h = 0; h <= holes.length; h++) {
        const last = h < holes.length ? holes[h] : coords.length / 2
        for (let j = first; j < last; j++) {
          const a = base + j * 2,
            b = base + (j + 1 === last ? first : j + 1) * 2
          indices.push(a, b, a + 1, b, b + 1, a + 1)
        }
        first = last
      }
      count++
    }
  }
  const length = groups.reduce((total, g) => total + g.length, 0)
  const indices = vertices.length / 6 < 65535 ? new Uint16Array(length) : new Uint32Array(length)
  const stops = []
  let at = 0
  for (const g of groups) {
    indices.set(g, at)
    at += g.length
    stops.push(at)
  }
  return { vertices: new Int16Array(vertices), indices, stops, count, underside }
}
function treePoints({ landcover_pt: points, landcover: areas }) {
  const out = []
  function plant(x, y, wood) {
    if (x < 0 || y < 0 || x >= 4096 || y >= 4096) return
    const seed = (Math.imul((x * 1619) ^ (y * 31337), 15485863) >>> 0) / 4294967296
    out.push(x, y, Math.floor((wood ? 11 : 7) + seed * 12), Math.floor(seed * 32767))
  }
  if (points)
    for (let i = 0; i < points.length; i++) {
      const f = points.feature(i)
      if (f.properties.class !== 'tree') continue
      for (const r of f.loadGeometry())
        for (const p of r)
          plant(Math.round((p.x * 4096) / f.extent), Math.round((p.y * 4096) / f.extent), false)
    }
  // Sample wooded polygons with an even/odd scanline, including clearings.
  if (areas) {
    const rows = Array.from({ length: 91 }, () => [])
    for (let i = 0; i < areas.length; i++) {
      const f = areas.feature(i)
      if (f.properties.class !== 'wood' || f.extent !== 4096) continue
      const rings = f.loadGeometry()
      for (let r = 0; r < 91; r++) rows[r].length = 0
      for (const ring of rings)
        for (let j = 1; j < ring.length; j++) {
          let a = ring[j - 1],
            b = ring[j]
          if (b.y < a.y) {
            const tmp = a
            a = b
            b = tmp
          }
          for (
            let k = Math.max(0, Math.ceil((a.y - 22) / 45));
            k < rows.length && k * 45 + 22 < b.y;
            k++
          ) {
            rows[k].push(a.x + ((k * 45 + 22 - a.y) * (b.x - a.x)) / (b.y - a.y))
          }
        }
      for (let row = 0; row < rows.length; row++) {
        const hits = rows[row].sort((a, b) => a - b)
        for (let k = 1; k < hits.length; k += 2) {
          for (
            let x = Math.max(0, Math.ceil(hits[k - 1] / 43) * 43);
            x < hits[k] && x < 4096;
            x += 43
          ) {
            let v = Math.imul(x + 13713 * row, 0x9e3779b1)
            v = Math.imul(v ^ (v >>> 16), 0x7feb352d)
            v = (v ^ (v >>> 13)) >>> 0
            plant(x + (v % 43) - 21, row * 45 + 22 + ((v >>> 12) % 45) - 22, true)
          }
        }
      }
    }
  }
  return new Int16Array(out)
}
export function decodeFootprints(data) {
  const layers = new VectorTile(new PbfReader(new Uint8Array(data))).layers
  const b = layers.building
  function* features() {
    if (!b) return
    for (let i = 0; i < b.length; i++) {
      const f = b.feature(i)
      if (f.type === 3) yield { rings: f.loadGeometry(), properties: f.properties, id: f.id }
    }
  }
  return { ...shells(features(), b?.extent), trees: treePoints(/** @type {any} */ (layers)) }
}
