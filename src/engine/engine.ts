import type { GL } from '../core/gl';
import './shaderlib';
import { Camera } from './camera';
import { createEnvironment, updateCelestial } from './environment';
import { Renderer } from './renderer';
import type { Environment, FrameState, System, TerrainQuery } from './types';

/**
 * Owns the GL context, the frame loop, the system list and shared services.
 * Systems reach each other only through the typed service slots below.
 */
export class Engine {
  readonly gl: GL;
  readonly renderer: Renderer;
  readonly camera = new Camera();
  readonly env: Environment = createEnvironment();
  readonly systems: System[] = [];
  /** Shared services – set by the owning system in its init(). */
  terrain: TerrainQuery | null = null;
  /** Free-form registry for cross-system services (typed accessors live with the owning module). */
  readonly services = new Map<string, unknown>();
  /** DOM container for UI overlays (pointer-events: none by default). */
  readonly uiRoot: HTMLElement;

  paused = false;
  time = 0;
  frameIndex = 0;
  /** Smoothed frames per second. */
  fps = 60;
  private last = 0;
  private running = false;
  private frame!: FrameState;
  /** Called with errors thrown inside the frame loop (default: console.error once per message). */
  onError: (e: unknown) => void = (() => {
    const seen = new Set<string>();
    return (e: unknown) => { const m = String((e as Error)?.stack ?? e); if (!seen.has(m)) { seen.add(m); console.error(e); } };
  })();

  constructor(readonly canvas: HTMLCanvasElement, uiRoot: HTMLElement) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    this.uiRoot = uiRoot;
    this.renderer = new Renderer(gl);
  }

  /** Register a system; order = update/render order. */
  add<T extends System>(system: T): T { this.systems.push(system); return system; }
  get<T extends System>(name: string): T | undefined { return this.systems.find((s) => s.name === name) as T | undefined; }

  async init() {
    this.resize();
    await this.renderer.initStages(this);
    for (const s of this.systems) await s.init?.(this);
    this.frame = { gl: this.gl, engine: this, time: 0, dt: 0, frameIndex: 0, width: this.renderer.renderWidth, height: this.renderer.renderHeight, camera: this.camera, env: this.env };
  }

  private resize() {
    const c = this.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(c.clientWidth * dpr)), h = Math.max(1, Math.round(c.clientHeight * dpr));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    if (this.renderer.resize(w, h)) {
      for (const s of this.systems) s.resize?.(this.renderer.renderWidth, this.renderer.renderHeight);
    }
    this.camera.aspect = w / h;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    const tick = (now: number) => {
      if (!this.running) return;
      requestAnimationFrame(tick);
      try { this.step(now); } catch (e) { this.onError(e); }
    };
    requestAnimationFrame(tick);
  }
  stop() { this.running = false; }

  /**
   * Renders one frame and returns it as PNG. The draw and canvas.toBlob run in the same task, so the
   * drawing buffer is still valid even with preserveDrawingBuffer:false. Only the 3D canvas is captured
   * (HUD and UI overlays are separate DOM/2D layers and are not part of the image).
   */
  captureFrame(): Promise<Blob> {
    return new Promise<Blob>((resolve, reject) => {
      try {
        this.step(performance.now());
      } catch (e) {
        reject(e);
        return;
      }
      this.canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG-Export fehlgeschlagen'))), 'image/png');
    });
  }

  /** Advance and render one frame (public for tests/tools). */
  step(now: number = performance.now()) {
    const rawDt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    if (rawDt > 0) this.fps += (1 / rawDt - this.fps) * 0.05;
    const dt = this.paused ? 0 : rawDt;
    this.time += dt;
    this.resize();
    const f = this.frame;
    f.time = this.time; f.dt = dt; f.frameIndex = this.frameIndex;
    f.width = this.renderer.renderWidth; f.height = this.renderer.renderHeight;

    const env = this.env;
    env.timeOfDay = (env.timeOfDay + (dt * env.timeScale) / 3600 + 24) % 24;
    updateCelestial(env);

    for (const s of this.systems) s.update?.(f);

    const cam = this.camera;
    const ground = this.terrain?.heightAt(cam.position[0], cam.position[2]);
    if (ground != null) cam.heightAboveGround = cam.position[1] - ground;
    cam.updateMatrices();
    this.renderer.render(f, this.systems, this.canvas.width, this.canvas.height);
    cam.endFrame();
    this.frameIndex++;
  }
}
