// Frame pipeline: shadows → G-buffer → deferred lighting/sky → clouds → transparent → post.
import { createFramebuffer, createTexture2D, UBO_FRAME, type GL } from '../core/gl';
import { FRAME_UBO_FLOATS, FU } from './shaderlib';
import type { CloudStage, FrameState, GBuffer, HdrTarget, LightingStage, PostStage, System } from './types';
import type { Engine } from './engine';

export class Renderer {
  gbuffer!: GBuffer;
  hdr!: HdrTarget;
  lighting!: LightingStage;
  clouds: CloudStage | null = null;
  post!: PostStage;
  /** Render resolution = canvas pixels * renderScale. */
  renderScale = 1;
  private ubo: WebGLBuffer;
  private uboData = new Float32Array(FRAME_UBO_FLOATS);
  private stagesReady = false;
  private width = 0;
  private height = 0;

  constructor(readonly gl: GL) {
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('EXT_color_buffer_float is required');
    gl.getExtension('OES_texture_float_linear');
    gl.getExtension('EXT_float_blend');
    this.ubo = gl.createBuffer()!;
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.ubo);
    gl.bufferData(gl.UNIFORM_BUFFER, this.uboData.byteLength, gl.DYNAMIC_DRAW);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, UBO_FRAME, this.ubo);
  }

  async initStages(engine: Engine) {
    await this.lighting.init(engine);
    if (this.clouds) await this.clouds.init(engine);
    await this.post.init(engine);
    this.stagesReady = true;
    this.lighting.resize?.(this.width, this.height);
    this.clouds?.resize?.(this.width, this.height);
    this.post.resize?.(this.width, this.height);
  }

  /** (Re)create render targets. Returns true when the size changed. */
  resize(canvasW: number, canvasH: number): boolean {
    const gl = this.gl;
    const w = Math.max(8, Math.round(canvasW * this.renderScale));
    const h = Math.max(8, Math.round(canvasH * this.renderScale));
    if (w === this.width && h === this.height) return false;
    this.width = w; this.height = h;
    if (this.gbuffer) {
      for (const t of [this.gbuffer.albedo, this.gbuffer.normal, this.gbuffer.material, this.gbuffer.depth, this.hdr.color]) gl.deleteTexture(t);
      for (const f of [this.gbuffer.fbo, this.hdr.fbo, this.hdr.fboWithDepth]) gl.deleteFramebuffer(f);
    }
    const albedo = createTexture2D(gl, { width: w, height: h, internalFormat: gl.RGBA8, filter: 'nearest' });
    const normal = createTexture2D(gl, { width: w, height: h, internalFormat: gl.RGBA16F, filter: 'nearest' });
    const material = createTexture2D(gl, { width: w, height: h, internalFormat: gl.RGBA8, filter: 'nearest' });
    const depth = createTexture2D(gl, { width: w, height: h, internalFormat: gl.DEPTH_COMPONENT32F, filter: 'nearest' });
    this.gbuffer = { albedo, normal, material, depth, width: w, height: h, fbo: createFramebuffer(gl, [albedo, normal, material], depth) };
    const color = createTexture2D(gl, { width: w, height: h, internalFormat: gl.RGBA16F, filter: 'linear' });
    this.hdr = { color, width: w, height: h, fbo: createFramebuffer(gl, [color]), fboWithDepth: createFramebuffer(gl, [color], depth) };
    if (this.stagesReady) {
      this.lighting.resize?.(w, h);
      this.clouds?.resize?.(w, h);
      this.post.resize?.(w, h);
    }
    return true;
  }

  get renderWidth() { return this.width; }
  get renderHeight() { return this.height; }

  private uploadFrameUbo(f: FrameState) {
    const d = this.uboData, c = f.camera, e = f.env, gl = this.gl;
    d.set(c.viewProj, FU.viewProj); d.set(c.invViewProj, FU.invViewProj); d.set(c.view, FU.view); d.set(c.proj, FU.proj); d.set(c.prevViewProj, FU.prevViewProj);
    const s4 = (o: number, x: number, y: number, z: number, w: number) => { d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = w; };
    s4(FU.camPos, c.position[0], c.position[1], c.position[2], c.heightAboveGround);
    s4(FU.camDelta, c.prevPosition[0] - c.position[0], c.prevPosition[1] - c.position[1], c.prevPosition[2] - c.position[2], 0);
    s4(FU.sunDir, e.sunDir[0], e.sunDir[1], e.sunDir[2], Math.asin(Math.max(-1, Math.min(1, e.sunDir[1]))));
    s4(FU.sunColor, e.sunColor[0], e.sunColor[1], e.sunColor[2], Math.max(0, Math.min(1, e.sunDir[1] * 6 + 0.5)));
    s4(FU.moonDir, e.moonDir[0], e.moonDir[1], e.moonDir[2], e.moonPhase);
    s4(FU.moonColor, e.moonColor[0], e.moonColor[1], e.moonColor[2], 0);
    s4(FU.ambientSky, e.ambientSky[0], e.ambientSky[1], e.ambientSky[2], 0);
    s4(FU.ambientGround, e.ambientGround[0], e.ambientGround[1], e.ambientGround[2], 0);
    s4(FU.viewport, f.width, f.height, 1 / f.width, 1 / f.height);
    const ty = Math.tan(c.fovY / 2);
    s4(FU.projParams, ty * c.aspect, ty, c.near, c.far);
    s4(FU.time, f.time, f.dt, f.frameIndex, e.timeOfDay);
    s4(FU.weather, e.cloudCoverage, e.visibility, e.precipitation, e.turbulence);
    s4(FU.wind, e.wind[0], e.wind[1], e.wind[2], e.gustiness);
    s4(FU.clouds, e.cloudBase, e.cloudTop, e.cloudDensity, e.cirrus);
    s4(FU.season, e.snowLine, e.snowAmount, e.dayOfYear / 365, e.wetness);
    s4(FU.misc, e.exposure, 0, 0, 1 / Math.log2(c.far + 1));
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.ubo);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, d);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, UBO_FRAME, this.ubo);
  }

  render(frame: FrameState, systems: System[], canvasW: number, canvasH: number) {
    const gl = this.gl;
    const cascades = this.lighting.prepare(frame);
    this.uploadFrameUbo(frame);

    // ---- shadows
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    for (const c of cascades) {
      this.lighting.beginCascade(frame, c);
      for (const s of systems) s.renderShadow?.(frame, c);
    }
    this.lighting.endCascades?.(frame);

    // ---- G-buffer
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.gbuffer.fbo);
    gl.viewport(0, 0, this.width, this.height);
    gl.colorMask(true, true, true, true);
    gl.depthMask(true);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 1]);
    gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 1]);
    gl.clearBufferfv(gl.COLOR, 2, [0, 0, 0, 0]);
    gl.clearBufferfv(gl.DEPTH, 0, [1]);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.disable(gl.BLEND);
    for (const s of systems) {
      s.renderGBuffer?.(frame);
      // restore the contract state in case a system changed it
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.gbuffer.fbo);
      gl.viewport(0, 0, this.width, this.height);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS); gl.depthMask(true);
      gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.disable(gl.BLEND);
    }

    // ---- lighting + sky
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.depthMask(false);
    this.lighting.render(frame, this.gbuffer, this.hdr);

    // ---- clouds
    if (this.clouds) {
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.depthMask(false); gl.disable(gl.BLEND);
      this.clouds.render(frame, this.gbuffer, this.hdr);
    }

    // ---- transparent
    for (const s of systems) {
      if (!s.renderTransparent) continue;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.hdr.fboWithDepth);
      gl.viewport(0, 0, this.width, this.height);
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS); gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      s.renderTransparent(frame);
    }

    // ---- post
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND); gl.depthMask(false);
    this.post.render(frame, this.gbuffer, this.hdr, null, canvasW, canvasH);
    gl.depthMask(true);
    gl.bindVertexArray(null);
  }
}
