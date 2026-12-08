// SWISSIMAGE (EPSG:3857 XYZ JPEG) source tiles + reprojection into per-terrain-tile textures.
import { applySampler, drawFullscreen, FULLSCREEN_VS, Program, type GL } from '../../core/gl';
import { latToMercY, lonToMercX, mercYToLat } from '../../core/geo';
import { COMPOSE_FS } from './shaders';
import { IMAGERY_LUT_N, imageryTileUrl, SWISSIMAGE_URL, type ImageryPlan } from './tileMath';
import { cachedFetch } from '../hotspots/tileCache';

export { SWISSIMAGE_URL };
/** WGS84 bounding box of the SWISSIMAGE layer (capabilities); tiles outside are not requested. */
const COVER = { west: 5.140242, south: 45.398181, east: 11.47757, north: 48.230651 };

export enum SrcState { Idle, Loading, Decoded, Ready, Missing }

export interface SrcTile {
  z: number; x: number; y: number;
  state: SrcState;
  tex: WebGLTexture | null;
  bitmap: ImageBitmap | null;
  lastUsed: number;
  wanted: number;
  prio: number;
  retryAt: number;
  attempts: number;
  abort: AbortController | null;
}

export const SRC_TEX_BYTES = 256 * 256 * 4;
/** CPU thumbnails of uploaded source tiles (for groundColorAt): THUMB x THUMB sRGB RGBA, at most THUMB_MAX kept. */
export const THUMB = 16;
export const THUMB_MAX = 8192;   // 8192 x 1 KB = 8 MB

export class ImagerySource {
  readonly tiles = new Map<string, SrcTile>();
  active = 0;
  texCount = 0;
  private hostBackoffUntil = 0;
  private hostAttempts = 0;
  private decoded: SrcTile[] = [];
  private candidates: SrcTile[] = [];
  /** Tiles that answered 400/403/404: never requested again this session (survives bookkeeping cleanup). */
  private missing = new Set<string>();

  /** key -> THUMB x THUMB RGBA (sRGB bytes, row 0 = north); insertion order = LRU order. */
  private thumbs = new Map<string, Uint8ClampedArray>();
  private thumbZoom = new Uint32Array(21);
  private thumbCtx: OffscreenCanvasRenderingContext2D | null | undefined;

  constructor(private gl: GL, private url: string, public maxConcurrent: number, public maxTextures: number) {}

  /** Store a thumbnail (also used by tests). */
  addThumb(z: number, x: number, y: number, rgba: Uint8ClampedArray) {
    const k = `${z}/${x}/${y}`;
    if (this.thumbs.has(k)) this.thumbs.delete(k);
    else this.thumbZoom[z]++;
    this.thumbs.set(k, rgba);
    if (this.thumbs.size > THUMB_MAX) {
      const old = this.thumbs.keys().next().value as string;
      this.thumbs.delete(old);
      this.thumbZoom[+old.slice(0, old.indexOf('/'))]--;
    }
  }

  /**
   * Orthophoto colour (sRGB 0..1) at lon/lat from the finest thumbnail available there (no download, no GPU
   * readback; ~10-15 m resolution at the fine zooms). False when no imagery of that place was loaded.
   */
  colorAt(lonDeg: number, latDeg: number, out: [number, number, number]): boolean {
    const mx = lonToMercX(lonDeg), my = latToMercY(latDeg);
    for (let z = 20; z >= 0; z--) {
      if (!this.thumbZoom[z]) continue;
      const n = 2 ** z, fx = mx * n, fy = my * n;
      const tx = Math.floor(fx), ty = Math.floor(fy);
      const th = this.thumbs.get(`${z}/${tx}/${ty}`);
      if (!th) continue;
      const px = Math.min(THUMB - 1, Math.floor((fx - tx) * THUMB)), py = Math.min(THUMB - 1, Math.floor((fy - ty) * THUMB));
      const i = (py * THUMB + px) * 4;
      if (th[i + 3] < 128) continue;   // transparent edge of the layer
      out[0] = th[i] / 255; out[1] = th[i + 1] / 255; out[2] = th[i + 2] / 255;
      return true;
    }
    return false;
  }

  /** THUMB x THUMB copy of an (already resized) bitmap via a CPU 2D canvas (not a WebGL readback; ~0.05 ms). */
  private makeThumb(t: SrcTile, bmp: ImageBitmap) {
    if (this.thumbCtx === undefined) {
      try {
        this.thumbCtx = typeof OffscreenCanvas !== 'undefined'
          ? new OffscreenCanvas(THUMB, THUMB).getContext('2d', { willReadFrequently: true }) : null;
        if (this.thumbCtx) { this.thumbCtx.imageSmoothingEnabled = true; this.thumbCtx.imageSmoothingQuality = 'medium'; }
      } catch { this.thumbCtx = null; }
    }
    const c = this.thumbCtx;
    if (!c || this.thumbs.has(`${t.z}/${t.x}/${t.y}`)) return;
    try {
      c.clearRect(0, 0, THUMB, THUMB);
      c.drawImage(bmp, 0, 0, THUMB, THUMB);
      this.addThumb(t.z, t.x, t.y, c.getImageData(0, 0, THUMB, THUMB).data);
    } catch { /* no thumbnail */ }
  }

  get pendingUploads() { return this.decoded.length; }

  get(z: number, x: number, y: number): SrcTile {
    const k = `${z}/${x}/${y}`;
    let t = this.tiles.get(k);
    if (!t) {
      const n = 2 ** z;
      const west = (x / n) * 360 - 180, east = ((x + 1) / n) * 360 - 180;
      const north = mercYToLat(y / n), south = mercYToLat((y + 1) / n);
      const inside = west < COVER.east && east > COVER.west && south < COVER.north && north > COVER.south && z <= 20 && !this.missing.has(k);
      t = { z, x, y, state: inside ? SrcState.Idle : SrcState.Missing, tex: null, bitmap: null, lastUsed: 0, wanted: -1, prio: 0, retryAt: 0, attempts: 0, abort: null };
      this.tiles.set(k, t);
    }
    return t;
  }

  /** Mark a tile as needed this frame (higher prio = sooner). */
  want(t: SrcTile, prio: number, frame: number, now: number) {
    t.lastUsed = frame;
    if (t.wanted !== frame) { t.wanted = frame; t.prio = prio; if (t.state === SrcState.Idle && t.retryAt <= now) this.candidates.push(t); }
    else if (prio > t.prio) t.prio = prio;
  }

  /** Start fetches for the most important wanted tiles; abort stale ones. */
  pump(frame: number, now: number) {
    const c = this.candidates;
    if (now >= this.hostBackoffUntil && this.active < this.maxConcurrent && c.length) {
      c.sort((a, b) => b.prio - a.prio);
      for (let i = 0; i < c.length && this.active < this.maxConcurrent; i++) {
        if (c[i].state === SrcState.Idle) this.fetch(c[i]);
      }
    }
    c.length = 0;
    if (frame % 15 === 0) {
      for (const t of this.tiles.values()) {
        if (t.state === SrcState.Loading && t.abort && frame - t.wanted > 60) t.abort.abort();
      }
    }
  }

  private fetch(t: SrcTile) {
    t.state = SrcState.Loading;
    const ac = new AbortController();
    t.abort = ac;
    this.active++;
    const url = imageryTileUrl(this.url, t.z, t.x, t.y);
    cachedFetch(url, { signal: ac.signal, mode: 'cors', credentials: 'omit' })
      .then(async (res) => {
        if (res.status === 429 || res.status >= 500) { this.backoff(t, res.status === 429); return; }
        if (!res.ok) { t.state = SrcState.Missing; this.missing.add(`${t.z}/${t.x}/${t.y}`); return; } // 400/403/404: no tile
        const blob = await res.blob();
        const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
        // thumbnail for groundColorAt: resized by the browser's decoder (off the main thread), then a 16x16 copy
        if (t.z >= 10 && !ac.signal.aborted) {
          try {
            const small = await createImageBitmap(blob, { resizeWidth: THUMB, resizeHeight: THUMB, resizeQuality: 'medium', colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
            this.makeThumb(t, small);
            small.close();
          } catch { /* no thumbnail */ }
        }
        this.hostAttempts = 0;
        if (ac.signal.aborted) { bmp.close(); t.state = SrcState.Idle; return; }
        t.bitmap = bmp;
        t.state = SrcState.Decoded;
        this.decoded.push(t);
      })
      .catch(() => {
        // abort = not wanted any more: no failure, no backoff, immediately requestable again
        if (ac.signal.aborted) { t.state = SrcState.Idle; t.retryAt = 0; return; }
        this.backoff(t, false);
      })
      .finally(() => { this.active--; t.abort = null; });
  }

  private backoff(t: SrcTile, host: boolean) {
    t.attempts++;
    const now = performance.now();
    t.retryAt = now + Math.min(64, 2 ** t.attempts) * 1000 * (0.75 + Math.random() * 0.5);
    t.state = SrcState.Idle;
    if (host && now >= this.hostBackoffUntil) {
      // once per episode, max ~8 s (parallel 429s must not add up)
      this.hostAttempts = Math.min(3, this.hostAttempts + 1);
      this.hostBackoffUntil = now + 2 ** this.hostAttempts * 1000 * (0.75 + Math.random() * 0.5);
    }
  }

  /** Teleport: a running host backoff ends at `until` at the latest. */
  liftBackoff(until: number) {
    this.hostBackoffUntil = Math.min(this.hostBackoffUntil, until);
    this.hostAttempts = 0;
  }

  /**
   * Abort fetches nobody asked for during the last `maxAge` frames (after a teleport: everything of the old
   * place) and forget decoded bitmaps of that age that were not uploaded yet.
   */
  abortStale(frame: number, maxAge: number) {
    for (const t of this.tiles.values()) {
      if (frame - t.wanted <= maxAge) continue;
      if (t.state === SrcState.Loading && t.abort) t.abort.abort();
    }
    const d = this.decoded;
    let w = 0;
    for (let i = 0; i < d.length; i++) {
      const t = d[i];
      if (frame - t.wanted > maxAge) { t.bitmap?.close(); t.bitmap = null; if (t.state === SrcState.Decoded) t.state = SrcState.Idle; }
      else d[w++] = t;
    }
    d.length = w;
  }

  /**
   * Upload the most important decoded bitmap (highest `prio` = coarse + near first) to a texture. Bitmaps not
   * wanted for 2 s are dropped instead (no-op, returns false). Returns false when nothing was done.
   */
  uploadOne(frame = 0): boolean {
    const d = this.decoded;
    if (!d.length) return false;
    let bi = 0;
    for (let i = 1; i < d.length; i++) if (d[i].prio > d[bi].prio) bi = i;
    const t = d[bi];
    d[bi] = d[d.length - 1];
    d.pop();
    const gl = this.gl, bmp = t.bitmap;
    t.bitmap = null;
    if (!bmp || t.state !== SrcState.Decoded) { bmp?.close(); return false; }
    if (frame > 0 && frame - t.wanted > 120) { bmp.close(); t.state = SrcState.Idle; return false; }
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
    applySampler(gl, gl.TEXTURE_2D, { filter: 'linear', wrap: 'clamp' });
    bmp.close();
    t.tex = tex;
    t.state = SrcState.Ready;
    this.texCount++;
    return true;
  }

  /** Free least-recently used source textures above the cap (never ones used in the last frames). */
  evict(frame: number) {
    if (this.texCount <= this.maxTextures) return;
    const ready: SrcTile[] = [];
    for (const t of this.tiles.values()) if (t.state === SrcState.Ready && t.lastUsed < frame - 2) ready.push(t);
    ready.sort((a, b) => a.lastUsed - b.lastUsed);
    for (let i = 0; i < ready.length && this.texCount > this.maxTextures * 0.9; i++) {
      const t = ready[i];
      this.gl.deleteTexture(t.tex);
      t.tex = null;
      t.state = SrcState.Idle;
      t.attempts = 0;
      this.texCount--;
    }
    // drop bookkeeping of long-unused idle/missing entries
    if (this.tiles.size > 20000) {
      for (const [k, t] of this.tiles) if (t.state !== SrcState.Loading && t.state !== SrcState.Decoded && t.state !== SrcState.Ready && frame - t.lastUsed > 3600) this.tiles.delete(k);
    }
  }

  get gpuBytes() { return this.texCount * SRC_TEX_BYTES; }

  dispose() {
    for (const t of this.tiles.values()) {
      t.abort?.abort();
      if (t.tex) this.gl.deleteTexture(t.tex);
      t.bitmap?.close();
    }
    this.tiles.clear();
    this.thumbs.clear();
    this.thumbZoom.fill(0);
    this.texCount = 0;
  }
}

/** Renders the mercator source tiles of a plan into a mipmapped SRGB texture of the geographic tile. */
export class ImageryComposer {
  private prog: Program;
  private fbo: WebGLFramebuffer;
  constructor(private gl: GL, private anisotropy: number) {
    this.prog = new Program(gl, FULLSCREEN_VS, COMPOSE_FS, { label: 'terrain-imagery-compose' });
    this.fbo = gl.createFramebuffer()!;
  }

  /** Returns the texture + its byte size. `sources` are row-major (cols x rows), null = no data. */
  compose(plan: ImageryPlan, sources: (WebGLTexture | null)[]): { tex: WebGLTexture; bytes: number } {
    const gl = this.gl;
    const w = plan.texW, h = plan.texH;
    const levels = Math.floor(Math.log2(Math.max(w, h))) + 1;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, levels, gl.SRGB8_ALPHA8, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE); gl.disable(gl.SCISSOR_TEST);
    gl.colorMask(true, true, true, true);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
    const p = this.prog.use();
    p.setFloatArray('u_yLut', plan.yLut, 1);
    p.set2f('u_x', plan.xA, plan.xB);
    p.set2f('u_grid', plan.cols, plan.rows);
    for (let r = 0; r < plan.rows; r++) for (let c = 0; c < plan.cols; c++) {
      const s = sources[r * plan.cols + c];
      if (!s) continue;
      p.setTex('u_src', 0, s);
      p.set2f('u_cell', c, r);
      drawFullscreen(gl);
    }
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.generateMipmap(gl.TEXTURE_2D);
    applySampler(gl, gl.TEXTURE_2D, { filter: 'mipmap', wrap: 'clamp', anisotropy: this.anisotropy });
    gl.bindVertexArray(null);
    let bytes = 0;
    for (let l = 0, lw = w, lh = h; l < levels; l++, lw = Math.max(1, lw >> 1), lh = Math.max(1, lh >> 1)) bytes += lw * lh * 4;
    return { tex, bytes };
  }

  dispose() { this.prog.dispose(); this.gl.deleteFramebuffer(this.fbo); }
}

export { IMAGERY_LUT_N };
