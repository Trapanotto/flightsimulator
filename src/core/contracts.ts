// Shared interfaces between the modules. Every module depends on this file and
// on core/, never on the internals of another module.
import type { Mat4, Quat, Vec3 } from './math.ts'

export type Tier = 0 | 1 | 2 | 3

/** Everything a module may scale with the device. See core/quality.ts. */
export interface Quality {
  tier: Tier
  /** Upper bound for rendered pixels; dynamic resolution moves below it. */
  maxPixels: number
  /** Render through an HDR target with post processing. false = directly to the canvas. */
  hdr: boolean
  msaa: number
  bloom: boolean
  /** Quads per terrain patch edge. */
  gridSize: 16 | 32 | 64
  /** Allowed screen-space error of terrain geometry in pixels. */
  terrainError: number
  /** Deepest elevation level (12 or 13) and aerial image level. */
  maxHeightZ: number
  maxImageZ: number
  /** Layers in the texture pools. */
  heightLayers: number
  imageLayers: number
  /** Edge of the relief/shadow map in texels, 0 = no terrain shadows. */
  reliefSize: number
  /** Relief-marched mountain reflections in lakes. */
  reflections: boolean
  /** 0 = cheap sky-dome layer, otherwise ray-march steps of the volumetric clouds. */
  cloudSteps: number
  /** Resolution divisor of the cloud pass. */
  cloudScale: number
  /** Ranges in metres, 0 = off. */
  treeRange: number
  buildingRange: number
  /** Far plane in metres. */
  viewDistance: number
}

export interface CameraState {
  /** World position in metres (float64). */
  pos: Vec3
  /** Attitude, looking along -z. */
  rot: Quat
  fovY: number
  near: number
}

/** Per-frame values, mirrored in the Frame uniform block (render/frame.ts). */
export interface FrameState {
  camera: CameraState
  width: number
  height: number
  time: number
  dt: number
  /** Camera-relative view-projection and its inverse. */
  viewProj: Mat4
  invViewProj: Mat4
  /** Unit vector towards the sun. */
  sunDir: Vec3
}

/** Read-only access to the ground for physics, cameras and scenery. */
export interface Ground {
  /** Surface height in metres (lake level over water). Always finite. */
  heightAt(x: number, z: number): number
  waterAt(x: number, z: number): boolean
  /** Finest elevation level loaded at this position, -1 when nothing is loaded. */
  levelAt(x: number, z: number): number
}

export interface ControlInput {
  /** -1..1, positive = nose up. */
  pitch: number
  /** -1..1, positive = roll right. */
  roll: number
  /** -1..1, positive = nose right. */
  yaw: number
  /** 0..1 */
  throttle: number
  brake: boolean
  gear: boolean
  /** 0..1 */
  flaps: number
}

export type AircraftId = 'trainer' | 'aero' | 'jet'

export interface AircraftSpec {
  id: AircraftId
  name: string
  /** One short German line for the menu. */
  note: string
  mass: number
  wingArea: number
  span: number
  length: number
  /** Static thrust in newtons and speed at which thrust reaches zero in m/s. */
  thrust: number
  thrustZeroSpeed: number
  clMax: number
  clAlpha: number
  cd0: number
  induced: number
  /** Peak rates in rad/s at cruise speed. */
  rollRate: number
  pitchRate: number
  yawRate: number
  maxG: number
  cruise: number
  maxSpeed: number
  /** Height of the centre of gravity above the wheels on the ground. */
  gearHeight: number
  retractable: boolean
  propeller: boolean
  /** Pilot eye in body axes. */
  eye: Vec3
  /** Distance of the chase camera. */
  chase: number
}

export interface FlightState {
  pos: Vec3
  vel: Vec3
  rot: Quat
  /** Body angular velocity x pitch, y yaw, z roll. */
  omega: Vec3
  airspeed: number
  verticalSpeed: number
  /** Heading, pitch, bank in radians. */
  heading: number
  pitch: number
  bank: number
  agl: number
  gForce: number
  /** Angle of attack in radians and 0..1 stall warning. */
  aoa: number
  stall: number
  onGround: boolean
  crashed: boolean
  /** Smoothed actual positions for rendering. */
  throttle: number
  gear: number
  flaps: number
  surfaces: { aileron: number; elevator: number; rudder: number }
}

export type FlightEvent =
  | { type: 'touchdown'; sink: number; water: boolean }
  | { type: 'crash'; water: boolean }
  | { type: 'stopped' }

export interface Runway {
  code: string
  name: string
  number: string
  /** Threshold and far end, world metres. */
  start: [number, number]
  end: [number, number]
  length: number
  width: number
  heading: number
}

export interface LoadProgress {
  /** 0..1 */
  value: number
  /** Enough ground around the camera to show the scene. */
  ready: boolean
}
