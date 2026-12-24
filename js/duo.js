// Two people in one place: one drives a race car, the other flies and films it.
// Each computer runs its own whole simulation. The driver's one decides about
// all cars, the pilot's one about the drone; both keep correcting the other's
// copy, so nobody feels the connection in their own controls.
import * as THREE from '../vendor/three.module.js';
import { Driver } from './driver.js';
import { Link, cleanCode } from './link.js';

const PROTO = 1; // raise when the messages change
const RATE = 1000 / 40; // state messages, ms
const STEP = 1 / 240;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const angle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const nums = (list, n) => Array.isArray(list) && list.length === n && list.every(Number.isFinite);
const clock = (t) => (t == null ? '--:--.--' : `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`);
const MSG = {
  waiting: ['房間已開，把代碼給對方。', ''],
  calling: ['連線中…', ''],
  'meet-lost': ['連不上配對服務，重試中… 請確認網路。', 'bad'],
  nobody: ['找不到這個房間。請確認代碼，並請對方不要關掉畫面。', 'bad'],
  full: ['這個房間已經有人了。', 'bad'],
  blocked: ['找到對方了，但網路擋住直接連線。兩台接同一個 Wi-Fi，或改用手機熱點再試。', 'bad'],
};

// What is shown = where the other side should be by now + a rest that dies away.
// At every new message the rest takes up the difference in place and in speed,
// so the picture neither jumps nor jerks.
class Rest {
  constructor(n) {
    this.x = Array(n).fill(0);
    this.v = Array(n).fill(0);
  }
  take(dx, dv) {
    dx.forEach((d, i) => {
      this.x[i] += d;
      this.v[i] += dv[i];
    });
  }
  step(dt, w) {
    for (let i = 0; i < this.x.length; i++) {
      this.v[i] -= (w * w * this.x[i] + 2 * w * this.v[i]) * dt;
      this.x[i] += this.v[i] * dt;
    }
  }
  get far() {
    return Math.hypot(...this.x);
  }
  clear() {
    this.x.fill(0);
    this.v.fill(0);
  }
}
// time to look ahead from a message of that age; when nothing more comes, it
// slows down to a stop. Returns [seconds, rate].
const HOLD = 0.3;
const ahead = (age) => (age < HOLD ? [age, 1] : [HOLD + 0.4 * (1 - Math.exp((HOLD - age) / 0.4)), Math.exp((HOLD - age) / 0.4)]);
// a car's place, heading and speeds t seconds after a message
function carAt([x, , z, yaw, v, u, r, , acc], t, rate) {
  const a = clamp(acc, -50, 20);
  const mid = yaw + (r * t) / 2;
  const go = v * t + (a * t * t) / 2;
  const w = yaw + r * t;
  const now = v + a * t;
  return {
    at: [x - Math.sin(mid) * go + Math.cos(mid) * u * t, z - Math.cos(mid) * go - Math.sin(mid) * u * t, w],
    vel: [(-Math.sin(w) * now + Math.cos(w) * u) * rate, (-Math.cos(w) * now - Math.sin(w) * u) * rate, r * rate],
  };
}

export class Duo {
  // everything it needs from the simulator (main.js)
  constructor(sim) {
    Object.assign(this, sim);
    this.role = null; // 'drive', 'fly' or null
    this.link = null;
    this.keys = new Set();
    this.view = 'chase';
    this.acc = 0;
    this.hud = document.getElementById('driveHud');
    this.tag = document.getElementById('duoTag');
    this.note = document.getElementById('duoNote');
    this.$ = (id) => document.getElementById(id);
    this._panel();
    this._keys();
  }
  get driving() {
    return this.role === 'drive';
  }
  get on() {
    return this.role !== null;
  }
  get race() {
    return this.world.race;
  }
  get car() {
    return this.race.cars[0];
  }

  // ---------- panel ----------
  _panel() {
    const { $ } = this;
    const can = !!this.race.cars?.length;
    $('duoOff').hidden = can;
    $('duoOn').hidden = !can;
    let role = this.settings.duoRole === 'drive' ? 'drive' : 'fly';
    const mark = () => {
      for (const b of $('duoRole').children) b.classList.toggle('on', b.dataset.v === role);
    };
    $('duoRole').onclick = (e) => {
      const v = e.target.closest('button')?.dataset.v;
      if (!v) return;
      role = this.settings.duoRole = v;
      this.save();
      mark();
    };
    mark();
    $('duoHost').onclick = () => this.host(role);
    $('duoJoin').onclick = () => this.join($('duoCode').value);
    $('duoCode').oninput = (e) => (e.target.value = cleanCode(e.target.value));
    $('duoCode').onkeydown = (e) => e.key === 'Enter' && this.join(e.target.value);
    $('duoSolo').onclick = () => {
      this.leave();
      this.begin('drive');
      this.closePanel();
    };
    $('duoLeave').onclick = () => this.leave('已離開雙人模式。');
    $('duoSwap').onclick = () => {
      this.link?.tell({ k: 'swap' });
      this.begin(this.driving ? 'fly' : 'drive');
      this.closePanel();
    };
    $('duoCopy').onclick = async () => {
      try {
        await navigator.clipboard.writeText(this.link.code);
        this.say('代碼已複製。');
      } catch {
        this.say('無法複製，請直接唸給對方。');
      }
    };
    this._show();
    // sent here by a room in another place, or by a link with a code
    const url = new URL(location.href);
    const code = sessionStorage.getItem('duoCode') || url.searchParams.get('join');
    sessionStorage.removeItem('duoCode');
    if (url.searchParams.has('join')) {
      url.searchParams.delete('join');
      window.history.replaceState(null, '', url);
    }
    if (code) this.join(code);
  }
  say(text, cls = '') {
    this.$('duoMsg').textContent = text;
    this.$('duoMsg').className = 'note ' + cls;
  }
  _show() {
    const { $, link } = this;
    $('duoStart').hidden = !!link || this.on;
    $('duoRoom').hidden = !link && !this.on;
    $('duoCodeRow').hidden = !link?.hosting;
    $('duoBig').textContent = link?.hosting ? link.code : '';
    $('duoSwap').hidden = !link?.open;
    $('duoNow').textContent = this.role ? (this.driving ? '你在開車' : '你在飛飛機') : '';
  }

  // ---------- room ----------
  host(role) {
    this.leave();
    this.want = role;
    this._connect();
    this.link.host();
    this._show();
  }
  join(code) {
    code = cleanCode(code);
    if (code.length !== 6) return this.say('代碼是 6 個英文字母或數字。', 'bad');
    this.leave();
    this._connect();
    this.link.join(code);
    this._show();
  }
  _connect() {
    const link = (this.link = new Link());
    link.onStatus = (s) => {
      if (link !== this.link) return;
      this.say(...(MSG[s] ?? [s]));
      if (['nobody', 'full', 'blocked'].includes(s) && !this.on) {
        link.close();
        this.link = null;
      }
      this._show(); // the code may have changed
    };
    link.onOpen = () => {
      if (link !== this.link) return;
      link.tell({
        k: 'hello',
        v: PROTO,
        cars: this.race.cars.length,
        ...(link.hosting ? { place: this.place, role: (this.role ?? this.want) === 'drive' ? 'fly' : 'drive', speed: this.settings.raceSpeed } : {}),
      });
    };
    link.onClose = () => {
      if (link !== this.link) return;
      this.live = false;
      this.say(link.hosting ? '對方斷線了，等對方回來…' : '斷線了，重新連線中…', 'bad');
      this._show();
    };
    link.onMessage = (m) => link === this.link && this._message(m);
  }
  leave(text = '') {
    const { link } = this;
    this.link = null;
    if (link) {
      link.tell({ k: 'bye' });
      link.close();
    }
    if (this.on) this.end();
    this.live = false;
    this.say(text);
    this._show();
  }

  _message(m) {
    if (m.k === 'cars') return this._cars(m);
    if (m.k === 'drone') return this._drone(m);
    if (m.k === 'hello') {
      if (m.v !== PROTO) {
        this.leave();
        return this.say('兩台電腦的版本不同，請都更新到最新版。', 'bad');
      }
      if (!this.link.hosting) {
        if (['field', 'f1'].includes(m.place) && m.place !== this.place) {
          sessionStorage.setItem('duoCode', this.link.code);
          this.say('換到對方的場地…');
          this.link.close();
          this.link = null;
          return this.goTo(m.place);
        }
        const speed = this._speed(m.speed);
        if (speed) this.setSpeed(speed);
        this.link.tell({ k: 'ready' });
        this._joined(m.role === 'drive' ? 'drive' : 'fly');
      }
    } else if (m.k === 'ready' && this.link.hosting) this._joined(this.role ?? this.want);
    else if (m.k === 'swap' && this.on) {
      this.begin(this.driving ? 'fly' : 'drive');
      this.flash(this.driving ? '交換了：換你開車' : '交換了：換你飛飛機', 2500);
    } else if (m.k === 'speed' && this._speed(m.v)) this.setSpeed(m.v);
    else if (m.k === 'bye') this.leave('對方離開了。');
  }
  _speed(v) {
    return ['match', '30', '50', '75', '100'].includes(v) ? v : null;
  }
  // the race speed was changed here
  tellSpeed(v) {
    this.link?.tell({ k: 'speed', v });
  }
  _joined(role) {
    this.live = true;
    this.say('✓ 已連線', 'good');
    if (this.role !== role) {
      this.begin(role);
      this.closePanel();
    }
    this._show();
  }

  // ---------- start and stop ----------
  begin(role) {
    if (this.on) this.end();
    this.role = role;
    const { race, car } = this;
    race.keep = false;
    race.start();
    race.keep = true;
    car.human = true;
    car.pose = null;
    this.acc = 0;
    this.ghost = null;
    this.got = this.rest = null;
    this.reach = null;
    this.sent = 0;
    this.keys.clear();
    if (this.driving) {
      this.driver = new Driver(race, car);
      this.driver.show();
      this.camYaw = this.driver.yaw;
      this.shake = 0;
      document.activeElement?.blur?.();
    } else {
      this.toFree();
    }
    document.body.classList.toggle('driving', this.driving);
    this.hud.hidden = !this.driving;
    this.resetVideo();
    this.pace();
    this._show();
  }
  end() {
    const { race, car } = this;
    const drove = this.driving;
    this.role = null;
    this.driver = null;
    car.human = false;
    car.pose = null;
    car.lane = clamp(car.lane, -3, 3);
    car.passing = null;
    race.keep = false;
    race.stop();
    document.body.classList.remove('driving');
    this.hud.hidden = true;
    this.tag.hidden = true;
    this.note.hidden = true;
    this.sound?.out.gain.setTargetAtTime(0, this.sound.ctx.currentTime, 0.05);
    this.resetVideo();
    this.pace();
    if (drove) this.toPad();
    this._show();
  }

  // ---------- controls of the car ----------
  _keys() {
    const typing = (e) => e.target instanceof HTMLInputElement || e.target.closest?.('#panel');
    addEventListener(
      'keydown',
      (e) => {
        if (!this.driving || typing(e) || ['Tab', 'KeyF', 'KeyH'].includes(e.code) || e.metaKey || e.ctrlKey) return;
        e.stopImmediatePropagation();
        e.preventDefault();
        if (e.repeat) return;
        this.keys.add(e.code);
        if (e.code === 'KeyR') this.driver.recover();
        if (e.code === 'KeyV') this.view = this.view === 'chase' ? 'onboard' : 'chase';
      },
      true,
    );
    addEventListener('keyup', (e) => this.keys.delete(e.code), true);
    addEventListener('blur', () => this.keys.clear());
  }
  _controls() {
    const k = (...codes) => (codes.some((c) => this.keys.has(c)) ? 1 : 0);
    const c = {
      gas: k('KeyW', 'ArrowUp'),
      brake: k('KeyS', 'ArrowDown'),
      steer: k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft'),
      hand: !!k('Space'),
      back: !!k('KeyC'),
    };
    const free = (v) => (Math.abs(v) < 0.06 ? 0 : (v - Math.sign(v) * 0.06) / 0.94);
    for (const p of navigator.getGamepads?.() ?? []) {
      if (!p || p.mapping !== 'standard') continue;
      const x = free(p.axes[0]);
      const press = (i) => p.buttons[i]?.value ?? 0;
      c.gas = Math.max(c.gas, press(7));
      c.brake = Math.max(c.brake, press(6));
      if (x) c.steer = Math.sign(x) * Math.abs(x) ** 1.5;
      c.hand ||= press(0) > 0.5;
      c.back ||= press(3) > 0.5;
      const edge = (i, f) => {
        const down = press(i) > 0.5;
        if (down && !this['was' + i]) f();
        this['was' + i] = down;
      };
      edge(1, () => this.driver.recover());
      edge(2, () => (this.view = this.view === 'chase' ? 'onboard' : 'chase'));
      break;
    }
    // a DJI remote can drive as well: left stick pedals, right stick steering
    if (this.rc.live) {
      const s = this.input.read();
      if (s.throttle > 0) c.gas = Math.max(c.gas, s.throttle);
      if (s.throttle < 0) c.brake = Math.max(c.brake, -s.throttle);
      if (s.roll) c.steer = s.roll;
    }
    return c;
  }

  // ---------- every picture ----------
  // moves the cars on; both sides call this, paused or not
  step(dt) {
    const { race, driver } = this;
    if (driver) driver.ctl = this._controls();
    this.acc += dt;
    for (let n = Math.round(this.acc / STEP); n > 0; n--) {
      if (driver) {
        driver.step(STEP);
        driver.touch(STEP);
        driver.show();
      } else this._follow(STEP);
      race.step(STEP);
      this.acc -= STEP;
    }
    this._send();
  }
  _send() {
    const now = performance.now();
    if (!this.live || now - this.sent < RATE - 2) return;
    this.sent = now;
    const f = (x, d = 3) => Number(x.toFixed(d));
    if (this.driver) {
      const o = this.car.pose;
      this.link.send({
        k: 'cars',
        t: f(now, 1),
        me: [o.x, o.y, o.z, o.yaw, o.v, o.u, o.r, o.climb, o.acc, o.steer].map((x) => f(x)),
        at: [this.car.s, this.car.lane, this.car.dist].map((x) => f(x, 2)),
        all: this.race.cars.slice(1).map((c) => [c.dist, c.lane, c.v, c.acc].map((x) => f(x, 2))),
      });
    } else {
      const d = this.drone;
      this.link.send({
        k: 'drone',
        t: f(now, 1),
        p: [d.pos.x, d.pos.y, d.pos.z, d.vel.x, d.vel.y, d.vel.z].map((x) => f(x)),
        q: d.quat.toArray().map((x) => f(x, 4)),
        s: [d.armed ? 1 : 0, f(d.throttleOut), f(this.ownReach())],
      });
    }
  }
  // how old a message is, in seconds, on this clock
  _age(t) {
    return clamp((performance.now() - (t - this.link.offset)) / 1000, 0, 0.4);
  }

  // pilot's side: the driven car and the others, from the driver
  _cars(m) {
    if (this.role !== 'fly' || !nums(m.me, 10) || !nums(m.at, 3) || !Number.isFinite(m.t)) return;
    if (!Array.isArray(m.all) || m.all.length !== this.race.cars.length - 1 || !m.all.every((c) => nums(c, 4))) return;
    if (this.got && m.t <= this.got.t) return; // overtaken by a newer one
    m.age = this._age(m.t);
    const old = this.got;
    this.rest ??= new Rest(3);
    if (old) {
      const a = carAt(old.me, ...ahead(old.age));
      const b = carAt(m.me, ...ahead(m.age));
      const d = a.at.map((x, i) => x - b.at[i]);
      d[2] = angle(d[2]);
      this.rest.take(d, a.vel.map((x, i) => x - b.vel[i]));
      if (Math.hypot(d[0], d[1]) > 12) this.rest.clear(); // put back on the road
    }
    this.got = m;
  }
  _follow(dt) {
    const { car, race, got } = this;
    if (!got) return;
    got.age += dt;
    const [t, rate] = ahead(got.age);
    this.rest.step(dt, 7);
    const { at, vel } = carAt(got.me, t, rate);
    const [x, z, yaw] = at.map((a, i) => a + this.rest.x[i]);
    const [vx, vz, r] = vel.map((a, i) => a + this.rest.v[i]);
    const v = -Math.sin(yaw) * vx - Math.cos(yaw) * vz;
    const climb = clamp(got.me[7], -0.5, 0.5);
    const y = got.me[1] + got.me[4] * climb * t;
    const g = (car.pose ??= { y });
    g.y += (y - g.y) * (1 - Math.exp(-dt * 9));
    Object.assign(g, { x, z, yaw, v, u: Math.cos(yaw) * vx - Math.sin(yaw) * vz, r, climb, acc: got.me[8] * rate, steer: got.me[9] });
    car.s = (((got.at[0] + got.me[4] * t) % race.length) + race.length) % race.length;
    car.lane = got.at[1];
    car.dist = got.at[2] + got.me[4] * t;
    car.v = Math.max(0, v);
    if (rate < 0.5) return; // nothing heard for a while: the others race on
    const slow = 1 - Math.exp(-dt * 4);
    race.cars.forEach((c, i) => {
      if (!i) return;
      const [dist, lane, cv, ca] = got.all[i - 1];
      const off = dist + cv * t + (ca * t * t) / 2 - c.dist;
      const jump = Math.abs(off) > 15;
      // drawn towards the right place at a speed that itself changes gently
      c.fix = jump ? 0 : (c.fix ?? 0) + (off * 3 - (c.fix ?? 0)) * Math.min(1, dt * 6);
      const by = jump ? off : c.fix * dt;
      c.dist += by;
      c.s = (((c.s + by) % race.length) + race.length) % race.length;
      c.lane += (lane - c.lane) * (jump ? 1 : slow);
      c.v = Math.max(0, c.v + (cv + ca * t - c.v) * (jump ? 1 : slow));
      if (jump) c.yaw = null;
    });
  }

  // driver's side: the drone, from the pilot
  _drone(m) {
    if (!this.driving || !nums(m.p, 6) || !nums(m.q, 4) || !nums(m.s, 3) || !Number.isFinite(m.t)) return;
    if (this.ghost && m.t <= this.ghost.t) return;
    const age = this._age(m.t);
    const g = (this.ghost ??= { pos: new THREE.Vector3(...m.p), quat: new THREE.Quaternion(...m.q), to: new THREE.Quaternion(), rest: new Rest(3) });
    if (g.p) {
      const [t0, r0] = ahead(g.age);
      const [t1, r1] = ahead(age);
      const d = [0, 1, 2].map((i) => g.p[i] + g.p[i + 3] * t0 - m.p[i] - m.p[i + 3] * t1);
      g.rest.take(d, [3, 4, 5].map((i) => g.p[i] * r0 - m.p[i] * r1));
      if (g.rest.far > 10) g.rest.clear();
    }
    Object.assign(g, { t: m.t, age, p: m.p, armed: m.s[0] > 0, power: clamp(m.s[1], 0, 1) });
    g.to.set(...m.q).normalize();
    const reach = clamp(m.s[2], 1, 60);
    if (Math.abs(reach - (this.reach ?? 0)) > 0.05) {
      this.reach = reach; // the cars' pace may follow the aircraft
      this.pace();
    }
  }
  _ghost(dt) {
    const g = this.ghost;
    this.droneMesh().visible = !!g;
    if (!g) return;
    g.age += dt;
    const [t] = ahead(g.age);
    g.rest.step(dt, 7);
    g.pos.set(...[0, 1, 2].map((i) => g.p[i] + g.p[i + 3] * t + g.rest.x[i]));
    g.quat.slerp(g.to, 1 - Math.exp(-dt * 16));
    const mesh = this.droneMesh();
    mesh.position.copy(g.pos);
    mesh.quaternion.copy(g.quat);
    mesh.userData.update(g.armed, g.power, performance.now() / 1000);
  }

  // the whole picture for the driver; returns the camera
  drive(dt, cam) {
    this.step(dt);
    this.race.lead(this.acc);
    this._ghost(dt);
    const d = this.driver;
    const g = this.car.g;
    this.shake = Math.max(d.hit > 1.5 ? Math.min(1, d.hit / 12) : 0, d.off ? Math.min(0.25, Math.abs(d.v) / 60) : 0, this.shake * Math.exp(-dt * 8));
    const wob = (k) => Math.sin(performance.now() * 0.001 * k) * this.shake;
    const yaw = d.yaw + d.r * this.acc;
    const back = d.ctl.back ? Math.PI : 0;
    const fast = clamp(Math.abs(d.v) / 80, 0, 1);
    if (this.view === 'onboard') {
      const formula = this.place === 'f1';
      const h = formula ? 1.22 : 1.5;
      const along = formula ? 0.62 : 0.5; // behind the middle of the car
      cam.position.set(Math.sin(yaw) * along, h, Math.cos(yaw) * along).add(g.position);
      cam.rotation.set(-0.07 + g.rotation.x + wob(71) * 0.006, yaw + back + wob(53) * 0.004, 0, 'YXZ');
      cam.fov = 66 + 10 * fast;
    } else {
      // behind the car, turning a little later than it does
      this.camYaw += angle(yaw - Math.atan2(d.u, Math.max(8, Math.abs(d.v))) * 0.6 - this.camYaw) * (1 - Math.exp(-dt * 7));
      const w = this.camYaw + back;
      const far = 6.2 + 1.4 * fast;
      cam.position.set(Math.sin(w) * far, 2.15, Math.cos(w) * far).add(g.position);
      cam.position.y = Math.max(cam.position.y, this.world.ground(cam.position.x, cam.position.z) + 0.5);
      cam.lookAt(g.position.x - Math.sin(w) * 5, g.position.y + 0.95, g.position.z - Math.cos(w) * 5);
      cam.rotateZ(wob(61) * 0.006);
      cam.position.y += wob(83) * 0.03;
      cam.fov = 58 + 12 * fast;
    }
    cam.near = 0.2;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    this._hud(d);
    this._engine(d.v, d.ctl.gas, 1);
    this._tag(cam, this.ghost?.pos, '🚁', this.ghost);
    this._status();
    return cam;
  }
  // after the pilot's camera is placed
  film(cam) {
    const seen = !!this.car.pose;
    const dist = seen ? cam.position.distanceTo(this.car.g.position) : 0;
    this._tag(cam, seen ? this.car.g.position : null, '🏎', this.got);
    this._engine(this.car.v, this.got?.me[8] > 0.5 ? 1 : 0.2, seen ? 0.5 / (1 + dist * 0.06) : 0);
    this._status();
  }

  _status() {
    const { link } = this;
    const text = !link
      ? '單人試車'
      : !link.open
        ? '⚠ 對方斷線，等待重新連線…'
        : `● 雙人連線${link.rtt == null ? '' : ` ${Math.round(link.rtt)} ms`}`;
    if (this.note.textContent !== text) this.note.textContent = text;
    this.note.hidden = false;
  }
  // a label on the other one, or at the edge of the picture towards it
  _tag(cam, pos, sign, alive) {
    const { tag } = this;
    tag.hidden = !pos || !alive;
    if (tag.hidden) return;
    const v = (this.tmp ??= new THREE.Vector3()).copy(pos);
    const dist = v.distanceTo(cam.position);
    v.y += sign === '🏎' ? 1.7 : 0.5;
    v.applyMatrix4(cam.matrixWorldInverse.copy(cam.matrixWorld).invert());
    const behind = v.z > 0;
    v.applyMatrix4(cam.projectionMatrix);
    let { x, y } = v;
    const outside = behind || Math.abs(x) > 0.92 || y > 0.86 || y < -0.6;
    if (outside) {
      if (behind) y = -Math.abs(y) - 0.2;
      const k = Math.max(Math.abs(x) / 0.92, Math.abs(y) / (y < 0 ? 0.56 : 0.8), 1e-3); // above the instruments
      x /= k;
      y /= k;
    }
    tag.style.transform = `translate(-50%,-100%) translate(${((x + 1) / 2) * innerWidth}px,${((1 - y) / 2) * innerHeight}px)`;
    const arrow = !outside ? '' : Math.abs(x) > Math.abs(y) ? (x > 0 ? ' ▶' : ' ◀') : y > 0 ? ' ▲' : ' ▼';
    const text = `${sign} ${dist < 10 ? dist.toFixed(1) : Math.round(dist)} m${arrow}`;
    if (tag.textContent !== text) tag.textContent = text;
  }
  _hud(d) {
    const top = this.race.pace.top;
    const v = Math.abs(d.v);
    const gear = d.v < -0.3 ? 'R' : v < 0.3 ? 'N' : String(1 + Math.min(7, Math.floor((v / top) * 7.6)));
    const place = this.race.order().indexOf(this.car) + 1;
    const set = (id, text) => {
      const el = this.$(id);
      if (el.textContent !== text) el.textContent = text;
    };
    set('dSpeed', String(Math.round(v * 3.6)));
    set('dGear', gear);
    set('dPlace', `${place}/${this.race.cars.length}`);
    set('dLap', `第 ${Math.max(1, d.laps.count)} 圈`);
    set('dTime', clock(d.laps.from === null ? null : d.laps.time));
    set('dLast', `上一圈 ${clock(d.laps.last)}　最佳 ${clock(d.laps.best)}`);
    set('dWarn', d.back ? '方向反了' : d.off && v > 3 ? '離開賽道 · 抓地力下降' : '');
    this.$('dGas').style.transform = `scaleY(${d.ctl.gas})`;
    this.$('dBrake').style.transform = `scaleY(${d.ctl.brake})`;
    this.map().draw(
      { x: d.x, z: d.z, heading: -d.yaw },
      [
        ...this.race.cars.slice(1).map((c) => ({ x: c.pos.x, z: c.pos.z, color: c.color, r: 4 })),
        ...(this.ghost ? [{ x: this.ghost.pos.x, z: this.ghost.pos.z, color: '#5bf1cd', r: 7 }] : []),
      ],
      [],
    );
  }

  // ---------- engine ----------
  _engine(speed, gas, loud) {
    if (!this.sound) {
      if (!this.settings.sound || !navigator.userActivation?.hasBeenActive) return;
      const ctx = new AudioContext();
      const out = ctx.createGain();
      const low = ctx.createBiquadFilter();
      out.gain.value = 0;
      low.type = 'lowpass';
      const tones = [1, 0.5, 1.503].map((ratio, i) => {
        const o = ctx.createOscillator();
        o.type = i === 1 ? 'square' : 'sawtooth';
        const level = ctx.createGain();
        level.gain.value = [0.5, 0.3, 0.16][i];
        o.connect(level).connect(low);
        o.start();
        return { o, ratio };
      });
      low.connect(out).connect(ctx.destination);
      this.sound = { ctx, out, low, tones };
    }
    const { ctx, out, low, tones } = this.sound;
    const part = clamp(Math.abs(speed) / this.race.pace.top, 0, 1.05) * 7.6;
    const gear = Math.min(7, Math.floor(part));
    const revs = clamp(0.28 + (gear ? 0.42 + 0.3 * (part - gear) : 0.6 * part), 0.28, 1.05);
    const hz = (this.place === 'f1' ? 330 : 190) * revs;
    const now = ctx.currentTime;
    for (const { o, ratio } of tones) o.frequency.setTargetAtTime(hz * ratio, now, 0.035);
    low.frequency.setTargetAtTime(500 + 2600 * revs * (0.35 + 0.65 * gas), now, 0.05);
    out.gain.setTargetAtTime(this.settings.sound ? (0.03 + 0.055 * gas) * loud : 0, now, 0.06);
  }
}
