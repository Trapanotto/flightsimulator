// Weather presets and season curve -> consistent Environment values (pure).
export type WeatherPresetId = 'clear' | 'few' | 'cumulus' | 'overcast' | 'rain' | 'snow' | 'foehn' | 'fog' | 'custom';

export interface WeatherParams {
  preset: WeatherPresetId;
  coverage: number;
  cloudBase: number;
  cloudTop: number;
  cloudDensity: number;
  cirrus: number;
  visibility: number;
  precipitation: number;
  turbulence: number;
  gustiness: number;
  wetness: number;
  /** Wind direction the wind blows FROM (deg, 0 = N, clockwise) and speed (m/s). */
  windDir: number;
  windSpeed: number;
  /** Extra: forces low snow line (snowfall). */
  snowfall: boolean;
}

export interface PresetInfo { id: Exclude<WeatherPresetId, 'custom'>; label: string; blurb: string; params: Omit<WeatherParams, 'preset'> }

const P = (p: Omit<WeatherParams, 'preset'>) => p;
export const WEATHER_PRESETS: PresetInfo[] = [
  { id: 'clear', label: 'Klar', blurb: 'Kaum Wolken, beste Fernsicht',
    params: P({ coverage: 0.05, cloudBase: 3600, cloudTop: 4300, cloudDensity: 0.6, cirrus: 0.08, visibility: 100_000, precipitation: 0, turbulence: 0.05, gustiness: 0.1, wetness: 0, windDir: 270, windSpeed: 3, snowfall: false }) },
  { id: 'few', label: 'Leicht bewölkt', blurb: 'Vereinzelte Wolken',
    params: P({ coverage: 0.3, cloudBase: 3200, cloudTop: 4500, cloudDensity: 0.8, cirrus: 0.3, visibility: 80_000, precipitation: 0, turbulence: 0.15, gustiness: 0.2, wetness: 0, windDir: 260, windSpeed: 5, snowfall: false }) },
  { id: 'cumulus', label: 'Quellwolken', blurb: 'Hohe Cumulus, thermisch',
    params: P({ coverage: 0.55, cloudBase: 2600, cloudTop: 5200, cloudDensity: 1.0, cirrus: 0.15, visibility: 60_000, precipitation: 0, turbulence: 0.35, gustiness: 0.3, wetness: 0, windDir: 250, windSpeed: 6, snowfall: false }) },
  { id: 'overcast', label: 'Bedeckt', blurb: 'Geschlossene Wolkendecke',
    params: P({ coverage: 0.95, cloudBase: 1800, cloudTop: 3200, cloudDensity: 1.2, cirrus: 0.5, visibility: 25_000, precipitation: 0, turbulence: 0.2, gustiness: 0.2, wetness: 0.1, windDir: 240, windSpeed: 7, snowfall: false }) },
  { id: 'rain', label: 'Regen', blurb: 'Tiefe Wolken, Niederschlag',
    params: P({ coverage: 0.95, cloudBase: 1200, cloudTop: 3000, cloudDensity: 1.4, cirrus: 0.5, visibility: 8_000, precipitation: 0.7, turbulence: 0.45, gustiness: 0.4, wetness: 0.85, windDir: 230, windSpeed: 9, snowfall: false }) },
  { id: 'snow', label: 'Schneefall', blurb: 'Schneefall bis ins Flachland',
    params: P({ coverage: 0.95, cloudBase: 1500, cloudTop: 3000, cloudDensity: 1.3, cirrus: 0.4, visibility: 5_000, precipitation: 0.6, turbulence: 0.3, gustiness: 0.3, wetness: 0.3, windDir: 300, windSpeed: 6, snowfall: true }) },
  { id: 'foehn', label: 'Föhn', blurb: 'Klare Sicht, starker Südwind, Turbulenz',
    params: P({ coverage: 0.35, cloudBase: 3800, cloudTop: 4700, cloudDensity: 0.7, cirrus: 0.5, visibility: 120_000, precipitation: 0, turbulence: 0.65, gustiness: 0.6, wetness: 0, windDir: 170, windSpeed: 15, snowfall: false }) },
  { id: 'fog', label: 'Hochnebel / Nebelmeer', blurb: 'Nebelobergrenze ~1000 m, darüber klar',
    params: P({ coverage: 1, cloudBase: 600, cloudTop: 1050, cloudDensity: 1.5, cirrus: 0, visibility: 30_000, precipitation: 0, turbulence: 0.05, gustiness: 0.05, wetness: 0.2, windDir: 60, windSpeed: 2, snowfall: false }) },
];

export function presetParams(id: WeatherPresetId): WeatherParams {
  const p = WEATHER_PRESETS.find((x) => x.id === id) ?? WEATHER_PRESETS[1];
  return { preset: p.id, ...p.params };
}

/** Keep a user-edited parameter set internally consistent. */
export function sanitizeWeather(w: WeatherParams): WeatherParams {
  const c = (x: number, a: number, b: number, d: number) => (Number.isFinite(x) ? Math.min(b, Math.max(a, x)) : d);
  const base = c(w.cloudBase, 200, 9000, 2500);
  const top = Math.max(c(w.cloudTop, 300, 12000, 4000), base + 200);
  return {
    ...w,
    coverage: c(w.coverage, 0, 1, 0.3), cloudBase: base, cloudTop: top,
    cloudDensity: c(w.cloudDensity, 0.2, 2, 1), cirrus: c(w.cirrus, 0, 1, 0.2),
    visibility: c(w.visibility, 500, 150_000, 60_000), precipitation: c(w.precipitation, 0, 1, 0),
    turbulence: c(w.turbulence, 0, 1, 0.1), gustiness: c(w.gustiness, 0, 1, 0.2), wetness: c(w.wetness, 0, 1, 0),
    windDir: ((c(w.windDir, -720, 720, 270) % 360) + 360) % 360, windSpeed: c(w.windSpeed, 0, 40, 4),
  };
}

/** Wind vector (world, m/s) for a wind blowing FROM `dirDeg`. x = east, z = south. */
export function windVector(dirDeg: number, speed: number): [number, number, number] {
  const d = (dirDeg * Math.PI) / 180;
  return [-Math.sin(d) * speed, 0, Math.cos(d) * speed];
}

/** Seasonal curve: +1 mid January, -1 mid July. */
const seasonPhase = (doy: number) => Math.cos((2 * Math.PI * (doy - 15)) / 365);
/** Snow line (m AMSL) by day of year: ~700 m in January, ~3100 m in July. */
export const seasonSnowLine = (doy: number) => 1900 - 1200 * seasonPhase(doy);
/** Snow coverage 0..1 by day of year: 1.0 in January, 0.3 in July (glaciers/high alpine). */
export const seasonSnowAmount = (doy: number) => 0.65 + 0.35 * seasonPhase(doy);

export interface EnvPatch {
  dayOfYear: number;
  cloudCoverage: number; cloudBase: number; cloudTop: number; cloudDensity: number; cirrus: number;
  visibility: number; precipitation: number; turbulence: number; gustiness: number; wetness: number;
  wind: [number, number, number];
  snowLine: number; snowAmount: number;
}

/** Complete weather + season -> Environment patch. */
export function computeEnvPatch(w0: WeatherParams, doy: number): EnvPatch {
  const w = sanitizeWeather(w0);
  let snowLine = seasonSnowLine(doy), snowAmount = seasonSnowAmount(doy);
  if (w.snowfall) { snowLine = Math.min(snowLine, 800); snowAmount = Math.max(snowAmount, 0.85); }
  return {
    dayOfYear: Math.max(1, Math.min(365, Math.round(doy))),
    cloudCoverage: w.coverage, cloudBase: w.cloudBase, cloudTop: w.cloudTop, cloudDensity: w.cloudDensity, cirrus: w.cirrus,
    visibility: w.visibility, precipitation: w.precipitation, turbulence: w.turbulence, gustiness: w.gustiness, wetness: w.wetness,
    wind: windVector(w.windDir, w.windSpeed), snowLine, snowAmount,
  };
}

/** Approximate sunrise/sunset (local CET hours) at 46.8N, 8.2E by day of year. */
export function sunTimes(doy: number): { sunrise: number; sunset: number } {
  const lat = (46.8 * Math.PI) / 180;
  const g = (2 * Math.PI * (doy - 1)) / 365;
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g);
  const eot = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const cosH = (Math.sin((-0.833 * Math.PI) / 180) - Math.sin(lat) * Math.sin(decl)) / (Math.cos(lat) * Math.cos(decl));
  const H = (Math.acos(Math.max(-1, Math.min(1, cosH))) * 180) / Math.PI / 15; // hours
  const noon = 12 + 1 - 8.2 / 15 - eot / 60; // CET
  return { sunrise: noon - H, sunset: noon + H };
}
