// North-up minimap centred on the drone, like the map corner in DJI Fly.
// The static layer (lake, road, buildings, trees...) is drawn once.

import { BOUNDS, F1, FIELD, NTU, WIDE } from './place.js';

const WORLD = WIDE ? FIELD : 420; // metres covered by the static layer
const PPM = F1 ? 1.5 : NTU ? 1.3 : 2; // pixels per metre in the static layer

export class Minimap {
  constructor(canvas, world) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d');
    this.world = world;
    this.viewMetres = F1 ? 320 : NTU ? 260 : 150; // width shown
    this.base = document.createElement('canvas');
    this.base.width = this.base.height = WORLD * PPM;
    this._drawBase();
  }

  _w2b(x, z) {
    return [(x - BOUNDS.x + WORLD / 2) * PPM, (z - BOUNDS.z + WORLD / 2) * PPM];
  }

  _drawBase() {
    const g = this.base.getContext('2d');
    const w = this.world;
    g.fillStyle = '#25434b';
    g.fillRect(0, 0, this.base.width, this.base.height);
    // water
    g.fillStyle = '#3289bc';
    for (const l of w.water) {
      const [x, y] = this._w2b(l.x, l.z);
      g.beginPath();
      g.arc(x, y, l.r * PPM, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = '#69818a';
    if (F1) {
      // the circuit
      g.strokeStyle = '#8fa7b0';
      g.lineWidth = 13 * PPM;
      g.lineJoin = 'round';
      g.beginPath();
      for (const { p } of w.race.samples) g.lineTo(...this._w2b(p.x, p.z));
      g.closePath();
      g.stroke();
    } else if (w.sketch) w.sketch(g, (x, z) => this._w2b(x, z), PPM);
    else g.fillRect(0, this._w2b(0,75)[1]-6, this.base.width, 12);
    // trees (crowns)
    g.fillStyle = '#407469';
    for (const c of w.cylinders) {
      if (c.r < 0.5) continue;
      const [x, y] = this._w2b(c.x, c.z);
      g.beginPath();
      g.arc(x, y, c.r * PPM, 0, Math.PI * 2);
      g.fill();
    }
    // buildings and other boxes
    g.fillStyle = '#abc5ca';
    for (const b of w.boxes) {
      if (b.max.y < 1.5) continue;
      const [x0, y0] = this._w2b(b.min.x, b.min.z);
      const [x1, y1] = this._w2b(b.max.x, b.max.z);
      g.fillRect(x0, y0, x1 - x0, y1 - y0);
    }
    for (const q of w.plan ?? []) {
      const [x, y] = this._w2b(q.x, q.z);
      g.save();
      g.translate(x, y);
      g.rotate(Math.atan2(-q.s, q.c));
      g.fillRect(-q.hx * PPM, -q.hz * PPM, 2 * q.hx * PPM, 2 * q.hz * PPM);
      g.restore();
    }
    // boundary
    const [cx, cy] = this._w2b(BOUNDS.x, BOUNDS.z);
    g.strokeStyle = '#e53935';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(cx, cy, BOUNDS.r * PPM, 0, Math.PI * 2);
    g.stroke();
  }

  // drone: {x, z, heading (rad, 0 = north, + = clockwise)}
  draw(drone, marks, trail) {
    const g = this.g;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const s = W / this.viewMetres; // canvas px per metre
    const toC = (x, z) => [W / 2 + (x - drone.x) * s, H / 2 + (z - drone.z) * s];
    g.save();
    g.clearRect(0, 0, W, H);
    g.beginPath();
    g.roundRect(0, 0, W, H, 12);
    g.clip();
    // static layer
    const [bx, by] = this._w2b(drone.x, drone.z);
    const half = (this.viewMetres / 2) * PPM;
    g.drawImage(this.base, bx - half, by - half, half * 2, half * 2, 0, 0, W, H);
    g.strokeStyle='#d8ffff46';
    g.lineWidth=2;
    for (const radius of WIDE ? [50, 100, 150] : [25, 50, 75]){
      g.beginPath();
      g.arc(W/2,H/2,radius*s,0,Math.PI*2);
      g.stroke();
    }
    // trail
    if (trail.length > 1) {
      g.strokeStyle = 'rgba(255,255,255,0.8)';
      g.lineWidth = 2;
      g.beginPath();
      trail.forEach((p, i) => {
        const [x, y] = toC(p.x, p.z);
        if (i) g.lineTo(x, y);
        else g.moveTo(x, y);
      });
      g.stroke();
    }
    // mission marks
    for (const m of marks) {
      const [x, y] = toC(m.x, m.z);
      g.fillStyle = m.color;
      g.beginPath();
      g.arc(x, y, m.r || 3, 0, Math.PI * 2);
      g.fill();
    }
    // home point (clamped to the edge when out of view)
    let [hx, hy] = toC(0, 0);
    const m = 19;
    const out = hx < m || hx > W - m || hy < m || hy > H - m;
    hx = Math.max(m, Math.min(W - m, hx));
    hy = Math.max(m, Math.min(H - m, hy));
    g.fillStyle = out ? 'rgba(242,201,76,0.85)' : '#f2c94c';
    g.beginPath();
    g.arc(hx, hy, 17, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#111';
    g.font = 'bold 23px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('H', hx, hy + 1);
    // drone arrow
    g.translate(W / 2, H / 2);
    g.rotate(drone.heading);
    g.beginPath();
    g.moveTo(0,0);
    g.arc(0,0,105,-2.12,-1.02);
    g.fillStyle='#65ffdc50';
    g.fill();
    g.scale(2,2);
    g.fillStyle = '#61ffdc';
    g.strokeStyle = '#000';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(0, -11);
    g.lineTo(7, 8);
    g.lineTo(0, 4);
    g.lineTo(-7, 8);
    g.closePath();
    g.fill();
    g.stroke();
    g.restore();
    // north marker
    g.fillStyle = 'rgba(255,255,255,0.85)';
    g.font = 'bold 23px sans-serif';
    g.textAlign = 'center';
    g.fillText('N', W / 2, 28);
  }
}
