// Both terminals share one shading pass and a second pass for the glazing.
// Local x follows the strip and +z faces the apron.
import { Shape } from '../aircraft/aircraft.js'
import { terminals, tower, engadin, drawDockPanel, dockMessage } from './airport-terminal.js'
import { localPosition, apronStart } from './apron.js'
import { program, texture } from '../engine/gl.js'
import { viewGLSL } from '../engine/sky-core.js'
import { materialsGLSL } from '../engine/materials.js'

const black = [0.042, 0.059, 0.078],
  frame = [0.105, 0.136, 0.164],
  zinc = [0.432, 0.491, 0.53, 1],
  charcoal = [0.156, 0.201, 0.245, 1]
const steel = [0.582, 0.628, 0.674],
  white = [0.852, 0.878, 0.898],
  concrete = [0.447, 0.456, 0.46, 2]
const wood = [0.589, 0.352, 0.19, 3],
  glass = [0.19, 0.337, 0.445, 4],
  warm = [1, 0.763, 0.466, 5],
  text = [1, 1, 1, 6]
const red = [0.969, 0.024, 0.059, 7],
  panel = [0.081, 0.156, 0.239, 8],
  darkWindow = [0.127, 0.213, 0.263, 9]
const inside = [0.38, 0.267, 0.182, 10],
  strip = [0.983, 0.795, 0.531, 11],
  slate = [0.333, 0.363, 0.396, 2]
const twenty = [1, 0.85, 0.076, 12]
function symbols(gl, alpine) {
  const canvas = document.createElement('canvas')
  canvas.width = 2048
  canvas.height = 512
  const c = canvas.getContext('2d')
  c.fillStyle = '#ffffff'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  const line = (msg, x, y, w, size, weight = 600) => {
    c.font = weight + ' ' + size + 'px Arial'
    c.fillText(msg, x, y, w)
  }
  c.textBaseline = 'alphabetic'
  line(alpine ? 'SAMEDAN' : 'ZÜRICH', 324, 141, 615, 136, 700)
  c.textBaseline = 'middle'
  line(
    alpine ? 'E N G A D I N   A I R P O R T' : 'B U S I N E S S   A V I A T I O N',
    1370,
    76,
    1290,
    91,
    500,
  )
  c.fillRect(671, 22, 6, 102)
  line(alpine ? 'H A N G A R   S' : 'H A N G A R    0 5', 515, 238, 993, 112)
  line(alpine ? 'A I R S I D E' : 'A R R I V A L S', 1536, 238, 976, 105)
  line('E5', 256, 407, 464, 197, 800)
  line('E6', 768, 407, 464, 197, 800)
  line('CREW', 1280, 407, 486, 143)
  line('LSZH', 1792, 407, 478, 151)
  return texture(gl, canvas)
}
function volume(g, x, y, z, w, h, d, material) {
  const whd = [w, h, d],
    center = [x, y, z]
  for (let axis = 0; axis < 3; axis++)
    for (const side of [-0.5, 0.5]) {
      g.surface(
        1,
        1,
        (u, v) => center.map((m, i) => m + whd[i] * [side, u - 0.5, v - 0.5][(i - axis + 3) % 3]),
        material,
      )
    }
}
function architecture(gl, code) {
  const g = new Shape(),
    windows = new Shape()
  const box = (...args) => volume(g, ...args)
  const bar = (a, b, r, c) => g.tube(a, b, r, c, r, 8)
  const sheet = (x, y, z, w, h, mat, target = g) =>
    target.surface(1, 1, (u, v) => [x + (u - 0.5) * w, y + (0.5 - v) * h, z], mat)
  const label = (x, y, z, w, h, region) => {
    const [a, b, tw, th] = region
    g.surface(
      1,
      1,
      (u, v) => [x + (u - 0.5) * w, y + (0.5 - v) * h, z],
      text,
      (u, v) => [a + u * tw, 4 * (b + v * th)],
    )
  }
  const tools = {
    g,
    windows,
    box,
    bar,
    sheet,
    label,
    black,
    frame,
    zinc,
    steel,
    white,
    concrete,
    wood,
    glass,
    warm,
    red,
    panel,
    window: darkWindow,
    inside,
    strip,
    slate,
    twenty,
  }
  const alpine = code === 'LSZS'
  if (alpine) engadin(tools)
  else zurich(tools)
  tower(code, tools)
  const [by, bz, bw] = terminals[code].board
  box(0, by, bz, bw, bw * 0.235, 0.23, black)
  const display = new Shape()
  display.surface(
    1,
    1,
    (u, v) => [(u - 0.5) * bw * 0.958, by + (0.5 - v) * bw * 0.214, bz + 0.126],
    [1, 1, 1, 13],
    (u, v) => [2048 * u, 2048 * v],
  )
  return {
    body: g.build(gl),
    panes: windows.build(gl),
    display: display.build(gl),
    letters: symbols(gl, alpine),
  }
}
function zurich({ g, windows, box, bar, sheet, label }) {
  // The slab sits behind the existing safety line. Its foot extends under
  // the streamed triangulated surface, including when the terrain LOD changes.
  box(0, -1.63, -20, 116, 3.96, 49, concrete)
  // Stepped rear service plinth follows the small rise away from the apron.
  box(0, 0.248, -33.65, 115.91, 0.728, 21.54, slate)
  box(0, 0.367, 2.25, 113, 0.072, 4.8, slate)
  box(0, 0.342, 4.67, 114, 0.155, 0.21, steel)
  box(0, 0.238, 4.93, 114, 0.21, 0.34, concrete)
  box(0, 0.117, 5.2, 114, 0.147, 0.31, concrete)
  box(0, 0.014, 5.46, 114, 0.157, 0.31, concrete)
  for (let x = -55; x < 56; x += 2.5) {
    box(x, 0.409, 2.28, 0.02, 0.009, 4.39, frame)
  }
  // Two sliding door bays with glazing, separate tracks, short gutters
  // and a folded steel canopy on the left.
  box(-35.5, 6.32, -18.76, 39, 12.33, 34.4, charcoal)
  box(-35.5, 12.56, -18.76, 40, 0.48, 35.7, black)
  box(-35.5, 12.84, -18.76, 40.36, 0.146, 36.04, steel)
  box(-35.5, 11.19, -1.24, 39.41, 2.3, 1.29, frame)
  box(-35.5, 10.12, -0.56, 39.72, 0.21, 0.84, steel)
  box(-35.5, 10.225, -0.121, 39.72, 0.106, 0.04, red)
  label(-35.5, 11.24, -0.56, 12.3, 1.35, [0, 161, 1024, 146])
  for (let i = 0; i < 10; i++) {
    const x = -52.71 + i * 3.825
    box(x, 5.16, -0.99, 3.747, 9.53, 0.54, zinc)
    box(x, 4.38, -0.675, 3.66, 1.82, 0.111, black)
    for (const k of [-1, 1]) sheet(x + k * 0.91, 4.38, -0.603, 1.719, 1.65, darkWindow)
    for (const y of [0.57, 3.41, 5.34, 9.8]) box(x, y, -0.65, 3.741, 0.093, 0.17, frame)
    box(x - 1.87, 5.24, -0.586, 0.116, 9.49, 0.35, steel)
    if (i % 3 === 1) box(x, 9.935, -0.087, 1.8, 0.055, 0.064, strip)
  }
  for (const x of [-55, -16.2]) {
    box(x, 5.38, -0.64, 0.614, 10.05, 0.81, white)
    bar([x, 1.124, -0.171], [x, 10.19, -0.171], 0.108, steel)
  }
  // Main hall. Leave the front open so the reception desk, lounge furniture,
  // mullions and pendants are visible through the separate glass pass.
  box(0, 4.87, -16, 32, 9.24, 18.66, inside)
  for (const x of [-15.86, 15.86]) box(x, 4.63, -3.77, 0.27, 9.19, 6.2, frame)
  box(0, 0.412, -3.42, 32, 0.067, 7.75, concrete)
  box(0, 4.378, -3.45, 32, 0.295, 7.24, frame)
  box(0, 4.21, -3.45, 32, 0.054, 7.21, wood)
  box(0, 8.02, -3.31, 32, 0.24, 7.32, wood)
  for (const y of [0.56, 4.57]) {
    for (let i = 0; i < 8; i++) {
      const x = -14 + i * 4
      box(x, y + 1.52, -6.44, 3.83, 3.16, 0.283, i % 3 === 0 ? wood : inside)
      box(x, y + 2.96, -6.222, 3.16, 0.052, 0.121, warm)
      if (i % 3 === 1) box(x, y + 1.64, -6.265, 2.56, 1.21, 0.137, panel)
      for (const side of [-1, 1]) {
        bar([x + side * 1.62, y, -4.83], [x + side * 1.62, y + 3.813, -4.83], 0.075, frame)
      }
      if (i % 2 === 0) {
        bar([x, y + 2.35, -2.61], [x, y + 3.81, -2.61], 0.017, black)
        g.oval([x, y + 2.35, -2.61], [0.369, 0.22, 0.369], warm, 12)
      }
      if (y < 1 && Math.abs(x) < 4) continue
      box(x, y + 0.17, -3.5, 2.57, 0.31, 1.01, frame)
      box(x, y + 0.465, -3.976, 2.57, 0.614, 0.24, wood)
      for (const dz of [-3.014, -3.79])
        for (const sign of [-1, 1]) {
          box(x + sign * 0.955, y + 0.05, dz, 0.04, 0.228, 0.04, steel)
        }
    }
  }
  box(0, 0.96, -3.824, 5.86, 1.19, 1.035, wood)
  box(0, 1.59, -3.824, 6.17, 0.142, 1.27, white)
  box(0, 1.415, -3.265, 5.86, 0.036, 0.048, warm)
  for (const x of [-1.5, 1.5]) box(x, 1.87, -3.87, 0.704, 0.493, 0.047, black)
  label(0, 2.53, -6.021, 5.5, 0.614, [1024, 161, 1024, 146])
  for (let x = -16; x <= 16; x += 2) {
    box(x, 4.16, 0.09, 0.103, 7.48, 0.247, frame)
    if (x % 4 === 0) box(x, 4.16, 0.252, 0.091, 7.48, 0.114, steel)
  }
  for (const y of [0.56, 2.93, 4.393, 7.87]) box(0, y, 0.124, 32, 0.123, 0.244, frame)
  for (const x of [-0.123, 0.123]) {
    bar([x, 1.098, 0.36], [x, 2.03, 0.36], 0.03, white)
  }
  sheet(0, 4.183, 0.01, 32, 7.452, glass, windows)
  // Fluted timber under the entrance canopy and alternating lighting strips.
  box(0, 4.26, 1.963, 32.9, 0.31, 4.21, frame)
  box(0, 4.425, 1.963, 33.02, 0.071, 4.42, steel)
  box(0, 4.085, 1.963, 32.71, 0.035, 4.099, wood)
  box(0, 4.19, 4.074, 32.906, 0.047, 0.036, strip)
  for (let i = -7; i <= 7; i++) {
    box(i * 2, 4.055, 3.82, 0.92, 0.036, 0.13, warm)
    box(i * 2, 4.066, 2.11, 0.076, 0.072, 3.92, black)
  }
  for (const x of [-14, -6, 6, 14]) {
    bar([x, 0.396, 3.34], [x, 4.116, 3.34], 0.11, steel)
    bar([x, 2.24, 3.34], [x + 1.16, 4.11, 3.34], 0.06, frame)
  }
  box(0, 8.97, -1.78, 32.41, 2.19, 4.58, black)
  box(0, 10.118, -12.397, 32.93, 0.21, 26.5, steel)
  box(0, 7.888, 0.459, 32.57, 0.061, 0.28, strip)
  // A square cross in metres with a 6:7 central bar to arm ratio.
  box(-11.69, 8.97, 0.598, 1.619, 1.619, 0.137, red)
  box(-11.69, 8.97, 0.692, 1.104, 0.331, 0.058, [1, 1, 1, 15])
  box(-11.69, 8.97, 0.691, 0.331, 1.104, 0.057, [1, 1, 1, 15])
  label(1.7, 8.979, 0.598, 23.18, 1.684, [0, 0, 2048, 159])
  // Stand identifier pylon and crew entrance divide the two wings.
  box(17.98, 5.68, -11.39, 4.04, 11.13, 24.21, wood)
  box(17.99, 9.15, 0.913, 3.577, 3.577, 0.416, black)
  box(17.99, 9.15, 1.125, 3.38, 3.38, 0.069, twenty)
  label(17.99, 9.15, 1.173, 2.866, 2.139, [0, 312, 512, 200])
  box(17.97, 1.74, 0.769, 1.79, 2.817, 0.29, frame)
  sheet(17.97, 2.111, 0.922, 1.412, 1.317, darkWindow)
  label(17.97, 3.62, 0.844, 2.037, 0.654, [1024, 312, 512, 200])
  box(18.56, 1.49, 0.951, 0.06, 0.676, 0.09, steel)
  // Deep façade fins on the right hand offices, facing the apron.
  box(37.55, 6.13, -15.85, 35.26, 11.92, 27.73, charcoal)
  for (let i = 0; i < 10; i++) {
    const x = 21.75 + i * 3.51
    for (let j = 0; j < 3; j++) {
      const y = 2.207 + j * 3.728
      box(x, y, -1.944, 3.47, 2.94, 0.165, darkWindow)
      box(x, y - 1.482, -1.413, 3.58, 0.136, 1.487, steel)
      box(x, y - 1.29, -1.707, 3.48, 0.246, 0.381, frame)
      box(x, y + 0.766, -1.79, 3.48, 0.066, 0.143, black)
      box(x, y, -1.79, 0.077, 2.85, 0.134, black)
      if ((i + j) % 4 === 0) box(x, y + 1.28, -1.733, 3.27, 0.082, 0.14, strip)
    }
    box(x - 1.704, 6.12, -1.239, 0.155, 11.51, 1.53, steel)
    if (i === 1 || i === 2 || i === 7 || i === 8) {
      for (let j = 0; j < 6; j++) box(x - 1.546 + j * 0.56, 6.13, -0.573, 0.115, 11.42, 0.453, wood)
    }
  }
  box(55.13, 6.17, -1.281, 0.23, 11.9, 1.27, steel)
  box(37.55, 12.15, -15.45, 35.914, 0.59, 30.11, frame)
  box(37.55, 12.46, -15.45, 36.081, 0.127, 30.165, steel)
  box(37.55, 11.91, -0.381, 35.84, 0.048, 0.023, strip)
  // HVAC housings, roof parapets, extractors, aerial and photovoltaic arrays.
  for (const [x, y, z, w] of [
    [-35.5, 12.94, -18, 38],
    [0, 10.264, -12.65, 31],
    [37.55, 12.55, -15.55, 34],
  ]) {
    for (const sign of [-1, 1]) {
      box(x + sign * w * 0.5, y + 0.198, z, 0.13, 0.51, Math.abs(z) * 1.884, frame)
      box(x, y + 0.198, z * (1 + sign * 0.934), w, 0.51, 0.136, frame)
    }
    for (let row = 0; row < (x === 0 ? 3 : 5); row++)
      for (let j = 0; j < 8; j++) {
        const cx = x - w * 0.434 + j * 2.71,
          cz = z * 0.286 - 3.2 * row
        box(cx, y + 0.13, cz, 2.64, 0.2, 2.62, steel)
        box(cx, y + 0.236, cz, 2.539, 0.027, 2.499, panel)
      }
    for (const dz of [-4.65, 2.6]) {
      const center = x + w * 0.346
      box(center, y + 0.739, z + dz, 4.286, 1.49, 4.267, zinc)
      for (const side of [-1, 1]) {
        const top = y + 1.52
        bar([center + side, top - 0.09, z + dz], [center + side, top + 0.09, z + dz], 0.83, frame)
        g.tube(
          [center + side, top + 0.094, z + dz],
          [center + side, top + 0.109, z + dz],
          0.817,
          black,
          0,
          18,
        )
        for (let i = -4; i <= 4; i++)
          bar(
            [center + side - 0.69, top + 0.125, z + dz + i * 0.139],
            [center + side + 0.69, top + 0.125, z + dz + i * 0.139],
            0.019,
            steel,
          )
      }
    }
    bar([x - w * 0.421, y, z * 1.692], [x - w * 0.421, y + 2.172, z * 1.692], 0.048, steel)
    g.oval([x - w * 0.421, y + 2.181, z * 1.692], [0.11, 0.124, 0.112], red, 10)
  }
  // Bollards and ground service lockers outside the covered passenger area.
  for (let k = -17; k <= 17; k++) {
    const x = k * 3
    if (Math.abs(x) < 2 || x < -16) continue
    for (const [a, b, c] of [
      [0.34, 0.951, frame],
      [0.952, 1.062, warm],
      [1.064, 1.127, steel],
    ])
      bar([x, a, 4.31], [x, b, 4.31], 0.084, c)
  }
  for (const x of [-13, 13, 22, 34, 46]) {
    box(x, 0.783, 2.16, 2.192, 0.834, 1.134, concrete)
    box(x, 1.176, 2.16, 2.11, 0.103, 1.028, black)
    for (let k = -2; k <= 2; k++)
      g.oval(
        [x + k * 0.329, 1.406, 2.16],
        [0.491, 0.34 + 0.06 * Math.cos(k), 0.436],
        [0.097, 0.227, 0.124],
        10,
      )
  }
}

const vertex =
  viewGLSL +
  `
layout(location=0) in vec3 point;
layout(location=1) in vec3 normal;
layout(location=2) in vec4 paint;
layout(location=3) in vec2 uv;
uniform vec3 origin;
uniform mat3 rotation;
out vec3 p,n,local;
out vec2 label;
flat out vec4 material;
void main(){
 p=origin-eye+rotation*point;
 p.y-=dot(p.xz,p.xz)/12742000.;
 local=point;n=rotation*normal;
 material=paint;
 label=uv;
 gl_Position=project(p,1.,99000.);
}`
const fragment =
  viewGLSL +
  materialsGLSL +
  `
uniform sampler2D signs;
uniform float fade;
in vec3 p,n,local;
in vec2 label;
flat in vec4 material;
out vec4 frag;
float noise2(vec2 q){
 vec3 t=fract(vec3(q.xyx)*.1031);
 t+=dot(t,t.yzx+33.33);
 return fract((t.x+t.y)*t.z);
}
float channel(float q,float width){
 float d=fwidth(q);
 return (1.-smoothstep(width,width+max(.0001,d),abs(fract(q+.5)-.5)))*(1.-smoothstep(.34,.87,d));
}
// Haze, clouds and sky colour are long functions. The compiler expands each
// call, so main() evaluates them once for all materials.
vec4 shaded(vec3 ray,vec3 N,vec3 back,vec3 heaven,float open){
 float specular=max(.0,dot(back,sun));
 float gloss=pow(specular,80.);
 float metal=material.a;
 if(metal==13.){
   vec3 led=texture(signs,label).rgb;
   return vec4(led*(1.05+.12*dusk),fade);
 }
 float vertical=1.-abs(N.y);
 float daylight=light*(.28+.72*open);
 float direct=max(0.,dot(sun,N))*daylight;
 float nightLight=smoothstep(.08,.95,dusk);
 vec3 tint=vec3(1.,.672,.39);
 vec3 base=material.rgb;
 float y=local.y,x=local.x,z=local.z;
 float ao=.629+.371*smoothstep(.3,1.68,y);
 float grain=noise2(floor(local.xy*28.+local.z*51.))-.5;
 if(metal==1.){
   float ribs=channel((x+z)*3.8,.09);
   base*=1.-.21*ribs-.115*channel((x+z)*.41,.007);
   base+=.041*grain;
 }
 if(metal==2.){
   base*=.947+.081*noise2(floor(local.xz*.592))+.088*grain;
   base*=1.-.28*max(channel(x*.4,.006),channel(z*.4,.006));
 }
 if(metal==3.){
   base*=.82+.23*noise2(floor(vec2(x+z,y*.012)*6.8))-.26*channel((x+z)*6.8,.084);
 }
 if(metal==8.){
   base+=.15*max(channel(x*2.,.013),channel(z*2.,.013));
   base+=heaven*.12;
 }
 float entry=(1.-smoothstep(16.,17.,abs(x)))*(1.-smoothstep(4.08,4.29,y));
 float deep=(1.-smoothstep(-.8,.12,z))*(1.-smoothstep(15.,16.,abs(x)));
 vec3 col=base*(vec3(.561,.616,.69)*light+sunTint()*.634*direct+.118*nightLight);
 if(environmentPower>.5){
   float layer=metal==2.?4.:metal==1.?0.:5.,rough=metal==1.?.42:metal==2.?.78:.7;
   vec4 r=relief(local,N,layer,.45);
   Surface s=surfaceOf(base,normalize(N+.4*r.xyz),clamp(rough*(1.+r.w),.05,1.),0.,1.-.86*(1.-open));
   col=pbr(s,ray)+.118*nightLight*base;
 }
 col*=ao*(1.-.31*entry-.22*deep);
 if(environmentPower<.5)col+=sunTint()*gloss*.31*daylight;
 float spotlight=1.-smoothstep(.03,1.6,length(vec2(abs(fract(x*.5+.5)-.5)*2.,(4.-y)*.33)));
 col+=base*tint*(.382*spotlight*entry+.57*deep)*(.44+.63*nightLight);
 if(metal==2.&&z>.4){
   float row=abs(fract(x/3.+.5)-.5)*3.;
   float bollard=exp(-length(vec2(row,z-4.31))*1.58);
   float lobby=exp(-abs(z-1.3)*.37)*(1.-smoothstep(14.,19.,abs(x)));
   col+=tint*nightLight*(.391*bollard+.19*lobby)*step(-16.,x);
 }
 if(metal==10.)col+=tint*(.211+.19*nightLight);
 if(metal==4.||metal==9.){
   float pane=noise2(vec2(floor((x+.01)*.563),floor((y-.43)/3.78)));
   float fresnel=pow(1.-abs(dot(N,ray)),4.);
   float stripe=channel(y*5.64,.102);
   vec3 sky=heaven*vec3(.56,.728,.805);
   float horizon=smoothstep(-.016,.027,back.y-.016*sin(back.x*19.));
   sky=mix(vec3(.098,.151,.173)*light,sky,horizon);
   if(environmentPower>.5)sky=sqrt(surroundings(back,.06)*vec3(.7,.84,.9)+14.*sunGloss(N,ray,.12,open));
   else sky+=sunTint()*pow(specular,146.)*daylight;
   if(metal==4.){
     vec3 reflection=sky*(.67+.14*pane)+vec3(.017,.062,.08);
     return vec4(reflection,fade*(.49+.27*fresnel-.314*nightLight));
   }
   col=sky*(.429+.305*pane)+base*.16*light;
   float busy=smoothstep(.27,.52,pane);
   float blind=step(fract((y-.43)/3.78),.94-.271*pane);
   float rooms=x>19.?1.:.42;
   col+=tint*rooms*(.07+.681*nightLight)*(.25+.75*busy)*(.812+.21*blind-.174*stripe);
 }
 if(metal==5.)col=base*(.96+.38*nightLight);
 if(metal==6.){
   float alpha=texture(signs,label).a;
   if(alpha<.077)discard;
   bool code=label.y>.6&&label.x<.5;
   col=code?vec3(.021,.026,.032):vec3(1.,.987,.934)*(1.+nightLight*.226);
   return vec4(col,alpha*fade);
 }
 if(metal==7.)col+=base*(.69+step(11.,y)*nightLight*pow(.5+.5*cos(time*3.25),16.));
 if(metal==11.)col=base*(.82+.58*nightLight);
 if(metal==12.)col=base*(.948+.076*nightLight);
 if(metal==14.){
   float azimuth=time*1.88;
   float beam=pow(max(0.,-dot(normalize(p.xz),vec2(cos(azimuth),sin(azimuth)))),36.);
   col=base*(.82+1.73*beam);
 }
 if(metal==15.)col=vec3(1.);
 return vec4(col,fade);
}
void main(){
 vec3 N=normalize(n),ray=normalize(p);
 if(dot(N,ray)>0.)N=-N;
 vec3 back=reflect(ray,N);
 vec4 c=shaded(ray,N,back,airColor(back),1.-cloudShade(p+eye));
 frag=vec4(atmosphere(c.rgb,p),c.a);
}`
export class Lounge {
  constructor(gl) {
    this.gl = gl
    this.shader = program(gl, vertex, fragment, true)
    this.models = {}
    this._u = {}
    this._origin = new Float32Array(3)
    this._rot = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1])
    this._probe = new Float32Array(3)
  }
  draw(world, u, guide) {
    const s = world.runway,
      gl = this.gl
    this.active = false
    const terminal = terminals[s.code]
    if (!terminal) return
    const [x, z] = localPosition(s, apronStart(s.code).along, terminal.side)
    const d = Math.hypot(x - u.eye[0], z - u.eye[2], u.eye[1] - terminal.elevation)
    if (d >= 3280 || !this.shader.ready()) return
    this._probe[0] = x
    this._probe[1] = 0
    this._probe[2] = z
    const ground = world.elevation(this._probe)
    if (!ground || ground.z < 11) return
    this.model = this.models[s.code] ??= architecture(gl, s.code)
    if (this.strip !== s) {
      this.strip = s
      this.appeared = u.time
      this.base = ground.h
    }
    this.base += Math.min(0.08, Math.max(-0.08, 0.112 * (ground.h - this.base)))
    this.active = true
    const fade = Math.max(0, Math.min(1, (3280 - d) / 710, (u.time - this.appeared) * 1.7))
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.model.letters)
    this._origin[0] = x
    this._origin[1] = this.base
    this._origin[2] = z
    this._rot[0] = s.dx
    this._rot[2] = s.dz
    this._rot[6] = -s.dz
    this._rot[8] = s.dx
    const lu = Object.assign(this._u, u)
    lu.origin = this._origin
    lu.rotation = this._rot
    lu.signs = 0
    lu.fade = fade
    this.shader.use(lu)
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    this.model.body.draw()
    if (d < 450) {
      const reading = dockMessage(s.code, guide)
      if (reading.join(' ') !== this.reading) {
        this.reading = reading.join(' ')
        if (!this.ctx) {
          const canvas = document.createElement('canvas')
          canvas.width = 512
          canvas.height = 128
          this.ctx = canvas.getContext('2d')
        }
        drawDockPanel(this.ctx, ...reading)
        if (!this.display) this.display = texture(gl, this.ctx.canvas)
        else {
          gl.bindTexture(gl.TEXTURE_2D, this.display)
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.ctx.canvas)
          gl.generateMipmap(gl.TEXTURE_2D)
        }
      }
      gl.bindTexture(gl.TEXTURE_2D, this.display)
      this.model.display.draw()
    }
    gl.depthMask(false)
    this.model.panes.draw()
    gl.depthMask(true)
    gl.disable(gl.BLEND)
  }
}
