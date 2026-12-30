import { program } from './gl.js'
import { cameraMatrix, clamp } from './math.js'
import { steadyView } from './camera-response.js'
import { glassCapacity, GlassWater, blade, glassFlow, sweepResolution } from './glass-water.js'

// Unfolded pane coordinates in metres. Beyond each windscreen post the
// pane turns aft. The eye moves in the same frame as the cockpit mesh.
const pane = `
uniform vec3 head;
uniform mat3 cabin;
uniform vec4 profile;
uniform vec2 lens;
vec4 place(vec2 coord){
 float edge=coord.x<0.?profile.z:profile.w;
 float turn=max(0.,abs(coord.x)-edge);
 vec3 surface=vec3(coord.x-sign(coord.x)*turn*.87,
                    .84*coord.y,
                    -profile.x+profile.y*coord.y+turn);
 vec3 v=cabin*(surface-head);
 return vec4(v.xy/lens,v.z-.024,v.z);
}
vec2 corner(){
 return vec2(float(gl_VertexID&1),float(gl_VertexID>>1))*2.-1.;
}
`
const beadVertex =
  pane +
  `
layout(location=0) in vec4 drop;
layout(location=1) in vec4 motion;
out vec2 local;
flat out vec2 axis;
flat out vec4 bead;
void main(){
 vec2 centre=drop.xy;
 vec2 velocity=motion.xy;
 float speed=length(velocity);
 vec2 along=speed<.003?vec2(0.,1.):velocity/speed;
 vec2 across=vec2(along.y,-along.x);
 float radius=drop.z;
 float tail=clamp(speed*(.018+.104*motion.w)/radius,0.,25.)*smoothstep(.0014,.0039,radius);
 local=corner()*vec2(1.25,1.39+.5*tail)-vec2(0.,.5*tail);
 vec4 anchor=place(centre);
 vec4 upward=place(centre+along*radius);
 vec2 screen=upward.xy*anchor.w-anchor.xy*upward.w;
 axis=screen/max(.0000001,length(screen));
 bead=vec4(tail,drop.w,motion.z,radius);
 gl_Position=place(centre+radius*(local.x*across+local.y*along));
}`
const beadFragment = `
uniform sampler2D behind;
uniform vec2 viewport;
uniform float light,pulse,panel,night,landing,snow;
in vec2 local;
flat in vec2 axis;
flat in vec4 bead;
out vec4 frag;
void main(){
 float tail=bead.x;
 float seed=bead.y;
 vec2 p=local;
 float trail=clamp((-p.y-.2)/max(.001,tail),0.,1.);
 float wobble=sin(7.*trail+14.*seed)+.45*sin(22.*trail+2.*seed);
 float breakup=sin(11.*seed+4.15*p.y)+.3*cos(45.*seed+1.52*p.y);
 float shape=1.+.08*sin(seed*17.+3.*p.y);
 float taper=1.-smoothstep(.05,1.,trail);
 p.x+=wobble*(.046+.23*trail);
 float rim=1.-smoothstep(.12,1.,-p.y);
 float width=mix(.072+.25*taper*taper+.066*breakup,shape,rim);
 float running=smoothstep(.2,1.36,tail);
 vec2 cap=p;
 cap.x*=1.+.076*wobble;
 cap.y*=.958-.065*running;
 vec2 stream=vec2(p.x/width,max(0.,-p.y-tail)*2.5);
 float path=running*(1.-smoothstep(-1.,-.32,p.y));
 vec2 q=mix(cap,stream,path);
 float r=length(q);
 float aa=clamp(.56*fwidth(r),.075,.58);
 float border=1.-smoothstep(1.-aa,1.+aa,r);
 if(border<.004)discard;
 float fade=mix(1.,(.15+.59*taper)*(.84+.31*breakup),path);
 // Reading the actual scene after airframe and precipitation keeps city
 // lights, lightning, hills and other aircraft in the moving glints.
 vec2 N=mat2(axis.y,-axis.x,axis)*q;
 float z=sqrt(max(0.,1.-r*r));
 vec2 tc=gl_FragCoord.xy/viewport;
 vec2 off=vec2(-N.x,-N.y-.19)*(.045+.005*seed+.046*z);
 off.x*=viewport.y/viewport.x;
 vec3 lens=textureLod(behind,tc+off,0.).rgb;
 vec3 sky=textureLod(behind,tc+vec2(.041*N.x,.095-.046*N.y),0.).rgb;
 vec3 pool=textureLod(behind,tc+.45*off,0.).rgb;
 float edge=smoothstep(.6,1.,r);
 float hot=smoothstep(.51,.87,N.y)*(1.-.77*edge);
 float sparkle=max(.0,1.-2.4*length(N-vec2(-.34,.48)));
 float focus=smoothstep(.18,.84,-N.y)*(1.-edge*.65);
 vec3 white=vec3(.835,.917,1.);
 vec3 col=mix(lens,pool,.33)*(.66+.24*z-.44*edge);
 col+=sky*(.094+.58*hot);
 col+=white*(.41*hot+.69*sparkle+.25*focus)*(.167+.875*light+.83*pulse);
 col+=vec3(1.,.63,.32)*panel*focus*(.055+.24*night);
 col+=white*night*(.057*edge+.218*landing*hot+.12*sparkle);
 col+=night*max(lens,pool)*smoothstep(.22,.58,max(lens.r,lens.g));
 if(snow>.5){
  float hex=1.+.22*cos(6.*atan(q.y,q.x)+seed*12.);
  float flake=1.-smoothstep(hex*.62-aa,hex+aa,r);
  vec3 frost=vec3(.88,.93,.99)*(.22+.78*light+.65*pulse)+vec3(.14,.18,.24)*night*(1.+landing);
  col=mix(col,frost,flake*.88);
  border=max(border,flake*.92);
 }
 frag=vec4(col,border*fade*bead.z*mix(.54,.93,smoothstep(.001,.004,bead.w)));
}`

// A thin film scatters runway lights. Use one continuous surface for the
// three panels and read the wiper's angular trace only in its swept arc.
const filmVertex =
  pane +
  `
out vec2 metres;
void main(){
 vec2 part=corner()*.5+.5;
 vec2 span=gl_InstanceID==0?vec2(-profile.z,profile.w):
    gl_InstanceID==1?vec2(-1.54,-profile.z):vec2(profile.w,1.54);
 metres=vec2(mix(span.x,span.y,part.x),mix(-.36,.596,part.y));
 gl_Position=place(metres);
}`
const filmFragment = `
uniform vec4 rig,arc;
uniform sampler2D behind,sweep;
uniform vec2 viewport;
uniform float light,night,panel,pulse,time;
in vec2 metres;
out vec4 frag;
vec3 scatter(vec2 tc){
 vec3 v=textureLod(behind,tc,0.).rgb;
 return v*smoothstep(.21,.51,max(v.r,max(v.g,v.b)));
}
vec3 hash(vec2 p){
 vec3 a=fract(vec3(p.xyx)*vec3(.1031,.103,.0973));
 a+=dot(a,a.yzx+33.33);
 return fract((a.xxy+a.yzz)*a.zyx);
}
void main(){
 vec2 d=metres-rig.xy;
 float r=length(d);
 float theta=(atan(d.y,-d.x)-arc.x)/arc.y;
 float band=smoothstep(rig.z,rig.z+.006,r)*(1.-smoothstep(rig.w-.004,rig.w,r));
 float path=band*smoothstep(-.006,.009,theta)*(1.-smoothstep(.991,1.006,theta));
 float passed=arc.z*path*textureLod(sweep,vec2(theta,.5),0.).r;
 float film=arc.w*(1.-passed);
 // Varying patches of fine beads reform after the rubber passes.
 vec2 grain=mat2(.867,.498,-.498,.867)*metres*124.;
 grain+=.941*sin(grain.yx*.274)+.479*cos(.446*grain);
 // Random row displacement breaks up the subtle lattice at grazing angles.
 grain.x+=hash(vec2(floor(grain.y),.876)).x;
 vec3 seed=hash(floor(grain));
 float t=fract(time*(.23+.29*seed.y)+seed.z);
 vec2 point=fract(grain)-(.22+.56*seed.xy);
 float s=length(point);
 float radius=.049+.109*seed.z;
 float dotAA=clamp(.65*length(fwidth(metres*124.)),.049,.213);
 float mask=1.-smoothstep(radius-dotAA,radius+dotAA,s);
 mask*=smoothstep(0.,.055,t)*(1.-smoothstep(.6,1.,t))*smoothstep(.2,.85,seed.z);
 float fine=mask*film*(.71+.33*seed.y);
 vec2 tc=gl_FragCoord.xy/viewport;
 vec3 raw=textureLod(behind,tc,0.).rgb;
 vec3 tone=vec3(.73,.846,1.)*(light+.56*pulse+.133*night);
 float wave=sin(513.*r)+.49*sin(975.*r)+.21*sin(220.*r);
 float residue=arc.w*passed*passed*(.033+.046*abs(wave));
 float veil=film*.048+residue;
 vec3 col=mix(raw,tone,veil);
 col+=fine*(mix(-.36*raw,.46*tone+.054,smoothstep(-.048,.068,point.y)));
 // Subtle interior instrument bounce reflection on the windshield at dusk/night.
 float bounceMask=clamp((.55-metres.y)/.95,0.,1.)*panel*(.15*night+.06*smoothstep(.25,.9,1.-light));
 col+=vec3(.18,.32,.48)*bounceMask*(.14+.16*film);
 if(night>.1){
   vec3 glare=vec3(0.);
   vec2 px=vec2(1./viewport.x,1./viewport.y);
   float jitter=seed.x*2.;
   for(int i=0;i<5;i++){
     float a=float(i)*2.4+.31;
     vec2 delta=vec2(cos(a),sin(a))*px;
     glare+=scatter(tc+delta*(3.2+float(i)));
     glare+=scatter(tc+delta*(8.+float(i)*3.2+jitter))*.69;
   }
   col+=glare*night*(.085*film+.113*residue+.17*fine);
   float bounce=exp(-13.*abs(metres.y+.19));
   col+=vec3(.073,.051,.022)*bounce*panel*night*film;
 }
 frag=vec4(col,1.);
}`

const armVertex =
  pane +
  `
uniform vec4 rig;
uniform float angle;
out vec2 metres;
void main(){
 vec2 line=vec2(-cos(angle),sin(angle));
 vec2 vertex=corner();
 metres=rig.xy+line*mix(-.028,rig.w+.012,vertex.x*.5+.5)
            +vec2(line.y,-line.x)*.037*vertex.y;
 gl_Position=place(metres);
}`
const armFragment = `
uniform vec4 rig;
uniform float angle;
uniform float light,night,panel,pulse;
in vec2 metres;
out vec4 frag;
float aa;
float segment(vec2 p,vec2 a,vec2 b,float size){
 vec2 d=b-a;
 float t=clamp(dot(p-a,d)/dot(d,d),0.,1.);
 return 1.-smoothstep(size-aa,size+aa,length(p-a-t*d));
}
float disc(vec2 p,vec2 x,float r){
 return 1.-smoothstep(r-aa,r+aa,length(p-x));
}
void main(){
 aa=max(.00036,.5*length(fwidth(metres)));
 vec2 d=metres-rig.xy;
 float at=angle;
 vec2 line=vec2(-cos(at),sin(at));
 vec2 p=vec2(dot(d,line),dot(d,vec2(line.y,-line.x)));
 if(abs(p.y)>.038||p.x<-.024||p.x>rig.w+.01)discard;
 float blade=segment(p,vec2(rig.z,0.),vec2(rig.w,0.),.0065);
 float edge=segment(p,vec2(rig.z,.0036),vec2(rig.w,.0036),.0012);
 float bracket=segment(p,vec2(rig.z+.023,.002),vec2(.304,.015),.0032);
 bracket=max(bracket,segment(p,vec2(.304,.015),vec2(rig.w-.029,.002),.0032));
 float bar=segment(p,vec2(.002,0.),vec2(.229,-.023),.0086);
 bar=max(bar,segment(p,vec2(.229,-.023),vec2(.323,.007),.0066));
 float inlay=segment(p,vec2(.027,.003),vec2(.223,-.016),.0016);
 float fast=disc(p,vec2(.323,.007),.0115);
 float cap=disc(p,vec2(0.),.021);
 float bolt=max(disc(p,vec2(0.),.009),disc(p,vec2(.323,.007),.004));
 float metal=max(max(bracket,bar),max(fast,cap));
 float mask=max(metal,blade);
 float glint=max(inlay,max(bolt,edge*.69));
 float value=.036+.057*metal+.167*glint+.042*bracket;
 vec3 rubber=value*vec3(.94,.98,1.08)*(.42+.74*light+.9*pulse);
 rubber+=vec3(.11,.066,.025)*night*panel*(.44*metal+.5*bolt);
 frag=vec4(rubber,mask);
}`

export class Windshield {
  constructor(gl) {
    this.gl = gl
    this.beads = program(gl, beadVertex, beadFragment)
    this.arm = program(gl, armVertex, armFragment)
    this.film = program(gl, filmVertex, filmFragment)
    this.buffer = gl.createBuffer()
    this.vao = gl.createVertexArray()
    this.data = new Float32Array(glassCapacity * 8)
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW)
    for (let i = 0; i < 2; i++) {
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16)
      gl.vertexAttribDivisor(i, 1)
    }
    gl.bindVertexArray(null)
    this.history = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this.history)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, sweepResolution, 1)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    this.behind = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, this.behind)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    this._frameU = {}
    this._rig = new Float32Array([blade.x, blade.y, blade.root, blade.tip])
    this._arc = new Float32Array(4)
  }
  select(f) {
    if (this.flight === f) return
    this.flight = f
    this.time = null
    this.water = new GlassWater(f.spec.id)
    this.profile =
      f.spec.id === 'sport'
        ? [0.679, 0.529, 0.34, 0.794]
        : this.water.wiper.present || f.spec.id === 'jet'
          ? [0.799, 0.521, 0.526, 0.526]
          : [0.694, 0.557, 0.567, 0.567]
  }
  update(f, dir, u, inside) {
    this.select(f)
    const dt = this.time === null ? 0 : clamp(u.time - this.time, 0, 0.16)
    this.time = u.time
    const wet = this.water
    if (!wet.count && !u.rain) {
      if (wet.wiper.present) wet.wiper.step(dt, 0, !!f.systems.master)
      if (!inside && (this.width ?? 0) > 1) {
        const gl = this.gl
        gl.bindTexture(gl.TEXTURE_2D, this.behind)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, null)
        gl.bindTexture(gl.TEXTURE_2D, null)
        this.width = this.height = 0
      }
      return
    }
    const baseFlow = glassFlow(dir, f.speed, u.windSpeed - 3, u.windAxis)
    const flow =
      u.snow > 0.5
        ? { ...baseFlow, across: baseFlow.across * 0.25, along: baseFlow.along * 0.2 }
        : baseFlow
    if (inside || wet.count) {
      this.water.step(dt, u.rain, flow, !!f.systems.master)
    } else {
      // The first switch to the pilot's seat during a shower should not
      // reveal a completely dry pane. Track its saturation cheaply offscreen.
      wet.water += (u.rain - wet.water) * (1 - Math.exp(-2.1 * dt))
      wet.wiper.step(dt, u.rain, !!f.systems.master)
    }
  }
  upload(hdr) {
    const { gl, water, data } = this
    const width = gl.drawingBufferWidth,
      height = gl.drawingBufferHeight
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.behind)
    if (width !== this.width || height !== this.height || hdr !== this.hdr) {
      this.hdr = hdr
      this.width = width
      this.height = height
      if (hdr)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null)
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, width, height, 0, gl.RGB, gl.UNSIGNED_BYTE, null)
    }
    // main.js requests an opaque canvas. RGB8 is compatible with its
    // colour buffer even when ANGLE internally uses an RGBX surface.
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, width, height)
    for (let i = 0, j = 0; i < water.count; i++) {
      const d = water.pool[i]
      data[j++] = d.x
      data[j++] = d.y
      data[j++] = d.r
      data[j++] = d.seed
      data[j++] = d.vx
      data[j++] = d.vy
      data[j++] = Math.min(1, d.age * 28, (d.life - d.age) * 4)
      data[j++] = d.rivulet
    }
    const w = water.wiper
    for (let i = 0; i < w.trace.length; i++) w.sweep[i] = 255 * w.trace[i]
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.history)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w.sweep.length, 1, gl.RED, gl.UNSIGNED_BYTE, w.sweep)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, water.count * 8)
  }
  draw(u, cockpit) {
    const { gl, water } = this
    if (!cockpit?.cam) return
    const w = water.wiper
    const s = this.flight.systems
    const frame = Object.assign(this._frameU, u)
    frame.head = cockpit.head
    frame.cabin = steadyView(cameraMatrix(cockpit.cam), u.lens, u)
    frame.rig = this._rig
    frame.profile = this.profile
    frame.panel = +!!s.panel
    frame.landing = +!!s.landing
    frame.behind = 0
    frame.sweep = 1
    if (water.count) {
      this.upload(u.hdrSky)
      this._arc[0] = blade.parked
      this._arc[1] = blade.travel
      this._arc[2] = +w.present
      this._arc[3] = water.water
      frame.arc = this._arc
      this.film.use(frame)
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 3)
      gl.bindVertexArray(this.vao)
      this.beads.use(frame)
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, water.count)
      gl.bindVertexArray(null)
    }
    if (w.present) {
      frame.angle = w.angle
      this.arm.use(frame)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    }
  }
}
