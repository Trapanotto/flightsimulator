import { groundLightGLSL } from '../engine/ground-light.js'
import { ApronEquipment } from './apron-equipment.js'
import { pavementFunctions } from './runway.js'
import { apronGLSL, apronPlan, localPosition, crossings, runwayWindsocks } from './apron.js'
import { FieldDetail } from './field-detail.js'
import { FieldTrafficDraw } from './field-traffic-draw.js'
import { program, texture } from '../engine/gl.js'
import { viewGLSL } from '../engine/sky-core.js'
import { materialsGLSL } from '../engine/materials.js'

// Game lighting layout derived from the selected strip's axes. It is not
// an inventory of real-world installations. The renderer uses terrain heights.
export function lightsFor(strip) {
  const list = []
  const add = (along, side, kind, height = 0.19) => {
    list.push({
      x: strip.x + strip.dx * along - strip.dz * side,
      z: strip.z + strip.dz * along + strip.dx * side,
      kind,
      height,
    })
  }
  const half = strip.width * 0.5,
    count = Math.ceil(strip.length / 56)
  for (let k = 0; k <= count; k++) {
    const d = (strip.length * k) / count
    for (const s of [-1, 1])
      if (!crossings(strip, d, s)) add(d, s * (half + 0.91), d > strip.length - 520 ? 2 : 1, 0.36)
    if (k > 0 && k < count) add(d, 0.55, d > strip.length - 310 ? 3 : 0, 0.085)
  }
  for (let i = 0; i <= 12; i++) {
    const offset = (i / 6 - 1) * (half - 1.22)
    add(1, offset, 4)
    add(strip.length - 1, offset, 3)
  }
  for (let i = 1; i <= 24; i++) {
    const span = i === 10 ? 8 : i === 5 ? 4 : 1
    for (let j = -span; j <= span; j++) add(-30 * i, j * 1.62, 5, 0.79)
  }
  for (let i = 0; i < 4; i++) add(304, -half - 13 - i * 5.4, 6 + i, 0.59)
  return list
}

const vertex =
  viewGLSL +
  `
layout(location=0) in vec4 loc;
uniform vec2 viewport;
uniform vec4 strip;
uniform float runwayBusy;
out vec3 tint;
out float fade,diameter,category;
void main(){
  vec3 p=loc.xyz-eye;
  float distance=length(p);
  vec3 rel=view*p;
  gl_Position=project(p,1.,99000.);
  category=loc.w;
  float radius=category>=13.?.112:category>=12.?.52:category>=10.?.083:category>=6.?.44:category==0.?.067:.131;
  diameter=radius*viewport.y/(max(1.,rel.z)*lens.y);
  // Edge and centre lamps are much closer together on the taxiways.
  // Limit the distant halo before additive point sprites start overlapping.
  bool taxi=category==10. || category==11.;
  float halo=6.+4.*dusk+rain*2.;
  if(taxi)halo*=mix(1.,.54,smoothstep(75.,570.,distance));
  gl_PointSize=clamp(max(diameter*3.,halo),2.,88.);
  diameter=clamp(diameter/gl_PointSize,.081,.47);
  tint=vec3(1.,.904,.684);
  if(category==2.)tint=vec3(1.,.61,.125);
  if(category==3.)tint=vec3(1.,.091,.043);
  if(category==4.)tint=vec3(.102,1.,.541);
  if(category==10.)tint=vec3(.052,.364,1.);
  if(category==11.)tint=vec3(.014,1.,.384);
  if(category==12.)tint=vec3(1.,.924,.758);
  if(category==13.)tint=vec3(1.,.036,.009);
  if(category>=14.)tint=vec3(1.,.535,.023);
  if(category>=6.&&category<10.){
    float slope=atan(-p.y,max(1.,dot(p.xz,strip.zw)));
    tint=mix(vec3(1.,.032,.013),vec3(1.,.954,.845),step(.049+.0035*(category-6.),slope));
  }
  float bias=category>=5.?1.:category==0.?.35:.69;
  fade=(.54+.68*dusk+.34*rain)*bias/(1.+distance*.00048)*(1.-smoothstep(2200.,7000.,distance))*exp(-distance/visibility);
  if(category>=10.)fade*=.33+.91*dusk;
  if(category==13.)fade*=runwayBusy*2.8*(1.-smoothstep(320.,1100.,distance));
  if(category>=14.)fade*=2.3*(.08+.92*step(.0,sin(time*4.6)*(category==14.?1.:-1.)))*(1.-smoothstep(510.,1370.,distance));
  if(taxi){
    // Approximate the 20 m spacing projected into the image plane.
    // A grazing view sees many lamps in the same pixel, unlike a side view.
    float alignment=dot(p.xz,strip.zw)/max(1.,distance);
    float gap=10.*viewport.y*sqrt(max(0.,1.-alignment*alignment))/(max(1.,rel.z)*lens.y);
    float exposure=mix(.09,.72,clamp(gap*.38,0.,1.));
    fade*=mix(1.,exposure,smoothstep(65.,210.,distance));
    fade*=1.-.91*smoothstep(470.,2200.,distance);
  }
  if(category>=5. && category<10. && dot(p.xz,strip.zw)<0.)fade=0.;
}`
const fragment = `
in vec3 tint;
in float fade,diameter,category;
out vec4 frag;
void main(){
  float r=length(gl_PointCoord-.5)*2.;
  float core=1.-smoothstep(diameter*.55,diameter*1.65,r);
  float glow=max(0.,exp(-4.45*r)-.012);
  frag=vec4(tint*(core*1.7+glow*.63),fade);
}`

function paintedStands(gl) {
  const c = document.createElement('canvas')
  c.width = 512
  c.height = 640
  const ctx = c.getContext('2d')
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = '900 124px Arial'
  for (let i = 0; i < 8; i++) {
    const x = (i % 2) * 256 + 128,
      y = Math.floor(i / 2) * 160 + 80
    ctx.fillStyle = '#0a0a0a'
    ctx.fillRect(x - 122, y - 74, 244, 148)
    ctx.fillStyle = '#fff'
    ctx.fillRect(x - 116, y - 68, 232, 136)
    ctx.fillStyle = '#080808'
    ctx.fillText((i > 3 ? 'S' : 'E') + (5 + (i % 4)), x, y + 6, 218)
  }
  return texture(gl, c)
}
export class FieldLights {
  constructor(gl, lowPower = false) {
    this.gl = gl
    this.lowPower = lowPower
    this.ready = false
    this.equipment = null
    this.pavement = null
    this.shader = null
    this.detail = null
    this.vao = null
    this.buffer = null
    this.board = null
    this.traffic = null
    this._pavementU = {}
    this._offset2 = new Float32Array(2)
    this._stripPos = [0, 0, 0]
    this._pavementTiles = []
    if (!lowPower) this.init()
  }
  init() {
    if (this.ready) return
    this.ready = true
    const gl = this.gl
    this.equipment = new ApronEquipment(gl)
    this.pavement = program(
      gl,
      viewGLSL +
        `
    invariant gl_Position;
    layout(location=0) in vec3 point;
    uniform vec2 offset;
    out vec3 rel;
    void main(){rel=point+vec3(offset.x,0.,offset.y)-eye;rel.y-=dot(rel.xz,rel.xz)/12742000.;gl_Position=project(rel,1.,99000.);}`,
      viewGLSL +
        groundLightGLSL +
        materialsGLSL +
        pavementFunctions +
        apronGLSL +
        `
    in vec3 rel;
    out vec4 frag;
    void main(){
      vec2 delta=rel.xz+eye.xz-strip.xy;
      vec2 st=vec2(dot(delta,vec2(-strip.w,strip.z)),dot(delta,strip.zw));
      float d=length(rel);
      frag=apronSurface(st,rel+eye,clamp(.0006*d,.008,1.1),d,normalize(rel),cloudShade(rel+eye));
    }`,
    )
    this.shader = program(gl, vertex, fragment)
    this.vao = gl.createVertexArray()
    this.buffer = gl.createBuffer()
    this.detail = new FieldDetail(gl, this.buffer)
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0)
    gl.bindVertexArray(null)
  }
  draw(world, cam, uniforms, fieldTraffic) {
    const strip = world.runway,
      gl = this.gl
    if (Math.hypot(cam.pos[0] - strip.x, cam.pos[2] - strip.z) > strip.length + 7100) return
    if (!this.ready) this.init()
    if (strip !== this.strip) {
      this.strip = strip
      this.list = lightsFor(strip)
      this.plan = apronPlan(strip)
      if (this.plan)
        for (const { a, b, kind, height } of this.plan.lights) {
          const [x, z] = localPosition(strip, a, b)
          this.list.push({ x, z, kind, height })
        }
      this.bufferData = new Float32Array(4 * this.list.length)
      this.loaded = -1
      this.next = 0
    }
    const now = performance.now()
    if (now > this.next && this.loaded !== world.loaded) {
      this.next = now + 720
      this.loaded = world.loaded
      this.count = 0
      for (const lamp of this.list) {
        const ground = world.elevation([lamp.x, 0, lamp.z])
        if (!ground || ground.z < 10) continue
        this.bufferData.set([lamp.x, ground.h + lamp.height, lamp.z, lamp.kind], this.count++ * 4)
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
      gl.bufferData(gl.ARRAY_BUFFER, this.bufferData, gl.DYNAMIC_DRAW)
    }
    if (!this.count) return
    this.runwayBusy = +(
      !!fieldTraffic?.enabled &&
      fieldTraffic.strip === strip &&
      !!(fieldTraffic.reserved || fieldTraffic.crossing || fieldTraffic.departure?.runway)
    )
    if (this.plan) {
      const tiles = this._pavementTiles
      tiles.length = 0
      for (const t of world.drawList) {
        if (
          Math.hypot(t.x0 + t.w * 0.5 - strip.x, t.z0 + t.h * 0.5 - strip.z) <=
          2140 + 0.5 * Math.hypot(t.w, t.h)
        )
          tiles.push(t)
      }
      if (tiles.length) {
        this.board ??= paintedStands(gl)
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, this.board)
        const pu = Object.assign(this._pavementU, uniforms)
        pu.standBoards = 0
        pu.runwayBusy = this.runwayBusy
        pu.jetParked = +!fieldTraffic?.enabled
        this.pavement.use(pu)
        gl.enable(gl.BLEND)
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
        gl.depthMask(false)
        gl.depthFunc(gl.LEQUAL)
        gl.enable(gl.POLYGON_OFFSET_FILL)
        gl.polygonOffset(-1, -2)
        const off = this._offset2
        for (let i = 0; i < tiles.length; i++) {
          const t = tiles[i]
          off[0] = t.x0
          off[1] = t.z0
          this.pavement.set('offset', off)
          t.gpu.draw(0, t.terrain.count)
        }
        tiles.length = 0
        gl.disable(gl.POLYGON_OFFSET_FILL)
        gl.depthFunc(gl.LESS)
        gl.depthMask(true)
        gl.disable(gl.BLEND)
      }
      this.equipment.draw(world, this.plan, uniforms, fieldTraffic)
    } else {
      this.equipment.drawWindsocks(world, runwayWindsocks(strip), uniforms)
    }
    this.fieldTraffic = fieldTraffic
    if (fieldTraffic?.enabled && fieldTraffic.strip === strip) {
      this.traffic ??= new FieldTrafficDraw(gl)
      this.traffic.draw(world, uniforms, fieldTraffic)
    }
    const sp = this._stripPos
    sp[0] = strip.x
    sp[1] = 0
    sp[2] = strip.z
    const stripH = world.elevation(sp)?.h ?? 0
    if (!(uniforms.lowPower > 0.5 && cam.pos[1] - stripH > 160))
      this.detail.draw(world, cam, uniforms, this.count)
    this.shader.use(uniforms)
    this.shader.set('runwayBusy', this.runwayBusy)
    gl.bindVertexArray(this.vao)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE)
    gl.depthMask(false)
    gl.drawArrays(gl.POINTS, 0, this.count)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
  }
}
