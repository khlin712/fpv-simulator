// Adds what the map leaves out to assets/ntu.json: the old trees behind the
// palms, grass verges and kerbs of the Royal Palm Boulevard, lamp posts and
// parked cars. Where they stand is worked out here from the map; how dense and
// how big they are follows what one sees walking there. Run after campus.py:
//   node art/street.mjs assets/ntu.json
import { readFileSync, writeFileSync } from 'node:fs';
const file = process.argv[2];
const d = JSON.parse(readFileSync(file, 'utf8'));
const pairs = (v) => Array.from({ length: v.length / 2 }, (_, i) => [v[i * 2] / 10, v[i * 2 + 1] / 10]);
let seed = 11;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const within = (x, z, p) => {
  let odd = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [a, b] = [p[j], p[i]];
    if (a[1] > z !== b[1] > z && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) odd = !odd;
  }
  return odd;
};
const toLine = (x, z, a, b) => {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz);
};
// everything by map square
const S = 24;
const grid = new Map();
const put = (q, xs, zs, m) => {
  for (let i = Math.floor((Math.min(...xs) - m) / S); i <= Math.floor((Math.max(...xs) + m) / S); i++)
    for (let j = Math.floor((Math.min(...zs) - m) / S); j <= Math.floor((Math.max(...zs) + m) / S); j++) {
      const k = i + ',' + j;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(q);
    }
};
const line = (kind, w, p, id) => p.slice(1).forEach((b, i) => put({ kind, w, a: p[i], b, id }, [p[i][0], b[0]], [p[i][1], b[1]], w + 6));
const poly = (kind, p) => {
  put({ kind, p }, p.map((a) => a[0]), p.map((a) => a[1]), 8);
  line(kind, 0, [...p, p[0]]);
};
d.roads.forEach(([k, w, p], id) => (k === 'area' ? 0 : line(k === 'walk' ? 'walk' : 'road', w / 20, pairs(p), id)));
for (const b of d.buildings) poly('house', pairs(b[5]));
for (const [p] of d.water) poly('water', pairs(p));
for (const [, p] of d.pitch) poly('pitch', pairs(p));
for (const [p] of d.field) poly('field', pairs(p));
for (const [w, p] of d.decks) line('road', w / 20 + 4, Array.from({ length: p.length / 3 }, (_, i) => [p[i * 3] / 10, p[i * 3 + 1] / 10]), -1);
for (const [, , p] of d.walls) line('wall', 0.2, pairs(p));
const NEED = { house: 3.4, water: 2.2, pitch: 2, field: 1, road: 1.5, walk: 0.9, wall: 0.8, tree: 0, car: 1.4 };
const free = (x, z, room, need = {}, skip = -2) => {
  for (const q of grid.get(Math.floor(x / S) + ',' + Math.floor(z / S)) ?? []) {
    if (q.id === skip) continue;
    const m = need[q.kind] ?? NEED[q.kind];
    if (q.p ? within(x, z, q.p) : q.a ? toLine(x, z, q.a, q.b) < q.w + m : Math.hypot(x - q.x, z - q.z) < room + m) return false;
  }
  return true;
};
const spot = (kind, x, z) => put({ kind, x, z }, [x], [z], 12);
const campus = d.campus.map(pairs);
const on = (x, z) => campus.some((p) => within(x, z, p));
// the lawn before the library is open grass
const lawn = pairs(d.green.find(([p]) => within(50, 4, pairs(p)))[0]);
const open = (x, z) => within(x, z, lawn) || (x > 90 && x < 134 && z > -34 && z < 38) || Math.hypot(x, z) < 26 || Math.hypot(x - d.spots.bell[0], z - d.spots.bell[1]) < 12 || Math.hypot(x - d.spots.gate[0], z - d.spots.gate[1]) < 34;
d.trees = d.trees.filter(([k, x, z]) => k !== 'leaf' || !within(x / 10, z / 10, lawn));
// nothing in front of the bell; its four junipers stand clear at the sides
const [bx, bz] = d.spots.bell;
d.trees = d.trees.filter(([k, x, z]) => k !== 'leaf' || Math.hypot(x / 10 - bx, z / 10 - bz) > 9);
for (const t of d.trees) {
  const [dx, dz] = [t[1] / 10 - bx, t[2] / 10 - bz];
  if (t[0] === 'cone' && Math.hypot(dx, dz) < 8) [t[1], t[2]] = [Math.round((bx + Math.sign(dx) * 5.9) * 10), Math.round((bz + Math.sign(dz) * 2.6 + 1) * 10)];
  // conifers, not round trees, before the library
  if (t[0] === 'leaf' && t[1] > 1050 && t[1] < 1250 && t[2] > -260 && t[2] < 290) [t[0], t[3]] = ['cone', 92];
}
for (const [, x, z] of d.trees) spot('tree', x / 10, z / 10);

// ---------- the boulevard ----------
const near = (p, x, z) => p.some((a) => Math.hypot(a[0] - x, a[1] - z) < 1);
const alley = [[-19.5, 5.1], [-253.2, 8.6]].map((s) => d.roads.findIndex(([k, w, p]) => k === 'road' && w > 150 && near(pairs(p), ...s)));
const trees = [];
const kerbs = [];
const verge = [];
const lamps = [];
const plant = (x, z, h, room) => {
  if (open(x, z) || !on(x, z) || !free(x, z, room)) return;
  trees.push([Math.round(x * 10), Math.round(z * 10), Math.round(h * 10)]);
  spot('tree', x, z);
};
const walk = (p, step, f) => {
  let left = 0;
  for (let i = 1; i < p.length; i++) {
    const [a, b] = [p[i - 1], p[i]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const [dx, dz] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    for (let u = left; u < l; u += step) f(a[0] + dx * u, a[1] + dz * u, dx, dz);
    left = (((left - l) % step) + step) % step;
  }
};
for (const id of alley) {
  const p = pairs(d.roads[id][2]).filter((a) => a[0] > -492);
  const half = d.roads[id][1] / 20;
  for (const s of [-1, 1]) {
    // verge between the side roads, with a kerb
    let from = null;
    let last = null;
    const close = () => {
      if (from && Math.hypot(last[0] - from[0], last[1] - from[1]) > 3) verge.push([...from, ...last, s].map((v, i) => (i < 4 ? Math.round(v * 100) / 100 : v)));
      from = null;
    };
    walk(p, 0.5, (x, z, dx, dz) => {
      const q = [x - dz * s * (half + 0.1), z + dx * s * (half + 0.1)];
      const ok = (grid.get(Math.floor(q[0] / S) + ',' + Math.floor(q[1] / S)) ?? []).every((r) => r.kind !== 'road' || alley.includes(r.id) || toLine(...q, r.a, r.b) > r.w + 1.2);
      if (ok) {
        from ??= q;
        last = q;
      } else close();
    });
    close();
    // two rows of big old trees behind the palms
    for (const [off, step] of [[half + 7.5, 9], [half + 16, 10]])
      walk(p, step, (x, z, dx, dz) => plant(x - dz * s * (off + 2 * rnd() - 1) + 2 * rnd(), z + dx * s * (off + 2 * rnd() - 1), 11 + 4.5 * rnd(), 4.6));
    walk(p, 34, (x, z, dx, dz) => {
      const [u, v] = [x - dz * s * (half + 4.3), z + dx * s * (half + 4.3)];
      if (free(u, v, 0.8, { walk: 0.1, road: 0.6 })) lamps.push([Math.round(u * 10), Math.round(v * 10), Math.round((Math.atan2(-dx * s, dz * s) * 180) / Math.PI)]);
    });
  }
}
// ---------- the rest of the campus: shade nearly everywhere between the houses ----------
const box = campus.flat();
const [x0, x1, z0, z1] = [0, 1].flatMap((k) => [Math.min(...box.map((a) => a[k])), Math.max(...box.map((a) => a[k]))]);
const cells = [];
for (let x = Math.max(x0, -740); x < Math.min(x1, 800); x += 11) for (let z = Math.max(z0, -760); z < Math.min(z1, 790); z += 11) cells.push([x + 8 * rnd(), z + 8 * rnd()]);
// nearest to the boulevard first, thinner further away
for (const [x, z] of cells) {
  const far = Math.max(0, Math.abs(z - 8) - 60) / 420 + Math.max(0, -500 - x, x - 220) / 400;
  if (rnd() < 0.62 - 0.42 * Math.min(1, far)) plant(x, z, 8 + 5.5 * rnd(), 4.4);
}
// ---------- lamps and parked cars along the campus roads ----------
const cars = [];
d.roads.forEach(([k, w, v], id) => {
  if (k !== 'road' || alley.includes(id)) return;
  const p = pairs(v);
  const s = rnd() < 0.5 ? -1 : 1;
  walk(p, 42, (x, z, dx, dz) => {
    const o = w / 20 + 0.7;
    const [a, b] = [x + dz * s * o, z - dx * s * o];
    if (on(a, b) && Math.hypot(a, b) > 14 && free(a, b, 0.8, { road: 0.3, walk: 0.1, house: 0.8 })) lamps.push([Math.round(a * 10), Math.round(b * 10), Math.round((Math.atan2(dx * s, -dz * s) * 180) / Math.PI)]);
  });
  let run = 0;
  walk(p, 5.7, (x, z, dx, dz) => {
    if (run === 0) run = rnd() < 0.24 ? 2 + Math.floor(5 * rnd()) : -2;
    run += run > 0 ? -1 : 1;
    if (run < 0) return;
    const o = w / 20 + 1.05;
    const [a, b] = [x - dz * s * o, z + dx * s * o];
    const far = Math.hypot(a + 180, b);
    if (cars.length > 330 || far > 620 || Math.hypot(a, b) < 26 || Math.hypot(a + 566.5, b - 65.5) < 11 || rnd() < 0.15) return;
    if (![-2, 0, 2].every((u) => free(a + dx * u, b + dz * u, 0.4, { road: -0.35, walk: 0.7, house: 1.3, car: 1, tree: 1 }))) return;
    cars.push([Math.round(a * 10), Math.round(b * 10), Math.round((Math.atan2(-dz, dx) * 180) / Math.PI), Math.floor(rnd() * 100)]);
    spot('car', a, b);
  });
});
d.street = { trees, verge, lamps, cars, alley };
writeFileSync(file, JSON.stringify(d));
console.log('trees', trees.length, 'verge', verge.length, 'lamps', lamps.length, 'cars', cars.length, 'alley', alley, 'mapped trees', d.trees.length);
