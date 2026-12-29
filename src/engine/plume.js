import { program } from './gl.js'
import { viewGLSL } from './sky-core.js'
import { sub, dot } from './math.js'

// Camera-facing, velocity-aligned streaks and soft, evolving dust puffs.
const vertex =
  viewGLSL +
  `
layout(location=0) in vec3 center;
layout(location=1) in vec3 velocity;
layout(location=2) in vec3 params;
out vec2 coord;
out vec3 info;
out vec3 sight;
out float irradiance;
uniform vec4 firelight;
uniform vec3 aircraft;
uniform float flash,fireGlow;
void main(){
 float t=params.x,scale=params.y;
 vec3 v=view*center;
 vec2 axis=normalize((view*velocity).xy+.0001);
 vec2 side=vec2(-axis.y,axis.x);
 vec2 uv=vec2(float((gl_VertexID==1||gl_VertexID==2||gl_VertexID==4)),float((gl_VertexID==2||gl_VertexID==4||gl_VertexID==5)))*2.-1.;
 if(params.z>3.5){
   // A conservative screen hull; ray/sphere intersection is computed below.
   v.xy+=scale*uv*1.36;
   v*=1.-min(.6,scale*.57/max(.1,v.z));
 }else if(params.z>.5&&params.z<1.5){
   float streak=clamp(length((view*velocity).xy)*.013,.025,.61);
   v.xy+=scale*(axis*uv.x*streak+side*uv.y*.036);
 }else{
   // Advect the centre but don't rotate the noise when velocity changes.
   float radius=scale*(.47+3.5*t);
   vec2 stretch=params.z>1.5&&params.z<2.5?vec2(.68,1.28):vec2(1.);
   v.xy+=radius*uv*stretch;
 }
 vec3 fromBall=(center+eye-firelight.xyz)/max(1.,firelight.w);
 vec3 fromPlane=center+eye-aircraft;
 irradiance=flash/(1.+dot(fromBall,fromBall))+fireGlow/(1.+.19*dot(fromPlane,fromPlane));
 sight=v*view;
 gl_Position=vec4(v.xy/lens,1.000175*v.z-.070006,v.z);
 coord=uv;info=params;
}`
const fragment =
  viewGLSL +
  `
in vec2 coord;
in vec3 info;
in vec3 sight;
in float irradiance;
uniform vec4 firelight;
uniform vec4 contactPlane;
uniform float qualityLevel;
out vec4 frag;

// Integrate from the camera-facing side of an expanding volume. Convection
// rolls the outside down relative to the faster-rising centre. One density
// field emits when hot and extinguishes that light as it cools into soot.
vec4 burningVolume(float age){
 vec3 ray=normalize(sight);
 vec3 rel=(firelight.xyz-eye)/firelight.w;
 float middle=dot(rel,ray);
 vec3 closest=middle*ray-rel;
 float r2=dot(closest,closest);
 if(r2>=1.||middle<0.)discard;
 float chord=sqrt(1.-r2);
 float count=13.+qualityLevel*7.;
 float stride=2.*chord/count;
 float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
 vec3 q=closest+ray*(-chord+stride*(.41+.18*jitter));
 float opacity=0.;
 vec3 radiation=vec3(0.);
 float cooling=smoothstep(.18,1.58,age);
 float lightUp=exp(-age*7.);
 float turn=age*1.28;
 mat2 rolling=mat2(cos(turn),sin(turn),-sin(turn),cos(turn));
 for(int i=0;i<27;i++){
   if(float(i)>=count||opacity>.99)break;
   float altitude=dot(q,contactPlane.xyz)+contactPlane.w;
   if(altitude>0.){
     vec3 p=q;
     float rim=length(p.xz);
     vec2 ring=vec2(rim-.46,p.y-.05);
     vec2 flow=(rolling*ring-ring)*smoothstep(.0,.27,rim);
     p.y+=flow.y-.12*age;
     p.xz*=1.+.57*tanh(flow.x/max(.23,rim));
     vec3 w=p*(3.52+age*.91)+vec3(18.,7.3,2.1);
     float warp=noise3(w*.73+age*.54)-.5;
     w+=vec3(.73,-.86,.94)*warp;
     vec3 eddy=mix(w,q*4.1-vec3(0.,age,0.),.39);
     float n=.51*noise3(w)+.269*noise3(2.19*w.zxy+warp)+.148*noise3(4.63*eddy.yzx)+.073*noise3(10.43*eddy);
     float fine=noise3(22.4*eddy);
     float radius=length(q*vec3(1.,1.09,1.));
     float edge=.64-radius+(n-.5)*1.12+.053*(fine-.5);
     float density=smoothstep(-.055,.124,edge)*smoothstep(.0,.063,altitude)*(1.-smoothstep(.86,1.,radius));
     float heat=.327+.79*edge+1.98*(n-.5)+.21*(fine-.5)+.44*lightUp-.96*cooling-.24*q.y;
     vec3 soot=mix(vec3(.026,.022,.027),vec3(.35,.34,.33),smoothstep(-.2,.92,dot(q,sun)+.39*(n-.5)))*light;
     vec3 fire=mix(soot,vec3(.99,.174,.018),smoothstep(-.035,.25,heat));
     fire=mix(fire,vec3(1.19,.66,.112),smoothstep(.23,.55,heat));
     fire=mix(fire,vec3(1.36,1.21,.87),smoothstep(.52,.87,heat));
     float alpha=(1.-opacity)*(1.-exp(-stride*density*10.7));
     radiation+=alpha*fire;
     opacity+=alpha;
   }
   q+=ray*stride;
 }
 float halo=exp(-3.85*r2)*(1.-smoothstep(.59,1.,r2))*exp(-age*3.5);
 return vec4((radiation+vec3(.51,.19,.034)*halo)/max(.0001,opacity+halo*.21),min(1.,opacity+halo*.21)*(1.-smoothstep(.88,1.84,age)));
}
void main(){
 float t=info.x;
 float fade=1.-smoothstep(.0,1.,t);
 if(info.z>3.5){
   frag=burningVolume(t);
 }else if(info.z>1.5){
   if(dot(coord,coord)>1.)discard;
   vec3 q=vec3(coord*2.9+vec2(.0,-t*2.9),info.y*94.+t*1.8);
   q+=.86*noise3(q*.7);
   float f=.51*noise3(q)+.26*noise3(q*2.23)+.14*noise3(q*4.84)+.066*noise3(q*11.9)+.024*noise3(q*21.7);
   float density=clamp(.77-length(coord)+(f-.5)*1.36,0.,1.)*(1.-smoothstep(.81,1.,length(coord)));
   if(info.z>2.5){
     float rim=dot((view*sun).xy,coord);
     vec3 c=mix(vec3(.024,.022,.028),vec3(.377,.367,.359),smoothstep(.3,.77,f+.17*rim+.097*coord.y))*light;
     c+=vec3(.79,.198,.029)*(1.-smoothstep(.0,.37,t)+1.7*irradiance)*max(.0,.33-coord.y);
     frag=vec4(c,smoothstep(.0,.45,density)*fade*.75*smoothstep(.0,.12,t));
   }else{
     float heat=clamp(.77*density+f*.93+.09-t*.97-coord.y*.18,.0,1.);
     vec3 c=mix(vec3(.083,.047,.032),vec3(1.,.185,.0),smoothstep(.04,.39,heat));
     c=mix(c,vec3(1.,.72,.067),smoothstep(.38,.71,heat));
     c=mix(c,vec3(1.,.998,.863),smoothstep(.71,.99,heat));
     frag=vec4(c,smoothstep(.01,.54,density)*fade*.86);
   }
 }else if(info.z>.5){
   float hot=.5+.5*coord.x;
   frag=vec4(1.,.28+.66*fade*hot,.044+.38*fade*hot,fade*(.21+.79*hot)*(1.-smoothstep(.07,1.,abs(coord.y))));
 }else{
   vec3 uv=vec3(coord*1.21,info.y*31.+t*.72);
   float n=noise3(uv)+.42*noise3(uv*2.92)+.2*noise3(uv*5.2);
   float density=smoothstep(.02,1.,n-.79*dot(coord,coord));
   vec3 col=mix(vec3(.314,.272,.215),vec3(.837,.794,.709),.26+.4*n+.12*coord.y);
   col=mix(col,vec3(.65,.73,.84),rain)*light;
   col+=vec3(1.27,.57,.138)*irradiance;
   frag=vec4(col,density*.45*fade/(1.+irradiance));
 }
}`
export class Plume {
  constructor(gl) {
    this.gl = gl
    this.shader = program(gl, vertex, fragment)
    this.vao = gl.createVertexArray()
    this.buffer = gl.createBuffer()
    this.scratch = new Float32Array(256 * 9)
    this.capacity = 0
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 36, 12 * i)
      gl.vertexAttribDivisor(i, 1)
    }
    gl.bindVertexArray(null)
  }
  draw(wreck, cam, uniforms, quality) {
    const particles = wreck.particles.slice()
    if (wreck.fire && wreck.age < 1.84)
      particles.push({
        pos: wreck.ball,
        v: wreck.wind,
        age: wreck.age,
        life: 1,
        scale: wreck.ball[3],
        kind: 4,
      })
    if (!particles.length) return
    const gl = this.gl
    const needed = particles.length * 9
    if (needed > this.scratch.length) this.scratch = new Float32Array(needed * 2)
    const data = this.scratch
    let k = 0
    // Smoke in front of the fire can obscure it. Sparks behind the blast
    // disappear in the dense interior instead of shining through everything.
    for (const p of particles.sort((a, b) => dot(cam.f, b.pos) - dot(cam.f, a.pos))) {
      data[k++] = p.pos[0] - cam.pos[0]
      data[k++] = p.pos[1] - cam.pos[1]
      data[k++] = p.pos[2] - cam.pos[2]
      data[k++] = p.v[0]
      data[k++] = p.v[1]
      data[k++] = p.v[2]
      data[k++] = p.age / p.life
      data[k++] = p.scale
      data[k++] = p.kind ?? +p.spark
    }
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    if (this.capacity < this.scratch.length) {
      this.capacity = this.scratch.length
      gl.bufferData(gl.ARRAY_BUFFER, this.scratch.byteLength, gl.DYNAMIC_DRAW)
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, k)
    gl.enable(gl.BLEND)
    gl.enable(gl.DEPTH_TEST)
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE_MINUS_SRC_ALPHA)
    gl.depthMask(false)
    this.shader.use(uniforms)
    if (wreck.fire) {
      const n = wreck.hit.n
      this.shader.set('contactPlane', [...n, dot(n, sub(wreck.ball, wreck.origin)) / wreck.ball[3]])
      this.shader.set('qualityLevel', quality)
    }
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, particles.length)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
    gl.bindVertexArray(null)
  }
}
