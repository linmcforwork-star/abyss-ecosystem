const TORCHW = typeof location !== 'undefined' && /warmtorch/.test(location.search); // see torch() below
// ============================================================================
// WGSL sources
// ============================================================================

const W_NOISE = /*wgsl*/`
fn ss(a: f32, b: f32, x: f32) -> f32 { let t = clamp((x - a) / (b - a), 0., 1.); return t * t * (3. - 2. * t); }
fn h31(p: vec3f) -> f32 { var q = fract(p * vec3f(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
fn h33(p: vec3f) -> vec3f { var q = fract(p * vec3f(.1031, .1030, .0973)); q += dot(q, q.yxz + 33.33); return fract((q.xxy + q.yxx) * q.zyx); }
fn vn(p: vec3f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3. - 2. * f);
  return mix(mix(mix(h31(i), h31(i + vec3f(1., 0., 0.)), u.x), mix(h31(i + vec3f(0., 1., 0.)), h31(i + vec3f(1., 1., 0.)), u.x), u.y),
             mix(mix(h31(i + vec3f(0., 0., 1.)), h31(i + vec3f(1., 0., 1.)), u.x), mix(h31(i + vec3f(0., 1., 1.)), h31(i + vec3f(1., 1., 1.)), u.x), u.y), u.z);
}
fn fbm(p: vec3f, n: i32) -> f32 {
  var a = .5; var s = 0.; var q = p;
  for (var i = 0; i < n; i++) { s += a * vn(q); q = q * 2.03 + vec3f(17.1, 31.7, 5.3); a *= .5; }
  return s / (1. - 2. * a);
}
fn wor(p: vec3f) -> f32 {
  let i = floor(p); let f = fract(p); var d = 9.;
  for (var x = -1; x <= 1; x++) { for (var y = -1; y <= 1; y++) { for (var z = -1; z <= 1; z++) {
    let o = vec3f(f32(x), f32(y), f32(z)); let r = o + h33(i + o) - f; d = min(d, dot(r, r));
  } } }
  return sqrt(d);
}
`;

// ---------------------------------------------------------------- terrain density (compute)
const W_DENS = W_NOISE + /*wgsl*/`
struct U { n: vec4u, o: vec4f, c: vec4u };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var<storage, read_write> D: array<f32>;
@group(0) @binding(2) var<storage, read> P: array<vec4f>;
fn smax(a: f32, b: f32, k: f32) -> f32 { let h = max(k - abs(a - b), 0.) / k; return max(a, b) + h * h * k * .25; }
fn smin(a: f32, b: f32, k: f32) -> f32 { return -smax(-a, -b, k); }
fn seg2(p: vec2f, a: vec2f, b: vec2f) -> f32 { let pa = p - a; let ba = b - a; let h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0., 1.); return length(pa - ba * h); }
fn seg3(p: vec3f, a: vec3f, b: vec3f) -> f32 { let pa = p - a; let ba = b - a; let h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-4), 0., 1.); return length(pa - ba * h); }
fn dens(p: vec3f) -> f32 {
  let w = vec3f(fbm(p * .04 + 11., 3), fbm(p * .04 + 47., 3), fbm(p * .04 + 83., 3)) - .5;
  let q = p + w * vec3f(15., 6., 15.);
  let g0 = -45.5 + 7. * (fbm(vec3f(q.xz * .011, 3.), 4) - .5) + 1.6 * (fbm(vec3f(q.xz * .07, 9.), 3) - .5);
  let tn = 3. * (fbm(vec3f(q.xz * .09, 2.), 3) - .5);
  var dm = -1e3; var de = 1e3;
  var k = 0u;
  for (var i = 0u; i < u.c.x; i++) {
    let a = P[k]; let b = P[k + 1u]; k += 2u;
    let yr = clamp((p.y - g0) / (b.y - g0), 0., 1.3);
    var e = seg2(q.xz, a.xy, a.zw) - b.x;
    e -= b.z * ss(.3, .92, yr) + 3. * (1. - yr) * (1. - yr) - b.w * ss(.0, .5, yr) * (1. - ss(.5, 1., yr));
    dm = smax(dm, smin(-e, b.y + tn - p.y, 3.), 2.5);
    de = min(de, e);
  }
  var clr = 0.;
  let kc = (u.c.x + u.c.y + u.c.z) * 2u;
  for (var i = 0u; i < u.c.w; i++) {
    let a = P[kc + i * 2u]; let b = P[kc + i * 2u + 1u];
    clr = max(clr, 1. - ss(0., b.y, seg2(q.xz, a.xy, a.zw) - b.x));
  }
  let rad = length(p.xz) + w.x * 14.;
  let n = fbm(vec3f(q.xz * .0125, 1.7), 4);
  let ring = ss(156., 172., rad);
  let plat = max(ss(.5, .565, n) * (1. - clr), ring);
  let th = g0 + plat * mix(26. + 17. * fbm(vec3f(q.xz * .03, 5.), 2), 60., ring);
  var d = smax(g0 + 4.5 * ss(10., 0., de) - p.y, dm, 3.);
  d = smax(d, (th - p.y) * .7, 3.);
  k = u.c.x * 2u;
  for (var i = 0u; i < u.c.y; i++) {
    let a = P[k]; let b = P[k + 1u]; k += 2u;
    var r = p + w * 3. - a.xyz;
    let cs = cos(a.w); let sn = sin(a.w);
    r = vec3f(cs * r.x + sn * r.z, r.y / b.z, -sn * r.x + cs * r.z);
    d = smax(d, b.y - length(vec2f(length(r.xy) - b.x, r.z)), 1.5);
  }
  let hg = p.y - g0;
  let rk = mix(.25, 1., ss(.5, 5., hg));
  d += rk * ((.5 - wor(p * .17 + w * 2.)) * 3.4 + (.5 - wor(p * .41 + 7.)) * 1.3 + (fbm(p * .3, 3) - .5) * 2.2);
  d += rk * 2.2 * (abs(fract(p.y * .21 + w.y * 2.2) - .5) - .25);
  for (var i = 0u; i < u.c.z; i++) {
    let a = P[k]; let b = P[k + 1u]; k += 2u;
    d = smin(d, seg3(p + w * 2., a.xyz, b.xyz) - a.w, 2.);
  }
  return min(d, 3. - p.y);
}
@compute @workgroup_size(4, 4, 4) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(id >= u.n.xyz)) { return; }
  var d = dens(u.o.xyz + vec3f(id) * u.o.w);
  if (id.x == 0u || id.z == 0u || id.x == u.n.x - 1u || id.z == u.n.z - 1u || id.y == u.n.y - 1u) { d = -1.; }
  D[id.x + u.n.x * (id.y + u.n.y * id.z)] = d;
}
`;

// ---------------------------------------------------------------- fullscreen helpers
const W_FS = /*wgsl*/`
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32(i32(i & 1u) * 4 - 1), f32(i32(i >> 1u) * 4 - 1), 0., 1.); }
`;

// rock detail texture (tileable): rg = slope, b = height, a = mottling
const W_DETAIL = W_NOISE + W_FS + /*wgsl*/`
fn hp(p: vec2f, per: f32) -> f32 { return h31(vec3f(p - per * floor(p / per), per)); }
fn tn(p: vec2f, per: f32) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3. - 2. * f);
  return mix(mix(hp(i, per), hp(i + vec2f(1., 0.), per), u.x), mix(hp(i + vec2f(0., 1.), per), hp(i + vec2f(1., 1.), per), u.x), u.y);
}
fn tf(uv: vec2f, per: f32, n: i32) -> f32 { var a = .5; var s = 0.; var pr = per; for (var i = 0; i < n; i++) { s += a * tn(uv * pr + f32(i) * 7.3, pr); pr *= 2.; a *= .5; } return s / (1. - 2. * a); }
fn tw(p: vec2f, per: f32) -> vec3f {
  let i = floor(p); let f = fract(p); var d = vec2f(9.); var id = 0.;
  for (var x = -1; x <= 1; x++) { for (var y = -1; y <= 1; y++) {
    let o = vec2f(f32(x), f32(y)); let c = i + o; let cw = c - per * floor(c / per);
    let hh = h33(vec3f(cw, per)); let r = o + hh.xy - f; let l = dot(r, r);
    if (l < d.x) { d.y = d.x; d.x = l; id = hh.z; } else if (l < d.y) { d.y = l; }
  } }
  return vec3f(sqrt(d), id);
}
fn H(uv: vec2f) -> f32 {
  let wq = uv + .11 * (vec2f(tf(uv, 3., 4), tf(uv + .5, 3., 4)) - .5);
  let f = tf(wq, 3., 8);
  let r1 = 1. - abs(tf(wq + 1.7, 5., 6) * 2. - 1.);
  let cr = min(abs(tf(wq + 4.1, 4., 5) * 2. - 1.) * 7., 1.);
  let cr2 = min(abs(tf(wq.yx + 2.3, 9., 4) * 2. - 1.) * 9., 1.);
  let pt = tw(wq * 29., 29.);
  let pit = (1. - ss(.0, .34, pt.x)) * step(.62, pt.z);
  return f * .50 + r1 * r1 * .24 + cr * cr2 * .26 - pit * .07;
}
@fragment fn fs(@builtin(position) fc: vec4f) -> @location(0) vec4f {
  let uv = fc.xy / 1024.; let e = 1. / 1024.;
  let h = H(uv);
  let gx = H(uv + vec2f(e, 0.)) - H(uv - vec2f(e, 0.)); let gy = H(uv + vec2f(0., e)) - H(uv - vec2f(0., e));
  let s = clamp(vec2f(gx, gy) * 1024. * .5 * .075, vec2f(-1.), vec2f(1.));
  return vec4f(-s * .5 + .5, h, tf(uv + 3.7, 3., 5));
}
`;

// blit / mip / bloom chain
const W_BLIT = W_FS + /*wgsl*/`
@group(0) @binding(0) var t: texture_2d<f32>;
@group(0) @binding(1) var s: sampler;
fn uvOf(fc: vec4f, k: f32) -> vec2f { return fc.xy * k / vec2f(textureDimensions(t)); }
@fragment fn fsMip(@builtin(position) fc: vec4f) -> @location(0) vec4f { return textureSampleLevel(t, s, uvOf(fc, 2.), 0.); }
fn kar(c: vec3f) -> vec4f { let w = 1. / (1. + max(c.r, max(c.g, c.b))); return vec4f(c * w, w); }
@fragment fn fsDown0(@builtin(position) fc: vec4f) -> @location(0) vec4f {
  let uv = uvOf(fc, 2.); let e = 1. / vec2f(textureDimensions(t));
  let a = kar(min(textureSampleLevel(t, s, uv + e * vec2f(-1., -1.), 0.).rgb, vec3f(24.)));
  let b = kar(min(textureSampleLevel(t, s, uv + e * vec2f(1., -1.), 0.).rgb, vec3f(24.)));
  let c = kar(min(textureSampleLevel(t, s, uv + e * vec2f(-1., 1.), 0.).rgb, vec3f(24.)));
  let d = kar(min(textureSampleLevel(t, s, uv + e * vec2f(1., 1.), 0.).rgb, vec3f(24.)));
  let m = a + b + c + d;
  return vec4f(m.rgb / m.a, 1.);
}
@fragment fn fsDown(@builtin(position) fc: vec4f) -> @location(0) vec4f {
  let uv = uvOf(fc, 2.); let e = 1. / vec2f(textureDimensions(t));
  return (textureSampleLevel(t, s, uv + e * vec2f(-1., -1.), 0.) + textureSampleLevel(t, s, uv + e * vec2f(1., -1.), 0.)
        + textureSampleLevel(t, s, uv + e * vec2f(-1., 1.), 0.) + textureSampleLevel(t, s, uv + e * vec2f(1., 1.), 0.)) * .25;
}
@fragment fn fsUp(@builtin(position) fc: vec4f) -> @location(0) vec4f {
  let uv = uvOf(fc, .5); let e = .75 / vec2f(textureDimensions(t));
  return (textureSampleLevel(t, s, uv + e * vec2f(-1., -1.), 0.) + textureSampleLevel(t, s, uv + e * vec2f(1., -1.), 0.)
        + textureSampleLevel(t, s, uv + e * vec2f(-1., 1.), 0.) + textureSampleLevel(t, s, uv + e * vec2f(1., 1.), 0.)) * .25;
}
`;

// animated water texture: r = caustic, ba = surface slope
const W_WATER = W_FS + /*wgsl*/`
@group(0) @binding(0) var<uniform> tm: vec4f;
fn caus(uv: vec2f, t: f32) -> f32 {
  let p = uv * 6.2831853;
  var i = p; var c = 0.;
  for (var n = 1; n <= 5; n++) {
    let tt = t * (1. - 3.5 / f32(n));
    i = p + vec2f(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    let s = sin(i.x + tt); let k = cos(i.y + tt);
    c += abs(s * k) / (1.25 * sqrt(s * s + k * k) + 1e-4);
  }
  c = 1.17 - pow(c / 5., 1.4);
  return pow(abs(c), 8.);
}
const WK = array<vec3f, 10>(vec3f(1., 2., 1.), vec3f(-2., 1., .9), vec3f(3., 1., .6), vec3f(1., -4., .5), vec3f(4., 3., .4),
  vec3f(-3., 5., .32), vec3f(6., -2., .28), vec3f(5., 7., .2), vec3f(-8., 3., .18), vec3f(2., 11., .14));
@fragment fn fs(@builtin(position) fc: vec4f) -> @location(0) vec4f {
  let uv = fc.xy / ${WATER}.; let t = tm.x;
  let c = caus(uv, t * .45 + 23.);
  let wu = uv + .02 * vec2f(sin(6.2831853 * (uv.y * 2. + .1 * t)), cos(6.2831853 * (uv.x * 3. - .07 * t)));
  var s = vec2f(0.);
  for (var i = 0; i < 10; i++) {
    let k = WK[i];
    s += k.xy * k.z * cos(dot(k.xy, wu) * 6.2831853 + t * (.5 + .35 * sqrt(length(k.xy))) * select(-1., 1., (i & 1) == 0) + f32(i) * 1.7);
  }
  return vec4f(c, c, s * .06);
}
`;

// ---------------------------------------------------------------- shared scene code
const S_G = /*wgsl*/`
struct G { vp: mat4x4f, sm: mat4x4f, cam: vec4f, right: vec4f, up: vec4f, fwd: vec4f, sun: vec4f, res: vec4f, mis: vec4f, lmp: vec4f, lmd: vec4f };
const SIG = vec3f(.056, .0225, .0185);
const KD = vec3f(.048, .021, .0148); // clear tropical water: a little less absorption than the original
const WCOL = vec3f(.10, .50, .95);
const KDZ = vec3f(.034, .023, .018);
const PCOL = vec3f(.58, .66, .98);
const SUNC = vec3f(1.7, 1.6, 1.45);
const TAU = 6.2831853;
const LOW = ${LV > 1};
fn sat(x: f32) -> f32 { return clamp(x, 0., 1.); }
fn ss(a: f32, b: f32, x: f32) -> f32 { let t = clamp((x - a) / (b - a), 0., 1.); return t * t * (3. - 2. * t); }
fn ign(p: vec2f) -> f32 { return fract(52.9829189 * fract(dot(p, vec2f(.06711056, .00583715)))); }
fn hs(x: f32) -> f32 { return fract(sin(x * 127.1) * 43758.5453); }
// the diver's lamp (L key): a hand torch held low on the right (g.lmp: position, on/off; g.lmd: direction). A bright round spot
// with a soft edge and a little spill; inside it things show their true colours, like the lights in underwater films
fn spot(v: vec3f) -> f32 { let c = dot(v, g.lmd.xyz); return mix(.03, .09, nite()) * ss(.5, .9, c) + ss(.9, .94, c) * (.8 + .4 * ss(.94, .99, c)); } // softer edge; at night a wider dim spill so things beside the spot still read
// at night the torch is a blue fluorescence light (as divers use on fluorescence night dives): anemones and corals answer
// with their own glowing colours (fluo), while rock and sand stay dark. g.mis.w: 1 day .. 0 night
fn nite() -> f32 { return 1. - ss(.25, .6, g.mis.w); }
fn torchI(p: vec3f, n: vec3f) -> f32 {
  let v = p - g.lmp.xyz; let d = length(v); let l = v / max(d, 1e-3);
  let dc = distance(p, g.cam.xyz);
  return g.lmp.w * spot(l) * (.25 + .75 * sat(-dot(n, l))) * exp(-.06 * (d + dc)) / (1. + .05 * d * d);
}
// TORCHW (dev.html?warmtorch, a trial for the clownfish home, 2026-11-28): at night a dive light's warm-white core, blue only
// toward the edge, so the clownfish's orange shows where the beam lands
fn torch(p: vec3f, n: vec3f) -> vec3f {
  var nc = vec3f(.05, .12, .6);
  if (${TORCHW}) { let c = dot(normalize(p - g.lmp.xyz), g.lmd.xyz); nc = mix(nc, vec3f(.75, .62, .45), ss(.93, .98, c)); }
  return mix(vec3f(1.6, 1.05, .6), nc, nite()) * torchI(p, n);
}
// the glow a fluorescent surface of colour a gives back under the blue light
fn fluo(a: vec3f, p: vec3f, n: vec3f) -> vec3f { let m = max(max(a.r, a.g), a.b); return a / max(m, .05) * m * nite() * torchI(p, n); }
// the light the beam scatters toward you on its way through the water (the visible cone)
fn beam(rd: vec3f, tmax: f32) -> vec3f {
  if (g.lmp.w < .5) { return vec3f(0.); }
  let T = min(tmax, 14.); let dt = T / 12.; var s = 0.;
  for (var k = 0; k < 12; k++) {
    let t = (f32(k) + .5) * dt; let q = g.cam.xyz + rd * t; let v = q - g.lmp.xyz; let d = max(length(v), .05);
    s += ss(.9, .94, dot(v / d, g.lmd.xyz)) * exp(-.06 * (d + t)) / (1. + .12 * d * d) * dt;
  }
  return mix(vec3f(.9, .85, .75), vec3f(.2, .35, 1.), nite()) * s * mix(.07, .018, nite()); // (night: half the haze, it greyed the colours inside the spot)
}
fn kd(z: f32) -> vec3f { return mix(KD, KDZ, z); }
fn sg(z: f32) -> vec3f { return mix(SIG, vec3f(.034, .026, .022), z); }
fn fin(c: vec3f) -> vec4f { return vec4f(min(max(c, vec3f(0.)), vec3f(40.)), 1.); }
// daylight: 1 at day, a dim blue moonlight at night (g.mis.w, set by eco.js)
fn dayL() -> vec3f { let d = g.mis.w; return mix(vec3f(.03, .05, .1), vec3f(1.), d) * mix(vec3f(1.), vec3f(1.25, .9, .7), 4. * d * (1. - d) * .7); }
const KDF = vec3f(.043, .045, .042);
fn fogIn(ro: vec3f, rd: vec3f, d: f32, z: f32, sun: vec3f) -> vec3f {
  let k = mix(KD, KDF, z);
  let a = sg(z) - k * rd.y;
  let I = (1. - exp(-a * d)) / a;
  let mu = max(dot(rd, sun), 0.);
  let m2 = mu * mu;
  return mix(WCOL, PCOL, z) * sg(z) * exp(k * ro.y) * I * (1.22 + .3 * m2 * m2) * dayL();
}
`;

const S_B = S_G + /*wgsl*/`
@group(0) @binding(0) var<uniform> g: G;
@group(0) @binding(1) var sR: sampler;
@group(0) @binding(2) var sC: sampler;
@group(0) @binding(3) var sS: sampler_comparison;
@group(0) @binding(4) var tSh: texture_depth_2d;
@group(0) @binding(5) var tW: texture_2d<f32>;
@group(0) @binding(6) var tD: texture_2d<f32>;
@group(0) @binding(7) var tV: texture_3d<f32>;
@group(0) @binding(8) var tM: texture_2d<f32>;
fn shUV(p: vec3f) -> vec3f { let s = g.sm * vec4f(p, 1.); return vec3f(s.x * .5 + .5, .5 - s.y * .5, s.z - .0007); }
fn shadow1(p: vec3f) -> f32 { let s = shUV(p); return textureSampleCompareLevel(tSh, sS, s.xy, s.z); }
fn shadow4(p: vec3f) -> f32 {
  let s = shUV(p); let e = 1.8 / ${SHADOW}.;
  return (textureSampleCompareLevel(tSh, sS, s.xy + vec2f(-e, -e), s.z) + textureSampleCompareLevel(tSh, sS, s.xy + vec2f(e, -e), s.z)
        + textureSampleCompareLevel(tSh, sS, s.xy + vec2f(-e, e), s.z) + textureSampleCompareLevel(tSh, sS, s.xy + vec2f(e, e), s.z)) * .25;
}
fn shadow9(p: vec3f) -> f32 {
  if (LOW) { return shadow1(p); }
  let s = shUV(p); let e = 2.1 / ${SHADOW}.; var a = 0.;
  for (var x = -1; x <= 1; x++) { for (var y = -1; y <= 1; y++) { a += textureSampleCompareLevel(tSh, sS, s.xy + vec2f(f32(x), f32(y)) * e, s.z); } }
  return a / 9.;
}
fn cuv(p: vec3f) -> vec2f { return p.xz - g.sun.xz * (p.y / g.sun.y); }
fn caus(p: vec3f, d: f32) -> vec3f {
  let q = cuv(p);
  let o = vec2f(.004, .0025);
  let a = vec3f(textureSample(tW, sR, q / 3.3 + o).r, textureSample(tW, sR, q / 3.3).r, textureSample(tW, sR, q / 3.3 - o).r);
  let b = textureSample(tW, sR, q.yx / 6.9 + .37).r;
  let c = min(pow(a, vec3f(2.3)) * 5. * (.45 + b * 1.3), vec3f(4.));
  return mix(c, vec3f(.33), ss(35., 100., d));
}
fn caus2(p: vec3f, d: f32) -> f32 {
  let q = cuv(p);
  let c = min(pow(textureSample(tW, sR, q / 4.1).r, 1.4) * 2.6 * (.45 + textureSample(tW, sR, q.yx / 6.9 + .37).r * 1.3), 2.6);
  return mix(c, .33, ss(35., 100., d));
}
fn sunE(y: f32, z: f32) -> vec3f { return SUNC * dayL() * exp(kd(z) * (min(y, 0.) / g.sun.y)) * (.5 + .5 * sat(-y / 30.)); }
fn vol(p: vec3f) -> vec4f { return textureSampleLevel(tV, sC, (p - vec3f(-192., -56., -192.)) / vec3f(384., 60., 384.), 0.); }
fn amb(p: vec3f, n: vec3f, sky: f32, z: f32) -> vec3f {
  let up = n.y * .5 + .5;
  return mix(vec3f(.22, .60, .80), vec3f(.34, .56, .82), z) * exp(kd(z) * min(p.y, 0.) * 1.2) * (.3 + .7 * sky) * (.24 + .76 * up * up) * 1.3 * (.55 + .45 * sat(-p.y / 30.)) * dayL() * (1. - .4 * gard(p)) + vec3f(.003, .010, .016);
}
fn zone(p: vec3f) -> f32 { return mix(g.sun.w, textureSampleLevel(tM, sC, p.xz / 384. + .5, 0.).b, .2); }
fn side(p: vec3f, n: vec3f, open: f32, z: f32) -> vec3f { return mix(WCOL, PCOL, z) * exp(kd(z) * min(p.y, 0.)) * open * (1. - abs(n.y)) * .7 * dayL(); }
// skylight at most 150 m along the ray: past that, terrain and the background behind it (vsB) get the same haze
// the anemone garden (start basin): clearer, darker water so the fluorescent anemones stand out
fn gard(p: vec3f) -> f32 { return ss(20., 14., length(p.xz - vec2f(3., 18.))); } // only round the clownfish home (the reef pinnacle)
fn fog(c: vec3f, wp: vec3f, z: f32) -> vec3f {
  let v = wp - g.cam.xyz; let d = length(v); let rd = v / d; let gf = gard(g.cam.xyz);
  return c * exp(-sg(z) * d * (1. - .45 * gf)) * ss(230., 185., d) + fogIn(g.cam.xyz, rd, d, z, g.sun.xyz) * (.58 + .42 * vol(g.cam.xyz + rd * min(d, 150.)).g) * (1. - .75 * gf);
}
fn qrot(q: vec4f, v: vec3f) -> vec3f { return v + 2. * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
`;

// ---------------------------------------------------------------- solid meshes (terrain, rocks, set pieces, sponges, coral)
const W_SOLID = S_B + /*wgsl*/`
override FAR2: bool = false; // past 40 m: one detail layer, one shadow tap
override FARP: bool = false; // the far version of a coral or rock: no fine detail layers, one shadow sample
struct VI { @location(0) p: vec3f, @location(1) n: vec4f, @location(2) a: vec4f, @location(3) b: vec4f, @location(4) c: vec4f };
struct VO { @builtin(position) cp: vec4f, @location(0) wp: vec3f, @location(1) n: vec3f, @location(2) op: vec3f, @location(3) on: vec3f,
  @location(4) @interpolate(flat) m: vec4f, @location(5) @interpolate(flat) q: vec4f, @location(6) ao: f32 };
@vertex fn vs(i: VI) -> VO {
  var o: VO;
  var sc = i.a.w;
  if (i.c.x < 1.5 && i.c.z > 1.5 && g.res.x > 0.) { sc *= 1. - ss(i.c.z * .7, i.c.z, distance(i.a.xyz, g.cam.xyz) / g.mis.z); }
  // corals and sponges (mat 4-9): every instance its own build: taller or squatter, wider or slimmer, a lean, and for the
  // barrel sponge a wider or narrower mouth (the texture coordinates op keep the unbent shape, so patterns don't stretch)
  var p = i.p; var nn = i.n.xyz; let mt = i32(i.c.x + .5);
  if (mt >= 4 && mt <= 9) {
    let h1 = fract(i.c.y * 13.7); let h2 = fract(i.c.y * 29.3); let h3 = fract(i.c.y * 51.1);
    let s3 = vec3f(mix(.82, 1.22, h2), mix(.72, 1.32, h1), mix(.82, 1.22, h2) * mix(.9, 1.1, h3));
    p *= s3; nn = normalize(nn / s3);
    if (mt == 4) { let t = sat(i.p.y / 1.3); let k = mix(1., mix(.78, 1.25, h3), t * t); p.x *= k; p.z *= k * mix(1., mix(.78, 1.05, h1), t); p.y += p.x * (h2 - .5) * .35 * t; }
    p.x += p.y * (h2 - .5) * .22; p.z += p.y * (h3 - .5) * .18;
  }
  var w = i.a.xyz + qrot(i.b, p * sc);
  w.y += sin(g.cam.w * .3 + i.c.y * 40.) * i.c.w;
  o.cp = g.vp * vec4f(w, 1.); o.wp = w; o.n = qrot(i.b, nn); o.op = i.p * i.a.w + i.c.y * 37.; o.on = nn;
  o.m = i.c; o.q = i.b; o.ao = i.n.w;
  return o;
}
struct TP { h: f32, c: f32, n: vec3f };
fn tri(p: vec3f, n: vec3f, s: f32) -> TP {
  var w = pow(abs(n), vec3f(4.)); w /= (w.x + w.y + w.z);
  let x = textureSample(tD, sR, p.zy * s); let y = textureSample(tD, sR, p.xz * s); let z = textureSample(tD, sR, p.xy * s);
  var o: TP;
  o.h = x.b * w.x + y.b * w.y + z.b * w.z;
  o.c = x.a * w.x + y.a * w.y + z.a * w.z;
  let a = x.rg * 2. - 1.; let b = y.rg * 2. - 1.; let c = z.rg * 2. - 1.;
  o.n = vec3f(0., a.y, a.x) * w.x + vec3f(b.x, 0., b.y) * w.y + vec3f(c.x, c.y, 0.) * w.z;
  return o;
}
@fragment fn fs(i: VO, @builtin(front_facing) ff: bool) -> @location(0) vec4f {
  let mat = i32(i.m.x + .5); let sd = i.m.y; let fl_ = select(-1., 1., ff);
  let on = normalize(i.on) * fl_; let n0 = normalize(i.n) * fl_;
  let dist = length(i.wp - g.cam.xyz);
  let ts = select(1., i.m.z, mat >= 2);
  let A = tri(i.op, on, .1 * ts); var B = A; if (!FAR2) { B = tri(i.op, on, .43 * ts); } var C = B; var F = B;
  if (!FARP && !FAR2) { C = tri(i.op, on, 1.9 * ts); F = tri(i.op, on, 6.7 * ts); } let fk = ss(10., 1.5, dist) * f32(mat <= 1);
  let Wd = textureSample(tD, sR, vec2f(i.op.x * .06, (i.op.y + i.op.z) * .7));
  let big = textureSample(tD, sR, i.op.xz * .013 + i.op.y * .021).a;
  let big2 = textureSample(tD, sR, i.op.zx * .031 + i.op.y * .043 + .37).a;
  var sgro = 0.;
  let sk = textureSample(tD, sR, vec2f((i.op.x + i.op.z) * .33, i.op.y * .035));
  let sk2 = textureSample(tD, sR, vec2f((i.op.x - i.op.z) * 1.1, i.op.y * .11));
  let gm = textureSample(tM, sC, i.wp.xz / 384. + .5);
  let ca = caus(i.wp, dist); // (kept in every tier: caustics only fade out from 35 to 100 m)
  let hgt = A.h * .5 + B.h * .35 + C.h * .15;
  var bump = 1.7; var gloss = .1; var alb = vec3f(0.); var emi = vec3f(0.); var vao = 1.; var flu = 0.;
  let flt = ss(.72, .93, n0.y);
  if (mat <= 1) {
    // layered rock: grey / olive / brown beds, warm encrustation patches, algae on up-facing parts
    let st = i.op.y * .55 + A.h * 1.6 + big * 5. + big2 * 3.;
    let bed = hs(floor(st)); let sf = fract(st);
    alb = mix(vec3f(.11, .12, .13), vec3f(.33, .30, .25), sat(A.c * 1.5 - .25));
    alb = mix(alb, mix(vec3f(.26, .19, .10), vec3f(.20, .22, .14), bed), ss(.42, .66, big) * .7);
    alb *= mix(.72, 1.15, bed) * (1. - .45 * ss(.12, .0, sf) * (1. - abs(on.y)));
    // reef rock: crusts of pink and purple coralline algae, brown-olive algal turf
    let enc = ss(.38, .55, big2 * .6 + B.c * .5) * ss(.25, .55, hgt);
    alb = mix(alb, mix(vec3f(.50, .20, .30), vec3f(.36, .20, .40), ss(.45, .6, A.c)) * (.55 + .8 * B.h), enc * .8);
    alb = mix(alb, vec3f(.50, .50, .46) * (.5 + .7 * C.h), ss(.60, .70, B.c * .6 + C.c * .5) * .5);
    let alg = ss(-.1, .6, n0.y) * ss(.3, .52, B.c * .55 + big * .5);
    alb = mix(alb, vec3f(.13, .13, .06), alg * .75);
    { // round the clownfish home the stone is not bare: a short green turf of algae on what faces up (thickest on ledges, in
      // patches); the pink coralline crusts are the rock's own (enc above)
      let hk = ss(30., 17., length(i.wp.xz - vec2f(-40., 44.)));
      if (hk > 0.) {
        let tf = ss(.05, .75, n0.y) * ss(.42, .52, B.c * .5 + C.c * .35 + big2 * .3) * hk;
        alb = mix(alb, mix(vec3f(.03, .09, .02), vec3f(.07, .19, .035), C.h) * (.7 + .6 * F.h), tf * .8);
      }
    }
    alb *= (.2 + 1.1 * hgt) * mix(1., .62 + .76 * F.h, fk);
    sgro = -ss(.14, .0, sf) * (1. - abs(on.y)) * 1.2;
    if (mat == 0) {
      alb = mix(alb, vec3f(.13, .15, .14) * (.55 + .6 * B.h), flt * gm.a * .7);
      let mg = flt * sat(gm.r * 1.5 - .45 + (B.c - .5) * 1.6) * ss(.35, .6, A.h) * ss(-34., -40., i.wp.y);
      alb = mix(alb, vec3f(.20, .02, .12) * (.4 + .9 * B.h), mg * .8);
      flu = mg * .35;
      alb = mix(alb, alb * vec3f(.85, .8, 1.4) + vec3f(.015, .0, .05), gm.b * .8);
      alb *= 1. - .85 * gm.g * flt;
    }
  } else if (mat == 2) {
    // whale fluke: smooth pale stone with dark streaks running along its length
    alb = mix(vec3f(.42, .47, .48), vec3f(.10, .13, .15), ss(.40, .62, sk.a * .6 + sk2.b * .5)) * (.75 + .3 * B.h);
    alb = mix(alb, vec3f(.60, .64, .62), ss(.62, .75, sk2.a) * .5);
    gloss = .9; bump = .3;
  } else if (mat == 3) {
    alb = mix(vec3f(.13, .085, .05), vec3f(.36, .25, .14), Wd.b) * (.6 + .5 * B.h);
    let pk = fract(atan2(i.op.z, 2. - i.op.y) * 7.);
    alb *= .35 + .65 * ss(0., .12, min(pk, 1. - pk));
    alb = mix(alb, vec3f(.08, .22, .16), ss(.5, .7, A.c) * .6);
    gloss = .2; bump = .7;
  } else if (mat == 4) {
    // barrel sponge (Xestospongia): brick-red to rose-brown, matte and rough; the lamella crests (aux high) a little
    // paler, the grooves between them and the deep cavity (aux low) dark; a dusting of pale silt on up-facing parts
    let hue = fract(sd * 7.31);
    var base = mix(vec3f(.78, .34, .22), vec3f(.66, .30, .20), hue);
    if (hue > .55) { base = vec3f(.60, .30, .30); }                // rose-brown
    if (hue > .75) { base = vec3f(.45, .42, .50); }                // mauve-grey
    if (hue > .9) { base = vec3f(.50, .28, .20); }                 // dark chocolate-brown
    let pv = fract(sd * 17.3);
    let lam = sat((i.ao - .45) / .55) * mix(.45, 1., pv);          // some with sharp deep lamellae, some worn smoother
    alb = base * (.55 + .6 * lam) * (.8 + .3 * C.h);
    alb = mix(alb, base * 1.25 + .05, ss(.45, .5, i.ao) * ss(.55, .5, i.ao) * .6);   // the rim, paler
    alb = mix(alb, vec3f(.24, .16, .14), ss(.4, .05, i.ao));      // the cavity
    if (pv > .7) { alb = mix(alb, base * 1.35 + .06, ss(.62, .78, B.h) * ss(.4, .6, i.ao) * .7); }   // pale encrusting blotches on some
    alb = mix(alb, vec3f(.62, .58, .5), ss(.55, .9, on.y) * ss(.45, .7, B.c) * .35);
    sgro = (lam - .5) * 1.2; vao = .55 + .45 * lam; gloss = .05; bump = 1.6; flu = .2;
  } else if (mat == 6) {
    // brain coral: meandering ridges and valleys over a dome
    let hue = fract(sd * 3.91);
    // two-tone, as in the refs: brown-grey walls over green valleys; some honey-yellow, some salmon, some cream over grey
    var wall = vec3f(.52, .38, .20); var vall = vec3f(.30, .22, .12);                    // tan-brown
    if (hue > .25) { wall = vec3f(.40, .48, .22); vall = vec3f(.30, .32, .30); }        // green over grey valleys
    if (hue > .5) { wall = vec3f(.62, .48, .44); vall = vec3f(.42, .28, .26); }         // cream-pink
    if (hue > .7) { wall = vec3f(.40, .44, .50); vall = vec3f(.22, .36, .18); }         // blue-grey over green
    if (hue > .87) { wall = vec3f(.64, .50, .16); vall = vec3f(.40, .32, .10); }        // honey-yellow
    let mq = sin((B.c * 4.5 + C.c * 1.8 + F.c * .3) * TAU * 3.);
    let ridge = ss(-.35, .35, mq);                       // sinuous ridges (sharp crests) between winding valleys
    let crest = ss(.75, 1., ridge);
    alb = mix(vall * .7, wall * (.85 + .2 * F.h), ridge) * (.7 + .3 * B.h) * (.55 + .45 * i.ao);
    alb *= .9 + .2 * crest;
    alb *= 1. - .4 * ss(.3, .9, on.y);
    sgro = (ridge - .5) * .35; vao = .7 + .3 * ridge; flu = .25; gloss = .3; bump = 1.1;
  } else if (mat == 7) {
    // table coral: pastel plate, a paler growing rim, fine corallite texture on top
    let hue = fract(sd * 4.37);
    // table coral: brown, pastel green or blue-grey; the top a carpet of short upturned branchlets with pale cup tips
    // (a dense dot field), a cream growing rim, the underside dark and shaded, the stalk grey-brown
    var base = vec3f(.46, .38, .22);                               // brown-olive
    if (hue > .25) { base = vec3f(.50, .36, .40); }                // lilac-brown
    if (hue > .5) { base = vec3f(.36, .42, .50); }                 // blue-grey
    if (hue > .72) { base = vec3f(.40, .46, .30); }                // green
    if (hue > .88) { base = vec3f(.60, .50, .40); }                // cream
    base *= .85 + .35 * ss(.2, .8, length(i.op.xz - vec2f(sd * 37.)));   // paler toward the growing rim
    let top = ss(.8, .95, i.ao);
    // the branchlet tips: a fine irregular speckle (any regular pattern reads as fabric)
    // radial rows of branchlets growing out from the stalk, broken up by noise so they never read as a regular weave
    let pr = i.op.xz - vec2f(sd * 37.); let an = atan2(pr.y, pr.x);
    let streak = ss(.35, .8, sin(an * 70. + F.h * 7. + C.h * 4.) * .5 + .5);
    let tip = (ss(.62, .8, F.h * .6 + C.h * .4) * .5 + streak * .35) * top;
    alb = base * (.55 + .35 * F.h) * (1. - .35 * top * (1. - tip));
    alb = mix(alb, vec3f(.80, .70, .48), tip * .45);
    alb = mix(alb, vec3f(.31, .29, .24), ss(.55, .35, i.ao) * ss(.3, .45, i.ao));   // underside
    alb = mix(alb, vec3f(.42, .39, .31), ss(.3, .2, i.ao));                       // stalk
    alb *= 1. - .6 * ss(.3, .9, on.y);
    sgro = tip * .6; vao = mix(.55, 1., top); flu = .5; gloss = .15; bump = 1.4;
  } else if (mat == 8) {
    // giant sea fan: mostly tan-beige, some rust-red; main branches darker; light passes through the fine net
    let hue = fract(sd * 5.73);
    var base = mix(vec3f(.50, .20, .09), vec3f(.56, .28, .12), fract(hue * 3.));
    if (hue > .75) { base = vec3f(.70, .56, .36); }
    if (i.ao > .93) {
      // the membrane: keep only a fine irregular net (cell edges of a jittered grid, ~3 cm cells)
      let g = i.op.xy * 30.; let ip = floor(g); var d1 = 9.; var d2 = 9.;
      for (var a = -1; a <= 1; a++) { for (var b = -1; b <= 1; b++) {
        let c = ip + vec2f(f32(a), f32(b)); let pn = c + vec2f(hs(c.x * 7.1 + c.y * 3.3), hs(c.x * 1.7 + c.y * 9.2));
        let dd = length(g - pn); if (dd < d1) { d2 = d1; d1 = dd; } else if (dd < d2) { d2 = dd; } } }
      // (no discard while the sea fan is shelved: one discard anywhere in this shader turns off Apple GPUs' hidden-surface
      // removal for terrain, rocks and corals, so every hidden pixel gets shaded; give the fan its own pipeline when it returns)
      if (d2 - d1 > .16) { alb *= .0; }
    }
    alb = mix(base * .62, base, ss(.5, .75, i.ao)) * (.8 + .3 * C.h);
    flu = .1; gloss = .1; bump = .6; vao = 1.;
  } else if (mat == 9) {
    // leather coral: a velvety cap (tan, olive, yellow-brown, or blue-lavender grey with a paler rim) over a cream stalk
    let hue = fract(sd * 6.11);
    // (saturated: pale low-chroma colours turn milky white under the cyan ambient)
    var cap = vec3f(.56, .42, .22);                                  // tan-ochre
    if (hue > .3) { cap = vec3f(.40, .40, .18); }                    // olive
    if (hue > .55) { cap = vec3f(.56, .40, .36); }                   // pinkish beige
    if (hue > .75) { cap = vec3f(.62, .54, .34); }                   // cream-yellow
    if (hue > .9) { cap = vec3f(.38, .32, .46); }                    // lilac
    let fuzz = .82 + .3 * F.h + .12 * C.h;                             // the extended polyps: a fine soft fuzz
    alb = cap * fuzz;
    alb = mix(alb, vec3f(.55, .48, .32), ss(.3, .12, i.ao));            // the stalk
    alb = mix(alb, cap * .55, ss(.4, .55, i.ao) * ss(.7, .55, i.ao));   // the cap's underside, shaded
    alb *= 1. - .62 * ss(.3, .9, on.y);   // (sun + caustics wash out faces turned up: keep the cap's colour)
    flu = .15; gloss = .05; bump = .5; vao = 1.;
  } else {
    // staghorn Acropora: tan to straw-brown branches, pale (cream, or blue-lilac on some) swollen tips, the dead base
    // grey-green with turf algae
    let hue = fract(sd * 5.73);
    var body = mix(vec3f(.46, .30, .11), vec3f(.40, .30, .10), fract(hue * 3.));
    if (hue > .7) { body = vec3f(.50, .36, .14); }
    if (hue > .85) { body = vec3f(.42, .28, .30); }                // a purple-brown colony
    var tipc = vec3f(.86, .84, .76); let th = fract(hue * 7.);
    if (th > .3) { tipc = vec3f(.56, .66, .86); } if (th > .55) { tipc = vec3f(.66, .50, .82); } if (th > .8) { tipc = vec3f(.86, .80, .44); }
    alb = mix(vec3f(.43, .48, .36), body, ss(.3, .55, i.ao)) * (.6 + .5 * B.h) * (.75 + .35 * C.h);
    alb = mix(alb, tipc, ss(.95, 1.05, i.ao));
    flu = .5; gloss = .15; bump = .35; vao = 1.5;
  }
  let rip = select(0., flt * gm.a * cos((i.wp.x * .8 + i.wp.z * .35) * 5. + A.c * 9.) * .65, mat == 0);
  let N = normalize(qrot(i.q, normalize(on + (A.n * .85 + B.n * .65 + C.n * .45 * ss(60., 12., dist) + F.n * .5 * fk) * bump + vec3f(.8, sgro, .35) * vec3f(rip, 1., rip))));
  let L = g.sun.xyz; let V = normalize(g.cam.xyz - i.wp);
  let v1 = vol(i.wp + n0 * 1.5); let v2 = vol(i.wp + n0 * 4.5);
  let ao = (sat((v1.r - .5) * 8.) * .55 + sat((v2.r - .5) * 2.7) * .45) * vao * ss(.12, .6, hgt);
  let z = zone(i.wp);
  var sh = 1.; if (FARP || FAR2) { sh = shadow1(i.wp + n0 * .35); } else { sh = shadow9(i.wp + n0 * .35); }
  let E = sunE(i.wp.y, z) * sh;
  let ndl = sat(dot(N, L));
  let am = (amb(i.wp, N, v1.g, z) + side(i.wp, N, sat((v2.r - .5) * 2.7), z)) * ao;
  let dl = E * ndl * (.10 + mix(vec3f(.33), ca, ss(.1, .45, dot(n0, L))) * 2.5);
  var c = alb * (dl + am) + emi + alb * flu * dot(dl + am, vec3f(.1, .5, .5));
  c += alb * torch(i.wp, N) + fluo(alb, i.wp, N) * flu * 2.;
  let H = normalize(V + L);
  c += E * (.25 + ca) * pow(sat(dot(N, H)), mix(10., 70., gloss)) * gloss * ndl * 1.8;
  c += (amb(i.wp, reflect(-V, N), v1.g, z) + side(i.wp, reflect(-V, N), sat((v2.r - .5) * 2.7), z)) * ao * (.08 + gloss) * .6 * pow(1. - sat(dot(N, V)), 2.5);
  return fin(fog(c, i.wp, z));
}
`;

// ---------------------------------------------------------------- leaves (kelp, grasses, ground cover)
const W_LEAF = S_B + /*wgsl*/`
override ROWS: f32 = 7.;
override FAR: f32 = 150.;
struct LI { @location(0) a: vec4f, @location(1) b: vec4f, @location(2) c: vec4f };
struct LO { @builtin(position) cp: vec4f, @location(0) wp: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f,
  @location(3) @interpolate(flat) col: vec3f, @location(4) @interpolate(flat) pr: vec4f,
  @location(5) @interpolate(flat) sd: vec2f, @location(6) @interpolate(flat) spc: vec3f };
fn sway(p: vec2f, h: f32, t: f32) -> vec2f {
  let ph = dot(p, vec2f(.031, .017));
  let a = .024 * pow(max(h, 0.), 1.25);
  return a * (vec2f(sin(t * .5 + ph + h * .09), cos(t * .37 + ph * 1.3 + h * .07)) + .35 * vec2f(sin(t * 1.3 + ph * 3. + h * .3), cos(t * 1.1 + ph * 2. + h * .23)));
}
fn shape2(v: f32) -> f32 { return sin(3.14159 * sat(v)); }
fn pal(h: f32) -> vec3f {
  if (h < .3) { return vec3f(1., .62, .08); }
  if (h < .6) { return vec3f(.12, 1., .22); }
  if (h < .8) { return vec3f(.2, .85, 1.); }
  return vec3f(1., .3, .8);
}
@vertex fn vs(@builtin(vertex_index) vi: u32, i: LI) -> LO {
  var o: LO;
  let u = f32(vi & 1u) * 2. - 1.; let v = sin(f32(vi >> 1u) / (ROWS - 1.) * 1.5708);
  let ty = i32(i.c.x * 255. + .5); let s1 = i.c.y; let s2 = i.c.z;
  let t = g.cam.w;
  let len = i.a.w; let hA = i.b.w;
  let cy = cos(i.b.x); let sy = sin(i.b.x); let ct = cos(i.b.y); let st = sin(i.b.y);
  let d = vec3f(st * cy, ct, st * sy); let pe = vec3f(ct * cy, -st, ct * sy); let sd = vec3f(-sy, 0., cy);
  // per type: x sparkle prob, y translucency, z iridescence, w emissive
  var col = vec3f(0.); var pr = vec4f(0.); var spc = vec3f(0.); var shp = vec2f(.75, .7); var wav = 1.; var fls = 1.;
  let hsel = hs(s1 * 13.7 + s2 * 71.3);
  switch ty {
    case 0 { col = mix(vec3f(.11, .125, .022), vec3f(.04, .10, .04), s1); col = mix(col, vec3f(.25, .17, .025), step(.72, s2)); pr = vec4f(.24, .9, 0., 0.); spc = pal(hsel * .72); shp = vec2f(.5, .32); wav = 1.9; }
    case 1 { col = vec3f(.10, .11, .035); pr = vec4f(0., .2, 0., 0.); shp = vec2f(.05, .1); wav = .3; fls = .3; }
    case 2 { col = mix(vec3f(.05, .20, .16), vec3f(.12, .26, .22), s1); col = mix(col, vec3f(.30, .14, .24), step(.85, s2)); pr = vec4f(.05, 1.0, .25, 0.); spc = vec3f(.6, 1., .9); shp = vec2f(.45, .35); wav = 2.2; }
    case 3 { col = mix(vec3f(.02, .05, .065), vec3f(.05, .03, .08), s1); col = mix(col, vec3f(.09, .03, .09), step(.8, s2)); pr = vec4f(.2, .85, .55, .02); spc = mix(vec3f(.5, .35, 1.), vec3f(.2, 1., .7), step(.6, hsel)); shp = vec2f(.7, .6); wav = 2.4; }
    case 4 { col = mix(vec3f(.30, .15, .02), vec3f(.42, .25, .04), s1); pr = vec4f(.2, 1., .1, 0.); spc = vec3f(1., .85, .5); shp = vec2f(.5, .4); wav = 1.8; }
    case 5 { col = mix(vec3f(.85, .05, .40), vec3f(.60, .10, .80), step(.7, s1)); col = mix(col, vec3f(.95, .25, .55), step(.75, s2)); pr = vec4f(.22, .8, 0., .30); spc = vec3f(1., .35, .8); shp = vec2f(.6, .6); fls = 2.; }
    case 6 { col = mix(vec3f(.80, .16, .16), vec3f(.92, .36, .42), s1); pr = vec4f(.06, 1., 0., .10); spc = vec3f(1., .5, .5); shp = vec2f(.4, .3); wav = 2.; }
    default { col = mix(vec3f(.05, .40, .36), vec3f(.10, .52, .58), s1); pr = vec4f(.1, .9, .2, .04); spc = vec3f(.3, 1., .9); shp = vec2f(.6, .5); }
  }
  pr.x = step(hs(s1 * 91.7 + s2 * 37.1 + i.b.x), pr.x);
  let k = (i.c.w - .3) * 2.0 + sin(t * (.8 + s1) * fls + s2 * 40. + hA * .25) * .10 * fls;
  let wph = v * (3. + 5. * s2) + s1 * 30. + t * 1.1;
  let wv = sin(wph) * .12 * wav;
  let kq = k * 1.7; let ka = select(kq, .06, abs(kq) < .06);
  let sK = sin(ka * v); let cK = cos(ka * v);
  let c = i.a.xyz + len * (d * (sK / ka) + pe * ((1. - cK) / ka + wv * v));
  let sl = sK + wv + cos(wph) * .10 * wav * v * (3. + 5. * s2);
  let N = normalize(pe * cK - d * sl); let T0 = normalize(d * cK + pe * sl);
  let tw = (s1 - .5) * 2.4 * v + sin(t * .9 + s2 * 20.) * .25 * v;
  let S = sd * cos(tw) + N * sin(tw); let N2 = N * cos(tw) - sd * sin(tw);
  let shape = pow(max(sin(3.14159 * pow(v, shp.x)), 0.), shp.y);
  let shp_ = g.res.x == 0.;
  let cd = distance(i.a.xyz, g.cam.xyz); let far = FAR * g.mis.z;
  let nearK = select(1. - ss(26., 40., cd), 0., shp_);
  let farK = select((1. - ss(far * .8, far, cd)) * ss(.6, 2.2, distance(c, g.cam.xyz)) * ss(len * 1.1 + .5, len * 2.2 + 1.2, distance(i.a.xyz + d * (len * .5), g.cam.xyz)), 1., shp_);
  let ruf = sin(v * 10. + s2 * 30. + t * .6) * i.b.z * .36 * u * shape2(v) * nearK;
  var p = c + S * (u * farK * select(i.b.z * .5 * shape, select(max(i.b.z * .5, .09) * shape, 0., ty == 1), shp_));
  p += N2 * ruf;
  let sw = sway(i.a.xz, hA + (p.y - i.a.y), t);
  p.x += sw.x; p.z += sw.y;
  o.cp = g.vp * vec4f(p, 1.); o.wp = p; o.n = normalize(N2 + S * u * .55 - T0 * cos(v * 10. + s2 * 30. + t * .6) * u * .7 * nearK); o.uv = vec2f(u, v);
  o.col = col; o.pr = pr; o.sd = vec2f(s1, s2); o.spc = spc;
  return o;
}
struct GO { @builtin(position) cp: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) col: vec3f };
@vertex fn vsGl(@builtin(vertex_index) vi: u32, @location(0) a: vec4f, @location(1) b: vec4f) -> GO {
  var o: GO; let q = vec2f(f32(vi & 1u), f32(vi >> 1u)) * 2. - 1.; let t = g.cam.w;
  var p = a.xyz; let sw = sway(a.xz, a.w, t); p.x += sw.x; p.z += sw.y;
  p += .1 * vec3f(sin(t * .7 + b.x * 50.), sin(t * .9 + b.x * 70.), cos(t * .8 + b.x * 90.));
  let d = length(p - g.cam.xyz);
  let sz = min(max(b.z, d * .0026), d * .0045);
  // a glint smaller than its pixel footprint fades as (b.z / sz)^2: past ~45 m it is under 1% bright, so skip it before
  // any lighting (they are many thousands; this was 2.5 ms on an M2)
  if (b.z < .08 * sz || d > 60. || dot(p - g.cam.xyz, g.fwd.xyz) < -1.) { o.cp = vec4f(0., 0., 2., 1.); return o; }
  let tw = pow(.5 + .5 * sin(t * (.35 + .9 * hs(b.x)) + b.x * 100.), 4.);
  let w = p + (g.right.xyz * q.x + g.up.xyz * q.y) * sz;
  o.cp = g.vp * vec4f(w, 1.); o.uv = q;
  let z = zone(p);
  let lit = .3 + 1.8 * shadow1(p) * sunE(p.y, z).g;
  let e = b.z / sz;
  o.col = pal(b.y) * (.12 + tw * 1.7) * lit * e * e * exp(-SIG.g * d) * ss(.4, 1.5, d) * 17.;
  return o;
}
@fragment fn fsGl(i: GO) -> @location(0) vec4f {
  let r = dot(i.uv, i.uv);
  return vec4f(min(i.col * exp(-r * 7.) * (1. - ss(.7, 1., r)), vec3f(10.)), 0.);
}
@fragment fn fs(i: LO, @builtin(front_facing) ff: bool) -> @location(0) vec4f {
  let dist = length(i.wp - g.cam.xyz);
  let ca = caus2(i.wp, dist);
  var n = normalize(i.n); if (!ff) { n = -n; }
  let V = normalize(g.cam.xyz - i.wp); let L = g.sun.xyz;
  let z = zone(i.wp);
  let lt = textureSample(tD, sR, vec2f(i.uv.x * .13 + i.sd.x * 3.7, i.uv.y * .8 + i.sd.y * 5.3));
  let vv = vol(i.wp + vec3f(0., .8, 0.));
  let E = sunE(i.wp.y, z) * shadow1(i.wp + L * .3);
  let ndl = dot(n, L);
  var alb = i.col * (.72 + .28 * ss(0., .25, abs(i.uv.x))) * mix(.5, 1.12, i.uv.y) * (1. - .45 * ss(30., 8., dist) * ss(.6, 1., sin(i.uv.y * 40. - abs(i.uv.x) * 7. + i.sd.x * 40.))) * (.58 + .42 * ss(0., .13, abs(i.uv.x))) * (.5 + 1.0 * lt.b) * (.65 + .7 * lt.a);
  let ndv = sat(dot(n, V));
  let ir = .5 + .5 * cos(TAU * (vec3f(0., .33, .67) + ndv * 1.1 + i.sd.x * .22 + i.uv.y * .5 + .55));
  alb = mix(alb, alb * .5 + ir * vec3f(.15, .13, .30), i.pr.z * (1. - ndv) * .8);
  let tr = (max(-ndl, 0.) * .85 + .15) * i.pr.y;
  let trc = alb * mix(vec3f(1.), vec3f(1.5, 1.4, .75), sat(i.pr.y) * (1. - i.pr.z));
  let aov = sat((vv.r - .5) * 6.) * mix(.4, 1., i.uv.y);
  let am = (amb(i.wp, n, vv.g, z) + amb(i.wp, -n, vv.g, z) * i.pr.y * .55 * vec3f(1.1, 1.15, .7) + side(i.wp, n, sat((vv.r - .5) * 4.), z) * .6) * (.3 + .7 * aov);
  var c = E * (.06 + ca * 1.5) * (alb * max(ndl, 0.) + trc * tr) + alb * am;
  c += alb * torch(i.wp, n);
  let H = normalize(V + L);
  c += E * (pow(sat(dot(n, H)), 40.) * (.45 + ir * i.pr.z * 2.) + pow(sat(dot(n, H)), 9.) * .07) + am * ir * i.pr.z * pow(1. - ndv, 3.) * 1.5;
  c += E * trc * i.pr.y * pow(sat(dot(-V, L)), 3.) * 1.2;
  c += alb * i.pr.w * (.5 + 3. * dot(am + E * .3, vec3f(.1, .5, .5)));
  // sparkle: whole-leaf glints that twinkle slowly
  let tw = pow(.5 + .5 * sin(g.cam.w * (.5 + i.sd.y * 1.4) + i.sd.x * 90.), 5.);
  let m = ss(.2, .0, abs(i.uv.y - (.35 + .45 * i.sd.y))) * (1. - i.uv.x * i.uv.x);
  let lit = .35 + E.g * 1.2;
  c += i.spc * i.pr.x * (.1 + tw) * m * lit * .6;
  return fin(fog(c, i.wp, z));
}
`;

// ---------------------------------------------------------------- fish + mantas
const W_ANIM = S_B + /*wgsl*/`
struct VI { @location(0) p: vec3f, @location(1) n: vec4f, @location(2) a: vec4f, @location(3) b: vec4f };
struct VO { @builtin(position) cp: vec4f, @location(0) wp: vec3f, @location(1) n: vec3f, @location(2) op: vec3f, @location(3) @interpolate(flat) sd: f32, @location(4) lt: f32 };
@vertex fn vsFish(i: VI) -> VO {
  var o: VO;
  let s = i.b.x; let h = vec3f(hs(s), hs(s + .37), hs(s + .71));
  let R = i.a.w; let t = g.cam.w;
  let ta = t * i.b.y + i.b.w * 6.3 + (h.x - .5) * (26. / R);
  let ph = i.b.w * 17.;
  let P = i.a.xyz + vec3f(R * cos(ta), 2.2 * sin(3. * ta + ph), R * .6 * sin(ta));
  let T = normalize(vec3f(-R * sin(ta), 6.6 * cos(3. * ta + ph), R * .6 * cos(ta))) * sign(i.b.y);
  let S = normalize(cross(vec3f(0., 1., 0.), T)); let Up = cross(T, S);
  let off = S * ((h.y - .5) * 5. + sin(t * .6 + s * 40.) * .5) + Up * ((h.z - .5) * 3.2 + cos(t * .5 + s * 31.) * .4);
  var l = i.p * i.b.z * (.75 + .5 * h.z);
  l.z += sin(t * 9. + s * 50. + l.x * 5.) * .22 * (.25 * i.b.z - l.x);
  let w = P + off + T * l.x + Up * l.y + S * l.z;
  o.cp = g.vp * vec4f(w, 1.); o.wp = w; o.n = T * i.n.x + Up * i.n.y + S * i.n.z; o.op = i.p; o.sd = s;
  o.lt = shadow1(w);
  return o;
}
@fragment fn fsFish(i: VO) -> @location(0) vec4f {
  let n = normalize(i.n); let L = g.sun.xyz; let V = normalize(g.cam.xyz - i.wp);
  let z = zone(i.wp); let vv = vol(i.wp);
  var alb = mix(vec3f(.50, .68, .80), vec3f(.10, .22, .40), ss(-.05, .2, i.op.y));
  alb = mix(alb, vec3f(.95, .8, .3), step(.86, fract(i.sd * 7.7)) * .6);
  let E = sunE(i.wp.y, z) * i.lt;
  var c = alb * (E * (.25 + .75 * sat(dot(n, L))) + amb(i.wp, n, vv.g, z) * 1.3);
  c += alb * torch(i.wp, n);
  c += E * pow(sat(dot(n, normalize(V + L))), 24.) * 1.6 + vec3f(.3, .6, .7) * pow(1. - sat(dot(n, V)), 3.) * .25 * vv.g;
  return fin(fog(c, i.wp, z));
}
@vertex fn vsManta(i: VI) -> VO {
  var o: VO;
  let t = g.cam.w; let R = i.a.w; let sz = i.b.z;
  let ta = t * i.b.y + i.b.x;
  let P = i.a.xyz + vec3f(R * cos(ta), 2.5 * sin(2. * ta + i.b.w), R * .75 * sin(ta));
  let T = normalize(vec3f(-R * sin(ta), 5. * cos(2. * ta + i.b.w) * 1., R * .75 * cos(ta))) * sign(i.b.y);
  var S = normalize(cross(vec3f(0., 1., 0.), T)); var Up = cross(T, S);
  let bank = -.28 * sign(i.b.y);
  let S2 = S * cos(bank) + Up * sin(bank); Up = Up * cos(bank) - S * sin(bank); S = S2;
  let u = i.n.w; let au = abs(u);
  let fp = t * 1.25 + i.b.w * 5. - au * 1.2;
  let amp = .36 * pow(au, 1.6);
  var l = i.p;
  l.y += amp * sin(fp) - .1 * sin(t * 1.25 + i.b.w * 5.);
  let tail = ss(-.5, -1.9, l.z) * step(au, .001);
  l.x += tail * sin(t * .8 + l.z * 2.) * .12;
  let sl = (.576 * pow(au, .6) * sin(fp) - .43 * pow(au, 1.6) * cos(fp)) * sign(u);
  let ln = normalize(vec3f(i.n.x - sl * i.n.y, i.n.y + sl * i.n.x, i.n.z));
  let w = P + (S * l.x + Up * l.y + T * l.z) * sz;
  o.cp = g.vp * vec4f(w, 1.); o.wp = w; o.n = S * ln.x + Up * ln.y + T * ln.z; o.op = i.p; o.sd = i.b.w;
  o.lt = 1.;
  return o;
}
@fragment fn fsManta(i: VO) -> @location(0) vec4f {
  let dist = length(i.wp - g.cam.xyz);
  let ca = caus(i.wp, dist);
  let tx = textureSample(tD, sR, i.op.xz * .9 + i.sd);
  let n = normalize(i.n + (vec3f(tx.r, 0., tx.g) - vec3f(.5, 0., .5)) * .5); let L = g.sun.xyz; let V = normalize(g.cam.xyz - i.wp);
  let z = zone(i.wp); let vv = vol(i.wp);
  let top = ss(-.2, .25, normalize(i.n).y);
  let au = abs(i.op.x);
  let gill = ss(.25, .0, abs(au - .13) * 8.) * ss(.04, .12, i.op.z) * ss(.34, .26, i.op.z) * ss(.2, .8, sin(i.op.z * 110.));
  var belly = vec3f(.13, .17, .21) * (.6 + .6 * tx.b) * (1. - .7 * gill);
  belly = mix(belly, vec3f(.05, .08, .11), sat(ss(.45, .9, au + tx.a * .35) + ss(-.1, -.4, i.op.z + tx.b * .2) * .7));
  var back = vec3f(.04, .065, .10) + vec3f(.10, .16, .2) * ss(.5, .75, tx.a);
  back = mix(back, vec3f(.36, .46, .52), ss(.25, .0, abs(au - .26) * 3.5 + abs(i.op.z - .12) * 5.) * .8);
  var alb = mix(belly, back, top);
  let E = sunE(i.wp.y, z) * shadow4(i.wp + n * .3);
  let ndv = sat(dot(n, V));
  let ir = .5 + .5 * cos(TAU * (vec3f(0., .33, .67) + ndv * 1.1 + tx.a * 1.5 + .55));
  let fillN = vec3f(n.x, abs(n.y) * .55 + .25, n.z);
  var c = alb * (E * sat(dot(n, L)) * (.3 + ca) + amb(i.wp, fillN, vv.g, z) * 1.1 + side(i.wp, n, 1., z) * .8);
  c += alb * torch(i.wp, n);
  c += ir * vec3f(.35, .16, .6) * (.07 + .22 * tx.b) * (.4 + E.g * .2 * ca.g) * (1. - top * .3);
  c += E * pow(sat(dot(n, normalize(V + L))), 30.) * .5 * (.3 + ca);
  let sky = amb(i.wp, vec3f(0., 1., 0.), vv.g, z);
  c += alb * sky * ca * .45 * (1. - top) + sky * pow(1. - ndv, 3.) * .35;
  return fin(fog(c, i.wp, z));
}
`;

// ---------------------------------------------------------------- reef animals (eco.js) and sea anemones
// instance: a = position + length (m), b = heading * tail-beat strength, w = species + 16 * asleep + phase (fraction)
// species: 0 clownfish, 1 chromis, 2 cleaner wrasse, 3 parrotfish, 4 moorish idol, 5 coral trout, 6 blue tang,
// 7 blacktip reef shark, 8 moray eel
const W_REEF = S_B + /*wgsl*/`
struct VI { @location(0) p: vec3f, @location(1) n: vec4f, @location(2) a: vec4f, @location(3) b: vec4f };
struct VO { @builtin(position) cp: vec4f, @location(0) wp: vec3f, @location(1) n: vec3f, @location(2) op: vec3f,
  @location(3) @interpolate(flat) sp: vec2f, @location(4) aux: f32, @location(5) lt: f32 };
@vertex fn vsReef(i: VI) -> VO {
  var o: VO;
  let t = g.cam.w; let sz = i.a.w; let bw = floor(i.b.w); let ph = fract(i.b.w) * TAU;
  let kv = i32(bw); let k = kv % 16; let asleep = (kv / 16) % 2 == 1; let vr = kv / 32; // vr: clownfish species (0 ocellaris, 1 pink, 2/3 Clark's), 4 three-spot dascyllus
  let bl = length(i.b.xyz); let T = i.b.xyz / max(bl, 1e-4);
  let c = cross(vec3f(0., 1., 0.), T); let S = select(vec3f(0., 0., 1.), normalize(c), length(c) > 1e-3); let Up = cross(T, S);
  var l = i.p; let aux = i.n.w;
  // body shape per species: height, width, extra fin height
  var hs = 1.; var ws = 1.; var fs = 1.; var fq = 9.; var amp = .1;
  switch k {
    case 0 { hs = select(select(1.05, select(.97, 1.1, vr >= 2), vr >= 1), 1.42, vr == 4); ws = select(1.15, .95, vr == 4); fs = select(.85, 1.55, vr == 4); fq = select(11., 14., vr == 4); } // vr 4: three-spot dascyllus, a deep round disc
    case 1 { hs = 1.2; ws = .9; fs = 1.1; fq = 12.; }
    case 2 { hs = .62; ws = .95; fs = .7; fq = 10.; }
    case 3 { hs = 1.; ws = 1.2; fs = .55; fq = 6.; }
    case 4 { hs = 1.75; ws = .55; fs = 1.; fq = 8.; }
    case 5 { hs = .82; ws = 1.1; fs = .7; fq = 6.; }
    case 6 { hs = 1.45; ws = .7; fs = .8; fq = 8.; }
    case 7 { fq = 2.2; amp = .07; }
    default { fq = 3.; amp = .06; }
  }
  if (k < 7) {
    let isF = aux > .5 && aux < .7;
    l.y *= hs; l.z *= ws;
    if (isF) { let e = sat((abs(i.p.y) - .14) / .08); l.y *= 1. + (fs - 1.) * e; }
    // dascyllus: a rounder disc (shorter body), a bigger tail
    if (k == 0 && vr == 4) { if (aux > .25 && aux < .35) { l.x = -.33 + (l.x + .33) * 1.25; l.y *= 1.2; l.x += .05; } else { l.x = (l.x - .05) * .88 + .05; } }
    // clownfish: a rounded tail, not a forked one (the notch filled out, the lobe tips pulled in)
    if (k == 0 && vr != 4 && aux > .25 && aux < .35 && i.p.x < -.4) { if (abs(i.p.y) < .01) { l.x = -.57; } else { l.x += .03; l.y *= .85; } }
    // moorish idol: the dorsal fin's front edge streams back into a long white filament
    if (k == 4 && aux > .58 && aux < .62 && i.p.y > .2 && i.p.x > -.05) { l.y += .28; l.x -= .2; }
  }
  // swimming: a wave down the body, stronger toward the tail (eels: the whole body)
  let ex = select(.25 - l.x, .55 - l.x, k == 8);
  let wv = sin(t * fq * (.5 + .5 * min(bl, 2.)) + ph - l.x * select(4., 13., k == 8)) * amp * ex * ex * select(1., 1.6, k == 8) * min(bl, 2.);
  if (k == 8) { l.z += sin(l.x * 8.5 + ph * 6. + t * .4) * .035 * sat(.55 - l.x); } // a moray is never ruler-straight: a slow lazy S-bend, even at rest
  l.z += select(wv, wv * .1, asleep);
  // pectoral fins flutter
  if (aux > .75 && aux < .85) { l.y += sin(t * 7. + ph) * .02 * abs(l.z) * 10.; }
  let w = i.a.xyz + (T * l.x + Up * l.y + S * l.z) * sz;
  o.cp = g.vp * vec4f(w, 1.); o.wp = w; o.n = T * i.n.x + Up * i.n.y + S * i.n.z; o.op = l; o.sp = vec2f(f32(k), select(0., 1., asleep) + 2. * f32(vr)); o.aux = aux;
  o.lt = shadow1(w);
  return o;
}
fn spots(p: vec2f, sc: f32, r: f32) -> f32 { let q = p * sc; let c = floor(q); let f = fract(q) - .5 - (vec2f(hs(c.x * 7.1 + c.y * 3.3), hs(c.x * 1.7 + c.y * 9.1)) - .5) * .5; return ss(r, r * .6, length(f)); }
@fragment fn fsReef(i: VO, @builtin(front_facing) ff: bool) -> @location(0) vec4f {
  var n = normalize(i.n); let isF = i.aux < .9; if (isF && !ff) { n = -n; }
  let L = g.sun.xyz; let V = normalize(g.cam.xyz - i.wp);
  let z = zone(i.wp); let vv = vol(i.wp);
  let k = i32(i.sp.x + .5); let x = i.op.x; let y = i.op.y; let ay = abs(y);
  let hb = .19 * sat(1. - pow((x - .02) / .52, 2.));            // body half-height along the fish
  let edge = sat((ay - hb) / .08);                               // 0 at the body, 1 at a fin's outer edge
  let tail = i.aux > .25 && i.aux < .35;
  var alb = vec3f(.5); var spec = .5; var iri = 0.; var dsc = false;
  switch k {
    case 0 { // clownfish (refs: clownfish/LOOKS.md)
      let vr = i32(floor(i.sp.y * .5 + .01));
      if (vr == 0) { // ocellaris: orange, three white bands edged in black (the middle one bulging toward the head), black-rimmed fins
        alb = vec3f(1., .25, .0);
        let b1 = abs(x - .29 + .04 * (1. - pow(y / .19, 2.))); let b2 = abs(x - .03 - .06 * (1. - ss(0., .17, abs(y)))); let b3 = abs(x + .3); // head bar bowed back behind the eye; one middle bar with a smooth point toward the head
        let bd = min(min(b1 - .035, b2 - .045), b3 - .025);
        alb = mix(alb, vec3f(.01), ss(.016, .008, bd) * f32(!isF));
        alb = mix(alb, vec3f(.95, .95, .9), ss(.004, -.004, bd) * f32(!isF));
        if (isF) { alb = mix(alb, vec3f(.02), sat(ss(.35, .6, edge) + select(0., ss(-.42, -.46, x), tail))); } // bold black fin margins
      } else if (vr == 1) { // pink skunk: peach-pink, a white stripe along the whole back, a thin white bar behind the eye, pale fins
        alb = mix(vec3f(.92, .4, .38), vec3f(.88, .5, .56), ss(.1, -.15, y));
        let bk = ss(hb * .7, hb * .8, y) * f32(!isF); // a thin white line on the dorsal ridge, snout to tail base                       // the dorsal stripe, snout to tail
        let hbar = ss(.016, .01, abs(x - .3 + y * .12)) * f32(!isF);
        alb = mix(alb, vec3f(.97, .95, .92), max(bk, hbar));
        if (isF) { alb = mix(vec3f(.95, .55, .55), vec3f(.97, .85, .82), select(.4 * edge, .7, tail)); spec = .25; } // fins pink, paler to the edge; the tail whitish
      } else if (vr == 4) { // three-spot dascyllus juvenile (refs: garden-mood/da*.jpg): sooty black all over, one white spot high on each flank under the dorsal fin, one on the forehead
        let yy = y / 1.42; // the body is drawn 1.42x deeper (vsReef), hb is for the plain shape
        dsc = true; alb = vec3f(.1, .11, .14);                                       // sooty blue-black, so it still reads against a dark reef
        let fl = length(vec2f((x + .03) * 1.05, yy - hb * .5)); let fh = length(vec3f(x - .3, (yy - hb) * 1.6, i.op.z * 1.2));
        let spt = max(ss(.068, .056, fl), ss(.055, .044, fh)) * f32(!isF); alb = mix(alb, vec3f(.9, .9, .88), spt); spec = .5;
        if (isF) { alb = mix(vec3f(.05, .055, .07), vec3f(.09, .1, .13), edge * f32(i.aux < .75)); spec = .2; if (i.aux > .75) { alb = vec3f(.1, .11, .14); spec = .5; } } // fins black (the clear pectorals show the black body through)
      } else { // Clark's: black back, yellow-orange face, chest and belly, two broad white bands, white tail stalk; male tail yellow, female white
        let face = max(ss(.26, .36, x), ss(-.01, -.1, y) * ss(-.3, .1, x));
        alb = mix(vec3f(.025, .018, .012), vec3f(1., .42, .02), face);
        let b1 = abs(x - .27 + y * .15) - .045; let b2 = abs(x + .02 - y * .1) - .045;
        let wb = max(ss(.004, -.004, min(b1, b2)), ss(.004, -.004, abs(x + .37) - .045)) * f32(!isF); // and a crisp white ring round the tail stalk
        alb = mix(alb, vec3f(.95, .95, .92), wb);
        if (isF) {
          alb = vec3f(1., .45, .02);                                              // pectoral, pelvic and anal fins: yellow-orange
          if (y > hb * .6) { alb = vec3f(.03, .02, .015); } // the dorsal fin: black like the back
          if (tail) { alb = select(vec3f(1., .72, .1), vec3f(.95, .93, .85), vr == 3); }
        }
      }
    }
    case 1 { // blue-green chromis
      alb = mix(vec3f(.25, .95, .55), vec3f(.45, .85, 1.), ss(-.1, .1, -y));
      if (isF) { alb = vec3f(.4, .8, .8); }
      iri = .5; spec = .8;
    }
    case 2 { // cleaner wrasse: black stripe widening to the tail, pale front, electric blue rear
      let back = ss(.25, -.2, x);
      alb = mix(vec3f(.85, .82, .62), vec3f(.08, .30, .95), back);
      alb = mix(alb, vec3f(.92, .9, .85), ss(.0, -.08, y) * (1. - back));
      let sw = .022 + (.5 - x) * .045;
      alb = mix(alb, vec3f(.01), ss(sw, sw * .7, abs(y - .01)) * f32(!isF || tail));
      if (isF && !tail) { alb = mix(vec3f(.08, .30, .95), vec3f(.02), edge * .7); }
    }
    case 3 { // parrotfish (terminal phase): green-teal scales edged in salmon, pale beak, pastel tail
      let sc = spots(vec2f(x * 1.2, y) , 26., .42);
      alb = mix(vec3f(.85, .42, .36), vec3f(.10, .52, .42), sc);
      alb = mix(alb, vec3f(.15, .55, .7), ss(.1, .2, y) * .5);
      alb = mix(alb, vec3f(.75, .85, .8), ss(.43, .47, x));
      if (isF) { alb = mix(vec3f(.12, .5, .55), vec3f(.85, .45, .4), ss(.3, .9, edge)); }
      if (tail) { alb = mix(vec3f(.2, .6, .55), vec3f(.85, .5, .45), ss(-.42, -.48, x)); }
      spec = .7;
    }
    case 4 { // moorish idol: cream and yellow with two broad black bands, orange snout saddle
      alb = mix(vec3f(.95, .93, .82), vec3f(1., .82, .12), ss(-.02, -.12, x) * ss(.1, .2, ay + .1));
      let band = ss(.012, -.012, abs(x - .2) - .08) + ss(.012, -.012, abs(x + .14) - .065);
      alb = mix(alb, vec3f(.02), band);
      alb = mix(alb, vec3f(1., .45, .05), ss(.03, .0, length(vec2f(x - .4, y - .05)) - .035));
      if (tail) { alb = mix(vec3f(.02), vec3f(.95), ss(-.47, -.49, x)); }
      if (isF && !tail && i.op.y > .3) { alb = vec3f(.95, .95, .9); }
    }
    case 5 { // coral trout: red-orange with small bright blue spots
      alb = vec3f(.95, .14, .05) * (.8 + .3 * ss(.1, -.1, y));
      alb = mix(alb, vec3f(.3, .7, 1.), spots(vec2f(x, y), 38., .28));
      spec = .6;
    }
    case 6 { // blue tang: royal blue, a black "palette" mark, yellow tail
      alb = vec3f(.05, .22, .95);
      let up = y - (.06 + .05 * sin((x + .1) * 5.));
      let pal = ss(.03, .015, abs(up) ) * ss(.42, .3, x) * ss(-.3, -.2, x);
      let pal2 = ss(.025, .012, abs(y + .02 - (x - .1) * .35)) * ss(.3, .2, x) * ss(-.25, -.1, x);
      alb = mix(alb, vec3f(.01), max(pal, pal2) * f32(!isF));
      if (isF && !tail) { alb = mix(alb, vec3f(.01), ss(.4, .9, edge)); }
      if (tail) { alb = mix(vec3f(1., .82, .05), vec3f(.01), ss(.13, .17, ay) + ss(-.46, -.49, x)); }
      if (i.aux > .75 && i.aux < .85) { alb = vec3f(1., .82, .05); }
      spec = .7;
    }
    case 7 { // blacktip reef shark: grey-brown back, white belly, black fin tips
      alb = mix(vec3f(.85, .84, .80), vec3f(.40, .37, .32), ss(-.03, .02, y + i.n.y * .0));
      if (isF) {
        alb = vec3f(.40, .37, .32);
        alb = mix(alb, vec3f(.02), ss(.15, .18, y) + select(0., ss(-.47, -.52, x), tail) + select(0., ss(.18, .23, abs(i.op.z)), i.aux > .75));
      }
      spec = .35;
    }
    default { // giant moray: brown with dense dark leopard spots, a black gill patch
      alb = vec3f(.37, .31, .17) * (.72 + .5 * ss(-.03, .04, -y));   // olive-brown, the back darker, the belly lighter
      alb = mix(alb, vec3f(.05, .04, .02), spots(vec2f(x, y * 1.1 + i.op.z * .6), mix(42., 85., ss(.25, .45, x)), .4) * .85); // fine dense spots on the head, larger leopard spots behind   // round leopard spots, about 3-4 rows down each flank
      alb = mix(alb, vec3f(.02), ss(.006, .0, length(vec2f((x - .385) * .8, y + .008)) - .012));    // the black gill patch
      let mouth = ss(.004, .0, abs(y + .004 + .0 * x)) * ss(.43, .46, x);
      alb = mix(alb, vec3f(.01), mouth);
      spec = .4;
    }
  }
  // eyes: a dark pupil in a lighter ring
  if (!isF && k < 9) {
    let ex = select(select(.39, .41, k == 7), .45, k == 8); let ey = select(select(.055, .025, k == 7), .019, k == 8);
    let er = select(select(.032, .016, k == 7), .009, k == 8) * select(1., 1.25, k == 4 || k == 6 || k == 1) * select(1., .7, k == 0);
    let de = length(vec2f(x - ex, y - ey));
    alb = mix(alb, select(vec3f(.9, .75, .3), vec3f(.75), k > 6), ss(er * 1.45, er * 1.25, de) * f32(k != 7));
    alb = mix(alb, vec3f(.01), ss(er, er * .8, de));
  }
  let E = sunE(i.wp.y, z) * i.lt;
  let ndv = sat(dot(n, V));
  let ndl = dot(n, L);
  alb = pow(alb, vec3f(1.2)); // a touch more contrast: blacks stay black, colours stay rich in the blue light
  var c = alb * (E * (.22 + .78 * sat(ndl)) + amb(i.wp, n, vv.g, z) * .95);
  c += alb * torch(i.wp, n) * 1.3 + alb * torchI(i.wp, n) * nite() * vec3f(5.5, 2.2, .6);
  { let dc = distance(i.wp, g.cam.xyz); c += alb * nite() * vec3f(1., .85, .7) * .5 * (.4 + .6 * sat(dot(n, V))) / (1. + .2 * dc * dc); } // a soft fill light from the camera (like a photographer's strobe), so the fish read at night // seen through a yellow filter, like fluorescence photos
  if (isF) { c += alb * E * sat(-ndl) * .5; }                                   // light through the fins
  c += E * pow(sat(dot(n, normalize(V + L))), 30.) * spec * .9;
  c += (.5 + .5 * cos(TAU * (vec3f(0., .33, .67) + ndv * 1.3 + .45))) * iri * .25 * E * pow(1. - ndv, 2.);
  if (k == 0) { // clownfish: keep their colour at depth, but shaded (lit from above, belly in shadow) and wet: a sharp glint and a blue rim
    c += alb * (.015 + .12 * g.mis.w) * (.3 + .7 * sat(n.y * .5 + .5));
    c *= mix(.5, 1., sat(n.y * .5 + .5));
    let sc = spots(vec2f(x * 1.6, y), 70., .45); if (!isF) { c *= .92 + .08 * sc; }
    c += nite() * select(.9, .25, isF) * (.6 + .4 * sc) * .35 * pow(ndv, 48.) * vec3f(1., .95, .9);
    c += amb(i.wp, n, vv.g, z) * pow(1. - ndv, 3.) * .8;
    if (dsc) { c += amb(i.wp, n, vv.g, z) * pow(1. - ndv, 2.5) * .6 + nite() * pow(ndv, 6.) * .05 * vec3f(.6, .75, 1.); } // dascyllus: a blue-grey sheen and a stronger rim, so the black fish stands off the dark reef
    if (isF) { c += alb * E * sat(-ndl) * .6 * mix(1., .5, edge); }
    { let lm = dot(c, vec3f(.3, .59, .11)); let cc = max((c - lm) * 1.15 + lm, vec3f(0.)); c = mix(c, max(cc - .02, vec3f(0.)) * 1.12, nite()); } // night: more saturation and contrast (owner: livelier, not a new colour)
  }                                  // clownfish: keep their orange at depth (the showpiece)
  // asleep in a mucus cocoon (parrotfish): a milky film over the body
  if (i.sp.y - 2. * floor(i.sp.y * .5) > .5) { c = mix(c, amb(i.wp, n, vv.g, z) * vec3f(1.6, 1.8, 1.9) + E * .1, .25 + .45 * pow(1. - ndv, 2.)); }
  return fin(fog(c, i.wp, z));
}
// sea anemone: a = base position + size, b.x colour seed, b.y how far the tentacles are drawn in (night)
@vertex fn vsAnem(i: VI) -> VO {
  var o: VO;
  let t = g.cam.w; let sz = i.a.w; var l = i.p; var a = min(i.n.w, -.11); // non-tentacle parts keep their tag (-.5 column, -.4 disc)
  // b.y: how far it is closed (0..1) + 2 * a fade code while it crosses between its near and far mesh (main.js anemSort)
  let fcode = floor(i.b.y * .5); let cl = i.b.y - 2. * fcode;
  // b.x: kind (integer part, see meshAnem) + colour; each one also gets its own turn and stretch from where it sits
  let kind = floor(i.b.x); let crit = kind > 7.5;
  // a lodger moves about (its position changes), so its look can't hang on where it stands: heading from b.x, no stretch
  let hsh = select(fract(sin(dot(i.a.xz, vec2f(12.9898, 78.233))) * 43758.55), fract(i.b.x * 7.31 + .17), crit);
  var yaw = select(hsh * 6.2832, -fract(i.b.x) * 6.2832, crit);
  if (crit && kind < 8.5) { yaw += .42 * sin(t * 7. + hsh * 20.) * (1. - ss(.0, .2, cl)); } // the shrimp's side-to-side "dance" (stops while it walks)
  if (kind > 9.5) { // the sea star: it stays where it fits the rock (moving a stiff shape over rough rock would bury its arms); each arm curls and lifts its tip on its own, feeling about
    let arm = round((-i.n.w - .7) * 25.); let r = length(l.xz); let f = ss(.04, .16, r) * step(arm, 4.5); let ph = arm * 2.4 + hsh * 20.;
    let ang = f * (.32 * sin(t * .23 + ph * 1.7) + .12 * sin(t * .61 + ph)); let c2 = cos(ang); let s2 = sin(ang);
    l = vec3f(l.x * c2 - l.z * s2, l.y + f * f * .028 * max(0., sin(t * .4 + ph)), l.x * s2 + l.z * c2);
  }
  let cs = cos(yaw); let sn = sin(yaw);
  if (crit && kind < 9.5) { // poses: legs step while walking, the crab's claws thrust when shoving, the shrimp's claw-legs peck at the tentacles
    let tg = i.n.w; let walk = select(cl * 2., 0., cl >= .5); let shv = select(0., (cl - .5) * 2., cl >= .5);
    let side = sign(l.z + 1e-4); let lp = l.x * 160. + select(0., 3.1416, side < 0.);
    if (abs(tg + .55) < .03 || (abs(tg + .3) < .03 && l.x < .033)) { l.y += walk * .012 * max(0., sin(t * 16. + lp)) * ss(.0, .025, abs(l.z)); l.x += walk * .006 * cos(t * 16. + lp) * ss(.0, .025, abs(l.z)); }
    if (abs(tg + .5) < .03) { let f = ss(.02, .06, l.x); let th = sin(3.1416 * min(1., shv * 2.2)) * select(0., 1., shv > 0.);
      l.x += f * (.03 * th + .006 * sin(t * .9 + hsh * 9.) * (1. - th)); l.y += f * (.02 * th + .004 * max(0., sin(t * .9 + hsh * 9.))); l.z -= side * f * .012 * th; }
    if (abs(tg + .3) < .03 && l.x >= .033) { let pk = max(0., sin(t * 3.3 + side * 1.6 + hsh * 7.)); l.x += .012 * pk * ss(.04, .07, l.x); l.y -= .014 * pk * ss(.04, .07, l.x); }
  }
  l = vec3f(l.x * cs - l.z * sn, l.y, l.x * sn + l.z * cs) * select(vec3f(.88 + .24 * fract(hsh * 7.), .8 + .4 * fract(hsh * 13.), .88 + .24 * fract(hsh * 7.)), vec3f(1.), crit);
  // the violet-and-coral magnificent anemone: taller, more upright tentacles (reference: purple-column Heteractis magnifica)

  if (i.n.w > -.1) {
    // a tentacle: each sways on its own (own phase and pace), the base stays put, plus a gentle shared push of the current
    let v = round(i.n.w * 127.); let q = v - 16. * floor(v / 16.); let sd = floor(v / 16.) + i.b.x * 7. + hsh * 31.;
    a = q / 15.;   // position along the tentacle, 0 root .. 1 tip
    // sway and pivot by kind: carpet barely moves, long thin tentacles swing more; a tube anemone closes toward its tube top
    let amp = array<f32, 8>(1., .35, .5, 1.1, 1.8, .9, 0., .5)[u32(kind)]; let py = select(select(select(.06, .5, kind > 3.5), .13, kind > 4.5), .12, kind == 4.);
    let sw = a * a * amp; let ph = sd * 2.39996;
    let shrink = 1. - cl * .4 * a;
    l = vec3f(l.x * mix(1., .9, cl * a), (l.y - py) * shrink + py, l.z * mix(1., .9, cl * a));
    // the garden's current: all tentacles lean downstream together (more toward the tips) and breathe with slow surges,
    // like anemones in a reef current or an aquarium's pump flow; each tentacle then adds only a small sway of its own
    let lean = array<f32, 8>(.14, .07, .05, .1, .14, .1, 0., .06)[u32(kind)] * a * a * (.75 + .25 * sin(t * .45 + i.a.x * .15 + i.a.z * .1) + .08 * sin(t * 1.3 + sd));
    var ln = lean;
    l.x += ln * .86; l.z += ln * .51; l.y -= ln * .35;
    let cv = a * a * .035 * sin(sd * 1.7 + a * 3.); l.x += cv * -.51; l.z += cv * .86;   // each tentacle curls a little its own way
    let cur = .02 * sin(t * .55 + l.x * 1.5);
    l.x += sw * (.028 * sin(t * (1.1 + fract(sd * .37) * .9) + ph) + cur);
    l.z += sw * (.028 * cos(t * (1. + fract(sd * .61) * .8) + ph * 1.3) + .4 * cur);
  }
  if (kind > 7.5 && kind < 9.5) { // the lodgers: the shrimp sways a little on its legs and feels about with its antennae; the crab combs the water with its fans
    let tg = i.n.w;
    l.y += .0015 * sin(t * 1.1 + hsh * 20.) * ss(.0, .02, l.y);
    if (abs(tg + .35) < .03) { let s = ss(.05, .09, l.x); l.z += s * .006 * sin(t * 1.7 + hsh * 9. + l.x * 30.); l.y += s * .004 * sin(t * 1.3 + l.z * 40.); }
    if (abs(tg + .6) < .03) { let f = sat((l.x - .036) / .02); let ph = fract(t * .45 + hsh); l.x -= f * f * .012 * ss(.0, .15, ph) * ss(.5, .25, ph); l.y -= f * .008 * ss(.0, .15, ph) * ss(.5, .25, ph); }
  }
  // tilt onto the rock it grows on (b.zw: the normal's x and z; upright when 0)
  let N = vec3f(i.b.z, sqrt(max(0., 1. - i.b.z * i.b.z - i.b.w * i.b.w)), i.b.w);
  let Tx = normalize(select(vec3f(1., 0., 0.), cross(vec3f(0., 0., 1.), N), length(i.b.zw) > .05) * select(1., -1., length(i.b.zw) > .05));
  let Tz = cross(Tx, N);
  let w = i.a.xyz + (Tx * l.x + N * l.y + Tz * l.z) * sz;
  let nr = vec3f(i.n.x * cs - i.n.z * sn, i.n.y, i.n.x * sn + i.n.z * cs);
  o.cp = g.vp * vec4f(w, 1.); o.wp = w; o.n = Tx * nr.x + N * nr.y + Tz * nr.z; o.op = i.p; o.sp = vec2f(i.b.x, hsh + 2. * fcode); o.aux = a; o.lt = shadow1(w);
  return o;
}
@fragment fn fsAnem(i: VO, @builtin(front_facing) ff: bool) -> @location(0) vec4f {
  var n = normalize(i.n); if (!ff) { n = -n; }
  let L = g.sun.xyz; let V = normalize(g.cam.xyz - i.wp);
  let z = zone(i.wp); let vv = vol(i.wp);
  // a frame along each tentacle (from screen derivatives of the position and of aux, which runs root->tip), so the surface
  // can carry stripes along the tube and a long thin highlight streak like wet tissue (computed before any branch)
  let p1 = dpdx(i.wp); let p2 = dpdy(i.wp); let f1 = dpdx(i.aux); let f2 = dpdy(i.aux);
  let r1 = cross(p2, n); let r2 = cross(n, p1); let dt = dot(p1, r1);
  var Tg = (f1 * r1 + f2 * r2) * sign(dt); Tg -= n * dot(Tg, n);
  let okT = length(Tg) > 1e-7 && i.aux >= 0.; Tg = select(vec3f(0., 1., 0.), normalize(Tg), okT);
  let Rf = normalize(cross(Tg, vec3f(.001, 1., .002)));
  let phi = atan2(dot(n, cross(Tg, Rf)), dot(n, Rf));          // angle around the tube
  let sdv = normalize(cross(Tg, n) + vec3f(1e-5));
  // colour like the reference photos (anemones under blue reef light): each tentacle runs from a deep base through a
  // strongly saturated middle to a pale, glowing tip; the tips carry a little light of their own (fluorescence), so the
  // anemone stays vivid and high-contrast in the blue water. Six colour forms per kind; colours are for looks, the card
  // shows the real animal.
  let k = u32(fract(i.sp.x) * 6.) % 6u; let kind = floor(i.sp.x);
  //                              blue                  peach-orange           violet-pink           golden                green                 rose-red
  var CB = array<vec3f, 6>(vec3f(.06, .07, .5), vec3f(.40, .12, .08), vec3f(.40, .15, .55), vec3f(.25, .12, .01), vec3f(.01, .14, .07), vec3f(.30, .02, .07));
  var CM = array<vec3f, 6>(vec3f(.03, .22, 1.), vec3f(1., .5, .25), vec3f(1., .33, .33), vec3f(1., .48, .05), vec3f(.14, .74, .34), vec3f(1., .15, .3)); // (green a little calmer: review 2026-11-28)
  var CT = array<vec3f, 6>(vec3f(.43, .62, 1.), vec3f(1., .72, .55), vec3f(.7, .55, 1.), vec3f(1., .97, .55), vec3f(.75, 1., .65), vec3f(1., .7, .9));
  var B = CB[k]; var M = CM[k]; var T = CT[k];
    if (kind == 2.) { B = vec3f(.42, .1, .04); M = vec3f(1., .46, .2); T = vec3f(1., .76, .52); }  // bubble-tip: one colour, peach
    if (kind == 3.) { B = vec3f(.18, .2, .06); M = vec3f(.66, .9, .14); T = vec3f(.92, 1., .6); }  // long-tentacle: olive root, yellow-green, pale lime tips
  let act = kind > 4.5 && kind < 6.5; let aur = kind > 6.5; // beadlet anemone (5 open, 6 shut): coral-red roots, pink shafts, pale pink-white tips
  if (act) { B = vec3f(.75, .1, .16); M = vec3f(1., .38, .55); T = vec3f(1., .82, .88); }
  var tip = ss(.72, .98, i.aux);
  if (kind == 1.) { tip = ss(.9, 1., i.aux) * .7; }
  if (kind == 2.) { tip = ss(.65, .95, i.aux) * .8; } // the bulb is paler
  if (kind == 0.) { tip = ss(.45, 1., i.aux); }
  if (act) { tip = ss(.55, 1., i.aux); }
  if (aur) { B = vec3f(.3, .08, .22); M = vec3f(.42, .18, .22); T = vec3f(.8, .72, .42); tip = 0.; } // magnificent: salmon-pink shafts fade slowly into lavender tips // bubble-tip: only the bulb end is pale // carpet: only the very tip is a pale dot // the violet form fades into coral over half its length
  var alb = mix(B, M, ss(0., .55, i.aux));
  if (kind == 4.) { B = vec3f(.005, .08, .09); M = vec3f(.02, .82, .62); T = vec3f(.4, 1., .85); alb = mix(B, M, ss(.04, .45, i.aux)); tip = ss(.6, 1., i.aux) * .55; } // tube: deep teal root, cyan-green body, pale tip
  if (kind == 1.) { alb = mix(B, M, .25 + .75 * ss(0., .6, i.aux)); // carpet: violet roots, blue body; patches drift from cyan to violet
    let pj = sin(i.op.x * 9. + 1.3) * sin(i.op.z * 7. + .4) + .5 * sin(i.op.x * 23. - i.op.z * 17.);
    alb = mix(alb, select(vec3f(.25, .12, 1.), vec3f(.02, .55, 1.), pj > 0.), min(abs(pj), 1.) * .45); }
  if (kind == 1.) { // the folds: troughs between them darker and redder-violet, crests brighter; the centre a pale mouth
    let ang = atan2(i.op.z, i.op.x); let rf = length(i.op.xz) / .62;
    let vf = (1. - pow(abs(cos((ang * 9. + .7 + .35 * sin(ang * 3.)) * .5)), .5)) * ss(.35, .9, rf);
    alb = mix(alb * (1. - .5 * vf), vec3f(.28, .08, .45) * .6, .35 * vf);
    if (i.aux < 0. && rf < .12) { alb = vec3f(.55, .6, .35) * .5; } }              // carpet: one strong colour all over
  alb = mix(alb, T, tip * .7);
  if (i.aux < 0.) { alb = select(select(B * 1.2, B * .6 + M * .3, kind == 1.), vec3f(.12, .09, .07), kind == 4.); } // disc / column
  if (kind == 4. && i.aux < 0.) { let rd = length(i.op.xz); alb = select(vec3f(.16, .13, .1) * (.8 + .2 * sin(i.op.y * 140.)), mix(vec3f(.02, .03, .03), vec3f(.05, .3, .25), ss(.02, .06, rd)), i.aux > -.45); } // felt tube; the disc dark at the mouth
  let col0 = (kind == 0. || act) && i.aux < -.45; // the magnificent's satiny column: a deep, saturated red-violet of its own
  if (col0 && kind == 0.) { alb = vec3f(.5, .015, .05) * mix(.55, 1., ss(-.04, .3, i.op.y)); } // deep wine red, darker toward the rock
  if (kind == 0. && i.aux < 0. && !col0) { alb = vec3f(.9, .55, .2) * .6; } // its oral disc and mouth: orange-yellow
  if (aur) { // beaded anemone: grey-brown stalks ringed by white beads; a purple disc with pale radial lines between them
    if (i.aux >= 0.) { let bp = fract(i.aux * 16.); let bd = max(ss(.5, .36, abs(bp - .5)), ss(.92, .97, i.aux)); // (the tip itself: no dark groove dot) // ~22 beads, each a bulge with a thin dark groove between
      alb = mix(vec3f(.16, .05, .12), mix(mix(B, M, ss(0., .6, i.aux)), T, .35 + .65 * ss(.1, .9, i.aux)) * (.75 + .25 * sin(bp * 3.1416)), bd); tip = 0.;
      if (okT) { n = normalize(n + Tg * cos(bp * 3.1416) * .18); } } // 9 beads per tentacle, soft-edged
    else { let an = atan2(i.op.z, i.op.x); alb = mix(vec3f(.3, .12, .38), vec3f(.55, .42, .62), ss(.6, .95, sin(an * 40.)) * .4); }
  }
  if (act && i.aux < 0.) { // beadlet: glossy wine-red column, a thin blue line round the foot, a ring of cobalt beads (acrorhagi) at the top edge
    let ar = length(i.op.xz); let an = atan2(i.op.z, i.op.x);
    alb = vec3f(.5, .02, .06) * mix(.6, 1., ss(-.02, .08, i.op.y));
    if (i.aux > -.45) { alb = vec3f(.62, .08, .14) * (.8 + .2 * sin(an * 24.)); } // oral disc: lighter red, fine radial lines
    alb = mix(alb, vec3f(.1, .22, .75), ss(.012, .004, abs(i.op.y + .012)) * ss(.1, .13, ar));
    let by = select(.118, .08, kind > 5.5); let bc = fract(an / 6.2832 * select(30., 36., kind > 5.5)) - .5;
    let bd = length(vec2f(bc * select(.024, .022, kind > 5.5), (i.op.y - by)));
    alb = mix(alb, vec3f(.12, .35, .95), ss(.006, .004, bd) * step(i.aux, -.45));
  }
  let fq = length(fwidth(i.op)) * 90.; // how big one pile cell is on screen (computed outside any branch)
  if (kind == 1. && i.aux < 0. && length(i.op.xz) > .08) { // carpet: the disc under the tentacles is painted as a dense pile of short tentacle ends (no bare surface)
    let ny = abs(n.y); let q = select(vec2f(atan2(i.op.z, i.op.x) * 9., i.op.y * 90.), i.op.xz * 90., ny > .5);
    let cl = floor(q); let h = fract(sin(dot(cl, vec2f(12.9898, 78.233))) * 43758.5); let d = length(fract(q) - .5 - (h - .5) * .3);
    let dt0 = ss(.36, .12, d) * step(.3, h) * (.5 + .5 * h) * ss(.04, .25, fq); // irregular; fades out up close, where the real tentacles take over
    alb = mix(vec3f(.04, .2, .9) * .45 * (.7 + .6 * h), vec3f(.43, .62, 1.) * .8, dt0 * .6) * (1. - .35 * ss(.4, .5, d) * ss(.04, .25, fq));
    tip = dt0 * .6; }
  // tissue pattern: darker stripes along the bubble-tip's tentacles, soft mottling on the magnificent's
  let stp = .5 + .5 * sin(phi * select(6., 8., kind == 2.));
  if (kind == 2. && okT) { alb *= 1. - .35 * ss(.35, .9, stp) * (1. - tip); }
  let hs = fract(i.sp.y);
  if (kind == 0. && i.aux >= 0.) { alb *= .88 + .24 * fract(sin(floor(i.aux * 14.) * 91.7 + hs * 13.) * 4375.); }
  alb *= 1. + .25 * (vec3f(fract(hs * 3.1), fract(hs * 5.3), fract(hs * 7.7)) - .5); // each one a little different
  let E = sunE(i.wp.y, z) * i.lt;
  var c = alb * (E * (.35 + .65 * sat(dot(n, L))) + amb(i.wp, n, vv.g, z) * .8);
  c += alb * torch(i.wp, n) * .6 * (1. - nite()); // at night the blue light itself mostly turns into the glow below
  // night (blue reef light, like the reference photos): each tentacle shows its own colour where the light hits it, turns
  // blue-violet on its shadow side and rim, and the roots and gaps between tentacles fall dark. High contrast, real volume.
  {
    let a0 = max(i.aux, 0.);
    let ld = normalize(i.wp - g.lmp.xyz); let tI = torchI(i.wp, n);
    // a real surface, not a glow stick: fine ridges along the tube (and faint rings on the magnificent) bend the light
    let NS = select(select(6., 8., kind == 2.), 0., kind == 1.); let aS = select(select(.3, .1, kind == 2.), 0., kind == 1.);
    let NR = select(0., 9., kind == 0.);
    let nb = normalize(n + (sdv * cos(phi * NS) * aS + Tg * cos(i.aux * NR * 6.2832) * .08) * f32(okT));
    let Ld = normalize(vec3f(.25, 1., .15) + V * .35 - ld * .2);   // reef lights shine from above (a little toward us): tops lit, undersides in shadow
    let ndl = dot(nb, Ld); let key = sat(ndl); let wrap = sat((ndl + .6) / 1.6);
    let nv = sat(dot(nb, V));
    var occ = mix(select(.22, .08, kind == 1.), 1., ss(0., .6, a0));
    if (col0) { occ = .9; }                           // deep inside the crown it is darker
    if (kind == 3. && i.aux >= 0.) { occ *= mix(.7, 1., ss(.04, .09, length(i.op.xz))); } // long-tentacle: inner rows a little darker
    if (kind == 4. && i.aux >= 0.) { occ *= mix(.15, 1., ss(.05, .28, length(i.op.xz))); } // tube: the crown's heart in its own shade
    if (kind != 1. && !col0) { occ *= mix(.35, 1., ss(0., .8, i.op.y / select(select(select(select(.45, .38, kind == 3.), .5, kind == 2.), .3, act), .07, aur))); } // lower tentacles sit in the shade of the upper ones
    let VI = vec3f(.20, .26, 1.);                                       // the blue of the reef light
    let vk = array<f32, 6>(1., .25, 1.4, 1., 1., 1.)[k];
    let kb = select(array<f32, 6>(1., .5, .6, 1., 1., 1.)[k], .42, kind == 2.);             // warm colours sit much closer to white on screen: less light
    let body = alb * kb * (.03 + 1.5 * key * key) * (.55 + .45 * nv);   // own colour where the light hits; edges turn away and darken
    let term = alb * vec3f(1., .55, .65) * pow(1. - abs(ndl), 3.) * .08; // a little light through the tissue at the terminator
    // wet sheen: a long thin highlight streak along each tube (hair-style), not a plastic dot
    let H = normalize(Ld + V); let th = dot(Tg, H);
    let ks = select(pow(sat(dot(nb, H)), 40.), pow(sqrt(max(0., 1. - th * th)), 90.), okT);
    let sp = ks * sat(ndl * 2.) * select(select(select(.55, .15, kind == 3.), .25, kind == 1.), 1.2, col0) * vec3f(.85, .9, 1.) * (.5 + .5 * a0);
    // light through the thin edges and tips, on the side away from the key light
    let TR = select(select(vec3f(.25, .30, 1.), vec3f(1., .55, .25), kind == 2.), vec3f(.15, .55, 1.), kind == 1.);
    let thin = (1. - nv) * (.4 + .6 * a0);
    let trans = TR * thin * thin * (1. - key) * (.25 + .75 * sat(dot(-V, Ld) * .5 + .5)) * .35 * step(0., i.aux);
    let blue = VI * select(vk, .6, kind == 2.) * wrap * (1. - key) * select(select(select(.45, .2, k == 1u), .06, col0), .15, aur); // blue only where the key light is absent
    // sheen (like a stocking or velvet): the edges of each tentacle, seen at a grazing angle, turn pale; the middle keeps its colour
    let shK = array<f32, 8>(.0, 0., .06, .4, .35, .3, 0., 0.)[u32(kind)] * step(0., i.aux);
    let sheen = mix(alb, vec3f(1., .95, .9), .6) * kb * pow(1. - nv, 1.6) * (.25 + .75 * wrap) * shK * 2.2;
    // the carpet's beads catch the reef light: a bright little highlight on each one makes them read as vivid, not grey
    let bead = select(0., 1., kind == 1.) * tip * pow(sat(dot(nb, normalize(Ld + V))), 12.) * .9 * vec3f(.45, .85, 1.) * (1. - ss(.2, .7, fq)); // fades with distance: no sparkle
    var lit = (body * mix(1., 1. / (.55 + .45 * nv), shK * 1.6) + term * kb + blue + sp + sheen) * occ + trans + T * tip * kb * .6 * key * key + bead;
    if (kind == 2.) { let lm = dot(lit, vec3f(.3, .59, .11)); lit = max((lit - lm) * 1.35 + lm, vec3f(0.)); } // bubble-tip: livelier peach (contrast, not a new hue)
    if (kind == 3.) { lit += mix(M, T, tip) * .24 * (.08 + .92 * key) * step(0., i.aux) * occ; } // its green fluorescence under the blue light
    if (kind == 4.) { lit += mix(M, T, tip) * .35 * (.08 + .92 * key) * step(0., i.aux) * occ; } // fluorescence: the blue light comes back cyan-green (lit, not self-lit)
    if (kind == 0. && i.aux >= 0.) { // magnificent: salmon where the light lands, clean blue-violet on the shadow side, side by side (never mixed)
      let PK = alb; let PS = vec3f(.40, .31, .85);   // the lavender-blue of the photo's shadow side
      lit = mix(PS * (.06 + .3 * wrap), PK * kb * (.08 + 1.4 * key), ss(-.45, .15, ndl) * (1. - .5 * pow(1. - nv, 2.))) * occ + sp * occ + trans + T * tip * kb * .6 * key * key;
    }
    c += lit * (.35 + tI) * nite();
  }
  c += E * pow(sat(dot(n, normalize(V + L))), 24.) * .25 * (1. - nite());
  // their own light: a little in the saturated body, much more at the tips; stronger at night
  let gl = (.5 + .5 * g.mis.w) * (1. - .85 * nite());
  if (i.aux >= 0.) { c += M * ss(.2, .7, i.aux) * .14 * gl + T * tip * (.55 + .35 * (1. - g.mis.w)) * gl; }
  // (carpet beads: no glow of their own; the bead highlight does the work) // carpet beads: a faint fluorescence
  { c = max(c, vec3f(0.)); let m0 = max(max(c.r, max(c.g, c.b)), 1e-4); c = mix(c, m0 * pow(c / m0, vec3f(1.5)), nite()); }
  if (aur) { c = mix(c, max(c - .01, vec3f(0.)) * 1.12, nite()); } // beaded anemone: crisper contrast between dark stalks and pale beads // night: richer colour (the screen's gamma washes thin colours to pastel)
  { let mx = max(c.r, max(c.g, c.b)); c *= mix(1. / (1. + 2. * max(mx - .3, 0.)), 1. / (1. + .8 * max(mx - .5, 0.)), nite()); } // a soft roll-off that keeps light and dark apart // never burn out to white (night exposure is ~2.6x)
  { // crossing between the near and far mesh: both are drawn for a metre or two, each keeping a share of the pixels
    // (a fine screen dither), so the detail fades in instead of popping. code 1..101: near mesh, 129..229: far mesh
    let fc = floor(i.sp.y * .5);
    if (fc > .5) {
      let far = fc > 127.5; let f = (fc - select(1., 129., far)) * .01; // the near mesh's share
      let dh = fract(52.9829189 * fract(dot(floor(i.cp.xy), vec2f(.06711056, .00583715))));
      if (select(dh > f, dh <= f, far)) { discard; }
    }
  }
  return fin(fog(c, i.wp, z));
}

// the anemones' lodgers (kinds 8 shrimp, 9 porcelain crab): animals, not anemones, so their own colours and a plain lit
// surface. aux tags the parts: -.2 shrimp body, -.22 tail fan, -.3 legs, -.35 antennae, -.4 eyes, -.45 crab shell,
// -.5 claws, -.55 crab legs, -.6 fans
fn critHash(c: vec2f) -> f32 { return fract(sin(dot(c, vec2f(127.1, 311.7))) * 43758.55); }
@fragment fn fsCrit(i: VO, @builtin(front_facing) ff: bool) -> @location(0) vec4f {
  var n = normalize(i.n); if (!ff) { n = -n; }
  let L = g.sun.xyz; let V = normalize(g.cam.xyz - i.wp);
  let z = zone(i.wp); let vv = vol(i.wp);
  let kind = floor(i.sp.x); let p = i.op; let tg = i.aux;
  var alb = vec3f(.85); var glass = 0.;
  if (kind < 8.5) {
    // shrimp (refs sh02/sh04/sh05): a clear glassy body, opaque white saddles with a thin orange rim, white tail spots ringed orange
    alb = vec3f(.035, .05, .09); glass = 1.;   // glass: the dark blue of what lies behind shows through
    var w = 0.; var o = 0.;
    let PC = array<vec4f, 11>(vec4f(.022, .041, 0., .011), vec4f(.024, .03, .008, .008), vec4f(.024, .03, -.008, .008), vec4f(-.005, .047, 0., .0075),
      vec4f(-.02, .048, 0., .0065), vec4f(-.035, .04, 0., .0055), vec4f(-.012, .034, .007, .0065), vec4f(-.012, .034, -.007, .0065),
      vec4f(-.03, .032, .006, .0055), vec4f(-.03, .032, -.006, .0055), vec4f(-.072, .017, 0., .006));
    for (var k = 0; k < 11; k++) { let d = length(p - PC[k].xyz) / PC[k].w; w = max(w, ss(1., .85, d)); o = max(o, ss(1.1, 1.02, d) * ss(.85, .98, d)); }
    var tov = 0.;
    if (abs(tg + .22) < .015) { let d = length(vec2f((p.x + .07) * .8, abs(p.z) - .006)) / .0034; tov = ss(1., .75, d); w = max(w, ss(1.35, 1.15, d) * ss(.85, 1., d) + ss(.074, .078, -p.x)); } // tail fan: orange-brown ovals edged white, white tips
    alb = mix(alb, vec3f(1., .98, .95), w); alb = mix(alb, vec3f(.95, .55, .25), o * (1. - w)); alb = mix(alb, vec3f(.75, .3, .08), tov); glass *= 1. - max(max(w, o), tov);
    if (abs(tg + .3) < .03) { let b = fract(length(p.xz) * 75. + p.y * 45.); alb = mix(vec3f(.28, .3, .38), vec3f(.42, .12, .85), ss(.75, .83, b) * ss(.99, .9, b)); glass = .45; } // (darker clear legs so the white saddles carry the read; saturated violet joints) // clear legs, small violet bands at the joints
    if (abs(tg + .35) < .02) { alb = vec3f(.5, .5, .58); glass = .4; }
    if (abs(tg + .4) < .02) { alb = vec3f(.07, .045, .02); }
  } else if (kind < 9.5) {
    // porcelain crab (refs cr01/cr02): porcelain white, densely freckled with small red-brown dots; legs and fans paler
    alb = vec3f(.78, .68, .52); glass = .2;                      // (glass here: a little porcelain gloss) cream, kept below white so the torch can't burn it out
    var dt = 0.;
    for (var g2 = 0; g2 < 2; g2++) { // dense fine pepper dots: two offset jittered grids, so no rows show
      let q = p * (480. + 170. * f32(g2)) + f32(g2) * .37; let cl = floor(q.xz + q.y * .7); let f = fract(q.xz + q.y * .7) - .5; let h1 = critHash(cl + f32(g2) * 31.); let h2 = critHash(cl + 17.);
      dt = max(dt, ss(.16 + .12 * h2, .08 + .12 * h2, length(f - (vec2f(h1, h2) - .5) * .6)) * step(.25, h1)); }
    let nb = sin(p.x * 160. + sin(p.z * 210.) * 1.7) * sin(p.z * 150. + sin(p.x * 190.) * 1.5); let big = ss(.55, .75, nb) * ss(.012, .028, length(p.xz)); // a few irregular ochre blotches toward the rim
    let red = vec3f(.4, .09, .03);   // dark red-brown: under the blue light a lighter red turns grey
    if (tg > -.53) { alb = mix(alb, vec3f(.78, .55, .18), big * step(abs(tg + .45), .02)); alb = mix(alb, red, dt); }
    if (abs(tg + .5) < .02) { glass = .45; }
    if (abs(tg + .55) < .02) { alb = mix(vec3f(.72, .66, .63), red, dt * .8); glass = .1; }
    if (abs(tg + .6) < .02) { alb = vec3f(.82, .76, .7); glass = .5; }
    if (abs(tg + .4) < .02) { alb = vec3f(.1, .05, .03); }
  } else {
    // red sea star (Fromia milleporella): matte orange-red skin of small plates, a little paler toward the arm edges and
    // tips, sprinkled with small black pores (denser along the arms' middle); dark low on the sides where it presses on the rock
    let q = p * 30.; let bl = sin(q.x + sin(q.z * 1.3) * 1.6) * sin(q.z * 1.1 + sin(q.x * .9) * 1.4);
    alb = mix(vec3f(.55, .04, .012), vec3f(.78, .1, .02), ss(-.6, .8, bl));
    let gk = ss(9., 2.5, length(g.cam.xyz - i.wp)); // (the fine detail fades with distance: no sparkle)
    for (var g3 = 0; g3 < 2; g3++) { // the skin: coarse round plates with finer grain between them (photos: a rough, beaded skin, never smooth)
      let pp = p.xz * (150. + 190. * f32(g3)) + f32(g3) * 5.3; let c3 = floor(pp); let f3 = fract(pp) - .5; let h3 = vec2f(critHash(c3), critHash(c3 + 19.)) - .5; let d3 = f3 - h3 * .4;
      let k3 = ss(.5, .12, length(d3)); n = normalize(n + vec3f(-d3.x, 0., -d3.y) * k3 * (1.5 - .6 * f32(g3)) * gk); alb *= mix(1., .66 + .46 * k3, gk * (1. - .4 * f32(g3))); }
    { // the black pores: many, in loose clusters, of mixed sizes, each a small pit
      let pp = p.xz * 190.; let c3 = floor(pp); let f3 = fract(pp) - .5; let h3 = vec2f(critHash(c3 + 3.), critHash(c3 + 41.)); let cl3 = sin(p.x * 95. + sin(p.z * 70.) * 2.) * sin(p.z * 88. + sin(p.x * 60.) * 2.);
      let dot3 = ss(.14 + .16 * h3.x, .06 + .1 * h3.x, length(f3 - (h3 - .5) * .5)) * step(.6 - .3 * ss(-.3, .5, cl3), critHash(c3 + 77.)); alb = mix(alb, vec3f(.03, .01, .008), dot3 * mix(.7, 1., gk)); }
    alb *= .3 + .7 * ss(.0, .03, p.y);
    glass = .04;
  }
  var E = sunE(i.wp.y, z) * i.lt; let nv = sat(dot(n, V)); let fr = pow(1. - nv, 3.);
  if (kind > 9.5) { E = mix(E, vec3f(dot(E, vec3f(.3, .59, .11))) * vec3f(1.3, .95, .8), .85); } // the sea star keeps its red at depth (as the clownfish keep their orange)

  var c = alb * (E * (.35 + .65 * sat(dot(n, L))) + amb(i.wp, n, vv.g, z) * .8);
  c += (E * .3 + amb(i.wp, n, vv.g, z) * .6) * fr * glass * vec3f(.8, .9, 1.);         // a glass body shows mostly its edges
  c += E * pow(sat(dot(n, normalize(V + L))), 50.) * (.25 + .6 * glass) * (1. - nite());
  c += alb * torch(i.wp, n) * .6 * (1. - nite());
  { // night: lit like the anemones around it (blue reef light from above, the torch), so it belongs to the same scene
    let ld = normalize(i.wp - g.lmp.xyz); let tI = torchI(i.wp, n);
    let Ld = normalize(vec3f(.25, 1., .15) + V * .35 - ld * .2); let ndl = dot(n, Ld); let key = sat(ndl);
    let body = alb * .7 * (.04 + 1.5 * key * key) * (.55 + .45 * nv);
    let sp = min((pow(sat(dot(n, normalize(Ld + V))), 90.) * 1. + pow(sat(dot(n, normalize(Ld + V))), 12.) * .08) * (.3 + .9 * glass), .5) * vec3f(.9, .95, 1.); // a tight wet highlight and a soft sheen
    let rim = fr * vec3f(.7, .8, 1.) * (glass * .5 + .12);  // glass edges (and a faint cool edge on the crab's shell)
    let blue = vec3f(.2, .26, 1.) * sat((ndl + .6) / 1.6) * (1. - key) * .12 * (1. - .7 * glass);
    let warm = select(vec3f(1.), vec3f(1.25, 1., .78), kind > 8.5);   // the crab keeps its warm cream and red dots under the blue light
    let star = f32(kind > 9.5); // the sea star: no wet white highlight (its skin is matte), and dark outside the torch like the rock it sits on
    c += (body * warm * (1. + .15 * star) + (sp + rim) * (1. - star) + blue * (1. - star)) * (.35 - .29 * star + tI) * nite();
  }
  { c = max(c, vec3f(0.)); let mx = max(c.r, max(c.g, c.b)); c *= mix(1. / (1. + 2. * max(mx - .3, 0.)), 1. / (1. + .8 * max(mx - .5, 0.)), nite()); }
  { let fc = floor(i.sp.y * .5); // the near/far cross-fade (as in fsAnem)
    if (fc > .5) { let far = fc > 127.5; let f = (fc - select(1., 129., far)) * .01; let dh = fract(52.9829189 * fract(dot(floor(i.cp.xy), vec2f(.06711056, .00583715)))); if (select(dh > f, dh <= f, far)) { discard; } } }
  return fin(fog(c, i.wp, z));
}
`;

// ---------------------------------------------------------------- water surface seen from below
const W_SURF = S_B + /*wgsl*/`
struct VO { @builtin(position) cp: vec4f, @location(0) wp: vec3f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {
  var o: VO;
  let p = vec2f(f32(i & 1u), f32(i >> 1u)) * 2. - 1.;
  o.wp = vec3f(g.cam.x + p.x * 900., 0., g.cam.z + p.y * 900.);
  o.cp = g.vp * vec4f(o.wp, 1.);
  return o;
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let v = i.wp - g.cam.xyz; let d = length(v); let V = v / d;
  let fl = ss(260., 60., d);
  let s = (textureSample(tW, sR, i.wp.xz / 13.).ba + textureSample(tW, sR, i.wp.zx / 4.7 + .2).ba * .7 + textureSample(tW, sR, i.wp.xz / 37. + .6).ba * .8) * fl;
  let n = normalize(vec3f(-s.x * .8, -1., -s.y * .8));
  let ci = sat(dot(V, -n));
  let k = 1. - 1.769 * (1. - ci * ci);
  let win = ss(0., .22, k);
  let rr = refract(V, n, 1.33);
  let sd = max(dot(rr, g.sun.xyz), 0.);
  let fr = pow(1. - sqrt(max(k, 0.)), 5.);
  let sky = (vec3f(.30, .78, 1.) * 1.3 * clamp(1. + 3.8 * (s.x * .6 - s.y * .8), .25, 3.) + vec3f(1., .95, .85) * (pow(sd, 60.) * 1.3 + pow(sd, 500.) * 12.)) * (1. - fr);
  let z = zone(i.wp);
  let R = reflect(V, n);
  let refl = fogIn(i.wp, R, 300., z, g.sun.xyz) * 1.15;
  let c = mix(refl, sky * dayL(), win);
  return fin(fog(c, i.wp, z));
}
// behind everything: where no terrain is drawn (it stops at ~240 m) the water looks as it does at that distance
@vertex fn vsB(@builtin(vertex_index) i: u32) -> VO {
  var o: VO;
  let p = vec2f(f32(i & 1u), f32(i >> 1u)) * 2. - 1.;
  o.wp = g.cam.xyz + g.fwd.xyz + g.right.xyz * (p.x * g.right.w) + g.up.xyz * (p.y * g.up.w);
  o.cp = vec4f(p, 1e-7, 1.);
  return o;
}
@fragment fn fsB(i: VO) -> @location(0) vec4f {
  let p = g.cam.xyz + normalize(i.wp - g.cam.xyz) * 240.;
  return fin(fog(vec3f(0.), p, zone(p)));
}
`;

// ---------------------------------------------------------------- sprites: bubbles (alpha) and drifting particles (additive)
const W_SPR = S_B + /*wgsl*/`
struct VO { @builtin(position) cp: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) pr: vec4f, @location(2) wp: vec3f };
fn quad(i: u32) -> vec2f { return vec2f(f32(i & 1u), f32(i >> 1u)) * 2. - 1.; }
@vertex fn vsBub(@builtin(vertex_index) vi: u32, @location(0) a: vec4f, @location(1) b: vec4f) -> VO {
  var o: VO; let q = quad(vi); let t = g.cam.w;
  let life = fract(t * b.y / b.z + b.x);
  let h = life * b.z;
  var p = a.xyz + vec3f(0., h, 0.);
  let wob = b.w * (.3 + h * .035);
  p.x += sin(t * 1.7 + b.x * 50. + h * .6) * wob + sin(h * .13 + b.x * 9.) * b.w * 2.;
  p.z += cos(t * 1.3 + b.x * 33. + h * .5) * wob + cos(h * .11 + b.x * 7.) * b.w * 2.;
  let sz = a.w * (.55 + .7 * life) * ss(0., .03, life) * ss(0., -1.2, p.y);
  // far (sub-pixel) or behind the camera: skip before the shadow lookup
  if (distance(p, g.cam.xyz) > 60. || dot(p - g.cam.xyz, g.fwd.xyz) < -1.) { o.cp = vec4f(0., 0., 2., 1.); return o; }
  let w = p + (g.right.xyz * q.x + g.up.xyz * q.y) * sz;
  o.cp = g.vp * vec4f(w, 1.); o.uv = q; o.wp = p;
  o.pr = vec4f(b.x, sz, shadow1(p), 0.);
  return o;
}
@fragment fn fsBub(i: VO) -> @location(0) vec4f {
  let t = g.cam.w;
  let an = atan2(i.uv.y, i.uv.x + 1e-4);
  let big = ss(.04, .22, i.pr.y);
  let r = length(i.uv) / (.9 + big * .05 * sin(an * 3. + t * 5. + i.pr.x * 40.) + big * .02 * sin(an * 5. - t * 7.));
  let aa = fwidth(r) * 1.5;
  let disc = 1. - ss(1. - aa, 1., r);
  let rim = ss(.55, .98, r);
  let hl = ss(.34, .0, length(i.uv - vec2f(-.36, .42))) + .5 * ss(.2, .0, length(i.uv - vec2f(.4, -.42)));
  let z = zone(i.wp);
  let E = sunE(i.wp.y, z) * (.25 + .75 * i.pr.z);
  let hi = fogIn(i.wp, vec3f(0., 1., 0.), 80., z, g.sun.xyz) * 1.5;
  let lo = fogIn(i.wp, vec3f(0., -1., 0.), 80., z, g.sun.xyz);
  var c = mix(lo, hi, ss(-.5, .8, i.uv.y + rim * .4)) * (.5 + 1.2 * rim) + E * hl * 1.6;
  var al = disc * sat(.03 + rim * rim * rim * .9 + hl);
  let v = i.wp - g.cam.xyz; let d = length(v);
  let T = exp(-SIG.g * d) * ss(1.2, 3., d);
  c = c * T + fogIn(g.cam.xyz, v / d, d, z, g.sun.xyz) * (1. - T);
  al *= mix(.35, 1., T);
  return vec4f(min(max(c * al, vec3f(0.)), vec3f(20.)), al);
}
@vertex fn vsSnow(@builtin(vertex_index) vi: u32, @location(0) a: vec4f) -> VO {
  var o: VO; let q = quad(vi); let t = g.cam.w;
  let B = 44.;
  var p = a.xyz * B + vec3f(t * .22, t * .05, t * .13) + .5 * vec3f(sin(t * .3 + a.x * 60.), sin(t * .23 + a.y * 50.), cos(t * .27 + a.z * 70.));
  p = g.cam.xyz + (fract((p - g.cam.xyz) / B + .5) - .5) * B;
  let d = length(p - g.cam.xyz);
  let sz = (.012 + .045 * a.w * a.w * a.w);
  let w = p + (g.right.xyz * q.x + g.up.xyz * q.y) * max(sz, d * .0011);
  o.cp = g.vp * vec4f(w, 1.); o.uv = q; o.wp = p;
  let fade = ss(B * .5, B * .32, d) * ss(.6, 2.5, d) * min(1., sz / (d * .0011)) * ss(-.3, -1.5, p.y);
  let tw = .6 + .4 * sin(t * (1. + a.w * 2.) + a.x * 100.);
  o.pr = vec4f(fade * tw, shadow1(p), a.w, d);
  return o;
}
@fragment fn fsSnow(i: VO) -> @location(0) vec4f {
  let r = length(i.uv);
  let m = ss(1., .2, r);
  let z = zone(i.wp);
  let c = (sunE(i.wp.y, z) * i.pr.y * .8 + amb(i.wp, vec3f(0., 1., 0.), 1., z) * .3) * mix(vec3f(1.), vec3f(.7, 1., .9), i.pr.z);
  return vec4f(min(max(c * m * m * i.pr.x * exp(-SIG.g * i.pr.w), vec3f(0.)), vec3f(8.)), 0.);
}
`;

// ---------------------------------------------------------------- volumetric light shafts (half res)
const W_RAYS = S_G + W_FS + /*wgsl*/`
@group(0) @binding(0) var<uniform> g: G;
@group(0) @binding(1) var sR: sampler;
@group(0) @binding(2) var sS: sampler_comparison;
@group(0) @binding(3) var tSh: texture_depth_2d;
@group(0) @binding(4) var tW: texture_2d<f32>;
@group(0) @binding(5) var tDp: texture_depth${AA > 1 ? '_multisampled' : ''}_2d;
@group(0) @binding(6) var tV: texture_3d<f32>;
@group(0) @binding(7) var sC: sampler;
@fragment fn fs(@builtin(position) fc: vec4f) -> @location(0) vec4f {
  let dp = textureLoad(tDp, vec2i(fc.xy) * 2, 0);
  let uv = fc.xy * 2. * g.res.zw;
  let nd = vec2f(uv.x * 2. - 1., 1. - uv.y * 2.);
  let rv = g.fwd.xyz + g.right.xyz * (nd.x * g.right.w) + g.up.xyz * (nd.y * g.up.w);
  let rl = length(rv); let rd = rv / rl;
  let zl = g.fwd.w / max(dp, 1e-6);
  var tm = min(zl * rl, 120.);
  if (rd.y > 1e-4) { tm = min(tm, -g.cam.y / rd.y); }
  let ro = g.cam.xyz; let sx = g.sun.xyz; let k = kd(g.sun.w); let sgz = sg(g.sun.w);
  let dt = tm / ${RAYN}.;
  let j = ign(fc.xy);
  var acc = vec3f(0.);
  for (var n = 0; n < ${RAYN}; n++) {
    let t = (f32(n) + j) * dt;
    let p = ro + rd * t;
    let s = g.sm * vec4f(p, 1.);
    let vis = textureSampleCompareLevel(tSh, sS, vec2f(s.x * .5 + .5, .5 - s.y * .5), s.z - .0006);
    let q = p.xz - sx.xz * (p.y / sx.y);
    let pat = ss(.3, .7, textureSampleLevel(tW, sR, q / 27., 2.5).r) * ss(.15, .6, textureSampleLevel(tW, sR, q.yx / 11. + .3, 2.).r);
    let o = textureSampleLevel(tV, sC, (p - vec3f(-192., -56., -192.)) / vec3f(384., 60., 384.), 0.).r;
    let mist = sat(1. - (o - .5) * 3.4);
    acc += exp(-sgz * t + k * (p.y / sx.y)) * (vis * (.012 + pat * 6.) * (1. + 1.2 * mist * mist));
  }
  let mu = max(dot(rd, sx), 0.);
  let ph = mix(.2 + 2.0 * mu * mu * mu, .8, g.sun.w);
  let wc = mix(WCOL + vec3f(.04, .07, .05), PCOL + vec3f(.28, .16, .12), g.sun.w);
  return vec4f(min(acc * dt * sgz * wc * SUNC * dayL() * ph * g.mis.y * (1. - .55 * g.sun.w), vec3f(20.)), zl);
}
`;
// depth-aware 3x3 blur of the half-res shafts (hides the sampling dither)
const W_RBLUR = W_FS + /*wgsl*/`
@group(0) @binding(0) var tR: texture_2d<f32>;
@fragment fn fs(@builtin(position) fc: vec4f) -> @location(0) vec4f {
  let p = vec2i(fc.xy); let mx = vec2i(textureDimensions(tR)) - 1;
  let c = textureLoad(tR, p, 0);
  var acc = vec3f(0.); var ws = 0.;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let r = textureLoad(tR, clamp(p + vec2i(x, y) , vec2i(0), mx), 0);
    let w = 1. / (.03 + abs(r.a - c.a) / c.a);
    acc += r.rgb * w; ws += w;
  } }
  return vec4f(acc / ws, c.a);
}
`;

// ---------------------------------------------------------------- final composite
const W_POST = S_G + W_FS + /*wgsl*/`
@group(0) @binding(0) var<uniform> g: G;
@group(0) @binding(1) var sC: sampler;
@group(0) @binding(2) var tS: texture_2d<f32>;
@group(0) @binding(3) var tR: texture_2d<f32>;
@group(0) @binding(4) var tB: texture_2d<f32>;
@group(0) @binding(5) var tDp: texture_depth${AA > 1 ? '_multisampled' : ''}_2d;
fn tmap(x: vec3f) -> vec3f { return sat3((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14)); }
fn sat3(x: vec3f) -> vec3f { return clamp(x, vec3f(0.), vec3f(1.)); }
@fragment fn fs(@builtin(position) fc: vec4f) -> @location(0) vec4f {
  let px = vec2i(fc.xy);
  let uv = fc.xy * g.res.zw;
  let zf = g.fwd.w / max(textureLoad(tDp, px, 0), 1e-6);
  // depth-aware upsample of the half-res shafts
  let h = fc.xy * .5 - .5; let b = floor(h); let f = h - b; let bi = vec2i(b);
  let mx = vec2i(textureDimensions(tR)) - 1;
  var acc = vec3f(0.); var ws = 0.;
  for (var k = 0; k < 4; k++) {
    let o = vec2i(k & 1, k >> 1);
    let r = textureLoad(tR, clamp(bi + o, vec2i(0), mx), 0);
    let bw = mix(1. - f.x, f.x, f32(o.x)) * mix(1. - f.y, f.y, f32(o.y));
    let w = (bw + .02) / (.02 + abs(r.a - zf) / zf);
    acc += r.rgb * w; ws += w;
  }
  var c = textureLoad(tS, px, 0).rgb + acc / ws;
  { // the torch beam
    let nd = vec2f(uv.x * 2. - 1., 1. - uv.y * 2.);
    let rv = g.fwd.xyz + g.right.xyz * (nd.x * g.right.w) + g.up.xyz * (nd.y * g.up.w); let rl = length(rv);
    c += beam(rv / rl, zf * rl) * select(1., .6, ${TORCHW}); // (the warm trial also thins the beam's haze)
  }
  let bl = textureSampleLevel(tB, sC, uv, 0.).rgb;
  c = mix(c, bl, .06 * (1. - .6 * nite())) + bl * .03 * (1. - .6 * nite()); // less bloom at night: anemones are lit, they don't glow
  c *= g.mis.x;
  let q = uv - .5;
  let nt = nite();
  c *= 1. - dot(q, q) * mix(.55, .3, nt);
  { let mc = max(c.r, max(c.g, c.b)); let hp = c * (tmap(vec3f(mc)).x / max(mc, 1e-4)); c = mix(tmap(c), hp, .7 * nt); } // night: keep each colour's hue (peach must not drift to yellow)
  let l0 = dot(c, vec3f(.2126, .7152, .0722));
  let l = mix(l0, l0 * l0 * (3. - 2. * l0), .55 * (1. - .6 * nt));
  c *= l / max(l0, 1e-4);
  // the original's film look (soft highlights, a touch less colour, a lifted black) suits the day; the night garden's
  // reef-light look needs the opposite: true blacks and full colour, like the aquarium photos it copies
  c = mix(c, vec3f(l), ss(.55, 1., l) * .1 * (1. - nt));
  c = max(mix(vec3f(l), c, mix(.93, 1.12, nt)) + vec3f(.008, .002, 0.) * (1. - nt) - .012 * nt, vec3f(0.));
  c = pow(max(c, vec3f(0.)), vec3f(1. / 2.2));
  let n = ign(fc.xy) + ign(fc.xy + 37.) - 1.;
  return vec4f(c + n / 255., 1.);
}
`;
