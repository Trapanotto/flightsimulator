import { program } from '../engine/gl.js'
import { viewGLSL } from '../engine/sky-core.js'
import { materialsGLSL } from '../engine/materials.js'
import { localPosition } from './apron.js'
import { crewMesh, jointCount, pose } from './crew-model.js'
import { aircraftNearStand, GroundServices, guidance, peopleAt } from './crew-motion.js'
import { basis, modelMatrix } from '../engine/math.js'

const capacity = 5
const frame = `
uniform highp sampler2D bones;
uniform mat3 crewRotation;
uniform vec3 crewOrigin;
uniform float size,actorIndex,marshal;
mat4 bone(int joint){
 int row=int(actorIndex)*${jointCount}+joint;
 return mat4(texelFetch(bones,ivec2(0,row),0),texelFetch(bones,ivec2(1,row),0),texelFetch(bones,ivec2(2,row),0),texelFetch(bones,ivec2(3,row),0));
}
vec3 toWorld(vec3 p){
 return crewOrigin + crewRotation*(p*size);
}`
const vertex =
  viewGLSL +
  frame +
  `
 layout(location=0) in vec3 point;
 layout(location=1) in vec3 normal;
 layout(location=2) in vec4 paint;
 layout(location=3) in vec2 joint;
 uniform float crewShadow;
 uniform vec2 slope;
 out vec3 p,n,body;
 flat out vec4 material;
 out float localHeight;
 void main(){
   if(paint.a>5.5&&marshal<.5){gl_Position=vec4(2.,2.,2.,1.);return;}
   mat4 rig=bone(int(joint.x));
   body=(rig*vec4(point,1.)).xyz;
   vec3 world=toWorld(body);
   if(crewShadow>.5){
     vec2 shade=world.xz-sun.xz*max(body.y,0.)/max(.38,sun.y);
     world=vec3(shade.x,crewOrigin.y+.014+dot(shade-crewOrigin.xz,slope),shade.y);
   }
   localHeight=body.y;
   p=world-eye;
   n=crewRotation*mat3(rig)*normal;
   material=paint;
   gl_Position=project(p,1.,99000.);
 }`
const fragment =
  viewGLSL +
  materialsGLSL +
  `
 uniform float crewShadow,marshal,actorIndex;
 uniform vec3 lamp,aircraft;
 in vec3 p,n,body;
 flat in vec4 material;
 in float localHeight;
 out vec4 frag;
 void main(){
   if(crewShadow>.5){
     frag=vec4(.016,.024,.032,.21*light*(1.-.73*rain));
     return;
   }
   vec3 normal=normalize(n);
   vec3 v=normalize(p);
   if(dot(normal,v)>0.)normal=-normal;
   float rough=fract(sin(dot(floor(body.xy*342.+body.z*20.),vec2(9.38,65.78)))*499.98);
   float direct=max(0.,dot(sun,normal))*(1.-cloudShade(p+eye));
   float rim=pow(max(0.,1.-abs(dot(v,normal))),3.);
   float glint=pow(max(.0,dot(reflect(v,normal),sun)),38.);
   float code=material.a;
   vec3 base=material.rgb;
   if(code==1.)base=vec3(.754,.864,.08);
   if(code==1.&&actorIndex>1.5)base=vec3(.973,.372,.063);
   if(code==4.)base*=1.-.58*fract(.381*actorIndex);
   vec3 delta=p+eye-aircraft;
   float landing=lamp.y<1.?smoothstep(.909,.996,dot(lamp,normalize(delta)))*(1.-smoothstep(22.,61.,length(delta))):0.;
   float daylight=light*(.553+.128*normal.y)+.239*dusk;
   float ao=.71+.29*smoothstep(.0,.65,localHeight);
   vec3 illumination=vec3(daylight)+sunTint()*(direct*light*.674)+vec3(1.,.858,.69)*(landing*.52+.168*dusk);
   vec3 col=base*illumination*ao*(.956+.082*rough)+.064*rim;
   if(environmentPower>.5){
     float finish=code==2.||code==5.?.3:.88;
     vec4 weave=relief(body,normal,3.,3.);
     Surface s=surfaceOf(base,normalize(normal+.35*weave.xyz*step(.5,finish)),finish,0.,1.-cloudShade(p+eye));
     s.ao=ao;
     col=pbr(s,v)+base*vec3(1.,.858,.69)*(landing*.52+.168*dusk);
   }
   if(code==1.||code==3.)col+=base*(dusk*.283+.042);
   if(code==2.)col+=vec3(.73,.84,.96)*(dusk*.38+glint*.47+landing*.74);
   if(code==5.)col+=vec3(.139,.241,.327)*(.27+rim)+glint*.92;
   if(code==6.)col=vec3(1.5,.187,.021)+vec3(.7,.25,.09)*pow(max(.0,dot(normal,-v)),4.);
   if(code==7.)col+=base*(.61+.59*dusk);
   frag=vec4(atmosphere(col,p),1.);
 }`
const glowVertex =
  viewGLSL +
  frame +
  `
 uniform vec2 viewport;
 out float fade;
 void main(){
   mat4 hand=bone(gl_VertexID<8?4:10);
   vec3 tip=toWorld((hand*vec4(0.,.186+.048*float(gl_VertexID%8),0.,1.)).xyz);
   vec3 p=tip-eye;
   gl_Position=project(p,1.,99000.);
   gl_PointSize=clamp(viewport.y*.2/(max(gl_Position.w,.1)*lens.y),4.,92.);
   fade=(.081+.16*dusk)*(1.-smoothstep(46.,175.,length(p)));
 }`
const glowFragment = `
 in float fade;
 out vec4 frag;
 void main(){
  float r=2.*length(gl_PointCoord-.5);
  frag=vec4(1.,.187,.033,fade*max(0.,exp(-3.87*r)-.021));
 }`

export class Crew {
  constructor(gl) {
    this.gl = gl
    this.shader = program(gl, vertex, fragment)
    this.halo = program(gl, glowVertex, glowFragment)
    this.bones = gl.createTexture()
    this.low = null
    this.high = null
    this.poses = new Float32Array(capacity * jointCount * 16)
    this._u = {}
    this._haloU = {}
    this._probe = new Float32Array(3)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.bones)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, 4, capacity * jointCount)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  }
  reset(s, plan, active) {
    this.active = active
    this.strip = s
    this.services = new GroundServices(plan, active)
  }
  update(world, plan, u, active = false) {
    const s = world.runway
    if (s !== this.strip || this.active !== active) this.reset(s, plan, active)
    const ground = world.elevation(u.aircraft)
    const plane = aircraftNearStand(s, u, ground?.h)
    this.guide = guidance(s.code, plane, u.time)
    this.actors = peopleAt(plan, this.guide, u.time, this.services.walkTime, active)
    return this.services.step(u.time, plane)
  }
  draw(world, u) {
    const s = this.strip,
      gl = this.gl
    const nearby = []
    for (const [i, actor] of this.actors.entries()) {
      const [x, z] = localPosition(s, actor.a, actor.b)
      const distance = Math.hypot(x - u.eye[0], z - u.eye[2])
      if (distance > 313) continue
      this._probe[0] = x
      this._probe[1] = 0
      this._probe[2] = z
      const ground = world.visibleSurface(this._probe)
      if (!ground || ground.z < 11 || Math.abs(ground.h - u.eye[1]) > 221) continue
      pose(actor, this.poses, i)
      const h = ground.h
      let sx = 0,
        sz = 0
      if (distance < 73) {
        this._probe[0] = x + 1
        this._probe[2] = z
        sx = (world.visibleSurface(this._probe)?.h ?? h) - h
        this._probe[0] = x
        this._probe[2] = z + 1
        sz = (world.visibleSurface(this._probe)?.h ?? h) - h
      }
      const slope = [sx, sz]
      nearby.push({
        distance,
        options: {
          crewOrigin: [x, h, z],
          crewRotation: modelMatrix(basis(s.heading + actor.yaw)),
          size: actor.scale,
          marshal: +(actor.role === 'guide'),
          actorIndex: i,
          slope,
        },
      })
    }
    this.visible = nearby.length
    if (!nearby.length) return
    this.low ??= crewMesh(gl, false)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.bones)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 4, jointCount * capacity, gl.RGBA, gl.FLOAT, this.poses)
    const shader = this.shader
    const du = Object.assign(this._u, u)
    du.bones = 0
    du.crewShadow = 0
    shader.use(du)
    const set = (options) => {
      for (const key in options) shader.set(key, options[key])
    }
    for (const { options, distance } of nearby) {
      set(options)
      const model = distance < 42 ? (this.high ??= crewMesh(gl, true)) : this.low
      model.draw()
    }
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    shader.set('crewShadow', 1)
    for (const { options, distance } of nearby) {
      if (distance > 73) continue
      set(options)
      this.low.draw()
    }
    gl.depthMask(false)
    if (nearby[0].options.marshal) {
      const hu = Object.assign(this._haloU, u, nearby[0].options)
      hu.bones = 0
      this.halo.use(hu)
      gl.bindVertexArray(null)
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE)
      gl.drawArrays(gl.POINTS, 0, 16)
    }
    gl.depthMask(true)
    gl.disable(gl.BLEND)
    gl.bindTexture(gl.TEXTURE_2D, null)
  }
}
