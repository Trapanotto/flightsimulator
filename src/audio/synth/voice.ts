// Small helper base to build persistent node graphs and dispose them.
import { loopNoise, type NoiseKind } from './noise';
import { setTarget } from '../mixer';

export class Parts {
  srcs: AudioScheduledSourceNode[] = [];
  nodes: AudioNode[] = [];
  constructor(readonly ctx: AudioContext) {}
  osc(type: OscillatorType, f = 100): OscillatorNode { const o = this.ctx.createOscillator(); o.type = type; o.frequency.value = f; o.start(); this.srcs.push(o); return o; }
  wave(real: Float32Array, imag: Float32Array, f = 100): OscillatorNode { const o = this.ctx.createOscillator(); o.setPeriodicWave(this.ctx.createPeriodicWave(real, imag)); o.frequency.value = f; o.start(); this.srcs.push(o); return o; }
  noise(kind: NoiseKind, rate = 1): AudioBufferSourceNode { const s = loopNoise(this.ctx, kind, rate); this.srcs.push(s); return s; }
  gain(v = 0): GainNode { const g = this.ctx.createGain(); g.gain.value = v; this.nodes.push(g); return g; }
  filt(type: BiquadFilterType, f: number, q = 1): BiquadFilterNode { const b = this.ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; this.nodes.push(b); return b; }
  shaper(amount: number): WaveShaperNode {
    const w = this.ctx.createWaveShaper(); const n = 512, c = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(x * amount) / Math.tanh(amount); }
    w.curve = c; w.oversample = 'none'; this.nodes.push(w); return w;
  }
  /** a -> b -> ... chain; returns last. */
  chain(...n: AudioNode[]): AudioNode { for (let i = 0; i < n.length - 1; i++) n[i].connect(n[i + 1]); return n[n.length - 1]; }
  /** Smooth parameter change. */
  set(p: AudioParam, v: number, tc = 0.05) { setTarget(this.ctx, p, v, tc); }
  dispose() {
    for (const s of this.srcs) { try { s.stop(); } catch { /* already stopped */ } s.disconnect(); }
    for (const n of this.nodes) n.disconnect();
    this.srcs.length = 0; this.nodes.length = 0;
  }
}
