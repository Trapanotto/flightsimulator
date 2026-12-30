import { createPlane } from '../aircraft/aircraft.js'
import { localPosition } from './apron.js'
import { program, texture } from '../engine/gl.js'
import { markingsGLSL } from '../aircraft/markings.js'
import { add, basis, clamp, dot, modelMatrix, orient, sub } from '../engine/math.js'
import { viewGLSL } from '../engine/sky-core.js'
import { materialsGLSL } from '../engine/materials.js'
import { gearLayout } from '../aircraft/undercarriage.js'

// Same metre-scale meshes and livery atlas as the flyable aircraft. The
// airport pass keeps the world depth buffer intact, including during rollout.
const vertex =
  viewGLSL +
  `
layout(location=0) in vec3 point;
layout(location=1) in vec3 normal;
layout(location=2) in vec4 material;
layout(location=3) in vec2 coords;
uniform vec3 offset;
uniform mat3 rotation;
uniform vec4 gear;
uniform float noseZ, extension;
out vec3 n,ray,airframe;
out vec4 paint;
out vec2 uv;
void main(){
 vec3 p=point;
 vec3 N=normal;
 if(gear.x>.5){
  if(material.a>=9.){
   float c=cos(gear.y),s=sin(gear.y);
   mat2 turn=mat2(c,-s,s,c);
   p.yz+=turn*coords-coords;
   N.yz=turn*N.yz;
  }
  if(p.z<noseZ*.53){
   float s=sin(gear.w),c=cos(gear.w);
   mat2 steer=mat2(c,s,-s,c);
   p.xz=steer*(p.xz-vec2(0.,noseZ))+vec2(0.,noseZ);
   N.xz=steer*N.xz;
  }
  p.y+=gear.z*smoothstep(.48,1.1,-p.y);
  p.y*=extension;
 }
 n=rotation*N;
 airframe=p;
 ray=rotation*p+offset;
 ray.y-=dot(ray.xz,ray.xz)/12742000.;
 paint=material;
 uv=coords;
 gl_Position=project(ray,1.,99000.);
}`
const fragment =
  viewGLSL +
  markingsGLSL +
  materialsGLSL +
  `
in vec3 n,ray,airframe;
in vec4 paint;
in vec2 uv;
uniform sampler2D skin;
uniform float sunPaint;
uniform mat3 rotation;
uniform float lengthScale, powered;
out vec4 frag;
void main(){
 vec3 normal=normalize(n),dir=normalize(ray);
 if(dot(normal,dir)>0.)normal=-normal;
 vec3 reflected=reflect(dir,normal);
 float sheen=pow(max(.0,1.+dot(normal,dir)),3.);
 vec3 env=mix(vec3(.14,.19,.155),vec3(.52,.725,.98),smoothstep(-.13,.08,reflected.y));
 float glint=pow(max(0.,dot(reflected,sun)),115.);
 float kind=round(paint.a);
 vec3 coat=paint.rgb;
 if(kind==2.){
  coat=insignia(skin,airframe,uv);
  if(uv.y>.25 && uv.y<.5 && airframe.z>2.69*lengthScale)
    coat=mix(vec3(.923,.941,.972),tailColour,smoothstep(.75,.77,fract(uv.x*2.)));
 }
 vec3 m=airframe/lengthScale;
 // HB-SUN has a pearl upper fuselage, a tapered gold stripe and
 // a midnight blue keel. Preserve the shared wing/fin marks.
 if(kind==2.&&sunPaint>.5&&uv.y<.25){
   float stripe=m.y+.147-.037*m.z-.009*m.z*m.z;
   float seam=clamp(coat.b/.181,.68,1.);
   vec3 pearl=vec3(.95,.956,.933)*seam;
   coat=mix(vec3(.034,.083,.148),pearl,smoothstep(.012,.027,stripe));
   coat=mix(coat,vec3(.815,.536,.144),1.-smoothstep(.018,.027,abs(stripe)));
   coat=mix(coat,vec3(.11,.16,.21),1.-smoothstep(.012,.018,abs(stripe-.067)));
   coat=lettering(skin,coat,airframe,uv);
 }
 if(kind==2.&&uv.y<.25&&cockpitShape.x>.5&&windshield(airframe)<.016)kind=1.;
 // Both sides of the nacelles have outward-facing lettering.
 bool jet=lengthScale<2.;
 vec2 center=jet?vec2(2.385,.452):vec2(-.752,-.718);
 vec2 decal=(m.zy-center)*vec2(-sign(m.x)/.93,-3.8)+.5;
 if(abs(m.x)>(jet?1.23:1.75)&&all(lessThan(abs(decal-.5),vec2(.5)))){
   float ink=texture(skin,vec2(.625,.84375)+decal*vec2(.25,.0625)).g;
   coat=mix(coat,vec3(.029,.065,.104),ink);
 }
 vec3 diffuse=vec3(.43,.49,.56)+normal.y*.17+.61*max(dot(sun,normal),0.)*sunTint();
 vec3 col=coat*(light*diffuse+dusk*vec3(.112,.131,.18));
 if(kind==1.){
   float cabin=smoothstep(-2.8,-2.36,airframe.z/lengthScale);
   float shade=clamp(.61+.45*normal.y+.21*cos(airframe.z*3.72),.24,1.);
   vec3 lamp=mix(vec3(.086,.121,.153),vec3(1.,.655,.297),cabin);
   col=mix(vec3(.014,.042,.087),env,.27+.53*sheen)*light+lamp*dusk*shade*.68;
 }
 if(kind==3.)col=mix(col,env*light,.71);
 if(environmentPower>.5){
   bool pane=kind==1.;
   float metal=float(kind==3.),rough=pane?.07:kind==2.?.34:metal>.5?.27:.72;
   vec3 facing=grained(rotation,airframe,normal,metal>.5?1.:0.,.8,.08,rough);
   Surface s=surfaceOf(pane?vec3(.03,.055,.085):coat,facing,rough,metal,1.-.85*cloudShade(ray+eye));
   s.coat=float(pane||kind==2.);
   s.ao=.72+.28*smoothstep(-1.2,.6,airframe.y/lengthScale+normal.y);
   vec3 glow=pane?col-mix(vec3(.014,.042,.087),env,.27+.53*sheen)*light:coat*dusk*vec3(.112,.131,.18);
   col=pbr(s,dir)+max(vec3(0.),glow);
 }
 if(kind==5.)col+=vec3(1.,.04,.015)*step(.86,fract(time*.91))*powered;
 if(kind==7.)col+=paint.rgb*powered;
 if(environmentPower<.5)col+=light*(sheen*env*.198+glint*sunTint()*.97);
 frag=vec4(atmosphere(col,ray),1.);
}`
// Flat, slope-aligned contact patch with swept wings, tyre contact, and
// separate diffuse pools from the forward lights.
const quad = `
const vec2 verts[6]=vec2[6](vec2(-1.,-1.),vec2(1.,-1.),vec2(-1.,1.),vec2(-1.,1.),vec2(1.,-1.),vec2(1.,1.));
`
const groundVert =
  viewGLSL +
  quad +
  `
uniform mat3 rotation;
uniform vec3 offset;
uniform vec2 scale;
out vec2 q;
void main(){
 q=verts[gl_VertexID]*vec2(.76,1.35)-vec2(0.,.58);
 vec3 p=offset+rotation*vec3(q.x*scale.x,.066,q.y*scale.y);
 gl_Position=project(p,1.,99000.);
}`
const groundFrag =
  viewGLSL +
  `
uniform float height, lampPower;
uniform vec2 shift;
in vec2 q;
out vec4 frag;
void main(){
 vec2 p=q-shift;
 p.x=abs(p.x);
 float soft=.012+.003*height;
 float fus=length(vec2(p.x*8.8,p.y*2.))-.964;
 float wing=max(abs(p.y-.29*p.x)-(.086-.102*p.x),p.x-.49);
 float tail=max(abs(p.y-.365-.23*p.x)-.045,p.x-.21);
 float shade=1.-smoothstep(-soft,soft,min(fus*.14,min(wing,tail)));
 shade*=.48*(1.-smoothstep(1.,17.,height))*(1.-.65*dusk);
 float pool=length((q+vec2(0.,.87))*vec2(5.,1.28));
 float lamp=lampPower*(1.-smoothstep(.16,1.,pool))*smoothstep(.22,.64,-q.y)*dusk*exp(-height*.2);
 frag=vec4(mix(vec3(.016,.027,.065),vec3(1.,.875,.619),lamp),max(shade,lamp*.47));
}`
const boardVert =
  viewGLSL +
  quad +
  `
uniform vec3 offset;
uniform vec3 right;
uniform float occupied;
out vec2 uv;
void main(){
 vec2 k=verts[gl_VertexID];
 uv=vec2(k.x*.5+.5,(1.-k.y)*.25+.5*occupied);
 vec3 p=offset+right*k.x*1.95+vec3(0.,.92*(k.y+1.),0.);
 gl_Position=project(p,1.,99000.);
}`
const boardFrag =
  viewGLSL +
  `
uniform sampler2D panel;
uniform float backPanel;
in vec2 uv;
out vec4 frag;
void main(){
 vec4 col=texture(panel,uv);
 if(col.a<.5)discard;
 if(backPanel>.5){
   vec2 st=vec2(uv.x,fract(uv.y*2.));
   float leg=1.-smoothstep(.025,.039,min(abs(st.x-.16),abs(st.x-.84)));
   float rib=1.-smoothstep(.014,.023,min(abs(st.y-.18),abs(st.y-.61)));
   vec3 steel=vec3(.21,.235,.27)+vec3(.14)*leg+vec3(.11)*rib;
   col.rgb=steel*(.13+.67*light);
 }
 frag=vec4(col.rgb*(1.-.14*dusk),1.);
}`
const lampVert =
  viewGLSL +
  `
layout(location=0) in vec4 spot;
layout(location=1) in vec3 hue;
uniform vec2 viewport;
out vec3 tint;
void main(){
 vec3 p=spot.xyz-eye;
 float d=max(1.,length(p));
 gl_Position=project(p,1.,99000.);
 gl_PointSize=clamp(spot.w*viewport.y/(d*lens.y),4.8,52.);
 tint=hue*exp(-d/visibility)*(.81+.74*dusk)/(1.+.00081*d);
}`
const lampFrag = `
in vec3 tint;
out vec4 frag;
void main(){
 float r=length(gl_PointCoord*2.-1.);
 float core=1.-smoothstep(.061,.185,r);
 float glow=max(0.,exp(-r*4.06)-.018);
 frag=vec4(tint*(.77*core+.62*glow),1.);
}`

function signs(gl, number) {
  const c = document.createElement('canvas')
  c.width = 512
  c.height = 512
  const ctx = c.getContext('2d')
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (let row = 0; row < 2; row++) {
    const y = row * 256
    ctx.fillStyle = '#272e36'
    for (const x of [68, 421]) {
      ctx.fillRect(x, y + 171, 23, 82)
      ctx.fillRect(x - 11, y + 243, 45, 11)
    }
    ctx.fillStyle = '#171f26'
    ctx.fillRect(0, y + 4, 512, 192)
    ctx.fillStyle = row ? '#f43028' : '#28cc93'
    ctx.fillRect(9, y + 13, 494, 174)
    ctx.fillStyle = '#121b22'
    ctx.fillRect(15, y + 20, 131, 160)
    ctx.fillStyle = '#ffda61'
    ctx.font = '800 82px Arial'
    ctx.fillText(number, 80, y + 108)
    ctx.font = '800 78px Arial'
    ctx.fillStyle = row ? '#fff9ef' : '#062127'
    ctx.fillText(row ? 'BELEGT' : 'FREI', 323, y + 107, 327)
  }
  return texture(gl, c)
}

function loadModel(gl, spec) {
  const { body, gear, marks, tex, geometry } = createPlane(gl, spec)
  const tips = [
    [-1, 0, 0],
    [1, 0, 0],
  ]
  const v = geometry.body.v
  for (let i = 0; i < v.length; i += 12) {
    if (v[i + 9] !== 7) continue
    const index = +(v[i] > 0)
    if (Math.abs(v[i]) > Math.abs(tips[index][0])) tips[index] = [v[i], v[i + 1], v[i + 2]]
  }
  const plate = document.createElement('canvas')
  plate.width = 512
  plate.height = 128
  const c = plate.getContext('2d')
  c.fillStyle = 'white'
  c.font = 'bold 117px Arial'
  c.textAlign = 'center'
  c.fillText(spec.reg, 256, 104, 480)
  // The registration sits below the shared fuselage lettering mask.
  // Reuse it and its sampler rather than touching any world textures.
  gl.activeTexture(gl.TEXTURE0)
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 1280, 1728, gl.RGBA, gl.UNSIGNED_BYTE, plate)
  gl.generateMipmap(gl.TEXTURE_2D)
  return { body, gear, marks, tex, tips, layout: gearLayout(spec) }
}

export class FieldTrafficDraw {
  constructor(gl) {
    this.gl = gl
    this.body = program(gl, vertex, fragment)
    this.ground = program(gl, groundVert, groundFrag)
    this.panel = program(gl, boardVert, boardFrag)
    this.points = program(gl, lampVert, lampFrag)
    this.vao = gl.createVertexArray()
    this.buffer = gl.createBuffer()
    this.data = new Float32Array(40 * 7)
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW)
    for (let i = 0; i < 2; i++) {
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, i === 0 ? 4 : 3, gl.FLOAT, false, 28, i * 16)
    }
    gl.bindVertexArray(null)
    this.models = new Map()
    this.boards = new Map()
    this._panelU = { panel: 0, right: null, backPanel: 0, occupied: 0, offset: null }
    this._groundU = { offset: null, rotation: null, scale: null, height: 0, lampPower: 0, shift: null }
    this._bodyU = {
      skin: 0,
      sunPaint: 0,
      offset: null,
      rotation: null,
      gear: null,
      noseZ: 0,
      lengthScale: 0,
      powered: 0,
    }
    this._right = new Float32Array(3)
    this._offset = new Float32Array(3)
    this._scale2 = new Float32Array(2)
    this._shift = new Float32Array(2)
    this._gearZero = new Float32Array(4)
    this._gear = new Float32Array(4)
  }
  lamp(p, size, color) {
    this.data.set([...p, size, ...color], this.count++ * 7)
  }
  draw(world, u, ai) {
    const gl = this.gl
    this.count = 0
    gl.enable(gl.DEPTH_TEST)
    gl.bindVertexArray(null)
    gl.activeTexture(gl.TEXTURE0)
    if (ai.layout) this.gate(world, u, ai, ai.reserved || ai.crossing || ai.departure.runway)
    if (
      ai.departure?.busy &&
      (ai.entry !== ai.departure.entry || ai.sign !== ai.departure.sign) &&
      !['pushback', 'disconnect'].includes(ai.departure.stage)
    )
      this.gate(world, u, ai.departure, !ai.departure.runway)
    for (const flight of ai.flights) if (flight.visible) this.aircraft(world, u, flight)
    if (!this.count) return
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, this.count * 7)
    this.points.use(u)
    gl.depthMask(false)
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE)
    gl.drawArrays(gl.POINTS, 0, this.count)
    gl.disable(gl.BLEND)
    gl.depthMask(true)
    gl.bindVertexArray(null)
  }
  gate(world, u, ai, reserved) {
    const { strip, entry, sign, stopOffset, layout } = ai
    const gl = this.gl
    // Keep the status panel outside both the taxi and runway surfaces.
    const edge = ai.alpine ? 3.2 : 2.2
    const panelSide = strip.width * 0.5 + (ai.alpine ? 4.3 : 2.5)
    const [x, z] = localPosition(strip, entry + sign * (layout.half + edge), sign * panelSide)
    if (Math.hypot(x - u.eye[0], z - u.eye[2]) > 540) return
    const terrain = world.visibleSurface([x, 0, z])
    if (!terrain) return
    if (!this.boards.has(strip.code)) this.boards.set(strip.code, signs(gl, strip.number))
    gl.bindTexture(gl.TEXTURE_2D, this.boards.get(strip.code))
    const right = this._right
    right[0] = strip.dx * sign
    right[1] = 0
    right[2] = strip.dz * sign
    const offset = this._offset
    offset[0] = x - u.eye[0]
    offset[1] = terrain.h - u.eye[1]
    offset[2] = z - u.eye[2]
    const backPanel = +(sign * strip.relative(u.eye[0], u.eye[2]).side < panelSide)
    const panelU = this._panelU
    Object.assign(panelU, u)
    panelU.panel = 0
    panelU.right = right
    panelU.backPanel = backPanel
    panelU.occupied = +reserved
    panelU.offset = offset
    this.panel.use(panelU)
    gl.drawArrays(gl.TRIANGLES, 0, 6)
    if (!reserved) return
    const hue = [1.68, 0.026, 0.009]
    for (let i = -5; i <= 5; i++) {
      const [px, pz] = localPosition(strip, entry + i * (layout.half - 0.48) * 0.2, sign * stopOffset)
      const ground = world.visibleSurface([px, 0, pz])
      if (ground) this.lamp([px, ground.h + 0.096, pz], 0.36, hue)
    }
    for (const k of [-1, 1]) {
      if (Math.sin(u.time * 7) * k > 0)
        this.lamp([x + 1.64 * k * right[0], terrain.h + 1.88, z + 1.64 * k * right[2]], 0.66, hue)
    }
  }
  aircraft(world, u, ai) {
    const gl = this.gl
    const { strip, a, b, yaw, pitch, agl, spec } = ai
    const [x, z] = localPosition(strip, a, b)
    const d = Math.hypot(x - u.eye[0], z - u.eye[2])
    if (d > 3550) return
    const h = world.visibleSurface([x, 0, z])?.h ?? world.elevation([x, 0, z])?.h
    if (h == null) return
    if (!this.models.has(spec.reg)) this.models.set(spec.reg, loadModel(gl, spec))
    const { body, gear, marks, tex, tips, layout } = this.models.get(spec.reg)
    const azimuth = strip.heading + yaw
    const flat = basis(azimuth)
    const sample = (dir, ds) => world.visibleSurface([x + dir[0] * ds, 0, z + dir[2] * ds])?.h ?? h
    const slope = clamp(1 - agl * 0.16)
    const fore = slope * Math.atan2(sample(flat.f, 4) - sample(flat.f, -4), 8)
    const bank = slope * Math.atan2(sample(flat.r, -3) - sample(flat.r, 3), 6)
    const dir = basis(azimuth, fore + pitch, bank)
    const compression = ai.compression ?? 0
    const center = [x, h + spec.clearance + agl + layout.z * Math.sin(pitch) - compression, z]
    const scale = spec.length / 10
    const nose = spec.id === 'jet' ? -3.29 * scale : -3.329 * scale
    const powered = +!ai.parked
    const lampPower =
      ai.parked || ai.stage === 'pushback' || ai.stage === 'disconnect'
        ? 0
        : ai.reserved || ai.crossing
          ? 1
          : 0.43
    gl.bindVertexArray(null)
    const offset = this._offset
    if (agl < 17 && d < 800) {
      const lift = (spec.clearance + agl) / Math.max(0.24, u.sun[1])
      offset[0] = x - u.eye[0]
      offset[1] = h - u.eye[1]
      offset[2] = z - u.eye[2]
      const scale2 = this._scale2
      scale2[0] = spec.span
      scale2[1] = spec.length
      const shift = this._shift
      shift[0] = clamp((-dot(flat.r, u.sun) * lift) / spec.span, -0.25, 0.25)
      shift[1] = clamp((dot(flat.f, u.sun) * lift) / spec.length, -0.44, 0.19)
      const groundU = this._groundU
      Object.assign(groundU, u)
      groundU.offset = offset
      groundU.rotation = modelMatrix(basis(azimuth, fore, bank))
      groundU.scale = scale2
      groundU.height = agl
      groundU.lampPower = lampPower
      groundU.shift = shift
      this.ground.use(groundU)
      gl.depthMask(false)
      gl.enable(gl.BLEND)
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE)
      gl.drawArrays(gl.TRIANGLES, 0, 6)
      gl.disable(gl.BLEND)
      gl.depthMask(true)
    }
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    const shader = this.body
    offset[0] = center[0] - u.eye[0]
    offset[1] = center[1] - u.eye[1]
    offset[2] = center[2] - u.eye[2]
    const bodyU = this._bodyU
    Object.assign(bodyU, u, marks)
    bodyU.skin = 0
    bodyU.sunPaint = +(spec.reg === 'HB-SUN')
    bodyU.offset = offset
    bodyU.rotation = modelMatrix(dir)
    bodyU.gear = this._gearZero
    bodyU.noseZ = nose
    bodyU.lengthScale = scale
    bodyU.powered = powered
    shader.use(bodyU)
    body.draw()
    if (d < 950 && ai.gear !== 0) {
      shader.set('extension', ai.gear ?? 1)
      const gearArr = this._gear
      gearArr[0] = 1
      gearArr[1] = (ai.wheelTravel ?? ai.distance) / layout.r
      gearArr[2] = compression
      gearArr[3] = clamp((ai.steer ?? 0) * 1.86, -0.62, 0.62)
      shader.set('gear', gearArr)
      gear.draw()
    }
    if (!powered) return
    u.movers?.push({ id: spec.reg, pose: modelMatrix(dir), pos: center, draw: () => body.draw() })
    const local = (p) => add(center, orient(dir, p))
    const flash = (u.time * 0.928 + (spec.reg === 'HB-SUN' ? 0.38 : 0)) % 1
    for (const [i, p] of tips.entries()) {
      const nav = i ? [0.024, 1.09, 0.49] : [1.46, 0.043, 0.023]
      this.lamp(
        local(p),
        0.98,
        (ai.reserved || agl > 1) && (flash < 0.059 || (flash > 0.146 && flash < 0.195))
          ? [2, 2, 2]
          : nav,
      )
    }
    if (flash > 0.53 && flash < 0.72)
      this.lamp(local([0, 0.62 * scale, 0.018]), 1.47, [1.78, 0.023, 0.011])
    const view = dot(dir.f, sub(u.eye, center)) / Math.max(1, d)
    if (lampPower && view > -0.19) {
      const power = (0.23 + clamp(view) ** 2) * lampPower
      for (const k of [-1, 1])
        this.lamp(local([k * 0.52 * scale, -0.39 * spec.clearance, nose]), 1.8, [
          2.1 * power,
          1.98 * power,
          1.64 * power,
        ])
    }
  }
}
