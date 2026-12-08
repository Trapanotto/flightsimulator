// Airframe aerodynamic sounds: wind roar, gear/flap rumble, stall buffet, transonic, sonic boom, rain, g-strain, cloud bumps.
import type { AudioFrame, Controller } from './types';
import type { Mixer } from './mixer';
import { Parts } from './synth/voice';
import { playShot } from './synth/shots';
import { CrossDetector } from './events';
import { sampleCloudDensity } from '../render/clouds/coverage';
import {
  airframeRumble, buffetGain, buffetRateHz, canopyRain, clamp01, cloudBumpRate, cloudMuffle, creakRate, dynamicPressure,
  gBreathInterval, gStrain, interiorExteriorMix, propagationDelay, transonicRumble, windRoar,
} from './mapping';

export class AirframeController implements Controller {
  private p: Parts;
  private windLP; private windG; private rumG; private bufG; private bufLfo; private bufAmt; private tranG; private rainG; private rainBP;
  private cockpitIn: GainNode;
  private mach = new CrossDetector(1.02, 0.98);
  private cloud = 0; private cloudT = 0;
  private breathT = 1; private creakT = 2; private bumpT = 2;
  private prevDist = 0; private closing = false; private boomCool = 0;
  private distOut = { ctx: null as unknown as AudioContext, dest: null as unknown as AudioNode };

  constructor(private m: Mixer) {
    const p = (this.p = new Parts(m.ctx)), wind = m.bus('wind');
    const wn = p.noise('pink'); this.windLP = p.filt('lowpass', 1500, 0.5); this.windG = p.gain(0); p.chain(wn, this.windLP, this.windG, wind);
    const rn = p.noise('brown'); const rl = p.filt('lowpass', 240, 0.7); this.rumG = p.gain(0); p.chain(rn, rl, this.rumG, wind);
    const bn = p.noise('brown'); const bl = p.filt('lowpass', 75, 0.8); this.bufG = p.gain(0); this.bufLfo = p.osc('sine', 8); this.bufAmt = p.gain(0);
    this.bufLfo.connect(this.bufAmt); this.bufAmt.connect(this.bufG.gain); p.chain(bn, bl, this.bufG, wind);
    const tn = p.noise('brown', 1.2); const tb = p.filt('bandpass', 110, 0.6); this.tranG = p.gain(0); p.chain(tn, tb, this.tranG, wind);
    const an = p.noise('white'); this.rainBP = p.filt('bandpass', 3200, 0.5); const ah = p.filt('highpass', 1200, 0.5); this.rainG = p.gain(0);
    p.chain(an, ah, this.rainBP, this.rainG, m.bus('cockpit'));
    this.cockpitIn = p.gain(0); this.cockpitIn.connect(m.bus('cockpit'));
    this.distOut.ctx = m.ctx; this.distOut.dest = this.cockpitIn;
  }

  update(f: AudioFrame) {
    const s = f.s, p = this.p, env = f.env;
    if (!s) { p.set(this.windG.gain, 0); p.set(this.rumG.gain, 0); p.set(this.bufG.gain, 0); p.set(this.tranG.gain, 0); p.set(this.rainG.gain, 0); return; }
    const mix = interiorExteriorMix(f.interior), live = f.silenced ? 0 : 1;
    const air = f.charMode === 'aircraft' || f.charMode === 'onfoot';
    // cloud sampling (cheap, 3 Hz)
    this.cloudT -= f.dt;
    if (this.cloudT <= 0) {
      this.cloudT = 0.3;
      const c = sampleCloudDensity(s.position[0], s.position[1], s.position[2], env, f.engine.time);
      this.cloud += (c - this.cloud) * 0.5;
    }
    const q = dynamicPressure(s.airDensity, s.tas), w = windRoar(q, s.tas), cm = cloudMuffle(this.cloud);
    const inCab = f.interior;
    p.set(this.windG.gain, 0.55 * w.gain * (1 - 0.35 * inCab + 0.25 * cm) * live * (air ? 1 : 0), 0.1);
    p.set(this.windLP.frequency, w.cutoff * (1 - 0.3 * inCab) * (1 - 0.35 * cm), 0.15);
    p.set(this.rumG.gain, 0.5 * airframeRumble(s.gear, s.flaps, s.speedBrake, q) * live, 0.12);
    p.set(this.bufG.gain, 0.5 * buffetGain(s.buffet) * (s.onGround ? 0 : 1) * live, 0.05);
    p.set(this.bufAmt.gain, 0.5 * buffetGain(s.buffet) * (s.onGround ? 0 : 1) * live, 0.05);
    p.set(this.bufLfo.frequency, buffetRateHz(s.buffet), 0.2);
    p.set(this.tranG.gain, 0.6 * transonicRumble(s.mach) * (s.mach > 0.8 ? 1 : 0) * live, 0.1);
    p.set(this.rainG.gain, 0.2 * canopyRain(env.precipitation, s.tas) * mix.int * live, 0.3);
    p.set(this.cockpitIn.gain, mix.int * live, 0.1);

    // stochastic cockpit events (interior only)
    if (mix.int > 0.3 && live) {
      const g = Math.abs(s.gForce[1]), strain = gStrain(g), tactical = s.id === 'fa18' || s.id === 'pc21';
      if (tactical && strain > 0.05) {
        this.breathT -= f.dt;
        if (this.breathT <= 0) { this.breathT = gBreathInterval(strain); playShot(this.distOut, 'hick', { volume: 0.4 + 0.5 * strain }); }
      } else this.breathT = Math.min(this.breathT, 0.5);
      const cr = creakRate(g);
      this.creakT -= f.dt;
      if (this.creakT <= 0) { this.creakT = cr > 0.02 ? 0.4 + Math.random() / cr * 1.2 : 0.8; if (cr > 0.02) playShot(this.distOut, 'creak', { volume: 0.6 + 0.6 * cr, pan: (Math.random() - 0.5) * 0.6 }); }
      const br = cloudBumpRate(this.cloud, env.turbulence);
      this.bumpT -= f.dt;
      if (this.bumpT <= 0) { this.bumpT = br > 0.05 ? (0.5 + Math.random() * 2) / br : 1.5; if (br > 0.05 && !s.onGround) playShot(this.distOut, 'bump', { volume: 0.25 + 0.5 * br, pitch: 0.8 + Math.random() * 0.5 }); }
    }

    // sonic boom: exterior listener hears it once the aircraft has passed (Mach cone reaches the observer)
    this.boomCool -= f.dt;
    const cross = this.mach.update(s.mach);
    if (cross === 1 && mix.int > 0.5) playShot(this.distOut, 'bump', { volume: 0.5, pitch: 0.7 });
    const closingNow = f.srcDist < this.prevDist - 0.01;
    if (this.mach.above && s.mach > 1.05 && mix.ext > 0.5 && !f.silenced && this.boomCool <= 0) {
      if (this.closing && !closingNow && this.prevDist > 0 && f.srcDist > 20) {
        const delay = propagationDelay(f.srcDist * 0.9);
        const v = 0.4 + 0.6 * clamp01(1500 / (f.srcDist + 800));
        playShot({ ctx: this.m.ctx, dest: this.m.bus('world') }, 'sonicBoom', { volume: v, delay });
        this.boomCool = 8;
      }
    }
    this.closing = closingNow; this.prevDist = f.srcDist;
  }

  dispose() { this.p.dispose(); this.cockpitIn.disconnect(); }
}
