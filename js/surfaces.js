import { BOUNDS, F1, FIELD, NTU } from './place.js';
import * as THREE from '../vendor/three.module.js';
import { photo } from './kit.js';

// Procedural surface detail shared by the whole world: a tileable noise
// texture, a baked top-down map of the field (ground cover, contact shade and
// long-range shadows) and a shader patch that gives plain materials relief.

// Direction towards the sun. Low and from the left of the default heading, so
// every object shows a lit side, a shaded side and a long shadow.
export const SUN = new THREE.Vector3(-0.68, 0.6, 0.42).normalize();
export { FIELD };

function noiseTexture(size = 256) {
  const layer = (seed, freqs) => {
    const out = new Float32Array(size * size);
    let amp = 1;
    let total = 0;
    freqs.forEach((f, o) => {
      const grid = new Float32Array(f * f);
      let s = (seed * 7919 + o * 104729) >>> 0;
      for (let i = 0; i < grid.length; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        grid[i] = ((s ^ (s >>> 15)) >>> 0) / 4294967296;
      }
      const ease = (t) => t * t * (3 - 2 * t);
      for (let y = 0; y < size; y++) {
        const gy = (y / size) * f;
        const y0 = Math.floor(gy);
        const ty = ease(gy - y0);
        for (let x = 0; x < size; x++) {
          const gx = (x / size) * f;
          const x0 = Math.floor(gx);
          const tx = ease(gx - x0);
          const x1 = (x0 + 1) % f;
          const y1 = (y0 + 1) % f;
          const a = grid[y0 * f + x0] * (1 - tx) + grid[y0 * f + x1] * tx;
          const b = grid[y1 * f + x0] * (1 - tx) + grid[y1 * f + x1] * tx;
          out[y * size + x] += amp * (a * (1 - ty) + b * ty);
        }
      }
      total += amp;
      amp *= 0.55;
    });
    // stretch to the full 0..1 range
    let lo = 1e9;
    let hi = -1e9;
    for (const v of out) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    return out.map((v) => (v - lo) / (hi - lo));
  };
  const channels = [
    layer(1, [4, 8, 16, 32, 64]), // broad
    layer(2, [8, 16, 32, 64, 128]), // medium
    layer(3, [32, 64, 128]), // fine
    layer(4, [3, 6, 12, 24, 48, 96]), // broad, independent
  ];
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) for (let k = 0; k < 4; k++) data[i * 4 + k] = channels[k][i] * 255;
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat);
blank.needsUpdate = true;

// Uniform objects shared by every patched material.
export const shared = {
  uNoise: { value: noiseTexture() },
  uField: { value: blank }, // R ground cover, G solid near the ground, B sun shadow
  uShadowAt: { value: new THREE.Vector3(0, 0, 80) }, // x, z, radius of the live shadow map
  uTime: { value: 0 },
  uHigh: { value: null }, // height of the ground (places with hills)
  uPlan: { value: null }, // campus: R asphalt, G lawn, B court
};

const n2 = (v) => v.toFixed(1);
export const GLSL_FIELD = `
vec2 fieldUv(vec2 p){ return (p - vec2(${n2(BOUNDS.x)}, ${n2(BOUNDS.z)})) / ${n2(FIELD)} + .5; }
${
  F1
    ? `uniform sampler2D uHigh;
float groundAt(vec2 p){ return texture2D(uHigh, ((p - vec2(${n2(BOUNDS.x)}, ${n2(BOUNDS.z)})) / 5. + 152.5) / 305.).r; }
float cityAt(vec2 p){ return texture2D(uHigh, ((p - vec2(${n2(BOUNDS.x)}, ${n2(BOUNDS.z)})) / 5. + 152.5) / 305.).g; }`
    : NTU
      ? `uniform sampler2D uPlan;
float groundAt(vec2 p){ return 0.; }
vec3 planAt(vec2 p){ vec2 u = fieldUv(p); return u.x < 0. || u.y < 0. || u.x > 1. || u.y > 1. ? vec3(0.) : texture2D(uPlan, u).rgb; }
float cityAt(vec2 p){ return 1. - smoothstep(.55, .85, planAt(p).g); }`
      : 'float groundAt(vec2 p){ return 0.; } float cityAt(vec2 p){ return 0.; }'
}
uniform sampler2D uNoise;
uniform sampler2D uField;
uniform vec3 uShadowAt;
uniform float uTime;
vec3 fieldColor(vec2 p){
  vec4 a = texture2D(uNoise, p * .0047);
  vec4 b = texture2D(uNoise, p * .027 + .37);
  vec3 c = mix(vec3(.046,.074,.019), vec3(.092,.116,.034), b.r);
  float dry = smoothstep(.46, .78, a.r * .62 + b.g * .38);
  c = mix(c, vec3(.180,.150,.072), dry * .60);
  return c * (.82 + .36 * a.a);
}
float cloudShade(vec2 p){
  float n = texture2D(uNoise, p * .0021 + vec2(uTime * .0016, uTime * .0005)).r;
  return 1. - .34 * smoothstep(.50, .70, n);
}
`;

const GLSL_SURFACE = `
${GLSL_FIELD}
vec3 sfBump(vec3 pos, vec3 n, float h){
  vec3 sx = dFdx(pos), sy = dFdy(pos);
  vec3 r1 = cross(sy, n), r2 = cross(n, sx);
  float det = dot(sx, r1);
  vec3 g = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
  return normalize(abs(det) * n - g);
}
float farShade = 1.;
float leanBy(vec2 n, float k, vec3 u, vec3 v, inout vec3 tilt){ n = n * 2. - 1.; tilt += (u * n.x + v * n.y) * k; return 0.; }
`;

// Shading that depends on the kind of surface. Sets diffuseColor, h (relief in
// metres) and tilt (extra lean of the surface, in world axes).
// px(u, k) reads the photographed material at u and leans by its relief;
// TONE is that photo's average colour, so photo / TONE keeps a painted colour.
const average = {
  grass: [0.24, 0.177, 0.0754], gravel: [0.261, 0.1423, 0.0627], asphalt: [0.0125, 0.0105, 0.009], rock: [0.2123, 0.1306, 0.0727],
  tile: [0.2375, 0.0636, 0.0165], slate: [0.1249, 0.1293, 0.1259], plaster: [0.3965, 0.3567, 0.3419], brick: [0.1159, 0.0673, 0.0534],
  planks: [0.0705, 0.0486, 0.0358], bark: [0.1171, 0.0734, 0.0419], concrete: [0.0878, 0.0888, 0.0836], metal: [0.0904, 0.2109, 0.0662], soil: [0.0753, 0.0369, 0.0133],
};
const KIND = {
  plain: { code: `
    float g = texture2D(uNoise, uv * .9).g, l = texture2D(uNoise, uv * .11).r;
    diffuseColor.rgb *= .84 + .12 * g + .18 * l;
    h = .002 * texture2D(uNoise, uv * 1.7).b;` },
  plaster: { tex: 'plaster', code: `
    vec3 p = px(uv * .42, .55) / TONE;
    float streak = texture2D(uNoise, vec2(uv.x * .7, uv.y * .05)).r, l = texture2D(uNoise, uv * .13).r;
    diffuseColor.rgb *= p * (.80 + .16 * streak + .16 * l);` },
  brick: { tex: 'brick', code: `
    vec3 p = px(uv * .95, 1.1);
    diffuseColor.rgb *= p * 1.55 * (.80 + .4 * texture2D(uNoise, uv * .12).r);` },
  siding: { tex: 'planks', code: `
    float row = floor(wp.y / .19), b = fract(wp.y / .19);
    float near = 1. - smoothstep(.015, .06, fw);
    vec3 p = px(vec2(uv.y * .55 + row * .37, uv.x * .28 + row * .61), .25) / TONE;
    if (abs(wn.y) < .5) {
      // each board leans out at its lower edge and shades the one below
      float gap = smoothstep(0., .05 + 1.5 * fw, b) * (1. - .75 * smoothstep(.80, 1., b));
      diffuseColor.rgb *= mix(vec3(1.), p, .30) * mix(.86, .45 + .55 * gap, near) * (.86 + .2 * texture2D(uNoise, uv * .3).r);
      tilt.y -= .16 * near;
    }`, },
  planks: { tex: 'planks', code: `
    vec3 p = px(uv * .52, .8) / TONE;
    diffuseColor.rgb *= p * (.80 + .4 * texture2D(uNoise, uv * .21).r);` },
  beam: { tex: 'planks', code: `
    vec2 q = (an.y > .7 || an.x > an.z ? uv.yx : uv.xy) * vec2(1.7, .6);
    vec3 p = px(q, .4) / TONE;
    diffuseColor.rgb *= mix(vec3(1.), p, .8) * (.80 + .4 * texture2D(uNoise, uv * .7).r);` },
  tile: { tex: 'tile', code: `
    bool alongZ = abs(wn.x) > abs(wn.z);
    vec2 q = vec2(alongZ ? wp.z : wp.x, (alongZ ? wp.x : wp.z) / max(an.y, .3)) * .33;
    vec3 p = texture2D(uTexC, q).rgb, r = texture2D(uTexN, q).rgb * 2. - 1.;
    vec3 along = alongZ ? vec3(0., 0., 1.) : vec3(1., 0., 0.);
    tilt = along * r.x * 1.2;
    diffuseColor.rgb *= p * 1.25 * (.72 + .5 * texture2D(uNoise, wp.xz * .13).r);` },
  slate: { tex: 'slate', code: `
    bool alongZ = abs(wn.x) > abs(wn.z);
    vec2 q = vec2(alongZ ? wp.z : wp.x, (alongZ ? wp.x : wp.z) / max(an.y, .3)) * .42;
    vec3 p = texture2D(uTexC, q).rgb, r = texture2D(uTexN, q).rgb * 2. - 1.;
    tilt = (alongZ ? vec3(0., 0., 1.) : vec3(1., 0., 0.)) * r.x * .8;
    diffuseColor.rgb *= p / TONE * (.72 + .5 * texture2D(uNoise, wp.xz * .13).r);` },
  rock: { tex: 'rock', code: `
    vec3 w = pow(an, vec3(5.)); w /= w.x + w.y + w.z;
    vec3 p = vec3(0.), r = vec3(0.);
    if (w.x > .04) { p += w.x * texture2D(uTexC, wp.zy * .21).rgb; vec2 n2 = texture2D(uTexN, wp.zy * .21).xy * 2. - 1.; r += w.x * vec3(0., n2.y, n2.x); }
    if (w.y > .04) { p += w.y * texture2D(uTexC, wp.xz * .21).rgb; vec2 n2 = texture2D(uTexN, wp.xz * .21).xy * 2. - 1.; r += w.y * vec3(n2.x, 0., n2.y); }
    if (w.z > .04) { p += w.z * texture2D(uTexC, wp.xy * .21).rgb; vec2 n2 = texture2D(uTexN, wp.xy * .21).xy * 2. - 1.; r += w.z * vec3(n2.x, n2.y, 0.); }
    tilt = r * 1.25;
    p = mix(vec3(dot(p, vec3(.36, .44, .2))), p, .42);
    vec4 a = texture2D(uNoise, uv * .085);
    float strata = texture2D(uNoise, vec2(wp.y * .16 + a.r * .22, .31)).r;
    diffuseColor.rgb *= p / .150 * (.62 + .60 * strata) * (.80 + .36 * a.g);
    float moss = smoothstep(.62, .95, wn.y + tilt.y * .3 + .7 * (a.a - .5));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.070,.085,.028) * (.6 + p.g * 4.), moss * .7);` },
  bark: { tex: 'bark', code: `
    vec2 q = vec2(atan(wn.z, wn.x) * .32, wp.y * .62);
    vec3 p = texture2D(uTexC, q, -.8).rgb;
    float f = texture2D(uTexN, q, -.8).x * 2. - 1.;
    tilt = normalize(vec3(-wn.z, 0., wn.x)) * f * .8;
    diffuseColor.rgb *= p / TONE;` },
  dirt: { tex: 'gravel', code: `
    vec4 a = texture2D(uNoise, wp.xz * .07), b = texture2D(uNoise, wp.xz * .61);
    vec3 p = px(wp.xz * .55, .8) / TONE, q = texture2D(uTexC, wp.xz * .13 + .4).rgb / TONE;
    diffuseColor.rgb *= p * mix(vec3(1.), q, .5) * (.70 + .34 * a.r + .22 * b.g);
    h = .05 * b.r;` },
  soil: { tex: 'soil', code: `
    vec3 p = px(wp.xz * .4, 1.) / TONE;
    diffuseColor.rgb *= p * (.75 + .5 * texture2D(uNoise, wp.xz * .06).r);
    h = .16 * abs(fract(wp.z / 2.2 + .27) - .5);` },
  asphalt: { tex: 'asphalt', gloss: 0.22, code: `
    vec4 a = texture2D(uNoise, wp.xz * .045), b = texture2D(uNoise, wp.xz * .4);
    vec3 p = px(wp.xz * .9, .9) / TONE;
    diffuseColor.rgb *= mix(vec3(1.), p, .85) * (.72 + .42 * a.r + .16 * b.g);
    gloss *= .5 + a.r;` },
  // race track: uv = metres from the racing line and along the lap
  track: { tex: 'asphalt', gloss: 0.3, attr: 'vec2 vRoad', code: `
    vec4 a = texture2D(uNoise, wp.xz * .021), b = texture2D(uNoise, wp.xz * .4), c = texture2D(uNoise, vec2(vRoad.x * .31, vRoad.y * .006));
    vec3 p = px(wp.xz * .9, .9) / TONE;
    diffuseColor.rgb = vec3(.150,.147,.142) * mix(vec3(1.), p, .8) * (.80 + .34 * a.r + .14 * b.g);
    // sheets of newer and older tarmac, with a joint between the paving lanes
    float sheet = floor(vRoad.y / 97.) + floor(vVert / 4.4) * 7.;
    diffuseColor.rgb *= .92 + .16 * fract(sin(sheet * 12.99) * 43.7);
    float joint = abs(fract(vVert / 4.4) - .5);
    diffuseColor.rgb *= 1. - .35 * smoothstep(.492 - fw * .1, .498, joint) * (1. - smoothstep(.02, .12, fw));
    // rubber laid down by the tyres: two dark bands on the line, streaks around it
    float tyre = abs(abs(vRoad.x) - .78);
    float rubber = .50 * exp(-tyre * tyre * 3.4) + .30 * exp(-vRoad.x * vRoad.x * .16);
    rubber *= .75 + .5 * c.r;
    float skid = smoothstep(.52, .82, c.g) * smoothstep(.35, .7, a.b) * exp(-vRoad.x * vRoad.x * .10);
    diffuseColor.rgb *= 1. - clamp(rubber + .35 * skid, 0., .72);
    gloss *= .4 + rubber + a.r * .5;` },
  concrete: { tex: 'concrete', gloss: 0.05, code: `
    vec4 a = texture2D(uNoise, uv * .05), b = texture2D(uNoise, uv * .7);
    vec3 p = px(uv * .4, .8) / TONE;
    vec2 joint = abs(fract(wp.xz / 5.) - .5);
    float slab = an.y > .7 ? smoothstep(.494 - fw * .1, .4985, max(joint.x, joint.y)) : 0.;
    diffuseColor.rgb *= p * (.72 + .36 * a.r + .16 * b.g) * (1. - .55 * slab);` },
  metal: { tex: 'concrete', gloss: 0.10, code: `
    vec3 p = px(uv * .5, .3) / TONE;
    float streak = texture2D(uNoise, vec2(uv.x * 1.3, uv.y * .10)).g, m = texture2D(uNoise, uv * .31).g;
    float rust = smoothstep(.66, .86, m * .62 + streak * .40);
    diffuseColor.rgb *= mix(vec3(1.), p, .5) * (.80 + .26 * streak);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.15,.062,.028) * p, rust * .8);
    gloss *= 1. - rust;` },
  hedge: { code: `
    vec4 a = texture2D(uNoise, uv * .5), b = texture2D(uNoise, uv * 2.3);
    diffuseColor.rgb *= .30 + .55 * a.g + .75 * b.b;
    h = .10 * a.g + .05 * b.b;` },
  ground: { tex: 'grass', code: `
    vec3 field = fieldColor(wp.xz);
    vec4 b = texture2D(uNoise, wp.xz * .19), c = texture2D(uNoise, wp.xz * 1.13), d = texture2D(uNoise, wp.xz * 5.7);
    vec3 p = px(wp.xz * .47, .9) / TONE, q = texture2D(uTexC, wp.xz * .113 + .3).rgb / TONE;
    float tuft = .5 * c.g + .5 * d.b;
    vec3 turf = mix(vec3(dot(p, vec3(.3, .5, .2))), p, .45) * mix(vec3(1.), q, .5);
    // clumps: at a distance the photo averages out, so the noise carries the texture
    vec4 e = texture2D(uNoise, wp.xz * .52 + .2);
    float clump = smoothstep(.30, .70, .55 * e.g + .45 * c.b);
    diffuseColor.rgb = field * turf * (.50 + .30 * b.r + .30 * tuft + .34 * clump);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.120,.088,.054) * p, .8 * smoothstep(.70, .82, b.g * .55 + c.r * .45));
    ${
      F1
        ? `float city = smoothstep(.3, .7, cityAt(wp.xz));
    // yards of worn concrete and red earth between the houses
    vec3 yard = mix(vec3(.135,.130,.122), vec3(.150,.088,.055), smoothstep(.50, .66, b.r)) * (.62 + .45 * c.g + .3 * e.r);
    diffuseColor.rgb = mix(diffuseColor.rgb, yard, city * smoothstep(.30, .42, b.g + .25 * e.b));`
        : NTU
          ? `vec3 plan = smoothstep(.36, .64, planAt(wp.xz));
    float lawn = plan.g;
    diffuseColor.rgb *= vec3(.84, 1., .8);
    vec4 big = texture2D(uNoise, wp.xz * .021);
    // paving: worn slabs, damp and dusty places
    vec2 slab = abs(fract(wp.xz / vec2(.6, .4)) - .5);
    float joint = smoothstep(.455, .49, max(slab.x, slab.y)) * (1. - smoothstep(.01, .05, fw));
    float tone = fract(sin(dot(floor(wp.xz / vec2(.6, .4)), vec2(12.99, 78.23))) * 43758.5);
    vec3 pave = mix(vec3(.150,.144,.132), vec3(.190,.172,.148), big.g) * (.74 + .3 * b.r + .16 * c.g + .12 * tone * (1. - smoothstep(.02, .15, fw))) * (1. - .45 * joint);
    vec3 tar = vec3(.088,.087,.086) * (.70 + .34 * big.r + .18 * c.g + .16 * d.b);
    vec3 court = plan.r * plan.b > .5 ? vec3(.30,.085,.055) * (.8 + .3 * c.g) : vec3(.045,.135,.105) * (.78 + .3 * b.r + .14 * c.g);
    vec3 firm = mix(mix(pave, tar, plan.r), court, plan.b);
    diffuseColor.rgb = mix(firm, diffuseColor.rgb, lawn);`
          : ''
    }
    h = 2.4 * texture2D(uNoise, wp.xz * .0113).r + .20 * b.r + .04 * c.g + .008 * d.b;${NTU ? 'h *= .08 + .92 * lawn; tilt *= .15 + .85 * lawn;' : ''}` },
};
KIND.corrugated = KIND.metal;
const indoor = '.92, .80, .66';
KIND.roomwall = { ...KIND.plaster, indoor };
KIND.roomfloor = { ...KIND.planks, indoor, code: KIND.planks.code + ' diffuseColor.rgb *= vec3(.55, .62, .70);' };
KIND.lawn = { tex: 'grass', code: KIND.ground.code.replace('fieldColor(wp.xz)', 'diffuseColor.rgb').replace(/diffuseColor.rgb = mix\(diffuseColor.rgb, vec3\(.120.*\n/, '\n') };

// Adds world-space detail to a lit material. Only for things that stand still.
export function surface(material, kind = 'plain') {
  if (material.userData.surfaced) return material;
  material.userData.surfaced = true;
  const { code, tex, gloss = 0, indoor, attr } = KIND[kind];
  const flat = ['ground', 'lawn', 'dirt', 'soil', 'asphalt', 'track'].includes(kind) || (kind === 'concrete' && material.polygonOffset);
  const read = tex
    ? `uniform sampler2D uTexC, uTexN;
    const vec3 TONE = vec3(${average[tex].join(',')});`
    : '';
  const own = tex ? { uTexC: { value: photo[tex]?.c }, uTexN: { value: photo[tex]?.n } } : {};
  material.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, shared, own);
    if (attr)
      sh.vertexShader = sh.vertexShader
        .replace('void main() {', 'attribute vec3 road; varying vec2 vRoad; varying float vVert;\nvoid main() { vRoad = road.xy; vVert = road.z;');
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', GLSL_SURFACE + read + (attr ? 'varying vec2 vRoad; varying float vVert;\n' : '') + 'float gloss = ' + gloss.toFixed(3) + ';\nvoid main() {')
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        {
          vec3 wp = cameraPosition - vViewPosition * mat3(viewMatrix);
          vec3 wn = normal * mat3(viewMatrix);
          vec3 an = abs(wn);
          vec2 uv = an.y > .7 ? wp.xz : (an.x > an.z ? wp.zy : wp.xy);
          float fw = length(fwidth(wp));
          float h = 0.;
          vec3 tilt = vec3(0.);
          ${
            tex && code.includes('px(')
              ? `vec3 axU = an.y > .7 || an.x <= an.z ? vec3(1., 0., 0.) : vec3(0., 0., 1.), axV = an.y > .7 ? vec3(0., 0., 1.) : vec3(0., 1., 0.);`
              : ''
          }
          ${code.replace(/px\((.+?), ([\d.]+)\)/, (_, u, k) => `(leanBy(texture2D(uTexN, ${u}).xy, ${k}, axU, axV, tilt), texture2D(uTexC, ${u}).rgb)`)}
          normal = sfBump(-vViewPosition, normal, h);
          normal = normalize(normal + mat3(viewMatrix) * tilt);
          ${
            flat
              ? `// contact shade beside solid things, and sun shadows past the live shadow map
          vec2 fuv = fieldUv(wp.xz);
          float contact = texture2D(uField, fuv, 3.4).g * .6 + texture2D(uField, fuv, 4.6).g * .8;
          diffuseColor.rgb *= 1. - .62 * clamp(contact, 0., 1.);
          float r = distance(wp.xz, uShadowAt.xy) / uShadowAt.z;
          farShade = 1. - texture2D(uField, fuv).b * smoothstep(.78, .95, r);
          farShade *= cloudShade(wp.xz);`
              : `// grime and bounce shade where walls meet the ground
          diffuseColor.rgb *= mix(.58, 1., smoothstep(-.1, 1.1, wp.y - groundAt(wp.xz) + .5 * max(wn.y, 0.)));`
          }
        }`,
      )
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        ${
          gloss
            ? `#if NUM_DIR_LIGHTS > 0
        { // sheen of worn asphalt and paint against the sun
          vec3 hv = normalize(directionalLights[0].direction + normalize(vViewPosition));
          vec3 sunlit = reflectedLight.directDiffuse / max(diffuseColor.rgb, .004);
          reflectedLight.directDiffuse += sunlit * gloss * pow(max(dot(normal, hv), 0.), 26.);
        }
        #endif`
            : ''
        }
        ${indoor ? `reflectedLight.indirectDiffuse = diffuseColor.rgb * vec3(${indoor}) * (.55 + .25 * normal.y);` : ''}
        reflectedLight.directDiffuse *= farShade;`);
  };
  material.customProgramCacheKey = () => 'surface:' + kind;
  return material;
}

// Patch every still, opaque, lit material in the scene.
export function surfaceAll(root) {
  const visit = (o) => {
    if (o.userData.moving) return;
    if (o.isMesh)
      for (const m of [o.material].flat())
        if ((m.isMeshLambertMaterial || m.isMeshStandardMaterial) && !m.transparent && !m.userData.raw)
          surface(m, m.userData.surface || (m.polygonOffset ? 'dirt' : 'plain'));
    for (const c of o.children) visit(c);
  };
  visit(root);
}

// ---------- baked field map ----------
// One top-down render of everything standing on the grass. Objects never move,
// so this is done once (and again when the quality changes the map size).
export function bakeField(renderer, scene, size) {
  const target = new THREE.WebGLRenderTarget(size, size, {
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    anisotropy: 4,
  });
  const make = (body, frag) =>
    new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.MaxEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      uniforms: { uNoise: shared.uNoise, uField: { value: blank }, uShadowAt: shared.uShadowAt, uTime: shared.uTime, uHigh: shared.uHigh, uPlan: shared.uPlan },
      vertexShader: `${GLSL_FIELD} varying float wy; void main(){
        vec4 w = vec4(position, 1.);
        #ifdef USE_INSTANCING
          w = instanceMatrix * w;
        #endif
        w = modelMatrix * w; w.y -= groundAt(w.xz); wy = w.y;
        ${body}
        gl_Position = vec4(fieldUv(w.xz) * 2. - 1., 0., 1.);
      }`,
      fragmentShader: `varying float wy; void main(){ ${frag} }`,
    });
  const cover = make('', 'if (wy > 1.6) discard; gl_FragColor = vec4(1., smoothstep(.12, .3, wy), 0., 1.);');
  const shade = make(
    `w.xz -= max(w.y, 0.) * vec2(${(SUN.x / SUN.y).toFixed(4)}, ${(SUN.z / SUN.y).toFixed(4)});`,
    'if (wy < .12) discard; gl_FragColor = vec4(0., 0., 1., 1.);',
  );
  // hide whatever must not leave a mark on the grass
  const hidden = [];
  const hide = (o) => {
    if (!o.visible) return;
    const skip =
      o.userData.moving ||
      o.userData.noBake ||
      o.isLine ||
      o.isSprite ||
      o.isPoints ||
      (o.isMesh && [o.material].flat().every((m) => m.transparent || m.isShaderMaterial));
    if (skip) {
      o.visible = false;
      hidden.push(o);
    } else for (const c of o.children) hide(c);
  };
  for (const c of scene.children) hide(c);
  const cam = new THREE.OrthographicCamera(-FIELD / 2, FIELD / 2, FIELD / 2, -FIELD / 2, 1, 700);
  cam.position.y = 400;
  cam.rotation.x = -Math.PI / 2;
  cam.updateMatrixWorld();
  const keep = { bg: scene.background, auto: renderer.autoClear, shadow: renderer.shadowMap.autoUpdate };
  const clear = renderer.getClearColor(new THREE.Color());
  const alpha = renderer.getClearAlpha();
  scene.background = null;
  renderer.shadowMap.autoUpdate = false;
  renderer.setClearColor(0x000000, 0);
  renderer.setRenderTarget(target);
  renderer.clear();
  renderer.autoClear = false;
  for (const m of [cover, shade]) {
    scene.overrideMaterial = m;
    renderer.render(scene, cam);
    m.dispose();
  }
  scene.overrideMaterial = null;
  scene.background = keep.bg;
  renderer.autoClear = keep.auto;
  renderer.shadowMap.autoUpdate = keep.shadow;
  renderer.setClearColor(clear, alpha);
  renderer.setRenderTarget(null);
  for (const o of hidden) o.visible = true;
  if (shared.uField.value !== blank) shared.uField.value.userData.target?.dispose();
  target.texture.userData = { target };
  shared.uField.value = target.texture;
}
