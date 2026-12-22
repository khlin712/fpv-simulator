import { skyline } from './landscape.js';
import * as THREE from '../vendor/three.module.js';
import { shared, SUN } from './surfaces.js';
import { flowerGeometry, leafCrown, leafyMaterial, rockGeometry } from './foliage.js';

// Extra scenery around the practice field. Everything solid registers a
// collider on the world (boxes, cylinders, spheres, wire segments, water).
// Returns an update(dt, t) function for the moving parts.

const ROAD_Z = 75;
const LINE_Z = 90;
const LAKE = { x: -78, z: 12, r: 22 };
const FARM = { x: -100, z: -70 };
const WINDMILL = { x: 112, z: -28 };

function canvasTex(w, h, draw, repeat) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  return t;
}

export function wallTexture(base) {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = base;
    g.fillRect(0, 0, w, h);
    // two rows of windows
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 3; col++) {
        const x = 30 + col * 75;
        const y = 40 + row * 110;
        g.fillStyle = '#3d4a5c';
        g.fillRect(x, y, 46, 56);
        g.fillStyle = 'rgba(180,210,240,0.55)';
        g.fillRect(x + 4, y + 4, 18, 22);
        g.fillStyle = '#f2f2f2';
        g.fillRect(x - 3, y + 56, 52, 5);
      }
    }
  });
}

function roadTexture() {
  return canvasTex(256, 64, (g, w, h) => {
    g.fillStyle = '#3b3e43';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 400; i++) {
      g.fillStyle = `rgba(255,255,255,${Math.random() * 0.06})`;
      g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
    }
    g.fillStyle = '#f5d33c';
    g.fillRect(0, h / 2 - 2, w * 0.55, 4); // dashed centre line
    g.fillStyle = '#e8e8e8';
    g.fillRect(0, 3, w, 3);
    g.fillRect(0, h - 6, w, 3);
  }, [60, 1]);
}

// Gable-roofed house: walls + triangular roof prism
function house(world, x, z, w, d, h, rot, wallColor, roofColor) {
  const g = new THREE.Group();
  const wallMat = kind(new THREE.MeshLambertMaterial({ map: wallTexture(wallColor) }), 'siding');
  const walls = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
  walls.position.y = h / 2;
  g.add(walls);
  const rh = Math.min(w, d) * 0.45;
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2 - 0.4, 0);
  shape.lineTo(w / 2 + 0.4, 0);
  shape.lineTo(0, rh);
  shape.closePath();
  const roofGeo = new THREE.ExtrudeGeometry(shape, { depth: d + 0.8, bevelEnabled: false });
  roofGeo.translate(0, 0, -(d + 0.8) / 2);
  const roof = new THREE.Mesh(roofGeo, [kind(new THREE.MeshLambertMaterial({ color: wallColor }), 'siding'), kind(new THREE.MeshLambertMaterial({ color: roofColor }), 'tile')]);
  roof.position.y = h;
  g.add(roof);
  // door + chimney
  const door = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 2.1), new THREE.MeshLambertMaterial({ color: '#5a3b24' }));
  door.position.set(0, 1.05, d / 2 + 0.01);
  g.add(door);
  const chim = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.6, 0.7), new THREE.MeshLambertMaterial({ color: '#8a5a44' }));
  chim.position.set(w * 0.25, h + rh * 0.6, 0);
  g.add(chim);
  g.position.set(x, 0, z);
  g.rotation.y = rot;
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  world.scene.add(g);
  windowFrames(world.scene, w, h, d, x, z, rot);
  // colliders: walls as an AABB of the rotated footprint, roof as stacked boxes
  const c = Math.abs(Math.cos(rot));
  const s = Math.abs(Math.sin(rot));
  const hx = (w / 2) * c + (d / 2) * s + 0.1;
  const hz = (w / 2) * s + (d / 2) * c + 0.1;
  world.boxes.push({ min: new THREE.Vector3(x - hx, 0, z - hz), max: new THREE.Vector3(x + hx, h, z + hz) });
  for (let k = 0; k < 3; k++) {
    const f = 1 - (k + 0.5) / 3;
    const y0 = h + (rh * k) / 3;
    world.boxes.push({ min: new THREE.Vector3(x - hx * f, y0, z - hz * (s > c ? f : 1)), max: new THREE.Vector3(x + hx * f, y0 + rh / 3, z + hz * (s > c ? f : 1)) });
  }
  world.zones.push({ x, z, r: Math.max(w, d) * 0.8 + 2 });
}

// A wall from (x0..x1 along its axis) with rectangular openings. Each solid
// piece is a box mesh plus an axis-aligned collider. axis 'x': the wall runs
// along x at z = c; axis 'z': along z at x = c. holes: [{a0, a1, y0, y1}].
function wallWithHoles(world, group, ox, oz, axis, c, a0, a1, h, t, holes, mat) {
  const pieces = [];
  // split the run into columns at hole edges
  const cuts = [a0, a1];
  for (const hl of holes) cuts.push(hl.a0, hl.a1);
  const xs = [...new Set(cuts)].sort((p, q) => p - q);
  for (let i = 0; i < xs.length - 1; i++) {
    const u0 = xs[i];
    const u1 = xs[i + 1];
    const mid = (u0 + u1) / 2;
    const hole = holes.find((hl) => mid > hl.a0 && mid < hl.a1);
    if (!hole) pieces.push([u0, u1, 0, h]);
    else {
      if (hole.y0 > 0) pieces.push([u0, u1, 0, hole.y0]);
      if (hole.y1 < h) pieces.push([u0, u1, hole.y1, h]);
    }
  }
  for (const [u0, u1, y0, y1] of pieces) {
    const len = u1 - u0;
    const m = new THREE.Mesh(axis === 'x' ? new THREE.BoxGeometry(len, y1 - y0, t) : new THREE.BoxGeometry(t, y1 - y0, len), mat);
    const cx = axis === 'x' ? (u0 + u1) / 2 : c;
    const cz = axis === 'x' ? c : (u0 + u1) / 2;
    m.position.set(cx, (y0 + y1) / 2, cz);
    m.castShadow = m.receiveShadow = true;
    group.add(m);
    const hx = axis === 'x' ? len / 2 : t / 2;
    const hz = axis === 'x' ? t / 2 : len / 2;
    world.boxes.push({
      min: new THREE.Vector3(ox + cx - hx, y0, oz + cz - hz),
      max: new THREE.Vector3(ox + cx + hx, y1, oz + cz + hz),
    });
  }
}

// A house you can fly into: hollow walls with an open window on each side
// and an open front door, furnished inside. Axis-aligned so the colliders
// match the walls exactly.
function openHouse(world, x, z, w, d, h, wallColor, roofColor) {
  const g = new THREE.Group();
  const t = 0.22;
  const wallMat = kind(new THREE.MeshLambertMaterial({ color: wallColor }), 'siding');
  const trimMat = new THREE.MeshLambertMaterial({ color: '#f4f1ea' });
  const winW = 1.4;
  const winY0 = Math.min(1.0, h - 1.6);
  const winY1 = winY0 + 1.1;
  // front (+z): door on the left, window on the right; back (-z): two windows
  const front = [
    { a0: -w / 4 - 0.55, a1: -w / 4 + 0.55, y0: 0, y1: 2.1 },
    { a0: w / 4 - winW / 2, a1: w / 4 + winW / 2, y0: winY0, y1: winY1 },
  ];
  const back = [
    { a0: -w / 4 - winW / 2, a1: -w / 4 + winW / 2, y0: winY0, y1: winY1 },
    { a0: w / 4 - winW / 2, a1: w / 4 + winW / 2, y0: winY0, y1: winY1 },
  ];
  const side = [{ a0: -winW / 2, a1: winW / 2, y0: winY0, y1: winY1 }];
  wallWithHoles(world, g, x, z, 'x', d / 2 - t / 2, -w / 2, w / 2, h, t, front, wallMat);
  wallWithHoles(world, g, x, z, 'x', -d / 2 + t / 2, -w / 2, w / 2, h, t, back, wallMat);
  wallWithHoles(world, g, x, z, 'z', -w / 2 + t / 2, -d / 2 + t, d / 2 - t, h, t, side, wallMat);
  wallWithHoles(world, g, x, z, 'z', w / 2 - t / 2, -d / 2 + t, d / 2 - t, h, t, side, wallMat);
  // window frames and sills
  const frames = [];
  for (const hl of front.slice(1)) frames.push(['x', d / 2, hl]);
  for (const hl of back) frames.push(['x', -d / 2, hl]);
  frames.push(['z', -w / 2, side[0]], ['z', w / 2, side[0]]);
  for (const [axis, c, hl] of frames) {
    const sill = new THREE.Mesh(axis === 'x' ? new THREE.BoxGeometry(winW + 0.3, 0.08, t + 0.16) : new THREE.BoxGeometry(t + 0.16, 0.08, winW + 0.3), trimMat);
    const mid = (hl.a0 + hl.a1) / 2;
    // offset 1 cm from the wall's cut faces so the surfaces never coincide (z-fighting)
    sill.position.set(axis === 'x' ? mid : c, hl.y0 - 0.01, axis === 'x' ? c : mid);
    sill.castShadow = sill.receiveShadow = true;
    g.add(sill);
    const head = sill.clone();
    head.position.y = hl.y1 + 0.01;
    g.add(head);
    // side casings, just outside the opening so the way through stays clear
    for (const e of [hl.a0 - 0.07, hl.a1 + 0.07]) {
      const tall = hl.y1 - hl.y0;
      const casing = new THREE.Mesh(axis === 'x' ? new THREE.BoxGeometry(0.12, tall, t + 0.1) : new THREE.BoxGeometry(t + 0.1, tall, 0.12), trimMat);
      casing.position.set(axis === 'x' ? e : c, (hl.y0 + hl.y1) / 2, axis === 'x' ? c : e);
      casing.castShadow = casing.receiveShadow = true;
      g.add(casing);
    }
  }
  // inside: wooden floor, ceiling, table, shelf, rug
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(w - 2 * t, d - 2 * t), new THREE.MeshLambertMaterial({ color: '#a77b52', polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.02;
  floor.receiveShadow = true;
  g.add(floor);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshLambertMaterial({ color: '#efe9df', side: THREE.DoubleSide }));
  ceil.rotation.x = Math.PI / 2;
  ceil.position.y = h - 0.02;
  g.add(ceil);
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.5), new THREE.MeshLambertMaterial({ color: '#b5443a', polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12 }));
  rug.rotation.x = -Math.PI / 2;
  rug.position.set(0, 0.03, 0.4);
  g.add(rug);
  const furn = new THREE.MeshLambertMaterial({ color: '#6e4a2e' });
  const addBox = (cx, y0, cz, sx, sy, sz, mat = furn) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
    m.position.set(cx, y0 + sy / 2, cz);
    m.castShadow = m.receiveShadow = true;
    g.add(m);
    world.boxes.push({ min: new THREE.Vector3(x + cx - sx / 2, y0, z + cz - sz / 2), max: new THREE.Vector3(x + cx + sx / 2, y0 + sy, z + cz + sz / 2) });
  };
  addBox(w * 0.18, 0, -0.2, 1.4, 0.75, 0.8); // table
  addBox(-w / 2 + t + 0.25, 0, -d / 4, 0.4, 1.8, 1.2); // shelf against the left wall
  addBox(w / 2 - t - 0.5, 0, -d / 2 + t + 0.5, 0.9, 0.5, 0.9, new THREE.MeshLambertMaterial({ color: '#5b6f8a' })); // armchair seat
  // roof (solid) and chimney
  const rh = Math.min(w, d) * 0.45;
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2 - 0.4, 0);
  shape.lineTo(w / 2 + 0.4, 0);
  shape.lineTo(0, rh);
  shape.closePath();
  const roofGeo = new THREE.ExtrudeGeometry(shape, { depth: d + 0.8, bevelEnabled: false });
  roofGeo.translate(0, 0, -(d + 0.8) / 2);
  const roof = new THREE.Mesh(roofGeo, [kind(new THREE.MeshLambertMaterial({ color: wallColor }), 'siding'), kind(new THREE.MeshLambertMaterial({ color: roofColor }), 'tile')]);
  roof.position.y = h;
  roof.castShadow = roof.receiveShadow = true;
  g.add(roof);
  // corner boards
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.2, h, 0.2), trimMat);
      post.position.set(sx * (w / 2 - 0.07), h / 2, sz * (d / 2 - 0.07));
      post.castShadow = post.receiveShadow = true;
      g.add(post);
    }
  const chim = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.6, 0.7), new THREE.MeshLambertMaterial({ color: '#8a5a44' }));
  chim.position.set(w * 0.25, h + rh * 0.6, 0);
  chim.castShadow = chim.receiveShadow = true;
  g.add(chim);
  g.position.set(x, 0, z);
  world.scene.add(g);
  for (let k = 0; k < 3; k++) {
    const f = 1 - (k + 0.5) / 3;
    const y0 = h + (rh * k) / 3;
    world.boxes.push({ min: new THREE.Vector3(x - (w / 2 + 0.4) * f, y0, z - d / 2 - 0.4), max: new THREE.Vector3(x + (w / 2 + 0.4) * f, y0 + rh / 3, z + d / 2 + 0.4) });
  }
  world.zones.push({ x, z, r: Math.max(w, d) * 0.8 + 2 });
}

// Sedan body from two side profiles (nose towards +x): painted shell with
// rounded edges, glasshouse and lights.
export const profile = (pts, width, bevel) => {
  const shape = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: width - 2 * bevel, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3 });
  g.translate(0, 0, -width / 2 + bevel);
  return g;
};
let carParts;
export function carBody(g, paint) {
  carParts ??= {
    shell: profile([[-2.0, 0.42], [2.0, 0.42], [2.03, 0.72], [1.85, 0.88], [0.95, 1.0], [-1.45, 1.03], [-2.0, 0.95]], 1.78, 0.08),
    glass: profile([[1.0, 0.98], [0.3, 1.5], [-0.95, 1.52], [-1.55, 1.0]], 1.56, 0.1),
    roof: profile([[0.26, 1.54], [0.2, 1.6], [-0.88, 1.62], [-0.95, 1.56]], 1.4, 0.06),
    lamp: new THREE.BoxGeometry(0.08, 0.14, 0.36),
    glassMat: new THREE.MeshPhongMaterial({ color: '#10161d', shininess: 160, specular: '#9fb6cc' }),
    head: new THREE.MeshLambertMaterial({ color: '#f4f6f2', emissive: '#55534a' }),
    tail: new THREE.MeshLambertMaterial({ color: '#b3121a', emissive: '#3a0205' }),
  };
  const c = carParts;
  g.add(new THREE.Mesh(c.shell, paint), new THREE.Mesh(c.glass, c.glassMat), new THREE.Mesh(c.roof, paint));
  for (const s of [-1, 1]) {
    const h = new THREE.Mesh(c.lamp, c.head);
    h.position.set(2.08, 0.72, s * 0.6);
    const t = new THREE.Mesh(c.lamp, c.tail);
    t.position.set(-2.06, 0.8, s * 0.62);
    g.add(h, t);
  }
}

// Real frames around the windows painted by wallTexture(), so they catch
// light and cast shadows.
let trim;
export function windowFrames(scene, w, h, d, x, z, rot) {
  trim ??= new THREE.MeshLambertMaterial({ color: '#e9e6de' });
  const list = [];
  const depth = 0.16;
  for (const [span, off, ry] of [[w, d / 2, 0], [w, d / 2, Math.PI], [d, w / 2, Math.PI / 2], [d, w / 2, -Math.PI / 2]])
    for (let row = 0; row < 2; row++)
      for (let col = 0; col < 3; col++) {
        const cx = ((30 + col * 75 + 23) / 256 - 0.5) * span;
        const cy = (1 - (40 + row * 110 + 28) / 256) * h;
        const ww = (46 / 256) * span;
        const wh = (56 / 256) * h;
        list.push([ry, cx, cy + wh / 2 + 0.05, off, ww + 0.3, 0.12, depth]);
        list.push([ry, cx, cy - wh / 2 - 0.05, off, ww + 0.36, 0.1, depth * 1.5]);
        for (const s of [-1, 1]) list.push([ry, cx + s * (ww / 2 + 0.04), cy, off, 0.1, wh, depth]);
        list.push([ry, cx, cy, off, 0.05, wh, depth * 0.5]);
      }
  const m = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), trim, list.length);
  const o = new THREE.Object3D();
  list.forEach(([ry, cx, cy, off, sx, sy, sz], i) => {
    o.position.set(cx, cy, off).applyAxisAngle(new THREE.Vector3(0, 1, 0), ry);
    o.rotation.y = ry;
    o.scale.set(sx, sy, sz);
    o.updateMatrix();
    m.setMatrixAt(i, o.matrix);
  });
  m.position.set(x, 0, z);
  m.rotation.y = rot;
  m.castShadow = m.receiveShadow = true;
  scene.add(m);
}

// ripples, sky reflection that grows at grazing angles, and sun glitter
export function watery(material) {
  material.onBeforeCompile = (sh) => {
  Object.assign(sh.uniforms, shared, { uSun: { value: SUN } });
  sh.fragmentShader = sh.fragmentShader
    .replace('void main() {', 'uniform sampler2D uNoise; uniform float uTime; uniform vec3 uSun;\nvoid main() {')
    .replace(
      '#include <opaque_fragment>',
      `{
        vec3 wp = cameraPosition - vViewPosition * mat3(viewMatrix);
        vec3 eye = normalize(cameraPosition - wp);
        vec2 q = wp.xz;
        vec3 a = texture2D(uNoise, q * .10 + uTime * vec2(.010, .006)).rga;
        vec3 b = texture2D(uNoise, q * .31 - uTime * vec2(.013, .019)).gbr;
        float calm = 1. / (1. + .02 * length(cameraPosition - wp));
        vec3 n = normalize(vec3((a.x - .5) * .10 + (b.x - .5) * .09 * calm, 1., (a.z - .5) * .10 + (b.z - .5) * .09 * calm));
        float f = .03 + .97 * pow(1. - max(dot(n, eye), 0.), 5.);
        vec3 up = reflect(-eye, n);
        vec3 sky = mix(vec3(.45,.60,.76), vec3(.10,.26,.56), smoothstep(0., .6, up.y));
        // dark band where the far bank is mirrored
        sky = mix(vec3(.035,.055,.03), sky, smoothstep(.03, .16, up.y + (b.y - .5) * .08));
        outgoingLight = mix(outgoingLight * .55, sky, f) + vec3(7.,6.2,4.8) * pow(max(dot(up, uSun), 0.), 420.);
      }
      #include <opaque_fragment>`,
    );
  };
  material.customProgramCacheKey = () => 'water';
  return material;
}

const kind = (material, name) => {
  material.userData.surface = name;
  return material;
};

export function buildScenery(world, rng) {
  const scene = world.scene;
  const r = rng;
  const updaters = [];

  updaters.push(skyline(scene));
  // Keep the existing course seed after replacing 40 clouds and 46 peaks.
  for (let i = 0; i < 40 * 4 + 46 * 5; i++) r();

  // ---------- lake with a wooden pier ----------
  // The lake has its own random sequence; the shared one advances exactly as
  // the old lake did (260 reeds × 2) so every other placement stays put.
  for (let i = 0; i < 520; i++) r();
  let lakeSeed = 77;
  const lr = () => {
    lakeSeed = (lakeSeed * 16807) % 2147483647;
    return lakeSeed / 2147483647;
  };
  // Irregular shoreline: radius varies a little around the circle.
  const shoreR = (a) => LAKE.r + 0.9 * Math.sin(3 * a + 0.7) + 0.6 * Math.sin(5 * a + 2.1) + 0.4 * Math.sin(9 * a);
  const lakeShape = (grow, segs = 96) => {
    const shape = new THREE.Shape();
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const rr = shoreR(a) + grow;
      if (i === 0) shape.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
      else shape.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    return shape;
  };
  // water: lighter and greener at the edge, deep blue in the middle
  const waterGeo = new THREE.ShapeGeometry(lakeShape(0), 96);
  {
    const pos = waterGeo.attributes.position;
    const colors = [];
    const edge = new THREE.Color('#5f9fa6');
    const deep = new THREE.Color('#24557d');
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const d = Math.hypot(pos.getX(i), pos.getY(i)) / LAKE.r;
      c.copy(edge).lerp(deep, THREE.MathUtils.smoothstep(d, 1, 0.35));
      colors.push(c.r, c.g, c.b);
    }
    // ShapeGeometry only has outline vertices, so add a centre fan for the gradient
    waterGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  }
  const fan = new THREE.CircleGeometry(LAKE.r - 0.5, 96, 0, Math.PI * 2);
  {
    const pos = fan.attributes.position;
    const colors = [];
    const edge = new THREE.Color('#5f9fa6');
    const deep = new THREE.Color('#24557d');
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const d = Math.hypot(pos.getX(i), pos.getY(i)) / LAKE.r;
      c.copy(deep).lerp(edge, THREE.MathUtils.smoothstep(d, 0.3, 1));
      colors.push(c.r, c.g, c.b);
    }
    fan.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  }
  const waterMat = new THREE.MeshPhongMaterial({
    vertexColors: true,
    shininess: 120,
    specular: '#e6f4ff',
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -6,
  });
  watery(waterMat);
  const fanMat = waterMat.clone();
  watery(fanMat);
  fanMat.polygonOffsetFactor = -4;
  fanMat.polygonOffsetUnits = -8;
  const water = new THREE.Mesh(waterGeo, waterMat);
  const deepWater = new THREE.Mesh(fan, fanMat);
  for (const m of [water, deepWater]) {
    m.rotation.x = -Math.PI / 2;
    m.position.set(LAKE.x, 0.03, LAKE.z);
    m.receiveShadow = true;
    scene.add(m);
  }
  // muddy shallows then a sandy beach, both following the shoreline
  for (const [grow, color, layer] of [
    [2.6, '#b9a57a', 1],
    [0.8, '#8e8258', 2],
  ]) {
    const band = new THREE.Mesh(
      new THREE.ShapeGeometry(lakeShape(grow), 96),
      new THREE.MeshLambertMaterial({ color, polygonOffset: true, polygonOffsetFactor: -layer, polygonOffsetUnits: -2 * layer }),
    );
    band.rotation.x = -Math.PI / 2;
    band.position.set(LAKE.x, 0.02, LAKE.z);
    band.receiveShadow = true;
    scene.add(band);
  }
  world.water.push({ x: LAKE.x, z: LAKE.z, r: LAKE.r });
  world.zones.push({ x: LAKE.x, z: LAKE.z, r: LAKE.r + 5 });
  // lily pads in the calm corner
  {
    const pads = new THREE.InstancedMesh(
      new THREE.CircleGeometry(0.45, 12, 0.3, Math.PI * 2 - 0.6),
      new THREE.MeshLambertMaterial({ color: '#4f8a3a', side: THREE.DoubleSide }),
      40,
    );
    const m4 = new THREE.Matrix4();
    const q4 = new THREE.Quaternion();
    for (let i = 0; i < 40; i++) {
      const a = -2.2 + lr() * 0.9;
      const d = LAKE.r - 3 - lr() * 5;
      const s4 = 0.6 + lr() * 0.7;
      q4.setFromEuler(new THREE.Euler(-Math.PI / 2, 0, lr() * 6));
      m4.compose(new THREE.Vector3(LAKE.x + Math.cos(a) * d, 0.05, LAKE.z + Math.sin(a) * d), q4, new THREE.Vector3(s4, s4, s4));
      pads.setMatrixAt(i, m4);
    }
    scene.add(pads);
  }

  const wood = new THREE.MeshLambertMaterial({ color: '#8a6a45' });
  const pierLen = 16;
  const pier = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.25, pierLen), wood);
  const px = LAKE.x + 14;
  const pz = LAKE.z + LAKE.r - pierLen / 2 + 2;
  pier.position.set(px, 0.6, pz);
  pier.castShadow = pier.receiveShadow = true;
  scene.add(pier);
  world.boxes.push({ min: new THREE.Vector3(px - 1.2, 0, pz - pierLen / 2), max: new THREE.Vector3(px + 1.2, 0.73, pz + pierLen / 2) });
  for (let k = 0; k < 5; k++) {
    for (const sx of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 1.6, 6), wood);
      post.position.set(px + sx * 1.1, 0.5, pz - pierLen / 2 + 1 + k * 3.5);
      scene.add(post);
    }
  }
  // a little rowboat: pointed bow, white hull, wooden inside, two oars
  const boat = new THREE.Group();
  boat.userData.moving = true;
  {
    const outline = new THREE.Shape();
    outline.moveTo(0, 1.9);
    outline.quadraticCurveTo(0.75, 0.9, 0.7, -0.6);
    outline.quadraticCurveTo(0.65, -1.7, 0, -1.75);
    outline.quadraticCurveTo(-0.65, -1.7, -0.7, -0.6);
    outline.quadraticCurveTo(-0.75, 0.9, 0, 1.9);
    const hullGeo = new THREE.ExtrudeGeometry(outline, { depth: 0.55, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.06, bevelSegments: 2 });
    hullGeo.rotateX(Math.PI / 2);
    const hull = new THREE.Mesh(hullGeo, new THREE.MeshLambertMaterial({ color: '#f2f2ee' }));
    hull.position.y = 0.55;
    hull.castShadow = true;
    boat.add(hull);
    const stripe = new THREE.Mesh(hullGeo, new THREE.MeshLambertMaterial({ color: '#1f5fa8' }));
    stripe.scale.set(1.01, 0.18, 1.01);
    stripe.position.y = 0.47;
    boat.add(stripe);
    const inner = new THREE.Mesh(new THREE.ShapeGeometry(outline), wood);
    inner.rotation.x = -Math.PI / 2;
    inner.scale.set(0.85, 0.85, 1);
    inner.position.y = 0.2;
    boat.add(inner);
    for (const z of [-0.7, 0.4]) {
      const seat = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.08, 0.32), wood);
      seat.position.set(0, 0.42, z);
      boat.add(seat);
    }
    for (const sx of [-1, 1]) {
      const oar = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.4, 6), wood);
      oar.rotation.z = sx * 1.25;
      oar.rotation.y = 0.35 * sx;
      oar.position.set(sx * 1.2, 0.35, -0.1);
      boat.add(oar);
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.18, 0.5), wood);
      blade.position.set(sx * 2.3, 0.0, -0.45);
      boat.add(blade);
    }
  }
  boat.position.set(LAKE.x - 6, 0, LAKE.z - 4);
  scene.add(boat);
  updaters.push((dt, t) => {
    boat.position.y = Math.sin(t * 1.3) * 0.05;
    boat.rotation.z = Math.sin(t * 1.1) * 0.04;
    boat.rotation.y = 0.6 + Math.sin(t * 0.2) * 0.2;
  });
  world.boxes.push({
    min: new THREE.Vector3(boat.position.x - 1.6, 0, boat.position.z - 1.9),
    max: new THREE.Vector3(boat.position.x + 1.6, 0.7, boat.position.z + 1.9),
  });
  // reeds in clumps along the shore, different heights and shades
  const reedGeo = new THREE.ConeGeometry(0.05, 1, 4);
  reedGeo.translate(0, 0.5, 0);
  const reeds = new THREE.InstancedMesh(reedGeo, new THREE.MeshLambertMaterial({ color: '#ffffff' }), 420);
  const mm = new THREE.Matrix4();
  {
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const c = new THREE.Color();
    let n = 0;
    for (let clump = 0; clump < 14; clump++) {
      const a0 = lr() * Math.PI * 2;
      const size = 10 + Math.floor(lr() * 30);
      for (let k = 0; k < size && n < 420; k++, n++) {
        const a = a0 + (lr() - 0.5) * 0.35;
        const d = shoreR(a) - 1.5 + lr() * 2.5;
        const h = 0.8 + lr() * 1.1;
        const rx = LAKE.x + Math.cos(a) * d;
        const rz = LAKE.z + Math.sin(a) * d;
        const underPier = Math.abs(rx - px) < 1.7 && Math.abs(rz - pz) < pierLen / 2 + 0.5;
        q.setFromEuler(e.set((lr() - 0.5) * 0.35, 0, (lr() - 0.5) * 0.35));
        mm.compose(new THREE.Vector3(rx, 0, rz), q, new THREE.Vector3(1, underPier ? 0 : h, 1));
        reeds.setMatrixAt(n, mm);
        reeds.setColorAt(n, c.setHSL(0.18 + lr() * 0.07, 0.45, 0.3 + lr() * 0.15));
      }
    }
    reeds.count = n;
  }
  reeds.castShadow = reeds.receiveShadow = true;
  scene.add(reeds);

  // ---------- road, cars, street lights ----------
  const road = new THREE.Mesh(new THREE.PlaneGeometry(380, 7), kind(new THREE.MeshLambertMaterial({ map: roadTexture(), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }), 'asphalt'));
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, 0.015, ROAD_Z);
  road.receiveShadow = true;
  scene.add(road);
  world.rects.push({ x0: -200, x1: 200, z0: ROAD_Z - 6, z1: ROAD_Z + 6 });

  const carColors = ['#d64541', '#2e86de', '#f5f6fa', '#27ae60', '#f39c12', '#34495e', '#8e44ad'];
  const cars = [];
  for (let i = 0; i < 8; i++) {
    const g = new THREE.Group();
    g.userData.moving = true;
    const col = new THREE.MeshPhongMaterial({ color: carColors[i % carColors.length], shininess: 60 });
    carBody(g, col);
    const wheelGeo = new THREE.CylinderGeometry(0.35, 0.35, 0.3, 12);
    const wheelMat = new THREE.MeshLambertMaterial({ color: '#111' });
    for (const [wx, wz] of [[1.3, 0.85], [-1.3, 0.85], [1.3, -0.85], [-1.3, -0.85]]) {
      const wh = new THREE.Mesh(wheelGeo, wheelMat);
      wh.rotation.x = Math.PI / 2;
      wh.position.set(wx, 0.35, wz);
      g.add(wh);
    }
    g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    const lane = i % 2 === 0 ? 1 : -1; // +1 drives +x on the near lane
    const car = { g, lane, x: -180 + r() * 360, speed: 10 + r() * 6, box: { min: new THREE.Vector3(), max: new THREE.Vector3() } };
    g.rotation.y = lane > 0 ? 0 : Math.PI;
    scene.add(g);
    world.dynamicBoxes.push(car.box);
    cars.push(car);
  }
  updaters.push((dt) => {
    for (const c of cars) {
      c.x += c.lane * c.speed * dt;
      if (c.x > 190) c.x = -190;
      if (c.x < -190) c.x = 190;
      const z = ROAD_Z + (c.lane > 0 ? 1.75 : -1.75);
      c.g.position.set(c.x, 0, z);
      c.box.min.set(c.x - 2.2, 0, z - 1);
      c.box.max.set(c.x + 2.2, 2, z + 1);
    }
  });

  const lampMat = new THREE.MeshLambertMaterial({ color: '#5b6066' });
  const bulbMat = new THREE.MeshBasicMaterial({ color: '#fff3c4' });
  for (let x = -170; x <= 170; x += 34) {
    const z = ROAD_Z - 4.5;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 6, 8), lampMat);
    pole.position.set(x, 3, z);
    pole.castShadow = true;
    scene.add(pole);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 1.6), lampMat);
    arm.position.set(x, 5.9, z + 0.75);
    scene.add(arm);
    const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.15, 0.6), bulbMat);
    bulb.position.set(x, 5.8, z + 1.4);
    scene.add(bulb);
    world.cylinders.push({ x, z, r: 0.12, y0: 0, y1: 6 });
  }

  // ---------- power line with sagging wires (great for threading practice) ----------
  const towerMat = new THREE.MeshLambertMaterial({ color: '#7d6a55' });
  const wireMat = new THREE.LineBasicMaterial({ color: '#1d1d1d' });
  const poles = [];
  for (let x = -176; x <= 176; x += 32) poles.push(x);
  for (const x of poles) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 10, 8), towerMat);
    p.position.set(x, 5, LINE_Z);
    p.castShadow = true;
    scene.add(p);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.15, 3.2), towerMat);
    bar.position.set(x, 9.4, LINE_Z);
    scene.add(bar);
    world.cylinders.push({ x, z: LINE_Z, r: 0.2, y0: 0, y1: 10 });
    world.boxes.push({ min: new THREE.Vector3(x - 0.1, 9.3, LINE_Z - 1.6), max: new THREE.Vector3(x + 0.1, 9.5, LINE_Z + 1.6) });
  }
  for (const dz of [-1.4, 0, 1.4]) {
    for (let i = 0; i < poles.length - 1; i++) {
      const a = poles[i];
      const b = poles[i + 1];
      const pts = [];
      const N = 10;
      for (let k = 0; k <= N; k++) {
        const t = k / N;
        const y = 9.55 - Math.sin(t * Math.PI) * 1.6; // sag
        pts.push(new THREE.Vector3(a + (b - a) * t, y, LINE_Z + dz));
      }
      scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), wireMat));
      for (let k = 0; k < N; k++) world.segments.push({ a: pts[k], b: pts[k + 1], r: 0.03 });
    }
  }
  world.rects.push({ x0: -200, x1: 200, z0: LINE_Z - 4, z1: LINE_Z + 4 });

  // ---------- windmill ----------
  {
    const { x, z } = WINDMILL;
    const towerH = 20;
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.6, towerH, 12), new THREE.MeshLambertMaterial({ color: '#f1f1ee' }));
    tower.position.set(x, towerH / 2, z);
    tower.castShadow = true;
    scene.add(tower);
    world.cylinders.push({ x, z, r: 1.5, y0: 0, y1: towerH + 1 });
    const nac = new THREE.Mesh(new THREE.BoxGeometry(2, 1.6, 3), new THREE.MeshLambertMaterial({ color: '#e5e5e0' }));
    nac.position.set(x, towerH + 0.6, z);
    scene.add(nac);
    world.boxes.push({ min: new THREE.Vector3(x - 1, towerH - 0.2, z - 1.5), max: new THREE.Vector3(x + 1, towerH + 1.4, z + 1.5) });
    const hub = new THREE.Group();
    hub.userData.moving = true;
    hub.position.set(x, towerH + 0.6, z + 1.7);
    const bladeMat = new THREE.MeshLambertMaterial({ color: '#fafafa' });
    for (let k = 0; k < 3; k++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.6, 11, 0.15), bladeMat);
      blade.position.y = 5.5;
      const arm = new THREE.Group();
      arm.rotation.z = (k * Math.PI * 2) / 3;
      arm.add(blade);
      hub.add(arm);
    }
    hub.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    scene.add(hub);
    updaters.push((dt) => { hub.rotation.z -= dt * 0.9; });
    // blade disc counts as a hazard when you fly through it
    world.discs.push({ x: hub.position.x, y: hub.position.y, z: hub.position.z, r: 11, thick: 0.6 });
    world.zones.push({ x, z, r: 6 });
  }

  // ---------- farm: barn, field rows, haystacks, fence ----------
  {
    const { x, z } = FARM;
    house(world, x, z - 14, 12, 9, 6, 0, '#a23b2c', '#5b5b5b');
    const soil = new THREE.Mesh(new THREE.PlaneGeometry(36, 24), new THREE.MeshLambertMaterial({ color: '#7a5a3a', polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
    soil.rotation.x = -Math.PI / 2;
    soil.position.set(x, 0.012, z + 10);
    soil.receiveShadow = true;
    scene.add(soil);
    const cropGeo = new THREE.BoxGeometry(34, 0.5, 0.6);
    const cropMat = kind(new THREE.MeshLambertMaterial({ color: '#8fae3c' }), 'hedge');
    for (let k = 0; k < 10; k++) {
      const row = new THREE.Mesh(cropGeo, cropMat);
      row.position.set(x, 0.25, z + 0.5 + k * 2.2);
      row.castShadow = row.receiveShadow = true;
      scene.add(row);
    }
    const hayMat = new THREE.MeshLambertMaterial({ color: '#d9b45a' });
    for (const [hx, hz] of [[x + 22, z - 4], [x + 24, z + 2], [x + 21, z + 7], [x - 22, z - 2]]) {
      const hay = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 1.4, 16), hayMat);
      hay.rotation.z = Math.PI / 2;
      hay.position.set(hx, 0.9, hz);
      hay.castShadow = true;
      scene.add(hay);
      world.spheres.push({ x: hx, y: 0.9, z: hz, r: 0.95 });
    }
    // fence posts and rails around the field
    const fenceMat = new THREE.MeshLambertMaterial({ color: '#c8a878' });
    const fx0 = x - 20, fx1 = x + 20, fz0 = z - 4, fz1 = z + 24;
    const edges = [[fx0, fz0, fx1, fz0], [fx1, fz0, fx1, fz1], [fx1, fz1, fx0, fz1], [fx0, fz1, fx0, fz0]];
    for (const [ax, az, bx, bz] of edges) {
      const len = Math.hypot(bx - ax, bz - az);
      const n = Math.round(len / 3);
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.15, 1.2, 0.15), fenceMat);
        post.position.set(ax + (bx - ax) * t, 0.6, az + (bz - az) * t);
        post.castShadow = true;
        scene.add(post);
      }
      for (const y of [0.5, 1.0]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(len, 0.08, 0.08), fenceMat);
        rail.position.set((ax + bx) / 2, y, (az + bz) / 2);
        rail.rotation.y = -Math.atan2(bz - az, bx - ax);
        rail.castShadow = true;
        scene.add(rail);
      }
      world.boxes.push({ min: new THREE.Vector3(Math.min(ax, bx) - 0.1, 0, Math.min(az, bz) - 0.1), max: new THREE.Vector3(Math.max(ax, bx) + 0.1, 1.2, Math.max(az, bz) + 0.1) });
    }
    world.rects.push({ x0: fx0 - 3, x1: fx1 + 6, z0: z - 22, z1: fz1 + 3 });
  }

  // ---------- village houses ----------
  const palettes = [['#efe4cf', '#9c3d2e'], ['#dfe7ee', '#3c5a7a'], ['#f3dcc2', '#6d4c3d'], ['#e6efe0', '#4f6b3a'], ['#f5f0e6', '#7a2f2f']];
  const houses = [
    [-20, 58, 0.1], [-6, 60, -0.05], [8, 57, 0.0], [44, 58, 0.15], [58, 60, -0.1], [-110, 58, 0.0], [-128, 56, 0.2],
    [120, 58, -0.15], [136, 60, 0.05], [-30, 100, 0.0], [10, 104, 0.1], [60, 102, -0.1],
  ];
  for (const [hx, hz, rot] of houses) {
    const [wc, rc] = palettes[Math.floor(r() * palettes.length)];
    // flyable: open windows and door (axis-aligned so colliders match);
    // a little taller so a window fits comfortably
    openHouse(world, hx, hz, 7 + r() * 3, 6 + r() * 2, 3.8 + r() * 2.2, wc, rc);
  }

  // ---------- rocks, bushes, flowers ----------
  const rocks = new THREE.InstancedMesh(rockGeometry(1, 7), kind(new THREE.MeshLambertMaterial({ color: '#a3a49d' }), 'rock'), 70);
  const bushes = new THREE.InstancedMesh(leafCrown(46, 8), leafyMaterial(), 220);
  const flowers = new THREE.InstancedMesh(flowerGeometry(), new THREE.MeshLambertMaterial({ color: '#ffffff', side: THREE.DoubleSide }), 1400);
  flowers.userData.noBake = true;
  rocks.castShadow = bushes.castShadow = rocks.receiveShadow = bushes.receiveShadow = true;
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const col = new THREE.Color();
  const place = (fn, count, margin) => {
    let n = 0, tries = 0;
    while (n < count && tries < count * 30) {
      tries++;
      const x = (r() - 0.5) * 340;
      const z = (r() - 0.5) * 340;
      if (Math.hypot(x, z) > 180 || world.blocked(x, z, margin)) continue;
      fn(n, x, z);
      n++;
    }
    return n;
  };
  rocks.count = place((i, x, z) => {
    const s = 0.4 + r() * 1.2;
    q.setFromEuler(e.set(r() * 3, r() * 3, r() * 3));
    mm.compose(new THREE.Vector3(x, s * 0.4, z), q, new THREE.Vector3(s, s * 0.7, s));
    rocks.setMatrixAt(i, mm);
    world.spheres.push({ x, y: s * 0.4, z, r: s * 0.75 });
  }, 70, 4);
  bushes.count = place((i, x, z) => {
    const s = 0.6 + r() * 0.9;
    mm.compose(new THREE.Vector3(x, s * 0.6, z), q.identity(), new THREE.Vector3(s, s * 0.8, s));
    bushes.setMatrixAt(i, mm);
    col.setHSL(0.22 + r() * 0.08, 0.42, 0.26 + r() * 0.12);
    bushes.setColorAt(i, col);
    world.spheres.push({ x, y: s * 0.6, z, r: s * 0.85 });
  }, 220, 3);
  const flowerCols = ['#ffd84d', '#ff6b8a', '#ffffff', '#b28dff', '#ff9a3c'];
  flowers.count = place((i, x, z) => {
    mm.makeTranslation(x, 0.17, z);
    flowers.setMatrixAt(i, mm);
    flowers.setColorAt(i, col.set(flowerCols[Math.floor(r() * flowerCols.length)]));
  }, 1400, 1.5);
  scene.add(rocks, bushes, flowers);

  return (dt, t, cam) => {
    for (const u of updaters) u(dt, t, cam);
  };
}
