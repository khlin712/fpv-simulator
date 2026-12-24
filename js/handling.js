// Handling model for the DJI-style GPS modes (C / N / S), wind, and the
// tuning parameters shown in the 飛行手感實驗室 panel.
//
// Every constant here is a simulator estimate (DJI does not publish them).
// Units are SI except angles (degrees) and response times (milliseconds).

import { craft } from './craft.js';

export const defaults = {
  // --- stick curves (DJI modes): 0 = linear, higher = softer around centre
  pitch: 0.22,
  roll: 0.22,
  yaw: 0.32,
  throttle: 0.18,
  wheel: 0.2,

  // --- airframe and braking (DJI modes)
  accel: 1, // acceleration strength multiplier
  brake: 0.84, // braking strength when the stick is released
  reverse: 1, // braking strength when the stick is pushed the other way
  jerk: 52, // how fast the acceleration itself may change, m/s³
  attitude: 75, // attitude (tilt) response time constant, ms
  yawAccel: 620, // how fast yaw rate builds up, °/s²
  yawBrake: 830, // how fast yaw rate dies down, °/s²
  yawMax: 150, // S-mode full-stick yaw rate, °/s
  lift: 1, // climb / descent response multiplier
  drag: 1, // air drag multiplier (all modes)
  ground: 0.035, // extra thrust close to the ground (ground effect)

  // --- wind (all modes)
  wind: 0, // steady wind speed, m/s
  direction: 90, // direction the wind blows TO, degrees, north = 0
  gust: 0, // gust amplitude, m/s
  motor: 35, // motor / thrust response time constant, ms
  wash: 0, // prop-wash wobble when descending fast (A/M)

  // --- manual flight (A / M)
  pitchRate: 1,
  rollRate: 1,
  yawRate: 0.8,
  fpvThrottle: 0.1, // throttle expo
  pitchTrim: 0, // added to the base expo, per axis
  rollTrim: 0,
  yawTrim: 0,

  // --- input and video link (extra on top of the real hardware)
  filter: 10, // input smoothing time constant, ms
  control: 0, // control delay, ms
  video: 0, // video delay, ms
  jitter: 0, // delay variation, ms
  fps: 0, // video frame-rate cap, 0 = no cap

  // --- gimbal, camera and sound
  gSpeed: 60, // gimbal tilt speed at full wheel, °/s
  gSmooth: 95, // gimbal smoothing, ms
  gFollow: 40, // how quickly the camera follows the drone's yaw, ms
  compensation: 60, // max roll the stabiliser can cancel, degrees (estimate; covers every GPS-mode tilt)
  lens: 0, // barrel (-) / pincushion (+) distortion
  axis: 'diagonal', // which angle the FOV slider means
  aspect: 'auto',
  vibration: 0, // camera shake at full throttle, degrees
  exposure: 1,
  guide: false, // show heading / velocity / stop-prediction lines
  windAudio: 0.35,
  soundView: 'auto',
};

export const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
// Stick expo curve: e = 0 is linear, e = 1 is pure cubic.
export const curve = (x, e) => x * (1 - e + e * x * x);
// Move `current` toward `target` by at most `maxStep`.
export const approach = (current, target, maxStep) => current + clamp(target - current, -maxStep, maxStep);

const DEG = Math.PI / 180;
const G = 9.81;

// Wind velocity at point p and time t. Obstacles (boxes, tree trunks) cast a
// sheltered wake downwind of them, with some turbulence.
export function windAt(p, t, h, world) {
  if (!h.wind && !h.gust) return { x: 0, y: 0, z: 0 };
  const dirX = Math.sin(h.direction * DEG),
    dirZ = -Math.cos(h.direction * DEG);
  let wake = 0; // 0 = open air, 1 = right behind an obstacle
  function shelter(dx, dz, size, top) {
    const downwind = dx * dirX + dz * dirZ;
    const sideways = Math.abs(dx * dirZ - dz * dirX);
    if (downwind > 0 && downwind < size * 5 && p.y < top && sideways < size)
      wake = Math.max(wake, 1 - downwind / (size * 5));
  }
  for (const b of world?.boxes || []) {
    shelter(
      p.x - (b.min.x + b.max.x) / 2,
      p.z - (b.min.z + b.max.z) / 2,
      Math.max(b.max.x - b.min.x, b.max.z - b.min.z) / 2,
      b.max.y,
    );
  }
  for (const c of world?.cylinders || []) shelter(p.x - c.x, p.z - c.z, c.r + 1, c.y1);
  const phase = t * 1.6 + p.x * 0.08 + p.z * 0.12;
  const speed =
    (h.wind * (0.75 + 0.25 * Math.min(2, Math.max(0, p.y - (world?.ground?.(p.x, p.z) ?? 0)) / 10)) + // stronger higher up
      h.gust * (0.65 * Math.sin(phase) + 0.35 * Math.sin(phase * 2.63))) *
    (1 - 0.65 * wake);
  const eddy = (0.12 * wake * h.wind + 0.16 * h.gust) * Math.sin(phase * 4);
  return { x: speed * dirX + eddy * dirZ, y: eddy * 0.55, z: speed * dirZ - eddy * dirX };
}

// One GPS-mode physics step.
//   d: the Drone (uses d.handling, d.motion for internal state, d.wind)
//   s: shaped sticks, mode: MODES entry
// Sticks command a horizontal velocity and a climb rate. The flight
// controller tilts the drone to get there, limited by the max tilt, the
// jerk limit and the attitude / motor response times.
export function gpsStep(d, dt, s, mode) {
  const h = d.handling,
    vel = d.vel,
    state = d.motion;

  // --- yaw: rate builds up and dies down at limited angular acceleration
  const yawRateTarget = -s.yaw * (d.mode === 'S' && craft.id === 'neo2' ? h.yawMax : mode.yawRate) * DEG;
  const yawSlowing = (yawRateTarget - state.spin) * state.spin < 0;
  state.spin = approach(state.spin, yawRateTarget, dt * DEG * (yawSlowing ? h.yawBrake : h.yawAccel));
  d.yaw += state.spin * dt;
  const sinYaw = Math.sin(d.yaw),
    cosYaw = Math.cos(d.yaw);

  // --- target horizontal velocity (diagonal is not faster than straight)
  const speedScale = d.vmax / Math.max(1, Math.hypot(s.pitch, s.roll));
  let targetX = (cosYaw * s.roll - sinYaw * s.pitch) * speedScale,
    targetZ = (-sinYaw * s.roll - cosYaw * s.pitch) * speedScale;

  // --- position hold: once stopped with sticks centred, lock the spot
  // (so wind cannot push the drone away)
  const landed = d.pos.y <= d.rest + 0.02 && s.throttle <= 0.05;
  const sticksCentred = !s.pitch && !s.roll;
  if (!sticksCentred || landed) state.hold = false;
  else if (!state.hold && Math.hypot(vel.x, vel.z) < 0.12) {
    state.hold = true;
    state.x = d.pos.x;
    state.z = d.pos.z;
  }
  if (state.hold) {
    targetX = clamp(state.x - d.pos.x, -2, 2);
    targetZ = clamp(state.z - d.pos.z, -2, 2);
  }

  // --- accelerating vs braking: braking is when the change points against
  // the motion; pushing the stick the other way ("reverse") brakes harder
  const errX = targetX - vel.x,
    errZ = targetZ - vel.z;
  const reversing = targetX * vel.x + targetZ * vel.z < -0.01;
  d.braking = errX * vel.x + errZ * vel.z < -0.02;
  const gain = d.braking ? mode.brakeK : mode.accelK;
  const strength = d.braking ? (reversing ? h.reverse : h.brake) : h.accel;

  // --- air drag, relative to the wind, stronger sideways than forward
  const wind = d.wind;
  const airFwd = -(vel.x - wind.x) * sinYaw - (vel.z - wind.z) * cosYaw;
  const airSide = (vel.x - wind.x) * cosYaw - (vel.z - wind.z) * sinYaw;
  const drag = h.drag * craft.air;
  const dragFwd = drag * airFwd * (0.055 + 0.009 * Math.abs(airFwd)),
    dragSide = drag * airSide * (0.07 + 0.012 * Math.abs(airSide));
  const dragX = dragFwd * sinYaw - dragSide * cosYaw,
    dragZ = dragFwd * cosYaw + dragSide * sinYaw;

  // --- vertical: throttle commands a climb / descent rate
  // Flare for a flat-ground landing. Preserve partial stick precision and
  // full descent speed above the approach zone. This is simulator tuning.
  const height = Math.max(0, d.pos.y - d.rest);
  const descentLimit = Math.min(mode.vdown, 0.38 + height * 0.95);
  const climbTarget = Math.max(-descentLimit, s.throttle * (s.throttle >= 0 ? mode.vup : mode.vdown));
  state.windY += (wind.y - state.windY) * (1 - Math.exp(-dt * 3));
  const verticalDrag = (relative) => drag * relative * (0.1 + 0.022 * Math.abs(relative));
  const lift = clamp(G + 4 * (climbTarget - vel.y) * h.lift + verticalDrag(vel.y - state.windY), 3, craft.push - 2);

  // --- horizontal acceleration command, limited by the max tilt, then by jerk
  const tiltLimit = Math.tan(d.maxTilt * DEG) * lift;
  const k = Math.min(gain * strength, (tiltLimit * strength) / (Math.hypot(errX, errZ) || 1));
  const wantX = errX * k - dragX,
    wantZ = errZ * k - dragZ;
  const tiltCap = Math.min(1, tiltLimit / (Math.hypot(wantX, wantZ) || 1));
  const stepX = wantX * tiltCap - state.ax,
    stepZ = wantZ * tiltCap - state.az;
  const jerkCap = Math.min(1, (h.jerk * (mode.jerkK || 1) * dt) / (Math.hypot(stepX, stepZ) || 1));
  state.ax += stepX * jerkCap;
  state.az += stepZ * jerkCap;

  // --- attitude follows the commanded acceleration with a lag
  const follow = 1 - Math.exp((-dt * 1000) / (h.attitude * (mode.attitudeK || 1)));
  const accFwd = -state.ax * sinYaw - state.az * cosYaw,
    accRight = state.ax * cosYaw - state.az * sinYaw;
  d.tiltPitch += (-Math.atan2(accFwd, lift) - d.tiltPitch) * follow;
  d.tiltRoll += (-Math.atan2(accRight, Math.hypot(lift, accFwd)) - d.tiltRoll) * follow;
  if (landed) d.tiltPitch = d.tiltRoll = state.ax = state.az = 0;
  d.quat.setFromEuler(d.euler.set(d.tiltPitch, d.yaw, d.tiltRoll, 'YXZ'));

  // --- thrust along the body's up axis, with motor lag and ground effect
  const up = d.up.set(0, 1, 0).applyQuaternion(d.quat);
  const groundEffect = 1 + h.ground * Math.max(0, 1 - (d.pos.y - d.rest) / 0.6) ** 2;
  const thrustWanted = Math.min(craft.push, lift / up.y / groundEffect);
  state.thrust += (thrustWanted - state.thrust) * (1 - Math.exp((-dt * 1000) / h.motor));
  const thrust = state.thrust * groundEffect;
  vel.x += (up.x * thrust + (landed ? 0 : dragX)) * dt;
  vel.z += (up.z * thrust + (landed ? 0 : dragZ)) * dt;
  vel.y += (up.y * thrust - G - verticalDrag(vel.y - wind.y)) * dt;
  if (landed && s.throttle <= 0) vel.y = Math.min(0, vel.y);
  d.throttleOut = state.thrust / craft.push;
}
