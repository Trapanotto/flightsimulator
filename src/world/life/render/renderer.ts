// GPU side of the life system: one instanced mesh renderer (G-buffer + shadows) for all object types, one HDR
// light-sprite renderer (dynamic per-frame sprites + static per-tile street-light buffers) and a cable line
// renderer. CPU modules fill InstanceBatch / SpriteBatch arrays during update; upload happens once per frame.
import { Mesh, Program, type GL } from '../../../core/gl';
import type { FrameState, ShadowCascade } from '../../../engine/types';
import { VERTEX_BYTES, type MeshData } from '../../../aircraft/lib/meshBuilder';
import { LINE_FS, LINE_VS, MESH_FS, MESH_SHADOW_FS, MESH_SHADOW_VS, MESH_VS, SPRITE_FS, SPRITE_VS } from './shaders';
import { MESH_COUNT, meshRadius } from './meshes';

export const INST_FLOATS = 16;
export const SPRITE_FLOATS = 16;

/** Growable per-mesh instance list (16 floats per instance, see shaders.ts). */
export class InstanceBatch {
  data = new Float32Array(INST_FLOATS * 64);
  count = 0;
  /** Max instances accepted per frame (safety). */
  constructor(public cap = 20000) {}
  clear() { this.count = 0; }
  /**
   * rel position, uniform scale, quaternion (array + offset), tint, anim phase, lights factor,
   * anim amplitude/flicker, anim rate.
   */
  push(rx: number, ry: number, rz: number, scale: number, q: ArrayLike<number>, qo: number, r: number, g: number, b: number, phase: number, lights: number, amp = 0, rate = 0): boolean {
    if (this.count >= this.cap) return false;
    if ((this.count + 1) * INST_FLOATS > this.data.length) {
      const n = new Float32Array(this.data.length * 2); n.set(this.data); this.data = n;
    }
    const d = this.data, o = this.count * INST_FLOATS;
    d[o] = rx; d[o + 1] = ry; d[o + 2] = rz; d[o + 3] = scale;
    d[o + 4] = q[qo]; d[o + 5] = q[qo + 1]; d[o + 6] = q[qo + 2]; d[o + 7] = q[qo + 3];
    d[o + 8] = r; d[o + 9] = g; d[o + 10] = b; d[o + 11] = phase;
    d[o + 12] = lights; d[o + 13] = amp; d[o + 14] = rate; d[o + 15] = 0;
    this.count++;
    return true;
  }
}

/** Growable sprite list (16 floats per sprite, see SPRITE_VS). */
export class SpriteBatch {
  data = new Float32Array(SPRITE_FLOATS * 256);
  count = 0;
  constructor(public cap = 60000) {}
  clear() { this.count = 0; }
  private grow() { const n = new Float32Array(this.data.length * 2); n.set(this.data); this.data = n; }
  /** Billboard light: rel pos, physical radius (m), radiance rgb, min px, lobe axis + exponent (0 omni), back fraction, flicker seed. */
  light(x: number, y: number, z: number, radius: number, r: number, g: number, b: number, minPx: number, dx = 0, dy = 0, dz = 0, lobe = 0, back = 1, flicker = 0, threshold = -1): boolean {
    if (this.count >= this.cap) return false;
    if ((this.count + 1) * SPRITE_FLOATS > this.data.length) this.grow();
    const d = this.data, o = this.count * SPRITE_FLOATS;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = radius;
    d[o + 4] = r; d[o + 5] = g; d[o + 6] = b; d[o + 7] = minPx;
    d[o + 8] = dx; d[o + 9] = dy; d[o + 10] = dz; d[o + 11] = lobe;
    d[o + 12] = 0; d[o + 13] = threshold; d[o + 14] = back; d[o + 15] = flicker;
    this.count++;
    return true;
  }
  /** Ground light pool: start point (rel), length (m), forward dir x/z, radiance, optional half-width fraction of the length (default 0.32) and slope (rise per metre along). */
  pool(x: number, y: number, z: number, length: number, fx: number, fz: number, r: number, g: number, b: number, widthFrac = 0, slope = 0): boolean {
    if (this.count >= this.cap) return false;
    if ((this.count + 1) * SPRITE_FLOATS > this.data.length) this.grow();
    const d = this.data, o = this.count * SPRITE_FLOATS;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = length;
    d[o + 4] = r; d[o + 5] = g; d[o + 6] = b; d[o + 7] = 0;
    d[o + 8] = fx; d[o + 9] = slope; d[o + 10] = fz; d[o + 11] = widthFrac;
    d[o + 12] = 1; d[o + 13] = -1; d[o + 14] = 0; d[o + 15] = 0;
    this.count++;
    return true;
  }
  /** Translucent lit disc (rotor blur): centre (rel), radius, normal, albedo, opacity. */
  disc(x: number, y: number, z: number, radius: number, nx: number, ny: number, nz: number, r: number, g: number, b: number, opacity: number): boolean {
    if (this.count >= this.cap) return false;
    if ((this.count + 1) * SPRITE_FLOATS > this.data.length) this.grow();
    const d = this.data, o = this.count * SPRITE_FLOATS;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = radius;
    d[o + 4] = r; d[o + 5] = g; d[o + 6] = b; d[o + 7] = opacity;
    d[o + 8] = nx; d[o + 9] = ny; d[o + 10] = nz; d[o + 11] = 0;
    d[o + 12] = 2; d[o + 13] = -1; d[o + 14] = 0; d[o + 15] = 0;
    this.count++;
    return true;
  }
}

interface MeshRange { indexOffset: number; indexCount: number; radius: number }

/** All life meshes in one VBO/IBO; one shared dynamic instance buffer. */
export class MeshRenderer {
  readonly batches: InstanceBatch[] = [];
  readonly radius: number[] = [];
  private ranges: MeshRange[] = [];
  private prog: Program | null = null;
  private shadowProg: Program | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private ibo: WebGLBuffer | null = null;
  private inst: WebGLBuffer | null = null;
  private instCap = 0;
  private staging = new Float32Array(INST_FLOATS * 256);
  private offsets = new Int32Array(MESH_COUNT);
  private uploadedFrame = -1;
  private gl: GL | null = null;

  constructor(private readonly meshes: MeshData[]) {
    for (let i = 0; i < meshes.length; i++) { this.batches.push(new InstanceBatch()); this.radius.push(meshRadius(meshes[i])); }
  }

  clear() { for (const b of this.batches) b.clear(); }

  private ensureGpu(gl: GL) {
    if (this.gl === gl) return;
    this.gl = gl;
    this.prog = new Program(gl, MESH_VS, MESH_FS, { label: 'life-mesh' });
    this.shadowProg = new Program(gl, MESH_SHADOW_VS, MESH_SHADOW_FS, { label: 'life-mesh-shadow' });
    let nv = 0, ni = 0;
    for (const m of this.meshes) { nv += m.vertexCount; ni += m.indices.length; }
    const verts = new Float32Array(nv * (VERTEX_BYTES / 4));
    const idx = new Uint32Array(ni);
    let vb = 0, io = 0;
    this.ranges = [];
    for (const m of this.meshes) {
      verts.set(m.vertices, vb * (VERTEX_BYTES / 4));
      for (let k = 0; k < m.indices.length; k++) idx[io + k] = m.indices[k] + vb;
      this.ranges.push({ indexOffset: io, indexCount: m.indices.length, radius: meshRadius(m) });
      vb += m.vertexCount; io += m.indices.length;
    }
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    this.vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    const S = VERTEX_BYTES;
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, S, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, S, 12);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 3, gl.FLOAT, false, S, 32);
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, S, 44);
    gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 1, gl.FLOAT, false, S, 60);
    this.ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    this.inst = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.inst);
    this.instCap = 4096;
    gl.bufferData(gl.ARRAY_BUFFER, this.instCap * INST_FLOATS * 4, gl.DYNAMIC_DRAW);
    for (let l = 6; l <= 9; l++) { gl.enableVertexAttribArray(l); gl.vertexAttribDivisor(l, 1); }
    gl.bindVertexArray(null);
  }

  /** Concatenate all batches into the instance buffer (once per frame). */
  private upload(frame: FrameState) {
    const gl = frame.gl;
    this.ensureGpu(gl);
    if (this.uploadedFrame === frame.frameIndex) return;
    this.uploadedFrame = frame.frameIndex;
    let total = 0;
    for (let i = 0; i < this.batches.length; i++) { this.offsets[i] = total; total += this.batches[i].count; }
    if (total === 0) return;
    if (this.staging.length < total * INST_FLOATS) this.staging = new Float32Array(Math.max(total * INST_FLOATS, this.staging.length * 2));
    for (let i = 0; i < this.batches.length; i++) {
      const b = this.batches[i];
      if (b.count) this.staging.set(b.data.subarray(0, b.count * INST_FLOATS), this.offsets[i] * INST_FLOATS);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.inst);
    if (total > this.instCap) {
      while (this.instCap < total) this.instCap *= 2;
      gl.bufferData(gl.ARRAY_BUFFER, this.instCap * INST_FLOATS * 4, gl.DYNAMIC_DRAW);
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.staging, 0, total * INST_FLOATS);
  }

  private drawAll(gl: GL, filter?: (mesh: number) => boolean) {
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.inst);
    const S = INST_FLOATS * 4;
    for (let i = 0; i < this.batches.length; i++) {
      const n = this.batches[i].count;
      if (!n || (filter && !filter(i))) continue;
      const base = this.offsets[i] * S;
      for (let k = 0; k < 4; k++) gl.vertexAttribPointer(6 + k, 4, gl.FLOAT, false, S, base + k * 16);
      const r = this.ranges[i];
      gl.drawElementsInstanced(gl.TRIANGLES, r.indexCount, gl.UNSIGNED_INT, r.indexOffset * 4, n);
    }
    gl.bindVertexArray(null);
  }

  renderGBuffer(frame: FrameState) {
    this.upload(frame);
    if (!this.prog) return;
    const gl = frame.gl;
    this.prog.use();
    gl.disable(gl.CULL_FACE); // thin two-sided parts (sails, wings) + mirrored builders
    this.drawAll(gl);
    gl.enable(gl.CULL_FACE);
  }

  renderShadow(frame: FrameState, cascade: ShadowCascade, filter?: (mesh: number) => boolean) {
    this.upload(frame);
    if (!this.shadowProg) return;
    const gl = frame.gl;
    this.shadowProg.use();
    this.shadowProg.setMat4('u_shadowVP', cascade.viewProj);
    this.drawAll(gl, filter);
  }

  dispose() {
    const gl = this.gl;
    if (!gl) return;
    this.prog?.dispose(); this.shadowProg?.dispose();
    if (this.vao) gl.deleteVertexArray(this.vao);
    for (const b of [this.vbo, this.ibo, this.inst]) if (b) gl.deleteBuffer(b);
    this.gl = null;
  }
}

/** A static sprite buffer (street lights of one tile at one LOD), positions relative to `origin` (world). */
export interface StaticSprites {
  vao: WebGLVertexArrayObject;
  buf: WebGLBuffer;
  count: number;
  originX: number;
  originY: number;
  originZ: number;
}

export class SpriteRenderer {
  readonly dynamic = new SpriteBatch();
  private prog: Program | null = null;
  private quad: WebGLBuffer | null = null;
  private dynVao: WebGLVertexArrayObject | null = null;
  private dynBuf: WebGLBuffer | null = null;
  private dynCap = 0;
  private gl: GL | null = null;
  private lineProg: Program | null = null;
  private lineMesh: Mesh | null = null;
  private lineCap = 0;
  /** Cable vertices (rel xyz triples, GL_LINES pairs) filled by modules each frame. */
  lineVerts = new Float32Array(3 * 2048);
  lineCount = 0;

  private ensureGpu(gl: GL) {
    if (this.gl === gl) return;
    this.gl = gl;
    this.prog = new Program(gl, SPRITE_VS, SPRITE_FS, { label: 'life-sprites' });
    this.lineProg = new Program(gl, LINE_VS, LINE_FS, { label: 'life-cables' });
    this.quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.dynCap = 4096;
    this.dynBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.dynBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.dynCap * SPRITE_FLOATS * 4, gl.DYNAMIC_DRAW);
    this.dynVao = this.makeVao(gl, this.dynBuf);
  }

  private makeVao(gl: GL, buf: WebGLBuffer): WebGLVertexArrayObject {
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    const S = SPRITE_FLOATS * 4;
    for (let k = 0; k < 4; k++) {
      gl.enableVertexAttribArray(4 + k);
      gl.vertexAttribPointer(4 + k, 4, gl.FLOAT, false, S, k * 16);
      gl.vertexAttribDivisor(4 + k, 1);
    }
    gl.bindVertexArray(null);
    return vao;
  }

  /** Create a static buffer (sprites relative to the world origin point). Returns null without a GL context yet. */
  createStatic(gl: GL, data: Float32Array, count: number, originX: number, originY: number, originZ: number): StaticSprites | null {
    if (count <= 0) return null;
    this.ensureGpu(gl);
    const buf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, count * SPRITE_FLOATS), gl.STATIC_DRAW);
    return { vao: this.makeVao(gl, buf), buf, count, originX, originY, originZ };
  }
  deleteStatic(s: StaticSprites | null) {
    if (!s || !this.gl) return;
    this.gl.deleteVertexArray(s.vao);
    this.gl.deleteBuffer(s.buf);
  }

  /** Line vertex append (rel coordinates). */
  line(ax: number, ay: number, az: number, bx: number, by: number, bz: number) {
    if ((this.lineCount + 2) * 3 > this.lineVerts.length) {
      if (this.lineVerts.length >= 3 * 65536) return;
      const n = new Float32Array(this.lineVerts.length * 2); n.set(this.lineVerts); this.lineVerts = n;
    }
    const v = this.lineVerts, o = this.lineCount * 3;
    v[o] = ax; v[o + 1] = ay; v[o + 2] = az; v[o + 3] = bx; v[o + 4] = by; v[o + 5] = bz;
    this.lineCount += 2;
  }

  /**
   * Draw dynamic sprites, the given static buffers (lights-on level `switchLevel`), and cables.
   * Called in the transparent pass (premultiplied blending, depth test, no depth write).
   */
  render(frame: FrameState, statics: readonly StaticSprites[], switchLevel: number, gain = 1) {
    const gl = frame.gl;
    this.ensureGpu(gl);
    const cam = frame.camera.position;
    // cables first (they are darker, alpha blended)
    if (this.lineCount > 0) {
      if (!this.lineMesh || this.lineCap < this.lineCount) {
        this.lineMesh?.dispose();
        this.lineCap = Math.max(this.lineCount, 1024) * 2;
        this.lineMesh = new Mesh(gl, [{ data: this.lineCap * 12, attribs: [{ loc: 0, size: 3 }] }], null, 0, gl.LINES);
      }
      this.lineMesh.updateBuffer(0, this.lineVerts.subarray(0, this.lineCount * 3));
      this.lineProg!.use().set4f('u_lineColor', 0.05, 0.05, 0.05, 0.85);
      this.lineMesh.draw(undefined, this.lineCount);
    }
    const p = this.prog!.use();
    p.set1f('u_gain', gain);
    p.set1f('u_floor', 0.04);
    gl.disable(gl.CULL_FACE);
    const d = this.dynamic;
    if (d.count > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.dynBuf);
      if (d.count > this.dynCap) {
        while (this.dynCap < d.count) this.dynCap *= 2;
        gl.bufferData(gl.ARRAY_BUFFER, this.dynCap * SPRITE_FLOATS * 4, gl.DYNAMIC_DRAW);
      }
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, d.data, 0, d.count * SPRITE_FLOATS);
      p.set3f('u_origin', 0, 0, 0);
      p.set1f('u_switch', 1);
      gl.bindVertexArray(this.dynVao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, d.count);
    }
    if (switchLevel > 0) {
      p.set1f('u_switch', switchLevel);
      p.set1f('u_floor', 0.015); // street lamps: nearly physical sub-pixel dimming, but road networks stay readable as chains of lights from the air
      for (const s of statics) {
        p.set3f('u_origin', s.originX - cam[0], s.originY - cam[1], s.originZ - cam[2]);
        gl.bindVertexArray(s.vao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, s.count);
      }
    }
    gl.bindVertexArray(null);
    gl.enable(gl.CULL_FACE);
  }

  dispose() {
    const gl = this.gl;
    if (!gl) return;
    this.prog?.dispose(); this.lineProg?.dispose(); this.lineMesh?.dispose();
    if (this.dynVao) gl.deleteVertexArray(this.dynVao);
    for (const b of [this.quad, this.dynBuf]) if (b) gl.deleteBuffer(b);
    this.gl = null;
  }
}
