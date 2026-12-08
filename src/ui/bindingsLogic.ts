// Pure logic for the key-binding editor. DOM-free and unit-tested.
// Part 1 (flat rows, rebind, reset) is the original helper set; part 2 further down is the editor model with exactly
// one row per action, two key slots, conflict handling (replace / swap / cancel) and key capture.
import { DEFAULT_BINDINGS, type Action, type Bindings, type KeyBinding, type Modifier } from '../input/bindings';
import { cloneBindings, describeAction, describeKeys } from '../input/logic';
import { ACTION_LABELS, CONTROL_GROUP_ORDER, GAMEPAD_BUTTONS, actionGroup, actionLabel, prettyKey, spokenKey, type ControlGroupName } from './controlLabels';

export interface BindingRow {
  code: string;
  mods: Modifier[];
  action: Action;
  actionKey: string;
  label: string;
  keyLabel: string;
}

/** Stable identity of an action (type + parameters), independent of the property order. */
export function actionKey(a: Action): string {
  return JSON.stringify(a, Object.keys(a).sort());
}

/** Canonical modifier set: sorted, unique. Empty list is the plain key. */
export function canonMods(mods: readonly Modifier[] | undefined): Modifier[] {
  return [...new Set(mods ?? [])].sort() as Modifier[];
}

function sameMods(a: readonly Modifier[] | undefined, b: readonly Modifier[] | undefined): boolean {
  return canonMods(a).join('+') === canonMods(b).join('+');
}

/** Flat list of rows, sorted by action label and then by key label. */
export function bindingRows(b: Bindings): BindingRow[] {
  const rows: BindingRow[] = [];
  for (const code of Object.keys(b)) {
    for (const kb of b[code] ?? []) {
      const mods = canonMods(kb.mods);
      rows.push({
        code,
        mods,
        action: kb.action,
        actionKey: actionKey(kb.action),
        label: actionLabel(describeAction(kb.action)),
        keyLabel: prettyKey(describeKeys(code, mods)),
      });
    }
  }
  return rows.sort((x, y) => x.label.localeCompare(y.label, 'de') || x.keyLabel.localeCompare(y.keyLabel, 'de'));
}

/** Filter rows by a search text (case-insensitive, matches action label or key label). */
export function filterRows(rows: BindingRow[], query: string): BindingRow[] {
  const q = query.trim().toLowerCase();
  if (!q) return rows;
  return rows.filter((r) => r.label.toLowerCase().includes(q) || r.keyLabel.toLowerCase().includes(q));
}

/** Other actions already bound to exactly this key and modifier set. */
export function conflictsFor(b: Bindings, code: string, mods: readonly Modifier[], exceptActionKey?: string): BindingRow[] {
  return bindingRows(b).filter((r) => r.code === code && sameMods(r.mods, mods) && r.actionKey !== exceptActionKey);
}

export interface RebindResult {
  bindings: Bindings;
  /** Actions that lost this key because it was taken over. */
  displaced: BindingRow[];
}

/**
 * Moves one binding (oldCode/oldMods for the action) to a new key. Any other action on the new key
 * is removed from it (displaced) so that the key resolves unambiguously.
 */
export function rebind(b: Bindings, act: Action, oldCode: string, oldMods: readonly Modifier[], code: string, mods: readonly Modifier[]): RebindResult {
  const key = actionKey(act);
  const next = cloneBindings(b);
  const displaced = conflictsFor(b, code, mods, key);
  // remove the old entry of this action at the old key
  if (next[oldCode]) {
    next[oldCode] = next[oldCode].filter((kb) => !(actionKey(kb.action) === key && sameMods(kb.mods, oldMods)));
    if (next[oldCode].length === 0) delete next[oldCode];
  }
  // remove displaced entries on the new key
  if (next[code]) {
    next[code] = next[code].filter((kb) => !(sameMods(kb.mods, mods) && actionKey(kb.action) !== key));
    if (next[code].length === 0) delete next[code];
  }
  // add the action on the new key (without duplicating)
  const list = next[code] ?? [];
  if (!list.some((kb) => actionKey(kb.action) === key && sameMods(kb.mods, mods))) {
    list.push({ action: act, mods: canonMods(mods) });
  }
  next[code] = list;
  return { bindings: next, displaced };
}

/** Removes all bindings of one action. */
export function unbindAction(b: Bindings, act: Action): Bindings {
  const key = actionKey(act);
  const next: Bindings = {};
  for (const code of Object.keys(b)) {
    const list = (b[code] ?? []).filter((kb) => actionKey(kb.action) !== key);
    if (list.length) next[code] = list.map((kb) => ({ action: kb.action, mods: canonMods(kb.mods) }));
  }
  return next;
}

/** Restores the default bindings of one action; other actions on those keys are displaced. */
export function resetAction(b: Bindings, act: Action): RebindResult {
  const key = actionKey(act);
  const next = unbindAction(b, act);
  const displaced: BindingRow[] = [];
  for (const code of Object.keys(DEFAULT_BINDINGS)) {
    for (const kb of DEFAULT_BINDINGS[code] ?? []) {
      if (actionKey(kb.action) !== key) continue;
      const mods = canonMods(kb.mods);
      displaced.push(...conflictsFor(next, code, mods, key));
      next[code] = (next[code] ?? []).filter((x) => !(sameMods(x.mods, mods)));
      next[code].push({ action: kb.action, mods });
      if (next[code].length === 0) delete next[code];
    }
  }
  return { bindings: next, displaced };
}

/** Restores all defaults. */
export function resetAll(): Bindings {
  return cloneBindings(DEFAULT_BINDINGS);
}

/** Actions that currently have no binding at all (useful to show "unbelegt"). */
export function unboundActions(b: Bindings): string[] {
  const bound = new Set(bindingRows(b).map((r) => r.actionKey));
  const all = new Set<string>();
  for (const code of Object.keys(DEFAULT_BINDINGS)) for (const kb of DEFAULT_BINDINGS[code] ?? []) all.add(actionKey(kb.action));
  return [...all].filter((k) => !bound.has(k));
}

/** Key code from a keydown event, or null for pure modifier keys and Escape (cancels capture). */
export function captureCode(code: string): { cancel: boolean; code: string | null } {
  if (code === 'Escape') return { cancel: true, code: null };
  if (/^(Shift|Control|Alt|Meta)(Left|Right)?$/.test(code)) return { cancel: false, code: null };
  return { cancel: false, code };
}

// ====================================================================================================
// Part 2: editor model. Exactly one row per action; every action of the default table is always listed,
// also when it has no key at all. Each action has two key slots ("Taste 1", "Taste 2").
// ====================================================================================================

export type SlotIndex = 0 | 1;
/** Stored binding with the optional column hint of the editor (ignored by the input system, survives JSON). */
type SlotBinding = KeyBinding & { slot?: SlotIndex };

export interface KeySlot { code: string; mods: Modifier[]; /** German label, e.g. "Umschalt + Rücktaste". */ label: string }
export type SlotPair = [KeySlot | null, KeySlot | null];

export interface ActionRow {
  action: Action;
  actionKey: string;
  /** describeAction() id, key of ACTION_LABELS. */
  id: string;
  /** German label. */
  label: string;
  group: ControlGroupName;
  /** "Taste 1" and "Taste 2"; null = unbelegt. */
  slots: SlotPair;
  /** Further keys beyond the two slots (only from hand-edited storage). */
  extra: KeySlot[];
  /** Gamepad buttons (display only, from the fixed pad mapping). */
  pad: string[];
  /** Keys equal the default table. */
  isDefault: boolean;
}
export interface ActionGroup { name: ControlGroupName; rows: ActionRow[] }

/** German key label: keyLabel('Backspace', ['shift']) = "Umschalt + Rücktaste". */
export function keyLabel(code: string, mods: readonly Modifier[] = []): string {
  return prettyKey(describeKeys(code, canonMods(mods)));
}

const slotId = (code: string, mods: readonly Modifier[] | undefined) => `${canonMods(mods).join('+')}|${code}`;
const mkSlot = (code: string, mods: readonly Modifier[] | undefined): KeySlot => ({ code, mods: canonMods(mods), label: keyLabel(code, mods ?? []) });
const sameSlot = (a: KeySlot | null, b: KeySlot | null) => (a === null || b === null ? a === b : slotId(a.code, a.mods) === slotId(b.code, b.mods));
const isKey = (s: KeySlot | null, code: string, mods: readonly Modifier[]) => !!s && slotId(s.code, s.mods) === slotId(code, mods);

function actionId(a: Action): string {
  try { return describeAction(a) ?? a.type; } catch { return String(a.type); }
}

/**
 * The two key slots of an action. Bindings carrying a slot hint keep their column; the others fill the free
 * columns in table order. More than two keys end up in `extra`.
 */
export function slotsFor(b: Bindings, act: Action): { slots: SlotPair; extra: KeySlot[] } {
  const key = actionKey(act);
  const slots: SlotPair = [null, null];
  const rest: KeySlot[] = [];
  const seen = new Set<string>();
  for (const code of Object.keys(b)) {
    for (const kb of (b[code] ?? []) as SlotBinding[]) {
      if (actionKey(kb.action) !== key) continue;
      const id = slotId(code, kb.mods);
      if (seen.has(id)) continue;
      seen.add(id);
      const s = mkSlot(code, kb.mods);
      if ((kb.slot === 0 || kb.slot === 1) && !slots[kb.slot]) slots[kb.slot] = s; else rest.push(s);
    }
  }
  const extra: KeySlot[] = [];
  for (const s of rest) {
    if (!slots[0]) slots[0] = s; else if (!slots[1]) slots[1] = s; else extra.push(s);
  }
  return { slots, extra };
}

/** Every action of the default table plus any further action of `b`, in display order (ACTION_LABELS order). */
export function listActions(b: Bindings): Action[] {
  const found = new Map<string, Action>();
  for (const src of [DEFAULT_BINDINGS, b]) {
    for (const code of Object.keys(src)) for (const kb of src[code] ?? []) {
      const k = actionKey(kb.action);
      if (!found.has(k)) found.set(k, kb.action);
    }
  }
  const order = Object.keys(ACTION_LABELS);
  const rank = (a: Action) => { const i = order.indexOf(actionId(a)); return i < 0 ? order.length : i; };
  return [...found.values()].map((a, i) => ({ a, i, r: rank(a) })).sort((x, y) => x.r - y.r || x.i - y.i).map((x) => x.a);
}

/** One row per action, in display order. Unbound actions stay in the list (both slots null). */
export function actionRows(b: Bindings): ActionRow[] {
  const pad = new Map<string, string[]>();
  for (const g of GAMEPAD_BUTTONS) { const l = pad.get(g.action) ?? []; if (!l.includes(g.button)) l.push(g.button); pad.set(g.action, l); }
  return listActions(b).map((action) => {
    const id = actionId(action);
    const { slots, extra } = slotsFor(b, action);
    const def = slotsFor(DEFAULT_BINDINGS, action);
    return {
      action, actionKey: actionKey(action), id, label: actionLabel(id), group: actionGroup(id), slots, extra, pad: pad.get(id) ?? [],
      isDefault: extra.length === 0 && def.extra.length === 0 && sameSlot(slots[0], def.slots[0]) && sameSlot(slots[1], def.slots[1]),
    };
  });
}

/** Rows by group in the fixed CONTROL_GROUP_ORDER; every group title appears at most once, empty groups are left out. */
export function groupActionRows(rows: readonly ActionRow[]): ActionGroup[] {
  return CONTROL_GROUP_ORDER.map((name) => ({ name, rows: rows.filter((r) => r.group === name) })).filter((g) => g.rows.length > 0);
}

const ARROW_WORD: Record<string, string> = { '↑': 'oben', '↓': 'unten', '←': 'links', '→': 'rechts' };
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
const foldKey = (s: string) => fold(s).replace(/\s*\+\s*/g, '+');

/**
 * Search by action AND key (case and umlauts do not matter, "strg+b" = "Strg + B").
 * A single character matches a key of exactly that name or the start of a word of the action;
 * "unbelegt" lists the actions without any key.
 */
export function filterActionRows(rows: readonly ActionRow[], query: string): ActionRow[] {
  const q = fold(query);
  if (!q) return [...rows];
  const qk = foldKey(query);
  // symbol labels are also searchable by their words: "←" is found with "pfeil", "links" or "alt+links"
  const keysOf = (r: ActionRow) => [...r.slots, ...r.extra].filter((s): s is KeySlot => !!s)
    .flatMap((s) => [foldKey(s.label), foldKey(spokenKey(s.label).replace(/ plus /g, ' + ')), foldKey(s.label.replace(/[↑↓←→]/g, (c) => ARROW_WORD[c]))]);
  if (q.length === 1) {
    return rows.filter((r) => keysOf(r).some((k) => k.split('+').includes(q)) || fold(r.label).split(/[^a-z0-9]+/).some((w) => w.startsWith(q)));
  }
  return rows.filter((r) => {
    const keys = keysOf(r);
    if (fold(r.label).includes(q) || keys.some((k) => k.includes(qk))) return true;
    return keys.length === 0 && q.length >= 3 && 'unbelegt'.startsWith(q);
  });
}

/** True when every action has exactly its default keys. */
export function isAllDefault(b: Bindings): boolean {
  return actionRows(b).every((r) => r.isDefault);
}

// ------------------------------------------------------------------------------------------ writing slots
/** Replaces all keys of one action by the given slots (with column hints) and extras; other actions are untouched. */
function writeSlots(b: Bindings, act: Action, slots: readonly [KeySlot | null, KeySlot | null], extra: readonly KeySlot[] = []): Bindings {
  const key = actionKey(act);
  const next: Bindings = {};
  for (const code of Object.keys(b)) next[code] = (b[code] ?? []).filter((kb) => actionKey(kb.action) !== key).map((kb) => ({ ...kb }));
  const used = new Set<string>();
  const put = (s: KeySlot | null, slot?: SlotIndex) => {
    if (!s) return;
    const id = slotId(s.code, s.mods);
    if (used.has(id)) return;
    used.add(id);
    const kb: SlotBinding = { action: JSON.parse(JSON.stringify(act)) as Action };
    if (s.mods.length) kb.mods = canonMods(s.mods);
    if (slot !== undefined) kb.slot = slot;
    (next[s.code] ??= []).push(kb);
  };
  put(slots[0], 0); put(slots[1], 1);
  for (const e of extra) put(e);
  for (const code of Object.keys(next)) if (next[code].length === 0) delete next[code];
  return next;
}

/** Takes one key away from an action (whatever slot it is in); the other slot keeps its column. */
function dropKey(b: Bindings, act: Action, code: string, mods: readonly Modifier[]): Bindings {
  const cur = slotsFor(b, act);
  // a further key beyond the two slots (if any) moves up into the emptied column
  return writeSlots(b, act, [isKey(cur.slots[0], code, mods) ? null : cur.slots[0], isKey(cur.slots[1], code, mods) ? null : cur.slots[1]],
    cur.extra.filter((e) => !isKey(e, code, mods)));
}

// ------------------------------------------------------------------------------------------ conflicts
export interface Conflict {
  action: Action;
  actionKey: string;
  label: string;
  /** Slot of the other action that holds the key (-1: one of its extra keys). */
  slot: SlotIndex | -1;
}

/** Other actions bound to exactly this key and modifier set. */
export function findConflicts(b: Bindings, code: string, mods: readonly Modifier[], except?: Action): Conflict[] {
  const skip = except ? actionKey(except) : null;
  const out: Conflict[] = [];
  for (const kb of b[code] ?? []) {
    const k = actionKey(kb.action);
    if (k === skip || !sameMods(kb.mods, mods) || out.some((c) => c.actionKey === k)) continue;
    const s = slotsFor(b, kb.action).slots;
    out.push({ action: kb.action, actionKey: k, label: actionLabel(actionId(kb.action)), slot: isKey(s[0], code, mods) ? 0 : isKey(s[1], code, mods) ? 1 : -1 });
  }
  return out;
}

export type AssignPlan =
  /** The slot already has this key. */
  | { kind: 'unchanged' }
  /** The key sits in the other slot of the same action: the two slots change places. */
  | { kind: 'own' }
  /** Nobody uses the key. */
  | { kind: 'free' }
  /** Other action(s) use the key: ask (replace / swap / cancel). Swap needs a key in this slot and a single other action. */
  | { kind: 'conflict'; conflicts: Conflict[]; canSwap: boolean; previous: KeySlot | null };

/** What assigning a key to a slot of an action would mean. */
export function planAssign(b: Bindings, act: Action, slot: SlotIndex, code: string, mods: readonly Modifier[]): AssignPlan {
  const mine = slotsFor(b, act);
  if (isKey(mine.slots[slot], code, mods)) return { kind: 'unchanged' };
  const conflicts = findConflicts(b, code, mods, act);
  if (conflicts.length) {
    const previous = mine.slots[slot];
    return { kind: 'conflict', conflicts, previous, canSwap: previous !== null && conflicts.length === 1 && conflicts[0].slot !== -1 };
  }
  if (isKey(mine.slots[slot === 0 ? 1 : 0], code, mods) || mine.extra.some((e) => isKey(e, code, mods))) return { kind: 'own' };
  return { kind: 'free' };
}

export type ConflictChoice = 'replace' | 'swap' | 'cancel';

/**
 * Assigns a key to a slot of an action and returns the new table.
 * - 'replace' (default): every other action on that key loses it. It becomes unbelegt in that slot and stays listed.
 * - 'swap': the other action gets the key this slot had before, so both change. Falls back to 'replace' when a swap is
 *   impossible (empty slot, several other actions).
 * - 'cancel': nothing changes, the same table object is returned.
 */
export function applyAssign(b: Bindings, act: Action, slot: SlotIndex, code: string, mods: readonly Modifier[], choice: ConflictChoice = 'replace'): Bindings {
  if (choice === 'cancel') return b;
  const plan = planAssign(b, act, slot, code, mods);
  if (plan.kind === 'unchanged') return b;
  const key = mkSlot(code, mods);
  const other: SlotIndex = slot === 0 ? 1 : 0;
  let next = b;
  if (plan.kind === 'conflict') {
    const swap = choice === 'swap' && plan.canSwap;
    for (const c of plan.conflicts) {
      if (swap && plan.previous && c.slot !== -1) {
        const theirs = slotsFor(next, c.action);
        const slots: SlotPair = [theirs.slots[0], theirs.slots[1]];
        slots[c.slot] = plan.previous;
        // the previous key may already sit in their other slot: keep it only once
        const o: SlotIndex = c.slot === 0 ? 1 : 0;
        if (sameSlot(slots[o], plan.previous)) slots[o] = null;
        next = writeSlots(next, c.action, slots, theirs.extra.filter((e) => !sameSlot(e, plan.previous)));
      } else {
        next = dropKey(next, c.action, code, mods);
      }
    }
  }
  const mine = slotsFor(next, act);
  const slots: SlotPair = [mine.slots[0], mine.slots[1]];
  const before = slots[slot];
  // the key may sit in the other slot of the same action: the two slots change places
  slots[other] = isKey(slots[other], code, mods) ? before : slots[other];
  slots[slot] = key;
  return writeSlots(next, act, slots, mine.extra.filter((e) => !isKey(e, code, mods)));
}

/** Empties one slot of an action (Rücktaste / Entf while capturing). The action stays listed. */
export function clearSlot(b: Bindings, act: Action, slot: SlotIndex): Bindings {
  const cur = slotsFor(b, act);
  if (!cur.slots[slot]) return b;
  const slots: SlotPair = [cur.slots[0], cur.slots[1]];
  slots[slot] = null;
  // remaining extras are pinned to nothing: they move up into the free slot, which is the expected "next key"
  return writeSlots(b, act, slots, cur.extra);
}

/** Default keys of an action and the other actions that currently sit on them (they would lose these keys). */
export function planReset(b: Bindings, act: Action): { keys: KeySlot[]; displaced: Conflict[] } {
  const def = slotsFor(DEFAULT_BINDINGS, act);
  const keys = [...def.slots, ...def.extra].filter((s): s is KeySlot => !!s);
  const displaced: Conflict[] = [];
  for (const k of keys) for (const c of findConflicts(b, k.code, k.mods, act)) if (!displaced.some((d) => d.actionKey === c.actionKey)) displaced.push(c);
  return { keys, displaced };
}

/** Restores the default keys of one action; other actions on those keys lose them (and stay listed). */
export function resetActionDefault(b: Bindings, act: Action): Bindings {
  const def = slotsFor(DEFAULT_BINDINGS, act);
  let next = b;
  for (const k of [...def.slots, ...def.extra]) {
    if (!k) continue;
    for (const c of findConflicts(next, k.code, k.mods, act)) next = dropKey(next, c.action, k.code, k.mods);
  }
  return writeSlots(next, act, def.slots, def.extra);
}

// ------------------------------------------------------------------------------------------ key capture
export interface KeyEventLike { code: string; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean; metaKey?: boolean; repeat?: boolean }
export type Capture =
  | { kind: 'cancel' }
  | { kind: 'clear' }
  | { kind: 'ignore' }
  | { kind: 'key'; code: string; mods: Modifier[] };

const MODIFIER_CODE = /^(Shift|Control|Alt|Meta|OS)(Left|Right)?$|^AltGraph$|^(CapsLock|NumLock|ScrollLock|Fn|FnLock)$/;

/** Modifiers held in a key event, canonical order. */
export function heldMods(e: KeyEventLike): Modifier[] {
  return canonMods([...(e.ctrlKey ? (['ctrl'] as const) : []), ...(e.altKey ? (['alt'] as const) : []), ...(e.shiftKey ? (['shift'] as const) : [])]);
}

/**
 * Interprets a keydown while a key cell waits for input:
 * Esc cancels; Rücktaste / Entf without a modifier empties the cell; modifier keys alone, key repeats, the
 * Windows / Cmd key and unidentified keys are ignored; everything else is the new key with Strg / Alt / Umschalt.
 */
export function captureKey(e: KeyEventLike): Capture {
  if (e.repeat) return { kind: 'ignore' };
  if (!e.code || e.code === 'Unidentified' || MODIFIER_CODE.test(e.code) || e.metaKey) return { kind: 'ignore' };
  const mods = heldMods(e);
  if (e.code === 'Escape') return { kind: 'cancel' };
  if ((e.code === 'Backspace' || e.code === 'Delete') && mods.length === 0) return { kind: 'clear' };
  return { kind: 'key', code: e.code, mods };
}

/** Short controller name from Gamepad.id: "Xbox 360 Controller (XInput STANDARD GAMEPAD)" -> "Xbox 360 Controller". */
export function padName(id: string | undefined | null): string {
  const name = (id ?? '').replace(/\s*\((?:[^()]*(?:Vendor|STANDARD GAMEPAD|XInput)[^()]*)\)\s*/gi, ' ').replace(/\s+/g, ' ').trim();
  return name || 'Unbekannter Controller';
}

const MOD_NAME: Record<Modifier, string> = { ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift' };
/** German label of a modifier set in keyboard order: modsLabel(['shift', 'ctrl']) = "Strg + Umschalt". */
export function modsLabel(mods: readonly Modifier[]): string {
  return (['ctrl', 'alt', 'shift'] as const).filter((m) => mods.includes(m)).map((m) => prettyKey(MOD_NAME[m])).join(' + ');
}

/** German enumeration: "A", "A und B", "A, B und C". */
export function listDe(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} und ${items[items.length - 1]}`;
}
