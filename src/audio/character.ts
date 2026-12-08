// On-foot / skydiving / canopy / swimming / ejection sounds (feature-detects the optional `character` service).
import type { AudioFrame, Controller } from './types';
import type { Mixer } from './mixer';
import { Parts } from './synth/voice';
import { playShot, type Out } from './synth/shots';
import { EdgeDetector } from './events';
import { canopyWind, footstepInterval, freefallWind, guessSurface, landingThud, swimSplashInterval, type CharMode, type Surface } from './mapping';

interface CharacterLike {
  mode?: CharMode;
  velocity?: ArrayLike<number>;
  surface?: string;
  windSpeed?: number;
  canopyFlutter?: number;
  bodyPose?: number;
  onFootstep?(cb: (surface: string) => void): unknown;
  onLanding?(cb: (kind: 'standup' | 'slide' | 'tumble', sinkRate: number) => void): unknown;
}

const NAME_MAP: Record<string, Surface> = {
  ground: 'grass', grass: 'grass', meadow: 'grass', dirt: 'grass', snow: 'snow', asphalt: 'asphalt', tarmac: 'asphalt', runway: 'asphalt', concrete: 'asphalt',
  metal: 'metal', wing: 'metal', skin: 'metal', cabin: 'cabin', floor: 'cabin', rock: 'rock', stone: 'rock', water: 'water',
};
const STEP: Record<Surface, string> = { grass: 'stepGrass', snow: 'stepSnow', asphalt: 'stepAsphalt', metal: 'stepMetal', cabin: 'stepCabin', rock: 'step', water: 'slap' };

export class CharacterController implements Controller {
  private p: Parts;
  private ffG; private ffLP; private ffBuzzG; private ffLfo; private canG; private flutG; private flutLfo;
  private shotG: GainNode; private out: Out;
  private hasLanding = false; private attached = false; private ch: CharacterLike | null = null;
  private prevMode: CharMode = 'aircraft'; private speed = 0; private creakT = 3; private swimT = 0; private stepT = 0;
  private occ = new EdgeDetector(); private flutter = 0; private last: AudioFrame | null = null;

  constructor(private m: Mixer) {
    const p = (this.p = new Parts(m.ctx)), bus = m.bus('world');
    const fn = p.noise('white'); this.ffLP = p.filt('lowpass', 1500, 0.6); this.ffG = p.gain(0); p.chain(fn, this.ffLP, this.ffG, bus);
    const bn = p.noise('pink'); const bh = p.filt('highpass', 900, 0.6); this.ffBuzzG = p.gain(0); this.ffLfo = p.osc('sine', 26);
    const la = p.gain(0); this.ffLfo.connect(la); la.connect(this.ffBuzzG.gain); (this as any)._ffAmt = la; p.chain(bn, bh, this.ffBuzzG, bus);
    const cn = p.noise('pink', 0.8); const cl = p.filt('lowpass', 700, 0.6); this.canG = p.gain(0); p.chain(cn, cl, this.canG, bus);
    const fln = p.noise('white'); const flb = p.filt('bandpass', 1400, 0.5); this.flutG = p.gain(0); this.flutLfo = p.osc('sine', 9);
    const fa = p.gain(0); this.flutLfo.connect(fa); (this as any)._fa = fa; fa.connect(this.flutG.gain); p.chain(fln, flb, this.flutG, bus);
    this.shotG = p.gain(1); this.shotG.connect(bus); this.out = { ctx: m.ctx, dest: this.shotG };
  }

  private attach(f: AudioFrame) {
    const ch = f.engine.services.get('character') as CharacterLike | undefined;
    if (!ch || this.attached) return;
    this.attached = true; this.ch = ch;
    try {
      ch.onFootstep?.((info: string) => this.step(info));
      if (ch.onLanding) {
        this.hasLanding = true;
        ch.onLanding((kind, sink) => {
          const v = 0.35 + landingThud(sink * 1.5);
          playShot(this.out, kind === 'slide' ? 'slide' : kind === 'tumble' ? 'tumble' : 'landThud', { volume: v });
          if (kind !== 'standup') playShot(this.out, 'landThud', { volume: v, delay: 0.05 });
        });
      }
    } catch { /* optional service with a different signature */ }
  }

  private step(info?: unknown) {
    const f = this.last;
    if (!f) return;
    let name: string | undefined;
    if (typeof info === 'string') name = info;
    else if (info && typeof info === 'object') name = (info as { surface?: string }).surface;
    name = name ?? this.ch?.surface;
    let surf: Surface = (name && NAME_MAP[name.toLowerCase()]) || guessSurface(f.camPos[1], f.env.snowLine, f.env.snowAmount, 'grass');
    if (f.cabin > 0.5 && surf !== 'water') surf = 'cabin';
    playShot(this.out, STEP[surf], { volume: 0.8, pitch: 0.9 + Math.random() * 0.2, pan: (Math.random() - 0.5) * 0.1 });
    this.stepT = 0.2;
  }

  update(f: AudioFrame) {
    this.last = f;
    this.attach(f);
    const p = this.p, mode = f.charMode, ch = this.ch;
    const v = ch?.velocity; const sp = v ? Math.hypot(v[0], v[1], v[2]) : 0;
    // transitions
    if (mode !== this.prevMode && !f.paused) {
      if (mode === 'canopy' && (this.prevMode === 'freefall' || this.prevMode === 'aircraft')) { playShot(this.out, 'chuteWhump', { volume: 1 }); this.flutter = 1.6; }
      if (!this.hasLanding && (mode === 'onfoot') && (this.prevMode === 'freefall' || this.prevMode === 'canopy')) playShot(this.out, 'landThud', { volume: 0.4 + landingThud(this.speed) });
      if (mode === 'swimming' && this.prevMode !== 'swimming') playShot(this.out, 'splash', { volume: 0.6 });
      this.prevMode = mode;
    }
    const s = f.s;
    if (s && this.occ.update(s.occupied) === -1 && !s.onGround && (s.id === 'fa18' || s.id === 'pc21') && !f.paused) playShot(this.out, 'eject', { volume: 1 });
    if (mode === 'freefall' || mode === 'canopy') this.speed = sp;

    const ff = mode === 'freefall' ? freefallWind(Math.max(sp, ch?.windSpeed ?? 0)) : { gain: 0, cutoff: 500, buzz: 0 };
    const pose = ch?.bodyPose ?? 0.5;
    p.set(this.ffG.gain, 0.9 * ff.gain, 0.15); p.set(this.ffLP.frequency, ff.cutoff * (0.8 + 0.4 * pose), 0.2);
    p.set(this.ffBuzzG.gain, 0.5 * 0.22 * ff.buzz, 0.2); p.set((this as any)._ffAmt.gain, 0.5 * 0.22 * ff.buzz, 0.2); p.set(this.ffLfo.frequency, 20 + 20 * ff.gain, 0.3);
    const inCanopy = mode === 'canopy';
    p.set(this.canG.gain, inCanopy ? canopyWind(sp) : 0, 0.4);
    this.flutter = Math.max(0, this.flutter - f.dt);
    const fl = Math.max(this.flutter > 0 ? Math.min(1, this.flutter) * 0.25 : 0, inCanopy ? (ch?.canopyFlutter ?? 0) * 0.3 : 0);
    p.set(this.flutG.gain, 0.5 * fl, 0.1); p.set((this as any)._fa.gain, 0.5 * fl, 0.1); p.set(this.flutLfo.frequency, 6 + Math.random() * 6, 0.2);
    if (f.paused) return;
    if (inCanopy) { this.creakT -= f.dt; if (this.creakT <= 0) { this.creakT = 2 + Math.random() * 4; playShot(this.out, 'creak', { volume: 0.8, pitch: 0.8 + Math.random() * 0.5, pan: (Math.random() - 0.5) * 0.5 }); } }
    if (mode === 'swimming') {
      this.swimT -= f.dt;
      if (this.swimT <= 0) { this.swimT = swimSplashInterval(sp); playShot(this.out, 'slap', { volume: 0.5 + Math.min(0.5, sp * 0.2), pan: (Math.random() - 0.5) * 0.4 }); }
    }
    // fallback footsteps if the service offered no callback
    if (mode === 'onfoot' && ch && !ch.onFootstep && sp > 0.8 && s?.onGround !== false) {
      this.stepT -= f.dt;
      if (this.stepT <= 0) { this.stepT = footstepInterval(sp); this.step(); }
    }
  }
  dispose() { this.p.dispose(); this.shotG.disconnect(); }
}
