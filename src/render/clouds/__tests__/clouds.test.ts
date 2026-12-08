import { describe, expect, it } from 'vitest';
import { blueNoiseR8, blueNoiseRanks } from '../bluenoise';
import { AdaptiveQuality, CIRRUS_CELL, cirrusParams, CloudLightModel, cloudColorScale, marchQuality, sceneJumped } from '../cloudlight';
import { cloudHeightProfile, CLOUD_COVERAGE_GLSL } from '../coverage';
import { CLOUD_COMMON_GLSL, COMPOSITE_FS, MARCH_FS, NOISEGEN_FS, RAYS_FS, RECON_FS, WEATHER_FS } from '../shaders';
import type { Environment } from '../../../engine/types';
import type { Vec3 } from '../../../core/math';

const deg = Math.PI / 180;
const v3 = (x: number, y: number, z: number) => new Float64Array([x, y, z]) as unknown as Vec3;

function env(sunElevDeg: number, over: Partial<Environment> = {}): Environment {
  const e = Math.sin(sunElevDeg * deg), c = Math.cos(sunElevDeg * deg);
  return {
    sunDir: v3(c, e, 0), moonDir: v3(-c, -e, 0), moonPhase: 0.6,
    sunColor: v3(10, 10, 10), moonColor: v3(0.01, 0.012, 0.016),
    ambientSky: v3(1.2, 1.6, 2.4), ambientGround: v3(0.4, 0.38, 0.3),
    cloudCoverage: 0.75, cloudBase: 1500, cloudTop: 3200, cloudDensity: 1, cirrus: 0.3,
    visibility: 50000, precipitation: 0, turbulence: 0, wind: v3(5, 0, 2), gustiness: 0,
    snowLine: 2500, snowAmount: 0, wetness: 0, exposure: 1,
    ...over,
  } as Environment;
}

// ------------------------------------------------------------------ blue noise
describe('blue noise', () => {
  const size = 64, n = size * size;
  const ranks = blueNoiseRanks(size, 7);

  it('is a permutation of 0..n-1', () => {
    const seen = new Uint8Array(n);
    for (const r of ranks) { expect(r).toBeLessThan(n); seen[r]++; }
    expect(seen.every((v) => v === 1)).toBe(true);
  });

  it('is deterministic per seed and differs between seeds', () => {
    expect(blueNoiseRanks(size, 7)).toEqual(ranks);
    expect(blueNoiseRanks(size, 8)).not.toEqual(ranks);
  });

  it('has almost no low-frequency energy (4x4 box means far tighter than white noise)', () => {
    const v = Array.from(ranks, (r) => (r + 0.5) / n);
    let s = 0, s2 = 0, cnt = 0;
    for (let by = 0; by < size; by += 4) for (let bx = 0; bx < size; bx += 4) {
      let m = 0;
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) m += v[(by + y) * size + bx + x];
      m /= 16; s += m; s2 += m * m; cnt++;
    }
    const varBox = s2 / cnt - (s / cnt) ** 2;
    const white = 1 / 12 / 16; // variance of a 16-sample mean of U(0,1)
    expect(varBox).toBeLessThan(white * 0.25);
  });

  it('spreads every threshold level evenly (no two of the lowest 1/16 ranks are neighbours)', () => {
    const k = n / 16;
    for (let i = 0; i < n; i++) {
      if (ranks[i] >= k) continue;
      const x = i % size, y = (i / size) | 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const j = ((y + dy + size) % size) * size + ((x + dx + size) % size);
        expect(ranks[j]).toBeGreaterThanOrEqual(k);
      }
    }
  });

  it('R8 data is a uniform histogram', () => {
    const d = blueNoiseR8(size, 7);
    const hist = new Array(256).fill(0);
    for (const b of d) hist[b]++;
    for (const h of hist) expect(h).toBe(n / 256);
  });
});

// ------------------------------------------------------------------ light model
describe('cloud light model', () => {
  const lum = (c: ArrayLike<number>) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

  it('noon: bright, nearly neutral sun at both layer altitudes, sun is the light', () => {
    const L = new CloudLightModel().update(env(60), 9000);
    expect(L.night).toBe(0);
    expect(L.dir[1]).toBeCloseTo(Math.sin(60 * deg), 6);
    expect(lum(L.base)).toBeGreaterThan(7);
    expect(lum(L.top)).toBeGreaterThanOrEqual(lum(L.base));
    expect(L.base[0] / L.base[2]).toBeLessThan(1.35);
    for (const c of [...L.skyTop]) { expect(Number.isFinite(c)).toBe(true); expect(c).toBeGreaterThan(0); }
    expect(L.skyTop[2]).toBeGreaterThan(L.skyTop[0]); // blue sky above the deck
  });

  it('sunset: bases lit warm (red >> blue), tops brighter than bases', () => {
    const L = new CloudLightModel().update(env(1.5), 9000);
    expect(L.night).toBe(0);
    expect(lum(L.base)).toBeGreaterThan(0.05);
    expect(L.base[0] / Math.max(L.base[2], 1e-6)).toBeGreaterThan(2.5);
    expect(lum(L.top)).toBeGreaterThan(lum(L.base));
    expect(L.base[0] / Math.max(L.base[2], 1e-6)).toBeGreaterThan(L.top[0] / Math.max(L.top[2], 1e-6));
  });

  it('just after sunset for the ground the layer is still sunlit (pink undersides)', () => {
    // -0.8 deg: set for the ground (500 m: ~1e-9 of noon), still shining on the upper layer
    const e = env(-0.8, { moonColor: v3(0.002, 0.0024, 0.003) });
    const L = new CloudLightModel().update(e, 9000);
    expect(L.night).toBeLessThan(0.5);
    expect(L.dir[1]).toBeLessThan(0); // light comes from below the horizontal -> undersides
    expect(L.top[0]).toBeGreaterThan(0.05);
    expect(L.top[0]).toBeGreaterThan(L.top[2] * 20); // deep red / pink
    expect(L.top[0]).toBeGreaterThan(L.base[0] * 10); // strong vertical gradient (exp-interpolated in the shader)
    expect(L.cirrus[0]).toBeGreaterThan(L.top[0]); // the high cirrus stays lit longest
  });

  it('deep twilight with the layer already in the planet shadow hands over to the moon', () => {
    const L = new CloudLightModel().update(env(-4), 9000);
    expect(L.night).toBe(1);
  });

  it('night: moon takes over (direction and colour)', () => {
    const e = env(-25);
    const L = new CloudLightModel().update(e, 9000);
    expect(L.night).toBe(1);
    expect([...L.dir]).toEqual([...e.moonDir]);
    expect(L.top[2]).toBeCloseTo(e.moonColor[2], 9);
  });

  it('sun -> moon hand-over is continuous in colour', () => {
    const m = new CloudLightModel();
    let prev = -1;
    for (let el = 3; el >= -12; el -= 0.1) {
      const L = m.update(env(el), 9000);
      const l = lum(L.top);
      if (prev >= 0) expect(Math.abs(l - prev)).toBeLessThan(0.6);
      prev = l;
    }
  });
});

// ------------------------------------------------------------------ adaptive quality
describe('adaptive quality', () => {
  const run = (q: AdaptiveQuality, dt: number, frames: number) => { for (let i = 0; i < frames; i++) q.update(dt, true); return q.scale; };

  it('stays at full quality when the frame rate is met', () => {
    const q = new AdaptiveQuality(60);
    expect(run(q, 1 / 60, 600)).toBe(1);
    expect(run(q, 1 / 144, 600)).toBe(1);
  });

  it('degrades when slow (bounded), recovers slowly when fast again', () => {
    const q = new AdaptiveQuality(60, 2);
    const slow = run(q, 1 / 40, 300);
    expect(slow).toBeGreaterThan(1.5);
    expect(slow).toBeLessThanOrEqual(2);
    run(q, 1 / 60, 60);
    expect(q.scale).toBeGreaterThan(1.2); // no instant snap back -> no oscillation
    expect(run(q, 1 / 60, 2000)).toBe(1);
  });

  it('ignores hitches and pauses, resets when disabled', () => {
    const q = new AdaptiveQuality(60);
    run(q, 1 / 60, 100);
    for (let i = 0; i < 50; i++) { q.update(0.6, true); q.update(0, true); }
    expect(q.scale).toBe(1);
    run(q, 1 / 30, 300);
    expect(q.scale).toBeGreaterThan(1);
    expect(q.update(1 / 30, false)).toBe(1);
  });

  it('maps the scale monotonically to cheaper march parameters', () => {
    let prev = marchQuality(1);
    expect(prev).toMatchObject({ stepScale: 1, lightNear: 6, lightFar: 3, fineStrength: 1 });
    for (let s = 1.1; s <= 2.0001; s += 0.1) {
      const q = marchQuality(s);
      expect(q.stepScale).toBeGreaterThan(prev.stepScale);
      expect(q.lightNear).toBeLessThanOrEqual(prev.lightNear);
      expect(q.lightFar).toBeLessThanOrEqual(prev.lightFar);
      expect(q.fineDistance).toBeLessThan(prev.fineDistance);
      expect(q.fineStrength).toBeLessThanOrEqual(prev.fineStrength);
      expect(q.lightNear).toBeGreaterThanOrEqual(4);
      prev = { ...q };
    }
  });
});

// ------------------------------------------------------------------ GLSL static checks
const SHADERS: Record<string, string> = {
  NOISEGEN_FS, WEATHER_FS, MARCH_FS, RECON_FS, RAYS_FS, COMPOSITE_FS, CLOUD_COVERAGE_GLSL, CLOUD_COMMON_GLSL,
};
// GLSL ES 3.00 keywords reserved for future use (§3.7) + commonly mistaken ones from later versions
const RESERVED = new Set(('attribute varying coherent volatile restrict readonly writeonly resource atomic_uint noperspective ' +
  'patch sample subroutine common partition active asm class union enum typedef template this goto inline noinline public ' +
  'static extern external interface long short double half fixed unsigned superp input output hvec2 hvec3 hvec4 dvec2 dvec3 ' +
  'dvec4 fvec2 fvec3 fvec4 sampler3DRect filter image1D image2D image3D imageCube iimage1D iimage2D iimage3D iimageCube ' +
  'uimage1D uimage2D uimage3D uimageCube image1DArray image2DArray iimage1DArray iimage2DArray uimage1DArray uimage2DArray ' +
  'imageBuffer iimageBuffer uimageBuffer sampler1D sampler1DShadow sampler1DArray sampler1DArrayShadow isampler1D ' +
  'isampler1DArray usampler1D usampler1DArray sampler2DRect sampler2DRectShadow isampler2DRect usampler2DRect samplerBuffer ' +
  'isamplerBuffer usamplerBuffer sampler2DMS isampler2DMS usampler2DMS sampler2DMSArray isampler2DMSArray usampler2DMSArray ' +
  'sizeof cast namespace using buffer shared texture').split(/\s+/));
const TYPES = '(?:float|int|uint|bool|[biu]?vec[234]|mat[234](?:x[234])?|[iu]?sampler[23]D\\w*|samplerCube\\w*)';

function declaredNames(src: string): string[] {
  const names: string[] = [];
  const re = new RegExp(`\\b${TYPES}\\s+([A-Za-z_]\\w*)`, 'g');
  for (const m of src.matchAll(re)) names.push(m[1]);
  // further names in comma-separated declarations: "float a = 1.0, b;" / "vec4 mn = ..., mx;"
  const multi = new RegExp(`\\b${TYPES}\\s+[A-Za-z_]\\w*[^;(){}]*?,\\s*([A-Za-z_]\\w*)`, 'g');
  for (const m of src.matchAll(multi)) names.push(m[1]);
  return names;
}

describe('cloud GLSL', () => {
  for (const [name, src] of Object.entries(SHADERS)) {
    it(`${name}: no reserved words / gl_ / __ identifiers`, () => {
      for (const id of declaredNames(src)) {
        expect(RESERVED.has(id), `${name}: '${id}' is reserved in GLSL ES 3.00`).toBe(false);
        expect(id.startsWith('gl_'), id).toBe(false);
        expect(id.includes('__'), id).toBe(false);
      }
    });
    it(`${name}: balanced braces / parentheses, no ES-incompatible constructs`, () => {
      const code = src.replace(/\/\/.*$/gm, '');
      const count = (c: string) => code.split(c).length - 1;
      expect(count('{')).toBe(count('}'));
      expect(count('(')).toBe(count(')'));
      expect(count('[')).toBe(count(']'));
      expect(code).not.toMatch(/\btexture2D\b|\bgl_FragColor\b|\bvarying\b|\battribute\b/);
      expect(code).not.toMatch(/\d\.?\d*f\b(?![\w.])/); // C-style float suffix (not valid in ES 3.00)
    });
  }

  it('march declares every uniform the stage sets', () => {
    for (const u of ['u_blueNoise', 'u_quality', 'u_lod', 'u_lightBase', 'u_lightLogGrad', 'u_skyTop', 'u_lightDir', 'u_checker', 'u_tune', 'u_tune2', 'u_scales']) {
      expect(MARCH_FS).toMatch(new RegExp(`uniform\\s+\\w+\\s+${u}\\s*;`));
    }
    for (const u of ['u_near', 'u_cirrusLight', 'u_lightColor', 'u_cloudDepth']) expect(COMPOSITE_FS).toMatch(new RegExp(`uniform\\s+\\w+\\s+${u}\\s*;`));
    for (const u of ['u_hang', 'u_far']) expect(MARCH_FS).toContain('uniform vec4 ' + u + ';');
    for (const u of ['u_skyTop', 'u_raysTexel']) expect(COMPOSITE_FS).toMatch(new RegExp(`uniform\\s+\\w+\\s+${u}\\s*;`));
    for (const u of ['u_blueNoise', 'u_rayHist', 'u_rayParams']) expect(RAYS_FS).toMatch(new RegExp(`uniform\\s+\\w+\\s+${u}\\s*;`));
  });

  it('march limits every integration step to the scene depth / segment end', () => {
    expect(MARCH_FS).toMatch(/float seg = min\(dt, segEnd - t\);/);
    expect(MARCH_FS).toMatch(/exp\(-sig \* seg\)/);
    expect(MARCH_FS).not.toMatch(/exp\(-sig \* dt\)/);
  });

  it('empty-space skip keeps the jitter phase (no snap of all pixels to the layer base)', () => {
    expect(MARCH_FS).not.toMatch(/t = max\(t - dt \* 2\.5, segStart\)/);
    expect(MARCH_FS).toMatch(/segStart \+ dt \* jitter/);
  });

  it('GLSL heightProfile constants match the CPU mirror (cloud shadows / IMC rely on it)', () => {
    // translate the GLSL function to JS and compare numerically with the CPU mirror
    const start = CLOUD_COMMON_GLSL.indexOf('float heightProfile(');
    const src = CLOUD_COMMON_GLSL.slice(start, CLOUD_COMMON_GLSL.indexOf('\n}', start) + 2)
      .replace('float heightProfile(float h, float type)', 'function heightProfile(h, type)')
      .replace(/\bfloat\s+/g, 'const ');
    const smoothstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    const mix = (a: number, b: number, t: number) => a + (b - a) * t;
    const glslProfile = new Function('smoothstep', 'mix', `${src}\nreturn heightProfile;`)(smoothstep, mix) as (h: number, t: number) => number;
    for (let ty = 0; ty <= 1.0001; ty += 0.125) for (let h = 0; h <= 1.0001; h += 0.01) {
      expect(glslProfile(h, ty)).toBeCloseTo(cloudHeightProfile(h, ty), 12);
    }
    expect(MARCH_FS).toContain('heightProfile(h, w.y)');
    // spot values of the shared profile (flat base, rising tops for cumulus, shallow stratus)
    expect(cloudHeightProfile(0, 1)).toBe(0);
    expect(cloudHeightProfile(0.3, 1)).toBeCloseTo(1, 6);
    expect(cloudHeightProfile(0.5, 0)).toBe(0);
    expect(cloudHeightProfile(0.06, 0)).toBeGreaterThan(0.5);
    expect(cloudHeightProfile(0.9, 1)).toBeGreaterThan(0);
  });

  it('the layer continues to the horizon (distant deck) instead of fading to transparent at the march range', () => {
    expect(MARCH_FS).toContain('float farSigma(');
    expect(MARCH_FS).toContain('beyond');
    expect(MARCH_FS).not.toContain('smoothstep(u_weatherRect.w * 0.75, u_weatherRect.w, cd)');
    // the radial hand-over of the marched coverage and the distant deck use the same range
    expect(MARCH_FS).toContain('1.0 - smoothstep(u_far.y, u_far.z, length(xz))');
    expect(MARCH_FS).toContain('smoothstep(u_far.y, u_far.z, length(f.xz))');
  });

  it('aerial perspective is applied in the composite (lighting LUTs when available, fallback otherwise)', () => {
    expect(COMPOSITE_FS).toContain('#if USE_ATMO\n#include <atmosphere>');
    expect(COMPOSITE_FS).toContain('atmoAerialPerspective(v_uv, distM, ins, tr)');
    expect(COMPOSITE_FS).toContain('applyAerial(cum, ray, cumT)');
    expect(COMPOSITE_FS).toContain('applyAerial(vec4(col * a, a), ray, t)');
    expect(MARCH_FS).not.toContain('u_ambientSky'); // no second haze inside the march
  });

  it('ground bounce reaching the base is desaturated (no olive tint)', () => {
    expect(MARCH_FS).toContain('mix(vec3(dot(gnd, vec3(0.2126, 0.7152, 0.0722))), gnd, 0.3)');
  });

  it('god rays only at partial occlusion, many jittered taps, temporally smoothed', () => {
    expect(RAYS_FS).toContain('float partial = clamp(4.0 * m * (1.0 - m), 0.0, 1.0)');
    const taps = RAYS_FS.match(/const int TAPS = ([0-9]+)/);
    expect(taps).not.toBeNull();
    expect(Number(taps![1])).toBeGreaterThanOrEqual(48);
    expect(RAYS_FS).toContain('blueNoise(u_blueNoise');
    expect(RAYS_FS).toContain('mix(hist, r,');
  });

  it('cirrus: short curved fibres in direction cells, no globally stretched streak noise (fan of lines)', () => {
    // the old field stretched one noise 29:1 along the wind for the whole sky
    expect(COMPOSITE_FS).not.toContain('vec2(3.0, 22.0)');
    const num = (name: string) => Number(COMPOSITE_FS.match(new RegExp(`const float ${name} = ([0-9.]+);`))![1]);
    expect(num('CI_CELL')).toBeLessThanOrEqual(6000);
    // per-cell direction jitter and hook curvature
    expect(COMPOSITE_FS).toContain('(hsh.x - 0.5) * 0.7');
    // no closed-form bend around the cell centre (nested parabolas = concentric zebra rings)
    expect(COMPOSITE_FS).not.toContain('u * u');
    expect(COMPOSITE_FS).toContain('float mw = vnoise(');
    // fibre noise is camera-relative: exact integer cell ids + small remainder
    expect(COMPOSITE_FS).toContain('uniform vec4 u_cirrusCell;');
    expect(COMPOSITE_FS).toContain('vec2 xl = ray.xz * t + u_cirrusCell.zw;');
    expect(CIRRUS_CELL).toBe(num('CI_CELL'));
    // field mask only mildly anisotropic (26 km x 17 km)
    expect(COMPOSITE_FS).toContain('vec2(1.0 / 26000.0, 1.0 / 17000.0)');
    // footprint anti-aliasing per fibre octave (gone below 3 px) and thinning towards the horizon
    expect(COMPOSITE_FS).toContain('smoothstep(3.0, 5.0, W / fAcross)');
    expect(COMPOSITE_FS).toContain('float horizon = smoothstep(0.015, 0.1, elev);');
    // weather-calibrated fields, soft veil
    expect(COMPOSITE_FS).toContain('uniform vec4 u_cirrusParams;');
    expect(COMPOSITE_FS).toContain('float thr = u_cirrusParams.x;');
  });

  it('cirrus: few bounded fields at light cloud, low veil opacity and fibre contrast', () => {
    const p = cirrusParams(0.3, [0, 0, 0, 0]);
    expect(p[3]).toBeGreaterThan(0.12);
    expect(p[3]).toBeLessThanOrEqual(0.25); // <= 25 % of the sky at "leicht bewoelkt"
    expect(p[1]).toBeLessThan(0.45);        // soft veil
    expect(p[2]).toBeLessThan(0.5);         // fibres only hinted
    // more cirrus -> lower threshold -> larger fraction
    const q = cirrusParams(0.8, [0, 0, 0, 0]);
    expect(q[0]).toBeLessThan(p[0]);
    expect(q[3]).toBeGreaterThan(p[3]);
    expect(cirrusParams(0, [0, 0, 0, 0])[3]).toBe(0);
    // threshold = (1 - fraction) quantile of the warped fbm: 0.186 -> ~0.6
    expect(p[0]).toBeGreaterThan(0.57);
    expect(p[0]).toBeLessThan(0.63);
  });

  it('underside is ragged by the detail noise (refinement only removes density)', () => {
    expect(MARCH_FS).toContain('eroded *= smoothstep(0.0, fadeH, h - u_hang.z * 1.3 * pow(1.0 - hfRaw, 1.5));');
  });
});

// ------------------------------------------------------------------ history reset on scene jumps
describe('scene jump detection (temporal history reset)', () => {
  const key = () => new Float64Array(8).fill(NaN);
  const e = (over: Partial<Environment> = {}) => env(30, over);

  it('first frame counts as a jump, an unchanged scene does not', () => {
    const k = key();
    expect(sceneJumped(k, e())).toBe(true);
    expect(sceneJumped(k, e())).toBe(false);
  });

  it('photo-mode edits (time of day, coverage, base) restart the accumulation even while paused', () => {
    const k = key();
    sceneJumped(k, e());
    expect(sceneJumped(k, env(45))).toBe(true);
    expect(sceneJumped(k, env(45))).toBe(false);
    expect(sceneJumped(k, env(45, { cloudCoverage: 0.4 }))).toBe(true);
    expect(sceneJumped(k, env(45, { cloudCoverage: 0.4, cloudBase: 2200 }))).toBe(true);
    expect(sceneJumped(k, env(45, { cloudCoverage: 0.4, cloudBase: 2200, precipitation: 0.5 }))).toBe(true);
  });

  it('continuous drift (even 60x accelerated time of day) is not a jump', () => {
    const k = key();
    sceneJumped(k, env(20));
    // 60x: 0.25 deg/min real -> 15 deg per real minute -> 0.0042 deg per frame at 60 fps
    let jumps = 0;
    for (let i = 1; i <= 600; i++) if (sceneJumped(k, env(20 + i * 0.0042))) jumps++;
    expect(jumps).toBe(0);
  });
});

// ------------------------------------------------------------------ night radiometry
describe('night clouds', () => {
  const MOON = [0.006 * 0.78, 0.006 * 0.88, 0.006 * 1.0];
  const FLOOR = [0.00039, 0.0005, 0.00078];
  const lum = (c: ArrayLike<number>) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const night = (phase: number) => env(-30, { moonColor: v3(MOON[0] * phase * 0.8, MOON[1] * phase * 0.8, MOON[2] * phase * 0.8), moonDir: v3(0.3, 0.6, 0.74) });

  it('town skyglow from the lighting stage reaches the cloud base (sanitised copy)', () => {
    const m = new CloudLightModel();
    const L = m.update(night(1), 9000, new Float32Array([0.004, 0.0024, 0.0009]));
    expect(L.baseGlow[0]).toBeCloseTo(0.004, 9);
    expect(L.baseGlow[0]).toBeGreaterThan(L.baseGlow[2]); // warm
    expect([...m.update(night(1), 9000, new Float32Array([NaN, -1, Infinity])).baseGlow]).toEqual([0, 0, 0]);
    expect([...m.update(night(1), 9000, null).baseGlow]).toEqual([0, 0, 0]);
  });

  it('the shader adds the glow to the ambient, decaying with height in the cloud', () => {
    expect(MARCH_FS).toContain('uniform vec3 u_baseGlow;');
    expect(MARCH_FS).toContain('u_baseGlow * ((1.0 / PI) * exp(-hc * 6.0))');
  });

  it('full moon: moon lights the clouds, sky ambient at least the night floor, nothing from the sun', () => {
    const L = new CloudLightModel().update(night(1), 9000);
    expect(L.night).toBe(1);
    expect(lum(L.top)).toBeGreaterThan(1e-3);
    expect(lum(L.top)).toBeLessThan(0.01);
    for (let c = 0; c < 3; c++) {
      expect(L.skyTop[c]).toBeGreaterThanOrEqual(FLOOR[c] * 0.999);
      expect(L.skyTop[c]).toBeLessThan(0.01);
    }
  });

  it('fp16 pre-scale keeps night radiance well above the denormal range and is 1 by day', () => {
    const day = new CloudLightModel().update(env(40), 9000);
    expect(cloudColorScale(day)).toBe(1);
    const FP16_MIN_NORMAL = 6.1e-5;
    for (const phase of [1, 0.3, 0]) {
      const L = new CloudLightModel().update(night(phase), 9000, phase === 0 ? null : new Float32Array([0.0006, 0.0004, 0.0002]));
      const k = cloudColorScale(L);
      expect(k).toBeGreaterThan(1);
      expect(k).toBeLessThanOrEqual(1e4);
      // darkest relevant in-cloud term: sky-lit underside (floor 0.14 of the open-sky radiance)
      const darkest = lum(L.skyTop) / Math.PI * 0.14;
      expect(darkest * k).toBeGreaterThan(FP16_MIN_NORMAL * 100);
      // brightest: forward-scattered moonlight (phase peak ~4.5 * pi) stays far below fp16 max
      expect(lum(L.top) * 4.5 * Math.PI * k).toBeLessThan(1000);
    }
  });
});
