// Submit the scene's programs before waiting for any one linker. Uniform
// reflection and status queries are synchronisation points on many drivers.
const batches = new WeakMap()
export function startPrograms(gl) {
  const parallel = gl.getExtension('KHR_parallel_shader_compile')
  compilers.set(gl, parallel)
  batches.set(gl, { parallel, jobs: new Map(), work: [] })
}
// Textures drawn by script. During the start they fill the time in which the
// driver compiles, one piece per frame, instead of delaying it.
export function whileCompiling(gl, job) {
  const batch = batches.get(gl)
  if (batch) batch.work.push(job)
  else job()
}
export async function finishPrograms(gl, update) {
  const { parallel, jobs, work } = batches.get(gl)
  batches.delete(gl)
  // The compiler needs far longer for one large program than for ten small
  // ones, so progress counts squared source length instead of programs.
  let total = 0,
    done = 0
  for (const { cost } of jobs.values()) total += cost
  while (jobs.size) {
    if (gl.isContextLost()) throw Error('WebGL2')
    const start = performance.now()
    for (const [p, { finish, cost }] of jobs) {
      if (parallel && !gl.getProgramParameter(p, parallel.COMPLETION_STATUS_KHR)) continue
      finish()
      done += cost
      if (performance.now() - start > 7) break
    }
    work.shift()?.()
    if (jobs.size) await update(done, total)
  }
  for (const job of work) {
    job()
    await update(done, total)
  }
}
const compilers = new WeakMap()
const activePrograms = new WeakMap()
// `later`: scenery that the first picture can do without. The start does not
// wait for it; the owner asks ready() before drawing.
export function program(gl, vert, frag, later = false) {
  const p = gl.createProgram(),
    batch = batches.get(gl),
    shaders = []
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vert],
    [gl.FRAGMENT_SHADER, frag],
  ]) {
    const s = gl.createShader(type)
    gl.shaderSource(s, '#version 300 es\nprecision highp float;\n' + src)
    gl.compileShader(s)
    shaders.push(s)
    gl.attachShader(p, s)
    gl.deleteShader(s)
  }
  gl.linkProgram(p)
  /** @type {Record<string, any> | undefined} */
  let loc
  /** @type {Array<any>} */
  let entries = []
  function finish() {
    batch?.jobs.delete(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      const info = shaders.map((s) => gl.getShaderInfoLog(s)).filter(Boolean)
      throw Error([...info, gl.getProgramInfoLog(p)].join('\n'))
    }
    loc = {}
    entries = []
    const count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS)
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(p, i)
      if (!info) continue
      const { name, type } = info
      const slot = [gl.getUniformLocation(p, name), type, undefined, name]
      loc[name] = slot
      entries.push(slot)
    }
  }
  if (!batch) finish()
  else if (!later || !batch.parallel)
    batch.jobs.set(p, { finish, cost: (vert.length + frag.length) ** 2 })
  function applySlot(slot, v) {
    if (unchanged(slot, v)) return
    const [l, t] = slot
    if (t === gl.FLOAT) gl.uniform1f(l, v)
    else if (t === gl.FLOAT_VEC2) gl.uniform2fv(l, v)
    else if (t === gl.FLOAT_VEC3) gl.uniform3fv(l, v)
    else if (t === gl.FLOAT_VEC4) gl.uniform4fv(l, v)
    else if (t === gl.FLOAT_MAT3) gl.uniformMatrix3fv(l, false, v)
    else gl.uniform1i(l, v)
  }
  function set(k, v) {
    if (!loc) finish()
    const slot = loc?.[k]
    if (slot) applySlot(slot, v)
  }
  return {
    set,
    ready() {
      const parallel = compilers.get(gl)
      if (!loc && parallel && !gl.getProgramParameter(p, parallel.COMPLETION_STATUS_KHR)) return false
      if (!loc) finish()
      return true
    },
    use(values) {
      if (!loc) finish()
      if (activePrograms.get(gl) !== p) {
        gl.useProgram(p)
        activePrograms.set(gl, p)
      }
      if (!values) return
      for (let i = 0; i < entries.length; i++) {
        const slot = entries[i]
        const v = values[slot[3]]
        if (v !== undefined) applySlot(slot, v)
      }
    },
  }
}
// A program keeps its uniforms, and most of them stay the same between frames.
// Remember the last value: comparing it costs far less than a call to the driver.
export function unchanged(slot, v) {
  const old = slot[2]
  if (typeof v !== 'object' || v === null) {
    if (old === v) return true
    slot[2] = v
    return false
  }
  const n = v.length
  if (!Array.isArray(old) || old.length !== n) {
    slot[2] = Array.from(v)
    return false
  }
  let same = true
  for (let i = 0; i < n; i++)
    if (old[i] !== v[i]) {
      old[i] = v[i]
      same = false
    }
  return same
}
export function mesh(gl, vertices, indices, layout) {
  const vao = gl.createVertexArray()
  gl.bindVertexArray(vao)
  const vb = gl.createBuffer(),
    ib = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, vb)
  gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib)
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW)
  const bytes = vertices.BYTES_PER_ELEMENT,
    kind = vertices instanceof Int16Array ? gl.SHORT : gl.FLOAT
  const stride = layout.reduce((a, b) => a + b) * bytes
  let off = 0
  layout.forEach((size, i) => {
    gl.enableVertexAttribArray(i)
    gl.vertexAttribPointer(i, size, kind, false, stride, off)
    off += size * bytes
  })
  gl.bindVertexArray(null)
  const type = indices.BYTES_PER_ELEMENT === 4 ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT
  const count = indices.length
  return {
    draw(first = 0, length = count) {
      gl.bindVertexArray(vao)
      gl.drawElements(gl.TRIANGLES, length, type, first * indices.BYTES_PER_ELEMENT)
    },
    dispose() {
      gl.deleteVertexArray(vao)
      gl.deleteBuffer(vb)
      gl.deleteBuffer(ib)
    },
  }
}
const anisotropyCache = new WeakMap()
const anisotropyCaps = new WeakMap()
export function setAnisotropyCap(gl, cap) {
  anisotropyCaps.set(gl, Math.max(1, cap))
  anisotropyCache.delete(gl)
}
export function anisotropyInfo(gl) {
  if (anisotropyCache.has(gl)) return anisotropyCache.get(gl)
  const ext = gl.getExtension('EXT_texture_filter_anisotropic')
  const cap = anisotropyCaps.get(gl) ?? 16
  const info = ext
    ? { ext, level: Math.min(cap, gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 4) }
    : null
  anisotropyCache.set(gl, info)
  return info
}
export function texture(gl, img) {
  const tex = gl.createTexture()
  gl.activeTexture(gl.TEXTURE0)
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
  gl.generateMipmap(gl.TEXTURE_2D)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
    gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE)
  const aniso = anisotropyInfo(gl)
  if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.ext.TEXTURE_MAX_ANISOTROPY_EXT, aniso.level)
  return tex
}
