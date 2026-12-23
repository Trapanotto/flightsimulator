import { Shape } from '../aircraft/aircraft.js'
import { program } from '../engine/gl.js'
import { skyFillGLSL } from '../engine/environment.js'
import { materialsGLSL } from '../engine/materials.js'
import { PI, add, basis, cameraMatrix, clamp, mix, modelMatrix, orient, sub } from '../engine/math.js'
import { jumpPose } from './skydiver-pose.js'

const vertex = `
layout(location=0) in vec3 point;
layout(location=1) in vec3 normal;
layout(location=2) in vec4 paint;
uniform mat3 view,rotation,bone;
uniform vec3 offset,origin;
uniform vec2 lens;
uniform float grip,dial;
out vec3 N,P,Q;
flat out vec4 pigment;
void main(){
  vec3 local=point,n=normal;
  // Bend the distal fingers around the toggles as the canopy fills.
  if(grip>.001 && local.y>.087){
    float h=local.y-.087;
    float a=grip*min(2.28,28.*h);
    float sn=sin(a),cs=cos(a);
    local.y=.087+sn/(28.*grip)+local.z*sn;
    local.z=(cs-1.)/(28.*grip)+local.z*cs;
    n.yz=mat2(cs,-sn,sn,cs)*n.yz;
  }
  if(paint.w==4.){
    mat2 twist=mat2(cos(dial),-sin(dial),sin(dial),cos(dial));
    local.xy=twist*(local.xy-vec2(0.,.204))+vec2(0.,.204);
    n.xy=twist*n.xy;
  }
  Q=point;
  P=rotation*(bone*local+origin)+offset;
  N=rotation*bone*n;
  vec3 p=view*P;
  gl_Position=vec4(p.xy/lens,1.000175*p.z-.070006,p.z);
  pigment=paint.w==4.?vec4(paint.rgb,1.):paint;
}`
const fragment = `
in vec3 N,P,Q;
flat in vec4 pigment;
out vec4 frag;
uniform vec3 sun,torso,head,pack;
uniform float light,warmth,occlusion;
uniform mat3 rotation,bone;
${skyFillGLSL}${materialsGLSL}float proximity(vec3 d,vec3 n,float r){
  float h=dot(d,d);
  return clamp(dot(n,d)*inversesqrt(h+.001)+.15,0.,1.)*min(1.,r*r/(h+.003));
}
void main(){
  vec3 dir=normalize(P), n=normalize(N);
  if(dot(n,dir)>0.) n=-n;
  float ao=occlusion*(1.-.49*proximity(torso-P,n,.211)
                         -.39*proximity(head-P,n,.14)-.31*proximity(pack-P,n,.171));
  float kind=pigment.w;
  vec3 tint=pigment.rgb;
  float cloth=1.-step(.5,kind);
  vec3 uv=Q*vec3(1900.,1520.,1740.);
  float thread=sin(uv.x+uv.z)*sin(uv.y-uv.z*.6);
  float detail=1.-smoothstep(.9,3.4,length(P));
  tint*=1.+cloth*.063*thread*detail;
  float facing=max(.0,-dot(n,dir));
  vec3 r=reflect(dir,n);
  float fresnel=pow(1.-min(1.,facing),4.);
  float diffuse=clamp(.12+.88*dot(n,sun),0.,1.);
  float sa=clamp(dot(r,sun),0.,1.);
  vec3 warm=mix(vec3(1.),vec3(1.19,.824,.57),warmth);
  vec3 ambient=mix(vec3(.27,.25,.28),vec3(.73,.825,.93),.5+.5*n.y);
  float day=.21+.79*light;
  vec3 color=tint*(ambient*day+warm*(.64*diffuse*light))*ao;
  vec3 env=mix(vec3(.084,.12,.17),vec3(.74,.83,.98),smoothstep(-.17,.24,r.y));
  if(kind>2.5){
    float ridge=.037*sin(17.*r.x+4.*r.z)+.028*cos(24.*r.z-8.*r.x)+.013*sin(60.*r.x);
    float air=smoothstep(ridge-.016,ridge+.014,r.y);
    vec3 sky=mix(vec3(1.,.77,.51),vec3(.064,.215,.41),smoothstep(-.02,.49,r.y));
    color=mix(vec3(.028,.056,.10)+.22*env,sky,air);
    color=mix(color,vec3(.25,.71,.83),.37*fresnel)*day;
    color+=warm*(1.2*pow(sa,97.)+.3*pow(sa,7.))*light;
  } else if(kind>1.5){
    color+=env*tint*(.56+.32*fresnel)*day+warm*pow(sa,114.)*light;
  }else{
    color+=(.046+.135*fresnel)*env*day;
    color+=warm*light*(cloth>.5?.124*pow(sa,17.):.45*pow(sa,75.));
    color+=vec3(.26,.34,.43)*fresnel*(.49+.36*n.y)*day;
  }
  if(environmentPower>.5){
    // Woven suits, lacquered helmets, bare buckles and the mirrored visor.
    bool visor=kind>2.5,metal=kind>1.5&&!visor;
    float rough=visor?.07:metal?.3:cloth>.5?.86:.36;
    vec3 facing=n;
    if(!visor)facing=grained(rotation*bone,Q,n,cloth>.5?3.:0.,cloth>.5?9.:2.,cloth>.5?.4:.06,rough);
    Surface s=surfaceOf(visor?vec3(.5,.36,.18):tint,facing,rough,visor||metal?1.:0.,1.);
    s.coat=visor||(kind>.5&&!metal)?1.:0.;
    s.ao=clamp(ao,0.,1.);
    color=pbr(s,dir);
  }
  frag=vec4(color,1.);
}`

const red = [0.91, 0.076, 0.069],
  ruby = [0.55, 0.037, 0.048],
  flame = [1, 0.283, 0.068],
  navy = [0.067, 0.101, 0.158],
  graphite = [0.124, 0.157, 0.205],
  seam = [0.024, 0.034, 0.052],
  web = [0.2, 0.226, 0.253],
  white = [0.937, 0.957, 0.96],
  enamel = [0.94, 0.956, 0.97, 1],
  metal = [0.53, 0.57, 0.625, 2],
  copper = [0.925, 0.497, 0.169, 2],
  rubber = [0.042, 0.052, 0.061],
  mask = [0.051, 0.126, 0.183, 3]
const circle = 2 * PI
const spow = (x, n) => Math.sign(x) * Math.abs(x) ** n

// A softly squared shell gives packed fabric, padded straps and armour
// a rounded perimeter with broad faces, even in the close follow camera.
function pad(m, p, r, mat, n = 0.4) {
  m.surface(
    16,
    10,
    (u, v) => {
      const a = u * circle,
        b = (v - 0.5) * PI
      const h = spow(Math.cos(b), n)
      return add(p, [
        r[0] * spow(Math.cos(a), n) * h,
        r[1] * spow(Math.sin(b), n),
        r[2] * spow(Math.sin(a), n) * h,
      ])
    },
    mat,
  )
}
function cord(m, points, r, mat) {
  for (let i = 1; i < points.length; i++) m.tube(points[i - 1], points[i], r, mat, r, 7)
}
// Rows give length, width and depth of a tailored panel. Following the
// same surface for raised ribbons keeps the stitching inside the folds.
function suit(m, profile, mat, fold = 0.047) {
  const n = profile.length - 1
  function surface(y, a, offset = 0) {
    const j = y >= profile[n][0] ? n - 1 : Math.max(0, profile.findIndex((row) => row[0] >= y) - 1)
    const A = profile[j],
      B = profile[j + 1],
      t = clamp((y - A[0]) / (B[0] - A[0]))
    const crimp =
      fold *
      (Math.sin(y * 101 + 1.7 * Math.cos(a * 2) + 0.7 * Math.sin(a * 3)) +
        0.45 * Math.sin(174 * y + 3 * a) +
        0.37 * Math.sin(a * 8 + 21 * y))
    const radius = (k) => offset + mix(A[k] ?? A[1], B[k] ?? B[1], t) * (1 + crimp)
    return [radius(1) * Math.sin(a), y, radius(2) * Math.cos(a)]
  }
  m.surface(
    28,
    n * 5,
    (u, v) => {
      const i = Math.min(n - 1, Math.floor(v * n))
      return surface(mix(profile[i][0], profile[i + 1][0], v * n - i), u * circle)
    },
    mat,
  )
  return (y, end, a, b, color, offset = 0.002, slant = 0) => {
    m.surface(
      Math.ceil(Math.abs(b - a) * 4) + 1,
      Math.max(2, Math.ceil((end - y) * 117)),
      (u, v) => surface(mix(y, end, v), mix(a, b, u) + slant * v, offset),
      color,
    )
  }
}
function buckle(m, [x, y, z], w, h) {
  pad(m, [x, y, z], [w, h, 0.006], metal, 0.27)
  pad(m, [x, y, z + Math.sign(z) * 0.005], [w - 0.006, h - 0.006, 0.004], seam, 0.2)
  pad(m, [x, y, z + Math.sign(z) * 0.01], [w, 0.004, 0.004], metal)
}
function crossPatch(m, x, y, z, size) {
  pad(m, [x, y, z], [size, size, 0.002], red, 0.22)
  for (const k of [-1, 1])
    pad(
      m,
      [x, y, z + 0.0025],
      [size * (k > 0 ? 0.66 : 0.19), size * (k > 0 ? 0.19 : 0.66), 0.001],
      white,
      0.18,
    )
}
function torso(m) {
  const panel = suit(
    m,
    [
      [-0.087, 0.073, 0.071],
      [-0.045, 0.161, 0.103],
      [0.018, 0.193, 0.113],
      [0.123, 0.167, 0.105],
      [0.21, 0.158, 0.113],
      [0.291, 0.181, 0.131],
      [0.36, 0.206, 0.138],
      [0.429, 0.225, 0.126],
      [0.47, 0.213, 0.109],
      [0.494, 0.16, 0.092],
      [0.513, 0.079, 0.069],
    ],
    red,
    0.026,
  )
  panel(-0.06, 0.159, -PI, PI, navy)
  panel(0.131, 0.184, -PI, PI, seam, 0.005)
  panel(0.143, 0.173, -PI, PI, web, 0.007)
  panel(0.188, 0.487, PI - 0.038, PI + 0.038, navy)
  m.oval([0, 0.526, 0.016], [0.103, 0.118, 0.101], seam)
  m.oval([0, 0.494, 0], [0.128, 0.051, 0.111], graphite)
  pad(m, [0, 0.346, -0.145], [0.15, 0.022, 0.009], seam)
  buckle(m, [0.032, 0.346, -0.157], 0.031, 0.026)
  for (const s of [-1, 1]) {
    // Curved main lift web, chest rings and adjustable leg straps.
    const path = [
      [0.17 * s, 0.122, 0.027],
      [0.144 * s, 0.2, -0.079],
      [0.119 * s, 0.266, -0.113],
      [0.125 * s, 0.365, -0.125],
      [0.14 * s, 0.45, -0.097],
      [0.135 * s, 0.504, -0.05],
      [0.134 * s, 0.506, 0.049],
      [0.13 * s, 0.464, 0.119],
      [0.127 * s, 0.397, 0.137],
    ]
    for (let j = 1; j < path.length; j++) {
      const a = path[j - 1],
        b = path[j]
      m.surface(
        14,
        1,
        (u, v) =>
          add(v ? a : b, [
            0.03 * Math.cos(u * circle),
            0.009 * Math.sin(u * circle),
            0.01 * Math.sin(u * circle),
          ]),
        seam,
      )
    }
    buckle(m, [0.127 * s, 0.298, -0.127], 0.034, 0.028)
    for (let j = 0; j < 3; j++) {
      const r = 0.025 - j * 0.005
      m.surface(
        18,
        7,
        (u, v) => [
          s * 0.132 + (r + 0.004 * Math.cos(v * circle)) * Math.cos(u * circle),
          0.433 - 0.032 * j + (r + 0.004 * Math.cos(v * circle)) * Math.sin(u * circle),
          -0.119 + 0.004 * Math.sin(v * circle) - 0.006 * j,
        ],
        metal,
      )
    }
    pad(m, [s * 0.156, 0.211, -0.086], [0.038, 0.046, 0.023], s > 0 ? flame : metal)
    cord(
      m,
      [
        [s * 0.17, 0.148, 0.037],
        [s * 0.201, 0.038, 0.055],
        [s * 0.176, -0.019, 0.061],
      ],
      0.018,
      graphite,
    )
  }
  // Two overlapping, contoured pack trays with locking flaps and piping.
  pad(m, [0, 0.268, 0.161], [0.186, 0.241, 0.082], seam, 0.39)
  pad(m, [0, 0.282, 0.196], [0.176, 0.227, 0.075], navy, 0.43)
  pad(m, [0, 0.373, 0.213], [0.173, 0.126, 0.071], graphite, 0.53)
  pad(m, [0, 0.174, 0.22], [0.171, 0.118, 0.069], navy, 0.45)
  for (const s of [-1, 1]) {
    pad(m, [s * 0.157, 0.271, 0.222], [0.029, 0.205, 0.046], ruby, 0.49)
    const edge = [
      [s * 0.136, 0.461, 0.257],
      [s * 0.154, 0.408, 0.27],
      [s * 0.155, 0.294, 0.269],
      [s * 0.14, 0.235, 0.279],
      [s * 0.142, 0.121, 0.274],
      [s * 0.115, 0.086, 0.275],
    ]
    cord(m, edge, 0.007, flame)
    cord(
      m,
      [
        [s * 0.139, 0.405, 0.262],
        [s * 0.114, 0.353, 0.282],
        [0, 0.308, 0.288],
      ],
      0.012,
      red,
    )
    cord(
      m,
      [
        [s * 0.12, 0.388, 0.277],
        [0, 0.338, 0.289],
      ],
      0.005,
      white,
    )
    cord(
      m,
      [
        [s * 0.122, 0.12, 0.288],
        [s * 0.113, 0.23, 0.289],
        [0, 0.28, 0.292],
      ],
      0.008,
      graphite,
    )
    pad(m, [s * 0.091, 0.184, 0.288], [0.016, 0.081, 0.006], seam)
    buckle(m, [s * 0.091, 0.16, 0.294], 0.022, 0.02)
  }
  pad(m, [0, 0.251, 0.291], [0.072, 0.019, 0.007], graphite)
  crossPatch(m, 0, 0.417, 0.286, 0.041)
  cord(
    m,
    [
      [0.027, 0.079, 0.222],
      [0.121, 0.037, 0.237],
      [0.187, 0.054, 0.222],
    ],
    0.013,
    rubber,
  )
  m.oval([0.188, 0.055, 0.224], [0.03, 0.034, 0.032], flame, 14)
}
function helmet(m) {
  const shell = [
    [-0.128, 0.066, 0.083],
    [-0.117, 0.102, 0.12],
    [-0.081, 0.125, 0.14],
    [-0.022, 0.14, 0.154],
    [0.028, 0.141, 0.155],
    [0.081, 0.124, 0.135],
    [0.117, 0.093, 0.104],
    [0.14, 0.05, 0.055],
    [0.148, 0.003, 0.004],
  ]
  const panel = suit(m, shell, enamel, 0)
  panel(-0.126, -0.11, -PI, PI, seam)
  for (const s of [-1, 1]) {
    panel(-0.079, 0.144, s * 0.34, s * 0.62, red, 0.003, -s * 0.048)
    panel(-0.068, 0.14, s * 0.65, s * 0.738, navy, 0.003, -s * 0.038)
    // Hinged visor seam, twin pivots and low-profile vents.
    m.oval([s * 0.136, 0.001, -0.016], [0.012, 0.039, 0.04], graphite, 22)
    m.oval([s * 0.146, 0.001, -0.016], [0.008, 0.026, 0.026], metal, 18)
    m.oval([s * 0.152, 0.001, -0.016], [0.004, 0.012, 0.012], rubber, 16)
    for (let j = 0; j < 3; j++)
      panel(-0.069 + 0.014 * j, -0.063 + 0.014 * j, s * 0.82, s * 1.26, rubber, 0.003)
  }
  for (const rim of [true, false])
    m.surface(
      48,
      18,
      (u, v) => {
        const t = (u - 0.5) * (rim ? 2.84 : 2.71)
        const a = (v - 0.5) * (rim ? 1.07 : 0.94) * (1 - 0.29 * t * t) + 0.076
        const d = Math.cos(a) * (rim ? 1 : 1.022)
        return [0.149 * d * Math.sin(t), 0.004 + 0.152 * Math.sin(a), -0.169 * d * Math.cos(t)]
      },
      rim ? seam : mask,
    )
  for (const side of [-1, 1]) {
    const points = Array.from({ length: 12 }, (_, i) => {
      const a = side * i * 0.11
      return [0.14 * Math.sin(a), -0.082 + 0.031 * a * a, -0.154 * Math.cos(a)]
    })
    cord(m, points, 0.006, rubber)
  }
  pad(m, [0, -0.088, -0.144], [0.038, 0.019, 0.014], navy)
  for (const side of [-1, 1])
    for (let i = 0; i < 3; i++)
      pad(m, [side * (0.008 + i * 0.01), -0.088, -0.158], [0.002, 0.011, 0.002], graphite)
  crossPatch(m, 0, 0.008, 0.155, 0.025)
  pad(m, [0, -0.079, 0.14], [0.047, 0.012, 0.007], navy)
  for (let i = -2; i <= 2; i++) pad(m, [i * 0.012, -0.079, 0.147], [0.003, 0.004, 0.001], graphite)
}
function upperArm(m) {
  const p = suit(
    m,
    [
      [-0.074, 0.019],
      [-0.047, 0.075],
      [0.006, 0.095],
      [0.055, 0.091],
      [0.136, 0.076, 0.079],
      [0.181, 0.081, 0.077],
      [0.234, 0.068],
      [0.29, 0.069],
      [0.322, 0.062],
      [0.356, 0.03],
    ],
    red,
  )
  p(0.209, 0.346, -PI, PI, navy)
  p(0.16, 0.18, -PI, PI, white)
  p(0.187, 0.199, -PI, PI, flame)
  p(-0.02, 0.166, -0.35, 0.35, ruby, 0.003, 0.19)
  p(0.028, 0.14, -0.19, 0.19, navy, 0.004, 0.14)
  p(0.068, 0.086, -0.153, 0.153, white, 0.006)
  m.oval([0, 0.299, 0], [0.068, 0.075, 0.069], navy, 18)
}
function sleeve(m, altimeter) {
  const p = suit(
    m,
    [
      [-0.05, 0.018],
      [-0.02, 0.061],
      [0.034, 0.072],
      [0.096, 0.068],
      [0.155, 0.059],
      [0.204, 0.054],
      [0.254, 0.046],
      [0.274, 0.037],
    ],
    red,
  )
  p(-0.035, 0.065, -PI, PI, navy)
  p(0.035, 0.196, -0.76, 0.76, graphite, 0.004, 0.38)
  p(0.063, 0.177, -0.52, -0.446, white, 0.005, 0.26)
  p(0.179, 0.237, -PI, PI, seam, 0.003)
  p(0.226, 0.249, -PI, PI, navy, 0.005)
  p(0.251, 0.258, -PI, PI, flame, 0.003)
  m.oval([0, 0.009, 0.049], [0.052, 0.072, 0.022], graphite, 16)
  if (!altimeter) return
  const y = 0.204
  m.oval([0, y, 0.053], [0.047, 0.046, 0.021], rubber, 24)
  m.oval([0, y, 0.068], [0.039, 0.039, 0.012], copper, 24)
  m.oval([0, y, 0.074], [0.034, 0.034, 0.009], white, 24)
  for (let j = 0; j < 12; j++) {
    const a = (j * PI) / 6
    const tick = (r) => [Math.sin(a) * r, y + Math.cos(a) * r, 0.082]
    m.tube(tick(0.023), tick(0.031), 0.0019, j > 8 ? red : navy, 0.0019, 5)
  }
  m.tube([0, y, 0.084], [0, y + 0.027, 0.084], 0.003, [...red, 4], 0.001, 7)
  m.oval([0, y, 0.085], [0.004, 0.004, 0.002], navy, 10)
}
function glove(m, s) {
  pad(m, [0, 0.045, 0.001], [0.047, 0.062, 0.031], rubber, 0.66)
  pad(m, [0, 0.047, 0.027], [0.039, 0.039, 0.009], graphite, 0.56)
  pad(m, [0, 0.013, 0.03], [0.041, 0.009, 0.005], seam)
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 0.022 * s,
      l = [0.074, 0.079, 0.071, 0.053][i],
      tip = [x * 1.34, 0.091 + l, -0.005]
    const a = [x, 0.087, 0],
      b = [x * 1.18, 0.092 + 0.54 * l, 0.004]
    m.tube(a, b, 0.0135, rubber, 0.012, 8)
    m.tube(b, tip, 0.012, graphite, 0.01, 8)
    m.oval([x, 0.081, 0.016], [0.011, 0.019, 0.015], navy, 10)
    m.oval(b, [0.012, 0.011, 0.012], rubber, 10)
    m.oval(tip, [0.01, 0.012, 0.01], rubber, 10)
    m.tube([x, 0.083, 0.028], [x * 1.125, 0.101, 0.015], 0.0033, white, 0.0023, 6)
  }
  m.tube([-0.035 * s, 0.038, 0], [-0.071 * s, 0.088, -0.031], 0.02, rubber, 0.013, 10)
  m.oval([-0.071 * s, 0.088, -0.031], [0.013, 0.015, 0.013], graphite, 10)
}
function thigh(m, s) {
  const p = suit(
    m,
    [
      [-0.059, 0.06, 0.059],
      [0.01, 0.093, 0.098],
      [0.087, 0.108, 0.11],
      [0.15, 0.106, 0.112],
      [0.217, 0.1, 0.101],
      [0.316, 0.085, 0.09],
      [0.365, 0.074, 0.081],
      [0.423, 0.077, 0.074],
      [0.466, 0.044],
    ],
    navy,
  )
  p(0.101, 0.174, -PI, PI, seam, 0.005)
  p(0.123, 0.162, -PI, PI, web, 0.006)
  p(0.162, 0.392, -s * 0.71, -s * 1.99, red, 0.005, -s * 0.31)
  p(0.197, 0.334, -s * 0.88, -s * 0.959, white, 0.008, -s * 0.18)
  p(0.181, 0.396, s * 0.64, s * 1.65, ruby, 0.005, s * 0.15)
  p(0.199, 0.392, s * 0.68, s * 0.756, flame, 0.009, s * 0.14)
  p(0.203, 0.362, -0.61, 0.61, graphite, 0.003)
  p(0.225, 0.25, -0.59, 0.59, navy, 0.006)
  p(0.257, 0.263, -0.49, 0.28, seam, 0.006)
  p(0.258, 0.27, -0.54, -0.41, copper, 0.009)
  buckle(m, [0, 0.132, 0.117], 0.033, 0.03)
  m.oval([0, 0.416, 0.002], [0.077, 0.084, 0.078], seam, 18)
  m.oval([0, 0.413, -0.05], [0.064, 0.086, 0.048], graphite, 18)
}
function shin(m) {
  const p = suit(
    m,
    [
      [-0.055, 0.023],
      [-0.021, 0.069],
      [0.038, 0.076, 0.078],
      [0.122, 0.074, 0.086],
      [0.178, 0.069, 0.077],
      [0.271, 0.054, 0.064],
      [0.354, 0.056, 0.061],
      [0.4, 0.051],
      [0.411, 0.039],
    ],
    graphite,
  )
  p(-0.032, 0.058, -PI, PI, navy)
  p(0.021, 0.33, -0.91, 0.91, navy, 0.004)
  p(0.083, 0.321, -0.35, 0.35, ruby, 0.006, -0.24)
  p(0.227, 0.255, -PI, PI, red, 0.008)
  p(0.265, 0.279, -PI, PI, white, 0.008)
  p(0.321, 0.401, -PI, PI, seam, 0.004)
  for (let j = 0; j < 4; j++) p(0.061 + j * 0.018, 0.069 + j * 0.018, -0.84, 0.84, graphite, 0.007)
}
function boot(m) {
  pad(m, [0, -0.024, 0.004], [0.065, 0.099, 0.078], rubber, 0.59)
  pad(m, [0, -0.055, -0.064], [0.074, 0.061, 0.147], navy, 0.51)
  pad(m, [0, -0.096, -0.063], [0.075, 0.019, 0.149], white, 0.48)
  pad(m, [0, -0.114, -0.063], [0.076, 0.016, 0.15], rubber, 0.46)
  pad(m, [0, -0.068, -0.173], [0.071, 0.043, 0.047], seam, 0.51)
  pad(m, [0, -0.043, 0.075], [0.052, 0.046, 0.019], red, 0.5)
  for (let i = 0; i < 9; i++) {
    const z = -0.181 + i * 0.03
    const w = 0.062 - 0.013 * Number(i === 0 || i === 8)
    for (const s of [-1, 1]) {
      m.tube(
        [0.003 * s, -0.128, z],
        [w * s, -0.128, z + 0.014],
        0.009,
        i === 5 ? ruby : graphite,
        0.008,
        7,
      )
    }
  }
  pad(m, [0, -0.13, -0.042], [0.016, 0.004, 0.029], red)
  for (let i = 0; i < 5; i++) {
    const z = -0.141 + i * 0.016
    for (const s of [-1, 1])
      m.tube(
        [0.034 * s, 0.001 + 0.004 * i, z],
        [0, 0.011 + 0.004 * i, z + 0.013],
        0.0034,
        white,
        0.0034,
        6,
      )
  }
}
function* buildModel(gl) {
  const part = (build, ...args) => {
    const m = new Shape()
    build(m, ...args)
    return m.build(gl)
  }
  const rig = { sides: [] }
  for (const [name, build] of Object.entries({ torso, helmet, arm: upperArm, shin, boot })) {
    rig[name] = part(build)
    yield
  }
  for (const s of [-1, 1]) {
    const side = { forearm: part(sleeve, s < 0) }
    yield
    side.glove = part(glove, s)
    yield
    side.thigh = part(thigh, s)
    rig.sides.push(side)
    yield
  }
  return rig
}

export class Skydiver {
  constructor(gl) {
    this.shader = program(gl, vertex, fragment)
    this.build = buildModel(gl)
    // Prepare one piece per idle period. Jumping immediately drains the
    // same generator, so no geometry is built twice or drawn half-ready.
    if (typeof requestIdleCallback === 'function') {
      const warm = () => {
        if (this.rig || gl.isContextLost()) return
        this.rig = this.build.next().value
        if (!this.rig) requestIdleCallback(warm)
      }
      requestIdleCallback(warm)
    }
  }
  draw(person, cam, uniforms) {
    const pose = jumpPose(person)
    if (!person.external) return pose.anchors
    const { shader } = this
    while (!this.rig) this.rig = this.build.next().value
    const rig = this.rig
    const rotation = basis(person.heading, 0, person.bank),
      offset = sub(person.pos, cam.pos)
    const center = (p) => add(offset, orient(rotation, add(pose.torso.pos, orient(pose.torso, p))))
    shader.use({
      rotation: modelMatrix(rotation),
      ...uniforms,
      view: uniforms.view ?? cameraMatrix(cam),
      offset,
      lens: [cam.tan * cam.aspect, cam.tan],
      light: uniforms.light,
      dial: circle * clamp((person.agl ?? 0) / 6000),
      warmth: uniforms.warmth,
      sun: uniforms.sun,
      head: add(offset, orient(rotation, pose.helmet.pos)),
      torso: center([0, 0.302, 0]),
      pack: center([0, 0.285, 0.195]),
    })
    function draw(mesh, bone, ao = 1, grip = 0) {
      shader.set('origin', bone.pos)
      shader.set('bone', modelMatrix(bone))
      shader.set('occlusion', ao)
      shader.set('grip', grip)
      mesh.draw()
    }
    draw(rig.torso, pose.torso)
    draw(rig.helmet, pose.helmet)
    pose.sides.forEach((side, i) => {
      const pieces = rig.sides[i]
      draw(rig.arm, side.arm)
      draw(pieces.forearm, side.forearm)
      draw(pieces.glove, side.glove, 1, pose.k)
      draw(pieces.thigh, side.thigh, 0.93)
      draw(rig.shin, side.shin)
      draw(rig.boot, side.boot, 0.94)
    })
    return pose.anchors
  }
}
