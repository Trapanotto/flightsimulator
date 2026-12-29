import { Skydiver } from '../flight/skydiver.js'
import { Parachute } from '../flight/parachute.js'
import { program } from '../engine/gl.js'
import { skyFillGLSL } from '../engine/environment.js'
import { materialsGLSL } from '../engine/materials.js'
import { steadyView } from '../engine/camera-response.js'
import { Shape } from './aircraft.js'
import { createLounge, drawLounge } from './tbm-cabin.js'
import { PI, basis, cameraMatrix, modelMatrix, add, dot, mul } from '../engine/math.js'

const vert = `
layout(location=0) in vec3 point;
layout(location=1) in vec3 normal;
layout(location=2) in vec4 paint;
layout(location=3) in vec2 coords;
uniform mat3 view,rotation;
uniform vec3 offset;
uniform vec2 lens;
uniform float inflation;
out vec3 N,P,localPoint;
flat out vec4 albedo;
out vec2 uv;
void main(){
  vec3 v=point;

  localPoint=v;
  P=rotation*v+offset;
  vec3 p=view*P;
  gl_Position=vec4(p.xy/lens,1.000175*p.z-.070006,p.z);
  if(inflation < -1.5) gl_Position=vec4(p.xy/lens, ((400.+.035)*p.z-2.*.035*400.)/(400.-.035),p.z);
  N=rotation*normal;
  albedo=paint;uv=coords;
}`
const frag = `
uniform float brightness;
uniform vec3 sun;
uniform sampler2D instruments;
in vec3 N,P,localPoint;
uniform vec3 room;
flat in vec4 albedo;
in vec2 uv;
out vec4 frag;
uniform float light,warmth;
uniform mat3 airframe;
${skyFillGLSL}${materialsGLSL}
void main(){
  if(room.x<-.5){
    // Clip the lining to the pressure vessel when looking in from outside.
    vec2 q=vec2(localPoint.x,(localPoint.y-.22)*.822);
    float radius=.715-.151*smoothstep(.61,1.91,localPoint.z)-.048*smoothstep(.96,1.67,-localPoint.z);
    if(length(q)>radius)discard;
  }
  vec3 n=normalize(N),dir=normalize(P);
  if(dot(dir,n)>0.)n=-n;
  float l=max(0.,dot(n,sun));
  float edge=pow(1.-abs(dot(n,dir)),4.);
  float sheen=pow(max(0.,dot(reflect(dir,n),sun)),42.);
  vec3 weave=fract(floor(localPoint*847.)*vec3(.113,.093,.107));
  weave+=dot(weave,weave.zxy+31.12);
  float fabric=fract((weave.x+weave.y)*weave.z);
  vec3 color=albedo.rgb*(.32+.38*brightness+.16*n.y+.23*l*brightness)*(.98+.042*fabric);
  if(environmentPower<.5)color+=vec3(.81,.92,1.)*(.083*edge+.064*sheen);
  if(room.x>.1){
    vec3 q=localPoint;
    float side=abs(q.x);
    float level=q.y/room.y;
    float row=fract((q.z-.4)/room.z);
    float gap=abs(row-.5);
    float window=exp(-12.*gap*gap-13.*(level-.61)*(level-.61));
    float lateral=smoothstep(.24,1.,side/room.x);
    float lamp=exp(-7.*abs(side-(room.x-.66)))*smoothstep(.31,.87,level);
    float cove=exp(-7.*abs(side-room.x*.5))*smoothstep(.8,1.,level);
    float beam=exp(-64.*pow(abs(fract((q.z-.17+q.x*.32)/room.z)-.5),2.));
    float sunlight=beam*(1.-smoothstep(.55,.82,level))*smoothstep(.12,.49,side)*max(.0,sun.x*sign(q.x));
    float ao=.65+.35*smoothstep(.0,.26,level);
    ao*=1.-.44*(1.-smoothstep(.26,.55,level))*smoothstep(.21,.43,side);
    color*=ao*(.68+.29*smoothstep(.0,.8,level));
    color+=albedo.rgb*vec3(.76,.88,1.)*brightness*window*(.19+.53*lateral);
    color+=vec3(1.,.77,.54)*(.25*lamp+.38*sunlight)*brightness;
    color+=vec3(.31,.54,.94)*cove*.57;
    float thread=sin(q.x*548.+q.z*192.)*sin(q.y*610.-q.z*270.);
    float weaveFade=1.-smoothstep(.001,.006,length(fwidth(q)));
    if(albedo.b<.41){
      color*=1.+weaveFade*(.121*thread+.116*(fabric-.5));
      color+=vec3(.12,.15,.19)*edge*brightness;
    }
    if(level<.009) color+=vec3(.047,.069,.101)*(.32+fabric)*exp(-11.*side*side);

  }
  if(environmentPower>.5){
    // Daylight enters through the windows only: scale the probe by the share
    // of glass and let trim, leather and carpet keep their own gloss.
    bool metal=albedo.a==3.;
    float soft=step(albedo.b,.41);
    float rough=metal?.3:soft>.5?.62:.5;
    vec4 r=relief(localPoint,n,metal?1.:soft>.5?2.:3.,metal?2.:3.4);
    vec3 facing=normalize(n+(metal?.1:.3)*r.xyz);
    rough=clamp(steadyRoughness(facing,rough*(1.+r.w)),.08,1.);
    vec3 f0=metal?albedo.rgb*albedo.rgb:vec3(.04);
    vec2 ab=splitSum(clamp(-dot(facing,dir),.03,1.),rough);
    vec3 mirror=airframe*reflect(dir,facing);
    float glass=room.x>.1?.16+.3*smoothstep(-.1,.5,1.-abs(reflect(dir,facing).y)):.42;
    color*=1.+.5*dot(r.xyz,vec3(.4,.8,.3));
    if(metal)color*=.35;
    color=sqrt(color*color+(f0*ab.x+ab.y)*surroundings(mirror,rough)*glass);
  }else if(albedo.a==3.)color+=vec3(.42,.47,.54)*(.38*edge+.92*sheen);
  if(albedo.a==1.)color=albedo.rgb;
  if(albedo.a==2.)color=texture(instruments,uv).rgb;
  frag=vec4(color,1.);
}`
const slate = [0.096, 0.128, 0.177],
  navy = [0.074, 0.149, 0.235],
  seatBlue = [0.115, 0.246, 0.353],
  leather = [0.14, 0.151, 0.168],
  edge = [0.51, 0.563, 0.601, 3],
  white = [0.902, 0.889, 0.847],
  trim = [0.697, 0.737, 0.768],
  dark = [0.041, 0.055, 0.076],
  red = [0.842, 0.068, 0.106],
  strip = [1, 0.845, 0.586, 1],
  cool = [0.41, 0.76, 1, 1]
function block(m, o, w, h, d, color) {
  const size = [w, h, d]
  for (let k = 0; k < 3; k++)
    for (const side of [-1, 1]) {
      m.surface(
        1,
        1,
        (u, v) => {
          const p = o.slice(),
            a = (k + 1) % 3,
            b = (k + 2) % 3
          p[k] += (side * size[k]) / 2
          p[a] += (u - 0.5) * size[a]
          p[b] += (v - 0.5) * size[b]
          return p
        },
        color,
      )
    }
}
function cabin(gl, c) {
  const m = new Shape()
  const { width: w, height: h, end: e, pitch, seatWidth: sw } = c
  const box = (...args) => block(m, ...args)
  const front = -1.28,
    back = e + 0.34
  const length = back - front,
    mid = (front + back) / 2
  const wall = c.compact ? leather : white
  box([0, -0.05, mid], w * 2 + 0.16, 0.1, length, slate)
  box([0, h + 0.063, mid], 1.6 * w, 0.13, length, wall)
  if (!c.compact) {
    for (const sign of [-1, 1]) {
      box([sign * w * 0.48, h - 0.036, mid], 0.091, 0.082, length, trim)
      box([sign * w * 0.45, h - 0.078, mid], 0.021, 0.015, length, cool)
      box([sign * w * 0.39, h - 0.022, mid], 0.029, 0.044, length, strip)
    }
    for (let i = 0; i < c.rows; i++) {
      const z = 0.4 + pitch * (i + 0.5)
      box([0, h - 0.006, z - pitch * 0.5], 0.86 * w, 0.014, 0.006, trim)
      if (i % 3 === 0) {
        box([0, h - 0.019, z], 0.234, 0.023, 0.141, trim)
        box([0, h - 0.032, z], 0.18, 0.008, 0.076, strip)
      }
    }
  }
  box([0, h * 0.5, back], 2 * w, h, 0.08, wall)
  box([0, h * 0.455, back - 0.057], w * 0.71, h * 0.87, 0.04, trim)
  box([0, h * 0.455, back - 0.08], w * 0.66, h * 0.84, 0.035, wall)
  box([0, h * 0.72, back - 0.105], w * 0.37, 0.102, 0.023, slate)
  for (let k = -1; k <= 1; k++) box([k * w * 0.075, h * 0.72, back - 0.12], 0.02, 0.055, 0.008, cool)
  box([w * 0.19, h * 0.43, back - 0.109], 0.115, 0.026, 0.044, edge)
  box([0, h * 0.257, front], w * 2, h * 0.515, 0.12, slate)
  box([0, h * 0.527, front], w * 2, 0.05, 0.34, dark)
  box([0, h * 0.981, front], w * 2, 0.075, 0.26, slate)
  const span = Math.min(w * 1.76, 1.72)
  m.surface(
    1,
    1,
    (u, v) => [(u - 0.5) * span, h * 0.493 - v * span * 0.365, front + 0.068],
    [1, 1, 1, 2],
    (u, v) => [u * 2048, v * 2048],
  )
  for (const side of [-1, 1]) {
    const x = w * side
    box([x * 0.976, h * 0.732, front], 0.06, 0.58 * h, 0.088, dark)
    box([side * (c.compact ? 0.19 : 0.296), 0.005, mid], 0.038, 0.009, length, edge)
    box([side * (c.compact ? 0.18 : 0.275), 0.008, mid], 0.008, 0.008, length, cool)
    const start = 0.4,
      stop = start + pitch * c.rows
    box([x, h * 0.5, (start + front) / 2], 0.09, h, start - front, wall)
    box([x, h * 0.5, (stop + back) / 2], 0.09, h, back - stop, wall)
    box([x, h * 0.211, mid], 0.11, h * 0.422, length, wall)
    box([x * 0.986, h * 0.398, mid], 0.13, 0.042, length, edge)
    box([x, h * 0.894, mid], 0.11, h * 0.214, length, wall)
    box([x * 0.784, h * 0.962, mid], 0.24, 0.1, length, trim)
    box([x * 0.701, h * 0.953, mid], 0.046, 0.033, length, strip)
    const y = h * 0.606
    for (let row = 0; row < c.rows; row++) {
      const z = start + (row + 0.5) * pitch
      // Real cutouts in the sidewall leave the streamed landscape visible.
      const border = (u, v) => {
        const a = 2 * PI * u,
          sy = Math.sin(a),
          sz = Math.cos(a)
        const f = 1 / Math.max(Math.abs(sy), Math.abs(sz))
        return [
          x - 0.046 * side,
          y + sy * ((1 - v) * h * 0.121 + v * h * 0.186 * f),
          z + sz * ((1 - v) * 0.174 + v * pitch * 0.502 * f),
        ]
      }
      m.surface(32, 1, border, wall)
      m.surface(
        32,
        12,
        (u, v) => {
          const p = border(u, 0),
            b = 2 * PI * v
          return add(p, [
            -side * 0.024 * Math.cos(b),
            0.024 * Math.sin(b) * Math.sin(u * 2 * PI),
            0.024 * Math.sin(b) * Math.cos(u * 2 * PI),
          ])
        },
        trim,
      )
      if (!c.compact) {
        box([side * (w - 0.355), h - 0.139, z], 0.81, 0.266, pitch - 0.008, trim)
        box([side * (w - 0.76), h - 0.13, z], 0.039, 0.213, pitch - 0.022, white)
        box([side * (w - 0.786), h - 0.158, z], 0.015, 0.032, 0.182, leather)
        box([side * (w - 0.6), h - 0.285, z], 0.051, 0.012, 0.5, strip)
        for (const offset of [-0.146, 0, 0.146]) {
          m.oval([side * (w - 0.429), h - 0.28, z + offset], [0.049, 0.011, 0.049], slate, 10)
          m.oval([side * (w - 0.429), h - 0.292, z + offset], [0.033, 0.013, 0.033], edge, 10)
        }
      }
    }
  }
  for (let row = 0; row < c.rows; row++) {
    const z = 0.73 + row * pitch
    const hSeat = Math.min(h * 0.636, 1.183)
    for (const side of c.compact ? [1] : [-1, 1])
      for (let k = 0; k < c.seats; k++) {
        const x = side * (c.compact ? w * 0.56 : 0.31 + sw * (k + 0.5))
        const seat = c.compact ? leather : row % 3 === 1 ? seatBlue : navy
        box([x, 0.225, z], sw * 0.53, 0.406, 0.25, slate)
        box([x, 0.407, z], sw * 0.94, 0.116, 0.44, seat)
        // Padded seat centre with two raised thigh bolsters. Belt webbing
        // lies over the cushion, with an inset clasp and release button.
        m.oval([x, 0.453, z], [sw * 0.436, 0.038, 0.221], seat, 12)
        for (const sign of [-1, 1]) {
          m.oval([x + sign * sw * 0.367, 0.464, z], [sw * 0.083, 0.044, 0.207], seat, 10)
          m.surface(
            7,
            1,
            (u, v) => [
              x + sign * sw * (0.39 - 0.356 * u),
              0.491 + 0.024 * (1 - u) + 0.008 * Math.sin(PI * u),
              z + 0.053 - 0.127 * u + 0.049 * v,
            ],
            leather,
          )
          m.tube(
            [x + sign * sw * 0.286, 0.526, z + 0.127],
            [x + sign * sw * 0.286, hSeat - 0.225, z + 0.127],
            0.0033,
            trim,
            0.0033,
            6,
          )
        }
        box([x, 0.499, z - 0.048], 0.082, 0.018, 0.063, edge)
        box([x, 0.51, z - 0.049], 0.061, 0.007, 0.047, leather)
        box([x + 0.014, 0.515, z - 0.049], 0.018, 0.005, 0.039, red)
        box([x, (0.423 + hSeat) * 0.5, z + 0.184], sw * 0.94, hSeat - 0.423, 0.099, seat)
        m.oval([x, hSeat - 0.023, z + 0.173], [sw * 0.466, 0.113, 0.09], seat, 14)
        box([x, hSeat - 0.107, z + 0.192], sw * 0.882, 0.162, 0.123, seat)
        box([x, hSeat - 0.104, z + 0.114], sw * 0.59, 0.179, 0.029, trim)
        box([x, hSeat - 0.133, z + 0.095], sw * 0.18, 0.011, 0.009, red)
        box([x, hSeat - 0.137, z + 0.09], sw * 0.061, 0.028, 0.009, white)
        for (const sign of [-1, 1]) {
          box(
            [x + sign * sw * 0.362, (hSeat + 0.434) * 0.5, z + 0.132],
            0.005,
            hSeat - 0.502,
            0.013,
            trim,
          )
          box([x + sign * sw * 0.428, 0.459, z], 0.037, 0.033, 0.346, leather)
        }
        box([x, hSeat - 0.032, z + 0.261], sw * 0.59, 0.075, 0.012, trim)
        box([x, hSeat - 0.025, z + 0.271], sw * 0.228, 0.012, 0.01, red)
        for (const sign of [-1, 1]) {
          box([x + sign * sw * 0.463, 0.552, z + 0.074], 0.032, 0.186, 0.082, edge)
          box([x + sign * sw * 0.463, 0.645, z + 0.01], 0.05, 0.058, 0.383, slate)
        }
        if (!c.compact) {
          box([x, hSeat * 0.765, z + 0.243], sw * 0.738, 0.172, 0.028, dark)
          box([x, hSeat * 0.765, z + 0.26], sw * 0.64, 0.126, 0.014, [0.12, 0.246, 0.349])
          box([x, hSeat * 0.76, z + 0.269], sw * 0.295, 0.01, 0.007, cool)
          box([x, hSeat * 0.53, z + 0.246], sw * 0.782, 0.228, 0.021, trim)
          box([x, hSeat * 0.59, z + 0.266], sw * 0.232, 0.033, 0.021, slate)
          box([x, hSeat * 0.459, z + 0.262], sw * 0.626, 0.073, 0.011, leather)
          box([x, hSeat * 0.489, z + 0.267], sw * 0.62, 0.012, 0.014, edge)
          for (let i = 0; i < 3; i++)
            box(
              [x - 0.066 + i * 0.057, hSeat * 0.502, z + 0.26],
              0.052,
              0.038 + 0.012 * i,
              0.005,
              i === 1 ? seatBlue : white,
            )
        }
      }
  }
  return m.build(gl)
}
export class Interior {
  constructor(gl) {
    this.gl = gl
    this.shader = program(gl, vert, frag)
    this.body = new Skydiver(gl)
    this.canopy = new Parachute(gl)
    this.lounge = null
    this._interiorU = {}
  }
  draw(app, cam, uniforms, dir, cockpit, ts) {
    const person = app.walk
    if (person && person.kind !== 'jump' && app.spec.id === 'sport') {
      return cockpit.draw(app, uniforms, dir, ts, cam)
    }
    if (person && person.kind !== 'jump' && app.spec.id === 'falcon') {
      this.lounge ??= createLounge(this.gl, Shape, block)
      drawLounge(this.gl, this.shader, this.lounge, app, cam, uniforms, dir)
      if (app.flight.cabinView) cockpit.draw(app, uniforms, dir, ts, cam)
      return
    }
    if (!person || person.kind === 'walk' || person.landed) return
    const inside = person.kind === 'cabin'
    const { gl, shader } = this
    if (inside && this.id !== app.spec.id) {
      this.cabin?.dispose()
      this.cabin = cabin(gl, person)
      this.id = app.spec.id
    }
    if (inside) cockpit.refresh(app, ts)
    if (!uniforms.reflectionPass) gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.enable(gl.DEPTH_TEST)
    if (!inside) {
      const anchors = this.body.draw(person, cam, uniforms)
      if (person.inflation > 0.001) this.canopy.draw(person, cam, uniforms, anchors)
      return
    }
    const lens = [cam.tan * cam.aspect, cam.tan]
    const iu = Object.assign(this._interiorU, uniforms)
    iu.view = steadyView(cameraMatrix(person.local), lens, uniforms)
    iu.airframe = modelMatrix(dir)
    iu.rotation = modelMatrix(basis(0))
    iu.offset = mul(person.pos, -1)
    iu.lens = lens
    iu.instruments = 0
    iu.sun = [dot(uniforms.sun, dir.r), dot(uniforms.sun, dir.u), -dot(uniforms.sun, dir.f)]
    iu.room = [person.width, person.height, person.pitch]
    iu.brightness = uniforms.light
    iu.time = uniforms.time
    iu.inflation = -1
    shader.use(iu)
    this.cabin.draw()
  }
}
