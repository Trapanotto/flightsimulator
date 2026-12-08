// Pure logic of the large map: search, markers, zoom/pinch math, scale bar and the "Hier starten" popover model.
// DOM-free and unit-tested (see __tests__/mapLogic.test.ts). Drawing and events live in map.ts.
import type { AircraftId } from '../sim/types';
import { boxesOverlap, niceScale, screenToWorld, worldToScreen, zoomAt, type LabelBox, type MapView } from './mapMath';
import { airportDisplayName, runwayUsable, type Airport, type LakeStart, type ScenicStart, type StartChoiceLike, type StartMode } from './spawn';
import { M_PER_NM, formatElevation, type UnitSystem } from './units';
import type { Bindings } from '../input/bindings';
import { resolveBinding } from '../input/logic';

/** Zoom limits of the map in metres per CSS pixel. */
export const MIN_MPP = 4;
export const MAX_MPP = 600;
/** ICAO / name labels next to the start markers are shown below this zoom (m/px). */
export const MARKER_LABEL_MAX_MPP = 120;

// ------------------------------------------------------------------------------------------ targets + search
export type MapTargetKind = 'airport' | 'lake' | 'scenic';

/** Something the map can start a flight from: airport, lake start (floatplane) or scenic start. */
export interface MapTarget {
  kind: MapTargetKind;
  /** ICAO for airports, start id for lakes and scenic starts. */
  id: string;
  /** ICAO code (airports only, otherwise empty). */
  code: string;
  /** German display name. */
  name: string;
  /** Short secondary text for result lists. */
  detail: string;
  /** World position (x east, z south). */
  x: number; z: number;
  /** Folded name terms (see foldText): matched at the start, at a word start or as a substring. */
  hay: string[];
  /** Folded secondary terms (municipality, blurb): matched at word starts only. */
  det: string[];
  /** Folded type synonyms ("see", "flugplatz" ...): matched at word starts only and ranked last. */
  kw: string[];
}

export const KIND_LABEL: Record<MapTargetKind, string> = { airport: 'Flugplatz', lake: 'Seestart', scenic: 'Szenerie' };
const KIND_ORDER: Record<MapTargetKind, number> = { airport: 0, lake: 1, scenic: 2 };

/** Lower case, diacritics removed, punctuation to single spaces: "Zürich (LSZH)" -> "zurich lszh". */
export function foldText(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, ' ').trim();
}
/** Like foldText but with the German transliteration (ä -> ae, ö -> oe, ü -> ue), so "zuerich" finds Zürich. */
function foldGerman(s: string): string {
  return foldText(s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue'));
}
function hayOf(...terms: string[]): string[] {
  const out = new Set<string>();
  for (const t of terms) { if (!t) continue; out.add(foldText(t)); out.add(foldGerman(t)); }
  out.delete('');
  return [...out];
}

export type Projector = (lonDeg: number, latDeg: number) => ArrayLike<number>;

/** All start targets of the map: airports, then lake starts, then scenic starts. */
export function buildTargets(airports: readonly Airport[], lakes: readonly LakeStart[], scenics: readonly ScenicStart[], project: Projector): MapTarget[] {
  const out: MapTarget[] = [];
  for (const a of airports) {
    const name = airportDisplayName(a.icao, a.name);
    out.push({ kind: 'airport', id: a.icao, code: a.icao, name, detail: a.municipality, x: a.pos[0], z: a.pos[2], hay: hayOf(name, a.name), det: hayOf(a.municipality), kw: hayOf('Flugplatz Flughafen Flugfeld') });
  }
  for (const l of lakes) {
    const p = project(l.lon, l.lat);
    out.push({ kind: 'lake', id: l.id, code: '', name: l.name, detail: 'Seestart', x: p[0], z: p[2], hay: hayOf(l.name), det: [], kw: hayOf('See Seestart Wasser Wasserflugzeug Amphibium') });
  }
  for (const s of scenics) {
    const p = project(s.lon, s.lat);
    out.push({ kind: 'scenic', id: s.id, code: '', name: s.name, detail: s.blurb, x: p[0], z: p[2], hay: hayOf(s.name), det: hayOf(s.blurb), kw: hayOf('Szenerie Landschaft') });
  }
  return out;
}

const wordStart = (hay: string, token: string) => hay.startsWith(token) || hay.includes(' ' + token);

/**
 * Rank of one query token against a target (smaller is better, -1 = no match):
 * 0 exact ICAO, 1 ICAO prefix, 2 name prefix, 3 word start in the name, 4 substring of the name,
 * 5 word start in the secondary text (municipality, blurb), 6 word start of a type synonym ("see", "flugplatz").
 * Secondary text and type synonyms never match inside a word: "see" must not find "Zürich City" via "Zürichsee".
 */
export function tokenRank(t: MapTarget, token: string): number {
  const code = t.code.toLowerCase();
  if (code && code === token) return 0;
  if (code && code.startsWith(token)) return 1;
  let best = -1;
  const take = (r: number) => { if (best < 0 || r < best) best = r; };
  for (const hay of t.hay) {
    if (hay.startsWith(token)) take(2);
    else if (hay.includes(' ' + token)) take(3);
    else if (hay.includes(token)) take(4);
  }
  if (best >= 0) return best;
  if (t.det.some((d) => wordStart(d, token))) return 5;
  if (t.kw.some((k) => wordStart(k, token))) return 6;
  return -1;
}

/**
 * Search over all targets (airports by name and ICAO, lakes, scenic starts). Every word of the query must match;
 * best matches first (ICAO, name prefix, word start, substring, secondary text, type synonym); the worst word
 * decides. Ties keep the order airports, lakes, scenic starts.
 */
export function searchTargets(targets: readonly MapTarget[], query: string, limit = 8): MapTarget[] {
  const tokens = foldText(query).split(' ').filter(Boolean);
  if (!tokens.length) return [];
  const hits: { t: MapTarget; rank: number; i: number }[] = [];
  targets.forEach((t, i) => {
    let rank = 0;
    for (const tok of tokens) {
      const r = tokenRank(t, tok);
      if (r < 0) return;
      rank = Math.max(rank, r);
    }
    hits.push({ t, rank, i });
  });
  hits.sort((a, b) => a.rank - b.rank || KIND_ORDER[a.t.kind] - KIND_ORDER[b.t.kind] || a.i - b.i);
  return hits.slice(0, Math.max(0, limit)).map((x) => x.t);
}

/** Result line as shown in the list and announced to screen readers. */
export function targetTitle(t: MapTarget): string {
  return t.kind === 'airport' ? `${t.code} · ${t.name}` : t.name;
}

/** Arrow-key navigation in a result list: -1 = nothing active; wraps around at both ends. */
export function moveActive(current: number, count: number, dir: 1 | -1): number {
  if (count <= 0) return -1;
  if (current < 0 || current >= count) return dir > 0 ? 0 : count - 1;
  return (current + dir + count) % count;
}

// ------------------------------------------------------------------------------------------ markers
export interface ScreenMarker { target: MapTarget; sx: number; sy: number }

/** Markers inside the viewport (plus a margin so half-visible symbols are still drawn). */
export function visibleMarkers(v: MapView, targets: readonly MapTarget[], margin = 12): ScreenMarker[] {
  const out: ScreenMarker[] = [];
  const p: [number, number] = [0, 0];
  for (const target of targets) {
    worldToScreen(v, target.x, target.z, p);
    if (p[0] < -margin || p[1] < -margin || p[0] > v.w + margin || p[1] > v.h + margin) continue;
    out.push({ target, sx: p[0], sy: p[1] });
  }
  return out;
}

/** Nearest marker within `radius` px of a screen point; airports win ties against lakes and scenic starts. */
export function pickMarker(markers: readonly ScreenMarker[], sx: number, sy: number, radius: number): MapTarget | null {
  let best: ScreenMarker | null = null, bestD = Infinity;
  for (const m of markers) {
    const d = Math.hypot(m.sx - sx, m.sy - sy);
    if (d > radius) continue;
    if (d < bestD - 0.5 || (Math.abs(d - bestD) <= 0.5 && best && KIND_ORDER[m.target.kind] < KIND_ORDER[best.target.kind])) { best = m; bestD = d; }
  }
  return best ? best.target : null;
}

/** Marker labels (ICAO, lake and scenic names) appear once the map is zoomed in far enough. */
export const markerLabelsVisible = (mpp: number) => mpp < MARKER_LABEL_MAX_MPP;
export const markerLabelText = (t: MapTarget) => (t.kind === 'airport' ? t.code : t.name);

/**
 * Simple collision avoidance for marker labels: in priority order each label tries the right side of its
 * marker, then the left; a label that would leave the map or cover another label or any marker is dropped.
 * Returns one box (or null) per input label, same order.
 */
export function layoutMarkerLabels(items: readonly { sx: number; sy: number; w: number }[], bounds: { w: number; h: number }, markerR = 6, labelH = 13, gap = 4): (LabelBox | null)[] {
  const icons: LabelBox[] = items.map((m) => ({ x: m.sx - markerR, y: m.sy - markerR, w: markerR * 2, h: markerR * 2 }));
  const placed: LabelBox[] = [];
  return items.map((m, i) => {
    const y = m.sy - labelH / 2;
    for (const x of [m.sx + markerR + gap, m.sx - markerR - gap - m.w]) {
      const box: LabelBox = { x, y, w: m.w, h: labelH };
      if (box.x < 0 || box.y < 0 || box.x + box.w > bounds.w || box.y + box.h > bounds.h) continue;
      if (placed.some((p) => boxesOverlap(box, p))) continue;
      if (icons.some((ic, j) => j !== i && boxesOverlap(box, ic, 0))) continue;
      placed.push(box);
      return box;
    }
    return null;
  });
}

// ------------------------------------------------------------------------------------------ zoom + pinch
export const clampMpp = (mpp: number) => Math.min(MAX_MPP, Math.max(MIN_MPP, mpp));

/**
 * Zoom factor for one wheel event (> 1 zooms out). A mouse wheel notch (about 100 px) gives 18 %; small trackpad
 * deltas zoom smoothly; ctrl + wheel is the browser's trackpad pinch gesture and gets a stronger response.
 */
export function wheelZoomFactor(deltaY: number, deltaMode = 0, pinchGesture = false): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) return 1;
  let px = deltaMode === 1 ? deltaY * 33 : deltaMode === 2 ? deltaY * 300 : deltaY;
  if (pinchGesture) px *= 4;
  px = Math.max(-300, Math.min(300, px));
  return Math.exp((px / 100) * Math.log(1.18));
}

/** Zoom about a screen point; the world point under it stays where it is (unless the zoom limit is hit, then nothing moves). */
export function zoomView(v: MapView, sx: number, sy: number, factor: number): MapView {
  return zoomAt(v, sx, sy, factor, MIN_MPP, MAX_MPP);
}

export type Pt = readonly [number, number];

/**
 * Two-finger pinch: `v0` is the view when the second finger went down, a0/b0 the fingers then, a1/b1 now.
 * The scale follows the finger distance and the world point that was between the fingers stays between them
 * (so a pinch also pans).
 */
export function pinchView(v0: MapView, a0: Pt, b0: Pt, a1: Pt, b1: Pt): MapView {
  const d0 = Math.hypot(a0[0] - b0[0], a0[1] - b0[1]);
  const d1 = Math.hypot(a1[0] - b1[0], a1[1] - b1[1]);
  const mpp = d0 > 1 && d1 > 1 ? clampMpp((v0.mpp * d0) / d1) : v0.mpp;
  const m0x = (a0[0] + b0[0]) / 2, m0y = (a0[1] + b0[1]) / 2;
  const m1x = (a1[0] + b1[0]) / 2, m1y = (a1[1] + b1[1]) / 2;
  const [wx, wz] = screenToWorld(v0, m0x, m0y);
  const nv: MapView = { ...v0, mpp };
  const [nx, nz] = screenToWorld(nv, m1x, m1y);
  return { ...nv, cx: v0.cx + (wx - nx), cz: v0.cz + (wz - nz) };
}

/** One-finger / mouse drag: view centre after dragging by (dx, dy) screen pixels from the view `v0`. */
export function panView(v0: MapView, dx: number, dy: number): MapView {
  const c = Math.cos(v0.rot), s = Math.sin(v0.rot);
  return { ...v0, cx: v0.cx - (dx * c - dy * s) * v0.mpp, cz: v0.cz - (dx * s + dy * c) * v0.mpp };
}

/**
 * Pointer position in canvas layout pixels. With a CSS zoom on the UI root the bounding rect is in viewport
 * pixels while the canvas works in layout pixels: the ratio rect size / client size corrects that.
 */
export function localPoint(clientX: number, clientY: number, rect: { left: number; top: number; width: number; height: number }, clientW: number, clientH: number): [number, number] {
  const kx = clientW > 0 && rect.width > 0 ? rect.width / clientW : 1;
  const ky = clientH > 0 && rect.height > 0 ? rect.height / clientH : 1;
  return [(clientX - rect.left) / kx, (clientY - rect.top) / ky];
}

// ------------------------------------------------------------------------------------------ scale bar
const num = (v: number) => String(Math.round(v * 100) / 100).replace('.', ',');

/** Map distance in the chosen unit system: NM for aviation, m / km for metric (decimal comma, no padding zeros). */
export function formatScale(meters: number, u: UnitSystem): string {
  if (u === 'aviation') return `${num(meters / M_PER_NM)} NM`;
  return meters < 1000 ? `${num(meters)} m` : `${num(meters / 1000)} km`;
}

/** Scale bar of about `targetPx`: a round 1-2-5 length in the chosen units (NM or m/km), its width in px and its label. */
export function scaleBar(mpp: number, targetPx: number, u: UnitSystem): { meters: number; px: number; label: string } {
  const unit = u === 'aviation' ? M_PER_NM : 1;
  const s = niceScale(mpp / unit, targetPx);
  const meters = s.meters * unit;
  return { meters, px: s.px, label: formatScale(meters, u) };
}

export { formatElevation };

// ------------------------------------------------------------------------------------------ view state, legend, map key
/** Follow state of the map: either it follows the aircraft or it shows a free centre (panX, panZ). */
export interface FollowState { follow: boolean; panX: number; panZ: number }
/**
 * Every mode change starts centred on the aircraft again: a search hit or a pan of the large map must never leave
 * the small corner map (or the next large map) standing on another place without the own position.
 */
export function followStateForMode(_mode: 'off' | 'small' | 'large'): FollowState {
  return { follow: true, panX: 0, panZ: 0 };
}

/** The corner map drops its texts (place names, "N", scale, range rings' labels) below this edge length in CSS px. */
export const SMALL_MAP_LABEL_MIN_PX = 140;
export function smallMapLabelsVisible(w: number, h: number): boolean {
  return Math.min(w, h) >= SMALL_MAP_LABEL_MIN_PX;
}

/** Legend: the stored choice wins; without one it starts collapsed on narrow or low viewports. */
export const LEGEND_KEY = 'fsim.map.legend.v1';
export function legendOpen(stored: string | null | undefined, viewportW: number, viewportH: number): boolean {
  if (stored === '1') return true;
  if (stored === '0') return false;
  return viewportW >= 900 && viewportH >= 560;
}

interface KeyLike { code: string; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean; metaKey?: boolean }
/**
 * Does this key event trigger the bound `event` action (e.g. 'map')? Uses the input system's own resolution (Ctrl / Alt
 * held but not listed prevent a match, the most specific modifier set wins). The large map is a dialog, so the input
 * system ignores its keys: the map closes itself with whatever key the user bound to "Karte".
 */
export function keyTriggersEvent(bindings: Bindings, e: KeyLike, event: string): boolean {
  if (e.metaKey) return false;
  const b = resolveBinding(bindings[e.code], { ctrl: !!e.ctrlKey, alt: !!e.altKey, shift: !!e.shiftKey });
  return !!b && b.action.type === 'event' && b.action.name === event;
}

// ------------------------------------------------------------------------------------------ start popover
export interface RunwayOption {
  /** Index into airport.runways. */
  runway: number;
  end: 0 | 1;
  /** Runway designator of this direction, e.g. "14" or "32". */
  id: string;
  length: number;
  surface: string;
  /** A ground start on this runway is possible with the current aircraft. */
  ground: boolean;
}
export interface ModeOption { mode: StartMode; label: string; enabled: boolean; /** Why the option is disabled. */ reason?: string }
export interface StartPopover {
  kind: MapTargetKind;
  title: string;
  subtitle: string;
  /** Runway directions as chips (airports only). */
  runways: RunwayOption[];
  /** Preselected chip, -1 when there is none. */
  selected: number;
  /** Hint shown instead of / in addition to the start buttons. */
  note: string | null;
}

const SURFACE_DE: [RegExp, string][] = [[/asph/i, 'Asphalt'], [/conc/i, 'Beton'], [/grass|turf/i, 'Gras'], [/gravel/i, 'Kies'], [/dirt|sand|unpaved/i, 'Naturpiste']];
export function surfaceLabel(surface: string): string {
  for (const [re, de] of SURFACE_DE) if (re.test(surface)) return de;
  return surface ? surface[0].toUpperCase() + surface.slice(1) : '';
}

/** Every runway direction of an airport, in data order (both ends of each runway). */
export function runwayOptions(ap: Airport, aircraft: AircraftId): RunwayOption[] {
  const out: RunwayOption[] = [];
  ap.runways.forEach((rw, runway) => {
    const ground = runwayUsable(rw, aircraft, 'ground');
    for (const end of [0, 1] as const) out.push({ runway, end, id: rw.ends[end].id, length: rw.length, surface: rw.surface, ground });
  });
  return out;
}

export const MODE_BUTTON_LABEL: Record<StartMode, string> = { ground: 'Am Boden', approach: 'Anflug', air: 'Luft', cruise: 'Reiseflug' };
export const A320_GROUND_REASON = 'Am Boden: Der A320 braucht eine befestigte Piste ab 1800 m.';
export const LAKE_ONLY_FLOATPLANE = 'Seestarts sind nur mit dem Amphibium (Cessna 172 Amphibium) möglich. Wähle es im Menü unter «Flugzeug».';
export const NO_RUNWAY_NOTE = 'Dieser Flugplatz hat keine nutzbare Piste. Ein Start ist hier nicht möglich.';

/**
 * Start positions for a target with the current aircraft and (airports) the selected runway direction.
 * Airports: Am Boden / Anflug / Luft, plus Reiseflug for the A320; lakes: on the water, floatplane only; scenic: in the air.
 */
export function modeOptions(kind: MapTargetKind, aircraft: AircraftId, rw: RunwayOption | null): ModeOption[] {
  if (kind === 'lake') return aircraft === 'c172f' ? [{ mode: 'ground', label: 'Auf dem Wasser', enabled: true }] : [];
  if (kind === 'scenic') return [{ mode: 'air', label: 'In der Luft', enabled: true }];
  if (!rw) return [];
  const modes: StartMode[] = ['ground', 'approach', 'air', ...(aircraft === 'a320' ? (['cruise'] as const) : [])];
  return modes.map((mode) => {
    const enabled = mode !== 'ground' || rw.ground;
    return { mode, label: MODE_BUTTON_LABEL[mode], enabled, ...(enabled ? {} : { reason: A320_GROUND_REASON }) };
  });
}

/** Popover model for a target. `airport` must be given for airport targets. */
export function startPopover(t: MapTarget, aircraft: AircraftId, u: UnitSystem, airport?: Airport | null, lake?: LakeStart | null): StartPopover {
  if (t.kind === 'airport') {
    const runways = airport ? runwayOptions(airport, aircraft) : [];
    const firstGround = runways.findIndex((r) => r.ground);
    const place = airport ? [airport.municipality, formatElevation(airport.elevation, u)].filter(Boolean).join(' · ') : '';
    return {
      kind: 'airport', title: targetTitle(t), subtitle: place, runways,
      selected: runways.length ? Math.max(0, firstGround) : -1,
      note: runways.length ? null : NO_RUNWAY_NOTE,
    };
  }
  if (t.kind === 'lake') {
    return {
      kind: 'lake', title: t.name, subtitle: lake ? `Seestart · Wasserspiegel ${formatElevation(lake.surface, u)}` : 'Seestart',
      runways: [], selected: -1, note: aircraft === 'c172f' ? null : LAKE_ONLY_FLOATPLANE,
    };
  }
  return { kind: 'scenic', title: t.name, subtitle: `Szenerie · ${t.detail}`, runways: [], selected: -1, note: null };
}

/** The start choice handed to startAt() (same structure the menu stores). */
export function startChoice(t: MapTarget, rw: RunwayOption | null, mode: StartMode): StartChoiceLike {
  if (t.kind === 'airport') return { kind: 'airport', id: t.id, runway: rw?.runway ?? 0, end: rw?.end ?? 0, mode };
  if (t.kind === 'lake') return { kind: 'lake', id: t.id, runway: 0, end: 0, mode: 'ground' };
  return { kind: 'scenic', id: t.id, runway: 0, end: 0, mode: 'air' };
}
