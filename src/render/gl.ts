export type GL = WebGL2RenderingContext

/** Texture units reserved for shared samplers; modules use units 0..9 freely. */
export const UNIT = { sky: 12, relief: 13, weather: 14, transmittance: 15 } as const
const SHARED_SAMPLERS: Record<string, number> = {
  uSky: UNIT.sky,
  uRelief: UNIT.relief,
  uWeather: UNIT.weather,
  uTransmittance: UNIT.transmittance,
}
/** The default of every uniform block, so programs need no assignment (each query costs a round trip). */
export const FRAME_BINDING = 0

export interface Program {
  readonly handle: WebGLProgram
  /** True once linked, false for good after an error. Never blocks with KHR_parallel_shader_compile. */
  ready(): boolean
  /** Binds the program. Finalises linking (may block if not ready yet). */
  use(): void
  /** Cached uniform location. Array uniforms by plain name. */
  u(name: string): WebGLUniformLocation | null
  dispose(): void
}

const HEADER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DArray;
precision highp sampler3D;
`
let globalDefines = ''
/** Defines for every program, e.g. HDR. Set once before modules are created. */
export function setGlobalDefines(defines: Record<string, string | number | boolean>) {
  globalDefines = definesToText(defines)
}
const definesToText = (d: Record<string, string | number | boolean>) =>
  Object.entries(d)
    .filter(([, v]) => v !== false)
    .map(([k, v]) => `#define ${k} ${v === true ? 1 : v}\n`)
    .join('')

const pending = new Set<Program>()
/** Programs the driver rejected. Their modules stay invisible, because ready() is false. */
export let rejected = 0
/**
 * True once every program created so far is linked. The first frames wait for this: the first draw
 * with a program builds its pipeline, and every later link query would wait behind that.
 */
export function allLinked(): boolean {
  for (const p of pending) if (!p.ready() && pending.has(p)) return false
  for (const p of pending) p.use()
  return true
}

/** Starts compiling immediately and in parallel; an error is logged and leaves ready() false. */
export function createProgram(
  gl: GL,
  vertex: string,
  fragment: string,
  defines: Record<string, string | number | boolean> = {},
): Program {
  const parallel = gl.getExtension('KHR_parallel_shader_compile')
  const text = HEADER + globalDefines + definesToText(defines)
  const handle = gl.createProgram()!
  const stages = [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ].map(([type, source]) => {
    const shader = gl.createShader(type as number)!
    gl.shaderSource(shader, text + source)
    gl.compileShader(shader)
    gl.attachShader(handle, shader)
    return shader
  })
  gl.linkProgram(handle)
  const locations = new Map<string, WebGLUniformLocation | null>()
  let state: 'linking' | 'linked' | 'used' | 'rejected' = 'linking'
  const check = () => {
    if (state !== 'linking') return
    state = 'linked'
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS) && !gl.isContextLost()) {
      state = 'rejected'
      rejected++
      pending.delete(program)
      const log = stages.map((s) => gl.getShaderInfoLog(s)).join('\n') + gl.getProgramInfoLog(handle)
      console.error('Shader: ' + log)
    }
    for (const s of stages) gl.deleteShader(s)
  }
  const finalise = () => {
    check()
    if (state === 'rejected') throw new Error('Shader')
    state = 'used'
    pending.delete(program)
    gl.useProgram(handle)
    for (const [name, unit] of Object.entries(SHARED_SAMPLERS)) {
      const loc = gl.getUniformLocation(handle, name)
      if (loc) gl.uniform1i(loc, unit)
    }
  }
  const program: Program = {
    handle,
    ready() {
      if (state === 'linking')
        if (!parallel || gl.getProgramParameter(handle, parallel.COMPLETION_STATUS_KHR)) check()
      return state === 'linked' || state === 'used'
    },
    use() {
      if (state === 'used') gl.useProgram(handle)
      else finalise()
    },
    u(name) {
      if (!locations.has(name)) locations.set(name, gl.getUniformLocation(handle, name))
      return locations.get(name)!
    },
    dispose() {
      pending.delete(program)
      gl.deleteProgram(handle)
    },
  }
  pending.add(program)
  return program
}

interface TextureOptions {
  internal: number
  format: number
  type: number
  filter?: number
  wrap?: number
  data?: ArrayBufferView | null
}
export function createTexture2D(gl: GL, width: number, height: number, o: TextureOptions) {
  const texture = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texImage2D(gl.TEXTURE_2D, 0, o.internal, width, height, 0, o.format, o.type, o.data ?? null)
  const filter = o.filter ?? gl.LINEAR
  const wrap = o.wrap ?? gl.CLAMP_TO_EDGE
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap)
  return texture
}

/** Vertex shader for a full-screen triangle; draw with drawArrays(TRIANGLES, 0, 3) and an empty VAO. */
export const fullscreenVS = `
out vec2 vUv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 1.0, 1.0);
}`
