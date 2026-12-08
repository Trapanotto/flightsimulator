import { describe, expect, it } from 'vitest';
import { cascadeTexelSize, createCascadeState, fitCascade } from '../cascades';
import { AtmosphericLighting, bounceLitFraction } from '../lighting';
import {
  aoMultiBounce, cloudLayerSegment, oppositeSlopeNormal, projectUpperHemisphere, shIrradiance, ssaoRadius,
} from '../sh';
import { ATMOSPHERE_CHUNK, CLOUD_VOLSHADOW_CHUNK, CLOUDSHADOW_CHUNK, LIGHTING_UTIL_CHUNK, SHADOWS_CHUNK } from '../chunks';
import { BLUR_FS, LIGHTING_FS, SKYSH_FS, SSAO_FS } from '../shaders';

const deg = Math.PI / 180;

describe('directional sky irradiance (SH)', () => {
  it('reproduces a uniform sky dome exactly: E(up)=πL, E(horizontal)=πL/2, E(down)=0', () => {
    const c = projectUpperHemisphere(() => 1);
    expect(shIrradiance(c, 0, 1, 0)).toBeCloseTo(Math.PI, 2);
    expect(shIrradiance(c, 1, 0, 0)).toBeCloseTo(Math.PI / 2, 2);
    expect(shIrradiance(c, 0, -1, 0)).toBeLessThan(0.02);
  });
  it('matches the analytic tilted-plane irradiance of a uniform dome within 4 %', () => {
    const c = projectUpperHemisphere(() => 1);
    for (const tilt of [20, 45, 70, 110, 135]) {
      const ny = Math.cos(tilt * deg), nx = Math.sin(tilt * deg);
      const exact = Math.PI * (1 + ny) / 2;
      expect(Math.abs(shIrradiance(c, nx, ny, 0) - exact)).toBeLessThan(0.04 * Math.PI);
    }
  });
  it('faces towards the bright (sun-side) sky receive more light than faces away from it', () => {
    // brighter towards +x near the horizon (low sun / alpenglow sky)
    const c = projectUpperHemisphere((x, y) => 0.2 + 1.5 * Math.max(0, x) * (1 - y));
    const toward = shIrradiance(c, 1, 0, 0), away = shIrradiance(c, -1, 0, 0);
    expect(toward).toBeGreaterThan(away * 2);
    expect(away).toBeGreaterThan(0);
  });
  it('is never negative for any normal (ringing clamped)', () => {
    const c = projectUpperHemisphere((x, y) => (x > 0.9 && y < 0.2 ? 30 : 0.05));
    for (let i = 0; i < 64; i++) {
      const th = Math.acos(1 - 2 * ((i + 0.5) / 64)), ph = i * 2.39996;
      expect(shIrradiance(c, Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph))).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('terrain bounce', () => {
  it('opposite-slope normal: up for downward faces, tilted back towards a vertical face', () => {
    const o = [0, 0, 0];
    oppositeSlopeNormal(o, 0, -1, 0);
    expect(o[1]).toBeCloseTo(1, 6);
    oppositeSlopeNormal(o, 1, 0, 0);
    expect(o[0]).toBeLessThan(-0.5);
    expect(o[1]).toBeGreaterThan(0.6);
    // a shaded east face opposite a west-facing slope lit by a low western sun gets strong bounce
    const L = [-Math.cos(15 * deg), Math.sin(15 * deg), 0];
    expect(o[0] * L[0] + o[1] * L[1]).toBeGreaterThan(0.6);
  });
  it('lit fraction stays within 0.5..0.85 and rises with the sun', () => {
    expect(bounceLitFraction(-0.2)).toBeCloseTo(0.5, 6);
    expect(bounceLitFraction(0.2)).toBeGreaterThan(0.5);
    expect(bounceLitFraction(1)).toBeCloseTo(0.85, 6);
  });
});

describe('ambient occlusion', () => {
  it('multi-bounce AO keeps bright snow brighter than dark rock, never below the raw AO', () => {
    for (const ao of [0.2, 0.5, 0.8, 1]) {
      expect(aoMultiBounce(ao, 0.1)).toBeGreaterThanOrEqual(ao - 1e-9);
      expect(aoMultiBounce(ao, 0.9)).toBeGreaterThanOrEqual(aoMultiBounce(ao, 0.1) - 1e-9);
      expect(aoMultiBounce(ao, 0.9)).toBeLessThanOrEqual(1.001);
    }
  });
  it('SSAO radius: contact scale near, constant screen size far, continuous', () => {
    expect(ssaoRadius(2)).toBeCloseTo(0.12, 6);
    expect(ssaoRadius(40)).toBeCloseTo(2, 6);
    expect(ssaoRadius(5000)).toBeCloseTo(100, 6);
    let prev = 0;
    for (let d = 0.5; d < 20000; d *= 1.1) {
      const r = ssaoRadius(d);
      expect(r).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = r;
    }
  });
});

describe('volumetric cloud shadow segment', () => {
  it('spans base..top along the light, capped and empty above the layer', () => {
    const s = cloudLayerSegment(500, 0.5, 1500, 3000)!;
    expect(s[0]).toBeCloseTo(2000, 6);
    expect(s[1]).toBeCloseTo(5000, 6);
    expect(cloudLayerSegment(3500, 0.5, 1500, 3000)).toBeNull();
    const inside = cloudLayerSegment(2000, 1, 1500, 3000)!;
    expect(inside[0]).toBe(0);
    expect(inside[1]).toBeCloseTo(1000, 6);
    const low = cloudLayerSegment(500, 0.001, 1500, 3000)!;
    expect(low[1] - low[0]).toBeLessThanOrEqual(24000);
  });
});

describe('contact shadows / near cascade', () => {
  it('default cascade 0 resolves < 10 cm per shadow texel at 2048²', () => {
    const lit = new AtmosphericLighting();
    const far0 = lit.opts.cascadeSplits[0];
    const s = createCascadeState(lit.opts.shadowMapSize);
    fitCascade(s, {
      camPos: [0, 500, 0], forward: [0, 0, -1], tanHalfX: Math.tan(30 * deg) * 16 / 9, tanHalfY: Math.tan(30 * deg),
      near: 0, far: far0, lightDir: [0.3, 0.6, -0.74],
    });
    expect(cascadeTexelSize(s)).toBeLessThan(0.1);
    const sp = lit.opts.cascadeSplits;
    for (let i = 1; i < 4; i++) expect(sp[i]).toBeGreaterThan(sp[i - 1]);
    expect(sp[3]).toBeGreaterThanOrEqual(80000);
  });
});

describe('GLSL hygiene', () => {
  // GLSL ES 3.00 reserved words that are easy to use by accident as identifiers
  const RESERVED = ['patch', 'sample', 'filter', 'input', 'output', 'active', 'common', 'partition', 'resource',
    'buffer', 'noperspective', 'superp', 'half', 'fixed', 'long', 'short', 'double', 'unsigned', 'cast', 'namespace',
    'using', 'union', 'enum', 'typedef', 'template', 'this', 'goto', 'inline', 'noinline', 'volatile', 'public',
    'static', 'extern', 'external', 'interface', 'sizeof', 'class', 'asm', 'subroutine', 'image1D', 'image2D'];
  const strip = (src: string) => src.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const sources: Record<string, string> = {
    ATMOSPHERE_CHUNK, SHADOWS_CHUNK, CLOUDSHADOW_CHUNK, CLOUD_VOLSHADOW_CHUNK, LIGHTING_UTIL_CHUNK,
    LIGHTING_FS, SKYSH_FS, SSAO_FS, BLUR_FS,
  };
  for (const [name, src] of Object.entries(sources)) {
    it(`${name} uses no reserved identifiers and no GLSL 1.0 builtins`, () => {
      const code = strip(src);
      for (const w of RESERVED) expect(new RegExp(`\\b${w}\\b`).test(code), `${name}: ${w}`).toBe(false);
      expect(/\btexture2D\b|\bgl_FragColor\b/.test(code)).toBe(false);
      // balanced braces / parentheses
      expect((code.match(/\{/g) ?? []).length).toBe((code.match(/\}/g) ?? []).length);
      expect((code.match(/\(/g) ?? []).length).toBe((code.match(/\)/g) ?? []).length);
    });
  }
  it('every uniform the lighting pass gets from the CPU is declared exactly once', () => {
    const all = strip([ATMOSPHERE_CHUNK, SHADOWS_CHUNK, CLOUDSHADOW_CHUNK, CLOUD_VOLSHADOW_CHUNK, LIGHTING_FS].join('\n'));
    for (const u of ['u_skySH', 'u_bounce', 'u_contact', 'u_cloudShape', 'u_cloudVol', 'u_cloudVol2']) {
      const n = (all.match(new RegExp(`uniform\\s+(?:highp\\s+)?\\w+\\s+${u}\\s*;`, 'g')) ?? []).length;
      expect(n, u).toBe(1);
    }
  });
  it('the cloud shadow uses the cloud stage weather field (no private coverage noise)', () => {
    expect(CLOUDSHADOW_CHUNK).toContain('#include <cloudcoverage>');
    expect(strip(CLOUDSHADOW_CHUNK)).not.toMatch(/float\s+cloudCoverageAt\s*\(/);
    expect(CLOUD_VOLSHADOW_CHUNK).toContain('cloudWeatherAt');
  });
});
