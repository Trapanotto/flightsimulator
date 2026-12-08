// Ground handling, gear/flap mechanisms, touchdown and float/water sounds.
import type { AudioFrame, Controller } from './types';
import type { Mixer } from './mixer';
import { Parts } from './synth/voice';
import { playShot } from './synth/shots';
import { ActuatorTracker, TouchdownDetector } from './events';
import {
  brakeSqueal, distanceGain, floatWater, guessSurface, hasRetractableGear, interiorExteriorMix, lappingGain, spinDeficit, SURFACES,
  touchdownScreech, touchdownThump, tyreRoll, tyreRollCutoff, type Surface,
} from './mapping';

export class GroundController implements Controller {
  /** Optional external override of the surface under the wheels (e.g. airport data). */
  surfaceHint: Surface | null = null;
  private p: Parts;
  private rollLP; private rollG; private rumLP; private rumG; private sqG; private sq;
  private gearOsc; private gearG; private flapOsc; private flapG;
  private hissBP; private hissG; private gurLP; private gurG; private gurLfo; private gurAmt; private lapG; private lapBP;
  private shotG: GainNode; private out;
  private gear = new ActuatorTracker(0.1); private flaps = new ActuatorTracker(0.5, 1e-5, 0.15);
  private td = new TouchdownDetector();
  private prevWheel = 0; private prevComp: [number, number, number] = [0, 0, 0]; private oleoCool = 0; private slapT = 0;
  private fwdSpeed = 0;

  constructor(private m: Mixer) {
    const p = (this.p = new Parts(m.ctx)), bus = m.bus('wind');
    this.shotG = p.gain(1); this.shotG.connect(bus); this.out = { ctx: m.ctx, dest: this.shotG as AudioNode };
    const pn = p.noise('pink'); this.rollLP = p.filt('lowpass', 1500, 0.6); this.rollG = p.gain(0); p.chain(pn, this.rollLP, this.rollG, bus);
    const bn = p.noise('brown'); this.rumLP = p.filt('lowpass', 160, 0.7); this.rumG = p.gain(0); p.chain(bn, this.rumLP, this.rumG, bus);
    this.sq = p.osc('sawtooth', 1900); const sqf = p.filt('bandpass', 1900, 8); this.sqG = p.gain(0); p.chain(this.sq, sqf, this.sqG, bus);
    this.gearOsc = p.osc('sawtooth', 300); const gl = p.filt('lowpass', 800, 0.8); this.gearG = p.gain(0); p.chain(this.gearOsc, gl, this.gearG, bus);
    this.flapOsc = p.osc('triangle', 160); const fl = p.filt('lowpass', 900, 0.7); this.flapG = p.gain(0); p.chain(this.flapOsc, fl, this.flapG, bus);
    const hn = p.noise('white'); this.hissBP = p.filt('bandpass', 2200, 0.6); this.hissG = p.gain(0); p.chain(hn, this.hissBP, this.hissG, bus);
    const gn = p.noise('brown'); this.gurLP = p.filt('lowpass', 380, 0.8); this.gurG = p.gain(0);
    this.gurLfo = p.osc('sine', 4); this.gurAmt = p.gain(0); this.gurLfo.connect(this.gurAmt); this.gurAmt.connect(this.gurG.gain); p.chain(gn, this.gurLP, this.gurG, bus);
    const ln = p.noise('pink', 0.7); this.lapBP = p.filt('bandpass', 520, 0.8); this.lapG = p.gain(0);
    const ll = p.osc('sine', 0.23), lla = p.gain(0.5); ll.connect(lla); lla.connect(this.lapG.gain); p.chain(ln, this.lapBP, this.lapG, bus);
  }

  update(f: AudioFrame) {
    const s = f.s, p = this.p;
    if (!s || f.charMode !== 'aircraft' && f.charMode !== 'onfoot' || f.silenced) {
      for (const g of [this.rollG, this.rumG, this.sqG, this.gearG, this.flapG, this.hissG, this.gurG, this.lapG]) p.set(g.gain, 0, 0.1);
      this.gear.reset();
      return;
    }
    const mix = interiorExteriorMix(f.interior), dg = distanceGain(f.srcDist, 40);
    const lvl = mix.int * 0.85 + mix.ext * dg;
    const gs = s.groundSpeed, ground = s.onGround && !s.onWater;
    const surf: Surface = this.surfaceHint ?? guessSurface(s.altitude, f.env.snowLine, f.env.snowAmount, 'asphalt');
    const prof = SURFACES[surf];
    const comp = Math.max(s.gearCompression[0], s.gearCompression[1], s.gearCompression[2]);
    const roll = ground ? tyreRoll(gs, comp) : 0;
    p.set(this.rollG.gain, 0.5 * roll * prof.rollGain * lvl, 0.08);
    p.set(this.rollLP.frequency, tyreRollCutoff(gs, prof.rollCut), 0.1);
    p.set(this.rumG.gain, 0.7 * roll * prof.rumble * lvl * (0.4 + 0.6 * Math.min(1, gs / 25)), 0.08);
    p.set(this.sqG.gain, 0.025 * brakeSqueal(s.controls.brake, gs) * (ground ? 1 : 0) * lvl, 0.05);
    p.set(this.sq.frequency, 1750 + 400 * Math.min(1, gs / 15), 0.1);

    // touchdown
    const wheelOmega = (s.wheelRotation[1] - this.prevWheel) / Math.max(1e-3, f.dt); this.prevWheel = s.wheelRotation[1];
    const td = this.td.update(s.onGround, s.verticalSpeed);
    if (td && !f.paused) {
      if (s.onWater) playShot({ ctx: this.m.ctx, dest: this.shotG }, 'splash', { volume: Math.min(1.4, 0.3 + td.sink / 2.5) * lvl });
      else {
        const sc = touchdownScreech(td.sink, spinDeficit(wheelOmega, 0.35, gs));
        if (sc > 0.02) playShot(this.out, 'screech', { volume: sc * lvl * (surf === 'asphalt' ? 1 : 0.35) });
        playShot(this.out, 'oleo', { volume: (0.25 + touchdownThump(td.sink)) * lvl });
      }
    }
    // rough ground / bounce oleo knocks
    this.oleoCool -= f.dt;
    for (let i = 0; i < 3; i++) {
      const dc = s.gearCompression[i] - this.prevComp[i];
      if (dc > 0.1 && ground && this.oleoCool <= 0 && !td) { playShot(this.out, 'oleo', { volume: Math.min(1, dc * 3) * lvl * 0.6 }); this.oleoCool = 0.25; }
      this.prevComp[i] = s.gearCompression[i];
    }

    // gear mechanism
    if (hasRetractableGear(s.id)) {
      for (const e of this.gear.update(s.gear, f.dt)) {
        if (e === 'start') p.set(this.gearG.gain, 0.06 * lvl, 0.1);
        else if (e === 'stop') p.set(this.gearG.gain, 0, 0.1);
        else if (e === 'mark-out' || e === 'mark-in') playShot(this.out, 'thunk', { volume: 0.7 * lvl });
        else if (e === 'at-1' || e === 'at-0') playShot(this.out, 'lock', { volume: 0.8 * lvl, pitch: e === 'at-1' ? 1 : 0.85 });
      }
      p.set(this.gearOsc.frequency, (280 + 90 * s.gear * (this.gear.dir > 0 ? 1 : 0.7) + 20) * (s.id === 'a320' ? 0.55 : 1), 0.2);
    }
    // flap motor
    for (const e of this.flaps.update(s.flaps, f.dt)) {
      if (e === 'start') p.set(this.flapG.gain, 0.035 * lvl, 0.1);
      else if (e === 'stop') { p.set(this.flapG.gain, 0, 0.08); playShot(this.out, 'detent', { volume: 0.5 * lvl }); }
    }
    p.set(this.flapOsc.frequency, (150 + 40 * this.flaps.dir) * (s.id === 'a320' ? 0.5 : 1), 0.2);

    // floats
    const w = floatWater(gs, s.floatImmersion, s.onWater);
    p.set(this.hissG.gain, 0.4 * w.hiss * lvl, 0.12);
    p.set(this.hissBP.frequency, 1500 + 1800 * Math.min(1, gs / 30), 0.2);
    p.set(this.gurG.gain, 0.4 * w.gurgle * lvl, 0.15); p.set(this.gurAmt.gain, 0.2 * w.gurgle * lvl, 0.15);
    p.set(this.gurLfo.frequency, 3 + 3 * Math.min(1, gs / 8), 0.3);
    p.set(this.lapG.gain, 0.5 * lappingGain(gs, s.onWater) * lvl * (0.5 + 0.5 * s.floatImmersion), 0.4);
    this.slapT -= f.dt;
    if (w.slapRate > 0.1 && this.slapT <= 0 && !f.paused) {
      this.slapT = (0.5 + Math.random()) / w.slapRate;
      playShot(this.out, 'slap', { volume: 0.7 * lvl, pan: (Math.random() - 0.5) * 0.8 });
    }
  }
  dispose() { this.p.dispose(); }
}
