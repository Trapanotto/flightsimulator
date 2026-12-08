import { describe, expect, it } from 'vitest';
import { wgs84ToWorld } from '../../core/geo';
import { screenToWorld, worldToScreen, type MapView } from '../mapMath';
import {
  A320_GROUND_REASON, LAKE_ONLY_FLOATPLANE, MARKER_LABEL_MAX_MPP, MAX_MPP, MIN_MPP, NO_RUNWAY_NOTE,
  buildTargets, clampMpp, foldText, formatElevation, formatScale, layoutMarkerLabels, localPoint, markerLabelText, markerLabelsVisible,
  modeOptions, moveActive, panView, pickMarker, pinchView, runwayOptions, scaleBar, searchTargets, startChoice, startPopover, surfaceLabel,
  targetTitle, visibleMarkers, wheelZoomFactor, zoomView, type MapTarget,
  SMALL_MAP_LABEL_MIN_PX, followStateForMode, keyTriggersEvent, legendOpen, smallMapLabelsVisible, tokenRank,
} from '../mapLogic';
import { DEFAULT_BINDINGS } from '../../input/bindings';
import { formatElevation as unitsElevation } from '../units';
import { LAKE_STARTS, SCENIC_STARTS, getAirports, resolveStart, type Airport } from '../spawn';

const airports = getAirports();
const targets = buildTargets(airports, LAKE_STARTS, SCENIC_STARTS, (lon, lat) => wgs84ToWorld(lon, lat, 0));
const find = (q: string, limit?: number) => searchTargets(targets, q, limit).map((t) => `${t.kind}:${t.id}`);
const target = (kind: MapTarget['kind'], id: string) => targets.find((t) => t.kind === kind && t.id === id)!;
const airport = (icao: string): Airport => airports.find((a) => a.icao === icao)!;
const view = (p: Partial<MapView> = {}): MapView => ({ cx: 1000, cz: -2000, mpp: 50, rot: 0, w: 800, h: 600, ...p });

describe('Karte: Suchziele', () => {
  it('enthält alle Flugplätze, Seestarts und Szenerie-Starts genau einmal', () => {
    expect(targets.filter((t) => t.kind === 'airport')).toHaveLength(airports.length);
    expect(targets.filter((t) => t.kind === 'lake').map((t) => t.id)).toEqual(LAKE_STARTS.map((l) => l.id));
    expect(targets.filter((t) => t.kind === 'scenic').map((t) => t.id)).toEqual(SCENIC_STARTS.map((s) => s.id));
    expect(new Set(targets.map((t) => `${t.kind}:${t.id}`)).size).toBe(targets.length);
    for (const t of targets) { expect(Number.isFinite(t.x) && Number.isFinite(t.z)).toBe(true); expect(t.name.length).toBeGreaterThan(0); }
  });
  it('Positionen: Flugplatz am Bezugspunkt, See und Szenerie am Startpunkt', () => {
    const zrh = target('airport', 'LSZH');
    expect([zrh.x, zrh.z]).toEqual([airport('LSZH').pos[0], airport('LSZH').pos[2]]);
    const thun = target('lake', 'thunersee'), l = LAKE_STARTS.find((x) => x.id === 'thunersee')!;
    const p = wgs84ToWorld(l.lon, l.lat, 0);
    expect([thun.x, thun.z]).toEqual([p[0], p[2]]);
  });
  it('foldText: Kleinschreibung, ohne Akzente und Satzzeichen', () => {
    expect(foldText('  Zürich (LSZH) ')).toBe('zurich lszh');
    expect(foldText('Lac Léman / Genfersee')).toBe('lac leman genfersee');
  });
});

describe('Karte: Suche', () => {
  it('leere Eingabe liefert nichts, Unsinn liefert nichts («Keine Treffer»)', () => {
    expect(find('')).toEqual([]);
    expect(find('   ')).toEqual([]);
    expect(find('xyzzy')).toEqual([]);
  });
  it('findet Flugplätze über ICAO (ganz oder Anfang, Gross-/Kleinschreibung egal)', () => {
    expect(find('LSZH')[0]).toBe('airport:LSZH');
    expect(find('lszb')).toEqual(['airport:LSZB']);
    const lsg = find('lsg', 20);
    expect(lsg.length).toBeGreaterThanOrEqual(5);
    expect(lsg.every((x) => x.startsWith('airport:LSG'))).toBe(true);
  });
  it('findet Flugplätze über den Namen (deutsch, Datenname, Ort; Umlaute und ue-Umschrift)', () => {
    expect(find('zürich')[0]).toBe('airport:LSZH');
    expect(find('zurich')[0]).toBe('airport:LSZH');
    expect(find('zuerich')[0]).toBe('airport:LSZH');
    expect(find('Bern-Belp')).toEqual(['airport:LSZB']);
    expect(find('samedan')).toEqual(['airport:LSZS']);
    expect(find('engadin')).toEqual(['airport:LSZS']);
    expect(find('dübendorf')).toEqual(['airport:LSMD']);
    expect(find('flughafen genf')).toEqual(['airport:LSGG']);
  });
  it('findet Seen (Seestarts)', () => {
    expect(find('thunersee')).toEqual(['lake:thunersee']);
    expect(find('maggiore')).toEqual(['lake:maggiore']);
    expect(find('zürichsee')).toContain('lake:zuerichsee');
    expect(find('seestart')).toEqual(LAKE_STARTS.map((l) => `lake:${l.id}`));
  });
  it('findet Szenerie-Starts aus spawn.ts', () => {
    expect(find('eiger')).toEqual(['scenic:eiger']);
    expect(find('matterhorn')).toEqual(['scenic:matterhorn']);
    expect(find('aletsch')).toEqual(['scenic:aletsch']);
    expect(find('säntis')).toEqual(['scenic:saentis']);
    expect(find('rheinfall')).toEqual(['scenic:rheinfall']);
    for (const s of SCENIC_STARTS) expect(find(s.name), s.name).toContain(`scenic:${s.id}`);
    for (const l of LAKE_STARTS) expect(find(l.name), l.name).toContain(`lake:${l.id}`);
    for (const a of airports) expect(find(a.icao)[0], a.icao).toBe(`airport:${a.icao}`);
  });
  it('gleicher Name als See und als Szenerie: beide Treffer, See vor Szenerie', () => {
    expect(find('vierwaldstättersee')).toEqual(['lake:vierwaldstaettersee', 'scenic:vierwaldstaettersee']);
  });
  it('Reihenfolge: ICAO vor Wortanfang vor Teilwort, Namenstreffer vor Stichwort; Limit gilt', () => {
    expect(find('zürich').slice(0, 3)).toEqual(['airport:LSZH', 'lake:zuerichsee', 'scenic:zuerich']);
    expect(find('see', 3)).toHaveLength(3);
    expect(find('flug', 50).length).toBeGreaterThanOrEqual(airports.length);
    // mehrere Wörter müssen alle passen
    expect(find('flugplatz locarno')).toEqual(['airport:LSZL']);
    expect(find('flugplatz matterhorn')).toEqual([]);
  });
  it('Titelzeile eines Treffers', () => {
    expect(targetTitle(target('airport', 'LSZH'))).toBe('LSZH · Flughafen Zürich');
    expect(targetTitle(target('scenic', 'eiger'))).toBe('Eiger Nordwand');
  });
});

describe('Karte: Trefferliste mit Pfeiltasten', () => {
  it('bewegt sich mit Umbruch an beiden Enden', () => {
    expect(moveActive(0, 3, 1)).toBe(1);
    expect(moveActive(2, 3, 1)).toBe(0);
    expect(moveActive(0, 3, -1)).toBe(2);
    expect(moveActive(-1, 3, 1)).toBe(0);
    expect(moveActive(-1, 3, -1)).toBe(2);
    expect(moveActive(7, 3, 1)).toBe(0);
  });
  it('leere Liste hat keinen aktiven Eintrag', () => {
    expect(moveActive(0, 0, 1)).toBe(-1);
    expect(moveActive(-1, 0, -1)).toBe(-1);
  });
});

describe('Karte: Marker', () => {
  const zrh = target('airport', 'LSZH');
  it('nur Marker im Ausschnitt (mit Rand), an der richtigen Bildschirmposition', () => {
    const v = view({ cx: zrh.x, cz: zrh.z, mpp: 100 });
    const ms = visibleMarkers(v, targets);
    const m = ms.find((x) => x.target === zrh)!;
    expect(m.sx).toBeCloseTo(400); expect(m.sy).toBeCloseTo(300);
    for (const x of ms) { expect(x.sx).toBeGreaterThanOrEqual(-12); expect(x.sx).toBeLessThanOrEqual(812); expect(x.sy).toBeGreaterThanOrEqual(-12); expect(x.sy).toBeLessThanOrEqual(612); }
    expect(ms.some((x) => x.target.id === 'LSGG')).toBe(false); // Genf ist 230 km entfernt
    // ganz herausgezoomt sind alle Arten sichtbar
    const all = visibleMarkers(view({ cx: 60_000, cz: 10_000, mpp: 600, w: 1200, h: 800 }), targets);
    expect(new Set(all.map((x) => x.target.kind))).toEqual(new Set(['airport', 'lake', 'scenic']));
  });
  it('Treffer: nächster Marker innerhalb des Radius, sonst keiner', () => {
    const ms = [
      { target: target('airport', 'LSZH'), sx: 100, sy: 100 },
      { target: target('scenic', 'zuerich'), sx: 120, sy: 100 },
    ];
    expect(pickMarker(ms, 103, 101, 14)?.id).toBe('LSZH');
    expect(pickMarker(ms, 118, 100, 14)?.id).toBe('zuerich');
    expect(pickMarker(ms, 160, 100, 14)).toBeNull();
    expect(pickMarker([], 0, 0, 14)).toBeNull();
    // gleich weit weg: der Flugplatz gewinnt
    expect(pickMarker([ms[1]!, ms[0]!], 110, 100, 14)?.kind).toBe('airport');
  });
  it('Labels ab Zoom < 120 m/px: ICAO für Flugplätze, Name für See und Szenerie', () => {
    expect(MARKER_LABEL_MAX_MPP).toBe(120);
    expect(markerLabelsVisible(119.9)).toBe(true);
    expect(markerLabelsVisible(120)).toBe(false);
    expect(markerLabelsVisible(400)).toBe(false);
    expect(markerLabelText(zrh)).toBe('LSZH');
    expect(markerLabelText(target('lake', 'thunersee'))).toBe('Thunersee');
  });
  it('Label-Kollision: rechts, sonst links, sonst kein Label; nie über einem anderen Marker', () => {
    const b = { w: 400, h: 300 };
    // frei: rechts vom Marker
    expect(layoutMarkerLabels([{ sx: 100, sy: 100, w: 30 }], b)[0]).toEqual({ x: 110, y: 93.5, w: 30, h: 13 });
    // am rechten Rand: links
    expect(layoutMarkerLabels([{ sx: 390, sy: 100, w: 30 }], b)[0]!.x).toBe(350);
    // zwei Marker dicht nebeneinander: der zweite weicht nach links aus
    const two = layoutMarkerLabels([{ sx: 100, sy: 100, w: 30 }, { sx: 104, sy: 108, w: 30 }], b);
    expect(two[0]!.x).toBe(110);
    expect(two[1]!.x).toBe(104 - 10 - 30);
    // Label würde einen anderen Marker verdecken: links versuchen
    const cover = layoutMarkerLabels([{ sx: 100, sy: 100, w: 40 }, { sx: 130, sy: 100, w: 10 }], b);
    expect(cover[0]!.x).toBe(50);
    // kein Platz auf beiden Seiten: kein Label, Marker bleibt
    const none = layoutMarkerLabels([{ sx: 100, sy: 100, w: 30 }, { sx: 100, sy: 104, w: 30 }, { sx: 100, sy: 96, w: 30 }], { w: 400, h: 300 });
    expect(none.filter(Boolean).length).toBeLessThan(3);
    expect(none).toHaveLength(3);
    // akzeptierte Labels überlappen sich nie
    const many = Array.from({ length: 12 }, (_, i) => ({ sx: 60 + (i % 4) * 22, sy: 60 + Math.floor(i / 4) * 9, w: 34 }));
    const boxes = layoutMarkerLabels(many, b).filter((x): x is NonNullable<typeof x> => !!x);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const p = boxes[i]!, q = boxes[j]!;
      expect(p.x < q.x + q.w && p.x + p.w > q.x && p.y < q.y + q.h && p.y + p.h > q.y).toBe(false);
    }
  });
});

describe('Karte: Zoom-Mathematik', () => {
  it('Mausrad: Kerbe = 18 %, Richtung, weiche Trackpad-Schritte, Begrenzung', () => {
    expect(wheelZoomFactor(100)).toBeCloseTo(1.18);
    expect(wheelZoomFactor(-100)).toBeCloseTo(1 / 1.18);
    expect(wheelZoomFactor(0)).toBe(1);
    expect(wheelZoomFactor(NaN)).toBe(1);
    expect(wheelZoomFactor(4)).toBeGreaterThan(1);
    expect(wheelZoomFactor(4)).toBeLessThan(1.01);
    expect(wheelZoomFactor(3, 1)).toBeCloseTo(wheelZoomFactor(99)); // Zeilenmodus
    expect(wheelZoomFactor(5000)).toBeCloseTo(wheelZoomFactor(300)); // begrenzt
    expect(wheelZoomFactor(10, 0, true)).toBeCloseTo(wheelZoomFactor(40)); // Trackpad-Pinch (Strg + Rad)
    expect(wheelZoomFactor(100) * wheelZoomFactor(-100)).toBeCloseTo(1);
  });
  it('Zoom um den Cursor: der Kartenpunkt unter dem Cursor bleibt stehen (auch gedreht)', () => {
    for (const rot of [0, 0.7, -2.1]) {
      const v = view({ rot });
      const before = screenToWorld(v, 620, 140);
      const nv = zoomView(v, 620, 140, 1 / 1.5);
      expect(nv.mpp).toBeCloseTo(50 / 1.5);
      const after = screenToWorld(nv, 620, 140);
      expect(after[0]).toBeCloseTo(before[0], 6); expect(after[1]).toBeCloseTo(before[1], 6);
    }
    // Zoom um die Mitte verschiebt die Karte nicht
    const c = zoomView(view(), 400, 300, 2);
    expect(c.cx).toBeCloseTo(1000); expect(c.cz).toBeCloseTo(-2000);
  });
  it('Zoomgrenzen', () => {
    expect(clampMpp(1)).toBe(MIN_MPP);
    expect(clampMpp(1e6)).toBe(MAX_MPP);
    expect(zoomView(view({ mpp: MIN_MPP }), 10, 10, 0.5).mpp).toBe(MIN_MPP);
    expect(zoomView(view({ mpp: MAX_MPP }), 10, 10, 2).mpp).toBe(MAX_MPP);
    // an der Grenze bewegt sich nichts
    const v = view({ mpp: MIN_MPP });
    expect(zoomView(v, 10, 10, 0.5)).toEqual(v);
  });
  it('Pinch: Finger doppelt so weit auseinander = doppelt so nah; der Punkt zwischen den Fingern bleibt dort', () => {
    const v0 = view();
    const nv = pinchView(v0, [300, 300], [500, 300], [200, 300], [600, 300]);
    expect(nv.mpp).toBeCloseTo(25);
    const mid0 = screenToWorld(v0, 400, 300), mid1 = screenToWorld(nv, 400, 300);
    expect(mid1[0]).toBeCloseTo(mid0[0]); expect(mid1[1]).toBeCloseTo(mid0[1]);
    // jeder Finger bleibt auf seinem Kartenpunkt
    const a0 = screenToWorld(v0, 300, 300), a1 = worldToScreen(nv, a0[0], a0[1]);
    expect(a1[0]).toBeCloseTo(200); expect(a1[1]).toBeCloseTo(300);
  });
  it('Pinch: beide Finger gleich verschoben = Verschieben ohne Zoom; Zusammenziehen zoomt heraus', () => {
    const v0 = view({ rot: 0.4 });
    const moved = pinchView(v0, [300, 300], [500, 300], [340, 250], [540, 250]);
    expect(moved.mpp).toBeCloseTo(v0.mpp);
    const w0 = screenToWorld(v0, 400, 300), s1 = worldToScreen(moved, w0[0], w0[1]);
    expect(s1[0]).toBeCloseTo(440); expect(s1[1]).toBeCloseTo(250);
    expect(pinchView(v0, [300, 300], [500, 300], [350, 300], [450, 300]).mpp).toBeCloseTo(100);
  });
  it('Pinch: Grenzen und entartete Eingaben', () => {
    const v0 = view({ mpp: 500 });
    expect(pinchView(v0, [300, 300], [500, 300], [399, 300], [401, 300]).mpp).toBe(MAX_MPP);
    expect(pinchView(view({ mpp: 5 }), [399, 300], [403, 300], [0, 300], [800, 300]).mpp).toBe(MIN_MPP);
    // Finger am selben Punkt: kein Zoom, kein NaN
    const same = pinchView(v0, [400, 300], [400, 300], [400, 300], [400, 300]);
    expect(same.mpp).toBe(500); expect(Number.isFinite(same.cx) && Number.isFinite(same.cz)).toBe(true);
  });
  it('Ziehen: der gegriffene Kartenpunkt folgt dem Zeiger (auch bei Kurs oben)', () => {
    for (const rot of [0, 1.1]) {
      const v0 = view({ rot });
      const w = screenToWorld(v0, 200, 200);
      const nv = panView(v0, 60, -35);
      const s = worldToScreen(nv, w[0], w[1]);
      expect(s[0]).toBeCloseTo(260); expect(s[1]).toBeCloseTo(165);
      expect(nv.mpp).toBe(v0.mpp);
    }
  });
  it('Zeigerposition berücksichtigt die Oberflächen-Skalierung (CSS-Zoom)', () => {
    expect(localPoint(150, 90, { left: 50, top: 40, width: 800, height: 600 }, 800, 600)).toEqual([100, 50]);
    // Zoom 1.25: 1000 px breit auf dem Bildschirm, 800 Layout-Pixel
    expect(localPoint(550, 415, { left: 50, top: 40, width: 1000, height: 750 }, 800, 600)).toEqual([400, 300]);
    expect(localPoint(10, 10, { left: 0, top: 0, width: 0, height: 0 }, 0, 0)).toEqual([10, 10]);
  });
});

describe('Karte: Massstab und Einheiten', () => {
  it('metrisch: runde Meter und Kilometer', () => {
    expect(scaleBar(10, 100, 'metric')).toEqual({ meters: 1000, px: 100, label: '1 km' });
    expect(scaleBar(4, 110, 'metric').label).toBe('500 m');
    expect(scaleBar(70, 110, 'metric').label).toBe('10 km');
    expect(scaleBar(600, 110, 'metric').label).toBe('50 km');
  });
  it('Luftfahrt: runde nautische Meilen', () => {
    const s = scaleBar(70, 110, 'aviation');
    expect(s.label).toBe('5 NM');
    expect(s.meters).toBeCloseTo(9260);
    expect(s.px).toBeCloseTo(9260 / 70);
    expect(scaleBar(4, 110, 'aviation').label).toBe('0,2 NM');
    expect(scaleBar(600, 110, 'aviation').label).toBe('50 NM');
  });
  it('der Balken bleibt nahe an der Zielbreite', () => {
    for (const u of ['metric', 'aviation'] as const) for (const mpp of [4, 9, 23, 70, 150, 333, 600]) {
      const s = scaleBar(mpp, 110, u);
      expect(s.px).toBeGreaterThan(110 * 0.6); expect(s.px).toBeLessThan(110 * 1.6);
      expect(s.px).toBeCloseTo(s.meters / mpp);
    }
  });
  it('Formatierung mit Dezimalkomma, Höhen in m oder ft', () => {
    expect(formatScale(250, 'metric')).toBe('250 m');
    expect(formatScale(2500, 'metric')).toBe('2,5 km');
    expect(formatScale(926, 'aviation')).toBe('0,5 NM');
    expect(formatScale(3 * 1852, 'aviation')).toBe('3 NM');
    expect(formatElevation(432, 'metric')).toBe('432 m');
    expect(formatElevation(432, 'aviation')).toBe('1417 ft');
  });
});

describe('Karte: Popover «Hier starten»', () => {
  it('Flugplatz: jede Pistenrichtung als Chip, in Datenreihenfolge', () => {
    const zrh = runwayOptions(airport('LSZH'), 'c172');
    expect(zrh.map((r) => r.id)).toEqual(['10', '28', '14', '32', '16', '34']);
    expect(zrh.map((r) => [r.runway, r.end])).toEqual([[0, 0], [0, 1], [1, 0], [1, 1], [2, 0], [2, 1]]);
    expect(zrh.every((r) => r.ground)).toBe(true);
    for (const a of airports) {
      const o = runwayOptions(a, 'pc21');
      expect(o).toHaveLength(a.runways.length * 2);
      expect(new Set(o.map((r) => `${r.runway}/${r.end}`)).size).toBe(o.length);
    }
  });
  it('Flugplatz: Titel, Ort und Höhe in der gewählten Einheit, erste nutzbare Piste vorgewählt', () => {
    const p = startPopover(target('airport', 'LSZB'), 'c172', 'metric', airport('LSZB'));
    expect(p.title).toBe('LSZB · Flughafen Bern-Belp');
    expect(p.subtitle).toBe(`${airport('LSZB').municipality} · ${Math.round(airport('LSZB').elevation)} m`);
    expect(startPopover(target('airport', 'LSZB'), 'c172', 'aviation', airport('LSZB')).subtitle).toMatch(/ ft$/);
    expect(p.runways.length).toBe(8);
    expect(p.selected).toBe(0);
    expect(p.note).toBeNull();
  });
  it('Am Boden / Anflug / Luft für jedes Flugzeug; Reiseflug nur für den A320', () => {
    const rw = runwayOptions(airport('LSZH'), 'pc21')[0]!;
    for (const ac of ['pc21', 'fa18', 'c172', 'c172f'] as const) {
      const m = modeOptions('airport', ac, rw);
      expect(m.map((x) => x.label)).toEqual(['Am Boden', 'Anflug', 'Luft']);
      expect(m.map((x) => x.mode)).toEqual(['ground', 'approach', 'air']);
      expect(m.every((x) => x.enabled)).toBe(true);
    }
    expect(modeOptions('airport', 'a320', runwayOptions(airport('LSZH'), 'a320')[0]!).map((x) => x.label)).toEqual(['Am Boden', 'Anflug', 'Luft', 'Reiseflug']);
    expect(modeOptions('airport', 'c172', null)).toEqual([]);
  });
  it('A320: Bodenstart nur auf befestigter Piste ab 1800 m; vorgewählt wird eine nutzbare Piste', () => {
    const bern = runwayOptions(airport('LSZB'), 'a320');
    expect(bern.every((r) => !r.ground)).toBe(true); // 1730 m Asphalt, sonst Gras
    const m = modeOptions('airport', 'a320', bern[0]!);
    expect(m.find((x) => x.mode === 'ground')).toEqual({ mode: 'ground', label: 'Am Boden', enabled: false, reason: A320_GROUND_REASON });
    expect(m.filter((x) => x.enabled).map((x) => x.mode)).toEqual(['approach', 'air', 'cruise']);
    // Sitten: 07/25 Asphalt 2000 m geht, die Graspiste nicht
    const sion = runwayOptions(airport('LSGS'), 'a320');
    expect(sion.map((r) => r.ground)).toEqual([true, true, false, false]);
    expect(startPopover(target('airport', 'LSGS'), 'a320', 'metric', airport('LSGS')).selected).toBe(0);
    // für die Cessna ist jede Piste am Boden nutzbar
    expect(runwayOptions(airport('LSZB'), 'c172').every((r) => r.ground)).toBe(true);
  });
  it('Flugplatz ohne nutzbare Piste: Hinweis statt Startknöpfen', () => {
    const empty: Airport = { ...airport('LSZH'), runways: [] };
    const p = startPopover(target('airport', 'LSZH'), 'c172', 'metric', empty);
    expect(p.runways).toEqual([]);
    expect(p.selected).toBe(-1);
    expect(p.note).toBe(NO_RUNWAY_NOTE);
    expect(modeOptions('airport', 'c172', null)).toEqual([]);
  });
  it('See: nur mit dem Amphibium, sonst Hinweis', () => {
    const lake = target('lake', 'thunersee'), l = LAKE_STARTS.find((x) => x.id === 'thunersee')!;
    expect(modeOptions('lake', 'c172f', null)).toEqual([{ mode: 'ground', label: 'Auf dem Wasser', enabled: true }]);
    expect(startPopover(lake, 'c172f', 'metric', null, l).note).toBeNull();
    expect(startPopover(lake, 'c172f', 'metric', null, l).subtitle).toBe('Seestart · Wasserspiegel 558 m');
    for (const ac of ['pc21', 'fa18', 'c172', 'a320'] as const) {
      expect(modeOptions('lake', ac, null)).toEqual([]);
      expect(startPopover(lake, ac, 'metric', null, l).note).toBe(LAKE_ONLY_FLOATPLANE);
    }
  });
  it('Szenerie: Start in der Luft, für jedes Flugzeug', () => {
    for (const ac of ['pc21', 'fa18', 'c172', 'c172f', 'a320'] as const) expect(modeOptions('scenic', ac, null)).toEqual([{ mode: 'air', label: 'In der Luft', enabled: true }]);
    const p = startPopover(target('scenic', 'eiger'), 'pc21', 'metric');
    expect(p.title).toBe('Eiger Nordwand');
    expect(p.subtitle).toBe('Szenerie · 1800 m Wand über Grindelwald');
    expect(p.runways).toEqual([]);
  });
  it('Startwahl entspricht der Menü-Struktur und wird von resolveStart genau so aufgelöst', () => {
    const rw = runwayOptions(airport('LSZH'), 'c172').find((r) => r.id === '32')!;
    const c = startChoice(target('airport', 'LSZH'), rw, 'approach');
    expect(c).toEqual({ kind: 'airport', id: 'LSZH', runway: 1, end: 1, mode: 'approach' });
    expect(resolveStart(c, 'c172').label).toBe('LSZH Flughafen Zürich · Piste 32 · im Anflug 5 km');
    expect(startChoice(target('lake', 'thunersee'), null, 'ground')).toEqual({ kind: 'lake', id: 'thunersee', runway: 0, end: 0, mode: 'ground' });
    expect(resolveStart(startChoice(target('lake', 'thunersee'), null, 'ground'), 'c172f').onWater).toBe(true);
    expect(startChoice(target('scenic', 'matterhorn'), null, 'air')).toEqual({ kind: 'scenic', id: 'matterhorn', runway: 0, end: 0, mode: 'air' });
    expect(resolveStart(startChoice(target('scenic', 'matterhorn'), null, 'air'), 'pc21').label).toBe('Matterhorn');
    // jede Pistenrichtung jedes Platzes ergibt einen gültigen Start mit genau dieser Piste
    for (const a of airports) for (const r of runwayOptions(a, 'c172')) {
      const res = resolveStart(startChoice(targets.find((t) => t.kind === 'airport' && t.id === a.icao)!, r, 'ground'), 'c172');
      expect(res.label, `${a.icao} ${r.id}`).toContain(`Piste ${r.id} `);
      expect(res.spawn.onGround).toBe(true);
    }
  });
  it('Belagsnamen auf Deutsch', () => {
    expect(surfaceLabel('asphalt')).toBe('Asphalt');
    expect(surfaceLabel('concrete')).toBe('Beton');
    expect(surfaceLabel('grass')).toBe('Gras');
    expect(surfaceLabel('')).toBe('');
  });
});

describe('Karte: Gutachten 3 – Ranking, Zentrierung, Legende, Karten-Taste', () => {
  it('«see» findet Seen und «… über den See», aber nicht «Zürich City» (Zürichsee nur im Beschrieb, mitten im Wort)', () => {
    const hits = find('see', 50);
    expect(hits).not.toContain('scenic:zuerich');
    for (const l of LAKE_STARTS) expect(hits).toContain(`lake:${l.id}`);
    expect(hits).toContain('scenic:vierwaldstaettersee');
    expect(hits.every((x) => !x.startsWith('airport:'))).toBe(true);
  });
  it('Typ-Synonyme und Beschrieb passen nur am Wortanfang', () => {
    expect(tokenRank(target('lake', 'thunersee'), 'see')).toBe(4); // Teilstring des Namens
    expect(tokenRank(target('lake', 'maggiore'), 'see')).toBe(6); // nur Typ-Synonym
    expect(tokenRank(target('lake', 'maggiore'), 'ee')).toBe(-1);
    expect(tokenRank(target('scenic', 'zuerich'), 'see')).toBe(-1);
    expect(tokenRank(target('scenic', 'zuerich'), 'altstadt')).toBe(5);
    expect(tokenRank(target('airport', 'LSZH'), 'hafen')).toBe(4); // «Flughafen Zürich»: Teilstring des Namens
    expect(tokenRank(target('airport', 'LSZB'), 'platz')).toBe(-1); // «Flugplatz» als Synonym nur am Wortanfang
  });
  it('Ranking: ICAO > Namensanfang > Wortanfang > Teilstring > Beschrieb > Typ', () => {
    const t = (name: string, extra: Partial<MapTarget> = {}): MapTarget => ({ kind: 'scenic', id: name, code: '', name, detail: '', x: 0, z: 0, hay: [foldText(name)], det: [], kw: [], ...extra });
    const list = [
      t('Typ', { name: 'Anderes', hay: ['anderes'], kw: ['bern'] }),
      t('Beschrieb', { name: 'Gurten', hay: ['gurten'], det: ['hausberg bern'] }),
      t('Oberbern'), t('Flugplatz Bern'), t('Bern Altstadt'),
      t('ICAO', { kind: 'airport', code: 'BERN', name: 'Irgendwo', hay: ['irgendwo'] }),
    ];
    expect(searchTargets(list, 'bern').map((x) => x.id)).toEqual(['ICAO', 'Bern Altstadt', 'Flugplatz Bern', 'Oberbern', 'Beschrieb', 'Typ']);
    expect(list.map((x) => tokenRank(x, 'bern'))).toEqual([6, 5, 4, 3, 2, 0]);
  });
  it('jeder Moduswechsel zentriert wieder auf das Flugzeug (Suchziel bleibt nicht in der Minimap stehen)', () => {
    for (const m of ['off', 'small', 'large'] as const) expect(followStateForMode(m)).toEqual({ follow: true, panX: 0, panZ: 0 });
  });
  it('Minimap unter 140 px Kantenlänge: keine Beschriftungen', () => {
    expect(SMALL_MAP_LABEL_MIN_PX).toBe(140);
    expect(smallMapLabelsVisible(200, 200)).toBe(true);
    expect(smallMapLabelsVisible(140, 140)).toBe(true);
    expect(smallMapLabelsVisible(139, 200)).toBe(false);
    expect(smallMapLabelsVisible(200, 120)).toBe(false);
  });
  it('Legende: gemerkter Zustand gewinnt, sonst auf schmalen oder niedrigen Viewports eingeklappt', () => {
    expect(legendOpen('1', 375, 812)).toBe(true);
    expect(legendOpen('0', 1920, 1080)).toBe(false);
    expect(legendOpen(null, 1280, 720)).toBe(true);
    expect(legendOpen(null, 375, 812)).toBe(false);
    expect(legendOpen(null, 800, 600)).toBe(false);
    expect(legendOpen(undefined, 1024, 500)).toBe(false);
    expect(legendOpen('kaputt', 1280, 720)).toBe(true);
  });
  it('Karten-Taste kommt aus der Belegung (Standard M, umbelegt z.B. Strg + K)', () => {
    const ev = (name: string) => ({ type: 'event' as const, name });
    expect(keyTriggersEvent(DEFAULT_BINDINGS, { code: 'KeyM' }, 'map')).toBe(true);
    expect(keyTriggersEvent(DEFAULT_BINDINGS, { code: 'KeyM', shiftKey: true }, 'map')).toBe(true); // Umschalt zählt nur, wenn verlangt
    expect(keyTriggersEvent(DEFAULT_BINDINGS, { code: 'KeyM', ctrlKey: true }, 'map')).toBe(false);
    expect(keyTriggersEvent(DEFAULT_BINDINGS, { code: 'KeyM', metaKey: true }, 'map')).toBe(false);
    expect(keyTriggersEvent(DEFAULT_BINDINGS, { code: 'KeyK' }, 'map')).toBe(false);
    const re = { KeyK: [{ action: ev('map'), mods: ['ctrl' as const] }], KeyM: [{ action: ev('pause') }] };
    expect(keyTriggersEvent(re, { code: 'KeyM' }, 'map')).toBe(false);
    expect(keyTriggersEvent(re, { code: 'KeyK' }, 'map')).toBe(false);
    expect(keyTriggersEvent(re, { code: 'KeyK', ctrlKey: true }, 'map')).toBe(true);
    expect(keyTriggersEvent({}, { code: 'KeyM' }, 'map')).toBe(false);
  });
  it('Höhe im Popover folgt der Einheiten-Einstellung (gleiche Funktion wie die Flugplatzliste im Menü)', () => {
    const ap = airport('LSZH');
    expect(startPopover(target('airport', 'LSZH'), 'c172', 'metric', ap).subtitle).toContain(unitsElevation(ap.elevation, 'metric'));
    expect(startPopover(target('airport', 'LSZH'), 'c172', 'aviation', ap).subtitle).toContain(unitsElevation(ap.elevation, 'aviation'));
    expect(unitsElevation(432, 'metric')).toBe('432 m');
    expect(unitsElevation(432, 'aviation')).toBe('1417 ft');
    expect(formatElevation).toBe(unitsElevation);
  });
});
