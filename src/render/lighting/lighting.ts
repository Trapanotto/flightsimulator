// AtmosphericLighting: physically based sky/atmosphere (Hillaire 2020), cascaded shadow maps,
// deferred PBR shading, water, SSAO, night sky. See index.ts for the public API.
import {
  applySampler, createFramebuffer, createTexture2D, createTexture3D, drawFullscreen, FULLSCREEN_VS,
  Program, RenderTarget, type GL,
} from '../../core/gl';
import type { Engine } from '../../engine/engine';
import type { FrameState, GBuffer, HdrTarget, LightingStage, ShadowCascade } from '../../engine/types';
import {
  ATM_RG, cameraRadiusKm, computeAmbient, computeSunColor, GROUND_ALBEDO, lightTransmittance, mediumFromVisibility,
  MIE_G, moonIlluminance, NIGHT_FLOOR, SUN_E0, type AmbientResult, type AtmoMedium,
} from './atmosphereModel';
import { cascadeDepthRange, cascadeTexelSize, cascadeViewProj, createCascadeState, fitCascade, type CascadeState } from './cascades';
import { NOISEGEN_FS } from '../clouds/shaders';
import { createPackedLights, packLocalLights } from './localLights';
import { computeSkyglow, createSkyglow, NATURAL_SKY_LUM, SKYGLOW_LOBES, SKYGLOW_THETA0, type SkyglowResult } from './skyglow';
import { AERIAL_FS, BLUR_FS, LIGHTING_FS, MULTISCATTER_FS, SKYSH_FS, SKYVIEW_FS, SSAO_FS, TRANSMITTANCE_FS } from './shaders';

export interface AtmosphericLightingOptions {
  /** Shadow map resolution per cascade (default 2048). */
  shadowMapSize?: number;
  /** Far distance (m) of the 4 cascades (default [80, 1000, 10000, 80000]; cascade 0 ≈ 9 cm texels at 2048² for contact shadows). */
  cascadeSplits?: [number, number, number, number];
  /** Re-render cascade i every N frames (default [1, 1, 2, 4]). */
  cascadeUpdateInterval?: [number, number, number, number];
  /** Disable all shadow rendering (default true = enabled). */
  shadows?: boolean;
  /** Half-res SSAO (default true). */
  ssao?: boolean;
  /** SSAO intensity (default 1). */
  ssaoIntensity?: number;
  /** SSAO fade-out distance (m, default 30000 – the far regime gives terrain relief in shadow). */
  ssaoMaxDistance?: number;
  /** Far SSAO world radius as a fraction of the view distance (constant screen size; default 0.02, 0 = near AO only). */
  ssaoFarRadius?: number;
  /** Screen-space contact shadows (default true). */
  contactShadows?: boolean;
  /** Contact shadows are traced up to this view distance (m, default 150). */
  contactShadowDistance?: number;
  /** Contact-shadow ray length = view distance * this, clamped to 0.25..contactShadowMaxLength (default 0.03). */
  contactShadowLength?: number;
  /** Max contact-shadow ray length (m, default 2.5). */
  contactShadowMaxLength?: number;
  /** Directional terrain bounce strength (default 1 = physically scaled; 0 = sky only). */
  bounceStrength?: number;
  /** Volumetric cloud shadows matching the cloud stage's density (default true; false = no cloud shadows). */
  cloudShadows?: boolean;
  /** Screen-space reflections on water (default true). */
  waterSSR?: boolean;
  /** Sky-view LUT size (default 256x128; full 360° azimuth). */
  skyLutSize?: [number, number];
  /** Aerial-perspective froxel depth (km, default 400). */
  apMaxDistanceKm?: number;
  /** Star field brightness multiplier (default 1; calibrated against the night floor / dark adaptation). */
  starBrightness?: number;
  /** Milky Way radiance relative to the natural night-sky radiance (default 1.2). */
  milkyWay?: number;
  /** Sun disc radiance = TOA sun illuminance * transmittance * this (default 2500; keep < ~5000 for RGBA16F). */
  sunDiscScale?: number;
  /** Moon disc radiance at full phase (default 1.5). */
  moonDiscRadiance?: number;
  /** Artificial skyglow (light pollution of towns) multiplier (default 1, 0 = off). */
  skyglow?: number;
  /** Extra overcast gain of the skyglow (city light reflected by the cloud base, default 2.5). */
  skyglowOvercastGain?: number;
}

const AP_SLICES = 32;
const SUN_ANGULAR_RADIUS = 0.0047 * 1.15;
const MOON_ANGULAR_RADIUS = 0.0045 * 1.15;
const LAT = (46.8 * Math.PI) / 180;
/**
 * Star point radiance scale. The brightest stars sit ≈ 5 stops, the faint layer ≈ 0–3 stops above
 * the natural sky radiance at moonless dark adaptation (exposure ≈ 500–1000): bright points, a
 * faint dusting – not a white carpet. Milky Way = milkyWay × natural sky radiance.
 */
const STAR_CAL = 0.004;
const LON_DEG = 8.2;

let active: AtmosphericLighting | null = null;
/** The lighting stage instance that bindLightingUniforms() uses (set by init()). */
export function getActiveLighting() { return active; }

/**
 * Bind the lighting textures (transmittance LUT, sky-view LUT, aerial-perspective volumes,
 * shadow map array) to units firstTextureUnit..firstTextureUnit+4 and set the uniforms of the
 * <atmosphere> and <shadows> chunks on `program` (must be in use). Returns the next free unit.
 * Valid during the transparent pass (after lighting.render()) – the LUTs are per-frame.
 */
export function bindLightingUniforms(program: Program, firstTextureUnit: number): number {
  if (!active) return firstTextureUnit;
  return active.bindUniforms(program, firstTextureUnit);
}

export class AtmosphericLighting implements LightingStage {
  readonly opts: Required<AtmosphericLightingOptions>;
  private gl!: GL;
  // ---- programs
  private pTrans!: Program;
  private pMs!: Program;
  private pSky!: Program;
  private pAp!: Program;
  private pAo!: Program;
  private pBlur!: Program;
  private pLight!: Program;
  private pSh!: Program;
  // ---- textures / targets
  transmittanceLut!: WebGLTexture;
  multiScatterLut!: WebGLTexture;
  skyViewLut!: WebGLTexture;
  apInscatter!: WebGLTexture;
  apTransmit!: WebGLTexture;
  shadowMap!: WebGLTexture;
  private fboTrans!: WebGLFramebuffer;
  private fboMs!: WebGLFramebuffer;
  private fboSky!: WebGLFramebuffer;
  private fboAp: WebGLFramebuffer[] = [];
  private fboShadow: WebGLFramebuffer[] = [];
  private aoA!: RenderTarget;
  private aoB!: RenderTarget;
  private skySH!: RenderTarget;
  private cloudShape: WebGLTexture | null = null;
  private skyMaxLod = 0;
  // ---- atmosphere state
  private medium: AtmoMedium = mediumFromVisibility(80_000);
  private lastVisibility = -1;
  private lutDirty = true;
  private moonE = [0, 0, 0];
  private tmp3 = [0, 0, 0];
  private ambient: AmbientResult = { skyClear: [0, 0, 0], skyOvercast: [0, 0, 0], overcast: 0 };
  private ambClear = new Float32Array(4);
  private ambOvercast = new Float32Array(4);
  private ambientFrame = -1000;
  private ambientSunY = -2;
  private ambientInit = false;
  // ---- uniform values
  private uAtmo = new Float32Array(4);
  private uSkyRef = new Float32Array(4);
  private uSunE = new Float32Array([SUN_E0[0], SUN_E0[1], SUN_E0[2], 0]);
  private uMoonE = new Float32Array(4);
  private uMedium = new Float32Array(4);
  private uSkyFloor = new Float32Array([NIGHT_FLOOR[0] / Math.PI * 0.5, NIGHT_FLOOR[1] / Math.PI * 0.5, NIGHT_FLOOR[2] / Math.PI * 0.5, 0]);
  private uStarRot = new Float32Array(9);
  private uWater = new Float32Array(4);
  private uWaterOrigin = new Float32Array(4);
  /** Water debug view (0 off; see the water block in shaders.ts). Usually set via terrain.waterDebug. */
  waterDebug = 0;
  private uFlags = new Float32Array(4);
  private uSkyParams = new Float32Array(4);
  private uCloudVol = new Float32Array(4);
  private uCloudVol2 = new Float32Array(4);
  private uBounce = new Float32Array([GROUND_ALBEDO[0], GROUND_ALBEDO[1], GROUND_ALBEDO[2], 1]);
  private uContact = new Float32Array(4);
  // ---- night: town skyglow + local (aircraft) lights
  /** Current skyglow seen from the camera (lobes, zenith glow, horizontal irradiance). */
  readonly skyglow: SkyglowResult = createSkyglow();
  /**
   * Upward irradiance (rgb) from town lights reaching a cloud base above the camera region – for the
   * cloud stage (night cloud undersides lit by the towns). 0 by day.
   */
  readonly cloudBaseGlow = new Float32Array(3);
  private glowPos = new Float64Array([NaN, NaN, NaN]);
  private glowSunY = -2;
  private uGlowLobes = new Float32Array(SKYGLOW_LOBES * 4);
  private uGlow = new Float32Array(4);
  private glowE = new Float32Array(3);
  private lights = createPackedLights();
  // ---- shadows
  private cascadeStates: CascadeState[] = [];
  private cascades: ShadowCascade[] = [];
  private cascadeList: ShadowCascade[] = [];
  private shadowMats = new Float32Array(64);
  private shadowParams = new Float32Array(16);
  private shadowLight = new Float32Array(4);
  private lastShadowKind = 0;
  private cascadeEverRendered = [false, false, false, false];
  private readonly depthClear = new Float32Array([1]);
  private readonly fwd = new Float64Array(3);

  constructor(opts: AtmosphericLightingOptions = {}) {
    this.opts = {
      shadowMapSize: opts.shadowMapSize ?? 2048,
      cascadeSplits: opts.cascadeSplits ?? [80, 1000, 10000, 80000],
      cascadeUpdateInterval: opts.cascadeUpdateInterval ?? [1, 1, 2, 4],
      shadows: opts.shadows ?? true,
      ssao: opts.ssao ?? true,
      ssaoIntensity: opts.ssaoIntensity ?? 1,
      ssaoMaxDistance: opts.ssaoMaxDistance ?? 30000,
      ssaoFarRadius: opts.ssaoFarRadius ?? 0.02,
      contactShadows: opts.contactShadows ?? true,
      contactShadowDistance: opts.contactShadowDistance ?? 150,
      contactShadowLength: opts.contactShadowLength ?? 0.03,
      contactShadowMaxLength: opts.contactShadowMaxLength ?? 2.5,
      bounceStrength: opts.bounceStrength ?? 1,
      cloudShadows: opts.cloudShadows ?? true,
      waterSSR: opts.waterSSR ?? true,
      skyLutSize: opts.skyLutSize ?? [256, 128],
      apMaxDistanceKm: opts.apMaxDistanceKm ?? 400,
      starBrightness: opts.starBrightness ?? 1,
      milkyWay: opts.milkyWay ?? 1.2,
      sunDiscScale: opts.sunDiscScale ?? 2500,
      moonDiscRadiance: opts.moonDiscRadiance ?? 1.5,
      skyglow: opts.skyglow ?? 1,
      skyglowOvercastGain: opts.skyglowOvercastGain ?? 2.5,
    };
  }

  init(engine: Engine) {
    const gl = (this.gl = engine.gl);
    const o = this.opts;
    const prog = (fs: string, label: string) => new Program(gl, FULLSCREEN_VS, fs, { label });
    this.pTrans = prog(TRANSMITTANCE_FS, 'atmo-transmittance');
    this.pMs = prog(MULTISCATTER_FS, 'atmo-multiscatter');
    this.pSky = prog(SKYVIEW_FS, 'atmo-skyview');
    this.pAp = prog(AERIAL_FS, 'atmo-aerial');
    this.pAo = prog(SSAO_FS, 'ssao');
    this.pBlur = prog(BLUR_FS, 'ssao-blur');
    this.pLight = prog(LIGHTING_FS, 'deferred-lighting');
    this.pSh = prog(SKYSH_FS, 'sky-sh');
    this.skySH = new RenderTarget(gl, gl.RGBA16F, 'nearest');
    this.skySH.resize(9, 1);
    if (o.cloudShadows) this.cloudShape = generateCloudShapeNoise(gl, CLOUD_SHAPE_SIZE);

    this.transmittanceLut = createTexture2D(gl, { width: 256, height: 64, internalFormat: gl.RGBA16F, filter: 'linear' });
    this.fboTrans = createFramebuffer(gl, [this.transmittanceLut]);
    this.multiScatterLut = createTexture2D(gl, { width: 32, height: 32, internalFormat: gl.RGBA16F, filter: 'linear' });
    this.fboMs = createFramebuffer(gl, [this.multiScatterLut]);
    const [sw, sh] = o.skyLutSize;
    this.skyViewLut = createTexture2D(gl, { width: sw, height: sh, internalFormat: gl.RGBA16F, filter: 'mipmap' });
    gl.bindTexture(gl.TEXTURE_2D, this.skyViewLut);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    this.skyMaxLod = Math.floor(Math.log2(Math.max(sw, sh)));
    this.fboSky = createFramebuffer(gl, [{ tex: this.skyViewLut, level: 0 }]);

    this.apInscatter = createTexture3D(gl, AP_SLICES, AP_SLICES, AP_SLICES, gl.RGBA16F, null, { filter: 'linear' });
    this.apTransmit = createTexture3D(gl, AP_SLICES, AP_SLICES, AP_SLICES, gl.RGBA16F, null, { filter: 'linear' });
    for (let k = 0; k < AP_SLICES; k++) {
      this.fboAp.push(createFramebuffer(gl, [{ tex: this.apInscatter, layer: k }, { tex: this.apTransmit, layer: k }]));
    }

    const size = o.shadowMapSize;
    this.shadowMap = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.shadowMap);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.DEPTH_COMPONENT32F, size, size, 4);
    applySampler(gl, gl.TEXTURE_2D_ARRAY, { filter: 'linear', compare: true });
    for (let i = 0; i < 4; i++) {
      const fbo = createFramebuffer(gl, [], { tex: this.shadowMap, layer: i });
      this.fboShadow.push(fbo);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.depthMask(true);
      gl.clearBufferfv(gl.DEPTH, 0, this.depthClear);
      this.cascadeStates.push(createCascadeState(size));
      this.cascades.push({ index: i, viewProj: new Float32Array(16), radius: 0, size });
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    this.aoA = new RenderTarget(gl, gl.R8, 'linear');
    this.aoB = new RenderTarget(gl, gl.R8, 'linear');
    this.aoA.resize(4, 4);
    this.aoB.resize(4, 4);
    this.lutDirty = true;
    active = this;
  }

  resize(width: number, height: number) {
    this.aoA.resize(Math.ceil(width / 2), Math.ceil(height / 2));
    this.aoB.resize(Math.ceil(width / 2), Math.ceil(height / 2));
  }

  // ======================================================================= prepare
  prepare(frame: FrameState): ShadowCascade[] {
    const env = frame.env, cam = frame.camera;
    const h = cam.position[1];
    if (this.lastVisibility < 0 || Math.abs(env.visibility - this.lastVisibility) > this.lastVisibility * 0.01) {
      mediumFromVisibility(env.visibility, this.medium);
      this.lastVisibility = env.visibility;
      this.lutDirty = true;
      this.ambientFrame = -1000;
    }
    const sunY = env.sunDir[1], moonY = env.moonDir[1];
    computeSunColor(env.sunColor, h, sunY, this.medium);
    moonIlluminance(this.moonE, env.moonPhase);
    lightTransmittance(this.tmp3, h, moonY, this.medium);
    env.moonColor[0] = this.moonE[0] * this.tmp3[0];
    env.moonColor[1] = this.moonE[1] * this.tmp3[1];
    env.moonColor[2] = this.moonE[2] * this.tmp3[2];

    // ---- ambient (CPU sky integration every few frames, smoothed)
    if (frame.frameIndex - this.ambientFrame >= 4 || Math.abs(sunY - this.ambientSunY) > 0.02) {
      computeAmbient(this.ambient, h, sunY, moonY, this.moonE, env.sunColor, env.cloudCoverage, env.precipitation, this.medium);
      this.ambientFrame = frame.frameIndex;
      this.ambientSunY = sunY;
    }
    this.updateSkyglow(cam.position, sunY);
    const k = this.ambientInit ? 0.25 : 1;
    this.ambientInit = true;
    const a = this.ambient, gE = this.glowE;
    const gOc = 1 + Math.max(0, this.opts.skyglowOvercastGain) * smoothstep(0.2, 1, env.cloudCoverage);
    for (let c = 0; c < 3; c++) {
      this.ambClear[c] += (a.skyClear[c] + gE[c] - this.ambClear[c]) * k;
      this.ambOvercast[c] += (a.skyOvercast[c] + gE[c] * gOc - this.ambOvercast[c]) * k;
      this.cloudBaseGlow[c] = gE[c] * gOc;
    }
    this.ambOvercast[3] += (a.overcast - this.ambOvercast[3]) * k;
    const top = Math.max(env.cloudTop, env.cloudBase + 1);
    const below = 1 - smoothstep(env.cloudBase, top, h);
    const oc = this.ambOvercast[3] * below;
    for (let c = 0; c < 3; c++) {
      const sky = this.ambClear[c] + (this.ambOvercast[c] - this.ambClear[c]) * oc;
      env.ambientSky[c] = sky;
      env.ambientGround[c] = GROUND_ALBEDO[c] * (env.sunColor[c] * Math.max(0, sunY) * (1 - 0.8 * oc) + env.moonColor[c] * Math.max(0, moonY) + sky);
    }

    // ---- uniform values shared by all atmosphere users
    const camR = cameraRadiusKm(h);
    this.uAtmo[0] = camR; this.uAtmo[1] = this.opts.apMaxDistanceKm; this.uAtmo[2] = AP_SLICES; this.uAtmo[3] = this.skyMaxLod;
    let rx = env.sunDir[0], rz = env.sunDir[2];
    const rl = Math.hypot(rx, rz);
    if (rl < 1e-5) { rx = 1; rz = 0; } else { rx /= rl; rz /= rl; }
    const cosBeta = Math.sqrt(Math.max(0, camR * camR - ATM_RG * ATM_RG)) / camR;
    const beta = Math.acos(Math.min(1, cosBeta));
    this.uSkyRef[0] = rx; this.uSkyRef[1] = rz; this.uSkyRef[2] = beta; this.uSkyRef[3] = Math.PI - beta;
    this.uMoonE[0] = this.moonE[0]; this.uMoonE[1] = this.moonE[1]; this.uMoonE[2] = this.moonE[2];
    this.uMedium[0] = this.medium.mieScat; this.uMedium[1] = this.medium.mieExt; this.uMedium[2] = 1 / this.medium.mieH; this.uMedium[3] = MIE_G;
    this.updateStarRotation(env.timeOfDay, env.dayOfYear);
    const ws = Math.hypot(env.wind[0], env.wind[2]);
    this.uWater[0] = ws * (1 + 0.3 * env.gustiness);
    this.uWater[1] = ws > 0.01 ? env.wind[0] / ws : 1;
    this.uWater[2] = ws > 0.01 ? env.wind[2] / ws : 0;
    this.uWater[3] = this.opts.waterSSR ? 1 : 0;
    this.uWaterOrigin[0] = cam.position[0] - Math.floor(cam.position[0] / 4096) * 4096;
    this.uWaterOrigin[1] = cam.position[2] - Math.floor(cam.position[2] / 4096) * 4096;
    this.uWaterOrigin[2] = this.waterDebug;
    // stars / Milky Way relative to the natural sky radiance: what the dark-adapted eye sees
    this.uSkyParams[0] = this.opts.starBrightness * STAR_CAL; this.uSkyParams[1] = (this.opts.milkyWay * NATURAL_SKY_LUM) / STAR_CAL;
    this.uSkyParams[2] = this.opts.sunDiscScale; this.uSkyParams[3] = this.opts.moonDiscRadiance;

    // ---- terrain bounce + contact shadows
    this.uBounce[3] = Math.max(0, this.opts.bounceStrength);
    this.uContact[0] = this.opts.contactShadows && this.opts.shadows ? this.opts.contactShadowDistance : 0;
    this.uContact[1] = this.opts.contactShadowLength;
    this.uContact[2] = Math.max(0.25, this.opts.contactShadowMaxLength);
    this.uContact[3] = bounceLitFraction(sunY);

    // ---- volumetric cloud shadows: mirror the cloud stage's density parameters
    this.updateCloudShadowParams(frame);

    // ---- shadow cascades
    return this.prepareCascades(frame);
  }

  private prepareCascades(frame: FrameState): ShadowCascade[] {
    const env = frame.env, cam = frame.camera;
    const list = this.cascadeList;
    list.length = 0;
    let kind = 0;
    let L: ArrayLike<number> = env.sunDir;
    if (this.opts.shadows) {
      if (env.sunDir[1] > -0.012) kind = 1;
      else if (env.moonDir[1] > 0.03 && env.moonPhase > 0.15) { kind = 2; L = env.moonDir; }
    }
    this.uFlags[0] = this.opts.ssao ? 1 : 0;
    this.uFlags[1] = kind === 2 ? 1 : 0;
    this.uFlags[2] = SUN_ANGULAR_RADIUS;
    this.uFlags[3] = MOON_ANGULAR_RADIUS;
    if (kind === 0) {
      this.shadowLight[3] = 0;
      for (let i = 0; i < 4; i++) this.shadowParams[i * 4 + 3] = 0;
      this.lastShadowKind = 0;
      return list;
    }
    const force = kind !== this.lastShadowKind;
    this.lastShadowKind = kind;
    this.shadowLight[0] = L[0]; this.shadowLight[1] = L[1]; this.shadowLight[2] = L[2]; this.shadowLight[3] = kind;
    // camera forward = -(third row of the view rotation)
    const v = cam.view;
    const fwd = this.fwd;
    fwd[0] = -v[2]; fwd[1] = -v[6]; fwd[2] = -v[10];
    const tanY = Math.tan(cam.fovY / 2), tanX = tanY * cam.aspect;
    const splits = this.opts.cascadeSplits, iv = this.opts.cascadeUpdateInterval;
    for (let i = 0; i < 4; i++) {
      const s = this.cascadeStates[i], c = this.cascades[i];
      const n = Math.max(1, iv[i] | 0);
      const due = force || !this.cascadeEverRendered[i] || frame.frameIndex % n === i % n;
      if (due) {
        fitCascade(s, {
          camPos: cam.position, forward: fwd, tanHalfX: tanX, tanHalfY: tanY,
          near: i === 0 ? 0 : splits[i - 1] * 0.8, far: splits[i], lightDir: L,
        });
        this.cascadeEverRendered[i] = true;
        list.push(c);
      }
      cascadeViewProj(c.viewProj, s, cam.position);
      const dx = s.center[0] - cam.position[0], dy = s.center[1] - cam.position[1], dz = s.center[2] - cam.position[2];
      c.radius = Math.hypot(dx, dy, dz) + s.radius;
      this.shadowMats.set(c.viewProj, i * 16);
      const p = i * 4;
      this.shadowParams[p] = cascadeTexelSize(s);
      this.shadowParams[p + 1] = cascadeDepthRange(s);
      this.shadowParams[p + 2] = 1 / s.size;
      this.shadowParams[p + 3] = 1;
    }
    return list;
  }

  /** Town skyglow from the camera position (recomputed after 250 m of movement or a sun change). */
  private updateSkyglow(pos: ArrayLike<number>, sunY: number) {
    const g = this.glowPos;
    const moved = !(Math.hypot(pos[0] - g[0], pos[2] - g[2]) < 250 && Math.abs(pos[1] - g[1]) < 100);
    if (moved || Math.abs(sunY - this.glowSunY) > 0.004) {
      computeSkyglow(this.skyglow, pos[0], pos[1], pos[2], sunY);
      g[0] = pos[0]; g[1] = pos[1]; g[2] = pos[2];
      this.glowSunY = sunY;
    }
    const m = Math.max(0, this.opts.skyglow);
    const sg = this.skyglow;
    for (let i = 0; i < SKYGLOW_LOBES; i++) {
      const lb = sg.lobes[i], o = i * 4;
      this.uGlowLobes[o] = lb.dx; this.uGlowLobes[o + 1] = lb.dz; this.uGlowLobes[o + 2] = lb.invTwoSigma2; this.uGlowLobes[o + 3] = lb.amp * m;
    }
    this.uGlow[0] = sg.iso * m; this.uGlow[1] = 1 / SKYGLOW_THETA0;
    for (let c = 0; c < 3; c++) this.glowE[c] = sg.irradiance[c] * m;
  }

  /**
   * Shape-noise origin, extinction, erosion and weather extent exactly as VolumetricClouds.render()
   * computes them (src/render/clouds/index.ts). The cloud stage's settings are read at runtime, so
   * tuning shapeTile / extinction / detailStrength there keeps the shadows in sync.
   */
  private updateCloudShadowParams(frame: FrameState) {
    const env = frame.env, cam = frame.camera;
    const cs = frame.engine.renderer.clouds as unknown as { settings?: Partial<CloudStageSettings> } | null;
    const st = cs?.settings;
    const active = !!this.cloudShape && !!cs && st?.enabled !== false;
    const tile = st?.shapeTile ?? CLOUD_DEFAULTS.shapeTile;
    const scale = 1 / tile;
    const t = frame.time;
    const frac = (x: number) => x - Math.floor(x);
    this.uCloudVol[0] = frac((cam.position[0] - env.wind[0] * t) * scale);
    this.uCloudVol[1] = frac((cam.position[1] - env.wind[1] * t) * scale);
    this.uCloudVol[2] = frac((cam.position[2] - env.wind[2] * t) * scale);
    this.uCloudVol[3] = scale;
    this.uCloudVol2[0] = st?.extinction ?? CLOUD_DEFAULTS.extinction;
    this.uCloudVol2[1] = active && env.cloudCoverage > 0.002 && env.cloudDensity > 0 ? 1 : active ? 0.75 : 0;
    // mean detail erosion: E[worleyFbm] ≈ 0.5 → remap(c, 0.5 * detailStrength, 1, 0, 1)
    this.uCloudVol2[2] = 0.5 * Math.min(0.9, Math.max(0, st?.detailStrength ?? CLOUD_DEFAULTS.detailStrength));
    this.uCloudVol2[3] = Math.min(160000, Math.max(40000, env.visibility * 1.3));
  }

  /** World direction -> equatorial frame (x → RA 0h, y → RA 6h, z → north celestial pole). */
  private updateStarRotation(timeOfDay: number, dayOfYear: number) {
    const ut = timeOfDay - 1; // CET
    const lstH = 6.6208 + 0.0657098 * dayOfYear + 1.00274 * ut + LON_DEG / 15;
    const th = ((lstH % 24) / 24) * 2 * Math.PI;
    const sl = Math.sin(LAT), cl = Math.cos(LAT);
    const P = [0, sl, -cl]; // north celestial pole (north = -Z)
    const S0 = [0, cl, sl]; // celestial equator on the meridian (south)
    const E = [1, 0, 0];
    const ct = Math.cos(th), st = Math.sin(th);
    const ex = [ct * S0[0] - st * E[0], ct * S0[1] - st * E[1], ct * S0[2] - st * E[2]];
    const ey = [st * S0[0] + ct * E[0], st * S0[1] + ct * E[1], st * S0[2] + ct * E[2]];
    const m = this.uStarRot;
    for (let j = 0; j < 3; j++) { m[j * 3] = ex[j]; m[j * 3 + 1] = ey[j]; m[j * 3 + 2] = P[j]; }
  }

  // ======================================================================= shadows
  beginCascade(_frame: FrameState, cascade: ShadowCascade) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboShadow[cascade.index]);
    gl.viewport(0, 0, cascade.size, cascade.size);
    gl.colorMask(false, false, false, false);
    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.clearBufferfv(gl.DEPTH, 0, this.depthClear);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.25, 1.0);
  }

  endCascades(_frame: FrameState) {
    const gl = this.gl;
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(0, 0);
    gl.colorMask(true, true, true, true);
  }

  // ======================================================================= uniforms
  /** See bindLightingUniforms(). */
  bindUniforms(p: Program, unit: number): number {
    const gl = this.gl;
    p.setTex('u_transmittanceLut', unit, this.transmittanceLut)
      .setTex('u_skyViewLut', unit + 1, this.skyViewLut)
      .setTex('u_apInscatterLut', unit + 2, this.apInscatter, gl.TEXTURE_3D)
      .setTex('u_apTransmitLut', unit + 3, this.apTransmit, gl.TEXTURE_3D)
      .setTex('u_shadowMap', unit + 4, this.shadowMap, gl.TEXTURE_2D_ARRAY);
    this.setAtmoUniforms(p);
    p.setMat4Array('u_shadowMat', this.shadowMats)
      .setFloatArray('u_shadowParams', this.shadowParams, 4)
      .set4fv('u_shadowLight', this.shadowLight);
    return unit + 5;
  }

  private setAtmoUniforms(p: Program) {
    p.set4fv('u_atmo', this.uAtmo).set4fv('u_atmoSkyRef', this.uSkyRef).set4fv('u_atmoSunE', this.uSunE)
      .set4fv('u_atmoMoonE', this.uMoonE).set4fv('u_atmoMedium', this.uMedium);
  }

  /** LUT passes: bind inputs on fixed units, never the texture being rendered to. */
  private bindLutInputs(p: Program, withTrans: boolean, withMs: boolean) {
    const gl = this.gl;
    p.setTex('u_transmittanceLut', 0, withTrans ? this.transmittanceLut : null)
      .setTex('u_skyViewLut', 1, null)
      .setTex('u_apInscatterLut', 2, null, gl.TEXTURE_3D)
      .setTex('u_apTransmitLut', 3, null, gl.TEXTURE_3D)
      .setTex('u_msLut', 4, withMs ? this.multiScatterLut : null);
    this.setAtmoUniforms(p);
  }

  // ======================================================================= render
  render(frame: FrameState, g: GBuffer, hdr: HdrTarget) {
    const gl = this.gl;
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);

    if (this.lutDirty) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboTrans);
      gl.viewport(0, 0, 256, 64);
      this.pTrans.use();
      this.bindLutInputs(this.pTrans, false, false);
      drawFullscreen(gl);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboMs);
      gl.viewport(0, 0, 32, 32);
      this.pMs.use();
      this.bindLutInputs(this.pMs, true, false);
      drawFullscreen(gl);
      this.lutDirty = false;
    }

    // sky-view LUT (every frame) + mips for glossy lookups
    const [sw, sh] = this.opts.skyLutSize;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboSky);
    gl.viewport(0, 0, sw, sh);
    this.pSky.use();
    this.bindLutInputs(this.pSky, true, true);
    this.pSky.set2f('u_size', sw, sh).set4fv('u_skyFloor', this.uSkyFloor)
      .set4fv('u_glow', this.uGlow).setFloatArray('u_glowLobe', this.uGlowLobes, 4);
    drawFullscreen(gl);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.skyViewLut);
    gl.generateMipmap(gl.TEXTURE_2D);

    // order-2 SH of the sky radiance (directional ambient), 9 texels
    this.skySH.bind();
    this.pSh.use();
    this.bindLutInputs(this.pSh, true, false);
    this.pSh.setTex('u_skyViewLut', 1, this.skyViewLut);
    drawFullscreen(gl);

    // aerial perspective froxels
    this.pAp.use();
    this.bindLutInputs(this.pAp, true, true);
    gl.viewport(0, 0, AP_SLICES, AP_SLICES);
    for (let k = 0; k < AP_SLICES; k++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboAp[k]);
      this.pAp.set1f('u_slice', k).set1i('u_steps', Math.min(24, 6 + k));
      drawFullscreen(gl);
    }

    // SSAO (half res) + bilateral blur
    if (this.opts.ssao) {
      this.aoA.bind();
      this.pAo.use()
        .setTex('u_depth', 0, g.depth).setTex('u_normal', 1, g.normal)
        .set4f('u_aoParams', this.opts.ssaoIntensity, this.opts.ssaoMaxDistance, 1, Math.max(0, this.opts.ssaoFarRadius));
      drawFullscreen(gl);
      this.aoB.bind();
      this.pBlur.use().setTex('u_src', 0, this.aoA.tex).setTex('u_depth', 1, g.depth).set2f('u_dir', 1 / this.aoA.width, 0);
      drawFullscreen(gl);
      this.aoA.bind();
      this.pBlur.setTex('u_src', 0, this.aoB.tex).set2f('u_dir', 0, 1 / this.aoA.height);
      drawFullscreen(gl);
    }

    // deferred shading → HDR
    gl.bindFramebuffer(gl.FRAMEBUFFER, hdr.fbo);
    gl.viewport(0, 0, hdr.width, hdr.height);
    const p = this.pLight.use();
    p.setTex('u_gAlbedo', 0, g.albedo).setTex('u_gNormal', 1, g.normal).setTex('u_gMaterial', 2, g.material)
      .setTex('u_gDepth', 3, g.depth).setTex('u_ssao', 4, this.aoA.tex);
    this.bindUniforms(p, 5);
    p.set4fv('u_ambClear', this.ambClear).set4fv('u_ambOvercast', this.ambOvercast).set4fv('u_nightFloor', this.uSkyFloor)
      .set4fv('u_skyParams', this.uSkyParams).set4fv('u_waterParams', this.uWater).set4fv('u_lightFlags', this.uFlags)
      .set4fv('u_waterOrigin', this.uWaterOrigin);
    p.setTex('u_skySH', 10, this.skySH.tex)
      .setTex('u_cloudShape', 11, this.cloudShape, gl.TEXTURE_3D)
      .set4fv('u_cloudVol', this.uCloudVol).set4fv('u_cloudVol2', this.uCloudVol2)
      .set4fv('u_bounce', this.uBounce).set4fv('u_contact', this.uContact);
    gl.uniformMatrix3fv(p.loc('u_starRot'), false, this.uStarRot);
    // local lights (aircraft landing / nav / strobe …), nearest to the camera
    const ll = packLocalLights(this.lights, frame.camera.position);
    p.set1i('u_llCount', ll.count);
    if (ll.count > 0) p.setFloatArray('u_llPos', ll.pos, 4).setFloatArray('u_llCol', ll.col, 4).setFloatArray('u_llDir', ll.dir, 4);
    drawFullscreen(gl);
  }

  dispose() {
    const gl = this.gl;
    if (!gl) return;
    for (const p of [this.pTrans, this.pMs, this.pSky, this.pAp, this.pAo, this.pBlur, this.pLight, this.pSh]) p.dispose();
    if (this.cloudShape) gl.deleteTexture(this.cloudShape);
    this.cloudShape = null;
    this.skySH.dispose();
    for (const t of [this.transmittanceLut, this.multiScatterLut, this.skyViewLut, this.apInscatter, this.apTransmit, this.shadowMap]) gl.deleteTexture(t);
    for (const f of [this.fboTrans, this.fboMs, this.fboSky, ...this.fboAp, ...this.fboShadow]) gl.deleteFramebuffer(f);
    this.aoA.dispose();
    this.aoB.dispose();
    if (active === this) active = null;
  }
}

function smoothstep(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Size of the cloud stage's base-shape noise (128^3, sampled at lod CV_LOD = 1 like its marcher). */
const CLOUD_SHAPE_SIZE = 128;
/** The subset of VolumetricClouds.settings the cloud shadow mirrors (read duck-typed at runtime). */
interface CloudStageSettings { enabled: boolean; shapeTile: number; extinction: number; detailStrength: number }
/** VolumetricClouds defaults (src/render/clouds/index.ts), used when the stage exposes no settings. */
const CLOUD_DEFAULTS: CloudStageSettings = { enabled: true, shapeTile: 7000, extinction: 0.04, detailStrength: 0.35 };

/**
 * Fraction of the surrounding terrain that is sunlit, for the directional bounce. Low sun: long
 * terrain shadows fill the valleys, but the slopes facing the sun (the ones that bounce onto
 * shaded faces) stay lit → never below 0.5.
 */
export function bounceLitFraction(sunY: number) {
  return 0.5 + 0.35 * smoothstep(0.02, 0.4, sunY);
}

/**
 * Regenerate the cloud stage's 3D base-shape noise (Perlin-Worley, NOISEGEN_FS mode 0 – the very
 * same generator, so the texture is identical at size 128) for the volumetric cloud shadows.
 * Restores framebuffer/viewport-independent state (caller sets them per pass anyway).
 */
function generateCloudShapeNoise(gl: GL, size: number): WebGLTexture {
  const prog = new Program(gl, FULLSCREEN_VS, NOISEGEN_FS, { label: 'lighting-cloudshape' });
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_3D, tex);
  gl.texStorage3D(gl.TEXTURE_3D, Math.log2(size) + 1, gl.RGBA8, size, size, size);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.REPEAT);
  gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
  gl.colorMask(true, true, true, true);
  const fbo = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
  prog.use().set1i('u_mode', 0);
  gl.viewport(0, 0, size, size);
  for (let layer = 0; layer < size; layer++) {
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, tex, 0, layer);
    prog.set1f('u_slice', (layer + 0.5) / size);
    drawFullscreen(gl);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(fbo);
  gl.bindTexture(gl.TEXTURE_3D, tex);
  gl.generateMipmap(gl.TEXTURE_3D);
  prog.dispose();
  return tex;
}
