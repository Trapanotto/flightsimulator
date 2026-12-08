// AirportsSystem: runway / taxiway / approach / PAPI lights (transparent pass), beacon, windsocks, pavement with markings,
// terminals / hangars / towers / jet bridges / tanks, parked aircraft, vehicles and signs (G-buffer + shadow pass).
// Register AFTER the terrain system.
import { Mesh, Program, type GL } from '../../core/gl';
import { smoothstep, sphereInFrustum } from '../../core/math';
import type { Engine } from '../../engine/engine';
import type { FrameState, ShadowCascade, System } from '../../engine/types';
import { AIRPORTS, groundHeight, setTerrainProvider, setWindHint, windsockSites, type Airport, type WindsockSite } from './data';
import { DECAL_FLOATS, INST_FLOATS, PAVE_FLOATS, buildAirportGeo, type AirportGeo, type InstKind } from './buildGeo';
import { getLayout } from './layout';
import { surfaceHeight } from './surface';
import { LIGHT_FLOATS, buildAirportLights, type AirportLights } from './lights';
import { LIGHT_FS, LIGHT_VS, POOL_FS, POOL_VS, SOCK_FS, SOCK_VS } from './shaders';
import { buildSockMesh } from './sockMesh';
import { DECAL_FS, DECAL_VS, PAVE_FS, PAVE_VS } from './surfaceShaders';
import { PLANE_FS, STRUCT_FS, STRUCT_SHADOW_FS, STRUCT_SHADOW_VS, STRUCT_VS } from './structShaders';
import {
  TEMPLATE_FLOATS, buildAirlinerTemplate, buildBoxTemplate, buildCylinderTemplate, buildLightTemplate, buildPrismTemplate,
  type TemplateMesh,
} from './templates';

const BUILD_RANGE = 40_000;
const DRAW_RANGE = 45_000;
const FREE_RANGE = 70_000;
const SOCK_RANGE = 8_000;
/** Distances at which the lights are re-snapped to the (hopefully better) terrain. */
const RESNAP = [12_000, 4_000, 1_500];
const MAX_SOCKS = 48;
/** Draw ranges (m from the airport reference point) of the pavement and of the structure / aircraft instances. */
const PAVE_RANGE = 16_000;
const STRUCT_RANGE = 8_000;
const INST_KINDS: InstKind[] = ['box', 'prism', 'cyl', 'airliner', 'light'];

interface GpuGeo {
  pave: Mesh | null;
  paveCount: number;
  decal: Mesh | null;
  decalCount: number;
  inst: Partial<Record<InstKind, { mesh: Mesh; count: number }>>;
  pools: Mesh | null;
  poolCount: number;
}

interface State {
  ap: Airport;
  sites: WindsockSite[];
  lights: AirportLights | null;
  mesh: Mesh | null;
  dirty: boolean;
  stage: number;
  geo: AirportGeo | null;
  gpu: GpuGeo | null;
  geoDirty: boolean;
  probes: [number, number][];
  probeVals: Float64Array;
  nextProbe: number;
  dist: number;
}

export class AirportsSystem implements System {
  readonly name = 'airports';
  private engine: Engine | null = null;
  private states: State[] = AIRPORTS.map((ap) => {
    // terrain probes: re-snap the pavement / lights / buildings when the terrain data under them changes (finer tiles arrive)
    const probes: [number, number][] = [];
    for (const r of ap.runways) {
      const [a, b] = r.ends;
      const n = Math.min(24, Math.max(2, Math.ceil(r.length / 150)));
      for (let i = 0; i <= n; i++) probes.push([a.position[0] + ((b.position[0] - a.position[0]) * i) / n, a.position[2] + ((b.position[2] - a.position[2]) * i) / n]);
    }
    const lay = getLayout(ap);
    for (const a of lay.aprons) probes.push([a.cx, a.cz]);
    for (const t of lay.taxiways) { const m = t.pts[Math.floor(t.pts.length / 2)]; probes.push([m[0], m[1]]); }
    for (const st of lay.structs.slice(0, 12)) probes.push([st.x, st.z]);
    return { ap, sites: windsockSites(ap), lights: null, mesh: null, dirty: false, stage: 0, geo: null, gpu: null, geoDirty: false, probes, probeVals: new Float64Array(probes.length).fill(-1e9), nextProbe: 0, dist: Infinity };
  });
  private gain = new Float32Array(4);
  private lightProg: Program | null = null;
  private sockProg: Program | null = null;
  private sockMesh: Mesh | null = null;
  private sockInst = new Float32Array(MAX_SOCKS * 4);
  private sockIdxCount = 0;
  private gl: GL | null = null;
  private paveProg: Program | null = null;
  private decalProg: Program | null = null;
  private structProg: Program | null = null;
  private planeProg: Program | null = null;
  private shadowProg: Program | null = null;
  private templates: Record<InstKind, TemplateMesh> | null = null;
  private poolProg: Program | null = null;
  private nightK = 0;

  init(engine: Engine) {
    this.engine = engine;
    setTerrainProvider(() => engine.terrain);
    engine.services.set('airports', this);
  }

  private ground = (x: number, z: number): number | null => {
    const t = this.engine?.terrain;
    const h = t ? t.heightAt(x, z) : null;
    return h === null || h === undefined || !Number.isFinite(h) ? null : h;
  };

  private probeChanged(s: State): boolean {
    let changed = false;
    for (let i = 0; i < s.probes.length; i++) {
      const h = this.ground(s.probes[i][0], s.probes[i][1]) ?? -1e9;
      if (Math.abs(h - s.probeVals[i]) > 0.1) changed = true;
      s.probeVals[i] = h;
    }
    return changed;
  }

  private rebuild(s: State) {
    const layout = getLayout(s.ap);
    s.lights = buildAirportLights(s.ap, this.ground, layout);
    s.geo = buildAirportGeo(s.ap, layout, this.ground);
    s.geoDirty = true;
    s.dirty = true;
    for (let i = 0; i < s.probes.length; i++) s.probeVals[i] = this.ground(s.probes[i][0], s.probes[i][1]) ?? -1e9;
  }

  update(frame: FrameState) {
    const env = frame.env, cam = frame.camera.position;
    setWindHint(env.wind[0], env.wind[2]);
    // ---- brightness (night / low visibility)
    const night = smoothstep(0.12, -0.08, env.sunDir[1]);
    const lowVis = Math.max(smoothstep(9000, 2000, env.visibility), smoothstep(0.5, 1.0, env.precipitation) * 0.5);
    const steady = Math.max(night, lowVis * 0.6, 0.02);
    this.nightK = night;
    this.gain[0] = steady;
    this.gain[1] = 1.0 - 0.3 * night;                       // strobes: bright by day too
    this.gain[2] = 1.0 - 0.65 * night;                      // PAPI: very bright by day, dimmed at night
    this.gain[3] = Math.max(night, lowVis * 0.7);           // beacon: sunset to sunrise / poor visibility

    let built = 0;
    for (const s of this.states) {
      const dx = s.ap.position[0] - cam[0], dz = s.ap.position[2] - cam[2];
      s.dist = Math.hypot(dx, dz);
      if (s.dist > FREE_RANGE && (s.mesh || s.gpu || s.geo)) { s.mesh?.dispose(); s.mesh = null; this.freeGpu(s); s.geo = null; s.lights = null; s.stage = 0; continue; }
      if (s.dist > BUILD_RANGE) continue;
      if (built >= 1) continue; // at most one build per frame
      const wantStage = 1 + RESNAP.filter((r) => s.dist < r).length;
      if (!s.lights) { this.rebuild(s); s.stage = wantStage; built++; continue; }
      if (wantStage > s.stage) { this.rebuild(s); s.stage = wantStage; built++; continue; }
      if (s.dist < RESNAP[0] && frame.time >= s.nextProbe) {
        s.nextProbe = frame.time + 3;
        if (this.probeChanged(s)) { this.rebuild(s); built++; }
      }
    }
  }

  // ---------------------------------------------------------------- transparent: lights
  renderTransparent(frame: FrameState) {
    const gl = frame.gl;
    let prog = this.lightProg;
    if (!prog || this.gl !== gl) {
      this.gl = gl;
      prog = this.lightProg = new Program(gl, LIGHT_VS, LIGHT_FS, { label: 'airport-lights' });
    }
    const cam = frame.camera.position, planes = frame.camera.planes;
    let bound = false;
    for (const s of this.states) {
      const L = s.lights;
      if (!L || L.count === 0 || s.dist > DRAW_RANGE) continue;
      const ap = s.ap;
      const rx = ap.position[0] - cam[0], ry = ap.position[1] - cam[1], rz = ap.position[2] - cam[2];
      if (!sphereInFrustum(planes, rx, ry, rz, ap.radius + 1500)) continue;
      if (!s.mesh) {
        s.mesh = new Mesh(gl, [
          { data: new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), attribs: [{ loc: 0, size: 2 }] },
          { data: L.data, stride: LIGHT_FLOATS * 4, attribs: [0, 1, 2, 3].map((k) => ({ loc: 4 + k, size: 4 as const, offset: k * 16, divisor: 1 })) },
        ], new Uint16Array([0, 1, 2, 0, 2, 3]));
        s.dirty = false;
      } else if (s.dirty) {
        s.mesh.updateBuffer(1, L.data, true);
        s.dirty = false;
      }
      if (!bound) {
        prog.use();
        prog.set4f('u_gain', this.gain[0], this.gain[1], this.gain[2], this.gain[3]);
        gl.disable(gl.CULL_FACE);
        bound = true;
      }
      prog.set3f('u_origin', rx, ry, rz);
      s.mesh.draw(L.count);
    }
    // apron floodlight pools on the ground (night only)
    if (this.nightK > 0.02 && this.poolProg) {
      let pb = false;
      for (const s of this.states) {
        const g = s.gpu;
        if (!g?.pools || s.dist > 6000) continue;
        const ap = s.ap;
        if (!pb) { this.poolProg.use().set1f('u_pool', this.nightK); gl.disable(gl.CULL_FACE); pb = true; }
        this.poolProg.set3f('u_origin', ap.position[0] - cam[0], ap.position[1] - cam[1], ap.position[2] - cam[2]);
        g.pools.draw(undefined, g.poolCount);
      }
    }
  }

  /**
   * Pavement top surface height (m AMSL) at (x, z) – terrain height + a few cm on runways / taxiways / aprons, null elsewhere
   * (or while no terrain data exists there). Available as `engine.services.get('airports')`.
   */
  surfaceHeightAt(x: number, z: number): number | null {
    let best: State | null = null, bd = Infinity;
    for (const s of this.states) {
      const d = Math.hypot(x - s.ap.position[0], z - s.ap.position[2]);
      if (d < s.ap.radius + 600 && d < bd) { bd = d; best = s; }
    }
    return best ? surfaceHeight(best.ap, getLayout(best.ap), (px, pz) => this.ground(px, pz), x, z) : null;
  }

  private freeGpu(s: State) {
    const g = s.gpu;
    if (!g) return;
    g.pave?.dispose(); g.decal?.dispose(); g.pools?.dispose();
    for (const k of INST_KINDS) g.inst[k]?.mesh.dispose();
    s.gpu = null;
  }

  private ensurePrograms(gl: GL) {
    if (this.paveProg && this.gl === gl) return;
    this.gl = gl;
    this.paveProg = new Program(gl, PAVE_VS, PAVE_FS, { label: 'airport-pavement' });
    this.decalProg = new Program(gl, DECAL_VS, DECAL_FS, { label: 'airport-decals' });
    this.structProg = new Program(gl, STRUCT_VS, STRUCT_FS, { label: 'airport-structures' });
    this.planeProg = new Program(gl, STRUCT_VS, PLANE_FS, { label: 'airport-aircraft' });
    this.shadowProg = new Program(gl, STRUCT_SHADOW_VS, STRUCT_SHADOW_FS, { label: 'airport-shadow' });
    this.poolProg = new Program(gl, POOL_VS, POOL_FS, { label: 'airport-pools' });
    this.templates = {
      box: buildBoxTemplate(), prism: buildPrismTemplate(), cyl: buildCylinderTemplate(),
      airliner: buildAirlinerTemplate(), light: buildLightTemplate(),
    };
  }

  /** Uploads the CPU geometry of one airport (after a rebuild). */
  private uploadGeo(gl: GL, s: State) {
    this.freeGpu(s);
    const geo = s.geo;
    if (!geo || !this.templates) { s.geoDirty = false; return; }
    const g: GpuGeo = { pave: null, paveCount: 0, decal: null, decalCount: 0, inst: {}, pools: null, poolCount: 0 };
    if (geo.pools.count > 0) {
      g.pools = new Mesh(gl, [{ data: geo.pools.vertices, stride: 20, attribs: [{ loc: 0, size: 3, offset: 0 }, { loc: 1, size: 2, offset: 12 }] }], geo.pools.indices, geo.pools.count);
      g.poolCount = geo.pools.count;
    }
    if (geo.pave.count > 0) {
      g.pave = new Mesh(gl, [{
        data: geo.pave.vertices, stride: PAVE_FLOATS * 4,
        attribs: [
          { loc: 0, size: 3, offset: 0 }, { loc: 2, size: 2, offset: 12 }, { loc: 3, size: 4, offset: 20 }, { loc: 4, size: 4, offset: 36 },
        ],
      }], geo.pave.indices, geo.pave.count);
      g.paveCount = geo.pave.count;
    }
    if (geo.decals.count > 0) {
      g.decal = new Mesh(gl, [{
        data: geo.decals.vertices, stride: DECAL_FLOATS * 4,
        attribs: [{ loc: 0, size: 3, offset: 0 }, { loc: 3, size: 3, offset: 12 }, { loc: 2, size: 2, offset: 24 }],
      }], geo.decals.indices, geo.decals.count);
      g.decalCount = geo.decals.count;
    }
    for (const k of INST_KINDS) {
      const n = geo.instCount[k];
      if (n === 0) continue;
      const t = this.templates[k];
      const mesh = new Mesh(gl, [
        {
          data: t.vertices, stride: TEMPLATE_FLOATS * 4,
          attribs: [{ loc: 0, size: 3, offset: 0 }, { loc: 1, size: 3, offset: 12 }, { loc: 2, size: 2, offset: 24 }],
        },
        {
          data: geo.inst[k], stride: INST_FLOATS * 4,
          attribs: [0, 1, 2].map((j) => ({ loc: 4 + j, size: 4 as const, offset: j * 16, divisor: 1 })),
        },
      ], t.indices);
      g.inst[k] = { mesh, count: n };
    }
    s.gpu = g;
    s.geoDirty = false;
  }

  private drawAirportGeo(gl: GL, frame: FrameState) {
    this.ensurePrograms(gl);
    const cam = frame.camera.position, planes = frame.camera.planes;
    let first = true;
    for (const s of this.states) {
      if (s.dist > PAVE_RANGE || !s.geo) continue;
      const ap = s.ap;
      const rx = ap.position[0] - cam[0], ry = ap.position[1] - cam[1], rz = ap.position[2] - cam[2];
      if (!sphereInFrustum(planes, rx, ry, rz, ap.radius + 400)) continue;
      if (s.geoDirty || !s.gpu) this.uploadGeo(gl, s);
      const g = s.gpu;
      if (!g) continue;
      if (first) { gl.disable(gl.CULL_FACE); first = false; }
      if (g.pave) {
        const p = this.paveProg!.use();
        p.set3f('u_origin', rx, ry, rz);
        g.pave.draw(undefined, g.paveCount);
      }
      if (g.decal) {
        const p = this.decalProg!.use();
        p.set3f('u_origin', rx, ry, rz);
        g.decal.draw(undefined, g.decalCount);
      }
      if (s.dist > STRUCT_RANGE) continue;
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      const sp = this.structProg!.use();
      sp.set3f('u_origin', rx, ry, rz);
      for (const k of ['box', 'prism', 'cyl'] as InstKind[]) { const m = g.inst[k]; if (m) m.mesh.draw(m.count); }
      const pp = this.planeProg!.use();
      pp.set3f('u_origin', rx, ry, rz);
      for (const k of ['airliner', 'light'] as InstKind[]) {
        const m = g.inst[k];
        if (!m) continue;
        pp.set1f('u_kind', k === 'light' ? 1 : 0);
        m.mesh.draw(m.count);
      }
      gl.disable(gl.CULL_FACE);
    }
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.bindVertexArray(null);
  }

  renderShadow(frame: FrameState, cascade: ShadowCascade) {
    const gl = frame.gl;
    this.ensurePrograms(gl);
    const cam = frame.camera.position;
    const maxD = cascade.radius * 1.5;
    let bound = false;
    for (const s of this.states) {
      if (!s.gpu || s.dist > STRUCT_RANGE || s.dist - s.ap.radius > maxD) continue;
      const ap = s.ap;
      if (!bound) {
        const p = this.shadowProg!.use();
        p.setMat4('u_shadowViewProj', cascade.viewProj);
        bound = true;
      }
      this.shadowProg!.set3f('u_origin', ap.position[0] - cam[0], ap.position[1] - cam[1], ap.position[2] - cam[2]);
      for (const k of INST_KINDS) { const m = s.gpu.inst[k]; if (m) m.mesh.draw(m.count); }
    }
    if (bound) gl.bindVertexArray(null);
  }

  // ---------------------------------------------------------------- G-buffer: pavement, structures, windsocks
  renderGBuffer(frame: FrameState) {
    const gl = frame.gl;
    this.drawAirportGeo(gl, frame);
    const cam = frame.camera.position, planes = frame.camera.planes;
    let n = 0;
    const I = this.sockInst;
    for (const s of this.states) {
      if (s.dist > SOCK_RANGE) continue;
      for (let k = 0; k < s.sites.length && n < MAX_SOCKS; k++) {
        const site = s.sites[k];
        const gy = s.lights?.sockGround[k] ?? groundHeight(site.x, site.z, site.ground);
        const rx = site.x - cam[0], ry = gy - cam[1], rz = site.z - cam[2];
        if (!sphereInFrustum(planes, rx, ry + 4, rz, 8)) continue;
        I[n * 4] = rx; I[n * 4 + 1] = ry; I[n * 4 + 2] = rz; I[n * 4 + 3] = (k * 1.7 + (site.x % 10)) % 20;
        n++;
      }
    }
    if (!n) return;
    if (!this.sockProg || this.gl !== gl) {
      this.gl = gl;
      this.sockProg = new Program(gl, SOCK_VS, SOCK_FS, { label: 'airport-windsock' });
      this.sockMesh?.dispose();
      const m = buildSockMesh();
      this.sockIdxCount = m.indices.length;
      this.sockMesh = new Mesh(gl, [
        { data: m.vertices, stride: 16, attribs: [{ loc: 0, size: 4 }] },
        { data: this.sockInst.byteLength, stride: 16, attribs: [{ loc: 4, size: 4, divisor: 1 }] },
      ], m.indices);
    }
    this.sockMesh!.updateBuffer(1, I.subarray(0, n * 4));
    this.sockProg.use();
    gl.disable(gl.CULL_FACE);
    this.sockMesh!.draw(n);
    gl.enable(gl.CULL_FACE);
  }

  dispose() {
    for (const s of this.states) { s.mesh?.dispose(); s.mesh = null; this.freeGpu(s); s.geo = null; }
    this.poolProg?.dispose(); this.poolProg = null;
    this.paveProg?.dispose(); this.decalProg?.dispose(); this.structProg?.dispose(); this.planeProg?.dispose(); this.shadowProg?.dispose();
    this.paveProg = this.decalProg = this.structProg = this.planeProg = this.shadowProg = null;
    this.lightProg?.dispose(); this.sockProg?.dispose(); this.sockMesh?.dispose();
    this.lightProg = this.sockProg = null; this.sockMesh = null;
    setTerrainProvider(null);
  }
}
