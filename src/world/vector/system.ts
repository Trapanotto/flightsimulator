// Thin engine wrapper: owns a VectorTileService, registers it as engine.services 'vector' and streams tiles around the camera.
import type { Engine } from '../../engine/engine';
import type { FrameState, System } from '../../engine/types';
import { VectorTileService, type VectorServiceOptions } from './service';

export interface VectorSystemOptions extends VectorServiceOptions {
  /** Streaming radius at zoom 14 (m). Default 12 km. */
  radius?: number;
  /** Camera height above ground (m) above which the coarse zoom-12 mode is used. Default 9000. */
  highAltitude?: number;
  /** Streaming radius in coarse mode (m). Default 40 km. */
  coarseRadius?: number;
  coarseZoom?: number;
  fineZoom?: number;
}

export class VectorSystem implements System {
  readonly name = 'vector';
  readonly service: VectorTileService;
  radius: number;
  coarseRadius: number;
  highAltitude: number;
  private readonly fineZoom: number;
  private readonly coarseZoom: number;
  private coarse = false;

  constructor(opts: VectorSystemOptions = {}) {
    this.fineZoom = opts.fineZoom ?? opts.zoom ?? 14;
    this.coarseZoom = opts.coarseZoom ?? 12;
    this.service = new VectorTileService({ ...opts, zoom: this.fineZoom });
    this.radius = opts.radius ?? 12_000;
    this.coarseRadius = opts.coarseRadius ?? 40_000;
    this.highAltitude = opts.highAltitude ?? 9000;
  }

  init(engine: Engine) { engine.services.set('vector', this.service); }

  update(frame: FrameState) {
    const cam = frame.camera;
    const agl = cam.heightAboveGround;
    // small hysteresis so the mode does not flicker around the threshold
    if (!this.coarse && agl > this.highAltitude) this.coarse = true;
    else if (this.coarse && agl < this.highAltitude * 0.92) this.coarse = false;
    if (this.coarse) this.service.update(cam.position[0], cam.position[2], this.coarseRadius, this.coarseZoom);
    else this.service.update(cam.position[0], cam.position[2], this.radius, this.fineZoom);
  }

  dispose() { this.service.dispose(); }
}
