// Race track south of home with five cars racing around it, for practising
// follow / chase shots. The cars run on simulation time (step() is called
// from the physics loop), so they stop when the game pauses.
import * as THREE from '../vendor/three.module.js';
import { car as kitCar, piece } from './kit.js';
import { chance } from './foliage.js';
import { F1, groundAt, land } from './place.js';

// Corners of the closed loop (x, z, radius), driven in this order: straights
// joined by arcs. One long straight to get up to speed, then hard braking into
// a hairpin, an S around the pit building and five hairpins in a row.
export const TRACK_CORNERS = [
  [-63, -62.5, 9.5], // end of the long north straight, driven westward
  [-64, -86, 9],
  [-30, -79, 7.8],
  [-41, -104, 7.8],
  [9, -103.5, 12], // past the grandstand
  [26, -109, 10.5],
  [30, -79.5, 9.5],
  [50, -80.5, 9.5],
  [49, -108.5, 9.5],
  [69, -108.5, 9.5],
  [70, -79.5, 9.5],
  [89.5, -80.5, 9.5],
  [89, -108, 9],
  [107.5, -108, 9.2],
  [107.5, -62.5, 12],
];
// How the cars drive (m/s and m/s²). corner(k): speed the tyres hold in a bend
// of 1/k metres; pull(v): engine, less push the faster it goes. Estimates.
const PACE = {
  small: {
    top: 14,
    corner: (k) => Math.sqrt(6.5 / k),
    brake: () => 8,
    pull: (v) => Math.min(5, 45 / Math.max(v, 1)),
    grip: () => 6.5,
    jerk: 40,
    shift: 1.8,
  },
  // Formula cars: downforce grows with v², so fast bends and hard braking at
  // speed; about 1000 hp at 800 kg against drag, a little over 300 km/h
  race: {
    top: 90,
    corner: (k) => Math.min(k > 0.0062 ? Math.sqrt(17 / (k - 0.006)) : 1e3, Math.sqrt(46 / k)),
    brake: (v) => Math.min(46, 17 + 0.0065 * v * v),
    pull: (v) => Math.min(11.5, 900 / Math.max(v, 1)) - 0.00125 * v * v,
    grip: (v) => Math.min(46, 17 + 0.006 * v * v), // sideways, m/s²
    jerk: 260,
    shift: 3.2,
  },
};
// a lap whose straights are driven at `top` m/s, for the drone to keep up with:
// the faster it is, the harder the cars corner, brake and pull away
function gentle(top) {
  const u = top / 11;
  return {
    top,
    corner: (k) => Math.sqrt((3 * u) / k),
    brake: () => 5 * u ** 0.7,
    pull: (v) => Math.min(4 * u ** 0.6, (40 * u * u) / Math.max(v, 1)),
    grip: () => 3 * u,
    jerk: 40 * u,
    shift: Math.min(3.2, 1.8 * u ** 0.5),
  };
}
// the race at a share of its real speed
function share(p) {
  const r = PACE.race;
  return {
    top: r.top * p,
    corner: (k) => r.corner(k) * p,
    brake: (v) => r.brake(v / p) * p * p,
    pull: (v) => r.pull(v / p) * p * p,
    grip: (v) => r.grip(v / p) * p * p,
    jerk: r.jerk * p ** 3 + 20,
    shift: r.shift * p + 0.6,
  };
}
const START_X = -22; // the start line crosses the north straight here
// keep-out for random trees and scenery
export const TRACK_RECT = { x0: -72, x1: 116, z0: -117, z1: -54 };
const WIDTH = F1 ? 13 : 10;
const ON_ROAD = 0.027; // the road lies 3 cm above its centre line; tyres sink in a little
const N = F1 ? 2400 : 1200; // samples along the loop
const WIDE = F1 ? 4 : 1; // how much gentler the bends are than on the small track
const SIDE = F1 ? WIDTH / 2 - 1.8 : 2.6; // how far the racing line strays from the middle

// Level the ground across the track and its verges, as the builders of a real
// one do, so that no grass pokes through; it runs into the slope 20-40 m out.
function roadbed(pts) {
  const { side, cell, h } = land.fine;
  const near = new Float32Array(h.length).fill(1e9);
  const sum = new Float64Array(h.length);
  const weight = new Float64Array(h.length);
  const R = 40;
  for (const p of pts) {
    const u = (p.x - land.mid[0]) / cell + (side - 1) / 2;
    const v = (p.z - land.mid[1]) / cell + (side - 1) / 2;
    for (let j = Math.max(0, Math.ceil(v - R / cell)); j <= Math.min(side - 1, v + R / cell); j++)
      for (let i = Math.max(0, Math.ceil(u - R / cell)); i <= Math.min(side - 1, u + R / cell); i++) {
        const k = j * side + i;
        const d2 = ((i - u) ** 2 + (j - v) ** 2) * cell * cell;
        const w = 1 / (d2 + 2) ** 4;
        near[k] = Math.min(near[k], d2);
        sum[k] += w * p.y;
        weight[k] += w;
      }
  }
  for (let k = 0; k < h.length; k++) {
    if (!weight[k]) continue;
    const t = Math.min(1, Math.max(0, (Math.sqrt(near[k]) - 20) / 20));
    const mix = 1 - t * t * (3 - 2 * t);
    h[k] += ((sum[k] / weight[k]) - 0.06 - h[k]) * mix;
  }
}

function surveyed() {
  const pts = land.track.map((p) => new THREE.Vector3(...p));
  // lie on the highest bit of ground across the track, so no grass pokes through
  const high = pts.map((p, i) => {
    const t = pts[(i + 1) % N].clone().sub(p).setY(0).normalize();
    return Math.max(...[-7, -3.5, 0, 3.5, 7].map((o) => groundAt(p.x - t.z * o, p.z + t.x * o)));
  });
  pts.forEach((p, i) => {
    let top = 0;
    for (let j = -6; j <= 6; j++) top += Math.max(high[(i + j + N) % N], high[(i + j + 1 + N) % N]);
    p.y = top / 13;
  });
  roadbed(pts);
  return { pts, length: pts.reduce((sum, p, i) => sum + p.distanceTo(pts[(i + 1) % N]), 0) };
}

// evenly spaced points along the loop, starting at the start line
function centreline() {
  const V = TRACK_CORNERS.map(([x, z]) => new THREE.Vector2(x, z));
  const line = [new THREE.Vector2(START_X, V[0].y)];
  V.forEach((v, i) => {
    const r = TRACK_CORNERS[i][2];
    const a = V[(i - 1 + V.length) % V.length].clone().sub(v).normalize();
    const b = V[(i + 1) % V.length].clone().sub(v).normalize();
    const half = Math.acos(a.dot(b)) / 2;
    const c = a.clone().add(b).normalize().multiplyScalar(r / Math.sin(half)).add(v);
    const from = a.multiplyScalar(r / Math.tan(half)).add(v).sub(c).angle();
    const to = b.multiplyScalar(r / Math.tan(half)).add(v).sub(c).angle();
    const sweep = Math.atan2(Math.sin(to - from), Math.cos(to - from));
    const n = Math.ceil((Math.abs(sweep) * r) / 0.3);
    for (let k = 0; k <= n; k++) {
      const w = from + (sweep * k) / n;
      line.push(new THREE.Vector2(c.x + r * Math.cos(w), c.y + r * Math.sin(w)));
    }
  });
  line.push(line[0]);
  const along = [0];
  for (let i = 1; i < line.length; i++) along.push(along[i - 1] + line[i].distanceTo(line[i - 1]));
  const length = along.at(-1);
  let k = 0;
  let pts = Array.from({ length: N }, (_, i) => {
    const s = (length * i) / N;
    while (along[k + 1] < s) k++;
    const p = line[k].clone().lerp(line[k + 1], (s - along[k]) / (along[k + 1] - along[k]));
    return new THREE.Vector3(p.x, 0, p.y);
  });
  // ease into the arcs, so the steering turns gradually (as on a real track)
  for (let pass = 0; pass < 2; pass++)
    pts = pts.map((_, i) => {
      const m = new THREE.Vector3();
      for (let j = -5; j <= 5; j++) m.add(pts[(i + j + N) % N]);
      return m.divideScalar(11);
    });
  return { pts, length: pts.reduce((sum, p, i) => sum + p.distanceTo(pts[(i + 1) % N]), 0) };
}

function asphaltTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#3a3b3c';
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 900; i++) {
    const v = 50 + Math.random() * 30;
    g.fillStyle = `rgba(${v},${v},${v + 1},0.6)`;
    g.fillRect(Math.random() * 128, Math.random() * 128, 1.5, 1.5);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Drawn a little nearer than they are, so that thin layers on the ground keep
// their order far away. Only a little: the road would cover the tyres on it.
export function flat(color, layer, extra = {}) {
  layer = Math.max(0, layer - (F1 ? 2 : 1));
  return new THREE.MeshLambertMaterial({
    color,
    polygonOffset: true,
    polygonOffsetFactor: -layer,
    polygonOffsetUnits: -2 * layer,
    ...extra,
  });
}

// a ribbon following the samples between lateral offsets a..b (metres, + = left)
export function ribbon(samples, a, b, mat, y = 0.02, uvScale = 1, closed = true) {
  const pos = [];
  const uv = [];
  const idx = [];
  let along = 0;
  const count = closed ? samples.length : samples.length - 1;
  for (let i = 0; i <= count; i++) {
    const s = samples[i % samples.length];
    if (i > 0) along += samples[i - 1].p.distanceTo(s.p);
    const from = typeof a === 'function' ? a(i % samples.length) : a;
    for (const off of [from, typeof b === 'function' ? b(i % samples.length) : b]) {
      pos.push(s.p.x + s.n.x * off, s.p.y + y, s.p.z + s.n.z * off);
      uv.push((off - from) / uvScale, along / uvScale);
    }
    if (i > 0) {
      const k = i * 2;
      idx.push(k - 2, k - 1, k, k - 1, k + 1, k); // counter-clockwise from above, so the faces point up
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, mat);
  m.receiveShadow = true;
  return m;
}

// red glow around lit brake lights, so they can be read from a following drone
let glow;
function brakeGlow() {
  if (!glow) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const x = c.getContext('2d');
    const r = x.createRadialGradient(32, 32, 2, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,90,60,1)');
    r.addColorStop(0.25, 'rgba(255,25,12,.55)');
    r.addColorStop(1, 'rgba(255,0,0,0)');
    x.fillStyle = r;
    x.fillRect(0, 0, 64, 64);
    glow = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), blending: THREE.AdditiveBlending, depthWrite: false });
    glow.color.setRGB(2.2, 2.2, 2.2);
  }
  const pair = new THREE.Group();
  // formula cars carry one light at the back and a strip on each wing plate
  for (const [x, y, z, w, h] of F1
    ? [[0, 0.34, 2.8, 0.6, 0.6], [-0.5, 0.78, 2.88, 0.3, 0.7], [0.5, 0.78, 2.88, 0.3, 0.7]]
    : [[-0.62, 0.68, 2.34, 1, 0.5], [0.62, 0.68, 2.34, 1, 0.5]]) {
    const light = new THREE.Sprite(glow);
    light.position.set(x, y, z);
    light.scale.set(w, h, 1);
    pair.add(light);
  }
  pair.visible = false;
  return pair;
}

// the soft dark patch where a car stands: the sun's shadow map is too coarse
// for the last centimetres under the tyres and the floor
let patch;
function underside() {
  if (!patch) {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 128;
    const x = c.getContext('2d');
    x.filter = 'blur(5px)';
    x.fillStyle = 'rgba(0,0,0,.55)';
    x.fillRect(17, 22, 30, 84); // floor
    x.filter = 'blur(3px)';
    x.fillStyle = 'rgba(0,0,0,.85)';
    for (const u of [11, 45]) for (const v of [24, 92]) x.fillRect(u, v, 8, 12); // tyres
    patch = new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(c),
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -8,
    });
    patch.userData.raw = true;
  }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(3, 6.4).rotateX(-Math.PI / 2), patch);
  m.position.y = 0.012;
  return m;
}

// car points along local -Z; the model points along +x
function raceCar(body, accent, number) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = '#f6f6f2';
  x.fillRect(0, 0, 128, 128);
  x.fillStyle = '#111';
  x.font = 'bold 92px sans-serif';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText(String(number), 64, 70);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const { g: model, wheels, look } = kitCar(F1 ? 'formula' : 'gt', body, accent, { number: new THREE.MeshLambertMaterial({ map }) });
  model.rotation.y = Math.PI / 2;
  const g = new THREE.Group();
  g.add(model);
  const lights = brakeGlow();
  g.add(lights, underside());
  for (const w of wheels) w.rotation.order = 'YXZ'; // steer, then roll
  return { g, wheels, look, lights, body: model.children[0] };
}

export class RaceTrack {
  constructor(world) {
    this.world = world;
    const scene = world.scene;
    const { pts, length } = F1 ? surveyed() : centreline();
    this.length = length;
    this.half = WIDTH / 2;
    this.samples = pts.map((p, i) => {
      const next = pts[(i + 1) % N];
      const t = next.clone().sub(p).setY(0).normalize();
      return { p, t, n: new THREE.Vector3(-t.z, 0, t.x) };
    });
    const ds = this.length / N;
    // way to go per sample, with the slope: the cars follow this
    this.samples.forEach((q, i) => (q.go = pts[(i + 1) % N].clone().sub(pts[(i - 1 + N) % N]).multiplyScalar(0.5)));
    for (let i = 0; i < N; i++) {
      const a = this.samples[(i - 3 + N) % N].t;
      const b = this.samples[(i + 3) % N].t;
      const turn = Math.atan2(a.x * b.z - a.z * b.x, a.x * b.x + a.z * b.z);
      this.samples[i].k = Math.abs(turn) / (6 * ds); // 1 / radius
      this.samples[i].turn = Math.sign(turn);
    }
    this.minRadius = 1 / Math.max(...this.samples.map((s) => s.k));
    // racing line: wide on the way in, close to the kerb at the apex, wide out
    const bend = this.samples.map((q) => q.turn * q.k);
    const blur = (list, metres) => {
      const half = Math.round(metres / ds);
      let sum = 0;
      for (let j = -half; j <= half; j++) sum += list[(j + N) % N];
      return list.map((_, i) => {
        const mean = sum / (2 * half + 1);
        sum += list[(i + half + 1) % N] - list[(i - half + N) % N];
        return mean;
      });
    };
    const tight = blur(blur(bend, 5 * WIDE), 4 * WIDE);
    const wide = blur(blur(bend, 16 * WIDE), 10 * WIDE);
    // + = left of the driving direction; turn > 0 bends towards the +n side
    const offsets = tight.map((q, i) => Math.max(-SIDE, Math.min(SIDE, (F1 ? 260 : 38) * (q - 0.75 * wide[i]))));
    this.line = blur(offsets, 3 * WIDE);
    this.slope = this.line.map((q, i) => (this.line[(i + 1) % N] - q) / ds);
    const path = this.samples.map((q, i) => q.p.clone().addScaledVector(q.n, this.line[i]));
    // signed bend of the line actually driven, 1 / m
    this.curve = blur(
      path.map((q, i) => {
        const a = q.clone().sub(path[(i - 4 + N) % N]);
        const b = path[(i + 4) % N].clone().sub(q);
        return Math.atan2(a.x * b.z - a.z * b.x, a.x * b.x + a.z * b.z) / ((a.length() + b.length()) / 2);
      }),
      1.5 * WIDE,
    );
    this.setPace(F1 ? 'race' : 'small');
    this._surface(scene);
    this._cars(scene);
  }

  // speed of the cars on the big circuit: a share of the real one (0..1), or
  // null for a pace that a drone flying `reach` m/s can follow
  tempo(part, reach) {
    if (F1) this.setPace(part ? share(part) : gentle(Math.max(4, reach * 0.88)));
  }
  setPace(pace) {
    if (typeof pace === 'string') pace = PACE[pace];
    this.pace = pace;
    const ds = this.length / N;
    // speed profile: the grip limit in each bend, then what the engine and the
    // brakes can do in between. The straight is a little faster than a Neo 2 in
    // S mode (12 m/s); the drone catches up by cutting across the hairpins.
    const v = this.curve.map((k) => Math.min(pace.top, pace.corner(Math.max(Math.abs(k), 1e-4))));
    for (let i = 0; i < N * 2; i++) {
      const a = i % N;
      const b = (i + 1) % N;
      v[b] = Math.min(v[b], Math.sqrt(v[a] ** 2 + 2 * pace.pull(v[a]) * ds));
    }
    for (let i = N * 2; i > 0; i--) {
      const a = i % N;
      const b = (i - 1 + N) % N;
      v[b] = Math.min(v[b], Math.sqrt(v[a] ** 2 + 2 * pace.brake(v[a]) * 0.85 * ds));
    }
    this.speed = v;
  }

  _surface(scene) {
    const tex = asphaltTexture();
    tex.repeat.set(1, 1);
    const tarmac = flat('#ffffff', 3, { map: tex });
    tarmac.userData.surface = 'track';
    const road = ribbon(this.samples, -WIDTH / 2, WIDTH / 2, tarmac, 0.03, 6);
    // for the rubber on the road: metres from the racing line, along, across
    const mark = new Float32Array((N + 1) * 6);
    for (let i = 0; i <= N; i++)
      for (const side of [0, 1]) {
        const x = (side - 0.5) * WIDTH;
        mark.set([x - this.line[i % N], i * (this.length / N), x + WIDTH / 2], (i * 2 + side) * 3);
      }
    road.geometry.setAttribute('road', new THREE.BufferAttribute(mark, 3));
    scene.add(road);
    // run-off gravel and grass verge
    const verge = F1 ? this._runoff() : [WIDTH / 2 + 3, WIDTH / 2 + 3];
    scene.add(ribbon(this.samples, F1 ? (i) => -verge[0][i] : -verge[0], -WIDTH / 2, flat('#9f9684', 2), 0.025));
    scene.add(ribbon(this.samples, WIDTH / 2, F1 ? (i) => verge[1][i] : verge[1], flat('#9f9684', 2), 0.025));
    // white edge lines
    const white = flat('#d2d1ca', 4);
    white.userData.surface = 'asphalt';
    scene.add(ribbon(this.samples, -WIDTH / 2 + 0.25, -WIDTH / 2 + 0.45, white, 0.035));
    scene.add(ribbon(this.samples, WIDTH / 2 - 0.45, WIDTH / 2 - 0.25, white, 0.035));
    // red / white kerbs along both edges of every corner: continuous striped
    // strips (separate blocks overlapped on the inside of bends and flickered)
    const stripes = document.createElement('canvas');
    stripes.width = 4;
    stripes.height = 32;
    const sg = stripes.getContext('2d');
    sg.fillStyle = '#a01710';
    sg.fillRect(0, 0, 4, 16);
    sg.fillStyle = '#c9c8c2';
    sg.fillRect(0, 16, 4, 16);
    const stripeTex = new THREE.CanvasTexture(stripes);
    stripeTex.wrapS = stripeTex.wrapT = THREE.RepeatWrapping;
    stripeTex.magFilter = THREE.NearestFilter;
    const kerbMat = flat('#ffffff', 5, { map: stripeTex });
    kerbMat.userData.surface = 'asphalt';
    const runs = [];
    let run = null;
    for (let i = 0; i < N; i++) {
      const hot = this.samples[i].k >= 1 / (F1 ? 170 : 45);
      if (hot) (run ??= []).push(this.samples[i]);
      else if (run) {
        runs.push(run);
        run = null;
      }
    }
    if (run) runs.push(run);
    for (const r of runs) {
      if (r.length < 3) continue;
      // uvScale 2: one red + white pair every 2 m
      scene.add(ribbon(r, WIDTH / 2, WIDTH / 2 + 1.1, kerbMat, 0.04, 2, false));
      scene.add(ribbon(r, -WIDTH / 2 - 1.1, -WIDTH / 2, kerbMat, 0.04, 2, false));
    }
    // start / finish: checkered strip across the track
    const sf = this.samples[0];
    const check = document.createElement('canvas');
    check.width = 160;
    check.height = 16;
    const cg = check.getContext('2d');
    for (let i = 0; i < 20; i++)
      for (let j = 0; j < 2; j++) {
        cg.fillStyle = (i + j) % 2 ? '#111' : '#fff';
        cg.fillRect(i * 8, j * 8, 8, 8);
      }
    const checkTex = new THREE.CanvasTexture(check);
    const line = new THREE.Mesh(new THREE.PlaneGeometry(WIDTH, 1.2), Object.assign(flat('#ffffff', 6, { map: checkTex }), { userData: { surface: 'asphalt' } }));
    line.rotation.x = -Math.PI / 2;
    line.rotation.z = Math.atan2(sf.n.x, -sf.n.z) + Math.PI / 2;
    line.position.set(sf.p.x, sf.p.y + 0.05, sf.p.z);
    scene.add(line);
    this._dressing(scene);
  }

  // cars are only shown while a race runs
  _cars(scene) {
    this.group = new THREE.Group();
    this.group.visible = false;
    this.group.userData.moving = true;
    scene.add(this.group);
    const liveries = [
      ['紅車', '#d42b2b', '#ffd23f', 7],
      ['藍車', '#1f5fd1', '#ffffff', 23],
      ['黃車', '#f2c418', '#1a1a1a', 11],
      ['綠車', '#16a05a', '#ffffff', 4],
      ['白車', '#eef0f2', '#e53935', 88],
      ...(F1 ? [['橘車', '#f07a13', '#15325c', 14], ['黑車', '#1b1d22', '#38d6c4', 31], ['粉車', '#e78ab4', '#2a49c9', 10]] : []),
    ];
    this.cars = liveries.map(([name, body, accent, number], i) => {
      const car = { name, number, color: body, ...raceCar(body, accent, number) };
      car.box = { min: new THREE.Vector3(), max: new THREE.Vector3() };
      car.pos = new THREE.Vector3();
      car.dir = new THREE.Vector3(0, 0, -1);
      car.skill = 1 - i * 0.0037;
      car.phase = i * 1.7;
      this.group.add(car.g);
      return car;
    });
    this.active = false;
    this.time = 0;
    this._grid();
  }

  // how far from the middle a driven car can get (side: -1 left, 1 right)
  wall(i, side) {
    if (!F1) return WIDTH / 2 + 1.4;
    const s = (i * this.length) / N;
    const pits = side < 0 && (s > this.length - 215 || s < 110); // the pit wall
    return Math.min(this.apron[side > 0 ? 1 : 0][i] - 0.4, pits ? WIDTH / 2 + 1.8 : Infinity);
  }

  // put the cars on a staggered grid behind the start line and start racing
  start() {
    if (this.keep && this.active) return; // someone is driving: no new grid
    this._grid();
    if (!this.active) for (const car of this.cars) this.world.dynamicBoxes.push(car.box);
    this.active = true;
    this.group.visible = true;
    this.step(0);
  }
  _grid() {
    this.time = 0;
    this.cars.forEach((car, i) => {
      if (car.human) return;
      car.s = this.length - 6 - i * 9;
      car.lane = i % 2 ? -2.6 : 2.6;
      car.v = 0;
      car.acc = 0;
      car.drift = 0; // sideways speed
      car.passing = null;
      car.yaw = null;
      car.lean = 0;
      car.dive = 0;
      car.steer = 0;
      car.braking = 0;
      car.dist = -i * 9; // total distance driven, for the running order
      this.at(car.s, car.lane, car.pos);
    });
  }
  stop() {
    if (this.keep) return;
    if (F1) return this.start(); // there the race never ends
    if (!this.active) return;
    this.active = false;
    this.group.visible = false;
    const boxes = this.world.dynamicBoxes;
    for (const car of this.cars) boxes.splice(boxes.indexOf(car.box), 1);
  }

  _dressing(scene) {
    if (F1) return; // circuit.js furnishes the big circuit
    const world = this.world;
    const solid = (x, z, w, h, d, y0 = 0) =>
      world.boxes.push({ min: new THREE.Vector3(x - w / 2, y0, z - d / 2), max: new THREE.Vector3(x + w / 2, y0 + h, z + d / 2) });
    const props = world.nature.props;
    // pit garage in the infield, with a gantry over the start line
    solid(-6, -84, 28, 4, 6);
    solid(-6, -84, 28.6, 0.5, 6.6, 4);
    scene.add(piece('pit', -6, 0, -84));
    const sf = this.samples[0];
    for (const side of [-1, 1]) {
      const p = sf.p.clone().addScaledVector(sf.n, side * 7.6);
      solid(p.x, p.z, 0.4, 6.4, 0.4);
    }
    scene.add(piece('gantry', sf.p.x, 0, sf.p.z, Math.atan2(sf.n.x, sf.n.z) + Math.PI / 2));
    const bw = 15.6; // the gantry spans more than the track
    const bc = Math.abs(sf.n.x);
    const bs = Math.abs(sf.n.z);
    world.boxes.push({
      min: new THREE.Vector3(sf.p.x - (bw * bc) / 2 - 0.2, 5.9, sf.p.z - (bw * bs) / 2 - 0.2),
      max: new THREE.Vector3(sf.p.x + (bw * bc) / 2 + 0.2, 6.9, sf.p.z + (bw * bs) / 2 + 0.2),
    });
    // tyre walls on the outside of the corners
    for (let i = 0; i < N; i += 4) {
      const s = this.samples[i];
      if (s.k < 1 / 40) continue;
      // outside of the turn is opposite the turn direction
      const p = s.p.clone().addScaledVector(s.n, -s.turn * (WIDTH / 2 + 4.2));
      // where two parts of the track run close together there is no room
      if (this.samples.some((q) => q.p.distanceTo(p) < WIDTH / 2 + 2)) continue;
      props.place('tyres', p.x, 0, p.z, { turn: i });
      world.cylinders.push({ x: p.x, z: p.z, r: 0.45, y0: 0, y1: 0.9 });
    }
    // grandstand on the south side, facing the track
    // four rising rows, just outside the gravel of the south straight
    const concrete = new THREE.MeshLambertMaterial({ color: '#b9b6ae' });
    concrete.userData.surface = 'concrete';
    const crowdColors = ['#c43a35', '#d9b53a', '#2f6fae', '#4b8a4e', '#c9792f', '#e8e8e4', '#30343c'];
    for (let k = 0; k < 4; k++) {
      const h = 0.5 + k * 0.5;
      const z = -112.4 - k * 0.8;
      const step = new THREE.Mesh(new THREE.BoxGeometry(30, h, 0.8), concrete);
      step.position.set(-20, h / 2, z);
      step.castShadow = step.receiveShadow = true;
      scene.add(step);
      solid(-20, z, 30, h, 0.8);
      for (let i = 0; i < 48; i++) {
        const x = -34.7 + i * 0.625;
        props.place('seat', x, h - 0.12, z - 0.12, { color: k % 2 ? '#2c5f9e' : '#a8343a', reach: 130 });
        if (chance(x, z) < 0.5)
          props.place('person_2', x, h - 0.12, z - 0.1, { turn: chance(x, z, 1) - 0.5, color: crowdColors[Math.floor(chance(x, z, 2) * 7)] });
      }
    }
    // flags in the infield, behind the pit garage
    for (let k = 0; k < 5; k++) {
      const x = -18 + k * 7;
      const z = -76;
      props.place('flag', x, 0, z, { size: 1.1, turn: 0.3, color: crowdColors[k] });
      world.cylinders.push({ x, z, r: 0.12, y0: 0, y1: 5 });
    }
  }

  // Paved and gravel ground beside the big circuit, as distances from the middle:
  // wide on the outside of bends. [0]: left of the driving direction, [1]: right.
  _runoff() {
    const ease = (list) => {
      const half = 14;
      return list.map((_, i) => {
        let m = 0;
        for (let j = -half; j <= half; j++) m += list[(i + j + N) % N];
        return m / (2 * half + 1);
      });
    };
    this.apron = [-1, 1].map((side) => ease(this.samples.map((q) => WIDTH / 2 + 2 + (q.turn === -side ? 9.5 * Math.min(1, q.k * 70) : 0))));
    // where another part of the track passes close by at another height, the
    // paving ends before the bank between them
    this.apron.forEach((list, w) => {
      const room = this.samples.map((q) => {
        const n = w ? 1 : -1;
        let o = WIDTH / 2 + 1.2;
        while (o < 20 && groundAt(q.p.x + q.n.x * n * (o + 1.5), q.p.z + q.n.z * n * (o + 1.5)) < q.p.y - 0.01) o += 0.5;
        return o;
      });
      for (let i = 0; i < N; i++) for (let j = -6; j <= 6; j++) list[i] = Math.min(list[i], room[(i + j + N) % N]);
    });
    return this.apron;
  }

  // position on the loop for distance s and lateral offset (+ = left)
  at(s, lane, out = new THREE.Vector3()) {
    const f = (((s % this.length) + this.length) % this.length) / (this.length / N);
    const i = Math.floor(f);
    const a = this.samples[i % N];
    const b = this.samples[(i + 1) % N];
    const u = f - i;
    // a cubic through the samples: no corners at the joints
    const u2 = u * u;
    const u3 = u2 * u;
    out
      .copy(a.p)
      .multiplyScalar(2 * u3 - 3 * u2 + 1)
      .addScaledVector(b.p, 3 * u2 - 2 * u3)
      .addScaledVector(a.go, u3 - 2 * u2 + u)
      .addScaledVector(b.go, u3 - u2);
    out.x += (a.n.x + (b.n.x - a.n.x) * u) * lane;
    out.z += (a.n.z + (b.n.z - a.n.z) * u) * lane;
    return out;
  }
  index(s) {
    return Math.floor(((((s % this.length) + this.length) % this.length) / this.length) * N) % N;
  }
  speedAt(s) {
    return this.speed[this.index(s)];
  }

  step(dt) {
    if (!this.active) return;
    this.time += dt;
    const L = this.length;
    const gapTo = (from, to) => (((to.s - from.s) % L) + L) % L; // how far `to` is ahead of `from`
    const maxLane = WIDTH / 2 - 1.4;
    for (const car of this.cars) {
      if (car.human) continue; // driven by a person (driver.js)
      // nearest car ahead, and anyone alongside
      let ahead = null;
      let gap = Infinity;
      let alongside = null;
      for (const o of this.cars) {
        if (o === car || (o.human && Math.abs(o.lane) > WIDTH / 2 + 2)) continue;
        const g = gapTo(car, o);
        if (g < gap) {
          gap = g;
          ahead = o;
        }
        const back = L - g; // o is this far behind
        if ((g < 6 || back < 6) && Math.abs(o.lane - car.lane) < 4.6) alongside = o;
      }
      // pace drifts per car so positions keep changing; slipstream helps a
      // car closing in from behind (none when alongside)
      let pace =
        car.skill *
        (1 + 0.05 * Math.sin(this.time * 0.17 + car.phase) + 0.025 * Math.sin(this.time * 0.43 + car.phase * 2));
      if (gap > 5 && gap < 35) pace += 0.035 * Math.min(1, (35 - gap) / 15);
      const i = this.index(car.s);
      let target = Math.max(3, this.speedAt(car.s + car.v * 0.12) * pace);
      // lane choice: the racing line, moved over just as far as needed to pass
      // the car ahead (one side is kept until it is done) or to leave room for
      // a car alongside
      const lane = this.line[i];
      let wantLane = lane;
      // a person may be slow or stand still: see that from further away
      const look = ahead?.human ? Math.max(24, (car.v - ahead.v) * 2.4) : 24;
      if (gap < look && ahead.v < car.v + 6) {
        if (car.passing !== ahead) {
          car.passing = ahead;
          car.side = ahead.lane > 0 ? -1 : 1;
        }
        const clear = 3.4 * Math.min(1, (look - gap) / (look * 0.4));
        wantLane = car.side > 0 ? Math.max(lane, ahead.lane + clear) : Math.min(lane, ahead.lane - clear);
      } else car.passing = null;
      if (alongside) wantLane = car.lane >= alongside.lane ? Math.max(wantLane, alongside.lane + 3.4) : Math.min(wantLane, alongside.lane - 3.4);
      wantLane = Math.max(-maxLane, Math.min(maxLane, wantLane));
      // steer there: sideways speed builds up and dies down, it never jumps
      const top = this.pace.shift + 0.02 * car.v;
      const follow = wantLane === lane ? this.slope[i] * car.v : 0;
      const slide = follow + Math.max(-top, Math.min(top, (wantLane - car.lane) * 1.8));
      const grip = (3 + 0.12 * car.v) * dt;
      car.drift += Math.max(-grip, Math.min(grip, (slide - car.drift) * Math.min(1, dt * 9)));
      car.lane += car.drift * dt;
      if (Math.abs(car.lane) > maxLane) {
        car.lane = Math.sign(car.lane) * maxLane;
        car.drift = 0;
      }
      // boxed in: lift to the speed of the car in front
      if (gap < 8 && Math.abs(car.lane - ahead.lane) < 2.6) target = Math.min(target, ahead.v * 0.97);
      if (ahead?.human && Math.abs(car.lane - ahead.lane) < 2.4) {
        const room = Math.max(0, gap - 7);
        target = Math.min(target, Math.sqrt(ahead.v ** 2 + 1.4 * this.pace.brake(car.v) * room));
      }
      // side by side but squeezed against the edge: the car behind gives way
      if (alongside && gapTo(car, alongside) < 6 && Math.abs(car.lane - alongside.lane) < 2.6) target = Math.min(target, alongside.v * 0.95);
      // pedals: full throttle out of the bend, hard on the brakes before the next
      const wish = Math.max(-this.pace.brake(car.v), Math.min(this.pace.pull(car.v), (target - car.v) * 6));
      car.acc += Math.max(-this.pace.jerk * dt, Math.min(this.pace.jerk * dt, wish - car.acc));
      car.v = Math.max(0, car.v + car.acc * dt);
      car.s = (car.s + car.v * dt) % L;
      car.dist += car.v * dt;
    }
    // hard spacing: cars never overlap. Side by side → push apart sideways;
    // nose to tail → the car behind drops back.
    for (let i = 0; i < this.cars.length; i++)
      for (let j = i + 1; j < this.cars.length; j++) {
        let a = this.cars[i];
        let b = this.cars[j];
        if (a.human || b.human) continue; // see Driver.touch
        let g = gapTo(a, b); // b ahead of a by g
        if (g > L / 2) {
          [a, b] = [b, a];
          g = L - g;
        }
        if (g >= 5.2) continue;
        const lat = b.lane - a.lane;
        if (Math.abs(lat) >= 2.5) continue;
        if (g > 3.5 || Math.abs(lat) < 0.6) {
          // mostly behind: drop back to a safe gap
          const back = Math.min(5.2 - g, 5 * dt); // eased, so nothing jumps
          a.s = (a.s - back + L) % L;
          a.dist -= back;
          a.v = Math.max(Math.min(a.v, b.v), a.v - 40 * dt);
        } else {
          // alongside: spread the lanes
          const push = Math.min((2.5 - Math.abs(lat)) / 2, 2 * dt);
          const sgn = Math.sign(lat) || 1;
          b.lane = Math.max(-maxLane, Math.min(maxLane, b.lane + push * sgn));
          a.lane = Math.max(-maxLane, Math.min(maxLane, a.lane - push * sgn));
        }
      }
    for (const car of this.cars) {
      let k;
      if (car.human && car.pose) {
        const o = car.pose;
        car.pos.set(o.x, o.y, o.z);
        const flat = Math.sqrt(1 - o.climb * o.climb);
        car.dir.set(-Math.sin(o.yaw) * flat, o.climb, -Math.cos(o.yaw) * flat);
        car.yaw = o.yaw;
        car.acc = o.acc;
        k = Math.abs(o.v) > 1 ? -o.r / o.v : 0;
      } else {
        this.at(car.s, car.lane, car.pos);
        // heading: along the road, turned a little when moving across it
        const f = (((car.s % L) + L) % L) / (L / N);
        const a = this.samples[Math.floor(f) % N].go;
        const b = this.samples[(Math.floor(f) + 1) % N].go;
        car.dir.lerpVectors(a, b, f - Math.floor(f)).normalize();
        const yaw = Math.atan2(-car.dir.x, -car.dir.z) + Math.atan2(car.drift, Math.max(car.v, 6));
        if (car.yaw === null) car.yaw = yaw;
        const turn = yaw - car.yaw;
        car.yaw += Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, dt * 14);
        k = this.curve[this.index(car.s)];
      }
      car.g.position.copy(car.pos);
      car.g.position.y += ON_ROAD;
      car.g.rotation.set(Math.asin(car.dir.y), car.yaw, 0, 'YXZ');
      // the body dives under braking, squats on the throttle and leans out of
      // the bend; the front wheels steer and the brake lights come on
      const ease = Math.min(1, dt * 9);
      car.dive += (Math.max(-0.045, Math.min(0.03, car.acc * 0.0055)) - car.dive) * ease;
      car.lean += (Math.max(-0.04, Math.min(0.04, k * car.v * car.v * 0.0055)) - car.lean) * ease;
      car.steer += ((car.human ? (car.pose?.steer ?? 0) : Math.atan(2.9 * k)) * 1.15 - car.steer) * ease;
      car.body.rotation.set(-car.lean, 0, car.dive);
      if (car.acc < -1.2) car.braking = 0.12; // a short hold, so the lights do not flutter
      else car.braking = Math.max(0, car.braking - dt);
      car.look.userData.tint.uBrake.value = car.braking > 0 ? 8 : 0.35;
      car.lights.visible = car.braking > 0;
      car.wheels.forEach((w, n) => {
        w.rotation.z -= ((car.human && car.pose ? car.pose.v : car.v) * dt) / 0.36;
        if (n < 2) w.rotation.y = -car.steer;
      });
      const half = F1 ? 2.8 : 2.5;
      const hx = Math.abs(car.dir.x) * half + Math.abs(car.dir.z) * 1.05;
      const hz = Math.abs(car.dir.z) * half + Math.abs(car.dir.x) * 1.05;
      car.box.min.set(car.pos.x - hx, car.pos.y, car.pos.z - hz);
      car.box.max.set(car.pos.x + hx, car.pos.y + (F1 ? 1.05 : 1.3), car.pos.z + hz);
    }
  }
  // The rest of a step, for the picture only: the drone gets the same, so the
  // two keep their distance and the cars do not tremble in front of the camera.
  lead(t) {
    for (const car of this.cars) {
      if (car.running === false) continue;
      car.g.position.copy(car.pos).addScaledVector(car.dir, (car.human && car.pose ? car.pose.v : car.v) * t);
      car.g.position.y += ON_ROAD;
      if (car.human && car.pose) {
        const { yaw, u, r } = car.pose;
        car.g.position.x += Math.cos(yaw) * u * t;
        car.g.position.z -= Math.sin(yaw) * u * t;
        car.g.rotation.y = yaw + r * t;
      }
    }
  }
  // is a car close enough for its moving shadow to be seen?
  near(p, metres) {
    return this.cars.some((c) => c.pos.distanceToSquared(p) < metres * metres);
  }
  // running order, leader first
  order() {
    return [...this.cars].sort((a, b) => b.dist - a.dist);
  }
}
