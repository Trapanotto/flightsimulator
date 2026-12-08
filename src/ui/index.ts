// UI system: HUD, start screen/menu, moving map, loading/crash overlays, toasts, photo mode.
// Register LAST: engine.add(new UiSystem()). Publishes engine.services 'ui'.
import type { Engine } from '../engine/engine';
import type { FrameState, System } from '../engine/types';
import { AIRCRAFT_IDS } from '../sim/aircraft';
import { PLAYER_SERVICE, type AircraftId, type PlayerService } from '../sim/types';
import { clear, h, slider, toggle, type Control } from './dom';
import { Hud, type AircraftHudFrame } from './hud';
import { computeWarnings, pathClearance } from './hudLogic';
import { MapSystem } from './map';
import { Menu, type MenuHost } from './menu';
import { TOUCH_HINTS, TouchControls, isTouchDevice, readSafeInsets, watchTouchDevice, type TouchInput } from './touch';
import type { Insets, Rect } from './hudLayout';
import { effectiveClasses, resolveUiScale } from './uiScale';
import { captureFileName, ROLL_LIMIT_DEG, rollRadians } from './photoLogic';
import { escStep } from './escChain';
import { keyNodes, promptMarkup } from './keys';
import { flightTimeText, runwayAt, type FlightSnapshot } from './menuState';
import { PLANE_NAME } from './planeNames';
import { PlacementProgress, placementPlaceLabel } from './placementProgress';
import type { Bindings } from '../input/bindings';
import { SETTINGS_KEY, parseSettings, serializeSettings, type MapMode, type Settings, type StartChoice } from './settings';
import { APPROACH_SPEED, CRUISE_SPEED, airportDisplayName, getAirports, nearestAirport, nearestRunwayEndDistance, resolveStart, type SpawnResult } from './spawn';
import { builtCss, injectStyles } from './styles';
import { formatClock, formatDate, formatKm, speedUnit, speedValue } from './units';
import { computeEnvPatch } from './weather';
import { STATS_SETTLE_MS, crashCauseShort, crashEdge, distanceStep } from './flightStats';

export { SETTINGS_KEY } from './settings';

/** Public service (engine.services.get('ui')). */
export interface UiService {
  toast(text: string, ms?: number): void;
  readonly settings: Settings;
  openMenu(): void;
  closeMenu(): void;
  setHud(on: boolean): void;
  setPhotoMode(on: boolean): void;
  readonly photoMode: boolean;
}

interface CharacterLike {
  mode: string; position: ArrayLike<number>; velocity: ArrayLike<number>;
  onModeChange?(cb: (m: string) => void): unknown; onPrompt?(cb: (t: string | null) => void): unknown;
  aadHeight?: number; aad?: number; canopyOpen?: boolean;
  /** Descent rate (m/s, positive down); used for the parachute readout. */
  sinkRate?: number;
}
interface DestructionLike { active?: boolean; settled?: boolean; onCrash?(cb: (...a: any[]) => void): unknown; reset?(): void; clear?(): void }
interface InputLike extends Partial<TouchInput> {
  on(action: string, cb: () => void): () => void;
  describeBindings?(): { action: string; keys: string[] }[];
  getBindings?(): Bindings;
  setBindings?(b: Bindings): void;
  resetBindings?(): void;
}

const TIME_STEPS = [1, 5, 10, 30, 60, 120, 300, 600, 1800];
const ONBOARD_KEY = 'fsim.onboarded.v1';
/** Contextual flight hints: shown for the first 20 s of a flight, one every 6 s. */
const FLIGHT_HINTS = [
  'Tipp: {W}{A}{S}{D} oder Pfeiltasten steuern das Flugzeug',
  'Tipp: {Bild ↑} und {Bild ↓} regeln den Schub, {F1} ist Leerlauf',
  'Tipp: {C} wechselt die Kamera, {M} öffnet die Karte, {Esc} das Menü',
];
/** Photo-mode controls (see buildPhotoBar). */
interface PhotoControls { tod: Control<number>; date: Control<number>; cloud: Control<number>; ev: Control<number>; fov: Control<number>; roll: Control<number>; hud: Control<boolean>; hold: Control<boolean> }
/** Short display names (see planeNames.ts). */
const NAMES = PLANE_NAME;

export class UiSystem implements System {
  readonly name = 'ui';
  settings: Settings = parseSettings(null);
  private engine!: Engine;
  private root!: HTMLElement;
  private hud!: Hud;
  private menu!: Menu;
  private map!: MapSystem;
  private fpsEl!: HTMLElement; private pauseEl!: HTMLElement; private toastsEl!: HTMLElement; private promptEl!: HTMLElement;
  private loadEl!: HTMLElement; private loadBar!: HTMLElement; private loadText!: HTMLElement;
  private crashEl!: HTMLElement; private crashStats!: HTMLElement; private crashCause!: HTMLElement;
  private photoBar!: HTMLElement;
  private photoCtl: PhotoControls | null = null;
  /** Camera/environment values to restore when photo mode ends (photo-only adjustments are not persisted). */
  private photoRestore: { fov: number; exposure: number } | null = null;
  private input: InputLike | null = null;
  private character: CharacterLike | null = null;
  private destruction: DestructionLike | null = null;
  private unsubs: Array<() => void> = [];
  private started = false;
  private userPaused = false;
  /** Large map open: the simulation pauses and the HUD is hidden (CSS via .maplarge). */
  private mapLarge = false;
  private photo = false;
  private lastHudPress = 0;
  private hudBefore = true;
  /** Last PlayerService.resetCount seen; a change (any reset, also from outside the UI) starts a new flight. */
  private lastResetCount = -1;
  /** performance.now() until which a water start keeps the floatplane gear retracted (the sim is not asked to do it). */
  private stowGearUntil = 0;
  /** Placement scrim state: highest progress seen in this placement, time of the last progress gain, toast quiet period. */
  private placement = new PlacementProgress(); private wasPending = false; private quietUntil = 0;
  /** Placement overlay closed at 100 % (wall-clock timer); stays closed until the next placement starts. */
  private placeHidden = false; private placeHideTimer = 0;
  private schedulePlaceHide() {
    if (this.placeHideTimer) return;
    this.placeHideTimer = window.setTimeout(() => {
      this.placeHideTimer = 0; this.placeHidden = true; this.placeEl.style.display = 'none';
    }, 400);
  }
  private placeEl!: HTMLElement; private placeTitle!: HTMLElement; private placeInfo!: HTMLElement; private placeBar!: HTMLElement; private placeRetry!: HTMLElement;
  private menuBtn!: HTMLButtonElement;
  private touch: TouchControls | null = null;
  /** Touch is a HUD mode of its own (.fsui.touch); follows matchMedia('(pointer: coarse)'), also while running. */
  private touchMode = false;
  private safe: Insets = { l: 0, t: 0, r: 0, b: 0 };
  /** Status stack below heading tape and warnings: mouse-yoke chip, loading chip, cockpit toasts. */
  private stackEl!: HTMLElement;
  /** Surface factor (--ui), CSS variables already set, and the overlay arrangement last applied (see placeOverlays). */
  private uiK = 1; private cssVars = new Map<string, string>(); private overlayKey = ''; private cockpitView = false;
  /** Source credit (#attribution, index.html): bottom centre in menus, bottom-right corner in flight. */
  private attribution: HTMLElement | null = null;
  private stackTop = -1; private bottomClear = -1;
  private yokeChip!: HTMLElement;
  private xhairEl!: HTMLElement;
  private thirdsEl!: HTMLElement;
  /** Photo mode holds the simulation by default (switch in the photo panel). */
  private photoHoldSim = true;
  private loadWatch = 0; // performance.now() deadline, 0 = off
  private lastSpawn: SpawnResult | null = null;
  private lastAircraft: AircraftId = 'pc21';
  private lastHudDraw = 0; private lastSlow = 0; private lastAirport = 0;
  private nearest: { icao: string; distance: number; bearing: number } | null = null;
  private hudCleared = false;
  private prevCtl = { gear: true, ap: false, park: false, engine: true, flaps: 0 };
  private flightTime = 0; private flightDist = 0; private lastPos: [number, number] | null = null;
  private crashAt = 0; private crashShown = false; private crashSeen = false; private impactSpeed = 0;
  /** Last frame's state.crashed: crash overlay only starts on a false -> true edge, closes on true -> false. */
  private prevCrashed = false;
  /** performance.now() until which flight statistics are not accumulated (sim has not applied a new position yet). */
  private statsSettleUntil = 0;
  private lastActivity = 0;
  private graphicsTimer = 0;
  private promptText: string | null = null;
  private charMode = 'aircraft';
  private clearance: number | null = null; private clearanceAt = 0;
  private nearRunway = false;
  private lastWarnText = '';
  private hintStart = 0;
  /** Markup currently shown in the prompt (key hints are rendered as <kbd>; re-rendered only on change). */
  private promptShown = '';
  /** Index of the flight hint on screen (-1 = none): the prompt then belongs to the hints, not to the character. */
  private hintShown = -1;
  /** Start choice the running flight began with ("Neustart am Startpunkt" returns there, whatever the menu selection is now). */
  private flightChoice: StartChoice | null = null;
  private wasStalled = false;
  private wasPlacing = false;
  /** First-steps card: stored once (own key next to the settings) so it stays folded from then on. */
  private setOnboarded() { try { localStorage.setItem(ONBOARD_KEY, '1'); } catch { /* private mode */ } }
  private warnRegion!: HTMLElement;

  // ------------------------------------------------------------------ lifecycle
  init(engine: Engine) {
    this.engine = engine;
    injectStyles();
    try { this.settings = parseSettings(typeof localStorage !== 'undefined' ? localStorage.getItem(SETTINGS_KEY) : null); } catch { /* ignore */ }
    const s = this.settings;
    this.lastAircraft = s.aircraft;
    this.root = h('div', { class: 'fsui' });
    engine.uiRoot.appendChild(this.root);
    this.hud = new Hud(this.root);
    this.fpsEl = h('div', { class: 'fps' });
    this.pauseEl = h('div', { class: 'pausechip' }, 'PAUSE');
    this.toastsEl = h('div', { class: 'toasts', 'aria-live': 'polite' });
    this.promptEl = h('div', { class: 'prompt' });
    this.loadBar = h('b'); this.loadText = h('span', null, 'Gelände wird geladen …');
    this.loadEl = h('div', { class: 'loading', role: 'status' }, this.loadText, h('i', null, this.loadBar));
    this.crashStats = h('div', { class: 'stats' });
    this.crashCause = h('p', { class: 'cause' });
    this.crashEl = h('div', { class: 'crash' }, h('div', { class: 'bar t' }), h('div', { class: 'bar b' }),
      h('div', { class: 'panel', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'crash-title', 'aria-describedby': 'crash-cause' },
        h('h2', { id: 'crash-title' }, 'Absturz'), this.crashCause, this.crashStats,
        h('div', { class: 'btns' },
          h('button', { class: 'btn primary', type: 'button', on: { click: () => this.restart('start') } }, 'Neustart am Startpunkt'),
          h('button', { class: 'btn', type: 'button', on: { click: () => this.restart('air') } }, 'Neustart in der Luft'),
          h('button', { class: 'btn', type: 'button', on: { click: () => { this.hideCrash(); this.menu.open(); this.syncPause(); } } }, 'Menü'))));
    this.photoBar = this.buildPhotoBar();
    this.placeTitle = h('h2', null, 'Gelände wird geladen …');
    this.placeInfo = h('p', null);
    this.placeBar = h('b');
    const barWrap = h('i', null, this.placeBar);
    this.placeRetry = h('div', { class: 'btns' },
      h('button', { class: 'btn primary', type: 'button', on: { click: () => this.restart('start') } }, 'Erneut versuchen'),
      h('button', { class: 'btn', type: 'button', on: { click: () => this.restart('air') } }, 'In der Luft starten'),
      h('button', { class: 'btn', type: 'button', on: { click: () => this.openMenu() } }, 'Menü'));
    this.placeEl = h('div', { class: 'placing', role: 'alert', 'aria-live': 'assertive', tabindex: '-1' },
      h('div', { class: 'pbox' }, this.placeTitle, this.placeInfo, barWrap, this.placeRetry));
    this.menuBtn = h('button', { class: 'menubtn', type: 'button', 'aria-label': 'Menü öffnen', title: 'Menü (Esc)', on: { click: () => { this.menu.open(); this.syncPause(); } } }, '☰');
    this.warnRegion = h('div', { class: 'sr-only', role: 'alert', 'aria-live': 'assertive' });
    this.yokeChip = h('div', { class: 'yokechip', role: 'status' }, 'MAUS-STEUERUNG · J beendet', h('i', { 'aria-hidden': 'true' }));
    this.thirdsEl = h('div', { class: 'thirds', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('i'));
    this.xhairEl = h('div', { class: 'xhair', 'aria-hidden': 'true' });
    this.stackEl = h('div', { class: 'hudstack' }, this.yokeChip, this.loadEl);
    this.attribution = document.getElementById('attribution');
    this.root.append(this.fpsEl, this.pauseEl, this.toastsEl, this.promptEl, this.stackEl, this.menuBtn, this.placeEl, this.warnRegion, this.xhairEl, this.thirdsEl);
    this.map = new MapSystem(this.root, engine, {
      teleport: (x, z) => this.teleportTo(x, z),
      setMode: (m) => this.setMapMode(m),
      trackUp: () => this.settings.map.trackUp,
      setTrackUp: (v) => { this.settings.map.trackUp = v; this.save(); },
      units: () => this.settings.units,
      aircraft: () => this.settings.aircraft,
      bindings: () => this.input?.getBindings?.() ?? {},
      startAt: (c) => {
        this.settings.start = c; this.save();
        this.map.setMode('small'); this.settings.map.mode = 'small'; this.mapLarge = false; this.root.classList.remove('maplarge');
        this.startFlight(); // a start chosen on the map is a new flight with this selection
        this.syncPause();
      },
    });
    this.root.append(this.crashEl, this.photoBar);
    this.menu = new Menu(this.root, this.menuHost());
    this.setMapMode(s.map.mode === 'large' ? 'small' : s.map.mode);

    this.applyAll();
    engine.services.set('ui', this satisfies UiService);
    this.bindInput();
    this.bindOptional();
    const OVERLAY = '.menu,.photobar,.crash,.map,[role=dialog],[role=alertdialog]';
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.repeat) return;
      const a = document.activeElement as HTMLElement | null;
      const formFocus = !!a && (a.tagName === 'INPUT' || a.tagName === 'SELECT' || a.tagName === 'TEXTAREA');
      const inOverlay = !!(e.target as Element | null)?.closest?.(OVERLAY) || !!a?.closest?.(OVERLAY);
      // the input system ignores Escape inside overlays: handle the whole chain here, then stop the event
      if (!formFocus && !inOverlay && !this.photo && !this.mapLarge) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (formFocus) a!.blur();
      this.handleEsc();
    };
    window.addEventListener('keydown', onKey, true);
    this.unsubs.push(() => window.removeEventListener('keydown', onKey, true));
    const onPhotoKey = (e: KeyboardEvent) => {
      if (e.code !== 'KeyT' || e.repeat || !this.photo) return;
      const a = document.activeElement as HTMLElement | null;
      if (a && (a.tagName === 'INPUT' || a.tagName === 'SELECT')) a.blur(); // sliders keep focus after a mouse drag
      const hidden = this.photoBar.classList.toggle('uihide');
      this.toast(hidden ? 'Fotomodus-Panel ausgeblendet (T blendet es wieder ein)' : 'Fotomodus-Panel eingeblendet', 1500);
    };
    window.addEventListener('keydown', onPhotoKey);
    this.unsubs.push(() => window.removeEventListener('keydown', onPhotoKey));
    const onMove = () => { this.lastActivity = performance.now(); this.photoBar.classList.remove('idle'); };
    window.addEventListener('mousemove', onMove);
    this.unsubs.push(() => window.removeEventListener('mousemove', onMove));
    // surface size «Auto», effective-size classes and the touch layout follow the window
    const onResize = () => { this.syncTouchMode(); this.applyUiScale(); }; // device emulation changes pointer and size together
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    this.unsubs.push(() => { window.removeEventListener('resize', onResize); window.removeEventListener('orientationchange', onResize); });
    // touch mode appears and disappears with the primary pointer (keyboard cover attached, device emulation, …)
    this.unsubs.push(watchTouchDevice(() => this.syncTouchMode()));

    // Title screen over the live scene.
    this.menu.open('home');
    this.syncPause();
  }

  dispose() {
    for (const u of this.unsubs.splice(0)) u();
    this.touch?.dispose(); this.touch = null;
    document.documentElement.classList.remove('fs-touch');
    this.attribution?.classList.remove('inflight');
    this.root?.remove();
    if (this.engine?.services.get('ui') === this) this.engine.services.delete('ui');
  }

  // ------------------------------------------------------------------ settings application
  private save() {
    try { localStorage.setItem(SETTINGS_KEY, serializeSettings(this.settings)); } catch { /* quota / private mode */ }
  }
  private applyAll() {
    this.applyWeather(); this.applyTime(); this.applyGraphics(true); this.applyDisplay();
  }
  private applyWeather() {
    const env = this.engine.env as any, p = computeEnvPatch(this.settings.weather, this.settings.dayOfYear);
    const { wind, ...rest } = p;
    Object.assign(env, rest);
    env.wind[0] = wind[0]; env.wind[1] = wind[1]; env.wind[2] = wind[2];
  }
  private applyTime() {
    const env = this.engine.env, s = this.settings;
    env.timeOfDay = s.timeOfDay; env.timeScale = s.timeScale; env.dayOfYear = s.dayOfYear;
  }
  private applyGraphics(immediate = false) {
    if (!immediate) {
      clearTimeout(this.graphicsTimer);
      this.graphicsTimer = window.setTimeout(() => this.applyGraphics(true), 120);
      return;
    }
    const g = this.settings.graphics, e = this.engine as any;
    try {
      e.renderer.renderScale = g.renderScale;
      const t = e.terrain; if (t && 'quality' in t) t.quality = g.terrainQuality;
      const cs = e.renderer.clouds?.settings; if (cs) { cs.enabled = g.clouds; cs.maxSteps = g.cloudSteps; cs.checker = g.cloudChecker; }
      const lo = e.renderer.lighting?.opts; if (lo) { lo.shadows = g.shadows; lo.ssao = g.ssao; }
      const ps = e.renderer.post?.settings; if (ps) { ps.bloom = g.bloom; ps.aa = g.aa; }
    } catch (err) { console.warn('[ui] applyGraphics', err); }
  }
  private applyDisplay() {
    this.root.classList.toggle('nohud', !this.settings.hud);
    this.applyUiScale();
    this.hud.setAppearance(this.settings.hudScale, this.settings.hudOpacity);
    this.fpsEl.style.display = this.settings.fps ? 'block' : 'none';
  }
  /**
   * Surface size: --ui on the root (every px measure of the stylesheet follows it, see styles.ts builtCss) and the
   * classes for the effective viewport (.w-narrow, .w-mid, .h-short, .h-mid, …) that stand in for media queries.
   */
  private applyUiScale() {
    const w = this.root.clientWidth || window.innerWidth, hgt = this.root.clientHeight || window.innerHeight;
    const ui = resolveUiScale(this.settings.uiScale, w, hgt);
    this.root.style.setProperty('--ui', String(Math.round(ui * 1000) / 1000));
    this.uiK = ui;
    for (const [cls, on] of Object.entries(effectiveClasses(w, hgt, ui, builtCss()))) this.root.classList.toggle(cls, on);
    this.safe = readSafeInsets(this.root);
    this.touch?.layout(w, hgt, ui, this.safe);
    this.syncHudObstacles();
  }
  /** Creates or removes the touch overlay when the primary pointer changes between coarse and fine. */
  private syncTouchMode() {
    const ti = this.input;
    const want = !!ti && isTouchDevice() && !!ti.setTouchStick && !!ti.setTouchThrottle && !!ti.touchButton;
    if (want === this.touchMode && want === !!this.touch) return;
    this.touchMode = want;
    this.root.classList.toggle('touch', want);
    document.documentElement.classList.toggle('fs-touch', want);
    if (want && !this.touch) {
      this.touch = new TouchControls(this.root, ti as TouchInput);
      this.applyUiScale(); // positions the controls
      this.touch.setVisible(this.started && !this.photo && !this.menu?.isOpen);
    } else if (!want && this.touch) {
      this.touch.dispose(); this.touch = null;
    }
    this.syncHudObstacles();
  }
  /** Tells the HUD layout what it has to keep clear of: ☰, the small map and the touch controls (4 Hz and on resize). */
  private syncHudObstacles() {
    if (!this.hud) return;
    const rr = this.root.getBoundingClientRect();
    const rect = (el: HTMLElement | null | undefined): Rect | null => {
      if (!el || el.style.display === 'none') return null;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? { x: r.left - rr.left, y: r.top - rr.top, w: r.width, h: r.height } : null;
    };
    this.hud.setObstacles({
      menuBtn: rect(this.menuBtn),
      minimap: this.settings.map.mode === 'small' ? rect(this.map?.el) : null,
      touch: this.touch?.rects ?? null,
    }, this.safe, this.uiK);
  }
  /** Hands the HUD layout to the DOM overlays: status stack below heading tape and warnings, prompt and toasts above the bottom blocks. */
  private applyHudStatus() {
    const st = this.hud.status;
    const top = Math.round(st.stackTop), bc = Math.round(st.bottomClear);
    if (top !== this.stackTop) { this.stackTop = top; this.root.style.setProperty('--hud-stack-top', `${top}px`); }
    if (bc !== this.bottomClear) { this.bottomClear = bc; this.root.style.setProperty('--hud-bc', `${bc}px`); }
    // loading chip, tip and toast stack: the places the HUD layout reserved for them (hudLayout.ts, tested for overlaps)
    const ov = this.hud.overlays;
    if (!ov) return;
    const px = (v: number) => `${Math.round(v)}px`;
    this.cssVar('--toast-b', px(ov.H - ov.toast.y - ov.toast.h)); this.cssVar('--toast-w', px(ov.toast.w));
    this.cssVar('--prompt-b', px(ov.H - ov.prompt.y - ov.prompt.h)); this.cssVar('--prompt-w', px(ov.prompt.w));
    this.cssVar('--chip-x', px(ov.loadChip.x)); this.cssVar('--chip-y', px(ov.loadChip.y)); this.cssVar('--chip-w', px(ov.loadChip.w));
    const key = `${ov.overlaysTop}|${ov.chipSide}|${ov.toast.w < 200}|${this.cockpitView}`;
    if (key !== this.overlayKey) { this.overlayKey = key; this.placeOverlays(); }
    while (this.toastsEl.childElementCount > ov.maxToasts) this.toastsEl.firstElementChild?.remove();
  }
  private cssVar(name: string, value: string) {
    if (this.cssVars.get(name) === value) return;
    this.cssVars.set(name, value); this.root.style.setProperty(name, value);
  }
  /**
   * Parents of the overlays. Status stack (top centre, below heading tape and warnings): mouse chip, loading chip,
   * and - in the cockpit view or where the bottom centre has no room (`overlaysTop`) - tip and toasts. Portrait
   * phones: the loading chip sits on the left below ☰ instead (`chipSide`).
   */
  private placeOverlays() {
    const ov = this.hud.overlays, top = !!ov?.overlaysTop, side = !!ov?.chipSide;
    const { root, stackEl, loadEl, promptEl, toastsEl } = this;
    root.classList.toggle('ovtop', top); root.classList.toggle('ovnarrow', !!ov && ov.toast.w < 200);
    loadEl.classList.toggle('side', side);
    if (side) { if (loadEl.parentElement !== root) root.insertBefore(loadEl, stackEl); }
    else if (loadEl.parentElement !== stackEl) stackEl.insertBefore(loadEl, this.yokeChip.nextSibling);
    if (top) { if (promptEl.parentElement !== stackEl) stackEl.insertBefore(promptEl, toastsEl.parentElement === stackEl ? toastsEl : null); }
    else if (promptEl.parentElement !== root) root.insertBefore(promptEl, stackEl);
    if (top || this.cockpitView) { if (toastsEl.parentElement !== stackEl) stackEl.append(toastsEl); }
    else if (toastsEl.parentElement !== root) root.insertBefore(toastsEl, promptEl.parentElement === root ? promptEl : stackEl);
  }

  private menuHost(): MenuHost {
    return {
      settings: this.settings,
      started: () => this.started,
      save: () => this.save(),
      applyWeather: () => this.applyWeather(),
      applyTime: () => this.applyTime(),
      applyGraphics: () => this.applyGraphics(),
      applyDisplay: () => this.applyDisplay(),
      startFlight: () => this.startFlight(),
      resume: () => this.resume(),
      photoMode: () => this.setPhotoMode(true),
      bindings: () => { try { return this.input?.describeBindings?.() ?? []; } catch { return []; } },
      bindingsFull: () => this.input?.getBindings?.() ?? {},
      applyBindings: (b) => { try { this.input?.setBindings?.(b); } catch (e) { this.toast('Belegung konnte nicht gespeichert werden'); console.error(e); } },
      resetAllBindings: () => { this.input?.resetBindings?.(); },
      currentTimeOfDay: () => this.engine.env.timeOfDay,
      syncClock: () => { this.settings.timeOfDay = this.engine.env.timeOfDay; },
      preloadStart: () => this.preloadStart(),
      restart: () => { this.menu.close(); this.restart('start'); },
      flight: () => this.flightSnapshot(),
      endFlight: () => this.endFlight(),
      onboarded: () => { try { return localStorage.getItem(ONBOARD_KEY) === '1'; } catch { return true; } },
      setOnboarded: () => this.setOnboarded(),
      touchMode: () => this.touchMode,
    };
  }

  // ------------------------------------------------------------------ input wiring
  private bindInput() {
    this.input = (this.engine.services.get('input') as InputLike | undefined) ?? null;
    const on = (a: string, cb: () => void) => { const u = this.input?.on(a, cb); if (u) this.unsubs.push(u); };
    on('menu', () => this.onMenuKey());
    on('map', () => { if (this.menu.isOpen || this.photo) return; this.setMapMode(({ off: 'small', small: 'large', large: 'off' } as Record<MapMode, MapMode>)[this.settings.map.mode]); });
    on('pause', () => {
      if (this.menu.isOpen || !this.started) return;
      this.userPaused = !this.userPaused; this.syncPause();
    });
    on('hud.toggle', () => this.onHudKey());
    on('reset', () => { if (this.started && !this.menu.isOpen) this.restart('start'); });
    on('time.faster', () => this.stepTime(1));
    on('time.slower', () => this.stepTime(-1));
    on('aircraft.next', () => this.nextAircraft());
    // touch overlay: only on coarse pointers and only if the input system supports touch intents
    this.syncTouchMode();
  }

  private bindOptional() {
    const ch = this.engine.services.get('character') as CharacterLike | undefined;
    if (ch && ch !== this.character) {
      this.character = ch;
      this.charMode = ch.mode ?? 'aircraft';
      try { ch.onPrompt?.((t) => { this.promptText = t; this.hintShown = -1; this.showPrompt(t ? promptMarkup(t) : null); }); } catch { /* ignore */ }
      try { ch.onModeChange?.((m) => { this.charMode = m; }); } catch { /* ignore */ }
    }
    const ds = this.engine.services.get('destruction') as DestructionLike | undefined;
    if (ds && ds !== this.destruction) {
      this.destruction = ds;
      try { ds.onCrash?.(() => this.onCrash()); } catch { /* ignore */ }
    }
  }

  /** Prompt line at the bottom: "{Key} text" markup, keys as <kbd>. null hides it. */
  private showPrompt(markup: string | null) {
    if (markup !== null && markup !== this.promptShown) { this.promptShown = markup; this.promptEl.replaceChildren(...keyNodes(markup)); }
    this.promptEl.style.display = markup ? 'block' : 'none';
  }

  /** One Escape press: closes the innermost open layer (see escChain.ts for the order). */
  private handleEsc() {
    const ms = this.map.overlayState();
    const step = escStep({
      popover: ms.popover, confirm: ms.confirm, results: ms.results,
      menuOpen: this.menu.isOpen, menuConfirm: this.menu.isConfirming, menuSub: this.menu.isSub, started: this.started,
      photo: this.photo, mapLarge: this.settings.map.mode === 'large',
    });
    switch (step) {
      case 'popover': case 'confirm': case 'results': this.map.escape(); break;
      case 'menuConfirm': case 'menuBack': case 'menuResume': this.menu.escape(); this.syncPause(); break;
      case 'photoExit': this.setPhotoMode(false); break;
      case 'mapClose': this.setMapMode('small'); break;
      default: break;
    }
  }

  private onMenuKey() {
    if (this.photo) { this.setPhotoMode(false); return; }
    if (this.settings.map.mode === 'large' && !this.menu.isOpen) { this.setMapMode('small'); return; }
    this.menu.escape();
    this.syncPause();
  }

  private onHudKey() {
    const now = performance.now();
    if (this.menu.isOpen) return;
    if (this.photo) { this.setPhotoMode(false); return; }
    if (now - this.lastHudPress < 450) { this.settings.hud = this.hudBefore; this.applyDisplay(); this.setPhotoMode(true); this.lastHudPress = 0; return; }
    this.lastHudPress = now;
    this.hudBefore = this.settings.hud;
    this.settings.hud = !this.settings.hud;
    this.applyDisplay(); this.save();
    this.toast(this.settings.hud ? 'HUD ein' : 'HUD aus (zweimal drücken: Fotomodus)');
  }

  private stepTime(dir: 1 | -1) {
    const env = this.engine.env;
    let i = TIME_STEPS.findIndex((v) => v >= env.timeScale - 1e-6);
    if (i < 0) i = TIME_STEPS.length - 1;
    const cur = TIME_STEPS[i];
    if (dir > 0) i = Math.abs(cur - env.timeScale) < 1e-6 ? Math.min(i + 1, TIME_STEPS.length - 1) : i;
    else i = Math.max(i - 1, 0);
    env.timeScale = TIME_STEPS[i];
    this.settings.timeScale = env.timeScale; this.save();
    this.toast(env.timeScale === 1 ? 'Zeit: Echtzeit' : `Zeit: ×${env.timeScale}`);
  }

  private nextAircraft() {
    const p = this.player(); if (!p || this.menu.isOpen || !this.started || p.placementPending) return;
    const idx = AIRCRAFT_IDS.indexOf(p.state.id);
    const next = AIRCRAFT_IDS[(idx + 1) % AIRCRAFT_IDS.length];
    const st = p.state;
    p.reset({ position: [st.position[0], st.position[1], st.position[2]], heading: st.heading, speed: st.onGround ? 0 : Math.max(st.tas, APPROACH_SPEED[next] * 1.4), onGround: st.onGround, aircraft: next });
    this.settings.aircraft = next; this.lastAircraft = next; this.save();
    this.toast(NAMES[next]);
  }

  // ------------------------------------------------------------------ pause bookkeeping
  private syncPause() {
    this.engine.paused = this.menu.isOpen || this.userPaused || this.photoHolds() || this.mapLarge;
  }
  private photoHolds(): boolean { return this.photo && this.photoHoldSim; }

  /** Pre-load the tiles around the selected start (300 ms debounce) so the loading screen is usually short. */
  private preloadTimer = 0;
  private preloadStart() {
    clearTimeout(this.preloadTimer);
    this.preloadTimer = window.setTimeout(() => {
      try {
        const r = resolveStart(this.settings.start, this.settings.aircraft);
        const t = this.engine.terrain as { setFocus?(x: number, y: number, z: number): void } | undefined;
        t?.setFocus?.(r.spawn.position[0], r.spawn.position[1], r.spawn.position[2]);
      } catch { /* terrain not ready */ }
    }, 300);
  }

  private resume() {
    this.menu.close();
    this.syncPause();
  }

  // ------------------------------------------------------------------ starting / restarting
  private player() { return this.engine.services.get(PLAYER_SERVICE) as PlayerService | undefined; }

  private startFlight() {
    const s = this.settings;
    const r = resolveStart(s.start, s.aircraft);
    if (r.aircraftForced) { s.aircraft = r.aircraft; this.toast(`${NAMES[r.aircraft]} gewählt`); }
    this.save();
    this.flightChoice = { ...s.start };
    this.applySpawn(r.spawn, r.aircraft, true, r.onWater);
    this.started = true; this.userPaused = false;
    this.hintStart = performance.now();
    this.setOnboarded(); // the first flight start folds the first-steps card for good
    this.menu.close();
    this.syncPause();
  }

  private applySpawn(sp: SpawnResult, aircraft: AircraftId | undefined, remember = true, onWater = false) {
    const p = this.player();
    // every new flight (start, restart, teleport, aircraft change) starts with a closed crash screen and fresh statistics
    this.resetFlightState();
    this.destruction?.reset?.(); this.destruction?.clear?.();
    this.applyWeather(); this.applyTime();
    if (!p) return;
    if (remember) this.lastSpawn = sp;
    const opts = { position: [sp.position[0], sp.position[1], sp.position[2]], heading: sp.heading, speed: sp.speed, onGround: sp.onGround, aircraft };
    p.reset(opts);
    this.lastResetCount = p.resetCount ?? this.lastResetCount;
    if (aircraft) this.lastAircraft = aircraft;
    this.map.resetTrail();
    this.loadWatch = performance.now() + 40_000;
    // water start: floatplane with the gear retracted (enforced for a short while, the sim places the hull itself)
    this.stowGearUntil = onWater ? performance.now() + 2500 : 0;
    // snap the camera system to the new aircraft immediately
    this.engine.camera.position[0] = sp.position[0]; this.engine.camera.position[2] = sp.position[2]; this.engine.camera.position[1] = sp.position[1] + 5;
  }

  private restart(kind: 'start' | 'air') {
    const p = this.player();
    this.hideCrash();
    if (kind === 'start' || !this.lastSpawn) {
      // the place this flight started from, with the aircraft that is flying now (the menu selection is for the next flight)
      const r = resolveStart(this.flightChoice ?? this.settings.start, (this.started ? p?.state.id : undefined) ?? this.settings.aircraft);
      this.flightChoice ??= { ...this.settings.start };
      this.applySpawn(r.spawn, r.aircraft, true, r.onWater);
    } else {
      const base = this.lastSpawn;
      const a = p?.state.id ?? this.lastAircraft;
      const air: SpawnResult = { position: [base.position[0], base.position[1] + (base.onGround ? 700 : 0), base.position[2]], heading: base.heading, speed: base.onGround ? CRUISE_SPEED[a] : base.speed, onGround: false };
      this.applySpawn(air, a, false);
    }
    this.started = true; this.userPaused = false;
    this.menu.close();
    this.syncPause();
  }

  /** The running flight as it really is, for the pause screen (not the menu selection). */
  private flightSnapshot(): FlightSnapshot | null {
    const p = this.player();
    if (!p || !this.started) return null;
    const st = p.state;
    const n = nearestAirport(getAirports(), st.position[0], st.position[2]);
    return {
      aircraft: st.id, altitude: st.altitude, agl: st.agl, ias: p.placementPending ? 0 : st.ias /* frozen at rest while the placement settles */, onGround: st.onGround, onWater: !!st.onWater, crashed: !!st.crashed,
      nearest: n ? { icao: n.airport.icao, name: airportDisplayName(n.airport.icao, n.airport.name), distance: n.distance, bearing: n.bearing,
        runway: st.onGround ? runwayAt(n.airport.runways, st.position[0], st.position[2], st.heading) : null } : null,
      time: this.flightTime, distance: this.flightDist,
      startLabel: resolveStart(this.flightChoice ?? this.settings.start, st.id).label,
    };
  }

  /** Ends the flight (confirmed in the menu): title-screen state, nothing of the flight stays on screen. */
  private endFlight() {
    this.started = false; this.userPaused = false;
    this.flightChoice = null;
    this.hideCrash();
    this.hintStart = 0; this.hintShown = -1;
    this.showPrompt(null);
    this.loadWatch = 0;
    this.syncPause();
  }

  private teleportTo(x: number, z: number) {
    const p = this.player(); if (!p) return;
    const st = p.state;
    const ground = this.engine.terrain?.heightAt(x, z);
    const alt = ground != null ? Math.max(ground + 600, Math.min(st.altitude, ground + 2500)) : Math.max(st.altitude, 1200);
    const sp: SpawnResult = { position: [x, alt, z], heading: st.heading, speed: Math.max(st.onGround ? 0 : st.tas, CRUISE_SPEED[st.id] * 0.8), onGround: false };
    this.applySpawn(sp, st.id, false);
    this.lastSpawn = sp;
    this.setMapMode('small');
    this.toast('Teleport');
  }

  // ------------------------------------------------------------------ map
  private setMapMode(m: MapMode) {
    this.settings.map.mode = m;
    this.map.setMode(m);
    this.save();
    // large map: pause and hide the HUD while it is open
    this.mapLarge = m === 'large';
    this.root.classList.toggle('maplarge', this.mapLarge);
    this.syncPause();
    // no map toast: toasts are hidden while the large map is open and would pop up after it closes (large -> off);
    // the legend of the large map explains markers and teleport instead
  }

  // ------------------------------------------------------------------ photo mode
  private buildPhotoBar(): HTMLElement {
    const el = h('div', { class: 'photobar', role: 'region', 'aria-label': 'Fotomodus', tabindex: '-1' });
    const tod = slider('Tageszeit', 0, 24, 0.02, 12, (v) => formatClock(v), (v) => { this.settings.timeOfDay = v; this.engine.env.timeOfDay = v; });
    // Same pattern as the menu's time panel: settings are written, the renderer-facing env is updated immediately.
    const date = slider('Datum', 1, 365, 1, this.settings.dayOfYear, (v) => formatDate(v), (v) => {
      this.settings.dayOfYear = Math.round(v); this.reapplyEnvKeepingPhoto();
    });
    const cloud = slider('Bewölkung', 0, 1, 0.01, this.engine.env.cloudCoverage, (v) => `${Math.round(v * 100)} %`, (v) => { this.engine.env.cloudCoverage = v; });
    const ev = slider('Belichtung', -2, 2, 0.1, 0, (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1).replace('.', ',')} EV`, (v) => { this.engine.env.exposure = Math.pow(2, v); });
    const fov = slider('Sichtfeld', 20, 90, 1, 60, (v) => `${Math.round(v)} °`, (v) => this.setFov(v));
    const roll = slider('Rollwinkel', -ROLL_LIMIT_DEG, ROLL_LIMIT_DEG, 0.5, 0, (v) => `${v > 0 ? '+' : ''}${v.toFixed(1).replace('.', ',')} °`, (v) => this.setRoll(v));
    const hold = toggle('Simulation anhalten', this.photoHoldSim, (v) => { this.photoHoldSim = v; this.syncPause(); });
    const thirds = toggle('Drittel-Raster', false, (v) => this.thirdsEl.classList.toggle('on', v));
    const hud = toggle('HUD nach dem Fotomodus', this.settings.hud, (v) => { this.settings.hud = v; this.applyDisplay(); this.save(); });
    this.photoCtl = { tod, date, cloud, ev, fov, roll, hud, hold };
    const shot: HTMLButtonElement = h('button', { class: 'chip', type: 'button', on: { click: () => void this.savePhoto(shot) } }, 'Foto speichern (PNG)');
    // compact layout: sliders in two columns, switches in tight rows, the explanations behind the "?" button
    const help = h('p', { class: 'phelp', id: 'photo-help', hidden: true },
      ...keyNodes('{T} blendet dieses Panel aus (für saubere Bilder). Freie Kamera: {4} oder {C} bis «Freie Kamera». Bewegen: {W}{A}{S}{D}, {Q} {E} tiefer/höher, {Umschalt} schneller, Maus ziehen: umsehen, Mausrad: Tempo. '
        + '«Simulation anhalten» aus: der Flug läuft weiter. Das Drittel-Raster hilft nur bei der Bildgestaltung und ist nicht im Foto. Das HUD ist im Fotomodus immer ausgeblendet, der Schalter gilt für danach.'));
    const helpBtn: HTMLButtonElement = h('button', { class: 'chip phelpbtn', type: 'button', 'aria-label': 'Hilfe zum Fotomodus', 'aria-expanded': 'false', 'aria-controls': 'photo-help', title: 'Hilfe ein- und ausblenden', on: { click: () => {
      help.hidden = !help.hidden;
      helpBtn.setAttribute('aria-expanded', String(!help.hidden));
    } } }, '?');
    const body = h('div', { class: 'pbody' },
      h('div', { class: 'pgrid' }, tod.el, date.el, cloud.el, ev.el, fov.el, roll.el),
      h('div', { class: 'ptog' }, hold.el, thirds.el, hud.el),
      h('div', { class: 'pact' }, shot),
      help);
    const fold: HTMLButtonElement = h('button', { class: 'chip', type: 'button', 'aria-expanded': 'true', 'aria-label': 'Fotomodus-Panel einklappen', title: 'Panel ein- und ausklappen', on: { click: () => {
      const collapsed = el.classList.toggle('collapsed');
      fold.textContent = collapsed ? '▸' : '▾';
      fold.setAttribute('aria-label', collapsed ? 'Fotomodus-Panel ausklappen' : 'Fotomodus-Panel einklappen');
      fold.setAttribute('aria-expanded', String(!collapsed));
    } } }, '▾');
    el.append(h('div', { class: 'phead' }, h('b', null, 'Fotomodus'),
      h('span', { class: 'pbtns' }, helpBtn, fold, h('button', { class: 'chip pclose', type: 'button', on: { click: () => this.setPhotoMode(false) } }, 'Beenden (Esc)'))), body);
    return el;
  }
  setPhotoMode(on: boolean) {
    if (on === this.photo) return;
    this.photo = on;
    this.root.classList.toggle('photo', on);
    this.photoBar.style.display = on ? 'block' : 'none';
    if (on) {
      this.menu.close(); this.syncPause();
      const env = this.engine.env, ctl = this.photoCtl;
      const fovNow = this.currentFov();
      this.photoRestore = { fov: fovNow, exposure: env.exposure };
      ctl?.tod.set(env.timeOfDay);
      ctl?.date.set(this.settings.dayOfYear);
      ctl?.cloud.set(env.cloudCoverage);
      ctl?.ev.set(Math.log2(env.exposure));
      ctl?.fov.set(Math.round(fovNow));
      this.setRoll(0); ctl?.roll.set(0);
      ctl?.hud.set(this.settings.hud);
      ctl?.hold.set(this.photoHoldSim);
      this.syncPause();
      this.lastActivity = performance.now();
      this.toast('Fotomodus – Esc beendet');
      // the menu button that opened the mode is gone: the focus goes to the panel head
      requestAnimationFrame(() => { if (this.photo) this.photoBar.focus({ preventScroll: true }); });
    } else {
      this.photoBar.classList.remove('uihide');
      this.thirdsEl.classList.remove('on');
      this.restorePhotoState();
      this.save();
    }
  }
  /** Camera field of view (degrees) as the camera system holds it. */
  private currentFov(): number {
    const cam = this.engine.services.get('camera') as { fov?: number } | undefined;
    return cam?.fov ?? (this.engine.camera.fovY * 180) / Math.PI;
  }
  /** Camera roll in degrees (photo mode). Free mode is not affected: its pose is written by the free camera. */
  private setRoll(deg: number) {
    const cam = this.engine.services.get('camera') as { roll?: number } | undefined;
    if (cam) cam.roll = rollRadians(deg);
  }
  /** Saves the 3D frame as PNG. The HUD and UI are DOM layers outside the engine canvas and are not part of the image. */
  private async savePhoto(btn: HTMLButtonElement) {
    const label = btn.textContent;
    btn.disabled = true; btn.textContent = 'Speichere …';
    try {
      const blob = await this.engine.captureFrame();
      const url = URL.createObjectURL(blob);
      const a = h('a', { href: url, download: captureFileName(new Date()) });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.toast('Foto gespeichert');
    } catch (e) {
      this.toast('Foto konnte nicht gespeichert werden');
      console.error(e);
    } finally {
      btn.disabled = false; btn.textContent = label;
    }
  }
  /** Sets the camera system's base FOV and the live camera, so free mode (which the camera system does not update) follows too. */
  private setFov(deg: number) {
    const cam = this.engine.services.get('camera') as { fov?: number } | undefined;
    if (cam) cam.fov = deg;
    this.engine.camera.fovY = (deg * Math.PI) / 180;
  }
  /** Re-applies settings-derived weather/time after a photo-mode change without losing the photo-only cloud and exposure values. */
  private reapplyEnvKeepingPhoto() {
    const env = this.engine.env, cloud = env.cloudCoverage, exposure = env.exposure;
    this.applyWeather(); this.applyTime();
    env.cloudCoverage = cloud; env.exposure = exposure;
  }
  /** Photo-only adjustments end with the mode: FOV, exposure and cloud cover return to the values from before. */
  private restorePhotoState() {
    const env = this.engine.env, r = this.photoRestore;
    this.photoRestore = null;
    env.exposure = r?.exposure ?? 1;
    if (r) this.setFov(r.fov);
    this.setRoll(0);
    this.photoCtl?.roll.set(0);
    this.applyWeather(); this.applyTime();
  }
  get photoMode() { return this.photo; }

  // ------------------------------------------------------------------ toasts
  toast(text: string, ms = 2200) {
    const el = h('div', { class: 'toast', role: 'status' }, text);
    this.toastsEl.append(el);
    // at most two at once (one where the layout has room for one only): the older ones give way
    const max = this.hud?.overlays?.maxToasts ?? 2;
    while (this.toastsEl.childElementCount > max) this.toastsEl.firstElementChild?.remove();
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 260); }, ms);
  }
  openMenu() { this.menu.open(); this.syncPause(); }
  closeMenu() { if (this.started) this.resume(); }
  setHud(on: boolean) { this.settings.hud = on; this.applyDisplay(); this.save(); }

  // ------------------------------------------------------------------ crash
  private onCrash() {
    if (this.crashSeen) return;
    this.crashSeen = true; this.crashAt = performance.now(); this.crashShown = false;
    const p = this.player();
    const v = p?.state.crash?.velocity ?? (p ? p.state.velocity : [0, 0, 0]);
    this.impactSpeed = Math.hypot(v[0], v[1], v[2]);
  }
  private showCrash() {
    this.crashShown = true;
    const u = this.settings.units;
    const stat = (v: string, l: string) => h('div', null, h('b', null, v), h('span', null, l));
    clear(this.crashStats);
    this.crashStats.append(
      stat(`${Math.round(speedValue(this.impactSpeed, u))} ${speedUnit(u)}`, 'Aufprallgeschwindigkeit'),
      stat(flightTimeText(this.flightTime), 'Flugzeit'),
      stat(formatKm(this.flightDist), 'Flugstrecke'));
    const cause = this.player()?.state.crash?.cause;
    this.crashCause.id = 'crash-cause';
    this.crashCause.textContent = crashCauseShort(cause); // the impact speed is in the statistics below
    this.crashEl.style.display = 'block';
    requestAnimationFrame(() => requestAnimationFrame(() => this.crashEl.classList.add('show')));
    // focus the primary action so keyboard and gamepad users can restart at once
    (this.crashEl.querySelector('.btn.primary') as HTMLElement | null)?.focus({ preventScroll: true });
  }
  private hideCrash() {
    this.crashEl.classList.remove('show'); this.crashEl.style.display = 'none';
    this.crashShown = false; this.crashSeen = false; this.crashAt = 0;
  }
  /** New flight (start, restart, teleport, aircraft change): close the crash screen and restart the flight statistics. */
  private resetFlightState() {
    this.hideCrash();
    this.flightTime = 0; this.flightDist = 0; this.lastPos = null; this.impactSpeed = 0;
    this.placement.reset(performance.now()); this.quietUntil = performance.now() + 2000;
    // The sim may still report the previous crashed state for a frame: only a new false -> true edge starts a crash.
    this.prevCrashed = true;
    this.statsSettleUntil = performance.now() + STATS_SETTLE_MS;
  }

  // ------------------------------------------------------------------ per frame
  update(frame: FrameState) {
    const engine = this.engine, now = performance.now();
    if (!this.character || !this.destruction) this.bindOptional();
    const p = this.player();

    // Resets are owned by the sim (placementPending while it settles a ground placement). Any reset, also one
    // triggered from outside the UI, closes the crash screen and restarts the statistics via resetCount.
    if (p && p.resetCount !== undefined && p.resetCount !== this.lastResetCount) {
      this.lastResetCount = p.resetCount;
      this.resetFlightState();
    }
    if (p && now < this.stowGearUntil) p.controls.gearDown = false;
    this.syncPauseIfNeeded();

    // flight statistics: time and distance of the current flight only (teleports and new spawns are not distance)
    if (p && this.started && frame.dt > 0 && !p.state.crashed && !p.placementPending) {
      const x = p.state.position[0], z = p.state.position[2];
      if (now < this.statsSettleUntil) {
        this.lastPos = null; // wait until the sim reports the new position
      } else {
        this.flightTime += frame.dt;
        this.flightDist += distanceStep(this.lastPos, x, z);
        this.lastPos = [x, z];
      }
    }
    // crash overlay: starts on a false -> true edge of state.crashed, closes on true -> false
    if (p) {
      const crashed = !!p.state.crashed;
      const edge = crashEdge(this.prevCrashed, crashed);
      if (edge === 'start' && this.started && !this.crashSeen) this.onCrash();
      else if (edge === 'close') this.hideCrash();
      this.prevCrashed = crashed;
      if (this.crashSeen && !this.crashShown && now - this.crashAt > 2500 && (!this.destruction?.active || this.destruction.settled !== false || now - this.crashAt > 6000)) this.showCrash();
    }

    this.map.update(now);
    this.menu.tick();
    // the lever knob shows the actual throttle (keyboard, gamepad, autothrottle), except while a finger drags it
    if (this.touch && p) this.touch.syncThrottle(p.controls.throttle);

    // slow stuff at 4 Hz
    if (now - this.lastSlow > 250) {
      this.lastSlow = now;
      this.slowUpdate(now, p);
    }
    // HUD at <= 30 Hz
    if (now - this.lastHudDraw >= 33) {
      this.lastHudDraw = now;
      this.drawHud(frame, p, now);
      this.applyHudStatus();
    }
    if (this.photo && now - this.lastActivity > 3000) this.photoBar.classList.add('idle');
  }

  private syncPauseIfNeeded() {
    const want = this.menu.isOpen || this.userPaused || this.photoHolds() || this.mapLarge;
    if (this.engine.paused !== want) this.engine.paused = want;
  }

  private slowUpdate(now: number, p: PlayerService | undefined) {
    const engine = this.engine;
    if (this.settings.fps) {
      const st = (engine.terrain as any)?.stats;
      this.fpsEl.textContent = `${Math.round(engine.fps)} FPS${st ? `  ·  ${st.tilesDrawn} Kacheln · ${st.pendingRequests} Anfragen` : ''}`;
    }
    this.pauseEl.style.display = this.userPaused && !this.menu.isOpen && !this.photo ? 'block' : 'none';
    // placement scrim: full screen while the sim settles a ground/water placement (player.placementPending)
    const pending = !!p?.placementPending;
    const raw = engine.terrain?.loadProgress ?? 1;
    if (pending && !this.wasPending) { this.placement.reset(now); this.placeHidden = false; clearTimeout(this.placeHideTimer); }
    // status toasts that only mirror the spawn state (gear, parking brake, …) stay quiet for 2 s after the placement
    if (!pending && this.wasPending) this.quietUntil = Math.max(this.quietUntil, now + 2000);
    this.wasPending = pending;
    if (pending && !this.placeHidden) {
      const { shown, stalled, done } = this.placement.update(raw, now);
      // at 100 % close with a wall-clock timer, so it also closes while the sim is paused (no sim tick needed)
      if (done && !stalled) this.schedulePlaceHide();
      this.placeBar.style.width = `${stalled ? 0 : Math.round(shown * 100)}%`;
      this.placeTitle.textContent = stalled ? 'Gelände konnte nicht geladen werden' : 'Gelände wird geladen …';
      // label from the real spawn: the aircraft actually in the sim, the airport nearest to its position
      const pos = p?.state.position;
      const place = pos ? placementPlaceLabel(getAirports(), pos[0], pos[2]) : 'Position wird geladen';
      this.placeInfo.textContent = `${place} · ${p ? NAMES[p.state.id] : ''} · ${Math.round(shown * 100)} %`;
      this.placeRetry.style.display = stalled ? 'flex' : 'none';
      // error state: move the focus to the primary action once ("Erneut versuchen")
      if (stalled && !this.wasStalled && !this.menu.isOpen) (this.placeRetry.querySelector('.btn.primary') as HTMLElement | null)?.focus({ preventScroll: true });
      this.wasStalled = stalled;
      this.placeEl.classList.toggle('stalled', stalled);
      const placing = !this.menu.isOpen;
      this.placeEl.style.display = placing ? 'flex' : 'none';
      // the loading screen takes the focus when it appears (the button that started the flight is gone with the menu)
      if (placing && !this.wasPlacing && !stalled && !this.placeEl.contains(document.activeElement)) this.placeEl.focus({ preventScroll: true });
      this.wasPlacing = placing;
    } else {
      this.placeEl.style.display = 'none';
      this.wasPlacing = false;
    }
    // streaming indicator (not shown while the placement scrim is up)
    const prog = raw;
    const show = this.started && !pending && this.loadWatch > now && prog < 0.98;
    if (this.loadWatch && (prog >= 0.98 || this.loadWatch < now)) this.loadWatch = 0;
    this.loadEl.style.display = show && !this.menu.isOpen ? 'block' : 'none';
    this.loadText.textContent = `Gelände ${Math.round(prog * 100)} %`;
    this.loadBar.style.width = `${Math.round(prog * 100)}%`;
    // toasts for state changes; none right after a spawn/reset, but the previous state is kept in sync
    if (p && this.started && !pending) {
      const c = p.controls, pc = this.prevCtl;
      const quiet = now < this.quietUntil;
      if (!quiet) {
        if (c.gearDown !== pc.gear) this.toast(c.gearDown ? 'Fahrwerk ausgefahren' : 'Fahrwerk eingefahren');
        if (c.autopilot !== pc.ap) this.toast(c.autopilot ? 'Autopilot ein' : 'Autopilot aus');
        if (c.parkingBrake !== pc.park) this.toast(c.parkingBrake ? 'Feststellbremse gesetzt' : 'Feststellbremse gelöst');
        if (c.engineOn !== pc.engine) this.toast(c.engineOn ? 'Triebwerk ein' : 'Triebwerk aus');
      }
      pc.gear = c.gearDown; pc.ap = c.autopilot; pc.park = c.parkingBrake; pc.engine = c.engineOn; pc.flaps = c.flaps;
    }
    // contextual hints: first 20 s of a flight, only when no character prompt is showing
    // They start only after the loading screen has closed: while the placement is pending the 20 s have not begun.
    if (pending && this.hintStart) this.hintStart = now;
    if (this.started && !pending && this.hintStart && now - this.hintStart < 20_000 && !this.promptText && !this.menu.isOpen && !this.photo) {
      // touch mode has its own hints: stick, lever and buttons instead of keyboard keys
      const hints = this.touchMode ? TOUCH_HINTS : FLIGHT_HINTS;
      this.hintShown = Math.floor((now - this.hintStart) / 6000) % hints.length;
      this.showPrompt(hints[this.hintShown]);
    } else if (this.hintShown >= 0 && !this.promptText && (pending || !this.hintStart || now - this.hintStart >= 20_000)) {
      this.showPrompt(null);
      this.hintShown = -1;
      if (!pending) this.hintStart = 0;
    }
    // flight menu button only while flying (touch and mouse)
    this.menuBtn.style.display = this.started && !this.photo ? 'flex' : 'none';
    this.touch?.setVisible(this.started && !this.photo && !this.menu.isOpen);
    // cockpit view: the toasts join the status stack below the warnings, so they never cover the master warning
    const cockpit = (this.engine.services.get('camera') as { mode?: string } | undefined)?.mode === 'cockpit';
    this.root.classList.toggle('cockpit', cockpit);
    if (cockpit !== this.cockpitView) { this.cockpitView = cockpit; this.placeOverlays(); }
    this.syncHudObstacles();
    // source credit: small in the free bottom-right corner in flight, bottom centre in menu, map, photo and crash screens
    this.attribution?.classList.toggle('inflight', this.started && !pending && !this.menu.isOpen && !this.mapLarge && !this.photo && !this.crashShown);
    const yoke = this.started && !this.menu.isOpen && !this.photo && !!document.pointerLockElement;
    this.yokeChip.style.display = yoke ? 'flex' : 'none';
    this.xhairEl.style.display = yoke ? 'block' : 'none';
    // nearest airport (2 Hz)
    if (p && now - this.lastAirport > 500) {
      this.lastAirport = now;
      const n = nearestAirport(getAirports(), p.state.position[0], p.state.position[2]);
      this.nearest = n ? { icao: n.airport.icao, distance: n.distance, bearing: n.bearing } : null;
      const rwd = nearestRunwayEndDistance(getAirports(), p.state.position[0], p.state.position[2]);
      this.nearRunway = rwd !== null && rwd < 3000;
    }
  }

  private drawHud(frame: FrameState, p: PlayerService | undefined, now: number) {
    const hide = !this.settings.hud || this.photo || this.menu.isOpen || !p || this.crashShown || !!p.placementPending;
    if (hide) {
      if (!this.hudCleared) { this.hud.clear(); this.hudCleared = true; }
      // nothing is drawn, but prompt, toasts and status chips still keep clear of the touch controls
      this.hud.resize(); this.hud.layoutIdle(!this.settings.hud || this.photo);
      return;
    }
    this.hudCleared = false;
    this.hud.resize();
    const engine = this.engine, t = now / 1000; // wall clock: flashing continues while paused
    const ch = this.character;
    if (ch && ch.mode && ch.mode !== 'aircraft') {
      const pos = ch.position, vel = ch.velocity;
      const g = engine.terrain?.heightAt(pos[0], pos[2]);
      const canopy = !!ch.canopyOpen || ch.mode === 'canopy';
      // low in free fall: the prompt ("Eingabe: Fallschirm öffnen") becomes urgent
      this.promptEl.classList.toggle('urgent', ch.mode === 'freefall' && !canopy && !!this.promptText && g != null && pos[1] - g < 1200);
      const q = engine.camera.orientation;
      const fx = -2 * (q[0] * q[2] + q[3] * q[1]), fz = -(1 - 2 * (q[0] * q[0] + q[1] * q[1]));
      this.hud.drawCharacter({
        mode: ch.mode, agl: g != null ? pos[1] - g : null, vs: canopy && typeof ch.sinkRate === 'number' ? -ch.sinkRate : vel[1], groundSpeed: Math.hypot(vel[0], vel[2]), heading: Math.atan2(fx, -fz),
        windX: engine.env.wind[0], windZ: engine.env.wind[2], aad: ch.aadHeight ?? ch.aad ?? null, canopyOpen: canopy,
        units: this.settings.units, time: t,
      });
      return;
    }
    this.promptEl.classList.remove('urgent');
    const s = p!.state, info = p!.info, terrain = engine.terrain;
    if (now - this.clearanceAt > 200) {
      this.clearanceAt = now;
      this.clearance = terrain && !s.onGround ? pathClearance(s.position[0], s.position[1], s.position[2], s.velocity[0], s.velocity[1], s.velocity[2], (x, z) => terrain.heightAt(x, z)) : null;
    }
    const waterBelow = info.floats && terrain?.isWater ? terrain.isWater(s.position[0], s.position[2]) : null;
    const warnings = this.started ? computeWarnings(s, info, { clearanceAhead: this.clearance, waterBelow, nearRunway: this.nearRunway }) : [];
    // warnings are announced once per change (assertive live region, visually hidden)
    const warnText = warnings.map((w) => w.text).join(' · ');
    if (warnText !== this.lastWarnText) { this.lastWarnText = warnText; this.warnRegion.textContent = warnText; }
    const cam = engine.services.get('camera') as { mode?: string } | undefined;
    const f: AircraftHudFrame = {
      s, info, units: this.settings.units, camMode: cam?.mode ?? 'chase', camQ: engine.camera.orientation, fovY: engine.camera.fovY, aspect: engine.camera.aspect,
      warnings, time: now / 1000, tod: engine.env.timeOfDay, airport: this.nearest, minimal: cam?.mode === 'cockpit', cockpitStrip: this.settings.hudCockpitStrip,
    };
    this.hud.drawAircraft(f);
    void frame;
  }
}
