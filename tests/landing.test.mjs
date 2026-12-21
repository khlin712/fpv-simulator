import test from 'node:test';
import assert from 'node:assert/strict';
import { Drone } from '../js/physics.js';
import { zero } from '../js/controls.js';
const dt = 1 / 240;
const down = { ...zero, throttle: -1 };
function flying(mode, h = 4) {
  const d = new Drone();
  d.setMode(mode);
  d.reset(d.pos.clone().set(0, d.radius + h, 0), 0);
  d.armed = true;
  return d;
}
for (const mode of ['C', 'N', 'S']) {
  test(mode + ' normal descent flares and disarms only after a full second of contact', () => {
    const d = flying(mode);
    let vy;
    for (let i = 0; i < 3000 && !d.onGround; i++) {
      vy = d.vel.y;
      d.step(dt, down);
    }
    assert.ok(d.onGround && d.armed && !d.crashed);
    assert.ok(Math.abs(vy) < 0.85);
    for (let i = 0; i < 238; i++) d.step(dt, down);
    assert.equal(d.armed, true);
    d.step(dt, down);
    assert.ok(!d.crashed && !d.armed && d.onGround);
    assert.equal(d.speed, 0);
    assert.equal(d.throttleOut, 0);
    d.armed = true;
    for (let i = 0; i < 120; i++) d.step(dt, { ...zero, throttle: 1 });
    assert.ok(d.pos.y > d.radius && !d.onGround);
  });
  test(mode + ' air stop keeps motors running until landing', () => {
    const d = flying(mode, 1.2);
    d.vel.y = -2;
    d.requestStop();
    assert.ok(d.armed && d.landing);
    for (let i = 0; i < 1500 && d.armed; i++) d.step(dt, zero);
    assert.ok(d.onGround && !d.armed && !d.crashed && !d.landing);
    assert.equal(d.pos.y, d.radius);
  });
}
test('S mode brakes, allows cancellation and restores assisted landing after rewind', () => {
  const d = flying('S');
  d.vel.x = 12;
  d.requestStop();
  for (let i = 0; i < 120; i++) d.step(dt, zero);
  assert.ok(d.vel.x < 12 && d.pos.y > 4);
  const snap = d.snapshot();
  d.requestStop();
  assert.ok(d.armed && !d.landing);
  d.restore(snap);
  assert.ok(d.landing);
  d.step(dt, { ...zero, throttle: 0.5 });
  assert.ok(!d.landing && d.armed);
});
test('obstacles and severe manual impacts are not gentle landings', () => {
  const d = flying('S', 0.01);
  d.requestStop();
  d.step(dt, zero, { collides: () => '撞到障礙物' });
  assert.ok(d.crashed && !d.landing);
  for (const mode of ['A', 'M']) {
    const gentle = flying(mode, 0.03);
    gentle.vel.y = -0.3;
    for (let i = 0; i < 60 && !gentle.onGround; i++) gentle.step(dt, down);
    assert.ok(gentle.onGround && !gentle.crashed);
    const fast = flying(mode, 0.01);
    fast.vel.y = -5;
    fast.step(dt, down);
    assert.ok(fast.crashed);
  }
});
