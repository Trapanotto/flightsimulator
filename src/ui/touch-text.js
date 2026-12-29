// Messages name keys that a phone does not have. Keep the rest.
const keyboardHint = /^(?:WASD|[A-Z]|F\d+|Esc|Leertaste|Umschalt)(?:\s|$)|Maus|\bWASD\b/
export function touchText(text) {
  const [first, ...rest] = String(text)
    .replace('Mit ← / →', 'Mit dem Knüppel')
    .replace(/^WASD\s+/, '')
    .split(/\s+·\s+/)
  return [first, ...rest.filter((part) => !keyboardHint.test(part))].join('  ·  ')
}
