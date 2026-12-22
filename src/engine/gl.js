// Submit the scene's programs before waiting for any one linker. Uniform
// reflection and status queries are synchronisation points on many drivers.
const batches = new WeakMap()
export function startPrograms(gl) {
  batches.set(gl, { parallel: gl.getExtension('KHR_parallel_shader_compile'), jobs: new Map() })
}
export async function finishPrograms(gl, update) {
  const { parallel, jobs } = batches.get(gl)
  batches.delete(gl)
  const count = jobs.size
  while (jobs.size) {
    if (gl.isContextLost()) throw Error('WebGL2')
    const start = performance.now()
    for (const [p, finish] of jobs) {
      if (parallel && !gl.getProgramParameter(p, parallel.COMPLETION_STATUS_KHR)) continue
      finish()
      if (performance.now() - start > 7) break
    }
    if (jobs.size) await update(count - jobs.size, count)
  }
}
export function program(gl, vert, frag) {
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
  let loc
  function finish() {
    batch?.jobs.delete(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      const info = shaders.map((s) => gl.getShaderInfoLog(s)).filter(Boolean)
      throw Error([...info, gl.getProgramInfoLog(p)].join('\n'))
    }
    loc = {}
    const count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS)
    for (let i = 0; i < count; i++) {
      const { name, type } = gl.getActiveUniform(p, i)
      loc[name] = [gl.getUniformLocation(p, name), type]
    }
  }
  if (batch) batch.jobs.set(p, finish)
  else finish()
  function set(k, v) {
    if (!loc) finish()
    if (!loc[k]) return
    const [l, t] = loc[k]
    if (t === gl.FLOAT) gl.uniform1f(l, v)
    else if (t === gl.FLOAT_VEC2) gl.uniform2fv(l, v)
    else if (t === gl.FLOAT_VEC3) gl.uniform3fv(l, v)
    else if (t === gl.FLOAT_VEC4) gl.uniform4fv(l, v)
    else if (t === gl.FLOAT_MAT3) gl.uniformMatrix3fv(l, false, v)
    else gl.uniform1i(l, v)
  }
  return {
    set,
    use(values) {
      if (!loc) finish()
      gl.useProgram(p)
      for (const k in values) set(k, values[k])
    },
  }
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
function maxAnisotropy(gl) {
  if (anisotropyCache.has(gl)) return anisotropyCache.get(gl)
  const ext = gl.getExtension('EXT_texture_filter_anisotropic')
  const info = ext
    ? { ext, level: Math.min(16, gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 4) }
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
  const aniso = maxAnisotropy(gl)
  if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.ext.TEXTURE_MAX_ANISOTROPY_EXT, aniso.level)
  return tex
}
