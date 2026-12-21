import * as T from '../vendor/three.module.js';

// Pilot's axes in millimetres: nose -Z, starboard +X, dorsal +Y.
// Batch fixed parts by material so the visual detail costs only two draws.
export function buildDroneMesh() {
  const body = new T.Group(),
    batches = [[], []],
    rotors = [],
    discs = [];
  const shell = 0xf6fafc,
    coal = 0x132031,
    rubber = 0x080f1d,
    steel = 0x566c85;
  const amber = 0xff7109,
    port = 0xff153c,
    starboard = 0x00ef85;
  function part(geo, color, x, y, z, rx = 0, ry = 0, rz = 0, lit = true) {
    geo.rotateX(rx).rotateY(ry).rotateZ(rz).translate(x, y, z);
    batches[lit ? 0 : 1].push([geo, new T.Color(color)]);
  }
  const box = (w, h, d, ...args) => part(new T.BoxGeometry(w, h, d), ...args);
  const cyl = (r, h, ...args) => part(new T.CylinderGeometry(r, r, h, 24), ...args);
  // Longitudinal sections [z, half-width, bottom, top]. Superelliptic
  // shoulders join the wide front shell to the narrower battery spine.
  function fairing(sections, paint, offset = 0) {
    const pos = [],
      idx = [],
      n = 32;
    const round = (v) => Math.sign(v) * Math.abs(v) ** 0.64;
    sections.forEach(([z, w, lo, hi], k) => {
      for (let i = 0; i < n; i++) {
        const a = (i * 2 * Math.PI) / n;
        pos.push(offset + w * round(Math.sin(a)), (hi + lo + (hi - lo) * round(Math.cos(a))) / 2, z);
        const a0 = k * n + i,
          a1 = k * n + ((i + 1) % n);
        if (k) idx.push(a0 - n, a0, a1 - n, a1 - n, a0, a1);
        if (i > 0 && i < n - 1) {
          if (!k) idx.push(0, i, i + 1);
          if (k === sections.length - 1) idx.push(k * n, a0 + 1, a0);
        }
      }
    });
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    part(g, paint, 0, 0, 0);
  }
  function panel(points, depth, color, x, y, z, rx = 0, ry = 0, rz = 0, lit = true) {
    const path = new T.Shape(points.map(([a, b]) => new T.Vector2(a, b)));
    part(new T.ExtrudeGeometry(path, { depth, bevelEnabled: false }), color, x, y, z, rx, ry, rz, lit);
  }
  fairing(
    [
      [-142, 18, -15, 9],
      [-121, 39, -23, 18],
      [-76, 53, -29, 23],
      [-24, 46, -35, 20],
      [34, 34, -35, 16],
      [107, 28, -22, 13],
      [142, 21, -10, 9],
    ],
    coal,
  );
  fairing(
    [
      [-144, 19, 6, 14],
      [-124, 40, 6, 24],
      [-85, 56, 7, 32],
      [-58, 55, 10, 40],
      [-26, 49, 11, 43],
      [14, 41, 11, 43],
      [59, 33, 8, 34],
      [110, 26, 6, 22],
      [138, 19, 4, 13],
    ],
    shell,
  );
  // Recessed black canopy and a raised white directional mark.
  fairing(
    [
      [-96, 4, 27, 33],
      [-64, 30, 28, 43],
      [-28, 35, 27, 49],
      [19, 29, 25, 49],
      [63, 20, 20, 40],
      [82, 9, 21, 32],
    ],
    rubber,
  );
  panel(
    [
      [0, -55],
      [26, -10],
      [9, -19],
      [9, 26],
      [-9, 26],
      [-9, -19],
      [-26, -10],
    ],
    2,
    0xffffff,
    0,
    51,
    -4,
    Math.PI / 2,
    0,
    0,
    false,
  );
  for (const side of [-1, 1]) {
    const nav = side < 0 ? port : starboard;
    box(13, 3, 86, 0xffda22, 0, -35, 0, 0, side * 0.66, 0, false);
    // Low skids and swept shoulder spars.
    fairing(
      [
        [-89, 3, -37, -24],
        [-63, 6, -43, -21],
        [55, 6, -43, -19],
        [85, 3, -35, -13],
      ],
      rubber,
      side * 26,
    );
    box(10, 4, 65, steel, side * 26, -44, -7);
    box(93, 13, 24, coal, side * 77, -6, -54, 0, side * 0.56);
    box(80, 12, 20, coal, side * 57, -6, 59, 0, -side * 0.54);
    box(82, 4, 12, nav, side * 72, 1, -51, 0, side * 0.56, 0, false);
    // Tall raked twin stabilizers. Their trailing edges flare outward.
    const fin = [
      [0, 0],
      [43, 57],
      [66, 61],
      [58, 11],
      [45, 0],
    ];
    panel(fin, 8, amber, side * 22 + 4, 9, 72, 0, -Math.PI / 2, -side * 0.34, false);
    panel(
      [
        [37, 49],
        [43, 57],
        [66, 61],
        [65, 54],
      ],
      10,
      rubber,
      side * 22 + 5,
      9,
      72,
      0,
      -Math.PI / 2,
      -side * 0.34,
    );
    panel(
      [
        [24, 16],
        [45, 43],
        [54, 44],
        [48, 16],
      ],
      10,
      0xab320b,
      side * 22 + 5,
      9,
      72,
      0,
      -Math.PI / 2,
      -side * 0.34,
    );
    for (let i = 0; i < 3; i++)
      box(5, 4, 25, steel, side * (14 + i * 7), 30 - i * 1.3, -96, -0.22, 0, -side * 0.05);
    box(24, 6, 6, 0xdbffff, side * 29, 10, -131, 0, -side * 0.52, 0, false);
    cyl(9, 9, steel, side * 26, -6, -133, 0, 0, Math.PI / 2);
  }
  // Continuous amber tail bar and vented battery cap.
  box(49, 23, 12, rubber, 0, 0, 140);
  box(46, 8, 8, amber, 0, 3, 146, 0, 0, 0, false);
  for (let i = 0; i < 5; i++) box(27, 3, 4, coal, 0, 31 - i * 1.8, 77 + i * 8, 0.23);
  // Gimbal dome, concentric lens bezel, anti-reflection coating.
  part(new T.SphereGeometry(25, 32, 18), rubber, 0, -7, -135);
  for (const [r, z, paint] of [
    [22, -151, steel],
    [19, -154, coal],
    [16, -156, 0x2975a2],
    [13, -158, 0x061e48],
  ])
    cyl(r, 4, paint, 0, -7, z, Math.PI / 2, 0, 0, false);
  cyl(6, 2, 0x55cfff, -4, -3, -161, Math.PI / 2, 0, 0, false);
  cyl(2, 2, 0xffffff, -7, 0, -162, Math.PI / 2, 0, 0, false);
  const blades = new T.MeshStandardMaterial({ color: 0x415471, roughness: 0.55, transparent: true });
  const blur = new T.MeshBasicMaterial({
    color: 0xb9d6ec,
    transparent: true,
    opacity: 0.28,
    side: T.DoubleSide,
    depthWrite: false,
  });
  for (const side of [-1, 1])
    for (const end of [-1, 1]) {
      const x = side * (end < 0 ? 121 : 96),
        z = end * 76,
        nav = side < 0 ? port : starboard;

      for (let i = 0; i < 3; i++) {
        const ang = (i * Math.PI) / 3;
        box(116, 4, 4, steel, x, -9, z, 0, ang);
      }
      const ring = (radius, tube, color, y, start = 0, len = Math.PI * 2, lit = true) =>
        part(new T.TorusGeometry(radius, tube, 12, 48, len), color, x, y, z, Math.PI / 2, -start, 0, lit);
      part(new T.CylinderGeometry(62, 63, 17, 64, 1, true), coal, x, -2, z);
      part(new T.CylinderGeometry(56, 57, 17, 64, 1, true).scale(-1, 1, 1), steel, x, -2, z);
      ring(60, 4, coal, -8);
      ring(60, 5, end < 0 ? shell : steel, 5);
      const center = side === 1 ? 0 : Math.PI;
      ring(60, 13, nav, -1, center - 1.13, 2.26, false);
      ring(60, 13, end === 1 ? amber : 0xffffff, -1, (end * Math.PI) / 2 - 0.32, 0.64, false);
      // One raised stripe on port, two on starboard. No reliance on hue alone.
      for (const da of side < 0 ? [0] : [-0.22, 0.22])
        ring(60, 14.5, coal, -1, center + da - 0.092, 0.184, false);
      cyl(14, 24, coal, x, 0, z);
      cyl(12, 5, steel, x, 13, z);
      cyl(10, 3, nav, x, 16, z, 0, 0, 0, false);
      cyl(4, 3, rubber, x, 18, z);
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        cyl(1.6, 2, coal, x + 7 * Math.cos(a), 17, z + 7 * Math.sin(a));
      }
      const rotor = new T.Group();
      rotor.position.set(x, 7, z);
      rotor.userData.sign = side * end;
      for (let i = 0; i < 3; i++) {
        const leaf = new T.Mesh(new T.SphereGeometry(1, 10, 6), blades);
        leaf.scale.set(8, 1.8, 24);
        const a = (2 * Math.PI * i) / 3;
        leaf.position.set(Math.sin(a) * 30, 0, Math.cos(a) * 30);
        leaf.rotation.set(0, a, 0.22 * side * end, 'YXZ');
        rotor.add(leaf);
      }
      body.add(rotor);
      rotors.push(rotor);
      const disc = new T.Mesh(new T.CircleGeometry(54, 32), blur);
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(x, 7, z);
      body.add(disc);
      discs.push(disc);
    }
  batches.forEach((batch, i) => {
    const positions = [],
      normals = [],
      colors = [];
    for (const [geo, c] of batch) {
      const { position, normal } = geo.attributes;
      for (let j = 0; j < (geo.index?.count ?? position.count); j++) {
        const n = geo.index ? geo.index.getX(j) : j;
        positions.push(position.getX(n), position.getY(n), position.getZ(n));
        normals.push(normal.getX(n), normal.getY(n), normal.getZ(n));
        colors.push(c.r, c.g, c.b);
      }
      geo.dispose();
    }
    const geo = new T.BufferGeometry();
    for (const [k, data] of Object.entries({ position: positions, normal: normals, color: colors }))
      geo.setAttribute(k, new T.Float32BufferAttribute(data, 3));
    const mesh = new T.Mesh(
      geo,
      i
        ? new T.MeshBasicMaterial({ vertexColors: true })
        : new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.65 }),
    );
    mesh.castShadow = true;
    body.add(mesh);
  });
  const led = new T.Mesh(new T.BoxGeometry(16, 6, 5), new T.MeshBasicMaterial({ color: 0xefffff }));
  led.position.set(0, 3, 150);
  body.add(led);
  body.userData.update = (armed, power, time) => {
    led.visible = armed;
    rotors.forEach((r, i) => {
      r.visible = true;
      r.rotation.y = armed ? time * 24 * r.userData.sign : i * 0.75;
      discs[i].visible = armed;
    });

    blades.opacity = armed ? 0.28 - 0.12 * power : 1;
    blades.depthWrite = !armed;
    blur.opacity = 0.16 + 0.16 * power;
  };
  body.userData.update(false, 0, 0);
  body.scale.setScalar(0.0022);
  return body;
}
