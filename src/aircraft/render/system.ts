// AircraftVisualSystem: model registry, instances (player + others), particles, rendering hooks.
import type { Engine } from '../../engine/engine';
import type { FrameState, ShadowCascade, System } from '../../engine/types';
import { PLAYER_SERVICE, type AircraftState, type PlayerService } from '../../sim/types';
import type { AircraftModel } from '../lib/model';
import { buildPC21 } from '../models/pc21';
import { AircraftInstance, AircraftRenderer, GpuModel, type StateProvider } from './aircraftRenderer';
import { ParticleSystem } from './particles';

/** Service key: engine.services.get(AIRCRAFT_VISUAL_SERVICE) as AircraftVisualSystem. */
export const AIRCRAFT_VISUAL_SERVICE = 'aircraft-visual';

const registry = new Map<string, () => AircraftModel>();
const built = new Map<string, AircraftModel>();

/** Register a model factory (called lazily, once). */
export function registerAircraftModel(id: string, factory: () => AircraftModel) {
  registry.set(id, factory);
  built.delete(id);
}
export function hasAircraftModel(id: string) { return registry.has(id); }
/** Build (or fetch the cached) CPU model. */
export function getAircraftModel(id: string): AircraftModel {
  let m = built.get(id);
  if (!m) {
    const f = registry.get(id);
    if (!f) throw new Error('aircraft model not registered: ' + id);
    m = f();
    built.set(id, m);
  }
  return m;
}

registerAircraftModel('pc21', buildPC21);

export class AircraftVisualSystem implements System {
  readonly name = 'aircraft-visual';
  /** Shared world-space particles (fire, smoke, sparks, dust, spray …) – other systems may emit into it. */
  readonly particles = new ParticleSystem(6000);
  renderer: AircraftRenderer | null = null;
  readonly instances: AircraftInstance[] = [];
  private gpu = new Map<string, GpuModel>();
  private engine: Engine | null = null;
  /** Instance following PLAYER_SERVICE (null when the player's aircraft has no registered model). */
  player: AircraftInstance | null = null;
  private playerId: string | null = null;
  private pendingInterior: boolean | null = null;

  init(engine: Engine) {
    this.engine = engine;
    this.renderer = new AircraftRenderer(engine.gl);
    this.renderer.setInteriorView(this.pendingInterior);
    engine.services.set(AIRCRAFT_VISUAL_SERVICE, this);
    this.particles.ground = (x, z) => engine.terrain?.heightAt(x, z) ?? null;
  }

  private gpuModel(id: string): GpuModel {
    let g = this.gpu.get(id);
    if (!g) {
      if (!this.engine) throw new Error('AircraftVisualSystem: not initialised');
      g = new GpuModel(this.engine.gl, getAircraftModel(id));
      this.gpu.set(id, g);
    }
    return g;
  }

  /** Add a drawn aircraft whose state comes from `stateProvider` (return null to skip a frame). */
  addInstance(modelId: string, stateProvider: StateProvider): AircraftInstance {
    const g = this.gpuModel(modelId);
    const inst = new AircraftInstance(g.model, g, stateProvider, this.particles);
    this.instances.push(inst);
    return inst;
  }
  removeInstance(inst: AircraftInstance) {
    const i = this.instances.indexOf(inst);
    if (i >= 0) this.instances.splice(i, 1);
    inst.dispose();
    if (inst === this.player) { this.player = null; this.playerId = null; }
  }

  /** Force cockpit glass mode (true/false) or automatic detection (null). */
  setInteriorView(v: boolean | null) {
    this.pendingInterior = v;
    this.renderer?.setInteriorView(v);
  }

  update(frame: FrameState) {
    const ps = frame.engine.services.get(PLAYER_SERVICE) as PlayerService | undefined;
    const id = ps?.state?.id ?? null;
    if (id !== this.playerId) {
      if (this.player) this.removeInstance(this.player);
      this.playerId = id;
      if (id && hasAircraftModel(id)) {
        this.player = this.addInstance(id, () => (frame.engine.services.get(PLAYER_SERVICE) as PlayerService | undefined)?.state as AircraftState | undefined);
      }
    }
    for (const inst of this.instances) inst.update(frame);
    this.particles.update(frame.dt);
  }

  renderShadow(frame: FrameState, cascade: ShadowCascade) { this.renderer?.renderShadow(frame, cascade, this.instances); }
  renderGBuffer(frame: FrameState) { this.renderer?.renderGBuffer(frame, this.instances); }
  renderTransparent(frame: FrameState) { this.renderer?.renderTransparent(frame, this.instances, this.particles); }

  dispose() {
    for (const inst of this.instances) inst.dispose();
    this.instances.length = 0;
    this.player = null; this.playerId = null;
    this.renderer?.dispose();
    this.particles.dispose();
    for (const g of this.gpu.values()) g.dispose();
    this.gpu.clear();
  }
}
