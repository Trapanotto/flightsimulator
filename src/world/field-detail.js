import { crossings } from './apron.js'
import { program } from '../engine/gl.js'
import { viewGLSL } from '../engine/sky.js'
import { landscapeGLSL } from '../engine/landlight.js'

// Derive posts and lenses from the same terrain anchors as the point lights.
const fixture =
  viewGLSL +
  `
layout(location=0) in vec4 lamp;
out vec3 p,col,N;
const int order[6]=int[6](0,1,2,1,3,2);
const float level[9]=float[9](-.62,-.318,-.306,-.295,-.088,-.074,-.036,.016,.035);
const float radii[9]=float[9](.136,.136,.074,.039,.039,.084,.081,.057,.0001);
void main(){
 int quad=gl_VertexID/6,c=order[gl_VertexID%6];
 int k=quad/10+(c>>1);
 float angle=float((quad+(c&1))%10)*.62831853;
 float height=level[k];
 if((lamp.w==5.||lamp.w>=14.)&&k<4)height-=.426;
 if((lamp.w==3.||lamp.w==4.)&&k<4)height+=.143;
 vec3 normal=vec3(cos(angle),0.,sin(angle));
 p=lamp.xyz-eye+vec3(0.,height,0.)+normal*radii[k];
 N=normalize(normal+vec3(0.,k>6?.73:.025,0.));
 col=k<3?vec3(.224,.229,.217):k<6?vec3(.798,.46,.046):vec3(.72,.758,.768);
 if(lamp.w==0.||(lamp.w>=6.&&lamp.w<14.&&lamp.w!=10.)||length(p)>265.)gl_Position=vec4(2.,2.,2.,1.);
 else gl_Position=project(p,1.,99000.);
}`
const grass =
  viewGLSL +
  `
layout(location=0) in vec4 anchor;
uniform vec4 strip;
uniform vec2 dimensions;
out vec3 p,col,N;
float rand(float s){return fract(sin(s)*857.19);}
void main(){
 int blade=gl_VertexID/3;
 float seed=anchor.z*3.14+anchor.x*2.17+float(blade);
 int k=gl_VertexID%3;
 vec2 axis=strip.zw,normal=vec2(-axis.y,axis.x);
 float lateral=rand(seed+3.42);
 float along=rand(seed+62.76);
 vec2 delta=normal*(lateral-.5)*3.83+axis*(along-.5)*2.01;
 float h=.081+rand(seed+11.39)*.188;
 vec3 tip=anchor.xyz+vec3(delta.x,-.026,delta.y);
 float sway=sin(time*1.64+tip.x*.776+tip.z*.48)*.013;
 if(k==2)tip+=vec3(windSpeed*(.002+sway*.21)+.06*rand(seed+69.),h,.052*(lateral-.5));
 else tip.xz+=mix(axis,normal,along)*.037*(float(k)-.5);
 p=tip-eye;
 N=vec3(.36,.91,.34);
 col=mix(vec3(.19,.261,.08),vec3(.595,.553,.224),rand(seed+38.376))*(k==2?1.32:.62);
 gl_Position=project(p,1.,99000.);
}`
const fragment =
  viewGLSL +
  landscapeGLSL +
  `
in vec3 p,col,N;
out vec4 frag;
void main(){
 vec3 n=normalize(N);
 float shadow=max(landShadow(p+eye,n),cloudShade(p+eye));
 vec3 lightColor=light*(vec3(.55,.61,.72)*skyRatio(n)+sunTint()*.67*max(.0,dot(sun,n))*(1.-shadow));
 frag=vec4(atmosphere(lightColor*col,p),1.);
}`

export class FieldDetail {
  constructor(gl, lampBuffer) {
    this.gl = gl
    this.lamps = program(gl, fixture, fragment)
    this.grass = program(gl, grass, fragment)
    this.roots = gl.createBuffer()
    const vao = (buffer) => {
      const handle = gl.createVertexArray()
      gl.bindVertexArray(handle)
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      gl.enableVertexAttribArray(0)
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0)
      gl.vertexAttribDivisor(0, 1)
      gl.bindVertexArray(null)
      return handle
    }
    this.grassVAO = vao(this.roots)
    this.lampVAO = vao(lampBuffer)
  }
  draw(world, cam, u, count) {
    if (!u.shadowPass) return
    const gl = this.gl,
      [x, z, dx, dz] = u.strip
    this.lamps.use(u)
    gl.bindVertexArray(this.lampVAO)
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 480, count)
    const s = world.runway
    const along = (cam.pos[0] - x) * dx + (cam.pos[2] - z) * dz
    const side = -(cam.pos[0] - x) * dz + (cam.pos[2] - z) * dx
    const h = world.elevation(cam.pos)?.h
    if (
      h === undefined ||
      cam.pos[1] - h > 42 ||
      Math.abs(side) > s.width * 0.5 + 74 ||
      along < -65 ||
      along > s.length + 65
    )
      return
    const key = Math.round(along / 19)
    if (
      this.key !== key ||
      this.strip !== s ||
      (this.loaded !== world.loaded && performance.now() > this.next)
    ) {
      this.strip = s
      this.key = key
      this.loaded = world.loaded
      this.next = performance.now() + 1470
      const data = []
      for (
        let forward = Math.max(0, 19 * key - 85);
        forward < Math.min(s.length, 19 * key + 87);
        forward += 2
      ) {
        for (const sign of [-1, 1]) {
          if (crossings(s, forward, sign)) continue
          const d = (s.width * 0.5 + 6.1) * sign,
            px = x + dx * forward - dz * d,
            pz = z + dz * forward + dx * d
          const pt = world.elevation([px, 0, pz])
          if (pt && pt.z >= 12) data.push(px, pt.h, pz, 0)
        }
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.roots)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW)
      this.count = data.length / 4
    }
    if (this.count) {
      this.grass.use(u)
      gl.bindVertexArray(this.grassVAO)
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 3 * 290, this.count)
    }
  }
}
