// Persistent UI/graphics/weather settings: defaults, (de)serialisation, migration, quality presets (pure).
import type { UnitSystem } from './units';
import { presetParams, sanitizeWeather, type WeatherParams, type WeatherPresetId } from './weather';
import type { AircraftId } from '../sim/types';

export const SETTINGS_KEY = 'fsim.settings.v1';
/** 2: uiScale may be null («Auto»); the former default of exactly 1 is read as «Auto». */
export const SETTINGS_VERSION = 2;

export type QualityPreset = 'low' | 'medium' | 'high' | 'ultra' | 'custom';
export interface GraphicsSettings {
  renderScale: number;
  /** Terrain screen-space error in px (lower = finer). */
  terrainQuality: number;
  cloudSteps: number;
  cloudChecker: 1 | 2 | 4;
  clouds: boolean;
  shadows: boolean;
  ssao: boolean;
  bloom: boolean;
  aa: boolean;
}
export interface StartChoice { kind: 'airport' | 'scenic' | 'lake'; id: string; runway: number; end: 0 | 1; mode: 'ground' | 'approach' | 'air' | 'cruise' }
export type MapMode = 'off' | 'small' | 'large';

export interface Settings {
  version: number;
  units: UnitSystem;
  hud: boolean;
  /** Cockpit view: small speed/altitude/heading strip under the instruments (default off). */
  hudCockpitStrip: boolean;
  /** Surface size factor (menu, panels): 0.8..1.5, or null = «Auto» (follows the window size, see uiScale.ts). */
  uiScale: number | null;
  /** HUD size factor 0.8..1.5 and opacity 0.4..1. */
  hudScale: number;
  hudOpacity: number;
  fps: boolean;
  quality: QualityPreset;
  graphics: GraphicsSettings;
  weather: WeatherParams;
  timeOfDay: number;
  dayOfYear: number;
  timeScale: number;
  aircraft: AircraftId;
  start: StartChoice;
  map: { mode: MapMode; trackUp: boolean };
}

export const QUALITY_PRESETS: Record<Exclude<QualityPreset, 'custom'>, GraphicsSettings> = {
  low:    { renderScale: 0.6,  terrainQuality: 4,   cloudSteps: 48,  cloudChecker: 4, clouds: true, shadows: false, ssao: false, bloom: false, aa: false },
  medium: { renderScale: 0.8,  terrainQuality: 3,   cloudSteps: 64,  cloudChecker: 4, clouds: true, shadows: true,  ssao: false, bloom: true,  aa: true },
  high:   { renderScale: 1.0,  terrainQuality: 2,   cloudSteps: 96,  cloudChecker: 2, clouds: true, shadows: true,  ssao: true,  bloom: true,  aa: true },
  ultra:  { renderScale: 1.0,  terrainQuality: 1.2, cloudSteps: 160, cloudChecker: 1, clouds: true, shadows: true,  ssao: true,  bloom: true,  aa: true },
};

export function defaultSettings(): Settings {
  return {
    version: SETTINGS_VERSION, units: 'aviation', hud: true, hudCockpitStrip: false, uiScale: null, hudScale: 1, hudOpacity: 1, fps: false, quality: 'high',
    graphics: { ...QUALITY_PRESETS.high },
    weather: presetParams('few'), timeOfDay: 10.5, dayOfYear: 172, timeScale: 1,
    aircraft: 'pc21', start: { kind: 'scenic', id: 'eiger', runway: 0, end: 0, mode: 'air' }, map: { mode: 'off', trackUp: false },
  };
}

/**
 * Surface size: null/missing = «Auto». Settings written before version 2 always contain a number; their default
 * (exactly 1) was never chosen by the user and becomes «Auto», every other value is kept as the user's choice.
 */
function migrateUiScale(v: unknown, version: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const legacy = !(typeof version === 'number' && version >= 2);
  if (legacy && v === 1) return null;
  return Math.min(1.5, Math.max(0.8, v));
}
const num = (v: unknown, a: number, b: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d);
const PRESET_IDS: WeatherPresetId[] = ['clear', 'few', 'cumulus', 'overcast', 'rain', 'snow', 'foehn', 'fog', 'custom'];
const AIRCRAFT: AircraftId[] = ['pc21', 'fa18', 'c172', 'c172f', 'a320'];

/** Validate/migrate arbitrary parsed JSON into a full Settings object. Unknown or invalid fields fall back to defaults. */
export function migrateSettings(input: unknown): Settings {
  const d = defaultSettings();
  if (!input || typeof input !== 'object') return d;
  const o = input as Record<string, any>;
  const g = (o.graphics ?? {}) as Record<string, unknown>;
  const dg = d.graphics;
  const graphics: GraphicsSettings = {
    renderScale: num(g.renderScale, 0.25, 2, dg.renderScale),
    terrainQuality: num(g.terrainQuality, 0.5, 8, dg.terrainQuality),
    cloudSteps: Math.round(num(g.cloudSteps, 16, 256, dg.cloudSteps)),
    cloudChecker: ([1, 2, 4] as const).includes(g.cloudChecker as 1) ? (g.cloudChecker as 1 | 2 | 4) : dg.cloudChecker,
    clouds: bool(g.clouds, dg.clouds), shadows: bool(g.shadows, dg.shadows), ssao: bool(g.ssao, dg.ssao),
    bloom: bool(g.bloom, dg.bloom), aa: bool(g.aa, dg.aa),
  };
  const w = (o.weather ?? {}) as Record<string, unknown>;
  const preset = oneOf(w.preset, PRESET_IDS, d.weather.preset);
  const base = preset === 'custom' ? d.weather : presetParams(preset);
  const dw = base as unknown as Record<string, number | boolean | string>;
  const weather = sanitizeWeather({
    preset,
    coverage: num(w.coverage, 0, 1, dw.coverage as number), cloudBase: num(w.cloudBase, 200, 9000, dw.cloudBase as number),
    cloudTop: num(w.cloudTop, 300, 12000, dw.cloudTop as number), cloudDensity: num(w.cloudDensity, 0.2, 2, dw.cloudDensity as number),
    cirrus: num(w.cirrus, 0, 1, dw.cirrus as number), visibility: num(w.visibility, 500, 150000, dw.visibility as number),
    precipitation: num(w.precipitation, 0, 1, dw.precipitation as number), turbulence: num(w.turbulence, 0, 1, dw.turbulence as number),
    gustiness: num(w.gustiness, 0, 1, dw.gustiness as number), wetness: num(w.wetness, 0, 1, dw.wetness as number),
    windDir: num(w.windDir, 0, 360, dw.windDir as number), windSpeed: num(w.windSpeed, 0, 40, dw.windSpeed as number),
    snowfall: bool(w.snowfall, dw.snowfall as boolean),
  });
  const st = (o.start ?? {}) as Record<string, unknown>;
  const start: StartChoice = {
    kind: oneOf(st.kind, ['airport', 'scenic', 'lake'] as const, d.start.kind),
    id: typeof st.id === 'string' && st.id.length < 40 ? st.id : d.start.id,
    runway: Math.round(num(st.runway, 0, 20, 0)),
    end: st.end === 1 ? 1 : 0,
    mode: oneOf(st.mode, ['ground', 'approach', 'air', 'cruise'] as const, 'air'),
  };
  const m = (o.map ?? {}) as Record<string, unknown>;
  return {
    version: SETTINGS_VERSION,
    units: oneOf(o.units, ['aviation', 'metric'] as const, d.units),
    hud: bool(o.hud, d.hud), hudCockpitStrip: bool(o.hudCockpitStrip, d.hudCockpitStrip), uiScale: migrateUiScale(o.uiScale, o.version), hudScale: num(o.hudScale, 0.8, 1.5, d.hudScale), hudOpacity: num(o.hudOpacity, 0.4, 1, d.hudOpacity), fps: bool(o.fps, d.fps),
    quality: oneOf(o.quality, ['low', 'medium', 'high', 'ultra', 'custom'] as const, d.quality),
    graphics, weather,
    timeOfDay: num(o.timeOfDay, 0, 24, d.timeOfDay), dayOfYear: Math.round(num(o.dayOfYear, 1, 365, d.dayOfYear)),
    timeScale: num(o.timeScale, 0, 3600, d.timeScale),
    aircraft: oneOf(o.aircraft, AIRCRAFT, d.aircraft), start,
    map: { mode: oneOf(m.mode, ['off', 'small', 'large'] as const, 'off'), trackUp: bool(m.trackUp, false) },
  };
}

export const serializeSettings = (s: Settings) => JSON.stringify(s);
export function parseSettings(text: string | null | undefined): Settings {
  if (!text) return defaultSettings();
  try { return migrateSettings(JSON.parse(text)); } catch { return defaultSettings(); }
}

/** Which preset (if any) the graphics values equal. */
export function detectQuality(g: GraphicsSettings): QualityPreset {
  for (const k of ['low', 'medium', 'high', 'ultra'] as const) {
    const p = QUALITY_PRESETS[k];
    if ((Object.keys(p) as (keyof GraphicsSettings)[]).every((key) => p[key] === g[key])) return k;
  }
  return 'custom';
}
