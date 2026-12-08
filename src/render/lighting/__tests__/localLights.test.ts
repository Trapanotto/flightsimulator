import { describe, expect, it } from 'vitest';
import { NIGHT_FLOOR } from '../atmosphereModel';
import {
  CANDELA_TO_INTENSITY, createLocalLight, createPackedLights, localLightIrradiance, MAX_LOCAL_LIGHTS, packLocalLights,
  type LocalLight,
} from '../localLights';
import { LIGHTING_FS, SKYVIEW_FS } from '../shaders';

const lum = (c: ArrayLike<number>) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const floor = lum(NIGHT_FLOOR);
const cam = [1000, 500, 2000];

/** C172 on the ground at the origin, nose towards −z (north). */
function c172() {
  const land = createLocalLight('spot', { position: [0, 1.0, -1], direction: [0, -0.06, -1], color: [1, 0.95, 0.86], intensity: 100_000, innerAngle: 0.08, outerAngle: 0.2, range: 600 });
  const navL = createLocalLight('point', { position: [-5.5, 1.9, 0], color: [1, 0.05, 0.03], intensity: 40, range: 25 });
  return { land, navL };
}

describe('local lights (aircraft landing / nav lights)', () => {
  it('a landing light lights the ground ahead far above the moonless floor, nothing beside or behind', () => {
    const { land } = c172();
    const pk = packLocalLights(createPackedLights(), [0, 0, 0], [land]);
    expect(pk.count).toBe(1);
    const up = [0, 1, 0];
    // beam axis (0.06 rad down from 1 m) hits the ground ~17.7 m ahead: grazing, yet > 5 stops over the floor
    const ahead = localLightIrradiance(pk, 0, [0, 0, -1 - 1 / 0.06], up);
    expect(lum(ahead) / floor).toBeGreaterThan(32);
    expect(lum(localLightIrradiance(pk, 0, [0, 0, -25], up)) / floor).toBeGreaterThan(10);
    const far = localLightIrradiance(pk, 0, [0, 0, -15.5], up);
    expect(lum(far)).toBeGreaterThan(0);
    expect(lum(localLightIrradiance(pk, 0, [12, 0, -10], up))).toBe(0); // outside the cone
    expect(lum(localLightIrradiance(pk, 0, [0, 0, 10], up))).toBe(0);   // behind
    // physically ~ 1/d² along the beam axis
    const a = localLightIrradiance(pk, 0, [0, 0.5, -100], [0, 0, 1]), b = localLightIrradiance(pk, 0, [0, 0.5, -200], [0, 0, 1]);
    expect(lum(a) / lum(b)).toBeGreaterThan(3.5);
    expect(lum(a) / lum(b)).toBeLessThan(4.6);
  });
  it('a nav light gives a small coloured reflex on the ground below the wing tip', () => {
    const { navL } = c172();
    const pk = packLocalLights(createPackedLights(), [0, 0, 0], [navL]);
    const below = localLightIrradiance(pk, 0, [-5.5, 0, 0], [0, 1, 0]);
    expect(lum(below) / floor).toBeGreaterThan(2);
    expect(lum(below) / floor).toBeLessThan(200);
    expect(below[0]).toBeGreaterThan(below[1] * 5);
    expect(lum(localLightIrradiance(pk, 0, [-5.5, 0, 30], [0, 1, 0]))).toBe(0); // beyond the range
  });
  it('fades to exactly zero at the range (no hard edge) and is continuous', () => {
    const l = createLocalLight('point', { position: [0, 0, 0], intensity: 1000, range: 10 });
    const pk = packLocalLights(createPackedLights(), [0, 0, 0], [l]);
    const at = (d: number) => lum(localLightIrradiance(pk, 0, [d, 0, 0], [-1, 0, 0]));
    expect(at(9.999)).toBeLessThan(at(9) * 0.01);
    expect(at(10.01)).toBe(0);
  });
  it('packs rel to the camera, nearest first when over budget, skips disabled / dark lights', () => {
    const lights: LocalLight[] = [];
    for (let i = 0; i < 40; i++) lights.push(createLocalLight('point', { position: [cam[0] + i * 50, cam[1], cam[2]], intensity: 10, range: 20 }));
    lights[0].enabled = false;
    lights[1].intensity = 0;
    const pk = packLocalLights(createPackedLights(), cam, lights);
    expect(pk.count).toBe(MAX_LOCAL_LIGHTS);
    const xs = Array.from({ length: pk.count }, (_, i) => pk.pos[i * 4]).sort((a, b) => a - b);
    expect(xs[0]).toBe(100);
    expect(xs[MAX_LOCAL_LIGHTS - 1]).toBe(100 + (MAX_LOCAL_LIGHTS - 1) * 50);
    expect(pk.col[1] / 10).toBeCloseTo(CANDELA_TO_INTENSITY, 9);
    expect(pk.col[3]).toBe(2); // point marker
  });
  it('spot packing: cos(inner) > cos(outer), unit axis', () => {
    const { land } = c172();
    const pk = packLocalLights(createPackedLights(), [0, 0, 0], [land]);
    expect(pk.col[3]).toBeGreaterThan(pk.dir[3]);
    expect(Math.hypot(pk.dir[0], pk.dir[1], pk.dir[2])).toBeCloseTo(1, 6);
  });
});

describe('night GLSL (lighting)', () => {
  const strip = (s: string) => s.replace(/\/\/[^\n]*/g, '');
  it('local lights and skyglow are wired into the shaders, no reserved words', () => {
    expect(LIGHTING_FS).toMatch(/uniform vec4 u_llPos\[16\]/);
    expect(LIGHTING_FS).toMatch(/localLights\(relFlat,/);
    expect(SKYVIEW_FS).toMatch(/skyglow\(dir\)/);
    expect(SKYVIEW_FS).toMatch(/airglowShape\(dir\.y\)/);
    for (const src of [LIGHTING_FS, SKYVIEW_FS]) {
      const code = strip(src);
      for (const w of ['patch', 'sample', 'filter', 'input', 'output', 'active', 'common', 'smooth', 'flat']) {
        expect(new RegExp(`\\b${w}\\b`).test(code), w).toBe(false);
      }
      expect(code).not.toMatch(/\$\{/);
      expect(code).not.toMatch(/undefined|NaN/);
      expect((code.match(/\{/g) ?? []).length).toBe((code.match(/\}/g) ?? []).length);
      expect((code.match(/\(/g) ?? []).length).toBe((code.match(/\)/g) ?? []).length);
    }
  });
});
