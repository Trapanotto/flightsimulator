import { program } from './gl.js'
import { viewGLSL } from './sky-core.js'

const MAJOR = 28
const MINOR = 10
const TUBE = 0.068

function buildTorus() {
  const verts = new Float32Array((MAJOR + 1) * (MINOR + 1) * 7)
  const indices = new Uint16Array(MAJOR * MINOR * 6)
  let vp = 0
  for (let i = 0; i <= MAJOR; i++) {
    const u = (i / MAJOR) * Math.PI * 2
    const cu = Math.cos(u)
    const su = Math.sin(u)
    for (let j = 0; j <= MINOR; j++) {
      const v = (j / MINOR) * Math.PI * 2
      const cv = Math.cos(v)
      const sv = Math.sin(v)
      // Vertical ring lying in the local XY plane facing +/-Z.
      const x = (1 + TUBE * cv) * cu
      const y = (1 + TUBE * cv) * su
      const z = TUBE * sv
      const nx = cv * cu
      const ny = cv * su
      const nz = sv
      verts[vp++] = x
      verts[vp++] = y
      verts[vp++] = z
      verts[vp++] = nx
      verts[vp++] = ny
      verts[vp++] = nz
      verts[vp++] = u
    }
  }
  let ip = 0
  const row = MINOR + 1
  for (let i = 0; i < MAJOR; i++) {
    for (let j = 0; j < MINOR; j++) {
      const a = i * row + j
      const b = a + row
      indices[ip++] = a
      indices[ip++] = b
      indices[ip++] = a + 1
      indices[ip++] = b
      indices[ip++] = b + 1
      indices[ip++] = a + 1
    }
  }
  return { verts, indices }
}

const vert =
  viewGLSL +
  `
layout(location=0) in vec3 pos;
layout(location=1) in vec3 norm;
layout(location=2) in float angle;
uniform vec3 gatePos;
uniform float gateRadius;
uniform float gateHeading;
out vec3 vNormal;
out vec3 vView;
out float vAngle;
out float vDist;
void main(){
  float c = cos(gateHeading);
  float s = sin(gateHeading);
  vec3 scaled = pos * gateRadius;
  vec3 worldOff = vec3(scaled.x * c + scaled.z * s, scaled.y, -scaled.x * s + scaled.z * c);
  vec3 p = gatePos + worldOff - eye;
  p.y -= dot(p.xz, p.xz) / 12742000.;
  vNormal = vec3(norm.x * c + norm.z * s, norm.y, -norm.x * s + norm.z * c);
  vView = -p;
  vAngle = angle;
  vDist = length(p);
  gl_Position = project(p, 1., 99000.);
}`

const frag =
  viewGLSL +
  `
in vec3 vNormal;
in vec3 vView;
in float vAngle;
in float vDist;
uniform vec3 gateColor;
uniform float gateAlpha;
uniform float gatePulse;
out vec4 fragColor;
void main(){
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vView);
  float fresnel = pow(1. - abs(dot(n, v)), 1.8);
  float wave = 0.55 + 0.45 * sin(vAngle * 8. - time * 5.2);
  float glow = mix(0.65, 1.55, fresnel) * (0.78 + 0.22 * wave) * (1. + 0.25 * gatePulse);
  float fade = exp(-vDist / max(1500., visibility));
  float alpha = clamp(gateAlpha * (0.55 + 0.45 * fresnel) * fade, 0., 1.);
  fragColor = vec4(gateColor * glow, alpha);
}`

export class GateRenderer {
  constructor(gl) {
    this.gl = gl
    this.shader = program(gl, vert, frag)
    const { verts, indices } = buildTorus()
    this.count = indices.length
    this.vao = gl.createVertexArray()
    this.vbo = gl.createBuffer()
    this.ibo = gl.createBuffer()
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo)
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW)
    const stride = 7 * 4
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0)
    gl.enableVertexAttribArray(1)
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 3 * 4)
    gl.enableVertexAttribArray(2)
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, stride, 6 * 4)
    gl.bindVertexArray(null)
  }

  draw(session, uniforms, now = 0) {
    if (!session || session.finished || !session.gates?.length) return
    const gl = this.gl
    const drawList = []
    for (let i = 0; i < session.gates.length; i++) {
      const g = session.gates[i]
      if (g.state === 'active') {
        drawList.push({
          g,
          color: [1.0, 0.78, 0.22],
          alpha: 0.92,
          scale: 1.0,
          pulse: 0.5 + 0.5 * Math.sin(now * 4.5),
        })
      } else if (g.state === 'next' && i <= session.index + 2) {
        const alpha = i === session.index + 1 ? 0.58 : 0.34
        drawList.push({ g, color: [0.35, 0.85, 1.0], alpha, scale: 1.0, pulse: 0 })
      } else if (g.state === 'passed' && g.passedAt >= 0) {
        const age = (uniforms.time ?? g.passedAt) - g.passedAt
        if (age >= 0 && age < 0.9) {
          const t = age / 0.9
          drawList.push({
            g,
            color: [0.22, 0.96, 0.6],
            alpha: 0.85 * (1 - t),
            scale: 1 + 0.35 * t,
            pulse: 1 - t,
          })
        }
      }
    }
    if (!drawList.length) return
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.enable(gl.DEPTH_TEST)
    gl.depthMask(false)
    this.shader.use(uniforms)
    gl.bindVertexArray(this.vao)
    for (const item of drawList) {
      this.shader.set('gatePos', item.g.pos)
      this.shader.set('gateRadius', item.g.radius * item.scale)
      this.shader.set('gateHeading', item.g.heading)
      this.shader.set('gateColor', item.color)
      this.shader.set('gateAlpha', item.alpha)
      this.shader.set('gatePulse', item.pulse)
      gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_SHORT, 0)
    }
    gl.bindVertexArray(null)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
  }
}
