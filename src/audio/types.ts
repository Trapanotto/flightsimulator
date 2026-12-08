import type { Engine } from '../engine/engine';
import type { Environment } from '../engine/types';
import type { AircraftInfo, AircraftState } from '../sim/types';
import type { Vec3 } from '../core/math';
import type { CharMode } from './mapping';

/** Per-frame, per-system shared data computed once by AudioSystem and handed to all controllers. */
export interface AudioFrame {
  /** Real-time dt (s), clamped; > 0 even while the sim is paused. */
  dt: number;
  /** Real-time clock (s). */
  time: number;
  engine: Engine;
  env: Environment;
  s: AircraftState | null;
  info: AircraftInfo | null;
  charMode: CharMode;
  cameraMode: string;
  /** 0 = exterior, 1 = fully interior (smoothed). */
  interior: number;
  camPos: Vec3;
  /** Smoothed camera velocity (m/s). */
  camVel: Vec3;
  /** Camera right / forward unit vectors (world). */
  camRight: Vec3;
  camFwd: Vec3;
  /** Aircraft relative to camera: distance (m), Doppler factor, cosine of aft axis vs listener direction. */
  srcDist: number;
  srcDopp: number;
  srcCosAft: number;
  /** 0..1 listener is inside the A320 cabin (on foot inside the fuselage), and body-frame z of the listener (m, +aft). */
  cabin: number;
  cabinZ: number;
  /** Aircraft frozen/destroyed: silence its voices. */
  silenced: boolean;
  /** Sim is paused (voices should be quiet; UI still works). */
  paused: boolean;
}

export interface Controller {
  update(f: AudioFrame): void;
  dispose(): void;
}
