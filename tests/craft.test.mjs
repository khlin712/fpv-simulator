import test from 'node:test';
import assert from 'node:assert/strict';
import { Drone } from '../js/physics.js';
import { chooseCraft, craft } from '../js/craft.js';

const still = { throttle: 0, yaw: 0, pitch: 0, roll: 0 };
function fly(mode, stick, secs, d = null) {
  if (!d) {
    d = new Drone();
    d.setMode(mode);
    d.pos.y = 60;
    d.armed = true;
    d.onGround = false;
    d.throttleReleased = true;
  }
  for (let i = 0; i < secs * 240; i++) d.step(1 / 240, { ...still, ...stick }, null);
  return d;
}
const level = (d) => Math.hypot(d.vel.x, d.vel.z);

test('DJI FPV reaches its published speeds', () => {
  chooseCraft('fpv');
  for (const [mode, v, up, down] of [['N', 15, 8, 7], ['S', 27, 15, 10]]) {
    const d = fly(mode, { pitch: 1 }, 8);
    console.log(mode, 'level', level(d).toFixed(1), 'height change', (d.pos.y - 60).toFixed(2));
    assert.ok(Math.abs(level(d) - v) < 0.5, `${mode} ${level(d)}`);
    assert.ok(Math.abs(d.pos.y - 60) < 3);
    const p = d.pos.clone();
    let t = 0;
    while (level(d) > 0.3 && t < 12) fly(mode, {}, 0.05, d), (t += 0.05);
    console.log(mode, 'stops in', Math.hypot(d.pos.x - p.x, d.pos.z - p.z).toFixed(1), 'm', t.toFixed(1), 's');
    assert.ok(t < 8);
    assert.ok(Math.abs(fly(mode, { throttle: 1 }, 4).vel.y - up) < 0.6);
    assert.ok(Math.abs(fly(mode, { throttle: -1 }, 3).vel.y + down) < 0.6);
  }
  chooseCraft('neo2');
});
test('DJI FPV level top speed in manual mode is about 39 m/s', () => {
  chooseCraft('fpv');
  const { dragLin: a, dragQuad: b } = craft.acro;
  const v = 39;
  const thrust = Math.hypot(a * v + b * v * v, 9.81);
  assert.ok(Math.abs(thrust / 9.81 - craft.own.twr) < 0.1, String(thrust / 9.81));
  chooseCraft('neo2');
});
test('switching back gives the Neo 2 again', () => {
  chooseCraft('neo2');
  assert.ok(Math.abs(level(fly('S', { pitch: 1 }, 6)) - 12) < 0.3);
});
