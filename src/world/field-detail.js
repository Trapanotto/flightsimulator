import { apronFor, crossings } from './apron.js'
import { program } from '../engine/gl.js'
import { viewGLSL } from '../engine/sky-core.js'
import { photoGLSL } from './photo-atlas.js'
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
// Rows of tufts beside the runway, each wider and sparser than the last.
const rows = [6.1, 9.7, 13.6, 18.2, 23.6, 30, 37.6, 46]
const grass =
  viewGLSL +
  photoGLSL +
  `
layout(location=0) in vec4 anchor;
uniform vec4 strip;
uniform vec2 dimensions;
out vec3 p,col,N;
float rand(float s){return fract(sin(s)*857.19);}
void main(){
 int blade=gl_VertexID/3;
 float row=anchor.w;
 float away=length(anchor.xyz-eye);
 float keep=1.-smoothstep(64.,84.,away);
 vec4 seen=photoColor(anchor.xz,1.6);
 float green=smoothstep(.0,.05,seen.g-seen.r)*smoothstep(.0,.06,seen.g-seen.b);
 float straw=smoothstep(.012,.045,seen.g-.5*(seen.r+seen.b))*smoothstep(.05,.13,seen.r-seen.b);
 keep*=mix(1.,smoothstep(.1,.5,max(green,straw)),smoothstep(.3,.9,seen.a));
 if(keep<.02||blade>int(290.-24.*row)){gl_Position=vec4(2.,2.,2.,1.);return;}
 float seed=anchor.z*3.14+anchor.x*2.17+float(blade);
 int k=gl_VertexID%3;
 vec2 axis=strip.zw,normal=vec2(-axis.y,axis.x);
 float lateral=rand(seed+3.42);
 float along=rand(seed+62.76);
 vec2 delta=normal*(lateral-.5)*(3.83+.95*row)+axis*(along-.5)*2.3;
 float h=(.081+rand(seed+11.39)*.188)*keep;
 vec3 tip=anchor.xyz+vec3(delta.x,-.026,delta.y);
 float sway=sin(time*1.64+tip.x*.776+tip.z*.48)*.013;
 if(k==2)tip+=vec3(windSpeed*(.002+sway*.21)+.06*rand(seed+69.),h,.052*(lateral-.5));
 else tip.xz+=mix(axis,normal,along)*(.037+.004*row)*keep*(float(k)-.5);
 p=tip-eye;
 N=vec3(.36,.91,.34);
 col=mix(vec3(.19,.261,.08),vec3(.595,.553,.224),rand(seed+38.376))*(k==2?1.2:.72);
 // Blades take the colour of the ground photographed below them.
 col=mix(col,seen.rgb*(k==2?1.12:.78)*(.86+.28*rand(seed+5.)),.72*seen.a);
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
      const found = rows.map(() => []),
        lane = apronFor(s.code)
      for (
        let forward = Math.max(0, 19 * key - 85);
        forward < Math.min(s.length, 19 * key + 87);
        forward += 2
      ) {
        for (const sign of [-1, 1]) {
          if (crossings(s, forward, sign)) continue
          const limit =
            lane && Math.sign(lane.lane) === sign ? Math.abs(lane.lane) - lane.half - 5 : 1e3
          for (let row = 0; row < rows.length; row++) {
            const d = (s.width * 0.5 + rows[row]) * sign
            if (row && Math.abs(d) > limit) break
            const px = x + dx * forward - dz * d,
              pz = z + dz * forward + dx * d
            const pt = world.elevation([px, 0, pz])
            if (pt && pt.z >= 12) found[row].push([px, pt.h, pz, row, forward])
          }
        }
      }
      let first = 0
      this.rows = found.map((list) => {
        const row = { first, ahead: list.map((a) => a[4]) }
        first += list.length
        return row
      })
      const data = found.flat().flatMap((a) => a.slice(0, 4))
      gl.bindBuffer(gl.ARRAY_BUFFER, this.roots)
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW)
      this.count = first
    }
    if (this.count) {
      this.grass.use(u)
      gl.bindVertexArray(this.grassVAO)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.roots)
      // Along the runway, tufts behind the camera are not drawn.
      const facing = cam.f[0] * dx + cam.f[2] * dz
      const from = facing > 0.6 ? along - 9 : -Infinity,
        to = facing < -0.6 ? along + 9 : Infinity
      for (const [row, { first, ahead }] of this.rows.slice(0, u.grassRows ?? rows.length).entries()) {
        const start = ahead.filter((a) => a < from).length
        const count = ahead.filter((a) => a >= from && a <= to).length
        if (!count) continue
        gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 16 * (first + start))
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 3 * (290 - 24 * row), count)
      }
    }
  }
}
