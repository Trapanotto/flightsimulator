// Distant AI traffic fly-bys (nearest 3 aircraft / helicopters) with Doppler, distance and air absorption.
import type { AudioFrame, Controller } from './types';
import type { Mixer } from './mixer';
import { Parts } from './synth/voice';
import { absorptionCutoff, clamp01, dopplerFromVectors, trafficGain, trafficKind, type TrafficKind } from './mapping';

interface Ac { id: string; type: string; position: ArrayLike<number>; velocity: ArrayLike<number> }
interface LifeLike { getTraffic?(): ArrayLike<Ac> }
const SLOTS = 3;

class Slot {
  p: Parts; id = ''; kind: TrafficKind = null; dopp = 1; g: GainNode; lp: BiquadFilterNode;
  a; b; whine; nG; nLP; pG; pBP; am; amAmt;
  constructor(m: Mixer) {
    const p = (this.p = new Parts(m.ctx));
    this.g = p.gain(0); this.lp = p.filt('lowpass', 8000, 0.5); p.chain(this.lp, this.g, m.bus('world'));
    this.a = p.osc('sawtooth', 90); this.b = p.osc('sawtooth', 90); const bp = p.filt('bandpass', 300, 1); const pg = p.gain(0.5); this.pG = pg;
    this.a.connect(bp); this.b.connect(bp); p.chain(bp, pg, this.lp); this.pBP = bp;
    this.whine = p.osc('sine', 1500); const wg = p.gain(0.0); this.whine.connect(wg); wg.connect(this.lp); (this as any).wg = wg;
    const n = p.noise('brown'); this.nLP = p.filt('lowpass', 500, 0.6); this.nG = p.gain(0.3); p.chain(n, this.nLP, this.nG, this.lp);
    const n2 = p.noise('pink'); const nb = p.filt('bandpass', 900, 0.5); this.am = p.osc('sine', 18); this.amAmt = p.gain(0); const hg = p.gain(0);
    this.am.connect(this.amAmt); this.amAmt.connect(hg.gain); p.chain(n2, nb, hg, this.lp); (this as any).hg = hg;
  }
}

export class TrafficController implements Controller {
  private slots: Slot[] = [];
  private dop: [number, number] = [1, 0];
  private t = 0;
  private picks: { ac: Ac; d: number }[] = [];
  constructor(private m: Mixer) { for (let i = 0; i < SLOTS; i++) this.slots.push(new Slot(m)); }

  update(f: AudioFrame) {
    const life = f.engine.services.get('life') as LifeLike | undefined;
    const list = life?.getTraffic?.();
    this.t -= f.dt;
    if (this.t <= 0) {
      this.t = 0.4;
      this.picks.length = 0;
      if (list) for (let i = 0; i < list.length; i++) {
        const ac = list[i];
        if (!ac || trafficKind(ac.type) === null) continue;
        if (f.s && ac.id === (f.s as any).id) continue;
        const d = Math.hypot(ac.position[0] - f.camPos[0], ac.position[1] - f.camPos[1], ac.position[2] - f.camPos[2]);
        if (d < 15 || d > 9000) continue;
        this.picks.push({ ac, d });
      }
      this.picks.sort((a, b) => a.d - b.d);
      // keep sticky slot assignment by id
      const used = new Set<number>();
      const assign: (typeof this.picks[number] | null)[] = [null, null, null];
      for (const pk of this.picks.slice(0, SLOTS)) {
        const si = this.slots.findIndex((s, i) => s.id === pk.ac.id && !used.has(i));
        if (si >= 0) { used.add(si); assign[si] = pk; }
      }
      for (const pk of this.picks.slice(0, SLOTS)) {
        if (assign.includes(pk)) continue;
        const si = this.slots.findIndex((_, i) => !used.has(i));
        if (si >= 0) { used.add(si); assign[si] = pk; this.slots[si].id = pk.ac.id; this.slots[si].kind = trafficKind(pk.ac.type); }
      }
      this.slots.forEach((s, i) => { if (!assign[i]) { s.id = ''; s.kind = null; } });
    }
    for (const s of this.slots) {
      const p = s.p;
      let ac: Ac | undefined;
      if (s.id && list) for (let i = 0; i < list.length; i++) if (list[i].id === s.id) { ac = list[i]; break; }
      if (!ac || !s.kind) { p.set(s.g.gain, 0, 0.3); continue; }
      dopplerFromVectors(f.camPos, f.camVel, ac.position, ac.velocity, this.dop);
      const d = this.dop[1]; s.dopp += (this.dop[0] - s.dopp) * Math.min(1, f.dt * 8);
      const dp = s.dopp, k = s.kind;
      const gain = trafficGain(d, k) * (1 - 0.7 * f.interior) * (f.silenced && false ? 0 : 1);
      p.set(s.g.gain, 0.35 * gain, 0.3); p.set(s.lp.frequency, Math.max(300, absorptionCutoff(d)), 0.3);
      const wg = (s as any).wg as GainNode, hg = (s as any).hg as GainNode;
      if (k === 'prop') {
        p.set(s.a.frequency, 92 * dp); p.set(s.b.frequency, 92 * 1.01 * dp); p.set(s.pBP.frequency, 330 * dp); p.set(s.pG.gain, 0.5);
        p.set(s.nG.gain, 0.08); p.set(wg.gain, 0); p.set(s.amAmt.gain, 0); p.set(hg.gain, 0);
      } else if (k === 'jet') {
        p.set(s.pG.gain, 0); p.set(s.nLP.frequency, 420 * dp); p.set(s.nG.gain, 0.6); p.set(wg.gain, 0.02); p.set(s.whine.frequency, 1900 * dp);
        p.set(s.amAmt.gain, 0); p.set(hg.gain, 0.12);
      } else {
        p.set(s.pG.gain, 0); p.set(s.nLP.frequency, 300 * dp); p.set(s.nG.gain, 0.25); p.set(wg.gain, 0.015); p.set(s.whine.frequency, 1100 * dp);
        p.set(s.am.frequency, 17.5 * dp); p.set(hg.gain, 0.5 * 0.35); p.set(s.amAmt.gain, 0.5 * 0.35);
      }
    }
  }
  dispose() { for (const s of this.slots) s.p.dispose(); }
}
