import { markingsGLSL } from '../aircraft/markings.js'
import { program } from '../engine/gl.js'
import { viewGLSL } from '../engine/sky-core.js'
import { materialsGLSL } from '../engine/materials.js'
import { createPlane } from '../aircraft/aircraft.js'
import { sub, dot, modelMatrix } from '../engine/math.js'

// Both geometries share the terrain depth buffer and distance to the
// visible volume. Keep translucent wakes out of the water coverage channel.
const visibilityGLSL =
  viewGLSL +
  `
uniform vec2 viewport;
uniform sampler2D skyMap,rangeMap;
float transmission(float d){
 vec2 coord=gl_FragCoord.xy/viewport;
 vec4 range=texture(rangeMap,coord);
 vec2 bounds=(range.xy+range.zw/255.)*56000.;
 float back=max(bounds.x+185.,2.*bounds.y-bounds.x);
 return 1.-texture(skyMap,coord).a*smoothstep(bounds.x,back,d);
}`
const planeVertex =
  viewGLSL +
  `
layout(location=0) in vec3 point;
layout(location=1) in vec3 N;
layout(location=2) in vec4 material;
layout(location=3) in vec2 coords;
uniform vec3 offset;
uniform mat3 rotation;
out vec3 n,ray,airframe;
out vec4 paint;
out vec2 uv;
void main(){
 airframe=point;
 ray=rotation*point+offset;
 ray.y-=dot(ray.xz,ray.xz)/12742000.;
 n=rotation*N;
 paint=material;
 uv=coords;
 gl_Position=project(ray,1.,99000.);
}`
const planeFragment =
  visibilityGLSL +
  markingsGLSL +
  materialsGLSL +
  `
in vec3 n,ray,airframe;
in vec4 paint;
in vec2 uv;
uniform sampler2D skin;
uniform mat3 rotation;
uniform float phase;
out vec4 frag;
void main(){
 float d=length(ray);
 float seen=transmission(d)*(1.-smoothstep(8300.,12800.,d));
 if(seen<.01)discard;
 vec3 normal=normalize(n);
 if(dot(ray,normal)>0.)normal=-normal;
 vec3 base=round(paint.a)==2.?insignia(skin,airframe,uv):paint.rgb;
 if(round(paint.a)==2.&&uv.y<.25&&cockpitShape.x>.5&&windshield(airframe)<.015)base=vec3(.037,.093,.15);
 vec3 beam=reflect(normalize(ray),normal);
 float sunlit=max(dot(normal,sun),0.);
 vec3 col=base*(vec3(.43,.49,.57)+sunTint()*.74*sunlit)*light;
 col+=sunTint()*pow(max(0.,dot(sun,beam)),138.)*.96;
 if(environmentPower>.5){
  float kind=round(paint.a);
  bool pane=kind==1.||(kind==2.&&uv.y<.25&&cockpitShape.x>.5&&windshield(airframe)<.015);
  float metal=float(kind==3.),rough=pane?.08:kind==2.?.34:metal>.5?.3:.7;
  vec3 facing=grained(rotation,airframe,normal,metal>.5?1.:0.,.7,.08,rough);
  Surface s=surfaceOf(pane?vec3(.03,.06,.09):base,facing,rough,metal,1.-.8*cloudShade(ray+eye));
  s.coat=float(pane||kind==2.);
  col=pbr(s,normalize(ray));
 }
 if(round(paint.a)==5.)col+=vec3(2.,.12,.07)*step(.87,fract(time*.95+phase));
 if(round(paint.a)==7.)col+=paint.rgb;
 frag=vec4(atmosphere(col,ray),seen);
}`

// Each engine leaves a strip in world space. Its two edges face the
// observer. Drift, wake descent, expansion and curl vary with sample age.
const vaporVertex =
  viewGLSL +
  `
layout(location=0) in vec3 point;
layout(location=1) in vec3 tangent;
layout(location=2) in vec4 attrib;
uniform vec2 viewport;
uniform float seed,jet;
out vec3 ray;
out vec3 coords;
out float opacity;
void main(){
 float age=max(0.,time-attrib.x);
 float side=attrib.y;
 float travel=attrib.w;
 float width=(jet>.5?2.25:1.03)+sqrt(age)*1.77+age*1.02;
 float wind=windSpeed*age;
 vec3 p=point+vec3(wind,-min(age*1.74,90.)-age*.33,wind*.17);
 vec3 q=vec3(seed,travel*.00066,age*.0065);
 vec3 rotate=vec3(noise3(q),noise3(q+8.),noise3(q+17.))-.5;
 p+=rotate*width*.85;
 p.y-=dot(p.xz-eye.xz,p.xz-eye.xz)/12742000.;
 vec3 delta=p-eye;
 float dist=length(delta);
 vec3 across=cross(tangent,delta);
 across=across/max(.001,length(across));
 float blur=max(width,dist*lens.y*3.15/viewport.y);
 ray=delta+across*side*blur;
 coords=vec3(side,travel,age);
 opacity=attrib.z*width/blur*smoothstep(.045,.34,age)*(1.-smoothstep(48.,112.,age));
 opacity*=smoothstep(3.,13.,dist)*(1.-smoothstep(19500.,41500.,dist));
 gl_Position=project(ray,1.,99000.);
}`
const vaporFragment =
  visibilityGLSL +
  `
in vec3 ray,coords;
in float opacity;
uniform float seed;
out vec4 frag;
void main(){
 if(opacity<.002)discard;
 float d=length(ray);
 float age=coords.z;
 vec3 q=vec3(coords.y*.024,coords.x*1.6,age*.096+seed);
 float grain=noise3(q)*.56+noise3(q*2.53)*.29+noise3(q*6.03)*.15;
 grain=mix(grain,.51,smoothstep(1350.,7250.,d));
 float edge=abs(coords.x+(grain-.5)*.38);
 float core=exp(-edge*edge*5.6)*(1.-smoothstep(.69,1.,edge));
 float alpha=opacity*core*(.57+grain*.67)*transmission(d);
 alpha*=exp(-d*.78/visibility)/(1.+.012*age);
 vec3 base=mix(vec3(.745,.804,.907),vec3(1.08,1.065,1.04),grain+.37*core);
 base*=mix(vec3(1.),sunTint(),warmth*.71)*mix(1.,light,.65);
 frag=vec4(atmosphere(base,ray),min(.93,alpha));
}`

// Two vertices per sample and engine. Older parts of the trail are smooth, so
// every fourth sample is enough there. The choice follows the running number
// of the sample and does not flicker while the list moves on.
const emptyTrail = new Float32Array(0)
export function wakeVertices(wake) {
  const list = wake.samples
  if (list.length < 2 || !list.some((item) => item.strength > 0)) return emptyTrail
  const kept = []
  // Keep both ends of a gap, otherwise the ribbon would bridge it.
  const edge = (i) => list[i].strength > 0 !== (list[i + 1] ?? list[i]).strength > 0
  for (let i = 0; i < list.length; i++)
    if (i > list.length - 32 || list[i].n % 4 === 0 || edge(i) || (i && edge(i - 1))) kept.push(i)
  const data = new Float32Array(kept.length * wake.ports.length * 20)
  let at = 0
  for (let port = 0; port < wake.ports.length; port++)
    for (const i of kept) {
      const item = list[i],
        p = item.points[port]
      const next = list[Math.min(i + 1, list.length - 1)].points[port]
      const prev = list[Math.max(0, i - 1)].points[port]
      for (let side = -1; side <= 1; side += 2) {
        for (let k = 0; k < 3; k++) data[at + k] = p[k]
        for (let k = 0; k < 3; k++) data[at + 3 + k] = next[k] - prev[k]
        data[at + 6] = item.t
        data[at + 7] = side
        data[at + 8] = item.strength
        data[at + 9] = item.t * 195
        at += 10
      }
    }
  return data
}

export class Airspace {
  constructor(gl) {
    this.gl = gl
    this.aircraft = program(gl, planeVertex, planeFragment)
    this.vapor = program(gl, vaporVertex, vaporFragment)
    this.models = new Map()
    this.trails = new Map()
    this._aircraftU = {}
    this._used = new Set()
  }
  // A wake gains one sample about five times a second. Its buffer is written
  // only then; ageing and drift happen in the vertex shader.
  trail(wake) {
    const gl = this.gl,
      list = wake.samples
    if (list.length < 2) return null
    let trail = this.trails.get(wake)
    const stamp = list[0].t + '/' + list.at(-1).t
    if (trail?.stamp === stamp) return trail.count ? trail : null
    if (!trail) {
      trail = { vao: gl.createVertexArray(), buffer: gl.createBuffer(), count: 0, stamp: '' }
      this.trails.set(wake, trail)
      gl.bindVertexArray(trail.vao)
      gl.bindBuffer(gl.ARRAY_BUFFER, trail.buffer)
      for (let i = 0; i < 3; i++) {
        gl.enableVertexAttribArray(i)
        gl.vertexAttribPointer(i, i === 2 ? 4 : 3, gl.FLOAT, false, 40, i * 12)
      }
    }
    trail.stamp = stamp
    const data = wakeVertices(wake)
    trail.count = data.length / 20 / wake.ports.length
    if (!trail.count) return null
    trail.count *= 2
    gl.bindBuffer(gl.ARRAY_BUFFER, trail.buffer)
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW)
    return trail
  }
  draw(sim, cam, u) {
    const gl = this.gl
    gl.enable(gl.DEPTH_TEST)
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.activeTexture(gl.TEXTURE0)
    const au = Object.assign(this._aircraftU, u)
    au.skin = 0
    this.aircraft.use(au)
    this.visible = 0
    for (const a of sim.targets) {
      const delta = sub(a.pos, cam.pos)
      const d = Math.hypot(...delta)
      if (d > 12800 || dot(delta, cam.f) < d * 0.18 - 20) continue
      const id = a.spec.id
      if (!this.models.has(id)) this.models.set(id, createPlane(gl, a.spec, true))
      const model = this.models.get(id)
      // A few pixels per metre: the coarse hull looks the same from here.
      const body = d > 18 * a.spec.span ? model.far : model.body
      gl.bindTexture(gl.TEXTURE_2D, model.tex)
      for (const key in model.marks) this.aircraft.set(key, model.marks[key])
      const pose = modelMatrix(a.dir)
      this.aircraft.set('rotation', pose)
      this.aircraft.set('offset', delta)
      this.aircraft.set('phase', a.wake.seed * 0.211)
      body.draw()
      u.movers?.push({
        id: a,
        pose,
        pos: a.pos.slice(),
        draw: () => body.draw(),
      })
      this.visible++
    }
    gl.depthMask(false)
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE)
    this.strips = 0
    const used = this._used
    used.clear()
    const drawWake = (wake) => {
      const trail = this.trail(wake)
      if (!trail) return
      used.add(wake)
      if (!this.strips) this.vapor.use(u)
      gl.bindVertexArray(trail.vao)
      this.vapor.set('jet', +wake.jet)
      for (let port = 0; port < wake.ports.length; port++) {
        this.vapor.set('seed', wake.seed + port * 2.715)
        gl.drawArrays(gl.TRIANGLE_STRIP, port * trail.count, trail.count)
        this.strips++
      }
    }
    for (const a of sim.targets) drawWake(a.wake)
    drawWake(sim.own)
    for (const [wake, trail] of this.trails)
      if (!used.has(wake)) {
        gl.deleteBuffer(trail.buffer)
        gl.deleteVertexArray(trail.vao)
        this.trails.delete(wake)
      }
    gl.bindVertexArray(null)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
  }
}
