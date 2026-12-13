import { texture, program } from './gl.js'
import { landscapeGLSL } from './landlight.js'
import { viewGLSL } from './sky.js'
import { shoreWalkers } from './promenade.js'
import { quayModels } from './quay-models.js'
import { tramCars, marina, walkers } from './quay-motion.js'
import { clamp } from './math.js'

const vs =
  viewGLSL +
  `
layout(location=0)in vec3 point;
layout(location=1)in vec3 norm;
layout(location=2)in vec4 mat;
layout(location=3)in vec2 tex;
layout(location=4)in vec4 centre;
layout(location=5)in vec4 pose;
layout(location=6)in vec4 trait;
uniform float stretch;
out vec3 rel,n;
out vec2 uv;
flat out vec4 finish;
flat out vec2 instance;
mat2 rot(float r){ float a=cos(r),b=sin(r);return mat2(a,b,-b,a);}
void main(){
 vec3 p=point;
 n=norm;uv=tex;
 float kind=abs(mat.w);
 float phase=pose.w;
 if(kind>=10.){
    // Opposite arms and legs swing in pairs. Bend the trailing knee
    // during recovery and leave the planted shoe close to the surface.
    float side=sign(mat.w);
    bool arm=kind>11.5;
    vec2 axis=arm?vec2(0.,1.367):vec2(0.,.966);
    if(kind==11.){
      mat2 knee=rot(-.69*max(0.,cos(phase)*side));
      p.xy=vec2(.03,.549)+knee*(p.xy-vec2(.03,.549));
      n.xy=knee*n.xy;
    }
    mat2 swing=rot(sin(phase)*side*(arm?-.315:.398));
    p.xy=axis+swing*(p.xy-axis);
    n.xy=swing*n.xy;
 }
 if(phase!=0.&&kind!=6.&&trait.z>.5)p.y-=.051*sin(phase)*sin(phase);
 p*=vec3(centre.w,mix(centre.w,1.,stretch),mix(centre.w,1.,stretch));
 mat2 tilt=rot(pose.z);
 mat2 yaw=mat2(pose.x,pose.y,-pose.y,pose.x);
 p.xy=tilt*p.xy;
 p.xz=yaw*p.xz;
 n.xy=tilt*n.xy;
 n.xz=yaw*n.xz;
 finish=mat;instance=trait.xy;
 rel=p+centre.xyz-eye;
 rel.y-=dot(rel.xz,rel.xz)/12742000.;
 gl_Position=project(rel,1.,99000.);
}`
const fs =
  viewGLSL +
  landscapeGLSL +
  `
in vec3 rel,n;
in vec2 uv;
flat in vec4 finish;
flat in vec2 instance;
out vec4 frag;
uniform float clipLevel;
uniform sampler2D signs;
void main(){
 vec3 p=rel+eye;
 if(p.y<clipLevel)discard;
 float k=abs(finish.w),s=instance.x;
 if(k==6.){
   vec2 edge=abs(uv*2.-1.);
   float a=1.-smoothstep(.55,1.,max(edge.x,edge.y));
   if(a<.02)discard;
   frag=vec4(vec3(.026,.028,.034),a*.49*instance.y);return;
 }
 vec3 normal=normalize(n);
 if(dot(normal,rel)>0.)normal=-normal;
 float shade=max(landShadow(p,normal),cloudShade(p)*.72);
 float lambert=max(0.,dot(normal,sun))*(1.-shade);
 vec3 base=finish.rgb;
 if(k==4.||k==5.||k==12.){
    base=s<.2?vec3(.86,.157,.079):s<.36?vec3(.147,.43,.585):s<.58?vec3(.032,.156,.373):s<.73?vec3(.103,.411,.397):s<.86?vec3(.87,.70,.36):vec3(.79,.81,.738);
 }
 vec3 col=base*light*(vec3(.418,.455,.53)+.13*normal.y+vec3(.62,.583,.553)*lambert);
 if(k==1.){
    vec3 refl=reflect(normalize(rel),normal);
    float fresnel=pow(1.-max(0.,dot(normal,-normalize(rel))),4.);
    col+=airColor(refl)*(.237+.46*fresnel)+vec3(1.,.77,.41)*dusk*(.41+.135*sin(floor(p.x)*3.1));
    col+=.55*pow(max(0.,dot(sun,refl)),70.)*light;
 }else if(k==2.){
    col=finish.rgb*(abs(s)>1.5?vec3(1.,.036,.018):vec3(1.))* (1.+dusk*.83);
 }else if(k==3.){
    vec3 info=texture(signs,vec2(uv.x,(step(0.,s)+uv.y)*.5)).rgb;
    col=info*vec3(1.1,.847,.299)*(.99+.24*dusk);
 }else if(k==7.){
    float board=fract(p.x*6.+p.z*.38);
    col*=.82+.2*noise3(p*vec3(.76,2.,4.))-.24*smoothstep(.9,.99,board)*(1.-smoothstep(50.,168.,length(rel)));
 }
 frag=vec4(atmosphere(col,rel),instance.y);
}`

// One draw per model and view, independent of the number of pedestrians.
function batch(gl, shape) {
  const vao = gl.createVertexArray()
  gl.bindVertexArray(vao)
  const v = gl.createBuffer(),
    i = gl.createBuffer(),
    dynamic = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, v)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(shape.v), gl.STATIC_DRAW)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, i)
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(shape.i), gl.STATIC_DRAW)
  let offset = 0
  for (const [j, size] of [3, 3, 4, 2].entries()) {
    gl.enableVertexAttribArray(j)
    gl.vertexAttribPointer(j, size, gl.FLOAT, false, 48, offset)
    offset += size * 4
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, dynamic)
  for (let j = 4; j <= 6; j++) {
    gl.enableVertexAttribArray(j)
    gl.vertexAttribPointer(j, 4, gl.FLOAT, false, 48, (j - 4) * 16)
    gl.vertexAttribDivisor(j, 1)
  }
  gl.bindVertexArray(null)
  const count = shape.i.length
  return {
    draw(data) {
      gl.bindVertexArray(vao)
      gl.bindBuffer(gl.ARRAY_BUFFER, dynamic)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STREAM_DRAW)
      gl.drawElementsInstanced(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0, data.length / 12)
    },
  }
}
function destinations() {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 192
  const c = canvas.getContext('2d')
  c.fillStyle = '#080808'
  c.fillRect(0, 0, 512, 192)
  c.fillStyle = '#fff'
  c.font = 'bold 61px Arial'
  c.textAlign = 'center'
  c.fillText('8   Bellevue', 256, 71)
  c.fillText('8   Bürkliplatz', 256, 164)
  return canvas
}
export class Quays {
  constructor(gl) {
    this.gl = gl
    this.shader = program(gl, vs, fs)
    this.signs = texture(gl, destinations())
    this.batches = {}
  }
  render(frame, cam, u, s, opacity, mirror) {
    const dx = frame.x - cam.pos[0],
      dz = frame.z - cam.pos[2]
    if (Math.hypot(dx, dz, cam.pos[1] - 410) > 1900 || opacity < 0.01) return
    const gl = this.gl
    const grouped = {}
    const actors = [
      ...marina(u.time, s.ships),
      ...walkers(u.time, u.night),
      ...shoreWalkers(u.time, u.night),
    ]
    if (s.roadTraffic) actors.push(...tramCars(u.time))
    const stats = {}
    for (const actor of actors) {
      const { model, x, y, z, cos, sin, tilt, scale, alpha, seed, phase } = actor
      const a = dx + x * frame.k,
        b = dz + z,
        h = y - cam.pos[1]
      const d = Math.hypot(a, b, h)
      const far = model === 'walk' ? 483 : model === 'skiff' ? 1170 : 1610
      const fade = alpha * opacity * clamp((1 - d / far) * 4)
      if (fade < 0.007 || a * cam.f[0] + b * cam.f[2] + h * cam.f[1] < -36) continue
      stats[model] = (stats[model] ?? 0) + 1
      ;(grouped[model] ??= []).push(
        frame.x + x * frame.k,
        y,
        frame.z + z,
        scale,
        cos,
        sin,
        tilt,
        phase,
        seed,
        fade,
        +(model === 'walk'),
        0,
      )
    }
    if (!mirror) this.stats = stats
    gl.activeTexture(gl.TEXTURE0 + 22)
    gl.bindTexture(gl.TEXTURE_2D, this.signs)
    gl.activeTexture(gl.TEXTURE0)
    this.shader.use(u)
    this.shader.set('signs', 22)
    this.shader.set('clipLevel', mirror ? u.level - 0.11 : -12000)
    for (const [id, list] of Object.entries(grouped)) {
      this.batches[id] ??= batch(gl, quayModels[id]())
      this.shader.set('stretch', +(id === 'jetty'))
      this.batches[id].draw(list)
    }
  }
}
