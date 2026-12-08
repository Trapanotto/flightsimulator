// Night / twilight calibration of the whole chain: ambient model (sun, moon, airglow floor, town
// skyglow) → percentile meter → eye adaptation → night vision → tone curve. Targets: a readable
// moonless night (≈ 3–4 stops below day middle grey on screen), moonlight clearly directional,
// lamps neither pulling the exposure down nor burning out, Purkinje shift in the dim parts.
import { describe, expect, it } from 'vitest';
import {
  computeAmbient, computeSunColor, lightTransmittance, mediumFromVisibility, moonIlluminance, NIGHT_FLOOR,
} from '../../lighting/atmosphereModel';
import { computeSkyglow, createSkyglow, NATURAL_SKY_LUM, SKYGLOW_COMPRESSION, skyglowRadiance } from '../../lighting/skyglow';
import { meterBand, nightAmount, nightVision, steadyExposure, toneMap } from '../curves';
import { PostProcessing } from '../index';
import { ADAPT_FS, TONEMAP_FS } from '../shaders';

const deg = Math.PI / 180;
const lum = (c: ArrayLike<number>) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const S = new PostProcessing().settings;
const LSZH = [82830, 424, -58590];

interface Case { sunEl: number; moonEl: number; phase: number; glow?: boolean; lamps?: number }
/** Irradiance at the ground and a chase-view scene (ground, forest, aircraft, sky, lamps). */
function scene(c: Case) {
  const m = mediumFromVisibility(30_000);
  const sunY = Math.sin(c.sunEl * deg), moonY = Math.sin(c.moonEl * deg);
  const sun = computeSunColor([0, 0, 0], 430, sunY, m);
  const moonE = moonIlluminance([0, 0, 0], c.phase);
  const tr = lightTransmittance([0, 0, 0], 430, moonY, m);
  const moon = moonE.map((e, i) => e * tr[i]);
  const amb = { skyClear: [0, 0, 0], skyOvercast: [0, 0, 0], overcast: 0 };
  computeAmbient(amb, 430, sunY, moonY, moonE, sun, 0.15, 0, m);
  const g = createSkyglow();
  if (c.glow) computeSkyglow(g, LSZH[0], LSZH[1], LSZH[2], sunY);
  const sky = amb.skyClear.map((x, i) => x + (c.glow ? g.irradiance[i] : 0));
  const direct = [0, 1, 2].map((i) => sun[i] * Math.max(0, sunY) + moon[i] * Math.max(0, moonY));
  const E = direct.map((d, i) => d + sky[i]);
  const ground = E.map((e) => (0.13 * e) / Math.PI);
  const shade = sky.map((e) => (0.13 * e) / Math.PI); // ground in moon / sun shadow
  const skyL = (0.6 * lum(sky)) / Math.PI; // mean sky radiance seen near the horizon
  // meter samples: 45 % ground (incl. 10 % shadowed), 10 % forest, 5 % aircraft, 37 % sky, lamps
  const lampFrac = c.lamps ?? 0;
  const parts: [number, number][] = [
    [lum(ground), 0.35], [lum(shade), 0.1], [lum(ground) * 0.45, 0.1], [lum(ground) * 3, 0.05],
    [skyL, 0.37 - lampFrac], [20, lampFrac],
  ];
  const logs: number[] = [], ws: number[] = [];
  for (const [l, w] of parts) if (w > 0) { logs.push(Math.log2(Math.max(l, 1e-6))); ws.push(w); }
  const band = meterBand(logs, ws, S.meterLow, S.meterHigh);
  const e = steadyExposure(band.avg, band.mean, S);
  let L = Math.log2(band.avg);
  L = Math.max(L, Math.log2(band.mean) - S.highlightCapStops);
  L = Math.min(Math.log2(S.maxLuminance), Math.max(Math.log2(S.minLuminance), L));
  const night = nightAmount(L, S.nightAdaptLow, S.nightAdaptHigh);
  const tone = { midContrast: S.midContrast, midWidth: S.midContrastWidth, saturation: S.saturation, power: S.contrast, blackPoint: S.blackPoint, night, scotopic: S.scotopic, nightHighlightSlope: S.nightHighlightSlope };
  const show = (rgb: number[]) => toneMap(rgb.map((x) => x * e), tone);
  return { E, ground, shade, skyL, e, night, direct, sky, show, adaptedLog2: L, tone };
}

const disp = (rgb: number[]) => lum(rgb); // luminance of the display-encoded result

describe('night exposure / ambient curve (day, dusk, full moon, new moon)', () => {
  const day = scene({ sunEl: 50, moonEl: -20, phase: 0.5 });
  const dusk = scene({ sunEl: -4, moonEl: -20, phase: 0.5 });
  const fullMoon = scene({ sunEl: -35, moonEl: 35, phase: 1 });
  const newMoon = scene({ sunEl: -35, moonEl: -30, phase: 0 });
  const ground = (s: ReturnType<typeof scene>) => disp(s.show(s.ground));
  const sky = (s: ReturnType<typeof scene>) => disp(s.show([s.skyL, s.skyL, s.skyL]));

  it('radiometry keeps the real order: day ≫ dusk (−4°) > full moon > moonless floor', () => {
    expect(lum(day.E)).toBeGreaterThan(lum(dusk.E) * 300);
    expect(lum(dusk.E)).toBeGreaterThan(lum(fullMoon.E));
    expect(lum(fullMoon.E)).toBeGreaterThan(lum(newMoon.E) * 4);
    expect(lum(NIGHT_FLOOR)).toBeLessThan(lum(fullMoon.direct) / 3); // starlight is minor under the moon
  });
  it('moonlight is clearly directional: direct ≥ 1.5 × its sky, shadows read on screen', () => {
    expect(lum(fullMoon.direct)).toBeGreaterThan(1.5 * lum(fullMoon.sky));
    expect(disp(fullMoon.show(fullMoon.shade))).toBeLessThan(0.7 * ground(fullMoon));
  });
  it('dark adaptation: exposure rises monotonically into the night, up to the ceiling', () => {
    expect(day.e).toBeLessThan(dusk.e);
    expect(dusk.e).toBeLessThan(fullMoon.e);
    expect(fullMoon.e).toBeLessThan(newMoon.e);
    expect(newMoon.e).toBeLessThanOrEqual(S.maxExposure);
  });
  it('on screen: day grey ≈ middle grey, nights darker but readable, moonless darkest', () => {
    expect(ground(day)).toBeGreaterThan(0.33);
    expect(ground(day)).toBeLessThan(0.5);
    expect(ground(fullMoon)).toBeGreaterThan(0.1);
    expect(ground(fullMoon)).toBeLessThan(0.25);
    expect(ground(newMoon)).toBeGreaterThan(0.06);   // terrain readable (≥ ~15/255)
    expect(ground(newMoon)).toBeLessThan(ground(fullMoon) - 0.02);
    expect(ground(fullMoon)).toBeLessThan(ground(day) - 0.15);
    // exposed moonless ground ≈ 3–4.5 stops below day middle grey: night still looks like night
    const stops = Math.log2(0.18 / (lum(newMoon.ground) * newMoon.e));
    expect(stops).toBeGreaterThan(3);
    expect(stops).toBeLessThan(4.5);
  });
  it('the horizon stays readable: sky brighter than the ground at dusk and at night', () => {
    for (const s of [dusk, newMoon]) expect(sky(s)).toBeGreaterThan(ground(s) * 1.4);
    expect(sky(fullMoon)).toBeGreaterThan(ground(fullMoon) * 1.2); // moonlit land ≈ its sky
    expect(sky(newMoon)).toBeLessThan(0.45); // a night sky, not a grey day sky
  });
  it('night vision follows the adapted luminance: off by day, partial at dusk, full when moonless', () => {
    expect(day.night).toBe(0);
    expect(dusk.night).toBeGreaterThan(0.1);
    expect(dusk.night).toBeLessThan(0.6);
    expect(fullMoon.night).toBeGreaterThan(dusk.night);
    expect(newMoon.night).toBeGreaterThan(0.9);
  });
});

describe('percentile meter: lamps do not pull the exposure down', () => {
  it('3–8 % of the frame filled with bright lamps changes the night exposure by < 0.15 EV', () => {
    const ref = scene({ sunEl: -35, moonEl: -30, phase: 0 });
    for (const lamps of [0.03, 0.05, 0.08]) {
      const s = scene({ sunEl: -35, moonEl: -30, phase: 0, lamps });
      expect(Math.abs(Math.log2(s.e / ref.e)), `lamps ${lamps}`).toBeLessThan(0.15);
    }
  });
  it('a plain mean meter would have darkened that scene by several stops (why the band exists)', () => {
    const logs = [Math.log2(2e-5), Math.log2(1.5e-4), Math.log2(20)], ws = [0.6, 0.35, 0.05];
    const band = meterBand(logs, ws, S.meterLow, S.meterHigh);
    const all = meterBand(logs, ws, 0, 1);
    expect(Math.log2(steadyExposure(band.avg, band.mean, S) / steadyExposure(all.avg, all.mean, S))).toBeGreaterThan(2);
  });
  it('a fireball filling 40 % of the frame still pulls the exposure down (highlight cap on the band mean)', () => {
    const band = meterBand([Math.log2(0.3), Math.log2(1500)], [0.6, 0.4], S.meterLow, S.meterHigh);
    expect(1500 * steadyExposure(band.avg, band.mean, S)).toBeLessThan(40);
  });
  it('the meter is exact for a uniform frame and robust to the black sky (bottom 30 %)', () => {
    const u = meterBand([Math.log2(0.01)], [1], S.meterLow, S.meterHigh);
    expect(u.avg).toBeCloseTo(0.01, 6);
    const withSky = meterBand([Math.log2(0.01), Math.log2(1e-6)], [0.75, 0.25], S.meterLow, S.meterHigh);
    expect(Math.abs(Math.log2(withSky.avg / 0.01))).toBeLessThan(0.01);
  });
});

describe('lamps at night: bright, coloured, not a white blob', () => {
  const nm = scene({ sunEl: -35, moonEl: -30, phase: 0 });
  it('an amber sign / sodium facade 10 stops above the moonless ground keeps its colour', () => {
    const amber = [0.8, 0.44, 0.1], k = (lum(nm.ground) * 1024) / lum(amber);
    const t = nm.show(amber.map((x) => x * k));
    expect(t[0]).toBeGreaterThan(t[1]);
    expect(t[1]).toBeGreaterThan(t[2]);
    expect(t[0] - t[2]).toBeGreaterThan(0.15);
    expect(t[0]).toBeGreaterThan(0.6);
  });
  it('a runway light core is (near) white and far brighter than the ground', () => {
    const t = nm.show([60, 55, 45]);
    expect(Math.min(...t)).toBeGreaterThan(0.85);
  });
  it('highlight compression is monotonic and leaves everything below the knee untouched', () => {
    let prev = -1;
    for (let l = 0.01; l < 1e5; l *= 1.6) {
      const v = lum(nightVision([l, l, l], 1, 0, S.nightHighlightSlope));
      expect(v).toBeGreaterThan(prev);
      prev = v;
    }
    const below = nightVision([0.3, 0.3, 0.3], 1, 0, S.nightHighlightSlope);
    expect(below[1]).toBeCloseTo(0.3, 9);
  });
});

describe('mesopic vision (Purkinje)', () => {
  it('dim reds go darker than dim blues of equal photopic luminance, with a slight blue cast', () => {
    const red = [0.06, 0.004, 0.004], blue = [0.004, 0.012, 0.08];
    const k = lum(red) / lum(blue);
    const b2 = blue.map((x) => x * k);
    const r = nightVision(red, 1), b = nightVision(b2, 1);
    expect(lum(r)).toBeLessThan(lum(b) * 0.8);
    const grey = nightVision([0.01, 0.01, 0.01], 1);
    expect(grey[2]).toBeGreaterThan(grey[0] * 1.15);
    expect(lum(grey)).toBeCloseTo(0.01, 3);
  });
  it('bright lights stay photopic (cones): a red beacon keeps its hue', () => {
    const r = nightVision([3, 0.15, 0.1], 1);
    expect(r[0] / r[1]).toBeGreaterThan(8);
  });
  it('by day nothing changes', () => {
    expect(nightVision([0.2, 0.1, 0.05], 0)).toEqual([0.2, 0.1, 0.05]);
    expect(nightAmount(-1.4)).toBe(0);
  });
});

describe('town skyglow (light pollution)', () => {
  const zurich = [83200, 0, -47900];
  it('LSZH at night: a warm dome towards Zürich (south), much brighter than the natural sky', () => {
    const g = computeSkyglow(createSkyglow(), LSZH[0], LSZH[1], LSZH[2], -0.5);
    const lb = g.lobes[0];
    const dz = zurich[2] - LSZH[2], dx = zurich[0] - LSZH[0], dl = Math.hypot(dx, dz);
    expect((lb.dx * dx + lb.dz * dz) / dl).toBeGreaterThan(0.95);
    const toward = skyglowRadiance(g, lb.dx, 0, lb.dz), away = skyglowRadiance(g, -lb.dx, 0, -lb.dz);
    // compressed like the moon (engine night): visible, but a few × the natural sky, not a dusk sky
    expect(toward / NATURAL_SKY_LUM).toBeGreaterThan(4);
    expect(toward / NATURAL_SKY_LUM).toBeLessThan(20);
    expect(toward).toBeGreaterThan(away * 3);
    expect(skyglowRadiance(g, 0, 1, 0) / NATURAL_SKY_LUM).toBeGreaterThan(1.2);
    // dull orange-grey (sodium / warm LED mix), not a saturated orange
    expect(g.irradiance[0]).toBeGreaterThan(g.irradiance[2] * 1.6);
    expect(g.irradiance[0]).toBeLessThan(g.irradiance[2] * 2.5);
  });
  it('is continuous around the zenith and positive everywhere above the horizon', () => {
    const g = computeSkyglow(createSkyglow(), LSZH[0], LSZH[1], LSZH[2], -0.5);
    const z = skyglowRadiance(g, 0, 1, 0);
    for (const a of [0, 1, 2, 3, 4, 5]) {
      const e = 0.02;
      const v = skyglowRadiance(g, Math.sin(e) * Math.cos(a), Math.cos(e), Math.sin(e) * Math.sin(a));
      expect(Math.abs(v / z - 1)).toBeLessThan(0.05);
    }
    for (let el = 0; el <= 90; el += 15) for (let az = 0; az < 360; az += 30) {
      const c = Math.cos(el * deg);
      expect(skyglowRadiance(g, c * Math.cos(az * deg), Math.sin(el * deg), c * Math.sin(az * deg))).toBeGreaterThan(0);
    }
  });
  it('inside Zürich the whole sky glows; on a remote Alpine summit it is faint; by day it is off', () => {
    const inside = computeSkyglow(createSkyglow(), zurich[0], 420, zurich[2], -0.5);
    expect(skyglowRadiance(inside, 0, 1, 0) / NATURAL_SKY_LUM).toBeGreaterThan(4);
    const jungfrau = computeSkyglow(createSkyglow(), 41700, 3470, 44400, -0.5); // ≈ Jungfraujoch
    expect(skyglowRadiance(jungfrau, 0, 1, 0) / NATURAL_SKY_LUM).toBeLessThan(1);
    const day = computeSkyglow(createSkyglow(), LSZH[0], LSZH[1], LSZH[2], 0.5);
    expect(day.lightsOn).toBe(0);
    expect(day.irradiance[1]).toBe(0);
  });
  it('near Zürich the night ground gets brighter on screen, but exposure adaptation keeps it a night', () => {
    const dark = scene({ sunEl: -35, moonEl: -30, phase: 0 });
    const lit = scene({ sunEl: -35, moonEl: -30, phase: 0, glow: true });
    expect(lum(lit.E)).toBeGreaterThan(lum(dark.E) * 1.6);
    expect(lit.e).toBeLessThan(dark.e);
    const d = dark.show(dark.ground), l = lit.show(lit.ground);
    expect(disp(l)).toBeGreaterThan(0.06);
    expect(disp(l)).toBeLessThan(0.3);
    expect(Math.abs(disp(l) - disp(d))).toBeLessThan(0.05);       // adaptation: still a night
    // never bluer than the natural night; the warm hue itself is muted by rod vision (it shows in the sky)
    expect(l[0] / l[2]).toBeGreaterThanOrEqual((d[0] / d[2]) * 0.99);
  });
});

describe('skyglow against real values (city sky 5–20 mcd/m², ground 0.02–0.1 lx)', () => {
  const zurich = computeSkyglow(createSkyglow(), 83000, 470, -47300, -0.5);
  it('physical Walker ratio inside Zürich: ground 20–100 × the natural 1 mlx night', () => {
    expect(zurich.ratio).toBeGreaterThan(20);
    expect(zurich.ratio).toBeLessThan(100);
  });
  it('engine value = the same power-law compression as the moon (≈ 0.42), below a full-moon night', () => {
    expect(SKYGLOW_COMPRESSION).toBeGreaterThan(0.35);
    expect(SKYGLOW_COMPRESSION).toBeLessThan(0.5);
    const total = 1 + lum(zurich.irradiance) / lum(NIGHT_FLOOR);
    expect(total).toBeCloseTo(Math.pow(1 + zurich.ratio, SKYGLOW_COMPRESSION), 3);
    expect(total).toBeGreaterThan(2.5);
    expect(total).toBeLessThan(7);
    const moonE = lum(moonIlluminance([0, 0, 0], 1));
    expect(lum(zurich.irradiance) + lum(NIGHT_FLOOR)).toBeLessThan(moonE); // city night < full moon (as in reality)
  });
});

// ------------------------------------------------------------------ night targets (browser findings)
/** Engine radiance of a physical luminance in cd/m² (SUN_E0 = 11 ≈ 120 klx → 1 unit ≈ 10.9 kcd/m²). */
const cdm2 = (v: number) => v / 10_900;
const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
/** Low pass over Zürich, 22:30, no moon, coverage 0.3: unlit roofs / facades / streets lit by skyglow + floor. */
function cityScene() {
  const g = computeSkyglow(createSkyglow(), 83000, 470, -47300, -0.5);
  const oc = 1 + 2.5 * 0.0156; // skyglowOvercastGain at coverage 0.3 (smoothstep(0.2, 1, 0.3))
  const E = NIGHT_FLOOR.map((f, i) => f + g.irradiance[i] * oc);
  const roofGrey = E.map((e) => (0.12 * e) / Math.PI);
  const tile = [0.30, 0.11, 0.07].map((a, i) => (a * E[i]) / Math.PI);
  const facade = E.map((e) => (0.5 * 0.35 * e) / Math.PI); // beige plaster, vertical: half the sky
  const skyL = 0.6 * (skyglowRadiance(g, 0, 0.25, 1) + NATURAL_SKY_LUM);
  const lampSpot = cdm2(2), window = cdm2(50), lampHead = cdm2(3000);
  const parts: [number, number][] = [
    [lum(roofGrey), 0.3], [lum(facade), 0.2], [lum(roofGrey) * 0.3, 0.12] /* streets / yards */, [skyL, 0.28],
    [lampSpot, 0.05], [window, 0.04], [lampHead, 0.01],
  ];
  const band = meterBand(parts.map((x) => Math.log2(x[0])), parts.map((x) => x[1]), S.meterLow, S.meterHigh);
  const e = steadyExposure(band.avg, band.mean, S);
  const night = nightAmount(Math.log2(band.avg), S.nightAdaptLow, S.nightAdaptHigh);
  const tone = { midContrast: S.midContrast, midWidth: S.midContrastWidth, saturation: S.saturation, power: S.contrast, blackPoint: S.blackPoint, night, scotopic: S.scotopic, nightHighlightSlope: S.nightHighlightSlope };
  const show = (rgb: ArrayLike<number>) => toneMap(Array.from(rgb, (x) => x * e), tone);
  return { key: band.avg * e, night, show, roofGrey, tile, facade, skyL, lampSpot, window, lampHead };
}

describe('night targets: city night / rural night / full moon', () => {
  const city = cityScene();
  const rural = scene({ sunEl: -35, moonEl: -30, phase: 0 });
  const moon = scene({ sunEl: -35, moonEl: 35, phase: 1 });
  const keyOf = (s: ReturnType<typeof scene>) => Math.pow(2, s.adaptedLog2) * s.e;
  it('exposure under the night knee does not fully compensate: keys 0.03–0.05, falling into darkness', () => {
    expect(keyOf(rural)).toBeGreaterThan(0.028);
    expect(keyOf(rural)).toBeLessThan(0.045);
    expect(city.key).toBeGreaterThan(0.03);
    expect(city.key).toBeLessThan(0.06);
    expect(keyOf(moon)).toBeGreaterThan(keyOf(rural));
    expect(city.key).toBeGreaterThanOrEqual(keyOf(rural) * 0.98);
  });
  it('city: unlit roofs dark (≈ 0.4–1.5 % display luminance), rod vision fully engaged', () => {
    expect(city.night).toBeGreaterThan(0.8);
    const roof = lum(city.show(city.roofGrey).map(lin));
    expect(roof).toBeGreaterThan(0.004);
    expect(roof).toBeLessThan(0.015);
  });
  it('city: red tiles and beige facades read nearly colourless / bluish-neutral, not dusk colours', () => {
    for (const c of [city.tile, city.facade]) {
      const t = city.show(c);
      expect((Math.max(...t) - Math.min(...t)) / Math.max(...t), String(c)).toBeLessThan(0.4);
      expect(t[0]).toBeLessThan(t[2] * 1.5);
    }
    expect(lum(city.show(city.facade).map(lin))).toBeLessThan(0.025);
  });
  it('city: windows and lamp heads are clear bright accents, lamp pools above the roofs, nothing a white blob', () => {
    const roof = disp(city.show(city.roofGrey));
    const win = city.show([city.window * 1.2, city.window, city.window * 0.6]);
    expect(disp(win)).toBeGreaterThan(0.6);
    expect(disp(win)).toBeGreaterThan(roof * 5);
    expect(win[0]).toBeGreaterThan(win[2] + 0.1); // warm window light keeps its colour
    expect(disp(city.show([city.lampSpot, city.lampSpot, city.lampSpot]))).toBeGreaterThan(roof * 1.5);
    expect(disp(city.show([city.lampHead, city.lampHead, city.lampHead]))).toBeGreaterThan(0.9);
  });
  it('city sky: skyglow visible but subdued (dark orange-grey), brighter than the roofs', () => {
    const sky = city.show([city.skyL * 1.2, city.skyL, city.skyL * 0.75]);
    expect(disp(sky)).toBeGreaterThan(disp(city.show(city.roofGrey)) * 1.5);
    expect(disp(sky)).toBeLessThan(0.45);
  });
  it('rural: the moonlit night stays readable and brighter than the moonless one', () => {
    expect(disp(moon.show(moon.ground))).toBeGreaterThan(0.12);
    expect(disp(moon.show([moon.skyL, moon.skyL, moon.skyL]))).toBeGreaterThan(disp(moon.show(moon.ground))); // horizon
    expect(disp(rural.show(rural.ground))).toBeGreaterThan(0.06);
  });
  it('a landing-light pool on grass (≈ 100 kcd, 17 m ahead) is bright but not burnt out', () => {
    const E = (100_000 * 1.1e-3 * 0.06) / (1 / 0.06) ** 2; // CANDELA_TO_INTENSITY, grazing 0.06 rad
    const grass = [0.08, 0.12, 0.05].map((a) => (a * E) / Math.PI);
    const t = rural.show(grass);
    expect(disp(t)).toBeGreaterThan(disp(rural.show(rural.ground)) * 3);
    expect(Math.max(...t)).toBeLessThan(0.95);
    expect(t[1]).toBeGreaterThan(t[2]); // still green
  });
});

describe('night GLSL', () => {
  it('ADAPT_FS builds the percentile histogram; TONEMAP_FS has night vision; no reserved words', () => {
    expect(ADAPT_FS).toMatch(/METER_BINS 48/);
    expect(ADAPT_FS).toMatch(/u_adapt3/);
    expect(ADAPT_FS).toMatch(/i < n; i\+\+/); // runtime bound: no 2048-fold unrolling
    expect(TONEMAP_FS).toMatch(/nightVision\(c, night\)/);
    for (const src of [ADAPT_FS, TONEMAP_FS]) {
      const code = src.replace(/\/\/[^\n]*/g, '');
      for (const w of ['patch', 'sample', 'filter', 'input', 'output', 'active', 'common', 'smooth', 'flat']) {
        expect(new RegExp(`\\b${w}\\b`).test(code), w).toBe(false);
      }
      expect(code).not.toMatch(/\$\{/);
    }
  });
});
