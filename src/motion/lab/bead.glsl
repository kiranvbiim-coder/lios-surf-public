#version 300 es
precision highp float;
//LOOK
out vec4 o;
uniform vec2 uSize;
uniform float uView, uLight, uPhase, uBright;
uniform vec3 uCore, uPage, uInk;
uniform mat3 uTurn[3];
uniform vec4 uRing[3];
uniform vec2 uHead;
uniform vec4 uLines;

const float PI = 3.14159265, IOR = 1.5;
const vec3 EYE = vec3(0., 1.5, 8.2);
const float WALL = -1.9;
#if LOOK == 1
const float R = 1., FLOOR = -1., THIN = .0075, CORE = .17;
#elif LOOK == 2
const float R = .62, FLOOR = -1.14, THIN = .0105, CORE = .15;
#else
const float R = 1., FLOOR = -1.02, THIN = .008, CORE = .19;
const float BIG = .80, TUBE = .22;
#endif

vec3 F, X, Y;
void eye() { F = normalize(-EYE); X = normalize(cross(F, vec3(0, 1, 0))); Y = cross(X, F); }
vec3 through(vec2 p) { return normalize(F * length(EYE) + X * p.x + Y * p.y); }
vec2 screen(vec3 w) { vec3 d = w - EYE; d *= length(EYE) / dot(d, F); return vec2(dot(d, X), dot(d, Y)); }

// One wide soft lamp above; the page lit from it behind; black cards at the sides, as a photographer of glass would put them.
vec3 lamp(vec3 d) {
  if (d.y < .02) return vec3(0);
  vec2 q = d.xz / d.y - vec2(-.12, -.22), e = abs(q) - vec2(1.05, .62) + .3;
  float s = length(max(e, 0.)) + min(max(e.x, e.y), 0.) - .3;
  float on = 1. - smoothstep(-.10, .10, s), fall = smoothstep(.75, -.65, q.y);
  return vec3(1., .988, .965) * on * (.10 + .90 * fall * fall) * mix(6.5, 9.5, uLight);
}
vec3 room(vec3 d) {
  float up = d.y * .5 + .5, side = smoothstep(.25, .95, abs(d.x)), back = smoothstep(.2, -1., d.z);
  vec3 dark = uPage * .5 + vec3(.15, .16, .165) * back * smoothstep(-.15, .55, d.y) * (1. - side * .6);
  vec3 light = mix(vec3(.86), vec3(.10), side) * mix(.35, 1., smoothstep(-.6, .5, d.y));
  return mix(dark, light, uLight);
}

float shade(vec3 p) { // how much of the lamp the bead keeps from this place of the floor
  vec3 c = vec3(0, 0, 0) - p; float l = length(c) / R; float near = clamp(c.y / R / (l * l * l * l), 0., 1.);
  float r = length(p.xz) / R;
  return min(1., near * .42 + .75 * exp(-r * r * 7.));
}
vec3 glow(vec3 p) { float r = length(p.xz - vec2(.02, .06)) / R; return uCore * uBright * exp(-r * r * 9.) * mix(.035, .16, uLight); }

float line(float d, float w) { return 1. - smoothstep(w * .5, w * 1.5, abs(d)); }
vec3 behind(vec3 ro, vec3 rd) { // the page, seen through the glass
  float tf = rd.y < -.001 ? (FLOOR - ro.y) / rd.y : 1e5, tw = rd.z < -.001 ? (WALL - ro.z) / rd.z : 1e5;
  vec3 c = room(rd);
  if (min(tf, tw) < 30.) {
    vec3 p = ro + rd * min(tf, tw); vec2 s = screen(p); float w = 2.2 * uView / uSize.y;
    c = uPage * mix(2.2, .95, uLight);
    if (tw < tf) c *= mix(.8 + .5 * smoothstep(-1., 2., p.y), 1., uLight);
    float l = max(max(line(s.x - uLines.x, w), line(s.x - uLines.y, w)), max(line(s.y - uLines.z, w), line(s.y - uLines.w, w)));
    c = mix(c, uInk, l * mix(.30, .55, uLight));
    if (tf < tw) c = c * (1. - shade(p)) + glow(p);
    c = mix(room(rd), c, 1. - smoothstep(.9, 2.6, abs(p.x)));
  }
  return c + lamp(rd);
}

float rings(vec3 p, out int which) {
  float best = 1e3; which = 0;
  for (int i = 0; i < 3; i++) {
    vec4 g = uRing[i]; if (g.y < .02) continue;
    vec3 q = uTurn[i] * p; float th = THIN * g.y, a = 0.;
    if (g.z > .001 || g.w > .0005) a = atan(q.z, q.x);
    if (g.w > .0005) q.y -= g.w * sin(a * 5. + uPhase + float(i) * 1.1);
    float d;
    if (g.z > .001 && abs(a) < g.z) d = length(q - vec3(cos(g.z), 0., sign(a) * sin(g.z)) * g.x) - th * 1.9;
    else d = length(vec2(length(q.xz) - g.x, q.y)) - th;
    if (d < best) { best = d; which = i; }
  }
  return best;
}
vec4 seeRings(vec3 ro, vec3 rd, float far) { // colour and how much it covers
  float t = 0., px = 1.1 * uView / uSize.y; int w;
  vec4 c = vec4(0); float least = 1e3, at = 0.; int who = 0;
  for (int i = 0; i < 26; i++) {
    float d = rings(ro + rd * t, w);
    if (d < least) { least = d; at = t; who = w; }
    if (d < px * .35) break;
    t += d * .85; if (t > far) break;
  }
  if (at > far) return c;
  float cover = 1. - smoothstep(0., px, least);
  if (cover <= 0.) return c;
  vec3 p = ro + rd * at; vec4 g = uRing[who]; vec3 q = uTurn[who] * p;
  vec3 mid = normalize(vec3(q.x, 0., q.z) + 1e-5) * g.x, n = normalize((q - mid) * uTurn[who]);
  vec3 r = reflect(rd, n);
  vec3 metal = mix(vec3(.50, .52, .53), LOOK == 1 ? vec3(.66, .68, .69) : vec3(.13, .135, .14), uLight);
  vec3 col = metal * (.22 + .78 * smoothstep(-.7, .9, n.y)) + metal * lamp(r) * .35;
  float a = atan(q.z, q.x), back = mod(uHead.x - a, 2. * PI);
  col = mix(col, uCore * 1.25, uHead.y * float(who == 0) * exp(-back * 1.1));
  return vec4(col, cover * smoothstep(0., .35, g.y));
}
float fresnel(float c, float f0) { float k = 1. - clamp(c, 0., 1.), k2 = k * k; return f0 + (1. - f0) * k2 * k2 * k; }

vec3 heart(vec3 n, vec3 rd) { // lit from inside, softer to its edge, one small light on it
  float face = clamp(-dot(n, rd), 0., 1.), top = smoothstep(-1., 1., n.y);
  vec3 deep = uCore * uCore * .55 + uCore * .12, full = uCore * 1.35 + vec3(.05);
  vec3 c = mix(deep, full, smoothstep(.12, 1., face)) * mix(.45, 1.15, top);
  return c * uBright * mix(1., 1.35, uLight) + lamp(reflect(rd, n)) * .035;
}
#define DARK (vec3(1.10, .97, 1.02) * mix(1., 1.75, uLight)) // what a radius of the glass takes away
vec3 pool(vec3 p, vec3 r, float len) { // the lamp, gathered by the glass in its lower part
  vec3 c = vec3(.04, -.70, .10) * R - p; float along = clamp(dot(c, r), 0., len); vec3 d = (c - r * along) / R; d.y *= 1.5;
  return mix(vec3(.75, .80, .78), uCore * 1.6, .55) * exp(-dot(d, d) * 5.5) * mix(.055, .13, uLight);
}

vec4 floorAt(vec3 rd) {
  if (rd.y > -.001) return vec4(0);
  vec3 p = EYE + rd * ((FLOOR - EYE.y) / rd.y); float s = shade(p) * mix(.80, .72, uLight);
  float in1 = smoothstep(1.45, .9, abs(p.x)) * smoothstep(1.5, .7, p.z); return vec4(glow(p), s) * in1;
}

#if LOOK != 3
vec4 paint(vec2 s) {
  vec3 rd = through(s); float b = dot(EYE, rd), h = b * b - dot(EYE, EYE) + R * R, away = -b - 1.6;
  vec3 start = EYE + rd * away;
  vec4 air = vec4(0);
  if (h < 0.) {
#if LOOK == 2
    air = seeRings(start, rd, 3.2);
#endif
    vec4 fl = floorAt(rd);
    return vec4(air.rgb * air.a + fl.rgb * (1. - air.a), air.a + fl.a * (1. - air.a));
  }
  float t = -b - sqrt(h); vec3 p = EYE + rd * t, n = p / R;
#if LOOK == 2
  air = seeRings(start, rd, t - away);
#endif
  float fr = fresnel(dot(-rd, n), .045);
  vec3 up = reflect(rd, n), mirror = lamp(up) + room(up);
#if LOOK == 2
  vec4 m = seeRings(p + n * .02, up, 1.6); mirror = mix(mirror, m.rgb * 2.2, m.a);
#endif
  vec3 r = refract(rd, n, 1. / IOR); float bi = dot(p, r), len = -2. * bi, off = sqrt(max(R * R - bi * bi, 0.));
  vec3 q = p + r * len, in2 = -q / R;
  vec3 far = behind(q, normalize(refract(r, in2, IOR) + 1e-6));
#if LOOK == 2
  vec3 outd = normalize(refract(r, in2, IOR) + 1e-6); vec4 m2 = seeRings(q + outd * .02, outd, 1.8); far = mix(far, m2.rgb, m2.a);
#endif
  float fr2 = fresnel(dot(r, -in2) , .045);
  far *= 1. - fr2;
  vec3 r2 = reflect(r, in2); float l2 = -2. * dot(q, r2); vec3 q2 = q + r2 * l2; vec3 e2 = normalize(refract(r2, -q2 / R, IOR) + 1e-6);
  vec3 body = (far + fr2 * (lamp(e2) + room(e2)) * exp(-DARK * l2)) * exp(-DARK * len);
  float tc = off < CORE ? -bi - sqrt(CORE * CORE - off * off) : 1e3;
#if LOOK == 1
  vec4 g = seeRings(p, r, min(len, tc)); 
#endif
  if (tc < 1e2) { vec3 c = p + r * tc; float edge = smoothstep(CORE, CORE * .94, off); body = mix(body, heart(c / CORE, r) * exp(-DARK * tc * .35), edge); }
  float halo = exp(-max(off - CORE, 0.) * 7.5 / R);
  body += uCore * uBright * halo * mix(.055, .10, uLight) * step(CORE, off + .02) + pool(p, r, len);
#if LOOK == 1
  body = mix(body, g.rgb, g.a);
#endif
  vec3 c = body * (1. - fr) + mirror * fr;
  return vec4(mix(c, air.rgb, air.a), 1.);
}
#else
// a ring of glass, standing; its opening and its waves are the state
float body(vec3 p) {
  vec4 g = uRing[0]; vec3 q = uTurn[0] * p; float a = atan(q.z, q.x);
  q.y -= g.w * 1.2 * sin(a * 5. + uPhase);
  if (g.z > .001 && abs(a) < g.z) return length(q - vec3(cos(g.z), 0., sign(a) * sin(g.z)) * BIG) - TUBE;
  return length(vec2(length(q.xz) - BIG, q.y)) - TUBE * (1. - .0 * g.w);
}
vec3 nrm(vec3 p) { vec2 e = vec2(.002, -.002); return normalize(e.xyy * body(p + e.xyy) + e.yyx * body(p + e.yyx) + e.yxy * body(p + e.yxy) + e.xxx * body(p + e.xxx)); }
vec4 paint(vec2 s) {
  vec3 rd = through(s); float t = length(EYE) - 1.6; bool hit = false;
  for (int i = 0; i < 48; i++) { float d = body(EYE + rd * t); if (d < .0015) { hit = true; break; } t += d * .9; if (t > length(EYE) + 1.6) break; }
  float b = dot(EYE, rd), h = b * b - dot(EYE, EYE) + CORE * CORE, tc = h > 0. ? -b - sqrt(h) : 1e3;
  vec4 fl = floorAt(rd); vec4 res = vec4(fl.rgb, fl.a);
  if (hit && t < tc) {
    vec3 p = EYE + rd * t, n = nrm(p); float fr = fresnel(dot(-rd, n), .045); vec3 up = reflect(rd, n), mirror = lamp(up) + room(up);
    vec3 r = refract(rd, n, 1. / IOR), q = p; float len = .02;
    for (int i = 0; i < 28; i++) { float d = -body(p + r * len); if (d < .001) break; len += d; }
    q = p + r * len; vec3 n2 = -nrm(q), e = refract(r, n2, IOR); vec3 far;
    if (dot(e, e) < .1) { e = reflect(r, n2); far = lamp(e) * .6 + room(e) * .5; } else far = behind(q, e);
    float near = exp(-max(length(p + r * clamp(-dot(p, r), 0., len)) - CORE, 0.) * 3.);
    vec3 c = far * exp(-DARK * len * 2.2) + uCore * uBright * near * mix(.10, .22, uLight);
    res = vec4(c * (1. - fr) + mirror * fr, 1.);
  } else if (tc < 1e2) { vec3 p = EYE + rd * tc; res = vec4(heart(p / CORE, rd) + fresnel(dot(-rd, p / CORE), .05) * lamp(reflect(rd, p / CORE)), 1.); }
  return res;
}
#endif

void main() {
  eye(); vec4 sum = vec4(0);
  for (int i = 0; i < 4; i++) {
    vec2 j = vec2(float(i & 1) - .5, float(i >> 1) - .5) * .5; j = mat2(.894, .447, -.447, .894) * j;
    sum += paint((gl_FragCoord.xy + j - uSize * .5) / uSize.y * 2. * uView);
  }
  sum *= .25; sum.a = min(1., max(sum.a, max(sum.r, max(sum.g, sum.b)) * .9)); if (sum.a < .002) { o = vec4(0); return; }
  vec3 c = 1. - exp(-sum.rgb / sum.a * mix(1.15, 1.6, uLight)); c = mix(12.92 * c, 1.055 * pow(max(c, vec3(.0001)), vec3(1. / 2.4)) - .055, step(.0031308, c));
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5;
  o = vec4(clamp(c + grain / 255., 0., 1.), 1.) * sum.a;
}
