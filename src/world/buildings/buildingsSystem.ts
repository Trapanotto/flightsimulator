// swissBUILDINGS3D (+ optional swissTLM3D bridges / cable cars) streamed as 3D Tiles 1.x b3dm with Draco,
// rendered into the deferred G-buffer with procedural facades / roofs / night windows.
import { Mesh, Program, type GL } from '../../core/gl';
import { aabbInFrustum, frustumPlanes } from '../../core/math';
import type { Engine } from '../../engine/engine';
import type { FrameState, ShadowCascade, System } from '../../engine/types';
import { BUILDING_FS, BUILDING_SHADOW_FS, BUILDING_SHADOW_VS, BUILDING_VS } from './shaders';
import { VERTEX_STRIDE, type TileGeometry } from './tileGeometry';
import { ContentKind, type ParsedTileset } from './tileset';
import { backoffMs, isMissingStatus, nextLodBias, resolveUri, screenSpaceError, selectEvictions } from './traversal';
import { BuildingsWorkerPool } from './workerPool';

export const BUILDINGS_TILESET_URL = 'https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/tileset.json';
export const TLM3D_TILESET_URL = 'https://3d.geo.admin.ch/ch.swisstopo.swisstlm3d.3d/v1/tileset.json';
const EARTH_R = 6_371_000;

export interface BuildingsOptions {
  /** Master switch (can be toggled at runtime via `enabled`). Default true. */
  enabled?: boolean;
  /** Maximum distance (m) at which tiles are loaded / drawn. Default 20000. */
  maxDistance?: number;
  /** Detail multiplier: the screen-space error threshold is `baseSSE / quality`. Default 1. */
  quality?: number;
  /** Base screen-space error threshold in px at quality 1. Default 14. */
  baseSSE?: number;
  /** GPU budget for tile meshes (MB). Default 400; enforced hard (adaptive LOD bias + eviction). Default 400. */
  gpuBudgetMB?: number;
  /** Concurrent HTTP requests. Default 6. */
  maxRequests?: number;
  /** Decode workers (default min(3, cores - 2)). */
  workers?: number;
  /** CPU time per frame spent uploading tiles to the GPU (ms). Default 2. */
  uploadBudgetMs?: number;
  /** Also stream swissTLM3D bridges + cable cars. Default true. */
  infrastructure?: boolean;
  /** Night-time lit windows. Default true. */
  nightWindows?: boolean;
  buildingsUrl?: string;
  infrastructureUrl?: string;
}

export interface BuildingsStats {
  tilesDrawn: number;
  triangles: number;
  tilesLoaded: number;
  nodesVisited: number;
  tilesetsLoaded: number;
  pendingRequests: number;
  pendingDecodes: number;
  pendingUploads: number;
  missingTiles: number;
  gpuBytes: number;
  errors: number;
}

const enum St { Unloaded, Loading, Decoding, Ready, Missing }

class Layer {
  root: TNode | null = null;
  loading = false;
  failed = false;
  retryAt = 0;
  attempts = 0;
  constructor(readonly name: string, readonly url: string, readonly infra: boolean) {}
}

class TilesetRec {
  lastUsed = 0;
  constructor(readonly url: string, readonly t: ParsedTileset, readonly infra: boolean) {}
}

class TNode {
  children: TNode[] | null = null;
  state = St.Unloaded;
  attempts = 0;
  retryAt = 0;
  abort: AbortController | null = null;
  /** External tileset: root node of the loaded subtree. */
  sub: TNode | null = null;
  // geometry (tile content)
  mesh: Mesh | null = null;
  pending: TileGeometry | null = null;
  readonly origin = new Float64Array(3);
  readonly gmin = new Float64Array(3);
  readonly gmax = new Float64Array(3);
  bytes = 0;
  tris = 0;
  // per-frame
  lastUsed = -1;
  /** Last frame this tile was actually in a draw list (parents hidden by ready children are not 'drawn'). */
  lastDrawn = -1;
  wanted = -1;
  prio = 0;
  dist = 0;
  constructor(readonly ts: TilesetRec, readonly idx: number) {}
  get kind(): ContentKind { return this.ts.t.contentKind[this.idx]; }
}

export class BuildingsSystem implements System {
  readonly name = 'buildings';
  enabled: boolean;
  maxDistance: number;
  quality: number;
  baseSSE: number;
  nightWindows: boolean;
  gpuBudget: number;
  maxRequests: number;
  uploadBudgetMs: number;
  readonly stats: BuildingsStats = {
    tilesDrawn: 0, triangles: 0, tilesLoaded: 0, nodesVisited: 0, tilesetsLoaded: 0, pendingRequests: 0,
    pendingDecodes: 0, pendingUploads: 0, missingTiles: 0, gpuBytes: 0, errors: 0,
  };

  private gl!: GL;
  private opts: BuildingsOptions;
  private pool: BuildingsWorkerPool | null = null;
  private prog!: Program;
  private progInfra!: Program;
  private shadowProg!: Program;
  private layers: Layer[] = [];
  private drawList: TNode[] = [];
  private drawInfra: TNode[] = [];
  private wantList: TNode[] = [];
  private uploads: TNode[] = [];
  private loadingSet = new Set<TNode>();
  private loadedTiles = new Set<TNode>();
  private extNodes = new Set<TNode>();
  private frame = 0;
  private selFrame = -1;
  private inflight = 0;
  private backoffUntil = 0;
  private backoffCount = 0;
  private gpuBytes = 0;
  private totalTsNodes = 0;
  private camPos = new Float64Array(3);
  private planes!: Float32Array;
  private shadowPlanes = new Float32Array(24);
  private vpH = 1080;
  private fovY = 1;
  private maxSSE = 12;
  /** Adaptive LOD bias (>= 1): rises while the GPU cache is over budget, relaxes when it has room. */
  private lodBias = 1;
  private missing = 0;
  private disposed = false;
  private byPrio = (a: TNode, b: TNode) => a.prio - b.prio;

  constructor(opts: BuildingsOptions = {}) {
    this.opts = opts;
    this.enabled = opts.enabled ?? true;
    this.maxDistance = opts.maxDistance ?? 20_000;
    this.quality = opts.quality ?? 1;
    this.baseSSE = opts.baseSSE ?? 14;
    this.nightWindows = opts.nightWindows ?? true;
    this.gpuBudget = (opts.gpuBudgetMB ?? 400) * 1024 * 1024;
    this.maxRequests = opts.maxRequests ?? 6;
    this.uploadBudgetMs = opts.uploadBudgetMs ?? 2;
  }

  // ================================================================ lifecycle
  init(engine: Engine) {
    const gl = (this.gl = engine.gl);
    this.prog = new Program(gl, BUILDING_VS, BUILDING_FS, { label: 'buildings' });
    this.progInfra = new Program(gl, BUILDING_VS, BUILDING_FS, { label: 'buildings-infra', defines: { INFRA: 1 } });
    this.shadowProg = new Program(gl, BUILDING_SHADOW_VS, BUILDING_SHADOW_FS, { label: 'buildings-shadow' });
    this.pool = new BuildingsWorkerPool(this.opts.workers);
    this.layers.push(new Layer('buildings', this.opts.buildingsUrl ?? BUILDINGS_TILESET_URL, false));
    if (this.opts.infrastructure ?? true) this.layers.push(new Layer('infrastructure', this.opts.infrastructureUrl ?? TLM3D_TILESET_URL, true));
  }

  dispose() {
    this.disposed = true;
    for (const n of this.loadingSet) n.abort?.abort();
    this.loadingSet.clear();
    for (const n of this.loadedTiles) { n.mesh?.dispose(); n.mesh = null; }
    this.loadedTiles.clear();
    this.pool?.dispose();
    this.pool = null;
    this.prog?.dispose(); this.progInfra?.dispose(); this.shadowProg?.dispose();
    this.drawList.length = this.drawInfra.length = this.wantList.length = this.uploads.length = 0;
    this.gpuBytes = 0;
  }

  // ================================================================ per frame
  update(f: FrameState) {
    if (this.disposed) return;
    this.frame = f.frameIndex;
    try {
      if (!this.enabled) { this.drawList.length = 0; this.drawInfra.length = 0; this.stats.tilesDrawn = this.stats.triangles = 0; return; }
      this.processUploads();
      for (const l of this.layers) if (!l.root && !l.loading && !l.failed && performance.now() >= l.retryAt) void this.loadLayer(l);
    } catch (e) { this.fail(e); }
  }

  private ensureSelection(f: FrameState) {
    if (this.selFrame === f.frameIndex) return;
    this.selFrame = f.frameIndex;
    this.frame = f.frameIndex;
    this.drawList.length = 0; this.drawInfra.length = 0; this.wantList.length = 0;
    this.stats.nodesVisited = 0;
    if (!this.enabled) return;
    try {
      const cam = f.camera;
      this.camPos[0] = cam.position[0]; this.camPos[1] = cam.position[1]; this.camPos[2] = cam.position[2];
      this.planes = cam.planes;
      this.vpH = f.height;
      this.fovY = cam.fovY;
      this.maxSSE = (this.baseSSE * this.lodBias) / Math.max(0.05, this.quality);
      for (const l of this.layers) if (l.root) this.visit(l.root, l);
      this.pumpRequests();
      if (this.frame % 20 === 0) this.abortStale();
      if (this.frame % 10 === 0) this.manageMemory();
      this.updateStats();
    } catch (e) { this.fail(e); }
  }

  renderGBuffer(f: FrameState) {
    if (this.disposed || !this.enabled || !this.prog) return;
    this.ensureSelection(f);
    if (this.drawList.length) this.drawTiles(this.prog, this.drawList, false);
    if (this.drawInfra.length) this.drawTiles(this.progInfra, this.drawInfra, true);
    this.gl.bindVertexArray(null);
  }

  private drawTiles(prog: Program, list: TNode[], noCull: boolean) {
    const gl = this.gl, cam = this.camPos;
    const p = prog.use();
    p.set4f('u_params', 1, this.nightWindows ? 1 : 0, 0, 0);
    const lOff = p.loc('u_tileOffset');
    if (noCull) gl.disable(gl.CULL_FACE);
    for (const n of list) {
      if (!n.mesh) continue;
      gl.uniform3f(lOff, n.origin[0] - cam[0], n.origin[1] - cam[1], n.origin[2] - cam[2]);
      n.mesh.draw();
    }
    if (noCull) { gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); }
  }

  renderShadow(f: FrameState, cascade: ShadowCascade) {
    if (this.disposed || !this.enabled || !this.shadowProg) return;
    this.ensureSelection(f);
    if (!this.drawList.length && !this.drawInfra.length) return;
    const gl = this.gl;
    frustumPlanes(this.shadowPlanes, cascade.viewProj);
    const p = this.shadowProg.use();
    p.setMat4('u_shadowViewProj', cascade.viewProj);
    const lOff = p.loc('u_tileOffset');
    this.drawShadowList(this.drawList, cascade, lOff);
    this.drawShadowList(this.drawInfra, cascade, lOff);
    gl.bindVertexArray(null);
  }

  private drawShadowList(list: TNode[], cascade: ShadowCascade, lOff: WebGLUniformLocation | null) {
    const pl = this.shadowPlanes, cam = this.camPos, gl = this.gl;
    const maxD = cascade.radius * 1.5;
    for (const n of list) {
      if (!n.mesh || n.dist > maxD + 200) continue;
      const x0 = n.gmin[0] - cam[0], y0 = n.gmin[1] - cam[1], z0 = n.gmin[2] - cam[2];
      const x1 = n.gmax[0] - cam[0], y1 = n.gmax[1] - cam[1], z1 = n.gmax[2] - cam[2];
      if (!aabbInFrustum(pl, x0, y0, z0, x1, y1, z1, true)) continue;
      gl.uniform3f(lOff, n.origin[0] - cam[0], n.origin[1] - cam[1], n.origin[2] - cam[2]);
      n.mesh.draw();
    }
  }

  // ================================================================ traversal
  /** Returns true when the subtree has everything it needs resident (used for REPLACE refinement). */
  private visit(n: TNode, layer: Layer): boolean {
    const t = n.ts.t, i = n.idx;
    const c = this.camPos;
    const o = i * 3;
    const x0 = t.bmin[o] - c[0], y0 = t.bmin[o + 1] - c[1], z0 = t.bmin[o + 2] - c[2];
    const x1 = t.bmax[o] - c[0], y1 = t.bmax[o + 1] - c[1], z1 = t.bmax[o + 2] - c[2];
    const dist = Math.hypot(x0 > 0 ? x0 : x1 < 0 ? -x1 : 0, y0 > 0 ? y0 : y1 < 0 ? -y1 : 0, z0 > 0 ? z0 : z1 < 0 ? -z1 : 0);
    n.dist = dist;
    if (dist > this.maxDistance) return true;
    // curvature only lowers geometry: extend the box down by the drop at its farthest corner
    const fx = Math.max(Math.abs(x0), Math.abs(x1)), fz = Math.max(Math.abs(z0), Math.abs(z1));
    const drop = (fx * fx + fz * fz) / (2 * EARTH_R);
    if (!aabbInFrustum(this.planes, x0, y0 - drop - 5, z0, x1, y1 + 5, z1, true)) return true;

    this.stats.nodesVisited++;
    n.lastUsed = this.frame; n.ts.lastUsed = this.frame;
    const kind = t.contentKind[i];
    const sse = screenSpaceError(t.geometricError[i], dist, this.vpH, this.fovY);

    if (kind === ContentKind.Tileset) {
      // External tileset reference: descend only when the parent asks for more detail than this node provides.
      if (sse <= this.maxSSE && i !== 0) return true;
      if (n.sub) { n.sub.lastUsed = this.frame; return this.visit(n.sub, layer); }
      this.want(n, dist);
      return false;
    }

    const nKids = t.childCount[i];
    const refine = nKids > 0 && sse > this.maxSSE;
    let kidsReady = true;
    if (refine) {
      const kids = this.kids(n);
      for (let k = 0; k < kids.length; k++) if (!this.visit(kids[k], layer)) kidsReady = false;
    }
    // The tile itself is only needed when it is drawn (no refinement) or as a fallback while its children load.
    // Parents hidden behind resident children are neither requested nor kept (see manageMemory).
    let ready = true;
    if (kind === ContentKind.Tile && n.state !== St.Missing && !(refine && kidsReady && !t.add[i])) {
      this.want(n, dist);
      ready = n.state === St.Ready;
    }
    if (kind === ContentKind.Tile && n.state === St.Ready && n.mesh) {
      // REPLACE: the parent is only hidden when every child has what it needs
      if (t.add[i] || !refine || !kidsReady) { n.lastDrawn = this.frame; (layer.infra ? this.drawInfra : this.drawList).push(n); }
    }
    return ready && kidsReady;
  }

  private kids(n: TNode): TNode[] {
    if (!n.children) {
      const t = n.ts.t, s = t.childStart[n.idx], cnt = t.childCount[n.idx];
      const ch = new Array<TNode>(cnt);
      for (let k = 0; k < cnt; k++) ch[k] = new TNode(n.ts, s + k);
      n.children = ch;
    }
    return n.children;
  }

  private want(n: TNode, dist: number) {
    n.wanted = this.frame;
    if (n.state === St.Unloaded && performance.now() >= n.retryAt) { n.prio = dist; this.wantList.push(n); }
  }

  private pumpRequests() {
    if (!this.wantList.length || !this.pool) return;
    const now = performance.now();
    if (now < this.backoffUntil) return;
    // admission control: no new tiles while the cache is full (they would only be evicted again)
    if (this.gpuBytes + this.uploads.length * 600_000 > this.gpuBudget * 1.05) return;
    this.wantList.sort(this.byPrio);
    // external tilesets are on the critical path: they go first
    for (let pass = 0; pass < 2; pass++) {
      for (const n of this.wantList) {
        if (this.inflight >= this.maxRequests) return;
        if (this.pool.pending > 10 || this.uploads.length > 24) return;
        if (n.state !== St.Unloaded) continue;
        const isTs = n.kind === ContentKind.Tileset;
        if (pass === 0 ? !isTs : isTs) continue;
        void this.fetchNode(n);
      }
    }
  }

  // ================================================================ network
  private async loadLayer(l: Layer) {
    l.loading = true;
    try {
      const buf = await this.fetchBuffer(l.url, null);
      if (this.disposed || !this.pool) return;
      const parsed = await this.pool.parseTileset(buf);
      this.totalTsNodes += parsed.count;
      this.stats.tilesetsLoaded++;
      l.root = new TNode(new TilesetRec(l.url, parsed, l.infra), 0);
    } catch (e) {
      l.attempts++;
      if (l.attempts >= 4 || (e as StatusError)?.status === 403 || (e as StatusError)?.status === 404) {
        l.failed = true;
        console.warn(`[buildings] layer "${l.name}" disabled: ${(e as Error)?.message}`);
      } else l.retryAt = performance.now() + backoffMs(l.attempts);
    } finally {
      l.loading = false;
    }
  }

  private async fetchBuffer(url: string, signal: AbortSignal | null): Promise<ArrayBuffer> {
    const res = await fetch(url, { signal, mode: 'cors', credentials: 'omit' });
    if (!res.ok) throw new StatusError(res.status, `HTTP ${res.status} for ${url}`);
    return res.arrayBuffer();
  }

  private async fetchNode(n: TNode) {
    const uri = n.ts.t.uri[n.idx];
    const url = resolveUri(n.ts.url, uri);
    if (!url) { n.state = St.Missing; return; }
    const isTs = n.kind === ContentKind.Tileset;
    n.state = St.Loading;
    n.abort = new AbortController();
    this.loadingSet.add(n);
    this.inflight++;
    let released = false;
    const release = () => { if (!released) { released = true; this.inflight--; } };
    try {
      const buf = await this.fetchBuffer(url, n.abort.signal);
      release();
      if (this.disposed || !this.pool) return;
      n.state = St.Decoding;
      this.backoffCount = 0;
      if (isTs) {
        const parsed = await this.pool.parseTileset(buf);
        this.totalTsNodes += parsed.count;
        this.stats.tilesetsLoaded++;
        n.sub = new TNode(new TilesetRec(url, parsed, n.ts.infra), 0);
        this.extNodes.add(n);
        n.state = St.Ready;
      } else {
        const geo = await this.pool.decodeTile(buf, n.ts.infra);
        if (this.disposed) return;
        n.pending = geo;
        this.uploads.push(n);
      }
      n.attempts = 0;
    } catch (e) {
      release();
      const status = (e as StatusError)?.status;
      if ((e as Error)?.name === 'AbortError') n.state = St.Unloaded;
      else if (status !== undefined && isMissingStatus(status)) { n.state = St.Missing; this.missing++; }
      else {
        n.attempts++;
        if (status === 429 || (status !== undefined && status >= 500)) {
          this.backoffUntil = performance.now() + backoffMs(++this.backoffCount);
        }
        if (n.attempts >= (status === undefined ? 3 : 6)) { n.state = St.Missing; this.missing++; }
        else { n.state = St.Unloaded; n.retryAt = performance.now() + backoffMs(n.attempts); }
        if (status === undefined) this.stats.errors++;
      }
    } finally {
      this.loadingSet.delete(n);
      n.abort = null;
    }
  }

  private abortStale() {
    for (const n of this.loadingSet) {
      if (n.state === St.Loading && n.wanted < this.frame - 40) n.abort?.abort();
    }
  }

  // ================================================================ GPU
  private processUploads() {
    if (!this.uploads.length) return;
    const gl = this.gl;
    const t0 = performance.now();
    while (this.uploads.length) {
      const n = this.uploads.shift()!;
      const geo = n.pending;
      n.pending = null;
      if (!geo || this.disposed) continue;
      n.mesh = new Mesh(gl, [{
        data: new Uint8Array(geo.vertexData),
        stride: VERTEX_STRIDE,
        attribs: [
          { loc: 0, size: 3, type: gl.FLOAT, offset: 0 },
          { loc: 1, size: 4, type: gl.BYTE, normalized: true, offset: 12 },
          { loc: 4, size: 4, type: gl.FLOAT, offset: 16 },
        ],
      }], geo.indexData, geo.indexData.length);
      n.origin.set(geo.origin); n.gmin.set(geo.min); n.gmax.set(geo.max);
      n.bytes = geo.vertexData.byteLength + geo.indexData.byteLength;
      n.tris = geo.triangleCount;
      this.gpuBytes += n.bytes;
      n.state = St.Ready;
      n.lastUsed = this.frame;
      n.lastDrawn = this.frame;
      this.loadedTiles.add(n);
      if (performance.now() - t0 > this.uploadBudgetMs) break;
    }
  }

  private manageMemory() {
    // adaptive LOD: coarser tile selection while the resident set is above ~90 % of the budget
    this.lodBias = nextLodBias(this.lodBias, this.gpuBytes, this.gpuBudget);
    for (const n of selectEvictions(this.loadedTiles, this.gpuBytes, this.gpuBudget, this.frame)) this.evict(n);
    if (this.totalTsNodes > 2_500_000) {
      for (const n of this.extNodes) {
        if (n.sub && n.sub.ts.lastUsed < this.frame - 1800) {
          this.totalTsNodes -= n.sub.ts.t.count;
          n.sub = null; n.state = St.Unloaded; this.extNodes.delete(n);
        }
      }
    }
  }

  private evict(n: TNode) {
    n.mesh?.dispose(); n.mesh = null;
    this.gpuBytes -= n.bytes; n.bytes = 0;
    n.state = St.Unloaded; n.retryAt = 0;
    this.loadedTiles.delete(n);
  }

  private updateStats() {
    const s = this.stats;
    s.tilesDrawn = this.drawList.length + this.drawInfra.length;
    let tris = 0;
    for (const n of this.drawList) tris += n.tris;
    for (const n of this.drawInfra) tris += n.tris;
    s.triangles = tris;
    s.tilesLoaded = this.loadedTiles.size;
    s.pendingRequests = this.inflight;
    s.pendingDecodes = this.pool?.pending ?? 0;
    s.pendingUploads = this.uploads.length;
    s.missingTiles = this.missing;
    s.gpuBytes = this.gpuBytes;
  }

  private fail(e: unknown) {
    this.stats.errors++;
    if (this.stats.errors <= 5) console.error('[buildings]', e);
  }
}

class StatusError extends Error {
  constructor(readonly status: number, msg: string) { super(msg); }
}
