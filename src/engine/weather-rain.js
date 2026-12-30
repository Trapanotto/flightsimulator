import { program } from './gl.js'

// A world-aligned volume follows the camera. On crossing its boundary each
// particle wraps outside the visible sphere. Rotating the camera therefore
// never rotates gravity or restarts the rain.
const vertex = `
uniform mat3 view;
uniform vec2 lens,viewport;
uniform vec3 eye,carrier,lamp,aircraft;
uniform vec2 drift,windAxis;
uniform float night,windSpeed,snow;
uniform float time,rain,inCabin;
out vec2 uv;
flat out float depth,opacity,beam;
vec3 randomPoint(float seed){
 vec3 q=fract(vec3(seed)*vec3(.1031,.11369,.13787));
 q+=dot(q,q.zyx+19.19);
 return fract((q.xxy+q.yzz)*q.zyx);
}
void main(){
 vec3 seed=randomPoint(float(gl_InstanceID));
 vec3 shape=randomPoint(float(gl_InstanceID)+17466.);
 vec3 flow=vec3(windAxis.x*(windSpeed-3.),mix(-7.1-3.3*shape.x,-1.2-.7*shape.x,snow),windAxis.y*(windSpeed-3.));
 vec3 p=mod(56.*seed+vec3(drift.x,flow.y*time,drift.y)-eye+28.,56.)-28.;
 vec3 v=view*p;
 float range=length(p);
 if(v.z<.72||range>28.||shape.y>rain){
   gl_Position=vec4(2.,2.,2.,1.);
   return;
 }
 vec3 fromLight=p+(eye-aircraft);
 float cone=dot(normalize(fromLight),lamp);
 beam=night*step(lamp.y,.995)*smoothstep(.905,.98,cone)*smoothstep(1.9,5.5,length(fromLight));
 vec3 speed=view*(flow-carrier);
 vec2 motion=speed.xy-speed.z*v.xy/v.z;
 float projected=length(motion);
 vec2 axis=projected>.01?motion/projected:vec2(0.,1.);
 float px=2.*v.z*lens.y/viewport.y;
 float width=max(.0023,.97*px);
 width*=1.+snow;
 float streak=clamp(projected*mix(.0055,.001,snow),width,23.*px);
 uv=vec2(float(gl_VertexID&1),float(gl_VertexID>>1))*2.-1.;
 v.xy+=axis*uv.y*streak+vec2(-axis.y,axis.x)*uv.x*width;
 depth=v.z;
 opacity=(.144+.234*shape.z)*smoothstep(.72,2.87,range)*(1.-smoothstep(12.,28.,range));
 opacity*=smoothstep(0.,.076,rain-shape.y)*(1.-.246*inCabin)*(1.+1.14*beam);
 gl_Position=vec4(v.xy/lens,v.z*1.000175015-.070006126,v.z);
}`
const fragment = `
uniform sampler2D terrainDepth;
uniform vec2 viewport;
uniform float light,pulse;
in vec2 uv;
flat in float depth,opacity,beam;
out vec4 frag;
void main(){
 float worldZ=textureLod(terrainDepth,gl_FragCoord.xy/viewport,0.).r;
 float metres=99000./(99000.-98999.*worldZ);
 float alpha=opacity*smoothstep(-.014,.19,metres-depth);
 float mask=(1.-smoothstep(.08,1.,abs(uv.x)))*(1.-smoothstep(.18,1.,abs(uv.y)));
 frag=vec4(vec3(.806,.883,.97)*(.19+.81*light+.58*pulse)+beam*vec3(.588,.575,.491),alpha*mask);
}`

export class Shower {
  constructor(gl) {
    this.gl = gl
    this.shader = program(gl, vertex, fragment)
    this.drift = new Float32Array(2)
    this.velocity = new Float32Array(3)
    this.eye = new Float32Array(3)
    this.time = NaN
    this._u = /** @type {any} */ ({})
  }
  move(eye, time, wind = 0, axis = [1, 0.17]) {
    const velocity = (this.velocity ??= new Float32Array(3))
    const last = (this.eye ??= new Float32Array(3))
    const dt = time - this.time
    if (dt > 0 && dt < 0.29) {
      // Integrate gusts. Multiplying instantaneous wind by elapsed time
      // would teleport every particle on every wind change.
      for (let i = 0; i < 2; i++) this.drift[i] = (this.drift[i] + dt * wind * axis[i]) % 5600
      const vx = (eye[0] - last[0]) / dt,
        vy = (eye[1] - last[1]) / dt,
        vz = (eye[2] - last[2]) / dt
      if (Math.hypot(vx, vy, vz) < 490) {
        velocity[0] = vx
        velocity[1] = vy
        velocity[2] = vz
      } else {
        velocity[0] = 0
        velocity[1] = 0
        velocity[2] = 0
      }
    } else if (dt !== 0) {
      velocity[0] = 0
      velocity[1] = 0
      velocity[2] = 0
    }
    last[0] = eye[0]
    last[1] = eye[1]
    last[2] = eye[2]
    this.time = time
  }
  draw(u) {
    const gl = this.gl
    gl.enable(gl.DEPTH_TEST)
    gl.depthMask(false)
    const du = Object.assign(this._u, u)
    du.carrier = this.velocity
    du.drift = this.drift
    du.terrainDepth = 7
    this.shader.use(du)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 23040)
    gl.depthMask(true)
    gl.disable(gl.DEPTH_TEST)
  }
}
