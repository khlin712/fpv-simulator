// National Taiwan University at full size. Building outlines, roads, lawns,
// ponds and mapped trees come from OpenStreetMap (art/campus.py); fronts,
// roofs and landmark details are modelled freely, after how the places look
// from the street. Trees, lamps and parked cars between: art/street.mjs.
import * as THREE from '../vendor/three.module.js';
import { World } from './world.js';
import { BOUNDS, FIELD, campus } from './place.js';
import { shared, surface } from './surfaces.js';
import { Grass, Nature, chance, leafMaterial } from './foliage.js';
import { Scatter } from './kit.js';
import { addSky, HAZE } from './landscape.js';
import { watery } from './scenery.js';

const HASH = 24; // metres, side of a cell for finding solid things quickly
const CELL = 260; // metres, still meshes are cut into squares of this size
const pairs = (v) => {
  const p = [];
  for (let i = 0; i < v.length; i += 2) p.push([v[i] / 10, v[i + 1] / 10]);
  return p;
};
const area = (p) => p.reduce((s, b, i) => s + p.at(i - 1)[0] * b[1] - b[0] * p.at(i - 1)[1], 0) / 2;
const middle = (p) => [p.reduce((s, a) => s + a[0], 0) / p.length, p.reduce((s, a) => s + a[1], 0) / p.length];
function within(x, z, p) {
  let odd = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const a = p[j];
    const b = p[i];
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) odd = !odd;
  }
  return odd;
}
function toLine(x, z, a, b) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz);
}
const toEdge = (x, z, p) => p.reduce((d, b, i) => Math.min(d, toLine(x, z, p.at(i - 1), b)), 1e9);

function canvas(w, h, paint) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  paint(c.getContext('2d', { willReadFrequently: false }));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
const lambert = (color, kind, extra) => {
  const m = new THREE.MeshLambertMaterial({ color, vertexColors: true, ...extra });
  m.userData.surface = kind;
  return m;
};

// ---------- fronts: four bays by four storeys, 128 px each ----------
const B = 128;
function glass(g, x, y, w, h, seed, panes = 2) {
  g.fillStyle = '#5b5f60';
  g.fillRect(x - 3, y - 3, w + 6, h + 6);
  const r = g.createLinearGradient(0, y, 0, y + h);
  const k = 34 + 34 * chance(seed, 1);
  r.addColorStop(0, `rgb(${k + 34},${k + 46},${k + 54})`);
  r.addColorStop(1, `rgb(${k},${k + 7},${k + 10})`);
  g.fillStyle = r;
  g.fillRect(x, y, w, h);
  if (chance(seed, 2) < 0.4) {
    g.fillStyle = `rgba(214,208,194,${0.25 + 0.4 * chance(seed, 3)})`; // curtain or blind
    g.fillRect(x, y, w * (chance(seed, 4) < 0.5 ? 0.45 : 1), h * (0.3 + 0.6 * chance(seed, 5)));
  }
  g.fillStyle = '#a5a8a6';
  for (let i = 1; i < panes; i++) g.fillRect(x + (w * i) / panes - 1.5, y, 3, h);
  g.fillStyle = 'rgba(0,0,0,.45)';
  g.fillRect(x, y, w, 7); // shade of the reveal
}
function wall(g, base, course, joint) {
  g.fillStyle = base;
  g.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y += course)
    for (let x = 0; x < 512; x += course * 3) {
      const v = chance(x, y);
      g.fillStyle = v < 0.5 ? `rgba(30,18,10,${0.13 * (0.5 - v) * 2})` : `rgba(255,244,226,${0.12 * (v - 0.5) * 2})`;
      g.fillRect(x + ((y / course) % 2) * course * 1.5, y, course * 3, course);
    }
  g.fillStyle = joint;
  for (let y = 0; y < 512; y += course) g.fillRect(0, y, 512, 1);
  for (let i = 0; i < 26; i++) {
    const y = chance(i, 6) * 512;
    const s = g.createLinearGradient(0, y, 0, y + 150);
    s.addColorStop(0, 'rgba(24,22,18,.13)');
    s.addColorStop(1, 'rgba(24,22,18,0)');
    g.fillStyle = s;
    g.fillRect(chance(i, 7) * 512, y, 4 + 16 * chance(i, 8), 150);
  }
}
const cells = (draw) => {
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) draw(i * B, j * B, i * 7 + j * 31 + 5, i, j);
};
function cooler(g, x, y) {
  g.fillStyle = '#c9c8c0';
  g.fillRect(x, y, 26, 20);
  g.fillStyle = '#6d6e6b';
  g.beginPath();
  g.arc(x + 11, y + 10, 7.5, 0, 7);
  g.fill();
  g.fillStyle = 'rgba(0,0,0,.35)';
  g.fillRect(x, y + 20, 26, 5);
}
const FRONTS = {
  // brown tile with ribbon windows and concrete ledges
  tile: (base) => (g) => {
    wall(g, base, 4, 'rgba(235,220,200,.08)');
    cells((x, y, s, i) => {
      g.fillStyle = '#aeaba3'; // bare concrete between the tiled panels
      if (i === 0) g.fillRect(x, y, 11, B);
      g.fillRect(x, y + 92, B, 13);
      g.fillStyle = 'rgba(0,0,0,.35)';
      g.fillRect(x, y + 105, B, 4);
      if (i % 2) glass(g, x + 15, y + 30, B - 30, 60, s, 3);
      else for (const k of [20, 76]) glass(g, x + k, y + 26, 32, 64, s + k, 1);
      if (chance(s, 9) < 0.18) cooler(g, x + 84, y + 102);
    });
  },
  // light tile, one window to a bay, piers standing out
  lab: () => (g) => {
    wall(g, '#b5aa97', 10, 'rgba(70,60,48,.16)');
    cells((x, y, s) => {
      g.fillStyle = '#c6bdad';
      g.fillRect(x, y, 14, B);
      g.fillStyle = 'rgba(0,0,0,.22)';
      g.fillRect(x + 14, y, 4, B);
      glass(g, x + 32, y + 26, 76, 68, s, 2);
      if (chance(s, 9) < 0.35) cooler(g, x + 40, y + 98);
    });
  },
  // the old imperial university: brown scratch tile, round arches
  old: () => (g) => {
    wall(g, '#8b6b59', 4, 'rgba(236,208,178,.09)');
    cells((x, y, s) => {
      g.fillStyle = '#c0a485';
      g.beginPath();
      g.arc(x + 64, y + 52, 40, Math.PI, 0);
      g.fill();
      g.fillRect(x + 24, y + 52, 80, 58);
      g.save();
      g.beginPath();
      g.arc(x + 64, y + 52, 32, Math.PI, 0);
      g.lineTo(x + 96, y + 104);
      g.lineTo(x + 32, y + 104);
      g.clip();
      glass(g, x + 32, y + 18, 64, 88, s, 3);
      g.fillStyle = '#7d6f5c';
      g.fillRect(x + 32, y + 50, 64, 4);
      g.restore();
      g.fillStyle = '#c4ac8c';
      g.fillRect(x + 20, y + 106, 88, 7);
    });
  },
  library: () => (g) => {
    wall(g, '#87604f', 4, 'rgba(240,220,195,.09)');
    cells((x, y, s) => {
      g.fillStyle = '#cfc6b6';
      g.fillRect(x, y + 116, B, 8);
      for (const k of [16, 74]) {
        g.fillRect(x + k - 4, y + 30, 46, 78);
        glass(g, x + k, y + 36, 38, 66, s + k, 2);
        g.fillStyle = '#cfc6b6';
      }
    });
  },
  // brown brick between stone courses
  guard: () => (g) => {
    wall(g, '#775c4e', 6, 'rgba(226,206,184,.20)');
    cells((x, y, s, i) => {
      g.fillStyle = '#b3a48c';
      g.fillRect(x, y + 104, B, 24);
      g.fillRect(x, y, B, 15);
      g.fillStyle = 'rgba(0,0,0,.25)';
      for (let k = 0; k < B; k += 32) g.fillRect(x + k, y + 104, 1.5, 24);
      if (i % 2) glass(g, x + 46, y + 36, 32, 52, s, 2);
    });
  },
  // Taipei flats: small tiles, barred windows, balconies, coolers
  flat: (base, bars) => (g) => {
    wall(g, base, 6, 'rgba(60,56,50,.12)');
    cells((x, y, s, i) => {
      if (i % 2) {
        // balcony
        g.fillStyle = '#262a2c';
        g.fillRect(x + 6, y + 18, B - 12, 62);
        glass(g, x + 40, y + 26, 54, 54, s, 2);
        g.fillStyle = '#9c968a';
        g.fillRect(x, y + 78, B, 34);
        g.fillStyle = 'rgba(0,0,0,.35)';
        g.fillRect(x, y + 112, B, 6);
        if (chance(s, 6) < 0.5) {
          g.strokeStyle = bars;
          g.lineWidth = 2.5;
          for (let k = 8; k < B; k += 9) {
            g.beginPath();
            g.moveTo(x + k, y + 18);
            g.lineTo(x + k, y + 78);
            g.stroke();
          }
        } else
          for (let k = 0; k < 4; k++) {
            g.fillStyle = ['#a9b3b8', '#8b5a53', '#d0cbbd', '#56657a'][Math.floor(chance(s, k) * 4)]; // laundry
            g.fillRect(x + 14 + k * 22, y + 22, 13, 24 + 10 * chance(k, s));
          }
      } else {
        glass(g, x + 26, y + 34, 74, 54, s, 2);
        g.strokeStyle = bars;
        g.lineWidth = 2.5;
        for (let k = 0; k <= 9; k++) {
          g.beginPath();
          g.moveTo(x + 22 + k * 9.2, y + 28);
          g.lineTo(x + 22 + k * 9.2, y + 94);
          g.stroke();
        }
        g.fillStyle = 'rgba(140,140,134,.9)';
        g.fillRect(x + 18, y + 22, 90, 7); // rain hood
        if (chance(s, 9) < 0.5) cooler(g, x + 48, y + 97);
      }
    });
  },
  tower: () => (g) => {
    g.fillStyle = '#737f87';
    g.fillRect(0, 0, 512, 512);
    cells((x, y, s) => {
      for (let k = 0; k < 3; k++) glass(g, x + 5 + k * 41, y + 8, 34, 84, s * 3 + k, 1);
      g.fillStyle = '#a9adaa';
      g.fillRect(x, y + 104, B, 20);
    });
  },
  // shops under the arcade
  shop: () => (g) => {
    g.fillStyle = '#3a3836';
    g.fillRect(0, 0, 512, 512);
    cells((x, y, s) => {
      g.fillStyle = '#17191b';
      g.fillRect(x + 8, y + 40, B - 16, 88);
      g.fillStyle = `hsl(${200 + 40 * chance(s, 1)},12%,${26 + 34 * chance(s, 2)}%)`;
      g.fillRect(x + 14, y + 52, B - 28, 70);
      g.fillStyle = `hsl(${360 * chance(s, 3)},${14 + 28 * chance(s, 4)}%,${32 + 26 * chance(s, 5)}%)`;
      g.fillRect(x + 4, y + 6, B - 8, 32);
      g.fillStyle = 'rgba(245,242,230,.75)';
      for (let k = 0; k < 4; k++) g.fillRect(x + 22 + k * 22, y + 14, 14, 15);
      g.fillStyle = '#8f8a80';
      g.fillRect(x, y, 8, B);
    });
  },
  glass: () => (g) => {
    g.fillStyle = '#a9b8b2';
    g.fillRect(0, 0, 512, 512);
    g.fillStyle = '#e2e6e2';
    for (let k = 0; k < 512; k += 32) {
      g.fillRect(k, 0, 3, 512);
      g.fillRect(0, k, 512, 3);
    }
  },
};

// ---------- geometry collected per material and map square ----------
class Shell {
  // whole: a single small thing, kept in one piece
  constructor(whole = false) {
    this.whole = whole;
    this.bins = new Map();
  }
  quad(mat, a, b, c, d, color = [1, 1, 1], uv = null) {
    const o = this._open(mat, a);
    const n = this._normal(a, b, c);
    [a, b, c, d].forEach((p, i) => this._point(o, p, n, color, uv ? uv.slice(i * 2, i * 2 + 2) : [0, 0]));
    const k = o.pos.length / 3 - 4;
    o.idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  tri(mat, a, b, c, color = [1, 1, 1]) {
    const o = this._open(mat, a);
    const n = this._normal(a, b, c);
    for (const p of [a, b, c]) this._point(o, p, n, color, [p[0] / 4, p[2] / 4]);
    const k = o.pos.length / 3;
    o.idx.push(k - 3, k - 2, k - 1);
  }
  _normal(a, b, c) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(...n) || 1;
    return n.map((q) => q / l);
  }
  _open(mat, a) {
    // the city beyond the map goes into much larger squares: it is always far away
    const out = Math.max(Math.abs(a[0] - BOUNDS.x), Math.abs(a[2] - BOUNDS.z)) > FIELD / 2;
    const size = out ? CELL * 5 : CELL;
    const k = this.whole ? mat.uuid : mat.uuid + out + Math.floor(a[0] / size) + ',' + Math.floor(a[2] / size);
    if (!this.bins.has(k)) this.bins.set(k, { mat, pos: [], nor: [], col: [], uv: [], idx: [] });
    return this.bins.get(k);
  }
  _point(o, p, n, color, uv) {
    o.pos.push(...p);
    o.nor.push(...n);
    o.col.push(...color);
    o.uv.push(...uv);
  }
  // a box standing at (x, z), turned by yaw
  box(mat, x, y, z, w, h, d, color, yaw = 0) {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const at = (i, j, k) => [x + (i * w * c) / 2 + (k * d * s) / 2, y + (j * h) / 2, z - (i * w * s) / 2 + (k * d * c) / 2];
    for (const [a, b, e, f] of [
      [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]],
      [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]],
      [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]],
      [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]],
      [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]],
      [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]],
    ])
      this.quad(mat, at(...a), at(...b), at(...e), at(...f), color, [0, 0, w / 4, 0, w / 4, h / 4, 0, h / 4]);
  }
  // round thing: rows of [height, radius]
  turned(mat, x, z, rows, color, sides = 12) {
    for (let k = 1; k < rows.length; k++)
      for (let i = 0; i < sides; i++) {
        const p = (row, j) => [x + Math.cos((j / sides) * 6.2832) * row[1], row[0], z - Math.sin((j / sides) * 6.2832) * row[1]];
        this.quad(mat, p(rows[k - 1], i), p(rows[k - 1], i + 1), p(rows[k], i + 1), p(rows[k], i), color);
      }
  }
  // bent pipe through the given points
  tube(mat, points, r, color, sides = 7) {
    const V = points.map((q) => new THREE.Vector3(...q));
    const rings = V.map((q, i) => {
      const d = (V[i + 1] ?? q).clone().sub(V[i - 1] ?? q).normalize();
      const a = new THREE.Vector3(Math.abs(d.y) > 0.9 ? 1 : 0, Math.abs(d.y) > 0.9 ? 0 : 1, 0).cross(d).normalize();
      const b = d.clone().cross(a);
      return Array.from({ length: sides + 1 }, (_, k) => {
        const t = (k / sides) * 6.2832;
        return q.clone().addScaledVector(a, Math.cos(t) * r).addScaledVector(b, Math.sin(t) * r).toArray();
      });
    });
    for (let i = 1; i < rings.length; i++) for (let k = 0; k < sides; k++) this.quad(mat, rings[i - 1][k], rings[i - 1][k + 1], rings[i][k + 1], rings[i][k], color);
  }
  parts() {
    return [...this.bins.values()].map((b) => ({ geometry: this._geometry(b), material: b.mat, shadow: true }));
  }
  _geometry({ pos, nor, col, uv, idx }) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(idx);
      return g;
  }
  build(scene) {
    for (const bin of this.bins.values()) {
      const { mat } = bin;
      const m = new THREE.Mesh(this._geometry(bin), mat);
      m.castShadow = !mat.userData.flat;
      m.receiveShadow = true;
      m.userData.whole = true; // already joined
      if (mat.userData.flat) m.userData.noBake = true;
      m.matrixAutoUpdate = false;
      scene.add(m);
    }
  }
}

// ---------- royal palm, 14 m tall ----------
const PALM = 14;
function palmParts(fine, bend) {
  // the stems lean and swing a little, no two alike
  const sway = (y) => bend * (y / PALM) ** 2 + 0.12 * Math.sin(y * 0.5) * Math.sign(bend);
  const make = (rows) => {
    const o = { pos: [], nor: [], uv: [], col: [], idx: [] };
    rows(o);
    const g = new THREE.BufferGeometry();
    for (const [k, n, v] of [['position', 3, o.pos], ['normal', 3, o.nor], ['uv', 2, o.uv], ['color', 3, o.col]]) g.setAttribute(k, new THREE.Float32BufferAttribute(v, n));
    g.setIndex(o.idx);
    return g;
  };
  const trunk = make((o) => {
    const at = [[0, 0.5], [0.35, 0.4], [0.9, 0.31], [3, 0.27], [6, 0.3], [9, 0.26], [11.2, 0.18], [11.3, 0.21], [12.3, 0.19], [13, 0.1]];
    const rows = [];
    at.forEach(([y, r], i) => {
      const n = i && fine ? Math.max(1, Math.round((y - at[i - 1][0]) / 0.75)) : 1;
      for (let k = 1; k <= n; k++) rows.push(i ? [at[i - 1][0] + ((y - at[i - 1][0]) * k) / n, at[i - 1][1] + ((r - at[i - 1][1]) * k) / n] : [y, r]);
    });
    const n = fine ? 10 : 6;
    rows.forEach(([y, r], k) => {
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * 6.2832;
        o.pos.push(Math.cos(a) * r + sway(y), y, Math.sin(a) * r);
        o.nor.push(Math.cos(a), 0, Math.sin(a));
        o.uv.push(i / n, y);
        const v = (fine && k % 2 ? 0.86 : 1) * (0.93 + 0.12 * Math.sin(a * 2 + y));
        // brown foot, pale ringed stem, green sheath under the crown
        o.col.push(...(y > 11.25 ? [0.24, 0.33, 0.1] : y < 0.3 ? [0.15, 0.115, 0.085] : [0.45, 0.405, 0.325].map((q) => q * v)));
        if (k && i < n) {
          const q = k * (n + 1) + i;
          o.idx.push(q - n - 1, q, q - n, q - n, q, q + 1);
        }
      }
    });
  });
  const fronds = make((o) => {
    const n = fine ? 16 : 11;
    const steps = fine ? 6 : 4;
    for (let f = 0; f < n; f++) {
      const a = f * 2.39996;
      const age = f / (n - 1);
      const lift = 1.25 - 1.75 * age; // young ones stand, old ones hang
      const long = 3.1 + 1.1 * chance(f, 3);
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      const o0 = o.pos.length / 3;
      let r = 0.1;
      let y = 12.6;
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        const ang = lift - 1.7 * t * t;
        if (k) {
          r += (Math.cos(ang) * long) / steps;
          y += (Math.sin(ang) * long) / steps;
        }
        const w = 0.56 * Math.sin(Math.PI * Math.min(1, 0.16 + 0.84 * t)) ** 0.6 + 0.05;
        const drop = w * (0.45 + 0.9 * t);
        for (const [s, u] of [[-1, 0], [0, 0.5], [1, 1]]) {
          o.pos.push(sway(13) + dx * r - dz * w * s, y - Math.abs(s) * drop, dz * r + dx * w * s);
          o.nor.push(dx * 0.35 - dz * s * 0.3, 0.85, dz * 0.35 + dx * s * 0.3);
          o.uv.push(u, t);
          const c = 0.62 + 0.38 * t;
          const dry = Math.max(0, age - 0.62) * 2 * (0.4 + 0.6 * chance(f, 9)); // straw-coloured with age
          o.col.push(c * (1 + 0.75 * dry), c * (1 - 0.05 * dry), c * (1 - 0.4 * dry));
        }
        if (k) {
          const q = o0 + k * 3;
          for (const j of [0, 1]) o.idx.push(q + j - 3, q + j - 2, q + j, q + j - 2, q + j + 1, q + j);
        }
      }
    }
  });
  return { trunk, fronds };
}
const frondPicture = () => {
  const t = canvas(128, 512, (g) => {
    g.clearRect(0, 0, 128, 512);
    for (let y = -40; y < 512; y += 9)
      for (const s of [-1, 1]) {
        g.strokeStyle = `hsl(${82 + 16 * chance(y, s)},${24 + 10 * chance(y, s, 1)}%,${19 + 13 * chance(y, s, 2)}%)`;
        g.lineWidth = 4.6;
        g.beginPath();
        g.moveTo(64, 512 - y);
        g.quadraticCurveTo(64 + s * 34, 512 - y - 20, 64 + s * (50 + 13 * chance(y, s, 3)), 512 - y - 44 - 12 * chance(y, s, 4));
        g.stroke();
      }
    g.fillStyle = '#8d9156';
    g.fillRect(62, 0, 4, 512);
  });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
};

// An everyday car, nose towards +x: lofted body, glass band, four wheels.
// The body takes the paint of each car; glass, tyres and lights do not.
function parked(body, trim, hatch) {
  const own = new Shell(true);
  // [x, sill, waist, roof, half width at the waist, half width at the roof]
  const rows = hatch
    ? [[-1.95, 0.42, 0.72, 0, 0.72], [-1.88, 0.24, 1.0, 0, 0.82], [-1.0, 0.2, 0.98, 0, 0.86], [0.7, 0.2, 0.94, 0, 0.86], [1.7, 0.22, 0.78, 0, 0.8], [2.0, 0.34, 0.6, 0, 0.66]]
    : [[-2.25, 0.42, 0.74, 0, 0.72], [-2.15, 0.26, 0.98, 0, 0.82], [-1.2, 0.2, 0.97, 0, 0.87], [0.75, 0.2, 0.93, 0, 0.87], [1.95, 0.22, 0.76, 0, 0.8], [2.28, 0.34, 0.58, 0, 0.66]];
  const paint = [1, 1, 1];
  const skin = ([x, lo, hi, , w]) => [[x, lo, -w * 0.94], [x, (lo + hi) / 2, -w], [x, hi - 0.06, -w * 0.97], [x, hi, -w * 0.86], [x, hi, w * 0.86], [x, hi - 0.06, w * 0.97], [x, (lo + hi) / 2, w], [x, lo, w * 0.94]];
  rows.slice(1).forEach((b, i) => {
    const [p, q] = [skin(rows[i]), skin(b)];
    for (let k = 0; k < 7; k++) own.quad(body, q[k], p[k], p[k + 1], q[k + 1], paint);
  });
  for (const [row, s] of [[rows[0], 0], [rows.at(-1), 1]]) {
    const p = skin(row);
    for (let k = 1; k < 7; k++) s ? own.tri(body, p[0], p[k], p[k + 1], paint) : own.tri(body, p[0], p[k + 1], p[k], paint);
  }
  // cabin: glass all round, painted roof
  const cab = hatch ? [-1.82, -1.5, 0.05, 0.95] : [-1.55, -0.85, 0.2, 1.05];
  const glass = [0.025, 0.032, 0.036];
  const [a, b, c, d] = cab;
  const [y0, y1, w0, w1] = [0.95, hatch ? 1.5 : 1.43, 0.76, 0.6];
  const lo = [[a, y0, -w0], [d, y0 - 0.03, -w0], [d, y0 - 0.03, w0], [a, y0, w0]];
  const hi = [[b, y1, -w1], [c, y1, -w1], [c, y1, w1], [b, y1, w1]];
  for (let k = 0; k < 4; k++) own.quad(trim, lo[(k + 1) % 4], lo[k], hi[k], hi[(k + 1) % 4], glass);
  own.quad(body, hi[3], hi[2], hi[1], hi[0], paint);
  own.box(body, (b + c) / 2, y1 + 0.01, 0, c - b + 0.1, 0.05, w1 * 2 + 0.06, paint);
  for (const s of [-1, 1]) own.box(body, (b + c) / 2 - 0.1, (y0 + y1) / 2, s * (w0 + w1) / 2, 0.09, y1 - y0, 0.06, paint);
  const [r, f] = hatch ? [-1.25, 1.28] : [-1.35, 1.42];
  for (const x of [r, f])
    for (const s of [-1, 1]) {
      const n = 14;
      const p = (j, q, z) => [x + Math.cos((j / n) * 6.2832) * q, 0.31 + Math.sin((j / n) * 6.2832) * q, s * z];
      for (let j = 0; j < n; j++) {
        const [i0, i1] = s > 0 ? [j, j + 1] : [j + 1, j];
        own.quad(trim, p(i0, 0.31, 0.89), p(i0, 0.31, 0.62), p(i1, 0.31, 0.62), p(i1, 0.31, 0.89), [0.02, 0.02, 0.02]);
        own.quad(trim, p(i0, 0.2, 0.9), p(i0, 0.31, 0.89), p(i1, 0.31, 0.89), p(i1, 0.2, 0.9), [0.02, 0.02, 0.02]);
        own.tri(trim, [x, 0.31, s * 0.885], p(i0, 0.2, 0.9), p(i1, 0.2, 0.9), [0.3, 0.31, 0.32]);
      }
    }
  const [back, nose] = [rows[1][0], rows.at(-2)[0]];
  for (const s of [-1, 1]) {
    own.box(trim, nose + 0.12, 0.62, s * 0.6, 0.24, 0.12, 0.3, [0.6, 0.6, 0.58]);
    own.box(trim, back - 0.02, 0.78, s * 0.63, 0.12, 0.13, 0.28, [0.3, 0.02, 0.015]);
  }
  own.box(trim, back - 0.07, 0.56, 0, 0.06, 0.13, 0.36, [0.55, 0.55, 0.53]);
  return own.parts();
}

function bicycle() {
  const pos = [];
  const col = [];
  const idx = [];
  const quad = (a, b, c, d, k) => {
    const n = pos.length / 3;
    for (const p of [a, b, c, d]) {
      pos.push(...p);
      col.push(...k);
    }
    idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
  };
  const bar = (a, b, w, k) => {
    quad([a[0], a[1] - w, a[2]], [b[0], b[1] - w, b[2]], [b[0], b[1] + w, b[2]], [a[0], a[1] + w, a[2]], k);
    quad([a[0] - w, a[1], a[2] - w], [b[0] - w, b[1], b[2] - w], [b[0] + w, b[1], b[2] + w], [a[0] + w, a[1], a[2] + w], k);
  };
  for (const x of [-0.52, 0.52])
    for (let i = 0; i < 12; i++) {
      const p = (r, j) => [x + Math.cos((j / 12) * 6.2832) * r, 0.33 + Math.sin((j / 12) * 6.2832) * r, 0];
      quad(p(0.33, i), p(0.33, i + 1), p(0.285, i + 1), p(0.285, i), [0.05, 0.05, 0.05]);
    }
  const frame = [1, 1, 1];
  const dark = [0.08, 0.08, 0.08];
  bar([-0.52, 0.33, 0], [-0.12, 0.3, 0], 0.016, frame);
  bar([-0.12, 0.3, 0], [0.38, 0.72, 0], 0.02, frame);
  bar([-0.12, 0.3, 0], [-0.24, 0.8, 0], 0.018, frame);
  bar([-0.52, 0.33, 0], [-0.2, 0.62, 0], 0.014, frame);
  bar([0.52, 0.33, 0], [0.36, 0.95, 0], 0.018, frame);
  bar([0.34, 0.97, -0.28], [0.34, 0.97, 0.28], 0.016, dark);
  bar([-0.38, 0.84, 0], [-0.12, 0.84, 0], 0.045, dark);
  const steel = [0.32, 0.33, 0.34];
  quad([0.42, 0.68, -0.15], [0.7, 0.68, -0.15], [0.74, 0.92, -0.17], [0.4, 0.92, -0.17], steel);
  quad([0.42, 0.68, 0.15], [0.7, 0.68, 0.15], [0.74, 0.92, 0.17], [0.4, 0.92, 0.17], steel);
  quad([0.7, 0.68, -0.15], [0.7, 0.68, 0.15], [0.74, 0.92, 0.17], [0.74, 0.92, -0.17], steel);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.flatMap((_, i) => (i % 3 ? [] : [0, 0.8, 0.6])), 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

// no cars race here; the rest of the simulator may still ask
const NO_RACE = { cars: [], samples: [], speed: [0], active: false, tempo() {}, start() {}, stop() {}, step() {}, lead() {}, near: () => false, order: () => [] };

export class CampusWorld extends World {
  _build() {
    const s = this.scene;
    this.race = NO_RACE;
    this.nature = new Nature();
    this._light(0.00092);
    this.hemi.color.set('#b4c8e6');
    this.hemi.groundColor.set('#6f7058');
    this.cells = new Map();
    this.shell = new Shell();
    this.grass = new Grass(s);
    this._pad();
    this._materials();
    this._ground();
    this._buildings();
    this._decks();
    this._walls();
    this._water();
    this._landmarks();
    this._outskirts();
    this._trees();
    this._street();
    this._bikes();
    this.shell.build(s);
    this._buildHoverTarget();
    this._updateScenery = addSky(s);
  }

  // ---------- solid things, found by map square ----------
  _file(q, x0, x1, z0, z1) {
    for (let i = Math.floor((x0 - 1.5) / HASH); i <= Math.floor((x1 + 1.5) / HASH); i++)
      for (let j = Math.floor((z0 - 1.5) / HASH); j <= Math.floor((z1 + 1.5) / HASH); j++) {
        const k = i * 4096 + j;
        if (!this.cells.has(k)) this.cells.set(k, []);
        this.cells.get(k).push(q);
      }
  }
  solidPoly(p, holes, y0, y1, extra = {}) {
    const xs = p.map((a) => a[0]);
    const zs = p.map((a) => a[1]);
    this._file({ p, holes, y0, y1, ...extra }, Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs));
  }
  solidRound(x, z, r, y0, y1) {
    this._file({ x, z, r, y0, y1 }, x - r, x + r, z - r, z + r);
  }
  solidBall(x, y, z, r) {
    this._file({ x, y, z, ball: r }, x - r, x + r, z - r, z + r);
  }
  solidLine(a, b, t, y0, y1, big = false) {
    this._file({ a, b, t, y0, y1, big }, Math.min(a[0], b[0]) - t, Math.max(a[0], b[0]) + t, Math.min(a[1], b[1]) - t, Math.max(a[1], b[1]) + t);
  }
  _touch(p, r, bulky = false) {
    for (const q of this.cells.get(Math.floor(p.x / HASH) * 4096 + Math.floor(p.z / HASH)) ?? []) {
      if (q.ball) {
        if (!bulky && (p.x - q.x) ** 2 + (p.y - q.y) ** 2 + (p.z - q.z) ** 2 < (q.ball + r) ** 2) return '撞到樹了';
        continue;
      }
      const v = Math.max(0, q.y0 - p.y, p.y - (q.slope ? q.y1 + 40 : q.y1));
      if (v >= r) continue;
      if (q.p) {
        const into = within(p.x, p.z, q.p) && !q.holes.some((h) => within(p.x, p.z, h));
        if (!into || q.slope) {
          const d = Math.min(toEdge(p.x, p.z, q.p), ...q.holes.map((h) => toEdge(p.x, p.z, h)));
          if (into) {
            // under or on a tiled roof
            if (p.y - r * 1.14 < q.y1 + Math.min(q.top, d * q.slope)) return '撞到屋頂';
          } else if (p.y < q.y1 + r && d * d + v * v < r * r) return '撞到建築物';
        } else if (q.water) {
          if (!bulky) return '掉進湖裡';
        } else return '撞到建築物';
      } else if (q.a) {
        if ((!bulky || q.big) && toLine(p.x, p.z, q.a, q.b) < q.t + r) return '撞到障礙物';
      } else if (!bulky && (p.x - q.x) ** 2 + (p.z - q.z) ** 2 < (q.r + r) ** 2) return '撞到障礙物';
    }
    return false;
  }
  collides(p, r) {
    return super.collides(p, r) || this._touch(p, r);
  }
  bulky(p, r) {
    return !!this._touch(p, r, true);
  }
  blocked(x, z, margin = 0) {
    if (Math.hypot(x, z) < 10 + margin) return true;
    return !!this._touch({ x, y: 1, z }, 2 + margin);
  }

  _materials() {
    const front = (paint) => lambert('#ffffff', 'plain', { map: canvas(512, 512, paint) });
    this.look = {
      tile: [front(FRONTS.tile('#7f5a4b')), front(FRONTS.tile('#94796a')), front(FRONTS.tile('#73574c'))],
      lab: [front(FRONTS.lab())],
      old: [front(FRONTS.old())],
      library: [front(FRONTS.library())],
      flat: [front(FRONTS.flat('#a9a396', '#7b8287')), front(FRONTS.flat('#8f8a80', '#b9bdbb')), front(FRONTS.flat('#a58f7c', '#5f6a72'))],
      tower: [front(FRONTS.tower())],
      shop: [front(FRONTS.shop())],
      glass: [front(FRONTS.glass())],
    };
    this.look.gate = [front(FRONTS.guard())];
    this.stone = lambert('#ffffff', 'concrete');
    this.paint = lambert('#ffffff', 'plaster');
    this.metal = lambert('#ffffff', 'metal');
    this.look.metal = [this.metal];
    this.tiled = lambert('#ffffff', 'tile', { side: THREE.DoubleSide });
    this.slate = lambert('#ffffff', 'slate', { side: THREE.DoubleSide });
    this.hedge = lambert('#ffffff', 'hedge');
    this.line = lambert('#ffffff', 'asphalt', { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
    this.line.userData.flat = true;
    this.red = lambert('#ffffff', 'asphalt', { polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12 });
    this.red.userData.flat = true;
    this.rails = lambert('#ffffff', 'plain', {
      side: THREE.DoubleSide,
      alphaTest: 0.4,
      map: canvas(128, 128, (g) => {
        g.clearRect(0, 0, 128, 128);
        g.fillStyle = '#fff';
        for (let i = 0; i < 128; i += 16) g.fillRect(i, 0, 5, 128);
        g.fillRect(0, 8, 128, 6);
        g.fillRect(0, 108, 128, 6);
      }),
    });
  }

  // ---------- ground: one map says what lies where ----------
  _ground() {
    const size = 3072;
    const k = size / FIELD;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    g.fillStyle = '#000';
    g.fillRect(0, 0, size, size);
    g.setTransform(k, 0, 0, k, size / 2 - BOUNDS.x * k, size / 2 - BOUNDS.z * k);
    g.lineJoin = g.lineCap = 'round';
    const trace = (p) => {
      p.forEach(([x, z], i) => (i ? g.lineTo(x, z) : g.moveTo(x, z)));
      g.closePath();
    };
    const fill = (color, [p, holes = []]) => {
      g.fillStyle = color;
      g.beginPath();
      trace(pairs(p));
      for (const h of holes) trace(pairs(h));
      g.fill('evenodd');
    };
    // red = asphalt, green = lawn, blue = court, red + blue = running track
    for (const f of [...campus.green, ...campus.field]) fill('#0f0', f);
    for (const [, ...f] of campus.pitch.filter((q) => q[0] === 'athletics')) fill('#f0f', f);
    for (const [kind, ...f] of campus.pitch) if (kind !== 'athletics') fill(kind === 'soccer' ? '#0f0' : '#00f', f);
    const verges = () => {
      g.strokeStyle = '#0f0';
      g.lineWidth = 3.4;
      g.lineCap = 'butt';
      for (const [ax, az, bx, bz, s] of campus.street.verge) {
        const l = Math.hypot(bx - ax, bz - az);
        const [ox, oz] = [(-(bz - az) / l) * s * 1.8, ((bx - ax) / l) * s * 1.8];
        g.beginPath();
        g.moveTo(ax + ox, az + oz);
        g.lineTo(bx + ox, bz + oz);
        g.stroke();
      }
      g.lineCap = 'round';
    };
    for (const wanted of ['walk', 'area', 'road', 'main']) {
      if (wanted === 'road') verges();
      for (const [kind, w, p] of campus.roads) {
        if (kind !== wanted) continue;
        if (kind === 'area') {
          fill('#000', [p]);
          continue;
        }
        g.strokeStyle = kind === 'walk' ? '#000' : '#f00';
        g.lineWidth = w / 10;
        g.beginPath();
        pairs(p).forEach(([x, z], i) => (i ? g.lineTo(x, z) : g.moveTo(x, z)));
        g.stroke();
      }
    }
    for (const f of campus.water) fill('#000', f);
    g.fillStyle = '#000';
    g.beginPath();
    g.arc(0, 0, 3.2, 0, 7);
    g.fill();
    const t = new THREE.CanvasTexture(c);
    t.flipY = false;
    t.anisotropy = 8;
    shared.uPlan.value = t;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(4400, 4400), surface(new THREE.MeshLambertMaterial(), 'ground'));
    m.rotation.x = -Math.PI / 2;
    m.position.set(BOUNDS.x, 0, BOUNDS.z);
    m.receiveShadow = true;
    m.userData.noBake = m.userData.whole = true;
    this.scene.add(m);
    // lane lines on the bigger streets, away from the crossings
    const white = [0.62, 0.62, 0.59];
    const { alley, verge } = campus.street;
    for (const [ax, az, bx, bz] of verge) {
      const l = Math.hypot(bx - ax, bz - az);
      const v = 0.36 + 0.08 * chance(ax, az);
      this.shell.box(this.stone, (ax + bx) / 2, 0.04, (az + bz) / 2, l, 0.22, 0.2, [v, v * 0.98, v * 0.93], Math.atan2(-(bz - az), bx - ax));
    }
    for (const [id, [kind, w10, q]] of campus.roads.entries()) {
      const w = w10 / 10;
      const palms = alley.includes(id);
      if (kind !== 'main' && !palms) continue;
      const p = pairs(q);
      const total = p.reduce((s, a, i) => (i ? s + Math.hypot(a[0] - p[i - 1][0], a[1] - p[i - 1][1]) : 0), 0);
      let s = 0;
      for (let i = 1; i < p.length; i++) {
        const [ax, az] = p[i - 1];
        const l = Math.hypot(p[i][0] - ax, p[i][1] - az);
        const dx = (p[i][0] - ax) / l;
        const dz = (p[i][1] - az) / l;
        const strip = (from, to, off, wide, color, mat = this.line) => {
          const at = (u, o) => [ax + dx * u - dz * o, mat === this.line ? 0.03 : 0.05, az + dz * u + dx * o];
          this.shell.quad(mat, at(from, off + wide), at(to, off + wide), at(to, off - wide), at(from, off - wide), color);
        };
        const from = Math.max(0, 11 - s);
        const to = Math.min(l, total - 11 - s);
        // the boulevard has one broken yellow line and nothing else
        if (palms) for (let u = from; u + 4 < to; u += 10) strip(u, u + 4, 0, 0.06, [0.6, 0.41, 0.07]);
        if (kind === 'main') {
          const lanes = Math.max(2, Math.round(w / 3.4));
          if (to > from) for (const e of [-1, 1]) {
              strip(from, to, (e * (w - 1)) / 2, 0.07, white);
              strip(from, to, (e * (w - 0.3)) / 2, 0.06, [0.42, 0.055, 0.04], this.red); // no stopping
            }
          for (let u = from; u + 4 < to; u += 10)
            for (let j = 1; j < lanes; j++) strip(u, u + 4, (j / lanes - 0.5) * w, 0.06, white);
        }
        s += l;
      }
    }
  }

  // ---------- buildings ----------
  _prism({ look, h, base, id, p, holes, roof, uni }) {
    const { shell } = this;
    const v = 0.86 + 0.26 * chance(id, 1);
    const tint = [v * (0.97 + 0.06 * chance(id, 2)), v, v * (0.95 + 0.07 * chance(id, 3))];
    const mats = this.look[look];
    const mat = mats[id % mats.length];
    const storey = look === 'library' ? 5 : look === 'old' ? 3.9 : uni ? 3.8 : 3.3;
    const floors = Math.max(1, Math.round((h - base) / storey));
    const rim = roof || h - base < 3 ? 0 : 0.95;
    const shops = !uni && (look === 'flat' || look === 'tower') && h > 9;
    for (const ring of [p, ...holes])
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const bays = l < 2 ? 0 : Math.max(1, Math.round(l / 3.6));
        const shift = Math.floor(chance(id, i) * 4) / 4;
        const face = (m, y0, y1, v0, v1, k = bays / 4, c = tint) =>
          shell.quad(m, [b[0], y0, b[1]], [a[0], y0, a[1]], [a[0], y1, a[1]], [b[0], y1, b[1]], c, [shift, v0, shift + k, v0, shift + k, v1, shift, v1]);
        const foot = shops ? base + (h - base) / floors : base;
        if (shops) face(this.look.shop[0], base, foot, 0, 0.25);
        face(mat, foot, h, shops ? 0.25 : 0, floors / 4);
        if (rim) {
          const cap = tint.map((q) => q * 0.3);
          const rough = tint.map((q) => q * 0.5);
          face(this.paint, h, h + rim, 0, 0.2, 1, rough);
          shell.quad(this.stone, [a[0], h, a[1]], [b[0], h, b[1]], [b[0], h + rim, b[1]], [a[0], h + rim, a[1]], cap);
        }
      }
    if (roof) {
      const [q, idx] = roof;
      const at = (i) => [q[i * 3] / 10, h + q[i * 3 + 1] / 10, q[i * 3 + 2] / 10];
      const mat = this.slate;
      const color = look === 'library' ? [0.115, 0.1, 0.092] : [0.105, 0.09, 0.082].map((q) => q * (0.85 + 0.3 * chance(id, 6)));
      for (let i = 0; i < idx.length; i += 3) shell.tri(mat, at(idx[i]), at(idx[i + 1]), at(idx[i + 2]), color);
      const top = Math.max(...q.filter((_, i) => i % 3 === 1)) / 10;
      this.solidPoly(p, holes, base, h, { slope: 0.55, top });
    } else {
      const kind = chance(id, 5);
      this._lid(p, holes, h, look === 'glass' ? this.look.glass[0] : this.stone, look === 'glass' ? [1, 1, 1] : kind < 0.2 ? [0.17, 0.27, 0.21] : kind < 0.34 ? [0.32, 0.2, 0.165] : [0.36, 0.36, 0.34].map((q) => q * (0.75 + 0.5 * chance(id, 6))));
      this.solidPoly(p, holes, base, h + rim);
    }
  }
  _lid(p, holes, y, mat, color, under = false) {
    const V = (r) => r.map((a) => new THREE.Vector2(...a));
    const all = [p, ...holes].flat();
    for (const f of THREE.ShapeUtils.triangulateShape(V(p), holes.map(V))) {
      const [a, b, c] = f.map((i) => all[i]);
      const up = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]) > 0;
      const [q, r] = up !== under ? [b, c] : [c, b];
      this.shell.tri(mat, [a[0], y, a[1]], [q[0], y, q[1]], [r[0], y, r[1]], color);
    }
  }
  _buildings() {
    const { shell } = this;
    for (const [look, h10, base10, id, name, outline, inner, roof] of campus.buildings) {
      const p = pairs(outline);
      const holes = inner.map(pairs);
      const h = h10 / 10;
      const base = base10 / 10;
      if (look === 'roof') {
        // open shelter: a thin roof on posts
        const color = [[0.62, 0.64, 0.64], [0.36, 0.45, 0.4], [0.5, 0.5, 0.48], [0.44, 0.31, 0.27]][id % 4];
        const mat = this.metal;
        this._lid(p, holes, base + 0.3, mat, color);
        this._lid(p, holes, base, mat, color, true);
        for (const ring of [p, ...holes])
          ring.forEach((a, i) => {
            const b = ring[(i + 1) % ring.length];
            shell.quad(mat, [b[0], base, b[1]], [a[0], base, a[1]], [a[0], base + 0.3, a[1]], [b[0], base + 0.3, b[1]], color);
          });
        const [cx, cz] = middle(p);
        const n = Math.max(1, Math.floor(p.length / 10));
        p.forEach((a, i) => {
          if (i % n) return;
          const l = Math.hypot(cx - a[0], cz - a[1]) || 1;
          const x = a[0] + ((cx - a[0]) / l) * 0.35;
          const z = a[1] + ((cz - a[1]) / l) * 0.35;
          shell.box(mat, x, base / 2, z, 0.16, base, 0.16, [0.4, 0.42, 0.43]);
          this.solidRound(x, z, 0.12, 0, base);
        });
        this.solidPoly(p, holes, base, base + 0.3);
        continue;
      }
      const uni = !!name || ['tile', 'lab', 'old', 'library'].includes(look);
      this._prism({ look, h, base, id, p, holes, roof, uni });
      if (roof || look === 'glass' || h < 6) continue;
      // things on the roof: stairs, tanks, sheet-metal rooms
      const size = Math.abs(area(p));
      const spots = [];
      for (let k = 0; k < 40 && spots.length < Math.min(7, 1 + size / 130); k++) {
        const a = p[Math.floor(chance(id, k, 1) * p.length)];
        const c = p[Math.floor(chance(id, k, 2) * p.length)];
        const t = 0.25 + 0.5 * chance(id, k, 3);
        const x = a[0] + (c[0] - a[0]) * t;
        const z = a[1] + (c[1] - a[1]) * t;
        if (!within(x, z, p) || holes.some((q) => within(x, z, q) || toEdge(x, z, q) < 3.4)) continue;
        if (toEdge(x, z, p) < 3.2 || spots.some((q) => Math.hypot(q[0] - x, q[1] - z) < 6)) continue;
        spots.push([x, z]);
      }
      const e = p.reduce((best, a, i) => {
        const b = p[(i + 1) % p.length];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        return l > best[0] ? [l, Math.atan2(-(b[1] - a[1]), b[0] - a[0])] : best;
      }, [0, 0]);
      spots.forEach(([x, z], k) => {
        if (k === 0) {
          shell.box(this.paint, x, h + 1.4, z, 4, 2.8, 3.4, [0.5, 0.48, 0.45], e[1]);
          this.solidRound(x, z, 2.3, h, h + 2.8);
        } else if (chance(id, k, 7) < 0.6) {
          // stainless water tank on a stand
          shell.box(this.stone, x, h + 0.35, z, 2, 0.7, 2, [0.5, 0.5, 0.48], e[1]);
          shell.turned(this.metal, x, z, [[h + 0.7, 0.85], [h + 2.3, 0.85], [h + 2.55, 0.5], [h + 2.6, 0]], [0.7, 0.73, 0.76], 10);
          this.solidRound(x, z, 0.9, h, h + 2.6);
        } else if (!uni) {
          const tone = [[0.24, 0.36, 0.33], [0.42, 0.22, 0.19], [0.27, 0.35, 0.46], [0.5, 0.51, 0.5]][Math.floor(chance(id, k, 8) * 4)];
          shell.box(this.metal, x, h + 1.3, z, 5, 2.6, 4, tone, e[1]);
          this.solidRound(x, z, 2.5, h, h + 2.6);
        } else {
          for (const o of [-1, 0, 1]) shell.box(this.metal, x + Math.cos(e[1]) * o * 1.3, h + 0.55, z - Math.sin(e[1]) * o * 1.3, 0.95, 1.1, 0.95, [0.6, 0.61, 0.6], e[1]);
          this.solidRound(x, z, 1.9, h, h + 1.1);
        }
      });
    }
  }

  // ---------- flyovers ----------
  _decks() {
    const { shell } = this;
    for (const [w10, q] of campus.decks) {
      const half = w10 / 20;
      const p = [];
      for (let i = 0; i < q.length; i += 3) p.push(new THREE.Vector3(q[i] / 10, q[i + 2] / 10, q[i + 1] / 10));
      const side = p.map((a, i) => {
        const d = (p[i + 1] ?? a).clone().sub(p[i - 1] ?? a).setY(0).normalize();
        return [-d.z * half, d.x * half];
      });
      const grey = [0.62, 0.61, 0.58];
      const at = (i, s, y) => [p[i].x + side[i][0] * s, p[i].y + y, p[i].z + side[i][1] * s];
      let gap = 0;
      for (let i = 1; i < p.length; i++) {
        const l = p[i].distanceTo(p[i - 1]);
        const j = i - 1;
        const low = -Math.min(1.5, Math.max(0, Math.min(p[i].y, p[j].y)));
        shell.quad(this.line, at(j, 1, 0), at(i, 1, 0), at(i, -1, 0), at(j, -1, 0), [0.115, 0.113, 0.11]);
        shell.quad(this.stone, at(j, -0.8, low), at(i, -0.8, low), at(i, 0.8, low), at(j, 0.8, low), grey);
        for (const s of [1, -1]) {
          const [a, b] = s > 0 ? [i, j] : [j, i];
          shell.quad(this.stone, at(b, s, -0.5), at(a, s, -0.5), at(a, s, 0.95), at(b, s, 0.95), grey);
          shell.quad(this.stone, at(b, s * 0.8, low), at(a, s * 0.8, low), at(a, s, -0.5), at(b, s, -0.5), grey);
          shell.quad(this.stone, at(a, s * 0.97, 0), at(b, s * 0.97, 0), at(b, s * 0.97, 0.95), at(a, s * 0.97, 0.95), grey);
        }
        this.solidLine([p[j].x, p[j].z], [p[i].x, p[i].z], half, Math.min(p[i].y, p[j].y) - 1.5, Math.max(p[i].y, p[j].y) + 0.95, true);
        gap += l;
        if (gap > 30 && p[i].y > 4.5) {
          gap = 0;
          const yaw = Math.atan2(-side[i][1], side[i][0]);
          shell.box(this.stone, p[i].x, (p[i].y - 1.5) / 2, p[i].z, 2.2, p[i].y - 1.5, 1.5, grey, yaw);
          shell.box(this.stone, p[i].x, p[i].y - 2, p[i].z, half * 1.7, 1.1, 1.7, grey, yaw);
          this.solidRound(p[i].x, p[i].z, 1.2, 0, p[i].y);
        }
      }
    }
  }

  _walls() {
    const { shell } = this;
    for (const [kind, h10, q] of campus.walls) {
      const h = h10 / 10;
      const p = pairs(q);
      for (let i = 1; i < p.length; i++) {
        const a = p[i - 1];
        const b = p[i];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (l < 0.4) continue;
        if (kind === 'fence')
          shell.quad(this.rails, [a[0], 0, a[1]], [b[0], 0, b[1]], [b[0], h, b[1]], [a[0], h, a[1]], [0.36, 0.4, 0.39], [0, 0, l / 1.3, 0, l / 1.3, 1, 0, 1]);
        else {
          const w = kind === 'hedge' ? 0.8 : 0.25;
          shell.box(kind === 'hedge' ? this.hedge : this.paint, (a[0] + b[0]) / 2, h / 2, (a[1] + b[1]) / 2, l + 0.1, h, w, kind === 'hedge' ? [0.16, 0.25, 0.08] : [0.38, 0.36, 0.32], Math.atan2(-(b[1] - a[1]), b[0] - a[0]));
        }
        this.solidLine(a, b, kind === 'hedge' ? 0.4 : 0.14, 0, h);
      }
    }
  }

  // ---------- ponds with a stone edge ----------
  _water() {
    const mat = watery(new THREE.MeshLambertMaterial({ color: '#68713f', polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 }));
    mat.userData.raw = true;
    this.ponds = [];
    for (const [o, inner] of campus.water) {
      const p = pairs(o);
      const holes = inner.map(pairs);
      const V = (r) => r.map(([x, z]) => new THREE.Vector2(x, -z));
      const shape = new THREE.Shape(V(p));
      shape.holes = holes.map((h) => new THREE.Path(V(h)));
      const m = new THREE.Mesh(new THREE.ShapeGeometry(shape), mat);
      m.rotation.x = -Math.PI / 2;
      m.position.y = 0.14; // clear of the ground, also when seen from far away
      m.receiveShadow = true;
      m.userData.whole = true;
      this.scene.add(m);
      this.ponds.push(p);
      this.solidPoly(p, holes, -1, 0.15, { water: true });
      for (const ring of [p, ...holes])
        ring.forEach((a, i) => {
          const b = ring[(i + 1) % ring.length];
          const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
          const v = 0.42 + 0.16 * chance(i, l);
          if (l > 0.4) this.shell.box(this.stone, (a[0] + b[0]) / 2, 0.1, (a[1] + b[1]) / 2, l + 0.3, 0.62, 0.45, [v, v * 0.97, v * 0.9], Math.atan2(-(b[1] - a[1]), b[0] - a[0]));
        });
    }
  }

  // ---------- landmarks ----------
  _landmarks() {
    const { shell, stone, paint, metal } = this;
    const spot = campus.spots;
    // the Fu Bell: hung high between four red-brown pipes that bend inwards at
    // the top, on a stone terrace with round-headed blocks and steps to the road
    {
      const [x, z] = spot.bell;
      const red = [0.16, 0.045, 0.035];
      const grey = [0.47, 0.47, 0.45];
      shell.turned(stone, x, z, [[0, 4.2], [0.28, 4.2], [0.28, 3.7], [0.56, 3.7], [0.56, 0]], [0.42, 0.41, 0.38], 28);
      for (let k = 0; k < 3; k++) shell.box(stone, x, 0.1 + k * 0.09, z - 5.2 + k * 0.42, 3.4, 0.2 + k * 0.18, 0.5, grey);
      const ring = (r, y, n = 28) => shell.tube(metal, Array.from({ length: n + 1 }, (_, i) => [x + Math.cos((i / n) * 6.2832) * r, y, z + Math.sin((i / n) * 6.2832) * r]), 0.03, red, 5);
      for (const y of [1.25, 1.5]) ring(1.75, y);
      for (const y of [3.05, 3.3]) ring(1.75, y);
      for (let i = 0; i < 4; i++) {
        const a = Math.PI / 4 + (i * Math.PI) / 2;
        const [c, d] = [Math.cos(a), Math.sin(a)];
        const path = [[1.45, 0.5], [1.4, 3], [1.36, 5.5]];
        for (let k = 1; k <= 8; k++) path.push([0.96 + 0.4 * Math.cos((k / 8) * Math.PI), 5.5 + 0.62 * Math.sin((k / 8) * Math.PI)]);
        path.push([0.56, 5.3]);
        shell.tube(metal, path.map(([q, y]) => [x + c * q, y, z + d * q]), 0.065, red, 8);
        // round-headed stone block
        const [bx, bz] = [x + c * 2.75, z + d * 2.75];
        shell.box(stone, bx, 1.05, bz, 0.95, 1, 0.42, grey);
        const N = 8;
        for (let k = 0; k < N; k++) {
          const p = (j, o) => [bx - Math.cos((j / N) * Math.PI) * 0.475, 1.55 + Math.sin((j / N) * Math.PI) * 0.4, bz + o * 0.21];
          shell.quad(stone, p(k, 1), p(k + 1, 1), p(k + 1, -1), p(k, -1), grey);
          shell.tri(stone, [bx, 1.55, bz + 0.21], p(k + 1, 1), p(k, 1), grey);
          shell.tri(stone, [bx, 1.55, bz - 0.21], p(k, -1), p(k + 1, -1), grey);
        }
        this.solidRound(bx, bz, 0.5, 0, 1.95);
        this.solidRound(x + c * 1.4, z + d * 1.4, 0.08, 0.5, 6.1);
      }
      shell.turned(metal, x, z, [[5.02, 0], [5.02, 0.78], [5.34, 0.78], [5.36, 0.7], [5.36, 0]], red, 24);
      shell.turned(metal, x, z, [[3.82, 0.3], [3.82, 0.47], [3.95, 0.43], [4.25, 0.33], [4.55, 0.29], [4.7, 0.2], [4.76, 0.04], [5.05, 0.03]], [0.1, 0.105, 0.075], 18);
      this.solidRound(x, z, 4.2, 0, 0.56);
      this.solidRound(x, z, 0.8, 3.75, 5.4);
    }
    // main gate: stone pillars and low walls beside the guard house
    {
      const [x, z] = spot.gate;
      const tone = [0.27, 0.165, 0.12];
      for (const s of [-1, 1])
        for (const [d, h, w] of [[11, 4.3, 1.5], [19, 3.4, 1.2]]) {
          shell.box(this.paint, x, h / 2, z + s * d, w, h, w, tone);
          shell.box(stone, x, 0.35, z + s * d, w + 0.2, 0.7, w + 0.2, [0.45, 0.4, 0.32]);
          shell.box(stone, x, h + 0.12, z + s * d, w + 0.35, 0.24, w + 0.35, [0.62, 0.58, 0.52]);
          shell.box(paint, x, h + 0.42, z + s * d, 0.5, 0.4, 0.5, [0.8, 0.78, 0.7]);
          this.solidRound(x, z + s * d, w * 0.62, 0, h + 0.6);
        }
      // the bed on the square before it: clipped letters inside a low hedge
      {
        const [cx, cz] = [-566.5, 65.5];
        const leafy = [0.13, 0.22, 0.05];
        const rim = [0.2, 0.29, 0.06];
        shell.box(this.paint, cx, 0.25, cz, 6.4, 0.5, 12.2, [0.24, 0.13, 0.1]);
        shell.box(this.stone, cx, 0.5, cz, 6.1, 0.06, 11.9, [0.16, 0.12, 0.08]);
        for (const e of [-1, 1]) {
          shell.box(this.hedge, cx + e * 2.8, 0.75, cz, 0.6, 0.55, 12, rim);
          shell.box(this.hedge, cx, 0.75, cz + e * 5.7, 6.2, 0.55, 0.6, rim);
        }
        // u to the right, v away, as read from the street
        const bar = (u0, v0, u1, v1) => shell.box(this.hedge, cx + (v0 + v1) / 2, 0.85, cz + (u0 + u1) / 2, Math.hypot(u1 - u0, v1 - v0) + 0.5, 0.75, 0.62, leafy, Math.atan2(-(u1 - u0), v1 - v0));
        for (const [o, strokes] of [
          [-3.6, [[-1.1, -1.7, -1.1, 1.7], [-1.1, 1.7, 1.1, -1.7], [1.1, -1.7, 1.1, 1.7]]],
          [0, [[0, -1.7, 0, 1.7], [-1.2, 1.7, 1.2, 1.7]]],
          [3.6, [[-1.1, -1.7, -1.1, 1.7], [1.1, -1.7, 1.1, 1.7], [-1.1, -1.7, 1.1, -1.7]]],
        ])
          for (const [a, b, c, d] of strokes) bar(o + a, b, o + c, d);
        this.solidPoly([[cx - 3.2, cz - 6.1], [cx + 3.2, cz - 6.1], [cx + 3.2, cz + 6.1], [cx - 3.2, cz + 6.1]], [], 0, 1.05);
        for (let k = 0; k < 7; k++) {
          const [bx, bz] = [-575 + k * 3.4, 45.5 - k * 1.6];
          shell.box(stone, bx, 0.28, bz, 0.52, 0.56, 0.52, [0.5, 0.46, 0.39], 0.4);
          this.solidRound(bx, bz, 0.3, 0, 0.56);
        }
      }
      const sign = new THREE.Mesh(
        new THREE.PlaneGeometry(6, 0.9),
        new THREE.MeshLambertMaterial({
          map: canvas(768, 115, (g) => {
            g.fillStyle = '#54473a';
            g.fillRect(0, 0, 768, 115);
            g.fillStyle = '#e4d9b8';
            g.font = '600 78px "Songti TC","Noto Serif TC",serif';
            g.textAlign = 'center';
            g.textBaseline = 'middle';
            g.fillText('國立臺灣大學', 384, 60, 720);
          }),
        }),
      );
      sign.material.userData.raw = true;
      sign.position.set(x - 5.6, 4.2, z);
      sign.rotation.y = -Math.PI / 2;
      sign.userData.whole = true;
      this.scene.add(sign);
    }
    // main library: brick towers either side of a pale gable with one great
    // arched window, and a low open arcade along the front
    {
      const x = 131.2; // the front wall
      const c = 2.2; // its middle
      const brick = [0.25, 0.145, 0.105];
      const pale = [0.62, 0.59, 0.53];
      const front = (w, h, paint) => {
        const m = lambert('#ffffff', 'plain', { map: canvas(w, h, paint) });
        return m;
      };
      // a block standing proud of the wall, with its own painted front
      const block = (m, at, z, half, y0, y1, back, side) => {
        shell.quad(m, [at, y0, z - half], [at, y0, z + half], [at, y1, z + half], [at, y1, z - half], [1, 1, 1], [0, 0, 1, 0, 1, 1, 0, 1]);
        const [l, w] = [z - half, z + half];
        shell.quad(paint, [back, y0, l], [at, y0, l], [at, y1, l], [back, y1, l], side);
        shell.quad(paint, [at, y0, w], [back, y0, w], [back, y1, w], [at, y1, w], side);
        shell.quad(paint, [at, y1, w], [back, y1, w], [back, y1, l], [at, y1, l], [0.33, 0.32, 0.3]);
        this.solidPoly([[at, z - half], [back, z - half], [back, z + half], [at, z + half]], [], y0, y1);
      };
      const gable = (at, z, half, y, rise, back, tone, edge) => {
        const [a, b, t] = [[at, y, z - half], [at, y, z + half], [at, y + rise, z]];
        const far = ([, h, w]) => [back, h, w];
        shell.tri(paint, a, b, t, tone);
        shell.quad(this.slate, a, t, far(t), far(a), [0.1, 0.09, 0.085]);
        shell.quad(this.slate, t, b, far(b), far(t), [0.1, 0.09, 0.085]);
        for (const [p, q] of [[a, t], [t, b]]) shell.tube(stone, [p, q].map(([u, v, w]) => [u - 0.12, v + 0.1, w]), 0.24, edge, 6);
        this.solidPoly([[at, z - half], [back, z - half], [back, z + half], [at, z + half]], [], y - 0.5, y + 0.1, { slope: rise / half, top: rise });
      };
      const tower = front(256, 704, (g) => {
        wall(g, '#87604f', 4, 'rgba(240,220,195,.09)');
        g.drawImage(g.canvas, 0, 0, 256, 512, 0, 192, 256, 512);
        const cream = '#cfc6b6';
        g.fillStyle = cream;
        g.fillRect(0, 0, 256, 16);
        g.fillRect(0, 118, 256, 9);
        g.fillRect(84, 22, 88, 84);
        glass(g, 98, 36, 60, 58, 3, 3);
        g.fillStyle = cream;
        g.beginPath();
        g.arc(128, 262, 72, Math.PI, 0);
        g.fill();
        g.fillRect(56, 262, 144, 270);
        g.save();
        g.beginPath();
        g.arc(128, 262, 48, Math.PI, 0);
        g.lineTo(176, 300);
        g.lineTo(80, 300);
        g.clip();
        glass(g, 80, 214, 96, 86, 5, 4);
        g.restore();
        for (const y of [330, 436]) for (const k of [72, 138]) glass(g, k, y, 46, 70, y + k, 2);
        for (const y of [560, 640]) for (const k of [40, 160]) glass(g, k, y, 52, 48, y + k, 2);
      });
      for (const e of [-1, 1]) block(tower, x - 1.6, c + e * 15.6, 4.6, 0, 24, x + 9, brick);
      const wing = front(512, 512, (g) => FRONTS.library()(g));
      for (const e of [-1, 1]) block(wing, x - 0.4, c + e * 24.2, 4, 0, 21, x + 8, brick);
      // the brick gable behind
      const plain = front(1024, 512, (g) => {
        wall(g, '#87604f', 4, 'rgba(240,220,195,.09)');
        g.drawImage(g.canvas, 0, 0, 512, 512, 512, 0, 512, 512);
        g.fillStyle = '#cfc6b6';
        g.fillRect(0, 0, 1024, 14);
        g.beginPath();
        g.arc(512, 62, 34, 0, 7);
        g.fill();
        g.fillStyle = '#2c3438';
        g.beginPath();
        g.arc(512, 62, 23, 0, 7);
        g.fill();
        for (const k of [36, 916]) for (let y = 60; y < 400; y += 88) glass(g, k, y, 70, 58, k + y, 2);
      });
      block(plain, x - 0.8, c, 11, 0, 22.5, x + 12, brick);
      gable(x - 0.8, c, 11, 22.5, 3.6, x + 12, brick, pale);
      // the pale gable with the great window
      const hall = front(1024, 1024, (g) => {
        g.fillStyle = '#ddd8cc';
        g.fillRect(0, 0, 1024, 1024);
        for (let i = 0; i < 40; i++) {
          const y = chance(i, 6) * 700;
          const s = g.createLinearGradient(0, y, 0, y + 260);
          s.addColorStop(0, 'rgba(70,64,52,.10)');
          s.addColorStop(1, 'rgba(70,64,52,0)');
          g.fillStyle = s;
          g.fillRect(chance(i, 7) * 1024, y, 8 + 30 * chance(i, 8), 260);
        }
        const arch = (r, color) => {
          g.fillStyle = color;
          g.beginPath();
          g.arc(512, 330, r, Math.PI, 0);
          g.lineTo(512 + r, 700);
          g.lineTo(512 - r, 700);
          g.fill();
        };
        arch(248, '#8b5b46');
        arch(206, '#b9ae9b');
        g.save();
        arch(188, '#2b3338');
        g.clip();
        const s = g.createLinearGradient(0, 140, 0, 700);
        s.addColorStop(0, '#5b6a72');
        s.addColorStop(1, '#262d31');
        g.fillStyle = s;
        g.fillRect(300, 130, 430, 580);
        g.fillStyle = '#b7b5ab';
        for (let k = -3; k <= 3; k++) g.fillRect(512 + k * 54 - 4, 130, 8, 580);
        for (let y = 330; y < 700; y += 74) g.fillRect(300, y, 430, 8);
        g.strokeStyle = '#b7b5ab';
        g.lineWidth = 8;
        g.beginPath();
        g.arc(512, 330, 96, Math.PI, 0);
        g.stroke();
        g.restore();
        // inside the arcade: dim brick, wooden doors
        g.fillStyle = '#7a5545';
        g.fillRect(0, 610, 1024, 414);
        g.fillStyle = '#c9bea9';
        g.fillRect(0, 596, 1024, 16);
        for (const [k, w] of [[372, 280], [70, 190], [764, 190]]) {
          g.fillStyle = '#4a2516';
          g.fillRect(k, 740, w, 284);
          for (let i = 0; i < 4; i++) glass(g, k + 10 + (i * (w - 12)) / 4, 760, (w - 12) / 4 - 12, 190, k + i, 1);
        }
        for (const k of [96, 812]) {
          glass(g, k, 300, 116, 150, k, 3);
        }
      });
      block(hall, x - 4.4, c, 8.2, 0, 16.6, x - 0.8, pale);
      gable(x - 4.4, c, 8.2, 16.6, 2.5, x - 0.8, pale, pale);
      // an open arcade towards the lawn: piers, arches and a flat roof
      const arcade = (at, deep, spans, spring, top, mat, tone, trim) => {
        const pier = (z0, z1) => {
          for (const q of [at + 0.5, at + deep - 0.4]) {
            shell.box(mat, q, spring / 2, (z0 + z1) / 2, 1, spring, z1 - z0, tone);
            shell.box(stone, q, 0.5, (z0 + z1) / 2, 1.16, 1, z1 - z0 + 0.16, trim);
            shell.box(stone, q, spring, (z0 + z1) / 2, 1.16, 0.26, z1 - z0 + 0.16, trim);
            this.solidPoly([[q - 0.5, z0], [q + 0.5, z0], [q + 0.5, z1], [q - 0.5, z1]], [], 0, top);
          }
        };
        spans.forEach(([a, b], i) => {
          if (i) pier(spans[i - 1][1], a);
          const m = (a + b) / 2;
          const r = (b - a) / 2;
          const N = 14;
          for (let k = 0; k < N; k++) {
            const p = (j, w = r) => [m - Math.cos((j / N) * Math.PI) * w, spring + Math.sin((j / N) * Math.PI) * w];
            const [u, v] = [p(k), p(k + 1)];
            shell.quad(mat, [at, u[1], u[0]], [at, v[1], v[0]], [at, top, v[0]], [at, top, u[0]], tone);
            shell.quad(stone, [at, u[1], u[0]], [at + 1, u[1], u[0]], [at + 1, v[1], v[0]], [at, v[1], v[0]], trim);
            const [e, f] = [p(k, r + 0.38), p(k + 1, r + 0.38)];
            if (e[1] < top && f[1] < top) shell.quad(stone, [at - 0.07, u[1], u[0]], [at - 0.07, v[1], v[0]], [at - 0.07, f[1], f[0]], [at - 0.07, e[1], e[0]], trim);
          }
        });
        const [z0, z1] = [spans[0][0], spans.at(-1)[1]];
        pier(z0 - 1.5, z0);
        pier(z1, z1 + 1.5);
        for (const [i, j] of [[z0 - 1.5, z0], ...spans.slice(1).map((s, k) => [spans[k][1], s[0]]), [z1, z1 + 1.5]]) shell.quad(mat, [at, spring, i], [at, spring, j], [at, top, j], [at, top, i], tone);
        const [w0, w1] = [z0 - 1.5, z1 + 1.5];
        shell.box(paint, at + deep / 2, top + 0.12, (w0 + w1) / 2, deep + 0.5, 0.36, w1 - w0 + 0.5, trim);
        for (const [e, f] of [[w0 + 0.2, 0], [w1 - 0.2, 0]]) shell.box(mat, at + deep / 2, (spring + top) / 2 + 0.5 + f, e, deep, top - spring - 1, 0.4, tone);
        this.solidPoly([[at, w0], [at + deep, w0], [at + deep, w1], [at, w1]], [], top - 0.3, top + 0.35);
      };
      arcade(x - 10.4, 6, [[c - 9.6, c - 5.6], [c - 2.5, c + 2.5], [c + 5.6, c + 9.6]], 3.9, 7.4, paint, brick, [0.55, 0.53, 0.48]);
      shell.box(stone, x - 9.6, 8.1, c, 0.35, 0.8, 9, pale);
      for (const e of [-1, 1]) {
        const spans = [0, 1, 2, 3, 4].map((k) => c + e * (14.8 + k * 4.4)).map((z) => [z - 1.55, z + 1.55]);
        arcade(x - 7.6, 4, e < 0 ? spans.reverse() : spans, 2.7, 5, paint, pale, [0.56, 0.54, 0.49]);
      }
      for (let k = 0; k < 4; k++) shell.box(stone, x - 11.2 - k * 0.5, 0.24 - k * 0.06, c, 0.6, 0.48 - k * 0.12, 30, [0.42, 0.41, 0.39]);
    }
    // the pavilion in the Drunken Moon Lake
    if (spot.pavilion) {
      const [x, z] = spot.pavilion;
      shell.turned(stone, x, z, [[-0.3, 4.4], [0.5, 4.2], [0.5, 0]], [0.58, 0.56, 0.52], 6);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * 6.2832;
        const px = x + Math.cos(a) * 2.9;
        const pz = z - Math.sin(a) * 2.9;
        shell.box(paint, px, 1.95, pz, 0.28, 2.9, 0.28, [0.4, 0.16, 0.11]);
        this.solidRound(px, pz, 0.2, 0, 3.4);
      }
      shell.turned(this.slate, x, z, [[3.3, 4.3], [4.1, 2.3], [5.4, 0.35], [5.9, 0.1], [6.1, 0]], [0.1, 0.14, 0.11], 6);
      this.solidRound(x, z, 4.2, -1, 0.5);
      this.solidRound(x, z, 3.6, 3.3, 4.6);
    }
  }

  // ---------- the city beyond the map, hills, the tall tower ----------
  _outskirts() {
    const half = FIELD / 2;
    for (let i = -58; i <= 58; i++)
      for (let j = -58; j <= 58; j++) {
        if (i % 6 === 0 || j % 5 === 0) continue;
        const x = BOUNDS.x + i * 26 + 8 * chance(i, j);
        const z = BOUNDS.z + j * 26 + 8 * chance(i, j, 1);
        const out = Math.max(Math.abs(x - BOUNDS.x), Math.abs(z - BOUNDS.z)) - half;
        const far = Math.hypot(x - BOUNDS.x, z - BOUNDS.z);
        if (out < 16 || far > 1480 || chance(i, j, 2) < 0.12 + out / 1500) continue;
        if (z - BOUNDS.z > 700 && x > BOUNDS.x + 100) continue; // wooded hills
        const tall = chance(Math.floor(i / 4), Math.floor(j / 4), 3) > 0.72 && chance(i, j, 4) > 0.5;
        const h = tall ? 30 + 34 * chance(i, j, 5) : 10 + 13 * chance(i, j, 5);
        const w = 7 + 5 * chance(i, j, 6);
        const d = 6 + 5 * chance(i, j, 7);
        this._prism({ look: tall ? 'tower' : 'flat', h, base: 0, id: Math.abs(i * 131 + j * 17), p: [[x - w, z - d], [x + w, z - d], [x + w, z + d], [x - w, z + d]], holes: [], uni: true });
      }
    // hills round the basin, pale with distance
    for (const [r, high, mix, seed] of [[2150, 1, 0.74, 0], [1750, 0.62, 0.55, 4]]) {
      const pos = [];
      const idx = [];
      const n = 240;
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * 6.2832;
        const south = Math.max(0, Math.sin(a - 0.25)); // the hills stand in the south-east
        const w = Math.sin(a * 5 + seed) * 0.4 + Math.sin(a * 11 + seed * 2) * 0.25 + Math.sin(a * 23 + seed) * 0.13 + Math.sin(a * 57) * 0.05;
        const y = high * (18 + (55 + 210 * south ** 1.4) * (0.62 + 0.45 * w));
        const x = BOUNDS.x + Math.cos(a) * r;
        const z = BOUNDS.z + Math.sin(a) * r;
        pos.push(x, -5, z, x, Math.max(6, y), z);
        if (i) idx.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2 - 1, i * 2 + 1, i * 2);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color('#33473a').lerp(HAZE, mix), side: THREE.DoubleSide, fog: false }));
      m.userData.noBake = m.userData.whole = true;
      m.frustumCulled = false;
      this.scene.add(m);
    }
    // Taipei 101 in its true direction, drawn nearer and smaller by the same share
    {
      const k = 0.58;
      const [x, z] = campus.spots.tower.map((v) => v * k);
      const rows = [[0, 32], [110, 24]];
      for (let i = 0; i < 8; i++) rows.push([112 + i * 34, 21], [144 + i * 34, 28]);
      rows.push([386, 14], [410, 12], [440, 8], [448, 3], [508, 0.6]);
      const own = new Shell();
      const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#4c6a6b').lerp(HAZE, 0.62), fog: false });
      own.turned(mat, x, z, rows.map(([y, r]) => [y * k, r * k * 1.3]), [1, 1, 1], 4);
      own.build(this.scene);
      for (const c of this.scene.children) if (c.material === mat) Object.assign(c, { castShadow: false, receiveShadow: false }).userData.noBake = true;
    }
  }

  // ---------- trees ----------
  _trees() {
    const frond = leafMaterial(frondPicture(), [1.05, 1.1, 0.85]);
    const bark = lambert('#ffffff', 'plain');
    const lean = { p: 0.7, q: -0.25 };
    const dress = (p, shadow) => [{ geometry: p.trunk, material: bark, shadow }, { geometry: p.fronds, material: frond, shadow }];
    this.palms = new Scatter(Object.keys(lean), [{ to: 80, parts: (k) => dress(palmParts(true, lean[k]), true) }, { to: 1e9, parts: (k) => dress(palmParts(false, lean[k]), false) }]);
    this.nature.wild.push(this.palms);
    const tint = new THREE.Color();
    const all = [...campus.trees, ...campus.street.trees.map((t) => ['shade', ...t])];
    all.forEach(([kind, x10, z10, h10], i) => {
      const x = x10 / 10;
      const z = z10 / 10;
      const h = h10 / 10;
      const pick = chance(i, 4);
      if (kind === 'palm') {
        const s = (h * 1.14) / PALM;
        const k = chance(i, 21) < 0.6 ? 'p' : 'q';
        const v = 0.86 + 0.22 * chance(i, 2);
        this.palms.add(k, x, 0, z, s, s, s, pick * 40, new THREE.Color(v, v * (0.95 + 0.05 * chance(i, 22)), v * (0.86 + 0.14 * chance(i, 23))));
        const off = (y) => [x + Math.cos(pick * 40) * lean[k] * s * (y / PALM) ** 2, z - Math.sin(pick * 40) * lean[k] * s * (y / PALM) ** 2];
        for (const y of [0, 4, 8]) this.solidRound(...off(y + 2), 0.36 * s, y * s, (y + 4) * s);
        const [tx, tz] = off(13);
        this.solidBall(tx, 12.7 * s, tz, 1.9 * s);
        // azaleas round the foot
        for (let k = 0; k < 3; k++) {
          const a = pick * 9 + k * 2.1;
          this.nature.shrub(x + Math.cos(a) * 1.5, z + Math.sin(a) * 1.5, 0.75 + 0.3 * chance(i, k, 5), chance(i, k, 6));
        }
        return;
      }
      if (kind === 'cone') {
        this.nature.fir(x, z, h, h * (Math.hypot(x - campus.spots.bell[0], z - campus.spots.bell[1]) < 12 || x > 100 ? 0.21 : 0.37), pick); // broad old junipers, one beside the next
        this.solidRound(x, z, h * 0.26, 0, h * 0.6);
        return;
      }
      tint.setHSL(0.17 + 0.07 * chance(i, 5), 0.33, 0.36 + 0.24 * chance(i, 12));
      this.nature.trunk(x, z, h * 0.62, h * 0.56, pick);
      this.nature.broadleaf(x, h * 0.68, z, h * 0.345, pick, tint, 0.9);
      this.solidRound(x, z, 0.2, 0, h * 0.5);
      this.solidBall(x, h * 0.68, z, h * 0.28);
      const e = chance(i, 13) * 6.283;
      const r = h * (0.2 + 0.07 * chance(i, 16));
      this.nature.bough(x + Math.cos(e) * h * 0.21, h * (0.52 + 0.1 * chance(i, 18)), z + Math.sin(e) * h * 0.21, r, 1 - pick, tint, 0.85);
      if (kind === 'shade') {
        // old camphors and banyans spread wide: a third bough
        const f = e + 2.3 + chance(i, 24);
        this.nature.bough(x + Math.cos(f) * h * 0.24, h * 0.57, z + Math.sin(f) * h * 0.24, h * 0.24, pick, tint, 0.8);
      }
      if (chance(i, 8) < 0.35) this.nature.shrub(x + Math.cos(e) * 2, z + Math.sin(e) * 2, 0.7 + 0.5 * chance(i, 10), chance(i, 11));
    });
  }

  // ---------- lamp posts and parked cars ----------
  _street() {
    const { shell, metal } = this;
    const white = [0.6, 0.61, 0.6];
    const post = new Shell(true);
    post.turned(metal, 0, 0, [[0, 0.13], [0.5, 0.1], [5.4, 0.05]], white, 6);
    post.box(metal, 0.45, 5.42, 0, 1, 0.07, 0.07, white);
    post.box(metal, 0.95, 5.4, 0, 0.6, 0.1, 0.22, [0.3, 0.31, 0.32]);
    this.lamps = new Scatter(['l'], [{ to: 170, parts: () => post.parts().map((p) => ({ ...p, shadow: false })) }]);
    for (const [x, z, deg] of campus.street.lamps) {
      this.lamps.add('l', x / 10, 0, z / 10, 1, 1, 1, (deg * Math.PI) / 180);
      this.solidRound(x / 10, z / 10, 0.12, 0, 5.4);
    }
    const body = new THREE.MeshLambertMaterial({ vertexColors: true });
    body.userData.raw = true;
    const kinds = { s: parked(body, body, false), h: parked(body, body, true) };
    this.parked = new Scatter(['s', 'h'], [{ to: 60, parts: (k) => kinds[k] }, { to: 170, parts: (k) => kinds[k].map((p) => ({ ...p, shadow: false })) }]);
    const paints = ['#c9cbc9', '#c9cbc9', '#8d9296', '#8d9296', '#1f2225', '#1f2225', '#3c4247', '#5b1d1f', '#23344c', '#b9b2a2'].map((c) => new THREE.Color(c));
    const taxi = new THREE.Color('#e0a30c');
    for (const [x, z, deg, n] of campus.street.cars) {
      const a = ((deg + (n % 2) * 180) * Math.PI) / 180;
      this.parked.add(n % 3 ? 's' : 'h', x / 10, 0, z / 10, 1, 1, 1, a, n > 93 ? taxi : paints[n % 10]);
      const at = (u, v) => [x / 10 + Math.cos(a) * u + Math.sin(a) * v, z / 10 - Math.sin(a) * u + Math.cos(a) * v];
      this.solidPoly([at(-2.15, -0.88), at(2.15, -0.88), at(2.15, 0.88), at(-2.15, 0.88)], [], 0, 1.45);
    }
    this.nature.wild.push(this.lamps, this.parked);
  }

  _bikes() {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    mat.userData.raw = true;
    const shape = bicycle();
    this.bikes = new Scatter(['b'], [{ to: 75, parts: () => [{ geometry: shape, material: mat, shadow: true }] }]);
    this.nature.wild.push(this.bikes);
    const colours = ['#8f9aa0', '#30343a', '#6b2f2a', '#2d4a66', '#b9b7ae', '#d9831f', '#d9831f'].map((c) => new THREE.Color(c));
    campus.bikes.forEach(([x10, z10, deg, len], i) => {
      const a = (deg * Math.PI) / 180;
      const n = Math.min(26, Math.floor(len / 10 / 0.55));
      for (let k = 0; k < n; k++) {
        if (chance(i, k) < 0.2) continue;
        const u = (k - (n - 1) / 2) * 0.55;
        this.bikes.add('b', x10 / 10 + Math.cos(a) * u, 0, z10 / 10 + Math.sin(a) * u, 1, 1, 1, Math.PI / 2 - a + 0.16 * (chance(i, k, 1) - 0.5) + (chance(i, k, 2) < 0.5 ? Math.PI : 0), colours[Math.floor(chance(i, k, 3) * 7)]);
      }
    });
  }

  // the small map
  sketch(g, at, scale) {
    const poly = (p) => {
      g.beginPath();
      p.forEach(([x, z]) => g.lineTo(...at(x, z)));
      g.closePath();
      g.fill();
    };
    g.fillStyle = '#2f5d52';
    for (const [p] of campus.green) poly(pairs(p));
    g.fillStyle = '#3289bc';
    for (const [p] of campus.water) poly(pairs(p));
    g.lineCap = g.lineJoin = 'round';
    g.strokeStyle = '#69818a';
    for (const [kind, w, p] of campus.roads) {
      if (kind === 'walk' || kind === 'area') continue;
      g.lineWidth = (w / 10) * scale;
      g.beginPath();
      for (const q of pairs(p)) g.lineTo(...at(...q));
      g.stroke();
    }
    g.fillStyle = '#abc5ca';
    for (const b of campus.buildings) if (b[0] !== 'roof') poly(pairs(b[5]));
    g.fillStyle = '#6fae86';
    for (const [kind, x, z] of campus.trees)
      if (kind === 'palm') {
        g.beginPath();
        g.arc(...at(x / 10, z / 10), 2 * scale, 0, 7);
        g.fill();
      }
  }
}
