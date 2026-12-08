import { describe, expect, it } from 'vitest';
import { computeAmbient, computeSunColor, mediumFromVisibility, moonIlluminance, NIGHT_FLOOR, skyIrradianceUnit, type AmbientResult } from '../atmosphereModel';
import { cascadeViewProj, createCascadeState, fitCascade, sliceBoundingSphere } from '../cascades';

const deg = Math.PI / 180;
const med = mediumFromVisibility(80_000);

describe('sun colour', () => {
  it('is ≈10 at clear summer noon and slightly warm', () => {
    const c = computeSunColor([0, 0, 0], 500, Math.sin(66 * deg), med);
    expect(c[0]).toBeGreaterThan(8.5);
    expect(c[0]).toBeLessThan(11);
    expect(c[0]).toBeGreaterThanOrEqual(c[1]);
    expect(c[1]).toBeGreaterThanOrEqual(c[2]);
    expect(c[2]).toBeGreaterThan(6);
  });
  it('is warm and dim at sunset, zero below the horizon', () => {
    const s = computeSunColor([0, 0, 0], 500, Math.sin(1.5 * deg), med);
    expect(s[0]).toBeLessThan(6);
    expect(s[0]).toBeGreaterThan(0.05);
    expect(s[0] / Math.max(s[2], 1e-6)).toBeGreaterThan(3);
    const n = computeSunColor([0, 0, 0], 500, Math.sin(-2 * deg), med);
    expect(n[0] + n[1] + n[2]).toBeLessThan(1e-6);
  });
  it('fades smoothly through the horizon', () => {
    let prev = Infinity;
    for (let e = 2; e >= -1; e -= 0.05) {
      const c = computeSunColor([0, 0, 0], 500, Math.sin(e * deg), med);
      expect(c[0]).toBeLessThanOrEqual(prev + 1e-9);
      prev = c[0];
    }
  });
  it('is brighter at altitude and in clearer air', () => {
    const low = computeSunColor([0, 0, 0], 400, Math.sin(20 * deg), med);
    const high = computeSunColor([0, 0, 0], 10000, Math.sin(20 * deg), med);
    expect(high[2]).toBeGreaterThan(low[2]);
    const hazy = computeSunColor([0, 0, 0], 400, Math.sin(20 * deg), mediumFromVisibility(5000));
    expect(hazy[1]).toBeLessThan(low[1]);
  });
});

describe('sky irradiance', () => {
  it('is bluish and a fraction of the direct light at noon', () => {
    const e = skyIrradianceUnit([0, 0, 0], 500, Math.sin(60 * deg), med);
    expect(e[2]).toBeGreaterThan(e[0]);
    expect(e[1] * 11).toBeGreaterThan(0.4);
    expect(e[1] * 11).toBeLessThan(4);
  });
  it('fades through twilight and stays non-negative', () => {
    const t0 = skyIrradianceUnit([0, 0, 0], 500, Math.sin(0 * deg), med)[1];
    const t6 = skyIrradianceUnit([0, 0, 0], 500, Math.sin(-6 * deg), med)[1];
    const t12 = skyIrradianceUnit([0, 0, 0], 500, Math.sin(-12 * deg), med)[1];
    expect(t0).toBeGreaterThan(t6);
    expect(t6).toBeGreaterThan(t12);
    expect(t12).toBeGreaterThanOrEqual(0);
  });
  it('ambient has a night floor and moonlight', () => {
    const out: AmbientResult = { skyClear: [0, 0, 0], skyOvercast: [0, 0, 0], overcast: 0 };
    const sun = computeSunColor([0, 0, 0], 500, -0.5, med);
    computeAmbient(out, 500, -0.5, 0.6, moonIlluminance([0, 0, 0], 1), sun, 0.9, 0, med);
    // night radiometry (boosted for readability): above the moonless floor, below dusk
    expect(out.skyClear[2]).toBeGreaterThan(NIGHT_FLOOR[2]);
    expect(out.skyClear[2]).toBeLessThan(0.02);
    const dark: AmbientResult = { skyClear: [0, 0, 0], skyOvercast: [0, 0, 0], overcast: 0 };
    computeAmbient(dark, 500, -0.5, 0.6, moonIlluminance([0, 0, 0], 0), sun, 0.9, 0, med);
    expect(out.skyClear[2]).toBeGreaterThan(dark.skyClear[2] * 1.2); // full moon brightens the sky
    expect(out.overcast).toBeGreaterThan(0.8);
  });
});

describe('cascades', () => {
  const base = {
    forward: [0, 0, -1], tanHalfX: Math.tan(30 * deg) * 1.6, tanHalfY: Math.tan(30 * deg),
    near: 1200, far: 12000, lightDir: [0.3, 0.5, -0.81],
  };
  const project = (m: Float32Array, p: number[]) => [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
  ];

  it('bounding sphere contains the slice corners', () => {
    const [d, r] = sliceBoundingSphere(100, 1000, 0.9, 0.6);
    for (const z of [100, 1000]) {
      const dist = Math.hypot(z * 0.9, z * 0.6, z - d);
      expect(dist).toBeLessThanOrEqual(r + 1e-6);
    }
  });

  it('maps the cascade sphere into the clip box, light-ward casters to smaller depth', () => {
    const s = createCascadeState(2048);
    const cam = [12345.6, 2000, -54321.9];
    fitCascade(s, { ...base, camPos: cam });
    const m = new Float32Array(16);
    cascadeViewProj(m, s, cam);
    const c = [s.center[0] - cam[0], s.center[1] - cam[1], s.center[2] - cam[2]];
    const pc = project(m, c);
    expect(Math.abs(pc[0])).toBeLessThan(1e-3);
    expect(Math.abs(pc[1])).toBeLessThan(1e-3);
    expect(pc[2]).toBeGreaterThan(-1);
    expect(pc[2]).toBeLessThan(1);
    // a point 3000 m towards the light is closer (smaller depth) but still inside
    const L = s.light;
    const up = project(m, [c[0] + L[0] * 3000, c[1] + L[1] * 3000, c[2] + L[2] * 3000]);
    expect(up[2]).toBeLessThan(pc[2]);
    expect(up[2]).toBeGreaterThan(-1);
    // sphere edge stays within [-1,1]
    const e = project(m, [c[0] + s.right[0] * s.radius * 0.99, c[1] + s.right[1] * s.radius * 0.99, c[2] + s.right[2] * s.radius * 0.99]);
    expect(Math.abs(e[0])).toBeLessThanOrEqual(1);
  });

  it('is texel-stable when the camera translates', () => {
    const s = createCascadeState(2048);
    const m = new Float32Array(16);
    const world = [20000, 1500, -60000];
    const frac = (cam: number[]) => {
      fitCascade(s, { ...base, camPos: cam });
      cascadeViewProj(m, s, cam);
      const p = project(m, [world[0] - cam[0], world[1] - cam[1], world[2] - cam[2]]);
      const tx = ((p[0] + 1) / 2) * 2048, ty = ((p[1] + 1) / 2) * 2048;
      return [tx - Math.round(tx), ty - Math.round(ty)];
    };
    const a = frac([20100, 2000, -54000]);
    const b = frac([20137.3, 2003.1, -54211.7]);
    expect(Math.abs(a[0] - b[0])).toBeLessThan(0.02);
    expect(Math.abs(a[1] - b[1])).toBeLessThan(0.02);
  });

  it('extends far towards a low light for mountain shadows', () => {
    const s = createCascadeState(2048);
    fitCascade(s, { ...base, camPos: [0, 1000, 0], lightDir: [0, Math.sin(3 * deg), -Math.cos(3 * deg)] });
    expect(s.extTowardsLight).toBeGreaterThan(80_000);
    expect(s.extTowardsLight).toBeLessThanOrEqual(250_000);
  });
});
