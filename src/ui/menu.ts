// Start screen / main menu with panels. Pure DOM; state lives in Settings (host.settings).
import type { AircraftId } from '../sim/types';
import { AIRCRAFT_IDS, AIRCRAFT_INFO } from '../sim/aircraft';
import { clear, h, segmented, slider, toggle } from './dom';
import { keyNodes } from './keys';
import { CTA_LABEL, MENU_START, activeTimeChip, altitudeText, flightTimeText, menuScreen, menuStep, positionText, speedText, type CtaId, type FlightSnapshot, type MenuFlow } from './menuState';
import { PLANE_BLURB, PLANE_NAME } from './planeNames';
import { SIL_H, SIL_W, silhouette } from './silhouettes';
import { GAMEPAD_ANALOG, spokenKey } from './controlLabels';
import {
  actionRows, applyAssign, captureKey, clearSlot, filterActionRows, groupActionRows, heldMods, keyLabel, listDe, modsLabel, padName,
  planAssign, planReset, resetActionDefault, type ActionRow, type SlotIndex,
} from './bindingsLogic';
import type { Bindings, Modifier } from '../input/bindings';
import { detectQuality, QUALITY_PRESETS, type QualityPreset, type Settings } from './settings';
import { resolveUiScale, snapUiScale, UI_SCALE_MAX, UI_SCALE_MIN } from './uiScale';
import { airportDisplayName, airportUsable, runwayUsable, getAirports, CRUISE_SPEED, LAKE_STARTS, placeNameDe, resolveStart, SCENIC_STARTS, type StartMode } from './spawn';
import { formatClock, formatDate, formatElevation, formatKm, speedUnit, speedValue, type UnitSystem } from './units';
import { presetParams, seasonSnowAmount, seasonSnowLine, sunTimes, WEATHER_PRESETS, type WeatherPresetId } from './weather';

export interface MenuHost {
  settings: Settings;
  /** True once a flight has been started (menu offers "Weiterfliegen"). */
  started(): boolean;
  save(): void;
  applyWeather(): void;
  applyTime(): void;
  applyGraphics(): void;
  applyDisplay(): void;
  startFlight(): void;
  resume(): void;
  photoMode(): void;
  bindings(): { action: string; keys: string[] }[];
  /** Full binding table (for the editor). */
  bindingsFull(): Bindings;
  /** Activates and persists a binding table (validated by the input system). */
  applyBindings(b: Bindings): void;
  /** Restores the default bindings and removes the stored override. */
  resetAllBindings(): void;
  currentTimeOfDay(): number;
  /** Debounced: pre-load the terrain around the selected start while the menu is open. */
  preloadStart(): void;
  /** Pause menu: restart the running flight at the place it started from. */
  restart(): void;
  /** First-start onboarding card: shown until dismissed (stored by the host). */
  onboarded(): boolean;
  setOnboarded(): void;
  /** Called when the menu opens: store the live clock so the shown time is the one that gets applied. */
  syncClock(): void;
  /** The running flight as it really is (aircraft, position, statistics), or null without a flight. */
  flight(): FlightSnapshot | null;
  /** Ends the running flight (after the confirmation): back to the title screen state. */
  endFlight(): void;
  /** Touch mode (virtual stick, lever, button bar): the menu then explains the touch controls instead of keys. */
  touchMode(): boolean;
}

type View = 'home' | 'aircraft' | 'start' | 'weather' | 'time' | 'graphics' | 'controls' | 'info';
const TITLES: Record<View, [string, string]> = {
  home: ['Willkommen', ''],
  aircraft: ['Flugzeug', 'Wähle dein Flugzeug'],
  start: ['Startort', 'Flugplatz, Landschaft oder See'],
  weather: ['Wetter', 'Wird sofort angewendet'],
  time: ['Zeit & Datum', 'Tageszeit, Jahreszeit, Zeitraffer'],
  graphics: ['Grafik & Anzeige', 'Qualität, Einheiten, HUD'],
  controls: ['Steuerung', 'Tastenbelegung und Gamepad'],
  info: ['Info', 'Credits und Kurzanleitung'],
};

const SVG_NS = 'http://www.w3.org/2000/svg';
/** Scale drawing of a type (plan and side view at the same scale, scale bar) with the dimensions as caption. See silhouettes.ts. */
function planeSvg(id: AircraftId): HTMLElement {
  const sil = silhouette(id);
  const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string>) => {
    const n = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    return n;
  };
  const svg = el('svg', { class: 'sil', viewBox: `0 0 ${SIL_W} ${SIL_H}`, 'aria-hidden': 'true', focusable: 'false' });
  for (const [cls, paths] of [['top', sil.top], ['side', sil.side], ['bar', [sil.bar]]] as const) {
    const g = el('g', { class: cls });
    for (const d of paths) g.appendChild(el('path', { d }));
    svg.appendChild(g);
  }
  const note = el('text', { x: String(sil.barLabelX), y: String(sil.barLabelY) });
  note.textContent = sil.barLabel;
  svg.appendChild(note);
  // phrasing content only (the figure also sits inside the radio buttons of the aircraft cards)
  return h('span', { class: 'silfig' }, svg, h('span', { class: 'silcap' }, sil.dims));
}

/** Short labels for the start position (equal-width segmented control). */
const MODE_SHORT: Record<StartMode, string> = { ground: 'Boden', approach: 'Anflug', air: 'Luft', cruise: 'FL350' };
/** Arrow keys move through a single-choice group (radio group / listbox) and select, Home/End jump to the ends. */
function arrowSelect(group: HTMLElement, selector: string) {
  group.addEventListener('keydown', (e) => {
    const k = e.key;
    if (k !== 'ArrowDown' && k !== 'ArrowUp' && k !== 'ArrowLeft' && k !== 'ArrowRight' && k !== 'Home' && k !== 'End') return;
    const items = [...group.querySelectorAll<HTMLElement>(selector)];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    const n = k === 'Home' ? 0 : k === 'End' ? items.length - 1 : (i + (k === 'ArrowDown' || k === 'ArrowRight' ? 1 : -1) + items.length) % items.length;
    e.preventDefault(); e.stopPropagation();
    items[n].focus();
    if (n !== i) items[n].click();
  });
}

export class Menu {
  readonly el: HTMLElement;
  private view: View = 'home';
  private nav: HTMLElement;
  private cta: HTMLElement;
  private mainHeader: HTMLElement;
  private body: HTMLElement;
  private footer: HTMLElement;
  private startTab: 'airport' | 'scenic' | 'lake' = 'scenic';
  private _open = false;
  private lastToggle = 0;
  private timeCtl: { set(v: number): void } | null = null;
  private renderedView: View | null = null;
  /** Title screen or pause, and whether the "Flug beenden?" confirmation is open (see menuState.ts). */
  private flow: MenuFlow = MENU_START;
  private shell: HTMLElement;
  private confirmEl: HTMLElement;
  private confirmCancel: HTMLButtonElement;
  /** Element that had the focus before the confirmation opened (gets it back on cancel). */
  private confirmReturn: HTMLElement | null = null;
  /** Quick-time chips of the time panel with their hour, for the live "active" state. */
  private timeChips: { el: HTMLElement; t: number }[] = [];

  constructor(parent: HTMLElement, private host: MenuHost) {
    this.nav = h('nav', { class: 'nav', 'aria-label': 'Menü' });
    this.cta = h('div', { class: 'cta' });
    this.mainHeader = h('header');
    this.body = h('div', { class: 'body' });
    this.footer = h('footer');
    const side = h('div', { class: 'side' },
      h('div', { class: 'brand' }, h('h1', null, 'Flug', h('b', null, 'sim')), h('p', null, 'Schweiz · Alpen · Seen')),
      this.cta, this.nav);
    const main = h('main', { class: 'main' }, this.mainHeader, this.body, this.footer);
    this.shell = h('div', { class: 'shell' }, side, main);
    // Confirmation before a flight is ended: modal alert dialog on top of the menu, focus stays inside.
    this.confirmCancel = h('button', { class: 'btn', type: 'button', on: { click: () => this.answerEnd(false) } }, 'Abbrechen');
    const confirmYes = h('button', { class: 'btn danger', type: 'button', on: { click: () => this.answerEnd(true) } }, 'Flug beenden');
    this.confirmEl = h('div', { class: 'mconfirm', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'mconfirm-title', 'aria-describedby': 'mconfirm-text' },
      h('div', { class: 'box' },
        h('h2', { id: 'mconfirm-title' }, 'Flug beenden?'),
        h('p', { id: 'mconfirm-text' }, 'Der laufende Flug wird beendet und du kehrst ins Hauptmenü zurück. Flugzeit und Flugstrecke werden verworfen.'),
        h('div', { class: 'btns' }, this.confirmCancel, confirmYes)));
    this.confirmEl.addEventListener('keydown', (e) => {
      // focus trap: Tab and the arrow keys cycle through the two buttons only
      if (e.key !== 'Tab' && e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault(); e.stopPropagation();
      (document.activeElement === this.confirmCancel ? confirmYes : this.confirmCancel).focus();
    });
    this.confirmEl.addEventListener('pointerdown', (e) => { if (e.target === this.confirmEl) this.answerEnd(false); });
    this.el = h('div', { class: 'menu', role: 'dialog', 'aria-label': 'Hauptmenü', 'aria-modal': 'true', tabindex: '-1' }, this.shell, this.confirmEl);
    // First in the DOM so the brand <h1> precedes every <h2> of the other layers; stacked on top via z-index (styles: pause/home).
    parent.prepend(this.el);
    this.nav.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const items = [...this.el.querySelectorAll<HTMLElement>('.cta button, .nav button')];
      const i = items.indexOf(document.activeElement as HTMLElement);
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      e.preventDefault();
    });
    this.startTab = host.settings.start.kind;
  }

  get isOpen() { return this._open; }
  /** A sub panel is shown (Esc goes back to home first). */
  get isSub() { return this.view !== 'home'; }

  /** The "Flug beenden?" confirmation is open (Escape closes it first). */
  get isConfirming() { return this.flow.confirmEnd; }

  /** Opens as pause menu while a flight runs (dialog name "Pause"), otherwise as title screen ("Hauptmenü"). */
  open(view: View = 'home') {
    this.host.syncClock();
    this._open = true;
    this.view = view;
    this.startTab = this.host.settings.start.kind; // the start panel opens on the tab of the actual selection
    this.flow = menuStep(this.flow, { type: 'open', started: this.host.started() }).state;
    this.syncConfirm(false);
    this.el.classList.add('open');
    this.render();
    requestAnimationFrame(() => this.el.classList.add('vis'));
    (this.el.querySelector('.cta .primary') as HTMLElement | null)?.focus({ preventScroll: true });
  }
  close() {
    if (!this._open) return;
    this._open = false;
    this.el.classList.remove('vis');
    setTimeout(() => { if (!this._open) this.el.classList.remove('open'); }, 230);
  }
  /** Debounced toggle (the input system and our own Escape handler may both fire). */
  toggle(): boolean {
    const now = performance.now();
    if (now - this.lastToggle < 80) return this._open;
    this.lastToggle = now;
    if (this._open) { if (this.host.started()) this.host.resume(); } else this.open();
    return this._open;
  }
  /** Escape from inside a sub panel goes back to home first. */
  escape() {
    // binding editor first: its dialog, a running key capture or the search text (see controlsPanel)
    if (this._open && this.bindEsc?.()) return;
    const now = performance.now();
    if (now - this.lastToggle < 80) return;
    this.lastToggle = now;
    if (!this._open) { this.open(); return; }
    const asking = this.flow.confirmEnd;
    const r = menuStep(this.flow, { type: 'escape', sub: this.view !== 'home', crashed: this.crashed() });
    this.flow = r.state;
    if (asking) { this.syncConfirm(true); return; }
    if (r.effect === 'back') this.go('home');
    else if (r.effect === 'resume' && this.host.started()) this.host.resume();
  }

  /** "Zum Hauptmenü": asks first, the flight only ends after the confirmation. */
  private requestMain() {
    this.flow = menuStep(this.flow, { type: 'requestMain' }).state;
    this.syncConfirm(true);
  }
  private answerEnd(yes: boolean) {
    const r = menuStep(this.flow, { type: yes ? 'confirmEnd' : 'cancelEnd' });
    this.flow = r.state;
    if (r.effect !== 'endFlight') { this.syncConfirm(true); return; }
    this.syncConfirm(false);
    this.host.endFlight();
    this.view = 'home';
    this.render();
    (this.el.querySelector('.cta .primary') as HTMLElement | null)?.focus({ preventScroll: true });
  }
  /** Shows or hides the confirmation; the menu behind it is inert while it is open. */
  private syncConfirm(restoreFocus: boolean) {
    const on = this.flow.confirmEnd;
    if (on === this.confirmEl.classList.contains('open')) return;
    this.confirmEl.classList.toggle('open', on);
    this.shell.toggleAttribute('inert', on);
    if (on) {
      const a = document.activeElement as HTMLElement | null;
      this.confirmReturn = a && this.el.contains(a) ? a : null;
      this.confirmCancel.focus({ preventScroll: true });
    } else {
      const back = this.confirmReturn;
      this.confirmReturn = null;
      if (restoreFocus) (back?.isConnected ? back : this.el.querySelector<HTMLElement>('.cta .primary'))?.focus({ preventScroll: true });
    }
  }

  /** The paused flight has ended in a crash (no "Weiterfliegen"). */
  private crashed(): boolean { return this.flow.mode === 'pause' && !!this.host.flight()?.crashed; }

  /** Changes the panel. Going back to home returns the focus to the navigation entry the panel was opened from. */
  private go(v: View) {
    const from = this.view;
    this.view = v;
    this.render();
    if (v === 'home' && from !== 'home') this.nav.querySelector<HTMLElement>(`[data-k="nav-${from}"]`)?.focus({ preventScroll: true });
  }

  // ------------------------------------------------------------------ rendering
  /** Rebuilds the panel; nav items are created once and only updated (no focus loss on every click). */
  render() {
    const s = this.host.settings;
    this.host.preloadStart();
    const focusKey = this.focusedKey();
    const viewChanged = this.renderedView !== this.view;
    this.renderedView = this.view;
    this.el.classList.toggle('dock', this.view === 'weather' || this.view === 'time' || this.view === 'graphics');
    clear(this.cta);
    // a pause needs a running flight: without one the menu is always the title screen
    if (this.flow.mode === 'pause' && !this.host.started()) this.flow = MENU_START;
    const screen = menuScreen(this.flow.mode, this.crashed());
    this.el.setAttribute('aria-label', screen.dialogLabel);
    this.el.classList.toggle('paused', this.flow.mode === 'pause');
    const actions: Record<CtaId, () => void> = {
      fly: () => this.host.startFlight(), resume: () => this.host.resume(), restart: () => this.host.restart(),
      photo: () => this.host.photoMode(), mainMenu: () => this.requestMain(),
    };
    screen.cta.forEach((id, i) => this.cta.append(
      h('button', { class: i === 0 ? 'btn primary big' : 'btn', type: 'button', dataset: { k: `cta-${id}` }, on: { click: actions[id] } }, CTA_LABEL[id])));
    const items: [View, string, string][] = [
      ['aircraft', 'Flugzeug', PLANE_NAME[s.aircraft]],
      ['start', 'Startort', this.startShort()],
      ['weather', 'Wetter', this.weatherLabel()],
      ['time', 'Zeit', this.timeSub()],
      ['graphics', 'Grafik', { low: 'Niedrig', medium: 'Mittel', high: 'Hoch', ultra: 'Ultra', custom: 'Eigene' }[s.quality]],
      ['controls', 'Steuerung', ''],
      ['info', 'Info', ''],
    ];
    if (!this.nav.childElementCount) {
      for (const [v, label] of items) {
        this.nav.append(h('button', { type: 'button', dataset: { k: `nav-${v}` }, on: { click: () => this.go(v) } }, label, h('small', null)));
      }
    }
    [...this.nav.children].forEach((btn, i) => {
      const [v, , sub] = items[i];
      btn.setAttribute('aria-current', String(this.view === v));
      btn.querySelector('small')!.textContent = sub;
    });
    // narrow layout: the navigation is a horizontal strip, the active entry is scrolled into view
    if (this.view !== 'home' && this.nav.scrollWidth > this.nav.clientWidth + 1) {
      this.nav.querySelector<HTMLElement>('[aria-current=true]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
    }
    const [t, sub] = this.view === 'home' ? [screen.title, screen.subtitle] : TITLES[this.view];
    clear(this.mainHeader); this.mainHeader.append(h('h2', { tabindex: '-1' }, t), h('span', null, sub));
    const scroll = viewChanged ? 0 : this.body.scrollTop; // a choice inside a panel must not jump back to the top
    clear(this.body); this.timeCtl = null; this.timeChips = [];
    this.body.append(this.panel());
    this.body.scrollTop = scroll;
    clear(this.footer);
    const pause = this.flow.mode === 'pause';
    const selection = `${PLANE_NAME[s.aircraft]} · ${resolveStart(s.start, s.aircraft).label}`;
    this.footer.append(h('span', { class: 'fsel', title: selection }, pause ? `Nächster Flug: ${selection}` : selection),
      this.view === 'home'
        ? h('span', { class: 'keys' }, ...keyNodes(pause ? '{Esc} Weiterfliegen · {M} Karte · {U} HUD · {P} Pause' : 'Im Flug: {Esc} Menü · {M} Karte · {U} HUD · {P} Pause'))
        : h('button', { class: 'btn', type: 'button', dataset: { k: 'back' }, on: { click: () => this.go('home') } }, '‹ Zurück'));
    this.restoreFocus(focusKey, viewChanged);
  }

  /** data-k of the focused control inside the menu, so the same control can get focus again after a re-render. */
  private focusedKey(): string | undefined {
    const a = document.activeElement as HTMLElement | null;
    return a && this.el.contains(a) ? a.dataset.k : undefined;
  }
  private restoreFocus(key: string | undefined, viewChanged: boolean) {
    if (!this.el.classList.contains('open')) return;
    if (viewChanged && this.view !== 'home') { (this.mainHeader.querySelector('h2') as HTMLElement | null)?.focus({ preventScroll: true }); return; }
    if (!key) return;
    const target = this.el.querySelector<HTMLElement>(`[data-k="${CSS.escape(key)}"]`);
    if (target && document.activeElement !== target) target.focus({ preventScroll: true });
  }

  /** Sub line of the "Zeit" entry: live clock and date. */
  private timeSub() { return `${formatClock(this.host.currentTimeOfDay())} · ${formatDate(this.host.settings.dayOfYear)}`; }
  /** Keeps the clock in the navigation and the active quick-time chip in step with the time (slider input and tick). */
  private liveTime() {
    const small = this.nav.querySelector<HTMLElement>('[data-k="nav-time"] small');
    const text = this.timeSub();
    if (small && small.textContent !== text) small.textContent = text;
    if (!this.timeChips.length) return;
    const active = activeTimeChip(this.host.currentTimeOfDay(), this.timeChips.map((c) => c.t));
    this.timeChips.forEach((c, i) => { const v = String(i === active); if (c.el.getAttribute('aria-pressed') !== v) c.el.setAttribute('aria-pressed', v); });
  }
  private weatherLabel() {
    const w = this.host.settings.weather;
    return w.preset === 'custom' ? 'Benutzerdefiniert' : WEATHER_PRESETS.find((p) => p.id === w.preset)?.label ?? '';
  }

  private startShort() {
    const r = resolveStart(this.host.settings.start, this.host.settings.aircraft);
    return r.label.split(' · ')[0].replace(/^LS\w\w /, '');
  }

  private panel(): Node {
    switch (this.view) {
      case 'aircraft': return this.aircraftPanel();
      case 'start': return this.startPanel();
      case 'weather': return this.weatherPanel();
      case 'time': return this.timePanel();
      case 'graphics': return this.graphicsPanel();
      case 'controls': return this.controlsPanel();
      case 'info': return this.infoPanel();
      default: return this.homePanel();
    }
  }

  private homePanel() {
    const s = this.host.settings, u = s.units;
    const facts = (rows: [string, string][]) => h('dl', { class: 'facts' }, ...rows.flatMap(([k, v]) => kv(k, v)));
    const selection: [string, string][] = [
      ['Flugzeug', PLANE_NAME[s.aircraft]],
      ['Startort', resolveStart(s.start, s.aircraft).label],
      ['Wetter', this.weatherLabel()],
      ['Zeit', `${formatClock(this.host.currentTimeOfDay())} Uhr, ${formatDate(s.dayOfYear)}`],
    ];
    const root = h('div', { class: 'home' });
    if (this.flow.mode === 'pause') {
      // (a) Pause: the flight as it really is, clearly apart from the selection for the next flight
      const f = this.host.flight();
      if (f) {
        root.append(h('section', { class: 'hcard now', 'aria-labelledby': 'home-now' },
          h('h3', { id: 'home-now' }, 'Aktueller Flug'),
          h('div', { class: 'hsil' }, planeSvg(f.aircraft)),
          facts([
            ['Flugzeug', PLANE_NAME[f.aircraft]],
            ...(f.crashed ? [['Zustand', 'Abgestürzt'] as [string, string]] : []),
            ['Position', positionText(f.nearest, u, f.onGround)],
            ['Höhe', altitudeText(f, u)],
            ['Geschwindigkeit', speedText(f.ias, u)],
            ['Flugzeit', flightTimeText(f.time)],
            ['Flugstrecke', formatKm(f.distance)],
            ['Gestartet', f.startLabel],
          ])));
      }
      root.append(h('section', { class: 'hcard next', 'aria-labelledby': 'home-next' },
        h('h3', { id: 'home-next' }, 'Auswahl für nächsten Flug'),
        facts(selection),
        h('p', { class: 'note' }, 'Flugzeug und Startort gelten erst für den nächsten Flug. Wetter, Zeit und Grafik wirken sofort auf den laufenden Flug.'),
        h('button', { class: 'btn', type: 'button', dataset: { k: 'home-newflight' }, on: { click: () => this.host.startFlight() } }, 'Neuen Flug mit dieser Auswahl starten')));
      return root;
    }
    // (b) Title screen
    // First steps: open until understood or until the first flight has started, afterwards folded (still available).
    {
      const steps = this.host.touchMode()
        ? [['Fliegen: ', 'Steuerknüppel unten links: ziehen für Höhe und Querruder'],
           ['Schub: ', 'Hebel unten rechts: nach oben mehr, nach unten weniger'],
           ['Tasten: ', 'Leiste für Fahrwerk, Klappen, Bremse und Kamera, ☰ oben links öffnet das Menü']]
        : [['Fliegen: ', '{W}{A}{S}{D} oder Pfeiltasten (Höhe und Querruder)'],
           ['Schub: ', '{Bild ↑} mehr, {Bild ↓} weniger, {F1} Leerlauf'],
           ['Kamera und Karte: ', '{C} wechselt die Ansicht, {M} öffnet die Karte, {Esc} das Menü']];
      const fresh = !this.host.onboarded();
      const box = h('details', { class: 'onboard', open: fresh },
        h('summary', { dataset: { k: 'onboard-sum' } }, h('h3', null, 'So steuerst du')),
        h('ol', null, ...steps.map(([b, t]) => h('li', null, h('b', null, b), ...keyNodes(t)))),
        fresh ? h('button', { class: 'btn primary', type: 'button', dataset: { k: 'onboard-ok' }, on: { click: () => { this.host.setOnboarded(); this.render(); } } }, 'Verstanden') : null);
      root.append(box);
    }
    root.append(
      h('section', { class: 'hcard', 'aria-labelledby': 'home-sel' },
        h('h3', { id: 'home-sel' }, 'Deine Auswahl'),
        h('div', { class: 'hsil' }, planeSvg(s.aircraft)),
        facts(selection)),
      h('p', { class: 'note' }, 'Wähle links ein Thema oder starte direkt mit «Fliegen». Wetter, Zeit und Grafik wirken sofort auf die Szene im Hintergrund.'));
    return root;
  }

  // ---- aircraft
  private aircraftPanel() {
    const s = this.host.settings, u = s.units;
    // single choice: radio group with roving tabindex; the details below each radio are ordinary content
    const grid = h('div', { class: 'grid acgrid', role: 'radiogroup', 'aria-label': 'Flugzeug' });
    arrowSelect(grid, '[role=radio]');
    const infos = AIRCRAFT_INFO as Partial<typeof AIRCRAFT_INFO>;
    const choose = (id: AircraftId) => {
      s.aircraft = id;
      if (s.start.kind === 'lake' && id !== 'c172f') s.start = { kind: 'scenic', id: 'eiger', runway: 0, end: 0, mode: 'air' };
      this.host.save(); this.render();
    };
    const v = (n: number) => `${Math.round(speedValue(n, u))} ${speedUnit(u)}`;
    const pair = (k: string, val: string) => [h('span', { class: 'k' }, k), h('span', { class: 'v' }, val)];
    for (const id of AIRCRAFT_IDS) {
      const i = infos[id];
      if (!i) continue; // not yet provided by the physics agent
      const on = s.aircraft === id;
      const badge = id === 'c172f' ? 'Wasser' : i.hasAfterburner ? 'Nachbrenner' : null;
      // phrasing content only inside the button; name and description are wired up for assistive technology
      const pick = h('button', { class: 'pick', type: 'button', role: 'radio', 'aria-checked': String(on), tabindex: on ? '0' : '-1',
        'aria-labelledby': `ac-name-${id}`, 'aria-describedby': `ac-blurb-${id}`, dataset: { k: `card-${id}` }, on: { click: () => choose(id) } },
        planeSvg(id),
        h('span', { class: 'chead' },
          h('span', { class: 'ct', id: `ac-name-${id}` }, PLANE_NAME[id]),
          badge ? h('span', { class: 'badge' }, badge) : null,
          h('span', { class: 'selmark', 'aria-hidden': 'true' }, '✓ Ausgewählt')),
        h('span', { class: 'cp', id: `ac-blurb-${id}` }, PLANE_BLURB[id]),
        h('span', { class: 'keyvals' },
          ...pair('Reisegeschwindigkeit', v(CRUISE_SPEED[id])),
          ...pair('Anflug', v(i.vapp)),
          ...pair('Höchstgeschwindigkeit Vne', v(i.vne))));
      const card = h('div', { class: 'card ac' + (on ? ' sel' : '') }, pick,
        h('details', { class: 'more' },
          h('summary', null, 'Details'),
          h('dl', null,
            ...kv('Überziehgeschwindigkeit Vs0', v(i.vs0)),
            ...kv('Lastvielfaches', `+${String(i.maxG).replace('.', ',')} / −${String(Math.abs(i.minG)).replace('.', ',')} g`),
            ...kv('Antrieb', i.hasPropeller ? 'Propeller' : 'Strahltriebwerk')),
          h('p', { class: 'legend' }, 'Vne: höchste zulässige Geschwindigkeit, nie überschreiten. Vs0: Mindestfahrt mit Fahrwerk und Klappen, darunter reisst die Strömung ab.')));
      grid.append(card);
    }
    return grid;
  }

  // ---- start
  private startPanel() {
    const s = this.host.settings, u = s.units;
    const root = h('div', { class: 'startp' });
    const tabs = segmented([{ value: 'airport', label: 'Flugplätze' }, { value: 'scenic', label: 'Landschaften' }, { value: 'lake', label: 'Seen' }] as { value: 'airport' | 'scenic' | 'lake'; label: string }[],
      this.startTab, (v) => { this.startTab = v; this.render(); }, 'Startart');
    // the actual selection is always named, whichever tab is shown
    root.append(tabs.el, h('p', { class: 'startsel', role: 'status' }, h('span', null, 'Gewählter Startort: '), h('b', null, resolveStart(s.start, s.aircraft).label)));
    if (this.startTab === 'scenic') {
      const grid = h('div', { class: 'grid', style: 'margin-top:16px' });
      for (const sc of SCENIC_STARTS) {
        grid.append(h('button', { class: 'card', type: 'button', 'aria-pressed': String(s.start.kind === 'scenic' && s.start.id === sc.id), dataset: { k: `scenic-${sc.id}` }, on: { click: () => { s.start = { kind: 'scenic', id: sc.id, runway: 0, end: 0, mode: 'air' }; this.host.save(); this.render(); } } },
          h('strong', { class: 'ct' }, sc.name), h('span', { class: 'cp' }, sc.blurb), h('span', { class: 'cp', style: 'color:var(--dim)' }, `${sc.lat.toFixed(3)}° N, ${sc.lon.toFixed(3)}° O · ${formatElevation(sc.alt, u)}`)));
      }
      root.append(grid);
    } else if (this.startTab === 'lake') {
      const grid = h('div', { class: 'grid', style: 'margin-top:16px' });
      for (const l of LAKE_STARTS) {
        grid.append(h('button', { class: 'card', type: 'button', 'aria-pressed': String(s.start.kind === 'lake' && s.start.id === l.id), dataset: { k: `lake-${l.id}` }, on: { click: () => { s.start = { kind: 'lake', id: l.id, runway: 0, end: 0, mode: 'ground' }; this.host.save(); this.render(); } } },
          h('strong', { class: 'ct' }, l.name), h('span', { class: 'badge' }, 'Wasser'), h('span', { class: 'cp' }, `${formatElevation(l.surface, u)} ü. M. · Motor läuft, Start auf dem Wasser`)));
      }
      root.append(grid);
      if (s.aircraft !== 'c172f') root.append(h('p', { style: 'color:var(--am);margin-top:12px' }, `Hinweis: Für Seestarts wird automatisch die ${PLANE_NAME.c172f} gewählt.`));
    } else {
      const aps = getAirports().filter((a) => airportUsable(a, s.aircraft, s.start.kind === 'airport' ? s.start.mode : 'ground'));
      const chosen = s.start.kind === 'airport';
      const sel = chosen ? aps.find((a) => a.icao === s.start.id) ?? aps[0] : aps[0];
      // listbox with options (roving tabindex, arrow keys select); a row is only marked when an airfield really is the selection
      const list = h('div', { class: 'list', role: 'listbox', 'aria-label': 'Flugplätze' });
      arrowSelect(list, '[role=option]');
      for (const a of aps) {
        const on = a === sel && chosen;
        list.append(h('button', { class: 'li', type: 'button', role: 'option', 'aria-selected': String(on), tabindex: on || (!chosen && a === aps[0]) ? '0' : '-1', dataset: { k: `ap-${a.icao}` },
          on: { click: () => { s.start = { kind: 'airport', id: a.icao, runway: 0, end: 0, mode: s.start.kind === 'airport' ? s.start.mode : 'ground' }; this.host.save(); this.render(); } } },
          h('b', null, a.icao), h('span', null, airportDisplayName(a.icao, a.name)), h('small', null, formatElevation(a.elevation, u))));
      }
      // keep the selected row in view (long list)
      requestAnimationFrame(() => list.querySelector<HTMLElement>('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }));
      const det = h('div', { class: 'startdet' });
      if (!chosen) {
        // the selection is a lake or a landscape: show that, not the runways of an airfield nobody picked
        const lake = s.start.kind === 'lake' ? LAKE_STARTS.find((l) => l.id === s.start.id) : undefined;
        const scenic = s.start.kind === 'scenic' ? SCENIC_STARTS.find((x) => x.id === s.start.id) ?? SCENIC_STARTS[0] : undefined;
        det.append(
          h('h3', { class: 'sect', style: 'margin-top:0' }, lake ? 'Gewählt: Seestart' : 'Gewählt: Landschaft'),
          h('p', { class: 'startname' }, lake ? lake.name : scenic?.name ?? ''),
          h('p', { style: 'color:var(--soft);margin:0' }, lake
            ? `Wasserspiegel ${formatElevation(lake.surface, u)} ü. M. · Start auf dem Wasser mit laufendem Motor.`
            : scenic ? `${scenic.blurb} Start in der Luft auf ${formatElevation(scenic.alt, u)}.` : ''),
          h('p', { style: 'color:var(--dim);font-size:13px;margin-top:14px' }, 'Wähle links einen Flugplatz, um stattdessen von einer Piste zu starten. Piste und Position erscheinen dann hier.'));
        root.append(h('div', { class: 'split', style: 'margin-top:16px' }, list, det));
        return root;
      }
      const cur = s.start;
      det.append(h('h3', { class: 'sect', style: 'margin-top:0' }, `${airportDisplayName(sel.icao, sel.name)} · ${placeNameDe(sel.municipality)} · ${formatElevation(sel.elevation, u)}`), h('h3', { class: 'sect' }, 'Piste'));
      const chips = h('div', { class: 'chips' });
      sel.runways.forEach((rw, ri) => ([0, 1] as const).forEach((ei) => {
        if (!runwayUsable(rw, s.aircraft, cur.mode)) return;
        const on = cur.runway === ri && cur.end === ei;
        chips.append(h('button', { class: 'card', type: 'button', style: 'padding:8px 14px;flex-direction:row;gap:10px;align-items:baseline;height:auto', 'aria-pressed': String(on), dataset: { k: `rw-${ri}-${ei}` },
          on: { click: () => { s.start = { kind: 'airport', id: sel.icao, runway: ri, end: ei, mode: cur.mode }; this.host.save(); this.render(); } } },
          h('b', null, rw.ends[ei].id), h('small', { style: 'color:var(--dim)' }, `${Math.round(rw.length)} m`)));
      }));
      det.append(chips, h('h3', { class: 'sect' }, 'Position'));
      const mode = segmented((['ground', 'approach', 'air', ...(s.aircraft === 'a320' ? ['cruise'] : [])] as StartMode[]).map((m) => ({ value: m, label: MODE_SHORT[m] })), cur.mode,
        (m) => { s.start = { kind: 'airport', id: sel.icao, runway: cur.runway, end: cur.end, mode: m }; this.host.save(); this.render(); }, 'Position');
      det.append(mode.el, h('p', { style: 'color:var(--dim);font-size:13px;margin-top:14px' },
        'Boden: auf der Piste an der Schwelle. Anflug: 5 km vor der Schwelle auf dem 3°-Gleitpfad. Luft: 700 m über der Schwelle in Pistenrichtung.'
        + (s.aircraft === 'a320' ? ' FL350: Reiseflug auf 10 670 m.' : '')));
      root.append(h('div', { class: 'split', style: 'margin-top:16px' }, list, det));
    }
    return root;
  }

  // ---- weather
  private weatherPanel() {
    const s = this.host.settings, w = s.weather, u = s.units;
    const root = h('div');
    const grid = h('div', { class: 'grid' });
    for (const p of WEATHER_PRESETS) {
      grid.append(h('button', { class: 'card', type: 'button', style: 'padding:12px 16px', 'aria-pressed': String(w.preset === p.id),
        on: { click: () => { s.weather = presetParams(p.id as WeatherPresetId); this.host.applyWeather(); this.host.save(); this.render(); } } },
        h('strong', { class: 'ct' }, p.label), h('span', { class: 'cp' }, p.blurb)));
    }
    root.append(grid, h('h3', { class: 'sect' }, 'Feineinstellung'));
    const custom = () => { w.preset = 'custom'; w.snowfall = false; this.host.applyWeather(); this.host.save(); };
    const alt = (m: number) => (u === 'aviation' ? `${Math.round(m * 3.281 / 100) * 100} ft` : `${Math.round(m / 50) * 50} m`);
    const spd = (ms: number) => `${Math.round(speedValue(ms, u))} ${speedUnit(u)}`;
    const sl = (label: string, min: number, max: number, step: number, val: number, fmt: (v: number) => string, set: (v: number) => void) =>
      slider(label, min, max, step, val, fmt, (v) => { set(v); if (w.cloudTop < w.cloudBase + 200) w.cloudTop = w.cloudBase + 200; custom(); }).el;
    root.append(
      sl('Bewölkung', 0, 1, 0.01, w.coverage, (v) => `${Math.round(v * 100)} %`, (v) => (w.coverage = v)),
      sl('Wolkenuntergrenze', 200, 6000, 50, w.cloudBase, alt, (v) => (w.cloudBase = v)),
      sl('Wolkenobergrenze', 400, 9000, 50, w.cloudTop, alt, (v) => (w.cloudTop = v)),
      sl('Windrichtung (aus)', 0, 359, 1, w.windDir, (v) => `${String(Math.round(v)).padStart(3, '0')}°`, (v) => (w.windDir = v)),
      sl('Windgeschwindigkeit', 0, 30, 0.5, w.windSpeed, spd, (v) => (w.windSpeed = v)),
      sl('Sichtweite', 1000, 120000, 500, w.visibility, (v) => (v >= 10000 ? `${Math.round(v / 1000)} km` : `${(v / 1000).toFixed(1)} km`), (v) => (w.visibility = v)),
      sl('Turbulenz', 0, 1, 0.01, w.turbulence, (v) => `${Math.round(v * 100)} %`, (v) => (w.turbulence = v)),
      sl('Niederschlag', 0, 1, 0.01, w.precipitation, (v) => `${Math.round(v * 100)} %`, (v) => (w.precipitation = v)));
    return root;
  }

  // ---- time
  private timePanel() {
    const s = this.host.settings;
    const root = h('div');
    const st = sunTimes(s.dayOfYear);
    const marks = h('div', { class: 'tl' },
      h('i', { style: `left:${(st.sunrise / 24) * 100}%` }), h('i', { style: `left:${(st.sunset / 24) * 100}%` }),
      h('span', { style: `left:${(st.sunrise / 24) * 100}%` }, `↑ ${formatClock(st.sunrise)}`),
      h('span', { style: `left:${(st.sunset / 24) * 100}%` }, `↓ ${formatClock(st.sunset)}`));
    const tod = slider('Tageszeit', 0, 24, 0.05, this.host.currentTimeOfDay(), (v) => formatClock(v), (v) => { s.timeOfDay = v; this.host.applyTime(); this.host.save(); this.liveTime(); }, marks);
    this.timeCtl = tod;
    root.append(tod.el);
    // quick choice: even grid, the chip that matches the clock is marked (aria-pressed, kept live by liveTime)
    const quick = h('div', { class: 'chips quick', role: 'group', 'aria-label': 'Schnellwahl Tageszeit' });
    const q = (label: string, t: number) => {
      const tn = ((t % 24) + 24) % 24;
      const el = h('button', { class: 'chip', type: 'button', 'aria-pressed': 'false', dataset: { k: `tq-${label}` },
        on: { click: () => { s.timeOfDay = tn; this.host.applyTime(); this.host.save(); tod.set(s.timeOfDay); this.liveTime(); } } }, label);
      this.timeChips.push({ el, t: tn });
      return el;
    };
    quick.append(q('Sonnenaufgang', st.sunrise + 0.1), q('Vormittag', 9.5), q('Mittag', 13), q('Abend', st.sunset - 1.5), q('Sonnenuntergang', st.sunset - 0.1), q('Nacht', 0.5));
    root.append(quick);
    this.liveTime();
    const info = h('p', { style: 'color:var(--soft);margin:6px 0 0' });
    const upd = () => { info.textContent = `Schneegrenze ca. ${Math.round(seasonSnowLine(s.dayOfYear) / 50) * 50} m · Schneebedeckung ${Math.round(seasonSnowAmount(s.dayOfYear) * 100)} %`; };
    upd();
    const date = slider('Datum', 1, 365, 1, s.dayOfYear, (v) => formatDate(v), (v) => { s.dayOfYear = Math.round(v); this.host.applyWeather(); this.host.applyTime(); this.host.save(); upd(); this.liveTime(); });
    root.append(date.el, info, h('h3', { class: 'sect' }, 'Zeitraffer'));
    const ts = segmented([{ value: 0, label: 'Stopp' }, { value: 1, label: '1×' }, { value: 10, label: '10×' }, { value: 60, label: '60×' }, { value: 300, label: '300×' }, { value: 1800, label: '1800×' }], s.timeScale,
      (v) => { s.timeScale = v; this.host.applyTime(); this.host.save(); }, 'Zeitraffer');
    root.append(ts.el, h('p', { style: 'color:var(--dim);font-size:13px;margin-top:12px' }, ...keyNodes('Stopp hält die Uhr an, 1× ist Echtzeit. Im Flug ändern {[} und {]} den Zeitraffer.')));
    return root;
  }
  /** Keep the time slider in sync while the panel is visible. */
  tick() {
    if (!this._open) return;
    this.liveTime();
    if (this.view === 'time' && this.timeCtl) this.timeCtl.set(this.host.currentTimeOfDay());
  }

  // ---- graphics
  private graphicsPanel() {
    const s = this.host.settings, g = s.graphics;
    const root = h('div');
    const apply = () => { s.quality = detectQuality(g); this.host.applyGraphics(); this.host.save(); };
    const q = segmented([{ value: 'low', label: 'Niedrig' }, { value: 'medium', label: 'Mittel' }, { value: 'high', label: 'Hoch' }, { value: 'ultra', label: 'Ultra' }] as { value: QualityPreset; label: string }[],
      s.quality, (v) => { if (v !== 'custom') { Object.assign(s.graphics, QUALITY_PRESETS[v]); s.quality = v; this.host.applyGraphics(); this.host.save(); this.render(); } }, 'Qualität');
    root.append(h('h3', { class: 'sect', style: 'margin-top:4px' }, 'Qualität'), q.el, h('h3', { class: 'sect' }, 'Details'),
      slider('Renderauflösung', 0.4, 1.5, 0.05, g.renderScale, (v) => `${Math.round(v * 100)} %`, (v) => { g.renderScale = v; apply(); }).el,
      slider('Geländedetail', 1, 6, 0.1, 7 - g.terrainQuality, (v) => (v >= 5 ? 'Sehr hoch' : v >= 4 ? 'Hoch' : v >= 3 ? 'Mittel' : 'Niedrig'), (v) => { g.terrainQuality = Math.round((7 - v) * 10) / 10; apply(); }).el,
      toggle('Volumetrische Wolken', g.clouds, (v) => { g.clouds = v; apply(); }).el,
      slider('Wolkenqualität (Schritte)', 32, 200, 8, g.cloudSteps, (v) => String(Math.round(v)), (v) => { g.cloudSteps = Math.round(v); apply(); }).el,
      h('div', { class: 'row' }, h('span', { class: 'lbl' }, 'Wolken-Rekonstruktion', h('small', null, 'Schachbrett: weniger = schneller')), segmented([{ value: 4, label: 'Schnell' }, { value: 2, label: 'Mittel' }, { value: 1, label: 'Beste' }], g.cloudChecker, (v) => { g.cloudChecker = v as 1 | 2 | 4; apply(); }, 'Wolken').el, h('span')),
      toggle('Schatten', g.shadows, (v) => { g.shadows = v; apply(); }).el,
      toggle('Umgebungsverdeckung (SSAO)', g.ssao, (v) => { g.ssao = v; apply(); }).el,
      toggle('Bloom', g.bloom, (v) => { g.bloom = v; apply(); }).el,
      toggle('Kantenglättung', g.aa, (v) => { g.aa = v; apply(); }).el,
      h('h3', { class: 'sect' }, 'Anzeige'),
      h('div', { class: 'row' }, h('span', { class: 'lbl' }, 'Einheiten', h('small', null, 'Aviatik: kt, ft, ft/min · Metrisch: km/h, m, m/s')), segmented([{ value: 'aviation', label: 'Aviatik' }, { value: 'metric', label: 'Metrisch' }] as { value: UnitSystem; label: string }[], s.units, (v) => { s.units = v; this.host.applyDisplay(); this.host.save(); }, 'Einheiten').el, h('span')),
      toggle('HUD anzeigen', s.hud, (v) => { s.hud = v; this.host.applyDisplay(); this.host.save(); }, 'Taste U').el,
      ...this.uiScaleRows(),
      slider('HUD-Grösse', 0.8, 1.5, 0.05, s.hudScale, (v) => `${Math.round(v * 100)} %`, (v) => { s.hudScale = v; this.host.applyDisplay(); this.host.save(); }).el,
      slider('HUD-Deckkraft', 0.4, 1, 0.05, s.hudOpacity, (v) => `${Math.round(v * 100)} %`, (v) => { s.hudOpacity = v; this.host.applyDisplay(); this.host.save(); }).el,
      toggle('Kurzanzeige im Cockpit', s.hudCockpitStrip, (v) => { s.hudCockpitStrip = v; this.host.save(); }, 'Geschwindigkeit, Höhe, Kurs unten').el,
      toggle('FPS-Anzeige', s.fps, (v) => { s.fps = v; this.host.applyDisplay(); this.host.save(); }).el);
    return root;
  }

  /**
   * Surface size: «Auto» (follows the window size) or a fixed factor. While the slider is dragged only the number
   * changes; the size is applied on release ('change'), so the control does not move away under the pointer.
   */
  private uiScaleRows(): HTMLElement[] {
    const s = this.host.settings;
    const current = () => resolveUiScale(s.uiScale, window.innerWidth, window.innerHeight);
    const pct = (v: number) => `${Math.round(v * 100)} %`;
    const commit = () => { this.host.applyDisplay(); this.host.save(); };
    const size = slider('Oberflächengrösse', UI_SCALE_MIN, UI_SCALE_MAX, 0.05, snapUiScale(current()), pct, () => { /* applied on release */ });
    const input = size.el.querySelector('input') as HTMLInputElement, out = size.el.querySelector('output') as HTMLElement;
    size.el.querySelector('.lbl')?.append(h('small', null, 'Wird beim Loslassen übernommen'));
    const showAuto = () => { size.set(snapUiScale(current())); out.textContent = `Auto · ${pct(current())}`; };
    const auto = toggle('Oberflächengrösse automatisch', s.uiScale === null, (v) => {
      if (v) { s.uiScale = null; commit(); showAuto(); } else { s.uiScale = snapUiScale(current()); commit(); size.set(s.uiScale); }
    }, 'Passt sich der Fenstergrösse an');
    auto.el.classList.add('uiauto');
    input.addEventListener('change', () => { s.uiScale = snapUiScale(+input.value); auto.set(false); commit(); });
    if (s.uiScale === null) showAuto();
    return [auto.el, size.el];
  }

  // ---- controls
  /** Esc hook of the binding editor: its dialog, a running key capture or the search text go first. True = key used. */
  private bindEsc: (() => boolean) | null = null;
  /** Ends the running binding editor (listeners, dialog, observers) before a new one is built. */
  private bindTeardown: (() => void) | null = null;
  private padChipOff: (() => void) | null = null;

  private controlsPanel() {
    this.bindTeardown?.();
    const root = h('div', { class: 'ctl' });
    root.append(this.padChip(), this.bindingEditor());
    const analog = h('table', { class: 'cols' }, ...GAMEPAD_ANALOG.map(([k, v]) => h('tr', null, h('td', null, k), h('td', { colSpan: 2 }, v))));
    const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    const touchNote = touch ? h('p', { class: 'touchnote' }, 'Touch-Gerät: Virtueller Stick links, Schubregler rechts, Tasten für Fahrwerk, Klappen, Bremse und Kamera.') : null;
    root.append(h('div', { class: 'sect' }, 'Gamepad-Achsen'), analog, ...(touchNote ? [touchNote] : []),
      h('div', { class: 'sect' }, 'Maus'), h('p', { style: 'color:var(--soft)' }, 'Rechte Maustaste ziehen: Umsehen · Mausrad: Zoom · Maus-Steuerknüppel siehe Belegung.'));
    return root;
  }

  /** Gamepad status chip above the editor; follows connect and disconnect while the panel is shown. */
  private padChip(): HTMLElement {
    this.padChipOff?.();
    const text = h('span');
    const chip = h('p', { class: 'padchip', role: 'status' }, h('i', { 'aria-hidden': 'true' }), text);
    const update = () => {
      let pads: Gamepad[] = [];
      try {
        if (typeof navigator !== 'undefined' && navigator.getGamepads) pads = [...navigator.getGamepads()].filter((p): p is Gamepad => !!p && p.connected !== false);
      } catch { /* blocked by a permissions policy */ }
      chip.classList.toggle('on', pads.length > 0);
      text.textContent = pads.length
        ? `Gamepad verbunden: ${padName(pads[0].id)}${pads.length > 1 ? ` (+${pads.length - 1})` : ''}`
        : 'Kein Gamepad erkannt – Controller anschliessen und eine Taste drücken';
    };
    update();
    window.addEventListener('gamepadconnected', update);
    window.addEventListener('gamepaddisconnected', update);
    this.padChipOff = () => {
      window.removeEventListener('gamepadconnected', update);
      window.removeEventListener('gamepaddisconnected', update);
      this.padChipOff = null;
    };
    return chip;
  }

  /**
   * Key binding editor: one row per action (Aktion | Taste 1 | Taste 2 | Gamepad), grouped in the fixed group order.
   * A key cell captures the next key (Esc cancels, Rücktaste / Entf empties the cell); a key that is already in use
   * opens a modal dialog (Tauschen / Ersetzen / Abbrechen, focus on Abbrechen). The editor redraws only its own table, so the scroll
   * position and the focus stay where they are. All rules live in bindingsLogic.ts.
   */
  private bindingEditor(): HTMLElement {
    this.bindTeardown?.();
    const host = this.host;
    let table: Bindings = host.bindingsFull();
    let rows = actionRows(table);
    const cells = new Map<string, HTMLButtonElement>();
    /** Rows edited under the current search text stay visible even if they no longer match it. */
    const pinned = new Set<string>();
    let capture: { btn: HTMLButtonElement; stop(): void } | null = null;
    let dialog: { cancel(): void; close(): void } | null = null;
    let keyEndAt = 0;
    let dead = false;
    const CANCELLED = 'Abgebrochen – nichts geändert.';

    const wrap = h('div', { class: 'bedit' });
    const status = h('p', { class: 'bmsg', role: 'status', 'aria-live': 'polite' });
    const say = (t: string) => { status.textContent = t; };
    const search = h('input', { type: 'search', class: 'bsearch', placeholder: 'Aktion oder Taste suchen', 'aria-label': 'Belegung nach Aktion oder Taste durchsuchen', autocomplete: 'off', dataset: { k: 'bind-search' } });
    search.setAttribute('spellcheck', 'false');
    const count = h('span', { class: 'bcount' });
    const resetAllBtn = h('button', { class: 'chip', type: 'button', dataset: { k: 'bind-reset-all' }, on: { click: () => askResetAll() } }, 'Alle auf Standard');
    const col = (label: string) => h('th', { scope: 'col' }, label);
    const tbl = h('table', { class: 'bind', lang: 'de' },
      h('caption', { class: 'sr-only' }, 'Tastenbelegung: je Aktion zwei Tasten und die Gamepad-Belegung'),
      h('colgroup', null, h('col', { class: 'c-name' }), h('col', { class: 'c-key' }), h('col', { class: 'c-key' }), h('col', { class: 'c-pad' }), h('col', { class: 'c-act' })),
      h('thead', null, h('tr', null, col('Aktion'), col('Taste 1'), col('Taste 2'), col('Gamepad'), h('th', { scope: 'col' }, h('span', { class: 'sr-only' }, 'Zurücksetzen')))));
    const empty = h('p', { class: 'bempty', role: 'status' }, 'Keine Treffer');

    const cellKey = (r: ActionRow, slot: SlotIndex) => `bk-${slot}-${r.actionKey}`;
    const focusCell = (k: string) => { (cells.get(k) ?? search).focus({ preventScroll: true }); };

    // ---------------------------------------------------------------- table
    const keyBtn = (r: ActionRow, slot: SlotIndex): HTMLButtonElement => {
      const s = r.slots[slot];
      const text = h('span', null, s ? s.label : '—');
      const more = slot === 1 && r.extra.length
        ? h('span', { class: 'bmore', title: `Weitere Tasten: ${r.extra.map((e) => e.label).join(', ')}` }, `+${r.extra.length}`) : null;
      const btn: HTMLButtonElement = h('button', {
        class: 'bkey' + (s ? '' : ' none'), type: 'button', dataset: { k: cellKey(r, slot) },
        'aria-label': `${r.label}, Taste ${slot + 1}: ${s ? spokenKey(s.label) : 'nicht belegt'}. Ändern`,
        on: { click: (e: MouseEvent) => {
          if (capture?.btn === btn) { cancelCapture(); return; }
          // the key press that just ended a capture must not start the next one (Space / Enter act on key-up)
          if (e.detail === 0 && performance.now() - keyEndAt < 300) return;
          startCapture(r, slot, btn, text);
        } },
      }, text, more);
      cells.set(cellKey(r, slot), btn);
      return btn;
    };
    const rowEl = (r: ActionRow) => h('tr', { class: 'brow' },
      h('th', { scope: 'row', class: 'bname' }, r.label),
      h('td', null, keyBtn(r, 0)),
      h('td', null, keyBtn(r, 1)),
      h('td', { class: 'bpad' + (r.pad.length ? '' : ' none') },
        ...(r.pad.length
          ? r.pad.flatMap((p, i) => [...(i ? [h('span', { class: 'bsep', 'aria-hidden': 'true' }, ' · ')] : []), h('kbd', null, p), ...(i < r.pad.length - 1 ? [h('span', { class: 'sr-only' }, ', ')] : [])])
          : [h('span', { class: 'bnone', 'aria-label': 'kein Gamepad-Knopf' }, '—')])),
      h('td', { class: 'bact' }, h('button', {
        class: 'bstd', type: 'button', disabled: r.isDefault, dataset: { k: `bs-${r.actionKey}` },
        'aria-label': `${r.label}: auf Standard zurücksetzen`,
        title: r.isDefault ? 'Entspricht bereits dem Standard' : 'Standardtasten dieser Aktion wiederherstellen',
        on: { click: () => askReset(r) },
      }, 'Standard')));

    const draw = () => {
      for (const tb of [...tbl.tBodies]) tb.remove();
      cells.clear();
      const hit = new Set(filterActionRows(rows, search.value).map((r) => r.actionKey));
      const shown = rows.filter((r) => hit.has(r.actionKey) || pinned.has(r.actionKey));
      for (const g of groupActionRows(shown)) {
        const body = h('tbody', null, h('tr', { class: 'bgrp' }, h('th', { colSpan: 5, scope: 'rowgroup' }, g.name)));
        for (const r of g.rows) body.append(rowEl(r));
        tbl.append(body);
      }
      tbl.hidden = shown.length === 0;
      empty.hidden = shown.length > 0;
      count.textContent = shown.length === rows.length ? `${rows.length} Aktionen` : `${shown.length} von ${rows.length} Aktionen`;
      resetAllBtn.disabled = rows.every((r) => r.isDefault);
      resetAllBtn.title = resetAllBtn.disabled ? 'Alle Belegungen entsprechen dem Standard' : 'Alle Belegungen auf den Standard zurücksetzen';
    };

    /** Activates a new table (persisted by the input system), then redraws from what is really active. */
    const commit = (next: Bindings, msg: string, focusKey?: string, touched: ActionRow[] = []) => {
      if (next !== table) host.applyBindings(next);
      table = host.bindingsFull();
      rows = actionRows(table);
      if (search.value.trim()) for (const r of touched) pinned.add(r.actionKey);
      draw();
      say(msg);
      if (focusKey) focusCell(focusKey);
    };

    // ---------------------------------------------------------------- key capture
    const cancelCapture = (refocus = true): boolean => {
      const c = capture;
      if (!c) return false;
      c.stop();
      say(CANCELLED);
      if (refocus) c.btn.focus({ preventScroll: true });
      return true;
    };
    /** Swallows the key-up of the key that ended a capture, so it cannot click the focused cell again. */
    const swallowKeyUp = (code: string) => {
      const off = () => window.removeEventListener('keyup', onUp, true);
      const onUp = (e: KeyboardEvent) => { if (e.code !== code) return; e.preventDefault(); e.stopImmediatePropagation(); off(); };
      window.addEventListener('keyup', onUp, true);
      setTimeout(off, 1500);
    };
    const startCapture = (r: ActionRow, slot: SlotIndex, btn: HTMLButtonElement, text: HTMLElement) => {
      capture?.stop();
      const idle = text.textContent ?? '';
      const k = cellKey(r, slot);
      // same cell size as before: the prompt is clipped with an ellipsis if the column is narrow
      const show = (e?: KeyboardEvent) => { const m = e ? modsLabel(heldMods(e)) : ''; text.textContent = m ? `${m} + …` : 'Taste drücken …'; };
      const onKey = (e: KeyboardEvent) => {
        e.preventDefault(); e.stopImmediatePropagation();
        const c = captureKey(e);
        if (c.kind === 'ignore') { show(e); return; }
        swallowKeyUp(e.code);
        stop();
        keyEndAt = performance.now();
        if (c.kind === 'cancel') { say(CANCELLED); btn.focus({ preventScroll: true }); }
        else if (c.kind === 'clear') commit(clearSlot(table, r.action, slot), r.slots[slot] ? `${r.label}: Taste ${slot + 1} entfernt.` : `${r.label}: Taste ${slot + 1} ist bereits leer.`, k, [r]);
        else assign(r, slot, c.code, c.mods);
      };
      const onKeyUp = (e: KeyboardEvent) => { e.preventDefault(); e.stopImmediatePropagation(); show(e); };
      const onPointer = (e: Event) => { if (!btn.contains(e.target as Node)) cancelCapture(false); };
      const onBlur = () => { cancelCapture(false); };
      const stop = () => {
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('keyup', onKeyUp, true);
        window.removeEventListener('pointerdown', onPointer, true);
        window.removeEventListener('blur', onBlur);
        btn.classList.remove('cap');
        btn.removeAttribute('aria-pressed');
        text.textContent = idle;
        capture = null;
      };
      btn.classList.add('cap');
      btn.setAttribute('aria-pressed', 'true');
      show();
      say(`${r.label}, Taste ${slot + 1}: Taste drücken. Esc bricht ab, Rücktaste oder Entf leert die Zelle.`);
      window.addEventListener('keydown', onKey, true);
      window.addEventListener('keyup', onKeyUp, true);
      window.addEventListener('pointerdown', onPointer, true);
      window.addEventListener('blur', onBlur);
      capture = { btn, stop };
    };

    // ---------------------------------------------------------------- assigning, conflicts, reset
    const assign = (r: ActionRow, slot: SlotIndex, code: string, mods: Modifier[]) => {
      const k = cellKey(r, slot);
      const kl = keyLabel(code, mods);
      const plan = planAssign(table, r.action, slot, code, mods);
      if (plan.kind === 'unchanged') { say(`${r.label}: «${kl}» ist hier bereits eingetragen.`); focusCell(k); return; }
      if (plan.kind !== 'conflict') { commit(applyAssign(table, r.action, slot, code, mods), `Gespeichert: ${r.label} – ${kl}.`, k, [r]); return; }
      const others = rows.filter((x) => plan.conflicts.some((c) => c.actionKey === x.actionKey));
      const names = listDe(plan.conflicts.map((c) => `«${c.label}»`));
      const lose = plan.conflicts.length > 1 ? 'verlieren' : 'verliert';
      const prev = plan.previous;
      openDialog({
        title: 'Taste bereits belegt',
        lines: [
          `«${kl}» ist bereits mit ${names} belegt.`,
          `Ersetzen: ${names} ${lose} diese Taste und ${plan.conflicts.length > 1 ? 'bleiben' : 'bleibt'} ohne sie in der Liste.`,
          plan.canSwap && prev ? `Tauschen: ${names} erhält dafür «${prev.label}».` : 'Tauschen ist hier nicht möglich (die Zelle ist leer oder mehrere Aktionen sind betroffen).',
        ],
        buttons: [
          // order: the harmless swap first, the destructive replace second; the focus starts on «Abbrechen»
          { label: 'Tauschen', primary: plan.canSwap, disabled: !plan.canSwap, run: () => commit(applyAssign(table, r.action, slot, code, mods, 'swap'), `Getauscht: ${r.label} – ${kl}, ${names} – ${prev?.label ?? '—'}.`, k, [r, ...others]) },
          { label: 'Ersetzen', run: () => commit(applyAssign(table, r.action, slot, code, mods, 'replace'), `Ersetzt: ${r.label} – ${kl}. ${names} ${lose} diese Taste.`, k, [r, ...others]) },
          { label: 'Abbrechen' },
        ],
        onCancel: () => { say(CANCELLED); focusCell(k); },
      });
    };
    const askReset = (r: ActionRow) => {
      capture?.stop();
      const plan = planReset(table, r.action);
      const k = cellKey(r, 0);
      const keys = plan.keys.length ? listDe(plan.keys.map((x) => `«${x.label}»`)) : 'keine Taste';
      const others = rows.filter((x) => plan.displaced.some((c) => c.actionKey === x.actionKey));
      const run = () => commit(resetActionDefault(table, r.action), `${r.label}: Standard wiederhergestellt (${keys}).`, k, [r, ...others]);
      if (!plan.displaced.length) { run(); return; }
      const names = listDe(plan.displaced.map((c) => `«${c.label}»`));
      const many = plan.displaced.length > 1;
      openDialog({
        title: 'Standardtaste bereits belegt',
        lines: [
          `Der Standard für «${r.label}» ist ${keys}. Davon ist mindestens eine Taste bereits mit ${names} belegt.`,
          `Ersetzen: ${names} ${many ? 'verlieren' : 'verliert'} diese Taste und ${many ? 'bleiben' : 'bleibt'} ohne sie in der Liste.`,
        ],
        buttons: [{ label: 'Ersetzen', run }, { label: 'Abbrechen' }],
        onCancel: () => { say(CANCELLED); focusCell(`bs-${r.actionKey}`); },
      });
    };
    const askResetAll = () => {
      capture?.stop();
      openDialog({
        title: 'Alle auf Standard zurücksetzen?',
        lines: ['Alle Tasten werden auf die Standardbelegung zurückgesetzt.', 'Eigene Belegungen gehen dabei verloren.'],
        buttons: [
          { label: 'Zurücksetzen', run: () => { host.resetAllBindings(); pinned.clear(); commit(table, 'Standardbelegung wiederhergestellt.'); search.focus({ preventScroll: true }); } },
          { label: 'Abbrechen' },
        ],
        onCancel: () => { say(CANCELLED); resetAllBtn.focus({ preventScroll: true }); },
      });
    };

    // ---------------------------------------------------------------- modal dialog (focus trap; the focus starts on
    // «Abbrechen», never on the destructive option, so a stray Enter / Space changes nothing)
    const openDialog = (o: { title: string; lines: string[]; buttons: { label: string; primary?: boolean; disabled?: boolean; run?: () => void }[]; onCancel: () => void }) => {
      dialog?.close();
      capture?.stop();
      const close = () => { veil.remove(); this.el.removeEventListener('focusin', keepFocus); dialog = null; };
      const cancel = () => { close(); o.onCancel(); };
      const btns = o.buttons.map((b) => h('button', {
        class: 'btn' + (b.primary ? ' primary' : ''), type: 'button', disabled: !!b.disabled,
        on: { click: () => { close(); if (b.run) b.run(); else o.onCancel(); } },
      }, b.label));
      const box = h('div', { class: 'bdlg-box', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'bdlg-title', 'aria-describedby': 'bdlg-desc' },
        h('h3', { id: 'bdlg-title' }, o.title),
        h('div', { id: 'bdlg-desc' }, ...o.lines.map((l) => h('p', null, l))),
        h('div', { class: 'bdlg-btns' }, ...btns));
      const veil: HTMLElement = h('div', { class: 'bdlg', on: { pointerdown: (e: Event) => { if (e.target === veil) { e.preventDefault(); cancel(); } } } }, box);
      const enabled = () => btns.filter((b) => !b.disabled);
      const safe = () => btns[o.buttons.findIndex((b) => !b.run && !b.disabled)] ?? enabled()[0];
      const keepFocus = (e: Event) => { if (!veil.contains(e.target as Node)) safe()?.focus({ preventScroll: true }); };
      veil.addEventListener('keydown', (e) => {
        const step = e.key === 'Tab' ? (e.shiftKey ? -1 : 1) : e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
        if (!step) return;
        e.preventDefault(); e.stopPropagation();
        const list = enabled();
        const i = list.indexOf(document.activeElement as HTMLButtonElement);
        list[(i + step + list.length) % list.length]?.focus({ preventScroll: true });
      });
      this.el.append(veil);
      this.el.addEventListener('focusin', keepFocus);
      dialog = { cancel, close };
      safe()?.focus({ preventScroll: true });
    };

    // ---------------------------------------------------------------- wiring
    search.addEventListener('input', () => { capture?.stop(); pinned.clear(); draw(); });
    const esc = () => {
      if (dialog) { dialog.cancel(); return true; }
      if (capture) return cancelCapture();
      if (search.value) { search.value = ''; pinned.clear(); draw(); say('Suche geleert.'); search.focus({ preventScroll: true }); return true; }
      return false;
    };
    const teardown = () => {
      if (dead) return;
      dead = true;
      capture?.stop();
      dialog?.close();
      obs?.disconnect();
      this.padChipOff?.();
      if (this.bindEsc === esc) this.bindEsc = null;
      if (this.bindTeardown === teardown) this.bindTeardown = null;
    };
    // the editor ends when its panel is replaced or the menu closes
    const obs = typeof MutationObserver !== 'undefined' ? new MutationObserver(() => { if (!wrap.isConnected || !this._open) teardown(); }) : null;
    obs?.observe(this.body, { childList: true });
    obs?.observe(this.el, { attributes: true, attributeFilter: ['class'] });
    this.bindEsc = esc;
    this.bindTeardown = teardown;

    draw();
    wrap.append(
      h('div', { class: 'bhead' }, search, count, resetAllBtn),
      h('p', { class: 'bhelp' }, 'Zelle anklicken und Taste drücken, auch mit Strg, Alt oder Umschalt. Esc bricht ab, Rücktaste oder Entf leert die Zelle. Die Suche nach «unbelegt» zeigt Aktionen ohne Taste.'),
      status, tbl, empty);
    return wrap;
  }

  // ---- info
  private infoPanel() {
    return h('div', { class: 'hero', style: 'max-width:70ch' },
      h('h3', { class: 'lead' }, 'Flugsimulator Schweiz'),
      h('div', null, 'Geodaten © swisstopo (Terrain, Orthofoto, Vektorkarte, 3D-Gebäude). Flugplatzdaten: OurAirports (Public Domain), nicht AIP-geprüft.'),
      h('div', null, 'Nur zur Unterhaltung. Nicht für die reale Flugplanung oder Navigation verwenden.'),
      h('h3', { class: 'sect', style: 'margin:0' }, 'Kurzanleitung'),
      h('table', { class: 'keytable' },
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Taste'), h('th', { scope: 'col' }, 'Funktion'))),
        h('tbody', null, ...([
          ['{W}{A}{S}{D} oder Pfeiltasten', 'Höhen- und Querruder'],
          ['{Q} {E}', 'Seitenruder'],
          ['{Bild ↑} {Bild ↓}', 'Schub mehr / weniger'],
          ['{G}', 'Fahrwerk'],
          ['{F} {V}', 'Klappen'],
          ['{B} oder {Leertaste}', 'Bremse'],
          ['{C}', 'Kamera wechseln'],
          ['{M}', 'Karte (klein, gross, aus)'],
          ['{U}', 'HUD ein/aus (zweimal schnell: Fotomodus)'],
          ['{P}', 'Pause'],
          ['{Tab}', 'Flugzeug wechseln'],
          ['{Umschalt}+{Rücktaste}', 'Neustart am Startpunkt'],
          ['{[} {]}', 'Zeitraffer langsamer / schneller'],
          ['{Esc}', 'Menü'],
        ] as [string, string][]).map(([k, f]) => h('tr', null, h('td', null, ...keyNodes(k)), h('td', null, f))))),
      h('div', null, 'Standardbelegung. Die vollständige und änderbare Belegung steht unter «Steuerung».'));
  }
}

function kv(k: string, v: string): Node[] { return [h('dt', null, k), h('dd', null, v)]; }
