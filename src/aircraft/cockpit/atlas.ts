// Texture atlas layout (pure, no DOM): shelf packing of named rectangles with fixed atlas size (so UVs are
// valid immediately at allocation), and deferred painters executed once a canvas exists.
import type { Ctx2D } from './ctx';

export interface AtlasRect {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** UV rectangle (v = 0 at the canvas top row; textures are uploaded without flipY). */
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export type Painter = (ctx: Ctx2D, w: number, h: number) => void;

export class Atlas {
  readonly rects = new Map<string, AtlasRect>();
  readonly painters: { rect: AtlasRect; paint: Painter }[] = [];
  private shelfY = 0;
  private shelfH = 0;
  private cursorX = 0;

  constructor(readonly name: string, readonly width: number, readonly height: number, readonly pad = 8) {}

  /** Pixels used so far (bottom of the current shelf). */
  get used() { return this.shelfY + this.shelfH; }

  /** Reserve a w×h pixel rectangle; `paint` runs later with the origin at the rect's top-left corner. */
  alloc(name: string, w: number, h: number, paint?: Painter): AtlasRect {
    if (this.rects.has(name)) throw new Error(`atlas ${this.name}: duplicate rect ${name}`);
    w = Math.max(1, Math.ceil(w)); h = Math.max(1, Math.ceil(h));
    if (w + 2 * this.pad > this.width) throw new Error(`atlas ${this.name}: rect ${name} too wide (${w})`);
    if (this.cursorX + w + 2 * this.pad > this.width) {
      this.shelfY += this.shelfH;
      this.shelfH = 0;
      this.cursorX = 0;
    }
    if (this.shelfY + h + 2 * this.pad > this.height) throw new Error(`atlas ${this.name}: overflow allocating ${name} (${w}x${h})`);
    const x = this.cursorX + this.pad, y = this.shelfY + this.pad;
    const r: AtlasRect = { name, x, y, w, h, u0: x / this.width, v0: y / this.height, u1: (x + w) / this.width, v1: (y + h) / this.height };
    this.cursorX += w + 2 * this.pad;
    this.shelfH = Math.max(this.shelfH, h + 2 * this.pad);
    this.rects.set(name, r);
    if (paint) this.painters.push({ rect: r, paint });
    return r;
  }

  get(name: string): AtlasRect {
    const r = this.rects.get(name);
    if (!r) throw new Error(`atlas ${this.name}: unknown rect ${name}`);
    return r;
  }

  /** Run all painters into a context of the full atlas size (clipped to rect + padding, origin at the rect corner). */
  paintAll(ctx: Ctx2D) {
    for (const { rect, paint } of this.painters) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(rect.x - this.pad, rect.y - this.pad, rect.w + 2 * this.pad, rect.h + 2 * this.pad);
      ctx.clip();
      ctx.translate(rect.x, rect.y);
      paint(ctx, rect.w, rect.h);
      ctx.restore();
    }
  }
}
