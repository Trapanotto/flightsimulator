// Crash audio: impact crunch, explosion, debris, fire loop, water splash; delayed by the speed of sound.
import type { AudioFrame, Controller } from './types';
import type { Mixer } from './mixer';
import { Parts } from './synth/voice';
import { playShot } from './synth/shots';
import { absorptionCutoff, clamp01, crashSound, distanceGain, fireGain, propagationDelay } from './mapping';

interface CrashLike { point?: ArrayLike<number>; normalSpeed?: number; water?: boolean; fuel?: number }
interface CrashEventLike extends CrashLike { crash?: CrashLike; severity?: number }
interface DestructionLike { onCrash?(cb: (e?: CrashEventLike) => void): unknown; active?: boolean; debrisCenter?: ArrayLike<number> }

const BURN_TIME = 160;

export class CrashController implements Controller {
  private p: Parts;
  private fireG; private fireHP; private rumG; private hissG;
  private shotLP: BiquadFilterNode; private shotG: GainNode;
  private attached = false; private destr: DestructionLike | null = null;
  private wreck: { x: number; y: number; z: number; t: number; fire: boolean; fireball: number } | null = null;
  private lastCrashObj: unknown = null; private lastTrig = -10; private time = 0;
  private cam: AudioFrame | null = null;

  constructor(private m: Mixer) {
    const p = (this.p = new Parts(m.ctx)), bus = m.bus('world');
    const cn = p.noise('crackle', 0.9); this.fireHP = p.filt('highpass', 700, 0.6); this.fireG = p.gain(0); p.chain(cn, this.fireHP, this.fireG, bus);
    const rn = p.noise('brown', 0.8); const rl = p.filt('lowpass', 220, 0.7); this.rumG = p.gain(0); p.chain(rn, rl, this.rumG, bus);
    const hn = p.noise('pink', 1.1); const hb = p.filt('bandpass', 1800, 0.5); this.hissG = p.gain(0); p.chain(hn, hb, this.hissG, bus);
    this.shotG = p.gain(1); this.shotLP = p.filt('lowpass', 20000, 0.5); this.shotLP.connect(this.shotG); this.shotG.connect(bus);
  }

  trigger(f: AudioFrame, info?: CrashLike) {
    if (this.time - this.lastTrig < 1.5) return;
    this.lastTrig = this.time;
    const s = f.s, pt = info?.point ?? (s ? s.position : f.camPos);
    const ns = info?.normalSpeed ?? (s?.crash?.normalSpeed ?? 35), water = info?.water ?? s?.crash?.water ?? false, fuel = info?.fuel ?? s?.crash?.fuel ?? 50;
    const cs = crashSound(ns, fuel, water);
    const dx = pt[0] - f.camPos[0], dy = pt[1] - f.camPos[1], dz = pt[2] - f.camPos[2], d = Math.hypot(dx, dy, dz);
    const delay = propagationDelay(d, 25), gain = Math.max(0.12, distanceGain(d, 60, 0.9)), pan = d > 1 ? clamp01(0.5 + 0.5 * ((dx * f.camRight[0] + dy * f.camRight[1] + dz * f.camRight[2]) / d)) * 2 - 1 : 0;
    const ct = this.m.ctx.currentTime;
    this.shotLP.frequency.setTargetAtTime(absorptionCutoff(d) * 1.2, ct, 0.01);
    this.shotG.gain.setTargetAtTime(gain, ct, 0.01);
    const o = { ctx: this.m.ctx, dest: this.shotLP };
    if (water) { playShot(o, 'bigSplash', { volume: cs.impact, delay, pan }); }
    else {
      playShot(o, 'crunch', { volume: cs.impact, delay, pan });
      playShot(o, 'debris', { volume: cs.debris, delay: delay + 0.15 });
      if (cs.fireball > 0.05) playShot(o, 'explosion', { volume: 0.5 + 0.5 * cs.fireball, delay: delay + 0.12 });
    }
    this.wreck = { x: pt[0], y: pt[1], z: pt[2], t: this.time + delay, fire: cs.fire && !water, fireball: cs.fireball };
  }

  update(f: AudioFrame) {
    this.cam = f;
    this.time += f.dt;
    if (!this.attached) {
      const d = f.engine.services.get('destruction') as DestructionLike | undefined;
      if (d) { this.attached = true; try { d.onCrash?.((e) => { if (this.cam) this.trigger(this.cam, e?.crash ? { ...e.crash, normalSpeed: Math.max(e.crash.normalSpeed ?? 0, e.severity ?? 0) } : e); });
        this.destr = d; } catch { /* ignore */ } }
    }
    const s = f.s;
    if (s?.crash && s.crash !== this.lastCrashObj) { this.lastCrashObj = s.crash; this.trigger(f, s.crash); }
    if (!s?.crash && !s?.crashed) this.lastCrashObj = null;
    let g = 0;
    const w = this.wreck;
    if (w && w.fire) {
      const age = this.time - w.t;
      const dc = this.destr?.debrisCenter;
      if (dc && this.destr?.active && (dc[0] !== 0 || dc[2] !== 0)) { w.x = dc[0]; w.y = dc[1]; w.z = dc[2]; }
      if (age > 0 && age < BURN_TIME * 3) {
        const d = Math.hypot(w.x - f.camPos[0], w.y - f.camPos[1], w.z - f.camPos[2]);
        g = fireGain(d, age) * (age < 4 ? age / 4 : 1) * (0.5 + 0.5 * w.fireball);
      } else if (age >= BURN_TIME * 3) this.wreck = null;
    }
    const p = this.p;
    p.set(this.fireG.gain, 0.5 * g, 0.4); p.set(this.rumG.gain, 0.35 * g, 0.5); p.set(this.hissG.gain, 0.12 * g, 0.5);
    p.set(this.fireHP.frequency, 600 + 800 * (1 - clamp01(g * 2)), 0.5);
  }
  /** Stop burning (e.g. on respawn). */
  clear() { this.wreck = null; this.lastCrashObj = null; }
  dispose() { this.p.dispose(); this.shotG.disconnect(); this.shotLP.disconnect(); }
}
