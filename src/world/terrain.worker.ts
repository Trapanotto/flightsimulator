// Fetches and decodes elevation blocks and aerial images off the main thread.
import { decodeRefine, decodeRoot } from './height-codec.ts'
import { buildCells, buildSurface, detailNoise, padBlock, padRoot } from './tile-pool.ts'

export type WorkerRequest =
  | { t: 'root'; root: ArrayBuffer; index: ArrayBuffer; detail: number }
  | { t: 'overview'; file: ArrayBuffer }
  | { t: 'prefetch'; key: number; url: string }
  | {
      t: 'height'
      key: number
      url: string
      z: number
      spacing: number
      parent: Float32Array
      apron: Float32Array
    }
  /** Forgets a prefetched height file that nobody needs any more. */
  | { t: 'drop'; key: number }
  | { t: 'image'; key: number; url: string }
  | { t: 'abort'; key: number }

export interface BlockData {
  grid: Float32Array
  surface: Uint8Array
  cells: Float32Array
  shore: Int8Array | null
}
export type WorkerReply =
  | { t: 'root'; blocks: BlockData[]; index: ArrayBuffer }
  | { t: 'height'; key: number; block: BlockData }
  | { t: 'image'; key: number; bitmap: ImageBitmap }
  | { t: 'overview'; strips: ImageBitmap[] }
  | { t: 'detail'; size: number; data: Uint8Array }
  /** gone = the file does not exist, otherwise try again later. */
  | { t: 'fail'; what: 'root' | 'height' | 'image' | 'overview'; key: number; gone: boolean }

const post = (m: WorkerReply, transfer: Transferable[] = []) =>
  (self as unknown as { postMessage(m: unknown, t: Transferable[]): void }).postMessage(m, transfer)

class Gone extends Error {}
const files = new Map<number, { data: Promise<ArrayBuffer>; control: AbortController }>()
const images = new Map<number, AbortController>()

async function get(url: string, signal?: AbortSignal) {
  const r = await fetch(url, { signal })
  // Development servers answer missing files with the index page.
  if (r.status === 404 || r.status === 400 || r.headers.get('content-type')?.startsWith('text/html'))
    throw new Gone()
  if (!r.ok || r.status === 204) throw new Error(String(r.status))
  return r
}
const inflate = (r: Response) =>
  new Response(r.body!.pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()
function file(key: number, url: string) {
  let f = files.get(key)
  if (!f) {
    const control = new AbortController()
    f = { data: get(url, control.signal).then(inflate), control }
    f.data.catch(() => {})
    files.set(key, f)
  }
  return f
}
function build(
  grid: Float32Array,
  pad: Float32Array,
  spacing: number,
  shore: Int8Array | null,
): BlockData {
  return { grid, surface: buildSurface(pad, spacing, shore), cells: buildCells(grid), shore }
}
const buffers = (b: BlockData) => [b.grid.buffer, b.surface.buffer, b.cells.buffer] as Transferable[]
const fail = (what: 'root' | 'height' | 'image' | 'overview', key: number, e: unknown) =>
  post({ t: 'fail', what, key, gone: e instanceof Gone })
const plain: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }

async function root(files: ArrayBuffer[]) {
  try {
    const [r, index] = await Promise.all(files.map((f) => inflate(new Response(f))))
    const heights = decodeRoot(r)
    const blocks: BlockData[] = []
    // Four pseudo parents at z7; the northern two are only half covered.
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < 2; x++) {
        const { grid, pad } = padRoot(heights, x * 256, y * 256 - 128)
        blocks.push(build(grid, pad, 838, null))
      }
    }
    post({ t: 'root', blocks, index }, [index, ...blocks.flatMap(buffers)])
  } catch (e) {
    fail('root', 0, e)
  }
}
async function overview(file: ArrayBuffer) {
  try {
    const whole = await createImageBitmap(new Blob([file]), plain)
    const strips: ImageBitmap[] = []
    for (let i = 0; i < 12; i++) {
      const w = whole.width / 4
      strips.push(await createImageBitmap(whole, (i % 4) * w, Math.floor(i / 4) * w, w, w, plain))
    }
    whole.close()
    post({ t: 'overview', strips }, strips)
  } catch (e) {
    fail('overview', 0, e)
  }
}

self.onmessage = async ({ data: m }: MessageEvent<WorkerRequest>) => {
  if (m.t === 'root') {
    await root([m.root, m.index])
    if (m.detail) {
      const data = detailNoise(m.detail)
      post({ t: 'detail', size: m.detail, data }, [data.buffer])
    }
  } else if (m.t === 'overview') void overview(m.file)
  else if (m.t === 'prefetch') {
    const f = file(m.key, m.url)
    f.data.catch((e) => {
      if (f.control.signal.aborted) return
      files.delete(m.key)
      fail('height', m.key, e)
    })
  } else if (m.t === 'drop') {
    files.get(m.key)?.control.abort()
    files.delete(m.key)
  } else if (m.t === 'height') {
    let raw: ArrayBuffer
    try {
      raw = await file(m.key, m.url).data
    } catch {
      return // reported by the prefetch
    } finally {
      files.delete(m.key)
    }
    try {
      const { grid, shore } = decodeRefine(raw, m.parent)
      const block = build(grid, padBlock(grid, m.apron), m.spacing, shore)
      post({ t: 'height', key: m.key, block }, buffers(block))
    } catch {
      post({ t: 'fail', what: 'height', key: m.key, gone: true })
    }
  } else if (m.t === 'image') {
    const control = new AbortController()
    images.set(m.key, control)
    try {
      const blob = await (await get(m.url, control.signal)).blob()
      const bitmap = await createImageBitmap(blob, plain)
      post({ t: 'image', key: m.key, bitmap }, [bitmap])
    } catch (e) {
      if (!control.signal.aborted) fail('image', m.key, e)
    }
    images.delete(m.key)
  } else {
    images.get(m.key)?.abort()
  }
}
