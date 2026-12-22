import * as THREE from '../vendor/three.module.js';

// Procedural surface detail shared by the whole world: a tileable noise
// texture, a baked top-down map of the field (ground cover, contact shade and
// long-range shadows) and a shader patch that gives plain materials relief.

// Direction towards the sun. Low and from the left of the default heading, so
// every object shows a lit side, a shaded side and a long shadow.
export const SUN = new THREE.Vector3(-0.68, 0.6, 0.42).normalize();
export const FIELD = 520; // metres covered by the baked map, centred on home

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
};

export const GLSL_FIELD = `
uniform sampler2D uNoise;
uniform sampler2D uField;
uniform vec3 uShadowAt;
uniform float uTime;
vec3 fieldColor(vec2 p){
  vec4 a = texture2D(uNoise, p * .0047);
  vec4 b = texture2D(uNoise, p * .027 + .37);
  vec3 c = mix(vec3(.050,.105,.020), vec3(.098,.150,.034), b.r);
  float dry = smoothstep(.46, .78, a.r * .62 + b.g * .38);
  c = mix(c, vec3(.190,.170,.066), dry * .62);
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
`;

// Shading that depends on the kind of surface. Sets diffuseColor and h (metres).
const KIND = {
  plain: `
    float g = texture2D(uNoise, uv * .9).g, l = texture2D(uNoise, uv * .11).r;
    diffuseColor.rgb *= .80 + .16 * g + .24 * l;
    h = .002 * texture2D(uNoise, uv * 1.7).b;`,
  siding: `
    float b = fract(wp.y / .19);
    float near = 1. - smoothstep(.015, .06, fw);
    float g = textureLod(uNoise, vec2(uv.x * .012, floor(wp.y / .19) * .173), 0.).g;
    float streak = texture2D(uNoise, vec2(uv.x * .8, uv.y * .06)).r;
    if (abs(wn.y) < .5) {
      // each board leans out at its lower edge and shades the one below
      float gap = smoothstep(0., .05 + 1.5 * fw, b) * (1. - .75 * smoothstep(.80, 1., b));
      diffuseColor.rgb *= mix(.84, .42 + .55 * gap, near) * (.82 + .14 * g + .16 * streak);
      tilt = vec3(0., -.16 * near, 0.);
    }`,
  tile: `
    float row = wp.y / .16;
    float across = (abs(wn.x) > abs(wn.z) ? wp.z : wp.x) / .34 + .5 * mod(floor(row), 2.);
    float near = 1. - smoothstep(.02, .09, fw);
    float id = textureLod(uNoise, vec2(floor(across) * .137, floor(row) * .219), 0.).g;
    float gap = smoothstep(0., .16, fract(row)) * smoothstep(0., .07, fract(across));
    diffuseColor.rgb *= mix(.92, (.62 + .72 * id) * mix(.42, 1., gap), near) * (.84 + .3 * texture2D(uNoise, wp.xz * .13).r);
    tilt = vec3(wn.x, 0., wn.z) * .22 * near;`,
  rock: `
    vec4 a = texture2D(uNoise, uv * .085), b = texture2D(uNoise, uv * .43);
    float strata = texture2D(uNoise, vec2(wp.y * .19 + a.r * .22, .31)).r;
    float cracks = smoothstep(.02, .16, abs(b.r - .5));
    diffuseColor.rgb *= (.58 + .55 * strata) * (.66 + .5 * b.g) * mix(.62, 1., cracks);
    float moss = smoothstep(.55, .95, wn.y + .5 * (a.a - .5));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.075,.105,.028), moss * .55);
    h = (.34 * a.g + .10 * b.r + .04 * cracks + .16 * strata) * (1. - smoothstep(.12, .5, fw));`,
  bark: `
    float ang = atan(wn.z, wn.x);
    float f = texture2D(uNoise, vec2(ang * .8, wp.y * .22)).b;
    diffuseColor.rgb *= .45 + .9 * f;
    h = .03 * f;`,
  dirt: `
    vec4 a = texture2D(uNoise, wp.xz * .07), b = texture2D(uNoise, wp.xz * .61), c = texture2D(uNoise, wp.xz * 3.1);
    diffuseColor.rgb *= (.62 + .34 * a.r + .30 * b.g) * (.78 + .44 * c.b);
    h = .05 * b.r + .012 * c.b;`,
  asphalt: `
    vec4 a = texture2D(uNoise, wp.xz * .045), c = texture2D(uNoise, wp.xz * 4.3);
    diffuseColor.rgb *= (.72 + .5 * a.r) * (.80 + .40 * c.b);
    h = .003 * c.b;`,
  hedge: `
    vec4 a = texture2D(uNoise, uv * .5), b = texture2D(uNoise, uv * 2.3);
    diffuseColor.rgb *= .30 + .55 * a.g + .75 * b.b;
    h = .10 * a.g + .05 * b.b;`,
  corrugated: `
    float x = abs(wn.y) > .7 ? wp.x : uv.x;
    float w = .5 + .5 * sin(x * 22.);
    float near = 1. - smoothstep(.03, .13, fw);
    float rust = smoothstep(.60, .84, texture2D(uNoise, uv * .23).g);
    diffuseColor.rgb *= mix(.80, .62 + .38 * w, near) * (.80 + .3 * texture2D(uNoise, uv * .4).r);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.13,.055,.025), rust * .55);
    h = near * .035 * w;`,
  ground: `
    vec3 field = fieldColor(wp.xz);
    vec4 b = texture2D(uNoise, wp.xz * .19), c = texture2D(uNoise, wp.xz * 1.13), d = texture2D(uNoise, wp.xz * 5.7);
    float tuft = .5 * c.g + .5 * d.b;
    diffuseColor.rgb = field * (.50 + .42 * b.r + .62 * tuft);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.135,.098,.058) * (.6 + .7 * d.b), smoothstep(.70, .82, b.g * .55 + c.r * .45));
    h = 2.4 * texture2D(uNoise, wp.xz * .0113).r + .22 * b.r + .05 * c.g + .012 * d.b;`,
};

// Adds world-space detail to a lit material. Only for things that stand still.
export function surface(material, kind = 'plain') {
  if (material.userData.surfaced) return material;
  material.userData.surfaced = true;
  const code = KIND[kind];
  const flat = kind === 'ground' || kind === 'dirt' || kind === 'asphalt';
  material.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, shared);
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', GLSL_SURFACE + 'void main() {')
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
          ${code}
          normal = sfBump(-vViewPosition, normal, h);
          normal = normalize(normal + mat3(viewMatrix) * tilt);
          ${
            flat
              ? `// contact shade beside solid things, and sun shadows past the live shadow map
          vec2 fuv = wp.xz / ${FIELD.toFixed(1)} + .5;
          float contact = texture2D(uField, fuv, 3.4).g * .6 + texture2D(uField, fuv, 4.6).g * .8;
          diffuseColor.rgb *= 1. - .62 * clamp(contact, 0., 1.);
          float r = distance(wp.xz, uShadowAt.xy) / uShadowAt.z;
          farShade = 1. - texture2D(uField, fuv).b * smoothstep(.78, .95, r);
          farShade *= cloudShade(wp.xz);`
              : `// grime and bounce shade where walls meet the ground
          diffuseColor.rgb *= mix(.58, 1., smoothstep(-.1, 1.1, wp.y + .5 * max(wn.y, 0.)));`
          }
        }`,
      )
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directDiffuse *= farShade;');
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
      vertexShader: `varying float wy; void main(){
        vec4 w = vec4(position, 1.);
        #ifdef USE_INSTANCING
          w = instanceMatrix * w;
        #endif
        w = modelMatrix * w; wy = w.y;
        ${body}
        gl_Position = vec4(w.xz / ${(FIELD / 2).toFixed(1)}, 0., 1.);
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
