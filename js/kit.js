import * as THREE from '../vendor/three.module.js';
import { F1, NTU, adoptLand, campus, groundAt } from './place.js';

// Models and photographed materials made in Blender (see art/). Everything is
// loaded once, before the world is built.

const at = (file) => new URL('../assets/' + file + new URL(import.meta.url).search, import.meta.url).href;
const MODELS = ['cars', 'nature', 'place'];
const SURFACES = 'grass dry gravel asphalt rock tile slate plaster brick planks bark concrete metal soil'.split(' ');

const models = new Map();
export const photo = {}; // name -> { c, n } or a plain texture

async function readModels(name) {
  const res = await fetch(at(name + '.bin'));
  if (!res.ok) throw new Error('缺少模型檔 ' + name);
  adopt(await res.arrayBuffer());
}
// registers every model of one file
export function adopt(buf) {
  const size = new DataView(buf).getUint32(4, true);
  const list = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, size)));
  for (const [key, item] of Object.entries(list)) models.set(key, { ...item, buf, base: 8 + size });
}

async function readTexture(name, { srgb = true, repeat = false, mips = true } = {}) {
  const t = await new THREE.TextureLoader().loadAsync(at(name + '.webp'));
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (!mips) {
    t.generateMipmaps = false;
    t.minFilter = THREE.LinearFilter;
  }
  t.anisotropy = 8;
  return t;
}

export async function loadKit(onStep = () => {}) {
  let done = 0;
  const jobs = [
    ...MODELS.map((m) => readModels(m)),
    ...(NTU ? [fetch(at('ntu.json')).then(async (r) => Object.assign(campus, await r.json()))] : []),
    ...(F1 ? [fetch(at('interlagos.bin')).then(async (r) => adoptLand(await r.arrayBuffer()))] : []),
    ...SURFACES.map(async (s) => {
      const [c, n] = await Promise.all([readTexture(s + '_c', { repeat: true }), readTexture(s + '_n', { srgb: false, repeat: true })]);
      photo[s] = { c, n };
    }),
    ...['fir', 'fir_far', 'leaf', 'shrub'].map(async (s) => (photo[s] = await readTexture(s))),
    readTexture('sky', { srgb: false, mips: false }).then((t) => {
      t.wrapS = THREE.RepeatWrapping;
      photo.sky = t;
    }),
  ];
  await Promise.all(jobs.map((j) => j.then(() => onStep(++done / jobs.length))));
}

export const has = (name) => models.has(name);

// Parts of a model as [{ look, geometry }]. Blender's z-up becomes y-up.
const cache = new Map();
export function parts(name) {
  if (cache.has(name)) return cache.get(name);
  const item = models.get(name);
  if (!item) throw new Error('no model ' + name);
  const view = (Type, [offset, count]) => new Type(item.buf, item.base + offset, count);
  const out = item.parts.map((p) => {
    const q = view(Uint16Array, p.p);
    const n = view(Int8Array, p.n);
    const count = q.length / 3;
    const pos = new Float32Array(count * 3);
    const nor = new Int8Array(count * 4);
    for (let i = 0; i < count; i++) {
      const v = [0, 1, 2].map((k) => item.lo[k] + (q[i * 3 + k] / 65535) * item.span[k]);
      pos.set([v[0], v[2], -v[1]], i * 3);
      nor.set([n[i * 3], n[i * 3 + 2], -n[i * 3 + 1]], i * 4);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
    const c = view(Uint8Array, p.c);
    if (p.m === 'look') {
      g.setAttribute('aTone', new THREE.BufferAttribute(c, 4, true));
      g.setAttribute('aLook', new THREE.BufferAttribute(view(Uint8Array, p.s), 4, true));
    } else {
      // shade only; the colour comes from the material
      const shade = new Uint8Array(count * 4);
      for (let i = 0; i < count; i++) shade.set([c[i * 4 + 3], c[i * 4 + 3], c[i * 4 + 3], 255], i * 4);
      g.setAttribute('color', new THREE.BufferAttribute(shade, 4, true));
    }
    if (p.uv) g.setAttribute('uv', new THREE.BufferAttribute(view(Uint16Array, p.uv), 2, true));
    g.setIndex(new THREE.BufferAttribute(view(p.wide ? Uint32Array : Uint16Array, p.i), 1));
    return { look: p.m, geometry: g };
  });
  cache.set(name, out);
  return out;
}

export const env = { value: null }; // reflections of the sky, made at start

// One material for everything painted, metal, glass or rubber. Colour,
// gloss and metalness come with the model; `paint` and `accent` are per copy.
const looks = new Set();
export function lookMaterial(paint = '#ffffff', accent = '#ffffff') {
  const m = new THREE.MeshStandardMaterial({ envMapIntensity: 1 });
  m.userData.raw = true;
  m.envMap = env.value;
  looks.add(m);
  const own = { uPaint: { value: new THREE.Color(paint) }, uAccent: { value: new THREE.Color(accent) }, uBrake: { value: 1 } };
  m.userData.tint = own;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, own);
    sh.vertexShader = sh.vertexShader
      .replace('void main() {', 'attribute vec4 aTone, aLook; varying vec4 vTone, vLook;\nvoid main() {\nvTone = aTone; vLook = aLook;');
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', 'varying vec4 vTone, vLook; uniform vec3 uPaint, uAccent; uniform float uBrake;\nvoid main() {')
      .replace(
        '#include <color_fragment>',
        `diffuseColor.rgb = vTone.rgb * vTone.rgb * (vLook.z > .75 ? uPaint : vLook.z > .25 ? uAccent : vec3(1.));
        #ifdef USE_COLOR
          if (vLook.z > .75) diffuseColor.rgb *= vColor * .8; // paint of this copy
        #endif
        float shade = vTone.a;`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vLook.x;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vLook.y;')
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        reflectedLight.indirectDiffuse *= shade * shade;
        reflectedLight.indirectSpecular *= shade;
        reflectedLight.directDiffuse *= .35 + .65 * shade;`,
      )
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = vTone.rgb * vTone.rgb * vLook.w * 3. * (vTone.r > vTone.g * 2. ? uBrake : 1.);');
  };
  m.customProgramCacheKey = () => 'look';
  return m;
}
export function setReflections(texture) {
  env.value = texture;
  for (const m of looks) m.envMap = texture;
}

// A ready mesh (or group) of a model. materials: { partName: material }.
export function model(name, materials = {}, shadow = true) {
  const g = new THREE.Group();
  for (const p of parts(name)) {
    const m = materials[p.look] ?? materials.any;
    if (!m) continue;
    const mesh = new THREE.Mesh(p.geometry, m);
    mesh.castShadow = mesh.receiveShadow = shadow;
    g.add(mesh);
  }
  return g;
}

// Near and far version of a moving thing.
export function detail(near, far, distance) {
  const l = new THREE.LOD();
  l.addLevel(near, 0);
  l.addLevel(far, distance, 0.08);
  return l;
}

const WHEELS = { road: ['wheel', 1.3, 0.775, 0.35], race: ['gtwheel', 1.45, 0.85, 0.36], formula: ['fwheel', 1.75, 0.8, 0.36] };
// A car pointing along +x. Returns { g, wheels } (wheels turn around z).
export function car(kind, paint, accent, extra = {}) {
  const look = lookMaterial(paint, accent);
  const g = new THREE.Group();
  g.add(detail(model(kind, { look, ...extra }), model(kind + '1', { look, ...extra }), 26));
  const [wheel, wx, wz, wy] = WHEELS[{ gt: 'race', formula: 'formula' }[kind] ?? 'road'];
  const wheels = [];
  for (const sx of [1, -1])
    for (const side of [1, -1]) {
      const spin = new THREE.Group(); // turns around its own z
      const w = detail(model(wheel, { look }), model(wheel + '1', { look }), 14);
      w.rotation.y = side > 0 ? Math.PI : 0;
      spin.add(w);
      spin.position.set(sx * wx, wy, side * wz);
      g.add(spin);
      wheels.push(spin);
    }
  return { g, wheels, look };
}

// ---------- things that stand in large numbers ----------
// Many copies of a few models. Each copy is drawn in the version that suits
// its distance; the sorting is redone when the camera has moved a little.
const m4 = new THREE.Matrix4();
const quat = new THREE.Quaternion();
const up = new THREE.Vector3(0, 1, 0);
const vPos = new THREE.Vector3();
const vScale = new THREE.Vector3();
const WHITE = new THREE.Color(1, 1, 1);
export class Scatter {
  // levels: [{ to: metres, parts: (variant) => [{ geometry, material, shadow }] }]
  constructor(variants, levels) {
    this.variants = variants;
    this.levels = levels;
    this.items = [];
    this.range = 1;
  }
  add(variant, x, y, z, sx, sy, sz, turn = 0, color = null) {
    m4.compose(vPos.set(x, y + groundAt(x, z), z), quat.setFromAxisAngle(up, turn), vScale.set(sx, sy, sz));
    this.items.push({ variant, x, z, m: m4.clone(), color: color && new THREE.Color(color) });
  }
  build(scene) {
    if (!this.items.length) this.levels = [];
    const index = new Map(this.variants.map((v, i) => [v, i]));
    for (const i of this.items) i.variant = index.get(i.variant);
    const per = this.variants.map((_, v) => this.items.filter((i) => i.variant === v).length);
    this.sets = this.levels.map((level) =>
      this.variants.map((name, v) =>
        !per[v]
          ? []
          : level.parts(name).map(({ geometry, material, shadow = true }) => {
              const mesh = new THREE.InstancedMesh(geometry, material, per[v]);
              mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
              mesh.setColorAt(0, new THREE.Color(1, 1, 1));
              mesh.castShadow = shadow;
              mesh.receiveShadow = true;
              mesh.frustumCulled = false;
              if (material.alphaTest > 0) mesh.renderOrder = 1; // leaves after everything solid
              scene.add(mesh);
              return mesh;
            }),
      ),
    );
    this.last = null;
  }
  // everything in one version (used for the top-down shadow map)
  pose(level) {
    this.last = null;
    this.sort(() => level);
  }
  sort(pick) {
    if (!this.levels.length) return;
    // near ones first: what they cover does not have to be shaded again
    if (this.last) {
      for (const it of this.items) it.far = (it.x - this.last.x) ** 2 + (it.z - this.last.z) ** 2;
      this.items.sort((a, b) => a.far - b.far);
    }
    const n = this.levels.map(() => this.variants.map(() => 0));
    for (const it of this.items) {
      const l = pick(it);
      if (l < 0) continue;
      const k = n[l][it.variant]++;
      for (const mesh of this.sets[l][it.variant]) {
        mesh.setMatrixAt(k, it.m);
        mesh.setColorAt(k, it.color ?? WHITE);
      }
    }
    this.sets.forEach((s, l) =>
      s.forEach((meshes, v) => {
        for (const mesh of meshes) {
          mesh.count = n[l][v];
          mesh.visible = n[l][v] > 0;
          mesh.instanceMatrix.needsUpdate = true;
          mesh.instanceColor.needsUpdate = true;
        }
      }),
    );
  }
  update(cam) {
    const p = cam.position;
    const e = cam.matrixWorld.elements;
    const flat = Math.hypot(e[8], e[10]);
    const fx = -e[8] / (flat || 1);
    const fz = -e[10] / (flat || 1);
    if (this.last && this.last.distanceTo(p) < 2.5 && this.steep === flat < 0.75 && this.fx * fx + this.fz * fz > 0.985) return;
    this.last = (this.last ?? new THREE.Vector3()).copy(p);
    this.fx = fx;
    this.fz = fz;
    this.steep = flat < 0.75; // looking far down or up: sideways things come into view
    // Leave out what stands well behind the camera. Within 30 m everything
    // stays, because its shadow can reach into the picture.
    const half = Math.atan(Math.tan((cam.fov * Math.PI) / 360) * Math.max(1, cam.aspect));
    const edge = this.steep ? -1 : Math.cos(Math.min(Math.PI, half * 1.12 + 0.3));
    const limits = this.levels.map((l) => l.to * this.range);
    this.sort((it) => {
      const dx = it.x - p.x;
      const dz = it.z - p.z;
      const away = Math.hypot(dx, dz);
      if (away > 30 && dx * fx + dz * fz < edge * away) return -1;
      const d = Math.hypot(away, it.m.elements[13] - p.y);
      return limits.findIndex((to) => d < to);
    });
  }
}

// ---------- buildings and props ----------
// One shared material for painted parts; parts named "plaster#e2d6bd" get a
// photographed surface in that colour (see surfaces.js).
let common;
export const commonLook = () => (common ??= lookMaterial());
const dressing = new Map();
// lit by daylight bouncing around the room instead of the open sky
const INDOOR = { 'plaster#e9e3d6': 'roomwall', 'plaster#ece7dc': 'roomwall', 'planks#b98d5f': 'roomfloor' };
const dress = (name) => {
  if (!dressing.has(name)) {
    const [kind, color] = name.split('#');
    const m = new THREE.MeshLambertMaterial({ color: '#' + color, vertexColors: true });
    m.userData.surface = INDOOR[name] ?? kind;
    dressing.set(name, m);
  }
  return dressing.get(name);
};
export const dressed = (name) =>
  parts(name).map((p) => ({ geometry: p.geometry, material: p.look === 'look' ? commonLook() : dress(p.look), shadow: true }));

// A building or other single piece.
export function piece(name, x = 0, y = 0, z = 0, turn = 0) {
  const g = new THREE.Group();
  for (const { geometry, material } of dressed(name)) {
    const m = new THREE.Mesh(geometry, material);
    m.castShadow = m.receiveShadow = true;
    g.add(m);
  }
  g.position.set(x, y, z);
  g.rotation.y = turn;
  return g;
}

// Repeated pieces, drawn together. `reach`: metres up to which small things
// are drawn at all.
export class Props {
  constructor() {
    this.sets = new Map();
  }
  place(name, x, y, z, { turn = 0, size = 1, color = null, reach = 1e9, near = 32 } = {}) {
    if (!this.sets.has(name)) {
      const levels = has(name + 'm')
        ? [{ to: near, parts: () => dressed(name) }, { to: reach, parts: () => dressed(name + 'm') }]
        : [{ to: reach, parts: () => dressed(name) }];
      this.sets.set(name, new Scatter([name], levels));
    }
    const [sx, sy, sz] = [size].flat().length === 3 ? size : [size, size, size];
    this.sets.get(name).add(name, x, y, z, sx, sy, sz, turn, color);
  }
  get all() {
    return [...this.sets.values()];
  }
}

// A bar with softly rounded edges, centred on the origin (gates, frames).
const bars = new Map();
export function roundBar(sx, sy, sz, r = 0.035) {
  const key = [sx, sy, sz].map((v) => v.toFixed(3)).join();
  if (!bars.has(key)) {
    const a = sx / 2 - r;
    const b = sy / 2 - r;
    const shape = new THREE.Shape([new THREE.Vector2(-a, -b), new THREE.Vector2(a, -b), new THREE.Vector2(a, b), new THREE.Vector2(-a, b)]);
    const g = new THREE.ExtrudeGeometry(shape, { depth: sz - 2 * r, bevelThickness: r, bevelSize: r, bevelSegments: 3 });
    g.translate(0, 0, -sz / 2 + r);
    // cloth pattern runs along the bar
    const p = g.attributes.position;
    const uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      const long = sx > sy ? p.getX(i) : p.getY(i);
      const wide = sx > sy ? p.getY(i) : p.getX(i);
      uv.setXY(i, long / 0.9, wide / 0.18 + 0.5);
    }
    bars.set(key, g);
  }
  return bars.get(key);
}
