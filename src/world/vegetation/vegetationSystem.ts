// Instanced forest / tree renderer. See ARCHITECTURE.md for the shader contract.
//
// Design
//  * Trees live on a global jittered slot grid (placement.ts); four distance rings draw nested subsets of it:
//      ring 0  full density, LOD0 meshes (trunk, branches, hundreds of alpha-tested needle/leaf cards), cells 256 m
//      ring 1  ~75 % of slots, LOD1 meshes (reduced cards),  width x1.15,                            cells 512 m
//      ring 2  ~32 % of slots, LOD2 impostor billboards (side view + top disc, analytic), width x1.8, cells 1024 m
//      ring 3  ~11 % of slots, impostors, width x3,                                                  cells 1024 m
//    Rings overlap in a band and cross-fade with a complementary screen-door (Bayer) dither; the outermost
//    ring additionally shrinks + dithers away towards maxDistance.
//  * Settlements, buildings, roads, rails and airport areas thin out / exclude trees (placement masks from the vector tiles).
//  * Near the camera (< ~100 m) instanced grass / undergrowth tufts are drawn by GrassField (grass.ts).
//  * One instanced draw per (cell, species); cells are frustum culled. Instance buffers are sorted by species.
//  * Cells are generated on the main thread in ~2 ms slices (mask rasterisation steps, then candidate chunks).
import { Program, type GL } from '../../core/gl';
import { aabbInFrustum, frustumPlanes } from '../../core/math';
import type { Engine } from '../../engine/engine';
import type { FrameState, ShadowCascade, System } from '../../engine/types';
import {
  ForestClass, pointInPolygonSet, rasterizeMaskWorld, worldToTile,
  type LayerSelector, type VectorTile, type VectorTileService,
} from '../vector';
import { ATLAS_SIZE, buildAtlas, MAX_LEVEL } from './atlas';
import { GrassField, type GrassOptions, type GrassStats } from './grass';
import { anyLines, anyPolygons, dilate, orInto, RAIL_HALF_WIDTH, rasterizeStrips, roadHalfWidth, aerowayLineHalfWidth, URBAN_DENSE, URBAN_RES, type LineSource } from './landmask';
import { buildAllMeshes, CONIFER_CROWN_START, LOD_COUNT, VERTEX_STRIDE } from './meshes';
import { CellGenerator, INSTANCE_STRIDE, MAX_SCALE, MIN_SCALE, probePoints, resnapInstances, type CellResult, type NormalFn } from './placement';
import { GBUFFER_FS, GBUFFER_VS, IMPOSTOR_FS, IMPOSTOR_VS, registerVegetationChunks, SHADOW_FS, SHADOW_VS } from './shaders';
import { barkOf, CROWNS, SPECIES, SPECIES_COUNT, TREE_LINE } from './species';

export interface VegetationOptions {
  enabled?: boolean;
  /** 0..1 fraction of the tree slots that are used (default 1). */
  density?: number;
  /** Outer limit of the tree field in metres (default 8000). */
  maxDistance?: number;
  /** End of the LOD0 ring: full card meshes (default 190 m). */
  nearDistance?: number;
  /** End of the LOD1 ring: reduced meshes (default 850 m). */
  midDistance?: number;
  /** End of the first impostor ring (default 3200 m); beyond it only the thin outer impostor ring is drawn. */
  farDistance?: number;
  /** Near-field grass / undergrowth (default on). */
  grass?: boolean | GrassOptions;
  /** Render trees into the near shadow cascades (default true). */
  shadows?: boolean;
  seed?: number;
  /** Per-frame generation budget in ms (default 2). */
  budgetMs?: number;
  /** Max cached cells (default 1100). */
  maxCells?: number;
}

export interface VegetationStats {
  cells: number;
  readyCells: number;
  pendingCells: number;
  /** Instances in all cached cells / in visible cells of the last G-buffer pass. */
  instancesCached: number;
  instancesDrawn: number;
  drawCalls: number;
  shadowDrawCalls: number;
  trianglesDrawn: number;
  genMs: number;
  grass: GrassStats;
}

interface RingCfg {
  size: number;
  /** nominal slot keep ratio relative to ring 0 */
  ratio: number;
  keep: number;
  ws: number;
  hs: number;
  /** crossfade-in band (towards this ring from the inner ring), -2/-1 = none */
  inA: number; inB: number;
  /** crossfade-out band, 1e8 = none */
  outA: number; outB: number;
  /** distance where the ring's cells stop being needed */
  outerEnd: number;
  /** distance where the ring's cells start being needed */
  innerStart: number;
  shrink: number;
}

interface Job {
  phase: number;
  tiles: VectorTile[];
  zoom: number;
  dense: Uint8Array | null;
  loose: Uint8Array | null;
  shrub: Uint8Array | null;
  water: Uint8Array | null;
  reject: Uint8Array | null;
  urbanDense: Uint8Array | null;
  urbanRes: Uint8Array | null;
  gen: CellGenerator | null;
}

interface Cell {
  key: string;
  ring: number;
  minX: number; minZ: number; size: number; cx: number; cz: number;
  groundY: number;
  ready: boolean;
  dead: boolean;
  job: Job | null;
  prio: number;
  retryAt: number;
  rebuildAt: number;
  tries: number;
  zoom: number;
  count: number;
  data: ArrayBuffer | null;
  start: Uint32Array;
  minY: number; maxY: number;
  vbo: WebGLBuffer | null;
  vaos: (WebGLVertexArrayObject | null)[];
  probeH: Float32Array;
  probeAt: number;
  resnap: { from: number; range: { minY: number; maxY: number } } | null;
  lastUse: number;
}

interface GpuMesh { vbo: WebGLBuffer; ibo: WebGLBuffer; indexCount: number }

const RINGS = 4;
const ATLAS_UNIT = 6;
/** Mesh LOD drawn by each ring (2 = impostor). */
const LOD_OF_RING = [0, 1, 2, 2];
const MASK_SIZE = 128;
const MAX_TREE_H = 75;
const GEN_CHUNK = 384;

const forestSel = (accept: (c: number) => boolean): LayerSelector => (t: VectorTile) => [{ set: t.forest, originX: t.originX, originZ: t.originZ, accept }];
const DENSE_SEL = forestSel((c) => c === ForestClass.FOREST || c === 0);
const LOOSE_SEL = forestSel((c) => c === ForestClass.LOOSE_FOREST);
const landuseSel = (accept: (c: number) => boolean): LayerSelector => (t: VectorTile) => [{ set: t.landuse, originX: t.originX, originZ: t.originZ, accept }];
const AERO_SEL: LayerSelector = (t: VectorTile) => [
  { set: t.aeroways.runways, originX: t.originX, originZ: t.originZ },
  { set: t.aeroways.areas, originX: t.originX, originZ: t.originZ },
];
const SHRUB_SEL = forestSel((c) => c === ForestClass.WOODY_PLANT || c === ForestClass.SCRUB);

export class VegetationSystem implements System {
  readonly name = 'vegetation';
  enabled: boolean;
  density: number;
  maxDistance: number;
  nearDistance: number;
  midDistance: number;
  farDistance: number;
  shadows: boolean;
  seed: number;
  budgetMs: number;
  maxCells: number;

  private engine!: Engine;
  private gl!: GL;
  private svc: VectorTileService | null = null;
  private unsub: (() => void) | null = null;
  private progs: Program[] = [];
  private atlas: WebGLTexture | null = null;
  readonly grass: GrassField;
  private shadowProg!: Program;
  private meshes: GpuMesh[][] = [];
  private cells = new Map<string, Cell>();
  private cellList: Cell[] = [];
  private jobs: Cell[] = [];
  private cur: Cell | null = null;
  private resnaps: Cell[] = [];
  private cfg: RingCfg[] = [];
  private sig = '';
  private lastRefresh = { x: NaN, y: NaN, z: NaN, frame: -999 };
  private probeCursor = 0;
  private vis: Cell[][] = [[], [], [], []];
  private shadowPlanes = new Float32Array(24);
  private frameIndex = 0;
  private disposed = false;
  private _stats: VegetationStats = { cells: 0, readyCells: 0, pendingCells: 0, instancesCached: 0, instancesDrawn: 0, drawCalls: 0, shadowDrawCalls: 0, trianglesDrawn: 0, genMs: 0, grass: { cells: 0, ready: 0, pending: 0, blocks: 0, instancesDrawn: 0, drawCalls: 0, trianglesDrawn: 0 } };

  constructor(opts: VegetationOptions = {}) {
    this.enabled = opts.enabled ?? true;
    this.density = opts.density ?? 1;
    this.maxDistance = opts.maxDistance ?? 8000;
    this.nearDistance = opts.nearDistance ?? 190;
    this.midDistance = opts.midDistance ?? 850;
    this.farDistance = opts.farDistance ?? 3200;
    this.shadows = opts.shadows ?? true;
    this.seed = opts.seed ?? 1337;
    this.budgetMs = opts.budgetMs ?? 2;
    this.maxCells = opts.maxCells ?? 1100;
    const g = typeof opts.grass === 'object' ? opts.grass : {};
    this.grass = new GrassField({ enabled: opts.grass !== false, seed: this.seed + 11, ...g });
  }

  get stats(): Readonly<VegetationStats> { this._stats.grass = this.grass.stats as GrassStats; return this._stats; }
  /** Drop all cached trees (they regenerate). */
  invalidate() {
    for (const c of this.cellList) this.freeCell(c);
    this.cells.clear(); this.cellList.length = 0; this.jobs.length = 0; this.resnaps.length = 0; this.cur = null;
    this.lastRefresh.frame = -999;
  }

  // ================================================================ lifecycle
  init(engine: Engine) {
    this.engine = engine;
    const gl = this.gl = engine.gl;
    registerVegetationChunks();
    for (let lod = 0; lod < LOD_COUNT; lod++) {
      if (lod < 2) this.progs.push(new Program(gl, GBUFFER_VS, GBUFFER_FS, { defines: { LOD: lod }, label: `vegetation.gbuffer.lod${lod}` }));
      else this.progs.push(new Program(gl, IMPOSTOR_VS, IMPOSTOR_FS, { label: 'vegetation.impostor' }));
    }
    this.createAtlas();
    this.shadowProg = new Program(gl, SHADOW_VS, SHADOW_FS, { label: 'vegetation.shadow' });
    const all = buildAllMeshes();
    for (let s = 0; s < SPECIES_COUNT; s++) {
      const row: GpuMesh[] = [];
      for (let l = 0; l < LOD_COUNT; l++) {
        const m = all[s][l];
        const vbo = gl.createBuffer()!, ibo = gl.createBuffer()!;
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, m.vertices, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.indices, gl.STATIC_DRAW);
        row.push({ vbo, ibo, indexCount: m.indices.length });
      }
      this.meshes.push(row);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
    this.grass.init(gl);
    this.hookVector();
    engine.services.set('vegetation', this);
  }

  private createAtlas() {
    const gl = this.gl;
    const atlas = buildAtlas();
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    for (let L = 0; L <= MAX_LEVEL; L++) {
      const sz = ATLAS_SIZE >> L;
      gl.texImage2D(gl.TEXTURE_2D, L, gl.RGBA8, sz, sz, 0, gl.RGBA, gl.UNSIGNED_BYTE, atlas.levels[L]);
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, MAX_LEVEL);
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number));
    gl.bindTexture(gl.TEXTURE_2D, null);
    this.atlas = tex;
  }

  private hookVector() {
    if (this.svc) return;
    const svc = this.engine.services.get('vector') as VectorTileService | undefined;
    if (!svc) return;
    this.svc = svc;
    // a finer tile arriving makes coarse-generated cells stale
    this.unsub = svc.onTileLoaded((t) => {
      for (const c of this.cellList) {
        if (c.ready && c.zoom < t.z && c.minX < t.bounds.maxX && c.minX + c.size > t.bounds.minX && c.minZ < t.bounds.maxZ && c.minZ + c.size > t.bounds.minZ) {
          c.rebuildAt = Math.min(c.rebuildAt, performance.now() / 1000);
        }
      }
    });
  }

  dispose() {
    this.disposed = true;
    this.unsub?.();
    this.invalidate();
    const gl = this.gl;
    for (const row of this.meshes) for (const m of row) { gl.deleteBuffer(m.vbo); gl.deleteBuffer(m.ibo); }
    this.meshes = [];
    for (const p of this.progs) p.dispose();
    this.shadowProg?.dispose();
    if (this.atlas) gl.deleteTexture(this.atlas);
    this.atlas = null;
    this.grass.dispose();
    this.progs = [];
  }

  // ================================================================ queries (service 'vegetation')
  /** True when (x,z) lies in a forest polygon (dense / loose forest) below the tree line. */
  isForest(x: number, z: number): boolean {
    const svc = this.svc;
    if (!svc) return false;
    const tile = svc.tileAt(x, z, 14) ?? svc.tileAt(x, z);
    if (!tile || tile.forest.polygonOffsets.length <= 1) return false;
    const h = this.engine.terrain?.heightAt(x, z);
    if (h !== null && h !== undefined && h >= TREE_LINE) return false;
    return pointInPolygonSet(tile.forest, tile.originX, tile.originZ, x, z, (c) => c === ForestClass.FOREST || c === ForestClass.LOOSE_FOREST || c === 0);
  }

  /**
   * Height (m) of the tree canopy above the ground at (x,z): the highest crown of the generated trees covering the point
   * (cone / dome envelope), a typical stand height inside forest polygons that are not generated yet, otherwise 0.
   */
  canopyHeightAt(x: number, z: number): number {
    const terrain = this.engine?.terrain;
    const ground = terrain?.heightAt(x, z) ?? null;
    for (let r = 0; r < 3 && this.cfg.length; r++) {
      const S = this.cfg[r].size;
      const cell = this.cells.get(`${r}:${Math.floor(x / S)}:${Math.floor(z / S)}`);
      if (!cell || !cell.ready || !cell.data || !cell.count) continue;
      const f = new Float32Array(cell.data), b = new Uint8Array(cell.data);
      const ws = this.cfg[r].ws, hs = this.cfg[r].hs;
      let best = -1;
      for (let i = 0; i < cell.count; i++) {
        const dx = x - (cell.cx + f[i * 5]), dz = z - (cell.cz + f[i * 5 + 2]);
        const sp = b[i * INSTANCE_STRIDE + 19], info = SPECIES[sp];
        const mult = MIN_SCALE + (MAX_SCALE - MIN_SCALE) * (b[i * INSTANCE_STRIDE + 16] / 255);
        const Rs = info.crownRadius * mult * ws;
        const d2 = dx * dx + dz * dz;
        if (d2 > Rs * Rs) continue;
        const Hs = info.height * mult * hs * (0.9 + 0.2 * (b[i * INSTANCE_STRIDE + 18] / 255));
        const q = Math.sqrt(d2) / Rs;
        const conifer = info.kind <= 1;
        const top = f[i * 5 + 1] + Hs * (conifer ? 1 - 0.8 * q : 1 - 0.22 * q * q);
        if (top > best) best = top;
      }
      if (best >= 0) return Math.max(0, best - (ground ?? best));
    }
    return this.isForest(x, z) ? 17 : 0;
  }

  // ================================================================ config
  private updateConfig() {
    const d = Math.max(0, Math.min(1, this.density));
    const R3 = Math.max(2000, this.maxDistance);
    const R0 = Math.min(this.nearDistance, R3 * 0.1);
    const R1 = Math.min(Math.max(this.midDistance, R0 * 2), R3 * 0.4);
    const R2 = Math.min(Math.max(this.farDistance, R1 * 1.5), R3 * 0.8);
    const sig = `${d}|${R0}|${R1}|${R2}|${R3}|${this.seed}`;
    if (sig === this.sig) return;
    if (this.sig) this.invalidate();
    this.sig = sig;
    const hb = (r: number) => Math.max(25, r * 0.12);
    const a0 = R0 - hb(R0), b0 = R0 + hb(R0), a1 = R1 - hb(R1), b1 = R1 + hb(R1), a2 = R2 - hb(R2), b2 = R2 + hb(R2);
    const ratios = [1, 0.75, 0.32, 0.11];
    const sizes = [256, 512, 1024, 1024];
    const inA = [-2, a0, a1, a2], inB = [-1, b0, b1, b2];
    const outA = [a0, a1, a2, R3 * 0.72], outB = [b0, b1, b2, R3];
    const outerEnd = [b0, b1, b2, R3];
    const innerStart = [-1, a0, a1, a2];
    this.cfg = ratios.map((ratio, i) => {
      const ws = 1 / Math.sqrt(ratio);
      return {
        size: sizes[i], ratio, keep: Math.min(1, d * ratio), ws, hs: Math.sqrt(ws),
        inA: inA[i], inB: inB[i], outA: outA[i], outB: outB[i], outerEnd: outerEnd[i], innerStart: innerStart[i],
        shrink: i === 3 ? 1 : 0,
      };
    });
  }

  // ================================================================ update
  update(f: FrameState) {
    if (!this.enabled || this.disposed) return;
    this.frameIndex = f.frameIndex;
    this.hookVector();
    const terrain = f.engine.terrain;
    if (!this.svc || !terrain) return;
    this.updateConfig();
    const cam = f.camera.position;
    const lr = this.lastRefresh;
    if (f.frameIndex - lr.frame >= 8 || Math.hypot(cam[0] - lr.x, cam[1] - lr.y, cam[2] - lr.z) > 30) {
      this.refreshWanted(f);
      lr.x = cam[0]; lr.y = cam[1]; lr.z = cam[2]; lr.frame = f.frameIndex;
    }
    const t0 = performance.now();
    const end = t0 + this.budgetMs;
    while (performance.now() < end) {
      if (!this.advance(t0 / 1000)) break;
    }
    this._stats.genMs = performance.now() - t0;
    this.probeTerrain(f);
    this.grass.update(f, this.svc, 1.2);
    if (this.cellList.length > this.maxCells) this.evict();
    const s = this._stats;
    s.cells = this.cellList.length;
    s.pendingCells = this.jobs.length + (this.cur ? 1 : 0);
  }

  private cellDist(minX: number, minZ: number, size: number, y0: number, y1: number, cam: Float64Array): { dmin: number; dmaxH: number } {
    const dx = Math.max(minX - cam[0], 0, cam[0] - (minX + size)), dz = Math.max(minZ - cam[2], 0, cam[2] - (minZ + size));
    const dy = cam[1] > y1 ? cam[1] - y1 : cam[1] < y0 ? y0 - cam[1] : 0;
    const fx = Math.max(Math.abs(cam[0] - minX), Math.abs(cam[0] - minX - size)), fz = Math.max(Math.abs(cam[2] - minZ), Math.abs(cam[2] - minZ - size));
    return { dmin: Math.hypot(dx, dz, dy), dmaxH: Math.hypot(fx, fz) };
  }

  private refreshWanted(f: FrameState) {
    const cam = f.camera.position, planes = f.camera.planes, terrain = f.engine.terrain!;
    const camGround = cam[1] - f.camera.heightAboveGround;
    const frame = f.frameIndex;
    this.jobs.length = 0;
    for (let r = 0; r < RINGS; r++) {
      const c = this.cfg[r], S = c.size;
      const ix0 = Math.floor((cam[0] - c.outerEnd) / S), ix1 = Math.floor((cam[0] + c.outerEnd) / S);
      const iz0 = Math.floor((cam[2] - c.outerEnd) / S), iz1 = Math.floor((cam[2] + c.outerEnd) / S);
      for (let iz = iz0; iz <= iz1; iz++) {
        for (let ix = ix0; ix <= ix1; ix++) {
          const minX = ix * S, minZ = iz * S;
          const key = `${r}:${ix}:${iz}`;
          let cell = this.cells.get(key);
          const hx = Math.hypot(Math.max(minX - cam[0], 0, cam[0] - minX - S), Math.max(minZ - cam[2], 0, cam[2] - minZ - S));
          if (hx > c.outerEnd) continue;
          let g = cell ? cell.groundY : (terrain.heightAt(minX + S / 2, minZ + S / 2) ?? camGround);
          const y0 = cell && cell.ready ? cell.minY - 5 : g - 250, y1 = cell && cell.ready ? cell.maxY + MAX_TREE_H : g + 250;
          const { dmin, dmaxH } = this.cellDist(minX, minZ, S, y0, y1, cam);
          if (dmin > c.outerEnd || dmaxH < c.innerStart) continue;
          if (!cell) {
            cell = this.makeCell(key, r, ix, iz, g);
            this.cells.set(key, cell); this.cellList.push(cell);
          }
          cell.lastUse = frame;
          if (cell.ready && cell.rebuildAt <= performance.now() / 1000 && !cell.job && cell.tries < 4) {
            cell.job = this.makeJob(); cell.tries++;
          } else if (!cell.ready && !cell.job) cell.job = this.makeJob();
          if (cell.job) {
            const inF = aabbInFrustum(planes, minX - cam[0], y0 - cam[1], minZ - cam[2], minX + S - cam[0], y1 - cam[1], minZ + S - cam[2]);
            cell.prio = dmin * (inF ? 1 : 2.5) + r * 20;
            if (cell !== this.cur) this.jobs.push(cell);
          }
        }
      }
    }
    this.jobs.sort((a, b) => a.prio - b.prio);
    if (this.cur && this.cur.lastUse !== frame) { this.cur.job = null; this.cur = null; }
  }

  private makeCell(key: string, ring: number, ix: number, iz: number, groundY: number): Cell {
    const size = this.cfg[ring].size;
    return {
      key, ring, minX: ix * size, minZ: iz * size, size, cx: ix * size + size / 2, cz: iz * size + size / 2, groundY,
      ready: false, dead: false, job: null, prio: 0, retryAt: 0, rebuildAt: Infinity, tries: 0, zoom: 0, count: 0, data: null,
      start: new Uint32Array(SPECIES_COUNT + 1), minY: 0, maxY: 0, vbo: null, vaos: new Array(SPECIES_COUNT).fill(null),
      probeH: new Float32Array(5), probeAt: 0, resnap: null, lastUse: this.frameIndex,
    };
  }
  private makeJob(): Job { return { phase: 0, tiles: [], zoom: 14, dense: null, loose: null, shrub: null, water: null, reject: null, urbanDense: null, urbanRes: null, gen: null }; }

  // ================================================================ generation
  /** One unit of work (a mask raster / a candidate chunk / a resnap chunk). Returns false when idle. */
  private advance(now: number): boolean {
    // terrain re-snap first (cheap, visible)
    while (this.resnaps.length) {
      const c = this.resnaps[this.resnaps.length - 1];
      if (c.dead || !c.resnap || !c.data) { this.resnaps.pop(); continue; }
      const terrain = this.engine.terrain!;
      const rs = c.resnap;
      rs.from = resnapInstances(c.data, c.count, c.cx, c.cz, (x, z) => terrain.heightAt(x, z), rs.from, 700, rs.range);
      if (rs.from >= c.count) {
        c.resnap = null; this.resnaps.pop();
        if (c.count && rs.range.minY <= rs.range.maxY) { c.minY = rs.range.minY; c.maxY = rs.range.maxY; c.groundY = (c.minY + c.maxY) / 2; }
        if (c.vbo) { const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, c.vbo); gl.bufferSubData(gl.ARRAY_BUFFER, 0, c.data); gl.bindBuffer(gl.ARRAY_BUFFER, null); }
        this.probeInto(c);
      }
      return true;
    }
    if (!this.cur) {
      const nowMs = now;
      for (let i = 0; i < this.jobs.length; i++) {
        const c = this.jobs[i];
        if (c.dead || !c.job) { this.jobs.splice(i--, 1); continue; }
        if (c.retryAt > nowMs) continue;
        this.cur = c; this.jobs.splice(i, 1);
        break;
      }
      if (!this.cur) return false;
    }
    const cell = this.cur;
    if (cell.dead || !cell.job) { this.cur = null; return true; }
    this.stepJob(cell, cell.job, now);
    return true;
  }

  private coveredAt(cell: Cell, zoom: number): boolean {
    const svc = this.svc!;
    const e = 1, x0 = cell.minX + e, x1 = cell.minX + cell.size - e, z0 = cell.minZ + e, z1 = cell.minZ + cell.size - e;
    const pts = [cell.cx, cell.cz, x0, z0, x1, z0, x0, z1, x1, z1];
    for (let i = 0; i < 10; i += 2) {
      if (svc.tileAt(pts[i], pts[i + 1], zoom)) continue;
      const [tx, ty] = worldToTile(pts[i], pts[i + 1], zoom);
      if (!svc.isMissing(zoom, tx, ty)) return false; // not loaded yet
    }
    return true;
  }

  private stepJob(cell: Cell, job: Job, now: number) {
    const svc = this.svc!, terrain = this.engine.terrain!;
    const S = cell.size;
    switch (job.phase) {
      case 0: {
        let zoom = 0;
        if (this.coveredAt(cell, 14)) zoom = 14;
        else if (cell.ring > 0 && this.coveredAt(cell, 12)) zoom = 12;
        const e = 1, pts = [cell.cx, cell.cz, cell.minX + e, cell.minZ + e, cell.minX + S - e, cell.minZ + e, cell.minX + e, cell.minZ + S - e, cell.minX + S - e, cell.minZ + S - e];
        let terrainOk = true;
        for (let i = 0; i < 10; i += 2) if (terrain.heightAt(pts[i], pts[i + 1]) === null) { terrainOk = false; break; }
        if (!zoom || !terrainOk) { this.block(cell, now, 0.6); return; }
        job.zoom = zoom;
        job.tiles = svc.tilesInArea(cell.minX, cell.minZ, cell.minX + S, cell.minZ + S, zoom);
        job.phase = job.tiles.some((t) => t.forest.polygonOffsets.length > 1) ? 1 : 4;
        return;
      }
      case 1: job.dense = rasterizeMaskWorld(job.tiles, cell.minX, cell.minZ, cell.minX + S, cell.minZ + S, MASK_SIZE, DENSE_SEL); job.phase = 2; return;
      case 2: job.loose = rasterizeMaskWorld(job.tiles, cell.minX, cell.minZ, cell.minX + S, cell.minZ + S, MASK_SIZE, LOOSE_SEL); job.phase = 3; return;
      case 3: job.shrub = rasterizeMaskWorld(job.tiles, cell.minX, cell.minZ, cell.minX + S, cell.minZ + S, MASK_SIZE, SHRUB_SEL); job.phase = 4; return;
      case 4: {
        if (job.tiles.some((t) => t.water.polygonOffsets.length > 1)) job.water = rasterizeMaskWorld(job.tiles, cell.minX, cell.minZ, cell.minX + S, cell.minZ + S, MASK_SIZE, 'water');
        job.phase = 5;
        return;
      }
      case 5: {
        // built-up landuse: residential is thinned, industrial / commercial / campus land is (nearly) treeless
        if (anyPolygons(job.tiles, (t) => [t.landuse])) {
          job.urbanRes = rasterizeMaskWorld(job.tiles, cell.minX, cell.minZ, cell.minX + S, cell.minZ + S, MASK_SIZE, landuseSel(URBAN_RES));
          job.urbanDense = rasterizeMaskWorld(job.tiles, cell.minX, cell.minZ, cell.minX + S, cell.minZ + S, MASK_SIZE, landuseSel(URBAN_DENSE));
        }
        job.phase = 6;
        return;
      }
      case 6: {
        // buildings: no trees inside / right next to them, and the surroundings count as settlement even without landuse data
        if (cell.ring <= 1 && anyPolygons(job.tiles, (t) => [t.buildings])) {
          const px = S / MASK_SIZE;
          const b = rasterizeMaskWorld(job.tiles, cell.minX, cell.minZ, cell.minX + S, cell.minZ + S, MASK_SIZE, 'buildings');
          const near = dilate(b, MASK_SIZE, Math.ceil(2.5 / px));
          job.reject = job.reject ? orInto(job.reject, near) : near;
          const settle = dilate(b, MASK_SIZE, Math.ceil(20 / px));
          job.urbanRes = job.urbanRes ? orInto(job.urbanRes, settle) : settle;
        }
        job.phase = 7;
        return;
      }
      case 7: {
        // roads and railway lines stay free (trees on the asphalt look wrong)
        if (cell.ring <= 1 && (anyLines(job.tiles, (t) => [t.roads]) || anyLines(job.tiles, (t) => [t.rails]))) {
          const m = job.reject ?? new Uint8Array(MASK_SIZE * MASK_SIZE);
          const roads: LineSource[] = job.tiles.map((t) => ({ set: t.roads, originX: t.originX, originZ: t.originZ, hw: roadHalfWidth }));
          const rails: LineSource[] = job.tiles.map((t) => ({ set: t.rails, originX: t.originX, originZ: t.originZ, hw: () => RAIL_HALF_WIDTH }));
          rasterizeStrips(roads, cell.minX, cell.minZ, S, MASK_SIZE, m);
          rasterizeStrips(rails, cell.minX, cell.minZ, S, MASK_SIZE, m);
          job.reject = m;
        }
        job.phase = 8;
        return;
      }
      case 8: {
        // airports: runway / taxiway / apron areas with a wide margin, plus strips along the aeroway lines
        const hasPoly = anyPolygons(job.tiles, (t) => [t.aeroways.runways, t.aeroways.areas]);
        const hasLines = anyLines(job.tiles, (t) => [t.aeroways.lines]);
        if (hasPoly || hasLines) {
          const px = S / MASK_SIZE;
          const m = new Uint8Array(MASK_SIZE * MASK_SIZE);
          if (hasPoly) orInto(m, dilate(rasterizeMaskWorld(job.tiles, cell.minX, cell.minZ, cell.minX + S, cell.minZ + S, MASK_SIZE, AERO_SEL), MASK_SIZE, Math.ceil(55 / px)));
          if (hasLines) {
            const src: LineSource[] = job.tiles.map((t) => ({ set: t.aeroways.lines, originX: t.originX, originZ: t.originZ, hw: aerowayLineHalfWidth }));
            rasterizeStrips(src, cell.minX, cell.minZ, S, MASK_SIZE, m);
          }
          job.reject = job.reject ? orInto(job.reject, m) : m;
        }
        job.phase = 9;
        return;
      }
      case 9: {
        const extra: number[] = [];
        if (cell.ring <= 1) {
          for (const t of job.tiles) {
            const c = t.trees.coords;
            for (let i = 0; i + 1 < c.length; i += 2) {
              const x = t.originX + c[i], z = t.originZ + c[i + 1];
              if (x >= cell.minX && x < cell.minX + S && z >= cell.minZ && z < cell.minZ + S) extra.push(x, z);
            }
          }
        }
        const normalAt: NormalFn | null = terrain.normalAt ? (x, z, out) => terrain.normalAt!(x, z, out) : null;
        job.gen = new CellGenerator({
          minX: cell.minX, minZ: cell.minZ, size: S, maskSize: MASK_SIZE,
          dense: job.dense, loose: job.loose, shrub: job.shrub, water: job.water,
          reject: job.reject, urbanDense: job.urbanDense, urbanRes: job.urbanRes,
          seed: this.seed, keep: this.cfg[cell.ring].keep,
          heightAt: (x, z) => terrain.heightAt(x, z), normalAt, extra,
        });
        job.phase = 10;
        return;
      }
      default: {
        const gen = job.gen!;
        if (gen.step(GEN_CHUNK)) this.finishCell(cell, gen.result(), job.zoom, now);
      }
    }
  }

  private block(cell: Cell, now: number, delay: number) {
    cell.retryAt = now + delay * (1 + Math.random() * 0.3);
    this.jobs.push(cell);
    this.cur = null;
  }

  private finishCell(cell: Cell, res: CellResult, zoom: number, now: number) {
    const gl = this.gl;
    // free the old GPU data (rebuild)
    if (cell.vbo) gl.deleteBuffer(cell.vbo);
    for (let i = 0; i < cell.vaos.length; i++) if (cell.vaos[i]) { gl.deleteVertexArray(cell.vaos[i]!); cell.vaos[i] = null; }
    cell.vbo = null;
    cell.count = res.count; cell.data = res.data; cell.start = res.start;
    cell.minY = res.minY; cell.maxY = res.maxY;
    if (res.count) {
      cell.groundY = (res.minY + res.maxY) / 2;
      cell.vbo = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, cell.vbo);
      gl.bufferData(gl.ARRAY_BUFFER, res.data, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }
    cell.zoom = zoom;
    cell.ready = true;
    cell.job = null;
    cell.resnap = null;
    this.cur = null;
    // incomplete terrain, or generated from coarse vector data: schedule a rebuild
    cell.rebuildAt = res.incomplete > 0 ? now + 4 : zoom < 14 ? now + 3600 : Infinity;
    if (zoom === 14 && res.incomplete === 0) cell.tries = 0;
    this.probeInto(cell);
    cell.probeAt = now + 1 + Math.random();
  }

  private probeInto(cell: Cell) {
    const terrain = this.engine.terrain!;
    const p = probePoints(cell.minX, cell.minZ, cell.size);
    for (let i = 0; i < 5; i++) cell.probeH[i] = terrain.heightAt(p[i * 2], p[i * 2 + 1]) ?? NaN;
  }

  /** Detect improved terrain under ready cells and re-snap tree bases. */
  private probeTerrain(f: FrameState) {
    const n = this.cellList.length;
    if (!n) return;
    const terrain = f.engine.terrain!;
    const now = performance.now() / 1000;
    // tolerated height error per ring (m): a tree base off by more than this shows a bare trunk ("palm") or sinks in
    const thr = [0.3, 0.5, 0.8, 1.2];
    for (let k = 0, checked = 0; k < n && checked < 8; k++) {
      this.probeCursor = (this.probeCursor + 1) % n;
      const c = this.cellList[this.probeCursor];
      if (!c.ready || c.dead || c.resnap || !c.count || !c.data || c.probeAt > now) continue;
      c.probeAt = now + 0.6 + Math.random() * 0.5;
      checked++;
      const p = probePoints(c.minX, c.minZ, c.size);
      let bad = false;
      for (let i = 0; i < 5; i++) {
        const h = terrain.heightAt(p[i * 2], p[i * 2 + 1]);
        const old = c.probeH[i];
        if (h !== null && (Number.isNaN(old) || Math.abs(h - old) > thr[c.ring])) { bad = true; break; }
      }
      if (!bad) {
        // compare the stored base height of a few real instances with the terrain as it is now (finer tiles may have arrived)
        const fl = new Float32Array(c.data);
        const m = Math.min(c.count, 6);
        for (let j = 0; j < m && !bad; j++) {
          const idx = (Math.floor(Math.random() * c.count)) | 0;
          const h = terrain.heightAt(c.cx + fl[idx * 5], c.cz + fl[idx * 5 + 2]);
          if (h !== null && Math.abs(h - fl[idx * 5 + 1]) > thr[c.ring]) bad = true;
        }
      }
      if (bad) {
        c.resnap = { from: 0, range: { minY: Infinity, maxY: -Infinity } };
        this.resnaps.push(c);
      }
    }
  }

  private evict() {
    const frame = this.frameIndex;
    const cand = this.cellList.filter((c) => frame - c.lastUse > 120 && c !== this.cur).sort((a, b) => a.lastUse - b.lastUse);
    let excess = this.cellList.length - this.maxCells;
    for (const c of cand) {
      if (excess-- <= 0) break;
      this.freeCell(c);
      this.cells.delete(c.key);
    }
    this.cellList = this.cellList.filter((c) => !c.dead);
    this.probeCursor = 0;
  }

  private freeCell(c: Cell) {
    const gl = this.gl;
    c.dead = true; c.job = null; c.resnap = null;
    if (c.vbo) gl.deleteBuffer(c.vbo);
    for (const v of c.vaos) if (v) gl.deleteVertexArray(v);
    c.vbo = null; c.data = null; c.ready = false;
  }

  // ================================================================ rendering
  private vaoFor(cell: Cell, sp: number): WebGLVertexArrayObject {
    let vao = cell.vaos[sp];
    if (vao) return vao;
    const gl = this.gl;
    const mesh = this.meshes[sp][LOD_OF_RING[cell.ring]];
    vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vbo);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, VERTEX_STRIDE, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, VERTEX_STRIDE, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, VERTEX_STRIDE, 24);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.FLOAT, false, VERTEX_STRIDE, 32);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ibo);
    gl.bindBuffer(gl.ARRAY_BUFFER, cell.vbo);
    const off = cell.start[sp] * INSTANCE_STRIDE;
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, INSTANCE_STRIDE, off); gl.vertexAttribDivisor(4, 1);
    gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 4, gl.UNSIGNED_BYTE, true, INSTANCE_STRIDE, off + 16); gl.vertexAttribDivisor(5, 1);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    cell.vaos[sp] = vao;
    return vao;
  }

  renderGBuffer(f: FrameState) {
    const s = this._stats;
    s.instancesDrawn = 0; s.drawCalls = 0; s.trianglesDrawn = 0;
    if (!this.enabled || this.disposed || !this.progs.length || !this.cfg.length) return;
    const gl = this.gl;
    const cam = f.camera.position, planes = f.camera.planes;
    let cached = 0, ready = 0;
    for (let r = 0; r < RINGS; r++) this.vis[r].length = 0;
    for (const c of this.cellList) {
      if (!c.ready || c.dead) continue;
      ready++; cached += c.count;
      if (!c.count || !c.vbo) continue;
      const cf = this.cfg[c.ring];
      const { dmin, dmaxH } = this.cellDist(c.minX, c.minZ, c.size, c.minY - 5, c.maxY + MAX_TREE_H, cam);
      if (dmin > cf.outerEnd || dmaxH < cf.innerStart) continue;
      if (!aabbInFrustum(planes, c.minX - cam[0], c.minY - 5 - cam[1], c.minZ - cam[2], c.minX + c.size - cam[0], c.maxY + MAX_TREE_H - cam[1], c.minZ + c.size - cam[2])) continue;
      this.vis[c.ring].push(c);
    }
    s.readyCells = ready; s.instancesCached = cached;
    const cull = gl.isEnabled(gl.CULL_FACE);
    if (cull) gl.disable(gl.CULL_FACE); // leaf / needle cards are double sided
    for (let r = 0; r < RINGS; r++) {
      const list = this.vis[r];
      if (!list.length) continue;
      const cf = this.cfg[r];
      const lod = LOD_OF_RING[r];
      const p = this.progs[lod].use();
      if (lod < 2) { if (!this.atlas) continue; p.setTex('u_atlas', ATLAS_UNIT, this.atlas); }
      p.set4f('u_ring', cf.ws, cf.hs, 0, cf.shrink);
      p.set4f('u_fade', cf.inA, cf.inB, cf.outA, cf.outB);
      const lOrigin = p.loc('u_origin');
      for (let sp = 0; sp < SPECIES_COUNT; sp++) {
        const info = SPECIES[sp], mesh = this.meshes[sp][lod];
        p.set4f('u_pal', info.albedo[0], info.albedo[1], info.albedo[2], info.kind);
        if (lod === 2) {
          p.set4f('u_imp', info.height, info.crownRadius, sp, 0);
          const cw = CROWNS[sp];
          if (cw) p.set4f('u_crown', cw.bottom, cw.e, cw.p, cw.trunkR);
          else p.set4f('u_crown', (CONIFER_CROWN_START[sp] ?? 0) / info.height, 0, 0, 0);
        } else {
          const bk = barkOf(sp);
          p.set4f('u_bark', bk[0], bk[1], bk[2], bk[3]);
        }
        for (const c of list) {
          const n = c.start[sp + 1] - c.start[sp];
          if (!n) continue;
          gl.uniform3f(lOrigin, c.minX + c.size / 2 - cam[0], -cam[1], c.minZ + c.size / 2 - cam[2]);
          gl.bindVertexArray(this.vaoFor(c, sp));
          gl.drawElementsInstanced(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_SHORT, 0, n);
          s.drawCalls++; s.instancesDrawn += n; s.trianglesDrawn += (mesh.indexCount / 3) * n;
        }
      }
    }
    gl.bindVertexArray(null);
    this.grass.render(f);
    if (cull) gl.enable(gl.CULL_FACE);
    gl.activeTexture(gl.TEXTURE0);
  }

  renderShadow(f: FrameState, cascade: ShadowCascade) {
    this._stats.shadowDrawCalls = cascade.index === 0 ? 0 : this._stats.shadowDrawCalls;
    if (!this.enabled || !this.shadows || this.disposed || !this.shadowProg || !this.cfg.length || cascade.radius > 3500) return;
    const gl = this.gl, cam = f.camera.position;
    frustumPlanes(this.shadowPlanes, cascade.viewProj);
    const pl = this.shadowPlanes;
    const p = this.shadowProg.use();
    p.setTex('u_atlas', ATLAS_UNIT, this.atlas);
    p.setMat4('u_shadowViewProj', cascade.viewProj);
    p.set4f('u_ring', 1, 1, 0, 0);
    p.set4f('u_fade', -2, -1, 1e8, 2e8);
    const lOrigin = p.loc('u_origin');
    // far cascades also take the reduced LOD1 meshes; impostor rings never cast shadows
    const maxRing = cascade.radius > 260 ? 1 : 0;
    for (let sp = 0; sp < SPECIES_COUNT; sp++) {
      const info = SPECIES[sp];
      p.set4f('u_pal', info.albedo[0], info.albedo[1], info.albedo[2], info.kind);
      for (const c of this.cellList) {
        if (!c.ready || c.dead || !c.vbo || c.ring > maxRing) continue;
        const n = c.start[sp + 1] - c.start[sp];
        if (!n) continue;
        const lim = Math.min(this.cfg[c.ring].outerEnd, cascade.radius * 1.3);
        const dx = Math.max(c.minX - cam[0], 0, cam[0] - c.minX - c.size), dz = Math.max(c.minZ - cam[2], 0, cam[2] - c.minZ - c.size);
        if (dx * dx + dz * dz > lim * lim) continue;
        // 4 side planes only: casters above/below the cascade volume still shade it
        const x0 = c.minX - cam[0], x1 = x0 + c.size, y0 = c.minY - 5 - cam[1], y1 = c.maxY + MAX_TREE_H - cam[1], z0 = c.minZ - cam[2], z1 = z0 + c.size;
        let out = false;
        for (let i = 0; i < 4 && !out; i++) {
          const a = pl[i * 4], b = pl[i * 4 + 1], cc = pl[i * 4 + 2];
          if (a * (a > 0 ? x1 : x0) + b * (b > 0 ? y1 : y0) + cc * (cc > 0 ? z1 : z0) + pl[i * 4 + 3] < 0) out = true;
        }
        if (out) continue;
        const rc = this.cfg[c.ring];
        gl.uniform4f(p.loc('u_ring'), rc.ws, rc.hs, 0, 0);
        gl.uniform3f(lOrigin, c.minX + c.size / 2 - cam[0], -cam[1], c.minZ + c.size / 2 - cam[2]);
        gl.bindVertexArray(this.vaoFor(c, sp));
        gl.drawElementsInstanced(gl.TRIANGLES, this.meshes[sp][LOD_OF_RING[c.ring]].indexCount, gl.UNSIGNED_SHORT, 0, n);
        this._stats.shadowDrawCalls++;
      }
    }
    gl.bindVertexArray(null);
    gl.activeTexture(gl.TEXTURE0);
  }
}
