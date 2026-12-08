// Thin WebGL2 helpers: shader programs with #include chunks, textures, framebuffers, meshes.

export type GL = WebGL2RenderingContext;

// ---------------------------------------------------------------- shader chunks
const chunks = new Map<string, string>();
/** Register a GLSL chunk usable via `#include <name>` in any shader. */
export function registerChunk(name: string, src: string) {
  chunks.set(name, src);
}
function resolveIncludes(src: string, seen = new Set<string>()): string {
  return src.replace(/^[ \t]*#include\s+<([\w./-]+)>[ \t]*$/gm, (_, name: string) => {
    if (seen.has(name)) return '';
    seen.add(name);
    const c = chunks.get(name);
    if (c === undefined) throw new Error(`Unknown shader chunk <${name}>`);
    return resolveIncludes(c, seen);
  });
}

const HEADER = '#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\nprecision highp sampler2DArray;\nprecision highp sampler3D;\nprecision highp sampler2DShadow;\nprecision highp sampler2DArrayShadow;\n';

/** Uniform block binding points shared by all programs. */
export const UBO_FRAME = 0;

export interface ProgramOptions {
  /** `#define NAME value` lines injected after the header. */
  defines?: Record<string, string | number | boolean>;
  /** Label used in error messages. */
  label?: string;
}

export class Program {
  readonly handle: WebGLProgram;
  private locs = new Map<string, WebGLUniformLocation | null>();
  constructor(readonly gl: GL, vsSrc: string, fsSrc: string, readonly opts: ProgramOptions = {}) {
    const label = opts.label ?? 'program';
    let defs = '';
    for (const [k, v] of Object.entries(opts.defines ?? {})) {
      if (v === false) continue;
      defs += `#define ${k} ${v === true ? 1 : v}\n`;
    }
    const compile = (type: number, src: string, kind: string) => {
      const sh = gl.createShader(type)!;
      const full = HEADER + defs + resolveIncludes(src);
      gl.shaderSource(sh, full);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(sh) ?? '';
        const lines = full.split('\n');
        const ctx = [...log.matchAll(/ERROR: \d+:(\d+)/g)]
          .slice(0, 6)
          .map((m) => {
            const n = +m[1];
            return lines.slice(Math.max(0, n - 2), n + 1).map((l, i) => `${n - 1 + i}: ${l}`).join('\n');
          })
          .join('\n---\n');
        gl.deleteShader(sh);
        throw new Error(`[${label}] ${kind} shader compile failed:\n${log}\n${ctx}`);
      }
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER, vsSrc, 'vertex');
    const fs = compile(gl.FRAGMENT_SHADER, fsSrc, 'fragment');
    const p = gl.createProgram()!;
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(p);
      gl.deleteProgram(p);
      throw new Error(`[${label}] link failed: ${log}`);
    }
    const bi = gl.getUniformBlockIndex(p, 'Frame');
    if (bi !== gl.INVALID_INDEX) gl.uniformBlockBinding(p, bi, UBO_FRAME);
    this.handle = p;
  }
  use() { this.gl.useProgram(this.handle); return this; }
  loc(name: string) {
    let l = this.locs.get(name);
    if (l === undefined) { l = this.gl.getUniformLocation(this.handle, name); this.locs.set(name, l); }
    return l;
  }
  // Setters assume the program is in use. Unknown uniforms are silently ignored.
  set1i(n: string, v: number) { this.gl.uniform1i(this.loc(n), v); return this; }
  set1f(n: string, v: number) { this.gl.uniform1f(this.loc(n), v); return this; }
  set2f(n: string, x: number, y: number) { this.gl.uniform2f(this.loc(n), x, y); return this; }
  set3f(n: string, x: number, y: number, z: number) { this.gl.uniform3f(this.loc(n), x, y, z); return this; }
  set4f(n: string, x: number, y: number, z: number, w: number) { this.gl.uniform4f(this.loc(n), x, y, z, w); return this; }
  set3fv(n: string, v: ArrayLike<number>) { this.gl.uniform3f(this.loc(n), v[0], v[1], v[2]); return this; }
  set4fv(n: string, v: ArrayLike<number>) { this.gl.uniform4f(this.loc(n), v[0], v[1], v[2], v[3]); return this; }
  setMat4(n: string, m: Float32Array) { this.gl.uniformMatrix4fv(this.loc(n), false, m); return this; }
  setMat4Array(n: string, m: Float32Array) { this.gl.uniformMatrix4fv(this.loc(n), false, m); return this; }
  setFloatArray(n: string, v: Float32Array, size: 1 | 2 | 3 | 4 = 1) {
    const l = this.loc(n), gl = this.gl;
    if (size === 1) gl.uniform1fv(l, v); else if (size === 2) gl.uniform2fv(l, v); else if (size === 3) gl.uniform3fv(l, v); else gl.uniform4fv(l, v);
    return this;
  }
  /** Bind texture to unit and set the sampler uniform. */
  setTex(n: string, unit: number, tex: WebGLTexture | null, target: number = this.gl.TEXTURE_2D) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target, tex);
    gl.uniform1i(this.loc(n), unit);
    return this;
  }
  dispose() { this.gl.deleteProgram(this.handle); }
}

// ---------------------------------------------------------------- textures
export interface TexOptions {
  width: number;
  height: number;
  /** e.g. gl.RGBA8, gl.RGBA16F, gl.DEPTH_COMPONENT32F. Default RGBA8. */
  internalFormat?: number;
  /** Source data for level 0 (typed array) or an image-like. */
  data?: ArrayBufferView | TexImageSource | null;
  /** Required when `data` is a typed array and format can't be inferred. */
  format?: number;
  type?: number;
  /** 'nearest' | 'linear' | 'mipmap' (trilinear, generates mips). Default linear. */
  filter?: 'nearest' | 'linear' | 'mipmap';
  /** Default clamp. */
  wrap?: 'clamp' | 'repeat' | 'mirror';
  /** Max anisotropy (requires mipmap filter). */
  anisotropy?: number;
  flipY?: boolean;
  /** Depth-compare mode for sampler2DShadow. */
  compare?: boolean;
}

const FORMAT_INFO: Record<number, [number, number]> = {};
function fmtInfo(gl: GL, internal: number): [number, number] {
  if (!FORMAT_INFO[gl.RGBA8]) {
    Object.assign(FORMAT_INFO, {
      [gl.RGBA8]: [gl.RGBA, gl.UNSIGNED_BYTE],
      [gl.SRGB8_ALPHA8]: [gl.RGBA, gl.UNSIGNED_BYTE],
      [gl.RGB8]: [gl.RGB, gl.UNSIGNED_BYTE],
      [gl.RG8]: [gl.RG, gl.UNSIGNED_BYTE],
      [gl.R8]: [gl.RED, gl.UNSIGNED_BYTE],
      [gl.RGBA16F]: [gl.RGBA, gl.HALF_FLOAT],
      [gl.RGBA32F]: [gl.RGBA, gl.FLOAT],
      [gl.RG16F]: [gl.RG, gl.HALF_FLOAT],
      [gl.RG32F]: [gl.RG, gl.FLOAT],
      [gl.R16F]: [gl.RED, gl.HALF_FLOAT],
      [gl.R32F]: [gl.RED, gl.FLOAT],
      [gl.R11F_G11F_B10F]: [gl.RGB, gl.HALF_FLOAT],
      [gl.RGB10_A2]: [gl.RGBA, gl.UNSIGNED_INT_2_10_10_10_REV],
      [gl.DEPTH_COMPONENT32F]: [gl.DEPTH_COMPONENT, gl.FLOAT],
      [gl.DEPTH_COMPONENT24]: [gl.DEPTH_COMPONENT, gl.UNSIGNED_INT],
      [gl.DEPTH_COMPONENT16]: [gl.DEPTH_COMPONENT, gl.UNSIGNED_SHORT],
    });
  }
  const i = FORMAT_INFO[internal];
  if (!i) throw new Error('fmtInfo: unsupported internal format 0x' + internal.toString(16));
  return i;
}

let anisoExt: EXT_texture_filter_anisotropic | null | undefined;
export function applySampler(gl: GL, target: number, o: Pick<TexOptions, 'filter' | 'wrap' | 'anisotropy' | 'compare'>) {
  const filter = o.filter ?? 'linear';
  gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, filter === 'nearest' ? gl.NEAREST : filter === 'mipmap' ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
  gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, filter === 'nearest' ? gl.NEAREST : gl.LINEAR);
  const w = o.wrap === 'repeat' ? gl.REPEAT : o.wrap === 'mirror' ? gl.MIRRORED_REPEAT : gl.CLAMP_TO_EDGE;
  gl.texParameteri(target, gl.TEXTURE_WRAP_S, w);
  gl.texParameteri(target, gl.TEXTURE_WRAP_T, w);
  if (target === gl.TEXTURE_3D) gl.texParameteri(target, gl.TEXTURE_WRAP_R, w);
  if (o.anisotropy && o.anisotropy > 1) {
    if (anisoExt === undefined) anisoExt = gl.getExtension('EXT_texture_filter_anisotropic');
    if (anisoExt) gl.texParameterf(target, anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(o.anisotropy, gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
  }
  if (o.compare) {
    gl.texParameteri(target, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(target, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
  }
}

export function createTexture2D(gl: GL, o: TexOptions): WebGLTexture {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  const internal = o.internalFormat ?? gl.RGBA8;
  const [f, t] = fmtInfo(gl, internal);
  const format = o.format ?? f, type = o.type ?? t;
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, !!o.flipY);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const d = o.data;
  if (d && !ArrayBuffer.isView(d)) {
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, format, type, d as TexImageSource);
  } else {
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, o.width, o.height, 0, format, type, (d as ArrayBufferView) ?? null);
  }
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  applySampler(gl, gl.TEXTURE_2D, o);
  if (o.filter === 'mipmap') gl.generateMipmap(gl.TEXTURE_2D);
  return tex;
}

export function createTexture3D(gl: GL, w: number, h: number, d: number, internalFormat: number, data: ArrayBufferView | null, o: Pick<TexOptions, 'filter' | 'wrap'> = {}): WebGLTexture {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_3D, tex);
  const [f, t] = fmtInfo(gl, internalFormat);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage3D(gl.TEXTURE_3D, 0, internalFormat, w, h, d, 0, f, t, data);
  applySampler(gl, gl.TEXTURE_3D, o);
  if (o.filter === 'mipmap') gl.generateMipmap(gl.TEXTURE_3D);
  return tex;
}

// ---------------------------------------------------------------- framebuffers
export interface FboAttachment { tex: WebGLTexture; level?: number; layer?: number }
/** Create a framebuffer from existing textures. Sets drawBuffers for all colors. */
export function createFramebuffer(gl: GL, colors: (WebGLTexture | FboAttachment)[], depth?: WebGLTexture | FboAttachment | null): WebGLFramebuffer {
  const fbo = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  const attach = (point: number, a: WebGLTexture | FboAttachment) => {
    const at = a instanceof WebGLTexture ? { tex: a } : a;
    if (at.layer !== undefined) gl.framebufferTextureLayer(gl.FRAMEBUFFER, point, at.tex, at.level ?? 0, at.layer);
    else gl.framebufferTexture2D(gl.FRAMEBUFFER, point, gl.TEXTURE_2D, at.tex, at.level ?? 0);
  };
  colors.forEach((c, i) => attach(gl.COLOR_ATTACHMENT0 + i, c));
  if (depth) attach(gl.DEPTH_ATTACHMENT, depth);
  gl.drawBuffers(colors.length ? colors.map((_, i) => gl.COLOR_ATTACHMENT0 + i) : [gl.NONE]);
  if (!colors.length) gl.readBuffer(gl.NONE);
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Framebuffer incomplete: 0x' + status.toString(16));
  return fbo;
}

/** Convenience: a single-color render target that can be resized. */
export class RenderTarget {
  tex!: WebGLTexture;
  fbo!: WebGLFramebuffer;
  width = 0;
  height = 0;
  constructor(readonly gl: GL, readonly internalFormat: number, readonly filter: TexOptions['filter'] = 'linear') {}
  resize(w: number, h: number) {
    w = Math.max(1, w | 0); h = Math.max(1, h | 0);
    if (w === this.width && h === this.height) return false;
    this.dispose();
    this.width = w; this.height = h;
    this.tex = createTexture2D(this.gl, { width: w, height: h, internalFormat: this.internalFormat, filter: this.filter === 'mipmap' ? 'linear' : this.filter });
    this.fbo = createFramebuffer(this.gl, [this.tex]);
    return true;
  }
  bind() { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo); gl.viewport(0, 0, this.width, this.height); }
  dispose() { if (this.tex) { this.gl.deleteTexture(this.tex); this.gl.deleteFramebuffer(this.fbo); } }
}

// ---------------------------------------------------------------- meshes
export interface AttribDesc {
  /** Attribute location (layout(location=N)). Convention: 0 pos, 1 normal, 2 uv, 3 color, 4+ custom. */
  loc: number;
  size: 1 | 2 | 3 | 4;
  /** Default gl.FLOAT. */
  type?: number;
  normalized?: boolean;
  /** Byte offset inside the vertex (interleaved) – default 0. */
  offset?: number;
  /** Instancing divisor. */
  divisor?: number;
  /** Use vertexAttribIPointer (integer attribute). */
  integer?: boolean;
}
export interface BufferDesc {
  data: ArrayBufferView | number;
  /** Bytes per vertex; 0 = tightly packed single attribute. */
  stride?: number;
  attribs: AttribDesc[];
  usage?: number;
}

export class Mesh {
  readonly vao: WebGLVertexArrayObject;
  readonly buffers: WebGLBuffer[] = [];
  indexBuffer: WebGLBuffer | null = null;
  indexType = 0;
  count = 0;
  mode: number;
  constructor(readonly gl: GL, buffers: BufferDesc[], indices?: Uint16Array | Uint32Array | null, count?: number, mode?: number) {
    this.mode = mode ?? gl.TRIANGLES;
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    for (const b of buffers) {
      const buf = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      if (typeof b.data === 'number') gl.bufferData(gl.ARRAY_BUFFER, b.data, b.usage ?? gl.DYNAMIC_DRAW);
      else gl.bufferData(gl.ARRAY_BUFFER, b.data, b.usage ?? gl.STATIC_DRAW);
      for (const a of b.attribs) {
        gl.enableVertexAttribArray(a.loc);
        if (a.integer) gl.vertexAttribIPointer(a.loc, a.size, a.type ?? gl.INT, b.stride ?? 0, a.offset ?? 0);
        else gl.vertexAttribPointer(a.loc, a.size, a.type ?? gl.FLOAT, a.normalized ?? false, b.stride ?? 0, a.offset ?? 0);
        if (a.divisor) gl.vertexAttribDivisor(a.loc, a.divisor);
      }
      this.buffers.push(buf);
    }
    if (indices) {
      this.indexBuffer = gl.createBuffer()!;
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
      this.indexType = indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
      this.count = count ?? indices.length;
    } else {
      this.count = count ?? 0;
    }
    gl.bindVertexArray(null);
  }
  /** Replace contents of vertex buffer `i` (same or smaller size → bufferSubData). */
  updateBuffer(i: number, data: ArrayBufferView, realloc = false) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[i]);
    if (realloc) gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    else gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
  }
  draw(instances?: number, count = this.count, offset = 0) {
    const gl = this.gl;
    gl.bindVertexArray(this.vao);
    if (this.indexBuffer) {
      const bo = offset * (this.indexType === gl.UNSIGNED_INT ? 4 : 2);
      if (instances !== undefined) gl.drawElementsInstanced(this.mode, count, this.indexType, bo, instances);
      else gl.drawElements(this.mode, count, this.indexType, bo);
    } else if (instances !== undefined) gl.drawArraysInstanced(this.mode, offset, count, instances);
    else gl.drawArrays(this.mode, offset, count);
  }
  dispose() {
    const gl = this.gl;
    gl.deleteVertexArray(this.vao);
    this.buffers.forEach((b) => gl.deleteBuffer(b));
    if (this.indexBuffer) gl.deleteBuffer(this.indexBuffer);
  }
}

// ---------------------------------------------------------------- fullscreen pass
/** Vertex shader for fullscreen passes; provides `v_uv` (0..1). Draw with drawFullscreen(). */
export const FULLSCREEN_VS = `
out vec2 v_uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;
let fsVao: WebGLVertexArrayObject | null = null;
let fsVaoGl: GL | null = null;
export function drawFullscreen(gl: GL) {
  if (fsVaoGl !== gl) { fsVao = gl.createVertexArray(); fsVaoGl = gl; }
  gl.bindVertexArray(fsVao);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}
