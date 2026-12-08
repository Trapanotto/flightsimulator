// Streaming quadtree LOD terrain over the swisstopo quantized-mesh pyramid with SWISSIMAGE
// orthophotos reprojected per tile. See docs/ARCHITECTURE.md and docs/swisstopo-api.md.
import { createTexture2D, Mesh, Program, type GL } from '../../core/gl';
import { wgs84ToWorld, worldToWgs84 } from '../../core/geo';
import { aabbInFrustum, frustumPlanes, type Vec3 } from '../../core/math';
import type { Engine } from '../../engine/engine';
import type { FrameState, ShadowCascade, System, TerrainQuery } from '../../engine/types';
import { createDetailTextures } from './detailTextures';
import { ImageryComposer, ImagerySource, SrcState, SWISSIMAGE_URL, type SrcTile } from './imagery';
import { SHADOW_FS, SHADOW_VS, TERRAIN_FS, TERRAIN_VS } from './shaders';
import {
  DEFAULT_TERRAIN_TEMPLATE, TERRAIN_LAYER_URL, terrainTileUrl,
  childCoords, coverageAvailability, inAvail, nominalGeometricError, parseLayerAvailability, planImagery, rectsIntersect,
  tileBounds, tileKey, TERRAIN_COVERAGE_URL,
  type AvailRect, type GeoRect, type ImageryPlan,
} from './tileMath';
import { cpuHeightLocal, VERTEX_STRIDE, type TileCpuData, type TileMeshData } from './tileMesh';
import type { TriHit } from './triGrid';
import { DecodePool } from './workerPool';
import { JobBudget, type JobKind } from './jobBudget';
import { cachedFetch } from '../hotspots/tileCache';
import { VectorTileService } from '../vector/service';
import { VectorWaterMaskProvider } from '../vector/waterMask';

export { TERRAIN_LAYER_URL };
const DEFAULT_TEMPLATE = DEFAULT_TERRAIN_TEMPLATE;

/** Coarsest level that is drawn (z0..z3 tiles are hemisphere-sized and are only used as tree structure). */
const MIN_LEVEL = 4;
/** Region of interest (degrees): nothing outside is requested or drawn. */
const ROI = { west: -3, south: 39, east: 19, north: 55 };
/** Levels up to this are resampled into a regular grid (the source meshes have 50+ km triangles). */
const RESAMPLE_MAX_LEVEL = 8;
const RESAMPLE_N = 33;
/** CPU mesh data is always kept below this level; above only near the camera/focus. */
const CPU_ALWAYS_BELOW = 10;
const EARTH_R = 6_371_000;

const enum St { Unloaded, Loading, Decoding, Ready, Missing }
const enum Img { None, Pending, Ready, Unavailable }

/** Coverage summary of one built water mask. */
export interface WaterMaskInfo {
  /** Fraction 0..1 of texels with known data. */
  known: number;
  /** Fraction 0..1 of texels known from the finest data. */
  fine: number;
  anyWater: boolean;
  /** Every texel known and fully water. */
  allWater: boolean;
}

/**
 * Authoritative water source (by default the swisstopo vector water polygons, see vector/waterMask.ts).
 * Rendering (per-tile masks) and physics (`isWater`) both use it; the built-in photo classification only
 * fills texels the provider does not know yet, and only conservatively.
 */
export interface WaterMaskProvider {
  /** Changes whenever new source data arrived. */
  readonly version: number;
  /** True when data intersecting the world rectangle arrived after `version`. */
  changedSince(version: number, minX: number, minZ: number, maxX: number, maxZ: number): boolean;
  /**
   * Rasterise the mask of a geographic tile into `out` (size*size RGBA8, row 0 = SOUTH, u = west->east):
   * R water coverage, G 255 = known, B shore distance 255*sqrt(min(d,160 m)/160 m) on water, A 255.
   */
  build(bounds: GeoRect, size: number, out: Uint8Array): WaterMaskInfo;
  /** Water at a world point: true/false, null when unknown. */
  isWater(x: number, z: number): boolean | null;
  /** Called once per frame with the camera position (e.g. to keep coarse coverage requested). */
  update?(camX: number, camZ: number, nowMs: number): void;
  dispose?(): void;
}

/** Water masks are built for tiles of these levels (deeper tiles use their level-15 ancestor's mask). */
const MASK_MIN_LEVEL = 9;
const MASK_MAX_LEVEL = 15;
/** Mask resolution: far / coarse tiles (z <= 12) 128 px without supersampling, near tiles 256 px. */
const maskSizeFor = (z: number) => (z <= 12 ? 128 : 256);
const MASK_MAX_BYTES = 256 * 256 * 4;
/** Masks beyond this distance are not built (no vector data is streamed that far). */
const MASK_MAX_DIST = 38_000;
/** Within this distance masks are rebuilt until fine (z14) data covers them completely. */
const MASK_FINE_DIST = 14_000;
const enum MK { None, Tex, Dry, Wet }
/** Ready tiles without CPU data get it (re-)decoded inside this distance (heightAt accuracy). */
const CPU_ACQUIRE_DIST = 6000;
/**
 * Wake foam coverage at the centre of a float track `behind` metres behind the craft at ground speed `sp` (m/s).
 * Mirror of wakeIntensity / the track profile in the terrain shader (keep both in sync).
 */
export function wakeFoamCentre(sp: number, behind: number): number {
  const ss = (e0: number, e1: number, x: number) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
  const I = ss(1, 3, sp) * Math.min((sp * sp * 1.25) / 484, 1);
  const age = behind / Math.max(sp, 0.1);
  const decay = Math.exp(-age / (1.2 + 1.6 * I));
  const hw = 0.35 + 0.6 * age;
  return I * decay * Math.min(1, 0.5 / hw);
}

/** localStorage key prefix of the persisted 403 tiles (versioned) and their lifetime. */
export const MISSING_PREFIX = 'fsim.terrain.missing.v2.';
const MISSING_TTL_MS = 3 * 24 * 3600 * 1000;

const mark = (name: string) => { try { performance.mark(name); } catch { /* unsupported */ } };
const measure = (name: string, start: string) => { try { if (start) performance.measure(name, start); } catch { /* unsupported */ } };

/** Backdrop disc under missing tiles (start-up, holes while loading): height (below the lowest Swiss terrain, 193 m). */
const BACKDROP_Y = 150;

/**
 * Polar grid (centre + `rings` rings of `segs` vertices, radius 30 m * 1.32^i up to ~300 km) in the terrain vertex
 * format (VERTEX_STRIDE 20: float3 position, snorm8x4 normal (w = 0), unorm16x2 uv), counter-clockwise seen from above.
 */
export function backdropGeometry(rings = 34, segs = 48): { vertexData: ArrayBuffer; indexData: Uint16Array } {
  const nv = 1 + rings * segs;
  const buf = new ArrayBuffer(nv * 20);
  const f = new Float32Array(buf), b = new Int8Array(buf);
  const put = (i: number, x: number, z: number) => {
    f[i * 5] = x; f[i * 5 + 1] = 0; f[i * 5 + 2] = z;
    b[i * 20 + 12] = 0; b[i * 20 + 13] = 127; b[i * 20 + 14] = 0; b[i * 20 + 15] = 0;
  };
  put(0, 0, 0);
  for (let r = 0; r < rings; r++) {
    const rad = 30 * 1.32 ** r;
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      put(1 + r * segs + s, rad * Math.cos(a), rad * Math.sin(a));
    }
  }
  const idx: number[] = [];
  const v = (r: number, s: number) => 1 + r * segs + (s % segs);
  for (let s = 0; s < segs; s++) idx.push(0, v(0, s + 1), v(0, s));
  for (let r = 0; r + 1 < rings; r++) {
    for (let s = 0; s < segs; s++) {
      idx.push(v(r, s), v(r, s + 1), v(r + 1, s + 1));
      idx.push(v(r, s), v(r + 1, s + 1), v(r + 1, s));
    }
  }
  return { vertexData: buf, indexData: new Uint16Array(idx) };
}
/** Wake trail: samples (must match u_trail[] in the shader), spacing (s) and lifetime (s). */
const WAKE_SAMPLES = 12;
const WAKE_SPACING = 0.75;
const WAKE_LIFE = 10;

/** The part of the player service the wake needs (sim/types.ts PlayerService, read structurally). */
interface WakeSource {
  state?: { position: ArrayLike<number>; velocity: ArrayLike<number>; onWater: boolean; floatImmersion: number };
  resetCount?: number;
}

export interface TerrainOptions {
  /** Target screen-space geometric error in pixels (lower = more detail). Default 2. */
  quality?: number;
  /** Max regular quadtree level (default 16; one more is allowed close to the ground). */
  maxLevel?: number;
  /** GPU memory budget for meshes + imagery + masks (MB). Default 480. */
  gpuBudgetMB?: number;
  /** Concurrent terrain / imagery HTTP requests in steady flight. Default 8 / 8 (doubled while loading). */
  maxRequests?: number;
  maxImageryRequests?: number;
  /** CPU time per frame for GPU uploads + imagery composition in steady flight (ms). Default 4. */
  uploadBudgetMs?: number;
  /** The same while loading (start, teleport, placement pending): the screen shows a load indicator. Default 14. */
  loadingBudgetMs?: number;
  /** Decode workers (default min(4, cores - 1)). */
  workers?: number;
  /** Mercator zoom offset relative to the terrain level (2 = 2 columns of 256 px tiles). Default 2. */
  imageryZoomOffset?: number;
  maxImageryZoom?: number;
  /** Composed imagery texture width (px). Default 512. */
  textureWidth?: number;
  anisotropy?: number;
  layerUrl?: string;
  imageryUrl?: string;
}

export class Node {
  readonly b: GeoRect;
  children: Node[] | null = null;
  state = St.Unloaded;
  attempts = 0;
  retryAt = 0;
  abort: AbortController | null = null;
  // geometry
  mesh: Mesh | null = null;
  pendingMesh: TileMeshData | null = null;
  readonly origin = new Float64Array(3);
  readonly wmin = new Float64Array(3);
  readonly wmax = new Float64Array(3);
  minH: number;
  maxH: number;
  geomErr: number;
  /** LOD error weight from the relief (height range / horizontal size): steep tiles refine earlier. */
  reliefK = 1;
  leaf = false;
  available: AvailRect[][] | null = null;
  cpu: TileCpuData | null = null;
  /** Number of descendants holding CPU data. */
  cpuDesc = 0;
  meshBytes = 0;
  cpuBytes = 0;
  tris = 0;
  // per-frame bookkeeping
  touched = -1;
  wanted = -1;
  prio = 0;
  refined = false;
  visFrame = -1;
  vis = false;
  dist = 0;
  cpuKeep = -1;
  // imagery
  plan: ImageryPlan | null = null;
  img: WebGLTexture | null = null;
  imgBytes = 0;
  imgState = Img.None;
  imgQueued = false;
  /** Last frame this tile's mesh or imagery (also as a coarse fallback for descendants) was drawn. */
  drawn = -1;
  /** Frame it was put on the imagery job list (dedupe of fallback requests). */
  imgJob = -1;
  // water mask (see WaterMaskProvider)
  mask: WebGLTexture | null = null;
  maskKind = MK.None;
  /** A build was done at least once. */
  maskBuilt = false;
  maskVer = -1;
  maskKnown = 0;
  maskFine = 0;
  maskTime = -1e9;
  maskQueued = -1;
  maskPrio = 0;
  // CPU data re-acquisition (tiles decoded far away without CPU data)
  cpuPending = false;
  cpuWanted = -1;

  constructor(readonly z: number, readonly x: number, readonly y: number, readonly parent: Node | null) {
    this.b = tileBounds(z, x, y);
    this.minH = parent ? parent.minH : -500;
    this.maxH = parent ? parent.maxH : 4900;
    this.geomErr = nominalGeometricError(z);
    if (z >= MIN_LEVEL) this.approxBounds();
  }

  /** Conservative world AABB before the tile is loaded: projected rectangle + parent height range. */
  approxBounds() {
    const b = this.b, p = [0, 0, 0];
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let j = 0; j <= 2; j++) for (let i = 0; i <= 2; i++) {
      wgs84ToWorld(b.west + (i / 2) * (b.east - b.west), b.south + (j / 2) * (b.north - b.south), 0, p);
      x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[2]); z1 = Math.max(z1, p[2]);
    }
    const mx = (x1 - x0) * 0.01, mz = (z1 - z0) * 0.01;
    this.wmin[0] = x0 - mx; this.wmax[0] = x1 + mx;
    this.wmin[2] = z0 - mz; this.wmax[2] = z1 + mz;
    this.wmin[1] = this.minH; this.wmax[1] = this.maxH;
    this.origin[0] = (x0 + x1) / 2; this.origin[1] = (this.minH + this.maxH) / 2; this.origin[2] = (z0 + z1) / 2;
  }
}

export interface TerrainStats {
  tilesDrawn: number;
  triangles: number;
  tilesLoaded: number;
  pendingRequests: number;
  pendingDecodes: number;
  pendingUploads: number;
  pendingImagery: number;
  imageryTextures: number;
  sourceTextures: number;
  gpuBytes: number;
  cpuBytes: number;
  deepestLevel: number;
  /** Longest single main-thread job (ms) during the last ~2 s, and frames whose jobs exceeded 1.5x the budget. */
  longestJobMs: number;
  framesOverBudget: number;
  /** Main-thread job budget of the last frame (ms) and whether the loading phase is active. */
  jobBudgetMs: number;
  loading: boolean;
}

export class TerrainSystem implements System, TerrainQuery {
  readonly name = 'terrain';
  /** Target screen-space error in px (lower = more detail). */
  quality: number;
  maxLevel: number;
  gpuBudget: number;
  /** Steady-flight main-thread job budget (ms/frame); see `jobBudgetMs` for the adaptive value actually used. */
  uploadBudgetMs: number;
  /** Job budget while loading (start, teleport / focus jump, placement pending). */
  loadingBudgetMs: number;
  maxRequests: number;
  /** True while in the loading phase (bigger budgets, more concurrent requests). */
  loading = true;
  /** Budget (ms) used by the last frame's jobs. */
  jobBudgetMs = 4;
  /** Close-range detail strength (0 disables detail normals/albedo). */
  detailStrength = 1;
  /** Distance (m) over which close-range detail fades out. */
  detailRange = 2500;
  /** Baked-shadow lift amount 0..1. */
  deshadow = 0.3;
  /** Orthophoto -> albedo scale. */
  albedoScale = 0.9;
  /** Strength 0..1 of the built-in (photo-based) water classification used where no vector data is known yet. */
  waterDetection = 1;
  /**
   * Water debug view, forwarded to the lighting pass: 0 normal, 1 wave normal only, 2 no SSR, 3 no capillary chop,
   * 4 no Kelvin waves, 5 reconstructed world position (1 m / 10 cm bands), 6 flat normal (no waves), 7 no glitter.
   */
  waterDebug = 0;
  /** Terrain debug view: 0 off, 1 steep (r) / rock (g) / scree (b) weights, 2 no detail normals, 3 photo only. */
  debugView = 0;
  private dbgSent = 0;
  /** Not implemented (kept for the debug API). */
  wireframe = false;
  readonly stats: TerrainStats = {
    tilesDrawn: 0, triangles: 0, tilesLoaded: 0, pendingRequests: 0, pendingDecodes: 0, pendingUploads: 0,
    pendingImagery: 0, imageryTextures: 0, sourceTextures: 0, gpuBytes: 0, cpuBytes: 0, deepestLevel: 0,
    longestJobMs: 0, framesOverBudget: 0, jobBudgetMs: 0, loading: true,
  };

  private gl!: GL;
  private engine!: Engine;
  private opts: TerrainOptions;
  private template = DEFAULT_TEMPLATE;
  private baseUrl: string;
  private pool: DecodePool | null = null;
  private imagery!: ImagerySource;
  private composer!: ImageryComposer;
  private prog!: Program;
  private progMasked!: Program;
  private shadowProg!: Program;
  private shadowProgMasked!: Program;
  private rockTex!: WebGLTexture;
  private groundTex!: WebGLTexture;
  private dummyTex!: WebGLTexture;
  private roots: Node[] = [];
  private loaded = new Set<Node>();
  private uploads: Node[] = [];
  private composeQueue: Node[] = [];
  private maskJobs: Node[] = [];
  private maskBuf = new Uint8Array(MASK_MAX_BYTES);
  private maskBytes = 0;
  private reqs: Node[] = [];
  /** Tiles that answered 403/404 (or were corrupt): never requested again this session. */
  private missingKeys = new Set<number>();
  /** `available` of the coverage manifest (index = level), null until loaded / when unavailable. */
  private coverage: AvailRect[][] | null = null;
  private cpuJobs: Node[] = [];
  private cpuActive = 0;
  private imgJobs: Node[] = [];
  private drawList: Node[] = [];
  private maskList: Node[] = [];
  private maskBits = new Map<Node, number>();
  private frame = -1;
  private selFrame = -1;
  private activeFetches = 0;
  private hostBackoffUntil = 0;
  private hostAttempts = 0;
  private sseK = 1;
  private camPos = new Float64Array(3);
  private planes!: Float32Array;
  private shadowPlanes = new Float32Array(24);
  private progressDone = 0;
  private progressTotal = 0;
  private _progress = 0;
  private focus = new Float64Array(3);
  private hasFocus = false;
  private waterProvider: WaterMaskProvider | null = null;
  /** Provider created automatically from the engine's 'vector' service (until setWaterMaskProvider is called). */
  private ownProvider: VectorWaterMaskProvider | null = null;
  private waterExplicit = false;
  private meshBytes = 0;
  private imgBytes = 0;
  private cpuBytes = 0;
  private lastH: Node | null = null;
  private hit: TriHit = { tri: 0, w0: 0, w1: 0, w2: 0 };
  private byDist = (a: Node, b: Node) => a.dist - b.dist;
  private byPrio = (a: Node, b: Node) => b.prio - a.prio;
  private byImgPrio = (a: Node, b: Node) => (a.z - b.z) || (a.dist - b.dist);
  private disposed = false;
  // seaplane wake (see updateWake / wakeFoamAt in the terrain shader)
  private wakeTrail: Array<{ x: number; z: number; t: number; sp: number }> = [];
  private wakeSpray = 0;
  private wakePos = new Float64Array(3);
  private wakeVel = new Float64Array(3);
  private wakeImm = 0;
  private wakeOn = false;
  private wakeTime = 0;
  private wakeReset = 0;
  private uTrail = new Float32Array(WAKE_SAMPLES * 4);

  constructor(opts: TerrainOptions = {}) {
    this.opts = opts;
    this.quality = opts.quality ?? 2;
    this.maxLevel = opts.maxLevel ?? 16;
    this.gpuBudget = (opts.gpuBudgetMB ?? 480) * 1024 * 1024;
    this.uploadBudgetMs = opts.uploadBudgetMs ?? 4;
    this.loadingBudgetMs = opts.loadingBudgetMs ?? 14;
    this.maxRequests = opts.maxRequests ?? 8;
    const lu = opts.layerUrl ?? TERRAIN_LAYER_URL;
    this.baseUrl = lu.slice(0, lu.lastIndexOf('/') + 1);
  }

  // ================================================================ lifecycle
  async init(engine: Engine) {
    this.engine = engine;
    const gl = (this.gl = engine.gl);
    engine.terrain = this;
    this.prog = new Program(gl, TERRAIN_VS, TERRAIN_FS, { label: 'terrain' });
    this.progMasked = new Program(gl, TERRAIN_VS, TERRAIN_FS, { label: 'terrain-masked', defines: { QUAD_MASK: 1 } });
    this.shadowProg = new Program(gl, SHADOW_VS, SHADOW_FS, { label: 'terrain-shadow' });
    this.shadowProgMasked = new Program(gl, SHADOW_VS, SHADOW_FS, { label: 'terrain-shadow-masked', defines: { QUAD_MASK: 1 } });
    const d = createDetailTextures(gl);
    this.rockTex = d.rock; this.groundTex = d.ground;
    this.dummyTex = createTexture2D(gl, { width: 1, height: 1, data: new Uint8Array([0, 0, 0, 0]) });
    // source tiles are only a cache in front of the composition: 320 x 256 KB = 80 MB
    this.imagery = new ImagerySource(gl, this.opts.imageryUrl ?? SWISSIMAGE_URL, this.opts.maxImageryRequests ?? 8, 320);
    this.composer = new ImageryComposer(gl, this.opts.anisotropy ?? 16);
    this.pool = new DecodePool(this.opts.workers);
    this.roots = [new Node(0, 0, 0, null), new Node(0, 1, 0, null)];
    // the coverage manifest is large: never block start-up on it (region box until it arrives)
    void this.loadCoverage();
    await this.resolveTemplate();
    this.loadMissing();
    mark('terrain:init-done');
  }

  // ---- 403 tiles remembered across sessions (the template's publication is part of the key)
  private missingStoreKey() { return MISSING_PREFIX + (this.template.split('/')[0] || 'v'); }
  private loadMissing() {
    try {
      const ls = globalThis.localStorage;
      if (!ls) return;
      // one-time cleanup: unversioned keys of earlier builds may hold entries that were not real 403s
      for (let i = ls.length - 1; i >= 0; i--) {
        const k = ls.key(i);
        if (k && k.startsWith('fsim.terrain.missing.') && !k.startsWith(MISSING_PREFIX)) ls.removeItem(k);
      }
      const raw = ls.getItem(this.missingStoreKey());
      if (!raw) return;
      const j = JSON.parse(raw) as { t?: number; keys?: unknown };
      // entries expire (a tile published later, or a 403 that was a temporary block, must come back)
      if (typeof j.t !== 'number' || Date.now() - j.t > MISSING_TTL_MS || !Array.isArray(j.keys)) { ls.removeItem(this.missingStoreKey()); return; }
      for (const k of j.keys) if (typeof k === 'number') this.missingKeys.add(k);
      this.missingSince = j.t;
    } catch { /* no storage / corrupt */ }
  }
  private missingSince = 0;
  private missingDirty = false;
  private saveMissing() {
    if (!this.missingDirty) return;
    this.missingDirty = false;
    try {
      const all = Array.from(this.missingKeys);
      if (!this.missingSince) this.missingSince = Date.now();
      globalThis.localStorage?.setItem(this.missingStoreKey(), JSON.stringify({ t: this.missingSince, keys: all.slice(-8000) }));
    } catch { /* quota / no storage */ }
  }
  private denyWindowStart = 0;
  private denyCount = 0;
  private markMissing(n: Node) {
    n.state = St.Missing;
    this.missingKeys.add(tileKey(n.z, n.x, n.y));
    this.missingDirty = true;
  }

  /** Coverage manifest (levels 5..10 carry no availability metadata of their own): avoids probing with 403s. */
  private async loadCoverage() {
    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 4000);
      const res = await cachedFetch(TERRAIN_COVERAGE_URL, { signal: ac.signal, mode: 'cors', credentials: 'omit' });
      clearTimeout(timer);
      if (!res.ok) return;
      this.coverage = parseLayerAvailability(await res.json());
      // tiles created before the manifest arrived: apply it now (no 403 probing for them either)
      const walk = (n: Node) => {
        if (n.state === St.Unloaded && n.z >= MIN_LEVEL && this.availability(n) === false) n.state = St.Missing;
        n.children?.forEach(walk);
      };
      this.roots.forEach(walk);
    } catch { /* region box only */ }
  }

  private async resolveTemplate() {
    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 4000);
      const res = await fetch(this.opts.layerUrl ?? TERRAIN_LAYER_URL, { signal: ac.signal, mode: 'cors', credentials: 'omit' });
      clearTimeout(timer);
      if (!res.ok) return;
      const j = (await res.json()) as { tiles?: string[]; version?: string };
      const t = j.tiles?.[0];
      if (typeof t === 'string' && t.includes('{z}')) this.template = t.replace('{version}', j.version ?? '1');
    } catch { /* keep default template */ }
  }

  private tileUrl(z: number, x: number, y: number) {
    return terrainTileUrl(this.template, this.baseUrl, z, x, y);
  }

  dispose() {
    this.disposed = true;
    const walk = (n: Node) => { this.unloadNode(n); n.abort?.abort(); n.children?.forEach(walk); };
    this.roots.forEach(walk);
    this.pool?.dispose();
    this.imagery?.dispose();
    this.composer?.dispose();
    this.ownProvider?.dispose();
    this.ownProvider = null;
    this.prog?.dispose(); this.progMasked?.dispose(); this.shadowProg?.dispose();
    this.backdrop?.dispose(); this.backdrop = null; this.shadowProgMasked?.dispose();
    if (this.gl) { this.gl.deleteTexture(this.rockTex); this.gl.deleteTexture(this.groundTex); this.gl.deleteTexture(this.dummyTex); }
    if (this.engine?.terrain === this) this.engine.terrain = null;
  }

  // ================================================================ public API
  get loadProgress() { return this._progress; }

  setFocus(x: number, y: number, z: number) {
    this.focus[0] = x; this.focus[1] = y; this.focus[2] = z;
    this.hasFocus = true;
  }
  clearFocus() { this.hasFocus = false; }

  /**
   * Set the authoritative water source. By default the terrain wires itself to the engine's 'vector' service
   * (swisstopo water polygons); calling this overrides that (null = photo classification only, not recommended).
   */
  setWaterMaskProvider(p: WaterMaskProvider | null) {
    this.waterExplicit = true;
    this.useWaterProvider(p);
  }

  private useWaterProvider(p: WaterMaskProvider | null) {
    if (p === this.waterProvider) return;
    if (this.ownProvider && this.ownProvider !== p) { this.ownProvider.dispose(); this.ownProvider = null; }
    this.waterProvider = p;
    for (const n of this.loaded) this.dropMask(n);
    this.maskJobs.length = 0;
  }

  private dropMask(n: Node) {
    if (n.mask && this.gl) { this.gl.deleteTexture(n.mask); this.maskBytes -= maskSizeFor(n.z) ** 2 * 4; }
    n.mask = null;
    n.maskKind = MK.None; n.maskBuilt = false; n.maskVer = -1; n.maskKnown = 0; n.maskFine = 0; n.maskTime = -1e9;
  }

  /** Auto-wiring: use the engine's vector tile service as water source once it exists. */
  private autoWireWater() {
    if (this.waterExplicit || this.waterProvider) return;
    const svc = this.engine?.services.get('vector');
    if (svc instanceof VectorTileService) {
      const p = new VectorWaterMaskProvider(svc);
      this.useWaterProvider(p);
      this.ownProvider = p;
    }
  }

  /**
   * Orthophoto ground colour (sRGB 0..1) at a world point from the already decoded SWISSIMAGE tiles (finest level
   * loaded there; small CPU thumbnails, ~10-15 m resolution); null when no imagery of that place is loaded.
   */
  groundColorAt(x: number, z: number): [number, number, number] | null {
    if (!this.imagery) return null;
    const g = worldToWgs84(x, 0, z);
    const out: [number, number, number] = [0, 0, 0];
    return this.imagery.colorAt(g[0], g[1], out) ? out : null;
  }

  heightAt(x: number, z: number): number | null {
    const n = this.locate(x, z);
    if (!n) return null;
    const c = n.cpu!, h = this.hit, i = c.idx;
    return c.pos[i[h.tri * 3] * 3 + 1] * h.w0 + c.pos[i[h.tri * 3 + 1] * 3 + 1] * h.w1 + c.pos[i[h.tri * 3 + 2] * 3 + 1] * h.w2 + n.origin[1];
  }

  normalAt(x: number, z: number, out: Vec3): Vec3 | null {
    const n = this.locate(x, z);
    if (!n) return null;
    const c = n.cpu!, t = this.hit.tri, p = c.pos;
    const a = c.idx[t * 3] * 3, b = c.idx[t * 3 + 1] * 3, d = c.idx[t * 3 + 2] * 3;
    const e1x = p[b] - p[a], e1y = p[b + 1] - p[a + 1], e1z = p[b + 2] - p[a + 2];
    const e2x = p[d] - p[a], e2y = p[d + 1] - p[a + 1], e2z = p[d + 2] - p[a + 2];
    let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const l = Math.hypot(nx, ny, nz) || 1;
    out[0] = nx / l; out[1] = ny / l; out[2] = nz / l;
    return out;
  }

  /**
   * Water at a world point. Answered from the water provider (vector polygons, identical to what the masks
   * show). Without any data at the point it returns false (conservative: never water on airports, rail yards
   * or towns because of a guess); only when no provider exists at all the legacy geometric guess is used.
   */
  isWater(x: number, z: number): boolean {
    const p = this.waterProvider;
    if (p) return p.isWater(x, z) ?? false;
    return this.isWaterGeometric(x, z);
  }

  /** Unknown (null) when the water provider has no data at the point yet. */
  isWaterKnown(x: number, z: number): boolean | null {
    return this.waterProvider ? this.waterProvider.isWater(x, z) : this.isWaterGeometric(x, z);
  }

  /** Legacy guess: the point lies on a large, perfectly flat triangle (lakes in quantized-mesh). */
  private isWaterGeometric(x: number, z: number): boolean {
    const n = this.locate(x, z);
    if (!n) return false;
    const c = n.cpu!, t = this.hit.tri, p = c.pos;
    const a = c.idx[t * 3] * 3, b = c.idx[t * 3 + 1] * 3, d = c.idx[t * 3 + 2] * 3;
    if (Math.abs(p[a + 1] - p[b + 1]) > 1e-3 || Math.abs(p[a + 1] - p[d + 1]) > 1e-3) return false;
    const area = Math.abs((p[b] - p[a]) * (p[d + 2] - p[a + 2]) - (p[d] - p[a]) * (p[b + 2] - p[a + 2])) * 0.5;
    return area > 3000;
  }

  /** Finest node with CPU data containing world (x, z); sets this.hit. */
  private locate(x: number, z: number): Node | null {
    const h = this.hit;
    const last = this.lastH;
    if (last && last.cpu && last.cpuDesc === 0 && cpuHeightLocal(last.cpu, x - last.origin[0], z - last.origin[2], h)) return last;
    if (!this.roots.length) return null;
    const g = worldToWgs84(x, 0, z);
    const lon = g[0], lat = g[1];
    let n: Node | null = lon < 0 ? this.roots[0] : this.roots[1];
    // walk down while deeper CPU data exists, remember the chain
    const chain = this.chainBuf;
    let len = 0;
    while (n) {
      if (n.cpu) chain[len++] = n;
      if (n.cpuDesc === 0 || !n.children) break;
      const b: GeoRect = n.b;
      const mx: number = (b.west + b.east) * 0.5, my: number = (b.south + b.north) * 0.5;
      n = n.children[(lon >= mx ? 1 : 0) + (lat >= my ? 2 : 0)];
    }
    for (let i = len - 1; i >= 0; i--) {
      const c = chain[i];
      if (cpuHeightLocal(c.cpu!, x - c.origin[0], z - c.origin[2], h)) { this.lastH = c; return c; }
    }
    return null;
  }
  private chainBuf: Node[] = new Array(24);

  // ================================================================ frame
  update(f: FrameState) {
    if (this.disposed) return;
    this.frame = f.frameIndex;
    this.autoWireWater();
    const cam = f.camera.position;
    this.waterProvider?.update?.(cam[0], cam[2], performance.now());
    this.updateWake(f);
    const lit = (this.engine as { renderer?: { lighting?: { waterDebug?: number } } }).renderer?.lighting;
    if (lit && 'waterDebug' in lit && this.waterDebug !== this.dbgSent) { lit.waterDebug = this.waterDebug; this.dbgSent = this.waterDebug; }
    this.updateLoadState(f);
    this.runJobs();
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);

    if (f.frameIndex % 30 === 0) this.manageMemory(f);
    this.imagery.evict(f.frameIndex);
  }

  /**
   * Loading phase + adaptive budgets. Loading = start-up, a teleport / focus jump (detected in `select`), a pending
   * player placement or very low progress: the screen shows the load indicator anyway, so the main thread may spend
   * most of a frame on uploads and compositions. In steady flight the budget is small and follows the measured
   * frame time (shrinks when frames get slow, never below 1.5 ms so streaming continues).
   */
  private updateLoadState(f: FrameState) {
    const nowMs = performance.now();
    const ms = Math.min(250, Math.max(1, f.dt * 1000));
    this.frameMs = this.frameMs * 0.9 + ms * 0.1;
    const ps = this.engine?.services.get('player') as { placementPending?: boolean } | undefined;
    const placing = !!ps?.placementPending;
    if (this.loading && !placing && nowMs > this.loadingMinUntil && (this._progress >= 0.97 || nowMs - this.loadingSince > 60_000)) this.loading = false;
    if (placing && !this.loading) this.startLoading(nowMs);
    const ft = this.frameMs;
    let budget: number;
    if (this.loading) {
      // keep the loading screen responsive (>= ~12 fps) on slow machines
      budget = ft > 80 ? this.loadingBudgetMs * 0.6 : this.loadingBudgetMs;
    } else {
      const low = this._progress < 0.5 ? 2 : 1;   // far behind in normal flight (very fast / low): catch up faster
      budget = this.uploadBudgetMs * low;
      if (ft > 24) budget *= 0.5;                  // below ~40 fps: back off
      else if (ft > 19) budget *= 0.75;            // dropping below 60 fps
      budget = Math.max(1.5, budget);
    }
    this.jobBudgetMs = budget;
    const k = this.loading ? 2 : 1;
    this.imagery.maxConcurrent = (this.opts.maxImageryRequests ?? 8) * k;
    this.maxRequests = (this.opts.maxRequests ?? 8) * (this.loading ? 1.5 : 1);
  }
  private frameMs = 16.7;
  private loadMark = '';
  private loadCount = 0;
  private marked = 0;
  private loadingSince = 0;
  private loadingMinUntil = 0;

  private startLoading(nowMs: number) {
    this.loadMark = `terrain:load-start-${++this.loadCount}`;
    mark(this.loadMark);
    this.marked = 0;
    this.loading = true;
    this.loadingSince = nowMs;
    this.loadingMinUntil = nowMs + 1500;   // let the new selection settle before judging progress
  }

  /**
   * Main-thread GPU/CPU work within the adaptive budget (see JobBudget). Priority: mesh uploads (geometry, coarse
   * and near first), imagery source uploads, compositions (coarse and near first), water masks. Masks only get the
   * first slot every 8th frame (16th while loading) so shorelines appear without starving the imagery.
   */
  private runJobs() {
    this.composesThisFrame = 0;
    this.masksThisFrame = 0;
    const every = this.loading ? 16 : 8;
    const t0 = performance.now();
    this.jobs.run(this.jobKinds, this.jobBudgetMs, this.frame % every === 0 ? 3 : -1);
    const s = this.stats;
    if (performance.now() - t0 > this.jobBudgetMs * 1.5 + 0.5) s.framesOverBudget++;
    if (this.frame % 120 === 0) { s.longestJobMs = this.jobs.longestMs; this.jobs.longestMs = 0; }
    else s.longestJobMs = Math.max(s.longestJobMs, this.jobs.longestMs);
    s.jobBudgetMs = this.jobBudgetMs;
    s.loading = this.loading;
    if (this.frame % 300 === 0) this.saveMissing();
  }
  private composesThisFrame = 0;
  private masksThisFrame = 0;
  private jobs = new JobBudget([1.0, 0.4, 1.5, 3]);
  private jobKinds: JobKind[] = [
    { pending: () => this.uploads.length > 0, run: () => this.uploadMesh(this.takeUpload()) },
    { pending: () => this.imagery.pendingUploads > 0, run: () => this.imagery.uploadOne(this.selFrame) },
    {
      pending: () => this.composesThisFrame < (this.loading ? 16 : 6) && this.composeQueue.length > 0,
      run: () => {
        const c = this.takeCompose();
        c.imgQueued = false;
        // the tile was left behind (teleport / turned away): forget the job, it is rescheduled when needed again
        if (c.touched < this.selFrame - 30) { if (!c.img) c.imgState = Img.None; return false; }
        const ok = this.compose(c);
        if (ok) this.composesThisFrame++;
        return ok;
      },
    },
    {
      pending: () => this.masksThisFrame < (this.loading ? 1 : 2) && this.maskJobs.length > 0,
      run: () => { const ok = this.buildMask(this.maskJobs.shift()!); if (ok) this.masksThisFrame++; return ok; },
    },
  ];

  /** Most important decoded mesh: coarse levels first (something plausible everywhere), then highest request priority. */
  private takeUpload(): Node {
    const u = this.uploads;
    let bi = 0;
    for (let i = 1; i < u.length; i++) {
      const a = u[i], b = u[bi];
      if (a.z < b.z - 1 || (Math.abs(a.z - b.z) <= 1 && a.prio > b.prio)) bi = i;
    }
    const n = u[bi];
    u[bi] = u[u.length - 1];
    u.pop();
    return n;
  }

  /** Composition order: coarse first, then nearest (coarse tiles are the fallback for all their descendants). */
  private takeCompose(): Node {
    const q = this.composeQueue;
    let bi = 0;
    for (let i = 1; i < q.length; i++) if (this.byImgPrio(q[i], q[bi]) < 0) bi = i;
    const n = q[bi];
    q[bi] = q[q.length - 1];
    q.pop();
    return n;
  }

  /** LOD selection runs once per frame at the first render callback (camera matrices are final there). */
  private ensureSelection(f: FrameState) {
    if (this.selFrame === f.frameIndex) return;
    this.selFrame = f.frameIndex;
    this.frame = f.frameIndex;
    this.select(f);
  }

  renderShadow(f: FrameState, cascade: ShadowCascade) {
    if (this.disposed || !this.prog) return;
    this.ensureSelection(f);
    const gl = this.gl;
    frustumPlanes(this.shadowPlanes, cascade.viewProj);
    const p = this.shadowProg.use();
    p.setMat4('u_shadowViewProj', cascade.viewProj);
    const lOff = p.loc('u_tileOffset');
    for (const n of this.drawList) this.drawShadowTile(n, cascade, lOff);
    if (this.maskList.length) {
      // partially refined parents: cast only from the quadrants drawn in the G-buffer, else the
      // coarse surface (above the fine one in every hollow) shadows the refined children
      const pm = this.shadowProgMasked.use();
      pm.setMat4('u_shadowViewProj', cascade.viewProj);
      const lOffM = pm.loc('u_tileOffset'), lQ = pm.loc('u_quadMask');
      for (const n of this.maskList) {
        gl.uniform1i(lQ, this.maskBits.get(n) ?? 15);
        this.drawShadowTile(n, cascade, lOffM);
      }
    }
    gl.bindVertexArray(null);
  }

  private drawShadowTile(n: Node, cascade: ShadowCascade, lOff: WebGLUniformLocation | null) {
    if (!n.mesh || n.dist > cascade.radius * 1.5) return;
    const pl = this.shadowPlanes, cam = this.camPos;
    const x0 = n.wmin[0] - cam[0], y0 = n.wmin[1] - cam[1] - 50, z0 = n.wmin[2] - cam[2];
    const x1 = n.wmax[0] - cam[0], y1 = n.wmax[1] - cam[1], z1 = n.wmax[2] - cam[2];
    for (let i = 0; i < 4; i++) {
      const a = pl[i * 4], b = pl[i * 4 + 1], c = pl[i * 4 + 2];
      if (a * (a > 0 ? x1 : x0) + b * (b > 0 ? y1 : y0) + c * (c > 0 ? z1 : z0) + pl[i * 4 + 3] < 0) return;
    }
    this.gl.uniform3f(lOff, n.origin[0] - cam[0], n.origin[1] - cam[1], n.origin[2] - cam[2]);
    n.mesh.draw();
  }

  renderGBuffer(f: FrameState) {
    if (this.disposed || !this.prog) return;
    this.ensureSelection(f);
    if (this.drawList.length) this.drawTiles(this.prog, this.drawList, false);
    if (this.maskList.length) this.drawTiles(this.progMasked, this.maskList, true);
    this.drawBackdrop();
    this.gl.bindVertexArray(null);
  }

  /**
   * While tiles are missing (start-up / loading / low progress) a big disc below all Swiss terrain is drawn last
   * with the photo-less placeholder colours: holes and the empty world at start show neutral ground under the
   * haze instead of the atmosphere's dark-blue "planet surface". Loaded tiles occlude it (depth test). It costs a
   * full terrain fragment pass where visible, so it is skipped once loading is done.
   */
  private drawBackdrop() {
    if (!this.loading && this._progress >= 0.95) return;
    const gl = this.gl, cam = this.camPos;
    if (cam[1] < BACKDROP_Y + 1) return;
    if (!this.backdrop) {
      const g = backdropGeometry();
      this.backdrop = new Mesh(gl, [{
        data: new Uint8Array(g.vertexData), stride: VERTEX_STRIDE, attribs: [
          { loc: 0, size: 3, type: gl.FLOAT, offset: 0 },
          { loc: 1, size: 4, type: gl.BYTE, normalized: true, offset: 12 },
          { loc: 2, size: 2, type: gl.UNSIGNED_SHORT, normalized: true, offset: 16 },
        ],
      }], g.indexData);
      gl.bindVertexArray(null);
    }
    const p = this.useTerrainProgram(this.prog);
    p.set4f('u_params', 0, this.deshadow, this.albedoScale, 0);   // no close-range detail, no photo water
    p.set4f('u_wake', 0, 0, 0, 0);
    gl.uniform3f(p.loc('u_tileOffset'), 0, BACKDROP_Y - cam[1], 0);
    gl.uniform1f(p.loc('u_originY'), BACKDROP_Y);
    gl.uniform4f(p.loc('u_imgXform'), 1, 1, 0, 0);
    gl.uniform1f(p.loc('u_hasImagery'), 0);
    gl.uniform1f(p.loc('u_hasWaterMask'), 0);
    gl.uniform4f(p.loc('u_waterXform'), 1, 1, 0, 0);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.dummyTex);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.dummyTex);
    this.backdrop.draw();
  }
  private backdrop: Mesh | null = null;

  /** Bind a terrain program and set its per-frame uniforms / samplers. */
  private useTerrainProgram(prog: Program) {
    const cam = this.camPos;
    const p = prog.use();
    const S = 1024;
    p.set3f('u_noiseOffset', cam[0] - Math.floor(cam[0] / S) * S, cam[1] - Math.floor(cam[1] / S) * S, cam[2] - Math.floor(cam[2] / S) * S);
    p.set4f('u_params', this.detailStrength, this.deshadow, this.albedoScale, this.waterDetection);
    p.set1f('u_detailRange', this.detailRange);
    p.set1f('u_debugView', this.debugView);
    this.setWakeUniforms(p);
    p.setTex('u_rock', 1, this.rockTex).setTex('u_ground', 2, this.groundTex);
    p.set1i('u_imagery', 0).set1i('u_waterMask', 3);
    return p;
  }

  private drawTiles(prog: Program, list: Node[], masked: boolean) {
    const gl = this.gl, cam = this.camPos;
    const p = this.useTerrainProgram(prog);
    const lOff = p.loc('u_tileOffset'), lOy = p.loc('u_originY'), lImg = p.loc('u_imgXform'), lHas = p.loc('u_hasImagery');
    const lHasW = p.loc('u_hasWaterMask'), lWx = p.loc('u_waterXform'), lQ = masked ? p.loc('u_quadMask') : null;
    for (const n of list) {
      if (!n.mesh) continue;
      gl.uniform3f(lOff, n.origin[0] - cam[0], n.origin[1] - cam[1], n.origin[2] - cam[2]);
      gl.uniform1f(lOy, n.origin[1]);
      // imagery: own texture or nearest ancestor's with a uv sub-rectangle
      let a: Node | null = n;
      while (a && !a.img) a = a.parent;
      gl.activeTexture(gl.TEXTURE0);
      n.drawn = this.frame;
      if (a) {
        a.drawn = this.frame;
        const d = n.z - a.z, s = 1 / 2 ** d;
        gl.uniform4f(lImg, s, s, (n.x - a.x * 2 ** d) * s, (n.y - a.y * 2 ** d) * s);
        gl.uniform1f(lHas, 1);
        gl.bindTexture(gl.TEXTURE_2D, a.img);
      } else {
        gl.uniform4f(lImg, 1, 1, 0, 0);
        gl.uniform1f(lHas, 0);
        gl.bindTexture(gl.TEXTURE_2D, this.dummyTex);
      }
      // water: nearest node (self or ancestor) with a mask; dry / all-water tiles need no texture
      let m: Node | null = n;
      while (m && m.maskKind === MK.None) m = m.parent;
      gl.activeTexture(gl.TEXTURE3);
      if (m && this.waterProvider && m.maskKind === MK.Tex) {
        const d = n.z - m.z, s = 1 / 2 ** d;
        gl.uniform4f(lWx, s, s, (n.x - m.x * 2 ** d) * s, (n.y - m.y * 2 ** d) * s);
        gl.uniform1f(lHasW, 1);
        gl.bindTexture(gl.TEXTURE_2D, m.mask);
      } else if (m && this.waterProvider) {
        gl.uniform4f(lWx, 1, 1, 0, 0);
        gl.uniform1f(lHasW, m.maskKind === MK.Dry ? 2 : 3);
        gl.bindTexture(gl.TEXTURE_2D, this.dummyTex);
      } else {
        gl.uniform4f(lWx, 1, 1, 0, 0);
        gl.uniform1f(lHasW, 0);
        gl.bindTexture(gl.TEXTURE_2D, this.dummyTex);
      }
      if (lQ) gl.uniform1i(lQ, this.maskBits.get(n) ?? 15);
      n.mesh.draw();
    }
  }

  // ================================================================ LOD selection
  private select(f: FrameState) {
    const cam = f.camera;
    this.nowMs = performance.now();
    this.detectJump(cam.position);
    this.camPos[0] = cam.position[0]; this.camPos[1] = cam.position[1]; this.camPos[2] = cam.position[2];
    this.planes = cam.planes;
    this.sseK = f.height / (2 * Math.tan(cam.fovY / 2));
    this.drawList.length = 0;
    this.maskList.length = 0;
    this.maskBits.clear();
    this.reqs.length = 0;
    this.imgJobs.length = 0;
    this.progressDone = 0;
    this.progressTotal = 0;
    let tris = 0, deepest = 0;

    for (const r of this.roots) this.visit(r);

    // keep detail (and CPU data) under the camera and the focus point
    this.focusChain(this.camPos[0], this.camPos[1], this.camPos[2]);
    if (this.hasFocus) this.focusChain(this.focus[0], this.focus[1], this.focus[2]);

    this.drawList.sort(this.byDist);
    this.maskList.sort(this.byDist);
    for (const n of this.drawList) { tris += n.tris; deepest = Math.max(deepest, n.z); }
    for (const n of this.maskList) { tris += n.tris; deepest = Math.max(deepest, n.z); }

    this.startRequests();
    this.startCpuJobs();
    this.scheduleImagery();
    this.scheduleMasks();

    this.updateProgress(f);
    if (this.abortPending) {
      // after a jump: cancel everything the old place still had in flight (the new selection has been made)
      this.abortPending = false;
      this.abortStaleFetches(2);
      this.imagery.abortStale(this.frame, 2);
      this.cpuJobs.length = 0;
    }
    const s = this.stats;
    s.tilesDrawn = this.drawList.length + this.maskList.length;
    s.triangles = Math.round(tris);
    s.deepestLevel = deepest;
    s.tilesLoaded = this.loaded.size;
    // water still unknown under the camera / focus counts as pending (spawn logic waits for stable surface data)
    const wp = this.waterProvider;
    let waterPending = 0;
    if (wp && wp.isWater(this.camPos[0], this.camPos[2]) === null) waterPending++;
    if (wp && this.hasFocus && wp.isWater(this.focus[0], this.focus[2]) === null) waterPending++;
    s.pendingRequests = this.activeFetches + this.imagery.active + this.cpuActive + waterPending;
    s.pendingDecodes = this.pool?.pending ?? 0;
    s.pendingUploads = this.uploads.length + this.imagery.pendingUploads + this.composeQueue.length + this.maskJobs.length;
    if (this.frame % 30 === 0) {
      s.imageryTextures = 0;
      for (const n of this.loaded) if (n.img) s.imageryTextures++;
    }
    s.sourceTextures = this.imagery.texCount;
    s.gpuBytes = this.meshBytes + this.imgBytes + this.imagery.gpuBytes + this.maskBytes;
    s.cpuBytes = this.cpuBytes;
  }

  private inROI(n: Node) { return rectsIntersect(n.b, ROI.west, ROI.south, ROI.east, ROI.north); }

  /** Frustum + horizon test, caches distance. */
  private visible(n: Node): boolean {
    if (n.visFrame === this.frame) return n.vis;
    n.visFrame = this.frame;
    const c = this.camPos;
    const x0 = n.wmin[0] - c[0], y0 = n.wmin[1] - c[1], z0 = n.wmin[2] - c[2];
    const x1 = n.wmax[0] - c[0], y1 = n.wmax[1] - c[1], z1 = n.wmax[2] - c[2];
    const dx = x0 > 0 ? x0 : x1 < 0 ? -x1 : 0;
    const dy = y0 > 0 ? y0 : y1 < 0 ? -y1 : 0;
    const dz = z0 > 0 ? z0 : z1 < 0 ? -z1 : 0;
    const dh = Math.hypot(dx, dz);
    n.dist = Math.hypot(dh, dy);
    // horizon over a sea-level sphere
    const hc = Math.max(c[1], 10), ht = Math.max(n.maxH, 0);
    const horizon = Math.sqrt(2 * EARTH_R * hc) + Math.sqrt(2 * EARTH_R * ht);
    if (dh > horizon * 1.05 + 2000) { n.vis = false; return false; }
    // curvature only lowers geometry: extend the box down by the drop at its farthest corner
    const fx = Math.max(Math.abs(x0), Math.abs(x1)), fz = Math.max(Math.abs(z0), Math.abs(z1));
    const drop = (fx * fx + fz * fz) / (2 * EARTH_R);
    n.vis = aabbInFrustum(this.planes, x0, y0 - drop - 20, z0, x1, y1, z1, true);
    return n.vis;
  }

  private levelCap(dist: number) {
    const agl = this.engine.camera.heightAboveGround;
    return Math.min(18, agl < 800 && dist < 2500 ? this.maxLevel + 1 : this.maxLevel);
  }

  private kids(n: Node): Node[] {
    if (!n.children) {
      const ch: Node[] = [];
      for (let i = 0; i < 4; i++) {
        const [z, x, y] = childCoords(n.z, n.x, n.y, i);
        const c = new Node(z, x, y, n);
        const av = this.availability(c);
        if (av === false || this.missingKeys.has(tileKey(z, x, y))) c.state = St.Missing;
        ch.push(c);
      }
      n.children = ch;
    }
    return n.children;
  }

  /**
   * true/false from the nearest ancestor's metadata `available`; otherwise from the coverage manifest / region
   * box (no request is ever made for a tile known not to exist); undefined if unknown.
   */
  private availability(c: Node): boolean | undefined {
    for (let a = c.parent; a; a = a.parent) {
      if (a.available) {
        const li = c.z - a.z - 1;
        if (li < a.available.length) return inAvail(a.available[li], c.x, c.y);
        break;
      }
    }
    return coverageAvailability(c.z, c.x, c.y, this.coverage);
  }

  private visit(n: Node) {
    n.touched = this.frame;
    if (!this.inROI(n)) return;
    if (n.z < MIN_LEVEL) { for (const k of this.kids(n)) this.visit(k); return; }
    if (n.state === St.Missing) return;
    if (!this.visible(n)) return;
    const sse = (n.geomErr * n.reliefK * this.sseK) / Math.max(n.dist, 1e-3);
    const thresh = n.refined ? this.quality * 0.8 : this.quality;
    const wantRefine = sse > thresh && n.z < this.levelCap(n.dist) && !n.leaf;

    if (n.state !== St.Ready) {
      // only reached for the coarsest level or after eviction: request, show ready children meanwhile
      this.request(n, n.z === MIN_LEVEL ? 1e9 + sse : sse * 2);
      this.progressTotal += this.progWeight(n);
      if (n.children) for (const k of n.children) if (k.state === St.Ready && this.inROI(k)) this.visit(k);
      return;
    }

    if (wantRefine) {
      const kids = this.kids(n);
      let settled = true, stuck = true;
      const now = this.nowMs;
      for (const k of kids) {
        k.touched = this.frame;
        if (k.state === St.Missing || !this.inROI(k)) continue;
        if (!this.visible(k)) continue;
        if (k.state !== St.Ready) {
          settled = false; this.request(k, sse);
          // a child that failed and waits for its retry is not "progress we are waiting for"
          if (!(k.state === St.Unloaded && k.attempts > 0 && k.retryAt > now)) stuck = false;
        }
      }
      if (settled) {
        n.refined = true;
        let mask = 0;
        for (let i = 0; i < 4; i++) {
          const k = kids[i];
          if (k.state === St.Missing || !this.inROI(k)) mask |= 1 << i;
          else this.visit(k);
        }
        if (mask) this.addDraw(n, mask, true);
        return;
      }
      // shown, but more detail is wanted: partial credit, the fewer levels missing the more
      const levels = stuck ? 0 : Math.max(0, Math.log2(sse / thresh));
      const w = this.progWeight(n);
      this.progressTotal += w;
      this.progressDone += w * this.imgCredit(n) / (1 + 0.5 * levels);
    } else {
      const w = this.progWeight(n);
      this.progressTotal += w;
      this.progressDone += w * this.imgCredit(n);
    }
    n.refined = false;
    this.addDraw(n, 15, false);
  }

  /** Progress weight: what is near counts most (a far horizon tile must not hold the indicator at 94 %). */
  private progWeight(n: Node) { return 1 / (1 + n.dist / 4000); }
  private nowMs = 0;

  /** Progress credit of a shown tile for its imagery: own photo 1, a coarser ancestor's photo 0.7, none 0.4. */
  private imgCredit(n: Node) {
    if (n.img || n.imgState === Img.Unavailable) return 1;
    for (let a = n.parent; a; a = a.parent) if (a.img) return 0.7;
    return 0.4;
  }

  private addDraw(n: Node, mask: number, _partial: boolean) {
    if (!n.mesh) return;
    if (mask === 15) this.drawList.push(n);
    else { this.maskList.push(n); this.maskBits.set(n, mask); }
    if (n.imgState === Img.None || n.imgState === Img.Pending) {
      this.queueImagery(n);
      // coarse before fine: without a usable ancestor photo (none, or > 3 levels coarser) also compose the
      // ancestor 3 levels up: one texture then covers up to 64 tiles until their own photos arrive
      let a = n.parent;
      while (a && !a.img) a = a.parent;
      if (!a || n.z - a.z > 3) {
        let fb: Node | null = n;
        for (let i = 0; i < 3 && fb && fb.parent && fb.parent.z >= MIN_LEVEL; i++) fb = fb.parent;
        if (fb && fb !== n && fb.state === St.Ready && !fb.img && fb.imgState !== Img.Unavailable) {
          if (fb.visFrame !== this.frame) this.visible(fb);   // distance for the job order
          this.queueImagery(fb);
        }
      }
    }
    if (n.dist < CPU_ACQUIRE_DIST) this.wantCpuData(n);
  }

  private queueImagery(n: Node) {
    if (n.imgJob === this.frame) return;
    n.imgJob = this.frame;
    this.imgJobs.push(n);
  }

  private focusChain(x: number, y: number, z: number) {
    const g = worldToWgs84(x, y, z);
    const lon = g[0], lat = g[1];
    if (lon < ROI.west || lon > ROI.east || lat < ROI.south || lat > ROI.north) return;
    const ground = this.heightAt(x, z) ?? 0;
    const agl = Math.max(1, y - ground);
    // level whose nominal error is ~1% of the height above ground
    let target = MIN_LEVEL;
    while (target < this.maxLevel && nominalGeometricError(target) > Math.max(1, agl / 100)) target++;
    let n: Node = lon < 0 ? this.roots[0] : this.roots[1];
    for (;;) {
      n.touched = this.frame;
      if (n.z >= MIN_LEVEL) {
        n.cpuKeep = this.frame;
        if (n.state === St.Missing) break;
        if (n.state !== St.Ready) { this.request(n, 1e8 - n.z); break; }
        this.wantCpuData(n);
        if (n.leaf || n.z >= target) break;
      }
      const mx = (n.b.west + n.b.east) * 0.5, my = (n.b.south + n.b.north) * 0.5;
      const k = this.kids(n)[(lon >= mx ? 1 : 0) + (lat >= my ? 2 : 0)];
      if (!this.inROI(k)) break;
      n = k;
    }
  }

  // ================================================================ network + decode
  private request(n: Node, prio: number) {
    if (n.wanted === this.frame) { if (prio > n.prio) n.prio = prio; return; }
    n.wanted = this.frame;
    n.prio = prio;
    if (n.state !== St.Unloaded) return;
    this.reqs.push(n);
  }

  private startRequests() {
    const now = performance.now();
    const reqs = this.reqs;
    if (now >= this.hostBackoffUntil) {
      reqs.sort(this.byPrio);
      const maxDecodes = 2 * Math.max(2, this.opts.workers ?? 4);
      for (const n of reqs) {
        if (this.activeFetches >= this.maxRequests || (this.pool?.pending ?? 0) >= maxDecodes) break;
        if (n.state !== St.Unloaded || n.retryAt > now) continue;
        this.load(n);
      }
    }
    reqs.length = 0;
    // cancel requests nobody asked for during the last second
    if (this.frame % 15 === 0) this.abortStaleFetches(60);
  }

  private abortStaleFetches(maxAge: number) {
    const walk = (n: Node) => {
      if (n.state === St.Loading && n.abort && this.frame - n.wanted > maxAge) n.abort.abort();
      if (n.children) for (const k of n.children) walk(k);
    };
    for (const r of this.roots) walk(r);
  }

  // ================================================================ loading phase / progress
  private prevCam = new Float64Array(3);
  private prevFocus = new Float64Array(3);
  private hadCam = false;
  private hadFocus = false;
  private abortPending = false;

  /** A teleport (camera or focus point jumps > 3 km between frames) starts a new loading phase. */
  private detectJump(p: ArrayLike<number>) {
    const J = 3000;
    let jump = !this.hadCam;
    if (this.hadCam && Math.hypot(p[0] - this.prevCam[0], p[2] - this.prevCam[2]) > J) jump = true;
    if (this.hasFocus) {
      if (this.hadFocus && Math.hypot(this.focus[0] - this.prevFocus[0], this.focus[2] - this.prevFocus[2]) > J) jump = true;
      this.prevFocus[0] = this.focus[0]; this.prevFocus[2] = this.focus[2];
    }
    this.hadFocus = this.hasFocus;
    this.prevCam[0] = p[0]; this.prevCam[1] = p[1]; this.prevCam[2] = p[2];
    if (jump) {
      if (this.hadCam) { this.abortPending = true; this.jumpFrame = this.frame; }
      // a new place must start loading at once: shorten a running host backoff (the tile retry state stays)
      const now = performance.now();
      this.hostBackoffUntil = Math.min(this.hostBackoffUntil, now + 1000);
      this.hostAttempts = 0;
      this.imagery?.liftBackoff(now + 1000);
      this.hadCam = true;
      this.startLoading(performance.now());
      this.progressFloor = 0;
    }
  }
  private progressFloor = 0;
  private jumpFrame = -1;

  /**
   * Honest, monotonic progress. Raw value: mean credit over the selection frontier (tile not loaded 0, shown with
   * levels of detail still missing 1/(1 + levels/2), complete 1; times the imagery credit). During the loading
   * phase the reported value never decreases; in flight it follows the raw value but sinks slowly (no flicker).
   */
  private updateProgress(f: FrameState) {
    const raw = this.progressTotal > 0 ? Math.min(1, this.progressDone / this.progressTotal) : 0;
    if (this.loading) {
      // measurable in the browser: performance.getEntriesByType('measure') -> terrain:50% / 90% / 98%
      for (const th of [0.5, 0.9, 0.98]) {
        if (raw >= th && this.marked < th) { this.marked = th; measure(`terrain:${Math.round(th * 100)}%`, this.loadMark); }
      }
    }
    if (this.loading) {
      this.progressFloor = Math.max(this.progressFloor, raw);
      this._progress = this.progressFloor;
    } else {
      const dt = Math.min(0.25, Math.max(0, f.dt));
      this._progress = raw >= this._progress ? raw : Math.max(raw, this._progress - 0.05 * dt);
      this.progressFloor = this._progress;
    }
  }

  private wantCpu(n: Node) {
    if (n.z < CPU_ALWAYS_BELOW || n.cpuKeep >= this.frame - 2) return true;
    return this.horizDist(n, this.camPos) < 8000 || (this.hasFocus && this.horizDist(n, this.focus) < 8000);
  }

  private horizDist(n: Node, p: ArrayLike<number>) {
    const dx = Math.max(n.wmin[0] - p[0], 0, p[0] - n.wmax[0]);
    const dz = Math.max(n.wmin[2] - p[2], 0, p[2] - n.wmax[2]);
    return Math.hypot(dx, dz);
  }

  private load(n: Node) {
    n.state = St.Loading;
    const ac = new AbortController();
    n.abort = ac;
    this.activeFetches++;
    let fetchDone = false;
    const doneFetch = () => { if (!fetchDone) { fetchDone = true; this.activeFetches--; n.abort = null; } };
    cachedFetch(this.tileUrl(n.z, n.x, n.y), { signal: ac.signal, mode: 'cors', credentials: 'omit' })
      .then(async (res) => {
        if (res.status === 429 || res.status >= 500) { doneFetch(); this.backoff(n, res.status === 429); return; }
        if (!res.ok) {
          doneFetch();
          if (res.status === 403 || res.status === 404) {
            // 403 = tile does not exist. A storm of them looks like blocking / rate limiting: back off instead.
            const now = performance.now();
            if (now - this.denyWindowStart > 10_000) { this.denyWindowStart = now; this.denyCount = 0; }
            if (++this.denyCount > 150) this.backoff(n, true);
            else this.markMissing(n);
          } else this.backoff(n, false);
          return;
        }
        const buf = await res.arrayBuffer();
        doneFetch();
        this.hostAttempts = 0;
        if (this.disposed || !this.pool) return;
        n.state = St.Decoding;
        const resample = n.z <= RESAMPLE_MAX_LEVEL ? RESAMPLE_N : 0;
        try {
          const mesh = await this.pool.decode(buf, n.z, n.x, n.y, resample, this.wantCpu(n));
          if (this.disposed) return;
          n.pendingMesh = mesh;
          this.uploads.push(n);
        } catch {
          this.markMissing(n); // corrupt tile: do not loop
        }
      })
      .catch(() => {
        doneFetch();
        // an abort (teleport, tile no longer wanted) is NOT a failure: immediately requestable again, no backoff,
        // never "missing"
        if (ac.signal.aborted) { if (n.state === St.Loading) n.state = St.Unloaded; n.retryAt = 0; return; }
        this.backoff(n, false);
      });
  }

  private backoff(n: Node, host: boolean) {
    const now = performance.now();
    n.attempts++;
    n.retryAt = now + Math.min(64, 2 ** n.attempts) * 1000 * (0.75 + Math.random() * 0.5);
    n.state = St.Unloaded;
    if (host && now >= this.hostBackoffUntil) {
      // escalate once per episode (a burst of 429s from parallel requests must not add up to minutes), max ~8 s
      this.hostAttempts = Math.min(3, this.hostAttempts + 1);
      this.hostBackoffUntil = now + 2 ** this.hostAttempts * 1000 * (0.75 + Math.random() * 0.5);
    }
  }

  /** GPU upload of a decoded tile. Returns false (no work) for stale entries: tiles nobody wanted for 2 s are dropped. */
  private uploadMesh(n: Node): boolean {
    const m = n.pendingMesh;
    n.pendingMesh = null;
    if (!m || n.state !== St.Decoding) return false;
    const sel = this.selFrame;
    if (n.wanted < sel - 120 && n.touched < sel - 120 && n.cpuKeep < sel - 120) { n.state = St.Unloaded; return false; }
    const gl = this.gl;
    n.mesh = new Mesh(gl, [{
      data: new Uint8Array(m.vertexData), stride: VERTEX_STRIDE, attribs: [
        { loc: 0, size: 3, type: gl.FLOAT, offset: 0 },
        { loc: 1, size: 4, type: gl.BYTE, normalized: true, offset: 12 },
        { loc: 2, size: 2, type: gl.UNSIGNED_SHORT, normalized: true, offset: 16 },
      ],
    }], m.indexData);
    gl.bindVertexArray(null);
    n.meshBytes = m.vertexData.byteLength + m.indexData.byteLength;
    this.meshBytes += n.meshBytes;
    n.tris = m.indexCount / 3;
    n.origin[0] = m.origin[0]; n.origin[1] = m.origin[1]; n.origin[2] = m.origin[2];
    for (let i = 0; i < 3; i++) { n.wmin[i] = m.origin[i] + m.bmin[i]; n.wmax[i] = m.origin[i] + m.bmax[i]; }
    n.minH = m.minHeight; n.maxH = m.maxHeight;
    n.geomErr = m.geometricError;
    // cliffs: the metadata error is a mean; on walls the vertical error (and the stretched photo) is much larger
    const ext = Math.max(1, Math.min(n.wmax[0] - n.wmin[0], n.wmax[2] - n.wmin[2]));
    n.reliefK = 1 + 0.5 * Math.min(1, Math.max(0, (m.maxHeight - m.minHeight) / ext - 0.25));
    n.leaf = m.leaf;
    n.available = m.available && m.available.length ? m.available : null;
    if (m.cpu) this.setCpu(n, m.cpu);
    n.state = St.Ready;
    n.attempts = 0;
    this.loaded.add(n);
    // children created before the availability was known: apply it now
    if (n.available && n.children) for (const k of n.children) if (k.state === St.Unloaded && this.availability(k) === false) k.state = St.Missing;
    // tighten unloaded children's bounds with the real height range
    if (n.children) for (const k of n.children) if (k.state !== St.Ready) { k.minH = n.minH; k.maxH = n.maxH; k.approxBounds(); }
    return true;
  }

  private setCpu(n: Node, cpu: TileCpuData | null) {
    const had = !!n.cpu;
    if (had) { this.cpuBytes -= n.cpuBytes; n.cpuBytes = 0; }
    n.cpu = cpu;
    if (cpu) {
      n.cpuBytes = cpu.pos.byteLength + cpu.idx.byteLength + cpu.grid.cellStart.byteLength + cpu.grid.tris.byteLength;
      this.cpuBytes += n.cpuBytes;
    }
    const d = (cpu ? 1 : 0) - (had ? 1 : 0);
    if (d) for (let a = n.parent; a; a = a.parent) a.cpuDesc += d;
    this.lastH = null;
  }

  private unloadNode(n: Node) {
    const gl = this.gl;
    if (n.mesh) { n.mesh.dispose(); n.mesh = null; this.meshBytes -= n.meshBytes; n.meshBytes = 0; }
    if (n.img && gl) { gl.deleteTexture(n.img); n.img = null; this.imgBytes -= n.imgBytes; n.imgBytes = 0; }
    this.dropMask(n);
    n.imgState = Img.None;
    n.plan = null;
    if (n.cpu) this.setCpu(n, null);
    n.pendingMesh = null;
    if (n.state === St.Ready || n.state === St.Decoding) n.state = St.Unloaded;
    this.loaded.delete(n);
  }

  /** LRU eviction over the GPU budget, CPU data release far from the camera, tree pruning. */
  private manageMemory(f: FrameState) {
    const frame = f.frameIndex;
    // ages relative to the last LOD selection: frames that were updated but not rendered (hidden pane, paused
    // rendering) must not make the whole visible tree look "unused" and evict it
    const sel = this.selFrame;
    const total = () => this.meshBytes + this.imgBytes + this.imagery.gpuBytes + this.maskBytes;
    // Soft release (above 60 % of the budget): tiles left behind for > 20 s (fine tiles > 8 s) and photos of
    // refined parents that nobody drew - not even as a coarse fallback - for > 20 s. Coarse levels stay longest
    // (cheap, they are the fallback everywhere).
    if (total() > this.gpuBudget * 0.6) {
      for (const n of this.loaded) {
        if (n.z < 9 || n.cpuKeep >= sel - 2) continue;
        const last = Math.max(n.touched, n.drawn);
        // left behind by a teleport (a few frames' grace: the new selection must be in place first)
        const leftBehind = last < this.jumpFrame && sel > this.jumpFrame + 30;
        if (leftBehind || sel - last > (n.z >= 13 ? 480 : 1200)) this.unloadNode(n);
        else if (n.img && n.z >= 10 && sel - n.drawn > 1200 && n.children && n.children.every((k) => k.state === St.Missing || k.img)) {
          this.gl.deleteTexture(n.img); n.img = null; this.imgBytes -= n.imgBytes; n.imgBytes = 0; n.imgState = Img.None;
        }
      }
    }
    if (total() > this.gpuBudget) {
      const cand: Node[] = [];
      for (const n of this.loaded) if (n.z >= 6 && n.touched < sel && n.drawn < sel && n.cpuKeep < sel - 1) cand.push(n);
      cand.sort((a, b) => a.touched - b.touched || b.z - a.z);
      for (let i = 0; i < cand.length && total() > this.gpuBudget * 0.9; i++) this.unloadNode(cand[i]);
      // imagery of tiles touched but not drawn recently (refined parents) is the next best thing to drop
      if (total() > this.gpuBudget * 0.95) {
        const imgs: Node[] = [];
        for (const n of this.loaded) if (n.img && n.drawn < sel - 1 && n.children && n.children.every((k) => k.state === St.Ready && k.img)) imgs.push(n);
        imgs.sort((a, b) => b.z - a.z);
        for (let i = 0; i < imgs.length && total() > this.gpuBudget * 0.9; i++) {
          const n = imgs[i];
          this.gl.deleteTexture(n.img); n.img = null; this.imgBytes -= n.imgBytes; n.imgBytes = 0; n.imgState = Img.None;
        }
      }
    }
    if (frame % 60 === 0) {
      for (const n of this.loaded) {
        if (n.cpu && n.z >= CPU_ALWAYS_BELOW && n.cpuKeep < frame - 2 &&
          this.horizDist(n, this.camPos) > 12000 && (!this.hasFocus || this.horizDist(n, this.focus) > 12000)) this.setCpu(n, null);
      }
    }
    if (frame % 600 === 0) {
      const prune = (n: Node) => {
        if (!n.children) return;
        for (const k of n.children) prune(k);
        if (n.children.every((k) => k.state === St.Unloaded && !k.children && k.touched < frame - 1200 && !k.pendingMesh)) n.children = null;
      };
      for (const r of this.roots) prune(r);
    }
  }

  // ================================================================ imagery
  private scheduleImagery() {
    const jobs = this.imgJobs;
    this.stats.pendingImagery = 0;
    if (!jobs.length) { this.imagery.pump(this.frame, performance.now()); return; }
    const now = performance.now(), frame = this.frame;
    jobs.sort(this.byImgPrio);
    const zo = this.opts.imageryZoomOffset ?? 2, mz = this.opts.maxImageryZoom ?? 20, tw = this.opts.textureWidth ?? 512;
    let active = 0;
    const maxActive = this.loading ? 48 : 32;
    for (const n of jobs) {
      if (n.imgQueued) {
        // waiting for its composition: keep the sources from being evicted meanwhile
        const pl = n.plan;
        if (pl) for (let r = 0; r < pl.rows; r++) for (let c = 0; c < pl.cols; c++) this.imagery.get(pl.zoom, pl.tx0 + c, pl.ty0 + r).lastUsed = frame;
        continue;
      }
      if (active >= maxActive) continue;
      active++;
      const plan = (n.plan ??= planImagery(n.z, n.x, n.y, zo, mz, tw));
      n.imgState = Img.Pending;
      const prio = 1e6 - n.z * 1e4 - Math.min(9999, n.dist / 100);
      let settled = true, any = false;
      for (let r = 0; r < plan.rows; r++) for (let c = 0; c < plan.cols; c++) {
        const t = this.imagery.get(plan.zoom, plan.tx0 + c, plan.ty0 + r);
        this.imagery.want(t, prio, frame, now);
        if (t.state === SrcState.Ready) any = true;
        else if (t.state !== SrcState.Missing) settled = false;
      }
      if (settled) {
        if (any) { n.imgQueued = true; this.composeQueue.push(n); }
        else n.imgState = Img.Unavailable;
      }
    }
    this.imagery.pump(frame, now);
    this.stats.pendingImagery = active;
  }

  private compose(n: Node): boolean {
    const plan = n.plan;
    if (!plan || n.state !== St.Ready || n.img) return false;
    const srcs: (WebGLTexture | null)[] = [];
    for (let r = 0; r < plan.rows; r++) for (let c = 0; c < plan.cols; c++) {
      const t: SrcTile = this.imagery.get(plan.zoom, plan.tx0 + c, plan.ty0 + r);
      if (t.state === SrcState.Ready) { srcs.push(t.tex); t.lastUsed = this.frame; }
      else if (t.state === SrcState.Missing) srcs.push(null);
      else return false; // a source was evicted meanwhile; rescheduled next frame
    }
    const { tex, bytes } = this.composer.compose(plan, srcs);
    n.img = tex;
    n.imgBytes = bytes;
    this.imgBytes += bytes;
    n.imgState = Img.Ready;
    return true;
  }

  // ================================================================ seaplane wake
  /** Record the player's track on water (trail samples) and the spray intensity. */
  private updateWake(f: FrameState) {
    const ps = this.engine?.services.get('player') as WakeSource | undefined;
    const st = ps?.state;
    const now = (this.wakeTime = f.time);
    const dt = Math.min(0.25, Math.max(0, f.dt));
    const tr = this.wakeTrail;
    while (tr.length && now - tr[tr.length - 1].t > WAKE_LIFE) tr.pop();
    if (tr.length && tr[0].t > now) tr.length = 0; // time went backwards (reset)
    if (!st) { this.wakeSpray = Math.max(0, this.wakeSpray - dt); this.wakeOn = false; return; }
    // reset() / teleport: the old track must not be connected to the new position
    const rc = ps?.resetCount ?? 0;
    if (rc !== this.wakeReset) { this.wakeReset = rc; tr.length = 0; this.wakeSpray = 0; }
    const onWater = (this.wakeOn = !!st.onWater);
    this.wakeSpray = onWater ? Math.min(1, this.wakeSpray + dt * 3) : Math.max(0, this.wakeSpray - dt * 0.8);
    this.wakePos[0] = st.position[0]; this.wakePos[1] = st.position[1]; this.wakePos[2] = st.position[2];
    this.wakeVel[0] = st.velocity[0]; this.wakeVel[1] = st.velocity[1]; this.wakeVel[2] = st.velocity[2];
    this.wakeImm = st.floatImmersion ?? 0;
    const sp = Math.hypot(st.velocity[0], st.velocity[2]);
    // a jump (teleport / reset) breaks the trail
    if (tr.length && Math.hypot(st.position[0] - tr[0].x, st.position[2] - tr[0].z) > Math.max(200, sp * WAKE_SPACING * 4)) tr.length = 0;
    if (onWater && sp > 1.0 && (!tr.length || now - tr[0].t >= WAKE_SPACING)) {
      tr.unshift({ x: st.position[0], z: st.position[2], t: now, sp });
      if (tr.length > WAKE_SAMPLES) tr.length = WAKE_SAMPLES;
    }
  }

  private setWakeUniforms(p: Program) {
    const cam = this.camPos, u = this.uTrail, tr = this.wakeTrail;
    const vx = this.wakeVel[0], vz = this.wakeVel[2], sp = Math.hypot(vx, vz);
    const active = this.wakeSpray > 0 || tr.length > 0;
    p.set4f('u_wake', this.wakePos[0] - cam[0], this.wakePos[2] - cam[2], active ? sp : 0, this.wakeSpray);
    p.set4f('u_wakeDir', sp > 0.1 ? vx / sp : 1, sp > 0.1 ? vz / sp : 0, this.wakeImm, this.wakeOn ? 1 : 0);
    for (let i = 0; i < WAKE_SAMPLES; i++) {
      const s = tr[i];
      if (s) { u[i * 4] = s.x - cam[0]; u[i * 4 + 1] = s.z - cam[2]; u[i * 4 + 2] = this.wakeTime - s.t; u[i * 4 + 3] = s.sp; }
      else { u[i * 4] = 0; u[i * 4 + 1] = 0; u[i * 4 + 2] = 0; u[i * 4 + 3] = -1; }
    }
    const loc = p.loc('u_trail[0]') ?? p.loc('u_trail');
    if (loc) this.gl.uniform4fv(loc, u);
  }

  // ================================================================ water masks
  /** Queue mask (re)builds for drawn tiles, nearest first. Runs during selection; the work happens in runJobs. */
  private scheduleMasks() {
    const p = this.waterProvider;
    if (!p) return;
    const now = performance.now(), frame = this.frame, ver = p.version;
    const jobs = this.maskJobs;
    jobs.length = 0;
    const consider = (n: Node) => {
      let t: Node | null = n;
      while (t && t.z > MASK_MAX_LEVEL) t = t.parent;
      if (!t || t.z < MASK_MIN_LEVEL || t.state !== St.Ready || t.maskQueued === frame) return;
      // an ancestor already knows this area is all dry / all water: nothing to add
      for (let a = t.parent; a; a = a.parent) if (a.maskKind === MK.Dry || a.maskKind === MK.Wet) return;
      const dist = Math.min(t.dist, n.dist);
      if (!t.maskBuilt) {
        if (dist > MASK_MAX_DIST) return;
      } else {
        const complete = t.maskKnown >= 1 && (t.maskFine >= 1 || dist > MASK_FINE_DIST);
        if (complete || t.maskVer >= ver || now - t.maskTime < 1500) return;
        if (!p.changedSince(t.maskVer, t.wmin[0], t.wmin[2], t.wmax[0], t.wmax[2])) { t.maskVer = ver; return; }
      }
      t.maskQueued = frame;
      t.maskPrio = dist;
      jobs.push(t);
    };
    for (const n of this.drawList) consider(n);
    for (const n of this.maskList) consider(n);
    // nearest first; tiles never built before come before refreshes
    jobs.sort((a, b) => (+a.maskBuilt - +b.maskBuilt) || (a.maskPrio - b.maskPrio));
    if (jobs.length > 24) jobs.length = 24;
  }

  /** Build + upload one water mask. Returns false when the job was stale (no work done). */
  private buildMask(n: Node): boolean {
    const p = this.waterProvider;
    if (!p || n.state !== St.Ready) return false;
    const gl = this.gl;
    const ver = p.version;
    const size = maskSizeFor(n.z), bytes = size * size * 4;
    const buf = this.maskBuf.subarray(0, bytes);
    const info = p.build(n.b, size, buf);
    n.maskBuilt = true;
    n.maskVer = ver;
    n.maskTime = performance.now();
    n.maskKnown = info.known;
    n.maskFine = info.fine;
    let kind: MK;
    if (info.known <= 0) kind = MK.None;
    else if (info.known >= 1 && !info.anyWater) kind = MK.Dry;
    else if (info.allWater && allFarFromShore(buf)) kind = MK.Wet;
    else kind = MK.Tex;
    if (kind !== MK.Tex && n.mask) { gl.deleteTexture(n.mask); n.mask = null; this.maskBytes -= bytes; }
    if (kind === MK.Tex) {
      if (!n.mask) {
        n.mask = createTexture2D(gl, { width: size, height: size, internalFormat: gl.RGBA8, data: buf, filter: 'linear', wrap: 'clamp' });
        this.maskBytes += bytes;
      } else {
        gl.bindTexture(gl.TEXTURE_2D, n.mask);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      }
    }
    n.maskKind = kind;
    return true;
  }


  // ================================================================ CPU data for heightAt
  /** A drawn / focus tile close by lacks CPU data (decoded while far away): fetch + decode it again. */
  private wantCpuData(n: Node) {
    if (n.cpu || n.cpuPending || n.state !== St.Ready || n.z < CPU_ALWAYS_BELOW || n.cpuWanted === this.frame) return;
    n.cpuWanted = this.frame;
    this.cpuJobs.push(n);
  }

  private startCpuJobs() {
    const jobs = this.cpuJobs;
    if (jobs.length && performance.now() >= this.hostBackoffUntil && this.pool) {
      // deepest (most accurate) first, then nearest
      jobs.sort((a, b) => (b.z - a.z) || (a.dist - b.dist));
      for (const n of jobs) {
        if (this.cpuActive >= 2) break;
        if (!n.cpu && !n.cpuPending && n.state === St.Ready) this.fetchCpu(n);
      }
    }
    jobs.length = 0;
  }

  private fetchCpu(n: Node) {
    n.cpuPending = true;
    this.cpuActive++;
    const done = () => { n.cpuPending = false; this.cpuActive--; };
    cachedFetch(this.tileUrl(n.z, n.x, n.y), { mode: 'cors', credentials: 'omit' })
      .then(async (res) => {
        if (!res.ok || this.disposed || !this.pool) return;
        const buf = await res.arrayBuffer();
        if (this.disposed || !this.pool) return;
        const mesh = await this.pool.decode(buf, n.z, n.x, n.y, n.z <= RESAMPLE_MAX_LEVEL ? RESAMPLE_N : 0, true);
        // only attach to the very same loaded tile (it may have been evicted / reloaded meanwhile)
        if (!this.disposed && mesh.cpu && n.state === St.Ready && !n.cpu) this.setCpu(n, mesh.cpu);
      })
      .catch(() => { /* retried when still wanted */ })
      .finally(done);
  }
}

/** The mask is water everywhere and every texel is at least the saturation distance from the shore. */
function allFarFromShore(b: Uint8Array): boolean {
  for (let i = 2; i < b.length; i += 4) if (b[i] < 255) return false;
  return true;
}
