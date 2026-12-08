// Deutsche Bezeichnungen für die Steuerungsseite im Menü (pur, DOM-frei).
// Schlüssel sind die Aktionsbezeichnungen aus src/input/logic.ts (describeAction) bzw. die Event-Namen
// aus src/input/bindings.ts. Gamepad-Knöpfe kommen aus src/input/mapping.ts (Standard-Belegung).

export type ControlGroupName = 'Flug' | 'Triebwerk' | 'Fahrwerk & Klappen' | 'Kamera' | 'Figur' | 'Allgemein';
export const CONTROL_GROUP_ORDER: readonly ControlGroupName[] = ['Flug', 'Triebwerk', 'Fahrwerk & Klappen', 'Kamera', 'Figur', 'Allgemein'];

interface ActionLabel { de: string; group: ControlGroupName }

/** Aktions-ID (describeAction-Text bzw. Event-Name) -> deutsche Bezeichnung und Gruppe. Reihenfolge = Anzeigereihenfolge. */
export const ACTION_LABELS: Record<string, ActionLabel> = {
  // Flug
  'Nose up': { de: 'Nase hoch (Höhenruder)', group: 'Flug' },
  'Nose down': { de: 'Nase runter (Höhenruder)', group: 'Flug' },
  'Roll left': { de: 'Querruder links', group: 'Flug' },
  'Roll right': { de: 'Querruder rechts', group: 'Flug' },
  'Rudder left': { de: 'Seitenruder links', group: 'Flug' },
  'Rudder right': { de: 'Seitenruder rechts', group: 'Flug' },
  'Trim nose up': { de: 'Trimmung Nase hoch', group: 'Flug' },
  'Trim nose down': { de: 'Trimmung Nase runter', group: 'Flug' },
  'Toggle autopilot': { de: 'Autopilot ein/aus', group: 'Flug' },
  // Triebwerk
  'Throttle up': { de: 'Schub erhöhen', group: 'Triebwerk' },
  'Throttle down': { de: 'Schub verringern', group: 'Triebwerk' },
  'Throttle idle': { de: 'Schub Leerlauf', group: 'Triebwerk' },
  'Throttle full (mil)': { de: 'Schub volle Leistung (Mil)', group: 'Triebwerk' },
  'Toggle engineOn': { de: 'Triebwerk ein/aus', group: 'Triebwerk' },
  'Toggle navLights': { de: 'Navigationslicht ein/aus', group: 'Triebwerk' },
  'Toggle landingLights': { de: 'Landescheinwerfer ein/aus', group: 'Triebwerk' },
  'Toggle strobes': { de: 'Blitzlicht ein/aus', group: 'Triebwerk' },
  // Fahrwerk & Klappen
  'Toggle gearDown': { de: 'Fahrwerk ein/aus', group: 'Fahrwerk & Klappen' },
  'Flaps one notch down': { de: 'Klappen eine Stufe ausfahren', group: 'Fahrwerk & Klappen' },
  'Flaps one notch up': { de: 'Klappen eine Stufe einfahren', group: 'Fahrwerk & Klappen' },
  'Wheel brakes (hold)': { de: 'Radbremsen (halten)', group: 'Fahrwerk & Klappen' },
  'Toggle parkingBrake': { de: 'Feststellbremse ein/aus', group: 'Fahrwerk & Klappen' },
  'Speed brake (hold)': { de: 'Luftbremse (halten)', group: 'Fahrwerk & Klappen' },
  'Toggle speedBrake': { de: 'Luftbremse ein/aus (Umschalter)', group: 'Fahrwerk & Klappen' },
  // Kamera
  'Look up': { de: 'Blick nach oben', group: 'Kamera' },
  'Look down': { de: 'Blick nach unten', group: 'Kamera' },
  'Look left': { de: 'Blick nach links', group: 'Kamera' },
  'Look right': { de: 'Blick nach rechts', group: 'Kamera' },
  'Zoom in': { de: 'Zoom heran', group: 'Kamera' },
  'Zoom out': { de: 'Zoom weg', group: 'Kamera' },
  'camera.next': { de: 'Nächste Kameraansicht', group: 'Kamera' },
  'camera.cockpit': { de: 'Cockpit-Ansicht', group: 'Kamera' },
  'camera.chase': { de: 'Verfolgerkamera', group: 'Kamera' },
  'camera.flyby': { de: 'Vorbeiflug-Kamera', group: 'Kamera' },
  'camera.free': { de: 'Freie Kamera', group: 'Kamera' },
  'Mouse yoke (pointer lock)': { de: 'Maus-Steuerknüppel (Mausfang)', group: 'Kamera' },
  // Figur
  'character.interact': { de: 'Ein-/Aussteigen, Fallschirm, Aktion', group: 'Figur' },
  // Allgemein
  'pause': { de: 'Pause', group: 'Allgemein' },
  'menu': { de: 'Menü öffnen/schliessen', group: 'Allgemein' },
  'map': { de: 'Karte (klein, gross, aus)', group: 'Allgemein' },
  'hud.toggle': { de: 'HUD ein/aus (zweimal schnell: Fotomodus)', group: 'Allgemein' },
  'reset': { de: 'Neustart am Startpunkt', group: 'Allgemein' },
  'time.faster': { de: 'Zeitraffer schneller', group: 'Allgemein' },
  'time.slower': { de: 'Zeitraffer langsamer', group: 'Allgemein' },
  'aircraft.next': { de: 'Nächstes Flugzeug', group: 'Allgemein' },
};

/** Gamepad-Belegung (Standard-Mapping, mapping.ts). Generic-Joysticks: Knopf 1-4 wie A/B/X/Y. */
export const GAMEPAD_BUTTONS: ReadonlyArray<{ button: string; action: string }> = [
  { button: 'A', action: 'Wheel brakes (hold)' },
  { button: 'B', action: 'Toggle gearDown' },
  { button: 'X', action: 'Flaps one notch down' },
  { button: 'Y', action: 'Flaps one notch up' },
  { button: 'LB', action: 'Throttle down' },
  { button: 'RB', action: 'Throttle up' },
  { button: 'Back', action: 'camera.next' },
  { button: 'Start', action: 'pause' },
  { button: 'L3 (Stick drücken)', action: 'character.interact' },
  { button: 'Kreuz oben', action: 'Trim nose up' },
  { button: 'Kreuz unten', action: 'Trim nose down' },
  { button: 'Kreuz links', action: 'camera.next' },
  { button: 'Kreuz rechts', action: 'camera.next' },
];

/** Analoge Gamepad-Achsen (kein Knopf): Anzeige als Text. */
export const GAMEPAD_ANALOG: ReadonlyArray<[string, string]> = [
  ['Linker Stick', 'Querruder (links/rechts) und Höhenruder (vor/zurück)'],
  ['Rechter Stick', 'Blick umsehen, Zoom'],
  ['LT / RT', 'Seitenruder links / rechts'],
];

/** Deutsche Tastennamen. Schlüssel: Kurzlabel aus input/logic.ts (labelKey) oder der rohe KeyboardEvent.code. */
const KEY_NAMES: Record<string, string> = {
  // Modifier
  Ctrl: 'Strg', Control: 'Strg', Alt: 'Alt', Shift: 'Umschalt', Meta: 'Windows',
  // Pfeile und Navigation
  Up: '↑', Down: '↓', Left: '←', Right: '→',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  PgUp: 'Bild ↑', PgDn: 'Bild ↓', PageUp: 'Bild ↑', PageDown: 'Bild ↓', Home: 'Pos1', End: 'Ende',
  Insert: 'Einfg', Delete: 'Entf', Backspace: 'Rücktaste', Enter: 'Eingabe', Tab: 'Tab',
  Space: 'Leertaste', Esc: 'Esc', Escape: 'Esc', CapsLock: 'Feststelltaste',
  PrintScreen: 'Druck', ScrollLock: 'Rollen', Pause: 'Pause', ContextMenu: 'Menütaste', NumLock: 'Num-Feststelltaste',
  // Zeichentasten ohne eigenes Kurzlabel (Position auf der US-Tastatur)
  Semicolon: ';', Quote: "'", Backquote: '`', Backslash: '\\', IntlBackslash: '<',
};
/** Ziffernblock: Teil nach "Num " bzw. "Numpad". */
const NUMPAD_NAMES: Record<string, string> = {
  Enter: 'Num-Eingabe', Add: 'Num +', Subtract: 'Num −', Multiply: 'Num ×', Divide: 'Num ÷', Decimal: 'Num ,', Comma: 'Num ,', Equal: 'Num =',
};

function prettyToken(raw: string): string {
  const t = raw.trim();
  if (KEY_NAMES[t]) return KEY_NAMES[t];
  const np = /^Num(?:pad| )(.+)$/.exec(t);
  if (np) return NUMPAD_NAMES[np[1]] ?? `Num ${np[1]}`;
  if (/^Key[A-Z]$/.test(t)) return t.slice(3);
  if (/^Digit\d$/.test(t)) return t.slice(5);
  return t;
}

/**
 * Tastenbezeichnung auf Deutsch, Teile mit " + " verbunden:
 * "Shift+Backspace" -> "Umschalt + Rücktaste", "Alt+Left" -> "Alt + ←", "PgUp" -> "Bild ↑",
 * "Space" -> "Leertaste", "Num Enter" -> "Num-Eingabe", "Num 7" -> "Num 7".
 */
export function prettyKey(label: string): string {
  // "+" trennt die Teile; ein "+" am Ende ist selbst die Taste (z.B. "Ctrl++")
  const parts = label.endsWith('+') ? [...label.slice(0, -1).split('+').filter(Boolean), '+'] : label.split('+');
  return parts.map(prettyToken).join(' + ');
}

const SPOKEN: Array<[RegExp, string]> = [
  [/Bild ↑/g, 'Bild auf'], [/Bild ↓/g, 'Bild ab'],
  [/↑/g, 'Pfeil oben'], [/↓/g, 'Pfeil unten'], [/←/g, 'Pfeil links'], [/→/g, 'Pfeil rechts'],
  [/Num −/g, 'Num minus'], [/Num ×/g, 'Num mal'], [/Num ÷/g, 'Num geteilt'], [/ \+ /g, ' plus '],
];
/**
 * Ausgeschriebene Form einer prettyKey-Bezeichnung für Screenreader und die Suche:
 * "Alt + ←" -> "Alt plus Pfeil links", "Bild ↑" -> "Bild auf".
 */
export function spokenKey(pretty: string): string {
  let s = pretty;
  for (const [re, to] of SPOKEN) s = s.replace(re, to);
  return s;
}

/** Deutsche Bezeichnung einer Aktions-ID; unbekannte Aktionen (z.B. selbst belegte) bleiben als Text erhalten. */
export function actionLabel(id: string): string {
  const hit = ACTION_LABELS[id];
  if (hit) return hit.de;
  const pct = /^Throttle (\d+)%$/.exec(id);
  if (pct) return `Schub auf ${pct[1]} %`;
  return id;
}

export function actionGroup(id: string): ControlGroupName {
  return ACTION_LABELS[id]?.group ?? 'Allgemein';
}

export interface ControlRow { id: string; label: string; keys: string[]; pad: string[] }
export interface ControlGroup { name: ControlGroupName; rows: ControlRow[] }

/**
 * Gruppiert die Belegung: keyboard = Eintrag je Aktions-ID mit Tastenlabels (input.describeBindings()).
 * Gamepad-Knöpfe kommen aus GAMEPAD_BUTTONS. Leere Gruppen werden weggelassen.
 */
export function buildControlGroups(keyboard: { action: string; keys: string[] }[]): ControlGroup[] {
  const kb = new Map<string, string[]>();
  for (const r of keyboard) kb.set(r.action, [...(kb.get(r.action) ?? []), ...r.keys.map(prettyKey)]);
  const pad = new Map<string, string[]>();
  for (const g of GAMEPAD_BUTTONS) pad.set(g.action, [...(pad.get(g.action) ?? []), g.button]);

  const ids = [...new Set([...Object.keys(ACTION_LABELS), ...kb.keys(), ...pad.keys()])];
  const groups = CONTROL_GROUP_ORDER.map((name) => ({ name, rows: [] as ControlRow[] }));
  for (const id of ids) {
    const keys = kb.get(id) ?? [], buttons = pad.get(id) ?? [];
    if (!keys.length && !buttons.length) continue;
    groups.find((g) => g.name === actionGroup(id))!.rows.push({ id, label: actionLabel(id), keys, pad: buttons });
  }
  return groups.filter((g) => g.rows.length > 0);
}
