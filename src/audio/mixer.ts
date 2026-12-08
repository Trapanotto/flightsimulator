// Bus topology: sources -> bus -> sim (fades on pause) -> master -> compressor/limiter -> out. UI bypasses `sim`.
import { clamp01 } from './mapping';

export type BusName = 'engine' | 'wind' | 'cockpit' | 'world' | 'ui';
export const BUS_NAMES: BusName[] = ['engine', 'wind', 'cockpit', 'world', 'ui'];

export function setTarget(ctx: BaseAudioContext, p: AudioParam, v: number, tc = 0.06) {
  if (v !== v || !isFinite(v)) return;
  p.setTargetAtTime(v, ctx.currentTime, tc);
}

export class Mixer {
  readonly buses = {} as Record<BusName, GainNode>;
  readonly sim: GainNode;
  readonly master: GainNode;
  readonly limiter: DynamicsCompressorNode;
  /** Shared 'world' effect send: low-pass applied to ext sounds muffled by clouds etc. */
  constructor(readonly ctx: AudioContext) {
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -10; this.limiter.knee.value = 8;
    this.limiter.ratio.value = 12; this.limiter.attack.value = 0.004; this.limiter.release.value = 0.2;
    this.master = ctx.createGain(); this.master.gain.value = 0;
    this.sim = ctx.createGain(); this.sim.gain.value = 1;
    this.master.connect(this.limiter); this.limiter.connect(ctx.destination);
    this.sim.connect(this.master);
    for (const n of BUS_NAMES) {
      const g = ctx.createGain(); g.gain.value = 1; this.buses[n] = g;
      g.connect(n === 'ui' ? this.master : this.sim);
    }
  }
  bus(n: BusName) { return this.buses[n]; }
  setMaster(v: number, tc = 0.08) { setTarget(this.ctx, this.master.gain, clamp01(v) * 1.0, tc); }
  setSim(v: number, tc = 0.1) { setTarget(this.ctx, this.sim.gain, v, tc); }
  setBus(n: BusName, v: number) { setTarget(this.ctx, this.buses[n].gain, Math.max(0, v), 0.05); }
}
