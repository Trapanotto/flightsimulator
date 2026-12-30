import { Lounge } from './lounge.js'
import { Crew } from './crew.js'
import { localPosition } from './apron.js'
import { fleet } from '../flight/data.js'
import { markingsGLSL } from '../aircraft/markings.js'
import { gearLayout } from '../aircraft/undercarriage.js'
import { Shape, createPlane } from '../aircraft/aircraft.js'
import { program, texture } from '../engine/gl.js'
import { viewGLSL } from '../engine/sky-core.js'
import { materialsGLSL } from '../engine/materials.js'

const metal = [0.376, 0.397, 0.441],
  black = [0.038, 0.046, 0.052],
  glass = [0.107, 0.187, 0.214],
  white = [0.95, 0.93, 0.89],
  amber = [1, 0.55, 0.018, 2]
function box(g, x, y, z, w, h, d, color) {
  const size = [w, h, d],
    p = [x, y, z]
  for (let i = 0; i < 3; i++)
    for (const k of [-0.5, 0.5]) {
      g.surface(
        1,
        1,
        (u, v) => p.map((n, j) => n + size[j] * [k, u - 0.5, v - 0.5][(j - i + 3) % 3]),
        color,
      )
    }
}
// Use the distant airframe with the same wing markings and wheel layout.
function parked(gl, id, reg) {
  const spec = { ...fleet.find((a) => a.id === id), reg }
  const frame = createPlane(gl, spec, true),
    wheels = new Shape()
  const { r, x, z, nose } = gearLayout(spec)
  for (const side of [-1, 0, 1]) {
    const h = side ? r : nose
    const pos = [x * side, h - spec.clearance, side ? z : -spec.length * 0.255]
    wheels.tube(pos, [pos[0], -0.23, pos[2]], h * 0.24, metal)
    wheels.oval(pos, [h * 0.62, h, h], black, 12)
  }
  if (id === 'sport') {
    const front = -spec.length * 0.49
    wheels.tube([-0.612, -0.674, front], [0.612, 0.674, front], 0.049, black)
  }
  return { ...frame, wheels: wheels.build(gl), h: spec.clearance }
}
function models(gl) {
  const sign = new Shape(),
    mast = new Shape(),
    car = new Shape(),
    cart = new Shape(),
    hitch = new Shape()
  box(sign, 0, 0.68, 0, 3.3, 0.88, 0.19, black)
  for (const s of [-1, 1]) {
    sign.tube([s * 1.24, -0.28, 0], [s * 1.24, 0.31, 0], 0.064, metal)
    sign.surface(
      1,
      1,
      (u, v) => [(u - 0.5) * 3.2 * s, 1.06 - v * 0.76, 0.103 * s],
      [1, 1, 1, 1],
      (u, v) => [u * 2048, v * 2048],
    )
  }
  mast.tube([0, -0.46, 0], [0, 8, 0], 0.17, metal, 0.078)
  box(mast, 0, 0.37, 0, 0.48, 1, 0.48, black)
  box(mast, 0, 7.59, 0, 1.74, 0.11, 0.18, metal)
  for (const x of [-0.59, 0, 0.59]) {
    box(mast, x, 7.87, 0, 0.51, 0.46, 0.32, black)
    box(mast, x, 7.87, 0.18, 0.46, 0.38, 0.04, [1, 0.94, 0.81, 3])
  }
  box(car, 0, 0.52, 0, 1.75, 0.66, 3.15, white)
  box(car, 0, 0.44, 0, 1.86, 0.23, 3.2, amber)
  box(car, 0, 1.14, -0.56, 1.57, 0.83, 1.53, glass)
  box(car, 0, 1.58, -0.56, 1.7, 0.12, 1.62, white)
  box(car, 0, 1.69, -0.56, 0.58, 0.12, 0.26, amber)
  box(car, 0, 0.54, -1.59, 0.87, 0.41, 0.03, black)
  box(cart, 0, 0.38, 0, 1.46, 0.22, 2.36, metal)
  box(cart, 0, 1.12, 0, 1.37, 1.28, 2.2, [0.411, 0.482, 0.57])
  box(cart, 0, 1.13, 0, 1.386, 0.23, 2.21, white)
  cart.tube([0, 0.34, -2.02], [0, 0.34, -0.97], 0.056, black)
  for (const s of [-1, 1]) {
    box(car, s * 0.75, 1.16, -0.56, 0.083, 0.81, 0.082, white)
    box(car, s * 0.64, 0.63, -1.59, 0.27, 0.14, 0.06, [1, 0.89, 0.72, 3])
    for (const j of [-1, 1]) {
      box(car, s * 0.76, 1.16, -0.56 + j * 0.75, 0.083, 0.81, 0.082, white)
      box(cart, s * 0.687, 1.12, j * 1.09, 0.073, 1.31, 0.076, metal)
      for (const g of [car, cart]) {
        const t = g === car ? 1 : 0.78
        g.tube(
          [s * 0.621 * t, 0.314 * t, j * t],
          [s * 0.91 * t, 0.314 * t, j * t],
          0.315 * t,
          black,
          0.315 * t,
          18,
        )
        for (const rim of [0.621, 0.91]) {
          g.tube(
            [s * rim * t, 0.314 * t, j * t],
            [s * (rim + 0.0003) * t, 0.314 * t, j * t],
            0.315 * t,
            black,
            0,
            18,
          )
        }
        g.oval([s * 0.91 * t, 0.314 * t, j * t], [0.037, 0.221 * t, 0.221 * t], black, 10)
        for (let dot = 0; dot < 5; dot++) {
          const theta = dot * Math.PI * 0.4
          g.oval(
            [s * 0.959 * t, t * (0.314 + 0.072 * Math.sin(theta)), j * t + t * 0.072 * Math.cos(theta)],
            [0.011, 0.013, 0.013],
            black,
            6,
          )
        }
        g.oval([s * 0.942 * t, 0.314 * t, j * t], [0.015, 0.119 * t, 0.119 * t], metal, 10)
      }
    }
  }
  // Yellow towbar remains on the tug as it reverses into bay 6.
  const yellow = [0.97, 0.69, 0.085]
  hitch.tube([0, 0.39, -1.58], [0, 0.28, -4.4], 0.073, yellow)
  hitch.tube([0, 0.38, -1.71], [0, 0.36, -1.93], 0.079, black)
  for (const side of [-1, 1]) {
    hitch.tube([0, 0.28, -4.37], [side * 0.17, 0.25, -4.55], 0.043, metal)
    hitch.tube([side * 0.17, 0.25, -4.55], [side * 0.17, 0.22, -4.78], 0.043, yellow)
    hitch.oval([side * 0.17, 0.22, -4.78], [0.06, 0.08, 0.08], metal, 10)
  }
  const sock = new Shape()
  // Five bands on a continuous, open sleeve. The vertex shader rotates the
  // hoop and the guy lines together, and bends the tail in the wind.
  const orange = [0.994, 0.189, 0.045]
  const enamel = [0.976, 0.972, 0.913]
  box(sock, 0, 0.11, 0, 1.12, 0.48, 1.12, metal)
  for (let i = 0; i < 8; i++)
    sock.tube(
      [0, i * 0.88, 0],
      [0, (i + 1) * 0.88, 0],
      0.084 - i * 0.004,
      i % 2 ? orange : enamel,
      0.08 - i * 0.004,
    )
  sock.tube([0, 7.04, 0], [0, 7.65, 0], 0.037, metal)
  sock.oval([0, 7.67, 0], [0.126, 0.133, 0.126], [1, 0.118, 0.041, 3], 10)
  const rim = (t) => [0.5, 7.05 + 0.46 * Math.cos(t), 0.46 * Math.sin(t)]
  for (let i = 0; i < 20; i++) {
    const t = (i * Math.PI) / 10
    sock.tube(rim(t), rim(t + Math.PI / 10), 0.024, metal, 0.024, 5)
    if (i % 5 === 0) sock.tube([0, 7.04, 0], rim(t), 0.014, black, 0.014, 4)
  }
  for (let i = 0; i < 5; i++) {
    sock.surface(
      5,
      16,
      (u, v) => {
        const t = (i + u) / 5,
          a = 2 * Math.PI * v
        const r = 0.46 - 0.244 * t
        return [0.5 + t * 3.86, 7.05 + r * Math.cos(a), r * Math.sin(a)]
      },
      [...(i % 2 ? enamel : orange), 4],
    )
  }
  return [sign, mast, car, cart, hitch, sock].map((g) => g.build(gl))
}
function boards(gl, signs) {
  const c = document.createElement('canvas')
  c.width = 512
  c.height = 1024
  const ctx = c.getContext('2d')
  signs.forEach(({ label, arrow }, i) => {
    const y = i * 128
    ctx.fillStyle = '#ffca08'
    ctx.fillRect(0, y, 512, 128)
    ctx.fillStyle = '#131414'
    ctx.fillRect(4, y + 4, 148, 120)
    ctx.font = 'bold 85px Arial'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(arrow > 0 ? 'P  →' : '←  P', 335, y + 65)
    ctx.fillStyle = '#ffce0b'
    ctx.fillText(label, 79, y + 65)
  })
  return texture(gl, c)
}
export class ApronEquipment {
  constructor(gl) {
    this.gl = gl
    this.jet = null
    this.sport = null
    this.crew = new Crew(gl)
    this.lounge = new Lounge(gl)
    this._u = {}
    this._origin = new Float32Array(3)
    this._rot = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1])
    this._probe = new Float32Array(3)
    this.shader = program(
      gl,
      viewGLSL +
        `
 layout(location=0)in vec3 point;
 layout(location=1)in vec3 normal;
 layout(location=2)in vec4 paint;
 layout(location=3)in vec2 tex;
 uniform vec3 origin;
 uniform mat3 rot;
 uniform float row;
 uniform float stretch;
 out vec3 p,n,body;
 out vec2 uv;
 out vec4 material;
 void main(){
  vec3 position=point*vec3(1.,stretch,1.);
  vec3 norm=normal;
  if(paint.a==4. && row>=0.){
    float t=clamp((point.x-.5)/3.86,0.,1.);
    float speed=max(0.,windSpeed-3.);
    float lift=smoothstep(.0,8.,speed);
    float phase=time*(2.4+min(speed,16.)*.56)-t*9.;
    // Integrate the tangent of the sleeve rather than stretching its
    // endpoints. The mouth stays attached to the hoop even in still air.
    float angle=(1.-lift)*1.47*(1.-exp(-5.5*t))+.152*t+.153*sin(phase)*lift*t;
    vec2 arc=vec2(0.);
    for(int i=0;i<5;i++){
      float f=(float(i)+.5)*t*.2;
      float bend=(1.-lift)*1.47*(1.-exp(-5.5*f))+.152*f+.153*sin(phase+(t-f)*9.)*lift*f;
      arc+=vec2(cos(bend),-sin(bend));
    }
    float offset=point.y-7.05;
    position.xy=vec2(.5,7.05)+.772*t*arc+offset*vec2(sin(angle),cos(angle));
    position.z+=t*t*(.056+.155*lift)*sin(phase*.73+point.z);
    norm.xy=mat2(cos(angle),-sin(angle),sin(angle),cos(angle))*norm.xy;
  }
  p=origin-eye+rot*position;
  body=point;n=rot*norm;uv=tex;material=paint;
  gl_Position=project(p,1.,99000.);
 }`,
      viewGLSL +
        `
 ${markingsGLSL}
 ${materialsGLSL}
 uniform mat3 rot;
 uniform float row;
 uniform sampler2D board;
 in vec3 p,n,body;
 in vec2 uv;
 in vec4 material;
 out vec4 frag;
 void main(){
 vec3 normal=normalize(n);
 if(dot(normal,p)>0.)normal=-normal;
 vec3 col=material.rgb*light*(.54+.55*max(0.,dot(sun,normal)));
 if(row<0.){
   vec3 coat=round(material.a)==2.?insignia(board,body,uv):material.rgb;
 if(round(material.a)==2.&&uv.y<.25&&cockpitShape.x>.5&&windshield(body)<.015)coat=vec3(.037,.093,.15);
   col=coat*(light*(.54+.56*max(0.,dot(sun,normal)))+.125*dusk);
 }else{
 if(round(material.a)==1.)col=texture(board,vec2(uv.x,(row+uv.y)*.125)).rgb*(.74+.27*light);
 if(round(material.a)==2.)col+=material.rgb*(.47+.41*cos(time*11.));
 if(round(material.a)==3.)col+=material.rgb*(.33+dusk);
 if(round(material.a)==4.){
   float seam=abs(fract((body.x-.5)/.772+.5)-.5);
   col=material.rgb*(light*(.64+.52*abs(dot(sun,normal)))+.33*dusk);
   col*=1.-.16*(1.-smoothstep(.007,.013+fwidth(seam),seam));
 }
 }
 if(environmentPower>.5){
   float kind=round(material.a);
   bool plane=row<0.;
   bool pane=plane&&(kind==1.||(kind==2.&&uv.y<.25&&cockpitShape.x>.5&&windshield(body)<.015));
   bool cloth=!plane&&kind==4.;
   bool printed=!plane&&kind==1.;
   vec3 base=plane&&kind==2.?insignia(board,body,uv):printed?texture(board,vec2(uv.x,(row+uv.y)*.125)).rgb:material.rgb;
   if(cloth)base*=1.-.16*(1.-smoothstep(.007,.05,abs(fract((body.x-.5)/.772+.5)-.5)));
   float metal=float(plane&&kind==3.),rough=pane?.07:cloth?.92:plane&&kind==2.?.34:metal>.5?.28:.6;
   vec3 facing=grained(rot,body,normal,cloth?3.:0.,cloth?3.:.8,cloth?.3:.08,rough);
   Surface s=surfaceOf(pane?vec3(.03,.055,.085):base,facing,rough,metal,1.-.85*cloudShade(p+eye));
   s.coat=float(pane||(plane&&kind==2.));
   vec3 own=pbr(s,normalize(p));
   // Thin cloth also glows from behind.
   if(cloth)own=sqrt(own*own+base*base*sunEnergy()*.3*max(0.,-dot(sun,facing)));
   if(!plane&&kind==2.)own+=material.rgb*(.47+.41*cos(time*11.));
   if(!plane&&kind==3.)own+=material.rgb*(.33+dusk);
   if(printed)own+=base*.45*dusk;
   col=own+(plane?.125:.1)*dusk*base;
 }
 frag=vec4(atmosphere(col,p),1.);
 }`,
    )
  }
  drawWindsocks(world, socks, u) {
    const gl = this.gl,
      s = world.runway
    if (!s || !socks?.length) return
    if (!this.models) this.models = models(gl)
    const shader = this.shader
    const du = Object.assign(this._u, u)
    du.board = 0
    shader.use(du)
    const wind = Math.atan2(u.windAxis[1], u.windAxis[0])
    for (const m of socks) {
      const [x, z] = localPosition(s, m.a, m.b)
      this._probe[0] = x
      this._probe[1] = 0
      this._probe[2] = z
      const h = world.visibleSurface(this._probe)
      if (!h || h.z < 11 || Math.hypot(x - u.eye[0], z - u.eye[2]) > 2100) continue
      const hd = wind + 0.039 * Math.sin(u.time * 2.32 + m.a),
        t = Math.sin(hd),
        c = Math.cos(hd)
      this._origin[0] = x
      this._origin[1] = h.h
      this._origin[2] = z
      this._rot[0] = c
      this._rot[2] = t
      this._rot[6] = -t
      this._rot[8] = c
      shader.set('origin', this._origin)
      shader.set('row', 0)
      shader.set('rot', this._rot)
      shader.set('stretch', 1)
      this.models[5].draw()
    }
  }
  draw(world, plan, u, traffic) {
    const gl = this.gl,
      s = world.runway
    if (!this.models) this.models = models(gl)
    if (this.code !== s.code) {
      if (this.boards) gl.deleteTexture(this.boards)
      this.boards = boards(gl, plan.signs)
      this.code = s.code
    }
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.boards)
    const shader = this.shader
    const du = Object.assign(this._u, u)
    du.board = 0
    shader.use(du)
    const draw = (index, a, b, yaw = 0, row = 0, stretch = 1, plane = null) => {
      const [x, z] = localPosition(s, a, b)
      this._probe[0] = x
      this._probe[1] = 0
      this._probe[2] = z
      const h = world.visibleSurface(this._probe)
      if (!h || h.z < 11 || Math.hypot(x - u.eye[0], z - u.eye[2]) > 2100) return
      const hd = s.heading + yaw,
        t = Math.sin(hd),
        c = Math.cos(hd)
      this._origin[0] = x
      this._origin[1] = h.h + (plane?.h ?? 0)
      this._origin[2] = z
      this._rot[0] = c
      this._rot[2] = t
      this._rot[6] = -t
      this._rot[8] = c
      shader.set('origin', this._origin)
      shader.set('row', row)
      shader.set('rot', this._rot)
      shader.set('stretch', stretch)
      if (plane) {
        gl.bindTexture(gl.TEXTURE_2D, plane.tex)
        for (const key in plane.marks) shader.set(key, plane.marks[key])
        plane.body.draw()
        plane.wheels.draw()
      } else this.models[index].draw()
    }
    for (const [i, e] of plan.signs.entries()) draw(0, e.a, e.b, 0, i)
    const wind = Math.atan2(u.windAxis[1], u.windAxis[0])
    for (const m of plan.windsocks)
      draw(5, m.a, m.b, wind - s.heading + 0.039 * Math.sin(u.time * 2.32 + m.a))
    for (const m of plan.masts) draw(1, m.a, m.b, -Math.PI / 2, 0, plan.id === 1 ? 1.9 : 1)
    const active = !!traffic?.enabled
    if (active) {
      const { a, b, yaw } = traffic.departure.tug
      draw(2, a, b, yaw)
      draw(4, a, b, yaw)
    }
    for (const train of this.crew.update(world, plan, u, active)) {
      for (const [index, unit] of train.units.entries()) draw(index ? 3 : 2, unit.a, unit.b, unit.yaw)
    }
    const [tx, tz] = localPosition(s, plan.dock, -plan.width)
    if (Math.hypot(tx - u.eye[0], tz - u.eye[2]) < 1850) {
      if (!active) this.jet ??= parked(gl, 'jet', 'HB-SUN')
      this.sport ??= parked(gl, 'sport', 'HB-RIO')
      for (const i of active ? [3] : [1, 3]) {
        const point = plan.stands[i]
        draw(0, point.a, point.b, -Math.PI * 0.5, -1, 1, i === 1 ? this.jet : this.sport)
      }
    }
    this.lounge.draw(world, u, this.crew.guide)
    this.crew.draw(world, u)
  }
}
