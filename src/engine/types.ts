// Engine contracts shared by all subsystems. Read docs/ARCHITECTURE.md first.
import type { GL } from '../core/gl';
import type { Mat4, Quat, Vec3 } from '../core/math';
import type { Camera } from './camera';
import type { Engine } from './engine';

/** Weather + time state. Mutable; UI/presets change it, render stages read it. */
export interface Environment {
  /** Day of year 1..365. */
  dayOfYear: number;
  /** Local (CET) time of day in hours 0..24. Advances with `timeScale`. */
  timeOfDay: number;
  /** Simulated seconds per real second for timeOfDay (1 = real time, 0 = frozen). */
  timeScale: number;
  /** Unit vector towards the sun (world). Computed by the engine each frame. */
  sunDir: Vec3;
  /** Unit vector towards the moon (world) and phase 0 (new) .. 1 (full). */
  moonDir: Vec3;
  moonPhase: number;
  /** Filled by the lighting stage in prepare(): direct sun radiance scale at the camera (linear RGB). */
  sunColor: Vec3;
  moonColor: Vec3;
  /** Filled by the lighting stage: hemispherical ambient irradiance colours. */
  ambientSky: Vec3;
  ambientGround: Vec3;
  /** 0..1 */
  cloudCoverage: number;
  /** Cumulus layer base / top altitude (m AMSL). */
  cloudBase: number;
  cloudTop: number;
  cloudDensity: number;
  /** 0..1 high cirrus amount. */
  cirrus: number;
  /** Meteorological visibility (m). */
  visibility: number;
  /** 0..1 */
  precipitation: number;
  /** 0..1 */
  turbulence: number;
  /** Wind the air mass moves with (world m/s; y usually 0) and gust factor 0..1. */
  wind: Vec3;
  gustiness: number;
  /** Altitude (m) above which terrain is snow covered, and 0..1 overall snow amount. */
  snowLine: number;
  snowAmount: number;
  /** 0..1 surface wetness. */
  wetness: number;
  /** Exposure multiplier applied by the post stage (auto exposure may override). */
  exposure: number;
}

/** Everything a system needs to update/render one frame. */
export interface FrameState {
  gl: GL;
  engine: Engine;
  /** Seconds since start (real time, paused when the sim is paused). */
  time: number;
  /** Clamped frame delta (s). 0 while paused. */
  dt: number;
  frameIndex: number;
  /** Render-target resolution in pixels. */
  width: number;
  height: number;
  camera: Camera;
  env: Environment;
}

/** One cascade of the sun shadow map. Casters render depth with `viewProj` (camera-relative world -> clip). */
export interface ShadowCascade {
  index: number;
  /** rel-space (camera-relative world, curvature already NOT applied) -> shadow clip. */
  viewProj: Mat4;
  /** World-space radius covered (m) – casters may cull by distance. */
  radius: number;
  /** Shadow map resolution (px). */
  size: number;
}

/**
 * A subsystem plugged into the engine. All hooks are optional.
 * Order of calls per frame: update → renderShadow (per cascade) → renderGBuffer → renderTransparent.
 */
export interface System {
  readonly name: string;
  init?(engine: Engine): void | Promise<void>;
  /** Game logic, streaming, animation. Called once per frame before rendering (camera is final after ALL updates of systems registered earlier). */
  update?(frame: FrameState): void;
  /** Depth-only pass into the current cascade. GL state: depth test on, colour mask off, front-face culling off. */
  renderShadow?(frame: FrameState, cascade: ShadowCascade): void;
  /** Opaque geometry into the G-buffer (3 MRT + log depth). GL state: depth test LESS, depth write on, cull back, blend off. */
  renderGBuffer?(frame: FrameState): void;
  /** Blended geometry onto the lit HDR target. GL state: depth test on, depth write OFF, blend premultiplied (ONE, ONE_MINUS_SRC_ALPHA). Do NOT sample the scene depth texture here. */
  renderTransparent?(frame: FrameState): void;
  resize?(width: number, height: number): void;
  dispose?(): void;
}

export interface GBuffer {
  fbo: WebGLFramebuffer;
  albedo: WebGLTexture;
  normal: WebGLTexture;
  material: WebGLTexture;
  /** DEPTH_COMPONENT32F with logarithmic depth (see <frame> chunk). */
  depth: WebGLTexture;
  width: number;
  height: number;
}

export interface HdrTarget {
  /** RGBA16F scene colour. */
  color: WebGLTexture;
  /** Colour only – use for fullscreen passes that sample scene depth. */
  fbo: WebGLFramebuffer;
  /** Colour + scene depth attached – use for depth-tested forward rendering. */
  fboWithDepth: WebGLFramebuffer;
  width: number;
  height: number;
}

/** Deferred lighting + shadows + sky/atmosphere. Exactly one is active. */
export interface LightingStage {
  init(engine: Engine): void | Promise<void>;
  resize?(width: number, height: number): void;
  /**
   * Called before the Frame UBO is uploaded. Must fill env.sunColor / moonColor /
   * ambientSky / ambientGround and may update internal LUTs. Returns the shadow
   * cascades to render this frame (may be empty).
   */
  prepare(frame: FrameState): ShadowCascade[];
  /** Bind + clear the depth target of a cascade and set viewport/state for casters. */
  beginCascade(frame: FrameState, cascade: ShadowCascade): void;
  endCascades?(frame: FrameState): void;
  /** Shade the G-buffer into hdr.fbo: sun/moon + ambient + shadows + water + emissive + sky + aerial perspective. */
  render(frame: FrameState, gbuffer: GBuffer, hdr: HdrTarget): void;
}

/** Volumetric clouds, composited onto the HDR target after lighting. */
export interface CloudStage {
  init(engine: Engine): void | Promise<void>;
  resize?(width: number, height: number): void;
  render(frame: FrameState, gbuffer: GBuffer, hdr: HdrTarget): void;
}

/** HDR -> display: exposure, bloom, tonemap, AA, grading. Renders to `target` (null = canvas). */
export interface PostStage {
  init(engine: Engine): void | Promise<void>;
  resize?(width: number, height: number): void;
  render(frame: FrameState, gbuffer: GBuffer, hdr: HdrTarget, target: WebGLFramebuffer | null, outWidth: number, outHeight: number): void;
}

/** Ground queries provided by the terrain system (engine.terrain). */
export interface TerrainQuery {
  /**
   * Terrain height (m AMSL, world Y) at world x/z from the best loaded tile, or
   * null if nothing is loaded there yet. Cheap enough for ~100 calls per frame.
   */
  heightAt(x: number, z: number): number | null;
  /** Surface normal (world) at x/z, or null. */
  normalAt?(x: number, z: number, out: Vec3): Vec3 | null;
  /** True when (x,z) lies on a lake/large water body, if known. */
  isWater?(x: number, z: number): boolean;
  /** Fraction 0..1 of the tiles needed for the current view at target detail that are loaded. */
  readonly loadProgress: number;
  /**
   * Ask the terrain to keep high-detail data around a point of interest in
   * addition to the camera (e.g. the player aircraft when the camera is far away).
   */
  setFocus?(x: number, y: number, z: number): void;
}

export type { Mat4, Quat, Vec3 };
