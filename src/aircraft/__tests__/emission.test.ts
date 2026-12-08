// Photometric calibration for the auto-exposed renderer: 8-bit emission encoding, interior materials without
// "fill" emission, lamp sprite / beam levels, F/A-18 HUD combiner size and the A320 cabin window cut-out.
import { describe, expect, it } from 'vitest';
import { VERTEX_FLOATS } from '../lib/meshBuilder';
import { buildA320 } from '../models/a320';
import { WINDOWS, WIN, Z_EXITS } from '../models/a320Cabin';
import { buildPC21 } from '../models/pc21';
import { MAX_DECALS, MAX_STAINS } from '../lib/livery';
import { dayNight, encodeEmission, EMIS_STEP, emissiveForNits, NIT, PHOTOMETRY } from '../render/emission';
import { LOCAL_LIGHT_SPECS, lightPulse, spriteBeamFactor, spriteCandela } from '../render/exteriorLights';
import { FA18_EYE, FA18_HUD } from '../cockpit/cockpits/fa18';
import type { LightDef } from '../lib';

const EMIS_OFFSET = 3 + 3 + 2 + 3 + 2; // pos, nrm, uv, col, (roughness, metallic) → emissive

describe('8-bit emission encoding', () => {
  it('reproduces dim night radiances to a few % (albedo carry) where a single step would be ~100× too bright', () => {
    const amb = [2e-4, 2e-4, 2.4e-4];
    for (const a of [0.05, 0.2, 0.5, 0.9]) {
      for (const L of [2e-3, 0.02, 0.4]) {
        const Le = [L, L * 0.8, L * 0.5];
        const r = encodeEmission([a, a, a], Le, amb);
        expect(r.emissive).toBeGreaterThan(0);
        for (let i = 0; i < 3; i++) {
          const want = a * amb[i] + Le[i];
          expect(Math.abs(r.radiance[i] - want) / want, `a=${a} L=${L} ch${i}`).toBeLessThan(0.06);
        }
      }
    }
    // at the very bottom (≈ 0.5 cd/m² on a dark surface) the 8-bit albedo quantisation is coarser; the screen-fixed
    // dither of the shader averages it out, the undithered CPU mirror stays within ~10 %
    const r = encodeEmission([0.05, 0.05, 0.05], [5e-4, 5e-4, 5e-4], amb);
    expect(Math.abs(r.radiance[0] - (0.05 * amb[0] + 5e-4)) / (0.05 * amb[0] + 5e-4)).toBeLessThan(0.12);
    // a single emissive step on a white surface is far above any night interior level
    expect(EMIS_STEP).toBeGreaterThan(100 * 2e-3);
  });
  it('bright emission still uses whole steps (no albedo blow-up) and zero emission is a no-op', () => {
    const r = encodeEmission([0.8, 0.8, 0.8], [20, 20, 20], [1, 1, 1]);
    expect(r.radiance[0]).toBeCloseTo(0.8 + 20, 0);
    const z = encodeEmission([0.3, 0.4, 0.5], [0, 0, 0], [1, 1, 1]);
    expect(z.emissive).toBe(0);
    expect(z.albedo).toEqual([0.3, 0.4, 0.5]);
  });
  it('day/night levels interpolate geometrically and night levels are a few cd/m²', () => {
    expect(dayNight(1, 0.01, 0.5)).toBeCloseTo(0.1, 6);
    expect(PHOTOMETRY.displayNight / NIT).toBeLessThan(5);
    expect(PHOTOMETRY.cabinNight).toBeLessThan(PHOTOMETRY.cabinDay);
    expect(emissiveForNits(100, 0.5) * 0.5 * 64).toBeCloseTo(100 * NIT, 9);
  });
});

describe('A320 interior: no fill emission', () => {
  it('cabin / flight-deck vertices are either unlit, a dimmable cabin fitting (<0) or a sign lamp (≥2)', () => {
    const m = buildA320();
    const c = m.cabin!;
    const v = m.lods[0].mesh.vertices;
    let bad = 0, inside = 0;
    for (let i = 0; i < v.length; i += VERTEX_FLOATS) {
      const x = v[i], y = v[i + 1], z = v[i + 2];
      if (z < c.zMin - 3 || z > c.zMax || y < c.floorY + 0.02 || Math.hypot(x, y - c.centreY) > c.radius - 0.08) continue;
      // exterior painted structure reaching into the test volume (dorsal fin fillet with its logo-light wash)
      if (v[i + EMIS_OFFSET + 1] > 0.5) continue;
      inside++;
      const e = v[i + EMIS_OFFSET];
      if (e > 0 && e < 2) bad++;
    }
    expect(inside).toBeGreaterThan(1000);
    expect(bad).toBe(0);
  });
  it('cabin window cut-out table matches the window stations', () => {
    const w = buildA320().cabin!.windows!;
    expect(w.first).toBeCloseTo(WINDOWS[0], 6);
    expect(w.halfW).toBeCloseTo(WIN.w / 2, 6);
    // every real window lies on the grid, every grid slot without a window is an exit skip
    for (const z of WINDOWS) expect(Math.abs((z - w.first) / w.pitch - Math.round((z - w.first) / w.pitch))).toBeLessThan(0.02);
    for (let k = 0; k < w.count; k++) {
      const z = w.first + k * w.pitch;
      const hasWin = WINDOWS.some((q) => Math.abs(q - z) < 0.02);
      if (!hasWin) expect(Z_EXITS.some((e) => Math.abs(e - z) < w.skipR)).toBe(true);
    }
  });
});

describe('exterior light sprites and beam', () => {
  const L = (type: LightDef['type'], intensity = 100): LightDef => ({ name: type, type, position: [0, 0, 0], part: 0, color: [1, 1, 1], intensity, size: 0.1, pattern: 'steady' });
  it('uses the photometric candela table', () => {
    expect(spriteCandela(L('nav'), false).cd).toBe(40);
    expect(spriteCandela(L('strobe'), false).cd).toBe(2000);
    expect(spriteCandela(L('beacon'), false).cd).toBe(150);
    expect(spriteCandela(L('landing'), false).cd).toBeGreaterThanOrEqual(1e5);
    expect(spriteCandela(L('landing'), true).cd).toBeGreaterThan(spriteCandela(L('landing'), false).cd);
  });
  it('landing / taxi sprites fall off outside the beam (glare only when looking into the lamp)', () => {
    expect(spriteBeamFactor('landing', 1)).toBeCloseTo(1, 2);
    expect(spriteBeamFactor('landing', Math.cos(80 * Math.PI / 180))).toBeLessThan(0.02);
    expect(spriteBeamFactor('taxi', -1)).toBeLessThan(0.02);
    // from the side / behind (chase view) the housing hides the lamp completely: no glow ball beside the cowling
    expect(spriteBeamFactor('landing', 0)).toBe(0);
    expect(spriteBeamFactor('landing', -0.9)).toBe(0);
  });
  it('point lamps only tint the own airframe faintly and reach a few metres (night exposure ≈ 1000)', () => {
    const exposure = 1000;
    for (const key of ['beacon', 'strobe', 'navRed'] as const) {
      const sp = LOCAL_LIGHT_SPECS[key];
      expect(sp.range).toBeLessThanOrEqual(6);
      // white paint 1.3 m below the lamp (fuselage spine under a fin-top beacon): exposed value of the reflex
      const E = (sp.intensity * NIT) / (1.3 * 1.3);
      expect(E * 0.8 / Math.PI * exposure, key).toBeLessThan(key === 'strobe' ? 3 : 1);
      // the full lamp intensity stays on the visible sprite
      expect(sp.lampCd).toBeGreaterThan(sp.intensity * 10);
    }
  });
  it('beacon flashes briefly (dark most of the period)', () => {
    let lit = 0;
    for (let t = 0; t < 1; t += 0.001) if (lightPulse({ pattern: 'beacon', period: 1, phase: 0 }, t) > 0.1) lit++;
    expect(lit / 1000).toBeLessThan(0.2);
    expect(lit).toBeGreaterThan(30);
  });
  it('beam airlight is a few % of the exposure white, not an opaque cone (night, 20 km visibility)', () => {
    // single scattering along a 2.5 m chord through the cone, 4 m from the lamp (CPU mirror of BEAM_FS)
    const I = 1e5 * NIT, vis = 20000, sigma = 3 / vis + 0.0015, g = 0.6;
    const hg = (cos: number) => (1 - g * g) / (4 * Math.PI * Math.pow(1 + g * g - 2 * g * cos, 1.5));
    const zm = 4, path = 2 * zm * Math.tan(9 * Math.PI / 180);
    const Lside = (I * sigma * hg(0) * path * 0.5) / (zm * zm);
    // night exposure ≈ 1000: exposed value ≪ 1 seen from the side
    expect(Lside * 1000).toBeLessThan(0.3);
    expect(Lside * 1000).toBeGreaterThan(0.005);
  });
});

describe('F/A-18 HUD combiner', () => {
  it('is ≈ 15 × 15 cm and spans ≈ 20° from the design eye', () => {
    const [, by, bz] = FA18_HUD.bottom, [, ty, tz] = FA18_HUD.top;
    expect(Math.hypot(ty - by, tz - bz)).toBeCloseTo(0.15, 2);
    expect(2 * FA18_HUD.halfWidth).toBeCloseTo(0.15, 2);
    const c = [0, (by + ty) / 2, (bz + tz) / 2];
    const d = Math.hypot(c[1] - FA18_EYE[1], c[2] - FA18_EYE[2]);
    const fov = 2 * Math.atan(FA18_HUD.halfWidth / d) * 180 / Math.PI;
    expect(fov).toBeGreaterThan(17);
    expect(fov).toBeLessThan(25);
    // the combiner sits below the eye line (on the glare shield), not in front of the face
    expect(ty).toBeLessThan(FA18_EYE[1]);
    expect((by + ty) / 2).toBeLessThan(FA18_EYE[1] - 0.05);
  });
});

describe('PC-21 livery', () => {
  it('carries stencils and stains within the shader budget', () => {
    const l = buildPC21().livery;
    expect(l.decals.length).toBeGreaterThanOrEqual(16);
    expect(l.decals.length).toBeLessThanOrEqual(MAX_DECALS);
    expect(l.stains.length).toBeLessThanOrEqual(MAX_STAINS);
    for (const k of ['rescue', 'danger', 'nostep', 'fuel']) expect(l.atlas.some((a) => a.key === k)).toBe(true);
  });
});
