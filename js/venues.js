import * as THREE from '../vendor/three.module.js';
import { watery } from './scenery.js';
import { chance, rockShape } from './foliage.js';
import { car, piece } from './kit.js';

// Themed scenery around the training courses. Everything solid registers a
// collider on the world. Each venue gets the course's flight path and never
// puts anything solid within `clear` metres of it.

const mat = (color, extra = {}) => new THREE.MeshLambertMaterial({ color, ...extra });
export const flatMat = (color, layer) =>
  mat(color, { polygonOffset: true, polygonOffsetFactor: -2 * layer, polygonOffsetUnits: -4 * layer });

const kind = (material, name) => {
  material.userData.surface = name;
  return material;
};
function rand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function segDist(px, pz, a, b) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (pz - a.z) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(px - (a.x + dx * t), pz - (a.z + dz * t));
}

function textTexture(text, bg, fg, w = 512, h = 96) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  g.fillStyle = fg;
  g.font = `bold ${Math.round(h * 0.55)}px sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, w / 2, h / 2 + 2);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

class Venue {
  // path: array of {x, z} points, closed loop unless open = true
  constructor(world, path, { open = false, clear = 4 } = {}) {
    this.world = world;
    this.scene = world.scene;
    this.props = world.nature.props;
    this.segs = [];
    for (let i = 0; i < path.length - (open ? 1 : 0); i++) this.segs.push([path[i], path[(i + 1) % path.length]]);
    this.clear = clear;
  }
  // is a footprint of radius r at x,z far enough from the flight path?
  free(x, z, r = 0) {
    return this.segs.every(([a, b]) => segDist(x, z, a, b) > this.clear + r);
  }
  // a rectangle footprint: check the centre, corners and edge midpoints
  freeRect(x, z, sx, sz) {
    for (const fx of [-0.5, 0, 0.5]) for (const fz of [-0.5, 0, 0.5]) if (!this.free(x + fx * sx, z + fz * sz)) return false;
    return true;
  }
  add(mesh, shadow = true) {
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    return mesh;
  }
  box(x, y0, z, sx, sy, sz, color, solid = true) {
    const m = this.add(new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), typeof color === 'string' ? mat(color) : color));
    m.position.set(x, y0 + sy / 2, z);
    if (solid)
      this.world.boxes.push({
        min: new THREE.Vector3(x - sx / 2, y0, z - sz / 2),
        max: new THREE.Vector3(x + sx / 2, y0 + sy, z + sz / 2),
      });
    return m;
  }
  // collider only; the shape comes from a model
  solid(x, y0, z, sx, sy, sz) {
    this.world.boxes.push({
      min: new THREE.Vector3(x - sx / 2, y0, z - sz / 2),
      max: new THREE.Vector3(x + sx / 2, y0 + sy, z + sz / 2),
    });
  }
  solidPost(x, z, h, r) {
    this.world.cylinders.push({ x, z, r, y0: 0, y1: h });
  }
  post(x, z, h, r, color, solid = true) {
    const m = this.add(new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 12), typeof color === 'string' ? mat(color) : color));
    m.position.set(x, h / 2, z);
    if (solid) this.world.cylinders.push({ x, z, r, y0: 0, y1: h });
    return m;
  }
  // Flat ground layers sit only millimetres above the grass, too close for
  // the depth buffer from height (it flickers). polygonOffset draws a
  // higher layer in front regardless of distance.
  ground(x, z, w, d, color, y = 0.008, layer = y > 0.0065 ? 2 : 1) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), flatMat(color, layer));
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, y, z);
    m.receiveShadow = true;
    this.scene.add(m);
    return m;
  }
  flag(x, z, color, h = 4.5) {
    if (!this.free(x, z, 0.5)) return;
    this.solidPost(x, z, h, 0.04);
    this.props.place('flag', x, 0, z, { size: h / 4.5, turn: (chance(x, z) - 0.5) * 0.9, color });
  }
  tent(x, z, color) {
    if (!this.free(x, z, 2.2)) return;
    this.props.place('tent', x, 0, z, { color });
    this.world.boxes.push({ min: new THREE.Vector3(x - 1.5, 0, z - 1.5), max: new THREE.Vector3(x + 1.5, 3.4, z + 1.5) });
  }
  // a crowd of simple people standing in a strip (no colliders: behind barriers)
  crowd(x0, z0, x1, z1, n, r) {
    const shirts = ['#b8323b', '#2f5f9e', '#d3ad3c', '#4a8453', '#e6e6e2', '#26282c', '#c9702c', '#6d5196'];
    for (let i = 0; i < n; i++) {
      const x = x0 + (x1 - x0) * r();
      const z = z0 + (z1 - z0) * r();
      const s = 0.92 + r() * 0.14;
      const color = shirts[Math.floor(r() * shirts.length)];
      const pose = [0, 0, 1, 3][Math.floor(chance(x, z) * 3.999)];
      this.props.place('person_' + pose, x, 0, z, { size: s, turn: (chance(x, z, 1) - 0.5) * 0.9, color });
    }
  }
  // low advertising barrier from a to b
  barrier(ax, az, bx, bz, text, color) {
    const len = Math.hypot(bx - ax, bz - az);
    const tex = textTexture(text, color, '#ffffff', 512, 64);
    tex.wrapS = THREE.RepeatWrapping;
    tex.repeat.set(Math.max(1, Math.round(len / 6)), 1);
    const m = this.add(new THREE.Mesh(new THREE.BoxGeometry(len, 0.9, 0.12), new THREE.MeshLambertMaterial({ map: tex })));
    m.position.set((ax + bx) / 2, 0.45, (az + bz) / 2);
    m.rotation.y = -Math.atan2(bz - az, bx - ax);
    this.world.boxes.push({
      min: new THREE.Vector3(Math.min(ax, bx) - 0.1, 0, Math.min(az, bz) - 0.1),
      max: new THREE.Vector3(Math.max(ax, bx) + 0.1, 0.9, Math.max(az, bz) + 0.1),
    });
  }
  // start / finish arch across the path: two pillars and a banner
  arch(x, z, yaw, width, text, color) {
    const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const h = 6;
    for (const s of [-1, 1]) this.post(x + right.x * s * width / 2, z + right.z * s * width / 2, h, 0.25, color);
    const banner = this.add(
      new THREE.Mesh(new THREE.BoxGeometry(width + 0.5, 0.9, 0.2), [
        mat(color),
        mat(color),
        mat(color),
        mat(color),
        new THREE.MeshLambertMaterial({ map: textTexture(text, color, '#fff') }),
        new THREE.MeshLambertMaterial({ map: textTexture(text, color, '#fff') }),
      ]),
    );
    banner.position.set(x, h - 0.45, z);
    banner.rotation.y = yaw;
    for (let k = 0; k <= 20; k++) {
      const t = k / 20 - 0.5;
      this.world.spheres.push({ x: x + right.x * t * width, y: h - 0.45, z: z + right.z * t * width, r: 0.5 });
    }
  }
  // traffic cones lining both sides of the track (instanced)
  cones(color = '#ff6a13', gap = 5, side = 3.4) {
    const spots = [];
    for (const [a, b] of this.segs) {
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const nx = -(b.z - a.z) / len;
      const nz = (b.x - a.x) / len;
      for (let d = gap; d < len - gap; d += gap)
        for (const s of [-1, 1]) {
          const x = a.x + ((b.x - a.x) * d) / len + nx * side * s;
          const z = a.z + ((b.z - a.z) * d) / len + nz * side * s;
          if (this.segs.every(([p, q]) => segDist(x, z, p, q) > side - 0.4)) spots.push([x, z]);
        }
    }
    for (const [x, z] of spots) {
      this.props.place('cone', x, 0, z, { turn: chance(x, z) * 6, color, reach: 140 });
      this.world.spheres.push({ x, y: 0.2, z, r: 0.22 });
    }
  }
  // Collider that follows a boulder's real outline: a stack of cylinders, each
  // as wide as the rock is at that height.
  rockCollider(geometry, x, z, w, cy, h, slices = 12) {
    const pos = geometry.attributes.position;
    const wide = new Array(slices).fill(0);
    for (let i = 0; i < pos.count; i++) {
      const k = Math.min(slices - 1, Math.floor(((pos.getY(i) + 1) / 2) * slices));
      wide[k] = Math.max(wide[k], Math.hypot(pos.getX(i), pos.getZ(i)));
    }
    for (let k = 0; k < slices; k++) {
      const y0 = cy - h + (2 * h * k) / slices;
      const y1 = y0 + (2 * h) / slices;
      if (y1 > 0 && wide[k] > 0.02) this.world.cylinders.push({ x, z, r: wide[k] * w * 0.97, y0: Math.max(0, y0), y1 });
    }
  }
  pine(x, z, h) {
    if (!this.free(x, z, h * 0.22)) return false;
    this.solidPost(x, z, h * 0.35, h * 0.035);
    this.world.nature.fir(x, z, h * 0.98, h * 0.21, chance(x, z));
    for (let k = 0; k < 4; k++) {
      const y0 = h * (0.225 + 0.1875 * k);
      this.world.cylinders.push({ x, z, r: h * 0.2 * (1 - k / 4), y0, y1: y0 + h * 0.1875 });
    }
    return true;
  }
  roundTree(x, z, h, color = '#4c8a3a') {
    if (!this.free(x, z, h * 0.3)) return false;
    this.solidPost(x, z, h * 0.5, 0.15);
    const pick = chance(x, z);
    this.world.nature.trunk(x, z, h * 0.68, h * 0.68, pick);
    this.world.nature.broadleaf(x, h * 0.68, z, h * 0.3, pick, new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.6));
    this.world.spheres.push({ x, y: h * 0.68, z, r: h * 0.27 });
    return true;
  }
}

const pathOf = (pts) => pts.map((p) => ({ x: p.x, z: p.z }));

// ---------------------------------------------------------------- west: canyon
export function canyonVenue(world, gates, start) {
  const v = new Venue(world, pathOf(gates), { clear: 4.5 });
  const r = rand(11);
  v.ground(-144, -1, 74, 96, '#9a8d76', 0.006); // dry valley floor
  // creek winding down the valley (visual only)
  const creek = [];
  for (let z = -46; z <= 44; z += 2) creek.push(new THREE.Vector3(-150 + Math.sin(z / 9) * 7, 0.02, z));
  const tube = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(creek), 80, 0.9, 6),
    watery(
      new THREE.MeshPhongMaterial({
        color: '#2d4a49',
        polygonOffset: true,
        polygonOffsetFactor: -6,
        polygonOffsetUnits: -12,
      }),
    ),
  );
  // wet, dark gravel along both banks
  const bank = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(creek), 80, 1.7, 6), flatMat('#5b5143', 3));
  bank.scale.y = 0.012;
  bank.receiveShadow = true;
  v.scene.add(bank);
  tube.scale.y = 0.05;
  tube.position.y = 0.01;
  v.scene.add(tube);
  // cliffs: big rock masses along both valley walls
  let rocks = 0;
  const cliffs = [];
  for (let z = -54; z <= 52; z += 7) {
    cliffs.push([-184 + r() * 4, z]);
    // the east wall opens up where the valley meets the lake (x -78, z 12)
    const ez = z + 3;
    const ex = -104 - r() * 3;
    if (Math.abs(ez - 12) > 30) cliffs.push([ex, ez]);
  }
  for (let k = 0; k < 14; k++) cliffs.push([-176 + r() * 64, -46 + r() * 92]);
  for (const [x, z] of cliffs) {
    const w = 3 + r() * 5;
    const h = 4 + r() * 12;
    if (Math.hypot(x, z) > 186 || !v.free(x, z, w * 1.15)) continue;
    const k = rocks++;
    const shape = rockShape(k);
    world.nature.rock(k, x, h * 0.45, z, w, h, w, r() * 6); // round footprint so the collider can follow the surface
    v.rockCollider(shape, x, z, w, h * 0.45, h);
  }
  // boulders and pines on the slopes
  for (let k = 0; k < 40; k++) {
    const x = -178 + r() * 72;
    const z = -48 + r() * 96;
    if (r() < 0.6) v.pine(x, z, 6 + r() * 6);
    else if (v.free(x, z, 1.5)) {
      const s = 0.6 + r() * 1.2;
      world.nature.rock(rocks++, x, s * 0.5, z, s, s, s, x * 5);
      v.world.spheres.push({ x, y: s * 0.5, z, r: s * 0.95 });
    }
  }
  // start area: arch before gate 1, a team tent and flags
  // arch over the run-in to gate 1, 6 m before it
  const g0 = gates[0];
  const gl = gates[gates.length - 1];
  const d = new THREE.Vector3(g0.x - gl.x, 0, g0.z - gl.z).normalize();
  v.arch(g0.x - d.x * 6, g0.z - d.z * 6, Math.atan2(-d.x, -d.z), 9, '起點 START', '#2f8cff');
  v.cones('#f2f2f2', 6);
  v.tent(-104, -36, '#2f8cff');
  v.tent(-104, -28, '#f2f2f2');
  for (const [x, z] of [[-113, -46], [-108, -44], [-170, 44], [-110, 44]]) v.flag(x, z, '#2f8cff');
}

// ---------------------------------------------------------------- east: industrial yard
export function yardVenue(world, gates) {
  const v = new Venue(world, pathOf(gates), { clear: 4.5 });
  const r = rand(23);
  kind(v.ground(152, -7, 60, 102, '#7f7e79', 0.006).material, 'asphalt'); // concrete yard
  // painted lane lines
  for (let z = -56; z <= 42; z += 6) v.ground(124, z, 0.2, 3, '#f2d14b', 0.011);
  const wx = 178.5;
  const wz = 0;
  if (v.freeRect(wx, wz, 7, 14)) {
    v.solid(wx, 0, wz, 7, 7, 14);
    v.solid(wx, 7, wz, 7.4, 0.4, 14.4);
    v.scene.add(piece('shed', wx, 0, wz));
  }
  // containers: 6.1 × 2.6 × 2.4, stacked 1–3 high, axis-aligned
  const colors = ['#8f2f24', '#285a8f', '#b98a2f', '#2f6b4c', '#8b8d8c', '#a8521f', '#5b3a35'];
  const spots = [];
  for (let k = 0; k < 400; k++) spots.push([123 + r() * 58, -57 + r() * 100, r() < 0.5]);
  let stacks = 0;
  for (const [x, z, alongX] of spots) {
    const sx = alongX ? 6.1 : 2.4;
    const sz = alongX ? 2.4 : 6.1;
    if (stacks >= 34 || Math.hypot(x, z) > 184 || !v.freeRect(x, z, sx + 1, sz + 1)) continue;
    if (v.world.boxes.some((b) => x + sx / 2 > b.min.x - 1 && x - sx / 2 < b.max.x + 1 && z + sz / 2 > b.min.z - 1 && z - sz / 2 < b.max.z + 1)) continue;
    const n = 1 + Math.floor(r() * 3);
    for (let lv = 0; lv < n; lv++) {
      const color = colors[Math.floor(r() * colors.length)];
      const turn = (alongX ? 0 : Math.PI / 2) + (chance(x, z, lv) < 0.5 ? Math.PI : 0);
      v.props.place('container', x, lv * 2.6, z, { turn, color });
      if (lv === 0) v.solid(x, 0, z, sx, 2.6, sz);
    }
    v.world.boxes[v.world.boxes.length - 1].max.y = n * 2.6;
    stacks++;
  }
  // tower crane: lattice mast, jib, counterweight
  const cx = 180;
  const cz = -50;
  if (v.free(cx, cz, 2)) {
    const H = 24;
    v.scene.add(piece('crane', cx, 0, cz));
    v.world.boxes.push({ min: new THREE.Vector3(cx - 1, 0, cz - 1), max: new THREE.Vector3(cx + 1, H, cz + 1) });
    // jib points west over the yard, high above every gate
    v.solid(cx - 15, H, cz, 32, 1, 1);
    v.solid(cx + 4, H - 1.5, cz, 3, 1.5, 1.6);
    v.solid(cx, H + 1, cz, 2.2, 2, 2);
    // hook cable
    const hx = cx - 10;
    if (v.free(hx, cz, 1)) {
      v.solid(hx, 6, cz, 0.6, 0.6, 0.6);
      v.world.segments.push({ a: new THREE.Vector3(hx, 6, cz), b: new THREE.Vector3(hx - 0.01, H, cz), r: 0.05 });
    }
  }
  // floodlights
  for (const [x, z] of [[124, 40], [180, 10], [124, -56], [150, 42], [182, -20]]) {
    if (!v.free(x, z, 1)) continue;
    v.solidPost(x, z, 14, 0.14);
    v.solid(x, 14, z, 2.2, 0.9, 0.5);
    v.props.place('flood', x, 0, z, { turn: Math.atan2(152 - x, -7 - z) });
  }
  // warehouse on the east edge (before the containers take the space)
  // oil drums and pallets
  for (let k = 0; k < 26; k++) {
    const x = 124 + r() * 56;
    const z = -56 + r() * 98;
    if (Math.hypot(x, z) > 184 || !v.free(x, z, 0.8)) continue;
    if (r() < 0.6) {
      v.solidPost(x, z, 0.9, 0.3);
      v.props.place('drum', x, 0, z, { turn: chance(x, z) * 6, color: ['#274f7d', '#8f2f28', '#35603f'][k % 3], reach: 140 });
    } else {
      const h = 0.15 + 0.5 * Math.floor(r() * 3);
      v.solid(x, 0, z, 1.2, h, 1.0);
      for (let i = 0; i < Math.round(h / 0.146); i++) v.props.place('pallet', x, i * 0.146, z, { turn: (chance(x, i) - 0.5) * 0.06, reach: 140 });
    }
  }
  for (const [x, z] of [[122, -50], [122, -40], [176, 40]]) v.flag(x, z, '#e8304a');
  v.cones();
}

// ---------------------------------------------------------------- figure eight: race venue
export function eightVenue(world, points, poles) {
  const v = new Venue(world, pathOf(points), { clear: 5 });
  const r = rand(5);
  const { x: cx, z: cz } = { x: (poles[0].x + poles[1].x) / 2, z: poles[0].z };
  kind(v.ground(cx, cz, 76, 40, '#4a5630', 0.006).material, 'lawn'); // mown field
  // mowing stripes
  for (let k = -3; k <= 3; k += 2) kind(v.ground(cx + k * 10, cz, 10, 40, '#566338', 0.007).material, 'lawn');
  // grandstand on the north side
  const gz = cz + 26;
  const concrete = kind(mat('#b9b6ae'), 'concrete');
  const sheet = kind(mat('#8f979d'), 'metal');
  for (let step = 0; step < 5; step++) v.box(cx, 0, gz + step * 1.1, 36, 0.5 + step * 0.55, 1.1, concrete, true);
  v.box(cx, 0, gz + 6.2, 37, 5.5, 0.3, sheet);
  v.box(cx, 5.2, gz + 2.8, 38, 0.25, 7, kind(mat('#a5333f'), 'metal'));
  // roof beams and fascia
  for (let x = -18; x <= 18; x += 4) v.box(cx + x, 5.02, gz + 2.8, 0.1, 0.18, 6.9, sheet, false);
  v.box(cx, 5.12, gz - 0.72, 38, 0.42, 0.06, mat('#e9e9e6'), false);
  for (const x of [-18, -6, 6, 18]) v.post(cx + x, gz + 0.1, 5.2, 0.1, '#8d939c', false);
  // spectators on the steps
  const shirts = ['#b8323b', '#2f5f9e', '#d3ad3c', '#4a8453', '#e6e6e2', '#26282c', '#c9702c'];
  for (let i = 0; i < 240; i++) r(); // (keeps the random sequence of the older layout)
  for (let step = 0; step < 5; step++)
    for (let i = 0; i < 48; i++) {
      const x = cx - 17.4 + i * 0.74;
      const y = 0.38 + step * 0.55;
      const z = gz + step * 1.1 + 0.2;
      v.props.place('seat', x, y, z, { turn: Math.PI, color: step % 2 ? '#2c5f9e' : '#d8d9d6', reach: 130 });
      if (chance(x, z) < 0.5)
        v.props.place('person_2', x, y, z - 0.02, { turn: Math.PI + chance(x, z, 1) - 0.5, color: shirts[Math.floor(chance(x, z, 2) * 7)] });
    }
  // barriers around the flying area, tents and flags
  v.barrier(cx - 38, cz + 21, cx + 38, cz + 21, 'NEO FPV CUP', '#1d3557');
  v.barrier(cx - 38, cz - 21, cx + 38, cz - 21, '安全飛行 FLY SAFE', '#e8304a');
  v.crowd(cx - 36, cz - 25, cx + 36, cz - 22.5, 70, r);
  for (const [x, col] of [[-30, '#e8304a'], [-24, '#ffffff'], [24, '#2f8cff'], [30, '#f2c230']]) v.tent(cx + x, cz - 28, col);
  for (let x = -36; x <= 36; x += 8) v.flag(cx + x, cz + 23.5, x % 16 ? '#f2c230' : '#e8304a');
  // pilots' box on the south side
  v.box(cx, 0, cz - 23.5, 4, 0.2, 2, kind(mat('#b39a78'), 'planks'), false);
  for (const s of [-1, 1]) v.props.place('person_3', cx + s * 0.8, 0.2, cz - 23.6, { color: s < 0 ? '#1d3557' : '#e8e8e4' });
  v.post(cx - 2, cz - 24.4, 2.2, 0.04, '#999', false);
  v.post(cx + 2, cz - 24.4, 2.2, 0.04, '#999', false);
  v.box(cx, 2.2, cz - 24.4, 4.3, 0.6, 0.08, new THREE.MeshLambertMaterial({ map: textTexture('PILOTS', '#1d3557', '#fff', 256, 64) }), false);
}

// ---------------------------------------------------------------- dolly: tree avenue
export function avenueVenue(world, z0, xStart, xEnd) {
  const v = new Venue(world, [{ x: xStart + 8, z: z0 }, { x: xEnd - 6, z: z0 }], { open: true, clear: 3.5 });
  const r = rand(7);
  v.ground(0, z0, 64, 7, '#a99d88', 0.006); // gravel avenue
  for (const side of [-1, 1]) {
    // trimmed hedge
    v.solid(0, 0, z0 + side * 5, 56, 1.1, 0.9);
    v.box(0, 0, z0 + side * 5, 55.6, 0.9, 0.6, kind(mat('#33451f'), 'hedge'), false);
    for (let i = 0; i < 80; i++)
      for (const y of [0.32, 0.76]) {
        const q = chance(i, side, y);
        world.nature.crop(-27.6 + i * 0.7, y, z0 + side * 5, 0.52, 0.36, 0.46, q, '#dfe6c4');
      }
    // tree rows
    for (let x = -26; x <= 26; x += 6.5) v.roundTree(x + r() * 0.6, z0 + side * 7.5, 7 + r() * 2, r() < 0.5 ? '#4c8a3a' : '#5a9640');
    // lamp posts between the trees
    for (let x = -23; x <= 23; x += 13) {
      v.solidPost(x, z0 + side * 4.1, 3.2, 0.06);
      v.props.place('lamp', x, 0, z0 + side * 4.1, { size: 0.535, turn: side > 0 ? Math.PI : 0 });
    }
  }
  // the shot's subject: a parked car in front of the nose at the start
  const carX = xStart + 6.5;
  v.solid(carX, 0.25, z0, 4.3, 0.75, 1.8);
  v.solid(carX - 0.2, 1.0, z0, 2.4, 0.6, 1.6);
  const parked = car('sedan', '#9e1f1c').g;
  parked.position.set(carX, 0, z0);
  v.scene.add(parked);
  // a fountain at the far end
  const fx = xEnd - 14;
  v.solidPost(fx, z0, 0.6, 2.2);
  v.scene.add(piece('fountain', fx, 0, z0));
  const pool = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 1.9, 0.05, 24), watery(new THREE.MeshPhongMaterial({ color: '#3f7f92' })));
  pool.position.set(fx, 0.48, z0);
  v.scene.add(pool);
  v.solidPost(fx, z0, 1.8, 0.25);
}

// ---------------------------------------------------------------- generic course venue
// Cones along the track, a start tent, flags and a ring of trees around the
// course (all kept clear of the flight path).
export function meadowVenue(world, gates, { color, seed, trees = 12, cones = '#f2f2f2' }) {
  const v = new Venue(world, pathOf(gates), { clear: 4.5 });
  const r = rand(seed);
  const xs = gates.map((g) => g.x);
  const zs = gates.map((g) => g.z);
  const x0 = Math.min(...xs) - 8;
  const x1 = Math.max(...xs) + 8;
  const z0 = Math.min(...zs) - 8;
  const z1 = Math.max(...zs) + 8;
  v.cones(cones, 5);
  const g0 = gates[0];
  // start tent and team flags beside gate 1
  for (const [dx, dz] of [[8, 6], [-8, 6], [8, -6], [-8, -6]])
    if (v.free(g0.x + dx, g0.z + dz, 2.2)) {
      v.tent(g0.x + dx, g0.z + dz, color);
      break;
    }
  for (let k = 0; k < 10; k++) {
    const x = x0 + r() * (x1 - x0);
    const z = z0 + r() * (z1 - z0);
    v.flag(x, z, k % 2 ? color : '#ffffff');
  }
  let n = 0;
  for (let k = 0; k < trees * 8 && n < trees; k++) {
    const x = x0 - 4 + r() * (x1 - x0 + 8);
    const z = z0 - 4 + r() * (z1 - z0 + 8);
    if (Math.hypot(x, z) > 205 || world.blocked(x, z, 0) === false) continue; // stay inside this area's keep-out
    if (r() < 0.5 ? v.pine(x, z, 6 + r() * 5) : v.roundTree(x, z, 5 + r() * 3)) n++;
  }
}
