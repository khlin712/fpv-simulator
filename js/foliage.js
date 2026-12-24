import * as THREE from '../vendor/three.module.js';
import { groundAt } from './place.js';
import { Props, Scatter, parts, photo } from './kit.js';
import { GLSL_FIELD, shared } from './surfaces.js';

// Trees, bushes, rocks and live grass. All shapes are generated here.

function seeded(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

// Leaf edges fade over one pixel (spread over the samples of the anti-aliasing)
// instead of being cut hard, so crowns do not sparkle while the camera moves.
export const SOFT_EDGE = `
  float edge = (diffuseColor.a - .4) / max(fwidth(diffuseColor.a), .02) + .5;
  if (edge < .06) discard;`;
export const KEEP_ALPHA = `#include <opaque_fragment>
  gl_FragColor.a = min(edge, 1.);`;
export function leafMaterial(map, tint) {
  const m = new THREE.MeshLambertMaterial({ map, vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.4 });
  m.color.setRGB(...tint);
  m.userData.raw = true;
  m.alphaToCoverage = true;
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <alphatest_fragment>', SOFT_EDGE)
      .replace('#include <opaque_fragment>', KEEP_ALPHA)
      .replace(
        '#include <map_fragment>',
        `vec4 leaf = texture2D(map, vMapUv);
        vec2 px = fwidth(vMapUv * 1024.);
        leaf.a *= 1. + .24 * max(0., log2(max(px.x, px.y))); // keep crowns full when far away
        diffuseColor *= leaf;`,
      )
      .replace(
        '#include <normal_fragment_begin>',
        // both faces share one soft, volume-like normal
        'float faceDirection = 1.; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;',
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
        // leaves let sunlight through: they glow when seen against the sun
        float against = max(0., dot(normalize(vViewPosition), -directionalLights[0].direction));
        reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(1., 1.1, .5) * directionalLights[0].color * (.04 + .12 * pow(against, 3.));
        #endif`,
      );
  };
  m.customProgramCacheKey = () => 'leaf';
  return m;
}

// ---------- trees, bushes and rocks from the model kit ----------
const once = (make) => {
  let v;
  return () => (v ??= make());
};
const bark = once(() => {
  const m = new THREE.MeshLambertMaterial({ color: '#75685a' });
  m.userData.surface = 'bark';
  return m;
});
const fir = once(() => leafMaterial(photo.fir, [0.74, 0.92, 0.8]));
const leaf = once(() => leafMaterial(photo.leaf, [1.15, 1.05, 0.95]));
const shrub = once(() => leafMaterial(photo.shrub, [0.7, 0.8, 0.6]));
const firFar = once(() => leafMaterial(photo.fir_far, [1.2, 1.32, 1.1]));
export const rockMaterial = once(() => {
  const m = new THREE.MeshLambertMaterial({ color: '#b9b2a4' });
  m.userData.surface = 'rock';
  return m;
});
const dress = (name, table, shadow = true) =>
  parts(name).map((p) => ({ geometry: p.geometry, material: table[p.look](), shadow }));

// far firs: two crossed pictures of the same tree
function firCard(k) {
  const g = new THREE.BufferGeometry();
  const pos = [];
  const uv = [];
  const nor = [];
  const idx = [];
  for (const s of [0, 1]) {
    const o = pos.length / 3;
    const u0 = ((k * 2 + s) * 256) / 2048;
    for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      const w = (a - 0.5) * 6;
      pos.push(s ? 0 : w, -1.38 + b * 12, s ? -w : 0);
      uv.push(u0 + a * 0.125, b);
      nor.push(0.1, 0.9, 0.1);
    }
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Array(pos.length).fill(0.8), 3));
  g.setIndex(idx);
  return g;
}

const FIR = { a: [8.77, 2.16], b: [7.81, 1.86], c: [5.79, 1.58] }; // height, reach
// Everything that grows or lies around. Placed while the world is built,
// turned into meshes by build().
export class Nature {
  constructor() {
    const leaves = { leaf, bark, fir, shrub };
    this.firs = new Scatter(['a', 'b', 'c'], [
      { to: 24, parts: (k) => dress('fir_' + k, leaves) },
      { to: 75, parts: (k) => [...dress(`fir_${k}m`, leaves), ...dress(`fir_${k}s`, leaves)] },
      { to: 1e9, parts: (k) => [{ geometry: firCard('abc'.indexOf(k)), material: firFar(), shadow: false }] },
    ]);
    this.crowns = new Scatter(['a', 'b'], [
      { to: 45, parts: (k) => dress('leaf_' + k, leaves) },
      { to: 110, parts: (k) => dress(`leaf_${k}m`, leaves) },
      { to: 1e9, parts: (k) => dress(`leaf_${k}m`, leaves, false) }, // beyond the shadow map
    ]);
    // side boughs of big trees: from afar the main crown is enough
    this.boughs = new Scatter(['a', 'b'], [
      { to: 30, parts: (k) => dress('leaf_' + k, leaves) },
      { to: 65, parts: (k) => dress(`leaf_${k}m`, leaves) },
      { to: 140, parts: (k) => dress(`leaf_${k}m`, leaves, false) },
    ]);
    this.trunks = new Scatter(['a', 'b'], [{ to: 130, parts: (k) => dress('trunk_' + k, leaves) }]);
    this.shrubs = new Scatter(['a', 'b', 'c'], [{ to: 34, parts: (k) => dress('shrub_' + k, leaves) }]);
    // clipped hedges and field crops: many small crowns side by side
    this.crops = new Scatter(['a', 'b'], [
      { to: 16, parts: (k) => dress('leaf_' + k, leaves) },
      { to: 1e9, parts: (k) => dress(`leaf_${k}m`, leaves) },
    ]);
    this.props = new Props();
    this.rocks = new Scatter(['0', '1', '2', '3', '4'], [
      { to: 60, parts: (k) => dress('rock_' + k, { rock: rockMaterial }) },
      { to: 1e9, parts: (k) => dress(`rock_${k}m`, { rock: rockMaterial }) },
    ]);
    this.wild = [this.firs, this.crowns, this.boughs, this.trunks, this.shrubs, this.crops, this.rocks];
  }
  // height, reach and a 0..1 number that picks the tree and its tint
  fir(x, z, height, reach, pick) {
    const k = 'abc'[Math.floor(pick * 2.999)];
    const [h, w] = FIR[k];
    const v = (pick * 37) % 1;
    const s = reach / w;
    this.firs.add(k, x, 0, z, s, height / h, s, pick * 40, new THREE.Color().setHSL(0.2 + v * 0.12, 0.16, 0.74 + 0.2 * v));
  }
  // round crown of the given radius, centred at height y
  broadleaf(x, y, z, radius, pick, color = '#ffffff', flat = 1) {
    this.crowns.add('ab'[Math.round(pick)], x, y, z, radius, radius * flat, radius, pick * 40, color);
  }
  bough(x, y, z, radius, pick, color, flat) {
    this.boughs.add('ab'[Math.round(pick)], x, y, z, radius, radius * flat, radius, pick * 40, color);
  }
  trunk(x, z, height, thick, pick) {
    this.trunks.add('ab'[Math.round(pick)], x, 0, z, thick, height, thick, pick * 40);
  }
  shrub(x, z, s, pick) {
    this.shrubs.add('abc'[Math.floor(pick * 2.999)], x, -0.03, z, s, s, s, pick * 40);
  }
  rock(k, x, y, z, w, h, d, turn = 0) {
    this.rocks.add(String(k % 5), x, y, z, w, h, d, turn);
  }
  crop(x, y, z, sx, sy, sz, pick, color) {
    this.crops.add('ab'[Math.round(pick)], x, y, z, sx, sy, sz, pick * 40, color);
  }
  build(scene) {
    this.all = [...this.wild, ...this.props.all];
    for (const s of this.all) s.build(scene);
  }
  pose() {
    for (const s of this.all) s.pose(Math.min(1, s.levels.length - 1));
  }
  // how far the detailed versions reach (quality setting)
  setRange(range) {
    for (const s of this.all) {
      s.range = range;
      s.last = null;
    }
  }
  update(cam) {
    for (const s of this.all) s.update(cam);
  }
}
// a single near tree for a drill, switched on and off with it
export function standingFir(i, height, reach) {
  const k = 'abc'[i % 3];
  const g = new THREE.Group();
  for (const { geometry, material } of dress('fir_' + k, { bark, fir })) {
    const m = new THREE.Mesh(geometry, material);
    m.castShadow = m.receiveShadow = true;
    g.add(m);
  }
  g.scale.set(reach / FIR[k][1], height / FIR[k][0], reach / FIR[k][1]);
  g.rotation.y = i * 1.9;
  return g;
}
export const rockShape = (k) => parts('rock_' + (k % 5))[0].geometry;

// A small five-petal flower, about 14 cm across, centred on its head.
export function flowerGeometry() {
  const p = [];
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * 6.283;
    const at = (d, r, y) => [Math.cos(a + d) * r, y, Math.sin(a + d) * r];
    p.push(0, 0, 0, ...at(0.45, 0.055, 0.025), ...at(-0.45, 0.055, 0.025));
    p.push(...at(0.45, 0.055, 0.025), ...at(0, 0.08, 0.03), ...at(-0.45, 0.055, 0.025));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.computeVertexNormals();
  return g;
}

// ---------- live grass ----------
// Real blades around the camera. The patch travels with the pilot: each tuft
// wraps to the far side as you pass it, so positions in the world stay fixed.
function grassLayer({ size, count, height, width, blades }) {
  const r = seeded(size * 17 + count);
  const pos = [];
  const up = [];
  const idx = [];
  for (let k = 0; k < blades; k++) {
    const a = r() * 6.283;
    const bx = (r() - 0.5) * 0.34;
    const bz = (r() - 0.5) * 0.34;
    const h = height * (0.55 + 0.45 * r());
    const lean = h * (0.2 + 0.5 * r());
    const w = width * (0.7 + 0.6 * r());
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    const o = pos.length / 3;
    for (const [t, side] of [[0, -1], [0, 1], [0.55, -0.8], [0.55, 0.8], [1, 0]]) {
      pos.push(bx + -dz * w * side + dx * lean * t * t, h * t, bz + dx * w * side + dz * lean * t * t);
      up.push(t);
    }
    idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2, o + 2, o + 3, o + 4);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(up.flatMap(() => [0, 1, 0]), 3));
  g.setAttribute('aUp', new THREE.Float32BufferAttribute(up, 1));
  const at = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) at.set([r() * size, r() * size, r(), r()], i * 4);
  g.setAttribute('aAt', new THREE.InstancedBufferAttribute(at, 4));
  g.setIndex(idx);
  g.instanceCount = count;
  return g;
}

export class Grass {
  constructor(scene) {
    this.scene = scene;
    this.meshes = [];
    this.eye = { value: new THREE.Vector3() };
  }
  set(layers) {
    const old = this.meshes;
    this.meshes = layers.map((l) => {
      const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
      mat.userData.raw = true;
      mat.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, shared, { uEye: this.eye, uSize: { value: l.size } });
        sh.vertexShader = sh.vertexShader
          .replace(
            'void main() {',
            `${GLSL_FIELD}
            attribute vec4 aAt; attribute float aUp;
            uniform vec3 uEye; uniform float uSize;
            varying vec3 vGrass; varying float vSun;
            void main() {`,
          )
          .replace(
            '#include <begin_vertex>',
            `vec2 c = uEye.xz + mod(aAt.xy - uEye.xz, uSize) - .5 * uSize;
            vec2 fuv = fieldUv(c);
            float base = groundAt(c);
            float cover = texture2DLodEXT(uField, fuv, .6).r;
            float far = distance(vec3(c.x, base, c.y), uEye) / (.5 * uSize);
            float grow = (1. - smoothstep(.62, .98, far)) * (1. - smoothstep(.12, .4, cover)) * (1. - cityAt(c));
            vec4 patchy = texture2D(uNoise, c * .06);
            grow *= .55 + .75 * patchy.g;
            float ca = cos(aAt.z * 6.283), sa = sin(aAt.z * 6.283);
            vec3 b = position; b.xz = mat2(ca, sa, -sa, ca) * b.xz;
            b *= grow * (.7 + .6 * aAt.w);
            vec3 transformed = vec3(c.x, base, c.y) + b;
            vGrass = fieldColor(c) * mix(.42, 1.85, aUp) * (.78 + .5 * aAt.w);
            vGrass = mix(vGrass, vGrass.g * vec3(1.45, 1.15, .62), .55 * aUp * step(.66, aAt.z));
            float r = distance(c, uShadowAt.xy) / uShadowAt.z;
            vSun = cloudShade(c) * (1. - texture2DLodEXT(uField, fuv, 0.).b * smoothstep(.78, .95, r));`,
          )
          .replaceAll('texture2DLodEXT', 'textureLod');
        sh.fragmentShader = sh.fragmentShader
          .replace('void main() {', 'varying vec3 vGrass; varying float vSun;\nvoid main() {')
          .replace('#include <color_fragment>', 'diffuseColor.rgb = vGrass;')
          .replace(
            '#include <normal_fragment_begin>',
            'float faceDirection = 1.; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;',
          )
          .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directDiffuse *= vSun;');
      };
      mat.customProgramCacheKey = () => 'grass';
      const m = new THREE.Mesh(grassLayer(l), mat);
      m.frustumCulled = false;
      m.receiveShadow = true;
      m.userData.noBake = true;
      this.scene.add(m);
      return m;
    });
    for (const m of old) {
      this.scene.remove(m);
      m.geometry.dispose();
      m.material.dispose();
    }
  }
  update(cam) {
    this.eye.value.copy(cam.position);
    for (const m of this.meshes) m.visible = cam.position.y - groundAt(cam.position.x, cam.position.z) < 60;
  }
}

// repeatable 0..1 number for a place
export const chance = (x, z, k = 0) => {
  const v = Math.sin(x * 12.9898 + z * 78.233 + k * 37.719) * 43758.5453;
  return v - Math.floor(v);
};
