// Key hints in running text: "{Esc} Menü · {M} Karte" becomes <kbd>Esc</kbd> Menü · <kbd>M</kbd> Karte.
// parseKeys / promptMarkup are pure and unit-tested; keyNodes builds the DOM.
import { h } from './dom';

export type KeyPart = { key: string } | { text: string };

/** Splits "{Key}" markup into key and text parts. "{[}" and "{]}" give the bracket keys; unbalanced braces stay text. */
export function parseKeys(markup: string): KeyPart[] {
  const out: KeyPart[] = [];
  const re = /\{([^{}]+)\}/g;
  let last = 0, m: RegExpExecArray | null;
  while ((m = re.exec(markup))) {
    if (m.index > last) out.push({ text: markup.slice(last, m.index) });
    out.push({ key: m[1] });
    last = m.index + m[0].length;
  }
  if (last < markup.length) out.push({ text: markup.slice(last) });
  return out;
}

/** German key names for the "Key: action" prompts of other systems. */
const KEY_NAMES: Record<string, string> = { Enter: 'Eingabe', Return: 'Eingabe', Space: 'Leertaste', Escape: 'Esc', Esc: 'Esc', Tab: 'Tab', Shift: 'Umschalt' };

/**
 * Prompt of another system ("Enter: Fallschirm öffnen") as key markup ("{Eingabe} Fallschirm öffnen").
 * Texts without a leading key stay unchanged (braces in them are neutralised so they are never read as keys).
 */
export function promptMarkup(text: string): string {
  const safe = text.replace(/[{}]/g, '');
  const m = /^([A-Za-z][A-Za-z0-9]{0,9}): (.+)$/.exec(safe);
  if (!m) return safe;
  const known = KEY_NAMES[m[1]] ?? (m[1].length === 1 || /^F\d{1,2}$/.test(m[1]) ? m[1] : null);
  return known ? `{${known}} ${m[2]}` : safe;
}

/** DOM nodes for key markup: <kbd> for keys, text nodes for the rest. */
export function keyNodes(markup: string): Node[] {
  return parseKeys(markup).map((p) => ('key' in p ? h('kbd', null, p.key) : document.createTextNode(p.text)));
}
