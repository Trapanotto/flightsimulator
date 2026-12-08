import { describe, expect, it } from 'vitest';
import { DEFAULT_BINDINGS, type Bindings } from '../../input/bindings';
import { isBindings } from '../../input/logic';
import {
  actionKey, bindingRows, canonMods, captureCode, conflictsFor, filterRows, rebind, resetAction, resetAll, unbindAction, unboundActions,
} from '../bindingsLogic';

const cloneDefaults = (): Bindings => JSON.parse(JSON.stringify(DEFAULT_BINDINGS));

describe('bindingsLogic', () => {
  it('lists every default binding as a row with a German label', () => {
    const rows = bindingRows(DEFAULT_BINDINGS);
    const total = Object.values(DEFAULT_BINDINGS).reduce((n, l) => n + l.length, 0);
    expect(rows).toHaveLength(total);
    for (const r of rows) expect(r.label.length).toBeGreaterThan(0);
  });

  it('canonMods sorts and dedupes', () => {
    expect(canonMods(['shift', 'ctrl', 'shift'])).toEqual(['ctrl', 'shift']);
    expect(canonMods(undefined)).toEqual([]);
  });

  it('filters rows by action or key label', () => {
    const rows = bindingRows(DEFAULT_BINDINGS);
    expect(filterRows(rows, '   ')).toHaveLength(rows.length);
    const probe = rows[0]!.label.slice(0, 4);
    const hits = filterRows(rows, probe);
    expect(hits.length).toBeGreaterThan(0);
    for (const r of hits) expect(`${r.label} ${r.keyLabel}`.toLowerCase()).toContain(probe.toLowerCase());
    expect(filterRows(rows, 'zzzz-nichts')).toHaveLength(0);
  });

  it('detects a conflict on the same key and modifier set only', () => {
    const b = cloneDefaults();
    const gear = b.KeyG?.[0];
    expect(gear).toBeDefined();
    const others = conflictsFor(b, 'KeyG', [], actionKey(gear!.action));
    expect(others.every((r) => r.code === 'KeyG')).toBe(true);
    // same key with a modifier is a different binding slot
    expect(conflictsFor(b, 'KeyG', ['shift'])).toHaveLength(0);
  });

  it('rebind moves an action and displaces the previous owner of the new key', () => {
    const b = cloneDefaults();
    // pick a free letter key that is not bound by default
    const free = ['KeyY', 'KeyU', 'KeyX', 'KeyZ', 'KeyT', 'KeyN'].find((c) => !b[c])!;
    expect(free).toBeDefined();
    const act = b.KeyW![0]!.action; // pitch down
    const res = rebind(b, act, 'KeyW', [], free, []);
    expect(res.bindings[free]?.some((kb) => actionKey(kb.action) === actionKey(act))).toBe(true);
    expect(res.bindings.KeyW?.some((kb) => actionKey(kb.action) === actionKey(act))).toBeFalsy();
    expect(isBindings(res.bindings)).toBe(true);
  });

  it('rebind onto a taken key reports the displaced action and keeps one binding per key slot', () => {
    const b = cloneDefaults();
    const act = b.KeyW![0]!.action;
    const taken = b.KeyS![0]!.action; // occupied by another action
    const res = rebind(b, act, 'KeyW', [], 'KeyS', []);
    expect(res.displaced.map((d) => d.actionKey)).toContain(actionKey(taken));
    const onS = res.bindings.KeyS ?? [];
    expect(onS.filter((kb) => !kb.mods?.length)).toHaveLength(1);
    expect(actionKey(onS[0]!.action)).toBe(actionKey(act));
  });

  it('unbindAction removes all entries of the action', () => {
    const b = cloneDefaults();
    const act = b.KeyW![0]!.action;
    const out = unbindAction(b, act);
    expect(bindingRows(out).some((r) => r.actionKey === actionKey(act))).toBe(false);
    expect(unboundActions(out)).toContain(actionKey(act));
  });

  it('resetAction restores defaults of one action without touching others', () => {
    const b = cloneDefaults();
    const act = b.KeyW![0]!.action;
    const moved = rebind(b, act, 'KeyW', [], 'KeyY', []).bindings;
    const res = resetAction(moved, act);
    const rowsAfter = bindingRows(res.bindings).filter((r) => r.actionKey === actionKey(act)).map((r) => r.code);
    const rowsDefault = bindingRows(DEFAULT_BINDINGS).filter((r) => r.actionKey === actionKey(act)).map((r) => r.code);
    expect(rowsAfter.sort()).toEqual(rowsDefault.sort());
    expect(bindingRows(res.bindings).length).toBeGreaterThanOrEqual(bindingRows(DEFAULT_BINDINGS).length - 1);
  });

  it('resetAll returns a fresh copy of the defaults', () => {
    const a = resetAll();
    expect(a).toEqual(DEFAULT_BINDINGS);
    a.KeyW = [];
    expect(DEFAULT_BINDINGS.KeyW?.length).toBeGreaterThan(0);
  });

  it('persistence round trip keeps a valid bindings object', () => {
    const b = rebind(cloneDefaults(), cloneDefaults().KeyW![0]!.action, 'KeyW', [], 'KeyY', []).bindings;
    const restored = JSON.parse(JSON.stringify(b));
    expect(isBindings(restored)).toBe(true);
    expect(bindingRows(restored)).toEqual(bindingRows(b));
  });

  it('capture: Escape cancels, modifier keys are ignored, other keys are taken', () => {
    expect(captureCode('Escape')).toEqual({ cancel: true, code: null });
    expect(captureCode('ShiftLeft')).toEqual({ cancel: false, code: null });
    expect(captureCode('KeyQ')).toEqual({ cancel: false, code: 'KeyQ' });
  });
});

// ---------------------------------------------------------------------------------------------------------
// Editor model: one row per action, two key slots, conflicts (replace / swap / cancel), capture
// ---------------------------------------------------------------------------------------------------------
import { ACTION_LABELS, CONTROL_GROUP_ORDER } from '../controlLabels';
import { describeAction, resolveBinding } from '../../input/logic';
import type { Action } from '../../input/bindings';
import {
  actionRows, applyAssign, captureKey, clearSlot, filterActionRows, findConflicts, groupActionRows, heldMods, isAllDefault, keyLabel,
  listActions, listDe, modsLabel, padName, planAssign, planReset, resetActionDefault, slotsFor, type ActionRow,
} from '../bindingsLogic';

const PITCH_DOWN: Action = { type: 'axis', axis: 'pitch', dir: -1 }; // ArrowUp, KeyW
const PITCH_UP: Action = { type: 'axis', axis: 'pitch', dir: 1 }; // ArrowDown, KeyS
const GEAR: Action = { type: 'toggle', control: 'gearDown' }; // KeyG
const AUTOPILOT: Action = { type: 'toggle', control: 'autopilot' }; // KeyH
const RESET: Action = { type: 'event', name: 'reset' }; // Shift+Backspace
const row = (b: Bindings, a: Action): ActionRow => actionRows(b).find((r) => r.actionKey === actionKey(a))!;
const labels = (b: Bindings, a: Action) => row(b, a).slots.map((s) => s?.label ?? null);
const defaultActionKeys = () => {
  const set = new Set<string>();
  for (const list of Object.values(DEFAULT_BINDINGS)) for (const kb of list) set.add(actionKey(kb.action));
  return set;
};

describe('Belegungseditor: Zeilenmodell', () => {
  it('genau eine Zeile je Aktion; jede Aktion der Standardbelegung ist gelistet', () => {
    const rows = actionRows(DEFAULT_BINDINGS);
    const keys = rows.map((r) => r.actionKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(keys)).toEqual(defaultActionKeys());
    for (const r of rows) {
      expect(r.label).not.toBe(r.id);
      expect(r.isDefault).toBe(true);
      expect(r.extra).toEqual([]);
    }
    expect(isAllDefault(DEFAULT_BINDINGS)).toBe(true);
  });

  it('auch eine leere Tabelle listet alle Aktionen (unbelegt, «—») und sie bleiben belegbar', () => {
    const rows = actionRows({});
    expect(new Set(rows.map((r) => r.actionKey))).toEqual(defaultActionKeys());
    for (const r of rows) { expect(r.slots).toEqual([null, null]); expect(r.isDefault).toBe(false); }
    const b = applyAssign({}, GEAR, 0, 'KeyG', []);
    expect(labels(b, GEAR)).toEqual(['G', null]);
    expect(isBindings(b)).toBe(true);
  });

  it('Gruppen: feste Reihenfolge, jeder Titel genau einmal, Reihenfolge der Aktionen wie in ACTION_LABELS', () => {
    const groups = groupActionRows(actionRows(DEFAULT_BINDINGS));
    expect(groups.map((g) => g.name)).toEqual([...CONTROL_GROUP_ORDER]);
    expect(groups.reduce((n, g) => n + g.rows.length, 0)).toBe(actionRows(DEFAULT_BINDINGS).length);
    const order = Object.keys(ACTION_LABELS);
    for (const g of groups) {
      const idx = g.rows.map((r) => order.indexOf(r.id));
      expect(idx).toEqual([...idx].sort((a, b) => a - b));
      for (const r of g.rows) expect(r.group).toBe(g.name);
    }
    // gefiltert: leere Gruppen fallen weg, die Reihenfolge bleibt
    const some = groupActionRows(filterActionRows(actionRows(DEFAULT_BINDINGS), 'fahrwerk'));
    expect(some.map((g) => g.name)).toEqual(['Fahrwerk & Klappen']);
  });

  it('Spalten Taste 1 / Taste 2 in Tabellenreihenfolge, mit deutschen Tastennamen', () => {
    expect(labels(DEFAULT_BINDINGS, PITCH_DOWN)).toEqual(['↑', 'W']);
    expect(labels(DEFAULT_BINDINGS, RESET)).toEqual(['Umschalt + Rücktaste', null]);
    expect(labels(DEFAULT_BINDINGS, { type: 'axis', axis: 'look.x', dir: -1 })).toEqual(['Alt + ←', null]);
    expect(labels(DEFAULT_BINDINGS, { type: 'throttle', dir: 1 })).toEqual(['Bild ↑', '=']);
    expect(labels(DEFAULT_BINDINGS, { type: 'hold', control: 'brake' })).toEqual(['B', 'Leertaste']);
    expect(labels(DEFAULT_BINDINGS, { type: 'event', name: 'character.interact' })).toEqual(['Eingabe', 'Num-Eingabe']);
    expect(labels(DEFAULT_BINDINGS, { type: 'toggle', control: 'parkingBrake' })).toEqual(['Strg + B', null]);
    expect(keyLabel('Backspace', ['shift'])).toBe('Umschalt + Rücktaste');
    expect(modsLabel(['shift', 'ctrl'])).toBe('Strg + Umschalt');
  });

  it('Gamepad-Spalte kommt aus der festen Gamepad-Zuordnung', () => {
    expect(row(DEFAULT_BINDINGS, GEAR).pad).toEqual(['B']);
    expect(row(DEFAULT_BINDINGS, { type: 'hold', control: 'brake' }).pad).toEqual(['A']);
    expect(row(DEFAULT_BINDINGS, { type: 'event', name: 'camera.next' }).pad).toEqual(['Back', 'Kreuz links', 'Kreuz rechts']);
    expect(row(DEFAULT_BINDINGS, AUTOPILOT).pad).toEqual([]);
    // die Gamepad-Spalte hängt nicht an der Tastenbelegung
    expect(row({}, GEAR).pad).toEqual(['B']);
  });

  it('eine Aktion ausserhalb der Standardbelegung bekommt ebenfalls genau eine Zeile', () => {
    const half: Action = { type: 'throttleSet', value: 0.5 };
    const b = applyAssign(cloneDefaults(), half, 0, 'F2', []);
    const rows = actionRows(b);
    expect(rows.filter((r) => r.actionKey === actionKey(half))).toHaveLength(1);
    expect(row(b, half).label).toBe('Schub auf 50 %');
    expect(rows).toHaveLength(actionRows(DEFAULT_BINDINGS).length + 1);
  });

  it('actionKey ist unabhängig von der Reihenfolge der Eigenschaften', () => {
    expect(actionKey({ dir: -1, axis: 'pitch', type: 'axis' } as Action)).toBe(actionKey(PITCH_DOWN));
    expect(listActions(DEFAULT_BINDINGS)).toHaveLength(defaultActionKeys().size);
  });
});

describe('Belegungseditor: Suche', () => {
  const rows = actionRows(DEFAULT_BINDINGS);
  const ids = (q: string) => filterActionRows(rows, q).map((r) => r.id);

  it('leere Suche zeigt alles, Unsinn nichts («Keine Treffer»)', () => {
    expect(filterActionRows(rows, '  ')).toHaveLength(rows.length);
    expect(filterActionRows(rows, 'zzzz-nichts')).toHaveLength(0);
  });
  it('findet nach Aktion', () => {
    expect(ids('fahrwerk')).toEqual(['Toggle gearDown']);
    expect(ids('SCHUB').length).toBeGreaterThanOrEqual(4);
    expect(ids('hoehenruder')).toEqual([]); // keine Umschrift, aber Umlaute sind egal:
    expect(ids('hohenruder')).toEqual(['Nose up', 'Nose down']);
  });
  it('findet nach Taste, auch mit Modifier und ohne Leerzeichen', () => {
    expect(ids('leertaste')).toEqual(['Wheel brakes (hold)']);
    expect(ids('rücktaste')).toEqual(['reset']);
    expect(ids('strg+b')).toEqual(['Toggle parkingBrake']);
    expect(ids('Strg + B')).toEqual(['Toggle parkingBrake']);
    expect(ids('alt + links')).toEqual(['Look left']);
    expect(ids('bild')).toEqual(['Throttle up', 'Throttle down']);
    expect(ids('num-eingabe')).toEqual(['character.interact']);
  });
  it('ein einzelnes Zeichen meint die Taste genau (oder einen Wortanfang der Aktion)', () => {
    // Pfeiltasten heissen «↑ ↓ ← →», bleiben aber über ihre Wörter auffindbar
    expect(ids('pfeil')).toContain('Nose down');
    expect(ids('alt+links').length).toBeGreaterThan(0);
    expect(ids('alt + ←')).toEqual(ids('alt+links'));
    expect(ids('g')).toEqual(['Toggle gearDown', 'map']); // Taste G; «Karte (klein, gross, aus)» hat ein Wort mit G
    expect(ids('w')).toContain('Nose down');
    expect(ids('w')).not.toContain('Throttle down'); // «Schub verringern» enthält kein Wort mit W am Anfang
  });
  it('«unbelegt» zeigt Aktionen ohne Taste', () => {
    const b = clearSlot(cloneDefaults(), GEAR, 0);
    expect(filterActionRows(actionRows(b), 'unbelegt').map((r) => r.id)).toEqual(['Toggle gearDown']);
    expect(filterActionRows(rows, 'unbelegt')).toHaveLength(0);
  });
});

describe('Belegungseditor: Zuweisen und Konflikte', () => {
  it('freie Taste: wird in genau diese Zelle geschrieben, die andere Zelle bleibt', () => {
    const b = cloneDefaults();
    expect(planAssign(b, PITCH_DOWN, 0, 'KeyY', [])).toEqual({ kind: 'free' });
    const n = applyAssign(b, PITCH_DOWN, 0, 'KeyY', []);
    expect(labels(n, PITCH_DOWN)).toEqual(['Y', 'W']);
    expect(n.ArrowUp?.some((kb) => actionKey(kb.action) === actionKey(PITCH_DOWN))).toBe(false);
    // andere Belegung auf derselben Taste (Alt + Oben = Blick nach oben) bleibt unberührt
    expect(labels(n, { type: 'axis', axis: 'look.y', dir: 1 })).toEqual(['Alt + ↑', null]);
    expect(isBindings(n)).toBe(true);
    expect(b).toEqual(DEFAULT_BINDINGS); // Eingabe unverändert
  });

  it('die Spalte bleibt auch nach Speichern und Laden erhalten (kein Spaltensprung)', () => {
    const n = applyAssign(cloneDefaults(), PITCH_DOWN, 0, 'KeyY', []);
    const restored = JSON.parse(JSON.stringify(n)) as Bindings;
    expect(labels(restored, PITCH_DOWN)).toEqual(['Y', 'W']);
    const n2 = applyAssign(restored, PITCH_DOWN, 1, 'KeyT', []);
    expect(labels(n2, PITCH_DOWN)).toEqual(['Y', 'T']);
  });

  it('gleiche Taste in derselben Zelle: nichts ändert sich', () => {
    const b = cloneDefaults();
    expect(planAssign(b, GEAR, 0, 'KeyG', [])).toEqual({ kind: 'unchanged' });
    expect(applyAssign(b, GEAR, 0, 'KeyG', [])).toBe(b);
  });

  it('Taste der anderen Zelle derselben Aktion: die beiden Zellen tauschen die Plätze', () => {
    const b = cloneDefaults();
    expect(planAssign(b, PITCH_DOWN, 0, 'KeyW', [])).toEqual({ kind: 'own' });
    expect(labels(applyAssign(b, PITCH_DOWN, 0, 'KeyW', []), PITCH_DOWN)).toEqual(['W', '↑']);
    // in eine leere Zelle verschoben: die alte Zelle wird leer
    expect(labels(applyAssign(b, GEAR, 1, 'KeyG', []), GEAR)).toEqual([null, 'G']);
  });

  it('Konflikt wird erkannt: gleiche Taste und gleiche Modifier, andere Aktion', () => {
    const b = cloneDefaults();
    const plan = planAssign(b, GEAR, 0, 'KeyH', []);
    expect(plan.kind).toBe('conflict');
    if (plan.kind !== 'conflict') return;
    expect(plan.conflicts.map((c) => c.label)).toEqual(['Autopilot ein/aus']);
    expect(plan.conflicts[0]!.slot).toBe(0);
    expect(plan.previous?.label).toBe('G');
    expect(plan.canSwap).toBe(true);
    // mit Modifier ist es eine andere Belegung: kein Konflikt
    expect(planAssign(b, GEAR, 0, 'KeyH', ['shift']).kind).toBe('free');
    expect(findConflicts(b, 'KeyB', ['ctrl']).map((c) => c.label)).toEqual(['Feststellbremse ein/aus']);
    expect(findConflicts(b, 'KeyB', []).map((c) => c.label)).toEqual(['Radbremsen (halten)']);
  });

  it('Ersetzen: die alte Aktion wird unbelegt und bleibt gelistet', () => {
    const b = cloneDefaults();
    const n = applyAssign(b, GEAR, 0, 'KeyH', [], 'replace');
    expect(labels(n, GEAR)).toEqual(['H', null]);
    expect(labels(n, AUTOPILOT)).toEqual([null, null]);
    expect(actionRows(n).map((r) => r.actionKey)).toEqual(actionRows(b).map((r) => r.actionKey)); // keine Zeile verschwindet, Reihenfolge gleich
    expect(n.KeyH).toHaveLength(1);
    expect(n.KeyG).toBeUndefined();
    expect(isBindings(n)).toBe(true);
    // die Taste löst jetzt eindeutig die neue Aktion aus
    expect(actionKey(resolveBinding(n.KeyH, { shift: false, ctrl: false, alt: false })!.action)).toBe(actionKey(GEAR));
  });

  it('Ersetzen nimmt der alten Aktion nur diese eine Taste, ihre zweite bleibt in ihrer Spalte', () => {
    const n = applyAssign(cloneDefaults(), GEAR, 0, 'ArrowUp', [], 'replace');
    expect(labels(n, GEAR)).toEqual(['↑', null]);
    expect(labels(n, PITCH_DOWN)).toEqual([null, 'W']);
    expect(labels(n, { type: 'axis', axis: 'look.y', dir: 1 })).toEqual(['Alt + ↑', null]);
  });

  it('Tauschen: beide Aktionen wechseln die Taste', () => {
    const b = cloneDefaults();
    const n = applyAssign(b, GEAR, 0, 'KeyH', [], 'swap');
    expect(labels(n, GEAR)).toEqual(['H', null]);
    expect(labels(n, AUTOPILOT)).toEqual(['G', null]);
    expect(actionRows(n).map((r) => r.actionKey)).toEqual(actionRows(b).map((r) => r.actionKey));
    expect(isBindings(n)).toBe(true);
    // Tauschen zwischen zweiten und ersten Spalten: jede Taste bleibt in ihrer Zelle
    const m = applyAssign(b, PITCH_DOWN, 1, 'KeyS', [], 'swap'); // W (Nase runter, Taste 2) <-> S (Nase hoch, Taste 2)
    expect(labels(m, PITCH_DOWN)).toEqual(['↑', 'S']);
    expect(labels(m, PITCH_UP)).toEqual(['↓', 'W']);
  });

  it('Tauschen ohne Taste in der Zelle ist nicht möglich und wirkt wie Ersetzen', () => {
    const b = cloneDefaults();
    const plan = planAssign(b, GEAR, 1, 'KeyH', []);
    expect(plan.kind === 'conflict' && plan.canSwap).toBe(false);
    const n = applyAssign(b, GEAR, 1, 'KeyH', [], 'swap');
    expect(labels(n, GEAR)).toEqual(['G', 'H']);
    expect(labels(n, AUTOPILOT)).toEqual([null, null]);
  });

  it('Abbrechen: nichts ändert sich', () => {
    const b = cloneDefaults();
    const n = applyAssign(b, GEAR, 0, 'KeyH', [], 'cancel');
    expect(n).toBe(b);
    expect(n).toEqual(DEFAULT_BINDINGS);
  });

  it('nach Verdrängung ist die Aktion neu belegbar', () => {
    let b = applyAssign(cloneDefaults(), GEAR, 0, 'KeyH', [], 'replace');
    b = applyAssign(b, AUTOPILOT, 0, 'KeyY', []);
    expect(labels(b, AUTOPILOT)).toEqual(['Y', null]);
    expect(labels(b, GEAR)).toEqual(['H', null]);
  });

  it('mehrere Aktionen auf derselben Taste (fremde Daten): Ersetzen räumt alle ab, Tauschen ist gesperrt', () => {
    const b = cloneDefaults();
    b.KeyH!.push({ action: { type: 'toggle', control: 'strobes' } });
    const plan = planAssign(b, GEAR, 0, 'KeyH', []);
    expect(plan.kind === 'conflict' && plan.conflicts.length).toBe(2);
    expect(plan.kind === 'conflict' && plan.canSwap).toBe(false);
    const n = applyAssign(b, GEAR, 0, 'KeyH', [], 'replace');
    expect(n.KeyH).toHaveLength(1);
    expect(labels(n, { type: 'toggle', control: 'strobes' })).toEqual(['O', null]);
  });

  it('Zelle leeren: Aktion bleibt gelistet, Spalte der anderen Taste bleibt', () => {
    const b = cloneDefaults();
    const n = clearSlot(b, PITCH_DOWN, 0);
    expect(labels(n, PITCH_DOWN)).toEqual([null, 'W']);
    const n2 = clearSlot(n, PITCH_DOWN, 1);
    expect(labels(n2, PITCH_DOWN)).toEqual([null, null]);
    expect(actionRows(n2)).toHaveLength(actionRows(b).length);
    expect(clearSlot(n2, PITCH_DOWN, 0)).toBe(n2); // schon leer
    expect(isBindings(n2)).toBe(true);
  });

  it('mehr als zwei Tasten (fremde Daten) gehen nicht verloren', () => {
    const b = cloneDefaults();
    b.KeyY = [{ action: PITCH_DOWN }];
    const s = slotsFor(b, PITCH_DOWN);
    expect(s.slots.map((x) => x?.label)).toEqual(['↑', 'W']);
    expect(s.extra.map((x) => x.label)).toEqual(['Y']);
    expect(row(b, PITCH_DOWN).isDefault).toBe(false);
    const n = applyAssign(b, PITCH_DOWN, 0, 'KeyT', []);
    expect(slotsFor(n, PITCH_DOWN).extra.map((x) => x.label)).toEqual(['Y']);
    expect(labels(n, PITCH_DOWN)).toEqual(['T', 'W']);
  });
});

describe('Belegungseditor: Standard', () => {
  it('«Standard» je Aktion stellt Tasten und Spalten wieder her', () => {
    let b = applyAssign(cloneDefaults(), PITCH_DOWN, 0, 'KeyY', []);
    b = clearSlot(b, PITCH_DOWN, 1);
    expect(row(b, PITCH_DOWN).isDefault).toBe(false);
    expect(isAllDefault(b)).toBe(false);
    expect(planReset(b, PITCH_DOWN)).toEqual({ keys: slotsFor(DEFAULT_BINDINGS, PITCH_DOWN).slots, displaced: [] });
    const n = resetActionDefault(b, PITCH_DOWN);
    expect(labels(n, PITCH_DOWN)).toEqual(['↑', 'W']);
    expect(row(n, PITCH_DOWN).isDefault).toBe(true);
    expect(isAllDefault(n)).toBe(true);
    expect(isBindings(n)).toBe(true);
  });

  it('«Standard» meldet verdrängte Aktionen; sie bleiben gelistet und unbelegt', () => {
    // G gehört jetzt dem Autopiloten, das Fahrwerk hat H
    const b = applyAssign(cloneDefaults(), GEAR, 0, 'KeyH', [], 'swap');
    const plan = planReset(b, GEAR);
    expect(plan.keys.map((k) => k.label)).toEqual(['G']);
    expect(plan.displaced.map((c) => c.label)).toEqual(['Autopilot ein/aus']);
    const n = resetActionDefault(b, GEAR);
    expect(labels(n, GEAR)).toEqual(['G', null]);
    expect(labels(n, AUTOPILOT)).toEqual([null, null]);
    expect(actionRows(n)).toHaveLength(actionRows(DEFAULT_BINDINGS).length);
  });

  it('vertauschte Spalten gelten nicht als Standard', () => {
    const b = applyAssign(cloneDefaults(), PITCH_DOWN, 0, 'KeyW', []);
    expect(row(b, PITCH_DOWN).isDefault).toBe(false);
    expect(row(resetActionDefault(b, PITCH_DOWN), PITCH_DOWN).isDefault).toBe(true);
  });
});

describe('Belegungseditor: Taste erfassen', () => {
  it('Esc bricht ab, Rücktaste und Entf leeren die Zelle', () => {
    expect(captureKey({ code: 'Escape' })).toEqual({ kind: 'cancel' });
    expect(captureKey({ code: 'Backspace' })).toEqual({ kind: 'clear' });
    expect(captureKey({ code: 'Delete' })).toEqual({ kind: 'clear' });
  });
  it('mit Modifier sind Rücktaste und Entf normale Tasten (Umschalt + Rücktaste ist Standard für Neustart)', () => {
    expect(captureKey({ code: 'Backspace', shiftKey: true })).toEqual({ kind: 'key', code: 'Backspace', mods: ['shift'] });
    expect(captureKey({ code: 'Delete', ctrlKey: true })).toEqual({ kind: 'key', code: 'Delete', mods: ['ctrl'] });
  });
  it('Modifier allein, Tastenwiederholung, Windows-Taste und unbekannte Tasten werden ignoriert', () => {
    for (const code of ['ShiftLeft', 'ShiftRight', 'ControlLeft', 'AltRight', 'MetaLeft', 'OSLeft', 'CapsLock', '', 'Unidentified']) {
      expect(captureKey({ code }), code).toEqual({ kind: 'ignore' });
    }
    expect(captureKey({ code: 'KeyQ', repeat: true })).toEqual({ kind: 'ignore' });
    expect(captureKey({ code: 'KeyQ', metaKey: true })).toEqual({ kind: 'ignore' });
  });
  it('Strg, Alt und Umschalt werden korrekt und in fester Reihenfolge übernommen', () => {
    expect(captureKey({ code: 'KeyQ' })).toEqual({ kind: 'key', code: 'KeyQ', mods: [] });
    expect(captureKey({ code: 'KeyQ', shiftKey: true, ctrlKey: true, altKey: true })).toEqual({ kind: 'key', code: 'KeyQ', mods: ['alt', 'ctrl', 'shift'] });
    expect(heldMods({ code: 'ShiftLeft', shiftKey: true })).toEqual(['shift']);
    expect(keyLabel('KeyQ', ['shift', 'ctrl', 'alt'])).toBe('Strg + Alt + Umschalt + Q');
    // erfasste Belegung wird vom Eingabesystem genau mit diesen Modifiern aufgelöst
    const b = applyAssign(cloneDefaults(), GEAR, 1, 'KeyG', ['ctrl', 'shift']);
    expect(labels(b, GEAR)).toEqual(['G', 'Strg + Umschalt + G']);
    expect(describeAction(resolveBinding(b.KeyG, { shift: true, ctrl: true, alt: false })!.action)).toBe('Toggle gearDown');
    expect(isBindings(b)).toBe(true);
  });
});

describe('Belegungseditor: Texte', () => {
  it('Aufzählung und Controller-Name', () => {
    expect(listDe([])).toBe('');
    expect(listDe(['A'])).toBe('A');
    expect(listDe(['A', 'B'])).toBe('A und B');
    expect(listDe(['A', 'B', 'C'])).toBe('A, B und C');
    expect(padName('Xbox 360 Controller (XInput STANDARD GAMEPAD)')).toBe('Xbox 360 Controller');
    expect(padName('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)')).toBe('Wireless Controller');
    expect(padName('')).toBe('Unbekannter Controller');
    expect(padName(undefined)).toBe('Unbekannter Controller');
  });
});
