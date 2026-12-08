// HDR -> display: energy-conserving bloom (CoD AW mip chain, soft-knee limited in exposed units),
// auto exposure with eye adaptation, subtle local contrast, AgX tonemapping with a mid-tone contrast
// window and mid-tone-only saturation, grading, vignette, optional chromatic aberration, FXAA 3.11,
// Catmull-Rom upscale and RCAS sharpening. Curve math is mirrored (and unit-tested) in curves.ts.
//
// Tonemapper choice: AgX. Its log2 encoding + sigmoid rolls highlights smoothly to white along the
// "notorious six"-free path, so sunlit snow and bright sky/cloud desaturate gracefully instead of
// skewing hue (ACES fitted pushes bright blues to cyan and saturates sunset oranges/reds into
// clipping). A mild "look" (power/saturation) restores the punch AgX's base curve lacks.
import { drawFullscreen, FULLSCREEN_VS, Program, RenderTarget, type GL } from '../../core/gl';
import type { Engine } from '../../engine/engine';
import type { FrameState, GBuffer, HdrTarget, PostStage } from '../../engine/types';
import { NIGHT_LOOK, whiteBalanceMatrix } from './curves';
import { ADAPT_FS, DOWN_FS, FINAL_FS, FXAA_FS, LUM_FS, TONEMAP_FS, UP_FS, UPSCALE_FS } from './shaders';

export interface PostSettings {
  bloom: boolean;
  /** Energy-conserving blend weight of the bloom result (0..1). */
  bloomIntensity: number;
  /** 0..1 how much each coarser level spreads into the finer one (radius). */
  bloomScatter: number;
  /** Karis firefly suppression strength (scale on EXPOSED luminance, 0 = off). */
  bloomFireflyClamp: number;
  /** Bloom input soft knee: exposed luminance where the limiter starts (≈ AgX white is 2.9). */
  bloomKnee: number;
  /** Bloom input ceiling (exposed luminance): no pixel feeds the glow with more than this. */
  bloomMax: number;
  /** Local contrast strength (stops gained per stop of local detail, 0 = off). */
  localContrast: number;
  /** AgX mid-tone contrast (slope at middle grey; 1 = plain AgX). */
  midContrast: number;
  /** Width of the mid-tone contrast window in AgX log units (0.2 ≈ ±3.3 stops). */
  midContrastWidth: number;
  /** Exposure compensation in EV (stops). */
  exposureBias: number;
  autoExposure: boolean;
  /** Linear exposure used when autoExposure is false (multiplied by env.exposure and 2^bias). */
  manualExposure: number;
  /** Adaptation speeds (1/s) towards brighter / darker scenes. */
  adaptSpeedUp: number;
  adaptSpeedDown: number;
  /** Clamp of the metered average scene luminance (engine radiance units). */
  minLuminance: number;
  maxLuminance: number;
  /** exposure = key / avgLum^compensation (compensation < 1 keeps bright snow scenes bright). */
  exposureKey: number;
  exposureCompensation: number;
  /** Compensation power below the night knee (dark adaptation; > exposureCompensation lifts nights). */
  nightCompensation: number;
  /** Adapted log2 luminance below which the night compensation applies (≈ deep twilight). */
  nightKneeLog2: number;
  aa: boolean;
  /** RCAS sharpening 0 (off) .. 1 (max). */
  sharpen: number;
  /** 0..1 vignette strength. */
  vignette: number;
  chromaticAberration: boolean;
  /** Chromatic aberration offset in pixels at the screen corner. */
  chromaticAberrationAmount: number;
  /** AgX look: saturation (mid-tones only) and contrast (power). */
  saturation: number;
  contrast: number;
  /** Lift / gamma / gain per channel (display-linear). */
  lift: [number, number, number];
  gamma: [number, number, number];
  gain: [number, number, number];
  /** Dither amplitude in 8-bit LSBs (0 = off). */
  dither: number;
  /**
   * Exposure ceiling (linear). Dark adaptation: a moonless night (meter ≈ 3e-4) is exposed up to
   * here – ≈ 3.5 stops below day middle grey, silhouettes readable. Lamps are handled by the
   * percentile meter (ignored) and the night highlight compression, not by this ceiling.
   */
  maxExposure: number;
  /** Meter percentile band (weight fractions): average only between these (dark sky / lamps excluded). */
  meterLow: number;
  meterHigh: number;
  /** Night vision: max mesopic blend (rods: desaturated, Purkinje, slight blue), 0 = off. */
  scotopic: number;
  /** Adapted log2 luminance of full night vision / of none (twilight). */
  nightAdaptLow: number;
  nightAdaptHigh: number;
  /** Highlight slope (stops per stop above the knee) at full night: lamps keep their colour. */
  nightHighlightSlope: number;
  /** Highlight cap: the adapted luminance stays at most this many stops below the LINEAR scene mean. */
  highlightCapStops: number;
  /** Camera white balance: degree (0..1) of chromatic adaptation to the scene illuminant by day. */
  whiteBalance: number;
  /** Display-linear black point removed after the tone curve (0 = off). */
  blackPoint: number;
  /** Asynchronously read the adapted exposure back into `ev` / `exposure` (diagnostics only). */
  readbackExposure: boolean;
}

const BLOOM_LEVELS = 6;
const LUM_W = 64, LUM_H = 32;

export class PostProcessing implements PostStage {
  readonly settings: PostSettings = {
    bloom: true,
    bloomIntensity: 0.03,
    bloomScatter: 0.7,
    bloomFireflyClamp: 0.15,
    bloomKnee: 2.0,
    bloomMax: 8,
    localContrast: 0.12,
    midContrast: 1.2,
    midContrastWidth: 0.2,
    exposureBias: 0,
    autoExposure: true,
    manualExposure: 0.12,
    adaptSpeedUp: 4.0,
    adaptSpeedDown: 1.2,
    minLuminance: 1e-5,
    maxLuminance: 4000,
    exposureKey: 0.2,
    exposureCompensation: 0.75,
    nightCompensation: 0.9,
    nightKneeLog2: -7,
    aa: true,
    sharpen: 0.25,
    vignette: 0.22,
    chromaticAberration: false,
    chromaticAberrationAmount: 1.5,
    saturation: 1.25,
    contrast: 1.06,
    lift: [0, 0, 0],
    gamma: [1, 1, 1],
    gain: [1, 1, 1],
    dither: 1,
    maxExposure: 1500,
    meterLow: 0.3,
    meterHigh: 0.9,
    scotopic: NIGHT_LOOK.scotopic,
    nightAdaptLow: NIGHT_LOOK.low,
    nightAdaptHigh: NIGHT_LOOK.high,
    nightHighlightSlope: NIGHT_LOOK.highlightSlope,
    highlightCapStops: 3,
    whiteBalance: 0.85,
    blackPoint: 0.003,
    readbackExposure: false,
  };
  /** Adapted average scene luminance as log2 (engine radiance units); read back asynchronously. */
  ev = 0;
  /** Linear exposure multiplier currently applied by auto exposure (excl. env.exposure / bias). */
  exposure = 1;

  private gl!: GL;
  private ready = false;
  private width = 0;
  private height = 0;
  private progDown!: Program;
  private progUp!: Program;
  private progLum!: Program;
  private progAdapt!: Program;
  private progTone!: Program;
  private progFxaa!: Program;
  private progUpscale!: Program;
  private progFinal!: Program;
  private down: RenderTarget[] = [];
  private up: RenderTarget[] = [];
  private lum0!: RenderTarget;
  private adapt: RenderTarget[] = [];
  private adaptIndex = 0;
  private resetAdapt = true;
  private ldrA!: RenderTarget;
  private ldrB!: RenderTarget;
  private ldrOut!: RenderTarget;
  /** Readback ring: each PBO is written once, fenced, read once after its fence signalled, then reused. */
  private pbos: { buf: WebGLBuffer; fence: WebGLSync | null }[] = [];
  private readBuf = new Float32Array(4);
  private frameCount = 0;
  private lastNow = -1;
  private lastTod = NaN;
  private wbRow = new Array<number>(9).fill(0);
  private wbCol = new Float32Array(9);
  private illum = [1, 1, 1];

  init(engine: Engine) {
    const gl = (this.gl = engine.gl);
    const P = (fs: string, label: string) => new Program(gl, FULLSCREEN_VS, fs, { label });
    this.progDown = P(DOWN_FS, 'post-bloom-down');
    this.progUp = P(UP_FS, 'post-bloom-up');
    this.progLum = P(LUM_FS, 'post-lum');
    this.progAdapt = P(ADAPT_FS, 'post-adapt');
    this.progTone = P(TONEMAP_FS, 'post-tonemap');
    this.progFxaa = P(FXAA_FS, 'post-fxaa');
    this.progUpscale = P(UPSCALE_FS, 'post-upscale');
    this.progFinal = P(FINAL_FS, 'post-final');
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      this.down.push(new RenderTarget(gl, gl.RGBA16F, 'linear'));
      this.up.push(new RenderTarget(gl, gl.RGBA16F, 'linear'));
    }
    this.lum0 = new RenderTarget(gl, gl.RGBA32F, 'nearest'); this.lum0.resize(LUM_W, LUM_H);
    for (let i = 0; i < 2; i++) { const t = new RenderTarget(gl, gl.RGBA32F, 'nearest'); t.resize(1, 1); this.adapt.push(t); }
    this.ldrA = new RenderTarget(gl, gl.RGBA8, 'linear');
    this.ldrB = new RenderTarget(gl, gl.RGBA8, 'linear');
    this.ldrOut = new RenderTarget(gl, gl.RGBA8, 'linear');
    this.ready = true;
    if (this.width > 0) this.allocate();
  }

  resize(width: number, height: number) {
    this.width = width;
    this.height = height;
    if (this.ready) this.allocate();
  }

  private allocate() {
    let w = this.width, h = this.height;
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      w = Math.max(1, w >> 1); h = Math.max(1, h >> 1);
      this.down[i].resize(w, h);
      this.up[i].resize(w, h);
    }
    this.ldrA.resize(this.width, this.height);
    this.ldrB.resize(this.width, this.height);
  }

  private newPbo(): WebGLBuffer {
    const gl = this.gl;
    const buf = gl.createBuffer()!;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buf);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, 16, gl.STREAM_READ);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    return buf;
  }

  /** Collect finished readbacks (only after their fence signalled – never re-written before being read). */
  private pollReadback() {
    const gl = this.gl;
    for (const slot of this.pbos) {
      if (!slot.fence) continue;
      const st = gl.getSyncParameter(slot.fence, gl.SYNC_STATUS);
      if (st === gl.SIGNALED) {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, slot.buf);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.readBuf);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        gl.deleteSync(slot.fence);
        slot.fence = null;
        if (Number.isFinite(this.readBuf[0])) this.ev = this.readBuf[0];
        if (Number.isFinite(this.readBuf[1])) this.exposure = this.readBuf[1];
      }
    }
  }

  /** Queue a readback of the 1x1 adapt target (currently bound framebuffer) into a free PBO slot. */
  private queueReadback() {
    const gl = this.gl;
    let slot = this.pbos.find((p) => !p.fence);
    if (!slot) {
      if (this.pbos.length >= 3) return; // all in flight – skip, never overwrite an unread buffer
      slot = { buf: this.newPbo(), fence: null };
      this.pbos.push(slot);
    }
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, slot.buf);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    slot.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  }

  /** Scene illuminant at the camera (direct sun + sky) and the white-balance matrix for it. */
  private updateWhiteBalance(frame: FrameState) {
    const env = frame.env, s = this.settings;
    const sunY = env.sunDir[1];
    const cov = Math.min(1, Math.max(0, env.cloudCoverage));
    const direct = Math.max(0, sunY) * (1 - 0.75 * smooth(0.6, 1, cov));
    for (let c = 0; c < 3; c++) this.illum[c] = env.sunColor[c] * direct + env.ambientSky[c];
    // by day only: twilight blue hour and alpenglow keep their colour, nights stay moonlight-blue
    const degree = s.whiteBalance * smooth(0.05, 0.3, sunY);
    whiteBalanceMatrix(this.wbRow, this.illum, degree);
    const r = this.wbRow, m = this.wbCol;
    m[0] = r[0]; m[1] = r[3]; m[2] = r[6]; m[3] = r[1]; m[4] = r[4]; m[5] = r[7]; m[6] = r[2]; m[7] = r[5]; m[8] = r[8];
  }

  render(frame: FrameState, _g: GBuffer, hdr: HdrTarget, target: WebGLFramebuffer | null, outWidth: number, outHeight: number) {
    if (!this.ready) return;
    const gl = this.gl, s = this.settings;
    if (hdr.width !== this.width || hdr.height !== this.height) { this.width = hdr.width; this.height = hdr.height; this.allocate(); }
    this.pollReadback();
    // Eye adaptation runs on REAL time: frame.dt is 0 while the sim is paused (photo mode with the
    // time-of-day slider) and adaptation would freeze at the old exposure (black dusk / night).
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const realDt = this.lastNow < 0 ? 0 : Math.min(0.25, Math.max(0, (now - this.lastNow) / 1000));
    this.lastNow = now;
    // A jump of the time of day (slider, preset) → converge immediately.
    const tod = frame.env.timeOfDay;
    if (Number.isFinite(this.lastTod)) {
      let dTod = Math.abs(tod - this.lastTod);
      dTod = Math.min(dTod, 24 - dTod);
      if (dTod > 0.25) this.resetAdapt = true;
    }
    this.lastTod = tod;
    this.updateWhiteBalance(frame);
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.depthMask(false);
    gl.colorMask(true, true, true, true);

    // ---- bloom downsample chain (also feeds the exposure meter)
    let srcTex = hdr.color, srcW = hdr.width, srcH = hdr.height;
    const pd = this.progDown.use();
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      const t = this.down[i];
      t.bind();
      pd.setTex('u_src', 0, srcTex).set2f('u_texel', 1 / srcW, 1 / srcH).set1f('u_first', i === 0 ? 1 : 0);
      if (i === 0) {
        pd.setTex('u_adapt', 1, this.adapt[this.adaptIndex].tex)
          .set4f('u_expo', s.autoExposure ? 1 : 0, s.manualExposure, Math.pow(2, s.exposureBias), 0)
          .set4f('u_lim', Math.max(0.01, s.bloomKnee), Math.max(s.bloomKnee + 0.01, s.bloomMax), Math.max(0, s.bloomFireflyClamp), 0);
      }
      drawFullscreen(gl);
      srcTex = t.tex; srcW = t.width; srcH = t.height;
    }

    // ---- exposure metering + adaptation
    if (s.autoExposure) {
      this.lum0.bind();
      this.progLum.use().setTex('u_src', 0, this.down[Math.min(3, BLOOM_LEVELS - 1)].tex);
      drawFullscreen(gl);
      const prev = this.adapt[this.adaptIndex], next = this.adapt[1 - this.adaptIndex];
      next.bind();
      this.progAdapt.use()
        .setTex('u_lum', 0, this.lum0.tex)
        .setTex('u_prev', 1, prev.tex)
        .set4f('u_adapt', s.adaptSpeedUp, s.adaptSpeedDown, realDt, this.resetAdapt ? 1 : 0)
        .set4f('u_adapt2', Math.max(1e-4, s.maxExposure), Math.max(0, s.highlightCapStops),
          Math.min(0.95, Math.max(0, s.meterLow)), Math.min(1, Math.max(Math.min(0.95, Math.max(0, s.meterLow)) + 0.05, s.meterHigh)))
        .set4f('u_range', Math.log2(Math.max(1e-6, s.minLuminance)), Math.log2(Math.max(s.minLuminance * 1.001, s.maxLuminance)), s.exposureKey, s.exposureCompensation);
      gl.uniform2i(this.progAdapt.loc('u_lumSize'), LUM_W, LUM_H);
      gl.uniform4f(this.progAdapt.loc('u_adapt3'), Math.max(0, s.nightCompensation), s.nightKneeLog2, 0, 0);
      drawFullscreen(gl);
      this.adaptIndex = 1 - this.adaptIndex;
      this.resetAdapt = false;
      // optional async readback of the adapted value every 16 frames (no stall); `next` is still bound
      if (s.readbackExposure && (this.frameCount & 15) === 0) this.queueReadback();
    } else {
      this.resetAdapt = true;
      this.exposure = s.manualExposure;
    }

    // ---- bloom upsample chain: up[i] = lerp(down[i], tent(up[i+1]), scatter)
    const bloomOn = s.bloom && s.bloomIntensity > 0;
    if (bloomOn) {
      const pu = this.progUp.use();
      for (let i = BLOOM_LEVELS - 2; i >= 0; i--) {
        const low = i === BLOOM_LEVELS - 2 ? this.down[BLOOM_LEVELS - 1] : this.up[i + 1];
        const t = this.up[i];
        t.bind();
        pu.setTex('u_low', 0, low.tex).setTex('u_cur', 1, this.down[i].tex)
          .set2f('u_lowTexel', 1 / low.width, 1 / low.height).set1f('u_scatter', s.bloomScatter);
        drawFullscreen(gl);
      }
    }

    // ---- tonemap + grading -> ldrA (sRGB, luma in alpha)
    this.ldrA.bind();
    this.progTone.use()
      .setTex('u_hdr', 0, hdr.color)
      .setTex('u_bloom', 1, bloomOn ? this.up[0].tex : this.down[0].tex)
      .setTex('u_adapt', 2, this.adapt[this.adaptIndex].tex)
      .setTex('u_local', 3, this.down[Math.min(2, BLOOM_LEVELS - 1)].tex)
      .set4f('u_p3', Math.max(0, s.localContrast), Math.max(0.5, s.midContrast), Math.max(0.05, s.midContrastWidth), 0)
      .set4f('u_p0', bloomOn ? s.bloomIntensity : 0, Math.pow(2, s.exposureBias), s.autoExposure ? 1 : 0, s.manualExposure)
      .set4f('u_p1', s.vignette, s.chromaticAberration ? s.chromaticAberrationAmount : 0, s.saturation, s.contrast)
      .set4f('u_p2', s.dither, 1 / this.width, 1 / this.height, Math.min(0.05, Math.max(0, s.blackPoint)))
      .set4f('u_p4', Math.min(1, Math.max(0, s.scotopic)), s.nightAdaptLow, Math.max(s.nightAdaptLow + 0.1, s.nightAdaptHigh), Math.min(1, Math.max(0.1, s.nightHighlightSlope)))
      .set3fv('u_lift', s.lift).set3fv('u_gamma', s.gamma).set3fv('u_gain', s.gain);
    gl.uniformMatrix3fv(this.progTone.loc('u_wb'), false, this.wbCol);
    drawFullscreen(gl);
    let ldr = this.ldrA;

    // ---- FXAA
    if (s.aa) {
      this.ldrB.bind();
      this.progFxaa.use().setTex('u_tex', 0, ldr.tex).set2f('u_rcp', 1 / ldr.width, 1 / ldr.height);
      drawFullscreen(gl);
      ldr = this.ldrB;
    }

    // ---- upscale to output resolution (Catmull-Rom), then RCAS + write
    if (outWidth !== ldr.width || outHeight !== ldr.height) {
      this.ldrOut.resize(outWidth, outHeight);
      this.ldrOut.bind();
      this.progUpscale.use().setTex('u_src', 0, ldr.tex).set2f('u_srcSize', ldr.width, ldr.height);
      drawFullscreen(gl);
      ldr = this.ldrOut;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(0, 0, outWidth, outHeight);
    this.progFinal.use().setTex('u_src', 0, ldr.tex).set1f('u_sharp', Math.max(0, Math.min(1, s.sharpen)));
    drawFullscreen(gl);
    this.frameCount++;
  }

  dispose() {
    if (!this.ready) return;
    const gl = this.gl;
    for (const p of [this.progDown, this.progUp, this.progLum, this.progAdapt, this.progTone, this.progFxaa, this.progUpscale, this.progFinal]) p.dispose();
    for (const t of [...this.down, ...this.up, ...this.adapt, this.lum0, this.ldrA, this.ldrB, this.ldrOut]) t.dispose();
    for (const p of this.pbos) { if (p.fence) gl.deleteSync(p.fence); gl.deleteBuffer(p.buf); }
    this.pbos = [];
    this.ready = false;
  }
}

function smooth(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
