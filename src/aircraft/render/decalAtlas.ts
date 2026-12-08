// Draws a livery's decal sources into a canvas (2D API) laid out by layoutAtlas(). No image assets.
import { layoutAtlas, type AtlasLayout, type DecalSource } from '../lib/livery';

export interface DecalAtlasCanvas { canvas: HTMLCanvasElement | OffscreenCanvas; layout: AtlasLayout }

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function makeCanvas(w: number, h: number): HTMLCanvasElement | OffscreenCanvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Swiss military insignia: red square (slightly rounded), white cross with arms 1/6 wide and 7/32 long. */
function drawSwiss(ctx: Ctx, w: number, h: number, red: string) {
  const s = Math.min(w, h);
  const ox = (w - s) / 2, oy = (h - s) / 2;
  ctx.fillStyle = red;
  roundRect(ctx, ox, oy, s, s, s * 0.06);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  const arm = s * 0.2, len = s * 0.62;
  const cx = ox + s / 2, cy = oy + s / 2;
  ctx.fillRect(cx - arm / 2, cy - len / 2, arm, len);
  ctx.fillRect(cx - len / 2, cy - arm / 2, len, arm);
}

function drawSource(ctx: Ctx, s: DecalSource) {
  const w = s.width, h = s.height;
  switch (s.kind) {
    case 'swissRoundel':
      drawSwiss(ctx, w, h, s.red ?? '#e30613');
      break;
    case 'roundel': {
      const n = s.rings.length;
      s.rings.forEach((c, i) => {
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.ellipse(w / 2, h / 2, (w / 2) * (1 - i / n), (h / 2) * (1 - i / n), 0, 0, Math.PI * 2);
        ctx.fill();
      });
      break;
    }
    case 'text': {
      if (s.background) { ctx.fillStyle = s.background; ctx.fillRect(0, 0, w, h); }
      const font = s.font ?? 'bold {size}px "Arial Narrow", Arial, Helvetica, sans-serif';
      const px = /(\d+(?:\.\d+)?)px/.exec(font);
      let size = Math.min(Math.floor(h * 0.86), px ? Math.floor(+px[1]) : 1e9);
      const set = () => { ctx.font = font.includes('{size}') ? font.replace('{size}', String(size)) : font.replace(/\d+(?:\.\d+)?px/, `${size}px`); };
      set();
      // shrink to fit the width
      for (let i = 0; i < 40 && ctx.measureText(s.text).width > w * 0.96; i++) { size = Math.floor(size * 0.94); set(); }
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (s.outline) { ctx.strokeStyle = s.outline; ctx.lineWidth = Math.max(1, size * 0.08); ctx.strokeText(s.text, w / 2, h / 2 + size * 0.04); }
      ctx.fillStyle = s.color;
      ctx.fillText(s.text, w / 2, h / 2 + size * 0.04);
      break;
    }
    case 'custom':
      s.draw(ctx as CanvasRenderingContext2D, w, h);
      break;
  }
}

/** Render all sources. Transparent background; colours are sRGB (upload as SRGB8_ALPHA8). */
export function renderDecalAtlas(sources: DecalSource[], width = 1024): DecalAtlasCanvas {
  const layout = layoutAtlas(sources, width);
  const canvas = makeCanvas(layout.width, layout.height);
  const ctx = canvas.getContext('2d') as Ctx | null;
  if (!ctx) return { canvas, layout };
  ctx.clearRect(0, 0, layout.width, layout.height);
  for (const s of sources) {
    const [x, y, w, h] = layout.px[s.key];
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.translate(x, y);
    drawSource(ctx, s);
    ctx.restore();
  }
  return { canvas, layout };
}
