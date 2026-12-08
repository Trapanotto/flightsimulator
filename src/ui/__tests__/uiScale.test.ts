import { describe, expect, it } from 'vitest';
import { autoUiScale, effectiveClasses, resolveUiScale, scaleCss, snapUiScale } from '../uiScale';
import { defaultSettings, migrateSettings, parseSettings, serializeSettings, SETTINGS_VERSION } from '../settings';
import { CSS } from '../styles';

describe('autoUiScale', () => {
  it('100 % bis 1280×720, wächst mit dem kleineren Verhältnis, höchstens 150 %', () => {
    expect(autoUiScale(1280, 720)).toBe(1);
    expect(autoUiScale(375, 812)).toBe(1);
    expect(autoUiScale(1366, 768)).toBeCloseTo(768 / 720, 9);
    expect(autoUiScale(1920, 1080)).toBe(1.5);
    expect(autoUiScale(2560, 1080)).toBe(1.5);
    expect(autoUiScale(3840, 2160)).toBe(1.5);
    expect(autoUiScale(1600, 900)).toBe(1.25);
    expect(autoUiScale(3440, 800)).toBeCloseTo(800 / 720, 9); // ultrawide: the height limits
  });
  it('ungültige Grössen ergeben 100 %', () => {
    expect(autoUiScale(0, 0)).toBe(1);
    expect(autoUiScale(NaN, 720)).toBe(1);
  });
});

describe('resolveUiScale', () => {
  it('null = Auto, Zahl = Wahl des Nutzers (begrenzt)', () => {
    expect(resolveUiScale(null, 1920, 1080)).toBe(1.5);
    expect(resolveUiScale(undefined, 1280, 720)).toBe(1);
    expect(resolveUiScale(1, 1920, 1080)).toBe(1);
    expect(resolveUiScale(1.2, 375, 812)).toBe(1.2);
    expect(resolveUiScale(9, 1280, 720)).toBe(1.5);
    expect(resolveUiScale(0.1, 1280, 720)).toBe(0.8);
    expect(resolveUiScale(NaN, 1600, 900)).toBe(1.25);
  });
  it('snapUiScale rastet auf 5 %', () => {
    expect(snapUiScale(1.0667)).toBe(1.05);
    expect(snapUiScale(1.49)).toBe(1.5);
    expect(snapUiScale(2)).toBe(1.5);
  });
});

describe('effectiveClasses (Breakpoints auf effektive Grösse)', () => {
  it('1920×1080 bei 150 % verhält sich wie 1280×720 bei 100 %', () => {
    expect(effectiveClasses(1920, 1080, 1.5)).toEqual(effectiveClasses(1280, 720, 1));
    expect(effectiveClasses(1920, 1080, 1.5)).toEqual({ 'w-narrow': false, 'w-mid': false, 'h-short': false, 'h-mid': true });
  });
  it('Grenzen wie die früheren max-width/max-height-Abfragen (einschliesslich)', () => {
    expect(effectiveClasses(720, 900, 1)['w-narrow']).toBe(true);
    expect(effectiveClasses(721, 900, 1)['w-narrow']).toBe(false);
    expect(effectiveClasses(1100, 900, 1)['w-mid']).toBe(true);
    expect(effectiveClasses(1101, 900, 1)['w-mid']).toBe(false);
    expect(effectiveClasses(1200, 480, 1)['h-short']).toBe(true);
    expect(effectiveClasses(1200, 481, 1)['h-short']).toBe(false);
    expect(effectiveClasses(1200, 800, 1)['h-mid']).toBe(true);
    expect(effectiveClasses(1200, 801, 1)['h-mid']).toBe(false);
  });
  it('grössere Oberfläche löst die schmalen Layouts früher aus', () => {
    expect(effectiveClasses(1000, 900, 1)['w-narrow']).toBe(false);
    expect(effectiveClasses(1000, 900, 1.5)['w-narrow']).toBe(true); // 667 effective px
    expect(effectiveClasses(1400, 900, 1.5)['w-mid']).toBe(true); // 933 effective px
    expect(effectiveClasses(375, 812, 1)).toEqual({ 'w-narrow': true, 'w-mid': true, 'h-short': false, 'h-mid': false });
    expect(effectiveClasses(812, 375, 1)).toEqual({ 'w-narrow': false, 'w-mid': true, 'h-short': true, 'h-mid': true });
  });
  it('ungültiger Faktor zählt als 100 %', () => {
    expect(effectiveClasses(700, 400, 0)).toEqual(effectiveClasses(700, 400, 1));
  });
});

describe('scaleCss', () => {
  it('px-Masse folgen --ui; 0, Haarlinien und Media-Bedingungen bleiben', () => {
    expect(scaleCss('.a{padding:10px 20px;border:1px solid red;margin:0px -11px;top:-1px}'))
      .toBe('.a{padding:calc(10px*var(--ui,1)) calc(20px*var(--ui,1));border:1px solid red;margin:0px calc(-11px*var(--ui,1));top:-1px}');
    expect(scaleCss('@media (max-width:720px){.a{width:1.5px;height:.5px}}'))
      .toBe('@media (max-width:720px){.a{width:calc(1.5px*var(--ui,1));height:calc(.5px*var(--ui,1))}}');
  });
  it('verschachtelte Funktionen bleiben gültig', () => {
    expect(scaleCss('.a{width:min(248px,30vw);padding:clamp(20px,5vh,64px);left:calc(54px + .08em);font:400 14px/1.4 x}'))
      .toBe('.a{width:min(calc(248px*var(--ui,1)),30vw);padding:clamp(calc(20px*var(--ui,1)),5vh,calc(64px*var(--ui,1)));left:calc(calc(54px*var(--ui,1)) + .08em);font:400 calc(14px*var(--ui,1))/1.4 x}');
  });
  it('bereits skalierte Masse werden nicht doppelt skaliert', () => {
    const done = '.a{font-size:calc(14px*var(--ui));width:calc(var(--ui)*12px);height:calc(var(--ui,1) * 8px);top:calc(20px * var(--ui,1))}';
    expect(scaleCss(done)).toBe(done);
    expect(scaleCss(scaleCss('.a{width:12px}'))).toBe(scaleCss('.a{width:12px}'));
  });
  it('Farben und Bezeichner mit «px» bleiben unberührt', () => {
    const s = '.a{color:#12px;background:#0b141c}.w-2px{x:y}';
    expect(scaleCss(s)).toBe(s);
  });
  it('das ganze Stylesheet: keine unskalierten px-Masse ausser 0 und Haarlinien', () => {
    const out = scaleCss(CSS).replace(/@media[^{]*\{/g, '').replace(/calc\(-?[\d.]+px\*var\(--ui,1\)\)/g, '');
    const left = out.match(/(?<![\w#.-])-?(?:\d+\.?\d*|\.\d+)px(?!\s*\*\s*var\(--ui)/g) ?? [];
    const bare = left.filter((m) => { const n = Math.abs(parseFloat(m)); return n !== 0 && n !== 1; })
      // lengths multiplied the other way round: calc(var(--ui)*Npx)
      .filter((m) => !new RegExp(`var\\(--ui(?:,[^()]*)?\\)\\s*\\*\\s*${m.replace(/[.-]/g, '\\$&')}`).test(out));
    expect(bare).toEqual([]);
    expect(scaleCss(CSS)).toContain('--ui');
  });
});

describe('uiScale-Einstellung: Auto vs. Zahl, Migration', () => {
  it('Standard ist Auto (null)', () => {
    expect(defaultSettings().uiScale).toBeNull();
    expect(parseSettings(null).uiScale).toBeNull();
    expect(migrateSettings({}).uiScale).toBeNull();
  });
  it('Version 1: der alte Standard 100 % wird zu Auto, eine bewusste Wahl bleibt', () => {
    expect(migrateSettings({ version: 1, uiScale: 1 }).uiScale).toBeNull();
    expect(migrateSettings({ uiScale: 1 }).uiScale).toBeNull();
    expect(migrateSettings({ version: 1, uiScale: 1.25 }).uiScale).toBe(1.25);
    expect(migrateSettings({ version: 1, uiScale: 0.8 }).uiScale).toBe(0.8);
    expect(migrateSettings({ version: 1, uiScale: 9 }).uiScale).toBe(1.5);
  });
  it('Version 2: 100 % ist eine Wahl und bleibt, null bleibt Auto', () => {
    expect(SETTINGS_VERSION).toBe(2);
    expect(migrateSettings({ version: 2, uiScale: 1 }).uiScale).toBe(1);
    expect(migrateSettings({ version: 2, uiScale: null }).uiScale).toBeNull();
    expect(migrateSettings({ version: 2, uiScale: 'gross' }).uiScale).toBeNull();
    expect(migrateSettings({ version: 2, uiScale: 0.1 }).uiScale).toBe(0.8);
  });
  it('übersteht Speichern und Laden in beiden Zuständen', () => {
    const s = defaultSettings();
    expect(parseSettings(serializeSettings(s)).uiScale).toBeNull();
    s.uiScale = 1;
    expect(parseSettings(serializeSettings(s)).uiScale).toBe(1);
    s.uiScale = 1.35;
    expect(parseSettings(serializeSettings(s)).uiScale).toBe(1.35);
    expect(parseSettings(serializeSettings(s)).version).toBe(2);
  });
});

import { adaptCss, sizeClass } from '../uiScale';
import { builtCss } from '../styles';

describe('adaptCss: Media-Abfragen werden zu Klassen für die effektive Grösse', () => {
  it('max-width/max-height → :where(.klasse), Spezifität und Reihenfolge bleiben', () => {
    const r = adaptCss('.fsui .a{x:1}@media (max-width:720px){.fsui .a{x:2}.fsui .b,.fsui:has(.c,.d) .e{y:1}}.fsui .z{x:3}');
    expect(r.css).toBe('.fsui .a{x:1}.fsui:where(.w-narrow) .a{x:2}.fsui:where(.w-narrow) .b,.fsui:where(.w-narrow):has(.c,.d) .e{y:1}.fsui .z{x:3}');
    expect(r.widths).toEqual([]);
  });
  it('benannte und freie Breakpoints', () => {
    expect(sizeClass('w', 720)).toBe('w-narrow');
    expect(sizeClass('w', 1100)).toBe('w-mid');
    expect(sizeClass('h', 480)).toBe('h-short');
    expect(sizeClass('h', 800)).toBe('h-mid');
    expect(sizeClass('w', 900)).toBe('w-le-900');
    const r = adaptCss('@media (max-width:900px){.fsui .k{display:none}}@media (max-height: 520px){.fsui{y:1}}@media (max-height:800px){.fsui .n{z:1}}');
    expect(r.css).toBe('.fsui:where(.w-le-900) .k{display:none}.fsui:where(.h-le-520){y:1}.fsui:where(.h-mid) .n{z:1}');
    expect(r.widths).toEqual([900]);
    expect(r.heights).toEqual([520]);
    expect(effectiveClasses(1300, 700, 1.5, r)).toMatchObject({ 'w-le-900': true, 'h-le-520': true, 'h-mid': true });
    expect(effectiveClasses(1300, 900, 1, r)).toMatchObject({ 'w-le-900': false, 'h-le-520': false, 'h-mid': false });
  });
  it('weitere Bedingungen bleiben als @media erhalten; kombinierte Grössen werden zu einer Klassenkette', () => {
    expect(adaptCss('@media (max-width:720px) and (pointer:coarse){.fsui .a{x:1}}').css).toBe('@media (pointer:coarse){.fsui:where(.w-narrow) .a{x:1}}');
    expect(adaptCss('@media (max-width:720px) and (max-height:480px){.fsui .a{x:1}}').css).toBe('.fsui:where(.w-narrow.h-short) .a{x:1}');
  });
  it('nicht umsetzbare Blöcke bleiben unverändert', () => {
    for (const s of [
      '@media (pointer:coarse){.fsui .a{x:1}}',
      '@media (prefers-reduced-motion:reduce){.fsui *{transition:none!important}}',
      '@media (max-width:720px){#attribution{x:1}}',
      '@media (min-width:720px){.fsui .a{x:1}}',
      '@media (max-width:720px),(max-height:400px){.fsui .a{x:1}}',
      '@media (max-width:720px){@keyframes k{from{x:1}}}',
    ]) expect(adaptCss(s).css).toBe(s);
  });
  it('Kommentare im Block stören nicht', () => {
    expect(adaptCss('@media (max-width:720px){/* a, b */.fsui .a{x:1}}').css).toBe('.fsui:where(.w-narrow) .a{x:1}');
  });
  it('das eingefügte Stylesheet enthält keine Viewport-Breakpoints mehr und kennt alle Klassen', () => {
    const b = builtCss();
    expect(b.css).not.toMatch(/@media[^{]*max-(width|height)/);
    expect(b.css).toMatch(/\.fsui:where\(\.w-narrow\)/);
    expect(b.css).toContain('@media (pointer:coarse)');
    for (const m of b.css.matchAll(/:where\(((?:\.[\w-]+)+)\)/g)) {
      for (const cls of m[1].split('.').filter(Boolean)) {
        if (!/^[wh]-/.test(cls)) continue;
        expect(Object.keys(effectiveClasses(1000, 600, 1, b)), cls).toContain(cls);
      }
    }
    // braces still balanced after both transforms
    expect(b.css.split('{').length).toBe(b.css.split('}').length);
  });
});
