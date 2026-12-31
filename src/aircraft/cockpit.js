import { fleetPanel, pickFleet, fleetLens } from './fleet-panel.js'
import { fleetMesh } from './fleet-cockpit.js'
import { FmsDisplay, navPick } from '../flight/fms-display.js'
import { HeadPhysics } from '../flight/head-physics.js'
import { dash960, controls960 } from './tbm-controls.js'
import { tbmControl, leverPoint, leverAngle, leverPivot } from './tbm.js'
import { Shape } from './aircraft.js'
import { program, texture } from '../engine/gl.js'
import { skyFillGLSL } from '../engine/environment.js'
import { materialsGLSL } from '../engine/materials.js'
import { nearRange } from '../engine/optics.js'
import { steadyView } from '../engine/camera-response.js'
import {
  PI,
  add,
  sub,
  mul,
  orient,
  basis,
  clamp,
  damp,
  cameraMatrix,
  modelMatrix,
  dot,
} from '../engine/math.js'
import { skySeat } from './c172-cabin.js'
import { CockpitDisplay, panelWidth, panelHeight, buttonY, switchX } from './display.js'
import { switches } from './systems.js'
import { skyhawkMesh } from './c172-model.js'
import { pick172, targets as skyTargets, at as skyPoint } from './c172-layout.js'
import { citationMesh } from './cj4-model.js'
import { pickCJ4, seat as citationSeat, targets as jetTargets } from './cj4-layout.js'

// Local cabin axes in metres from the pilot's nominal eye position. All
// markings and hit tests use the same physical panel dimensions.
const scale = 0.00086,
  zFace = -0.812,
  top = -0.214
const panelPoint = (x, y, dz = 0) => [(x - panelWidth / 2) * scale, top - y * scale, zFace + dz]

// Project the grip, rather than its mounting screw, onto the display atlas.
// The illuminated corners then stay around the control as the seat moves.
function checklistGuide(canvas, app, head) {
  if (!app.checklist || !app.hud || app.walk || app.state !== 'flight') return
  const f = app.flight,
    s = f.systems
  if (s.fleet) return
  const checklist = app.circuit?.checklist(f) ?? s.checklist(f, app.start === 2)
  let id = checklist.items.find((row) => !row[2])?.[1]
  if (!id || id === '…' || (id === 'engine' && s.engine === 'starting')) return
  const ctx = canvas.getContext('2d')
  const frame = (x, y, w, h) => {
    ctx.save()
    ctx.translate(x, y)
    ctx.strokeStyle = '#6ff4ff'
    ctx.shadowColor = '#1cb8f6'
    ctx.shadowBlur = app.settings?.quality && !app.settings?.touch ? 6 : 0
    ctx.lineWidth = s.c172 || s.cj4 ? 2.3 : 4
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.beginPath()
    for (const dx of [-1, 1])
      for (const dy of [-1, 1]) {
        ctx.moveTo(dx * w, dy * h * 0.44)
        ctx.lineTo(dx * w, dy * h)
        ctx.lineTo(dx * w * 0.46, dy * h)
      }
    ctx.stroke()
    ctx.restore()
  }
  if (s.c172 || s.cj4) {
    if (id === 'S') id = 'powerLever'
    if (s.cj4 && (id === 'engine' || id === 'fuel')) {
      const i = s.cj4.engines.findIndex(
        (e) => (id === 'engine' ? e.state !== 'off' : e.fuel) === s.wentFlying,
      )
      if (i < 0) return
      id = 'cj4-' + (i ? 'r' : 'l') + (id === 'engine' ? '-start' : '-fuel')
    }
    if (s.cj4 && id === 'powerLever') return
    const target = s.c172
      ? skyTargets(s, f.throttle).find((t) => t[3] === id)
      : jetTargets(s, f.throttle, f.gear).find((t) => t[1] === id)
    if (!target) return
    const p = s.c172 ? skyPoint(...target) : target[0]
    const k = ((s.c172 ? -0.735 : -0.909) - head[2]) / (p[2] - head[2])
    const x = (head[0] + (p[0] - head[0]) * k) * 1000 + (s.c172 ? 281 : 373)
    const y = -(head[1] + (p[1] - head[1]) * k) * 1000 - (s.c172 ? 158 : 152)
    const w = s.c172 ? target[4] : target[2] * 1000
    const h = s.c172 ? target[5] : target[3] * 1000
    frame(x, Math.min(y, (s.c172 ? 420 : 446) - h - 3), w, h)
  } else {
    const i = switches.findIndex(([name]) => name === id)
    if (i >= 0 && s.has(id)) frame(switchX(i), buttonY, 51, 56)
  }
}
const graphite = [0.125, 0.142, 0.157],
  charcoal = [0.064, 0.071, 0.085],
  rubber = [0.035, 0.039, 0.046],
  alloy = [0.48, 0.52, 0.58, 3],
  chrome = [0.81, 0.85, 0.87, 3],
  red = [0.82, 0.064, 0.045],
  blue = [0.04, 0.38, 0.62]
const vertex = `
layout(location=0) in vec3 point;
layout(location=1) in vec3 normal;
layout(location=2) in vec4 paint;
layout(location=3) in vec2 coord;
uniform vec3 offset;
uniform mat3 rotation,view;
uniform vec4 shaftA,shaftB,shaftC;
uniform vec2 lens;
uniform vec3 head;
uniform float visiting;
out vec2 uv;
out vec3 N,ray,localPoint;
out vec4 material;
void main(){
  vec3 position=point;
  vec3 face=normal;
  if(paint.a>=20.){
    int i=int(paint.a)-20;
    float a=-(i<4?shaftA[i]:i<8?shaftB[i-4]:shaftC[i-8]);
    mat2 turn=mat2(cos(a),sin(a),-sin(a),cos(a));
    position.xy+=turn*coord-coord;
    face.xy=turn*normal.xy;
  }
  ray=rotation*position+offset-head;
  localPoint=ray+head;
  vec3 v=view*ray;
  gl_Position=vec4(v.xy/lens,1.003*v.z-.024,v.z);
  if(visiting>.5)gl_Position=vec4(v.xy/lens,((400.+.035)*v.z-2.*.035*400.)/(400.-.035),v.z);
  N=rotation*face;
  material=paint;uv=coord;
}`
const fragment = `
uniform sampler2D display,pedestal;
uniform vec3 sunlight;
uniform float brightness,lamps,tbm,skyhawk,radio,visiting,citation;
in vec2 uv;
in vec3 N,ray,localPoint;
in vec4 material;
out vec4 frag;
uniform vec3 sun;
uniform float light,warmth;
uniform mat3 airframe;
${skyFillGLSL}${materialsGLSL}
// Does the sun reach this point through the windscreen or a side window?
float sunbeam(vec3 p){
  vec3 s=sunlight;
  if(s.y<.02)return 0.;
  float roof=skyhawk>.5?.3:.36,wall=skyhawk>.5?.56:.66,front=skyhawk>.5?-.42:-.36;
  float up=max(0.,roof-p.y)/s.y;
  float side=(wall-abs(p.x)*sign(p.x*s.x+1e-6))/max(.001,abs(s.x));
  vec3 q=p+s*min(up,max(0.,side));
  float soft=.02+.03*min(up,2.);
  float ahead=1.-smoothstep(front-soft,front+soft,q.z);
  float window=smoothstep(-.12-soft,-.12+soft,q.y)*step(side,up)*smoothstep(-.62,-.55,q.z);
  // The posts beside the windscreen throw two narrow shadows.
  float post=smoothstep(.02,.05,abs(abs(q.x)-wall+.06+.35*max(0.,q.y)));
  return max(ahead*(q.z<-.55?post:1.),window);
}
// Glass above and ahead, dark trim below and behind.
float glazed(vec3 ray){
  float level=smoothstep(-.12,.16,ray.y)*(1.-.82*smoothstep(.55,.85,ray.y));
  return .06+.94*level*mix(.45,1.,smoothstep(.35,-.25,ray.z));
}
vec3 furnished(vec3 base,vec3 n,vec3 dir,float rough,float metal,float layer,float scale,float depth){
  vec4 r=relief(localPoint,n,layer,scale);
  n=normalize(n+depth*r.xyz);
  rough=clamp(steadyRoughness(n,rough*(1.+r.w)),.07,1.);
  vec3 ray=reflect(dir,n);
  // The skylight comes from a slanted opening in front of the pilot.
  float facing=.5+.5*dot(n,normalize(vec3(0.,.72,-.42)));
  float well=.3+.7*smoothstep(-1.,-.2,localPoint.y);
  vec3 fill=skyFill(airframe*normalize(n+vec3(0.,.9,-.5)));
  fill*=fill*(.12+.5*facing*facing)*well;
  Surface s=surfaceOf(base,n,rough,metal,sunbeam(localPoint));
  s.ao=well;
  float seen=mix(glazed(ray),.4,rough*rough);
  // Where no window is mirrored, the metal shows the lit cabin itself.
  vec3 room=surroundings(airframe*ray,rough)*seen+fill*.62*(1.-seen);
  return sqrt(illuminate(s,dir,fill,room,vec3(0.),sunlight,sunEnergy()));
}
// Screens emit their own light. The film curve would otherwise turn their
// white into the grey of a printed label.
vec3 emitted(vec3 c){
  if(environmentPower<.5)return c;
  return max(vec3(0.),mix(vec3(dot(c,vec3(.2126,.7152,.0722))),c,1.12)*1.17);
}
float grainAt(vec3 p){
  p=fract(floor(p)*vec3(.1031,.103,.0973));
  p+=dot(p,p.yzx+33.33);
  return fract((p.x+p.y)*p.z);
}
void main(){
  if(visiting>.5&&tbm>.5&&(localPoint.z>-.038||localPoint.y>.211))discard;
  vec3 dir=normalize(ray),n=normalize(N);
  if(dot(n,dir)>0.)n=-n;
  float diffuse=.62+.26*n.y+.28*max(0.,dot(n,sunlight));
  float spec=max(.0,dot(reflect(dir,n),sunlight));
  float rim=pow(1.-abs(dot(n,dir)),3.);
  float grain=grainAt(localPoint*1260.);
  vec3 mirror=reflect(dir,n);
  // A broad skylight broken by the windscreen posts. Ambient specular
  // response moves with the eye, while abrasions remain on the instrument.
  float window=smoothstep(-.08,.22,mirror.y)*(1.-smoothstep(.49,.9,mirror.y));
  window*=.27+.73*smoothstep(.009,.076,abs(mirror.x+.17*mirror.y-.27));
  float shade=.65+.35*smoothstep(-.9,-.18,localPoint.y);
  vec3 skyLight=vec3(.617,.794,1.)*window*brightness;
  vec3 col=material.rgb;
  if(material.a>15.5 && material.a<16.5){
    // Laminate: light grazing the windscreen picks up the dashboard,
    // dust and faint swept cleaning marks in different focal planes.
    vec2 p=localPoint.xy;
    float edge=smoothstep(.12,.76,abs(p.x));
    float fade=(1.-smoothstep(.38,.56,p.y))*smoothstep(-.35,-.15,p.y);
    float halo=pow(max(0.,dot(dir,sunlight)),14.);
    float dust=smoothstep(.984,1.,grainAt(localPoint*518.));
    vec2 sampleUV=vec2(.5-.61*p.x-.12*dir.x,.63+1.47*p.y-.29*dir.y);
    vec3 panel=textureLod(display,sampleUV,3.8).rgb;
    float pool=1.-smoothstep(.37,.52,abs(sampleUV.y-.5));
    float radius=length(p+vec2(.3,.49));
    float sweep=(.5+.5*sin(538.*radius))*(1.-smoothstep(.1,.53,abs(radius-.61)));
    float opacity=.018+.049*edge+halo*.061+dust*(.035+.117*halo)+sweep*.013*halo;
    col=vec3(.42,.57,.68)*brightness+vec3(.71,.54,.32)*halo;
    col+=panel*(1.5+.41*lamps)*pool;
    frag=vec4(col,opacity*fade);return;
  }else if(material.a>=19.5){
    col=material.rgb*(.12+.86*brightness+lamps*vec3(.78,.54,.29)*(1.-brightness));
  }else if(material.a>14.5){
    col=texture(display,uv).rgb*(.84+.15*brightness);
    col+=vec3(.052,.083,.113)*pow(1.-abs(dot(n,dir)),3.)*brightness;
  }else if(material.a>10.5){
    vec3 base=texture(display,uv).rgb;
    float ink=smoothstep(.29,.8,max(base.g,base.r));
    float sky=smoothstep(-.26,.38,reflect(dir,n).y+.26*dir.x);
    float ann=step(13.5,material.a)*smoothstep(.13,.48,max(base.g,base.r)-min(base.r,base.b));
    float cover=1.-.38*exp(-uv.y*12.)-.12*smoothstep(.76,1.,uv.y);
    float grazing=smoothstep(-.1,1.,dot(n,sunlight));
    float pool=.5+.5*cos(uv.x*31.416);
    vec3 day=vec3(.98,1.,1.035)*(.116+(.80+.145*grazing)*brightness*cover);
    vec3 instrument=vec3(.98,.71,.43)*lamps*(.17+.66*ink+.14*pool)*(1.-.76*brightness);
    col=base*(day+instrument);
    if(material.a>12.5&&material.a<13.5)col=base*(.875+.12*brightness);
    else col=mix(col,base,.9*ann);
    if(material.a>11.5&&material.a<13.5){
      col+=vec3(.064,.087,.122)*sky*brightness*(.28+rim)+brightness*.24*pow(spec,190.);
    }else{
      float grain=fract(uv.x*2947.2+fract(uv.y*1743.)*172.3);
      col+=brightness*(.012*(grain-.5)+.022*pow(spec,42.));
    }
  }else if(material.a>8.5){
    vec3 base=texture(display,uv).rgb;
    float sky=smoothstep(-.24,.55,reflect(dir,n).y+.17*dir.x);
    if(material.a>9.5){
      col=emitted(base)*citation+vec3(.037,.055,.074)*sky*brightness*(.54+rim);
      col+=.15*brightness*pow(spec,210.);
    }else{
      float lit=smoothstep(.2,.48,max(max(base.r,base.g),base.b)-min(min(base.r,base.b),base.g));
      float ink=smoothstep(.32,.69,base.g);
      vec3 paper=base*vec3(.98,1.,1.035)*(.105+.86*brightness);
      paper+=base*ink*vec3(.74,.59,.38)*lamps*(1.-.72*brightness);
      col=mix(paper,emitted(base)*citation,lit);
    }
  }else if(material.a>7.5){
    col*=.48+.71*lamps+.19*brightness;
  }else if(material.a>6.5){
    vec3 q=localPoint+vec3(-.269,.82,-1.53);
    float ao=.46+.54*smoothstep(-.17,.42,q.y);
    float w=sin(q.z*408.+q.x*277.)*cos(331.*q.y+q.x*313.);
    float spill=exp(-6.*abs(q.x))*.18+.19*max(0.,n.y);
    float bounce=.081+brightness*(.6+.18*n.y+.17*max(0.,dot(n,sunlight)));
    col=col*(bounce*ao*(1.+.052*w)+lamps*spill*vec3(1.,.68,.39));
    col+=brightness*(.075*rim+.145*pow(spec,31.));
    if(environmentPower>.5)col=furnished(material.rgb,n,dir,.9,0.,3.,5.,.5)+material.rgb*lamps*spill*vec3(1.,.68,.39);
  }else if(material.a>4.5){
    vec2 mm=uv*vec2(1100.,475.);
    bool glass=material.a>5.5;
    vec3 base=texture(display,uv).rgb;
    float edge=1.-.28*exp(-.042*mm.y);
    vec3 panelLight=vec3(.99,.72,.43)*lamps*(1.-.72*brightness);
    vec3 light=vec3(.95,1.,1.04)*brightness*edge;
    // Shielded filament lamps above the scale and a weaker spill onto the
    // switch rail. The dark dial face remains black when the numerals glow.
    float pool=pow(max(0.,cos((mm.x-50.)*.027)),2.);
    float ink=smoothstep(.13,.75,base.r);
    col=base*(light+panelLight*(glass?.71+.32*ink:.24+.57*ink+.09*pool));
    bool monitor=mm.x>816.&&mm.x<1066.&&mm.y>156.&&mm.y<239.;
    bool pilotDisplay=mm.x>595.&&mm.x<726.&&mm.y>12.&&mm.y<31.;
    if(radio>.5&&(monitor||pilotDisplay))col=mix(col,emitted(base),.95);
    if(glass){
      float sky=smoothstep(-.16,.32,reflect(dir,n).y+.23*dir.x);
      col+=vec3(.061,.077,.092)*brightness*sky*(.25+.75*rim);
      col+=brightness*.29*pow(spec,180.);
    }else{
      bool comm=mm.x>570.&&mm.x<750.&&mm.y<280.;
      bool alarm=mm.x>200.&&mm.x<553.&&mm.y<21.;
      if((comm&&radio>.5)||alarm) {
        float glow=smoothstep(.21,.41,max(base.r,base.g)-base.b);
        col=mix(col,base*(1.+.13*lamps),glow);
      }
      col+=vec3(.011,.014,.021)*brightness;
    }
  }else if(material.a>3.5){
    vec3 print=texture(pedestal,uv).rgb;
    col=print*(.059+.96*brightness*diffuse)+lamps*vec3(.62,.43,.226)*smoothstep(.33,.8,print.g);
  }else if(material.a>1.5&&material.a<2.5){
    vec2 px=uv*vec2(1440.,526.);
    bool glass=px.y>66.&&px.y<330.&&((px.x>229.&&px.x<670.)||(px.x>770.&&px.x<1211.));
    if(tbm>.5)glass=px.y>60.&&px.y<302.&&abs(mod(px.x-19.5,467.)-233.5)<205.;
    vec3 base=texture(display,uv).rgb;
    col=glass?emitted(base)*(1.-.06*lamps)+.015*max(0.,dir.x):base*(brightness*.83+.14+.17*lamps);
    col+=vec3(.024,.027,.039)*max(0.,.7-ray.y);
  }else{
    float metal=step(2.6,material.a);
    col*=brightness*diffuse*(.94+.085*grain);
    col+=(mix(.04,.43,metal)*pow(spec,64.)+mix(.068,.23,metal)*rim)*mix(1.,brightness,max(skyhawk,step(.01,citation)));
    col+=lamps*vec3(.061,.029,.009)*max(0.,-dir.y);
    if(skyhawk>.5||citation>.01||tbm<.5){
      col*=1.-metal*.14;float upper=clamp(.52+.49*reflect(dir,n).y,0.,1.);
      col+=brightness*mix(.042,.175,metal)*vec3(.87,.92,1.)*pow(upper,3.);
      col+=lamps*vec3(.36,.19,.077)*diffuse*(.42*metal+material.r);
    }
    float exposed=smoothstep(.19,.77,abs(n.y));
    float scuff=max(0.,grainAt(localPoint*vec3(107.,1295.,510.))-.85);
    float buff=(.08+.48*metal)*exposed*scuff;
    col=col*shade+skyLight*(.063+.206*metal+rim*.11);
    col+=brightness*(buff+grain*.012+.026*exposed);
    // Low warm lights under the panel and a cool fill from the canopy.
    float foot=exp(-11.*abs(localPoint.y+.81)-6.*abs(abs(localPoint.x)-.19));
    col+=foot*(vec3(.11,.061,.023)*lamps+vec3(.047,.053,.065)*brightness);
    if(environmentPower>.5){
      // Moulded, leather-grained trim against brushed and turned metal.
      float shine=max(material.r,max(material.g,material.b))-min(material.r,min(material.g,material.b));
      float knob=smoothstep(.22,.5,shine);
      float rough=metal>.5?.3:mix(.62,.38,knob);
      vec3 base=material.rgb*(1.+.3*buff);
      col=furnished(base,n,dir,rough,metal,metal>.5?1.:2.,metal>.5?6.:11.,metal>.5?.12:.13*(1.-knob));
      vec3 glow=material.rgb*lamps*(vec3(.36,.19,.077)*diffuse+vec3(.16,.08,.03)*max(0.,-dir.y))*(1.-.7*brightness);
      col+=glow+foot*vec3(.11,.061,.023)*lamps;
    }
  }
  bool lens=(material.a>5.5&&material.a<6.5)||(material.a>9.5&&material.a<10.5)||(material.a>11.5&&material.a<13.5);
  if(lens){
    float mask=1.-smoothstep(.23,.77,max(col.r,max(col.g,col.b)));
    float edge=smoothstep(.033,.23,1.-abs(dot(n,dir)));
    float band=exp(-133.*pow(abs(mirror.x-.47*mirror.y+.41),2.));
    if(environmentPower>.5){
      // Cover glass: the dial below plus the mirror image of the windows.
      float f=.04+.96*pow(1.-clamp(abs(dot(n,dir)),0.,1.),5.);
      vec3 seen=surroundings(airframe*mirror,.1)*glazed(mirror);
      float hot=min(30.,microfacets(max(0.,dot(n,sunlight)),max(.03,abs(dot(n,dir))),max(0.,dot(n,normalize(sunlight-dir))),.1));
      col=sqrt(max(vec3(0.),col*col)+f*(seen+sunEnergy()*sunbeam(localPoint)*hot*max(0.,dot(n,sunlight))));
    }else col+=mask*(skyLight*(.09+.085*edge)+brightness*(vec3(.039,.043,.052)*band+.024*grain));
  }else if(abs(material.a-11.)<.5 || abs(material.a-9.)<.5 || abs(material.a-5.)<.5){
    float stripe=exp(-9.*abs(localPoint.x-.51*localPoint.y-.14));
    float wear=grainAt(localPoint*vec3(73.,1082.,115.));
    col*=.9+.11*grain+.095*stripe;
    if(environmentPower>.5){
      // Printed aluminium plates take the same daylight as the trim.
      vec3 plate=furnished(vec3(.5),n,dir,.55,0.,0.,3.,.1)/.5;
      float ink=smoothstep(.2,.5,max(col.r,max(col.g,col.b)));
      col=mix(col*clamp(plate/max(.05,brightness*.9),.45,1.7),col,max(1.-brightness,.35*ink));
      wear=0.;stripe*=.3;
    }
    col+=brightness*(.015*grain+.036*stripe*vec3(1.,.816,.617)+.024*smoothstep(.955,1.,wear));
  }
  frag=vec4(col,1.);
}`
const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1]
function plinth(shape, o, w, h, d, r, color) {
  // Rounded solid with a short bevel along the forward edge.
  const pos = (u, s, z) => {
    const k = Math.floor(u * 4) % 4,
      angle = u * PI * 2
    const x = (k === 0 || k === 3 ? 1 : -1) * (w / 2 - r),
      y = (k < 2 ? 1 : -1) * (h / 2 - r)
    return add(o, [(x + r * Math.cos(angle)) * s, (y + r * Math.sin(angle)) * s, z])
  }
  shape.surface(48, 1, (u, v) => pos(u, 1, -d + v * (d - 0.004)), color)
  shape.surface(48, 1, (u, v) => pos(u, 1 - v * 0.012, -0.004 + v * 0.004), color)
  shape.surface(48, 1, (u, v) => pos(u, 0.988 * v, 0), color)
}
function cockpitMesh(gl, f) {
  const systems = f.systems
  if (systems.fleet) return fleetMesh(gl, f, plinth)
  if (systems.c172) return skyhawkMesh(gl, plinth)
  if (systems.cj4) return citationMesh(gl, plinth)
  const dash = new Shape()
  const cylinder = (front, r, d, mat) => {
    const [x, y, z] = front
    dash.tube([x, y, z - d], front, r, mat, r, 26)
    dash.tube(front, [x, y, z + 0.0003], r, mat, 0, 26)
  }
  plinth(dash, [0, -0.6, -0.822], 1.398, 0.805, 0.29, 0.084, graphite)
  dash.surface(1, 1, (u, v) => [(u - 0.5) * 1.65, -0.28 - v * 1.35, -0.96], rubber)
  dash.surface(1, 1, (u, v) => [(u - 0.5) * 1.8, -1, -1.2 + v * 2.2], rubber)
  for (const side of [-1, 1])
    dash.surface(1, 1, (u, v) => [side * 0.69, -0.28 - v * 1.12, -1 + 2 * u], charcoal)
  // Anti-glare cowling, soft piping and instrument recesses.
  plinth(dash, [0, -0.189, -0.755], 1.36, 0.036, 0.27, 0.017, charcoal)
  // Recessed defroster vents and stitched seam on the glare shield.
  for (const side of [-1, 1]) {
    for (let k = 0; k < 25; k++) {
      const x = side * (0.2 + 0.009 * k)
      dash.tube([x, -0.171, -0.85], [x, -0.171, -0.945], 0.0026, rubber)
    }
    for (let k = 0; k < 70; k++) {
      const x = side * (0.0092 * k)
      dash.tube(
        [x, -0.1708, -0.789],
        [x + side * 0.0056, -0.1708, -0.789],
        0.00083,
        [0.39, 0.33, 0.28],
        0.00083,
        6,
      )
    }
  }
  for (const side of [-1, 1]) {
    const x = side * 0.679
    dash.tube([0, -0.185, -0.753], [x, -0.185, -0.753], 0.012, graphite)
    dash.tube([0, -0.209, -0.753], [x, -0.209, -0.753], 0.004, rubber)
    plinth(dash, [side * 0.658, -0.546, -0.765], 0.063, 0.72, 0.3, 0.025, charcoal)
    plinth(dash, [side * 0.75, -0.81, 0.49], 0.147, 1.0, 1.38, 0.035, graphite)
    dash.tube([side * 0.694, -0.277, -0.89], [side * 0.688, -0.274, 0.48], 0.047, charcoal, 0.061, 32)
    dash.tube([side * 0.678, -0.291, -0.89], [side * 0.672, -0.285, 0.48], 0.007, alloy)
    // Bowed windscreen posts. Four longitudinal surfaces form the canopy seals.
    const point = (t, dx = 0, dz = 0) => [
      side * (0.656 - 0.215 * t - 0.14 * t ** 5 + dx),
      -0.257 + 0.71 * t,
      -0.835 + 0.497 * t + dz,
    ]
    for (let i = 0; i < 22; i++) {
      const t = i / 22,
        next = (i + 1) / 22
      dash.tube(point(t), point(next), 0.029, charcoal, 0.029, 18)
      dash.tube(point(t, -0.017, 0.027), point(next, -0.017, 0.027), 0.0065, [0.21, 0.232, 0.247])
      dash.tube(point(t, 0.032, -0.016), point(next, 0.032, -0.016), 0.008, rubber)
      if (i % 5 === 1) dash.oval(point(t, -0.012, 0.032), [0.004, 0.004, 0.003], alloy, 12)
    }
    dash.tube(point(1), [0, 0.51, -0.31], 0.027, charcoal)
    for (const i of [-0.64, -0.54, -0.44, -0.34, -0.24, -0.14])
      dash.oval([side * 0.662, -0.267, i], [0.006, 0.006, 0.006], alloy, 10)
  }
  dash.surface(
    1,
    1,
    (u, v) => panelPoint(u * panelWidth, v * panelHeight),
    [1, 1, 1, 2],
    (u, v) => [u * 2048, v * 2048],
  )
  dash960(dash, panelPoint, plinth)
  for (let i = 0; i < switches.length; i++) {
    if (!systems.has(switches[i][0])) continue
    const origin = panelPoint(switchX(i), buttonY, 0.004)
    cylinder(origin, 0.019, 0.006, charcoal)
    cylinder(add(origin, [0, 0, 0.002]), 0.014, 0.003, alloy)
    cylinder(add(origin, [0, 0, 0.004]), 0.011, 0.004, rubber)
  }
  const range = panelPoint(1357, 446, 0.032)
  cylinder(range, 0.024, 0.033, rubber)
  cylinder(add(range, [0, 0, 0.002]), 0.02, 0.002, graphite)
  for (let i = 0; i < 26; i++) {
    const a = (i * PI) / 13
    const tip = add(range, [0.024 * Math.cos(a), 0.024 * Math.sin(a), 0])
    dash.tube(tip, add(tip, [0, 0, -0.022]), 0.0016, graphite)
  }
  dash.tube(add(range, [0, 0.009, 0.003]), add(range, [0, 0.02, 0.003]), 0.0015, chrome)
  // Central pedestal and control column.
  plinth(dash, [0, -0.93, -0.3], 0.38, 0.343, 0.54, 0.042, charcoal)
  const switchesGL = [alloy, red, blue].map((mat) => {
    const shape = new Shape()
    shape.tube([0, 0, 0], [0, 0, 0.024], 0.0045, chrome, 0.0055)
    shape.oval([0, 0, 0.023], [0.008, 0.008, 0.012], mat, 16)
    return shape.build(gl)
  })
  return {
    shell: dash.build(gl),
    switchesGL,
    ...controls960(gl, plinth),
  }
}

export class Cockpit {
  constructor(gl) {
    this.gl = gl
    this.shader = program(gl, vertex, fragment)
    this.display = new CockpitDisplay()
    this.tex = texture(gl, this.display.canvas)
    this.texWidth = panelWidth
    this.texHeight = panelHeight
    this.texMipmapped = true
    /** @type {any} */
    this.model = null
    /** @type {any} */
    this.navigator = null
    this.headPhysics = new HeadPhysics()
    this._cockpitU = {}
    this._shaftA = new Float32Array(4)
    this._shaftB = new Float32Array(4)
    this._shaftC = new Float32Array(4)
    this._zero3 = new Float32Array(3)
    this._lens2 = new Float32Array(2)
    this._sunlight = new Float32Array(3)
    this._rotMat = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1])
    this._yokeOff = new Float32Array(3)
    this._switchOff = new Float32Array(3)
    const pane = new Shape()
    pane.surface(
      22,
      3,
      (u, v) => {
        const x = (u - 0.5) * 1.9
        return [x, v * 0.91 - 0.35, -1.03 + v * 0.44 + x * x * 0.33]
      },
      [1, 1, 1, 16],
    )
    this.glass = pane.build(gl)
    this.reset()
  }
  reset() {
    this.head = [0, 0, 0]
    this.zoomView = false
    this.pedestal = false
    this.down = 0
    this.focus = 0
    this.hover = null
    this.cam = null
    this.next = 0
    this.hasFrame = false
    this.headPhysics.reset()
  }
  seatedFrame(f) {
    if (!this.cam || this.systems !== f.systems) return null
    const { f: forward, tan } = this.cam
    const seat = f.systems.c172 ? skySeat : [0, 0.982, -0.89]
    return [
      ...add(seat, this.head),
      Math.atan2(forward[0], -forward[2]),
      Math.asin(clamp(forward[1], -1, 1)),
      tan,
    ]
  }
  camera(f, dir, aspect, zoom, yaw, tilt, dt, settings = null) {
    this.focus = damp(this.focus, +this.zoomView, 7, dt)
    this.down = damp(this.down, +this.pedestal, 9, dt)
    const motion =
      settings && dt > 0
        ? this.headPhysics.step(dt, f, settings, this.focus)
        : { offset: [0, 0, 0], pitch: 0 }
    const skyhawk = !!f.systems.c172,
      citation = !!f.systems.cj4
    const panel = fleetPanel(f.spec.id)
    const lens = panel && fleetLens(panel, aspect, this.focus)
    const pitch =
      (lens
        ? lens.pitch
        : citation
          ? -0.195 - 0.2 * this.focus
          : skyhawk
            ? -0.175 - this.focus * 0.263
            : -0.153 - this.focus * 0.265) +
      tilt +
      motion.pitch -
      0.515 * this.down
    const local = basis(
      yaw +
        (lens
          ? lens.yaw
          : citation
            ? 0.277 * this.focus + 0.337 * this.down
            : skyhawk
              ? 0.113 * this.focus
              : 0),
      pitch,
    )
    const positions = {
      sport: skySeat,
      extra: [0, 0.82, -0.51],
      heli: [0, 0.67, -2.36],
      jet: citationSeat,
      liner: [0, 2.04, -14.19],
      twin: [0, 1.16, -2.9],
      sail: [0, 1.56, -2.8],
      bi: [0, 0.91, -0.63],
    }
    const eye = add(add(this.head, positions[f.spec.id] || [0, 0.982, -0.89]), motion.offset)
    this.flight = f
    this.systems = f.systems
    this.lever = f.throttle
    this.gear = f.gear
    const tan =
      (lens
        ? lens.tan
        : citation
          ? Math.max(0.605 - 0.24 * this.focus, 0.727 / aspect)
          : Math.max(
              0.596 - this.focus * (skyhawk ? 0.182 : 0.202),
              (skyhawk ? 0.57 : 0.74) / aspect,
            )) * zoom
    this.cam = { ...local, tan, aspect }
    return {
      f: orient(dir, local.f),
      u: orient(dir, local.u),
      r: orient(dir, local.r),
      pos: add(f.pos, orient(dir, eye)),
      tan,
      aspect,
    }
  }
  // Intersect the mouse ray with the panel in cabin coordinates. Zooming,
  // moving the seat and banking the aircraft do not change the pick targets.
  pick(x, y) {
    const cam = this.cam
    if (!cam) return null
    const ray = orient(cam, [x * cam.tan * cam.aspect, y * cam.tan, -1])
    const nav = navPick(
      this.systems.fms,
      this.navigator?.keys ?? [],
      cam,
      this.head,
      ray,
      this.flight.spec,
      x,
      y,
    )
    if (nav) return nav
    if (ray[2] >= -0.001) return null
    if (this.systems.fleet) return pickFleet(this.head, ray, this.flight)
    if (this.systems.c172) return pick172(this.head, ray, this.systems, this.lever)
    if (this.systems.cj4) return pickCJ4(this.head, ray, this.systems, this.lever, this.gear)
    if (this.systems.tbm) {
      const grip = leverPoint(this.lever)
      const t = (grip[2] - this.head[2]) / ray[2]
      if (
        t > 0 &&
        Math.abs(this.head[0] + t * ray[0]) < 0.084 &&
        Math.abs(this.head[1] + t * ray[1] - grip[1]) < 0.052
      )
        return 'powerLever'
      if (ray[1] < -0.001) {
        const k = (-0.684 - this.head[1]) / ray[1]
        const x = this.head[0] + ray[0] * k,
          z = this.head[2] + ray[2] * k
        if (k > 0 && Math.abs(z + 0.304) < 0.03 && Math.abs(Math.abs(x) - 0.064) < 0.04)
          return x < 0 ? 'parking' : 'flaps'
      }
    }
    const p = add(this.head, mul(ray, (zFace + 0.018 - this.head[2]) / ray[2]))
    const u = p[0] / scale + panelWidth / 2,
      v = (top - p[1]) / scale
    const action = tbmControl(u, v, this.systems)
    if (action) return action
    if (u > 1302 && u < 1413 && v >= 380 && v < 495) return 'range'
    if (v < 373 || v > 506) return null
    const index = Math.round((u - switchX(0)) / 114)
    const id = switches[index]?.[0]
    return id && this.systems.has(id) ? id : null
  }
  refresh(app, ts) {
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.tex)
    if ((app.state === 'paused' || app.state === 'ended') && this.hasFrame && !app.replay) return
    if (ts >= this.next) {
      const canvas = this.display.update(app, this.hover)
      checklistGuide(canvas, app, this.head)
      if (this.texWidth !== canvas.width || this.texHeight !== canvas.height) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas)
        this.texWidth = canvas.width
        this.texHeight = canvas.height
      } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, canvas)
      const q = app.settings?.quality ?? 1
      const wantMip = q > 0
      if (wantMip !== this.texMipmapped) {
        gl.texParameteri(
          gl.TEXTURE_2D,
          gl.TEXTURE_MIN_FILTER,
          wantMip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR,
        )
        this.texMipmapped = wantMip
      }
      if (wantMip) gl.generateMipmap(gl.TEXTURE_2D)
      this.hasFrame = true
      const hz =
        q === 0
          ? app.flight.systems.tbm
            ? 12
            : 10
          : q === 1
            ? app.flight.systems.tbm
              ? 20
              : 15
            : q >= 3
              ? app.flight.systems.tbm
                ? 50
                : 36
              : app.flight.systems.tbm
                ? 25
                : 18
      this.next = ts + 1000 / hz
    }
  }
  draw(app, uniforms, dir, ts, visitor = null) {
    if (this.profile !== app.spec.id) {
      if (this.model) {
        this.model.shell.dispose()
        this.model.stick?.dispose()
        this.model.yoke?.dispose()
        this.model.lever?.dispose()
        if (this.model.labels) this.gl.deleteTexture(this.model.labels)
        this.model.switchesGL.forEach((m) => m.dispose())
      }
      this.model = cockpitMesh(this.gl, app.flight)
      this.profile = app.spec.id
      this.next = 0
    }
    const { gl, shader, model } = this
    const f = app.flight,
      s = f.systems
    // During a walk the same moving cockpit shares the airframe depth buffer.
    // Convert the active camera back to the pilot's frame, without touching
    // the seated view or the mouse-ray intersection state.
    const local = (v) => [dot(dir.r, v), dot(dir.u, v), -dot(dir.f, v)]
    const cam = visitor
      ? { ...visitor, f: local(visitor.f), u: local(visitor.u), r: local(visitor.r) }
      : this.cam
    const head = visitor
      ? sub(local(sub(visitor.pos, f.pos)), s.c172 ? skySeat : [0, 0.982, -0.89])
      : this.head
    // The seated cockpit lies in front of everything else. Its own share of
    // the depth range keeps wings and scenery behind it available to later
    // passes. A cleared buffer does the same without a second picture.
    const seated = !visitor && !s.c172
    if (seated) {
      if (uniforms.reflectionPass) gl.depthRange(0, nearRange)
      else gl.clear(gl.DEPTH_BUFFER_BIT)
    }
    gl.enable(gl.DEPTH_TEST)
    if (!visitor && (s.fms?.open || s.fms?.direct)) s.fms.bind(app)
    this.refresh(app, ts)
    if (model.labels) {
      gl.activeTexture(gl.TEXTURE0 + 19)
      gl.bindTexture(gl.TEXTURE_2D, model.labels)
      gl.activeTexture(gl.TEXTURE0)
    }
    const drives = (s.c172 ? this.display.skyhawk : this.display.fleet)?.drives ?? []
    const fillShaft = (out, i) => {
      out[0] = drives[i] ?? 0
      out[1] = drives[i + 1] ?? 0
      out[2] = drives[i + 2] ?? 0
      out[3] = drives[i + 3] ?? 0
      return out
    }
    const lens2 = this._lens2
    lens2[0] = cam.tan * cam.aspect
    lens2[1] = cam.tan
    const sunlight = this._sunlight
    sunlight[0] = dot(dir.r, uniforms.sun)
    sunlight[1] = dot(dir.u, uniforms.sun)
    sunlight[2] = -dot(dir.f, uniforms.sun)
    const cu = Object.assign(this._cockpitU, uniforms)
    cu.shaftA = fillShaft(this._shaftA, 0)
    cu.shaftB = fillShaft(this._shaftB, 4)
    cu.shaftC = fillShaft(this._shaftC, 8)
    cu.pedestal = model.labels ? 19 : 0
    cu.display = 0
    cu.offset = this._zero3
    cu.rotation = identity
    cu.head = head
    cu.visiting = +!!(visitor || s.c172)
    cu.airframe = modelMatrix(dir)
    cu.view = steadyView(cameraMatrix(cam), lens2, uniforms)
    cu.lens = lens2
    cu.sunlight = sunlight
    cu.brightness = uniforms.light
    cu.lamps = +s.panel
    cu.tbm = +!!s.tbm
    cu.skyhawk = +!!s.c172
    cu.citation = s.cj4?.brightness ?? 0
    cu.radio = +s.screens
    shader.use(cu)
    if (!visitor) {
      gl.enable(gl.BLEND)
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE)
      gl.depthMask(false)
      this.glass.draw()
      gl.depthMask(true)
      gl.disable(gl.BLEND)
    }
    if (!visitor && s.fms) {
      this.navigator ??= new FmsDisplay(gl, plinth)
      this.navigator.draw(app, shader, cam, head, this.hover, ts)
      gl.bindTexture(gl.TEXTURE_2D, this.tex)
      shader.set('rotation', identity)
      shader.set('offset', this._zero3)
    }
    model.shell.draw()
    if (model.drawFleet) return model.drawFleet(shader, f, this.display.fleet.buttons)
    if (model.draw172) return model.draw172(shader, f)
    if (model.drawCitation) return model.drawCitation(shader, f)
    const rot = this._rotMat
    const swOff = this._switchOff
    switches.forEach(([id], i) => {
      if (!s.has(id)) return
      const a = (s.active(id, f) ? -1 : 1) * 0.51
      const cos = Math.cos(a),
        sin = Math.sin(a)
      rot[0] = 1
      rot[1] = 0
      rot[2] = 0
      rot[3] = 0
      rot[4] = cos
      rot[5] = sin
      rot[6] = 0
      rot[7] = -sin
      rot[8] = cos
      shader.set('rotation', rot)
      swOff[0] = (switchX(i) - panelWidth / 2) * scale
      swOff[1] = top - buttonY * scale
      swOff[2] = zFace + 0.008
      shader.set('offset', swOff)
      model.switchesGL[i === 2 || i === 7 ? 1 : i >= 8 ? 2 : 0].draw()
    })
    if (s.tbm) {
      const b = basis(0, 0, s.roll * 1.32)
      rot[0] = b.r[0]
      rot[1] = b.r[1]
      rot[2] = b.r[2]
      rot[3] = b.u[0]
      rot[4] = b.u[1]
      rot[5] = b.u[2]
      rot[6] = -b.f[0]
      rot[7] = -b.f[1]
      rot[8] = -b.f[2]
      shader.set('rotation', rot)
      const yokeOff = this._yokeOff
      yokeOff[1] = -0.678
      yokeOff[2] = -0.54 + 0.055 * s.pitch
      for (const x of [-0.402, 0.402]) {
        yokeOff[0] = x
        shader.set('offset', yokeOff)
        model.yoke.draw()
      }
      const a = -leverAngle(f.throttle)
      const cs = Math.cos(a),
        sn = Math.sin(a)
      rot[0] = 1
      rot[1] = 0
      rot[2] = 0
      rot[3] = 0
      rot[4] = cs
      rot[5] = sn
      rot[6] = 0
      rot[7] = -sn
      rot[8] = cs
      shader.set('rotation', rot)
      shader.set('offset', leverPivot)
      model.lever.draw()
      return
    }
  }
}
