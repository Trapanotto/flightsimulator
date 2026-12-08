import { describe, expect, it } from 'vitest';
import {
  CHIP, HUD, hudBlocks, infoPanelSize, inside, intersects, isPortraitHud, layoutChipPanel, layoutHud, menuButtonRect, minimapRect,
  type HudLayoutInput, type Measure, type Rect,
} from '../hudLayout';
import { fmtDec, fmtInt, hudChips, minusLabel, type ChipState } from '../hudLogic';
import { touchLayout } from '../touch';
import { formatDuration } from '../units';

/** HUD unit as Hud.resize computes it. */
const unit = (w: number, h: number, scale = 1) => Math.max(0.75, Math.min(2.2, Math.min(w / 1280, h / 720))) * scale;
/** Stand-in for canvas measureText: average glyph widths of a bold UI font, generous for capitals. */
const measureFor = (u: number, k = 0.64): Measure => (text, size) => text.length * Math.max(12, size) * u * k;

const state = (over: Partial<Omit<ChipState, 'controls'>> & { controls?: Partial<ChipState['controls']> } = {}): ChipState => ({
  id: 'pc21', gear: 1, flaps: 0, speedBrake: 0, engineRunning: true, onWater: false, ...over,
  controls: { brake: 0, parkingBrake: false, autopilot: false, ...over.controls },
});

describe('hud chips (unteres linkes Panel)', () => {
  const VIEWPORTS: [number, number, number][] = [[1280, 720, 1], [1920, 1080, 1], [375, 812, 1], [812, 375, 1], [1280, 720, 1.5], [1024, 768, 0.8], [2560, 1440, 1.5]];
  const IDS = ['pc21', 'fa18', 'c172', 'c172f', 'a320'];

  it('keine Überlappung, alles im Panel – für alle Zustandskombinationen', () => {
    let checked = 0;
    for (const [W, H, scale] of VIEWPORTS) {
      const u = unit(W, H, scale);
      for (const k of [0.56, 0.64, 0.74]) {
        const measure = measureFor(u, k);
        for (const id of IDS) for (const gear of [0, 0.5, 1]) for (const flaps of [0, 0.2, 0.5, 1]) for (const ap of [false, true])
          for (const engine of [false, true]) for (const water of [false, true]) for (const brake of [0, 1]) for (const sb of [0, 1]) {
            const info = { retractableGear: id !== 'c172', floats: id === 'c172f' };
            const chips = hudChips(state({ id, gear, flaps, speedBrake: sb, engineRunning: engine, onWater: water, controls: { brake, autopilot: ap } }), info, true);
            const l = layoutChipPanel(chips, measure, u, W - 40 * u);
            const panel: Rect = { x: 0, y: 0, w: l.w, h: l.h };
            expect(l.chips).toHaveLength(chips.length);
            expect(l.w).toBeLessThanOrEqual(W - 40 * u + 0.01);
            l.chips.forEach((r, i) => {
              // inside the panel, below the thrust row, with the side padding
              expect(inside(r, { x: CHIP.side * u, y: CHIP.header * u, w: panel.w - 2 * CHIP.side * u, h: panel.h - CHIP.header * u }), `${id} chip ${chips[i].text} @${W}x${H}`).toBe(true);
              // wide enough for its text plus 16u padding
              expect(r.w + 0.5).toBeGreaterThanOrEqual(measure(chips[i].text, CHIP.font, CHIP.weight) + CHIP.padX * u);
              for (let j = 0; j < i; j++) expect(intersects(r, l.chips[j], CHIP.rowGap * u - 0.01), `${chips[i].text} / ${chips[j].text} @${W}x${H}`).toBe(false);
            });
            checked++;
          }
      }
    }
    expect(checked).toBeGreaterThan(10000);
  });

  it('Panel ist mindestens 300u breit und umbricht in eine zweite Zeile', () => {
    const u = 1, l = layoutChipPanel(hudChips(state(), { retractableGear: true, floats: false }, false), measureFor(u), u, 1240);
    expect(l.w).toBeGreaterThanOrEqual(300);
    expect(l.rows).toBe(2);
    expect(l.h).toBe((CHIP.header + 2 * CHIP.height + CHIP.rowGap + CHIP.bottom) * u);
  });

  it('die Chipbreite hängt nicht vom momentanen Wert ab (kein Springen bei Klappen 0 % → 100 %)', () => {
    const u = 1, m = measureFor(u), info = { retractableGear: true, floats: false };
    const a = layoutChipPanel(hudChips(state({ flaps: 0, gear: 1 }), info, false), m, u, 1240);
    const b = layoutChipPanel(hudChips(state({ flaps: 1, gear: 0.5, engineRunning: false, controls: { autopilot: true } }), info, false), m, u, 1240);
    expect(b).toEqual(a);
  });

  it('schmale Viewports: das Panel wird nie breiter als der Platz', () => {
    const u = 0.75, l = layoutChipPanel(hudChips(state({ id: 'c172f', onWater: true }), { retractableGear: true, floats: true }, false), measureFor(u, 0.74), u, 200);
    expect(l.w).toBeLessThanOrEqual(200);
    for (const r of l.chips) expect(r.x + r.w).toBeLessThanOrEqual(l.w - CHIP.side * u + 0.01);
  });

  it('Wasserflugzeug zeigt den WASSER-Chip immer (leuchtet nur auf dem Wasser)', () => {
    const info = { retractableGear: true, floats: true };
    const air = hudChips(state({ id: 'c172f' }), info, false).find((c) => c.id === 'water');
    const wet = hudChips(state({ id: 'c172f', onWater: true }), info, false).find((c) => c.id === 'water');
    expect(air?.on).toBe(false);
    expect(wet?.on).toBe(true);
    expect(hudChips(state(), { retractableGear: true, floats: false }, false).some((c) => c.id === 'water')).toBe(false);
  });
});

describe('rechtes Panel', () => {
  it('Zeilenabstand 18u (52/70/88), Höhe 112u', async () => {
    const { INFO } = await import('../hudLayout');
    expect(INFO.lineY.slice(2)).toEqual([52, 70, 88]);
    for (let i = 1; i < INFO.lineY.length; i++) expect(INFO.lineY[i] - INFO.lineY[i - 1]).toBe(18);
    expect(infoPanelSize([100], 1, 1000)).toEqual({ w: 270, h: 112 });
    expect(INFO.lineY[INFO.lineY.length - 1] + 12).toBeLessThanOrEqual(INFO.height); // last line fully inside
  });
  it('wächst mit langen Zeilen (A320-Treibstoff) und bleibt im Platz', () => {
    expect(infoPanelSize([230], 1, 1000).w).toBe(330);
    expect(infoPanelSize([400], 1, 300).w).toBe(300);
  });
});

describe('formatDuration: Einheit genau einmal', () => {
  it('Stunden als «H:MM h», darunter «M:SS min»', () => {
    expect(formatDuration(4 * 3600 + 3 * 60)).toBe('4:03 h');
    expect(formatDuration(59)).toBe('0:59 min');
    expect(formatDuration(42 * 60 + 10)).toBe('42:10 min');
    expect(formatDuration(3600)).toBe('1:00 h');
    expect(formatDuration(-5)).toBe('0:00 min');
    expect(formatDuration(NaN)).toBe('0:00 min');
  });
  it('keine doppelte Einheit in der Treibstoffzeile', () => {
    const line = `TREIBSTOFF 480 kg  ·  ${formatDuration(4 * 3600 + 180)}`;
    expect(line).toBe('TREIBSTOFF 480 kg  ·  4:03 h');
    expect(line).not.toMatch(/h\s*h/);
  });
});

describe('HUD-Zahlen: echtes Minus, Dezimalkomma', () => {
  it('fmtDec', () => {
    expect(fmtDec(-1.25, 1)).toBe('−1,3');
    expect(fmtDec(0.82, 2)).toBe('0,82');
    expect(fmtDec(-0.04, 1)).toBe('0,0');
    expect(fmtDec(2.5, 1, true)).toBe('+2,5');
    expect(fmtDec(-2.5, 1, true)).toBe('−2,5');
    expect(fmtDec(NaN, 1)).toBe('0,0');
  });
  it('fmtInt', () => {
    expect(fmtInt(-1234)).toBe('−1234');
    expect(fmtInt(-1234, 50, true)).toBe('−1250');
    expect(fmtInt(1234, 50, true)).toBe('+1250');
    expect(fmtInt(-3, 10)).toBe('0');
    expect(fmtInt(0, 50, true)).toBe('+0');
  });
  it('minusLabel ersetzt nur das führende Bindestrich-Minus', () => {
    expect(minusLabel('-200')).toBe('−200');
    expect(minusLabel('200')).toBe('200');
    expect(minusLabel('1+F')).toBe('1+F');
  });
});

// ------------------------------------------------------------------ whole HUD

interface Scenario { name: string; W: number; H: number; ui?: number; scale?: number; touch?: boolean; map?: boolean; ball?: boolean; rows?: number; /** keep the full right panel also in portrait */ full?: boolean }

function build(sc: Scenario): { input: HudLayoutInput; obstacles: { name: string; rect: Rect }[] } {
  const { W, H } = sc, ui = sc.ui ?? 1, u = unit(W, H, sc.scale ?? 1);
  const rows = sc.rows ?? 2;
  const left = { w: Math.min(300 * u, W - 40 * u), h: (CHIP.header + rows * CHIP.height + (rows - 1) * CHIP.rowGap + CHIP.bottom) * u };
  // like Hud.drawAircraft: portrait phones get the one-line strip instead of the right panel
  const portrait = isPortraitHud(W, H) && !sc.full;
  const right = portrait ? null : { w: Math.min(270 * u, W - 40 * u), h: 112 * u };
  const strip = portrait ? { w: Math.min(300 * u, W - 40 * u), h: 20 * u } : null;
  const t = sc.touch ? touchLayout(W, H, ui) : null;
  const menuBtn = menuButtonRect(ui), minimap = sc.map === false ? null : minimapRect(W, H, ui);
  const obstacles = [{ name: 'menuBtn', rect: menuBtn }];
  if (minimap) obstacles.push({ name: 'minimap', rect: minimap });
  if (t) obstacles.push({ name: 'stick', rect: t.stick }, { name: 'lever', rect: t.lever }, { name: 'bar', rect: t.bar });
  return { input: { W, H, u, ui, left, right, strip, ball: sc.ball ?? false, menuBtn, minimap, touch: t ? { stick: t.stick, lever: t.lever, bar: t.bar } : null }, obstacles };
}

function expectClean(sc: Scenario) {
  const { input, obstacles } = build(sc);
  const l = layoutHud(input);
  const blocks = hudBlocks(l);
  const screen: Rect = { x: 0, y: 0, w: sc.W, h: sc.H };
  for (const b of blocks) expect(inside(b.rect, screen), `${sc.name}: ${b.name} im Viewport ${JSON.stringify(b.rect)}`).toBe(true);
  for (let i = 0; i < blocks.length; i++) {
    for (let j = 0; j < i; j++) expect(intersects(blocks[i].rect, blocks[j].rect), `${sc.name}: ${blocks[i].name} × ${blocks[j].name}`).toBe(false);
    for (const o of obstacles) expect(intersects(blocks[i].rect, o.rect), `${sc.name}: ${blocks[i].name} × ${o.name}`).toBe(false);
  }
  return l;
}

describe('HUD-Layout: nichts überlappt, nichts wird abgeschnitten', () => {
  const sizes: [number, number][] = [[375, 812], [812, 375], [390, 844], [844, 390], [360, 640], [640, 360], [768, 1024], [1024, 768], [1280, 720], [1366, 768], [1920, 1080], [2560, 1440], [699, 900], [700, 900]];
  const scenarios: Scenario[] = [];
  for (const [W, H] of sizes) for (const touch of [false, true]) for (const map of [true, false]) for (const ball of [false, true]) for (const rows of [2, 3]) {
    scenarios.push({ name: `${W}x${H}${touch ? ' touch' : ''}${map ? ' karte' : ''}${ball ? ' kugel' : ''} ${rows}z`, W, H, touch, map, ball, rows });
  }
  it.each(scenarios.map((s) => [s.name, s] as const))('%s', (_n, sc) => { expectClean(sc); });

  it('375×812: gestapelt, Kursband weicht der Minimap nach unten aus, VSI im Bild', () => {
    const l = expectClean({ name: 'p', W: 375, H: 812, full: true });
    const map = minimapRect(375, 812);
    expect(l.stacked).toBe(true);
    expect(l.right!.y + l.right!.h).toBeLessThanOrEqual(l.left!.y);
    expect(l.headingRect.y).toBeGreaterThanOrEqual(map.y + map.h);
    expect(l.altCol.x + l.altCol.w).toBeLessThanOrEqual(375);
    expect(l.altCol.y).toBeGreaterThanOrEqual(map.y + map.h); // tapes start below the map: they cannot squeeze past it
  });

  it('812×375: Höhenband und VSI rücken neben die Minimap statt darunter zu verschwinden', () => {
    const l = expectClean({ name: 'l', W: 812, H: 375 });
    const map = minimapRect(812, 375);
    expect(l.stacked).toBe(false);
    expect(l.altCol.x + l.altCol.w).toBeLessThanOrEqual(map.x);
    expect(l.headingRect.y).toBeLessThan(map.y + map.h); // heading tape stays at the top
    expect(l.speed.h).toBeGreaterThanOrEqual(HUD.tapeFloor * 0.75);
  });

  it('Hochformat: unter 700 px wird gestapelt, ab 700 px nebeneinander', () => {
    expect(layoutHud(build({ name: 'a', W: 699, H: 900, full: true }).input).stacked).toBe(true);
    expect(layoutHud(build({ name: 'b', W: 700, H: 900, full: true }).input).stacked).toBe(false);
  });

  it('Querformat unter 700 px: nebeneinander, solange beide Panels samt Kugel Platz haben (700u)', () => {
    const l = expectClean({ name: 'q', W: 640, H: 360, ball: true });
    expect(l.stacked).toBe(false);
    // u = 1: 300 + 270 + Ränder + Kugel = 700 -> darunter stapeln, auch im Querformat
    const narrow = layoutHud({ W: 690, H: 640, u: 1, left: { w: 300, h: 88 }, right: { w: 270, h: 112 }, ball: false });
    expect(narrow.stacked).toBe(true);
  });

  it('beide Panels bleiben auf üblichen Geräten sichtbar; nur wo kein Band mehr Platz hätte, entfällt das rechte', () => {
    for (const [W, H] of [[812, 375], [375, 812], [780, 360], [844, 390], [932, 430], [1024, 768], [1280, 720]] as const) {
      for (const touch of [false, true]) {
        const l = layoutHud(build({ name: 'k', W, H, touch }).input);
        expect(l.left, `${W}x${H} ${touch}`).not.toBeNull();
        expect(l.right ?? l.strip, `${W}x${H} ${touch}`).not.toBeNull();
        expect(l.speed.h).toBeGreaterThanOrEqual(HUD.tapeFloor * 0.75);
      }
    }
    // iPhone SE quer mit Touch: Stick, Hebel und Leiste lassen nur einem Panel Platz
    const se = layoutHud(build({ name: 'se', W: 667, H: 375, touch: true }).input);
    expect(se.left).not.toBeNull();
    expect(se.right).toBeNull();
    expect(layoutHud(build({ name: 'se2', W: 667, H: 375 }).input).right).not.toBeNull();
  });

  it('1280×720 ohne Touch: Bänder mittig, Panels in den Ecken, Minimap frei', () => {
    const l = expectClean({ name: 'd', W: 1280, H: 720 });
    expect(l.compact).toBe(false);
    expect(l.speed.h).toBe(288);
    expect(l.speed.y + l.speed.h / 2).toBeCloseTo(360, 5);
    expect(l.left).toMatchObject({ x: 20, y: 720 - 20 - 88 });
    expect(l.right!.x + l.right!.w).toBe(1260);
    expect(l.heading).toMatchObject({ cx: 640, y: 20, w: 440 });
    expect(l.warnY).toBe(112);
  });

  it('Touch: Panels über/neben Stick, Hebel und Tastenleiste; Tipps und Toasts darüber', () => {
    for (const [W, H] of [[812, 375], [375, 812], [1024, 768]] as const) {
      const { input } = build({ name: 't', W, H, touch: true, ball: true });
      const l = layoutHud(input), t = input.touch!;
      const panels = [l.left, l.right].filter((p): p is Rect => !!p);
      for (const p of panels) for (const o of [t.stick, t.lever, t.bar]) expect(intersects(p, o)).toBe(false);
      for (const o of [t.bar, t.stick, t.lever, ...panels]) { expect(intersects(l.toast, o)).toBe(false); expect(intersects(l.prompt, o)).toBe(false); }
    }
  });

  it('Safe-Area-Insets verschieben Panels und Bänder nach innen', () => {
    const { input } = build({ name: 's', W: 812, H: 375, map: false });
    const l = layoutHud({ ...input, safe: { l: 44, t: 0, r: 44, b: 21 } });
    expect(l.left!.x).toBeGreaterThanOrEqual(44);
    expect(l.right!.x + l.right!.w).toBeLessThanOrEqual(812 - 44);
    expect(l.left!.y + l.left!.h).toBeLessThanOrEqual(375 - 21 - 15);
  });

  it('Statusstapel (Lade-Chip, Maus-Chip, Cockpit-Toasts) beginnt unter dem Kursband', () => {
    for (const [W, H] of [[1280, 720], [375, 812], [812, 375]] as const) {
      const l = layoutHud(build({ name: 'x', W, H }).input);
      expect(l.stackTop).toBeGreaterThanOrEqual(l.headingRect.y + l.headingRect.h);
      expect(l.warnY).toBeGreaterThanOrEqual(l.headingRect.y + l.headingRect.h);
    }
  });

  it('ohne Panels (Cockpit, HUD aus) bleibt die untere Mitte nur von den Touch-Elementen bestimmt', () => {
    const t = touchLayout(812, 375);
    const l = layoutHud({ W: 812, H: 375, u: 0.75, left: null, right: null, ball: false, touch: { stick: t.stick, lever: t.lever, bar: t.bar } });
    expect(l.left).toBeNull();
    expect(375 - l.bottomClear).toBeLessThanOrEqual(t.bar.y);
    const plain = layoutHud({ W: 1280, H: 720, u: 1, left: null, right: null, ball: false });
    expect(plain.toast.y + plain.toast.h).toBe(720 - 24);
  });
});

describe('G3: Hochformat-Layout und Toast-Disziplin', () => {
  it('375×812 mit Touch: Infoleiste statt Panel, Lade-Chip links unter ☰ (76 px, max. 180 px), Toasts über der Tastenleiste', () => {
    const { input } = build({ name: 'g3', W: 375, H: 812, touch: true });
    const l = layoutHud(input), t = input.touch!;
    expect(l.portrait).toBe(true);
    expect(l.right).toBeNull();
    expect(l.strip).not.toBeNull();
    expect(l.strip!.y).toBeGreaterThanOrEqual(l.headingRect.y + l.headingRect.h);
    expect(l.chipSide).toBe(true);
    expect(l.loadChip).toMatchObject({ x: 12, y: 76 });
    expect(l.loadChip.w).toBeLessThanOrEqual(180);
    // toasts and tip: above the button bar, below the screen centre, clear of the tapes' GS/TAS and AGL lines
    expect(l.toast.y + l.toast.h).toBeLessThanOrEqual(t.bar.y);
    expect(l.toast.y).toBeGreaterThanOrEqual(812 / 2);
    expect(l.overlaysTop).toBe(false);
    for (const r of [l.speedCol, l.altCol, l.speedInfo, l.aglInfo]) { expect(intersects(l.toast, r)).toBe(false); expect(intersects(l.prompt, r)).toBe(false); expect(intersects(l.loadChip, r)).toBe(false); }
    // shorter tapes at the edges: the centre third of the width stays free
    expect(l.speed.h).toBeLessThanOrEqual(0.24 * 812 + 0.01);
    expect(l.speedCol.x + l.speedCol.w).toBeLessThan(375 / 3 + 12);
    expect(l.altCol.x).toBeGreaterThan((375 * 2) / 3 - 12);
  });
  it('Desktop: Toast-Stapel unten mittig zwischen den Panels (24 px), höchstens zwei, nie über der Bildmitte', () => {
    for (const [W, H] of [[1280, 720], [1920, 1080], [1366, 768]] as const) {
      const l = expectClean({ name: 'toast', W, H });
      expect(l.toast.y + l.toast.h).toBe(H - 24);
      expect(l.toast.x).toBeGreaterThan(l.left!.x + l.left!.w);
      expect(l.toast.x + l.toast.w).toBeLessThan(l.right!.x);
      expect(l.toast.y).toBeGreaterThan(H / 2);
      expect(l.prompt.y + l.prompt.h).toBeLessThanOrEqual(l.toast.y);
      expect(l.maxToasts).toBe(2);
    }
  });
  it('kleines Querformat mit Touch: kein Platz unter der Bildmitte → Tipp und ein Toast im Statusstapel zwischen den Bändern', () => {
    const l = expectClean({ name: 'top', W: 812, H: 375, touch: true });
    expect(l.overlaysTop).toBe(true);
    expect(l.maxToasts).toBe(1);
    expect(l.prompt.y).toBeGreaterThanOrEqual(l.loadChip.y + l.loadChip.h);
    expect(l.toast.x).toBeGreaterThanOrEqual(l.speedCol.x + l.speedCol.w);
    expect(l.toast.x + l.toast.w).toBeLessThanOrEqual(l.altCol.x);
  });
});
