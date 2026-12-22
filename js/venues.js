import * as THREE from '../vendor/three.module.js';
import { wallTexture, watery, windowFrames } from './scenery.js';
import { leafCrown, pineCrown, rockGeometry, tintedLeaf } from './foliage.js';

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
// shared shapes, made on first use
const made = {};
const crown = (name) => (made[name] ??= name === 'pine' ? pineCrown() : leafCrown(name === 'round0' ? 96 : 104, name === 'round0' ? 3 : 12));
const boulder = (i) => (made['rock' + (i % 4)] ??= rockGeometry(2 + (i % 4), 13));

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
    this.post(x, z, h, 0.04, '#d9d9d9');
    const cloth = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 1.6), mat(color, { side: THREE.DoubleSide }));
    cloth.position.set(x + 0.27, h - 0.9, z);
    this.add(cloth, false);
  }
  tent(x, z, color) {
    if (!this.free(x, z, 2.2)) return;
    for (const [dx, dz] of [[-1.4, -1.4], [1.4, -1.4], [-1.4, 1.4], [1.4, 1.4]]) this.post(x + dx, z + dz, 2.3, 0.04, '#cfcfcf', false);
    const roof = this.add(new THREE.Mesh(new THREE.ConeGeometry(2.2, 1.1, 4), mat(color)));
    roof.rotation.y = Math.PI / 4;
    roof.position.set(x, 2.85, z);
    this.world.boxes.push({ min: new THREE.Vector3(x - 1.5, 0, z - 1.5), max: new THREE.Vector3(x + 1.5, 3.4, z + 1.5) });
    const table = this.box(x, 0, z + 0.6, 2, 0.8, 0.7, '#f2f2f2', false);
    table.castShadow = false;
  }
  // a crowd of simple people standing in a strip (no colliders: behind barriers)
  crowd(x0, z0, x1, z1, n, r) {
    const body = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.2, 0.24, 1.15, 6), mat('#ffffff'), n);
    const head = new THREE.InstancedMesh(new THREE.SphereGeometry(0.15, 8, 6), mat('#e8c4a0'), n);
    const m = new THREE.Matrix4();
    const c = new THREE.Color();
    const shirts = ['#d8343f', '#2c6fd1', '#f2c230', '#3a9e4f', '#ffffff', '#222222', '#ff7a1a', '#8a4fd1'];
    for (let i = 0; i < n; i++) {
      const x = x0 + (x1 - x0) * r();
      const z = z0 + (z1 - z0) * r();
      const s = 0.9 + r() * 0.2;
      m.makeScale(s, s, s).setPosition(x, 0.58 * s, z);
      body.setMatrixAt(i, m);
      body.setColorAt(i, c.set(shirts[Math.floor(r() * shirts.length)]));
      m.makeScale(s, s, s).setPosition(x, 1.3 * s, z);
      head.setMatrixAt(i, m);
    }
    body.castShadow = true;
    this.scene.add(body, head);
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
    const cone = new THREE.InstancedMesh(new THREE.ConeGeometry(0.2, 0.55, 10), mat(color), spots.length);
    const m = new THREE.Matrix4();
    spots.forEach(([x, z], i) => {
      cone.setMatrixAt(i, m.makeTranslation(x, 0.275, z));
      this.world.spheres.push({ x, y: 0.2, z, r: 0.22 });
    });
    cone.castShadow = true;
    this.scene.add(cone);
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
    this.post(x, z, h * 0.35, h * 0.035, kind(mat('#6b4a2b'), 'bark'));
    const top = this.add(new THREE.Mesh(crown('pine'), tintedLeaf('pine', '#5d8a50')));
    top.scale.set(h * 0.2, h * 0.75, h * 0.2);
    top.rotation.y = x * 7;
    top.position.set(x, h * 0.6, z);
    for (let k = 0; k < 4; k++) {
      const y0 = h * (0.225 + 0.1875 * k);
      this.world.cylinders.push({ x, z, r: h * 0.2 * (1 - k / 4), y0, y1: y0 + h * 0.1875 });
    }
    return true;
  }
  roundTree(x, z, h, color = '#4c8a3a') {
    if (!this.free(x, z, h * 0.3)) return false;
    this.post(x, z, h * 0.5, 0.15, kind(mat('#6b4a2b'), 'bark'));
    const top = this.add(new THREE.Mesh(crown(Math.round(x + z) % 2 ? 'round1' : 'round0'), tintedLeaf('leaf', color)));
    top.scale.setScalar(h * 0.28);
    top.rotation.y = x * 7;
    top.position.set(x, h * 0.68, z);
    this.world.spheres.push({ x, y: h * 0.68, z, r: h * 0.27 });
    return true;
  }
}

const pathOf = (pts) => pts.map((p) => ({ x: p.x, z: p.z }));

// ---------------------------------------------------------------- west: canyon
export function canyonVenue(world, gates, start) {
  const v = new Venue(world, pathOf(gates), { clear: 4.5 });
  const r = rand(11);
  v.ground(-144, -1, 74, 96, '#a89a76', 0.006); // dry valley floor
  // creek winding down the valley (visual only)
  const creek = [];
  for (let z = -46; z <= 44; z += 2) creek.push(new THREE.Vector3(-150 + Math.sin(z / 9) * 7, 0.02, z));
  const tube = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(creek), 80, 0.9, 6),
    watery(
      new THREE.MeshPhongMaterial({
        color: '#3f6f78',
        polygonOffset: true,
        polygonOffsetFactor: -6,
        polygonOffsetUnits: -12,
      }),
    ),
  );
  tube.scale.y = 0.05;
  tube.position.y = 0.01;
  v.scene.add(tube);
  // cliffs: big rock masses along both valley walls
  const rockMat = kind(mat('#b39c78'), 'rock');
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
    const shape = boulder(rocks++);
    const rock = v.add(new THREE.Mesh(shape, rockMat));
    const wz = w; // round footprint so the collider can follow the surface
    rock.scale.set(w, h, wz);
    rock.rotation.y = r() * 6;
    rock.position.set(x, h * 0.45, z);
    v.rockCollider(shape, x, z, w, h * 0.45, h);
  }
  // boulders and pines on the slopes
  for (let k = 0; k < 40; k++) {
    const x = -178 + r() * 72;
    const z = -48 + r() * 96;
    if (r() < 0.6) v.pine(x, z, 6 + r() * 6);
    else if (v.free(x, z, 1.5)) {
      const s = 0.6 + r() * 1.2;
      const b = v.add(new THREE.Mesh(boulder(rocks++), rockMat));
      b.scale.setScalar(s);
      b.rotation.y = x * 5;
      b.position.set(x, s * 0.5, z);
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
  kind(v.ground(152, -7, 60, 102, '#8f9297', 0.006).material, 'asphalt'); // concrete yard
  // painted lane lines
  for (let z = -56; z <= 42; z += 6) v.ground(124, z, 0.2, 3, '#f2d14b', 0.011);
  const wx = 178.5;
  const wz = 0;
  if (v.freeRect(wx, wz, 7, 14)) {
    const shed = v.box(wx, 0, wz, 7, 7, 14, '#b9bfc6');
    shed.material = new THREE.MeshLambertMaterial({ map: wallTexture('#b9bfc6') });
    windowFrames(v.scene, 7, 7, 14, wx, wz, 0);
    v.box(wx, 7, wz, 7.4, 0.4, 14.4, '#5a6068');
    v.box(wx - 3.55, 0, wz + 2, 0.05, 4.5, 4, '#3e444b', false);
  }
  // containers: 6.1 × 2.6 × 2.4, stacked 1–3 high, axis-aligned
  const colors = ['#c0392b', '#2e6fb7', '#e2a22b', '#2f8f5b', '#8e8e8e', '#d35400', '#5d4b8a'].map((c) => kind(mat(c), 'corrugated'));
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
      v.box(x, lv * 2.6, z, sx, 2.6, sz, colors[Math.floor(r() * colors.length)], lv === 0);
    }
    v.world.boxes[v.world.boxes.length - 1].max.y = n * 2.6;
    stacks++;
  }
  // tower crane: lattice mast, jib, counterweight
  const cx = 180;
  const cz = -50;
  if (v.free(cx, cz, 2)) {
    const steel = '#f0b429';
    const H = 24;
    for (const [dx, dz] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]]) v.post(cx + dx, cz + dz, H, 0.08, steel, false);
    for (let y = 2; y < H; y += 2) v.box(cx, y, cz, 1.7, 0.08, 1.7, steel, false);
    v.world.boxes.push({ min: new THREE.Vector3(cx - 1, 0, cz - 1), max: new THREE.Vector3(cx + 1, H, cz + 1) });
    // jib points west over the yard, high above every gate
    v.box(cx - 15, H, cz, 32, 1, 1, steel);
    v.box(cx + 4, H - 1.5, cz, 3, 1.5, 1.6, '#555b63');
    v.box(cx, H + 1, cz, 2.2, 2, 2, '#e8e8e8');
    // hook cable
    const hx = cx - 10;
    if (v.free(hx, cz, 1)) {
      v.post(hx, cz, H, 0.03, '#333', false);
      v.box(hx, 6, cz, 0.6, 0.6, 0.6, '#d33');
      v.world.segments.push({ a: new THREE.Vector3(hx, 6, cz), b: new THREE.Vector3(hx - 0.01, H, cz), r: 0.05 });
    }
  }
  // floodlights
  for (const [x, z] of [[124, 40], [180, 10], [124, -56], [150, 42], [182, -20]]) {
    if (!v.free(x, z, 1)) continue;
    v.post(x, z, 14, 0.14, '#6b7077');
    v.box(x, 14, z, 2.2, 0.9, 0.5, new THREE.MeshBasicMaterial({ color: '#fffbe0' }));
  }
  // warehouse on the east edge (before the containers take the space)
  // oil drums and pallets
  for (let k = 0; k < 26; k++) {
    const x = 124 + r() * 56;
    const z = -56 + r() * 98;
    if (Math.hypot(x, z) > 184 || !v.free(x, z, 0.8)) continue;
    if (r() < 0.6) v.post(x, z, 0.9, 0.3, ['#1f5fa8', '#b33', '#2b7a3d'][k % 3]);
    else v.box(x, 0, z, 1.2, 0.15 + 0.5 * Math.floor(r() * 3), 1.0, '#b08a5a');
  }
  for (const [x, z] of [[122, -50], [122, -40], [176, 40]]) v.flag(x, z, '#e8304a');
  v.cones();
}

// ---------------------------------------------------------------- figure eight: race venue
export function eightVenue(world, points, poles) {
  const v = new Venue(world, pathOf(points), { clear: 5 });
  const r = rand(5);
  const { x: cx, z: cz } = { x: (poles[0].x + poles[1].x) / 2, z: poles[0].z };
  v.ground(cx, cz, 76, 40, '#6fae4f', 0.006); // mown field
  // mowing stripes
  for (let k = -3; k <= 3; k += 2) v.ground(cx + k * 10, cz, 10, 40, '#79b958', 0.007);
  // grandstand on the north side
  const gz = cz + 26;
  for (let step = 0; step < 5; step++) v.box(cx, 0, gz + step * 1.1, 36, 0.5 + step * 0.55, 1.1, step % 2 ? '#c9ced6' : '#b4bac3', true);
  v.box(cx, 0, gz + 6.2, 37, 5.5, 0.3, '#8d939c');
  v.box(cx, 5.2, gz + 2.8, 38, 0.25, 7, '#e8304a');
  for (const x of [-18, -6, 6, 18]) v.post(cx + x, gz + 0.1, 5.2, 0.1, '#8d939c', false);
  // spectators on the steps
  const people = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.2, 0.22, 0.9, 6), mat('#fff'), 120);
  const heads = new THREE.InstancedMesh(new THREE.SphereGeometry(0.15, 8, 6), mat('#e8c4a0'), 120);
  const m = new THREE.Matrix4();
  const c = new THREE.Color();
  const shirts = ['#d8343f', '#2c6fd1', '#f2c230', '#3a9e4f', '#ffffff', '#222222', '#ff7a1a'];
  for (let i = 0; i < 120; i++) {
    const step = Math.floor(r() * 5);
    const x = cx - 17 + r() * 34;
    const z = gz + step * 1.1 + 0.3;
    const y = 0.5 + step * 0.55;
    m.makeTranslation(x, y + 0.45, z);
    people.setMatrixAt(i, m);
    people.setColorAt(i, c.set(shirts[i % shirts.length]));
    m.makeTranslation(x, y + 1.05, z);
    heads.setMatrixAt(i, m);
  }
  v.scene.add(people, heads);
  // barriers around the flying area, tents and flags
  v.barrier(cx - 38, cz + 21, cx + 38, cz + 21, 'NEO FPV CUP', '#1d3557');
  v.barrier(cx - 38, cz - 21, cx + 38, cz - 21, '安全飛行 FLY SAFE', '#e8304a');
  v.crowd(cx - 36, cz - 25, cx + 36, cz - 22.5, 70, r);
  for (const [x, col] of [[-30, '#e8304a'], [-24, '#ffffff'], [24, '#2f8cff'], [30, '#f2c230']]) v.tent(cx + x, cz - 28, col);
  for (let x = -36; x <= 36; x += 8) v.flag(cx + x, cz + 23.5, x % 16 ? '#f2c230' : '#e8304a');
  // pilots' box on the south side
  v.box(cx, 0, cz - 23.5, 4, 0.2, 2, '#dfe3e8', false);
  v.post(cx - 2, cz - 24.4, 2.2, 0.04, '#999', false);
  v.post(cx + 2, cz - 24.4, 2.2, 0.04, '#999', false);
  v.box(cx, 2.2, cz - 24.4, 4.3, 0.6, 0.08, new THREE.MeshLambertMaterial({ map: textTexture('PILOTS', '#1d3557', '#fff', 256, 64) }), false);
}

// ---------------------------------------------------------------- dolly: tree avenue
export function avenueVenue(world, z0, xStart, xEnd) {
  const v = new Venue(world, [{ x: xStart + 8, z: z0 }, { x: xEnd - 6, z: z0 }], { open: true, clear: 3.5 });
  const r = rand(7);
  v.ground(0, z0, 64, 7, '#c9b48a', 0.006); // gravel avenue
  for (const side of [-1, 1]) {
    // trimmed hedge
    v.box(0, 0, z0 + side * 5, 56, 1.1, 0.9, kind(mat('#4f8040'), 'hedge'));
    // tree rows
    for (let x = -26; x <= 26; x += 6.5) v.roundTree(x + r() * 0.6, z0 + side * 7.5, 7 + r() * 2, r() < 0.5 ? '#4c8a3a' : '#5a9640');
    // lamp posts between the trees
    for (let x = -23; x <= 23; x += 13) {
      v.post(x, z0 + side * 4.1, 3.2, 0.06, '#2d2f33');
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), new THREE.MeshBasicMaterial({ color: '#fff6d0' }));
      lamp.position.set(x, 3.35, z0 + side * 4.1);
      v.scene.add(lamp);
    }
  }
  // the shot's subject: a parked car in front of the nose at the start
  const carX = xStart + 6.5;
  v.box(carX, 0.25, z0, 4.3, 0.75, 1.8, '#c62d3a');
  v.box(carX - 0.2, 1.0, z0, 2.4, 0.6, 1.6, '#c62d3a');
  v.box(carX - 0.2, 1.05, z0, 2.45, 0.45, 1.62, new THREE.MeshPhongMaterial({ color: '#25313d', shininess: 120 }), false);
  for (const [dx, dz] of [[-1.4, -0.9], [1.4, -0.9], [-1.4, 0.9], [1.4, 0.9]]) {
    const wheel = v.add(new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.33, 0.25, 14), mat('#1b1b1b')));
    wheel.rotation.x = Math.PI / 2;
    wheel.position.set(carX + dx, 0.33, z0 + dz);
  }
  // a fountain at the far end
  const fx = xEnd - 14;
  v.post(fx, z0, 0.6, 2.2, '#cfcac0');
  const pool = new THREE.Mesh(new THREE.CylinderGeometry(1.9, 1.9, 0.05, 24), watery(new THREE.MeshPhongMaterial({ color: '#3f7f92' })));
  pool.position.set(fx, 0.62, z0);
  v.scene.add(pool);
  v.post(fx, z0, 1.8, 0.25, '#e0dbd0');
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
