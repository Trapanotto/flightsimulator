// Cockpit description produced by the cockpit builders (CPU only) and consumed by the renderer.
import type { AircraftState } from '../../sim/types';
import type { MeshBuilder, RGB } from '../lib/meshBuilder';
import type { M4, V3 } from '../lib/xform';
import type { Atlas, AtlasRect } from './atlas';
import type { DisplayPainter } from './data';
import type { HudStyle } from './displays/hud';
import type { InstrumentModel } from './instruments';

/** Shader material modes, stored in a_mat.w (MeshBuilder's `livery` slot). Fraction .5 = crackle finish. */
export const MODE = {
  PLAIN: 0,
  CRACKLE: 0.5,
  /** static atlas (panel faces, dial faces, placards): alpha 0 cut-out, ~0.6 opaque, 1 backlit legend */
  STATIC: 2,
  STATIC_CRACKLE: 2.5,
  /** display atlas, emissive LCD (MAT_UNLIT) */
  DISPLAY: 3,
  /** display atlas, lit like paper (mechanical counters) */
  DISPLAY_LIT: 4,
  /** display atlas, lamp lens: lit surface + emission proportional to the texel brightness */
  LAMP: 5,
} as const;

export interface CockpitAnimCtx {
  s: AircraftState;
  inst: InstrumentModel;
  dt: number;
  time: number;
  /** Smoothed values kept between frames. */
  smooth: Record<string, number>;
}

export interface CockpitBone {
  name: string;
  /** Parent bone (−1 only for the root bone 0). */
  parent: number;
  /** Local transform relative to the parent, in body coordinates of the rest pose (identity = rest). */
  animate?: (c: CockpitAnimCtx, out: M4) => void;
}

export interface DisplayDef {
  name: string;
  rect: AtlasRect;
  paint: DisplayPainter;
  /** Update rate (Hz). */
  hz: number;
}

export interface HudDef {
  style: HudStyle;
  /** Canvas/texture size (px, square). */
  size: number;
  /** Relative symbology brightness (1 = nominal; radiance from PHOTOMETRY.hudDay / hudNight). */
  brightness: number;
}

export interface CockpitDef {
  id: string;
  full: MeshBuilder;
  low: MeshBuilder;
  glass: MeshBuilder;
  hudMesh: MeshBuilder | null;
  bones: CockpitBone[];
  staticAtlas: Atlas;
  displayAtlas: Atlas;
  displays: DisplayDef[];
  hud: HudDef | null;
  /** Design eye point (body) the layout was made for. */
  eye: V3;
  /** Box (body) that must contain every vertex (exterior fuselage/canopy envelope). */
  envelope: { min: V3; max: V3 };
  /** Precise interior test of the exterior airframe (tests): true if a body point lies inside the cockpit. */
  contains?: (p: V3) => boolean;
  /**
   * Opaque exterior boxes (body) that stay drawn in cockpit view (panel / glare-shield / pedestal blocks of the
   * exterior interior). Visible cockpit surfaces must not lie inside them (tests).
   */
  exteriorSolids?: { min: V3; max: V3 }[];
  /**
   * Main instrument panel plane (body; normal towards the pilot) for cavity / contact AO of gauges and bezels.
   * Optional (no panel AO when absent).
   */
  aoPlane?: { normal: V3; point: V3 };
  /**
   * Recommended default head pitch (rad, negative = looking down) for the cockpit camera so that the primary
   * instruments and the horizon are visible together at the default field of view.
   */
  defaultHeadPitch?: number;
  /** Analytic ambient occlusion: floor y, sill y, panel z (front), cockpit half width. */
  ao: [number, number, number, number];
  /** Flood light positions (body) and colours of flood / integral lighting. */
  flood: V3[];
  floodColor: RGB;
  backlightColor: RGB;
  /** Exterior parts to hide while the cockpit is shown in first person (duplicates of cockpit items). */
  hideExteriorParts: string[];
  /** Points that must lie in view (body) – used by tests: [name, point]. */
  viewPoints: [string, V3][];
}
