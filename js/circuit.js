// The Interlagos circuit in São Paulo at full size, on its real terrain: centre
// line, heights and corner sequence are surveyed data (art/circuit.py). Pits,
// stands, trees and the neighbourhood are modelled freely around it.
import * as THREE from '../vendor/three.module.js';
import { World } from './world.js';
import { BOUNDS, groundAt, land } from './place.js';
import { shared, surface } from './surfaces.js';
import { Grass, Nature, chance } from './foliage.js';
import { addSky } from './landscape.js';
import { watery } from './scenery.js';
import { RaceTrack, flat, ribbon } from './racetrack.js';

const HALF = 6.5; // half the track width
const HASH = 20; // metres, side of a cell for finding solid things quickly
const lambert = (color, kind, extra) => {
  const m = new THREE.MeshLambertMaterial({ color, ...extra });
  if (kind) m.userData.surface = kind;
  return m;
};
function canvas(w, h, paint, srgb = true) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  paint(c.getContext('2d'));
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export class CircuitWorld extends World {
  _build() {
    const s = this.scene;
    this.nature = new Nature();
    this._light(0.00105);
    this.hemi.groundColor.set('#77705f'); // tarmac and roofs reflect less green
    this.hemi.color.set('#b7c8e2'); // light haze over the city: shade is not so blue
    this.cells = new Map();
    this.plan = []; // outlines for the small map
    this.grass = new Grass(s);
    this._pad();
    this.race = new RaceTrack(this);
    this.line = this.race.samples;
    shared.uHigh.value = this._heights();
    this._terrain();
    this._barriers();
    this._pits();
    this._stands();
    this._signs();
    this._lake();
    this._trees();
    this._city();
    this._buildHoverTarget();
    this._updateScenery = addSky(s);
    this.race.start();
  }

  // ---------- ground ----------
  _heights() {
    const { side, h, cell } = land.fine;
    // second channel: 1 where the city stands (streets and yards, no lawn)
    const data = new Uint16Array(side * side * 2);
    for (let j = 0; j < side; j++)
      for (let i = 0; i < side; i++) {
        const k = j * side + i;
        const x = land.mid[0] + (i - (side - 1) / 2) * cell;
        const z = land.mid[1] + (j - (side - 1) / 2) * cell;
        data[k * 2] = THREE.DataUtils.toHalfFloat(h[k]);
        data[k * 2 + 1] = THREE.DataUtils.toHalfFloat(this.urban(x, z, 66) ? 1 : 0);
      }
    const t = new THREE.DataTexture(data, side, side, THREE.RGFormat, THREE.HalfFloatType);
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  }
  _terrain() {
    const ground = surface(new THREE.MeshLambertMaterial(), 'ground');
    const inner = ((land.fine.side - 1) / 2) * land.fine.cell;
    const make = ({ side, cell, h }, hole) => {
      const pos = new Float32Array(side * side * 3);
      const idx = [];
      const at = (i) => (i - (side - 1) / 2) * cell;
      for (let j = 0; j < side; j++)
        for (let i = 0; i < side; i++) {
          pos.set([land.mid[0] + at(i), h[j * side + i] - (hole ? 0.6 : 0), land.mid[1] + at(j)], (j * side + i) * 3);
          if (!i || !j) continue;
          // the coarse ground stops just inside the edge of the fine one
          if (hole && Math.max(Math.abs(at(i - 0.5)), Math.abs(at(j - 0.5))) < inner - cell) continue;
          const k = j * side + i;
          idx.push(k - side - 1, k - 1, k - side, k - side, k - 1, k);
        }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, ground);
      m.receiveShadow = true;
      m.userData.noBake = true;
      this.scene.add(m);
    };
    make(land.fine, false);
    make(land.far, true);
  }

  // ---------- solid things: boxes at any angle, found by cell ----------
  solid(x, z, yaw, hx, hz, y0, y1) {
    const q = { x, z, c: Math.cos(yaw), s: Math.sin(yaw), hx, hz, y0, y1 };
    const r = Math.hypot(hx, hz) + 1.5;
    for (let i = Math.floor((x - r) / HASH); i <= Math.floor((x + r) / HASH); i++)
      for (let j = Math.floor((z - r) / HASH); j <= Math.floor((z + r) / HASH); j++) {
        const k = i * 4096 + j;
        if (!this.cells.has(k)) this.cells.set(k, []);
        this.cells.get(k).push(q);
      }
    if (hx > 1.5 && hz > 1.5) this.plan.push(q);
  }
  _touch(p, r, thick = 0) {
    for (const q of this.cells.get(Math.floor(p.x / HASH) * 4096 + Math.floor(p.z / HASH)) ?? []) {
      if (p.y < q.y0 - r || p.y > q.y1 + r || Math.min(q.hx, q.hz) < thick) continue;
      const dx = p.x - q.x;
      const dz = p.z - q.z;
      const a = Math.max(0, Math.abs(dx * q.c - dz * q.s) - q.hx);
      const b = Math.max(0, Math.abs(dx * q.s + dz * q.c) - q.hz);
      const v = Math.max(0, q.y0 - p.y, p.y - q.y1);
      if (a * a + b * b + v * v < r * r) return true;
    }
    return false;
  }
  collides(p, r) {
    return super.collides(p, r) || (this._touch(p, r) ? '撞到障礙物' : false);
  }
  bulky(p, r) {
    return this._touch(p, r, 0.25);
  }
  blocked(x, z, margin = 0) {
    if (Math.hypot(x, z) < 10 + margin) return true;
    const { lake } = land;
    if (Math.hypot(x - lake.x, z - lake.z) < lake.r + 3 + margin) return true;
    return this.fromTrack(x, z) < 20 + margin;
  }
  // outside the circuit, and not in the green valley by the lake
  urban(x, z, gap) {
    if (Math.hypot(x - BOUNDS.x, z - BOUNDS.z) > 780) return true;
    return Math.hypot(x - 80, z + 360) > 290 && this.fromTrack(x, z) > gap && !this.inside(x, z);
  }
  // distance to the middle of the track, coarse enough to be quick
  fromTrack(x, z) {
    let d = 1e9;
    for (let i = 0; i < this.line.length; i += 6) d = Math.min(d, (this.line[i].p.x - x) ** 2 + (this.line[i].p.z - z) ** 2);
    return Math.sqrt(d);
  }

  // A group standing beside the track: x along the driving direction, z to the
  // right of it. `off` counts from the middle, + = right.
  beside(s, off) {
    const p = this.race.at(s, off);
    const q = this.line[this.race.index(s)];
    const g = new THREE.Group();
    g.position.set(p.x, groundAt(p.x, p.z), p.z);
    g.rotation.y = Math.atan2(-q.t.z, q.t.x);
    this.scene.add(g);
    const box = (mat, x, y, z, w, h, d, hard = true) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.castShadow = m.receiveShadow = true;
      g.add(m);
      if (hard) {
        const c = Math.cos(g.rotation.y);
        const n = Math.sin(g.rotation.y);
        this.solid(g.position.x + x * c + z * n, g.position.z - x * n + z * c, g.rotation.y, w / 2, d / 2, g.position.y + y - h / 2, g.position.y + y + h / 2);
      }
      return m;
    };
    return { g, box, at: p };
  }

  // ---------- guard rails, tyre stacks ----------
  _barriers() {
    const { samples, length, apron } = this.race;
    const n = samples.length;
    const ds = length / n;
    const pos = [];
    const idx = [];
    const posts = [];
    const pits = (i) => i * ds > length - 215 || i * ds < 110; // the pit wall stands here
    this.rails = [];
    [-1, 1].forEach((side, w) => {
      let last = null;
      for (let i = 0; i <= n; i += 3) {
        const q = samples[i % n];
        const off = side * (apron[w][i % n] + 1.6);
        const x = q.p.x + q.n.x * off;
        const z = q.p.z + q.n.z * off;
        const near = Math.abs(off) + 2;
        const tight = samples.some((o, j) => j % 4 === 0 && Math.min(Math.abs(j - i), n - Math.abs(j - i)) * ds > 45 && Math.hypot(o.p.x - x, o.p.z - z) < near);
        if (tight || (side < 0 && pits(i % n))) {
          last = null;
          continue;
        }
        const y = groundAt(x, z);
        const here = { x, y, z, q };
        posts.push([x, y, z]);
        if (last) {
          const dx = x - last.x;
          const dz = z - last.z;
          this.solid((x + last.x) / 2, (z + last.z) / 2, Math.atan2(-dz, dx), Math.hypot(dx, dz) / 2 + 0.1, 0.1, Math.min(y, last.y), Math.max(y, last.y) + 1);
          this.rails.push({ a: last, b: here, side });
          // three beams, each folded outwards towards the track
          for (const h of [0.16, 0.44, 0.72])
            for (const [y0, d0, y1, d1] of [[0, 0, 0.12, 0.07], [0.12, 0.07, 0.24, 0]]) {
              const o = pos.length / 3;
              for (const [e, yy, dd] of [[last, y0, d0], [here, y0, d0], [here, y1, d1], [last, y1, d1]])
                pos.push(e.x - e.q.n.x * side * dd, e.y + h + yy, e.z - e.q.n.z * side * dd);
              idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
            }
        }
        last = here;
        // tyres in front of the rail where cars arrive fast
        if (q.k > 1 / 90 && q.turn === -side)
          for (const u of [0, 1, 2, 3, 4]) {
            const f = this.race.at((i + u * 0.6) * ds, off - side * 0.75);
            this.nature.props.place('tyres', f.x, 0, f.z, { turn: i + u, reach: 260 });
            if (u === 2) this.solid(f.x, f.z, Math.atan2(-q.t.z, q.t.x), 2.7, 0.45, f.y, f.y + 0.95);
          }
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const rail = new THREE.Mesh(g, lambert('#c3c7cb', 'metal', { side: THREE.DoubleSide }));
    rail.castShadow = rail.receiveShadow = true;
    this.scene.add(rail);
    const post = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 1, 0.1), lambert('#8b9095'), posts.length);
    posts.forEach(([x, y, z], i) => post.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, y + 0.45, z)));
    this.scene.add(post);
  }

  // ---------- pit lane, garages, start gantry ----------
  _pits() {
    const { race, scene } = this;
    const L = race.length;
    const n = this.line.length;
    // lane: leaves the track before the line and joins again after it
    const from = Math.round(n * (1 - 270 / L));
    const part = Array.from({ length: Math.round((450 / L) * n) }, (_, i) => this.line[(from + i) % n]);
    const open = (i) => {
      const u = i / (part.length - 1);
      return THREE.MathUtils.smoothstep(u, 0, 0.14) * (1 - THREE.MathUtils.smoothstep(u, 0.86, 1));
    };
    const tarmac = flat('#c9c9c9', 4);
    tarmac.userData.surface = 'asphalt';
    tarmac.color.set('#4a4b4d');
    scene.add(ribbon(part, (i) => -HALF - 0.3 - 14 * open(i), (i) => -HALF - 3.2 * open(i), tarmac, 0.035, 6, false));
    const paint = flat('#d2d1ca', 6);
    paint.userData.surface = 'asphalt';
    const mid = part.slice(Math.round(part.length * 0.16), Math.round(part.length * 0.84));
    scene.add(ribbon(mid, -14.2, -14.05, paint, 0.045, 1, false));

    const white = lambert('#c1c1bd', 'plaster');
    const grey = lambert('#8f9396', 'concrete');
    const dark = lambert('#15171a');
    const glass = new THREE.MeshStandardMaterial({ color: '#20303c', roughness: 0.08, metalness: 0.6 });
    const trim = lambert('#c22a22');
    const yellow = lambert('#e8b62a');
    const step = 24; // the building follows the slope of the straight in steps
    const number = (k) =>
      canvas(64, 64, (g) => {
        g.fillStyle = '#c22a22';
        g.fillRect(0, 0, 64, 64);
        g.fillStyle = '#fff';
        g.font = 'bold 42px sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(k, 32, 35);
      });
    for (let k = 0; k < 9; k++) {
      const s = L - 178 + k * step;
      const { box, g } = this.beside(s, -HALF - 24);
      const w = step + 0.02;
      // z runs to the right: + is the side of the pit lane
      box(grey, 0, -1.2, 0, w + 0.06, 3, 17.5, false); // plinth
      box(dark, 0, 2.3, 4.6, w - 0.04, 4.1, 0.2, false); // back of the garages
      box(white, 0, 2.35, -2, w, 4.3, 13); // rear rooms
      for (const x of [-12, -4, 4]) {
        box(white, x + 0.25, 2.3, 6.6, 0.5, 4.2, 4.4);
        box(trim, x + 4, 3.95, 8.55, 7.4, 0.7, 0.16, false);
        const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.62), new THREE.MeshLambertMaterial({ map: number(k * 3 + (x + 12) / 8 + 1) }));
        plate.position.set(x + 4, 3.95, 8.68);
        g.add(plate);
      }
      box(white, 0, 4.7, 0.6, w + 0.03, 0.5, 17.4); // first floor
      box(glass, 0, 6.35, 1.5, w - 0.04, 2.8, 12.6);
      for (const x of [-12, -8, -4, 0, 4, 8]) box(white, x, 6.35, 7.9, 0.14, 2.8, 0.14, false);
      box(grey, 0, 5.55, 9.1, w, 0.08, 0.08, false); // balcony rail
      box(grey, 0, 5.25, 9.1, w, 0.05, 0.05, false);
      box(white, 0, 8.0, 1.2, w + 0.05, 0.5, 19.5);
      box(trim, 0, 8.0, 11.0, w, 0.5, 0.1, false);
      if (k % 3 === 1) box(grey, 3, 9.0, -3, 5, 1.6, 3);
      // pit wall with the teams' stands
      const wall = this.beside(s, -HALF - 3.1);
      wall.box(grey, 0, 0.5, 0, w, 1.3, 0.35);
      wall.box(yellow, 0, 1.2, 0, w + 0.03, 0.12, 0.37, false);
      for (const x of [-7, 5]) {
        wall.box(dark, x, 1.3, -1.4, 3.4, 0.9, 0.6);
        wall.box(white, x, 2.75, -1.3, 4, 0.12, 1.7);
        for (const u of [-1.8, 1.8]) wall.box(grey, x + u, 1.4, -1.9, 0.09, 2.7, 0.09, false);
      }
    }
    // control tower at the end of the pits
    {
      const { box } = this.beside(L - 178 + 9 * step + 1, -HALF - 25);
      box(white, 0, 7, 0, 10, 17, 10);
      box(glass, 0, 14.2, 0, 10.4, 2.4, 10.4, false);
      box(trim, 0, 15.8, 0, 11.2, 0.5, 11.2);
    }
    // start gantry
    {
      const { box, g } = this.beside(3, 0);
      const steel = lambert('#2c3036', 'metal');
      for (const z of [-HALF - 1.7, HALF + 1.7]) for (const x of [-0.5, 0.5]) box(steel, x, 3.6, z, 0.22, 7.6, 0.22);
      for (const y of [6.3, 7.3]) for (const x of [-0.5, 0.5]) box(steel, x, y, 0, 0.16, 0.16, 16.6);
      for (let z = -8; z <= 8; z += 1.6) box(steel, 0, 6.8, z, 1, 0.08, 0.08, false);
      const sign = canvas(1024, 128, (c) => {
        c.fillStyle = '#b3201a';
        c.fillRect(0, 0, 1024, 128);
        c.fillStyle = '#fff';
        for (let i = 0; i < 8; i++) for (let j = 0; j < 4; j++) if ((i + j) % 2) c.fillRect(i * 16, j * 32, 16, 32), c.fillRect(1024 - 128 + i * 16, j * 32, 16, 32);
        c.font = 'bold 78px sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText('INTERLAGOS', 512, 68);
      });
      for (const x of [-0.62, 0.62]) {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(12, 1.5), new THREE.MeshLambertMaterial({ map: sign }));
        m.position.set(x, 6.85, 0);
        m.rotation.y = x > 0 ? Math.PI / 2 : -Math.PI / 2;
        g.add(m);
      }
      const red = new THREE.MeshBasicMaterial({ color: '#3a0705' });
      for (let i = -2; i <= 2; i++) {
        box(dark, -0.7, 5.6, i * 0.9, 0.2, 0.9, 0.5, false);
        for (const y of [5.4, 5.8]) {
          const m = new THREE.Mesh(new THREE.CircleGeometry(0.15, 16), red);
          m.position.set(-0.815, y, i * 0.9);
          m.rotation.y = -Math.PI / 2;
          g.add(m);
        }
      }
    }
    // painted grid boxes, eight metres apart on alternating sides
    for (let i = 0; i < 20; i++) {
      const s = L - 6 - i * 8;
      const c = this.race.index(s);
      const cut = [0, 1].map((k) => this.line[(c + k) % n]);
      const o = i % 2 ? -2.8 : 2.8;
      scene.add(ribbon([cut[0], { ...cut[0], p: cut[0].p.clone().addScaledVector(cut[0].t, 0.16) }], o - 1.2, o + 1.2, paint, 0.045, 1, false));
    }
  }

  // ---------- grandstands ----------
  _stands() {
    const people = canvas(1024, 64, (g) => {
      g.clearRect(0, 0, 1024, 64);
      const shirts = ['#b3a04a', '#47684a', '#bdbab2', '#8a4038', '#46597a', '#2b2d31', '#a07350', '#8496a6', '#d2cfc6', '#55565a', '#c2b061', '#71757a'];
      const skin = ['#8a5a3c', '#c58f6b', '#5f3d2a', '#d9a883'];
      const hair = ['#1b1512', '#3a2619', '#2a1c14', '#7c3a30', '#c9c6bd'];
      for (let i = 0; i < 38; i++) {
        const x = i * 27 + 4;
        // seat back, in case nobody sits here
        g.fillStyle = i % 2 ? '#84382f' : '#8c3f36';
        g.fillRect(x, 40, 22, 24);
        if (chance(i, 3) < 0.16) continue;
        const y = 14 + chance(i, 5) * 7;
        g.fillStyle = shirts[Math.floor(chance(i, 1) * 12)];
        g.beginPath();
        g.roundRect(x + 2, y + 14, 18, 60, 7);
        g.fill();
        // shade between neighbours, arms and the lap
        g.fillStyle = 'rgba(12,12,18,.34)';
        g.fillRect(x + 2, y + 22, 3, 40);
        g.fillRect(x + 17, y + 22, 3, 40);
        g.fillStyle = ['#2c3138', '#4a4a48', '#39424f'][Math.floor(chance(i, 9) * 3)];
        g.fillRect(x + 3, 52, 16, 12);
        g.fillStyle = skin[Math.floor(chance(i, 2) * 4)];
        g.beginPath();
        g.ellipse(x + 11, y + 7, 5.5, 7, 0, 0, 7);
        g.fill();
        g.fillStyle = hair[Math.floor(chance(i, 4) * 5)];
        g.beginPath();
        g.ellipse(x + 11, y + 3.5, 6, 5, 0, 0, 7);
        g.fill();
        if (chance(i, 7) < 0.12) {
          g.fillStyle = shirts[Math.floor(chance(i, 8) * 12)];
          g.fillRect(x + 18, 0, 9, 9);
        }
      }
    });
    people.wrapS = THREE.RepeatWrapping;
    const crowd = new THREE.MeshLambertMaterial({ color: '#ffffff', map: people, alphaTest: 0.5, side: THREE.DoubleSide });
    crowd.userData.raw = true;
    const stone = lambert('#aaa79f', 'concrete');
    const steel = lambert('#d7dadd', 'metal');
    const roof = lambert('#a3a7a8', 'metal');
    const band = lambert('#1d4f8f');
    const L = this.race.length;
    // [first metre, last metre, side, rows, roofed]
    const stands = [
      [L - 250, L + 90, 1, 13, true],
      [250, 330, 1, 9, false],
      [1130, 1230, 1, 10, true],
      [1480, 1560, 1, 8, false],
      [2480, 2560, 1, 8, false],
      [3560, 3680, 1, 9, false],
    ];
    this.standAt = [];
    for (const [s0, s1, side, rows, covered] of stands)
      for (let s = s0 + 10; s < s1; s += 20) {
        const rail = this.race.apron[side > 0 ? 1 : 0][this.race.index(s)];
        const off = side * (rail + 5);
        const base = this.race.at(s, off + side * 6);
        if (this.fromTrack(base.x, base.z) < rail + 6) continue; // another part of the track is there
        const { g, box } = this.beside(s, off);
        this.standAt.push(base);
        const deep = 0.85;
        const rise = 0.46;
        for (let k = 0; k < rows; k++) {
          const top = 1.5 + k * rise;
          const z = side * (k + 0.5) * deep;
          box(stone, 0, top / 2 - 1, z, 20.02, top + 2, deep);
          const m = new THREE.Mesh(new THREE.PlaneGeometry(20, 1.12), crowd);
          const uv = m.geometry.attributes.uv;
          for (let i = 0; i < 4; i++) uv.setX(i, uv.getX(i) + Math.floor(chance(s, k) * 38) / 38);
          m.position.set(0, top + 0.54, z + side * 0.12);
          m.rotation.y = side > 0 ? Math.PI : 0;
          m.castShadow = true;
          g.add(m);
        }
        const back = side * (rows * deep + 0.1);
        const high = 1.5 + rows * rise;
        box(band, 0, high / 2 - 0.4, back, 20.02, high + 2.2, 0.2);
        box(steel, 0, 1.95, side * -0.05, 20.02, 0.07, 0.07, false);
        if (covered) {
          const h = high + 3.6;
          for (const x of [-9.9, 0]) box(steel, x, h / 2, back + side * 0.4, 0.35, h, 0.35);
          const m = box(roof, 0, h + 0.3, side * (rows * deep * 0.5), 20.02, 0.2, rows * deep + 2.4);
          m.rotation.x = side * -0.06;
          // trusses that carry the roof
          for (const x of [-9.9, -4.95, 0, 4.95]) {
            const t = box(steel, x, h - 0.02, side * (rows * deep * 0.5), 0.16, 0.42, rows * deep + 2.2);
            t.rotation.x = side * -0.06;
          }
        }
      }
  }

  // ---------- boards ----------
  _signs() {
    const board = (text, back, ink) =>
      new THREE.MeshLambertMaterial({
        map: canvas(512, 80, (g) => {
          g.fillStyle = back;
          g.fillRect(0, 0, 512, 80);
          g.fillStyle = ink;
          g.font = 'bold 52px sans-serif';
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillText(text, 256, 43, 480);
        }),
      });
    const kinds = [
      board('NEO FPV', '#12161c', '#61ffdc'),
      board('練習場', '#f2c94c', '#14171c'),
      board('INTERLAGOS', '#1c6b3a', '#f4e04a'),
      board('FLY SAFE', '#1f4fa3', '#ffffff'),
      board('SÃO PAULO', '#eceae4', '#b3201a'),
    ];
    this.rails.forEach(({ a, b, side }, i) => {
      if (Math.floor(i / 9) % 3 || i % 9 === 8) return; // groups of eight, then a gap
      const x = (a.x + b.x) / 2;
      const z = (a.z + b.z) / 2;
      const w = Math.hypot(b.x - a.x, b.z - a.z);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.1, 0.85), kinds[Math.floor(i / 27) % kinds.length]);
      const { n } = a.q;
      m.position.set(x + n.x * side * 0.9, (a.y + b.y) / 2 + 1.05, z + n.z * side * 0.9);
      m.rotation.set(0, Math.atan2(-n.x * side, -n.z * side), 0);
      m.castShadow = true;
      this.scene.add(m);
    });
    // braking distances before the slow corners
    const { samples, length } = this.race;
    const ds = length / samples.length;
    const marks = [50, 100, 150].map(
      (d) =>
        new THREE.MeshLambertMaterial({
          map: canvas(128, 128, (g) => {
            g.fillStyle = '#f4f4f0';
            g.fillRect(0, 0, 128, 128);
            g.fillStyle = '#111';
            g.font = 'bold 66px sans-serif';
            g.textAlign = 'center';
            g.textBaseline = 'middle';
            g.fillText(d, 64, 68);
          }),
        }),
    );
    const v = this.race.speed;
    let done = -1e9;
    for (let i = 0; i < samples.length; i++) {
      const before = v[(i - Math.round(150 / ds) + samples.length) % samples.length];
      const slowest = v[i] < v[(i + 1) % samples.length] && v[i] <= v[(i - 1 + samples.length) % samples.length];
      if (!slowest || before - v[i] < 18 || i * ds - done < 160) continue;
      done = i * ds;
      marks.forEach((mat, k) => {
        const s = i * ds - 25 - (k + 1) * 50;
        const w = samples[i].turn > 0 ? 0 : 1;
        const { g, box } = this.beside(s, (w ? 1 : -1) * (this.race.apron[w][this.race.index(s)] + 0.7));
        box(lambert('#55595e'), 0, 0.8, 0, 0.08, 1.6, 0.08, false);
        const m = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1), mat);
        m.position.set(-0.06, 1.5, 0);
        m.rotation.y = -Math.PI / 2;
        g.add(m);
      });
    }
  }

  // ---------- lake, trees ----------
  _lake() {
    const { x, y, z, r } = land.lake;
    const m = new THREE.Mesh(
      new THREE.CircleGeometry(r + 5, 72),
      watery(new THREE.MeshPhongMaterial({ color: '#3b6f78', shininess: 120, specular: '#e6f4ff' })),
    );
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, y, z);
    m.receiveShadow = true;
    m.userData.noBake = true;
    this.scene.add(m);
    this.water.push({ x, z, r: r - 1, y });
  }
  inside(x, z) {
    let odd = false;
    const q = this.line;
    for (let i = 0, j = q.length - 8; i < q.length; j = i, i += 8) {
      const a = q[i].p;
      const b = q[j].p;
      if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) odd = !odd;
    }
    return odd;
  }
  _trees() {
    const tint = new THREE.Color();
    const pits = this.race.at(this.race.length - 70, -HALF - 26);
    for (let i = 0, n = 0; i < 16000 && n < 1050; i++) {
      const a = chance(i, 1) * 6.283;
      const d = Math.sqrt(chance(i, 2)) * (BOUNDS.r + 60);
      const x = BOUNDS.x + Math.cos(a) * d;
      const z = BOUNDS.z + Math.sin(a) * d;
      // groves, not an even sprinkle
      const grove = Math.sin(x * 0.021 + 1.3) * Math.cos(z * 0.018 - 0.4) + 0.5 * Math.sin(x * 0.053 - z * 0.041);
      const road = this.fromTrack(x, z);
      if (grove < (this.urban(x, z, 70) ? 0.55 : road < 60 ? -0.1 : 0.02) || road < 27 || Math.hypot(x, z) < 34) continue;
      if (Math.hypot(x - pits.x, z - pits.z) < 125 && road < 60) continue;
      if (this.blocked(x, z, 4) || this.standAt.some((q) => Math.hypot(q.x - x, q.z - z) < 19)) continue;
      n++;
      const h = 6 + 7 * chance(i, 3) ** 1.4;
      const pick = chance(i, 4);
      const y = groundAt(x, z);
      if (chance(i, 6) < 0.14) {
        this.nature.fir(x, z, h * 1.25, h * 0.24, pick);
        this.cylinders.push({ x, z, r: h * 0.17, y0: y, y1: y + h * 0.8 }, { x, z, r: h * 0.06, y0: y + h * 0.8, y1: y + h * 1.2 });
        continue;
      }
      tint.setHSL(0.17 + 0.09 * chance(i, 5), 0.3, 0.42 + 0.24 * chance(i, 12));
      this.nature.trunk(x, z, h * 0.68, h * 0.68, pick);
      // a spreading crown of two or three uneven masses, not one ball
      const lean = chance(i, 13) * 6.283;
      this.nature.broadleaf(x, h * 0.7, z, h * 0.31, pick, tint, 0.86);
      for (let k = 0; k < (chance(i, 14) < 0.6 ? 2 : 1); k++) {
        const e = lean + k * (2.2 + chance(i, 15));
        const r = h * (0.19 + 0.07 * chance(i, 16 + k));
        this.nature.broadleaf(x + Math.cos(e) * h * 0.21, h * (0.52 + 0.12 * chance(i, 18 + k)), z + Math.sin(e) * h * 0.21, r, 1 - pick, tint, 0.8);
      }
      this.cylinders.push({ x, z, r: 0.18, y0: y, y1: y + h * 0.5 });
      this.spheres.push({ x, y: y + h * 0.68, z, r: h * 0.29 });
      if (chance(i, 8) < 0.5) {
        const e = chance(i, 9) * 6.283;
        this.nature.shrub(x + Math.cos(e) * 2, z + Math.sin(e) * 2, 0.8 + 0.5 * chance(i, 10), chance(i, 11));
      }
    }
  }

  // ---------- the city around the circuit ----------
  _city() {
    const front = (cols, rows, wall, tall) =>
      canvas(256, 256, (g) => {
        g.fillStyle = wall;
        g.fillRect(0, 0, 256, 256);
        for (let i = 0; i < 260; i++) {
          g.fillStyle = `rgba(${chance(i, 1) < 0.5 ? '40,36,30' : '255,255,250'},.05)`;
          g.fillRect(chance(i, 2) * 256, chance(i, 3) * 256, 6 + 30 * chance(i, 4), 3 + 60 * chance(i, 5));
        }
        const w = 256 / cols;
        const h = 256 / rows;
        for (let i = 0; i < cols; i++)
          for (let j = 0; j < rows; j++) {
            if (!tall && chance(i, j) < 0.2) continue;
            const x = i * w + w * 0.22;
            const y = j * h + h * 0.24;
            g.fillStyle = 'rgba(255,255,255,.55)';
            g.fillRect(x - 2, y - 2, w * 0.56 + 4, h * 0.5 + 4);
            g.fillStyle = ['#27323b', '#34434e', '#1c242b', '#4d5b62'][Math.floor(chance(i, j, 2) * 4)];
            g.fillRect(x, y, w * 0.56, h * 0.5);
          }
      });
    // tall blocks seen from far away: balconies, window bands or glass
    const tall = (kind, wall) =>
      canvas(256, 512, (g) => {
        g.fillStyle = wall;
        g.fillRect(0, 0, 256, 512);
        const rows = 20;
        const h = 512 / rows;
        for (let j = 0; j < rows; j++)
          for (let i = 0; i < 6; i++) {
            const x = (i * 256) / 6;
            const y = j * h;
            const dark = 60 + 50 * chance(i, j, kind);
            const pane = `rgb(${dark},${dark + 9},${dark + 17})`;
            if (kind === 0) {
              // balconies in every second axis
              g.fillStyle = pane;
              g.fillRect(x + 9, y + 7, 25, 12);
              if (i % 3 === 1) {
                g.fillStyle = 'rgba(30,32,36,.55)';
                g.fillRect(x, y + 4, 42, 15);
                g.fillStyle = 'rgba(255,255,255,.35)';
                g.fillRect(x, y + 18, 42, 6);
              }
            } else if (kind === 1) {
              g.fillStyle = pane;
              g.fillRect(x, y + 8, 43, 11);
            } else {
              g.fillStyle = pane;
              g.fillRect(x + 1.5, y + 1.5, 40, h - 3);
            }
          }
        const s = g.createLinearGradient(0, 0, 0, 512); // grime runs down, the street shades the foot
        s.addColorStop(0, 'rgba(40,38,34,.16)');
        s.addColorStop(0.2, 'rgba(40,38,34,0)');
        s.addColorStop(1, 'rgba(40,38,34,.22)');
        g.fillStyle = s;
        g.fillRect(0, 0, 256, 512);
      });
    const wallOf = (map) => {
      const m = new THREE.MeshLambertMaterial({ map });
      m.userData.raw = true;
      return m;
    };
    const top = new THREE.MeshLambertMaterial({ color: '#9a6a52' });
    const slab = new THREE.MeshLambertMaterial({ color: '#8d8c88' });
    top.userData.raw = slab.userData.raw = true;
    const sets = [
      { list: [], side: wallOf(front(3, 2, '#d8d2c6', false)), top },
      { list: [], side: wallOf(front(4, 3, '#d3cbbb', false)), top: slab },
      { list: [], side: wallOf(tall(0, '#cdc7ba')), top: slab },
      { list: [], side: wallOf(tall(1, '#c2bfb8')), top: slab },
      { list: [], side: wallOf(tall(2, '#8f9ba3')), top: slab },
    ];
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const colours = ['#e6e3dc', '#d8cbb4', '#cbb197', '#c3cacb', '#d3c0b8', '#b5b0a7', '#c29f7e', '#aab6ad'].map((c) => new THREE.Color(c));
    const cell = 17;
    for (let i = -85; i <= 85; i++)
      for (let j = -85; j <= 85; j++) {
        if (i % 7 === 0 || j % 5 === 0) continue; // streets
        // blocks follow a street grid turned against north
        const u = i * cell + 4 * (chance(i, j) - 0.5);
        const v = j * cell + 4 * (chance(i, j, 1) - 0.5);
        const x = BOUNDS.x + u * 0.94 - v * 0.34;
        const z = BOUNDS.z + u * 0.34 + v * 0.94;
        const d = Math.hypot(x - BOUNDS.x, z - BOUNDS.z);
        if (d > 1420 || chance(i, j, 2) < 0.08 + (d > 900 ? 0.35 : 0)) continue;
        if (!this.urban(x, z, 78)) continue;
        if (d < 680 && this.standAt.some((p) => Math.hypot(p.x - x, p.z - z) < 30)) continue;
        const c = chance(i, j, 3);
        const tower = d > 640 && chance(Math.floor(i / 3), Math.floor(j / 3), 4) > 0.86 && c > 0.45;
        const kind = tower ? 2 + Math.floor(chance(i, j, 9) * 2.99) : c > 0.55 ? 1 : 0;
        const w = tower ? 11 + 9 * chance(i, j, 5) : 10 + 5 * chance(i, j, 5);
        const l = tower ? 11 + 7 * chance(i, j, 6) : 10 + 5 * chance(i, j, 6);
        const h = tower ? 28 + 42 * chance(i, j, 7) : 3.4 + (kind ? 5 : 3.2) * chance(i, j, 7);
        const low = Math.min(...[-1, 1].flatMap((a) => [-1, 1].map((b) => groundAt(x + (a * w) / 2, z + (b * l) / 2)))) - 0.5;
        const high = groundAt(x, z) + h;
        const yaw = -Math.atan2(0.34, 0.94);
        m4.compose(new THREE.Vector3(x, (low + high) / 2, z), q.setFromAxisAngle(up, yaw), new THREE.Vector3(w, high - low, l));
        sets[kind].list.push([m4.clone(), colours[Math.floor(chance(i, j, 8) * 8)]]);
        if (tower) {
          // lift housing and tank on the roof
          m4.compose(new THREE.Vector3(x + 1.5, high + 1.4, z - 1), q, new THREE.Vector3(w * 0.42, 3.2, l * 0.42));
          sets[1].list.push([m4.clone(), colours[5]]);
        }
        if (d < BOUNDS.r + 25) this.solid(x, z, yaw, w / 2, l / 2, low, high);
      }
    for (const { list, side, top: lid } of sets) {
      const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), [side, side, lid, lid, side, side], list.length);
      list.forEach(([m, c], i) => {
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, c);
      });
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.userData.noBake = true;
      this.scene.add(mesh);
    }
  }
}
