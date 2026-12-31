// Tiny Mapbox vector tile reader: only what the scenery needs.
export type Tag = string | number | boolean
export interface MvtFeature {
  /** 1 point, 2 line, 3 polygon */
  type: number
  tags: Record<string, Tag>
  /** Flat x, y lists in tile units (y down); polygon rings are not closed. */
  parts: number[][]
}
export interface MvtLayer {
  name: string
  extent: number
  features: MvtFeature[]
}

const text = new TextDecoder()

class Reader {
  pos: number
  end: number
  readonly b: Uint8Array
  constructor(b: Uint8Array, pos = 0, end = b.length) {
    this.b = b
    this.pos = pos
    this.end = Math.min(end, b.length)
  }
  /** Unsigned varint; exact up to 2^53. */
  varint() {
    let v = 0
    let scale = 1
    while (this.pos < this.end) {
      const byte = this.b[this.pos++]
      v += (byte & 127) * scale
      if (byte < 128) return v
      scale *= 128
    }
    throw new Error('MVT: truncated')
  }
  sub() {
    const n = this.varint()
    const r = new Reader(this.b, this.pos, this.pos + n)
    if (this.pos + n > this.end) throw new Error('MVT: truncated')
    this.pos += n
    return r
  }
  string() {
    const r = this.sub()
    return text.decode(this.b.subarray(r.pos, r.end))
  }
  skip(wire: number) {
    if (wire === 0) this.varint()
    else if (wire === 1) this.pos += 8
    else if (wire === 2) this.sub()
    else if (wire === 5) this.pos += 4
    else throw new Error('MVT: wire type ' + wire)
  }
  /** Calls fn(field, wire) for every field; fn returns true when it consumed the value. */
  fields(fn: (field: number) => boolean) {
    while (this.pos < this.end) {
      const key = this.varint()
      if (!fn(key >>> 3)) this.skip(key & 7)
    }
  }
}

const zigzag = (v: number) => (v % 2 ? -(v + 1) / 2 : v / 2)

function readValue(r: Reader): Tag {
  let value: Tag = 0
  const view = new DataView(r.b.buffer, r.b.byteOffset)
  r.fields((f) => {
    if (f === 1) value = r.string()
    else if (f === 2) {
      value = view.getFloat32(r.pos, true)
      r.pos += 4
    } else if (f === 3) {
      value = view.getFloat64(r.pos, true)
      r.pos += 8
    } else if (f === 4 || f === 5) value = r.varint()
    else if (f === 6) value = zigzag(r.varint())
    else if (f === 7) value = r.varint() !== 0
    else return false
    return true
  })
  return value
}

function readGeometry(r: Reader, polygon: boolean) {
  const parts: number[][] = []
  let part: number[] = []
  let x = 0
  let y = 0
  while (r.pos < r.end) {
    const command = r.varint()
    const id = command & 7
    if (id === 7) continue
    for (let n = command >>> 3; n > 0; n--) {
      x += zigzag(r.varint())
      y += zigzag(r.varint())
      if (id === 1) parts.push((part = []))
      part.push(x, y)
    }
  }
  if (polygon)
    for (const p of parts) {
      const n = p.length
      if (n > 2 && p[0] === p[n - 2] && p[1] === p[n - 1]) p.length = n - 2
    }
  return parts
}

/** Signed area in the MVT convention: positive = outer ring, negative = hole. */
export function ringArea(p: ArrayLike<number>) {
  let a = 0
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) a += p[j] * p[i + 1] - p[i] * p[j + 1]
  return a / 2
}

/** Decodes the named layers; keep() rejects features before their geometry is read. */
export function decodeTile(
  bytes: Uint8Array,
  layers: readonly string[],
  keep: (layer: string, tags: Record<string, Tag>) => boolean = () => true,
): MvtLayer[] {
  const out: MvtLayer[] = []
  const tile = new Reader(bytes)
  tile.fields((field) => {
    if (field !== 3) return false
    const r = tile.sub()
    let name = ''
    let extent = 4096
    const keys: string[] = []
    const values: Tag[] = []
    const raw: Reader[] = []
    r.fields((f) => {
      if (f === 1) name = r.string()
      else if (f === 2) raw.push(r.sub())
      else if (f === 3) keys.push(r.string())
      else if (f === 4) values.push(readValue(r.sub()))
      else if (f === 5) extent = r.varint()
      else return false
      return true
    })
    if (!layers.includes(name)) return true
    const features: MvtFeature[] = []
    for (const g of raw) {
      const tags: Record<string, Tag> = {}
      let type = 0
      let geometry: Reader | undefined
      g.fields((f) => {
        if (f === 2) {
          const t = g.sub()
          while (t.pos < t.end) tags[keys[t.varint()]] = values[t.varint()]
        } else if (f === 3) type = g.varint()
        else if (f === 4) geometry = g.sub()
        else return false
        return true
      })
      if (geometry && keep(name, tags))
        features.push({ type, tags, parts: readGeometry(geometry, type === 3) })
    }
    out.push({ name, extent, features })
    return true
  })
  return out
}
