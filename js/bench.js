// Standard flight test, used to compare the simulator with the real Neo 2
// (真機對照) and to fit handling parameters to real measurements.
// Always S mode at 1×, no wind, inputs as they are after calibration.
import { Drone } from './physics.js';
import { Controls, zero, moveGimbal } from './controls.js';

const DT = 1 / 240;
const SEC = 240; // steps per second

export const metrics = {
  v1: '1 秒速度 m/s',
  v2: '2 秒速度 m/s',
  distance: '停止距離 m',
  stop: '停止時間 s',
  half: '半桿速度 m/s',
  turn: '轉向 180° 秒',
  climb: '上升 0.5 秒 m/s',
  descent: '下降 0.5 秒 m/s',
  gimbal: '俯轉 60° 秒',
};

// Runs the whole test; returns {out: metric values, trace: [[t, speed], ...]}
export function bench(h) {
  const d = new Drone(),
    input = new Controls();
  d.setMode('S');
  d.armed = true;
  d.pos.y = 10;
  d.handling = { ...h, wind: 0, gust: 0 };
  let t = 0;
  function step(sticks) {
    t += DT;
    d.step(DT, input.step({ ...zero, ...sticks }, d.handling, false, t, DT), null);
  }
  const forwardSpeed = () => -d.vel.z; // the test flies north (-z)
  const out = {},
    trace = [];

  // 1. full forward stick from a hover for 6 s
  for (let i = 1; i <= 6 * SEC; i++) {
    step({ pitch: 1 });
    if (i % 24 === 0) trace.push([t, forwardSpeed()]);
    if (i === 1 * SEC) out.v1 = forwardSpeed();
    if (i === 2 * SEC) out.v2 = forwardSpeed();
  }
  // 2. release: time and distance until below 0.2 m/s
  const releaseZ = d.pos.z;
  for (let i = 1; i <= 8 * SEC; i++) {
    step({});
    if (i % 24 === 0) trace.push([t, forwardSpeed()]);
    if (forwardSpeed() <= 0.2 && !out.stop) {
      out.stop = i * DT;
      out.distance = releaseZ - d.pos.z;
    }
  }
  // 3. half stick steady speed
  for (let i = 0; i < 6 * SEC; i++) step({ pitch: 0.5 });
  out.half = forwardSpeed();
  // 4. full yaw: time to turn 180°
  for (let i = 1; i <= 6 * SEC; i++) {
    step({ yaw: 1 });
    if (-d.yaw >= Math.PI) {
      out.turn = i * DT;
      break;
    }
  }
  // 5. climb, then descent, with the gimbal wheel held down the whole time
  d.reset(d.pos.clone().set(0, 20, 0), 0);
  d.armed = true;
  input.reset();
  t = 0;
  const g = { gimbal: 0 };
  for (let i = 1; i <= 7 * SEC; i++) {
    t += DT;
    const throttle = i <= 3 * SEC ? 1 : i <= 4 * SEC ? 0 : -1; // up 3 s, centre 1 s, down
    const cmd = input.step({ ...zero, throttle, wheel: -1 }, h, false, t, DT);
    d.step(DT, cmd, null);
    moveGimbal(g, d, cmd.wheel, DT);
    if (i === 0.5 * SEC) out.climb = d.vel.y;
    if (i === 4.5 * SEC) out.descent = -d.vel.y;
    if (!out.gimbal && g.gimbal <= -Math.PI / 3) out.gimbal = t;
  }
  return { out, trace };
}

// Simple coordinate search: for each parameter, try 13 values across its
// range and keep whichever brings the simulated metrics closest to the
// real ones (sum of squared relative errors). Only parameters that affect a
// metric you filled in are tried.
export function fit(h, target) {
  const ranges = {
    accel: [0.4, 1.4],
    brake: [0.4, 1.3],
    pitch: [0, 0.85],
    yawMax: [60, 240],
    lift: [0.5, 1.3],
    gSpeed: [15, 120],
  };
  const affects = {
    accel: ['v1', 'v2'],
    brake: ['distance', 'stop'],
    pitch: ['half'],
    yawMax: ['turn'],
    lift: ['climb', 'descent'],
    gSpeed: ['gimbal'],
  };
  const rounding = { gSpeed: 5, lift: 0.05, yawMax: 1 };
  function loss(params) {
    const { out } = bench(params);
    return Object.entries(target).reduce((sum, [k, v]) => sum + ((out[k] - v) / v) ** 2, 0);
  }
  let best = { ...h },
    error = loss(best);
  for (const [k, [lo, hi]] of Object.entries(ranges)) {
    if (!affects[k].some((metric) => target[metric])) continue;
    const step = rounding[k] || 0.01;
    for (let i = 0; i <= 12; i++) {
      const value = +(Math.round((lo + (i * (hi - lo)) / 12) / step) * step).toFixed(2);
      const trial = { ...best, [k]: value };
      const e = loss(trial);
      if (e < error) {
        best = trial;
        error = e;
      }
    }
  }
  return best;
}
