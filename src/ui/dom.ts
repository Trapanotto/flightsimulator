// Tiny DOM helpers (no framework).
type Child = Node | string | number | null | undefined | false;
export type Props = Record<string, any> & { class?: string; style?: string; on?: Record<string, (e: any) => void>; dataset?: Record<string, string> };

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props?: Props | null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') el.setAttribute('style', v);
      else if (k === 'on') for (const [ev, fn] of Object.entries(v as Record<string, (e: Event) => void>)) el.addEventListener(ev, fn);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k in el && k !== 'list') (el as any)[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

export function clear(el: Element) { while (el.firstChild) el.removeChild(el.firstChild); }

export interface Control<T> { el: HTMLElement; set(v: T): void }

export function slider(label: string, min: number, max: number, step: number, value: number, fmt: (v: number) => string, onInput: (v: number) => void, extra?: Node): Control<number> {
  const out = h('output', { class: 'val' }, fmt(value));
  const input = h('input', { type: 'range', min, max, step, value, 'aria-label': label });
  const update = () => { const pct = ((+input.value - min) / (max - min)) * 100; input.style.setProperty('--p', `${pct}%`); input.setAttribute('aria-valuetext', fmt(+input.value)); };
  update();
  input.addEventListener('input', () => { const v = +input.value; out.textContent = fmt(v); update(); onInput(v); });
  const el = h('label', { class: 'row slider' }, h('span', { class: 'lbl' }, label), h('span', { class: 'track' }, input, extra), out);
  return { el, set(v) { input.value = String(v); out.textContent = fmt(v); update(); } };
}

export function toggle(label: string, value: boolean, onChange: (v: boolean) => void, hint?: string): Control<boolean> {
  const input = h('input', { type: 'checkbox', checked: value, role: 'switch' });
  input.addEventListener('change', () => onChange(input.checked));
  const el = h('label', { class: 'row toggle' }, h('span', { class: 'lbl' }, label, hint ? h('small', null, hint) : null), input, h('span', { class: 'sw' }));
  return { el, set(v) { input.checked = v; } };
}

export function segmented<T extends string | number>(items: { value: T; label: string }[], value: T, onChange: (v: T) => void, label?: string): Control<T> {
  const el = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': label ?? '' });
  const btns = items.map((it) => {
    const b = h('button', { type: 'button', role: 'radio', class: 'seg-btn', 'aria-checked': String(it.value === value), tabindex: it.value === value ? '0' : '-1' }, it.label);
    b.addEventListener('click', () => { set(it.value); onChange(it.value); });
    el.append(b);
    return b;
  });
  // roving tabindex: one tab stop, arrow keys move and select (WAI-ARIA radio group pattern)
  el.addEventListener('keydown', (e) => {
    const cur = btns.findIndex((b) => b === document.activeElement);
    if (cur < 0 || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    const dir = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
    const next = (cur + dir + items.length) % items.length;
    e.preventDefault();
    btns[next].focus();
    btns[next].click();
  });
  function set(v: T) {
    items.forEach((it, i) => { btns[i].setAttribute('aria-checked', String(it.value === v)); btns[i].tabIndex = it.value === v ? 0 : -1; });
  }
  return { el, set };
}
