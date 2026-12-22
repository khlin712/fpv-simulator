import * as THREE from '../vendor/three.module.js';

// The path the drone has flown, drawn in the world and coloured by speed:
// green = slow, yellow = medium, red = near the mode's top speed.
const MAX = 6000;

export class Trail {
  constructor(scene) {
    this.pos = new Float32Array(MAX * 3);
    this.col = new Float32Array(MAX * 3);
    this.times = new Float64Array(MAX);
    this.n = 0;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    g.setDrawRange(0, 0);
    this.line = new THREE.Line(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9 }));
    this.line.frustumCulled = false;
    scene.add(this.line);
    this.c = new THREE.Color();
    // crash markers
    this.markers = new THREE.Group();
    scene.add(this.markers);
  }

  set visible(v) {
    this.line.visible = v;
    this.markers.visible = v;
  }

  // frac = speed / mode top speed
  push(p, frac, t) {
    if (this.n > 0) {
      const i = (this.n - 1) * 3;
      const dx = p.x - this.pos[i], dy = p.y - this.pos[i + 1], dz = p.z - this.pos[i + 2];
      if (dx * dx + dy * dy + dz * dz < 0.09) return; // under 30 cm: skip
    }
    const whole = this.n >= MAX;
    if (whole) {
      // drop the oldest half
      const keep = MAX / 2;
      this.pos.copyWithin(0, (MAX - keep) * 3);
      this.col.copyWithin(0, (MAX - keep) * 3);
      this.times.copyWithin(0, MAX - keep);
      this.n = keep;
    }
    const i = this.n * 3;
    this.pos[i] = p.x;
    this.pos[i + 1] = p.y;
    this.pos[i + 2] = p.z;
    if (frac < 0.4) this.c.set('#2ee66b');
    else if (frac < 0.75) this.c.set('#ffd23f');
    else this.c.set('#ff4d4d');
    this.col[i] = this.c.r;
    this.col[i + 1] = this.c.g;
    this.col[i + 2] = this.c.b;
    this.times[this.n] = t;
    this.n++;
    const g = this.line.geometry;
    g.setDrawRange(0, this.n);
    for (const a of [g.attributes.position, g.attributes.color]) {
      if (!whole) a.addUpdateRange(i, 3); // send only the new point
      a.needsUpdate = true;
    }
  }

  markCrash(p) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.35, 12, 8), new THREE.MeshBasicMaterial({ color: '#b14cff' }));
    m.position.copy(p);
    this.markers.add(m);
  }

  // forget everything after time t (used when rewinding)
  truncate(t) {
    while (this.n > 0 && this.times[this.n - 1] > t) this.n--;
    this._dirty();
  }

  clear() {
    this.n = 0;
    this.markers.clear();
    this._dirty();
  }

  // recent points for the minimap: [{x, z}]
  recent(sinceT) {
    const out = [];
    for (let k = this.n - 1; k >= 0 && this.times[k] >= sinceT; k--) out.push({ x: this.pos[k * 3], z: this.pos[k * 3 + 2] });
    return out.reverse();
  }

  _dirty() {
    const g = this.line.geometry;
    g.setDrawRange(0, this.n);
    for (const a of [g.attributes.position, g.attributes.color]) {
      a.clearUpdateRanges();
      a.needsUpdate = true;
    }
  }
}
