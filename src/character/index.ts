// CharacterSystem: leaving / entering aircraft, bail-out & ejection, freefall, parachute, walking on
// terrain and on aircraft, swimming. Publishes engine.services.get('character') (CharacterService).
//
// Registration order (main.ts): input → flightsim → character → camera → aircraft-visual.
import { clamp, qfromAxisAngle, qmul, qnormalize, qrotate, qslerp, quat, v3, type Quat, type Vec3 } from '../core/math';
import type { Engine } from '../engine/engine';
import type { TerrainQuery, FrameState, ShadowCascade, System } from '../engine/types';
import { AIRCRAFT_VISUAL_SERVICE, getAircraftModel, hasAircraftModel, type AircraftVisualSystem } from '../aircraft/render/system';
import { AirModel, HeightSurface, type SurfaceQuery } from '../sim/env';
import { PLAYER_SERVICE, type AircraftInfo, type AircraftState, type PlayerService } from '../sim/types';
import { AIRCRAFT_INFO } from '../sim/aircraft';
import { createAnimInput, createPose, easePose, targetPose } from './animation';
import { EYE_REST, JOINT_COUNT, JOINT_INDEX, poseMatrices, transformPoint } from './skeleton';
import { exitOf, groundExitOf, pilotSeat, walkDataFromModel, fallbackWalkData, type AircraftWalkData, type ExitPoint, type SeatPoint } from './aircraftLink';
import { aadShouldFire, classifyLanding, Parachute } from './canopy';
import { CLIMB_TIME, DOOR_BAIL_TIME, ExitFlow } from './exitFlow';
import { FreefallBody, createFreefallControls } from './freefall';
import { approach, headingOf, qFromBasis, qHeading, qYaw, wrapAngle } from './mathx';
import { CanopyRenderer, createCanopyVisual } from './render/canopyRenderer';
import { CharacterRenderer, createCharacterVisual } from './render/characterRenderer';
import { STYLE_FOR_AIRCRAFT, type PilotStyle } from './render/pilotMesh';
import { createIntent, type CharacterActivity, type CharacterIntent, type CharacterMode, type CharacterService, type FootSurface, type LandingKind } from './types';
import { toLocal, toWorld, Walker, type WalkPlatform } from './walker';

export * from './types';
export { FreefallBody, createFreefallControls, VT_BELLY, VT_HEADDOWN } from './freefall';
export { Parachute, classifyLanding, aadShouldFire, AAD_ALTITUDE } from './canopy';
export { Walker, WALK_SPEED, RUN_SPEED } from './walker';
export { ExitFlow } from './exitFlow';

export const CHARACTER_SERVICE = 'character';

interface InputLike {
  on(action: string, cb: () => void): () => void;
  readonly character?: CharacterIntent;
  setContext?(ctx: 'aircraft' | 'character'): void;
}
type PlayerLike = PlayerService & { setOccupied?(b: boolean): void };
interface CameraLike { characterViewYaw?: number }
interface VegetationLike { isForest?(x: number, z: number): boolean }

/** Pelvis height above the feet when standing (figure rest pose). */
const PELVIS = 0.92;
const SHOULDER = 0.5;
/** Smooth channels of the A320 model for its optional doors (inst.ctx.smooth, 0..1; see models/a320.ts). */
const A320_DOOR_CHANNEL: Record<string, string> = { door1R: 'a320Door1R', door4L: 'a320Door4L', door4R: 'a320Door4R', overwingL: 'a320ExitL', overwingR: 'a320ExitR' };
/** Canopy sink / lift limits (m/s): vertical air motion changes the sink only slightly. */
const MAX_CANOPY_LIFT = 1.2;
const CLIMB_UP_TIME = 1.2;
const LAND_ROLL_TIME = 1.1;
const GET_UP_TIME = 0.9;

class Emitter<A extends unknown[]> {
  private set = new Set<(...a: A) => void>();
  on(cb: (...a: A) => void) { this.set.add(cb); return () => { this.set.delete(cb); }; }
  emit(...a: A) { for (const cb of this.set) { try { cb(...a); } catch (e) { console.error('[character] listener threw', e); } } }
}

export class CharacterSystem implements System, CharacterService {
  readonly name = 'character';
  mode: CharacterMode = 'aircraft';
  activity: CharacterActivity = 'seated';
  readonly position: Vec3 = v3();
  readonly velocity: Vec3 = v3();
  readonly eye: Vec3 = v3();
  heading = 0;
  windSpeed = 0;
  canopyFlutter = 0;
  agl = 0;
  gLoad = 1;
  /** Render orientation of the body (figure frame → world) and pelvis position – for cameras. */
  readonly bodyOrientation: Quat = quat();
  readonly pelvis: Vec3 = v3();
  /** Canopy frame (shoulders, canopy up) for canopy-flight cameras; valid while canopyVisible. */
  readonly canopyFrame = { position: v3(), orientation: quat() };
  /** Current interaction prompt. */
  prompt: string | null = null;
  /** Rig still packed (a fresh one is packed whenever the character boards an aircraft). */
  rigPacked = true;

  readonly walker = new Walker();
  readonly body = new FreefallBody();
  readonly chute = new Parachute();
  readonly flow = new ExitFlow();
  readonly air = new AirModel();

  private engine: Engine | null = null;
  private input: InputLike | null = null;
  private visual: AircraftVisualSystem | null = null;
  private canopyR: CanopyRenderer | null = null;
  private charR: CharacterRenderer | null = null;
  private readonly canopyVis = createCanopyVisual();
  private readonly charVis = createCharacterVisual();
  private readonly pose = createPose();
  private readonly target = createPose();
  private readonly anim = createAnimInput();
  private readonly mats = new Float64Array(JOINT_COUNT * 16);
  /** Pilot style (clothing / headgear) of the aircraft the character belongs to. */
  private style: PilotStyle = 'trainer';
  /** The character carries / wears the rescue rig (set when jumping, cleared on boarding). */
  private rigWorn = false;
  private readonly surface = new HeightSurface({ heightAt: () => null });
  private readonly pavedSrc = {
    terrain: null as TerrainQuery | null,
    airports: null as { surfaceHeightAt?(x: number, z: number): number | null } | null,
    heightAt(x: number, z: number): number | null {
      const h = this.terrain ? this.terrain.heightAt(x, z) : null;
      if (h == null) return h;
      const a = this.airports?.surfaceHeightAt?.(x, z);
      return a != null && Number.isFinite(a) && a > h ? a : h;
    },
    isWater(x: number, z: number): boolean { return !!this.terrain?.isWater?.(x, z); },
    normalAt(x: number, z: number, out: Vec3): Vec3 | null {
      const t = this.terrain as unknown as { normalAt?(x: number, z: number, o: Vec3): Vec3 | null } | null;
      return t?.normalAt ? t.normalAt(x, z, out) : null;
    },
  };
  private ground: SurfaceQuery | null = null;
  private walkData: AircraftWalkData | null = null;
  private walkDataKey = '';
  private platform: (WalkPlatform & { frame: { position: Vec3; orientation: Quat } }) | null = null;
  private seat: SeatPoint | null = null;
  /** Standing exit used for the current climb / entry, and the exit belonging to the seat (door / canopy channel, bail-out). */
  private exit: ExitPoint | null = null;
  private seatExit: ExitPoint | null = null;
  /** Pending door jump of a walking character in the air (door opens, then the character leaves). */
  private bail: { exit: ExitPoint; t: number } | null = null;
  private interactQueued = false;
  private prevJump = false;
  private actionT = 0;
  private landKind: LandingKind = 'standup';
  private impact = 0;
  private climbFrom = v3();
  private climbTo = v3();
  private climbHeading0 = 0;
  private climbHeading1 = 0;
  private canopyAge = 0;
  private canopyOnWater = false;
  private canopyGroundSet = false;
  private firstPerson = false;
  private lostFired = false;
  private msgTimer = 0;
  private message: string | null = null;
  private ejectT = 0;
  private readonly ffCtl = createFreefallControls();
  private readonly tmp = v3();
  private readonly tmp2 = v3();
  private readonly q1 = quat();
  private readonly q2 = quat();

  private readonly evMode = new Emitter<[CharacterMode, CharacterMode]>();
  private readonly evPrompt = new Emitter<[string | null]>();
  private readonly evStep = new Emitter<[FootSurface]>();
  private readonly evLand = new Emitter<[LandingKind, number]>();
  private readonly evLost = new Emitter<[]>();

  // ---------------------------------------------------------------- service API
  onModeChange(cb: (mode: CharacterMode, prev: CharacterMode) => void) { return this.evMode.on(cb); }
  onPrompt(cb: (text: string | null) => void) { return this.evPrompt.on(cb); }
  onFootstep(cb: (surface: FootSurface) => void) { return this.evStep.on(cb); }
  onLanding(cb: (kind: LandingKind, sinkRate: number) => void) { return this.evLand.on(cb); }
  onAircraftLost(cb: () => void) { return this.evLost.on(cb); }

  /** True while the camera should show the aircraft (pilot seated / canopy opening). */
  get inAircraft(): boolean { return this.mode === 'aircraft' && (this.flow.phase === 'seated' || this.flow.phase === 'opening' || this.flow.phase === 'closing' || this.flow.phase === 'ejecting' || this.flow.phase === 'doorBail'); }
  get canopyVisible(): boolean { return this.canopyVis.visible; }
  /** Descent rate (m/s, positive down) of the character: freefall, canopy or falling on foot. */
  get sinkRate(): number { return Math.max(0, -this.velocity[1]); }
  /** Standing inside a cabin (contained walk surface): cameras should stay first-person. */
  get inCabin(): boolean { const sf = this.walker.surface; return (this.mode === 'onfoot') && !!sf && /cabin|floor|deck_in|interior/i.test(sf.name); }
  /** Heading the view should take when the character leaves the aircraft: facing away from the exit, so 'forward' leads down the stairs / away from the hull. */
  get viewHeading(): number { return this.activity === 'climbOut' ? this.climbHeading1 : this.heading; }
  private readonly rayO = new Float64Array(3);
  private readonly rayD = new Float64Array(3);
  /**
   * Third-person camera support: how far (<= maxD) a camera may travel from `origin` along the unit vector `dir`
   * (world space) before it would enter the player's aircraft hull (solid boxes of the walk data). 0.3 m margin.
   */
  cameraClearance(origin: ArrayLike<number>, dir: ArrayLike<number>, maxD: number, margin = 0.3): number {
    const s = this.player()?.state;
    const d = this.walkData;
    if (!s || !d || s.crashed) return maxD;
    toLocal(this.rayO, s, origin);
    const o = this.rayO;
    this.tmp[0] = origin[0] + dir[0]; this.tmp[1] = origin[1] + dir[1]; this.tmp[2] = origin[2] + dir[2];
    toLocal(this.rayD, s, this.tmp);
    const dx = this.rayD[0] - o[0], dy = this.rayD[1] - o[1], dz = this.rayD[2] - o[2];
    const M = margin;
    let best = maxD;
    for (const b of d.boxes) {
      const mn = b.min, mx = b.max;
      // the origin starts inside this box (standing in a cabin / on the hull): it does not block
      if (o[0] > mn[0] && o[0] < mx[0] && o[1] > mn[1] && o[1] < mx[1] && o[2] > mn[2] && o[2] < mx[2]) continue;
      let t0 = 0, t1 = best;
      const lo = [mn[0] - M, mn[1] - M, mn[2] - M], hi = [mx[0] + M, mx[1] + M, mx[2] + M], dd = [dx, dy, dz];
      let hit = true;
      for (let a = 0; a < 3; a++) {
        if (Math.abs(dd[a]) < 1e-9) { if (o[a] < lo[a] || o[a] > hi[a]) { hit = false; break; } continue; }
        let ta = (lo[a] - o[a]) / dd[a], tb = (hi[a] - o[a]) / dd[a];
        if (ta > tb) { const q = ta; ta = tb; tb = q; }
        if (ta > t0) t0 = ta;
        if (tb < t1) t1 = tb;
        if (t0 > t1) { hit = false; break; }
      }
      if (hit && t0 < best) best = t0;
    }
    return best;
  }
  /** Passenger seat view (eye world position) when sitting in a non-pilot seat. */
  get passenger(): boolean { return this.activity === 'passenger'; }
  /** Called by the camera: first-person views hide the character's head. */
  setFirstPerson(b: boolean) {
    this.firstPerson = b;
    this.charVis.hideHead = b;
  }

  init(engine: Engine) {
    this.engine = engine;
    this.input = (engine.services.get('input') as InputLike | undefined) ?? null;
    this.input?.on('character.interact', () => { this.interactQueued = true; });
    engine.services.set(CHARACTER_SERVICE, this);
    try { this.canopyR = new CanopyRenderer(engine.gl); } catch (e) { console.error('[character] canopy renderer disabled', e); this.canopyR = null; }
    try { this.charR = new CharacterRenderer(engine.gl); } catch (e) { console.error('[character] character renderer disabled', e); this.charR = null; }
    this.walker.onFootstep = (k) => {
      let s: FootSurface = k === 'platform' ? 'metal' : k === 'water' ? 'water' : 'ground';
      const env = this.engine?.env;
      if (s === 'ground' && env && env.snowAmount > 0.3 && this.walker.position[1] > env.snowLine) s = 'snow';
      this.evStep.emit(s);
    };
    this.walker.onLand = (impact) => { this.impact = clamp((impact - 2) / 6, 0, 1); };
  }

  // ---------------------------------------------------------------- helpers
  private player(): PlayerLike | null {
    return (this.engine?.services.get(PLAYER_SERVICE) as PlayerLike | undefined) ?? null;
  }
  private setOccupied(p: PlayerLike, b: boolean) {
    if (p.setOccupied) p.setOccupied(b); else (p.state as { occupied: boolean }).occupied = b;
  }
  private setMode(m: CharacterMode) {
    if (m === this.mode) return;
    const prev = this.mode;
    this.mode = m;
    this.evMode.emit(m, prev);
  }
  private flash(msg: string) { this.message = msg; this.msgTimer = 2.5; }

  private ensureWalkData(s: AircraftState) {
    const key = s.id;
    if (this.walkData && this.walkDataKey === key) return this.walkData;
    const info = AIRCRAFT_INFO[s.id] as AircraftInfo | undefined;
    this.walkData = hasAircraftModel(s.id) ? walkDataFromModel(getAircraftModel(s.id), s.id, info) : fallbackWalkData(info ?? AIRCRAFT_INFO.pc21, s.id);
    this.walkDataKey = key;
    const d = this.walkData;
    this.platform = { key: 'player', frame: { position: s.position, orientation: s.orientation }, surfaces: d.surfaces, boxes: d.boxes, exits: d.exits.filter((e) => e.walkOut).map((e) => e.position), exitsOpen: true, radius: d.radius };
    this.seat = pilotSeat(d) ?? null;
    this.seatExit = this.seat ? exitOf(d, this.seat) : d.exits[0] ?? null;
    this.exit = this.seat ? groundExitOf(d, this.seat) : d.exits[0] ?? null;
    this.style = STYLE_FOR_AIRCRAFT[s.id] ?? 'ga';
    return d;
  }

  private groundAt(x: number, z: number): { h: number; water: boolean; ny: number } | null {
    const g = this.ground;
    if (!g) return null;
    const out = this.sampleBuf;
    if (!g.sample(x, z, out, true)) return null;
    return { h: out.height, water: out.water, ny: out.normal[1] };
  }
  private readonly sampleBuf = { height: 0, normal: v3(0, 1, 0), water: false };
  private readonly groundBuf = v3();
  private readonly tmp3 = v3();

  /** Drive the door / canopy channels of the aircraft instance from the exit flow (seat exit + standing exit). */
  private applyChannels(inst: NonNullable<AircraftVisualSystem['player']>) {
    if (this.flow.phase !== 'seated' || this.flow.channel > 0) {
      const ch = this.flow.channel;
      for (const e of [this.seatExit, this.exit]) {
        if (!e) continue;
        if (e.channel === 'door') inst.doorOpen = Math.max(inst.doorOpen, ch); else inst.canopyOpen = Math.max(inst.canopyOpen, ch);
        if (this.flow.phase === 'closing' || this.flow.phase === 'seated') { if (e.channel === 'door') inst.doorOpen = ch; else inst.canopyOpen = ch; }
      }
    }
    if (this.bail) this.setDoorChannel(inst, this.bail.exit, Math.min(1, this.bail.t / DOOR_BAIL_TIME));
  }
  /** Open an exit door of the instance (A320: optional smooth channels; others: the common door channel). */
  private setDoorChannel(inst: NonNullable<AircraftVisualSystem['player']>, e: ExitPoint, k: number) {
    const key = A320_DOOR_CHANNEL[e.name];
    if (key) inst.ctx.smooth[key] = k;
    else if (e.channel === 'door') inst.doorOpen = Math.max(inst.doorOpen, k);
    else inst.canopyOpen = Math.max(inst.canopyOpen, k);
  }
  private closeAllDoors(inst: NonNullable<AircraftVisualSystem['player']>) {
    for (const key of Object.values(A320_DOOR_CHANNEL)) if (key in inst.ctx.smooth) inst.ctx.smooth[key] = 0;
  }

  /**
   * Body-frame feet point of a ground exit. Ground exits are raycast onto the terrain (never the highest platform
   * like a wing), floats / stairs keep their standing surface.
   */
  private groundStand(s: AircraftState, e: ExitPoint): ArrayLike<number> {
    if (e.stairs || e.float) return e.ground;
    toWorld(this.tmp3, s, e.ground);
    const g = this.groundAt(this.tmp3[0], this.tmp3[2]);
    if (!g || g.water || Math.abs(g.h - this.tmp3[1]) > 2.5) return e.ground;
    this.tmp3[1] = g.h;
    toLocal(this.groundBuf, s, this.tmp3);
    return this.groundBuf;
  }

  // ---------------------------------------------------------------- update
  update(frame: FrameState) {
    const engine = frame.engine;
    this.engine = engine;
    const dt = frame.dt;
    if (!this.visual) this.visual = (engine.services.get(AIRCRAFT_VISUAL_SERVICE) as AircraftVisualSystem | undefined) ?? null;
    const terrain = engine.terrain;
    if (terrain) {
      // pavement (runways / aprons) can sit a few cm above the terrain: walk on the higher of the two (optional service)
      const ap = engine.services.get('airports') as { surfaceHeightAt?(x: number, z: number): number | null } | undefined;
      if (ap && typeof ap.surfaceHeightAt === 'function') {
        const src = this.pavedSrc;
        src.terrain = terrain; src.airports = ap;
        this.surface.src = src;
      } else this.surface.src = terrain;
      this.ground = this.surface;
    } else this.ground = null;
    this.air.setWeather(frame.env, this.ground);
    const p = this.player();
    const s = p?.state ?? null;
    if (s) {
      this.ensureWalkData(s);
      // exits can be walked through only while the aircraft stands still on the ground / water
      if (this.platform) this.platform.exitsOpen = (s.onGround || s.onWater) && s.groundSpeed < 3 && !s.crashed;
    }
    const intent = this.input?.character ?? createIntent();
    const interact = this.interactQueued;
    this.interactQueued = false;
    const jumpEdge = intent.jump && !this.prevJump;
    this.prevJump = intent.jump;
    if (this.msgTimer > 0) { this.msgTimer -= dt; if (this.msgTimer <= 0) this.message = null; }

    // externally re-seated (UI reset / respawn put the pilot back in)
    if (p && s && s.occupied && this.mode !== 'aircraft' && !this.flow.pilotInControl) this.forceSeated(p);
    // abandoned aircraft destroyed
    if (s && !s.occupied && s.crashed && !this.lostFired) { this.lostFired = true; this.evLost.emit(); }
    if (s && !s.crashed) this.lostFired = false;

    if (dt > 0) {
      switch (this.mode) {
        case 'aircraft': this.updateAircraft(dt, p, s, interact); break;
        case 'onfoot': case 'swimming': this.updateOnFoot(dt, frame, p, s, intent, interact, jumpEdge); break;
        case 'freefall': this.updateFreefall(dt, frame, intent, interact); break;
        case 'canopy': this.updateCanopy(dt, frame, intent); break;
      }
      this.updateCanopyLife(dt);
    }

    // canopy / door channels on the aircraft instance
    const inst = this.visual?.player ?? null;
    if (inst) this.applyChannels(inst);
    // pilot figure inside the aircraft
    if (inst) inst.setPilotVisible(this.mode === 'aircraft' && this.flow.phase !== 'climbIn');

    this.updateVisual(frame, s);
    if (this.mode !== 'aircraft') terrain?.setFocus?.(this.position[0], this.position[1], this.position[2]);
    this.updatePrompt(s);
    // input routing
    this.input?.setContext?.(this.mode === 'aircraft' && this.flow.pilotInControl ? 'aircraft' : 'character');
  }

  // ---------------------------------------------------------------- aircraft (seated / exiting)
  private updateAircraft(dt: number, p: PlayerLike | null, s: AircraftState | null, interact: boolean) {
    if (!p || !s) return;
    const d = this.walkData!;
    if (interact && this.flow.phase === 'seated' && this.activity !== 'passenger' && p.placementPending) {
      // the aircraft is still being placed on the surface (frozen): ending the placement re-occupies the aircraft and would undo the exit
      this.flash('Flugzeug wird noch auf dem Boden platziert – bitte einen Moment warten');
    } else if (interact && this.flow.phase === 'seated' && this.activity !== 'passenger') {
      const airborne = !s.onGround && !s.onWater;
      const r = this.flow.requestExit({ airborne, groundSpeed: s.groundSpeed, ejectionSeat: d.ejection, crashed: s.crashed });
      if (!r.ok) { if (r.reason && r.reason !== 'busy') this.flash(r.reason); }
      else if (r.kind === 'ground') {
        // park: idle + parking brake before the controls freeze
        p.controls.throttle = 0; p.controls.parkingBrake = true; p.controls.autopilot = false;
        this.activity = 'opening';
      } else {
        this.activity = 'eject';
      }
    }
    const ev = this.flow.update(dt);
    if (this.flow.phase === 'closing' || this.flow.phase === 'seated') this.activity = this.activity === 'passenger' ? 'passenger' : 'seated';
    this.seatedPosition(s);
    if (ev === 'climbOutStart') {
      this.setOccupied(p, false);
      this.beginClimb('climbOut', s);
      this.setMode('onfoot');
    } else if (ev === 'launch' || ev === 'jump') {
      this.setOccupied(p, false);
      this.bailOut(s, ev === 'launch');
    }
  }

  /** Character pinned to the pilot seat (eye + pelvis follow the aircraft). */
  private seatedPosition(s: AircraftState) {
    const seat = this.seat;
    const sp = seat ? seat.seat : [0, 0, 0];
    toWorld(this.pelvis, s, sp);
    if (seat) toWorld(this.eye, s, seat.eye); else this.eye.set(this.pelvis);
    this.position[0] = this.pelvis[0]; this.position[1] = this.pelvis[1] - PELVIS * 0.5; this.position[2] = this.pelvis[2];
    this.velocity.set(s.velocity);
    this.heading = s.heading;
    this.bodyOrientation.set(s.orientation);
    this.windSpeed = s.tas; this.gLoad = s.gForce[1]; this.agl = s.agl;
  }

  private forceSeated(p: PlayerLike) {
    this.flow.reset('seated');
    this.chute.reset(); this.rigPacked = true; this.rigWorn = false; this.bail = null;
    this.canopyVis.visible = false;
    this.activity = 'seated';
    this.seat = this.walkData ? pilotSeat(this.walkData) : this.seat;
    this.setMode('aircraft');
    void p;
  }

  // ---------------------------------------------------------------- climbing
  private beginClimb(kind: 'climbOut' | 'climbIn' | 'climbUp', s: AircraftState) {
    this.activity = kind;
    this.actionT = 0;
    const e = this.exit, seat = this.seat;
    // climbing out ends on the ground beside the aircraft (or on the float deck / stair landing), never on a wing
    const stand = e ? (kind === 'climbUp' ? e.position : this.groundStand(s, e)) : [0, 0, 0];
    const exitPelvis: [number, number, number] = [stand[0], stand[1] + PELVIS, stand[2]];
    const outHeading = e ? qHeading(this.outwardQuat(s, e)) : s.heading;
    if (kind === 'climbOut') {
      this.climbFrom.set(seat ? seat.seat : exitPelvis);
      this.climbTo.set(exitPelvis);
      this.climbHeading0 = s.heading; this.climbHeading1 = outHeading;
    } else {
      toLocal(this.climbFrom, s, this.pelvisFromFeet(this.walker.position));
      this.climbTo.set(kind === 'climbIn' && seat ? seat.seat : exitPelvis);
      this.climbHeading0 = this.walker.heading;
      this.climbHeading1 = kind === 'climbIn' ? s.heading : wrapAngle(outHeading + Math.PI);
    }
  }
  private pelvisFromFeet(f: ArrayLike<number>): Vec3 { this.tmp2[0] = f[0]; this.tmp2[1] = f[1] + PELVIS; this.tmp2[2] = f[2]; return this.tmp2; }
  private outwardQuat(s: AircraftState, e: ExitPoint): Quat {
    qrotate(this.tmp, s.orientation, e.outward);
    return qYaw(this.q2, headingOf(this.tmp[0], this.tmp[2]));
  }
  /** Advance a climb; returns true when finished. */
  private stepClimb(dt: number, s: AircraftState, duration: number): boolean {
    this.actionT += dt;
    const k = clamp(this.actionT / duration, 0, 1);
    const e = k * k * (3 - 2 * k);
    const a = this.climbFrom, b = this.climbTo;
    const lift = 0.35 * Math.sin(Math.PI * k);
    this.tmp[0] = a[0] + (b[0] - a[0]) * e;
    this.tmp[1] = a[1] + (b[1] - a[1]) * e + lift;
    this.tmp[2] = a[2] + (b[2] - a[2]) * e;
    toWorld(this.pelvis, s, this.tmp);
    this.position[0] = this.pelvis[0]; this.position[1] = this.pelvis[1] - PELVIS; this.position[2] = this.pelvis[2];
    this.velocity.set(s.velocity);
    this.heading = wrapAngle(this.climbHeading0 + wrapAngle(this.climbHeading1 - this.climbHeading0) * e);
    qYaw(this.bodyOrientation, this.heading);
    this.anim.progress = k;
    return k >= 1;
  }

  // ---------------------------------------------------------------- bail-out
  private bailOut(s: AircraftState, ejection: boolean) {
    const e = this.exit, seat = this.seat;
    this.chute.reset(); this.rigPacked = true;
    const pos = this.tmp;
    let instab: number;
    const w = [0, 0, 0];
    if (ejection) {
      toWorld(pos, s, seat ? [seat.seat[0], seat.seat[1] + 0.3, seat.seat[2]] : [0, 1, 0]);
      qrotate(this.body.thrustDir, s.orientation, [0, 1, 0]);
      instab = 0.95;
      for (let i = 0; i < 3; i++) w[i] = (Math.random() * 2 - 1) * 3;
      this.body.start(pos, s.velocity, s.heading, s.orientation, w, instab);
      this.body.thrustAccel = 13 * 9.81;
      this.body.thrustTime = 0.25;
      // canopy jettisoned, rocket smoke
      const inst = this.visual?.player;
      if (inst) { try { inst.setPartVisible('canopy', false); } catch { /* no canopy part */ } }
      const ps = this.visual?.particles;
      if (ps) {
        const vel = [s.velocity[0] * 0.6, s.velocity[1] * 0.6, s.velocity[2] * 0.6];
        for (let i = 0; i < 40; i++) {
          ps.emit('whiteSmoke', [pos[0] + (Math.random() - 0.5), pos[1] + (Math.random() - 0.5) * 2, pos[2] + (Math.random() - 0.5)], [vel[0] + (Math.random() - 0.5) * 6, vel[1] - 4 * Math.random(), vel[2] + (Math.random() - 0.5) * 6], { size: 2.5 });
        }
        for (let i = 0; i < 12; i++) ps.emit('fire', pos, [vel[0], vel[1] - 8, vel[2]], { size: 0.6 });
      }
    } else {
      // door bail-out from the seat: through the open door, away from the aircraft
      const eo = this.seatExit ?? e;
      const outv: [number, number, number] = eo ? eo.outward : [-1, 0, 0];
      const farExit = !!(seat && eo && Math.hypot(eo.position[0] - seat.seat[0], eo.position[2] - seat.seat[2]) > 1.6);
      if (farExit && eo) toWorld(pos, s, [eo.position[0] + outv[0] * 0.5, eo.position[1] + PELVIS, eo.position[2] + outv[2] * 0.5]);
      else toWorld(pos, s, seat ? [seat.seat[0] + outv[0] * 0.9, seat.seat[1] + 0.15, seat.seat[2] + outv[2] * 0.9] : [-1.5, 0, 0]);
      const out = v3();
      qrotate(out, s.orientation, outv);
      const vel = [s.velocity[0] + out[0] * 2.5, s.velocity[1] + 0.8, s.velocity[2] + out[2] * 2.5];
      instab = 0.6;
      for (let i = 0; i < 3; i++) w[i] = (Math.random() * 2 - 1) * 1.2;
      this.body.start(pos, vel, s.heading, s.orientation, w, instab);
    }
    this.rigWorn = true;
    this.ejectT = 0;
    this.activity = 'eject';
    this.setMode('freefall');
  }

  /** Walking character jumps out of an open cabin door in flight (A320 / Cessna cabin). */
  private bailFromExit(s: AircraftState, e: ExitPoint) {
    this.chute.reset(); this.rigPacked = true; this.rigWorn = true;
    const pos = this.tmp, out = v3();
    qrotate(out, s.orientation, e.outward);
    toWorld(pos, s, [e.position[0] + e.outward[0] * 0.5, e.position[1] + PELVIS, e.position[2] + e.outward[2] * 0.5]);
    const vel = [s.velocity[0] + out[0] * 2.2, s.velocity[1] + 0.5, s.velocity[2] + out[2] * 2.2];
    const w = [(Math.random() * 2 - 1) * 1.2, (Math.random() * 2 - 1) * 1.2, (Math.random() * 2 - 1) * 1.2];
    this.walker.platform = null; this.walker.surface = null; this.walker.grounded = false;
    this.body.start(pos, vel, s.heading, s.orientation, w, 0.6);
    this.ejectT = 0;
    this.activity = 'eject';
    this.setMode('freefall');
  }

  // ---------------------------------------------------------------- on foot
  private updateOnFoot(dt: number, frame: FrameState, p: PlayerLike | null, s: AircraftState | null, intent: CharacterIntent, interact: boolean, jumpEdge: boolean) {
    const w = this.walker;
    const act = this.activity;
    // door jump in flight: the door opens, then the character leaves
    if (this.bail && s) {
      this.bail.t += dt;
      w.step(dt, { dirX: 0, dirZ: 0, run: false, jump: false }, this.ground, this.platforms(s));
      this.activity = 'opening';
      this.anim.progress = clamp(this.bail.t / DOOR_BAIL_TIME, 0, 1);
      this.syncFromWalker();
      if (this.bail.t >= DOOR_BAIL_TIME + 0.25) { const e = this.bail.exit; this.bail = null; this.bailFromExit(s, e); }
      return;
    }
    // timed activities that pin the character
    if (act === 'climbOut' || act === 'climbIn' || act === 'climbUp') {
      if (!s) { this.activity = 'idle'; return; }
      const done = this.stepClimb(dt, s, act === 'climbUp' ? CLIMB_UP_TIME : CLIMB_TIME);
      if (act === 'climbIn') {
        const ev = this.flow.update(dt);
        if (ev === 'seated') this.boarded(p!, s);
        return;
      }
      if (act === 'climbOut') {
        const ev = this.flow.update(dt);
        if (ev === 'outside' || (done && this.flow.phase === 'outside')) this.finishClimb(s);
        return;
      }
      if (done) this.finishClimb(s);
      return;
    }
    if (act === 'passenger') {
      if (s) this.seatedPosition(s);
      if (interact && s && p) {
        if (!s.onGround && !s.onWater) this.flash('Im Flug nicht möglich – erst landen');
        else if (s.groundSpeed > 2) this.flash('Zum Aussteigen Flugzeug anhalten');
        else { this.flow.reset('outside'); this.exit = this.walkData ? groundExitOf(this.walkData, this.seat ?? pilotSeat(this.walkData)!) : this.exit; this.beginClimb('climbOut', s); }
      }
      return;
    }
    if (act === 'landRoll' || act === 'getUp') {
      this.actionT += dt;
      const dur = act === 'landRoll' ? LAND_ROLL_TIME : GET_UP_TIME;
      this.anim.progress = clamp(this.actionT / dur, 0, 1);
      // keep sliding to a stop
      w.step(dt, { dirX: 0, dirZ: 0, run: false, jump: false }, this.ground, this.platforms(s));
      if (this.actionT >= dur) { this.actionT = 0; this.activity = act === 'landRoll' ? 'getUp' : 'idle'; }
      this.syncFromWalker();
      return;
    }

    // ---- interactions
    if (interact) this.interactOnFoot(p, s);
    if (this.mode !== 'onfoot' && this.mode !== 'swimming') return;
    if (this.activity === 'climbIn' || this.activity === 'climbUp' || this.activity === 'passenger') return;

    // ---- movement relative to the view
    const cam = this.engine?.services.get('camera') as CameraLike | undefined;
    const yaw = cam?.characterViewYaw ?? w.heading;
    const fx = Math.sin(yaw), fz = -Math.cos(yaw), rx = Math.cos(yaw), rz = Math.sin(yaw);
    const dirX = fx * intent.moveY + rx * intent.moveX, dirZ = fz * intent.moveY + rz * intent.moveX;
    w.step(dt, { dirX, dirZ, run: intent.run, jump: jumpEdge }, this.ground, this.platforms(s));
    // facing: first person = view, third person = movement direction
    if (this.firstPerson) w.heading = yaw;
    else if (Math.hypot(dirX, dirZ) > 0.1) {
      const h = headingOf(dirX, dirZ);
      w.heading = wrapAngle(w.heading + wrapAngle(h - w.heading) * approach(dt, 0.12));
    }
    // walked off a cliff: becomes a freefall
    if (!w.grounded && !w.swimming && w.velocity[1] < -22) {
      this.body.start(this.pelvisFromFeet(w.position), w.worldVelocity, w.heading, null, [1, 0, 0.5], 0.7);
      this.activity = 'freefall';
      this.setMode('freefall');
      return;
    }
    // activity selection
    if (w.swimming) { this.activity = 'swim'; this.setMode('swimming'); }
    else {
      this.setMode('onfoot');
      if (!w.grounded && w.airTime > 0.25) this.activity = 'airborne';
      else if (w.sinceLanding < 0.45 && this.impact > 0.05) { this.activity = 'landing'; this.anim.progress = w.sinceLanding / 0.45; }
      else if (w.sliding) this.activity = 'slide';
      else if (w.speed > 2.8) this.activity = 'run';
      else if (w.speed > 0.15) this.activity = 'walk';
      else this.activity = 'idle';
    }
    this.syncFromWalker();
    void frame;
  }

  private platforms(s: AircraftState | null): WalkPlatform[] {
    if (!s || !this.platform || s.crashed) return [];
    this._pl[0] = this.platform;
    return this._pl;
  }
  private readonly _pl: WalkPlatform[] = [];

  private syncFromWalker() {
    const w = this.walker;
    this.position.set(w.position);
    this.velocity.set(w.worldVelocity);
    this.heading = w.heading;
    qYaw(this.bodyOrientation, w.heading);
    this.pelvis[0] = w.position[0]; this.pelvis[1] = w.position[1] + PELVIS; this.pelvis[2] = w.position[2];
    const env = this.engine?.env;
    this.windSpeed = env ? Math.hypot(env.wind[0], env.wind[2]) : 0;
    this.gLoad = 1;
    const g = this.ground && this.ground.sample(w.position[0], w.position[2], this.sampleBuf, false) ? this.sampleBuf.height : w.position[1];
    this.agl = Math.max(0, w.position[1] - g);
  }

  private interactOnFoot(p: PlayerLike | null, s: AircraftState | null) {
    if (!p || !s || !this.walkData) return;
    const a = this.availableAction(s);
    if (!a) return;
    if (a === 'enter' || a === 'sit') {
      const d = this.walkData;
      if (a === 'sit') this.seat = this.nearestSeat(s);
      else { const ex = this.exit; this.seat = d.seats.find((x) => x.exit === ex?.name) ?? d.seats.find((x) => !!ex && ex.seats.includes(x.name)) ?? pilotSeat(d); }
      if (this.seat) { this.seatExit = exitOf(d, this.seat); this.exit = a === 'enter' && this.exit ? this.exit : groundExitOf(d, this.seat); }
      if (this.flow.phase !== 'outside') this.flow.reset('outside');
      this.flow.requestEnter();
      this.beginClimb('climbIn', s);
    } else if (a === 'climb') {
      this.beginClimb('climbUp', s);
    } else if (a === 'bail' && this.bailExit) {
      this.bail = { exit: this.bailExit, t: 0 };
      this.activity = 'opening';
    }
  }
  private bailExit: ExitPoint | null = null;

  /** Which interaction is available at the current position. */
  private availableAction(s: AircraftState): 'enter' | 'climb' | 'sit' | 'bail' | null {
    const d = this.walkData;
    if (!d || s.crashed) return null;
    const feet = this.feetNow(s);
    const airborne = !s.onGround && !s.onWater;
    const inCabin = !!this.walker.platform && this.inCabin;
    if (airborne) {
      // in flight: sit down, or jump out of a cabin door
      if (this.bail || s.occupied) return null;
      if (inCabin) {
        const seat = this.nearestSeat(s);
        if (seat) return 'sit';
        let best: ExitPoint | null = null, bd = 1.5;
        for (const e of d.exits) {
          if (e.channel !== 'door') continue;
          toWorld(this.tmp, s, e.position);
          const dh = Math.hypot(this.tmp[0] - feet[0], this.tmp[2] - feet[2]);
          if (dh < bd && Math.abs(this.tmp[1] - feet[1]) < 1.2) { bd = dh; best = e; }
        }
        if (best) { this.bailExit = best; return 'bail'; }
      }
      return null;
    }
    if (s.occupied || s.groundSpeed > 2) return null;
    // seats in a cabin (standing on the aircraft)
    if (inCabin) {
      const seat = this.nearestSeat(s);
      if (seat) return 'sit';
    }
    let best: ExitPoint | null = null, bd = Infinity, bestKind: 'enter' | 'climb' = 'enter';
    for (const e of d.exits) {
      // 1) the ground / deck / landing point of the exit
      toWorld(this.tmp, s, e.ground);
      let dh = Math.hypot(this.tmp[0] - feet[0], this.tmp[2] - feet[2]);
      let dv = this.tmp[1] - feet[1];
      if (dh < 1.5 && Math.abs(dv) < 0.9 && dh < bd) { bd = dh; best = e; bestKind = 'enter'; }
      // 2) standing on the exit itself (stair landing, wing root...)
      if (e.position !== e.ground) {
        toWorld(this.tmp, s, e.position);
        dh = Math.hypot(this.tmp[0] - feet[0], this.tmp[2] - feet[2]); dv = this.tmp[1] - feet[1];
        if (dh < 1.5 && Math.abs(dv) < 0.7 && dh < bd) { bd = dh; best = e; bestKind = 'enter'; }
        // 3) low wings only: step from the ground onto the wing root
        if (d.wingClimb && !e.levelStand && !e.stairs && this.walker.grounded && dh < 1.9 && dv >= 0.6 && dv < 2.5 && dh < bd) { bd = dh; best = e; bestKind = 'climb'; }
      }
    }
    if (best) { this.exit = best; return bestKind; }
    return null;
  }
  private readonly feetBuf = new Float64Array(3);
  /** Feet in world space, already carried along with the aircraft this frame (the walker itself follows one step later). */
  private feetNow(s: AircraftState): Float64Array {
    const w = this.walker;
    if (w.platform && w.grounded) toWorld(this.feetBuf, s, w.local);
    else { this.feetBuf[0] = w.position[0]; this.feetBuf[1] = w.position[1]; this.feetBuf[2] = w.position[2]; }
    return this.feetBuf;
  }
  private nearestSeat(s: AircraftState): SeatPoint | null {
    const d = this.walkData;
    if (!d) return null;
    toLocal(this.tmp, s, this.feetNow(s));
    let best: SeatPoint | null = null, bd = 0.8;
    for (const seat of d.seats) {
      const dd = Math.hypot(seat.seat[0] - this.tmp[0], seat.seat[2] - this.tmp[2]);
      if (dd < bd) { bd = dd; best = seat; }
    }
    return best;
  }

  private finishClimb(s: AircraftState) {
    toWorld(this.tmp, s, this.climbTo);
    this.tmp[1] -= PELVIS;
    this.walker.place(this.tmp, this.climbHeading1);
    this.walker.velocity.fill(0);
    this.activity = 'idle';
    this.setMode('onfoot');
    this.syncFromWalker();
  }

  private boarded(p: PlayerLike, s: AircraftState) {
    const pilot = !!this.seat?.pilot;
    this.chute.reset(); this.rigPacked = true; this.canopyVis.visible = false; this.rigWorn = false;
    if (pilot) {
      this.setOccupied(p, true);
      this.activity = 'seated';
      this.setMode('aircraft');
    } else {
      // passenger seat: look around, no control (canopy stays open)
      this.flow.reset('outside');
      this.activity = 'passenger';
      this.seatedPosition(s);
    }
  }

  // ---------------------------------------------------------------- freefall
  private updateFreefall(dt: number, frame: FrameState, intent: CharacterIntent, interact: boolean) {
    const b = this.body, c = this.ffCtl;
    c.pitch = -intent.moveY;
    c.turn = clamp(intent.moveX, -1, 1);
    c.slide = intent.turn;
    c.headDown = intent.run;
    b.step(dt, c, this.air);
    this.ejectT += dt;
    if (this.activity === 'eject' && this.ejectT > 0.6) this.activity = 'freefall';
    const gnd = this.groundAt(b.position[0], b.position[2]);
    const agl = gnd ? b.position[1] - gnd.h : 3000;
    this.agl = Math.max(0, agl - PELVIS);
    // deployment
    if (interact && this.rigPacked && !this.chute.deployed) this.chute.deploy(false);
    if (this.rigPacked && aadShouldFire(this.chute.phase, this.agl, -b.velocity[1])) this.chute.deploy(true);
    if (this.chute.deployed) {
      this.rigPacked = false;
      const open = this.chute.stepDeployment(dt, b);
      this.activity = this.chute.phase === 'pilot' ? 'pilotChute' : 'inflating';
      if (open) { this.activity = 'canopy'; this.setMode('canopy'); }
    }
    this.pelvis.set(b.position);
    this.position[0] = b.position[0]; this.position[1] = b.position[1] - PELVIS; this.position[2] = b.position[2];
    this.velocity.set(b.velocity);
    this.heading = b.heading;
    this.windSpeed = b.airspeed;
    this.gLoad = b.gLoad;
    this.canopyFlutter = this.chute.phase === 'inflating' ? 1 - this.chute.inflation * 0.5 : this.chute.phase === 'pilot' ? 0.4 : 0;
    // body orientation: freefall attitude, rotating upright while the canopy inflates
    if (this.chute.phase === 'inflating') {
      qYaw(this.q1, b.heading);
      qslerp(this.bodyOrientation, b.orientation, this.q1, this.chute.inflation);
    } else this.bodyOrientation.set(b.orientation);
    this.anim.track = b.pose.track; this.anim.headDown = b.pose.headDown; this.anim.backslide = b.pose.backslide;
    this.anim.stability = b.stability; this.anim.turn = c.turn; this.anim.inflation = this.chute.inflation;
    // ground impact without (or before) a canopy
    if (gnd && b.position[1] - PELVIS * 0.35 <= gnd.h) this.touchdown(gnd, -b.velocity[1], Math.hypot(b.velocity[0], b.velocity[2]), true);
    void frame;
  }

  // ---------------------------------------------------------------- canopy flight
  private updateCanopy(dt: number, frame: FrameState, intent: CharacterIntent) {
    const ch = this.chute;
    const back = Math.max(0, -intent.moveY);
    const flare = intent.jump ? 1 : 0;
    const left = Math.max(clamp(-intent.moveX, 0, 1), back * 0.5, flare);
    const right = Math.max(clamp(intent.moveX, 0, 1), back * 0.5, flare);
    const gnd = this.groundAt(ch.position[0], ch.position[2]);
    const agl = gnd ? ch.position[1] - PELVIS - gnd.h : 3000;
    const env = frame.env;
    const wind = Math.hypot(env.wind[0], env.wind[2]);
    const turb = env.turbulence * 0.5 + (agl < 120 ? (1 - agl / 120) * (0.1 + wind / 25) * (0.3 + env.gustiness) : 0);
    ch.step(dt, { left, right }, this.air, turb);
    this.agl = Math.max(0, agl);
    this.pelvis.set(ch.position);
    this.position[0] = ch.position[0]; this.position[1] = ch.position[1] - PELVIS; this.position[2] = ch.position[2];
    this.velocity.set(ch.velocity);
    this.heading = ch.heading;
    this.windSpeed = ch.V;
    this.gLoad = ch.gLoad;
    this.canopyFlutter = clamp(0.15 + Math.abs(ch.brakeL - ch.brakeR) * 0.4 + turb * 0.5, 0, 1);
    // system orientation: heading, bank (jumper swings out), canopy pitch
    qYaw(this.q1, ch.heading);
    qfromAxisAngle(this.q2, [0, 0, 1], -ch.bank);
    qmul(this.q1, this.q1, this.q2);
    qfromAxisAngle(this.q2, [1, 0, 0], ch.pitch * 0.5);
    qmul(this.bodyOrientation, this.q1, this.q2);
    qnormalize(this.bodyOrientation, this.bodyOrientation);
    this.anim.brakeL = ch.brakeL; this.anim.brakeR = ch.brakeR; this.anim.inflation = 1;
    this.activity = 'canopy';
    if (gnd && agl <= 0) this.touchdown(gnd, -ch.velocity[1], Math.hypot(ch.velocity[0], ch.velocity[2]), false);
  }

  /** Feet reached the ground / water (from freefall or canopy). */
  private touchdown(gnd: { h: number; water: boolean; ny: number }, sink: number, horiz: number, noCanopy: boolean) {
    const veg = this.engine?.services.get('vegetation') as VegetationLike | undefined;
    const tree = !gnd.water && !!veg?.isForest?.(this.position[0], this.position[2]);
    const steep = gnd.ny < Math.cos((30 * Math.PI) / 180);
    const kind: LandingKind = gnd.water ? 'standup' : classifyLanding(sink, horiz, noCanopy || tree || steep);
    this.landKind = kind;
    this.chute.touchdown();
    this.canopyAge = 0;
    this.canopyOnWater = gnd.water;
    this.canopyGroundSet = false;
    // freeze the canopy visual where it lands
    const feet = this.tmp;
    feet[0] = this.position[0]; feet[1] = gnd.h; feet[2] = this.position[2];
    const keepVel = kind === 'slide' ? 0.6 : kind === 'standup' ? 0.15 : 0.35;
    const vel = [this.velocity[0] * keepVel, 0, this.velocity[2] * keepVel];
    this.walker.place(feet, this.heading, vel);
    this.walker.grounded = true;
    this.evLand.emit(kind, sink);
    if (gnd.water) {
      this.walker.place([feet[0], gnd.h - 1.0, feet[2]], this.heading, [0, -1, 0]);
      this.walker.grounded = false;
      this.activity = 'swim';
      this.setMode('swimming');
    } else if (kind === 'tumble') {
      this.activity = 'landRoll'; this.actionT = 0;
      this.setMode('onfoot');
    } else {
      this.impact = kind === 'slide' ? 0.8 : 0.35;
      this.walker.sinceLanding = 0;
      this.activity = 'landing';
      this.setMode('onfoot');
    }
    this.syncFromWalker();
  }

  /** Canopy collapse / discard after landing. */
  private updateCanopyLife(dt: number) {
    const ch = this.chute;
    if (ch.phase === 'collapsed') {
      const t = ch.stepCollapsed(dt);
      this.canopyAge = t;
      if (this.canopyOnWater) this.canopyVis.sink = Math.max(0, (t - 2) * 0.25);
      const life = this.canopyOnWater ? 9 : 6.5;
      if (t > life) { ch.phase = 'packed'; ch.inflation = 0; ch.collapse = 0; this.canopyVis.visible = false; }
    }
  }

  // ---------------------------------------------------------------- visuals
  private updateVisual(frame: FrameState, s: AircraftState | null) {
    const dt = frame.dt;
    const a = this.anim;
    a.activity = this.activity;
    a.time += dt;
    a.stride = this.walker.stride;
    a.speed = this.mode === 'onfoot' || this.mode === 'swimming' ? this.walker.speed : 0;
    a.impact = this.impact;
    if (this.activity === 'landRoll' || this.activity === 'getUp') a.progress = clamp(this.actionT / (this.activity === 'landRoll' ? LAND_ROLL_TIME : GET_UP_TIME), 0, 1);
    targetPose(a, this.target);
    const roll = this.activity === 'landRoll' || this.activity === 'getUp';
    const tau = this.activity === 'walk' || this.activity === 'run' || this.activity === 'swim' ? 0.06 : this.activity === 'freefall' || this.activity === 'eject' ? 0.15 : 0.12;
    easePose(this.pose, this.target, dt > 0 ? dt : 0, tau, roll);
    const mats = poseMatrices(this.pose, this.mats);

    const visible = this.mode !== 'aircraft' || this.flow.phase === 'climbIn';
    if (this.mode === 'aircraft' && s && this.flow.phase !== 'climbIn') this.seatedPosition(s);
    const cv0 = this.charVis;
    for (let i = 0; i < mats.length; i++) cv0.bones[i] = mats[i];
    cv0.position.set(this.pelvis);
    cv0.orientation.set(this.bodyOrientation);
    cv0.style = this.style;
    cv0.rig = this.rigWorn;
    cv0.hideHead = this.firstPerson;
    cv0.visible = visible && !this.passenger;
    // eye from the head joint
    if (visible && !this.passenger) {
      transformPoint(mats, JOINT_INDEX.head, EYE_REST[0], EYE_REST[1], EYE_REST[2], this.tmp2);
      qrotate(this.eye, this.bodyOrientation, this.tmp2);
      this.eye[0] += this.pelvis[0]; this.eye[1] += this.pelvis[1]; this.eye[2] += this.pelvis[2];
    }

    // ---- parachute visual
    const cv = this.canopyVis, ch = this.chute;
    if (ch.phase === 'pilot' || ch.phase === 'inflating' || ch.phase === 'open') {
      cv.visible = true;
      qrotate(this.tmp, this.bodyOrientation, [0, SHOULDER, 0.02]);
      cv.position[0] = this.pelvis[0] + this.tmp[0]; cv.position[1] = this.pelvis[1] + this.tmp[1]; cv.position[2] = this.pelvis[2] + this.tmp[2];
      if (ch.phase === 'open') cv.orientation.set(this.bodyOrientation);
      else this.trailingFrame(cv.orientation);
      cv.inflation = ch.phase === 'open' ? 1 : ch.inflation;
      cv.stretch = ch.phase === 'pilot' ? clamp(ch.t / 1.0, 0, 1) * 0.7 : ch.phase === 'inflating' ? clamp(0.7 + ch.t / 0.6, 0, 1) : 1;
      cv.collapse = 0; cv.sink = 0;
      cv.brakeL = ch.brakeL; cv.brakeR = ch.brakeR;
      cv.groundOffset = -50;
    } else if (ch.phase === 'collapsed' && cv.visible) {
      if (!this.canopyGroundSet) {
        this.canopyGroundSet = true;
        // landed: keep the canopy frame upright where it touched down
        qYaw(cv.orientation, this.heading);
        const gnd = this.groundAt(cv.position[0], cv.position[2]);
        cv.groundOffset = gnd ? gnd.h - cv.position[1] : -1.4;
      }
      cv.collapse = ch.collapse;
      cv.inflation = Math.max(cv.inflation - dt * 0.8, 0.35);
      cv.brakeL = cv.brakeR = 0;
    }
    this.canopyFrame.position.set(cv.position);
    this.canopyFrame.orientation.set(cv.orientation);
  }

  /** Canopy frame while deploying: up = against the relative wind, forward = heading. */
  private trailingFrame(out: Quat) {
    const b = this.body;
    const v = b.velocity, wnd = b.air.wind;
    let ux = -(v[0] - wnd[0]), uy = -(v[1] - wnd[1]), uz = -(v[2] - wnd[2]);
    const l = Math.hypot(ux, uy, uz);
    if (l < 1) { ux = 0; uy = 1; uz = 0; } else { ux /= l; uy /= l; uz /= l; }
    const fx = Math.sin(b.heading), fz = -Math.cos(b.heading);
    const d = fx * ux + fz * uz;
    let zx = -(fx - d * ux), zy = d * uy, zz = -(fz - d * uz);
    const zl = Math.hypot(zx, zy, zz);
    if (zl < 1e-3) { zx = 0; zy = 0; zz = 1; } else { zx /= zl; zy /= zl; zz /= zl; }
    const xx = uy * zz - uz * zy, xy = uz * zx - ux * zz, xz = ux * zy - uy * zx;
    qFromBasis(out, [xx, xy, xz], [ux, uy, uz], [zx, zy, zz]);
  }

  // ---------------------------------------------------------------- prompts
  private updatePrompt(s: AircraftState | null) {
    let text: string | null = this.message;
    if (!text) {
      if (this.mode === 'freefall' && this.rigPacked && !this.chute.deployed) text = 'Enter: Fallschirm öffnen';
      else if (this.activity === 'passenger') text = 'Enter: Aussteigen';
      else if ((this.mode === 'onfoot') && s && ['idle', 'walk', 'run'].includes(this.activity)) {
        const a = this.availableAction(s);
        const name = (AIRCRAFT_INFO[s.id] as AircraftInfo | undefined)?.name ?? s.id;
        if (a === 'enter') text = `Enter: Einsteigen (${name})`;
        else if (a === 'climb') text = 'Enter: Auf die Tragfläche steigen';
        else if (a === 'sit') text = 'Enter: Hinsetzen';
        else if (a === 'bail') text = 'Enter: Abspringen';
        else if (this.blockedExitNearby(s)) text = 'Ausgang gesperrt – Tür vorne links mit Treppe benutzen';
      }
    }
    if (text !== this.prompt) { this.prompt = text; this.evPrompt.emit(text); }
  }

  /** Standing in a cabin on the ground next to an exit that cannot be walked through (no stairs). */
  private blockedExitNearby(s: AircraftState): boolean {
    const d = this.walkData;
    if (!d || !this.inCabin || !(s.onGround || s.onWater)) return false;
    toLocal(this.tmp, s, this.feetNow(s));
    for (const e of d.exits) if (!e.walkOut && Math.hypot(e.position[0] - this.tmp[0], e.position[2] - this.tmp[2]) < 1.3) return true;
    return false;
  }

  // ---------------------------------------------------------------- multiple aircraft hook
  /**
   * Respawn the player aircraft parked next to the character (e.g. after it crashed). Uses PlayerService.reset
   * (single player aircraft for now). The aircraft is left unoccupied with the canopy/door open.
   */
  spawnAircraftNearby(aircraft?: string): boolean {
    const p = this.player();
    if (!p || this.mode === 'aircraft' || this.mode === 'freefall' || this.mode === 'canopy') return false;
    const id = (aircraft ?? p.state.id) as AircraftState['id'];
    const info = AIRCRAFT_INFO[id] as AircraftInfo | undefined;
    if (!info) return false;
    const h = this.heading;
    const off = Math.max(info.span, info.length) * 0.5 + 6;
    const x = this.position[0] + Math.cos(h) * off, z = this.position[2] + Math.sin(h) * off;
    const gnd = this.groundAt(x, z);
    p.reset({ position: [x, gnd ? gnd.h : this.position[1], z], heading: h, speed: 0, onGround: true, aircraft: id });
    p.controls.throttle = 0; p.controls.parkingBrake = true;
    this.setOccupied(p, false);
    const inst = this.visual?.player;
    if (inst) { inst.repair(); inst.canopyOpen = 1; inst.doorOpen = 1; this.closeAllDoors(inst); }
    this.rigWorn = false;
    this.walkDataKey = '';
    this.ensureWalkData(p.state);
    this.flow.reset('outside');
    this.lostFired = false;
    return true;
  }

  // ---------------------------------------------------------------- rendering (parachute)
  renderShadow(frame: FrameState, cascade: ShadowCascade) {
    this.canopyR?.renderShadow(frame, cascade, this.canopyVis);
    this.charR?.renderShadow(frame, cascade, this.charVis);
  }
  renderGBuffer(frame: FrameState) {
    this.canopyR?.renderGBuffer(frame, this.canopyVis);
    this.charR?.renderGBuffer(frame, this.charVis);
  }

  dispose() {
    this.canopyR?.dispose();
    this.charR?.dispose();
    if (this.engine?.services.get(CHARACTER_SERVICE) === this) this.engine.services.delete(CHARACTER_SERVICE);
  }
}
