// A race car driven by a person. No drawing and no page here: positions, tyres
// and walls only, so it can be tested on its own. Estimated, not a real car's data.
//   heading: yaw as in three.js, forward = (-sin yaw, -cos yaw)
//   v: speed forward, u: sideways slide (+ = to the right), r: turn rate (+ = left)
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const BASE = 2.9; // wheelbase, m
const LONG = 5.3;
const WIDE = 1.95; // size used for touching other cars

export class Driver {
  // track: a RaceTrack (samples, length, pace, cars, wall())
  constructor(track, car) {
    Object.assign(this, { track, car });
    this.ctl = { gas: 0, brake: 0, steer: 0, hand: false };
    this.laps = { count: 0, from: null, last: null, best: null, time: 0 };
    this.place(car.s, car.lane);
  }
  // stand still at distance s, facing along the road
  place(s, lane) {
    const { track, car } = this;
    const p = track.at(s, lane);
    this.i = track.index(s);
    const { t } = track.samples[this.i];
    Object.assign(this, { x: p.x, z: p.z, y: p.y, yaw: Math.atan2(-t.x, -t.z), v: 0, u: 0, r: 0, delta: 0, acc: 0, hit: 0, off: false });
    this._locate();
    car.s = this.s;
    car.lane = this.lane;
  }
  // back onto the road where the car is now
  recover() {
    this.place(this.s, this.track.line[this.i]);
  }

  // where the car is on the loop: only look near the last place, because other
  // parts of the track pass close by
  _locate() {
    const { samples, length } = this.track;
    const n = samples.length;
    let best = Infinity;
    let at = this.i;
    for (let j = -12; j <= 12; j++) {
      const i = (this.i + j + n) % n;
      const q = samples[i].p;
      const d = (q.x - this.x) ** 2 + (q.z - this.z) ** 2;
      if (d < best) {
        best = d;
        at = i;
      }
    }
    this.i = at;
    const { p, t, n: side } = samples[at];
    const dx = this.x - p.x;
    const dz = this.z - p.z;
    this.s = (at * (length / n) + dx * t.x + dz * t.z + length) % length;
    this.lane = dx * side.x + dz * side.z;
  }

  step(dt) {
    const { track, ctl } = this;
    const P = track.pace;
    const q = track.samples[this.i];
    // what is under the wheels
    const out = Math.abs(this.lane) - track.half;
    const [hold, drag] = out < 1.1 ? [1, 0] : [0.6, 2.2]; // road and kerbs, or gravel
    this.off = hold < 1;
    const speed = Math.hypot(this.v, this.u);
    const g = Math.max(9, P.grip(speed) * 1.15) * hold;

    // front wheels: never much more than the tyres can use at this speed
    const most = Math.min(0.45, Math.atan((BASE * 1.1 * g) / Math.max(9, this.v * this.v)) + 0.02);
    const turnIn = (most * 5 + 0.15) * dt;
    this.delta += clamp(ctl.steer * most - this.delta, -turnIn, turnIn);

    // pedals
    let a;
    if (this.v > -0.2 || ctl.gas > ctl.brake) {
      const coast = -(0.5 + 0.02 * this.v + 0.0012 * this.v * this.v) * Math.min(1, Math.abs(this.v));
      const pull = this.v < 0 ? 6 : this.v > P.top * 1.06 ? coast : P.pull(this.v) * 1.06;
      a = coast + (Math.min(pull, g * 0.85) - coast) * ctl.gas;
      if (this.v > 0.4) a -= Math.min(Math.max(P.brake(this.v), 9), g * 1.05) * ctl.brake;
      else if (ctl.brake > 0.1 && ctl.gas < 0.1) a = -3;
    } else a = ctl.brake > 0.1 ? (this.v > -6 ? -3 : 0) : Math.min(4, -this.v * 3);
    if (ctl.hand) a -= Math.sign(this.v) * Math.min(5, Math.abs(this.v) * 4);
    const tyres = a;
    a -= Math.sign(this.v) * Math.min(drag, Math.abs(this.v) * 2) * (1 + speed * 0.05);
    // up and down hill
    const along = -Math.sin(this.yaw) * q.t.x - Math.cos(this.yaw) * q.t.z;
    if (speed > 0.3 || ctl.gas > 0) a -= 9.81 * (q.go.y / Math.hypot(q.go.x, q.go.y, q.go.z)) * along;

    // braking and accelerating use up part of the grip for the bend
    const used = Math.min(0.95, Math.abs(tyres) / g);
    const side = g * Math.sqrt(1 - 0.75 * used * used) * (ctl.hand ? 0.45 : 1);
    const cap = ((ctl.hand ? 1.5 * g : 1.05 * side) / Math.max(Math.abs(this.v), 2));
    const want = clamp((-this.v * Math.tan(this.delta)) / BASE, -cap, cap);
    this.r += (want - this.r) * Math.min(1, dt * 10);

    this.yaw += this.r * dt;
    const v = this.v;
    this.v += (a - this.u * this.r) * dt;
    this.u += v * this.r * dt;
    this.u -= clamp(this.u * Math.min(1, 12 * dt), -side * dt, side * dt);
    if (!ctl.gas && !ctl.brake && Math.abs(this.v) < 0.05) this.v = 0;
    this.acc += (a - this.acc) * Math.min(1, dt * 12);

    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    this.x += (-sin * this.v + cos * this.u) * dt;
    this.z += (-cos * this.v - sin * this.u) * dt;
    const before = this.s;
    this._locate();
    this._walls();
    this._lap(before, dt);
    this.hit = Math.max(0, this.hit - dt * 14);
    this.y = track.at(this.s, 0).y;
  }

  // sideways push and loss of speed, given in the car's own directions
  _shove(nx, nz, depth, bounce, scrub) {
    this.x += nx * depth;
    this.z += nz * depth;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    let wx = -sin * this.v + cos * this.u;
    let wz = -cos * this.v - sin * this.u;
    const into = -(wx * nx + wz * nz);
    if (into > 0) {
      const keep = 1 - Math.min(0.5, into * scrub);
      wx = (wx + nx * into) * keep + nx * into * bounce;
      wz = (wz + nz * into) * keep + nz * into * bounce;
      this.hit = Math.max(this.hit, into);
    }
    this.v = -sin * wx - cos * wz;
    this.u = cos * wx - sin * wz;
  }
  _walls() {
    const side = Math.sign(this.lane);
    const depth = Math.abs(this.lane) - this.track.wall(this.i, side);
    if (depth <= 0) return;
    const { n, t } = this.track.samples[this.i];
    this._shove(-n.x * side, -n.z * side, depth, 0.25, 0.045);
    // the rail turns the car along itself
    const fwd = -Math.sin(this.yaw) * t.x - Math.cos(this.yaw) * t.z >= 0 ? 1 : -1;
    const along = Math.atan2(-t.x * fwd, -t.z * fwd) - this.yaw;
    const turn = Math.atan2(Math.sin(along), Math.cos(along));
    if (Math.abs(this.v) > 1) this.yaw += turn * 0.08;
    this._locate();
  }

  // touching the other cars; they give way a little as well
  touch(dt) {
    const { track, car } = this;
    for (const o of track.cars) {
      if (o === car) continue;
      const dx = o.pos.x - this.x;
      const dz = o.pos.z - this.z;
      if (dx * dx + dz * dz > 40) continue;
      const sin = Math.sin(this.yaw);
      const cos = Math.cos(this.yaw);
      const ahead = -sin * dx - cos * dz;
      const right = cos * dx - sin * dz;
      const deepL = LONG - Math.abs(ahead);
      const deepW = WIDE - Math.abs(right);
      if (deepL <= 0 || deepW <= 0) continue;
      const sideways = deepW < deepL * 0.6;
      if (sideways) {
        const s = Math.sign(right) || 1;
        this._shove(-cos * s, sin * s, deepW * 0.5, 0.15, 0.01);
        const along = -sin * track.samples[this.i].t.x - cos * track.samples[this.i].t.z;
        o.lane += Math.min(deepW * 0.5, 4 * dt) * s * Math.sign(along || 1);
      } else {
        const front = ahead > 0;
        const slam = front ? this.v - o.v : o.v - this.v;
        const s = front ? -1 : 1;
        this.x += -sin * s * deepL * 0.5;
        this.z += -cos * s * deepL * 0.5;
        if (slam > 0) {
          const mean = (this.v + o.v) / 2;
          this.v = mean + s * slam * 0.1;
          o.v = Math.max(0, mean - s * slam * 0.1);
          this.hit = Math.max(this.hit, slam);
        }
      }
      this._locate();
    }
  }

  // distance driven and lap times
  _lap(before, dt) {
    const L = this.track.length;
    let ds = this.s - before;
    if (ds > L / 2) ds -= L;
    if (ds < -L / 2) ds += L;
    const { car, laps } = this;
    car.dist += ds;
    this.back = ds < -0.5 * dt && this.v > 2; // driving the wrong way round
    if (laps.from !== null) laps.time += dt;
    const n = Math.floor((car.dist - 6) / L) + 1; // the front of the grid is 6 m before the line
    if (n > laps.count) {
      laps.count = n;
      if (laps.from !== null) {
        laps.last = laps.time;
        laps.best = Math.min(laps.best ?? Infinity, laps.time);
      }
      laps.from = n;
      laps.time = 0;
    }
  }

  // hand the result to the car that is drawn and raced against
  show() {
    const { car, track } = this;
    const { t, go } = track.samples[this.i];
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const along = fx * t.x + fz * t.z;
    car.s = this.s;
    car.lane = this.lane;
    car.v = Math.max(0, this.v * along);
    car.drift = 0;
    car.pose = {
      x: this.x, y: this.y, z: this.z, yaw: this.yaw, v: this.v, u: this.u, r: this.r,
      climb: (go.y / Math.hypot(go.x, go.y, go.z)) * along, acc: this.acc, steer: this.delta,
    };
  }
}
