// Photometric calibration of the whole chain (atmosphere model → white balance → exposure → tone
// curve) against reference values: direct:diffuse ratio of a clear noon, CIE daylight colour
// temperatures, Sunny-16 / 18 % grey → middle grey, WMO visibility, night & flash behaviour.
import { describe, expect, it } from 'vitest';
import {
  aerialSingleScatter, computeAmbient, computeSunColor, daylightRgb, mediumFromVisibility, rgbToCct,
} from '../../lighting/atmosphereModel';
import { adaptRate, applyMatrix3, steadyExposure, toneMap, whiteBalanceMatrix } from '../curves';
import { PostProcessing } from '../index';
import POST_SRC from '../index.ts?raw';

const deg = Math.PI / 180;
const lum = (c: ArrayLike<number>) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const S = new PostProcessing().settings;
const tone = { midContrast: S.midContrast, midWidth: S.midContrastWidth, saturation: S.saturation, power: S.contrast, blackPoint: S.blackPoint };

function noon(elevDeg: number, vis: number) {
  const m = mediumFromVisibility(vis);
  const sy = Math.sin(elevDeg * deg);
  const sun = computeSunColor([0, 0, 0], 450, sy, m);
  const o = { skyClear: [0, 0, 0], skyOvercast: [0, 0, 0], overcast: 0 };
  computeAmbient(o, 450, sy, -0.5, [0, 0, 0], sun, 0, 0, m);
  const sky = o.skyClear;
  const global = [0, 1, 2].map((c) => sun[c] * sy + sky[c]);
  return { m, sy, sun, sky, global };
}

describe('clear-sky daylight', () => {
  it('helpers: CIE daylight locus and CCT round-trip', () => {
    const d65 = daylightRgb([0, 0, 0], 6504);
    for (const c of d65) expect(c).toBeCloseTo(1, 2);
    for (const T of [5000, 6500, 8000, 10000]) {
      const c = daylightRgb([0, 0, 0], T);
      expect(Math.abs(rgbToCct(c[0], c[1], c[2]) - T) / T).toBeLessThan(0.04);
    }
  });
  for (const vis of [50_000, 80_000]) {
    for (const el of [40, 55, 66]) {
      it(`direct:diffuse horizontal ≈ 5–8:1 (±) at ${el}°, visibility ${vis / 1000} km`, () => {
        const { sun, sky, sy } = noon(el, vis);
        const ratio = (lum(sun) * sy) / lum(sky);
        expect(ratio).toBeGreaterThan(4.5);
        expect(ratio).toBeLessThan(10);
      });
      it(`sun ≈ 5000–6000 K, diffuse sky 7500–9500 K at ${el}°, ${vis / 1000} km`, () => {
        const { sun, sky } = noon(el, vis);
        const ts = rgbToCct(sun[0], sun[1], sun[2]);
        const tk = rgbToCct(sky[0], sky[1], sky[2]);
        expect(ts).toBeGreaterThan(5000);
        expect(ts).toBeLessThan(6200);
        expect(tk).toBeGreaterThan(7500);
        expect(tk).toBeLessThan(9500);
      });
    }
  }
  it('typical Swiss clear day (50 km, 55°) is within the 5–8:1 reference band', () => {
    const { sun, sky, sy } = noon(55, 50_000);
    const ratio = (lum(sun) * sy) / lum(sky);
    expect(ratio).toBeGreaterThan(5);
    expect(ratio).toBeLessThan(8);
  });
});

describe('camera white balance (~5500–6000 K)', () => {
  for (const el of [30, 45, 60]) {
    it(`sunlit neutral grey is neutral to slightly warm, shade only moderately cool (${el}°)`, () => {
      const { global, sky } = noon(el, 60_000);
      const wb = whiteBalanceMatrix(new Array(9), global, S.whiteBalance);
      const lit = applyMatrix3(wb, global);
      expect(lit[0] / lit[2]).toBeGreaterThanOrEqual(1.0);
      expect(lit[0] / lit[2]).toBeLessThan(1.08);
      expect(Math.abs(lit[1] / lit[0] - 1)).toBeLessThan(0.05);
      expect(lum(lit)).toBeCloseTo(lum(global), 3);
      // shaded wall: half sky + bounce from sunlit terrain (albedo 0.15, 85 % lit)
      const wall = applyMatrix3(wb, [0, 1, 2].map((c) => sky[c] * 0.5 + 0.15 * global[c] * 0.5 * 0.85));
      expect(wall[2] / wall[0]).toBeGreaterThan(1.0);
      expect(wall[2] / wall[0]).toBeLessThan(1.4);
      // open shade under the full sky is cooler but no longer deep blue
      const open = applyMatrix3(wb, sky);
      expect(open[2] / open[0]).toBeLessThan(1.9);
    });
  }
  it('is the identity at degree 0 (twilight / night keep their colour)', () => {
    const m = whiteBalanceMatrix(new Array(9), [0.3, 0.5, 1.2], 0);
    expect(m).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  });
});

describe('exposure: Sunny-16 / 18 % grey', () => {
  it('a sunlit 18 % grey in an average (18 %) scene lands on middle grey (±0.4 EV)', () => {
    for (const el of [30, 50, 65]) {
      const { global } = noon(el, 60_000);
      const L = (0.18 * lum(global)) / Math.PI;
      const e = steadyExposure(L, L, S);
      expect(Math.abs(Math.log2((L * e) / 0.18))).toBeLessThan(0.4);
    }
  });
  it('middle grey maps to sRGB ≈ 0.46 (0.40–0.52) and black stays black', () => {
    const g = toneMap([0.18, 0.18, 0.18], tone);
    for (const c of g) { expect(c).toBeGreaterThan(0.4); expect(c).toBeLessThan(0.52); }
    for (const c of toneMap([1e-5, 1e-5, 1e-5], tone)) expect(c).toBeLessThan(0.01);
  });
  it('sunlit fresh snow keeps detail (well below display white), a 1-stop snow texture stays visible', () => {
    const { global } = noon(45, 60_000);
    const e = steadyExposure(0.6, 0.9, S);
    const snow = (0.85 * lum(global)) / Math.PI * e;
    const a = toneMap([snow, snow, snow], tone)[1], b = toneMap([snow / 2, snow / 2, snow / 2], tone)[1];
    expect(a).toBeLessThan(0.97);
    expect(a - b).toBeGreaterThan(0.08);
  });
  it('vegetation keeps its chroma: a saturated meadow green stays clearly green', () => {
    const e = 0.4;
    const meadow = [0.06, 0.14, 0.03].map((x) => (x * 9) / Math.PI * e);
    const t = toneMap(meadow, tone);
    expect(t[1] / Math.max(t[0], 1e-3)).toBeGreaterThan(1.35);
    expect(t[1] / Math.max(t[2], 1e-3)).toBeGreaterThan(1.6);
  });
});

describe('exposure: night, emissive, flash', () => {
  it('night exposure has a ceiling; floodlit terminals pull it down further', () => {
    expect(steadyExposure(0.001, 0.001, S)).toBeLessThanOrEqual(S.maxExposure + 1e-9);
    // 15 % of the frame lit facades (≈10 radiance), rest dark
    const avg = Math.pow(2, 0.15 * Math.log2(10) + 0.85 * Math.log2(0.002));
    const mean = 0.15 * 10 + 0.85 * 0.002;
    const e = steadyExposure(avg, mean, S);
    expect(e).toBeLessThan(1.0);
    expect(10 * e).toBeLessThan(8); // < 1.5 stops above AgX white: colour survives
  });
  it('a full-screen fireball is exposed into range and adapted within ~0.15 s', () => {
    const e = steadyExposure(1500, 1500, S);
    expect(1500 * e).toBeLessThan(3);
    // from a daylight adaptation (≈0.45) to the flash: ≈ 11.7 stops
    const d = Math.log2(1500 / 0.45);
    const k = 1 - Math.exp(-0.15 * adaptRate(d, S.adaptSpeedUp, S.adaptSpeedDown));
    expect(k).toBeGreaterThan(0.95);
  });
  it('a small bright source (sun disc) does not trigger the highlight cap', () => {
    const avg = 0.45, mean = 0.45 + 25000 * 4e-5;
    expect(steadyExposure(avg, mean, S)).toBeCloseTo(steadyExposure(avg, avg, S), 6);
  });
  it('eye adaptation runs on real time, not on the (pausable) sim dt', () => {
    const src = POST_SRC;
    expect(src).not.toMatch(/u_adapt'[^\n]*frame\.dt/);
    expect(src).toMatch(/performance\.now\(\)/);
  });
  it('PBO readback never re-writes an unread buffer and is off by default', () => {
    const src = POST_SRC;
    expect(S.readbackExposure).toBe(false);
    expect(src).toMatch(/STREAM_READ/);
    expect(src).toMatch(/find\(\(p\) => !p\.fence\)/);
  });
});

describe('aerial perspective (WMO visibility)', () => {
  it('contrast falls to ≈5 % at the visibility distance (green, horizontal, low level)', () => {
    for (const V of [20_000, 50_000]) {
      const m = mediumFromVisibility(V);
      const t = aerialSingleScatter(500, V / 1000, 0.8, 0, m).transmittance[1];
      expect(t).toBeGreaterThan(0.035);
      expect(t).toBeLessThan(0.075);
    }
  });
  it('near haze (10 km, 80 km visibility) keeps ≥ 65 % of the scene', () => {
    const m = mediumFromVisibility(80_000);
    expect(aerialSingleScatter(450, 10, 0.8, 0, m).transmittance[1]).toBeGreaterThan(0.65);
  });
  it('haze towards the sun side is near-neutral (Mie), away from the sun bluer (Rayleigh)', () => {
    const m = mediumFromVisibility(50_000);
    const toward = aerialSingleScatter(450, 10, 0.8, 0.8, m).inscatter;
    const side = aerialSingleScatter(450, 10, 0.8, 0, m).inscatter;
    expect(toward[2] / toward[0]).toBeLessThan(1.5);
    expect(side[2] / side[0]).toBeGreaterThan(toward[2] / toward[0]);
  });
});
