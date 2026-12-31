import { program } from '../engine/gl.js'
import { Shape } from '../aircraft/aircraft.js'
import { landscapeGLSL } from '../engine/landlight.js'
import { viewGLSL } from '../engine/sky-core.js'
import { materialsGLSL } from '../engine/materials.js'
import { Mobility } from './routes.js'
import { LocalLife } from './living-motion.js'
import { lifeModels } from './living-models.js'
import { landmarkModels } from './living-landmarks.js'
import { Quays } from './quays.js'

const glass = [0.075, 0.119, 0.162, 1],
  paint = [1, 1, 1, 2],
  white = [0.93, 0.948, 0.954],
  tire = [0.047, 0.046, 0.052],
  chrome = [0.456, 0.501, 0.547]
const red = [0.963, 0.048, 0.014, 3],
  lamps = [1, 0.941, 0.74, 3]
// Cross-sections along the longitudinal axis. Local forward is -Z.
function panels(g, sections, material, x = 0) {
  const corners = [
    [-1, 0.2],
    [-0.86, 0],
    [0.86, 0],
    [1, 0.2],
    [1, 0.84],
    [0.85, 1],
    [-0.85, 1],
    [-1, 0.84],
  ]
  for (let i = 1; i < sections.length; i++) {
    const a = sections[i - 1],
      b = sections[i]
    for (let side = 0; side < 8; side++) {
      g.surface(
        1,
        1,
        (u, v) => {
          const c = corners[side],
            e = corners[(side + 1) % 8]
          const dx = c[0] + (e[0] - c[0]) * v,
            h = c[1] + (e[1] - c[1]) * v
          const [z, w, y, t] = a.map((val, k) => val + (b[k] - val) * u)
          return [x + dx * w, y + h * (t - y), z]
        },
        material,
      )
    }
  }
}
function box(g, x, y, z, w, h, d, c) {
  const end = d * 0.5
  panels(
    g,
    [
      [z - end, 0, y + h * 0.5, y + h * 0.5],
      [z - end, w * 0.5, y, y + h],
      [z + end, w * 0.5, y, y + h],
      [z + end, 0, y + h * 0.5, y + h * 0.5],
    ],
    c,
    x,
  )
}
function instancedVehicle(gl, shape) {
  const vao = gl.createVertexArray()
  gl.bindVertexArray(vao)
  const vb = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, vb)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(shape.v), gl.STATIC_DRAW)
  const ib = gl.createBuffer()
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib)
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(shape.i), gl.STATIC_DRAW)
  const layout = [3, 3, 4, 2]
  const stride = 48
  let off = 0
  layout.forEach((size, i) => {
    gl.enableVertexAttribArray(i)
    gl.vertexAttribPointer(i, size, gl.FLOAT, false, stride, off)
    off += size * 4
  })
  const inst = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, inst)
  for (let i = 0; i < 3; i++) {
    gl.enableVertexAttribArray(4 + i)
    gl.vertexAttribPointer(4 + i, 4, gl.FLOAT, false, 48, i * 16)
    gl.vertexAttribDivisor(4 + i, 1)
  }
  gl.bindVertexArray(null)
  const count = shape.i.length
  return {
    vao,
    buf: inst,
    count,
    data: new Float32Array(12 * 16),
    draw(values) {
      const n = values.length / 12
      if (!n) return
      if (values.length > this.data.length) {
        let cap = this.data.length
        while (cap < values.length) cap *= 2
        this.data = new Float32Array(cap)
      }
      this.data.set(values)
      gl.bindVertexArray(vao)
      gl.bindBuffer(gl.ARRAY_BUFFER, inst)
      gl.bufferData(gl.ARRAY_BUFFER, this.data.subarray(0, values.length), gl.STREAM_DRAW)
      gl.drawElementsInstanced(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0, n)
    },
  }
}
function automobile(gl, van) {
  const g = new Shape()
  panels(
    g,
    [
      [-2.32, 0.01, 0.51, 0.54],
      [-2.24, 0.81, 0.214, 0.832],
      [-1.22, 0.932, 0.171, 0.983],
      [1.94, 0.938, 0.171, 0.959],
      [2.251, 0.942, 0.241, 0.939],
      [2.26, 0.01, 0.41, 0.44],
    ],
    paint,
  )
  panels(
    g,
    [
      [-1.45, 0.81, 0.856, 0.919],
      [-0.53, 0.731, 0.867, 1.515],
      [1.14, 0.74, 0.866, 1.51],
      [2.012, 0.83, 0.891, 0.916],
    ],
    glass,
  )
  box(g, 0, 1.478, 0.331, 1.45, 0.108, 1.793, paint)
  box(g, 0, 0.362, -2.289, 1.063, 0.284, 0.065, tire)
  if (van) {
    box(g, 0, 0.674, 0.87, 1.892, 1.562, 2.815, paint)
    box(g, 0, 1.16, 2.287, 1.39, 0.751, 0.032, glass)
    box(g, 0, 0.868, 2.322, 0.04, 1.314, 0.037, tire)
  }
  box(g, 0, 0.291, 2.254, 1.77, 0.141, 0.068, tire)
  box(g, 0, 0.451, 2.294, 0.472, 0.121, 0.034, white)
  for (const side of [-1, 1]) {
    for (const k of [-1.44, 1.382])
      g.tube([side * 0.715, 0.326, k], [side * 0.969, 0.326, k], 0.335, tire, 0.335, 14)
    for (const k of [-1.44, 1.382]) g.oval([side * 0.965, 0.326, k], [0.038, 0.219, 0.219], chrome, 12)
    box(g, side * 0.729, 0.693, -2.236, 0.372, 0.142, 0.194, lamps)
    box(g, side * 0.739, 0.687, 2.236, 0.318, 0.227, 0.119, red)
    box(g, side * 0.795, 0.928, 0.377, 0.077, 0.526, 0.103, paint)
    box(g, side * 0.93, 0.948, -0.686, 0.293, 0.135, 0.225, paint)
    box(g, side * 0.935, 0.797, 0.231, 0.043, 0.029, 1.921, chrome)
    for (const z of [-1.44, 1.382]) {
      g.oval([side * 0.996, 0.326, z], [0.035, 0.135, 0.135], tire, 8)
      g.oval([side * 1.027, 0.326, z], [0.013, 0.081, 0.081], chrome, 8)
    }
    if (van) box(g, side * 0.947, 1.442, 0.771, 0.044, 0.45, 1.524, glass)
  }
  return instancedVehicle(gl, g)
}
function ferry(gl) {
  const g = new Shape()
  panels(
    g,
    [
      [-23, 0.1, 0.3, 2.66],
      [-19, 2.86, -0.56, 2.514],
      [-12, 4.74, -1.45, 2.19],
      [14, 4.746, -1.45, 2.13],
      [20, 3.909, -1.02, 2.15],
      [20.02, 0, 1.04, 1.19],
    ],
    paint,
  )
  box(g, 0, 2.02, 0, 8.81, 0.418, 35.8, white)
  for (const [y, z, d, w] of [
    [2.4, 0.6, 32, 7.89],
    [5.233, -1.21, 24, 7.138],
    [8.062, -8.59, 5.38, 5.22],
  ]) {
    box(g, 0, y, z, w, 2.62, d, white)
    box(g, 0, y + 0.791, z, w + 0.031, 1.282, d + 0.064, glass)
    box(g, 0, y + 2.55, z, w + 0.594, 0.317, d + 0.67, white)
    for (const sign of [-1, 1]) {
      for (let k = -d * 0.5; k <= d * 0.5; k += 1.81)
        box(g, sign * w * 0.5, y + 0.754, z + k, 0.131, 1.434, 0.098, white)
      for (let k = 0; k < 5; k++)
        box(
          g,
          -w * 0.499 + (k * w) / 4,
          y + 0.665,
          z + sign * (d * 0.5 + 0.076),
          0.12,
          1.509,
          0.132,
          white,
        )
    }
  }
  g.tube([0, 7, 2.4], [0, 11.93, 3.26], 1.342, [0.874, 0.171, 0.085], 1.177, 22)
  g.tube([0, 11.93, 3.26], [0, 12.56, 3.41], 1.178, tire, 1.153, 22)
  g.tube([0, 8, -3.4], [0, 15.1, -3.4], 0.21, chrome, 0.109)
  box(g, 0, 13.28, -3.4, 3.62, 0.174, 0.25, white)
  for (const s of [-1, 1]) {
    g.oval([s * 3.722, 7.91, -11.71], [0.187, 0.207, 0.237], s > 0 ? [0.029, 1, 0.402, 3] : red, 12)
    g.tube([s * 4.394, 3.395, -15.714], [s * 4.394, 3.395, 16.5], 0.052, white)
    for (let z = -15; z <= 16; z += 2.43)
      g.tube([s * 4.394, 2.24, z], [s * 4.394, 3.395, z], 0.05, white)
  }
  return instancedVehicle(gl, g)
}

const vertex =
  viewGLSL +
  `
layout(location=0) in vec3 pos;
layout(location=1) in vec3 normal;
layout(location=2) in vec4 material;
layout(location=4) in vec4 iOriginScale;
layout(location=5) in vec4 iOrient;
layout(location=6) in vec4 iColorBoat;
flat out vec4 paint;
flat out vec3 bodyColor;
flat out float boat;
out vec3 local,vpos,n;
vec3 rotateVehicle(vec3 p, vec2 forward, vec2 attitude){
 p.xy=mat2(cos(attitude.y),sin(attitude.y),-sin(attitude.y),cos(attitude.y))*p.xy;
 p.yz=mat2(cos(attitude.x),sin(attitude.x),-sin(attitude.x),cos(attitude.x))*p.yz;
 return vec3(-forward.y*p.x-forward.x*p.z,p.y,forward.x*p.x-forward.y*p.z);
}
void main(){
 local=pos;
 n=rotateVehicle(normal,iOrient.xy,iOrient.zw);
 vpos=iOriginScale.xyz+rotateVehicle(pos*iOriginScale.w,iOrient.xy,iOrient.zw)-eye;
 vpos.y-=dot(vpos.xz,vpos.xz)/12742000.;
 gl_Position=project(vpos,1.,99000.);
 paint=material;
 bodyColor=iColorBoat.rgb;
 boat=iColorBoat.a;
}`
const fragment =
  viewGLSL +
  landscapeGLSL +
  materialsGLSL +
  `
flat in vec4 paint;
flat in vec3 bodyColor;
flat in float boat;
in vec3 local,vpos,n;
out vec4 frag;
void main(){
 vec3 base=paint.a==2.?bodyColor:paint.rgb;
 vec3 N=normalize(n);
 if(dot(vpos,N)>0.)N=-N;
 vec3 at=vpos+eye;
 float occlusion=max(cloudShade(at)*.74,landShadow(at,N));
 vec3 col=base*light*(.456+.144*N.y+.62*max(0.,dot(N,sun))*(1.-occlusion));
 if(environmentPower>.5){
    // Lacquer over primer, tinted glass, rubber and moulded plastic.
    bool lacquer=paint.a==2.,pane=paint.a==1.;
    float rough=lacquer?.4:pane?.07:.68;
    float dark=max(base.r,max(base.g,base.b));
    if(!lacquer&&!pane&&dark<.09)rough=.86;
    Surface s=surfaceOf(pane?min(base,vec3(.07,.09,.11)):base,N,rough,0.,1.-occlusion);
    s.coat=lacquer||pane?1.:0.;
    s.ao=boat<.5?.35+.65*smoothstep(.04,.69,local.y):.55+.45*smoothstep(-.1,.5,local.y);
    col=pbr(s,normalize(vpos));
    if(pane)col+=boat*max(night,.65*dusk)*vec3(.94,.622,.287)*(.83+.15*sin(floor(local.z)*19.));
 }else{
 if(paint.a==2.){
    vec3 ray=reflect(normalize(vpos),N);
    float rim=pow(1.-clamp(dot(N,-normalize(vpos)),0.,1.),4.);
    col+=airColor(ray)*(.072+rim*.26)+light*pow(max(0.,dot(sun,ray)),88.)*.71*(1.-occlusion);
 }
 if(boat<.5) col*=.58+.42*smoothstep(.04,.69,local.y);
 if(paint.a==1.){
    col+=airColor(reflect(normalize(vpos),N))*.264;
    col+=boat*max(night,.65*dusk)*vec3(.94,.622,.287)*(.83+.15*sin(floor(local.z)*19.));
 }
 }
 if(paint.a==3.)col+=paint.rgb*(.6+night*2.);
 frag=vec4(atmosphere(col,vpos),1.);
}`
const waveVertex =
  viewGLSL +
  `
uniform vec3 origin;
uniform vec2 forward;
uniform float scale;
out vec2 st;
void main(){
 int i=gl_VertexID;
 st=vec2((i&1)==1?1.:-1.,float(i/2)/16.);
 vec2 across=vec2(-forward.y,forward.x);
 vec3 p=origin+vec3(.0,.212,.0);
 p.xz+=(across*st.x*(4.+st.y*43.)-forward*(st.y*164.-7.))*scale;
 vec3 rel=p-eye;
 rel.y-=dot(rel.xz,rel.xz)/12742000.;
 gl_Position=project(rel,1.,99000.);
}`
const waveFragment =
  viewGLSL +
  `
in vec2 st;
out vec4 frag;
void main(){
 float t=st.y;
 float wave=noise3(vec3(st.x*12.,st.y*63.+time*1.8,time*.16));
 float trail=abs(abs(st.x)-(.84+wave*.1));
 float chop=.5+.5*cos(117.*t-6.8*time-22.*abs(st.x)+wave*4.);
 float wash=exp(-abs(abs(st.x)-.23)*8.)*exp(-6.*t);
 float alpha=exp(-trail*(9.+t*7.))*(.3+.5*chop)*wave+.5*exp(-abs(st.x)*5.)*exp(-2.5*t)+.7*wash;
 vec3 color=vec3(.799,.9,.94)*light+vec3(.035,.045,.06)*night;
 frag=vec4(color,alpha*(.34+.66*wave)*(1.-smoothstep(.14,1.,t))*smoothstep(.0,.067,t));
}`
const glowVertex =
  viewGLSL +
  `
layout(location=0) in vec4 a;
out vec3 tint;
void main(){
 vec3 p=a.xyz-eye;
 gl_Position=project(p,1.,99000.);
 gl_PointSize=clamp(4.+2875./max(1.,length(p)),3.,37.);
 tint=a.w<0.?vec3(1.,.083,.036):a.w>1.?vec3(1.,.711,.394):vec3(.944,.926,.841);
 if(a.w>2.5)tint=vec3(1.,.431,.037)*(.21+1.77*pow(max(0.,cos(time*9.1+a.w*12.)),6.));
 tint*=max(night,dusk*.6)*(1.-smoothstep(2100.,4600.,length(p)));
}`
const glowFrag = `
in vec3 tint;
out vec4 frag;
void main(){
 float d=length(gl_PointCoord-.5);
 frag=vec4(tint,exp(-10.*d)*1.45+.237*exp(-6.*d));
}`
const colors = [
  [0.81, 0.829, 0.87],
  [0.111, 0.146, 0.18],
  [0.574, 0.607, 0.64],
  [0.258, 0.299, 0.343],
  [0.691, 0.071, 0.059],
  [0.217, 0.359, 0.476],
]
export class SurfaceTraffic {
  constructor(gl) {
    this.gl = gl
    this.network = new Mobility()
    this.local = new LocalLife()
    this.batches = new Quays(gl)
    this.catalog = { ...lifeModels, ...landmarkModels }
    this.objects = [automobile(gl, false), automobile(gl, true), ferry(gl)]
    this.model = program(gl, vertex, fragment)
    this.wake = program(gl, waveVertex, waveFragment)
    this.flare = program(gl, glowVertex, glowFrag)
    this.vao = gl.createVertexArray()
    gl.bindVertexArray(this.vao)
    this.vb = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vb)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0)
    gl.bindVertexArray(null)
    this.lightBuf = new Float32Array(256)
    this._lights = []
    this._waves = []
    /** @type {number[][]} */
    this._batches = [[], [], []]
    this._groups = Object.create(null)
    this._jetGroup = { jet: null }
    this._shipColor = [0.064, 0.168, 0.248]
    this._wakeOrigin = new Float32Array(3)
    this._wakeForward = new Float32Array(2)
  }
  draw(world, cam, s, u) {
    const gl = this.gl
    const low = !s.quality
    const carMax = low ? 1450 : 3650
    const detailMax = low ? 900 : 1740
    const shipMax = low ? 2600 : 5800
    this.network.update(world, cam, s, u.time)
    const items = this.network.vehicles
    const actors = this.local.update(world, cam, s, u, this.network)
    const lights = this._lights
    const waves = this._waves
    const batches = this._batches
    lights.length = 0
    waves.length = 0
    batches[0].length = 0
    batches[1].length = 0
    batches[2].length = 0
    const groups = this._groups
    for (const k in groups) groups[k].length = 0
    this.cars = this.boats = 0
    for (const v of items) {
      const { x, y, z, dx, dz, ship, visibility, seed } = v
      const rx = x - cam.pos[0],
        ry = y - cam.pos[1],
        rz = z - cam.pos[2]
      const distance = Math.hypot(rx, ry, rz)
      if (
        rx * cam.f[0] + ry * cam.f[1] + rz * cam.f[2] < distance * 0.23 - 55 ||
        distance > (ship ? shipMax : carMax)
      )
        continue
      const size = ship ? (seed < 0.61 ? 0.762 : 1.19) : 1
      const scale = size * Math.min(1, visibility * 3)
      if (scale < 0.012) continue
      if (ship) {
        waves.push(x, y, z, dx, dz, scale)
        this.boats++
      } else this.cars++
      const large = !ship && v.kind > 0 && seed > 0.77 && !v.bridge
      if (large && distance < detailMax) {
        actors.push({
          model: v.kind === 1 && seed > 0.87 ? 'bus' : 'lorry',
          x,
          y,
          z,
          cos: dx,
          sin: dz,
          tilt: v.tilt,
          seed,
          alpha: visibility,
        })
      } else if (ship || distance < detailMax) {
        const phase = u.time * 1.17 + seed * 22
        const py = ship ? y + 0.097 * Math.sin(phase) : y
        const attX = ship ? 0.009 * Math.cos(phase) : (v.tilt ?? 0)
        const attY = ship ? 0.016 * Math.sin(phase * 0.71) : 0
        const col = ship ? this._shipColor : colors[Math.floor(seed * colors.length)]
        const bucket = ship ? 2 : seed < 0.186 ? 1 : 0
        batches[bucket].push(x, py, z, scale, dx, dz, attX, attY, col[0], col[1], col[2], +ship)
      }
      if (Math.max(u.night, u.dusk) > 0.05) {
        const front = dx * rx + dz * rz < 0
        const along = ship ? 0 : (front ? 1 : -1) * (large ? 4.68 : 2.42)
        if (!low && !ship && !large && distance < 430)
          actors.push({ model: 'lampBeam', x, y, z, cos: dx, sin: dz, tilt: v.tilt, alpha: visibility })
        const sy = y + scale * (ship ? 6.477 : 0.779)
        const kind = ship ? 2 : front ? 1 : -1
        for (const b of [-1, 1]) {
          const sx = ship ? 4.21 : 0.739
          lights.push(
            x + scale * (dx * along - dz * sx * b),
            sy,
            z + scale * (dz * along + dx * sx * b),
            kind,
          )
        }
      }
    }
    this.stats = {}
    for (const a of actors) {
      const { model, x, y, z, scale = 1, cos, sin, tilt = 0, phase = 0, seed = 0, alpha = 1 } = a
      this.stats[model] = (this.stats[model] ?? 0) + 1
      ;(groups[model] ??= []).push(
        x,
        y,
        z,
        scale,
        cos,
        sin,
        tilt,
        phase,
        seed,
        alpha,
        +(model === 'walk'),
        a.wind ?? 0,
      )
      if (model === 'follow' || model === 'tanker')
        lights.push(x, y + (model === 'follow' ? 2.44 : 3.39), z, Math.PI + seed)
      if (model === 'express' && seed === 0) lights.push(x + cos * 8.7, y + 1.7, z + sin * 8.7, 1)
      if (model === 'tower') lights.push(x, y + 129.7, z, -1)
    }
    if (batches[0].length || batches[1].length || batches[2].length) {
      this.model.use(u)
      for (let k = 0; k < 3; k++) {
        if (batches[k].length) this.objects[k].draw(batches[k])
      }
      gl.bindVertexArray(null)
    }
    const mist = groups.jet
    const hasMist = !!(mist && mist.length)
    if (!actors.length && !hasMist && !waves.length && !lights.length) return
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    if (hasMist) groups.jet = []
    if (actors.length) this.batches.drawBatches(groups, u, false, this.catalog)
    gl.depthMask(false)
    if (hasMist) {
      this._jetGroup.jet = mist
      this.batches.drawBatches(this._jetGroup, u, false, this.catalog)
      groups.jet = mist
    }
    gl.bindVertexArray(null)
    if (waves.length) {
      this.wake.use(u)
      gl.enable(gl.POLYGON_OFFSET_FILL)
      gl.polygonOffset(-1, -2)
      const origin = this._wakeOrigin
      const forward = this._wakeForward
      for (let i = 0; i < waves.length; i += 6) {
        origin[0] = waves[i]
        origin[1] = waves[i + 1]
        origin[2] = waves[i + 2]
        forward[0] = waves[i + 3]
        forward[1] = waves[i + 4]
        this.wake.set('origin', origin)
        this.wake.set('forward', forward)
        this.wake.set('scale', waves[i + 5])
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 34)
      }
      gl.disable(gl.POLYGON_OFFSET_FILL)
    }
    if (lights.length) {
      if (lights.length > this.lightBuf.length) {
        let cap = this.lightBuf.length
        while (cap < lights.length) cap *= 2
        this.lightBuf = new Float32Array(cap)
      }
      this.lightBuf.set(lights)
      this.flare.use(u)
      gl.bindVertexArray(this.vao)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vb)
      gl.bufferData(gl.ARRAY_BUFFER, this.lightBuf.subarray(0, lights.length), gl.STREAM_DRAW)
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ZERO, gl.ONE)
      gl.drawArrays(gl.POINTS, 0, lights.length / 4)
    }
    gl.disable(gl.BLEND)
    gl.depthMask(true)
  }
}
