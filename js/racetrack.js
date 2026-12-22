// Race track south of home with five cars racing around it, for practising
// follow / chase shots. The cars run on simulation time (step() is called
// from the physics loop), so they stop when the game pauses.
import * as THREE from '../vendor/three.module.js';
import { profile } from './scenery.js';

// centreline of the closed loop (x, z), driven in this order
export const TRACK_POINTS = [
  // starts on the north straight (start / finish line), driven westward
  [-22, -64],
  [-48, -70],
  [-60, -86],
  [-52, -101],
  [-28, -106],
  [-4, -100],
  [20, -106],
  [54, -106],
  [78, -101],
  [97, -91],
  [106, -77],
  [100, -65],
  [80, -62],
  [66, -66],
  [51, -71],
  [36, -66],
  [10, -64],
];
// keep-out for random trees and scenery
export const TRACK_RECT = { x0: -72, x1: 116, z0: -117, z1: -54 };
const WIDTH = 12;
const N = 900; // samples along the loop

function asphaltTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#3b3f45';
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 900; i++) {
    const v = 50 + Math.random() * 30;
    g.fillStyle = `rgba(${v},${v + 2},${v + 6},0.6)`;
    g.fillRect(Math.random() * 128, Math.random() * 128, 1.5, 1.5);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function flat(color, layer, extra = {}) {
  return new THREE.MeshLambertMaterial({
    color,
    polygonOffset: true,
    polygonOffsetFactor: -layer,
    polygonOffsetUnits: -2 * layer,
    ...extra,
  });
}

// a ribbon following the samples between lateral offsets a..b (metres, + = left)
function ribbon(samples, a, b, mat, y = 0.02, uvScale = 1, closed = true) {
  const pos = [];
  const uv = [];
  const idx = [];
  let along = 0;
  const count = closed ? samples.length : samples.length - 1;
  for (let i = 0; i <= count; i++) {
    const s = samples[i % samples.length];
    if (i > 0) along += samples[i - 1].p.distanceTo(s.p);
    for (const off of [a, b]) {
      pos.push(s.p.x + s.n.x * off, y, s.p.z + s.n.z * off);
      uv.push((off - a) / uvScale, along / uvScale);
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

let shapes;
function raceCar(body, accent, number) {
  const g = new THREE.Group();
  const paint = new THREE.MeshPhongMaterial({ color: body, shininess: 80 });
  const dark = new THREE.MeshLambertMaterial({ color: '#16181c' });
  const trim = new THREE.MeshLambertMaterial({ color: accent });
  // car points along local -Z; bodywork is extruded from side profiles
  // (drawn nose towards +x, then turned)
  shapes ??= {
    hull: profile([[-2.2, 0.22], [2.75, 0.18], [2.95, 0.26], [2.9, 0.36], [1.9, 0.58], [0.9, 0.66], [-2.2, 0.68]], 1.3, 0.07),
    side: profile([[-1.0, 0.16], [0.95, 0.16], [0.95, 0.4], [0.6, 0.6], [-1.0, 0.64]], 1.95, 0.08),
    arch: profile([[-0.52, 0.42], [-0.44, 0.7], [-0.2, 0.84], [0.2, 0.84], [0.44, 0.68], [0.54, 0.42], [0.42, 0.42], [0.3, 0.68], [-0.3, 0.72], [-0.42, 0.42]], 0.4, 0.03),
    glass: profile([[1.05, 0.66], [0.3, 1.1], [-0.65, 1.1], [-1.35, 0.68]], 1.28, 0.1),
    top: profile([[0.28, 1.12], [0.2, 1.17], [-0.6, 1.17], [-0.68, 1.12]], 1.16, 0.05),
    splitter: profile([[2.4, 0.1], [3.0, 0.1], [3.0, 0.15], [2.4, 0.15]], 1.9, 0.02),
  };
  const part = (geo, mat, x = 0, y = 0, z = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.rotation.y = Math.PI / 2;
    m.position.set(x, y, z);
    g.add(m);
  };
  part(shapes.hull, paint);
  part(shapes.side, paint);
  part(shapes.glass, new THREE.MeshPhongMaterial({ color: '#0f151c', shininess: 160, specular: '#9fb6cc' }));
  part(shapes.top, paint);
  part(shapes.splitter, dark);
  for (const [x, z] of [[0.82, -1.45], [-0.82, -1.45], [0.82, 1.45], [-0.82, 1.45]]) part(shapes.arch, paint, x, 0, z);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.02, 1.0), trim);
  stripe.position.set(0, 0.755, 1.75);
  g.add(stripe);
  // tail: dark panel with two lamps, exhaust diffuser; headlights in front
  const lamp = (color, glow, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.09, 0.04), new THREE.MeshLambertMaterial({ color, emissive: glow }));
    m.position.set(x, y, z);
    g.add(m);
  };
  const panel = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.18, 0.04), dark);
  panel.position.set(0, 0.55, 2.265);
  const diffuser = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.16, 0.3), dark);
  diffuser.position.set(0, 0.2, 2.2);
  g.add(panel, diffuser);
  for (const x of [-0.4, 0.4]) {
    lamp('#d0161e', '#5a0508', x, 0.55, 2.285);
    lamp('#f6f7f2', '#66645a', x, 0.44, -2.8);
  }
  const wing = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.08, 0.5), trim);
  wing.position.set(0, 1.15, 2.05);
  g.add(wing);
  for (const sx of [-0.7, 0.7]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.45, 0.2), dark);
    post.position.set(sx, 0.9, 2.05);
    g.add(post);
  }
  // roof number
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  x.fillStyle = '#fff';
  x.beginPath();
  x.arc(32, 32, 30, 0, Math.PI * 2);
  x.fill();
  x.fillStyle = '#111';
  x.font = 'bold 40px sans-serif';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText(String(number), 32, 34);
  const tex = new THREE.CanvasTexture(c);
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.8), new THREE.MeshBasicMaterial({ map: tex }));
  plate.rotation.x = -Math.PI / 2;
  plate.position.set(0, 1.235, 0.2);
  g.add(plate);
  const wheels = [];
  const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.34, 14);
  wheelGeo.rotateZ(Math.PI / 2);
  for (const [wx, wz] of [
    [0.98, -1.45],
    [-0.98, -1.45],
    [0.98, 1.45],
    [-0.98, 1.45],
  ]) {
    const w = new THREE.Mesh(wheelGeo, dark);
    w.position.set(wx, 0.36, wz);
    g.add(w);
    wheels.push(w);
  }
  g.traverse((o) => {
    if (o.isMesh) o.castShadow = true;
  });
  return { g, wheels };
}

export class RaceTrack {
  constructor(world) {
    this.world = world;
    const scene = world.scene;
    const curve = new THREE.CatmullRomCurve3(
      TRACK_POINTS.map(([x, z]) => new THREE.Vector3(x, 0, z)),
      true,
      'centripetal',
    );
    this.length = curve.getLength();
    // evenly spaced samples with tangent, left normal and curvature
    const pts = curve.getSpacedPoints(N).slice(0, N);
    this.samples = pts.map((p, i) => {
      const next = pts[(i + 1) % N];
      const t = next.clone().sub(p).normalize();
      return { p, t, n: new THREE.Vector3(-t.z, 0, t.x) };
    });
    const ds = this.length / N;
    for (let i = 0; i < N; i++) {
      const a = this.samples[(i - 3 + N) % N].t;
      const b = this.samples[(i + 3) % N].t;
      const turn = Math.atan2(a.x * b.z - a.z * b.x, a.x * b.x + a.z * b.z);
      this.samples[i].k = Math.abs(turn) / (6 * ds); // 1 / radius
      this.samples[i].turn = Math.sign(turn);
    }
    this.minRadius = 1 / Math.max(...this.samples.map((s) => s.k));
    // speed profile: corner limit from lateral grip, then accel / brake limits
    // kart-race pace: ~45 km/h on the straights, so a Neo 2 in S mode
    // (12 m/s) can just keep up by cutting the corners
    const vmax = 12.5;
    const aLat = 5;
    const v = this.samples.map((s) => Math.min(vmax, Math.sqrt(aLat / Math.max(s.k, 1e-4))));
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < N * 2; i++) {
        const a = i % N;
        const b = (i + 1) % N;
        v[b] = Math.min(v[b], Math.sqrt(v[a] ** 2 + 2 * 3 * ds)); // accelerate
      }
      for (let i = N * 2; i > 0; i--) {
        const a = i % N;
        const b = (i - 1 + N) % N;
        v[b] = Math.min(v[b], Math.sqrt(v[a] ** 2 + 2 * 6 * ds)); // brake
      }
    }
    this.speed = v;

    // ---------- surface ----------
    const tex = asphaltTexture();
    tex.repeat.set(1, 1);
    const tarmac = flat('#ffffff', 3, { map: tex });
    tarmac.userData.surface = 'asphalt';
    scene.add(ribbon(this.samples, -WIDTH / 2, WIDTH / 2, tarmac, 0.03, 6));
    // run-off gravel and grass verge
    scene.add(ribbon(this.samples, -WIDTH / 2 - 3, -WIDTH / 2, flat('#b9a77f', 2), 0.025));
    scene.add(ribbon(this.samples, WIDTH / 2, WIDTH / 2 + 3, flat('#b9a77f', 2), 0.025));
    // white edge lines
    const white = flat('#f2f2ee', 4);
    white.userData.surface = 'asphalt';
    scene.add(ribbon(this.samples, -WIDTH / 2 + 0.25, -WIDTH / 2 + 0.45, white, 0.035));
    scene.add(ribbon(this.samples, WIDTH / 2 - 0.45, WIDTH / 2 - 0.25, white, 0.035));
    // red / white kerbs along both edges of every corner: continuous striped
    // strips (separate blocks overlapped on the inside of bends and flickered)
    const stripes = document.createElement('canvas');
    stripes.width = 4;
    stripes.height = 32;
    const sg = stripes.getContext('2d');
    sg.fillStyle = '#d63a2f';
    sg.fillRect(0, 0, 4, 16);
    sg.fillStyle = '#f4f4f0';
    sg.fillRect(0, 16, 4, 16);
    const stripeTex = new THREE.CanvasTexture(stripes);
    stripeTex.wrapS = stripeTex.wrapT = THREE.RepeatWrapping;
    stripeTex.magFilter = THREE.NearestFilter;
    const kerbMat = flat('#ffffff', 5, { map: stripeTex });
    kerbMat.userData.surface = 'asphalt';
    const runs = [];
    let run = null;
    for (let i = 0; i < N; i++) {
      const hot = this.samples[i].k >= 1 / 45;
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
    line.position.set(sf.p.x, 0.04, sf.p.z);
    scene.add(line);
    this._dressing(scene);

    // ---------- cars (only built into the scene while a race runs) ----------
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
    ];
    this.cars = liveries.map(([name, body, accent, number], i) => {
      const car = { name, number, color: body, ...raceCar(body, accent, number) };
      car.box = { min: new THREE.Vector3(), max: new THREE.Vector3() };
      car.pos = new THREE.Vector3();
      car.dir = new THREE.Vector3(0, 0, -1);
      car.skill = [1.0, 0.996, 0.992, 0.989, 0.985][i];
      car.phase = i * 1.7;
      this.group.add(car.g);
      return car;
    });
    this.active = false;
    this.time = 0;
    this._grid();
  }

  // put the cars on a staggered grid behind the start line and start racing
  start() {
    this._grid();
    if (!this.active) for (const car of this.cars) this.world.dynamicBoxes.push(car.box);
    this.active = true;
    this.group.visible = true;
    this.step(0);
  }
  _grid() {
    this.time = 0;
    this.cars.forEach((car, i) => {
      car.s = this.length - 6 - i * 9;
      car.lane = i % 2 ? -2.6 : 2.6;
      car.v = 0;
      car.dist = -i * 9; // total distance driven, for the running order
      this.at(car.s, car.lane, car.pos);
    });
  }
  stop() {
    if (!this.active) return;
    this.active = false;
    this.group.visible = false;
    const boxes = this.world.dynamicBoxes;
    for (const car of this.cars) boxes.splice(boxes.indexOf(car.box), 1);
  }

  _dressing(scene) {
    const world = this.world;
    const box = (x, z, w, h, d, mat, y0 = 0, rot = 0) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y0 + h / 2, z);
      m.rotation.y = rot;
      m.castShadow = m.receiveShadow = true;
      scene.add(m);
      const c = Math.abs(Math.cos(rot));
      const s = Math.abs(Math.sin(rot));
      const hx = (w * c + d * s) / 2;
      const hz = (w * s + d * c) / 2;
      world.boxes.push({ min: new THREE.Vector3(x - hx, y0, z - hz), max: new THREE.Vector3(x + hx, y0 + h, z + hz) });
      return m;
    };
    // pit garage in the infield, with a gantry over the start line
    const wall = new THREE.MeshLambertMaterial({ color: '#e7e9ec' });
    const red = new THREE.MeshLambertMaterial({ color: '#c62828' });
    box(-6, -84, 28, 4, 6, wall);
    box(-6, -84, 28.6, 0.5, 6.6, red, 4);
    for (let k = 0; k < 6; k++) {
      const door = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 2.8), new THREE.MeshLambertMaterial({ color: '#2b3038' }));
      door.position.set(-18 + k * 4.6, 1.4, -84 + 3.01);
      scene.add(door);
    }
    const sf = this.samples[0];
    const steel = new THREE.MeshLambertMaterial({ color: '#4a4f57' });
    for (const side of [-1, 1]) {
      const p = sf.p.clone().addScaledVector(sf.n, side * (WIDTH / 2 + 1.6));
      box(p.x, p.z, 0.4, 6.4, 0.4, steel);
    }
    const banner = new THREE.Mesh(new THREE.BoxGeometry(WIDTH + 3.6, 1, 0.3), red);
    banner.position.set(sf.p.x, 6.4, sf.p.z);
    banner.rotation.y = Math.atan2(sf.n.x, sf.n.z) + Math.PI / 2;
    scene.add(banner);
    const bw = WIDTH + 3.6;
    const bc = Math.abs(sf.n.x);
    const bs = Math.abs(sf.n.z);
    world.boxes.push({
      min: new THREE.Vector3(sf.p.x - (bw * bc) / 2 - 0.2, 5.9, sf.p.z - (bw * bs) / 2 - 0.2),
      max: new THREE.Vector3(sf.p.x + (bw * bc) / 2 + 0.2, 6.9, sf.p.z + (bw * bs) / 2 + 0.2),
    });
    // tyre walls on the outside of the corners
    const tyre = new THREE.MeshLambertMaterial({ color: '#1d1f22' });
    const tyreGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.9, 10);
    for (let i = 0; i < N; i += 4) {
      const s = this.samples[i];
      if (s.k < 1 / 40) continue;
      // outside of the turn is opposite the turn direction
      const p = s.p.clone().addScaledVector(s.n, -s.turn * (WIDTH / 2 + 4.2));
      const t = new THREE.Mesh(tyreGeo, tyre);
      t.position.set(p.x, 0.45, p.z);
      t.castShadow = true;
      scene.add(t);
      world.cylinders.push({ x: p.x, z: p.z, r: 0.45, y0: 0, y1: 0.9 });
    }
    // grandstand on the south side, facing the track
    const seat = new THREE.MeshLambertMaterial({ color: '#8d99a6' });
    // four rising rows, just outside the gravel of the south straight
    for (let k = 0; k < 4; k++) box(-20, -112.4 - k * 0.8, 30, 0.5 + k * 0.5, 0.8, seat, 0);
    const crowdColors = ['#e53935', '#fdd835', '#1e88e5', '#43a047', '#fb8c00', '#ffffff'];
    const people = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.17, 0.23, 0.7, 8), new THREE.MeshLambertMaterial(), 60);
    const heads = new THREE.InstancedMesh(new THREE.SphereGeometry(0.14, 10, 8), new THREE.MeshLambertMaterial({ color: '#d9ad88' }), 60);
    const m4 = new THREE.Matrix4();
    const col = new THREE.Color();
    for (let i = 0; i < 60; i++) {
      const row = Math.floor(i / 30);
      m4.makeTranslation(-34 + (i % 30) * 0.95, 1.85 + row * 0.5, -114.0 - row * 0.8);
      people.setMatrixAt(i, m4);
      m4.elements[13] += 0.5;
      heads.setMatrixAt(i, m4);
      people.setColorAt(i, col.set(crowdColors[(i * 7) % crowdColors.length]));
    }
    people.castShadow = heads.castShadow = true;
    scene.add(people, heads);
    // flags in the infield, behind the pit garage
    for (let k = 0; k < 5; k++) {
      const x = -30 + k * 11;
      const z = -77;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 5, 6), steel);
      pole.position.set(x, 2.5, z);
      scene.add(pole);
      world.cylinders.push({ x, z, r: 0.12, y0: 0, y1: 5 });
      const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.8), new THREE.MeshLambertMaterial({ color: crowdColors[k], side: THREE.DoubleSide }));
      flag.position.set(x + 0.6, 4.5, z);
      scene.add(flag);
    }
  }

  // position on the loop for distance s and lateral offset (+ = left)
  at(s, lane, out = new THREE.Vector3()) {
    const f = (((s % this.length) + this.length) % this.length) / (this.length / N);
    const i = Math.floor(f);
    const a = this.samples[i % N];
    const b = this.samples[(i + 1) % N];
    const u = f - i;
    out.lerpVectors(a.p, b.p, u);
    out.x += (a.n.x + (b.n.x - a.n.x) * u) * lane;
    out.z += (a.n.z + (b.n.z - a.n.z) * u) * lane;
    return out;
  }
  speedAt(s) {
    const i = Math.floor(((((s % this.length) + this.length) % this.length) / this.length) * N) % N;
    return this.speed[i];
  }

  step(dt) {
    if (!this.active) return;
    this.time += dt;
    const L = this.length;
    const gapTo = (from, to) => (((to.s - from.s) % L) + L) % L; // how far `to` is ahead of `from`
    const maxLane = WIDTH / 2 - 1.4;
    for (const car of this.cars) {
      // nearest car ahead, and anyone alongside
      let ahead = null;
      let gap = Infinity;
      let alongside = null;
      for (const o of this.cars) {
        if (o === car) continue;
        const g = gapTo(car, o);
        if (g < gap) {
          gap = g;
          ahead = o;
        }
        const back = L - g; // o is this far behind
        if ((g < 6 || back < 6) && Math.abs(o.lane - car.lane) < 3.4) alongside = o;
      }
      // pace drifts per car so positions keep changing; slipstream helps a
      // car closing in from behind (none when alongside)
      let pace =
        car.skill *
        (1 + 0.05 * Math.sin(this.time * 0.17 + car.phase) + 0.025 * Math.sin(this.time * 0.43 + car.phase * 2));
      if (gap > 5 && gap < 35) pace += 0.035 * Math.min(1, (35 - gap) / 15);
      let target = this.speedAt(car.s + car.v * 0.4) * pace;
      // lane choice: pull out to pass a slower car ahead, otherwise drift back
      // to the racing line; never steer into someone alongside
      let wantLane = 0;
      if (gap < 16) wantLane = ahead.lane > 0 ? Math.max(-maxLane, ahead.lane - 3.4) : Math.min(maxLane, ahead.lane + 3.4);
      if (alongside) wantLane = car.lane >= alongside.lane ? Math.min(maxLane, alongside.lane + 3.6) : Math.max(-maxLane, alongside.lane - 3.6);
      car.lane += Math.max(-1.8 * dt, Math.min(1.8 * dt, wantLane - car.lane));
      car.lane = Math.max(-maxLane, Math.min(maxLane, car.lane));
      // boxed in: lift to the speed of the car in front
      if (gap < 8 && Math.abs(car.lane - ahead.lane) < 2.6) target = Math.min(target, ahead.v * 0.97);
      // side by side but squeezed against the edge: the car behind gives way
      if (alongside && gapTo(car, alongside) < 6 && Math.abs(car.lane - alongside.lane) < 2.6) target = Math.min(target, alongside.v * 0.95);
      const accel = target > car.v ? 3 : 6;
      car.v += Math.max(-accel * dt, Math.min(accel * dt, target - car.v));
      car.s = (car.s + car.v * dt) % L;
      car.dist += car.v * dt;
    }
    // hard spacing: cars never overlap. Side by side → push apart sideways;
    // nose to tail → the car behind drops back.
    for (let i = 0; i < this.cars.length; i++)
      for (let j = i + 1; j < this.cars.length; j++) {
        let a = this.cars[i];
        let b = this.cars[j];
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
          a.s = (b.s - 5.2 + L) % L;
          a.dist = b.dist - 5.2;
          a.v = Math.min(a.v, b.v);
        } else {
          // alongside: spread the lanes
          const push = (2.5 - Math.abs(lat)) / 2;
          const sgn = Math.sign(lat) || 1;
          b.lane = Math.max(-maxLane, Math.min(maxLane, b.lane + push * sgn));
          a.lane = Math.max(-maxLane, Math.min(maxLane, a.lane - push * sgn));
        }
      }
    for (const car of this.cars) {
      this.at(car.s, car.lane, car.pos);
      const ahead = this.at(car.s + 1.5, car.lane);
      car.dir.subVectors(ahead, car.pos).normalize();
      car.g.position.copy(car.pos);
      car.g.rotation.y = Math.atan2(-car.dir.x, -car.dir.z);
      for (const w of car.wheels) w.rotation.x -= (car.v * dt) / 0.36;
      const hx = Math.abs(car.dir.x) * 2.5 + Math.abs(car.dir.z) * 1.05;
      const hz = Math.abs(car.dir.z) * 2.5 + Math.abs(car.dir.x) * 1.05;
      car.box.min.set(car.pos.x - hx, 0, car.pos.z - hz);
      car.box.max.set(car.pos.x + hx, 1.3, car.pos.z + hz);
    }
  }
  // running order, leader first
  order() {
    return [...this.cars].sort((a, b) => b.dist - a.dist);
  }
}
