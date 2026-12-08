// LifeSystem ('life'): the living world – road traffic, street lights, trains + ropeways, boats, air traffic,
// birds and ground life. Each sub-module has an enable flag and density/distance settings (see `.traffic.settings`
// etc.). All content is placed on vector-tile geometry + terrain heights, deterministic from seeds and the life
// clock, simulated only near the camera and time-sliced (shared per-frame deadline + terrain query budget).
import { hasAircraftModel } from '../../aircraft/render/system';
import type { ParticleSystem } from '../../aircraft/render/particles';
import type { Engine } from '../../engine/engine';
import type { FrameState, ShadowCascade, System } from '../../engine/types';
import type { VectorTileService } from '../vector/service';
import { AirTraffic, setVisualRegistry, type TrafficInfo } from './air/airtraffic';
import { Birds } from './birds';
import { Boats } from './boats';
import { makeVisible, now, type LifeContext } from './context';
import { GroundLife } from './ground';
import { RailTraffic } from './rail';
import { buildLifeMeshes } from './render/meshes';
import { MeshRenderer, SpriteRenderer } from './render/renderer';
import { StreetLights } from './streetlights';
import { RoadTraffic } from './traffic';
import { sstep } from './util';

export interface LifeOptions {
  /** CPU time per frame for time-sliced work such as tile ingestion (ms). Default 0.6. */
  sliceMs?: number;
  /** terrain heightAt calls per frame shared by all modules. Default 250. */
  heightBudget?: number;
}

export class LifeSystem implements System {
  readonly name = 'life';
  readonly traffic = new RoadTraffic();
  readonly streetLights = new StreetLights();
  readonly rail = new RailTraffic();
  readonly boats = new Boats();
  readonly air = new AirTraffic();
  readonly birds = new Birds();
  readonly ground = new GroundLife();
  enabled = true;
  /** Global multiplier on all light sprites. */
  lightGain = 1;
  sliceMs: number;
  heightBudget: number;
  private meshes: MeshRenderer | null = null;
  private sprites = new SpriteRenderer();
  private engine: Engine | null = null;
  private clock = NaN;
  private coarse = false;
  private ctx: LifeContext | null = null;
  private lights = 0;
  /** Last frame's update cost (ms). */
  cpuMs = 0;

  constructor(opts: LifeOptions = {}) {
    this.sliceMs = opts.sliceMs ?? 0.6;
    this.heightBudget = opts.heightBudget ?? 250;
  }

  init(engine: Engine) {
    this.engine = engine;
    this.meshes = new MeshRenderer(buildLifeMeshes());
    setVisualRegistry(hasAircraftModel);
    this.air.init(engine);
    engine.services.set('life', this);
  }

  /** Traffic for TCAS / map displays: AI aircraft, airliners, helicopters, gliders, paragliders, balloons. */
  getTraffic(): TrafficInfo[] { return this.air.getTraffic(); }

  update(frame: FrameState) {
    const t0 = now();
    const meshes = this.meshes;
    if (!meshes) return;
    meshes.clear();
    this.sprites.dynamic.clear();
    this.sprites.lineCount = 0;
    if (!this.enabled) return;
    const env = frame.env, cam = frame.camera;
    if (Number.isNaN(this.clock)) this.clock = env.timeOfDay * 3600;
    this.clock += frame.dt;
    const agl = cam.heightAboveGround;
    if (!this.coarse && agl > 9000) this.coarse = true;
    else if (this.coarse && agl < 8280) this.coarse = false;
    const height = this.heightFn;
    const sunY = env.sunDir[1];
    this.lights = sstep(0.07, -0.05, sunY);
    const vector = (frame.engine.services.get('vector') as VectorTileService | undefined) ?? null;
    const particles = ((frame.engine.services.get('aircraft-visual') as { particles?: ParticleSystem } | undefined)?.particles) ?? null;
    const ctx: LifeContext = this.ctx ?? {
      frame, cam: cam.position, clock: 0, dt: 0, hour: 0, day: 0, sunY: 0, lights: 0, camAgl: 0,
      meshes, sprites: this.sprites.dynamic, spriteRenderer: this.sprites, particles, vector, zoom: 14,
      height, heightNow: height, heightBudget: 0, deadline: 0, visible: makeVisible(cam.planes), wind: env.wind,
    };
    this.ctx = ctx;
    ctx.frame = frame; ctx.cam = cam.position; ctx.clock = this.clock; ctx.dt = frame.dt;
    ctx.hour = env.timeOfDay; ctx.day = env.dayOfYear; ctx.sunY = sunY; ctx.lights = this.lights; ctx.camAgl = agl;
    ctx.particles = particles; ctx.vector = vector; ctx.zoom = this.coarse ? 12 : 14;
    ctx.height = height; ctx.heightNow = height;
    ctx.heightBudget = this.heightBudget; ctx.deadline = t0 + this.sliceMs; ctx.wind = env.wind;
    // camera planes are computed after all updates: use last frame's planes (one frame latency is invisible)
    ctx.visible = this.visibleFn ??= makeVisible(cam.planes);

    this.traffic.update(ctx);
    this.streetLights.update(ctx);
    this.rail.update(ctx);
    this.boats.update(ctx);
    if (this.lakeAreas !== this.boats.areas) {
      this.lakeAreas = this.boats.areas;
      this.birds.lakeSpots = this.boats.areas.filter((a) => a.sail).map((a) => ({ x: a.x, z: a.z, level: a.level, seed: a.seed }));
    }
    this.birds.update(ctx);
    this.air.update(ctx);
    this.ground.update(ctx);
    this.cpuMs = now() - t0;
  }
  private visibleFn: LifeContext['visible'] | null = null;
  private lakeAreas: unknown = null;
  private readonly heightFn = (x: number, z: number) => this.engine?.terrain?.heightAt(x, z) ?? null;

  renderShadow(frame: FrameState, cascade: ShadowCascade) {
    if (!this.enabled || !this.meshes || cascade.index > 1) return;
    this.meshes.renderShadow(frame, cascade);
  }

  renderGBuffer(frame: FrameState) {
    if (!this.enabled || !this.meshes) return;
    this.meshes.renderGBuffer(frame);
  }

  renderTransparent(frame: FrameState) {
    for (const s of this.streetLights.pendingDelete) this.sprites.deleteStatic(s);
    this.streetLights.pendingDelete.length = 0;
    if (!this.enabled) return;
    this.air.renderTransparent(frame);
    this.sprites.render(frame, this.streetLights.drawList, this.lights, this.lightGain);
  }

  /** Per-module counters for debugging overlays. */
  stats() {
    return {
      cpuMs: this.cpuMs, traffic: this.traffic.stats, streetLights: this.streetLights.stats, rail: this.rail.stats,
      boats: this.boats.stats, air: this.air.stats, birds: this.birds.stats, ground: this.ground.stats,
    };
  }

  dispose() {
    this.traffic.dispose(); this.rail.dispose(); this.boats.dispose(); this.air.dispose(); this.birds.dispose(); this.ground.dispose();
    this.streetLights.dispose();
    for (const s of this.streetLights.pendingDelete) this.sprites.deleteStatic(s);
    this.meshes?.dispose(); this.sprites.dispose();
    this.engine?.services.delete('life');
  }
}

export { RoadTraffic, StreetLights, RailTraffic, Boats, AirTraffic, Birds, GroundLife };
export type { TrafficInfo };
export { CircuitPilot, WaypointPilot, AttitudeHold, PathHold, type RunwaySpec } from './air/autopilot';
export { LineNetwork } from './network';
