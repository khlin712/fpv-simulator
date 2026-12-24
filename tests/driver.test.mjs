import test from 'node:test';
import assert from 'node:assert/strict';
import { Driver } from '../js/driver.js';

// a flat ring road, 200 m radius, driven clockwise (to the right)
const N = 1200;
const R = 200;
const L = 2 * Math.PI * R;
function ring() {
  const samples = Array.from({ length: N }, (_, i) => {
    const a = (i / N) * 2 * Math.PI;
    const p = { x: R * Math.sin(a), y: 0, z: -R * Math.cos(a) };
    const t = { x: Math.cos(a), y: 0, z: Math.sin(a) };
    return { p, t, n: { x: -t.z, z: t.x }, go: { x: t.x, y: 0, z: t.z } };
  });
  const index = (s) => Math.floor((((s % L) + L) % L / L) * N) % N;
  const car = { s: L - 6, lane: 0, dist: 0, pos: {} };
  return {
    samples, index, length: L, half: 6.5, line: Array(N).fill(0), cars: [car], wall: () => 12,
    pace: { top: 80, grip: () => 17, brake: () => 17, pull: (v) => Math.min(11, 900 / Math.max(v, 1)) - 0.00125 * v * v },
    at(s, lane) {
      const q = samples[index(s)];
      return { x: q.p.x + q.n.x * lane, y: 0, z: q.p.z + q.n.z * lane };
    },
  };
}
const start = () => {
  const track = ring();
  return new Driver(track, track.cars[0]);
};
const go = (d, secs, ctl) => {
  for (let i = 0; i < secs * 240; i++) {
    d.ctl = { gas: 0, brake: 0, steer: 0, hand: false, ...(typeof ctl === 'function' ? ctl(d) : ctl) };
    d.step(1 / 240);
  }
  return d;
};
const steer = (d) => Math.max(-1, Math.min(1, -d.lane * 0.25 - (d.was === undefined ? 0 : (d.lane - d.was) * 40) + 0.3 + ((d.was = d.lane), 0)));

test('stands still without pedals', () => {
  const d = go(start(), 2, {});
  assert.ok(Math.abs(d.v) < 0.01);
});
test('positive steering turns right', () => {
  const d = start();
  const yaw = d.yaw;
  go(d, 1, { gas: 0.4, steer: 1 });
  assert.ok(d.yaw < yaw && d.lane > 0);
});
test('laps the ring and times it', () => {
  const d = go(start(), 90, (d) => ({ gas: d.v < 40 ? 1 : 0.2, steer: steer(d) }));
  assert.ok(d.laps.count >= 2, `laps ${d.laps.count}`);
  assert.ok(d.laps.best > 25 && d.laps.best < 60, `best ${d.laps.best}`);
  assert.ok(Math.abs(d.lane) < 6, `lane ${d.lane}`);
});
test('brakes to a stop, then backs up slowly', () => {
  const d = go(start(), 3, { gas: 1 });
  assert.ok(d.v > 20);
  go(d, 1.9, { brake: 1 });
  assert.ok(d.v < 5);
  go(d, 6, { brake: 1 });
  assert.ok(d.v < -4 && d.v > -7);
});
test('walls hold the car and never throw it back hard', () => {
  const d = go(start(), 12, { gas: 1, steer: -0.6 });
  assert.ok(Math.abs(d.lane) <= 12.3, `lane ${d.lane}`);
  for (const k of ['x', 'z', 'v', 'u', 'r', 'yaw']) assert.ok(Number.isFinite(d[k]), k);
});
test('running into a standing car does not pass through it', () => {
  const d = start();
  const p = d.track.at(20, 0);
  d.track.cars.push({ s: 20, lane: 0, v: 0, pos: { x: p.x, z: p.z } });
  for (let i = 0; i < 240 * 4; i++) {
    d.ctl = { gas: 1, brake: 0, steer: 0, hand: false };
    d.step(1 / 240);
    d.touch(1 / 240);
  }
  assert.ok(d.s < 20 || d.s > L / 2, `s ${d.s}`);
});
