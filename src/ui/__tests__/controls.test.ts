import { describe, expect, it } from 'vitest';
import { DEFAULT_BINDINGS } from '../../input/bindings';
import { describeAction, describeBindings } from '../../input/logic';
import { DEFAULT_PAD_OPTIONS, PadMapper, type PadLike } from '../../input/mapping';
import { ACTION_LABELS, CONTROL_GROUP_ORDER, GAMEPAD_BUTTONS, actionLabel, buildControlGroups, prettyKey, spokenKey } from '../controlLabels';

/** All actions reachable from a pad: press every button once and collect what the mapper emits. */
function padActions(mapping: string): string[] {
  const pad: PadLike = {
    id: 'test', mapping,
    axes: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: true, value: 1 })),
  };
  const frame = new PadMapper().read(pad, DEFAULT_PAD_OPTIONS)!;
  return [...frame.held, ...frame.edges].map(describeAction);
}

describe('steuerung: deutsche Bezeichnungen', () => {
  it('jede Tastatur-Aktion aus bindings.ts hat eine deutsche Bezeichnung', () => {
    const ids = new Set<string>();
    for (const entries of Object.values(DEFAULT_BINDINGS)) for (const e of entries) ids.add(describeAction(e.action));
    for (const id of ids) {
      expect(ACTION_LABELS[id], `ohne Bezeichnung: ${id}`).toBeDefined();
      expect(actionLabel(id)).not.toBe(id);
    }
  });

  it('jede Gamepad-Aktion aus mapping.ts (Standard und generisch) hat eine Bezeichnung und eine Knopfzuordnung', () => {
    const padIds = new Set([...padActions('standard'), ...padActions('')]);
    expect(padIds.size).toBeGreaterThan(5);
    const mapped = new Set(GAMEPAD_BUTTONS.map((b) => b.action));
    for (const id of padIds) {
      expect(ACTION_LABELS[id], `ohne Bezeichnung: ${id}`).toBeDefined();
      expect(mapped.has(id), `ohne Knopfzuordnung: ${id}`).toBe(true);
    }
  });

  it('die Gruppen-Ansicht zeigt nur deutsche Texte und alle Gruppen in fester Reihenfolge', () => {
    const groups = buildControlGroups(describeBindings(DEFAULT_BINDINGS));
    expect(groups.map((g) => g.name)).toEqual(CONTROL_GROUP_ORDER.filter((n) => groups.some((g) => g.name === n)));
    expect(groups.map((g) => g.name)).toEqual(expect.arrayContaining(['Flug', 'Triebwerk', 'Fahrwerk & Klappen', 'Kamera', 'Figur', 'Allgemein']));
    for (const g of groups) for (const r of g.rows) {
      expect(r.label).not.toBe(r.id);
      expect(r.label).not.toMatch(/^(camera|hud|time|aircraft|character)\./);
      expect(r.label).not.toMatch(/Toggle|Throttle|Flaps one|Wheel brakes|Speed brake|Mouse yoke|Nose (up|down)|Trim nose/);
      expect(r.keys.length + r.pad.length).toBeGreaterThan(0);
    }
  });

  it('Tasten werden hübsch formatiert', () => {
    expect(prettyKey('Shift+Backspace')).toBe('Umschalt + Rücktaste');
    expect(prettyKey('Up')).toBe('↑');
    expect(prettyKey('PgUp')).toBe('Bild ↑');
    expect(prettyKey('Space')).toBe('Leertaste');
    expect(prettyKey('Num 7')).toBe('Num 7');
    expect(prettyKey('Ctrl+B')).toBe('Strg + B');
  });

  it('spokenKey: Pfeilsymbole ausgeschrieben für Screenreader und Suche', () => {
    expect(prettyKey('Alt+Up')).toBe('Alt + ↑');
    expect(spokenKey('Alt + ←')).toBe('Alt plus Pfeil links');
    expect(spokenKey('↑')).toBe('Pfeil oben');
    expect(spokenKey('Bild ↑')).toBe('Bild auf');
    expect(spokenKey('Strg + B')).toBe('Strg plus B');
  });

  it('prettyKey: deutsche Namen für Pfeile, Navigation, Ziffernblock und Modifier', () => {
    expect(prettyKey('Alt+Left')).toBe('Alt + ←');
    expect(prettyKey('Alt+Right')).toBe('Alt + →');
    expect(prettyKey('Down')).toBe('↓');
    expect(prettyKey('PgDn')).toBe('Bild ↓');
    expect(prettyKey('Home')).toBe('Pos1');
    expect(prettyKey('End')).toBe('Ende');
    expect(prettyKey('Enter')).toBe('Eingabe');
    expect(prettyKey('Num Enter')).toBe('Num-Eingabe');
    expect(prettyKey('Num Add')).toBe('Num +');
    expect(prettyKey('Delete')).toBe('Entf');
    expect(prettyKey('Insert')).toBe('Einfg');
    expect(prettyKey('Esc')).toBe('Esc');
    expect(prettyKey('Tab')).toBe('Tab');
    expect(prettyKey('Ctrl+Alt+Shift+F5')).toBe('Strg + Alt + Umschalt + F5');
    // rohe KeyboardEvent.code-Werte werden ebenfalls verstanden
    expect(prettyKey('ArrowLeft')).toBe('←');
    expect(prettyKey('PageUp')).toBe('Bild ↑');
    expect(prettyKey('NumpadEnter')).toBe('Num-Eingabe');
    expect(prettyKey('KeyQ')).toBe('Q');
    expect(prettyKey('Digit4')).toBe('4');
    // Zeichen bleiben Zeichen, auch das Pluszeichen selbst
    expect(prettyKey('=')).toBe('=');
    expect(prettyKey('+')).toBe('+');
    expect(prettyKey('Ctrl++')).toBe('Strg + +');
  });

  it('jede Standardtaste hat ein deutsches Label ohne englische Reste', () => {
    for (const row of describeBindings(DEFAULT_BINDINGS)) for (const k of row.keys) {
      expect(prettyKey(k), k).not.toMatch(/Shift|Ctrl|Backspace|Space\b|PgUp|PgDn|Left|Right|\bUp\b|Down|Enter|Home|Numpad/);
    }
  });

  it('gleiche Taste in mehreren Bindings erscheint einmal mit allen Tasten', () => {
    const groups = buildControlGroups(describeBindings(DEFAULT_BINDINGS));
    const gear = groups.flatMap((g) => g.rows).find((r) => r.id === 'Toggle gearDown');
    expect(gear?.label).toBe('Fahrwerk ein/aus');
    expect(gear?.keys).toEqual(['G']);
    expect(gear?.pad).toEqual(['B']);
  });
});
