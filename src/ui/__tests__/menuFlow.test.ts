import { describe, expect, it } from 'vitest';
import { MENU_START, activeTimeChip, altitudeText, compassWord, flightTimeText, menuScreen, menuStep, positionText, runwayAt, speedText, type MenuFlow } from '../menuState';
import { formatDuration } from '../units';
import { escStep, type EscState } from '../escChain';
import { parseKeys, promptMarkup } from '../keys';
import { SILHOUETTE_DIMS, SIL_H, SIL_W, dimsText, pathBounds, roundedPath, silhouette } from '../silhouettes';
import { PLANE_BLURB, PLANE_NAME } from '../planeNames';
import { crashCauseShort } from '../flightStats';
import { AIRCRAFT_IDS } from '../../sim/aircraft';
import { CSS } from '../styles';

const run = (s: MenuFlow, ...events: Parameters<typeof menuStep>[1][]) => events.reduce((acc, e) => menuStep(acc.state, e), { state: s, effect: 'none' as ReturnType<typeof menuStep>['effect'] });

describe('Menü-Zustandsautomat', () => {
  it('öffnet ohne Flug als Hauptmenü, mit Flug als Pause', () => {
    expect(menuStep(MENU_START, { type: 'open', started: false }).state).toEqual({ mode: 'main', confirmEnd: false });
    expect(menuStep(MENU_START, { type: 'open', started: true }).state).toEqual({ mode: 'pause', confirmEnd: false });
  });
  it('«Zum Hauptmenü» fragt zuerst nach und beendet den Flug erst nach der Bestätigung', () => {
    const asked = run(MENU_START, { type: 'open', started: true }, { type: 'requestMain' });
    expect(asked.state).toEqual({ mode: 'pause', confirmEnd: true });
    expect(asked.effect).toBe('none');
    const done = menuStep(asked.state, { type: 'confirmEnd' });
    expect(done).toEqual({ state: { mode: 'main', confirmEnd: false }, effect: 'endFlight' });
  });
  it('Abbrechen lässt die Pause unverändert', () => {
    const r = run(MENU_START, { type: 'open', started: true }, { type: 'requestMain' }, { type: 'cancelEnd' });
    expect(r).toEqual({ state: { mode: 'pause', confirmEnd: false }, effect: 'none' });
  });
  it('ohne offene Rückfrage beendet eine Bestätigung nichts', () => {
    const pause = menuStep(MENU_START, { type: 'open', started: true }).state;
    expect(menuStep(pause, { type: 'confirmEnd' })).toEqual({ state: pause, effect: 'none' });
  });
  it('im Hauptmenü gibt es keine Rückfrage', () => {
    expect(menuStep(MENU_START, { type: 'requestMain' }).state.confirmEnd).toBe(false);
  });
  it('Esc schliesst zuerst die Rückfrage, dann das Unterpanel, dann die Pause; das Hauptmenü bleibt', () => {
    const asked = run(MENU_START, { type: 'open', started: true }, { type: 'requestMain' }).state;
    const e1 = menuStep(asked, { type: 'escape', sub: true });
    expect(e1).toEqual({ state: { mode: 'pause', confirmEnd: false }, effect: 'none' });
    expect(menuStep(e1.state, { type: 'escape', sub: true }).effect).toBe('back');
    expect(menuStep(e1.state, { type: 'escape', sub: false }).effect).toBe('resume');
    expect(menuStep(MENU_START, { type: 'escape', sub: false }).effect).toBe('none');
  });
  it('erneutes Öffnen schliesst eine vergessene Rückfrage', () => {
    const asked = run(MENU_START, { type: 'open', started: true }, { type: 'requestMain' }).state;
    expect(menuStep(asked, { type: 'open', started: true }).state.confirmEnd).toBe(false);
  });
  it('Bildschirme: Pause und Hauptmenü haben eigene Titel, Namen und Knöpfe', () => {
    const p = menuScreen('pause'), m = menuScreen('main');
    expect(p.title).toBe('Pause'); expect(p.dialogLabel).toBe('Pause');
    expect(p.cta).toEqual(['resume', 'restart', 'photo', 'mainMenu']);
    expect(m.title).toBe('Willkommen'); expect(m.dialogLabel).toBe('Hauptmenü');
    expect(m.cta).toEqual(['fly', 'photo']);
    expect(m.cta).not.toContain('resume');
  });
  it('nach einem Absturz: Kopf «Abgestürzt», Neustart als Primärknopf, kein «Weiterfliegen», Esc setzt nicht fort', () => {
    const c = menuScreen('pause', true);
    expect(c.title).toBe('Abgestürzt'); expect(c.dialogLabel).toBe('Abgestürzt');
    expect(c.cta[0]).toBe('restart');
    expect(c.cta).not.toContain('resume');
    expect(c.cta).toContain('mainMenu');
    expect(menuScreen('main', true).title).toBe('Willkommen');
    const pause = menuStep(MENU_START, { type: 'open', started: true }).state;
    expect(menuStep(pause, { type: 'escape', sub: false, crashed: true }).effect).toBe('none');
    expect(menuStep(pause, { type: 'escape', sub: true, crashed: true }).effect).toBe('back');
    expect(menuStep(pause, { type: 'escape', sub: false, crashed: false }).effect).toBe('resume');
  });
});

describe('Esc-Kette mit Rückfrage', () => {
  const base: EscState = { popover: false, confirm: false, results: false, menuOpen: true, menuSub: true, started: true, photo: false, mapLarge: false };
  it('die Rückfrage des Menüs wird vor allem anderen im Menü geschlossen', () => {
    expect(escStep({ ...base, menuConfirm: true })).toBe('menuConfirm');
    expect(escStep({ ...base, menuConfirm: false })).toBe('menuBack');
    expect(escStep(base)).toBe('menuBack');
  });
});

describe('Aktueller Flug', () => {
  const lszh = { icao: 'LSZH', name: 'Flughafen Zürich', distance: 1852 * 12, bearing: Math.PI / 4 };
  it('Lage des Flugzeugs vom Platz aus, die Zahl ist ausdrücklich der Kurs zum Platz (Gegenrichtung)', () => {
    expect(positionText(lszh, 'aviation')).toBe('12 NM südwestlich von LSZH Flughafen Zürich · Kurs zum Platz 045°');
    expect(positionText({ ...lszh, distance: 2500, bearing: Math.PI }, 'metric')).toBe('2,5 km nördlich von LSZH Flughafen Zürich · Kurs zum Platz 180°');
    // the reported case: course 154° to the field means the aircraft is north-west of it
    const t = positionText({ ...lszh, distance: 1852 * 1.2, bearing: (154 * Math.PI) / 180 }, 'aviation');
    expect(t).toBe('1,2 NM nordwestlich von LSZH Flughafen Zürich · Kurs zum Platz 154°');
    expect(t).not.toContain('Peilung');
  });
  it('am Platz: auf der Piste, am Boden, darüber; ohne Platz', () => {
    expect(positionText({ ...lszh, distance: 1900, runway: '16' }, 'aviation', true)).toBe('Auf LSZH Flughafen Zürich, Piste 16');
    expect(positionText({ ...lszh, distance: 400 }, 'metric', true)).toBe('Auf LSZH Flughafen Zürich');
    expect(positionText({ ...lszh, distance: 400 }, 'metric')).toBe('Über LSZH Flughafen Zürich');
    expect(positionText({ ...lszh, distance: 600 }, 'metric', true)).toContain('von LSZH');
    expect(positionText({ ...lszh, distance: 1900, runway: '16' }, 'aviation', false)).toContain('NM');
    expect(positionText(null, 'metric')).toBe('Kein Flugplatz in der Nähe');
  });
  it('Piste unter dem Flugzeug, benannt nach der Blickrichtung', () => {
    // runway along +x from (0,0) to (3000,0), 60 m wide; end "09" lands heading east, "27" heading west
    const rw = [{ width: 60, ends: [{ id: '09', pos: [0, 0, 0], heading: Math.PI / 2 }, { id: '27', pos: [3000, 0, 0], heading: (3 * Math.PI) / 2 }] as const }];
    expect(runwayAt(rw, 12, 0, Math.PI / 2)).toBe('09');
    expect(runwayAt(rw, 2990, 10, (3 * Math.PI) / 2 + 0.1)).toBe('27');
    expect(runwayAt(rw, 1500, 80, Math.PI / 2)).toBeNull();
    expect(runwayAt(rw, -200, 0, Math.PI / 2)).toBeNull();
    expect(runwayAt([], 0, 0, 0)).toBeNull();
  });
  it('Flugzeit unter einer Minute in Sekunden', () => {
    expect(flightTimeText(4)).toBe('4 s');
    expect(flightTimeText(59.4)).toBe('59 s');
    expect(flightTimeText(0)).toBe('0 s');
    expect(flightTimeText(NaN)).toBe('0 s');
    expect(flightTimeText(60)).toBe(formatDuration(60));
    expect(flightTimeText(3725)).toBe(formatDuration(3725));
  });
  it('Himmelsrichtungen in acht Sektoren', () => {
    expect(compassWord(0)).toBe('nördlich'); expect(compassWord(350)).toBe('nördlich');
    expect(compassWord(90)).toBe('östlich'); expect(compassWord(-90)).toBe('westlich'); expect(compassWord(225)).toBe('südwestlich');
  });
  it('Höhe mit Höhe über Grund, am Boden und auf dem Wasser', () => {
    expect(altitudeText({ altitude: 2500, agl: 950, onGround: false, onWater: false }, 'metric')).toBe('2 500 m (950 m über Grund)');
    expect(altitudeText({ altitude: 432, agl: 0, onGround: true, onWater: false }, 'metric')).toBe('430 m · am Boden');
    expect(altitudeText({ altitude: 372, agl: 0, onGround: false, onWater: true }, 'aviation')).toBe('1 220 ft · auf dem Wasser');
    // same rounding as the HUD (10 ft): 195 m = 639.8 ft
    expect(altitudeText({ altitude: 195, agl: 0, onGround: true, onWater: false }, 'aviation')).toBe('640 ft · am Boden');
    expect(speedText(51.4444, 'aviation')).toBe('100 kt');
  });
});

describe('Zeit-Schnellwahl', () => {
  const chips = [6.1, 9.5, 13, 19, 20.9, 0.5];
  it('markiert den passenden Chip, sonst keinen', () => {
    expect(activeTimeChip(13, chips)).toBe(2);
    expect(activeTimeChip(13.05, chips)).toBe(2);
    expect(activeTimeChip(14, chips)).toBe(-1);
    expect(activeTimeChip(0.5, chips)).toBe(5);
  });
  it('rechnet über Mitternacht', () => {
    expect(activeTimeChip(23.98, [0.02])).toBe(0);
  });
});

describe('Tastenhinweise', () => {
  it('zerlegt Text mit {Taste} in Tasten und Text', () => {
    expect(parseKeys('{Esc} Menü · {M} Karte')).toEqual([{ key: 'Esc' }, { text: ' Menü · ' }, { key: 'M' }, { text: ' Karte' }]);
    expect(parseKeys('Im Flug: {[} und {]}')).toEqual([{ text: 'Im Flug: ' }, { key: '[' }, { text: ' und ' }, { key: ']' }]);
    expect(parseKeys('ohne Tasten')).toEqual([{ text: 'ohne Tasten' }]);
  });
  it('Prompts fremder Systeme: «Enter: …» wird zur Taste Eingabe', () => {
    expect(promptMarkup('Enter: Fallschirm öffnen')).toBe('{Eingabe} Fallschirm öffnen');
    expect(promptMarkup('Enter: Einsteigen (Pilatus PC-21)')).toBe('{Eingabe} Einsteigen (Pilatus PC-21)');
    expect(promptMarkup('Ausgang gesperrt – Tür vorne links mit Treppe benutzen')).toBe('Ausgang gesperrt – Tür vorne links mit Treppe benutzen');
    expect(promptMarkup('Hinweis: Tür geschlossen')).toBe('Hinweis: Tür geschlossen');
    expect(promptMarkup('F: Klappen {x}')).toBe('{F} Klappen x');
  });
});

describe('Silhouetten', () => {
  it('jeder Typ hat eigene, geschlossene Pfade in Drauf- und Seitenansicht', () => {
    const seen = new Set<string>();
    for (const id of AIRCRAFT_IDS) {
      const s = silhouette(id);
      expect(s.top.length).toBeGreaterThan(0); expect(s.side.length).toBeGreaterThan(0);
      for (const d of [...s.top, ...s.side]) {
        expect(d.startsWith('M')).toBe(true);
        expect(d.endsWith('Z')).toBe(true);
        expect(d.match(/M/g)!.length).toBe(1);      // one closed sub path per path
        expect(/^[MLQZ0-9 .-]+$/.test(d)).toBe(true); // absolute commands only, no NaN
      }
      seen.add(s.top.join('|') + '#' + s.side.join('|'));
    }
    expect(seen.size).toBe(AIRCRAFT_IDS.length);
    // the amphibian is the C172 plus floats
    expect(silhouette('c172f').top.length).toBe(silhouette('c172').top.length + 2);
    expect(silhouette('c172f').top[0]).toBe(silhouette('c172').top[0]);
    expect(silhouette('c172f').side.join()).not.toBe(silhouette('c172').side.join());
  });
  it('Draufsicht: Verhältnis Spannweite/Länge stimmt mit den realen Massen (±5 %)', () => {
    const real: Record<string, [number, number]> = { pc21: [9.1, 11.2], c172: [11.0, 8.3], c172f: [11.0, 8.3], fa18: [12.3, 17.1], a320: [35.8, 37.6] };
    for (const id of AIRCRAFT_IDS) {
      const b = pathBounds(silhouette(id).top);
      const ratio = (b.maxX - b.minX) / (b.maxY - b.minY);
      const want = real[id][0] / real[id][1];
      expect(Math.abs(ratio / want - 1)).toBeLessThan(0.05);
      expect(SILHOUETTE_DIMS[id].span).toBe(real[id][0]);
    }
  });
  it('Draufsicht und Seitenansicht eines Typs haben denselben Massstab; der Rumpf ist rund 96 Einheiten lang', () => {
    for (const id of AIRCRAFT_IDS) {
      const s = silhouette(id), d = SILHOUETTE_DIMS[id];
      const t = pathBounds(s.top), sd = pathBounds(s.side);
      expect((t.maxX - t.minX) / d.span).toBeCloseTo(s.scale, 1);
      expect((t.maxY - t.minY) / d.length).toBeCloseTo(s.scale, 1);
      expect((sd.maxX - sd.minX) / d.length).toBeCloseTo(s.scale, 1);
      // no more tiny crosses: every plan view is at least 60 units in its larger dimension
      expect(Math.max(t.maxX - t.minX, t.maxY - t.minY)).toBeGreaterThan(60);
      expect(sd.maxX - sd.minX).toBeGreaterThan(80); expect(sd.maxX - sd.minX).toBeLessThanOrEqual(96);
    }
  });
  it('alles liegt in der Zeichenfläche, die Ansichten überlappen nicht, Massstabsbalken und Massangabe stimmen', () => {
    for (const id of AIRCRAFT_IDS) {
      const s = silhouette(id), d = SILHOUETTE_DIMS[id];
      const t = pathBounds(s.top), sd = pathBounds(s.side), b = pathBounds(s.bar);
      for (const box of [t, sd, b]) {
        expect(box.minX).toBeGreaterThanOrEqual(0); expect(box.maxX).toBeLessThanOrEqual(SIL_W);
        expect(box.minY).toBeGreaterThanOrEqual(0); expect(box.maxY).toBeLessThanOrEqual(SIL_H);
      }
      expect(sd.minX).toBeGreaterThan(t.maxX);   // side view right of the plan view
      expect(b.minY).toBeGreaterThan(sd.maxY);   // bar below the side view
      expect((b.maxX - b.minX) / s.scale).toBeCloseTo(s.barMetres, 1);
      expect(s.barLabel).toBe(`${s.barMetres} m`);
      expect(s.bar.endsWith('Z')).toBe(true);
      expect(s.dims).toBe(dimsText(id));
      expect(s.dims).toBe(`Spannweite ${d.span.toFixed(1).replace('.', ',')} m · Länge ${d.length.toFixed(1).replace('.', ',')} m`);
    }
    expect(dimsText('pc21')).toBe('Spannweite 9,1 m · Länge 11,2 m');
  });
  it('roundedPath rundet Ecken und schliesst den Pfad', () => {
    expect(roundedPath([[0, 0, 0], [10, 0, 2], [10, 10, 0]])).toBe('M0 0L8 0Q10 0 10 2L10 10Z');
  });
});

describe('Texte', () => {
  it('Flugzeugbeschreibung wiederholt den Namen nicht', () => {
    for (const id of AIRCRAFT_IDS) {
      for (const word of PLANE_NAME[id].split(' ')) if (word.length > 3) expect(PLANE_BLURB[id]).not.toContain(word);
      expect(PLANE_NAME[id]).not.toContain('–');
    }
  });
  it('Absturzursache ohne Aufprallgeschwindigkeit', () => {
    expect(crashCauseShort('terrain')).toBe('Geländeberührung');
    for (const c of ['terrain', 'water', 'gearDownWaterLanding', 'ditching', 'sinking', undefined]) expect(crashCauseShort(c)).not.toMatch(/\d/);
  });
  it('Schweizer Schreibung: kein ß in den Texten dieses Pakets und im CSS', () => {
    const texts = [...Object.values(PLANE_BLURB), ...Object.values(PLANE_NAME), menuScreen('pause').subtitle, menuScreen('main').subtitle, CSS];
    for (const t of texts) expect(t).not.toContain('ß');
  });
  it('Radien nur über Tokens (--r1/--r2/--r3/--pill) oder 50 % für Kreise', () => {
    const bad = (CSS.match(/border-radius:[^;}]+/g) ?? []).filter((r) => !/^border-radius:(var\(--(r1|r2|r3|pill)\)|50%)$/.test(r));
    expect(bad).toEqual([]);
  });
});
