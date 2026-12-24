import { GLSL_SKY, skyUniforms, skyline } from './landscape.js';
import { car as kitCar, model, commonLook, piece } from './kit.js';
import * as THREE from '../vendor/three.module.js';
import { shared, SUN } from './surfaces.js';
import { chance, flowerGeometry } from './foliage.js';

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

function roadTexture() {
  return canvasTex(256, 64, (g, w, h) => {
    g.fillStyle = '#3c3c3b';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 400; i++) {
      g.fillStyle = `rgba(255,255,255,${Math.random() * 0.06})`;
      g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
    }
    g.fillStyle = '#d0a92c';
    g.fillRect(0, h / 2 - 2, w * 0.55, 4); // dashed centre line
    g.fillStyle = '#c9c8c2';
    g.fillRect(0, 3, w, 3);
    g.fillRect(0, h - 6, w, 3);
  }, [60, 1]);
}

// Gable-roofed house: walls + triangular roof prism
function barn(world, x, z, w, d, h) {
  const rot = 0;
  const rh = Math.min(w, d) * 0.45;
  world.scene.add(piece('barn', x, 0, z)); // modelled for this size (art/place.py)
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
// piece is an axis-aligned collider (the model has the same openings). axis 'x': the wall runs
// along x at z = c; axis 'z': along z at x = c. holes: [{a0, a1, y0, y1}].
function wallWithHoles(world, ox, oz, axis, c, a0, a1, h, t, holes) {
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
    const cx = axis === 'x' ? (u0 + u1) / 2 : c;
    const cz = axis === 'x' ? c : (u0 + u1) / 2;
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
function openHouse(world, index, x, z, w, d, h) {
  world.scene.add(piece('house_' + index, x, 0, z)); // modelled for this size (art/place.py)
  const t = 0.22;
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
  wallWithHoles(world, x, z, 'x', d / 2 - t / 2, -w / 2, w / 2, h, t, front);
  wallWithHoles(world, x, z, 'x', -d / 2 + t / 2, -w / 2, w / 2, h, t, back);
  wallWithHoles(world, x, z, 'z', -w / 2 + t / 2, -d / 2 + t, d / 2 - t, h, t, side);
  wallWithHoles(world, x, z, 'z', w / 2 - t / 2, -d / 2 + t, d / 2 - t, h, t, side);
  const addBox = (cx, y0, cz, sx, sy, sz) =>
    world.boxes.push({ min: new THREE.Vector3(x + cx - sx / 2, y0, z + cz - sz / 2), max: new THREE.Vector3(x + cx + sx / 2, y0 + sy, z + cz + sz / 2) });
  addBox(w * 0.18, 0, -0.2, 1.4, 0.75, 0.8); // table
  addBox(-w / 2 + t + 0.25, 0, -d / 4, 0.4, 1.8, 1.2); // shelf against the left wall
  addBox(w / 2 - t - 0.5, 0, -d / 2 + t + 0.5, 0.9, 0.5, 0.9); // armchair seat
  // roof as stacked boxes
  const rh = Math.min(w, d) * 0.45;
  for (let k = 0; k < 3; k++) {
    const f = 1 - (k + 0.5) / 3;
    const y0 = h + (rh * k) / 3;
    world.boxes.push({ min: new THREE.Vector3(x - (w / 2 + 0.4) * f, y0, z - d / 2 - 0.4), max: new THREE.Vector3(x + (w / 2 + 0.4) * f, y0 + rh / 3, z + d / 2 + 0.4) });
  }
  world.zones.push({ x, z, r: Math.max(w, d) * 0.8 + 2 });
}

// ripples, sky reflection that grows at grazing angles, and sun glitter
export function watery(material) {
  material.onBeforeCompile = (sh) => {
  Object.assign(sh.uniforms, shared, skyUniforms(), { uSun: { value: SUN } });
  sh.fragmentShader = sh.fragmentShader
    .replace('void main() {', 'uniform sampler2D uNoise; uniform float uTime; uniform vec3 uSun;' + GLSL_SKY + '\nvoid main() {')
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
        vec3 sky = skyAt(normalize(vec3(up.x, max(up.y, .02), up.z)));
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

// One reed: a stem with a seed head and four arching blades.
function reedPlant() {
  const pos = [];
  const nor = [];
  const col = [];
  const tri = (a, b, c, t) => {
    for (const [p, k] of [[a, 0], [b, 1], [c, 2]]) {
      pos.push(...p);
      nor.push(0.3, 0.85, 0.3);
      col.push(...t[k]);
    }
  };
  const quad = (a, b, c, d, lo, hi) => {
    tri(a, b, c, [lo, lo, hi]);
    tri(a, c, d, [lo, hi, hi]);
  };
  const dark = [0.55, 0.6, 0.4];
  const light = [1.15, 1.1, 0.8];
  const head = [0.62, 0.36, 0.2];
  for (const [dx, dz] of [[1, 0], [0, 1]]) {
    const w = 0.008;
    quad([-w * dx, 0, -w * dz], [w * dx, 0, w * dz], [w * dx, 0.86, w * dz], [-w * dx, 0.86, -w * dz], dark, light);
    const q = 0.024;
    quad([-q * dx, 0.82, -q * dz], [q * dx, 0.82, q * dz], [q * dx, 1.0, q * dz], [-q * dx, 1.0, -q * dz], head, head);
  }
  for (let k = 0; k < 4; k++) {
    const a = k * 1.7 + 0.4;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const at = (r, y, w) => [c * r - s * w, y, s * r + c * w];
    const top = 0.62 + 0.1 * k;
    quad(at(0.01, 0, 0.012), at(0.01, 0, -0.012), at(0.07, top * 0.7, -0.013), at(0.07, top * 0.7, 0.013), dark, light);
    tri(at(0.07, top * 0.7, 0.013), at(0.07, top * 0.7, -0.013), at(0.26, top, 0), [light, light, light]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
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
    [2.6, '#a69b80', 1],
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

  const timbers = ['#8d7f6c', '#a08f78', '#b3a189'].map((c) => kind(new THREE.MeshLambertMaterial({ color: c }), 'beam'));
  const boxGeo = (() => {
    const made = new Map();
    return (x, y, z) => made.get([x, y, z].join()) ?? made.set([x, y, z].join(), new THREE.BoxGeometry(x, y, z)).get([x, y, z].join());
  })();
  const postGeo = new THREE.CylinderGeometry(0.11, 0.13, 1.7, 12);
  const props = world.nature.props;
  const pierLen = 16;
  const px = LAKE.x + 14;
  const pz = LAKE.z + LAKE.r - pierLen / 2 + 2;
  // single boards on two beams, each a little different
  const timber = (x, y, z, sx, sy, sz, tone = 0.5) => {
    const m = new THREE.Mesh(boxGeo(sx, sy, sz), timbers[Math.floor(tone * 2.999)]);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
    return m;
  };
  for (let k = 0; k < 80; k++) {
    const bz = pz - pierLen / 2 + 0.1 + k * 0.2;
    timber(px + (chance(k, 1) - 0.5) * 0.06, 0.695 + chance(k, 2) * 0.008, bz, 2.4, 0.045, 0.182, chance(k, 3)).rotation.y = (chance(k, 4) - 0.5) * 0.012;
  }
  for (const sx of [-0.95, 0.95]) timber(px + sx, 0.58, pz, 0.12, 0.18, pierLen - 0.1, 0);
  world.boxes.push({ min: new THREE.Vector3(px - 1.2, 0, pz - pierLen / 2), max: new THREE.Vector3(px + 1.2, 0.73, pz + pierLen / 2) });
  for (let k = 0; k < 5; k++) {
    for (const sx of [-1, 1]) {
      const post = new THREE.Mesh(postGeo, timbers[0]);
      post.position.set(px + sx * 1.1, 0.35, pz - pierLen / 2 + 1 + k * 3.5);
      post.castShadow = post.receiveShadow = true;
      scene.add(post);
    }
  }
  // a little rowboat with two oars
  const boat = new THREE.Group();
  boat.userData.moving = true;
  boat.add(model('boat', { look: commonLook() }));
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
  const reedGeo = reedPlant();
  const reeds = new THREE.InstancedMesh(reedGeo, Object.assign(new THREE.MeshLambertMaterial({ color: '#ffffff', side: THREE.DoubleSide, vertexColors: true }), { userData: { raw: true } }), 420);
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
        reeds.setColorAt(n, c.setHSL(0.15 + lr() * 0.07, 0.36, 0.26 + lr() * 0.15));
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

  const carColors = ['#9e1f1c', '#1f4f86', '#e9eae8', '#3b4a40', '#b9bdc0', '#1c2126', '#6a2f3a'];
  const cars = [];
  for (let i = 0; i < 8; i++) {
    const g = new THREE.Group();
    g.userData.moving = true;
    const { g: body, wheels } = kitCar(['sedan', 'suv', 'hatch'][i % 3], carColors[i % carColors.length]);
    g.add(body);
    const lane = i % 2 === 0 ? 1 : -1; // +1 drives +x on the near lane
    const car = { g, wheels, lane, x: -180 + r() * 360, speed: 10 + r() * 6, box: { min: new THREE.Vector3(), max: new THREE.Vector3() } };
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
      for (const w of c.wheels) w.rotation.z -= (c.speed * dt) / 0.35;
      c.box.min.set(c.x - 2.2, 0, z - 1);
      c.box.max.set(c.x + 2.2, 2, z + 1);
    }
  });

  for (let x = -170; x <= 170; x += 34) {
    const z = ROAD_Z - 4.5;
    props.place('lamp', x, 0, z);
    world.cylinders.push({ x, z, r: 0.12, y0: 0, y1: 6 });
  }

  // ---------- power line with sagging wires (great for threading practice) ----------
  const wireMat = new THREE.LineBasicMaterial({ color: '#1d1d1d' });
  const poles = [];
  for (let x = -176; x <= 176; x += 32) poles.push(x);
  for (const x of poles) {
    props.place('pole', x, 0, LINE_Z);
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
    scene.add(piece('tower', x, 0, z), piece('nacelle', x, 0, z));
    world.cylinders.push({ x, z, r: 1.5, y0: 0, y1: towerH + 1 });
    world.boxes.push({ min: new THREE.Vector3(x - 1, towerH - 0.2, z - 1.5), max: new THREE.Vector3(x + 1, towerH + 1.4, z + 1.5) });
    const hub = new THREE.Group();
    hub.userData.moving = true;
    hub.position.set(x, towerH + 0.6, z + 1.7);
    hub.add(piece('hub'));
    for (let k = 0; k < 3; k++) {
      const blade = piece('blade');
      blade.rotation.z = (k * Math.PI * 2) / 3;
      hub.add(blade);
    }
    scene.add(hub);
    updaters.push((dt) => { hub.rotation.z -= dt * 0.9; });
    // blade disc counts as a hazard when you fly through it
    world.discs.push({ x: hub.position.x, y: hub.position.y, z: hub.position.z, r: 11, thick: 0.6 });
    world.zones.push({ x, z, r: 6 });
  }

  // ---------- farm: barn, field rows, haystacks, fence ----------
  {
    const { x, z } = FARM;
    barn(world, x, z - 14, 12, 9, 6);
    const soil = new THREE.Mesh(new THREE.PlaneGeometry(36, 24), kind(new THREE.MeshLambertMaterial({ color: '#6d4f36', polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }), 'soil'));
    soil.rotation.x = -Math.PI / 2;
    soil.position.set(x, 0.012, z + 10);
    soil.receiveShadow = true;
    scene.add(soil);
    // ten rows of leafy crops
    for (let k = 0; k < 10; k++)
      for (let i = 0; i < 38; i++) {
        const cx = x - 16.6 + i * 0.9 + (chance(i, k) - 0.5) * 0.3;
        const s = 0.8 + 0.4 * chance(i, k, 1);
        world.nature.crop(cx, 0.24 * s, z + 0.5 + k * 2.2, 0.46 * s, 0.3 * s, 0.38 * s, chance(i, k, 2), '#c9d98a');
      }
    for (const [hx, hz] of [[x + 22, z - 4], [x + 24, z + 2], [x + 21, z + 7], [x - 22, z - 2]]) {
      props.place('hay', hx, 0.9, hz, { turn: (chance(hx, hz) - 0.5) * 0.8 });
      world.spheres.push({ x: hx, y: 0.9, z: hz, r: 0.95 });
    }
    // fence posts and rails around the field
    const fx0 = x - 20, fx1 = x + 20, fz0 = z - 4, fz1 = z + 24;
    const edges = [[fx0, fz0, fx1, fz0], [fx1, fz0, fx1, fz1], [fx1, fz1, fx0, fz1], [fx0, fz1, fx0, fz0]];
    for (const [ax, az, bx, bz] of edges) {
      const len = Math.hypot(bx - ax, bz - az);
      const n = Math.round(len / 3);
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        timber(ax + (bx - ax) * t, 0.6, az + (bz - az) * t, 0.13, 1.2, 0.13, chance(k, ax));
      }
      // split rails, one length per pair of posts
      for (let k = 0; k < n; k++)
        for (const y of [0.42, 0.72, 1.02]) {
          const t = (k + 0.5) / n;
          const rail = timber(ax + (bx - ax) * t, y + (chance(k, y) - 0.5) * 0.05, az + (bz - az) * t, Number((len / n + 0.12).toFixed(2)), 0.1, 0.05, chance(k, y, ax));
          rail.rotation.y = -Math.atan2(bz - az, bx - ax);
          rail.rotation.z = (chance(k, y, 2) - 0.5) * 0.02;
        }
      world.boxes.push({ min: new THREE.Vector3(Math.min(ax, bx) - 0.1, 0, Math.min(az, bz) - 0.1), max: new THREE.Vector3(Math.max(ax, bx) + 0.1, 1.2, Math.max(az, bz) + 0.1) });
    }
    world.rects.push({ x0: fx0 - 3, x1: fx1 + 6, z0: z - 22, z1: fz1 + 3 });
  }

  // ---------- village houses ----------
  const houses = [
    [-20, 58, 0.1], [-6, 60, -0.05], [8, 57, 0.0], [44, 58, 0.15], [58, 60, -0.1], [-110, 58, 0.0], [-128, 56, 0.2],
    [120, 58, -0.15], [136, 60, 0.05], [-30, 100, 0.0], [10, 104, 0.1], [60, 102, -0.1],
  ];
  for (const [index, [hx, hz]] of houses.entries()) {
    r(); // (once picked the colours)
    // flyable: open windows and door (axis-aligned so colliders match);
    // a little taller so a window fits comfortably
    openHouse(world, index, hx, hz, 7 + r() * 3, 6 + r() * 2, 3.8 + r() * 2.2);
  }

  // ---------- rocks, bushes, flowers ----------
  const flowers = new THREE.InstancedMesh(flowerGeometry(), new THREE.MeshLambertMaterial({ color: '#ffffff', side: THREE.DoubleSide }), 1400);
  flowers.userData.noBake = true;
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
  place((i, x, z) => {
    const s = 0.4 + r() * 1.2;
    const turn = r() * 3 + r() * 3;
    r();
    world.nature.rock(i, x, s * 0.4, z, s * 0.9, s * 0.75, s * 0.9, turn);
    world.spheres.push({ x, y: s * 0.4, z, r: s * 0.75 });
  }, 70, 4);
  place((i, x, z) => {
    const s = 0.6 + r() * 0.9;
    const pick = r();
    col.setHSL(0.2 + pick * 0.08, 0.3, 0.62 + r() * 0.2);
    world.nature.broadleaf(x, s * 0.6, z, s, pick, col, 0.85);
    world.spheres.push({ x, y: s * 0.6, z, r: s * 0.85 });
  }, 220, 3);
  const flowerCols = ['#ffd84d', '#ff6b8a', '#ffffff', '#b28dff', '#ff9a3c'];
  flowers.count = place((i, x, z) => {
    mm.makeTranslation(x, 0.17, z);
    flowers.setMatrixAt(i, mm);
    flowers.setColorAt(i, col.set(flowerCols[Math.floor(r() * flowerCols.length)]));
  }, 1400, 1.5);
  scene.add(flowers);

  return (dt, t, cam) => {
    for (const u of updaters) u(dt, t, cam);
  };
}
