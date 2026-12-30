import { texture, program } from '../engine/gl.js'
import { landscapeGLSL } from '../engine/landlight.js'
import { viewGLSL } from '../engine/sky-core.js'
import { materialsGLSL } from '../engine/materials.js'
import { shoreWalkers } from './promenade.js'
import { quayModels } from './quay-models.js'
import { tramCars, marina, walkers } from './quay-motion.js'
import { clamp } from '../engine/math.js'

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
 if(kind==19.)uv=vec2(point.x*centre.w,point.z);
 if(kind==22.)uv=point.xy;
 float phase=pose.w;
 if(kind>=10.&&kind<=12.){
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
 }else if(kind==13.){
   float flap=sin(phase)*smoothstep(-.32,.82,sin(phase*.126))*.91;
   mat2 wing=rot(sign(mat.w)*(.13+flap));
   p.zy=wing*p.zy;
   n.zy=wing*n.zy;
   mat2 bank=rot(.195+.095*sin(phase*.27));
   p.yz=bank*p.yz;
   n.yz=bank*n.yz;
 }else if(kind==14.){
   p.x+=sign(mat.w)*sin(phase*1.81)*.112*max(0.,1.-p.y);
 }else if(kind==15.){
   vec2 pivot=vec2(.482,1.128);
   mat2 bend=rot(-.53-.492*sin(phase*.47));
   p.xy=pivot+bend*(p.xy-pivot);
   n.xy=bend*n.xy;
 }else if(kind==16.){
   float t=p.y;
   float drift=trait.x*6.28318;
   float a=phase*.6+drift;
   float high=133.+5.*sin(drift)+4.*sin(a);
   vec2 radial=vec2(cos(drift),sin(drift));
   float scatter=(.38+trait.x)*t*t;
   p.xz*=1.+10.*scatter;
   p.xz+=radial*scatter*(17.+5.*sin(a+6.*t))+vec2(15.+trait.w*4.,5.)*t*t*t;
   p.xz+=t*vec2(sin(phase+23.*t),cos(phase+31.*t))*1.59;
   p.y=4.*high*t*(1.-t);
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
  materialsGLSL +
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
   float a=1.-smoothstep(.24,1.,length(edge));
   if(a<.02)discard;
   frag=vec4(vec3(.026,.028,.034),a*.49*instance.y);return;
 }
 if(k==9.){
    float tail=1.-smoothstep(.26,1.,uv.x);
    float side=1.-smoothstep(.12,.5,abs(uv.y-.5));
    float fall=tail*side*max(night,dusk*.6)*instance.y;
    if(abs(s)>1.5||fall<.004)discard;
    frag=vec4(finish.rgb*.86,fall*.42);return;
 }
 if(k==16.){
    float age=uv.x;
    float direction=1.-2.*smoothstep(.44,.57,age);
    float mist=noise3(vec3(p.xz*.44,p.y*.317-time*2.8*direction));
    float sprayNoise=noise3(vec3(p.xz*1.46,p.y*1.47-time*3.6*direction));
    float facing=smoothstep(.08,.61,abs(dot(normalize(n),normalize(rel))));
    float alpha=(.15+.83*mist)*(.42+.54*sprayNoise)*(.4+.6*facing)*(1.-smoothstep(.271,.94,age));
    if(alpha<.025)discard;
    vec3 spray=finish.rgb*light*(.81+.37*mist)+vec3(.27,.49,.69)*night;
    frag=vec4(atmosphere(spray,rel),alpha*instance.y);return;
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
 bool modern=environmentPower>.5;
 if(modern){
    bool pane=k==1.||k==22.||k==23.;
    bool stone=k==17.||k==7.||k==19.;
    float rough=pane?.07:stone?.84:k>=10.&&k<=12.?.88:.55;
    vec3 facing=normal;
    if(stone){
      vec4 r=relief(p,normal,k==7.?7.:5.,.5);
      facing=normalize(normal+.5*r.xyz);
      rough*=1.+.5*r.w;
    }
    Surface s=surfaceOf(pane?min(base,vec3(.12)):base,facing,rough,0.,1.-shade);
    s.coat=pane?1.:k==4.||k==5.?.6:0.;
    col=pbr(s,normalize(rel));
 }
 vec3 heaven=!modern&&(k==1.||k==22.||k==23.)?airColor(reflect(normalize(rel),normal)):vec3(0.);
 if(k==1.){
    vec3 refl=reflect(normalize(rel),normal);
    float fresnel=pow(1.-max(0.,dot(normal,-normalize(rel))),4.);
    if(!modern)col+=heaven*(.237+.46*fresnel);
    col+=vec3(1.,.77,.41)*dusk*(.41+.135*sin(floor(p.x)*3.1));
    if(!modern)col+=.55*pow(max(0.,dot(sun,refl)),70.)*light;
 }else if(k==2.){
    col=finish.rgb*(abs(s)>1.5?vec3(1.,.036,.018):vec3(1.))* (1.+dusk*.83);
 }else if(k==3.){
    vec3 info=texture(signs,vec2(uv.x,(step(0.,s)+uv.y)*.5)).rgb;
    col=info*vec3(1.1,.847,.299)*(.99+.24*dusk);
 }else if(k==8.||k==20.){
   float pulse=pow(max(0.,cos(time*(k==8.?9.1:3.6)+s*12.)),6.);
   col+=finish.rgb*(.22+2.84*pulse);
 }else if(k==17.){
   vec2 block=vec2((abs(normal.x)>.5?p.z:p.x),p.y)/vec2(1.75,.56);
   block.x+=mod(floor(block.y),2.)*.5;
   col*=.8+.31*noise3(vec3(floor(block)*.46,3.5));
   col*=1.-.13*(1.-smoothstep(.01,.07,min(fract(block.x),fract(block.y))))*(1.-smoothstep(48.,223.,length(rel)));
 }else if(k==19.){
   float sleeper=(1.-smoothstep(.12,.245,abs(fract(uv.x*1.43)-.5)))*(1.-smoothstep(1.11,1.32,abs(abs(uv.y)-2.17)));
   col*=.78+.42*noise3(p*4.)+.35*noise3(p*17.);
   col=mix(col,vec3(.55,.502,.438)*light,sleeper*(1.-smoothstep(58.,164.,length(rel))));
 }else if(k==21.){
   col*=s<.26?vec3(.35,.37,.41):s<.52?vec3(.88,.63,.46):vec3(1.);
 }else if(k==22.){
    // Passenger silhouettes and cabin light stay fixed in the carriage.
    float pane=floor(uv.x*1.4);
    float seed=fract(sin(pane*7.37+s*3.1)*1871.4);
    float width=abs(fract(uv.x*1.4)-(.38+.24*seed));
    float person=(1.-smoothstep(.17,.24,width))*(1.-smoothstep(2.25,2.34,uv.y));
    person=max(person,1.-smoothstep(.112,.155,length(vec2(width*.76,uv.y-2.39))));
    float occ=seed>.29?person:0.;
    if(!modern)col+=heaven*.28;
    col+=vec3(.99,.731,.452)*max(dusk,night)*(.54+.29*seed)*(1.-occ*.85);
    col*=1.-.28*occ;
 }else if(k==23.){
    float grazing=pow(1.-max(0.,dot(normal,-normalize(rel))),4.);
    if(!modern)col+=heaven*(.29+.53*grazing);
    col+=vec3(.08,.096,.11)*night;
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
  let dataBuf = new Float32Array(12 * 16)
  return {
    draw(data) {
      if (!data.length) return
      if (data.length > dataBuf.length) {
        let cap = dataBuf.length
        while (cap < data.length) cap *= 2
        dataBuf = new Float32Array(cap)
      }
      dataBuf.set(data)
      gl.bindVertexArray(vao)
      gl.bindBuffer(gl.ARRAY_BUFFER, dynamic)
      gl.bufferData(gl.ARRAY_BUFFER, dataBuf.subarray(0, data.length), gl.STREAM_DRAW)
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
    this.shader = program(gl, vs, fs, true)
    this.signs = texture(gl, destinations())
    this.batches = {}
    this._grouped = Object.create(null)
  }
  render(frame, cam, u, s, opacity, mirror) {
    const dx = frame.x - cam.pos[0],
      dz = frame.z - cam.pos[2]
    if (Math.hypot(dx, dz, cam.pos[1] - 410) > 1900 || opacity < 0.01) return
    const grouped = this._grouped
    for (const k in grouped) grouped[k].length = 0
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
    this.drawBatches(grouped, u, mirror, quayModels)
  }
  drawBatches(grouped, u, mirror, models) {
    let any = false
    for (const id in grouped) {
      if (grouped[id]?.length) {
        any = true
        break
      }
    }
    if (!any || !this.shader.ready()) return
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE0 + 22)
    gl.bindTexture(gl.TEXTURE_2D, this.signs)
    gl.activeTexture(gl.TEXTURE0)
    this.shader.use(u)
    this.shader.set('signs', 22)
    this.shader.set('clipLevel', mirror ? u.level - 0.11 : -12000)
    for (const id in grouped) {
      const list = grouped[id]
      if (!list?.length) continue
      this.batches[id] ??= batch(gl, models[id]())
      this.shader.set('stretch', +(id === 'jetty' || id === 'rails'))
      this.batches[id].draw(list)
    }
  }
}
