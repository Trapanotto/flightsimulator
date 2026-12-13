import { dash960, controls960 } from './tbm-controls.js'
import { tbmControl, leverPoint, leverAngle, leverPivot } from './tbm.js'
import { Shape } from './aircraft.js'
import { program, texture } from './gl.js'
import { PI, add, sub, mul, orient, basis, clamp, damp, cameraMatrix, dot } from './math.js'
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
  const checklist = app.circuit?.checklist(f) ?? s.checklist(f, app.start === 2)
  let id = checklist.items.find((row) => !row[2])?.[1]
  if (!id || id === '…' || (id === 'engine' && s.engine === 'starting')) return
  const ctx = canvas.getContext('2d')
  const frame = (x, y, w, h) => {
    ctx.save()
    ctx.translate(x, y)
    ctx.strokeStyle = '#6ff4ff'
    ctx.shadowColor = '#1cb8f6'
    ctx.shadowBlur = 6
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
uniform vec2 lens;
uniform vec3 head;
uniform float visiting;
out vec2 uv;
out vec3 N,ray,localPoint;
out vec4 material;
void main(){
  ray=rotation*point+offset-head;
  localPoint=ray+head;
  vec3 v=view*ray;
  gl_Position=vec4(v.xy/lens,1.003*v.z-.024,v.z);
  if(visiting>.5)gl_Position=vec4(v.xy/lens,((400.+.035)*v.z-2.*.035*400.)/(400.-.035),v.z);
  N=rotation*normal;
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
void main(){
  if(visiting>.5&&tbm>.5&&(localPoint.z>-.038||localPoint.y>.211))discard;
  vec3 dir=normalize(ray),n=normalize(N);
  if(dot(n,dir)>0.)n=-n;
  float diffuse=.62+.26*n.y+.28*max(0.,dot(n,sunlight));
  float spec=max(.0,dot(reflect(dir,n),sunlight));
  float rim=pow(1.-abs(dot(n,dir)),3.);
  vec3 col=material.rgb;
  if(material.a>8.5){
    vec3 base=texture(display,uv).rgb;
    float sky=smoothstep(-.24,.55,reflect(dir,n).y+.17*dir.x);
    if(material.a>9.5){
      col=base*citation+vec3(.037,.055,.074)*sky*brightness*(.54+rim);
      col+=.15*brightness*pow(spec,210.);
    }else{
      float lit=smoothstep(.2,.48,max(max(base.r,base.g),base.b)-min(min(base.r,base.b),base.g));
      float ink=smoothstep(.32,.69,base.g);
      vec3 paper=base*vec3(.98,1.,1.035)*(.105+.86*brightness);
      paper+=base*ink*vec3(.74,.59,.38)*lamps*(1.-.72*brightness);
      col=mix(paper,base*citation,lit);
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
    if(radio>.5&&(monitor||pilotDisplay))col=mix(col,base,.95);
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
    col=glass?base*(1.-.06*lamps)+.015*max(0.,dir.x):base*(brightness*.83+.14+.17*lamps);
    col+=vec3(.024,.027,.039)*max(0.,.7-ray.y);
  }else{
    float metal=step(2.6,material.a);
    float grain=fract(sin(dot(floor(gl_FragCoord.xy),vec2(12.9898,78.233)))*41395.18);
    col*=brightness*diffuse*(.94+.085*grain);
    col+=(mix(.04,.43,metal)*pow(spec,64.)+mix(.068,.23,metal)*rim)*mix(1.,brightness,max(skyhawk,step(.01,citation)));
    col+=lamps*vec3(.061,.029,.009)*max(0.,-dir.y);
    if(skyhawk>.5||citation>.01){
      col*=1.-metal*.14;float upper=clamp(.52+.49*reflect(dir,n).y,0.,1.);
      col+=brightness*mix(.042,.175,metal)*vec3(.87,.92,1.)*pow(upper,3.);
      col+=lamps*vec3(.36,.19,.077)*diffuse*(.42*metal+material.r);
    }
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
function cockpitMesh(gl, systems) {
  if (systems.c172) return skyhawkMesh(gl, plinth)
  if (systems.cj4) return citationMesh(gl, plinth)
  const id = systems.spec.id
  const wide = ['liner', 'jet', 'twin'].includes(id)
  const open = id === 'sail' || id === 'bi'
  const rotor = id === 'heli'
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
    if (wide || rotor) {
      const x = wide ? 0.53 : 0.61
      dash.tube([side * x, -0.197, -0.917], [side * (x - 0.092), 0.378, -0.56], 0.044, charcoal, 0.06)
      dash.tube([side * (x - 0.039), -0.197, -0.91], [side * (x - 0.144), 0.378, -0.55], 0.009, alloy)
      dash.tube([side * x, 0.296, -0.612], [0, 0.322, -0.617], 0.06, charcoal)
      dash.tube([side * x, 0.24, -0.612], [0, 0.261, -0.617], 0.008, graphite)
      if (wide) {
        plinth(dash, [side * 0.39, -0.163, -0.86], 0.305, 0.047, 0.148, 0.012, charcoal)
        for (let k = 0; k < 7; k++)
          dash.tube(
            [side * (0.29 + 0.032 * k), -0.164, -0.865],
            [side * (0.29 + 0.032 * k), -0.164, -0.842],
            0.009,
            alloy,
          )
      }
    }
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
    for (let i = 0; i < 22 && !open && !wide && !rotor; i++) {
      const t = i / 22,
        next = (i + 1) / 22
      dash.tube(point(t), point(next), 0.029, charcoal, 0.029, 18)
      dash.tube(point(t, -0.017, 0.027), point(next, -0.017, 0.027), 0.0065, [0.21, 0.232, 0.247])
      dash.tube(point(t, 0.032, -0.016), point(next, 0.032, -0.016), 0.008, rubber)
      if (i % 5 === 1) dash.oval(point(t, -0.012, 0.032), [0.004, 0.004, 0.003], alloy, 12)
    }
    if (!open && !wide && !rotor) dash.tube(point(1), [0, 0.51, -0.31], 0.027, charcoal)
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
  if (systems.tbm) dash960(dash, panelPoint, plinth)
  else {
    for (const x of [449.5, 990.5]) {
      for (const side of [-1, 1]) {
        plinth(dash, panelPoint(x + side * 234, 198, 0.013), 0.026, 0.275, 0.021, 0.006, charcoal)
        plinth(dash, panelPoint(x, 198 + side * 137, 0.012), 0.392, 0.009, 0.02, 0.003, charcoal)
        dash.tube(
          panelPoint(x + side * 224, 65, 0.014),
          panelPoint(x + side * 224, 332, 0.014),
          0.0018,
          alloy,
        )
        for (const y of [65, 326]) cylinder(panelPoint(x + side * 236, y, 0.016), 0.004, 0.0045, alloy)
        for (let y = 118; y < 289; y += 13) {
          plinth(dash, panelPoint(x + side * 236, y, 0.015), 0.012, 0.003, 0.004, 0.001, rubber)
        }
      }
    }
    for (const x of [94, 1346]) {
      for (const y of [110, 277]) {
        const p = panelPoint(x, y)
        dash.surface(
          64,
          12,
          (u, v) => {
            const a = u * 2 * PI,
              b = v * 2 * PI,
              r = 0.0685 + 0.004 * Math.cos(b)
            return add(p, [Math.cos(a) * r, Math.sin(a) * r, 0.007 + 0.007 * Math.sin(b)])
          },
          rubber,
        )
        for (const dx of [-73, 73])
          for (const dy of [-72, 72]) {
            cylinder(panelPoint(x + dx, y + dy, 0.003), 0.004, 0.006, alloy)
            dash.tube(
              panelPoint(x + dx - 2, y + dy - 2, 0.004),
              panelPoint(x + dx + 2, y + dy + 2, 0.004),
              0.0008,
              rubber,
            )
          }
      }
    }
  }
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
  plinth(dash, [0, -0.93, -0.3], 0.38, systems.tbm ? 0.343 : 0.506, 0.54, 0.042, charcoal)
  if (!systems.tbm) plinth(dash, [0, -0.737, -0.29], 0.342, 0.084, 0.46, 0.028, graphite)
  if (!systems.tbm)
    for (const x of [-0.09, 0.09]) plinth(dash, [x, -0.696, -0.355], 0.016, 0.013, 0.29, 0.004, rubber)
  const stick = new Shape()
  stick.tube([0, 0, 0], [0, 0.28, -0.03], 0.021, alloy, 0.018)
  stick.tube([0, 0.244, -0.028], [0, 0.373, -0.01], 0.029, rubber, 0.03)
  for (let i = 0; i < 7; i++)
    stick.oval([0, 0.254 + 0.012 * i, -0.026 + 0.0017 * i], [0.031, 0.008, 0.031], charcoal, 12)
  stick.oval([0, 0.38, -0.015], [0.044, 0.046, 0.044], charcoal)
  const switchesGL = [alloy, red, blue].map((mat) => {
    const shape = new Shape()
    shape.tube([0, 0, 0], [0, 0, 0.024], 0.0045, chrome, 0.0055)
    shape.oval([0, 0, 0.023], [0.008, 0.008, 0.012], mat, 16)
    return shape.build(gl)
  })
  return {
    shell: dash.build(gl),
    switchesGL,
    ...(systems.tbm ? controls960(gl, plinth) : { stick: stick.build(gl) }),
  }
}

export class Cockpit {
  constructor(gl) {
    this.gl = gl
    this.shader = program(gl, vertex, fragment)
    this.display = new CockpitDisplay()
    this.tex = texture(gl, this.display.canvas)
    this.texWidth = panelWidth
    this.model = null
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
  camera(f, dir, aspect, zoom, yaw, tilt, dt) {
    this.focus = damp(this.focus, +this.zoomView, 7, dt)
    this.down = damp(this.down, +this.pedestal, 9, dt)
    const skyhawk = !!f.systems.c172,
      citation = !!f.systems.cj4
    const pitch =
      (citation
        ? -0.195 - 0.2 * this.focus
        : skyhawk
          ? -0.175 - this.focus * 0.263
          : -0.153 - this.focus * 0.265) +
      tilt -
      0.515 * this.down
    const local = basis(
      yaw + (citation ? 0.277 * this.focus + 0.337 * this.down : skyhawk ? 0.113 * this.focus : 0),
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
    const eye = add(this.head, positions[f.spec.id] || [0, 0.982, -0.89])
    this.systems = f.systems
    this.lever = f.throttle
    this.gear = f.gear
    const tan =
      (citation
        ? Math.max(0.605 - 0.24 * this.focus, 0.727 / aspect)
        : Math.max(0.596 - this.focus * (skyhawk ? 0.182 : 0.202), (skyhawk ? 0.57 : 0.74) / aspect)) *
      zoom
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
    if (ray[2] >= -0.001) return null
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
    if (ts >= this.next) {
      const canvas = this.display.update(app, this.hover)
      checklistGuide(canvas, app, this.head)
      if (this.texWidth !== canvas.width) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas)
        this.texWidth = canvas.width
      } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, canvas)
      gl.generateMipmap(gl.TEXTURE_2D)
      this.next = ts + 1000 / (app.flight.systems.c172 || app.flight.systems.cj4 ? 18 : 25)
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
      this.model = cockpitMesh(this.gl, app.flight.systems)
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
    if (!visitor && !s.c172) gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.enable(gl.DEPTH_TEST)
    this.refresh(app, ts)
    if (model.labels) {
      gl.activeTexture(gl.TEXTURE0 + 19)
      gl.bindTexture(gl.TEXTURE_2D, model.labels)
      gl.activeTexture(gl.TEXTURE0)
    }
    shader.use({
      pedestal: model.labels ? 19 : 0,
      display: 0,
      offset: [0, 0, 0],
      rotation: identity,
      head,
      visiting: +!!(visitor || s.c172),
      view: cameraMatrix(cam),
      lens: [cam.tan * cam.aspect, cam.tan],
      sunlight: [dot(dir.r, uniforms.sun), dot(dir.u, uniforms.sun), -dot(dir.f, uniforms.sun)],
      brightness: uniforms.light,
      lamps: +s.panel,
      tbm: +!!s.tbm,
      skyhawk: +!!s.c172,
      citation: s.cj4?.brightness ?? 0,
      radio: +s.screens,
    })
    model.shell.draw()
    if (model.draw172) return model.draw172(shader, f)
    if (model.drawCitation) return model.drawCitation(shader, f)
    switches.forEach(([id], i) => {
      if (!s.has(id)) return
      const a = (s.active(id, f) ? -1 : 1) * 0.51
      const cos = Math.cos(a),
        sin = Math.sin(a)
      shader.set('rotation', [1, 0, 0, 0, cos, sin, 0, -sin, cos])
      shader.set('offset', panelPoint(switchX(i), buttonY, 0.008))
      model.switchesGL[i === 2 || i === 7 ? 1 : i >= 8 ? 2 : 0].draw()
    })
    if (s.tbm) {
      const b = basis(0, 0, s.roll * 1.32)
      shader.set('rotation', [...b.r, ...b.u, ...mul(b.f, -1)])
      for (const x of [-0.402, 0.402]) {
        shader.set('offset', [x, -0.678, -0.54 + 0.055 * s.pitch])
        model.yoke.draw()
      }
      const a = -leverAngle(f.throttle)
      const cs = Math.cos(a),
        sn = Math.sin(a)
      shader.set('rotation', [1, 0, 0, 0, cs, sn, 0, -sn, cs])
      shader.set('offset', leverPivot)
      model.lever.draw()
      return
    }
    const b = basis(0, -s.pitch * 0.21, s.roll * 0.25)
    shader.set('rotation', [...b.r, ...b.u, ...mul(b.f, -1)])
    shader.set('offset', [0, -0.846, -0.416])
    model.stick.draw()
  }
}
