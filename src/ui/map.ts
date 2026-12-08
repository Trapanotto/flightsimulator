// Moving map: small corner map / large map, canvas 2D, layers from the vector tile service.
// Pure logic (search, markers, zoom math, popover options) lives in mapLogic.ts.
import type { Engine } from '../engine/engine';
import { wgs84ToWorld } from '../core/geo';
import { PLAYER_SERVICE, type AircraftId, type PlayerService } from '../sim/types';
import type { VectorTileService } from '../world/vector/service';
import type { LineSet, PointSet, PolygonSet, VectorTile } from '../world/vector/types';
import { h } from './dom';
import { placeLabels, screenToWorld, worldToScreen, type LabelBox, type MapView } from './mapMath';
import {
  KIND_LABEL, LEGEND_KEY, buildTargets, followStateForMode, keyTriggersEvent, legendOpen, smallMapLabelsVisible, clampMpp, formatElevation, formatScale, layoutMarkerLabels, localPoint, markerLabelText, markerLabelsVisible,
  modeOptions, moveActive, panView, pickMarker, pinchView, runwayOptions, scaleBar, searchTargets, startChoice, startPopover, surfaceLabel,
  targetTitle, visibleMarkers, wheelZoomFactor, zoomView,
  type MapTarget, type MapTargetKind, type RunwayOption, type ScreenMarker,
} from './mapLogic';
import { LAKE_STARTS, SCENIC_STARTS, getAirports, type Airport } from './spawn';
import type { MapMode, StartChoice } from './settings';
import type { UnitSystem } from './units';
import type { Bindings } from '../input/bindings';

interface Label { x: number; z: number; text: string; kind: 'city' | 'town' | 'village' | 'peak' | 'apt'; prio: number }
interface Style { fill?: string; stroke?: string; width?: number; dash?: number[] }

export interface MapHooks {
  teleport(x: number, z: number): void;
  setMode(m: MapMode): void;
  trackUp(): boolean;
  setTrackUp(v: boolean): void;
  units(): UnitSystem;
  /** Start the flight at the chosen start (airport runway, lake or scenic start; same start logic as the menu). */
  startAt(c: StartChoice): void;
  aircraft(): AircraftId;
  /** Current key bindings: the large map closes with the key bound to "Karte" (falls back to M without this hook). */
  bindings?(): Bindings;
}

/** Marker hit radius in screen pixels (mouse / touch). */
const MARKER_HIT_PX = 14;
const MARKER_HIT_TOUCH_PX = 24;
/** Marker colours (also used by the legend). */
const MARKER_COLOR: Record<MapTargetKind, string> = { airport: '#ffd166', lake: '#3bb8e0', scenic: '#5ff0a0' };
const MARKER_EDGE = 'rgba(4,8,14,.9)';
/** Other traffic: small pink dots, clearly different from the amber airport markers. */
const TRAFFIC_COLOR = '#ff9de1';
const SVG_NS = 'http://www.w3.org/2000/svg';
const RESULTS_ID = 'fsmap-results';
const POP_TITLE_ID = 'fsmap-pop-title';
const LEGEND_BODY_ID = 'fsmap-legend';
let uid = 0;

interface MarkerLayout { markers: ScreenMarker[]; labels: (LabelBox | null)[]; texts: string[] }

export class MapSystem {
  readonly el: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private cache: HTMLCanvasElement = document.createElement('canvas');
  private cctx = this.cache.getContext('2d')!;
  private cacheView: MapView | null = null;
  private cacheStamp = 0; private cacheTiles = -1; private cacheAt = 0;
  private labels: Label[] = [];
  private mode: MapMode = 'off';
  private mppSmall = 32; private mppLarge = 70;
  private follow = true; private panX = 0; private panZ = 0;
  private trail: number[] = [];
  private lastReq = 0; private lastDraw = 0;
  private w = 1; private hgt = 1; private dpr = 1;
  /** Height of the top bar (px): the compass is drawn below it. */
  private barH = 44;
  // pointer gestures (large map): one pointer drags, two pointers pinch
  private pointers = new Map<number, [number, number]>();
  private drag: { id: number; x: number; y: number; v0: MapView; moved: boolean } | null = null;
  private pinch: { a: number; b: number; a0: [number, number]; b0: [number, number]; v0: MapView } | null = null;
  private hover: [number, number] | null = null;
  private airports: Airport[] = getAirports();
  private targets: MapTarget[] = buildTargets(this.airports, LAKE_STARTS, SCENIC_STARTS, (lon, lat) => wgs84ToWorld(lon, lat, 0));
  private confirmEl: HTMLElement; private confirmText: HTMLElement; private confirmOk: HTMLButtonElement; private pending: [number, number] | null = null;
  private trackBtn: HTMLButtonElement; private centerBtn: HTMLButtonElement; private barEl: HTMLElement;
  private search: HTMLInputElement; private resultsEl: HTMLElement; private emptyEl: HTMLElement;
  private popEl: HTMLElement; private popTitle: HTMLElement; private popSub: HTMLElement; private popBody: HTMLElement; private popClose: HTMLButtonElement;
  /** Search state: shown hits, keyboard-active hit (-1 = none), "Keine Treffer" shown. */
  private results: MapTarget[] = []; private active = -1; private noHits = false;
  private readonly optPrefix = `fsmap-opt-${++uid}-`;
  /** Target whose start popover is open, and the selected runway chip. */
  private legendBtn!: HTMLButtonElement; private legendBody!: HTMLElement; private legendShown = true;
  private popTarget: MapTarget | null = null;
  private popRunway = -1;

  constructor(private root: HTMLElement, private engine: Engine, private hooks: MapHooks) {
    this.canvas = h('canvas', { 'aria-label': 'Karte' });
    this.ctx = this.canvas.getContext('2d')!;
    this.trackBtn = h('button', { class: 'chip mbtn', type: 'button', title: 'Kartenausrichtung umschalten', on: { click: () => { hooks.setTrackUp(!hooks.trackUp()); this.updateButtons(); this.cacheStamp = 0; } } });
    this.centerBtn = h('button', { class: 'chip mbtn', type: 'button', title: 'Karte wieder auf das Flugzeug zentrieren', on: { click: () => { this.follow = true; this.updateButtons(); } } }, 'Zentrieren');

    // teleport confirmation
    this.confirmText = h('div');
    this.confirmOk = h('button', { class: 'btn primary', type: 'button', on: { click: () => { const p = this.pending; this.closeConfirm(); if (p) { this.hooks.teleport(p[0], p[1]); this.trail.length = 0; } } } }, 'Teleportieren');
    this.confirmEl = h('div', { class: 'confirm', role: 'dialog', 'aria-label': 'Teleport bestätigen', on: { pointerdown: (e: Event) => { if (e.target === this.confirmEl) this.closeConfirm(true); } } },
      h('div', { class: 'box' }, this.confirmText,
        h('div', { class: 'btns' },
          h('button', { class: 'btn', type: 'button', on: { click: () => this.closeConfirm(true) } }, 'Abbrechen'),
          this.confirmOk)));

    // search: combobox with a listbox of hits (airports, lakes, scenic starts)
    this.search = h('input', {
      type: 'search', class: 'msearch', placeholder: 'Flugplatz, ICAO, See oder Szenerie suchen', 'aria-label': 'Flugplatz, See oder Szenerie suchen',
      role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': RESULTS_ID, autocomplete: 'off',
      on: { input: () => this.renderResults(), keydown: (e: Event) => this.onSearchKey(e as KeyboardEvent) },
    });
    this.search.setAttribute('spellcheck', 'false');
    this.resultsEl = h('div', { class: 'mres', id: RESULTS_ID, role: 'listbox', 'aria-label': 'Suchtreffer' });
    this.emptyEl = h('div', { class: 'mres-empty', role: 'status' });
    const searchWrap = h('div', { class: 'msearchw' }, this.search, this.resultsEl, this.emptyEl);

    // start popover
    this.popTitle = h('b', { id: POP_TITLE_ID });
    this.popSub = h('small', null);
    this.popBody = h('div', { class: 'mpopbody' });
    this.popClose = h('button', { class: 'mclose', type: 'button', 'aria-label': 'Startoptionen schliessen', on: { click: () => this.closePop(true) } }, '✕');
    this.popEl = h('div', { class: 'mpop', role: 'dialog', 'aria-labelledby': POP_TITLE_ID },
      h('div', { class: 'mpophead' }, h('div', { class: 'mpoptitle' }, this.popTitle, this.popSub), this.popClose),
      this.popBody);
    this.popEl.hidden = true;

    const zoomEl = h('div', { class: 'mzoom', role: 'group', 'aria-label': 'Zoom' },
      h('button', { class: 'mzbtn', type: 'button', 'aria-label': 'Hineinzoomen', title: 'Hineinzoomen (+)', on: { click: () => this.zoomCentre(1 / 1.5) } }, '+'),
      h('button', { class: 'mzbtn', type: 'button', 'aria-label': 'Herauszoomen', title: 'Herauszoomen (−)', on: { click: () => this.zoomCentre(1.5) } }, '−'));
    // legend: collapsible (it covers a fair bit of map), the choice is remembered
    this.legendBody = h('div', { class: 'mlgbody', id: LEGEND_BODY_ID },
      h('div', { class: 'mlg' }, legendIcon('airport'), 'Flugplatz'),
      h('div', { class: 'mlg' }, legendIcon('lake'), 'Seestart (Amphibium)'),
      h('div', { class: 'mlg' }, legendIcon('scenic'), 'Szenerie-Start'),
      h('div', { class: 'mlg' }, legendIcon('me'), 'Eigene Position und Kurs'),
      h('div', { class: 'mlg' }, legendIcon('traffic'), 'Anderer Verkehr'),
      h('div', { class: 'mhint' }, 'Marker anklicken: Hier starten', h('br'), 'Klick auf die Karte: Teleport', h('br'), 'Ziehen: Verschieben · Mausrad oder zwei Finger: Zoom'));
    this.legendBtn = h('button', { class: 'mlgbtn', type: 'button', 'aria-controls': LEGEND_BODY_ID,
      on: { click: () => { this.setLegend(!this.legendShown, true); } } },
      h('span', null, 'Legende'), h('span', { class: 'mlgarrow', 'aria-hidden': 'true' }));
    const legend = h('div', { class: 'mlegend' }, this.legendBtn, this.legendBody);
    this.setLegend(legendOpen(readStore(LEGEND_KEY), window.innerWidth, window.innerHeight), false);
    this.barEl = h('div', { class: 'bar' }, searchWrap, h('span', { class: 'mgap' }), this.trackBtn, this.centerBtn,
      h('button', { class: 'chip mbtn', type: 'button', 'aria-label': 'Grosse Karte schliessen', on: { click: () => hooks.setMode('small') } }, 'Schliessen ✕'));
    this.el = h('div', { class: 'map small', role: 'region', 'aria-label': 'Karte', tabindex: '-1' },
      this.canvas, this.barEl, zoomEl, legend, this.popEl, this.confirmEl);
    root.appendChild(this.el);

    this.canvas.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    this.canvas.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    this.canvas.addEventListener('pointermove', (e) => this.onPointerMove(e));
    this.canvas.addEventListener('pointerup', (e) => this.onPointerUp(e, true));
    this.canvas.addEventListener('pointercancel', (e) => this.onPointerUp(e, false));
    this.canvas.addEventListener('pointerleave', () => { this.hover = null; });
    this.canvas.addEventListener('dblclick', () => { if (this.mode === 'small') this.hooks.setMode('large'); });
    this.el.addEventListener('keydown', (e) => this.onMapKey(e));
    this.updateButtons();
  }

  private player() { return this.engine.services.get(PLAYER_SERVICE) as PlayerService | undefined; }
  private vec() { return this.engine.services.get('vector') as VectorTileService | undefined; }
  private get mpp() { return this.mode === 'large' ? this.mppLarge : this.mppSmall; }

  /** Opens / collapses the legend; `store` remembers an explicit choice of the user. */
  private setLegend(open: boolean, store: boolean) {
    this.legendShown = open;
    this.legendBody.hidden = !open;
    this.legendBtn.setAttribute('aria-expanded', String(open));
    this.legendBtn.title = open ? 'Legende einklappen' : 'Legende anzeigen';
    this.legendBtn.parentElement?.classList.toggle('shut', !open);
    if (store) writeStore(LEGEND_KEY, open ? '1' : '0');
  }
  /** The key bound to "Karte" (default M) closes the large map; the input system ignores keys inside dialogs. */
  private isMapKey(e: KeyboardEvent): boolean {
    const b = this.hooks.bindings?.();
    if (b && Object.keys(b).length) return keyTriggersEvent(b, e, 'map');
    return e.code === 'KeyM' && !e.ctrlKey && !e.altKey && !e.metaKey;
  }

  private updateButtons() {
    const up = this.hooks.trackUp();
    this.trackBtn.textContent = up ? 'Kurs oben' : 'Norden oben';
    this.trackBtn.setAttribute('aria-label', `Kartenausrichtung: ${up ? 'Kurs oben' : 'Norden oben'}. Umschalten.`);
    this.centerBtn.style.display = this.follow ? 'none' : '';
  }

  /** Free view (large map): takes over zoom and centre and ends the follow mode. */
  private applyView(nv: MapView) {
    this.mppLarge = nv.mpp; this.panX = nv.cx; this.panZ = nv.cz;
    if (this.follow) { this.follow = false; this.updateButtons(); }
  }

  // -------------------------------------------------------------------------- pointer, wheel, keyboard
  /** Event position in canvas layout pixels (independent of the UI zoom). */
  private local(e: { clientX: number; clientY: number }): [number, number] {
    return localPoint(e.clientX, e.clientY, this.canvas.getBoundingClientRect(), this.canvas.clientWidth, this.canvas.clientHeight);
  }

  private onWheel(e: WheelEvent) {
    e.preventDefault(); e.stopPropagation();
    const v = this.currentView(); if (!v) return;
    const f = wheelZoomFactor(e.deltaY, e.deltaMode, e.ctrlKey);
    if (this.mode !== 'large') { this.mppSmall = clampMpp(v.mpp * f); return; }
    const [sx, sy] = this.local(e);
    const nv = zoomView(v, sx, sy, f);
    if (nv.mpp !== v.mpp) this.applyView(nv); // zoom about the cursor: the map point under it stays put
  }

  private onPointerDown(e: PointerEvent) {
    if (this.mode !== 'large') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    this.closeResults();
    const v = this.currentView(); if (!v) return;
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    const pt = this.local(e);
    this.pointers.set(e.pointerId, pt);
    if (this.pointers.size === 1) {
      this.drag = { id: e.pointerId, x: pt[0], y: pt[1], v0: v, moved: false };
    } else if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.keys()];
      this.pinch = { a, b, a0: this.pointers.get(a)!, b0: this.pointers.get(b)!, v0: v };
      this.drag = null;
    }
  }

  private onPointerMove(e: PointerEvent) {
    const v = this.currentView(); if (!v) return;
    const pt = this.local(e);
    if (e.pointerType === 'mouse') {
      this.hover = screenToWorld(v, pt[0], pt[1]);
      if (this.mode === 'large' && !this.drag) this.canvas.style.cursor = pickMarker(visibleMarkers(v, this.targets), pt[0], pt[1], MARKER_HIT_PX) ? 'pointer' : '';
    }
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.set(e.pointerId, pt);
    if (this.pinch) {
      const a1 = this.pointers.get(this.pinch.a), b1 = this.pointers.get(this.pinch.b);
      if (a1 && b1) this.applyView(pinchView(this.pinch.v0, this.pinch.a0, this.pinch.b0, a1, b1));
      return;
    }
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    const dx = pt[0] - d.x, dy = pt[1] - d.y;
    if (!d.moved && Math.hypot(dx, dy) > (e.pointerType === 'touch' ? 8 : 4)) { d.moved = true; this.canvas.style.cursor = 'grabbing'; }
    if (d.moved) this.applyView(panView(d.v0, dx, dy));
  }

  private onPointerUp(e: PointerEvent, click: boolean) {
    if (!this.pointers.delete(e.pointerId)) return;
    try { this.canvas.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
    if (this.pinch) {
      // one finger left: continue as a drag from where it is now (never a click)
      this.pinch = null;
      const rest = [...this.pointers.entries()][0];
      const v = this.currentView();
      this.drag = rest && v ? { id: rest[0], x: rest[1][0], y: rest[1][1], v0: v, moved: true } : null;
      return;
    }
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    this.drag = null;
    this.canvas.style.cursor = '';
    if (d.moved || !click || this.mode !== 'large') return;
    const v = this.currentView(); if (!v) return;
    const [sx, sy] = this.local(e);
    const hit = pickMarker(visibleMarkers(v, this.targets), sx, sy, e.pointerType === 'touch' ? MARKER_HIT_TOUCH_PX : MARKER_HIT_PX);
    if (hit) { this.openPop(hit); return; }
    if (this.popTarget) { this.closePop(false); return; } // a click beside the popover only closes it
    const [x, z] = screenToWorld(v, sx, sy);
    this.askTeleport(x, z);
  }

  private endGestures() {
    for (const id of this.pointers.keys()) { try { this.canvas.releasePointerCapture(id); } catch { /* not captured */ } }
    this.pointers.clear(); this.drag = null; this.pinch = null; this.hover = null;
    this.canvas.style.cursor = '';
  }

  /** Keys on the large map itself (not inside the search field or on buttons): zoom, pan, close with M. */
  private onMapKey(e: KeyboardEvent) {
    if (this.mode !== 'large' || e.target !== this.el) return;
    if (this.isMapKey(e)) { if (!e.repeat) this.hooks.setMode('off'); e.preventDefault(); e.stopPropagation(); return; }
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const step = 80;
    const v = this.currentView();
    let used = true;
    if (e.key === '+' || e.key === '=') this.zoomCentre(1 / 1.5);
    else if (e.key === '-' || e.key === '_') this.zoomCentre(1.5);
    else if (e.key === 'ArrowLeft' && v) this.applyView(panView(v, step, 0));
    else if (e.key === 'ArrowRight' && v) this.applyView(panView(v, -step, 0));
    else if (e.key === 'ArrowUp' && v) this.applyView(panView(v, 0, step));
    else if (e.key === 'ArrowDown' && v) this.applyView(panView(v, 0, -step));
    else if (e.key === '/' ) this.search.focus();
    else used = false;
    if (used) { e.preventDefault(); e.stopPropagation(); }
  }

  /** Zoom around the map centre (buttons with 44 px targets, + / − keys). */
  private zoomCentre(factor: number) {
    const v = this.currentView(); if (!v) return;
    const nv = zoomView(v, v.w / 2, v.h / 2, factor);
    if (this.follow) this.mppLarge = nv.mpp; else this.applyView(nv);
  }

  // -------------------------------------------------------------------------- teleport confirmation
  private askTeleport(x: number, z: number) {
    const ground = this.engine.terrain?.heightAt(x, z);
    this.pending = [x, z];
    this.confirmText.replaceChildren(
      h('b', null, 'Hierhin teleportieren?'),
      h('div', { style: 'margin-top:8px;color:var(--soft)' }, ground != null ? `Start in der Luft. Gelände hier: ${formatElevation(ground, this.hooks.units())} ü. M.` : 'Start in der Luft.'),
      h('div', { style: 'color:var(--dim);font-size:12px' }, 'Die Flughöhe wird automatisch gewählt.'));
    this.confirmEl.style.display = 'flex';
    this.confirmOk.focus({ preventScroll: true });
  }
  private closeConfirm(refocus = false) {
    const open = this.confirmEl.style.display === 'flex';
    this.confirmEl.style.display = 'none'; this.pending = null;
    if (open && refocus && this.mode === 'large') this.el.focus({ preventScroll: true });
  }

  // -------------------------------------------------------------------------- start popover
  /** "Hier starten" popover: runway chips (airports), then the start positions that make sense for the aircraft. */
  private openPop(t: MapTarget) {
    this.closeConfirm();
    this.closeResults();
    this.popTarget = t;
    const model = this.popModel(t);
    this.popRunway = model.selected;
    this.popTitle.textContent = model.title;
    this.popSub.textContent = model.subtitle;
    this.renderPop();
    this.popEl.hidden = false;
    // focus the first element: selected runway chip, else the first start button, else the close button
    const first = this.popBody.querySelector<HTMLElement>('.mchip[aria-pressed="true"], .mchip, .mpopbtns .btn:not(:disabled)') ?? this.popClose;
    first.focus({ preventScroll: true });
  }
  private popModel(t: MapTarget) {
    const ap = t.kind === 'airport' ? this.airports.find((a) => a.icao === t.id) ?? null : null;
    const lake = t.kind === 'lake' ? LAKE_STARTS.find((l) => l.id === t.id) ?? null : null;
    return startPopover(t, this.hooks.aircraft(), this.hooks.units(), ap, lake);
  }
  /** (Re)builds the popover body; `focusChip` keeps the focus on the chip that was just chosen. */
  private renderPop(focusChip = -1) {
    const t = this.popTarget; if (!t) return;
    const model = this.popModel(t);
    const ac = this.hooks.aircraft();
    const rw: RunwayOption | null = model.runways[this.popRunway] ?? null;
    const kids: HTMLElement[] = [];
    if (model.runways.length) {
      kids.push(h('div', { class: 'msect', id: 'fsmap-pop-rw' }, 'Piste'));
      kids.push(h('div', { class: 'mchips', role: 'group', 'aria-labelledby': 'fsmap-pop-rw' }, ...model.runways.map((r, i) =>
        h('button', { class: 'mchip', type: 'button', 'aria-pressed': String(i === this.popRunway), dataset: { i: String(i) },
          'aria-label': `Piste ${r.id}, ${Math.round(r.length)} Meter, ${surfaceLabel(r.surface)}`,
          on: { click: () => { this.popRunway = i; this.renderPop(i); } } },
          h('b', null, r.id), h('small', null, `${Math.round(r.length)} m${r.surface ? ` · ${surfaceLabel(r.surface)}` : ''}`)))));
    }
    const modes = modeOptions(t.kind, ac, rw);
    if (modes.length) {
      kids.push(h('div', { class: 'msect', id: 'fsmap-pop-go' }, rw ? `Hier starten · Piste ${rw.id}` : 'Hier starten'));
      const firstOn = modes.findIndex((m) => m.enabled);
      kids.push(h('div', { class: 'mpopbtns', role: 'group', 'aria-labelledby': 'fsmap-pop-go' }, ...modes.map((m, i) =>
        h('button', { class: 'btn' + (i === firstOn ? ' primary' : ''), type: 'button', disabled: !m.enabled, title: m.reason,
          on: { click: () => { const c = startChoice(t, rw, m.mode); this.closePop(false); this.hooks.startAt(c); } } }, m.label))));
    }
    const notes = [model.note, ...new Set(modes.filter((m) => !m.enabled && m.reason).map((m) => m.reason!))].filter(Boolean) as string[];
    for (const n of notes) kids.push(h('p', { class: 'mnote' }, n));
    this.popBody.replaceChildren(...kids);
    if (focusChip >= 0) this.popBody.querySelector<HTMLElement>(`.mchip[data-i="${focusChip}"]`)?.focus({ preventScroll: true });
  }
  private closePop(refocus = false) {
    const open = !!this.popTarget;
    this.popEl.hidden = true;
    this.popTarget = null; this.popRunway = -1;
    if (open && refocus && this.mode === 'large') this.el.focus({ preventScroll: true });
  }

  /** Which map-level layers are open (input for the Esc chain). "results" includes the "Keine Treffer" hint. */
  overlayState(): { popover: boolean; confirm: boolean; results: boolean } {
    return { popover: !!this.popTarget, confirm: this.confirmEl.style.display === 'flex', results: this.results.length > 0 || this.noHits };
  }

  /**
   * Esc inside the map, innermost layer first: start popover, teleport confirm, search results.
   * Returns false when nothing map-level is open (the caller then decides about closing the large map).
   */
  escape(): boolean {
    if (this.popTarget) { this.closePop(true); return true; }
    if (this.confirmEl.style.display === 'flex') { this.closeConfirm(true); return true; }
    if (this.results.length || this.noHits) { this.closeResults(); if (this.mode === 'large') this.search.focus({ preventScroll: true }); return true; }
    return false;
  }

  // -------------------------------------------------------------------------- search
  private renderResults() {
    const q = this.search.value;
    this.results = searchTargets(this.targets, q, 8);
    this.noHits = q.trim().length > 0 && this.results.length === 0;
    this.active = this.results.length ? 0 : -1;
    this.resultsEl.replaceChildren(...this.results.map((t, i) =>
      h('div', { class: 'mres-i', role: 'option', id: this.optPrefix + i, 'aria-selected': String(i === this.active),
        on: { pointerdown: (e: Event) => e.preventDefault(), click: () => this.choose(t), pointermove: () => { if (this.active !== i) this.setActive(i); } } },
        legendIcon(t.kind), h('span', { class: 'mres-t' }, targetTitle(t)), h('small', null, t.kind === 'airport' ? t.detail : KIND_LABEL[t.kind]))));
    this.emptyEl.textContent = this.noHits ? 'Keine Treffer' : '';
    this.syncCombo();
  }
  private syncCombo() {
    this.search.setAttribute('aria-expanded', String(this.results.length > 0));
    if (this.active >= 0) this.search.setAttribute('aria-activedescendant', this.optPrefix + this.active);
    else this.search.removeAttribute('aria-activedescendant');
  }
  private setActive(i: number) {
    this.active = i;
    [...this.resultsEl.children].forEach((c, k) => c.setAttribute('aria-selected', String(k === i)));
    (this.resultsEl.children[i] as HTMLElement | undefined)?.scrollIntoView?.({ block: 'nearest' });
    this.syncCombo();
  }
  private onSearchKey(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!this.results.length) { this.renderResults(); return; }
      this.setActive(moveActive(this.active, this.results.length, e.key === 'ArrowDown' ? 1 : -1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (!this.results.length && !this.noHits) this.renderResults();
      const t = this.results[this.active] ?? this.results[0];
      if (t) this.choose(t);
    }
  }
  /** Hides hits and the "Keine Treffer" hint (the typed text stays). */
  private closeResults() {
    if (!this.results.length && !this.noHits && !this.resultsEl.childElementCount) return;
    this.results = []; this.noHits = false; this.active = -1;
    this.resultsEl.replaceChildren(); this.emptyEl.textContent = '';
    this.syncCombo();
  }
  /** A hit was chosen: centre the map on it (zoomed in far enough to see it) and open its start popover. */
  private choose(t: MapTarget) {
    this.search.value = t.kind === 'airport' ? t.code : t.name;
    this.closeResults();
    this.mppLarge = Math.min(this.mppLarge, 60);
    this.follow = false; this.panX = t.x; this.panZ = t.z;
    this.updateButtons();
    this.openPop(t);
  }

  setMode(m: MapMode) {
    if (m === this.mode) return;
    const was = this.mode;
    this.mode = m;
    // nothing of the large map survives a mode change: popover, confirmation, hits, search text, gestures
    this.closeConfirm(); this.closePop(); this.closeResults(); this.search.value = ''; this.endGestures();
    if (was === 'large' && this.el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    this.el.style.display = m === 'off' ? 'none' : 'block';
    this.el.className = `map ${m === 'large' ? 'large' : 'small'}`;
    // large map is a modal dialog with focus; the small corner map stays a plain region
    this.el.setAttribute('role', m === 'large' ? 'dialog' : 'region');
    this.el.setAttribute('aria-label', m === 'large' ? 'Grosse Karte' : 'Karte');
    if (m === 'large') this.el.setAttribute('aria-modal', 'true'); else this.el.removeAttribute('aria-modal');
    if (m === 'large') setTimeout(() => { if (this.mode === 'large') this.el.focus({ preventScroll: true }); }, 0);
    this.cacheStamp = 0; this.w = 0;
    // every mode change is centred on the aircraft again (a search hit must not stay in the corner map)
    const f = followStateForMode(m);
    this.follow = f.follow; this.panX = f.panX; this.panZ = f.panZ;
    this.updateButtons();
  }
  resetTrail() { this.trail.length = 0; }

  private currentView(): MapView | null {
    const p = this.player();
    if (!p || this.w < 2) return null;
    const rot = this.hooks.trackUp() ? p.state.heading : 0;
    const cx = this.follow ? p.state.position[0] : this.panX, cz = this.follow ? p.state.position[2] : this.panZ;
    return { cx, cz, mpp: this.mpp, rot, w: this.w, h: this.hgt };
  }

  // -------------------------------------------------------------------------- update/draw
  update(nowMs: number) {
    if (this.mode === 'off') return;
    const p = this.player(); if (!p) return;
    // breadcrumb
    const pos = p.state.position, n = this.trail.length;
    if (n === 0 || Math.hypot(pos[0] - this.trail[n - 2], pos[2] - this.trail[n - 1]) > 60) {
      this.trail.push(pos[0], pos[2]);
      if (this.trail.length > 1600) this.trail.splice(0, 2);
    }
    const interval = this.mode === 'large' ? 50 : 66;
    if (nowMs - this.lastDraw < interval) return;
    this.lastDraw = nowMs;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = this.canvas.clientWidth, ch = this.canvas.clientHeight;
    if (cw !== this.w || ch !== this.hgt || dpr !== this.dpr) {
      this.w = cw; this.hgt = ch; this.dpr = dpr;
      this.canvas.width = Math.max(1, Math.round(cw * dpr)); this.canvas.height = Math.max(1, Math.round(ch * dpr));
      this.cacheStamp = 0;
      this.barH = this.mode === 'large' ? Math.max(44, this.barEl.offsetHeight) : 0;
    }
    const v = this.currentView(); if (!v) return;
    this.requestTiles(v, nowMs);
    this.ensureBase(v, nowMs);
    this.draw(v, p);
  }

  private requestTiles(v: MapView, now: number) {
    const svc = this.vec(); if (!svc || now - this.lastReq < 1500) return;
    this.lastReq = now;
    const half = (Math.hypot(v.w, v.h) / 2) * v.mpp;
    if (v.mpp >= 5) { const r = Math.min(half, 50_000); svc.requestArea(v.cx - r, v.cz - r, v.cx + r, v.cz + r, 12); }
    if (v.mpp <= 40) { const r = Math.min(half, 9_000); svc.requestArea(v.cx - r, v.cz - r, v.cx + r, v.cz + r, 14); }
  }

  private ensureBase(v: MapView, now: number) {
    const side = Math.ceil(Math.hypot(v.w, v.h)) + 120;
    const cv = this.cacheView;
    const svc = this.vec();
    const tiles = svc ? svc.loadedCount : 0;
    let need = !cv || this.cache.width !== side || this.cacheStamp === 0;
    if (!need && cv) {
      // zoom changes (wheel, pinch) scale the cached image and re-render at most every 120 ms
      const zoomed = cv.mpp !== v.mpp;
      const movedPx = Math.hypot(v.cx - cv.cx, v.cz - cv.cz) / v.mpp;
      if (zoomed) need = now - this.cacheAt > 120;
      else if (movedPx > 50) need = true;
      else if (Math.abs(v.rot - cv.rot) > 0.06 && now - this.cacheAt > 250) need = true;
      else if (tiles !== this.cacheTiles && now - this.cacheAt > 700) need = true;
    }
    if (!need) return;
    this.cache.width = side; this.cache.height = side;
    const view: MapView = { cx: v.cx, cz: v.cz, mpp: v.mpp, rot: v.rot, w: side, h: side };
    this.cacheView = view; this.cacheStamp = now; this.cacheAt = now; this.cacheTiles = tiles;
    this.renderBase(view, svc);
  }

  private renderBase(v: MapView, svc: VectorTileService | undefined) {
    const c = this.cctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#0d1721'; c.fillRect(0, 0, v.w, v.h);
    this.labels = [];
    // airports always available
    for (const a of this.airports) this.labels.push({ x: a.pos[0], z: a.pos[2], text: a.icao, kind: 'apt', prio: -10 });
    if (!svc) return;
    const half = (Math.hypot(v.w, v.h) / 2) * v.mpp;
    const tiles: VectorTile[] = [];
    if (v.mpp >= 5) tiles.push(...svc.tilesInArea(v.cx - half, v.cz - half, v.cx + half, v.cz + half, 12));
    if (v.mpp <= 40) tiles.push(...svc.tilesInArea(v.cx - half, v.cz - half, v.cx + half, v.cz + half, 14));
    // world -> cache pixel transform
    const k = 1 / v.mpp, co = Math.cos(v.rot), si = Math.sin(v.rot);
    c.setTransform(co * k, -si * k, si * k, co * k, v.w / 2 - (v.cx * co + v.cz * si) * k, v.h / 2 - (-v.cx * si + v.cz * co) * k);
    c.lineJoin = 'round'; c.lineCap = 'round';
    const px = v.mpp; // 1 css px in world metres
    const mpp = v.mpp;
    const polys = (sel: (t: VectorTile) => PolygonSet, classes: ((cl: number) => boolean), style: Style) => {
      // one path per zoom level: z12 and z14 cover the same lake, and even-odd over both cancels it out (empty map)
      for (const z of [12, 14]) {
        c.beginPath();
        for (const t of tiles) if (t.z === z) fillPolys(c, sel(t), t.originX, t.originZ, classes);
        if (style.fill) { c.fillStyle = style.fill; c.fill('evenodd'); }
      }
    };
    const lines = (sel: (t: VectorTile) => LineSet, classes: ((cl: number) => boolean), style: Style) => {
      c.beginPath();
      for (const t of tiles) strokeLines(c, sel(t), t.originX, t.originZ, classes);
      c.strokeStyle = style.stroke ?? '#fff'; c.lineWidth = (style.width ?? 1) * px; c.setLineDash((style.dash ?? []).map((d) => d * px)); c.stroke(); c.setLineDash([]);
    };
    // landcover: ice, rock/scree
    polys((t) => t.landcover, (cl) => cl === 3, { fill: 'rgba(200,228,245,.30)' });
    polys((t) => t.landcover, (cl) => cl === 4 || cl === 5, { fill: 'rgba(130,135,140,.20)' });
    polys((t) => t.landuse, (cl) => cl >= 1 && cl <= 4, { fill: 'rgba(220,205,170,.13)' });
    if (mpp <= 90) polys((t) => t.forest, (cl) => cl === 1 || cl === 2, { fill: 'rgba(70,125,80,.26)' });
    polys((t) => t.water, (cl) => cl === 1 || cl === 2, { fill: '#1d5683' });
    lines((t) => t.waterways, (cl) => cl === 1 || cl === 3, { stroke: '#2b6ea3', width: mpp < 20 ? 2 : 1.2 });
    if (mpp < 15) lines((t) => t.waterways, (cl) => cl === 2, { stroke: '#265f8c', width: 0.8 });
    if (mpp <= 70) lines((t) => t.rails, (cl) => cl === 1 || cl === 2 || cl === 7, { stroke: 'rgba(225,225,235,.5)', width: 1, dash: [5, 3] });
    if (mpp <= 25) lines((t) => t.roads, (cl) => cl === 5 || cl === 6, { stroke: 'rgba(255,255,255,.30)', width: 0.9 });
    if (mpp <= 60) lines((t) => t.roads, (cl) => cl === 4, { stroke: 'rgba(255,255,255,.5)', width: 1.3 });
    lines((t) => t.roads, (cl) => cl === 2 || cl === 3, { stroke: '#e3cf9d', width: 1.8 });
    lines((t) => t.roads, (cl) => cl === 1, { stroke: '#ffb347', width: 2.6 });
    if (mpp <= 60) polys((t) => t.aeroways.runways, () => true, { fill: '#cfd8e0' });
    // labels
    const cutoff = mpp > 120 ? 1 : mpp > 50 ? 2 : mpp > 20 ? 3 : mpp > 8 ? 4 : 5;
    const seen = new Set<string>();
    const peaks: Label[] = [];
    for (const t of tiles) {
      collectPlaces(t.places, t.originX, t.originZ, cutoff, seen, this.labels);
      if (mpp <= 80) collectPeaks(t.peaks, t.originX, t.originZ, seen, peaks);
    }
    peaks.sort((a, b) => a.prio - b.prio);
    this.labels.push(...peaks.slice(0, 40));
    this.labels.sort((a, b) => a.prio - b.prio);
  }

  private draw(v: MapView, p: PlayerService) {
    const c = this.ctx, cv = this.cacheView;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, v.w, v.h);
    c.fillStyle = '#0d1721'; c.fillRect(0, 0, v.w, v.h);
    if (cv) {
      const [sx, sy] = worldToScreen(v, cv.cx, cv.cz);
      const k = cv.mpp / v.mpp;
      c.save(); c.translate(sx, sy); c.rotate(cv.rot - v.rot); c.scale(k, k);
      c.drawImage(this.cache, -cv.w / 2, -cv.h / 2);
      c.restore();
    }
    const pt: [number, number] = [0, 0];
    const st = p.state;
    const me = worldToScreen(v, st.position[0], st.position[2]);
    // range rings
    const units = this.hooks.units();
    const large = this.mode === 'large';
    const texts = large || smallMapLabelsVisible(v.w, v.h); // tiny corner map: symbols only
    const ring = scaleBar(v.mpp, Math.min(v.w, v.h) / 5, units);
    c.save(); c.strokeStyle = 'rgba(127,227,255,.22)'; c.lineWidth = 1; c.fillStyle = 'rgba(127,227,255,.6)'; c.font = '10px system-ui,sans-serif'; c.textAlign = 'left';
    for (let i = 1; i <= 3; i++) {
      const r = (ring.meters * i) / v.mpp;
      c.beginPath(); c.arc(me[0], me[1], r, 0, Math.PI * 2); c.stroke();
      if (texts) c.fillText(formatScale(ring.meters * i, units), me[0] + 3, me[1] - r - 3);
    }
    c.restore();
    // trail
    const tr = this.trail;
    if (tr.length >= 4) {
      c.save(); c.strokeStyle = 'rgba(95,240,160,.55)'; c.lineWidth = 2; c.beginPath();
      for (let i = 0; i < tr.length; i += 2) { worldToScreen(v, tr[i], tr[i + 1], pt); if (i === 0) c.moveTo(pt[0], pt[1]); else c.lineTo(pt[0], pt[1]); }
      c.lineTo(me[0], me[1]); c.stroke(); c.restore();
    }
    // runways
    c.save(); c.strokeStyle = '#e8eef4'; c.lineCap = 'round';
    for (const a of this.airports) {
      const q = worldToScreen(v, a.pos[0], a.pos[2], pt);
      if (q[0] < -50 || q[1] < -50 || q[0] > v.w + 50 || q[1] > v.h + 50) continue;
      for (const r of a.runways) {
        const a0 = worldToScreen(v, r.ends[0].pos[0], r.ends[0].pos[2]), a1 = worldToScreen(v, r.ends[1].pos[0], r.ends[1].pos[2]);
        c.lineWidth = Math.max(2, r.width / v.mpp); c.beginPath(); c.moveTo(a0[0], a0[1]); c.lineTo(a1[0], a1[1]); c.stroke();
      }
    }
    c.restore();
    // labels; on the large map the start markers reserve their space first
    const ml = large ? this.layoutMarkers(v) : null;
    if (texts) this.drawLabels(v, ml);
    // traffic
    const life = this.engine.services.get('life') as { getTraffic?: () => Iterable<any> } | undefined;
    const traffic = life?.getTraffic?.();
    if (traffic) {
      c.save(); c.fillStyle = TRAFFIC_COLOR; c.strokeStyle = MARKER_EDGE; c.lineWidth = 1;
      let n = 0;
      for (const t of traffic) {
        if (++n > 200) break;
        const pos = t?.position ?? t?.pos; if (!pos) continue;
        const q = worldToScreen(v, pos[0], pos[2] ?? pos[1], pt);
        if (q[0] < 0 || q[1] < 0 || q[0] > v.w || q[1] > v.h) continue;
        c.beginPath(); c.arc(q[0], q[1], 3, 0, Math.PI * 2); c.fill(); c.stroke();
      }
      c.restore();
    }
    // own ship
    c.save(); c.translate(me[0], me[1]); c.rotate(st.heading - v.rot);
    c.shadowColor = 'rgba(0,0,0,.7)'; c.shadowBlur = 4;
    c.fillStyle = '#ffffff'; c.strokeStyle = '#0b141c'; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(0, -10); c.lineTo(7, 8); c.lineTo(0, 4); c.lineTo(-7, 8); c.closePath(); c.fill(); c.stroke();
    c.restore();
    // north indicator + scale bar
    c.save(); c.translate(large ? v.w - 36 : v.w - 22, large ? this.barH + 44 : 22); c.rotate(-v.rot);
    c.fillStyle = '#ff6b6b'; c.beginPath(); c.moveTo(0, -11); c.lineTo(5, 3); c.lineTo(-5, 3); c.fill();
    c.fillStyle = '#eaf6ff'; c.font = '600 10px system-ui,sans-serif'; c.textAlign = 'center'; if (texts) c.fillText('N', 0, 14); c.restore();
    const sc = scaleBar(v.mpp, large ? 110 : 80, units);
    c.save(); c.strokeStyle = '#eaf6ff'; c.fillStyle = '#eaf6ff'; c.lineWidth = 1.5; c.font = '11px system-ui,sans-serif'; c.textAlign = 'left';
    // scale bar (bottom left), units as chosen in the settings
    const bx = large ? 16 : 12, by = large ? v.h - 16 : v.h - 11;
    c.lineJoin = 'round'; c.textBaseline = 'alphabetic';
    for (const pass of texts ? [0, 1] : []) {
      c.strokeStyle = pass === 0 ? 'rgba(8,14,20,.85)' : '#eaf6ff'; c.lineWidth = pass === 0 ? 4 : 1.5;
      c.beginPath(); c.moveTo(bx, by - 6); c.lineTo(bx, by); c.lineTo(bx + sc.px, by); c.lineTo(bx + sc.px, by - 6); c.stroke();
    }
    if (texts) { c.strokeStyle = 'rgba(8,14,20,.85)'; c.lineWidth = 3; c.strokeText(sc.label, bx, by - 10); c.fillText(sc.label, bx, by - 10); }
    if (!large && texts) { c.fillStyle = 'rgba(234,246,255,.55)'; c.textAlign = 'right'; c.fillText(this.hooks.trackUp() ? 'Kurs oben' : 'N oben', v.w - 10, v.h - 12); }
    if (ml) this.drawMarkers(c, ml);
    if (large && this.hover) {
      const g = this.engine.terrain?.heightAt(this.hover[0], this.hover[1]);
      const txt = `E ${Math.round(this.hover[0] + 2_600_000)}  N ${Math.round(-this.hover[1] + 1_200_000)}${g != null ? `  ·  ${formatElevation(g, units)}` : ''}`;
      c.font = '11px system-ui,sans-serif'; c.textAlign = 'right'; c.textBaseline = 'alphabetic'; c.fillStyle = '#eaf6ff';
      c.strokeStyle = 'rgba(8,14,20,.85)'; c.lineWidth = 3; c.lineJoin = 'round';
      c.strokeText(txt, v.w - 16, v.h - 16); c.fillText(txt, v.w - 16, v.h - 16);
    }
    c.restore();
  }

  /** Start markers in view with their label boxes (labels only when zoomed in; airports first, then lakes, then scenic). */
  private layoutMarkers(v: MapView): MarkerLayout {
    const order: Record<MapTargetKind, number> = { airport: 0, lake: 1, scenic: 2 };
    const markers = visibleMarkers(v, this.targets).sort((a, b) => order[a.target.kind] - order[b.target.kind]);
    if (!markerLabelsVisible(v.mpp)) return { markers, labels: markers.map(() => null), texts: markers.map(() => '') };
    const c = this.ctx;
    const texts = markers.map((m) => markerLabelText(m.target));
    const items = markers.map((m, i) => { c.font = m.target.kind === 'airport' ? MARKER_FONT_ICAO : MARKER_FONT; return { sx: m.sx, sy: m.sy, w: Math.ceil(c.measureText(texts[i]).width) }; });
    return { markers, labels: layoutMarkerLabels(items, { w: v.w, h: v.h }, 7, 14), texts };
  }

  /** Start markers of the large map: airport 10 px dot, lake start (wave), scenic start (diamond); labels beside them. */
  private drawMarkers(c: CanvasRenderingContext2D, ml: MarkerLayout) {
    c.save();
    c.lineJoin = 'round'; c.textAlign = 'left'; c.textBaseline = 'middle';
    ml.markers.forEach((m, i) => {
      const sel = m.target === this.popTarget;
      drawMarkerSymbol(c, m.target.kind, m.sx, m.sy, sel);
      const b = ml.labels[i];
      if (!b) return;
      c.font = m.target.kind === 'airport' ? MARKER_FONT_ICAO : MARKER_FONT;
      c.strokeStyle = 'rgba(8,14,20,.9)'; c.lineWidth = 3; c.strokeText(ml.texts[i], b.x, b.y + b.h / 2);
      c.fillStyle = sel ? '#ffffff' : m.target.kind === 'airport' ? '#ffe3a1' : m.target.kind === 'lake' ? '#a8e4ff' : '#b9f7d5';
      c.fillText(ml.texts[i], b.x, b.y + b.h / 2);
    });
    c.restore();
  }

  private drawLabels(v: MapView, ml: MarkerLayout | null) {
    const c = this.ctx, boxes: LabelBox[] = [], idx: number[] = [];
    // large map: marker symbols and their labels come first, so place names never cover them
    const reserved: LabelBox[] = [];
    if (ml) ml.markers.forEach((m, i) => { reserved.push({ x: m.sx - 7, y: m.sy - 7, w: 14, h: 14 }); const b = ml.labels[i]; if (b) reserved.push(b); });
    const pt: [number, number] = [0, 0];
    c.font = '11px system-ui,sans-serif';
    const meta: { sx: number; sy: number; l: Label }[] = [];
    for (const l of this.labels) {
      if (ml && l.kind === 'apt') continue; // drawn as start markers
      const q = worldToScreen(v, l.x, l.z, pt);
      if (q[0] < 0 || q[1] < 0 || q[0] > v.w || q[1] > v.h) continue;
      const tw = c.measureText(l.text).width;
      boxes.push({ x: q[0] + 6, y: q[1] - 7, w: tw, h: 13 }); idx.push(meta.length); meta.push({ sx: q[0], sy: q[1], l });
      if (boxes.length > 400) break;
    }
    // reserved boxes may hang over the edge: clamp them so placeLabels keeps them as obstacles
    const obstacles = reserved.map((b) => { const x = Math.max(0, Math.min(b.x, v.w - 1)), y = Math.max(0, Math.min(b.y, v.h - 1)); return { x, y, w: Math.max(0, Math.min(b.x + b.w, v.w) - x), h: Math.max(0, Math.min(b.y + b.h, v.h) - y) }; });
    const keep = placeLabels([...obstacles, ...boxes], { w: v.w, h: v.h }).filter((i) => i >= obstacles.length).map((i) => i - obstacles.length);
    c.textBaseline = 'middle'; c.textAlign = 'left'; c.lineJoin = 'round';
    for (const i of keep) {
      const { sx, sy, l } = meta[i], b = boxes[i];
      const col = l.kind === 'apt' ? '#7fe3ff' : l.kind === 'peak' ? '#e6d3b0' : l.kind === 'city' ? '#ffffff' : 'rgba(234,246,255,.8)';
      c.fillStyle = col;
      if (l.kind === 'peak') { c.beginPath(); c.moveTo(sx, sy - 4); c.lineTo(sx + 4, sy + 3); c.lineTo(sx - 4, sy + 3); c.fill(); }
      else if (l.kind === 'apt') { c.beginPath(); c.arc(sx, sy, 3, 0, Math.PI * 2); c.fill(); }
      else { c.beginPath(); c.arc(sx, sy, 2, 0, Math.PI * 2); c.fill(); }
      c.strokeStyle = 'rgba(8,14,20,.85)'; c.lineWidth = 3; c.strokeText(l.text, b.x, b.y + 6.5);
      c.fillText(l.text, b.x, b.y + 6.5);
    }
  }
}

// ------------------------------------------------------------------------------ path builders
function fillPolys(c: CanvasRenderingContext2D, s: PolygonSet, ox: number, oz: number, cls: (c: number) => boolean) {
  const n = s.polygonOffsets.length - 1;
  for (let p = 0; p < n; p++) {
    if (!cls(s.classes[p])) continue;
    for (let r = s.polygonOffsets[p]; r < s.polygonOffsets[p + 1]; r++) {
      const a = s.ringOffsets[r], b = s.ringOffsets[r + 1];
      if (b - a < 3) continue;
      c.moveTo(ox + s.coords[2 * a], oz + s.coords[2 * a + 1]);
      for (let i = a + 1; i < b; i++) c.lineTo(ox + s.coords[2 * i], oz + s.coords[2 * i + 1]);
      c.closePath();
    }
  }
}
function strokeLines(c: CanvasRenderingContext2D, s: LineSet, ox: number, oz: number, cls: (c: number) => boolean) {
  const n = s.lineOffsets.length - 1;
  for (let l = 0; l < n; l++) {
    if (!cls(s.classes[l])) continue;
    const a = s.lineOffsets[l], b = s.lineOffsets[l + 1];
    if (b - a < 2) continue;
    c.moveTo(ox + s.coords[2 * a], oz + s.coords[2 * a + 1]);
    for (let i = a + 1; i < b; i++) c.lineTo(ox + s.coords[2 * i], oz + s.coords[2 * i + 1]);
  }
}
function collectPlaces(ps: PointSet, ox: number, oz: number, cutoff: number, seen: Set<string>, out: Label[]) {
  for (let i = 0; i < ps.classes.length; i++) {
    const cl = ps.classes[i];
    if (cl < 1 || cl > cutoff) continue;
    const name = ps.names[i]; if (!name) continue;
    const x = ox + ps.coords[2 * i], z = oz + ps.coords[2 * i + 1];
    const key = `${name}|${Math.round(x / 400)}|${Math.round(z / 400)}`;
    if (seen.has(name + '|' + cl)) { /* same name & class already placed nearby? */ }
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ x, z, text: name, kind: cl === 1 ? 'city' : cl === 2 ? 'town' : 'village', prio: cl * 1000 - Math.sqrt(Math.max(0, ps.values[i])) });
  }
}
function collectPeaks(ps: PointSet, ox: number, oz: number, seen: Set<string>, out: Label[]) {
  for (let i = 0; i < ps.classes.length; i++) {
    if (ps.classes[i] !== 1) continue;
    const name = ps.names[i]; if (!name) continue;
    const elev = ps.values[i];
    const x = ox + ps.coords[2 * i], z = oz + ps.coords[2 * i + 1];
    const key = `pk|${name}|${Math.round(x / 400)}|${Math.round(z / 400)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ x, z, text: `${name} ${Math.round(elev)}`, kind: 'peak', prio: 500 - elev / 10 });
  }
}

const MARKER_FONT = '600 11px system-ui,sans-serif';
const MARKER_FONT_ICAO = '700 11px system-ui,sans-serif';

/** One start marker. Airports: 10 px dot; lake starts: blue disc with a wave; scenic starts: green diamond. */
function drawMarkerSymbol(c: CanvasRenderingContext2D, kind: MapTargetKind, x: number, y: number, selected: boolean) {
  if (selected) { c.beginPath(); c.arc(x, y, 11, 0, Math.PI * 2); c.strokeStyle = '#ffffff'; c.lineWidth = 2; c.stroke(); }
  c.fillStyle = MARKER_COLOR[kind]; c.strokeStyle = MARKER_EDGE; c.lineWidth = 2;
  c.beginPath();
  if (kind === 'airport') c.arc(x, y, 5, 0, Math.PI * 2);
  else if (kind === 'lake') c.arc(x, y, 6.5, 0, Math.PI * 2);
  else { c.moveTo(x, y - 7); c.lineTo(x + 7, y); c.lineTo(x, y + 7); c.lineTo(x - 7, y); c.closePath(); }
  c.fill(); c.stroke();
  if (kind === 'lake') {
    c.beginPath(); c.moveTo(x - 4, y + 0.5); c.quadraticCurveTo(x - 2, y - 3, x, y + 0.5); c.quadraticCurveTo(x + 2, y + 4, x + 4, y + 0.5);
    c.strokeStyle = '#ffffff'; c.lineWidth = 1.5; c.stroke();
  }
}

function readStore(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } }
function writeStore(key: string, value: string) { try { localStorage.setItem(key, value); } catch { /* private mode */ } }

/** The same symbols as inline SVG for the legend and the search hits ('me' = own aircraft). */
function legendIcon(kind: MapTargetKind | 'me' | 'traffic'): SVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20'); svg.setAttribute('width', '18'); svg.setAttribute('height', '18');
  svg.setAttribute('aria-hidden', 'true'); svg.setAttribute('focusable', 'false'); svg.setAttribute('class', 'mico');
  const add = (tag: string, attrs: Record<string, string>) => { const n = document.createElementNS(SVG_NS, tag); for (const [k, val] of Object.entries(attrs)) n.setAttribute(k, val); svg.appendChild(n); };
  const edge = { stroke: MARKER_EDGE, 'stroke-width': '2', 'stroke-linejoin': 'round' };
  if (kind === 'airport') add('circle', { cx: '10', cy: '10', r: '5', fill: MARKER_COLOR.airport, ...edge });
  else if (kind === 'lake') {
    add('circle', { cx: '10', cy: '10', r: '6.5', fill: MARKER_COLOR.lake, ...edge });
    add('path', { d: 'M6 10.5 Q8 7 10 10.5 Q12 14 14 10.5', fill: 'none', stroke: '#fff', 'stroke-width': '1.5', 'stroke-linecap': 'round' });
  } else if (kind === 'scenic') add('path', { d: 'M10 3 L17 10 L10 17 L3 10 Z', fill: MARKER_COLOR.scenic, ...edge });
  else if (kind === 'traffic') add('circle', { cx: '10', cy: '10', r: '3', fill: TRAFFIC_COLOR, stroke: MARKER_EDGE, 'stroke-width': '1' });
  else add('path', { d: 'M10 1.5 L16 17 L10 13.5 L4 17 Z', fill: '#fff', stroke: '#0b141c', 'stroke-width': '1.5', 'stroke-linejoin': 'round' });
  return svg;
}
