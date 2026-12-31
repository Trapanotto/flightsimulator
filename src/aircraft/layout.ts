// Vertex layout and part numbers shared by the mesh builder and the renderer.
import type { Vec3 } from '../core/math.ts'

export const MAT = {
  skin: 0,
  wing: 1,
  fin: 2,
  metal: 3,
  rubber: 4,
  black: 5,
  cloth: 6,
  panel: 7,
  red: 8,
  green: 9,
  lamp: 10,
  chrome: 11,
  person: 12,
  nacelle: 13,
  fan: 14,
  fairing: 15,
} as const
export const PART = {
  body: 0,
  aileronL: 1,
  aileronR: 2,
  elevator: 3,
  rudder: 4,
  flapL: 5,
  flapR: 6,
  prop: 7,
  gearN: 8,
  gearL: 9,
  gearR: 10,
  inside: 11,
  outside: 12,
  blades: 13,
} as const
export const PARTS = 14

export interface Hinge {
  origin: Vec3
  axis: Vec3
}
/** Vertex layout: float3 position, snorm16x4 normal + occlusion, ubyte4 material, part. */
export const STRIDE = 24

export interface MeshData {
  vertices: ArrayBuffer
  indices: Uint16Array
  hinges: readonly (Hinge | undefined)[]
  /** Index offset and count of the fuselage section with windows. */
  glazing: readonly [number, number]
}
