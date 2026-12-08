// Public contracts of the character (on-foot / skydiver) system.
import type { Vec3 } from '../core/math';

/** What the player currently is. */
export type CharacterMode = 'aircraft' | 'onfoot' | 'freefall' | 'canopy' | 'swimming';

/** Fine-grained activity for animation / UI / audio. */
export type CharacterActivity =
  | 'seated' | 'passenger' | 'opening' | 'climbOut' | 'climbIn' | 'closing' | 'climbUp'
  | 'idle' | 'walk' | 'run' | 'airborne' | 'landing' | 'slide' | 'swim'
  | 'eject' | 'freefall' | 'pilotChute' | 'inflating' | 'canopy' | 'landRoll' | 'getUp';

export type LandingKind = 'standup' | 'slide' | 'tumble';
export type FootSurface = 'ground' | 'snow' | 'metal' | 'water';

/** Service published as engine.services.get('character'). */
export interface CharacterService {
  readonly mode: CharacterMode;
  readonly activity: CharacterActivity;
  /** Feet position (world, m) and world velocity (m/s). */
  readonly position: Vec3;
  readonly velocity: Vec3;
  /** Eye position (world) for cameras; heading the body faces (rad, 0 = north, clockwise). */
  readonly eye: Vec3;
  readonly heading: number;
  /** Audio hooks: relative wind speed (m/s), 0..1 canopy flutter, height above ground (m). */
  readonly windSpeed: number;
  readonly canopyFlutter: number;
  readonly agl: number;
  /** Descent rate (m/s, positive down). */
  readonly sinkRate: number;
  /** Load factor felt by the character (g). */
  readonly gLoad: number;
  onModeChange(cb: (mode: CharacterMode, prev: CharacterMode) => void): () => void;
  /** Interaction prompt for the UI (null = hide). */
  onPrompt(cb: (text: string | null) => void): () => void;
  onFootstep(cb: (surface: FootSurface) => void): () => void;
  onLanding(cb: (kind: LandingKind, sinkRate: number) => void): () => void;
  /** The abandoned player aircraft crashed / was destroyed: UI may offer spawnAircraftNearby(). */
  onAircraftLost(cb: () => void): () => void;
  /** Place a fresh, parked player aircraft next to the character (on the ground). Returns false if impossible. */
  spawnAircraftNearby(aircraft?: string): boolean;
}

/** Device-independent character input (written by the input system in the 'character' context). */
export interface CharacterIntent {
  /** Strafe right + / forward + (−1..1). */
  moveX: number;
  moveY: number;
  /** Rudder / turn axis −1..1. */
  turn: number;
  /** Shift held / pad run. */
  run: boolean;
  /** Space / pad A held (jump, flare). */
  jump: boolean;
}

export function createIntent(): CharacterIntent {
  return { moveX: 0, moveY: 0, turn: 0, run: false, jump: false };
}
