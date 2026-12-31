import { program } from './gl.js'
import { GroundWake } from './ground-wake.js'

// A single instanced draw for rubber and displaced water. Interpolating two
// consecutive contact points keeps tracks continuous through taxi turns.
const quad = `
uniform mat3 view;
uniform vec2 lens;
uniform vec3 eye;
const vec2 corners[6]=vec2[6](
 vec2(-1.,0.),vec2(1.,0.),vec2(1.,1.),
 vec2(-1.,0.),vec2(1.,1.),vec2(-1.,1.)
);
`
const trackVertex =
  quad +
  `
layout(location=0) in vec4 edge0;
layout(location=1) in vec4 edge1;
layout(location=2) in vec4 lateral;
out vec2 ground;
out float across,alpha;
flat out float wet;
void main(){
 vec2 uv=corners[gl_VertexID];
 vec4 anchor=mix(edge0,edge1,uv.y);
 anchor.xz+=lateral.xy*uv.x*lateral.z;
 vec3 rel=anchor.xyz-eye;
 rel.y-=dot(rel.xz,rel.xz)/12742000.;
 vec3 v=view*rel;
 gl_Position=vec4(v.xy/lens,((99001.)*v.z-198000.)/98999.,v.z);
 ground=anchor.xz;
 across=uv.x;alpha=anchor.w;wet=lateral.w;
}`
const trackFragment = `
uniform highp sampler3D noiseTex;
uniform float light;
in vec2 ground;
in float across,alpha;
flat in float wet;
out vec4 frag;
void main(){
 float u=abs(across);
 float f=textureLod(noiseTex,vec3(ground*29.,5.72)/64.,0.).r;
 float aa=clamp(fwidth(across),.01,.81);
 float tread=1.-smoothstep(.73-aa,1.+aa,u+.16*(f-.54));
 float grooves=abs(fract(2.69*across)-.5);
 tread*=.61+.39*smoothstep(.014,.107+aa,grooves);
 float ink=alpha*tread*(.65+.38*f);
 frag=vec4(mix(vec3(.029,.027,.031),vec3(.075,.097,.124),wet)*light,ink);
}`

// The aircraft has already cleared the world depth buffer. Project into its
// 3.5 cm / 400 m frustum and also compare against the saved terrain depth.
// Soft intersections let the lower part of each puff disappear into the road.
const plumeVertex =
  quad +
  `
layout(location=0) in vec4 center;
layout(location=1) in vec4 velocity;
layout(location=2) in vec4 style;
uniform vec2 viewport;
uniform vec3 sun;
out vec2 uv;
out vec4 info;
out vec3 contact;
out float perspective;
void main(){
 vec3 p=center.xyz-eye;
 vec3 v=view*p;
 float rad=center.w;
 uv=corners[gl_VertexID]*vec2(1.,2.)-vec2(0.,1.);
 vec2 delta=uv*rad;
 info=style;
 if(style.x>.5&&style.x<1.5){
   vec2 slip=(view*velocity.xyz).xy;
   vec2 axis=normalize(slip+.0001);
   float minimum=max(.0,1.18*v.z*lens.y/viewport.y);
   float width=max(minimum,rad);
   delta=axis*uv.x*(width+min(.169,length(slip)*.009))+vec2(-axis.y,axis.x)*uv.y*width;
   info.z*=rad/width;
 }else if(style.x<-.5){
   // Stretch the spray along the machine's original path. The projected
   // length tends to zero in a head-on view, leaving a circular cross-section.
   vec2 flow=(view*velocity.xyz).xy;
   vec2 axis=normalize(flow+.00001);
   vec2 side=vec2(-axis.y,axis.x);
   float stretch=length(flow)*(.414+1.81*rad);
   delta=axis*(rad+stretch)*uv.x+side*rad*uv.y;
   info.z*=.96-.38*length(flow);
 }else{
   vec2 flow=(view*velocity.xyz).xy;
   delta.x+=uv.y*rad*.13*clamp(flow.x,-1.,1.);
 }
 v.xy+=delta;
 gl_Position=vec4(v.xy/lens,1.000175015*v.z-.070006126,v.z);
 float height=center.y-velocity.w+(vec3(delta,0.)*view).y;
 contact=vec3(height,v.z,rad);
 perspective=max(.0,dot(normalize(p),sun));
}`
const plumeFragment = `
uniform highp sampler3D noiseTex;
uniform sampler2D terrainDepth;
uniform vec2 viewport;
uniform float light,night,warmth,hasDepth,pulse;
in vec2 uv;
in vec4 info;
in vec3 contact;
in float perspective;
out vec4 frag;
float noiseValue(vec3 p){return textureLod(noiseTex,p/64.,0.).r;}
void main(){
 float kind=info.x,age=info.y;
 float reach=1.-smoothstep(.2,1.,age);
 float soft=smoothstep(-.025,min(.073,contact.z*.23),contact.x);
 if(hasDepth>.5){
   float depth=textureLod(terrainDepth,gl_FragCoord.xy/viewport,0.).r;
   float metres=99000./(99000.-98999.*depth);
   soft*=smoothstep(-.016,.044+.55*contact.z,metres-contact.y);
 }
 float radius=dot(uv,uv);
 if(radius>=1.||soft<=.001)discard;
 float opacity=info.z*soft*reach;
 float back=pow(perspective,4.);
 vec3 colour;
 if(kind>.5&&kind<1.5){
   float gleam=.68+.31*noiseValue(vec3(info.w,age*16.,8.));
   colour=vec3(.753,.898,.987)*gleam+.26;
   opacity*=1.-smoothstep(.07,1.,radius);
 }else{
   vec3 q=vec3(uv*1.67+vec2(0.,-age*1.92),info.w+age*1.32);
   float n=.49*noiseValue(q)+.25*noiseValue(q*2.31)+.16*noiseValue(q*5.72)+.1*noiseValue(q*12.31);
   float erosion=smoothstep(.0,.86,1.-sqrt(radius)+1.15*(n-.53));
   float diffuse=.71+.35*n+.129*uv.y+.197*back;
   vec3 base=kind<.5?vec3(.834,.889,.957):kind<2.5?vec3(.82,.84,.89):vec3(.684,.59,.473);
   colour=base*diffuse;
   opacity*=erosion*(1.-radius*.78)*smoothstep(.0,.058,age+.018);
 }
 colour*=mix(vec3(1.),vec3(1.,.785,.58),warmth*.45)*light;
 colour+=vec3(.15,.18,.24)*night+vec3(.28,.47,.78)*pulse;
 frag=vec4(colour,opacity);
}`
class Instances {
  constructor(gl, vertex, fragment, capacity) {
    this.shader = program(gl, vertex, fragment)
    this.gl = gl
    this.vao = gl.createVertexArray()
    this.buffer = gl.createBuffer()
    this.data = new Float32Array(capacity * 12)
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW)
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 48, i * 16)
      gl.vertexAttribDivisor(i, 1)
    }
    gl.bindVertexArray(null)
  }
  draw(end, uniforms, offset = false) {
    if (!end) return
    const gl = this.gl
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, end)
    gl.enable(gl.DEPTH_TEST)
    gl.depthMask(false)
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    if (offset) {
      gl.enable(gl.POLYGON_OFFSET_FILL)
      gl.polygonOffset(-1, -2)
    }
    this.shader.use(uniforms)
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, end / 12)
    if (offset) gl.disable(gl.POLYGON_OFFSET_FILL)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
    gl.bindVertexArray(null)
  }
}
export class GroundEffects {
  constructor(gl) {
    this.gl = gl
    this.wake = new GroundWake()
    this.marks = new Instances(gl, trackVertex, trackFragment, 1720)
    this.plumes = new Instances(gl, plumeVertex, plumeFragment, 2760)
    this._plumeU = {}
  }
  surface(f, world, cam, uniforms, settings, state) {
    this.wake.update(f, world, settings, state)
    const data = this.marks.data
    let end = 0
    for (const t of this.wake.tracks) {
      const { a, b } = t
      const distance = Math.hypot(cam.pos[0] - a.x, cam.pos[1] - a.y, cam.pos[2] - a.z)
      if (distance > 218) continue
      const fade = (1 - ((f.time - b.time) / t.life) ** 2) * Math.min(1, (218 - distance) / 72)
      data[end++] = a.x
      data[end++] = a.y + 0.011
      data[end++] = a.z
      data[end++] = t.alpha0 * fade
      data[end++] = b.x
      data[end++] = b.y + 0.011
      data[end++] = b.z
      data[end++] = t.alpha1 * fade
      data[end++] = -t.dz
      data[end++] = t.dx
      data[end++] = t.width * 0.5
      data[end++] = +t.wet
    }
    this.marks.draw(end, uniforms, true)
  }
  draw(cam, uniforms, depth, external) {
    const samples = this.wake.samples
    if (!samples.length || !external) return
    const data = this.plumes.data
    const [x, y, z] = cam.pos
    for (const p of samples)
      p.depth = cam.f[0] * (p.x - x) + cam.f[1] * (p.y - y) + cam.f[2] * (p.z - z)
    samples.sort((a, b) => b.depth - a.depth)
    let end = 0
    for (const p of samples) {
      if (p.depth < Math.max(0.105, p.r * 0.85) || p.depth > 265) continue
      data[end++] = p.x
      data[end++] = p.y
      data[end++] = p.z
      data[end++] = p.r
      data[end++] = p.wake?.[0] ?? p.vx
      data[end++] = p.wake?.[1] ?? p.vy
      data[end++] = p.wake?.[2] ?? p.vz
      data[end++] = p.floor
      data[end++] = p.wake ? -1 : p.kind
      data[end++] = p.t
      data[end++] = p.opacity * Math.min(1, Math.max(0, p.depth - 0.85 * p.r) / (0.7 * p.r + 0.1))
      data[end++] = p.seed
    }
    const pu = Object.assign(this._plumeU, uniforms)
    pu.terrainDepth = 7
    pu.hasDepth = +depth
    this.plumes.draw(end, pu)
  }
}
