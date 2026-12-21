import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three.module.js';
import { Observer, noseStart, noseTargets } from '../js/observer.js';
import { NoseIn } from '../js/missions.js';
import { Drone } from '../js/physics.js';
import { zero } from '../js/controls.js';

test('Observer turns in place and can lock the horizon independently of aircraft movement', () => {
  const observer = new Observer();
  for (const p of [
    [0, 0.13, 0],
    [7, 4, 0],
    [0, 10, 5],
    [-5, 7, 12],
    [0, 2, -5],
  ]) {
    const pos = new T.Vector3(...p);
    const cam = observer.update(pos, 1.5, 40, true);
    assert.deepEqual(cam.position.toArray(), [0, 1.65, 5]);
    const projected = pos.project(cam);
    assert.ok(Math.abs(projected.x) < 1 && Math.abs(projected.y) < 1 && projected.z < 1);
  }
  const cam = observer.update(noseStart, 1.5, 40, false);
  const fixed = cam.quaternion.clone();
  observer.update(new T.Vector3(80, 30, 0), 1.5, 40, false);
  assert.ok(cam.quaternion.equals(fixed));
  assert.ok(new T.Vector3(0, 0.13, 0).project(cam).y > -0.6);
});
test('Unmodified right stick moves left on screen when facing the pilot', () => {
  for (const yaw of [0, Math.PI]) {
    const drone = new Drone();
    drone.setMode('S');
    drone.reset(noseStart, yaw);
    drone.armed = true;
    const cam = new Observer().update(noseStart, 1.5, 40, true);
    for (let i = 0; i < 120; i++) drone.step(1 / 240, { ...zero, roll: 0.6 }, null);
    assert.equal(Math.sign(drone.pos.clone().project(cam).x), yaw === 0 ? 1 : -1);
  }
});
test('Nose-in drill requires the heading, depth and a continuous hold, then counts a full set', () => {
  const drone = new Drone();
  const drill = new NoseIn({
    drone,
    scene: new T.Scene(),
    settings: { noseHints: false },
    reposition(p, yaw) {
      drone.reset(p, yaw);
      drone.armed = true;
    },
  });
  drill.activate();
  assert.deepEqual(drone.pos, noseStart);
  drone.pos.x = noseTargets[0];
  const q = drone.quat.clone();
  drone.quat.identity();
  drill.step(1);
  assert.equal(drill.index, 0);
  drone.quat.copy(q);
  drill.step(0.6);
  drone.pos.z += 2;
  drill.step(0.5);
  assert.equal(drill.held, 0);
  drone.pos.z -= 2;
  for (const x of noseTargets) {
    drone.pos.x = x;
    for (let i = 0; i < 240; i++) drill.step(1 / 240);
  }
  assert.equal(drill.laps, 1);
  assert.equal(drill.index, 0);
  drill.onReset();
  assert.equal(drill.laps, 0);
  assert.deepEqual(drone.pos, noseStart);
});
