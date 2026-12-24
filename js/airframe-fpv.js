import * as T from '../vendor/three.module.js';

// DJI FPV: open five-inch props on an X frame, camera in the nose, long
// battery behind. Millimetres of the real aircraft (245 mm between motors),
// drawn enlarged like the Neo 2 so it can be read from a distance.
export function buildFpvMesh() {
  const body = new T.Group();
  const batches = [[], []];
  const part = (geo, color, x, y, z, rx = 0, ry = 0, rz = 0, lit = true) => {
    geo.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z);
    batches[lit ? 0 : 1].push([geo, new T.Color(color)]);
  };
  const box = (w, h, d, ...a) => part(new T.BoxGeometry(w, h, d), ...a);
  const cyl = (r, R, h, ...a) => part(new T.CylinderGeometry(r, R, h, 20), ...a);
  const ball = (x, y, z, color, px, py, pz, rx = 0) => part(new T.SphereGeometry(1, 24, 14).scale(x, y, z), color, px, py, pz, rx);
  // sections [z, half width, bottom, top] with rounded shoulders
  const hull = (sections, color) => {
    const n = 24;
    const pos = [];
    const idx = [];
    const soft = (v) => Math.sign(v) * Math.abs(v) ** 0.7;
    sections.forEach(([z, w, lo, hi], k) => {
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        pos.push(w * soft(Math.sin(a)), (hi + lo + (hi - lo) * soft(Math.cos(a))) / 2, z);
        const p = k * n + i;
        const q = k * n + ((i + 1) % n);
        if (k) idx.push(p - n, p, q - n, q - n, p, q);
        if (i > 0 && i < n - 1) {
          if (!k) idx.push(0, i, i + 1);
          if (k === sections.length - 1) idx.push(k * n, q, p);
        }
      }
    });
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    part(g, color, 0, 0, 0);
  };
  const grey = '#3a3e43';
  const coal = '#16181b';
  const steel = '#7d858d';
  const green = '#6fae3c';
  hull([[-92, 15, -12, 12], [-78, 27, -20, 24], [-40, 31, -26, 33], [10, 29, -26, 34], [60, 25, -22, 30], [86, 19, -15, 22]], grey);
  // coloured top cover, with the antenna hump and vents
  hull([[-80, 14, 20, 28], [-62, 24, 20, 37], [-25, 26, 22, 43], [15, 20, 24, 42], [34, 10, 26, 37]], green);
  for (const s of [-1, 1]) for (let i = 0; i < 3; i++) box(3, 3, 17, coal, s * (19 + i * 3.4), 33 - i * 4, -44 + i * 5, 0.05, 0, -s * 0.7);
  // battery with its rounded end and four charge lights
  hull([[26, 20, 4, 44], [70, 21, 2, 45], [108, 20, 0, 42], [116, 14, 5, 36]], coal);
  for (let i = 0; i < 4; i++) box(3, 2, 2, '#bfffd0', -7.5 + i * 5, 38, 113, 0, 0, 0, false);
  // camera on its one-axis gimbal, between two cheeks
  for (const s of [-1, 1]) ball(7, 15, 17, coal, s * 20, 2, -88);
  ball(14, 14, 14, '#202327', 0, 3, -94);
  cyl(10, 11, 8, coal, 0, 4, -106, Math.PI / 2);
  cyl(7.5, 7.5, 2, '#24506e', 0, 4, -111, Math.PI / 2, 0, 0, false);
  cyl(3, 3, 2, '#070b10', 0, 4, -112, Math.PI / 2, 0, 0, false);
  // forward vision sensors
  for (const s of [-1, 1]) cyl(4, 4, 3, '#0a0d11', s * 13, 19, -84, Math.PI / 2 - 0.5);
  const blades = new T.MeshStandardMaterial({ color: '#2a2e33', roughness: 0.5, transparent: true });
  const blur = new T.MeshBasicMaterial({ color: '#aeb9c2', transparent: true, opacity: 0.2, side: T.DoubleSide, depthWrite: false });
  const rotors = [];
  const discs = [];
  for (const s of [-1, 1])
    for (const e of [-1, 1]) {
      const x = s * 90;
      const z = e * 83;
      const nav = e < 0 ? '#ffffff' : s < 0 ? '#ff2a35' : '#22e07a';
      // arm: from the shoulder to the motor, raked
      const dx = x - s * 22;
      const dz = z - e * 34;
      box(Math.hypot(dx, dz), 11, 17, coal, (x + s * 22) / 2, 2, (z + e * 34) / 2, 0, Math.atan2(-dz, dx));
      box(26, 2, 5, nav, (x * 2 + s * 22) / 3, 8.5, (z * 2 + e * 34) / 3, 0, Math.atan2(-dz, dx), 0, false);
      cyl(13, 14, 17, coal, x, 6, z);
      cyl(13.5, 13.5, 6, steel, x, 18, z);
      cyl(5, 6, 7, coal, x, 25, z);
      // legs under the motors: long in front, short behind
      box(5, e < 0 ? 58 : 34, 12, coal, x, e < 0 ? -29 : -17, z, 0.12 * e, 0, s * 0.1);
      box(4, 14, 4, nav, x, -14, z + e * 7, 0, 0, 0, false);
      const rotor = new T.Group();
      rotor.position.set(x, 25, z);
      rotor.userData.sign = s * e;
      for (let i = 0; i < 3; i++) {
        const leaf = new T.Mesh(new T.SphereGeometry(1, 10, 6), blades);
        leaf.scale.set(7, 1.2, 32);
        const a = (Math.PI * 2 * i) / 3;
        leaf.position.set(Math.sin(a) * 35, 0, Math.cos(a) * 35);
        leaf.rotation.set(0, a, 0.24 * s * e, 'YXZ');
        rotor.add(leaf);
      }
      const disc = new T.Mesh(new T.CircleGeometry(67, 40), blur);
      disc.rotation.x = -Math.PI / 2;
      disc.position.copy(rotor.position);
      body.add(rotor, disc);
      rotors.push(rotor);
      discs.push(disc);
    }
  batches.forEach((batch, lit) => {
    const out = { position: [], normal: [], color: [] };
    for (const [g, c] of batch) {
      const flat = g.index ? g.toNonIndexed() : g;
      out.position.push(...flat.attributes.position.array);
      out.normal.push(...flat.attributes.normal.array);
      for (let i = 0; i < flat.attributes.position.count; i++) out.color.push(c.r, c.g, c.b);
    }
    const g = new T.BufferGeometry();
    for (const k in out) g.setAttribute(k, new T.Float32BufferAttribute(out[k], 3));
    const m = new T.Mesh(g, lit ? new T.MeshBasicMaterial({ vertexColors: true }) : new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }));
    m.castShadow = true;
    body.add(m);
  });
  body.userData.update = (armed, power, time) => {
    rotors.forEach((r, i) => {
      r.rotation.y = armed ? time * 27 * r.userData.sign : i * 0.75;
      discs[i].visible = armed;
    });
    blades.opacity = armed ? 0.28 - 0.12 * power : 1;
    blades.depthWrite = !armed;
    blur.opacity = 0.12 + 0.12 * power;
  };
  body.userData.update(false, 0, 0);
  body.scale.setScalar(0.0034);
  return body;
}
