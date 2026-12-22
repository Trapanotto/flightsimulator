// Split only long edges where interpolated rock normals can produce a
// visible displacement. Both triangles sharing an edge choose the same
// midpoint. The source mesh remains intact for collision and height queries.
export function cliffMesh({ v, indices, count, high }, width, depth, zoom) {
  if (zoom < 13 || high < 580 || count > 150000 || !count) return null
  let area = 0
  for (let k = 0; k < count; k += 3) {
    const a = indices[k] * 6,
      b = indices[k + 1] * 6,
      c = indices[k + 2] * 6
    if (Math.min(v[a + 4], v[b + 4], v[c + 4]) > 0.825) continue
    const x = v[b] - v[a],
      y = v[b + 1] - v[a + 1],
      z = v[b + 2] - v[a + 2]
    const u = v[c] - v[a],
      w = v[c + 1] - v[a + 1],
      r = v[c + 2] - v[a + 2]
    area += 0.5 * Math.sqrt((y * r - z * w) ** 2 + (z * u - x * r) ** 2 + (x * w - y * u) ** 2)
  }
  if (area < 26) return null
  const points = v.length / 6
  const budget = [1344, 2496, 4608, 6912, 9600][Math.min(zoom - 13, 4)]
  const gap = Math.max(1.12, Math.min(width, depth) / 85, Math.sqrt((area * 3.9) / budget))
  const margin = Math.min(17, gap * 1.7)
  const vertices = new Float32Array((points + budget) * 7)
  const faces = new Uint32Array(indices.length + budget * 6)
  const midpoints = new Map()
  let n = 0,
    write = 0
  function append(x, y, z, nx, ny, nz) {
    const k = n * 7
    vertices[k] = x
    vertices[k + 1] = y
    vertices[k + 2] = z
    vertices[k + 3] = nx
    vertices[k + 4] = ny
    vertices[k + 5] = nz
    // Leave skirts and boundaries exactly on the surveyed surface even
    // across neighbouring tiles with different edge spacing.
    const distance = Math.min(x, z, width - x, depth - z)
    const steep = Math.max(0, Math.min(1, (0.825 - ny) * 3.1))
    vertices[k + 6] = steep * steep * (3 - 2 * steep) * Math.max(0, Math.min(1, distance / margin))
    return n++
  }
  for (let i = 0; i < v.length; i += 6) append(v[i], v[i + 1], v[i + 2], v[i + 3], v[i + 4], v[i + 5])
  const limit = points + budget
  function midpoint(a, b) {
    const key = Math.min(a, b) * limit + Math.max(a, b)
    const cached = midpoints.get(key)
    if (cached !== undefined) return cached
    const i = a * 7,
      j = b * 7
    const index = append(
      0.5 * (vertices[i] + vertices[j]),
      0.5 * (vertices[i + 1] + vertices[j + 1]),
      0.5 * (vertices[i + 2] + vertices[j + 2]),
      0.5 * (vertices[i + 3] + vertices[j + 3]),
      0.5 * (vertices[i + 4] + vertices[j + 4]),
      0.5 * (vertices[i + 5] + vertices[j + 5]),
    )
    midpoints.set(key, index)
    return index
  }
  function length2(a, b) {
    const i = a * 7,
      j = b * 7
    if (Math.min(vertices[i + 4], vertices[j + 4]) > 0.825) return 0
    return (
      (vertices[i] - vertices[j]) ** 2 +
      (vertices[i + 1] - vertices[j + 1]) ** 2 +
      (vertices[i + 2] - vertices[j + 2]) ** 2
    )
  }
  function split(a, b, c, level = 0) {
    if (n >= limit || write >= faces.length || level > 32) return false
    const ab = length2(a, b),
      bc = length2(b, c),
      ca = length2(c, a)
    if (Math.max(ab, bc, ca) <= gap * gap) {
      faces[write++] = a
      faces[write++] = b
      faces[write++] = c
      return true
    }
    let x = a,
      y = b,
      z = c
    if (bc > ab && bc >= ca) {
      x = b
      y = c
      z = a
    } else if (ca > ab && ca > bc) {
      x = c
      y = a
      z = b
    }
    const m = midpoint(x, y)
    return split(x, m, z, level + 1) && split(m, y, z, level + 1)
  }
  for (let k = 0; k < count; k += 3) if (!split(indices[k], indices[k + 1], indices[k + 2])) return null
  if (n === points) return null
  const skirts = indices.subarray(count)
  if (write + skirts.length > faces.length) return null
  faces.set(skirts, write)
  return { v: vertices.subarray(0, n * 7), indices: faces.subarray(0, write + skirts.length) }
}

// Density is anchored in local metres and fades at the same distance on
// parent and child tiles. Folded ledges actually alter depth and silhouette.
export const cliffGLSL = `
layout(location=2) in float cliffWeight;
uniform float cliffReveal;
vec3 rockShape(vec3 here,vec3 rel,inout vec3 normal){
  float amount=cliffWeight*cliffReveal*smoothstep(510.,1030.,here.y)*
    (1.-smoothstep(1280.,4300.,length(rel)));
  if(amount<.001)return rel;
  vec3 q=here;
  q.y+=.167*q.x-.111*q.z;
  float fold=noise3(q*.017)-.5;
  q.y+=5.16*fold;
  vec4 slab=textureLod(noiseTex,q*vec3(.046,.23,.053)/64.,0.)-.5;
  vec4 fault=textureLod(noiseTex,q*vec3(.118,.039,.142)/64.,0.)-.5;
  float crest=1.-smoothstep(.0,.31,abs(slab.x-.05));
  float stepFace=smoothstep(-.16,.26,fault.x+.26*fold);
  float ledge=(stepFace*1.08+crest*.93+fold*.57-.715)*amount;
  float relief=ledge*1.68*smoothstep(1.,7.,length(rel));
  vec3 n=normalize(normal);
  normal=normalize(n-amount*(slab.gba*vec3(.42,1.39,.34)+fault.gba*vec3(1.21,.35,1.16)));
  return rel+relief*n;
}
`

export function splitTerrainTile({ height, distance, threshold, behind, eco, divided }) {
  // Hold an existing subdivision a little longer on the return path.
  const boundary = threshold * distance * (behind ? 2.8 : 1) * (eco ? 1.48 : 1)
  return height > boundary * (divided ? 0.87 : 1)
}
