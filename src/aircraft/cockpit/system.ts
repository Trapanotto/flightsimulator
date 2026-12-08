// CockpitSystem: builds the player's cockpit lazily (by AircraftState.id), runs the instrument model, paints the
// glass displays/HUD (staggered) and renders the cockpit into the G-buffer / shadow cascade 0 / transparent pass.
import type { Engine } from '../../engine/engine';
import type { FrameState, ShadowCascade, System } from '../../engine/types';
import { PLAYER_SERVICE, type AircraftInfo, type AircraftState, type PlayerService } from '../../sim/types';
import { buildA320Cockpit } from './cockpits/a320';
import { buildC172Cockpit } from './cockpits/c172';
import { buildFA18Cockpit } from './cockpits/fa18';
import { buildPC21Cockpit } from './cockpits/pc21';
import type { CockpitData } from './data';
import { InstrumentModel } from './instruments';
import { nearestAirport, staticMapSource, VectorMapCache, type MapSource, type VectorServiceLike } from './map';
import type { CockpitAnimCtx, CockpitDef } from './model';
import { CockpitGpu, CockpitPrograms, type DrawParams } from './renderer';
import { BonePose, lightLevels, nightFactor, type LightLevels } from './runtime';

/** Cockpit factories by aircraft id. Register additional cockpits (e.g. 'a320') with registerCockpit(). */
const factories = new Map<string, () => CockpitDef>([
  ['pc21', buildPC21Cockpit],
  ['fa18', buildFA18Cockpit],
  ['c172', () => buildC172Cockpit(false)],
  ['c172f', () => buildC172Cockpit(true)],
  ['a320', buildA320Cockpit],
]);
export function registerCockpit(id: string, factory: () => CockpitDef) { factories.set(id, factory); }
export function hasCockpit(id: string) { return factories.has(id); }
export function buildCockpit(id: string): CockpitDef | null { const f = factories.get(id); return f ? f() : null; }

interface CameraLike { mode?: string }
interface PlayerInstanceLike { setPartVisible(name: string, v: boolean): void }
interface AircraftVisualLike { player: PlayerInstanceLike | null }

/** Distance (m) up to which the low-detail cockpit is drawn from outside. */
const LOW_LOD_DISTANCE = 70;

export class CockpitSystem implements System {
  readonly name = 'cockpit';
  private engine: Engine | null = null;
  private programs: CockpitPrograms | null = null;
  private cache = new Map<string, { def: CockpitDef; gpu: CockpitGpu | null; pose: BonePose; inst: InstrumentModel; smooth: Record<string, number> }>();
  private currentId: string | null = null;
  private failed = new Set<string>();
  private model = new Float32Array(16);
  private shadowVP = new Float32Array(16);
  private lod: 'full' | 'low' | 'none' = 'none';
  private light: LightLevels = lightLevels(0);
  private night = 0;
  private camBody: [number, number, number] = [0, 0, 0];
  private map: VectorMapCache | null = null;
  private staticMap: MapSource | null = null;
  private hidden: { inst: PlayerInstanceLike; names: string[] } | null = null;
  private wasFull = false;
  private time = 0;
  private data: CockpitData | null = null;
  private nearestTimer = 0;
  /** Force the full cockpit on/off (null = automatic: camera mode 'cockpit' or camera at the eye point). */
  forceInterior: boolean | null = null;

  init(engine: Engine) {
    this.engine = engine;
    engine.services.set('cockpit', this);
  }

  private entry(id: string) {
    let e = this.cache.get(id);
    if (e || this.failed.has(id) || !this.engine) return e ?? null;
    let def: CockpitDef | null = null;
    try { def = buildCockpit(id); } catch (err) { console.warn('cockpit build failed', id, err); }
    if (!def) { this.failed.add(id); return null; }
    let gpu: CockpitGpu | null = null;
    try {
      if (!this.programs) this.programs = new CockpitPrograms(this.engine.gl);
      gpu = new CockpitGpu(this.engine.gl, def);
    } catch (err) { console.warn('cockpit gpu init failed', id, err); this.failed.add(id); return null; }
    e = { def, gpu, pose: new BonePose(def), inst: new InstrumentModel(id as AircraftState['id']), smooth: {} };
    this.cache.set(id, e);
    return e;
  }

  update(frame: FrameState) {
    const engine = frame.engine;
    const ps = engine.services.get(PLAYER_SERVICE) as PlayerService | undefined;
    const s = ps?.state as AircraftState | undefined, info = ps?.info as AircraftInfo | undefined;
    this.lod = 'none';
    const id = s?.id ?? null;
    if (!s || !info || !id || !hasCockpit(id) || s.crashed) { this.restoreExterior(); this.currentId = null; return; }
    const e = this.entry(id);
    if (!e || !e.gpu) { this.restoreExterior(); return; }
    if (this.currentId !== id) { e.inst.reset(); e.gpu.refreshAll(); this.restoreExterior(); this.currentId = id; }
    this.time += frame.dt;
    // camera relation
    frame.camera.modelMatrix(this.model, s.position, s.orientation);
    const m = this.model;
    const tx = m[12], ty = m[13], tz = m[14];
    this.camBody[0] = -(m[0] * tx + m[1] * ty + m[2] * tz);
    this.camBody[1] = -(m[4] * tx + m[5] * ty + m[6] * tz);
    this.camBody[2] = -(m[8] * tx + m[9] * ty + m[10] * tz);
    const eye = info.eyePoint ?? e.def.eye;
    const dEye = Math.hypot(this.camBody[0] - eye[0], this.camBody[1] - eye[1], this.camBody[2] - eye[2]);
    const cam = engine.services.get('camera') as CameraLike | undefined;
    const inCockpit = this.forceInterior ?? ((cam?.mode === 'cockpit' && dEye < 1.5) || dEye < 0.35);
    const dist = Math.hypot(tx, ty, tz);
    this.lod = inCockpit ? 'full' : dist < LOW_LOD_DISTANCE ? 'low' : 'none';
    if (this.lod === 'none') { this.restoreExterior(); this.wasFull = false; return; }
    // instruments (always updated while drawn so needles are right when entering)
    const env = frame.env;
    e.inst.update(s, info, frame.dt, env.timeOfDay);
    this.night = nightFactor(Math.asin(Math.max(-1, Math.min(1, env.sunDir[1]))), env.ambientSky);
    lightLevels(this.night, this.light);
    const ac: CockpitAnimCtx = { s, inst: e.inst, dt: frame.dt, time: this.time, smooth: e.smooth };
    e.pose.evaluate(ac);
    if (this.lod === 'full') {
      if (!this.wasFull) e.gpu.refreshAll();
      this.hideExterior(engine, e.def);
      this.updateMap(engine, s, e.inst, frame.dt);
      const d = this.data ?? (this.data = { s, info, inst: e.inst, time: 0, map: null, night: 0 });
      d.s = s; d.info = info; d.inst = e.inst; d.time = this.time; d.night = this.night;
      d.map = this.map ?? this.staticMap;
      e.gpu.updateDisplays(d, this.time);
    } else this.restoreExterior();
    this.wasFull = this.lod === 'full';
  }

  private updateMap(engine: Engine, s: AircraftState, inst: InstrumentModel, dt: number) {
    const svc = engine.services.get('vector') as VectorServiceLike | undefined;
    if (svc && typeof svc.tilesInArea === 'function') {
      if (!this.map) this.map = new VectorMapCache(svc);
      this.map.setService(svc);
      this.map.tick(dt);
    } else if (!this.staticMap) this.staticMap = staticMapSource();
    const src = this.map ?? this.staticMap;
    this.nearestTimer -= dt;
    if (src && this.nearestTimer <= 0) {
      this.nearestTimer = 0.5;
      const [ap, dm, brg] = nearestAirport(src.airports, s.position[0], s.position[2]);
      if (ap) { inst.nearestIdent = ap.icao; inst.distNearestNm = dm / 1852; inst.brgNearest = brg; }
    }
  }

  private hideExterior(engine: Engine, def: CockpitDef) {
    if (this.hidden || !def.hideExteriorParts.length) return;
    const av = engine.services.get('aircraft-visual') as AircraftVisualLike | undefined;
    const p = av?.player;
    if (!p) return;
    const names: string[] = [];
    for (const n of def.hideExteriorParts) { try { p.setPartVisible(n, false); names.push(n); } catch { /* part not in this model */ } }
    this.hidden = { inst: p, names };
  }
  private restoreExterior() {
    if (!this.hidden) return;
    for (const n of this.hidden.names) { try { this.hidden.inst.setPartVisible(n, true); } catch { /* removed */ } }
    this.hidden = null;
  }

  private params(): DrawParams | null {
    if (this.lod === 'none' || !this.currentId) return null;
    const e = this.cache.get(this.currentId);
    if (!e) return null;
    return { model: this.model, bones: e.pose.packed, lod: this.lod, light: this.light, camBody: this.camBody };
  }

  renderShadow(_frame: FrameState, cascade: ShadowCascade) {
    if (cascade.index !== 0 || !this.programs) return;
    const p = this.params();
    if (!p) return;
    this.cache.get(this.currentId!)!.gpu!.renderShadow(this.programs, cascade, p, this.shadowVP);
  }

  renderGBuffer(_frame: FrameState) {
    if (!this.programs) return;
    const p = this.params();
    if (!p) return;
    this.cache.get(this.currentId!)!.gpu!.renderGBuffer(this.programs, p);
  }

  renderTransparent(_frame: FrameState) {
    if (!this.programs) return;
    const p = this.params();
    if (!p) return;
    this.cache.get(this.currentId!)!.gpu!.renderTransparent(this.programs, p);
  }

  /** Current cockpit definition (debug / tests). */
  get current(): CockpitDef | null {
    if (!this.currentId) return null;
    // right after an aircraft change the camera (updated before this system) must not get the previous type's
    // cockpit (e.g. its default head pitch): only report the cockpit of the aircraft actually flown
    const ps = this.engine?.services.get(PLAYER_SERVICE) as PlayerService | undefined;
    const id = (ps?.state as AircraftState | undefined)?.id;
    if (id && id !== this.currentId) return null;
    return this.cache.get(this.currentId)?.def ?? null;
  }

  dispose() {
    this.restoreExterior();
    for (const e of this.cache.values()) e.gpu?.dispose();
    this.cache.clear();
    this.programs?.dispose();
    this.programs = null;
  }
}
