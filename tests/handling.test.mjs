import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Drone } from '../js/physics.js';
import { defaults, windAt } from '../js/handling.js';
import { Controls, zero, normalize, optics, shape, moveGimbal } from '../js/controls.js';
import { bench, fit } from '../js/bench.js';
const dt = 1 / 240;
function air(mode = 'S') {
  const d = new Drone();
  d.setMode(mode);
  d.pos.y = 10;
  d.armed = true;
  return d;
}
function run(d, s = {}, n = 240) {
  for (let i = 0; i < n; i++) d.step(dt, { ...zero, ...s }, null);
}

test('asymmetric calibration, Expo and optical conversions', () => {
  assert.equal(normalize(-0.8, 0.02, -0.8, 0.9), -1);
  assert.equal(normalize(0.9, 0.02, -0.8, 0.9), 1);
  assert.equal(normalize(0.02, 0.02, -0.8, 0.9), 0);
  assert.equal(shape({ ...zero, pitch: 1 }, defaults, false).pitch, 1);
  assert.ok(shape({ ...zero, pitch: 0.5 }, defaults, false).pitch < 0.5);
  const a = optics(90, 'vertical', 16 / 9);
  assert.ok(Math.abs(a.horizontal - 121.28) < 0.1);
  assert.ok(Math.abs(optics(a.diagonal, 'diagonal', 16 / 9).vertical - 90) < 1e-6);
});
test('command delay does not advance the aircraft clock, resets flush pending commands', () => {
  const c = new Controls(),
    h = { ...defaults, filter: 0, control: 50 };
  const cmd = { ...zero, pitch: 1 };
  assert.equal(c.step(cmd, h, false, 0, dt).pitch, 0);
  assert.equal(c.step(zero, h, false, 0.04, dt).pitch, 0);
  assert.equal(c.step(zero, h, false, 0.05, dt).pitch, 1);
  c.reset();
  assert.equal(c.step(zero, h, false, 0.11, dt).pitch, 0);
});
test('S yaw and attitude ramp, settle, and reverse braking differs from release', () => {
  const d = air();
  run(d, { pitch: 1, yaw: 1 }, 1);
  assert.ok(Math.abs(d.motion.spin) < 0.1 && d.tiltPitch < 0 && Math.abs(d.motion.ax) < 0.25);
  run(d, { yaw: 1 }, 120);
  const yaw = d.yaw;
  run(d, {}, 1);
  assert.ok(d.yaw < yaw);
  run(d);
  assert.equal(d.motion.spin, 0);
  const a = air(),
    b = air();
  run(a, { pitch: 1 }, 1440);
  b.restore(a.snapshot());
  run(a, {}, 480);
  run(b, { pitch: -1 }, 480);
  assert.ok(b.vel.z > a.vel.z);
});
test('steady crosswind is compensated in S, moves a manual quad, and varies behind obstacles', () => {
  const a = air(),
    b = air('M');
  a.handling.wind = b.handling.wind = 6;
  run(a, {}, 1440);
  run(b, {}, 1440);
  assert.ok(Math.abs(a.pos.x) < 0.05 && Math.abs(a.tiltRoll) > 0.01 && b.pos.x > 2);
  const pos = { x: 2, y: 2, z: 0 };
  assert.ok(
    windAt(pos, 0, a.handling, { cylinders: [{ x: 0, z: 0, r: 1, y1: 5 }] }).x < windAt(pos, 0, a.handling).x,
  );
});
test('wind, actuator and yaw state restore deterministically', () => {
  const a = air();
  a.handling.wind = 4;
  a.handling.gust = 2;
  run(a, { pitch: 0.6, yaw: 0.7 });
  const snap = a.snapshot();
  run(a);
  const p = a.pos.clone();
  a.restore(snap);
  run(a);
  assert.ok(p.distanceTo(a.pos) < 1e-8);
});
test('gimbal moves smoothly to -90 and holds within physical bounds', () => {
  const d = air(),
    g = { gimbal: 0, destination: -Math.PI / 2 };
  moveGimbal(g, d, 0, dt);
  assert.ok(g.gimbal < 0 && g.gimbal > -0.01);
  for (let i = 0; i < 960; i++) moveGimbal(g, d, 0, dt);
  assert.equal(g.gimbal, -Math.PI / 2);
  assert.equal(g.destination, null);
});
test('calibration uses isolated S 1x, fits synthetic targets and leaves settings untouched', () => {
  const h = { ...defaults, wind: 7 };
  const first = bench(h).out;
  assert.deepEqual(first, bench(defaults).out);
  const result = fit(h, { distance: 12, half: 4 });
  const out = bench(result).out;
  assert.ok(Math.abs(out.distance - 12) < Math.abs(first.distance - 12));
  assert.ok(Math.abs(out.half - 4) < Math.abs(first.half - 4));
  assert.equal(h.brake, defaults.brake);
});
test('all modes remain finite at maximum control input with gusts', () => {
  for (const mode of ['C', 'N', 'S', 'A', 'M']) {
    const d = air(mode);
    d.pos.y = 100;
    d.sportMul = 2;
    Object.assign(d.handling, { wind: 15, gust: 6, motor: 90, drag: 2 });
    run(d, { pitch: 1, yaw: 1, throttle: 1, roll: 1 }, 480);
    assert.ok(Number.isFinite(d.speed) && Math.abs(d.quat.length() - 1) < 1e-6);
  }
});
