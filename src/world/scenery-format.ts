// Shared between scenery.ts and its worker.
import { tileSize } from '../core/geo.ts'

export const TILE_Z = 14
export const TILE_M = tileSize(TILE_Z)
/** Quantised x/z cover the tile plus this margin in metres on every side. */
export const PAD = 26
/** Bytes per building vertex and per tree. */
export const VERTEX_BYTES = 12
export const TREE_BYTES = 12
/** Fine grid used to gather the trees around the camera. */
export const CELLS = 16
export interface TileRequest {
  id: number
  x: number
  y: number
  /** Skip buildings whose square root of the footprint is smaller (metres). */
  minSize: number
  /** Mean distance between forest trees in metres, 0 = no trees. */
  spacing: number
  /** Zoom of the aerial image used for colours. */
  imageZ: number
}
export interface TileResult {
  id: number
  /** x, z, y (cm above the anchor, 0 = foundation), building id as u16; normal xz i8; window coordinate i16. */
  vertices: Uint8Array<ArrayBuffer>
  indices: Uint32Array<ArrayBuffer>
  /** First index of each quadrant (NW, NE, SW, SE). */
  indexStart: number[]
  /** Per quadrant 64 entries: end of the indices of buildings of at least this size in metres. */
  indexEnd: Uint32Array<ArrayBuffer>
  /** Per building 8 floats: centre xz, long half axis xz, short half axis xz, size, unused. */
  boxes: Float32Array<ArrayBuffer>
  /** Per building roof and wall colour as packed rgb; negative wall = timber upper floors. */
  colors: Float32Array<ArrayBuffer>
  /** x, z u16; height, spin, broadleaf bias, rank u8; rgb, pad u8. Sorted by quadrant, then random. */
  trees: Uint8Array<ArrayBuffer>
  /** Start of each of the four quadrants, plus the end. */
  quadrants: number[]
  /** Tree indices ordered by fine cell and the start of each cell. */
  cellTrees: Uint32Array<ArrayBuffer>
  cellStart: Uint32Array<ArrayBuffer>
}

export type WorkerMessage = TileRequest | { cancel: number }
export type WorkerReply = TileResult | { id: number; missing: boolean }
