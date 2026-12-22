import * as THREE from '../vendor/three.module.js';
import { GLSL_FIELD, FIELD, shared } from './surfaces.js';

// Trees, bushes, rocks and live grass. All shapes are generated here.

function seeded(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

function leafCanvas(draw) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  draw(c.getContext('2d'), seeded(91));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.premultiplyAlpha = true; // undone in the shader, so edges never go dark
  t.anisotropy = 4;
  return t;
}

// A spruce branch: twig along +v with side twigs full of needles.
const needles = () =>
  leafCanvas((g, r) => {
    g.lineCap = 'round';
    const line = (x0, y0, x1, y1, w, l) => {
      g.strokeStyle = `hsl(80 6% ${l}%)`;
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x1, y1);
      g.stroke();
    };
    const twig = (x, y, a, len) => {
      for (let d = 0; d < len; d += 2.6) {
        const px = x + Math.cos(a) * d;
        const py = y + Math.sin(a) * d;
        const n = 11 + r() * 9;
        for (const s of [-1, 1]) {
          const b = a + s * (0.65 + r() * 0.5);
          line(px, py, px + Math.cos(b) * n, py + Math.sin(b) * n, 2.4, 48 + r() * 46);
        }
      }
      line(x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, 3, 34);
    };
    twig(128, 252, -Math.PI / 2, 232);
    for (let k = 0; k < 9; k++) {
      const y = 236 - k * 25;
      const len = 104 * (1 - k / 11);
      twig(128, y, -Math.PI / 2 - 0.95, len);
      twig(128, y - 8, -Math.PI / 2 + 0.95, len);
    }
  });

// A cluster of broad leaves.
const leaves = () =>
  leafCanvas((g, r) => {
    for (let i = 0; i < 95; i++) {
      const a = r() * 6.283;
      const d = Math.sqrt(r()) * 100;
      g.save();
      g.translate(128 + Math.cos(a) * d, 128 + Math.sin(a) * d);
      g.rotate(r() * 6.283);
      g.fillStyle = `hsl(75 8% ${46 + r() * 48}%)`;
      g.beginPath();
      g.ellipse(0, 0, 17, 9, 0, 0, 6.283);
      g.fill();
      g.strokeStyle = 'rgba(40,40,30,.35)';
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(-15, 0);
      g.lineTo(15, 0);
      g.stroke();
      g.restore();
    }
  });

function leafMaterial(map) {
  const m = new THREE.MeshLambertMaterial({ map, vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.38 });
  m.userData.raw = true;
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <map_fragment>',
        `vec4 leaf = texture2D(map, vMapUv);
        leaf.rgb /= max(leaf.a, .04);
        vec2 px = fwidth(vMapUv * 256.);
        leaf.a *= 1. + .28 * max(0., log2(max(px.x, px.y))); // keep crowns full when far away
        diffuseColor *= leaf;`,
      )
      .replace(
        '#include <normal_fragment_begin>',
        // both faces share one soft, volume-like normal
        'float faceDirection = 1.; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;',
      );
  };
  m.customProgramCacheKey = () => 'leaf';
  return m;
}

let pineMat, leafMat;
export const pineMaterial = () => (pineMat ??= leafMaterial(needles()));
export const leafyMaterial = () => (leafMat ??= leafMaterial(leaves()));
const tinted = new Map();
// a copy of a foliage material in a fixed colour (for single trees)
export function tintedLeaf(kind, color) {
  const key = kind + color;
  if (!tinted.has(key)) {
    const base = kind === 'pine' ? pineMaterial() : leafyMaterial();
    const m = leafMaterial(base.map);
    m.color.set(color);
    tinted.set(key, m);
  }
  return tinted.get(key);
}

class Builder {
  constructor() {
    Object.assign(this, { p: [], n: [], c: [], uv: [], i: [] });
  }
  vert(p, n, shade, u, v) {
    this.p.push(p.x, p.y, p.z);
    this.n.push(n.x, n.y, n.z);
    this.c.push(shade, shade, shade);
    this.uv.push(u, v);
    return this.p.length / 3 - 1;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.i);
    return g;
  }
}

// Conifer crown filling the unit cone: radius 1 at y = -0.5, tip at y = 0.5.
export function pineCrown() {
  const b = new Builder();
  const r = seeded(5);
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const whorls = 12;
  for (let w = 0; w < whorls; w++) {
    const t = w / whorls;
    const y = -0.42 + t * 0.86;
    const R = Math.max(0.12, 1 - t * 0.95);
    const n = Math.round(9 - t * 4);
    const turn = r() * 6.283;
    for (let k = 0; k < n; k++) {
      const a = turn + ((k + r() * 0.5) / n) * 6.283;
      const len = R * (0.82 + r() * 0.18);
      const out = V(Math.cos(a), 0, Math.sin(a));
      const side = V(-Math.sin(a), 0, Math.cos(a));
      const drop = 0.07 + 0.05 * r();
      const nor = V(out.x * 0.8, 0.65, out.z * 0.8).normalize();
      const at = (f, s, up) =>
        V(0, y - drop * f * f + up, 0)
          .addScaledVector(out, len * f)
          .addScaledVector(side, s);
      const half = len * 0.36 + 0.03;
      const roll = (r() - 0.5) * 0.08;
      // flat fan of needles, bent once so it droops
      const row = [0, 0.5, 1].map((f) => {
        const shade = 0.28 + 0.72 * f;
        return [b.vert(at(f, -half, -roll), nor, shade, 0, f), b.vert(at(f, half, roll), nor, shade, 1, f)];
      });
      for (let j = 0; j < 2; j++) b.i.push(row[j][0], row[j][1], row[j + 1][0], row[j][1], row[j + 1][1], row[j + 1][0]);
      // upright fan so branches also read from the side
      const v = [
        b.vert(at(0, 0, -0.07), nor, 0.22, 0, 0),
        b.vert(at(0, 0, 0.05), nor, 0.3, 1, 0),
        b.vert(at(1, 0, -0.07), nor, 0.8, 0, 1),
        b.vert(at(1, 0, 0.05), nor, 1, 1, 1),
      ];
      b.i.push(v[0], v[1], v[2], v[1], v[3], v[2]);
    }
  }
  // leading shoot
  for (let k = 0; k < 3; k++) {
    const a = (k * Math.PI) / 3;
    const s = V(Math.cos(a) * 0.13, 0, Math.sin(a) * 0.13);
    const up = V(0, 1, 0);
    const v = [
      b.vert(V(-s.x, 0.3, -s.z), up, 0.7, 0, 0),
      b.vert(V(s.x, 0.3, s.z), up, 0.7, 1, 0),
      b.vert(V(-s.x, 0.54, -s.z), up, 1, 0, 1),
      b.vert(V(s.x, 0.54, s.z), up, 1, 1, 1),
    ];
    b.i.push(v[0], v[1], v[2], v[1], v[3], v[2]);
  }
  // dark heart, so daylight does not show straight through the trunk line
  const base = [];
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * 6.283;
    base.push(b.vert(V(Math.cos(a) * 0.36, -0.42, Math.sin(a) * 0.36), V(Math.cos(a), 0.3, Math.sin(a)), 0.16, 0.5, 0.3));
  }
  const tip = b.vert(V(0, 0.36, 0), V(0, 1, 0), 0.3, 0.5, 0.3);
  for (let k = 0; k < 7; k++) b.i.push(base[k], tip, base[(k + 1) % 7]);
  return b.build();
}

// Round crown of leaf clusters inside the unit sphere.
export function leafCrown(cards = 84, seed = 3) {
  const b = new Builder();
  const r = seeded(seed);
  const e = new THREE.Vector3();
  for (let k = 0; k < cards; k++) {
    const y = 1 - (2 * (k + 0.5)) / cards;
    const a = k * 2.39996;
    const s = Math.sqrt(1 - y * y);
    const dir = new THREE.Vector3(Math.cos(a) * s, y, Math.sin(a) * s);
    const depth = 0.5 + 0.28 * r();
    const c = dir.clone().multiplyScalar(depth);
    // tangent frame, tilted at random
    const face = dir.clone().add(e.set(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(1.5)).normalize();
    const u = new THREE.Vector3(-face.z, 0.01, face.x).normalize();
    const v = new THREE.Vector3().crossVectors(face, u);
    const size = 0.36 + 0.12 * r();
    const id = [];
    for (const [i, j] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const p = c.clone().addScaledVector(u, i * size).addScaledVector(v, j * size);
      if (p.length() > 1.04) p.setLength(1.04);
      const shade = Math.min(1, 0.2 + 0.62 * p.length() ** 2 + 0.24 * p.y);
      id.push(b.vert(p, p.clone().normalize().lerp(dir, 0.4).normalize(), Math.max(0.16, shade), (i + 1) / 2, (j + 1) / 2));
    }
    b.i.push(id[0], id[1], id[2], id[1], id[3], id[2]);
  }
  // dark core
  const core = new THREE.IcosahedronGeometry(0.58, 1).attributes.position;
  for (let i = 0; i < core.count; i++) {
    const p = new THREE.Vector3().fromBufferAttribute(core, i);
    b.i.push(b.vert(p, p.clone().normalize(), 0.2 + 0.1 * p.y, 0.5, 0.5));
  }
  return b.build();
}

// Weathered boulder that stays inside the unit sphere (its collider).
export function rockGeometry(seed, detail = 9) {
  const r = seeded(seed * 131 + 7);
  const waves = Array.from({ length: 16 }, (_, i) => {
    const f = 1.6 + i * 0.55;
    return { d: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize().multiplyScalar(f), o: r() * 6.28, a: 1 / f };
  });
  const cuts = Array.from({ length: 16 }, () => ({
    n: new THREE.Vector3(r() - 0.5, (r() - 0.5) * 0.9, r() - 0.5).normalize(),
    d: 0.82 + r() * 0.13,
  }));
  const at = (dir) => {
    let h = 0;
    for (const w of waves) h += w.a * Math.abs(Math.sin(dir.dot(w.d) * 2 + w.o));
    let rad = 0.86 + 0.05 * h;
    for (const c of cuts) {
      const k = dir.dot(c.n);
      if (k > 0.05) rad = Math.min(rad, (c.d / k) * 0.96 + 0.035 * h); // broken, planar faces
    }
    return Math.min(1, rad);
  };
  const g = new THREE.IcosahedronGeometry(1, detail);
  const pos = g.attributes.position;
  const nor = g.attributes.normal;
  const p = new THREE.Vector3();
  const t1 = new THREE.Vector3();
  const t2 = new THREE.Vector3();
  const E = 0.05;
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i).normalize();
    t1.set(-p.z, 0, p.x);
    if (t1.lengthSq() < 1e-4) t1.set(1, 0, 0);
    t1.normalize();
    t2.crossVectors(p, t1);
    const c = p.clone().multiplyScalar(at(p));
    const q1 = p.clone().addScaledVector(t1, E).normalize();
    const q2 = p.clone().addScaledVector(t2, E).normalize();
    q1.multiplyScalar(at(q1)).sub(c);
    q2.multiplyScalar(at(q2)).sub(c);
    const n = q1.cross(q2).normalize();
    if (n.dot(p) < 0) n.negate();
    pos.setXYZ(i, c.x, c.y, c.z);
    nor.setXYZ(i, n.x, n.y, n.z);
  }
  return g;
}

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
    this.wash = { value: new THREE.Vector4(0, 100, 0, 0) }; // aircraft x, y, z, thrust
  }
  set(layers) {
    const old = this.meshes;
    this.meshes = layers.map((l) => {
      const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
      mat.userData.raw = true;
      mat.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, shared, { uEye: this.eye, uWash: this.wash, uSize: { value: l.size } });
        sh.vertexShader = sh.vertexShader
          .replace(
            'void main() {',
            `${GLSL_FIELD}
            attribute vec4 aAt; attribute float aUp;
            uniform vec3 uEye; uniform vec4 uWash; uniform float uSize;
            varying vec3 vGrass; varying float vSun;
            void main() {`,
          )
          .replace(
            '#include <begin_vertex>',
            `vec2 c = uEye.xz + mod(aAt.xy - uEye.xz, uSize) - .5 * uSize;
            vec2 fuv = c / ${FIELD.toFixed(1)} + .5;
            float cover = texture2DLodEXT(uField, fuv, .6).r;
            float far = distance(vec3(c.x, 0., c.y), uEye) / (.5 * uSize);
            float grow = (1. - smoothstep(.62, .98, far)) * (1. - smoothstep(.12, .4, cover));
            vec4 patchy = texture2D(uNoise, c * .06);
            grow *= .55 + .75 * patchy.g;
            float ca = cos(aAt.z * 6.283), sa = sin(aAt.z * 6.283);
            vec3 b = position; b.xz = mat2(ca, sa, -sa, ca) * b.xz;
            b *= grow * (.7 + .6 * aAt.w);
            // breeze, and the downwash of a low aircraft
            float gust = texture2D(uNoise, c * .011 + uTime * .035).r - .35;
            vec2 push = vec2(.8, .5) * gust * .10 + .012 * vec2(sin(uTime * 5. + aAt.z * 40.), cos(uTime * 4.3 + aAt.w * 40.));
            vec2 away = c - uWash.xz; float d = length(away);
            float low = uWash.w * exp(-uWash.y * .8) * exp(-d * d * .35);
            push += (away / max(d, .1)) * low * .16;
            b.xz += push * aUp * aUp * step(.02, grow);
            b.y *= 1. - .55 * clamp(low, 0., 1.);
            vec3 transformed = vec3(c.x, 0., c.y) + b;
            vGrass = fieldColor(c) * mix(.42, 1.85, aUp) * (.78 + .5 * aAt.w);
            vGrass = mix(vGrass, vGrass.g * vec3(1.25, 1.02, .42), .45 * aUp * step(.78, aAt.z));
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
  update(cam, craft, thrust) {
    this.eye.value.copy(cam.position);
    if (craft) this.wash.value.set(craft.x, craft.y, craft.z, thrust);
    for (const m of this.meshes) m.visible = cam.position.y < 60;
  }
}
