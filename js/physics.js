import { defaults, gpsStep, windAt, curve, clamp } from './handling.js';
import * as THREE from '../vendor/three.module.js';

const G = 9.81;
const DEG = Math.PI / 180;

// Flight modes.
//   C / N / S: DJI GPS-style. Sticks command velocity, the drone brakes and
//     holds position and height when you let go. Throttle centre = hover.
//     Speeds and climb/descent rates are DJI Neo 2's official specs
//     (dji.com/neo-2/specs). Values marked in `est` are not published by DJI
//     and are estimates until they can be checked against the real drone.
//   A (Angle): FPV self-levelling mode. Sticks set the tilt angle, the
//     throttle is manual. A real FPV flight-controller mode, not on Neo 2 +
//     RC-N3 (Neo 2 needs the FPV Remote Controller 3 for manual flight).
//   M (Manual / Acro): sticks command rotation rates, nothing self-levels.
export const MODES = {
  C: {
    label: 'C 平穩',
    vmax: 3,
    vup: 0.5,
    vdown: 0.5,
    yawRate: 30,
    maxTilt: 12,
    accelK: 1.6,
    brakeK: 2.0,
    est: ['vmax', 'yawRate', 'maxTilt', 'accelK', 'brakeK'],
  },
  N: {
    label: 'N 一般',
    vmax: 8,
    vup: 3,
    vdown: 3,
    yawRate: 90,
    maxTilt: 25,
    accelK: 2.2,
    brakeK: 2.6,
    est: ['yawRate', 'maxTilt', 'accelK', 'brakeK'],
  },
  S: {
    label: 'S 運動',
    vmax: 12,
    vup: 5,
    vdown: 3,
    yawRate: 150,
    maxTilt: 40,
    accelK: 4.0,
    brakeK: 3.8,
    // Sport reacts more directly: the acceleration builds up 1.2× faster
    // (multiplier on the lab's 加速度變化). Kept so the peak tilt rate
    // (~230°/s) stays within what the gimbal can cancel (240°/s), or the
    // horizon would swing when a sideways move starts.
    jerkK: 1.2,
    est: ['yawRate', 'maxTilt', 'accelK', 'brakeK'],
  },
  A: { label: 'A 自穩', acro: true, angle: true, maxAngle: 45 },
  M: { label: 'M 手動', acro: true },
};

export class Drone {
  constructor() {
    this.handling = { ...defaults };
    this.up = new THREE.Vector3();
    this.euler = new THREE.Euler();
    this.radius = 0.13;
    this.mode = 'N';
    // Sport-mode speed multiplier (1 = official Neo 2 spec). Above 1 the
    // top speed and the max tilt both grow, so it also accelerates harder.
    this.sportMul = 1;
    this.acro = {
      rate: 500, // deg/s at full stick
      expo: 0.45,
      twr: 3.5, // thrust-to-weight
      centerHover: true, // RC-N3 throttle springs to centre: make centre = hover thrust
      dragLin: 0.25,
      dragQuad: 0.035,
    };
    this.reset(new THREE.Vector3(0, this.radius, 0), 0);
  }

  reset(pos, yaw) {
    this.motion = { time: 0, spin: 0, ax: 0, az: 0, windY: 0, thrust: G, hold: false, x: 0, z: 0 };
    this.wind = { x: 0, y: 0, z: 0 };
    this.pos = pos.clone();
    this.prevPos = pos.clone();
    this.vel = new THREE.Vector3();
    this.yaw = yaw;
    this.tiltPitch = 0;
    this.tiltRoll = 0;
    this.quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0, 'YXZ'));
    this.rates = new THREE.Vector3();
    this.waitForCenter = false;
    this.armed = false;
    this.crashed = false;
    this.onGround = pos.y <= this.radius;
    this.landing = false;
    this.throttleOut = 0; // 0..1 for sound / HUD
    this.landedTimer = 0;
    this.throttleReleased = true;
    this.braking = false;
  }

  // Full physical state, for rewinding and replays
  snapshot() {
    return {
      motion: { ...this.motion },
      throttleOut: this.throttleOut,
      landing: this.landing,
      landedTimer: this.landedTimer,
      throttleReleased: this.throttleReleased,
      waitForCenter: this.waitForCenter,
      wind: { ...this.wind },
      braking: this.braking,
      pos: this.pos.clone(),
      vel: this.vel.clone(),
      quat: this.quat.clone(),
      rates: this.rates.clone(),
      yaw: this.yaw,
      tiltPitch: this.tiltPitch,
      tiltRoll: this.tiltRoll,
      mode: this.mode,
      armed: this.armed,
      onGround: this.onGround,
    };
  }

  restore(s) {
    this.motion = { ...s.motion };
    this.throttleOut = s.throttleOut;
    this.mode = s.mode;
    this.pos.copy(s.pos);
    this.prevPos.copy(s.pos);
    this.vel.copy(s.vel);
    this.quat.copy(s.quat);
    this.rates.copy(s.rates);
    this.yaw = s.yaw;
    this.tiltPitch = s.tiltPitch;
    this.tiltRoll = s.tiltRoll;
    this.armed = s.armed;
    this.onGround = s.onGround;
    this.crashed = false;
    this.throttleReleased = s.throttleReleased;
    this.landing = s.landing;
    this.landedTimer = s.landedTimer;
    this.waitForCenter = s.waitForCenter;
    this.wind = { ...s.wind };
    this.braking = s.braking;
  }

  setMode(m) {
    if (!MODES[m] || m === this.mode) return;
    const wasAcro = MODES[this.mode].acro;
    this.mode = m;
    this.landing = false;
    Object.assign(this.motion, { spin: 0, ax: 0, az: 0, hold: false });
    if (wasAcro && !MODES[m].acro) {
      // take the heading from the current attitude
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.quat);
      this.yaw = Math.atan2(-fwd.x, -fwd.z);
      this.tiltPitch = this.tiltRoll = 0;
    } else if (!wasAcro && MODES[m].acro) {
      this.quat.setFromEuler(new THREE.Euler(this.tiltPitch, this.yaw, this.tiltRoll, 'YXZ'));
      this.rates.set(0, 0, 0);
    }
  }

  // effective top speed / max tilt of the current GPS mode
  get vmax() {
    const m = MODES[this.mode];
    return (m.vmax || 0) * (this.mode === 'S' ? this.sportMul : 1);
  }

  get maxTilt() {
    const m = MODES[this.mode];
    if (this.mode !== 'S' || this.sportMul === 1) return m.maxTilt;
    return Math.min(55, Math.atan(Math.tan(m.maxTilt * DEG) * this.sportMul) / DEG);
  }

  get isAcro() {
    return !!MODES[this.mode].acro;
  }

  // In GPS modes an airborne stop request is a controlled landing.
  // Keep this state in the physics snapshot so a rewind cannot cut thrust.
  requestStop() {
    if (!this.armed || this.crashed) return;
    if (!this.isAcro && this.pos.y > this.radius) {
      this.landing = !this.landing;
      this.landedTimer = 0;
      return;
    }
    this.armed = false;
    this.landing = false;
    this.waitForCenter = false;
    this.throttleOut = 0;
  }

  // sticks: {throttle, yaw, pitch, roll} in -1..1 (up / right positive)
  step(dt, sticks, world) {
    this.prevPos.copy(this.pos);
    if (this.crashed) return;
    if (!this.armed) {
      this.throttleOut = 0;
      if (this.pos.y > this.radius) {
        this.onGround = false;
        // motors off in the air: free fall
        this.vel.y -= G * dt;
        this.pos.addScaledVector(this.vel, dt);
        if (this.pos.y <= this.radius) {
          this.pos.y = this.radius;
          this.onGround = true;
          if (this.vel.y < -4.5) this.crash('空中關閉馬達，摔機');
          this.vel.set(0, 0, 0);
        }
      } else {
        this.vel.set(0, 0, 0);
      }
      return;
    }
    // Right after arming the sticks are still in the arming position (down and
    // inward). Ignore them until the pilot lets them go back to centre.
    if (
      ((this.isAcro && !this.acro.centerHover) || sticks.throttle > -0.5) &&
      Math.abs(sticks.yaw) < 0.5 &&
      Math.abs(sticks.roll) < 0.5 &&
      Math.abs(sticks.pitch) < 0.5
    ) {
      this.throttleReleased = true;
    }
    if (!this.throttleReleased) {
      this.vel.set(0, 0, 0);
      this.rates.set(0, 0, 0);
      this.throttleOut = 0.12; // idle spin
      return;
    }
    if (this.landing) {
      if (sticks.throttle > 0.15) this.landing = false;
      else {
        // Brake first instead of descending along the previous flight path.
        const moving = Math.hypot(this.vel.x, this.vel.z) > 0.6;
        sticks = { ...sticks, pitch: 0, roll: 0, yaw: 0, throttle: moving ? 0 : -1 };
      }
    }
    // Sitting on the ground without throttle: sticks other than throttle do nothing
    const grounded = this.pos.y <= this.radius + 0.02;
    if (grounded && this.isAcro && this.acro.centerHover && sticks.throttle <= 0) {
      this.motion.thrust = Math.min(this.motion.thrust, G / (1 + this.handling.ground));
    }
    if (grounded && sticks.throttle <= 0.05) {
      sticks = { ...sticks, yaw: 0, pitch: 0, roll: 0 };
      this.rates.set(0, 0, 0);
    }
    this.motion.time += dt;
    this.wind = windAt(this.pos, this.motion.time, this.handling, world || this.environment);
    if (this.isAcro) this._stepAcro(dt, sticks);
    else this._stepGps(dt, sticks);

    this.pos.addScaledVector(this.vel, dt);

    // ground
    if (this.pos.y <= this.radius) {
      const impact = -this.vel.y;
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.quat);
      const hSpeed = Math.hypot(this.vel.x, this.vel.z);
      // GPS modes always land level and slowly. In M mode a real quad flips
      // over if it touches down tilted or still moving fast, so treat that
      // as a crash instead of letting it slide along the grass.
      const hardHit = impact > 4.5 || (this.isAcro && (impact > 2.5 || up.y < 0.8 || hSpeed > 4));
      this.pos.y = this.radius;
      if (hardHit) {
        this.crash('撞地');
        return;
      }
      if (this.vel.y < 0) this.vel.y = 0;
      if (this.isAcro) {
        this.vel.x *= 0.85;
        this.vel.z *= 0.85;
      } else {
        // A settled aircraft must not drift into objects or bounce on release.
        this.vel.set(0, 0, 0);
        this.motion.thrust = Math.min(this.motion.thrust, G / (1 + this.handling.ground));
        this.motion.spin = 0;
      }
      this.onGround = true;
    } else {
      this.onGround = false;
    }

    const hit = world && world.collides(this.pos, this.radius);
    if (hit) {
      this.crash(typeof hit === 'string' ? hit : '撞到障礙物');
      return;
    }

    // auto disarm: on the ground with throttle held fully down. Only after the
    // throttle has been released once since arming, otherwise the arming
    // stick command itself (throttle held down) would switch the motors off.
    if (
      !(this.isAcro && !this.acro.centerHover) &&
      this.throttleReleased &&
      this.onGround &&
      sticks.throttle < -0.85 &&
      this.vel.length() < 0.5
    ) {
      this.landedTimer += dt;
      if (this.landedTimer >= 1 - 1e-9) this.requestStop();
    } else {
      this.landedTimer = 0;
    }
  }

  crash(reason) {
    this.landing = false;
    this.crashSpeed = this.vel.length();
    this.crashVy = this.vel.y;
    this.crashPos = this.pos.clone();
    this.crashed = true;
    this.crashReason = reason;
    this.armed = false;
    this.vel.set(0, 0, 0);
    this.throttleOut = 0;
  }

  _stepGps(dt, s) {
    gpsStep(this, dt, s, MODES[this.mode]);
  }

  _stepAcro(dt, s) {
    const a = this.acro;
    const h = this.handling;
    const axis = (key) => curve(s[key], clamp(a.expo + h[key + 'Trim'], 0, 0.95));
    const r = a.rate * DEG;
    // body rates: x = pitch (nose up +), y = yaw (left +), z = roll (left +)
    const target = new THREE.Vector3(
      -axis('pitch') * r * h.pitchRate,
      -axis('yaw') * r * h.yawRate,
      -axis('roll') * r * h.rollRate,
    );
    const m = MODES[this.mode];
    if (m.angle) {
      // Angle mode: sticks set the tilt, the flight controller levels the quad
      const e = new THREE.Euler().setFromQuaternion(this.quat, 'YXZ');
      const maxA = m.maxAngle * DEG;
      const kp = 8;
      target.x = (-axis('pitch') * maxA - e.x) * kp;
      target.z = (-axis('roll') * maxA - e.z) * kp;
      target.y = -axis('yaw') * Math.min(r * h.yawRate, 200 * DEG);
    }
    const k = Math.min(1, dt / 0.035);
    this.rates.lerp(target, k);

    const w = this.rates;
    const angle = w.length() * dt;
    if (angle > 0) {
      const dq = new THREE.Quaternion().setFromAxisAngle(w.clone().normalize(), angle);
      this.quat.multiply(dq).normalize();
    }

    s = { ...s, throttle: curve(s.throttle, h.fpvThrottle) };
    const hover = 1 / a.twr;
    let t01;
    if (a.centerHover) t01 = s.throttle >= 0 ? hover + s.throttle * (1 - hover) : hover * (1 + s.throttle);
    else t01 = (s.throttle + 1) / 2;
    t01 = Math.max(0, Math.min(1, t01));
    const state = this.motion;
    state.thrust += (t01 * a.twr * G - state.thrust) * (1 - Math.exp((-dt * 1000) / h.motor));
    this.throttleOut = state.thrust / (a.twr * G);
    const up = this.up.set(0, 1, 0).applyQuaternion(this.quat);
    const ground =
      (this.pos.y <= this.radius + 0.02 && s.throttle <= 0 ? 0 : h.ground) *
      Math.max(0, 1 - (this.pos.y - this.radius) / 0.6) ** 2;
    const wash = h.wash * clamp(-this.vel.y / 6, 0, 1) * Math.sin(state.time * 43);
    const acc = up.multiplyScalar(state.thrust * (1 + ground + wash));
    acc.y -= G;
    const air = this.vel.clone().sub(this.wind);
    acc.addScaledVector(air, -h.drag * (a.dragLin + a.dragQuad * air.length()));
    this.vel.addScaledVector(acc, dt);
    // ground contact (sitting still, landing, or crashing) is handled in step()
  }

  get speed() {
    return this.vel.length();
  }
}
