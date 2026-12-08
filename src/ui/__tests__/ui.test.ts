import { describe, expect, it } from 'vitest';
import { altValue, formatClock, formatDate, formatDistance, formatHeading, ktToMs, msToKt, mToFt, ftToM, speedValue, vsValue } from '../units';
import { headingTicks, linearTicks } from '../tapes';
import { WEATHER_PRESETS, computeEnvPatch, presetParams, sanitizeWeather, seasonSnowAmount, seasonSnowLine, sunTimes, windVector } from '../weather';
import { GLIDE_ANGLE, SCENIC_STARTS, LAKE_STARTS, airportSpawn, getAirports, headingBetween, scenicSpawn } from '../spawn';
import { QUALITY_PRESETS, defaultSettings, detectQuality, migrateSettings, parseSettings, serializeSettings } from '../settings';
import { niceScale, placeLabels, screenToWorld, worldToScreen, zoomAt } from '../mapMath';
import { aoaBand, computeWarnings, flightPath, pathClearance, projectDirection, windComponents } from '../hudLogic';

describe('units', () => {
  it('converts round trip', () => {
    expect(msToKt(ktToMs(120))).toBeCloseTo(120, 6);
    expect(ftToM(mToFt(1000))).toBeCloseTo(1000, 6);
    expect(msToKt(51.4444)).toBeCloseTo(100, 1);
    expect(speedValue(10, 'metric')).toBeCloseTo(36, 6);
    expect(altValue(1000, 'aviation')).toBeCloseTo(3280.84, 1);
    expect(vsValue(5, 'aviation')).toBeCloseTo(984.25, 1);
  });
  it('formats', () => {
    expect(formatHeading(0)).toBe('360');
    expect(formatHeading(Math.PI / 2)).toBe('090');
    expect(formatClock(10.5)).toBe('10:30');
    expect(formatClock(23.999)).toBe('00:00');
    expect(formatDate(1)).toBe('1. Jan');
    expect(formatDate(172)).toBe('21. Jun');
    expect(formatDistance(1852 * 3, 'aviation')).toBe('3,0 NM');
    expect(formatDistance(2500, 'metric')).toBe('2,5 km');
  });
});

describe('tapes', () => {
  it('generates ticks in range with labels on majors', () => {
    const t = linearTicks(103, 40, 5, 2);
    expect(t[0].value).toBeGreaterThanOrEqual(83);
    expect(t[t.length - 1].value).toBeLessThanOrEqual(123);
    expect(t.filter((x) => x.major).every((x) => x.label !== null)).toBe(true);
    expect(t.find((x) => x.value === 100)?.major).toBe(true);
    expect(t.find((x) => x.value === 105)?.major).toBe(false);
  });
  it('handles negative values', () => {
    const t = linearTicks(-12, 30, 10, 2);
    expect(t.map((x) => x.value)).toEqual([-20, -10, 0]);
    expect(t.find((x) => x.value === 0)?.major).toBe(true);
  });
  it('heading ticks wrap and name cardinals', () => {
    const t = headingTicks(355, 40);
    const north = t.find((x) => x.value === 360);
    expect(north?.label).toBe('N');
    expect(t.find((x) => x.value === 340)?.label).toBe('340');
    expect(headingTicks(90, 20).find((x) => x.value === 90)?.label).toBe('O');
  });
});

describe('weather', () => {
  it('all presets are consistent', () => {
    for (const p of WEATHER_PRESETS) {
      const e = computeEnvPatch(presetParams(p.id), 172);
      expect(e.cloudTop).toBeGreaterThan(e.cloudBase);
      expect(e.cloudCoverage).toBeGreaterThanOrEqual(0); expect(e.cloudCoverage).toBeLessThanOrEqual(1);
      expect(e.visibility).toBeGreaterThan(0);
      expect(Number.isFinite(e.wind[0]) && Number.isFinite(e.wind[2])).toBe(true);
    }
  });
  it('Nebelmeer: low stratus with top 900-1200 m, otherwise clear', () => {
    const e = computeEnvPatch(presetParams('fog'), 300);
    expect(e.cloudTop).toBeGreaterThanOrEqual(900); expect(e.cloudTop).toBeLessThanOrEqual(1200);
    expect(e.cloudCoverage).toBeGreaterThan(0.95); expect(e.cirrus).toBe(0);
  });
  it('rain/snow have precipitation, clear does not', () => {
    expect(computeEnvPatch(presetParams('rain'), 100).precipitation).toBeGreaterThan(0.3);
    expect(computeEnvPatch(presetParams('clear'), 100).precipitation).toBe(0);
    const s = computeEnvPatch(presetParams('snow'), 200);
    expect(s.snowLine).toBeLessThanOrEqual(800); expect(s.snowAmount).toBeGreaterThanOrEqual(0.85);
  });
  it('sanitize repairs top <= base', () => {
    const w = sanitizeWeather({ ...presetParams('clear'), cloudBase: 3000, cloudTop: 2000 });
    expect(w.cloudTop).toBeGreaterThan(w.cloudBase);
  });
  it('wind from north blows south (+z); from west blows east (+x)', () => {
    const n = windVector(0, 10); expect(n[2]).toBeCloseTo(10); expect(n[0]).toBeCloseTo(0);
    const w = windVector(270, 10); expect(w[0]).toBeCloseTo(10);
  });
  it('snow line follows the season', () => {
    expect(seasonSnowLine(15)).toBeCloseTo(700, 0);
    expect(seasonSnowLine(15 + 182.5)).toBeCloseTo(3100, 0);
    for (let d = 15; d < 180; d += 10) expect(seasonSnowLine(d + 10)).toBeGreaterThan(seasonSnowLine(d));
    for (let d = 1; d <= 365; d++) { expect(seasonSnowAmount(d)).toBeGreaterThanOrEqual(0.29); expect(seasonSnowAmount(d)).toBeLessThanOrEqual(1.001); }
    expect(seasonSnowLine(172)).toBeGreaterThan(seasonSnowLine(355));
  });
  it('sun times are plausible', () => {
    const s = sunTimes(172), w = sunTimes(355);
    expect(s.sunrise).toBeGreaterThan(4.5); expect(s.sunrise).toBeLessThan(5.8);
    expect(s.sunset).toBeGreaterThan(20); expect(s.sunset).toBeLessThan(21.5);
    expect(w.sunset - w.sunrise).toBeLessThan(9);
  });
});

describe('spawn', () => {
  const airports = getAirports();
  it('loads airports with runways', () => {
    expect(airports.length).toBeGreaterThan(10);
    const zrh = airports.find((a) => a.icao === 'LSZH')!;
    expect(zrh.runways.length).toBeGreaterThanOrEqual(3);
    expect(zrh.runways.every((r) => r.length >= 250)).toBe(true);
  });
  it('approach point lies on a 3 degree path lined up with the runway', () => {
    const zrh = airports.find((a) => a.icao === 'LSZH')!;
    const rw = zrh.runways.find((r) => r.name === '14/32')!;
    for (const ei of [0, 1] as const) {
      const end = rw.ends[ei];
      const sp = airportSpawn(zrh, rw, ei, 'approach', 'pc21');
      const dx = end.pos[0] - sp.position[0], dz = end.pos[2] - sp.position[2];
      const dist = Math.hypot(dx, dz);
      expect(dist).toBeCloseTo(5000, 3);
      expect(headingBetween(sp.position, end.pos)).toBeCloseTo(sp.heading, 5);
      const height = sp.position[1] - end.pos[1];
      expect(Math.atan2(height, dist)).toBeCloseTo(GLIDE_ANGLE, 5);
      expect(sp.onGround).toBe(false);
      expect(sp.speed).toBeGreaterThan(20);
    }
  });
  it('runway ends have opposite headings and ground start is on the runway', () => {
    const zrh = airports.find((a) => a.icao === 'LSZH')!;
    const rw = zrh.runways.find((r) => r.name === '10/28')!;
    const d = Math.abs(rw.ends[0].heading - rw.ends[1].heading);
    expect(d).toBeCloseTo(Math.PI, 5);
    const g = airportSpawn(zrh, rw, 0, 'ground', 'c172');
    expect(g.onGround).toBe(true); expect(g.speed).toBe(0);
    expect(Math.hypot(g.position[0] - rw.ends[0].pos[0], g.position[2] - rw.ends[0].pos[2])).toBeCloseTo(12, 3);
    // LSZH 10 is ~096 deg true
    expect((rw.ends[0].heading * 180) / Math.PI).toBeGreaterThan(90); expect((rw.ends[0].heading * 180) / Math.PI).toBeLessThan(102);
  });
  it('scenic and lake starts lie in Switzerland', () => {
    for (const s of SCENIC_STARTS) {
      const p = scenicSpawn(s, 'pc21').position;
      expect(p[0]).toBeGreaterThan(-130000); expect(p[0]).toBeLessThan(250000);
      expect(p[2]).toBeGreaterThan(-110000); expect(p[2]).toBeLessThan(140000);
    }
    expect(SCENIC_STARTS.length).toBe(10); expect(LAKE_STARTS.length).toBe(4);
  });
});

describe('settings', () => {
  it('round trips', () => {
    const s = defaultSettings(); s.units = 'metric'; s.graphics.renderScale = 0.75;
    const r = parseSettings(serializeSettings(s));
    expect(r.units).toBe('metric'); expect(r.graphics.renderScale).toBe(0.75);
  });
  it('falls back to defaults on garbage and fixes bad fields', () => {
    expect(parseSettings('{not json')).toEqual(defaultSettings());
    expect(parseSettings(null)).toEqual(defaultSettings());
    const m = migrateSettings({ units: 'furlongs', graphics: { renderScale: 99, cloudChecker: 3 }, weather: { preset: 'nope', cloudBase: 3000, cloudTop: 100 }, timeOfDay: -4, dayOfYear: 900 });
    expect(m.units).toBe('aviation'); expect(m.graphics.renderScale).toBe(2); expect(m.graphics.cloudChecker).toBe(2);
    expect(m.weather.cloudTop).toBeGreaterThan(m.weather.cloudBase);
    expect(m.timeOfDay).toBe(0); expect(m.dayOfYear).toBe(365);
  });
  it('migrates partial legacy objects', () => {
    const m = migrateSettings({ hud: false, aircraft: 'fa18' });
    expect(m.hud).toBe(false); expect(m.aircraft).toBe('fa18'); expect(m.graphics).toEqual(defaultSettings().graphics);
  });
  it('detects quality presets', () => {
    expect(detectQuality(QUALITY_PRESETS.ultra)).toBe('ultra');
    expect(detectQuality({ ...QUALITY_PRESETS.low, ssao: true })).toBe('custom');
  });
});

describe('map math', () => {
  const v = { cx: 1000, cz: -2000, mpp: 10, rot: 0, w: 400, h: 300 };
  it('centre maps to screen centre; north is up', () => {
    expect(worldToScreen(v, 1000, -2000)).toEqual([200, 150]);
    const n = worldToScreen(v, 1000, -2100); // 100 m north
    expect(n[1]).toBeCloseTo(140); expect(n[0]).toBeCloseTo(200);
  });
  it('round trips with rotation', () => {
    const vr = { ...v, rot: 1.1 };
    const s = worldToScreen(vr, 1234, -1500);
    const w = screenToWorld(vr, s[0], s[1]);
    expect(w[0]).toBeCloseTo(1234, 6); expect(w[1]).toBeCloseTo(-1500, 6);
  });
  it('track-up puts the heading direction up', () => {
    const h = Math.PI / 2; // east
    const vr = { ...v, rot: h };
    const s = worldToScreen(vr, 1100, -2000); // 100 m east
    expect(s[0]).toBeCloseTo(200); expect(s[1]).toBeCloseTo(140);
  });
  it('zoomAt keeps the cursor point fixed', () => {
    const vr = { ...v, rot: 0.4 };
    const before = screenToWorld(vr, 300, 80);
    const z = zoomAt(vr, 300, 80, 0.5);
    const after = screenToWorld(z, 300, 80);
    expect(after[0]).toBeCloseTo(before[0], 6); expect(after[1]).toBeCloseTo(before[1], 6);
    expect(z.mpp).toBe(5);
  });
  it('nice scale and label collision', () => {
    const n = niceScale(10, 100);
    expect(n.meters).toBe(1000);
    const kept = placeLabels([{ x: 10, y: 10, w: 50, h: 12 }, { x: 30, y: 12, w: 50, h: 12 }, { x: 100, y: 10, w: 50, h: 12 }, { x: 390, y: 10, w: 50, h: 12 }], { w: 400, h: 300 });
    expect(kept).toEqual([0, 2]);
  });
});

describe('hud logic', () => {
  const info: any = { vapp: 40, vne: 80, floats: false, retractableGear: true };
  const base: any = { crashed: false, ias: 60, onGround: false, agl: 500, stalled: false, buffet: 0, overspeed: false, verticalSpeed: 0, groundSpeed: 60, gear: 0, fuel: 50, fuelCapacity: 100, engineRunning: true };
  it('stall, overspeed, pull up, gear', () => {
    expect(computeWarnings({ ...base, stalled: true }, info, { clearanceAhead: null, waterBelow: null }).some((w) => w.id === 'stall')).toBe(true);
    expect(computeWarnings({ ...base, ias: 90 }, info, { clearanceAhead: null, waterBelow: null }).some((w) => w.id === 'overspeed')).toBe(true);
    expect(computeWarnings({ ...base, agl: 80, verticalSpeed: -15 }, info, { clearanceAhead: null, waterBelow: null }).some((w) => w.id === 'pullup')).toBe(true);
    expect(computeWarnings({ ...base, agl: 80, ias: 45 }, info, { clearanceAhead: null, waterBelow: null }).some((w) => w.id === 'gear')).toBe(true);
    expect(computeWarnings(base, info, { clearanceAhead: 20, waterBelow: null }).some((w) => w.id === 'pullup')).toBe(true);
    expect(computeWarnings(base, info, { clearanceAhead: 400, waterBelow: null })).toEqual([]);
  });
  it('floatplane warning over water with gear down, low and sinking', () => {
    const fi: any = { ...info, floats: true };
    const w = computeWarnings({ ...base, agl: 100, gear: 1, verticalSpeed: -2 }, fi, { clearanceAhead: null, waterBelow: true });
    const f = w.find((x) => x.id === 'floatgear');
    expect(f?.text).toBe('FAHRWERK EINFAHREN für Wasserlandung!');
    expect(f?.level).toBe('warning');
    // not above 150 m, not when level, not over land
    expect(computeWarnings({ ...base, agl: 200, gear: 1, verticalSpeed: -2 }, fi, { clearanceAhead: null, waterBelow: true }).some((x) => x.id === 'floatgear')).toBe(false);
    expect(computeWarnings({ ...base, agl: 100, gear: 1, verticalSpeed: 0 }, fi, { clearanceAhead: null, waterBelow: true }).some((x) => x.id === 'floatgear')).toBe(false);
    expect(computeWarnings({ ...base, agl: 100, gear: 1, verticalSpeed: -2 }, fi, { clearanceAhead: null, waterBelow: false }).some((x) => x.id === 'floatgear')).toBe(false);
  });
  it('gear reminder when approaching a runway with retractable gear up', () => {
    const ri: any = { ...info, retractableGear: true, floats: false, vapp: 60 };
    const approach = { ...base, agl: 300, ias: 110, gear: 0, verticalSpeed: -4 };
    expect(computeWarnings(approach, ri, { clearanceAhead: null, waterBelow: null, nearRunway: true }).find((x) => x.id === 'gear')?.text).toBe('FAHRWERK AUSFAHREN');
    expect(computeWarnings(approach, ri, { clearanceAhead: null, waterBelow: null, nearRunway: false }).some((x) => x.id === 'gear')).toBe(false);
    expect(computeWarnings({ ...approach, gear: 1 }, ri, { clearanceAhead: null, waterBelow: null, nearRunway: true }).some((x) => x.id === 'gear')).toBe(false);
  });
  it('wind components', () => {
    // wind blowing south (from north) while flying north: headwind
    const c = windComponents(0, 10, 0);
    expect(c.headwind).toBeCloseTo(10); expect(c.crosswind).toBeCloseTo(0); expect(c.from).toBeCloseTo(0);
    const d = windComponents(10, 0, 0); // from west heading north: crosswind from left
    expect(d.crosswind).toBeCloseTo(10);
  });
  it('flight path and projection', () => {
    const fp = flightPath(0, 5, -50);
    expect(fp.track).toBeCloseTo(0); expect(fp.gamma).toBeCloseTo(Math.atan2(5, 50));
    const p = projectDirection([0, 0, 0, 1], 1, 1.5, 0, 0, -1, 1000, 500)!;
    expect(p[0]).toBeCloseTo(500); expect(p[1]).toBeCloseTo(250);
    expect(projectDirection([0, 0, 0, 1], 1, 1.5, 0, 0, 1, 1000, 500)).toBeNull();
    const up = projectDirection([0, 0, 0, 1], 1, 1.5, 0, 0.2, -1, 1000, 500)!;
    expect(up[1]).toBeLessThan(250);
  });
  it('indexer bands and path clearance', () => {
    expect(aoaBand(0.05, 'c172', false).band).toBe('low');
    expect(aoaBand(0.2, 'c172', false).band).toBe('ok');
    expect(aoaBand(0.25, 'c172', false).band).toBe('high');
    expect(aoaBand(0.1, 'c172', true).band).toBe('stall');
    expect(pathClearance(0, 1000, 0, 0, 0, -100, () => 900, [1, 2])).toBe(100);
    expect(pathClearance(0, 1000, 0, 0, 0, -100, () => null)).toBeNull();
  });
});

import { resolveStart } from '../spawn';
describe('resolveStart', () => {
  it('forces the floatplane for lake starts and falls back for unknown ids', () => {
    const r = resolveStart({ kind: 'lake', id: 'thunersee', runway: 0, end: 0, mode: 'air' }, 'pc21');
    expect(r.aircraft).toBe('c172f'); expect(r.aircraftForced).toBe(true); expect(r.spawn.onGround).toBe(true);
    const a = resolveStart({ kind: 'airport', id: 'LSZB', runway: 0, end: 1, mode: 'approach' }, 'c172');
    expect(a.label).toContain('LSZB'); expect(a.spawn.onGround).toBe(false);
    const f = resolveStart({ kind: 'scenic', id: 'nope', runway: 0, end: 0, mode: 'air' }, 'fa18');
    expect(f.label).toBe('Matterhorn');
  });
});
