// Volumetric cloud stage: Nubis-style raymarched cumulus/stratocumulus layer on the curved shell,
// checkerboard + temporal reconstruction at half resolution, bilateral upsample, cirrus, precipitation
// streaks and optional screen-space god rays. See shaders.ts for the GLSL.
import { createFramebuffer, createTexture2D, drawFullscreen, FULLSCREEN_VS, Program, RenderTarget, type GL } from '../../core/gl';
import type { Engine } from '../../engine/engine';
import type { CloudStage, FrameState, GBuffer, HdrTarget } from '../../engine/types';
import { blueNoiseR8 } from './bluenoise';
import { AdaptiveQuality, CIRRUS_CELL, cirrusParams, CloudLightModel, cloudColorScale, marchQuality, sceneJumped, type MarchQuality } from './cloudlight';
import { sampleCloudCoverage } from './coverage';
import { bindLightingUniforms, getActiveLighting } from '../lighting';
import { COMPOSITE_FS, MARCH_FS, NOISEGEN_FS, RAYS_FS, RECON_FS, WEATHER_FS } from './shaders';

export { sampleCloudDensity, sampleCloudCoverage, cloudWeatherCPU, cloudHeightProfile, CLOUD_COVERAGE_GLSL } from './coverage';
export type { CloudWeather } from './coverage';
export { blueNoiseRanks, blueNoiseR8 } from './bluenoise';
export { AdaptiveQuality, CloudLightModel, cloudColorScale, marchQuality, sceneJumped } from './cloudlight';
export type { CloudLight, MarchQuality } from './cloudlight';

export interface CloudSettings {
  /** Master switch (cumulus, cirrus, precipitation, god rays). */
  enabled: boolean;
  /** Checkerboard size: 1 = every half-res pixel marched each frame, 2 = 1/4 per frame (default), 4 = 1/16 per frame. */
  checker: 1 | 2 | 4;
  /** Max raymarch steps per pixel (recompiles the march shader when changed). */
  maxSteps: number;
  /** Extinction coefficient (1/m) at density 1 – multiplied by env.cloudDensity. */
  extinction: number;
  sunIntensity: number;
  ambientIntensity: number;
  /** 0..1 detail-noise erosion strength. */
  detailStrength: number;
  /** Tile size (m) of the 128^3 base shape noise and of the 32^3 detail noise. */
  shapeTile: number;
  detailTile: number;
  /** Beyond this distance (m) no detail noise is sampled. */
  detailDistance: number;
  /** Weight of the freshly marched sample vs. reprojected history (0..1). */
  temporalBlend: number;
  cirrus: boolean;
  /** Altitude (m) of the cirrus layer. */
  cirrusAltitude: number;
  precipitation: boolean;
  godRays: boolean;
  godRayStrength: number;
  /** Frame-time driven quality scaling of the raymarch (coarser steps, fewer light samples when slow). */
  adaptive: boolean;
  /** Frame rate the adaptive quality aims for. */
  targetFps: number;
  /** Surfaces closer than nearCut[0] (m) never receive cloud; full cloud from nearCut[1] on. */
  nearCut: [number, number];
}

const WEATHER_RES = 1024;
const BAYER2 = [[0, 0], [1, 1], [1, 0], [0, 1]];
const BAYER4: number[][] = (() => {
  const m = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const out: number[][] = new Array(16);
  for (let i = 0; i < 16; i++) out[m[i]] = [i % 4, (i / 4) | 0];
  return out;
})();
const RAIN_LAYERS = [2.0, 4.5, 10.0];
const RAIN_SP = 0.35;
const ZERO4 = new Float32Array(4);
const frac = (x: number) => x - Math.floor(x);
const GOLDEN = 0.6180339887498949;
const LIGHT_EPS = 1e-5; // must match LIGHT_EPS in MARCH_FS
const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

interface MrtTarget { color: WebGLTexture; depth: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number }

export class VolumetricClouds implements CloudStage {
  readonly settings: CloudSettings = {
    enabled: true,
    checker: 2,
    maxSteps: 96,
    extinction: 0.04,
    sunIntensity: 1.0,
    ambientIntensity: 1.0,
    detailStrength: 0.5,
    shapeTile: 7000,
    detailTile: 700,
    detailDistance: 22000,
    temporalBlend: 0.35,
    cirrus: true,
    cirrusAltitude: 9000,
    precipitation: true,
    godRays: true,
    godRayStrength: 0.025,
    adaptive: true,
    targetFps: 60,
    nearCut: [3, 6],
  };

  /**
   * Debug isolation switch (set from the console: engine.renderer.clouds.debug = n):
   *   0 normal, 1 without cirrus, 2 without god rays, 3 without temporal reconstruction (no history,
   *   no god-ray smoothing), 4 without the cumulus layer, 5 without the lighting stage's aerial
   *   perspective (built-in haze instead).
   */
  debug = 0;

  private gl!: GL;
  private ready = false;
  private progWeather!: Program;
  private progMarch!: Program;
  private progRecon!: Program;
  private progRays!: Program;
  private progComposite!: Program;
  /** Composite variant with the lighting stage's aerial perspective (compiled on first use). */
  private progCompositeAtmo: Program | null = null;
  private atmoFailed = false;
  private compiledSteps = 0;

  private shapeTex!: WebGLTexture;
  private detailTex!: WebGLTexture;
  private curlTex!: WebGLTexture;
  private weather!: RenderTarget;
  private rays!: RenderTarget;
  private raysPrev!: RenderTarget;
  private raysValid = false;
  private sunUvPrev = [0.5, 0.5];
  /** Own frame counter (checkerboard phase / jitter), independent of the engine's. */
  private frameCounter = 0;
  /** Scene state the history was accumulated under (see sceneChanged). */
  private sceneKey = new Float64Array(8).fill(NaN);
  private march: MrtTarget | null = null;
  private hist: MrtTarget[] = [];
  private histIndex = 0;
  private historyValid = false;

  private width = 0;
  private height = 0;
  private halfW = 0;
  private halfH = 0;
  private allocN = 0;
  private allocW = 0;
  private allocH = 0;

  private blueNoiseTex!: WebGLTexture;
  private rainPhase = [0, 0, 0];
  private lightModel = new CloudLightModel();
  private quality = new AdaptiveQuality();
  private mq: MarchQuality = marchQuality(1);
  private camLight = new Float64Array(3);
  private cirrusP = [0, 0, 0, 0];
  /** Radiance pre-scale of the fp16 cloud targets (this frame / the frame the history was written in). */
  private colorScale = 1;
  private histColorScale = 1;
  private wasCumulus = false;

  init(engine: Engine) {
    const gl = (this.gl = engine.gl);
    this.progWeather = new Program(gl, FULLSCREEN_VS, WEATHER_FS, { label: 'clouds-weather' });
    this.progRecon = new Program(gl, FULLSCREEN_VS, RECON_FS, { label: 'clouds-reconstruct' });
    this.progRays = new Program(gl, FULLSCREEN_VS, RAYS_FS, { label: 'clouds-godrays' });
    this.progComposite = new Program(gl, FULLSCREEN_VS, COMPOSITE_FS, { label: 'clouds-composite' });
    this.compileMarch();
    this.generateNoise();
    this.blueNoiseTex = createTexture2D(gl, { width: 64, height: 64, internalFormat: gl.R8, data: blueNoiseR8(64, 7), filter: 'nearest', wrap: 'repeat' });
    this.weather = new RenderTarget(gl, gl.RG8, 'linear');
    this.weather.resize(WEATHER_RES, WEATHER_RES);
    this.rays = new RenderTarget(gl, gl.RGBA16F, 'linear');
    this.raysPrev = new RenderTarget(gl, gl.RGBA16F, 'linear');
    this.ready = true;
    if (this.width > 0) this.allocate();
  }

  resize(width: number, height: number) {
    this.width = width;
    this.height = height;
    if (this.ready) this.allocate();
  }

  private compileMarch() {
    const steps = Math.max(16, Math.min(256, Math.round(this.settings.maxSteps)));
    const p = new Program(this.gl, FULLSCREEN_VS, MARCH_FS, { label: 'clouds-march', defines: { MAX_STEPS: steps } });
    this.progMarch?.dispose();
    this.progMarch = p;
    this.compiledSteps = this.settings.maxSteps;
  }

  // ------------------------------------------------------------ noise generation (GPU, once)
  private generateNoise() {
    const gl = this.gl;
    const prog = new Program(gl, FULLSCREEN_VS, NOISEGEN_FS, { label: 'clouds-noisegen' });
    const make3D = (size: number) => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_3D, t);
      gl.texStorage3D(gl.TEXTURE_3D, Math.log2(size) + 1, gl.RGBA8, size, size, size);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.REPEAT);
      return t;
    };
    this.shapeTex = make3D(128);
    this.detailTex = make3D(32);
    this.curlTex = createTexture2D(gl, { width: 128, height: 128, internalFormat: gl.RG8, filter: 'linear', wrap: 'repeat' });

    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
    gl.colorMask(true, true, true, true);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    prog.use();
    const fill = (tex: WebGLTexture, size: number, mode: number) => {
      gl.viewport(0, 0, size, size);
      prog.set1i('u_mode', mode);
      for (let layer = 0; layer < size; layer++) {
        gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, tex, 0, layer);
        if (layer === 0 && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
          throw new Error('clouds: 3D noise framebuffer incomplete');
        }
        prog.set1f('u_slice', (layer + 0.5) / size);
        drawFullscreen(gl);
      }
      gl.bindTexture(gl.TEXTURE_3D, tex);
      gl.generateMipmap(gl.TEXTURE_3D);
    };
    fill(this.shapeTex, 128, 0);
    fill(this.detailTex, 32, 1);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.curlTex, 0);
    gl.viewport(0, 0, 128, 128);
    prog.set1i('u_mode', 2).set1f('u_slice', 0);
    drawFullscreen(gl);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fbo);
    prog.dispose();
  }

  // ------------------------------------------------------------ render targets
  private makeMrt(w: number, h: number, depthFormat: number): MrtTarget {
    const gl = this.gl;
    const color = createTexture2D(gl, { width: w, height: h, internalFormat: gl.RGBA16F, filter: 'linear' });
    const depth = createTexture2D(gl, { width: w, height: h, internalFormat: depthFormat, filter: 'linear' });
    return { color, depth, fbo: createFramebuffer(gl, [color, depth]), w, h };
  }
  private freeMrt(t: MrtTarget | null) {
    if (!t) return;
    const gl = this.gl;
    gl.deleteTexture(t.color); gl.deleteTexture(t.depth); gl.deleteFramebuffer(t.fbo);
  }
  private allocate() {
    const gl = this.gl;
    const N = this.settings.checker;
    if (this.width === this.allocW && this.height === this.allocH && N === this.allocN && this.march) return;
    this.halfW = Math.max(1, Math.ceil(this.width / 2));
    this.halfH = Math.max(1, Math.ceil(this.height / 2));
    const lowW = Math.max(1, Math.ceil(this.halfW / N)), lowH = Math.max(1, Math.ceil(this.halfH / N));
    this.freeMrt(this.march);
    this.march = this.makeMrt(lowW, lowH, gl.RG16F); // mean / front cloud distance
    if (this.width !== this.allocW || this.height !== this.allocH || this.hist.length === 0) {
      for (const h of this.hist) this.freeMrt(h);
      // depth: mean cloud, scene, front cloud distance
      this.hist = [this.makeMrt(this.halfW, this.halfH, gl.RGBA16F), this.makeMrt(this.halfW, this.halfH, gl.RGBA16F)];
      for (const h of this.hist) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, h.fbo);
        gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
        gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.rays.resize(Math.max(1, Math.ceil(this.width / 4)), Math.max(1, Math.ceil(this.height / 4)));
      this.raysPrev.resize(this.rays.width, this.rays.height);
      this.raysValid = false;
    }
    this.allocW = this.width; this.allocH = this.height; this.allocN = N;
    this.historyValid = false;
  }

  // ------------------------------------------------------------ frame
  render(frame: FrameState, gbuffer: GBuffer, hdr: HdrTarget) {
    if (!this.ready || !this.settings.enabled) { this.historyValid = false; return; }
    const gl = frame.gl, cam = frame.camera, env = frame.env, s = this.settings;
    if (hdr.width !== this.width || hdr.height !== this.height) { this.width = hdr.width; this.height = hdr.height; }
    this.allocate();
    if (s.maxSteps !== this.compiledSteps) this.compileMarch();
    const march = this.march!;
    const N = this.allocN;
    const time = frame.time, dt = frame.dt;
    const cx = cam.position[0], cy = cam.position[1], cz = cam.position[2];
    const wx = env.wind[0], wy = env.wind[1], wz = env.wind[2];

    // light: sun colour evaluated at the altitudes of the layer (warm bases at a low sun, lit after
    // the sun has set for the camera), moon at night; clear-sky ambient above the layer
    const sunY = env.sunDir[1];
    const light = this.lightModel.update(env, s.cirrusAltitude, getActiveLighting()?.cloudBaseGlow);
    const night = light.night;
    this.quality.targetFps = s.targetFps;
    this.mq = marchQuality(this.quality.update(dt, s.adaptive), this.mq);
    // teleports / long hitches: history is meaningless
    const jump = Math.hypot(cx - cam.prevPosition[0], cy - cam.prevPosition[1], cz - cam.prevPosition[2]);
    if (jump > 2000 || dt > 0.5) this.historyValid = false;

    if (this.sceneChanged(env)) { this.historyValid = false; this.raysValid = false; }
    const dbg = this.debug | 0;
    if (dbg === 3) { this.historyValid = false; this.raysValid = false; }
    const fc = this.frameCounter++;

    this.colorScale = cloudColorScale(light);

    const base = env.cloudBase, top = Math.max(env.cloudTop, base + 50), thick = top - base;
    const cumulus = env.cloudCoverage > 0.002 && env.cloudDensity > 0;
    if (!cumulus) this.historyValid = false;
    if (cumulus && !this.wasCumulus) this.historyValid = false;
    if (!cumulus && this.wasCumulus) {
      // clear stale clouds so god rays / later re-enable do not see them
      for (const h of this.hist) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, h.fbo);
        gl.clearBufferfv(gl.COLOR, 0, ZERO4);
        gl.clearBufferfv(gl.COLOR, 1, ZERO4);
      }
    }
    this.wasCumulus = cumulus;
    const fullSizes = [this.width, this.height, this.halfW, this.halfH] as const;

    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.depthMask(false);

    if (cumulus) {
      // ---- 1. weather map (camera-centred, texel-snapped)
      const W = clamp(env.visibility * 1.3, 40000, 160000);
      const extent = 2 * W, texel = extent / WEATHER_RES;
      const ox = Math.floor((cx - W) / texel) * texel, oz = Math.floor((cz - W) / texel) * texel;
      this.weather.bind();
      this.progWeather.use().set4f('u_rect', ox, oz, extent, 0);
      drawFullscreen(gl);

      // ---- 2. raymarch (one pixel of each NxN block of the half-res grid)
      const nFrames = N * N, k = fc % nFrames;
      const off = N === 1 ? [0, 0] : N === 2 ? BAYER2[k] : BAYER4[k];
      const shapeScale = 1 / s.shapeTile, detailScale = 1 / s.detailTile;
      const sx = cx - wx * time, sy = cy - wy * time, sz = cz - wz * time;
      const mq = this.mq;
      const baseStep = clamp(thick / 40, 25, 120) * (96 / Math.max(16, this.compiledSteps)) * mq.stepScale;
      const lg = (i: number) => Math.log((light.top[i] + LIGHT_EPS) / (light.base[i] + LIGHT_EPS));
      const pixAngle = (2 * Math.tan(cam.fovY / 2)) / this.halfH;
      // scraps / virga below the base: a few tens of metres in fair weather, hundreds under rain
      const precipK = clamp(env.precipitation, 0, 1);
      const hangM = 50 + 400 * precipK;
      gl.bindFramebuffer(gl.FRAMEBUFFER, march.fbo);
      gl.viewport(0, 0, march.w, march.h);
      const pm = this.progMarch.use();
      pm.setTex('u_depth', 0, gbuffer.depth)
        .setTex('u_shape', 1, this.shapeTex, gl.TEXTURE_3D)
        .setTex('u_detail', 2, this.detailTex, gl.TEXTURE_3D)
        .setTex('u_weatherTex', 3, this.weather.tex)
        .setTex('u_curl', 4, this.curlTex)
        .setTex('u_blueNoise', 5, this.blueNoiseTex)
        .set4f('u_checker', N, off[0], off[1], frac(fc * GOLDEN))
        .set4f('u_sizes', fullSizes[0], fullSizes[1], fullSizes[2], fullSizes[3])
        .set4f('u_weatherRect', ox - cx, oz - cz, 1 / extent, W * 0.97)
        .set3f('u_shapeOrigin', frac(sx * shapeScale), frac(sy * shapeScale), frac(sz * shapeScale))
        .set3f('u_detailOrigin', frac(sx * detailScale), frac((sy - time * 0.4) * detailScale), frac(sz * detailScale))
        .set4f('u_scales', shapeScale, detailScale, baseStep, 1 / 7000)
        .set4f('u_tune', s.extinction, s.sunIntensity, s.ambientIntensity, s.detailStrength)
        .set4f('u_tune2', s.detailDistance, clamp(thick / 28, 20, 90), clamp(env.precipitation, 0, 1) * 0.6, 128 / s.shapeTile)
        .set4f('u_quality', mq.lightNear, mq.lightFar, mq.fineDistance, mq.fineStrength)
        .set4f('u_lod', pixAngle, 32 / s.detailTile, 2.5, 4)
        .set3fv('u_lightDir', light.dir)
        .set3f('u_lightBase', light.base[0] + LIGHT_EPS, light.base[1] + LIGHT_EPS, light.base[2] + LIGHT_EPS)
        .set3f('u_lightLogGrad', lg(0), lg(1), lg(2))
        .set3fv('u_skyTop', light.skyTop)
        .set3fv('u_baseGlow', light.baseGlow)
        .set1f('u_colorScale', this.colorScale)
        .set4f('u_hang', hangM / thick, 0.18 + 0.5 * precipK, clamp(200 / thick, 0.02, 0.35), 0.18)
        .set4f('u_far', 1 / 2500, W * 0.97 * 0.72, W * 0.97 * 0.92, smooth(0.08, 0.7, env.cloudCoverage) * Math.min(1, env.cloudDensity));
      drawFullscreen(gl);

      // ---- 3. temporal reconstruction into half-res history
      const prev = this.hist[this.histIndex], next = this.hist[1 - this.histIndex];
      gl.bindFramebuffer(gl.FRAMEBUFFER, next.fbo);
      gl.viewport(0, 0, next.w, next.h);
      this.progRecon.use()
        .setTex('u_march', 0, march.color)
        .setTex('u_marchDepth', 1, march.depth)
        .setTex('u_histColor', 2, prev.color)
        .setTex('u_histDepth', 3, prev.depth)
        .setTex('u_depth', 4, gbuffer.depth)
        .set4f('u_checker', N, off[0], off[1], this.historyValid ? 1 : 0)
        .set4f('u_sizes', fullSizes[0], fullSizes[1], fullSizes[2], fullSizes[3])
        .set4f('u_lowSize', march.w, march.h, 1 / march.w, 1 / march.h)
        .set4f('u_motion', wx * dt, wy * dt, wz * dt, clamp(s.temporalBlend, 0.05, 1))
        .set1f('u_histScale', this.colorScale / this.histColorScale);
      drawFullscreen(gl);
      this.histIndex = 1 - this.histIndex;
      this.historyValid = true;
      this.histColorScale = this.colorScale;
    }
    const cur = this.hist[this.histIndex];

    // ---- 4. god rays (quarter res)
    let rayStrength = 0;
    let raysDrawn = false;
    if (s.godRays && dbg !== 2 && night < 0.5 && sunY > -0.02) {
      const vp = cam.viewProj;
      const dx = env.sunDir[0], dy = env.sunDir[1], dz = env.sunDir[2];
      const clipX = vp[0] * dx + vp[4] * dy + vp[8] * dz;
      const clipY = vp[1] * dx + vp[5] * dy + vp[9] * dz;
      const clipW = vp[3] * dx + vp[7] * dy + vp[11] * dz;
      if (clipW > 1e-4) {
        const u = (clipX / clipW) * 0.5 + 0.5, v = (clipY / clipW) * 0.5 + 0.5;
        const outside = Math.max(0, -u, u - 1, -v, v - 1);
        const weight = (1 - smooth(0, 0.35, outside)) * smooth(-0.02, 0.06, sunY);
        if (weight > 0.001) {
          rayStrength = s.godRayStrength * clamp(1.6 - env.visibility / 100000, 0.5, 1.5);
          // temporal smoothing: history shifted with the sun; restart after jumps
          const du = u - this.sunUvPrev[0], dv = v - this.sunUvPrev[1];
          const move = Math.hypot(du, dv);
          const fresh = !this.raysValid || move > 0.08 ? 1 : clamp(0.18 + move * 4, 0.18, 1);
          const tmp = this.raysPrev; this.raysPrev = this.rays; this.rays = tmp;
          this.rays.bind();
          this.progRays.use()
            .setTex('u_depth', 0, gbuffer.depth)
            .setTex('u_cloud', 1, cur.color)
            .setTex('u_blueNoise', 2, this.blueNoiseTex)
            .setTex('u_rayHist', 3, this.raysPrev.tex)
            .set4f('u_rayParams', frac(fc * GOLDEN), fresh, du, dv)
            .set4f('u_sun', u, v, weight, this.width / this.height);
          drawFullscreen(gl);
          this.raysValid = true;
          raysDrawn = true;
          this.sunUvPrev[0] = u; this.sunUvPrev[1] = v;
        }
      }
    }

    if (!raysDrawn) this.raysValid = false;

    // ---- 5. precipitation parameters (CPU)
    let precip = 0, snow = 0;
    let rvx = 0, rvy = -1, rvz = 0, speed = 8;
    if (s.precipitation && env.precipitation > 0.001) {
      const covHere = sampleCloudCoverage(cx, cz, env, time);
      precip = clamp(env.precipitation, 0, 1) * (0.3 + 0.7 * smooth(0.1, 0.5, covHere)) * (1 - smooth(top, top + 300, cy));
      snow = smooth(env.snowLine - 400, env.snowLine + 100, cy);
      const fall = 8 * (1 - snow) + 1.3 * snow;
      const inv = dt > 1e-5 ? 1 / dt : 0;
      const vcx = (cx - cam.prevPosition[0]) * inv, vcy = (cy - cam.prevPosition[1]) * inv, vcz = (cz - cam.prevPosition[2]) * inv;
      rvx = wx - vcx; rvy = wy - fall - vcy; rvz = wz - vcz;
      speed = Math.hypot(rvx, rvy, rvz);
      if (speed < 1e-3) { rvx = 0; rvy = -1; rvz = 0; speed = 1e-3; } else { rvx /= speed; rvy /= speed; rvz /= speed; }
      for (let i = 0; i < 3; i++) {
        this.rainPhase[i] += (speed / RAIN_LAYERS[i]) * dt;
        const wrap = RAIN_SP * 256;
        this.rainPhase[i] -= Math.floor(this.rainPhase[i] / wrap) * wrap;
      }
    }
    // basis perpendicular to the precipitation direction
    let ax: number, ay: number, az: number;
    if (Math.abs(rvy) < 0.98) { ax = -rvz; ay = 0; az = rvx; } else { ax = 0; ay = rvz; az = -rvy; } // cross(u, up) / cross(u, x)
    const al = Math.hypot(ax, ay, az) || 1; ax /= al; ay /= al; az /= al;
    const bx = rvy * az - rvz * ay, by = rvz * ax - rvx * az, bz = rvx * ay - rvy * ax;

    // ---- 6. composite onto HDR (premultiplied)
    const windLen = Math.hypot(wx, wz);
    const wcos = windLen > 0.01 ? wx / windLen : 1, wsin = windLen > 0.01 ? wz / windLen : 0;
    const cirrusAmt = s.cirrus && dbg !== 1 ? clamp(env.cirrus, 0, 1) : 0;
    // cirrus field offset (world, drifting with 1.6x the wind); split into an exact integer cell id and
    // a small remainder in double precision for the fibre noise
    const cirX = cx - wx * time * 1.6, cirZ = cz - wz * time * 1.6;
    const cellX = Math.floor(cirX / CIRRUS_CELL), cellZ = Math.floor(cirZ / CIRRUS_CELL);
    // light at the camera (precipitation streaks, god rays)
    const camLight = this.camLight;
    for (let i = 0; i < 3; i++) camLight[i] = env.sunColor[i] * (1 - night) + env.moonColor[i] * night;
    gl.bindFramebuffer(gl.FRAMEBUFFER, hdr.fbo);
    gl.viewport(0, 0, hdr.width, hdr.height);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const pc = dbg === 5 ? this.progComposite : this.compositeProgram();
    pc.use()
      .setTex('u_cloud', 0, cur.color)
      .setTex('u_cloudDepth', 1, cur.depth)
      .setTex('u_depth', 2, gbuffer.depth)
      .setTex('u_rays', 3, this.rays.tex)
      .set4f('u_sizes', fullSizes[0], fullSizes[1], fullSizes[2], fullSizes[3])
      .set4f('u_flags', cumulus && dbg !== 4 ? 1 : 0, rayStrength, cirrusAmt, s.cirrusAltitude)
      .set3fv('u_lightDir', light.dir)
      .set3fv('u_lightColor', camLight)
      .set3fv('u_cirrusLight', light.cirrus)
      .set4f('u_near', s.nearCut[0], Math.max(s.nearCut[1], s.nearCut[0] + 0.5), 6, 1500)
      .set4f('u_cirrusOff', cirX, cirZ, wcos, wsin)
      .set4f('u_cirrusCell', cellX, cellZ, cirX - cellX * CIRRUS_CELL, cirZ - cellZ * CIRRUS_CELL)
      .set4fv('u_cirrusParams', cirrusParams(cirrusAmt, this.cirrusP))
      .set4f('u_precip', precip, snow, 0.012, (2 * Math.tan(cam.fovY / 2)) / this.height)
      .set4f('u_rainVel', rvx, rvy, rvz, speed)
      .set4f('u_rainA', ax, ay, az, 0)
      .set4f('u_rainB', bx, by, bz, 0)
      .set4f('u_rainPhase', this.rainPhase[0], this.rainPhase[1], this.rainPhase[2], 0)
      .set3fv('u_skyTop', light.skyTop)
      .set4f('u_raysTexel', 1 / this.rays.width, 1 / this.rays.height, 0, 0)
      .set1f('u_invColorScale', 1 / this.histColorScale);
    if (pc !== this.progComposite) bindLightingUniforms(pc, 4);
    drawFullscreen(gl);
    gl.disable(gl.BLEND);
  }

  /** Composite program: with the lighting stage's aerial-perspective LUTs when it is active. */
  private compositeProgram(): Program {
    if (!getActiveLighting() || this.atmoFailed) return this.progComposite;
    if (!this.progCompositeAtmo) {
      try {
        this.progCompositeAtmo = new Program(this.gl, FULLSCREEN_VS, COMPOSITE_FS, { label: 'clouds-composite-atmo', defines: { USE_ATMO: 1 } });
      } catch (e) {
        console.warn('clouds: aerial-perspective composite unavailable, using the built-in haze', e);
        this.atmoFailed = true;
        return this.progComposite;
      }
    }
    return this.progCompositeAtmo;
  }

  /**
   * True when the scene jumped since the previous frame (photo mode / weather menu / time skip, also
   * while paused): the temporal history must not keep the old picture. Slow continuous drift (time of
   * day passing, even accelerated) stays below the per-frame tolerances and is absorbed by the
   * neighbourhood clamp of the reconstruction.
   */
  private sceneChanged(env: FrameState['env']): boolean {
    return sceneJumped(this.sceneKey, env);
  }

  dispose() {
    if (!this.ready) return;
    const gl = this.gl;
    for (const p of [this.progWeather, this.progMarch, this.progRecon, this.progRays, this.progComposite]) p.dispose();
    this.progCompositeAtmo?.dispose(); this.progCompositeAtmo = null;
    gl.deleteTexture(this.shapeTex); gl.deleteTexture(this.detailTex); gl.deleteTexture(this.curlTex); gl.deleteTexture(this.blueNoiseTex);
    this.weather.dispose(); this.rays.dispose(); this.raysPrev.dispose();
    this.freeMrt(this.march);
    for (const h of this.hist) this.freeMrt(h);
    this.march = null; this.hist = []; this.ready = false;
  }
}
