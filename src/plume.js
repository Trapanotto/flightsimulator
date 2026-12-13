import { program } from './gl.js'
import { viewGLSL } from './sky.js'
import { sub } from './math.js'

// Camera-facing, velocity-aligned streaks and soft, evolving dust puffs.
const vertex =
  viewGLSL +
  `
layout(location=0) in vec3 center;
layout(location=1) in vec3 velocity;
layout(location=2) in vec3 params;
out vec2 coord;
out vec3 info;
void main(){
 float t=params.x,scale=params.y;
 vec3 v=view*center;
 vec2 axis=normalize((view*velocity).xy+.0001);
 vec2 side=vec2(-axis.y,axis.x);
 vec2 uv=vec2(float((gl_VertexID==1||gl_VertexID==2||gl_VertexID==4)),float((gl_VertexID==2||gl_VertexID==4||gl_VertexID==5)))*2.-1.;
 if(params.z>.5&&params.z<1.5) v.xy+=scale*(axis*uv.x*.255+side*uv.y*.021);
 else v.xy+=scale*(.47+3.5*t)*(axis*uv.x+side*uv.y);
 gl_Position=vec4(v.xy/lens,1.000175*v.z-.070006,v.z);
 coord=uv;info=params;
}`
const fragment =
  viewGLSL +
  `
in vec2 coord;
in vec3 info;
out vec4 frag;
void main(){
 float t=info.x;
 float fade=1.-smoothstep(.0,1.,t);
 if(info.z>1.5){
   vec3 q=vec3(coord*1.47+vec2(.0,-t*1.49),info.y*94.+t*1.8);
   float f=.55*noise3(q)+.26*noise3(q*2.23)+.14*noise3(q*4.84)+.09*noise3(q*11.9)+.04*noise3(q*21.7);
   float density=clamp(1.-length(coord)+(f-.56)*1.27,0.,1.);
   if(info.z>2.5){
     vec3 c=mix(vec3(.022,.025,.035),vec3(.299,.291,.286),smoothstep(.29,.71,f+.08*coord.y));
     c+=vec3(.62,.137,.016)*(1.-smoothstep(.0,.37,t))*max(.0,-coord.y);
     frag=vec4(c,smoothstep(.0,.61,density)*fade*.67);
   }else{
     float heat=clamp(.71*density+f*.69+.26-t*.97,.0,1.);
     vec3 c=mix(vec3(.136,.046,.019),vec3(1.,.185,.0),smoothstep(.04,.39,heat));
     c=mix(c,vec3(1.,.72,.067),smoothstep(.38,.71,heat));
     c=mix(c,vec3(1.,.998,.863),smoothstep(.71,.99,heat));
     frag=vec4(c,smoothstep(.05,.77,density)*fade*.92);
   }
 }else if(info.z>.5){
   frag=vec4(1.,.51+.4*fade,.115+.19*fade,fade*(1.-smoothstep(.05,1.,abs(coord.y))));
 }else{
   vec3 uv=vec3(coord*1.21,info.y*31.+t*.72);
   float n=noise3(uv)+.42*noise3(uv*2.92)+.2*noise3(uv*5.2);
   float density=smoothstep(.02,1.,n-.79*dot(coord,coord));
   vec3 col=mix(vec3(.314,.272,.215),vec3(.837,.794,.709),.26+.4*n+.12*coord.y);
   col=mix(col,vec3(.65,.73,.84),rain)*light;
   frag=vec4(col,density*.62*fade);
 }
}`
export class Plume {
  constructor(gl) {
    this.gl = gl
    this.shader = program(gl, vertex, fragment)
    this.vao = gl.createVertexArray()
    this.buffer = gl.createBuffer()
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 36, 12 * i)
      gl.vertexAttribDivisor(i, 1)
    }
    gl.bindVertexArray(null)
  }
  draw(particles, cam, uniforms) {
    if (!particles.length) return
    const gl = this.gl,
      data = []
    for (const p of particles
      .slice()
      .sort(
        (a, b) =>
          (a.kind === 3 ? -1 : a.spark ? 2 : a.kind === 2 ? 1 : 0) -
          (b.kind === 3 ? -1 : b.spark ? 2 : b.kind === 2 ? 1 : 0),
      ))
      data.push(...sub(p.pos, cam.pos), ...p.v, p.age / p.life, p.scale, p.kind ?? +p.spark)
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW)
    gl.enable(gl.BLEND)
    gl.enable(gl.DEPTH_TEST)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    gl.depthMask(false)
    this.shader.use(uniforms)
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, particles.length)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
    gl.bindVertexArray(null)
  }
}
