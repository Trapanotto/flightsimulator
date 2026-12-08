// Engine sound voices: turboprop (PT6 + 5-blade prop), twin jet with afterburner, 4-cyl piston.
import type { Controller, AudioFrame } from './types';
import type { Mixer } from './mixer';
import { Parts } from './synth/voice';
import { playShot } from './synth/shots';
import { EdgeDetector } from './events';
import {
  absorptionCutoff, apuActive, bladePassHz, buzzSaw, cabinDrone, fanBladePassHz, fanShaftHz, reverserActive, spoolHowl, clamp01, distanceGain, engineKindFor, interiorExteriorMix, nozzleDirectivity,
  pistonFiringHz, pistonLumpiness, propDirectivity, propLoudness, turbineLevel, turbineWhineHz, type EngineKind,
} from './mapping';

export interface EngineFrame {
  n: number; rpm: number; thr: number; ab: number; running: boolean; starting: boolean;
  dopp: number; interior: number;
  /** exterior gain (distance x directivity), low-pass cutoff (Hz) and vol 0/1 (silence) */
  ext: number; cut: number; vol: number; dt: number;
  reverse?: boolean; apu?: boolean; cabin?: number; intScale?: number;
}

abstract class VoiceBase {
  protected p: Parts;
  readonly pre: GainNode;
  protected intLP: BiquadFilterNode; protected intG: GainNode; protected extLP: BiquadFilterNode; protected extG: GainNode;
  constructor(m: Mixer, intCut: number, protected intLevel: number) {
    this.p = new Parts(m.ctx);
    this.pre = this.p.gain(1);
    this.intLP = this.p.filt('lowpass', intCut, 0.7); this.intG = this.p.gain(0);
    this.extLP = this.p.filt('lowpass', 8000, 0.5); this.extG = this.p.gain(0);
    this.pre.connect(this.intLP); this.intLP.connect(this.intG); this.intG.connect(m.bus('engine'));
    this.pre.connect(this.extLP); this.extLP.connect(this.extG); this.extG.connect(m.bus('engine'));
  }
  update(f: EngineFrame) {
    const mix = interiorExteriorMix(f.interior), p = this.p;
    p.set(this.intG.gain, mix.int * this.intLevel * (f.intScale ?? 1) * f.vol, 0.08);
    p.set(this.extG.gain, mix.ext * f.ext * f.vol, 0.08);
    p.set(this.extLP.frequency, Math.max(300, f.cut), 0.1);
    this.drive(f);
  }
  protected abstract drive(f: EngineFrame): void;
  dispose() { this.p.dispose(); }
}

// ------------------------------------------------------------------ turboprop
class TurbopropVoice extends VoiceBase {
  private w1; private w2; private w3; private whineG; private hissF; private hissG;
  private pSaw; private pSine; private pSine2; private propG; private sineG; private buzzF; private buzzG; private lfo; private lfoAmt; private rumG;
  constructor(m: Mixer) {
    super(m, 2600, 0.8);
    const p = this.p, out = this.pre;
    this.w1 = p.osc('sine'); this.w2 = p.osc('sine'); this.w3 = p.osc('triangle');
    this.whineG = p.gain(0); const w3g = p.gain(0.4);
    this.w1.connect(this.whineG); this.w2.connect(this.whineG); this.w3.connect(w3g); w3g.connect(this.whineG);
    this.whineG.connect(out);
    const hn = p.noise('white'); this.hissF = p.filt('bandpass', 4000, 0.6); this.hissG = p.gain(0); p.chain(hn, this.hissF, this.hissG, out);
    // propeller: saw -> two formants
    this.pSaw = p.osc('sawtooth'); const f1 = p.filt('bandpass', 320, 1.4), f2 = p.filt('bandpass', 900, 2.5);
    this.propG = p.gain(0); this.pSaw.connect(f1); this.pSaw.connect(f2); f1.connect(this.propG); f2.connect(this.propG); this.propG.connect(out);
    this.pSine = p.osc('sine'); this.pSine2 = p.osc('sine'); this.sineG = p.gain(0);
    this.pSine.connect(this.sineG); this.pSine2.connect(this.sineG); this.sineG.connect(out);
    // buzz: noise amplitude-modulated at blade pass
    const bn = p.noise('pink'); this.buzzF = p.filt('bandpass', 500, 1.2); this.buzzG = p.gain(0);
    this.lfo = p.osc('sine'); this.lfoAmt = p.gain(0); this.lfo.connect(this.lfoAmt); this.lfoAmt.connect(this.buzzG.gain);
    p.chain(bn, this.buzzF, this.buzzG, out);
    const rn = p.noise('brown'); const rl = p.filt('lowpass', 220, 0.7); this.rumG = p.gain(0); p.chain(rn, rl, this.rumG, out);
  }
  protected drive(f: EngineFrame) {
    const p = this.p, d = f.dopp, n = f.n;
    const wf = turbineWhineHz(n, 700, 2600) * d;
    p.set(this.w1.frequency, wf); p.set(this.w2.frequency, wf * 1.0035); p.set(this.w3.frequency, wf * 2.01);
    p.set(this.whineG.gain, 0.04 * turbineLevel(n, 2.2));
    p.set(this.hissF.frequency, (2500 + 2500 * n) * d); p.set(this.hissG.gain, 0.06 * turbineLevel(n, 1.5));
    const bpf = bladePassHz(f.rpm, 5) * d, loud = propLoudness(f.thr, f.rpm, 2000);
    p.set(this.pSaw.frequency, bpf); p.set(this.pSine.frequency, bpf); p.set(this.pSine2.frequency, bpf * 2);
    p.set(this.propG.gain, 0.2 * loud); p.set(this.sineG.gain, 0.1 * loud);
    p.set(this.buzzF.frequency, Math.max(80, bpf * 3)); p.set(this.lfo.frequency, Math.max(1, bpf));
    p.set(this.buzzG.gain, 0.5 * 0.2 * loud * (0.4 + 0.6 * f.thr)); p.set(this.lfoAmt.gain, 0.5 * 0.2 * loud * (0.4 + 0.6 * f.thr));
    p.set(this.rumG.gain, 0.14 * clamp01(n * 1.2));
  }
}

// ------------------------------------------------------------------ jet
class JetVoice extends VoiceBase {
  private wA; private wB; private wC; private whineG; private rLP; private rG; private rBP; private rG2; private l1; private l2; private lfoG;
  private abLP; private abG; private abLfo; private abLfoG; private crkBP; private crkG; private abNoiseBP; private abNoiseG; private ecsG;
  constructor(m: Mixer) {
    super(m, 650, 0.6);
    const p = this.p, out = this.pre;
    this.wA = p.osc('sine'); this.wB = p.osc('sine'); this.wC = p.osc('sawtooth');
    this.whineG = p.gain(0); const cl = p.filt('lowpass', 2500, 0.5), cg = p.gain(0.12);
    this.wA.connect(this.whineG); this.wB.connect(this.whineG); this.wC.connect(cl); cl.connect(cg); cg.connect(this.whineG); this.whineG.connect(out);
    const bn = p.noise('brown'); this.rLP = p.filt('lowpass', 300, 0.7); this.rG = p.gain(0); p.chain(bn, this.rLP, this.rG, out);
    const pn = p.noise('pink'); this.rBP = p.filt('bandpass', 900, 0.7); this.rG2 = p.gain(0);
    this.l1 = p.osc('sine', 2.9); this.l2 = p.osc('sine', 4.3); this.lfoG = p.gain(0);
    this.l1.connect(this.lfoG); this.l2.connect(this.lfoG); this.lfoG.connect(this.rG2.gain); p.chain(pn, this.rBP, this.rG2, out);
    // afterburner
    const an = p.noise('brown', 0.8); this.abLP = p.filt('lowpass', 170, 0.8); this.abG = p.gain(0);
    this.abLfo = p.osc('sine', 6.7); this.abLfoG = p.gain(0); this.abLfo.connect(this.abLfoG); this.abLfoG.connect(this.abG.gain);
    p.chain(an, this.abLP, this.abG, out);
    const cn = p.noise('crackle', 1.3); this.crkBP = p.filt('bandpass', 1800, 0.8); this.crkG = p.gain(0); p.chain(cn, this.crkBP, this.crkG, out);
    const nn = p.noise('pink', 0.9); this.abNoiseBP = p.filt('bandpass', 650, 0.5); this.abNoiseG = p.gain(0); p.chain(nn, this.abNoiseBP, this.abNoiseG, out);
    // cockpit ECS hiss (interior path only)
    const en = p.noise('white'); const ef = p.filt('bandpass', 3800, 0.7); this.ecsG = p.gain(0.05); p.chain(en, ef, this.ecsG, this.intG);
  }
  protected drive(f: EngineFrame) {
    const p = this.p, d = f.dopp, n = f.n, lvl = turbineLevel(n, 1.4), ab = f.ab;
    const wf = turbineWhineHz(n, 520, 5200) * d;
    p.set(this.wA.frequency, wf); p.set(this.wB.frequency, wf * 1.013); p.set(this.wC.frequency, wf * 0.5);
    p.set(this.whineG.gain, 0.05 * turbineLevel(n, 1.8));
    p.set(this.rLP.frequency, (180 + 1100 * n) * d); p.set(this.rG.gain, 0.6 * lvl * (0.3 + 0.7 * n));
    p.set(this.rBP.frequency, (500 + 2200 * n) * d); p.set(this.rG2.gain, 0.14 * lvl); p.set(this.lfoG.gain, 0.06 * lvl);
    p.set(this.abG.gain, 0.75 * ab * 0.7); p.set(this.abLfoG.gain, 0.3 * ab * 0.7); p.set(this.abLP.frequency, 150 * d);
    p.set(this.crkBP.frequency, 1800 * d); p.set(this.crkG.gain, 0.45 * ab);
    p.set(this.abNoiseBP.frequency, 650 * d); p.set(this.abNoiseG.gain, 0.5 * ab);
    p.set(this.ecsG.gain, (0.035 + 0.05 * n) * (f.running || n > 0.05 ? 1 : 0.2));
  }
}


// ------------------------------------------------------------------ high-bypass turbofan (CFM56)
class TurbofanVoice extends VoiceBase {
  private saws: OscillatorNode[] = []; private sawG; private sawBP; private bpf; private bpf2; private howlG; private drone1; private drone2; private droneG;
  private rumLP; private rumG; private whBP; private whG; private whLfo; private whAmt; private coreLP; private coreG;
  private revBP; private revG; private revLP; private revLG; private apuSaw; private apuSine; private apuG; private acG; private hum;
  private prevN = 0; private dn = 0;
  constructor(m: Mixer) {
    super(m, 480, 0.3);
    const p = this.p, out = this.pre;
    this.sawG = p.gain(0); this.sawBP = p.filt('bandpass', 2200, 0.9); const hp = p.filt('highpass', 700, 0.5);
    for (let i = 0; i < 3; i++) { const o = p.osc('sawtooth'); this.saws.push(o); o.connect(this.sawBP); }
    p.chain(this.sawBP, hp, this.sawG, out);
    this.bpf = p.osc('sine'); this.bpf2 = p.osc('sine'); this.howlG = p.gain(0); this.bpf.connect(this.howlG); this.bpf2.connect(this.howlG); this.howlG.connect(out);
    this.drone1 = p.osc('sine'); this.drone2 = p.osc('sine'); this.droneG = p.gain(0); this.drone1.connect(this.droneG); this.drone2.connect(this.droneG); this.droneG.connect(out);
    const bn = p.noise('brown'); this.rumLP = p.filt('lowpass', 200, 0.7); this.rumG = p.gain(0); p.chain(bn, this.rumLP, this.rumG, out);
    const wn = p.noise('pink'); this.whBP = p.filt('bandpass', 1000, 0.5); this.whG = p.gain(0); this.whLfo = p.osc('sine', 0.4); this.whAmt = p.gain(0);
    this.whLfo.connect(this.whAmt); this.whAmt.connect(this.whG.gain); p.chain(wn, this.whBP, this.whG, out);
    const cn = p.noise('brown', 1.15); this.coreLP = p.filt('lowpass', 450, 0.6); this.coreG = p.gain(0); p.chain(cn, this.coreLP, this.coreG, out);
    const rn = p.noise('pink', 0.9); this.revBP = p.filt('bandpass', 480, 0.4); this.revG = p.gain(0); p.chain(rn, this.revBP, this.revG, out);
    const rb = p.noise('brown', 1.3); this.revLP = p.filt('lowpass', 300, 0.6); this.revLG = p.gain(0); p.chain(rb, this.revLP, this.revLG, out);
    this.apuSaw = p.osc('sawtooth', 235); const al = p.filt('lowpass', 700, 0.7); this.apuSine = p.osc('sine', 470); this.apuG = p.gain(0);
    this.apuSaw.connect(al); al.connect(this.apuG); this.apuSine.connect(this.apuG); this.apuG.connect(out);
    // interior: air-conditioning hiss + avionics hum
    const an = p.noise('white'); const af = p.filt('bandpass', 3600, 0.6); this.acG = p.gain(0.05); p.chain(an, af, this.acG, this.intG);
    this.hum = p.osc('sine', 400); const hg = p.gain(0.012); p.chain(this.hum, hg, this.intG);
  }
  protected drive(f: EngineFrame) {
    const p = this.p, d = f.dopp, n = f.n;
    const rate = (n - this.prevN) / Math.max(1e-3, f.dt); this.prevN = n;
    this.dn += (rate - this.dn) * Math.min(1, f.dt * 3);
    const sh = fanShaftHz(n) * d, bs = buzzSaw(n);
    this.saws.forEach((o, i) => p.set(o.frequency, sh * [1, 1.006, 0.994][i]));
    p.set(this.sawBP.frequency, 1400 + 2400 * n, 0.1); p.set(this.sawG.gain, 0.12 * bs, 0.1);
    const howl = spoolHowl(this.dn) * (n > 0.15 ? 1 : 0), bp = fanBladePassHz(n) * d;
    p.set(this.bpf.frequency, bp); p.set(this.bpf2.frequency, bp * 0.5);
    p.set(this.howlG.gain, 0.012 * turbineLevel(n, 1.5) + 0.05 * howl * (0.4 + 0.6 * n), 0.15);
    p.set(this.drone1.frequency, sh); p.set(this.drone2.frequency, sh * 1.007); p.set(this.droneG.gain, 0.09 * turbineLevel(n, 1.2));
    p.set(this.rumLP.frequency, (120 + 300 * n) * d); p.set(this.rumG.gain, 0.5 * Math.pow(clamp01(n), 1.2));
    p.set(this.whBP.frequency, (600 + 1500 * n) * d); p.set(this.whG.gain, 0.28 * turbineLevel(n, 1.6) * 0.7); p.set(this.whAmt.gain, 0.28 * turbineLevel(n, 1.6) * 0.3);
    p.set(this.coreLP.frequency, (300 + 400 * n) * d); p.set(this.coreG.gain, 0.3 * turbineLevel(n, 2));
    const rev = f.reverse ? 1 : 0;
    p.set(this.revG.gain, 0.5 * rev * Math.max(0.3, n), 0.5); p.set(this.revLG.gain, 0.6 * rev * Math.max(0.3, n), 0.5);
    p.set(this.apuG.gain, f.apu ? 0.06 : 0, 1.0); p.set(this.apuSaw.frequency, 235 * d);
    p.set(this.acG.gain, 0.045 + 0.03 * (f.cabin ?? 0), 0.3);
  }
}

// ------------------------------------------------------------------ piston
class PistonVoice extends VoiceBase {
  private pulse; private lumpG; private pistG; private cam; private camG; private pb; private pbG; private chopN; private chopBP; private chopG; private chopLfo; private chopAmt;
  private clat; private clatG; private rasp; private raspG; private starter; private starterG;
  private lumpT = 0; private lumpDip = 0;
  constructor(m: Mixer) {
    super(m, 1100, 0.95);
    const p = this.p, out = this.pre;
    const N = 32, re = new Float32Array(N), im = new Float32Array(N);
    for (let k = 1; k < N; k++) { re[k] = 1 / Math.pow(k, 0.8); im[k] = 0.3 / k; }
    this.pulse = p.wave(re, im);
    const r1 = p.filt('bandpass', 160, 3), r2 = p.filt('bandpass', 470, 4), r3 = p.filt('lowpass', 1300, 0.7);
    const sh = p.shaper(2.2), mix = p.gain(1); this.lumpG = p.gain(1); this.pistG = p.gain(0);
    this.pulse.connect(r1); this.pulse.connect(r2); this.pulse.connect(r3); r1.connect(mix); r2.connect(mix); r3.connect(mix);
    p.chain(mix, sh, this.lumpG, this.pistG, out);
    this.cam = p.osc('sine'); this.camG = p.gain(0); p.chain(this.cam, this.camG, out);
    this.pb = p.osc('triangle'); this.pbG = p.gain(0); p.chain(this.pb, this.pbG, out);
    this.chopN = p.noise('pink'); this.chopBP = p.filt('bandpass', 400, 1); this.chopG = p.gain(0);
    this.chopLfo = p.osc('sine'); this.chopAmt = p.gain(0); this.chopLfo.connect(this.chopAmt); this.chopAmt.connect(this.chopG.gain); p.chain(this.chopN, this.chopBP, this.chopG, out);
    const cn = p.noise('white'); const cf = p.filt('bandpass', 2800, 1); this.clatG = p.gain(0); this.clat = cn; p.chain(cn, cf, this.clatG, out);
    const rn = p.noise('white'); const rf = p.filt('lowpass', 900, 0.7); this.raspG = p.gain(0); this.rasp = rn; p.chain(rn, rf, this.raspG, out);
    this.starter = p.osc('sawtooth', 80); const sf = p.filt('lowpass', 700, 0.8); this.starterG = p.gain(0); p.chain(this.starter, sf, this.starterG, out);
  }
  protected drive(f: EngineFrame) {
    const p = this.p, d = f.dopp, rpm = f.rpm, rf = clamp01(rpm / 2700);
    const fire = pistonFiringHz(rpm) * d, lump = pistonLumpiness(rpm) * (f.running ? 1 : 0);
    this.lumpT -= f.dt;
    if (this.lumpT <= 0) {
      this.lumpT = 0.05 + Math.random() * 0.05;
      p.set(this.pulse.detune, (Math.random() - 0.5) * lump * 160, 0.03);
      this.lumpDip = lump > 0.05 && Math.random() < 0.07 * lump ? 1 : 0;
      p.set(this.lumpG.gain, this.lumpDip ? 0.3 : 1 - 0.12 * lump * Math.random(), 0.015);
    }
    p.set(this.pulse.frequency, fire);
    const run = rpm > 30 ? 1 : 0, vol = 0.5 * Math.pow(rf, 0.35) * (0.6 + 0.4 * f.thr) * run;
    p.set(this.pistG.gain, vol);
    p.set(this.cam.frequency, (rpm / 60) * d); p.set(this.camG.gain, 0.12 * lump * run);
    const bpf = bladePassHz(rpm, 2) * d;
    p.set(this.pb.frequency, bpf * 1.004); p.set(this.pbG.gain, 0.12 * rf * (0.5 + 0.5 * f.thr));
    p.set(this.chopBP.frequency, Math.max(100, bpf * 5)); p.set(this.chopLfo.frequency, Math.max(1, bpf));
    p.set(this.chopG.gain, 0.5 * 0.16 * rf * (0.5 + f.thr)); p.set(this.chopAmt.gain, 0.5 * 0.16 * rf * (0.5 + f.thr));
    p.set(this.clatG.gain, 0.035 * rf); p.set(this.raspG.gain, 0.2 * rf * f.thr);
    p.set(this.starter.frequency, 85 + rpm * 0.08); p.set(this.starterG.gain, f.starting ? 0.13 : 0, 0.08);
  }
}

// ------------------------------------------------------------------ controller
export class EnginesController implements Controller {
  private voice: (VoiceBase & { dispose(): void }) | null = null;
  private id = '';
  private kind: EngineKind = 'piston';
  private ef: EngineFrame = { n: 0, rpm: 0, thr: 0, ab: 0, running: false, starting: false, dopp: 1, interior: 0, ext: 1, cut: 20000, vol: 1, dt: 0 };
  private shotG: GainNode; private shotLP: BiquadFilterNode;
  private edgeOn = new EdgeDetector(); private edgeRun = new EdgeDetector(); private edgeAb = new EdgeDetector();
  private ptuT = 0; private ptuNext = 0; private startTimer = 0; private tickT = 0; private dopp = 1;
  private dir = { gain: 1, cut: 1 };
  constructor(private m: Mixer) {
    this.shotG = m.ctx.createGain(); this.shotLP = m.ctx.createBiquadFilter(); this.shotLP.type = 'lowpass'; this.shotLP.frequency.value = 6000;
    this.shotLP.connect(this.shotG); this.shotG.connect(m.bus('engine'));
  }
  private build(id: string) {
    this.voice?.dispose();
    this.id = id; this.kind = engineKindFor(id);
    this.voice = this.kind === 'turboprop' ? new TurbopropVoice(this.m) : this.kind === 'jet' ? new JetVoice(this.m) : this.kind === 'turbofan' ? new TurbofanVoice(this.m) : new PistonVoice(this.m);
  }
  update(f: AudioFrame) {
    const s = f.s;
    if (!s) { this.voice?.dispose(); this.voice = null; this.id = ''; return; }
    if (s.id !== this.id || !this.voice) this.build(s.id);
    const e = this.ef, k = this.kind;
    // smooth Doppler (camera velocity is noisy)
    this.dopp += (f.srcDopp - this.dopp) * Math.min(1, f.dt * 14);
    e.dopp = this.dopp; e.dt = f.dt;
    e.n = s.engineN; e.rpm = k === 'jet' || k === 'turbofan' ? 0 : s.propRpm; e.thr = s.throttle; e.ab = k === 'jet' ? s.afterburner : 0;
    e.running = s.engineRunning; e.interior = f.interior; e.vol = f.silenced ? 0 : 1;
    let cut = absorptionCutoff(f.srcDist), ext = distanceGain(f.srcDist, 70);
    if (k === 'jet') { nozzleDirectivity(f.srcCosAft, this.dir); ext *= this.dir.gain; cut *= this.dir.cut; }
    else if (k === 'turbofan') { nozzleDirectivity(f.srcCosAft, this.dir); ext *= 0.6 + 0.4 * this.dir.gain; cut *= 0.6 + 0.4 * this.dir.cut; }
    else ext *= propDirectivity(f.srcCosAft);
    e.reverse = k === 'turbofan' && reverserActive(s.onGround, s.throttle, s.controls.brake, s.groundSpeed);
    e.apu = apuActive(s.id, s.onGround, s.engineN, s.engineRunning); e.cabin = f.cabin;
    e.intScale = f.cabin > 0.5 ? cabinDrone(f.cabinZ) * 2 : 1;
    e.ext = ext; e.cut = cut;

    // start-up sequence state
    const c = s.controls;
    if (this.edgeOn.update(c.engineOn) === 1 && !s.engineRunning) this.startTimer = k === 'piston' ? 5 : 8;
    const runEdge = this.edgeRun.update(s.engineRunning);
    if (runEdge !== 0) this.startTimer = 0;
    const idleN = k === 'piston' ? s.propRpm < 500 : s.engineN < 0.3;
    e.starting = this.startTimer > 0 && c.engineOn && (!s.engineRunning || idleN);
    if (this.startTimer > 0) this.startTimer -= f.dt;

    const mix = interiorExteriorMix(f.interior);
    this.shotG.gain.setTargetAtTime((mix.int * 0.9 + mix.ext * ext * 0.7) * e.vol, this.m.ctx.currentTime, 0.05);
    this.shotLP.frequency.setTargetAtTime(mix.int > 0.5 ? 3500 : Math.max(500, cut), this.m.ctx.currentTime, 0.1);
    const o = { ctx: this.m.ctx, dest: this.shotLP };
    if (e.starting && k !== 'piston') {
      this.tickT -= f.dt;
      if (this.tickT <= 0) { this.tickT = 0.08 + Math.random() * 0.05; playShot(o, 'igniter', { volume: 0.7 }); }
    }
    if (runEdge === 1 && k === 'turbofan' && s.onGround && !f.silenced) this.ptuT = 3.5 + Math.random() * 2;
    if (this.ptuT > 0) { this.ptuT -= f.dt; this.ptuNext -= f.dt; if (this.ptuNext <= 0) { this.ptuNext = 0.45 + Math.random() * 0.35; playShot(o, 'ptuBark', { volume: 0.8 }); } }
    if (runEdge === 1 && !f.silenced) playShot(o, k === 'piston' ? 'engineCatch' : 'turbineLight', { volume: 0.8 });
    if (this.edgeAb.update(e.ab > 0.08) === 1 && !f.silenced) playShot(o, 'abLight', { volume: 1 });

    this.voice!.update(e);
  }
  dispose() { this.voice?.dispose(); this.voice = null; this.shotG.disconnect(); this.shotLP.disconnect(); }
}
