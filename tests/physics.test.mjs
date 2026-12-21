// Run: node tests/physics.test.mjs
import { Drone, MODES } from '../js/physics.js';
import * as THREE from '../vendor/three.module.js';

let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
  if (!ok) failed++;
};
const DT = 1 / 240;
const run = (d, sticks, sec, world = null) => { for (let i = 0; i < Math.round(sec / DT); i++) d.step(DT, sticks, world); };
const S = (o = {}) => ({ throttle: 0, yaw: 0, pitch: 0, roll: 0, ...o });
function airborne(mode, h = 10) {
  const d = new Drone();
  d.setMode(mode);
  d.reset(new THREE.Vector3(0, h, 0), 0);
  d.armed = true;
  return d;
}
const hs = (d) => Math.hypot(d.vel.x, d.vel.z);

// 1. top speed per mode equals the Neo 2 spec, straight and diagonal
for (const [m, spec] of [['C', 3], ['N', 8], ['S', 12]]) {
  const d = airborne(m);
  run(d, S({ pitch: 1 }), 15);
  check(`${m} 直線最高速 ≈ ${spec} m/s`, Math.abs(hs(d) - spec) < 0.1, hs(d).toFixed(2));
  const d2 = airborne(m);
  run(d2, S({ pitch: 1, roll: 1 }), 15);
  check(`${m} 斜向不超速`, hs(d2) <= spec + 0.1, hs(d2).toFixed(2));
}

// 2. climb / descent rates
for (const [m, up, down] of [['C', 0.5, 0.5], ['N', 3, 3], ['S', 5, 3]]) {
  const d = airborne(m, 50);
  run(d, S({ throttle: 1 }), 5);
  check(`${m} 上升 ≈ ${up} m/s`, Math.abs(d.vel.y - up) < 0.05, d.vel.y.toFixed(2));
  const d2 = airborne(m, 50);
  run(d2, S({ throttle: -1 }), 5);
  check(`${m} 下降 ≈ ${down} m/s`, Math.abs(-d2.vel.y - down) < 0.05, (-d2.vel.y).toFixed(2));
}

// 3. letting go brakes to a stop and holds height (GPS modes)
for (const m of ['N', 'S']) {
  const d = airborne(m);
  run(d, S({ pitch: 1 }), 10);
  const x0 = d.pos.clone();
  run(d, S(), 8);
  const dist = Math.hypot(d.pos.x - x0.x, d.pos.z - x0.z);
  check(`${m} 放桿後停住`, hs(d) < 0.05, `煞停距離 ${dist.toFixed(1)} m`);
  check(`${m} 放桿後高度不變`, Math.abs(d.pos.y - 10) < 0.05, d.pos.y.toFixed(2));
}

// 4. physics independent of frame rate: same result at 240 Hz vs 120 Hz steps
{
  const a = airborne('S');
  for (let i = 0; i < 240 * 3; i++) a.step(1 / 240, S({ pitch: 1, yaw: 0.3 }), null);
  const b = airborne('S');
  for (let i = 0; i < 120 * 3; i++) b.step(1 / 120, S({ pitch: 1, yaw: 0.3 }), null);
  check('不同步長結果一致', a.pos.distanceTo(b.pos) < 0.3, `差 ${a.pos.distanceTo(b.pos).toFixed(3)} m`);
}

// 5. Angle mode self-levels when sticks are released
{
  const d = airborne('A');
  d.acro.centerHover = true;
  run(d, S({ roll: 1 }), 0.6);
  const tilted = new THREE.Vector3(0, 1, 0).applyQuaternion(d.quat).y;
  run(d, S(), 1.0);
  const level = new THREE.Vector3(0, 1, 0).applyQuaternion(d.quat).y;
  check('A 自穩：推桿會傾斜', tilted < 0.85, `up.y=${tilted.toFixed(2)}`);
  check('A 自穩：放桿自動回正', level > 0.995, `up.y=${level.toFixed(3)}`);
}

// 6. Acro keeps its attitude when sticks are released
{
  const d = airborne('M');
  run(d, S({ roll: 0.5 }), 0.2);
  run(d, S(), 0.2); // rates settle to zero
  const t1 = new THREE.Vector3(0, 1, 0).applyQuaternion(d.quat).y;
  run(d, S(), 0.5);
  const t2 = new THREE.Vector3(0, 1, 0).applyQuaternion(d.quat).y;
  check('M 手動：放桿保持姿態', Math.abs(t1 - t2) < 0.02 && t1 < 0.95, `${t1.toFixed(3)} → ${t2.toFixed(3)}`);
}

// 7. snapshot / restore round trip
{
  const d = airborne('N');
  run(d, S({ pitch: 1 }), 2);
  const snap = d.snapshot();
  run(d, S({ roll: 1 }), 2);
  d.restore(snap);
  run(d, S({ roll: 1 }), 2);
  const e = airborne('N');
  run(e, S({ pitch: 1 }), 2);
  run(e, S({ roll: 1 }), 2);
  check('回溯後重飛結果一致', d.pos.distanceTo(e.pos) < 1e-6);
}

// 8. sport speed multiplier
{
  const d = airborne('S');
  d.sportMul = 1.5;
  run(d, S({ pitch: 1 }), 8);
  const v = Math.hypot(d.vel.x, d.vel.z);
  check('S 模式 1.5× 倍率極速 18 m/s', Math.abs(v - 18) < 0.3, `${v.toFixed(2)} m/s`);
  const n = airborne('N');
  n.sportMul = 1.5;
  run(n, S({ pitch: 1 }), 8);
  const vn = Math.hypot(n.vel.x, n.vel.z);
  check('倍率不影響 N 模式', Math.abs(vn - 8) < 0.2, `${vn.toFixed(2)} m/s`);
}

console.log(failed ? `\n${failed} 項失敗` : '\n全部通過');
process.exit(failed ? 1 : 0);
