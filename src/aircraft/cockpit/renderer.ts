// GPU side of one cockpit: meshes, static atlas texture, live display atlas (staggered canvas updates),
// HUD texture, and the draw calls for the shadow / G-buffer / transparent passes.
import { createTexture2D, Mesh, Program, type GL } from '../../core/gl';
import type { FrameState, ShadowCascade } from '../../engine/types';
import { VERTEX_BYTES, type MeshData } from '../lib/meshBuilder';
import { createCanvas, type CanvasLike, type Ctx2D } from './ctx';
import type { CockpitData } from './data';
import { drawHUD } from './displays/hud';
import type { CockpitDef } from './model';
import { PHOTOMETRY } from '../render/emission';
import { DisplayScheduler, type LightLevels } from './runtime';
import { COCKPIT_FS, COCKPIT_GLASS_FS, COCKPIT_SHADOW_FS, COCKPIT_SHADOW_VS, COCKPIT_VS, HUD_FS, MAX_COCKPIT_BONES } from './shaders';

function upload(gl: GL, d: MeshData): Mesh | null {
  if (!d.triangleCount) return null;
  return new Mesh(gl, [{
    data: d.vertices, stride: VERTEX_BYTES,
    attribs: [
      { loc: 0, size: 3, offset: 0 }, { loc: 1, size: 3, offset: 12 }, { loc: 2, size: 2, offset: 24 },
      { loc: 3, size: 3, offset: 32 }, { loc: 4, size: 4, offset: 44 }, { loc: 5, size: 1, offset: 60 },
    ],
  }], d.indices);
}

/** Programs shared by all cockpits. */
export class CockpitPrograms {
  readonly gbuf: Program;
  readonly glass: Program;
  readonly hud: Program;
  readonly shadow: Program;
  constructor(readonly gl: GL) {
    const o = (label: string) => ({ defines: { MAX_BONES: MAX_COCKPIT_BONES }, label });
    this.gbuf = new Program(gl, COCKPIT_VS, COCKPIT_FS, o('cockpit-gbuffer'));
    this.glass = new Program(gl, COCKPIT_VS, COCKPIT_GLASS_FS, o('cockpit-glass'));
    this.hud = new Program(gl, COCKPIT_VS, HUD_FS, o('cockpit-hud'));
    this.shadow = new Program(gl, COCKPIT_SHADOW_VS, COCKPIT_SHADOW_FS, o('cockpit-shadow'));
  }
  dispose() { this.gbuf.dispose(); this.glass.dispose(); this.hud.dispose(); this.shadow.dispose(); }
}

interface LiveDisplay { canvas: CanvasLike; ctx: Ctx2D; x: number; y: number }

export interface DrawParams {
  model: Float32Array;
  bones: Float32Array;
  lod: 'full' | 'low';
  light: LightLevels;
  /** Camera position in body coordinates (HUD). */
  camBody: [number, number, number];
}

export class CockpitGpu {
  readonly full: Mesh | null;
  readonly low: Mesh | null;
  readonly glass: Mesh | null;
  readonly hudMesh: Mesh | null;
  readonly staticTex: WebGLTexture;
  readonly displayTex: WebGLTexture;
  readonly hudTex: WebGLTexture | null;
  private live: (LiveDisplay | null)[];
  private hudCanvas: CanvasLike | null = null;
  private hudCtx: Ctx2D | null = null;
  private hudNext = 0;
  private sched: DisplayScheduler;
  private dueList: number[] = [];
  private floodArr = new Float32Array(16);
  /** Average canvas time per frame (ms, smoothed) – diagnostics. */
  canvasMs = 0;

  constructor(readonly gl: GL, readonly def: CockpitDef) {
    this.full = upload(gl, def.full.build());
    this.low = upload(gl, def.low.build());
    this.glass = upload(gl, def.glass.build());
    this.hudMesh = def.hudMesh ? upload(gl, def.hudMesh.build()) : null;
    // static atlas: paint once
    const sa = def.staticAtlas;
    const sc = createCanvas(sa.width, sa.height);
    const sctx = sc?.getContext('2d') ?? null;
    if (sctx) sa.paintAll(sctx);
    this.staticTex = createTexture2D(gl, {
      width: sa.width, height: sa.height, internalFormat: gl.SRGB8_ALPHA8,
      data: sc ? (sc as unknown as TexImageSource) : null, filter: 'mipmap', anisotropy: 8,
    });
    gl.bindTexture(gl.TEXTURE_2D, this.staticTex);
    gl.generateMipmap(gl.TEXTURE_2D);
    if (sc) { sc.width = 1; sc.height = 1; } // release the big canvas
    // display atlas (live)
    const da = def.displayAtlas;
    this.displayTex = createTexture2D(gl, { width: da.width, height: da.height, internalFormat: gl.SRGB8_ALPHA8, data: null, filter: 'mipmap', anisotropy: 4 });
    gl.bindTexture(gl.TEXTURE_2D, this.displayTex);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.live = def.displays.map((dd) => {
      const c = createCanvas(dd.rect.w, dd.rect.h);
      const ctx = c?.getContext('2d') ?? null;
      return c && ctx ? { canvas: c, ctx, x: dd.rect.x, y: dd.rect.y } : null;
    });
    this.sched = new DisplayScheduler(def.displays.map((d) => d.hz), 2);
    // HUD
    if (def.hud && this.hudMesh) {
      const n = def.hud.size;
      this.hudCanvas = createCanvas(n, n);
      this.hudCtx = this.hudCanvas?.getContext('2d') ?? null;
      this.hudTex = createTexture2D(gl, { width: n, height: n, internalFormat: gl.SRGB8_ALPHA8, data: null, filter: 'mipmap' });
      gl.bindTexture(gl.TEXTURE_2D, this.hudTex);
      gl.generateMipmap(gl.TEXTURE_2D);
    } else this.hudTex = null;
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  /** Repaint due displays (and the HUD) and upload them. Call once per frame while the full cockpit is shown. */
  updateDisplays(data: CockpitData, time: number, budgetMs = 1.2) {
    const gl = this.gl;
    const t0 = performance.now();
    let dirty = false;
    const due = this.sched.due(time, this.dueList);
    gl.bindTexture(gl.TEXTURE_2D, this.displayTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    for (let k = 0; k < due.length; k++) {
      const i = due[k];
      if (k > 0 && performance.now() - t0 > budgetMs) break;
      const lv = this.live[i], dd = this.def.displays[i];
      this.sched.done(i, time);
      if (!lv) continue;
      const ctx = lv.ctx;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      try { dd.paint(ctx, dd.rect.w, dd.rect.h, data); } catch (e) { if (!this.warned) { this.warned = true; console.warn('cockpit display', dd.name, e); } }
      ctx.restore();
      gl.texSubImage2D(gl.TEXTURE_2D, 0, lv.x, lv.y, gl.RGBA, gl.UNSIGNED_BYTE, lv.canvas as unknown as TexImageSource);
      dirty = true;
    }
    if (dirty) gl.generateMipmap(gl.TEXTURE_2D);
    // HUD (own texture, 25 Hz)
    if (this.hudCtx && this.hudTex && this.def.hud && time >= this.hudNext) {
      this.hudNext = Math.max(this.hudNext + 0.04, time + 0.02);
      const n = this.def.hud.size;
      this.hudCtx.save();
      try { drawHUD(this.hudCtx, n, n, data, this.def.hud.style); } catch (e) { if (!this.warned) { this.warned = true; console.warn('cockpit hud', e); } }
      this.hudCtx.restore();
      gl.bindTexture(gl.TEXTURE_2D, this.hudTex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.hudCanvas as unknown as TexImageSource);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    gl.bindTexture(gl.TEXTURE_2D, null);
    this.canvasMs += (performance.now() - t0 - this.canvasMs) * 0.05;
  }
  private warned = false;

  /** Force all displays to repaint on the next update (e.g. after re-entering the cockpit). */
  refreshAll() { this.sched.forceAll(); this.hudNext = 0; }

  renderShadow(P: CockpitPrograms, cascade: ShadowCascade, p: DrawParams, viewProj: Float32Array) {
    const mesh = p.lod === 'full' ? this.full : this.low;
    if (!mesh) return;
    const s = P.shadow.use();
    viewProj.set(cascade.viewProj);
    s.setMat4('u_shadowViewProj', viewProj).setMat4('u_model', p.model).setFloatArray('u_bones', p.bones, 4);
    mesh.draw();
  }

  renderGBuffer(P: CockpitPrograms, p: DrawParams) {
    const mesh = p.lod === 'full' ? this.full : this.low;
    if (!mesh) return;
    const d = this.def, L = p.light;
    const g = P.gbuf.use();
    g.setMat4('u_model', p.model).setFloatArray('u_bones', p.bones, 4);
    g.setTex('u_static', 0, this.staticTex).setTex('u_display', 1, this.displayTex);
    g.set4f('u_ao', d.ao[0], d.ao[1], d.ao[2], d.ao[3]);
    const ap = d.aoPlane;
    if (ap) {
      const n = ap.normal, l = Math.hypot(n[0], n[1], n[2]) || 1;
      g.set4f('u_aoPlane', n[0] / l, n[1] / l, n[2] / l, (n[0] * ap.point[0] + n[1] * ap.point[1] + n[2] * ap.point[2]) / l);
    } else g.set4f('u_aoPlane', 0, 0, 0, 0);
    g.set4f('u_light', L.back, L.flood, L.display, 1);
    g.set4f('u_light2', L.lamp, PHOTOMETRY.backlight, PHOTOMETRY.floodIrradiance, 0);
    g.set3fv('u_backColor', d.backlightColor).set3fv('u_floodColor', d.floodColor);
    const nf = Math.min(4, d.flood.length);
    this.floodArr.fill(0);
    for (let i = 0; i < nf; i++) { const f = d.flood[i]; this.floodArr.set([f[0], f[1], f[2], 0.9], i * 4); }
    g.setFloatArray('u_flood', this.floodArr, 4).set1i('u_floodCount', nf);
    mesh.draw();
  }

  renderTransparent(P: CockpitPrograms, p: DrawParams) {
    if (p.lod !== 'full') return;
    const gl = this.gl;
    const cull = gl.isEnabled(gl.CULL_FACE);
    gl.disable(gl.CULL_FACE);
    if (this.glass) {
      const g = P.glass.use();
      g.setMat4('u_model', p.model).setFloatArray('u_bones', p.bones, 4);
      g.set4f('u_glass', 0.35, p.light.back, 0, 0);
      this.glass.draw();
    }
    if (this.hudMesh && this.hudTex && this.def.hud) {
      const h = this.def.hud, st = h.style;
      const q = P.hud.use();
      q.setMat4('u_model', p.model).setFloatArray('u_bones', p.bones, 4);
      q.setTex('u_hud', 0, this.hudTex);
      q.set3f('u_camBody', p.camBody[0], p.camBody[1], p.camBody[2]);
      // h.brightness is relative (1 = nominal symbology radiance)
      q.set4f('u_hudP', st.tanHalf, st.depression, h.brightness * p.light.hud, 0.035);
      q.set3f('u_hudTint', 0.03, 0.05, 0.04);
      this.hudMesh.draw();
    }
    if (cull) gl.enable(gl.CULL_FACE);
  }

  dispose() {
    const gl = this.gl;
    this.full?.dispose(); this.low?.dispose(); this.glass?.dispose(); this.hudMesh?.dispose();
    gl.deleteTexture(this.staticTex); gl.deleteTexture(this.displayTex);
    if (this.hudTex) gl.deleteTexture(this.hudTex);
    for (const l of this.live) if (l) { l.canvas.width = 1; l.canvas.height = 1; }
    if (this.hudCanvas) { this.hudCanvas.width = 1; this.hudCanvas.height = 1; }
  }
}
