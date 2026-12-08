// Surface scaling (pure, DOM-free): the «Oberflächengrösse» factor, the effective-size classes that replace
// viewport media queries, and the stylesheet transform that makes every px measure follow the factor.
//
// How it fits together:
//  - UiSystem sets the custom property --ui on the .fsui root (resolveUiScale) and the classes from effectiveClasses.
//  - styles.ts is written in plain px; scaleCss() turns each px measure into calc(Npx*var(--ui,1)) when the
//    stylesheet is injected. Hairlines (1px) and @media conditions stay as they are.
//  - Layout breakpoints are classes on the root (.w-narrow, .w-mid, .h-short, .h-mid, …) computed from the
//    EFFECTIVE size (viewport / factor), so a 1920 px window at 150 % lays out like a 1280 px window at 100 %.
//    adaptCss() rewrites every «@media (max-width|max-height: Npx)» block of the stylesheet into rules scoped by
//    these classes (inside :where(), so the cascade is unchanged). New blocks can keep using plain px and
//    max-width/max-height media queries: both are converted when the stylesheet is built (styles.ts builtCss()).

export const UI_SCALE_MIN = 0.8;
export const UI_SCALE_MAX = 1.5;
/** Reference viewport for 100 %. */
export const UI_REF_W = 1280;
export const UI_REF_H = 720;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Automatic surface size: 100 % up to 1280×720, growing with the smaller viewport ratio up to 150 %. */
export function autoUiScale(width: number, height: number): number {
  if (!(width > 0) || !(height > 0)) return 1;
  return clamp(Math.min(width / UI_REF_W, height / UI_REF_H), 1, UI_SCALE_MAX);
}

/** Effective factor: the user's choice, or the automatic value while the setting is null («Auto»). */
export function resolveUiScale(setting: number | null | undefined, width: number, height: number): number {
  if (typeof setting === 'number' && Number.isFinite(setting)) return clamp(setting, UI_SCALE_MIN, UI_SCALE_MAX);
  return autoUiScale(width, height);
}

/** Slider value (5 % steps) closest to a factor. */
export const snapUiScale = (v: number) => clamp(Math.round(v * 20) / 20, UI_SCALE_MIN, UI_SCALE_MAX);

/** Effective-size breakpoints (CSS px after dividing by the surface factor). */
export const BREAKPOINTS = { narrow: 720, mid: 1100, short: 480, hMid: 800 } as const;
export const EFFECTIVE_CLASS_NAMES = ['w-narrow', 'w-mid', 'h-short', 'h-mid'] as const;
export type EffectiveClass = (typeof EFFECTIVE_CLASS_NAMES)[number];
/** Breakpoints (effective px) used by the stylesheet besides the four named ones (see adaptCss). */
export interface ExtraBreakpoints { widths: readonly number[]; heights: readonly number[] }

/** Class for «effective width/height <= px»: the named classes for 720/1100 and 480/800, else w-le-N / h-le-N. */
export function sizeClass(axis: 'w' | 'h', px: number): string {
  if (axis === 'w') return px === BREAKPOINTS.narrow ? 'w-narrow' : px === BREAKPOINTS.mid ? 'w-mid' : `w-le-${px}`;
  return px === BREAKPOINTS.short ? 'h-short' : px === BREAKPOINTS.hMid ? 'h-mid' : `h-le-${px}`;
}

/**
 * Root classes for the effective viewport. The limits are inclusive, like the max-width/max-height media
 * queries they replace. .w-narrow implies .w-mid and .h-short implies .h-mid (cascading like nested queries).
 * `extra` adds one class per further breakpoint of the stylesheet.
 */
export function effectiveClasses(width: number, height: number, ui: number, extra?: ExtraBreakpoints): Record<EffectiveClass, boolean> & Record<string, boolean> {
  const k = ui > 0 ? ui : 1;
  const w = width / k, h = height / k;
  const out: Record<EffectiveClass, boolean> & Record<string, boolean> = {
    'w-narrow': w <= BREAKPOINTS.narrow,
    'w-mid': w <= BREAKPOINTS.mid,
    'h-short': h <= BREAKPOINTS.short,
    'h-mid': h <= BREAKPOINTS.hMid,
  };
  if (extra) {
    for (const px of extra.widths) out[sizeClass('w', px)] = w <= px;
    for (const px of extra.heights) out[sizeClass('h', px)] = h <= px;
  }
  return out;
}

/** Splits a selector list at top-level commas (commas inside :is()/:not()/:has() stay). */
function splitSelectors(list: string): string[] {
  const out: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (c === ',' && depth === 0) { out.push(list.slice(start, i)); start = i + 1; }
  }
  out.push(list.slice(start));
  return out;
}

const SIZE_COND = /^\(\s*max-(width|height)\s*:\s*(\d+)px\s*\)$/;

/**
 * Rewrites viewport breakpoints into effective-size classes: every rule inside
 *   @media (max-width:720px){ .fsui .x{…} }      becomes      .fsui:where(.w-narrow) .x{…}
 * (:where() adds no specificity, so the cascade stays exactly as with the media query). Other conditions of the
 * same query (e.g. «and (pointer:coarse)») are kept as @media around the rewritten rules. Blocks that cannot be
 * scoped (a selector not starting with .fsui, nested at-rules, min-width queries) are left untouched.
 * Returns the stylesheet and the breakpoints found, for effectiveClasses().
 */
export function adaptCss(css: string): { css: string; widths: number[]; heights: number[] } {
  const widths = new Set<number>(), heights = new Set<number>();
  let out = '', pos = 0;
  const re = /@media\s*([^{]*)\{/g;
  for (let m = re.exec(css); m; m = re.exec(css)) {
    // matching closing brace of the block
    let depth = 1, i = re.lastIndex;
    for (; i < css.length && depth > 0; i++) { if (css[i] === '{') depth++; else if (css[i] === '}') depth--; }
    if (depth !== 0) break;
    const body = css.slice(re.lastIndex, i - 1).replace(/\/\*[\s\S]*?\*\//g, '');
    const conds = m[1].trim().split(/\s+and\s+/);
    const classes: string[] = [], rest: string[] = [], found: ['w' | 'h', number][] = [];
    for (const c of conds) {
      const s = SIZE_COND.exec(c);
      if (s) { const axis = s[1] === 'width' ? 'w' : 'h', px = Number(s[2]); classes.push(sizeClass(axis, px)); found.push([axis, px]); }
      else rest.push(c);
    }
    let rewritten: string | null = null;
    if (classes.length && !body.includes('@') && !/[,(]/.test(m[1].replace(/\([^()]*\)/g, ''))) {
      const scope = `:where(${classes.map((c) => '.' + c).join('')})`;
      let ok = true;
      rewritten = body.replace(/([^{}]+)\{([^{}]*)\}/g, (_all, sel: string, decl: string) => {
        const lead = /^\s*/.exec(sel)![0];
        const sels = splitSelectors(sel).map((s) => {
          const t = s.trim();
          if (!/^\.fsui(?![\w-])/.test(t)) { ok = false; return t; }
          return '.fsui' + scope + t.slice(5);
        });
        return `${lead}${sels.join(',')}{${decl}}`;
      });
      if (!ok) rewritten = null;
    }
    if (rewritten === null) continue; // untouched: copied with the next slice
    for (const [axis, px] of found) (axis === 'w' ? widths : heights).add(px);
    out += css.slice(pos, m.index) + (rest.length ? `@media ${rest.join(' and ')}{${rewritten}}` : rewritten);
    pos = i;
    re.lastIndex = i;
  }
  out += css.slice(pos);
  const named = (list: Set<number>, skip: readonly number[]) => [...list].filter((v) => !skip.includes(v)).sort((a, b) => a - b);
  return { css: out, widths: named(widths, [BREAKPOINTS.narrow, BREAKPOINTS.mid]), heights: named(heights, [BREAKPOINTS.short, BREAKPOINTS.hMid]) };
}

const PX = /@media[^{]*\{|var\(--ui(?:,[^()]*)?\)\s*\*\s*-?(?:\d+\.?\d*|\.\d+)px|(?<![\w#.-])-?(?:\d+\.?\d*|\.\d+)px(?:\s*\*\s*var\(--ui)?/g;

/**
 * Makes a stylesheet follow --ui: every px length becomes calc(Npx*var(--ui,1)).
 * Left untouched: 0px and hairlines (1px / -1px), @media conditions, and lengths that are already multiplied
 * by var(--ui). The fallback «,1» keeps rules valid outside .fsui (e.g. #attribution).
 */
export function scaleCss(css: string): string {
  return css.replace(PX, (m) => {
    if (m.startsWith('@media') || m.includes('--ui')) return m;
    const n = parseFloat(m);
    if (n === 0 || Math.abs(n) === 1) return m;
    return `calc(${m}*var(--ui,1))`;
  });
}
