import { craft } from './craft.js';
// Stick shaping, simulated control-link delay, camera optics and the gimbal.
import { clamp, curve, approach } from './handling.js';

export const keys = ['pitch', 'roll', 'yaw', 'throttle', 'wheel'];
export const zero = Object.fromEntries(keys.map((k) => [k, 0]));

// Map a raw axis to -1..1 using its calibrated centre and travel. The two
// halves are scaled separately, so a stick that reaches -0.8 one way and
// +0.9 the other still gives a full -1..1.
export function normalize(value, centre, min, max) {
  return clamp((value - centre) / Math.max(0.05, value < centre ? centre - min : max - centre), -1, 1);
}

// Apply the DJI-mode expo curves (A/M modes get their own expo later).
export function shape(sticks, h, acro) {
  const out = {};
  for (const k of keys) out[k] = acro && k !== 'wheel' ? sticks[k] : curve(sticks[k], h[k]);
  return out;
}

// Stick commands on their way to the drone: optional extra delay (with
// jitter) and smoothing. Commands are queued with a due time and never
// overtake each other, like packets on a real link.
export class Controls {
  constructor() {
    this.reset();
  }

  reset() {
    this.queue = [];
    this.filtered = { ...zero };
    this.last = zero;
  }

  copyFrom(source) {
    this.queue = source.queue.slice();
    this.filtered = { ...source.filtered };
    this.last = source.last;
  }

  // t: simulation time (s), dt: step (s). Returns the sticks the drone sees.
  step(sticks, h, acro, t, dt) {
    const target = shape(sticks, h, acro);
    if (h.control || h.jitter) {
      const delay = Math.max(0, h.control + h.jitter * Math.sin(t * 17)) / 1000;
      const due = Math.max(t + delay, this.queue.at(-1)?.due || 0);
      this.queue.push({ due, target });
      while (this.queue.length && this.queue[0].due <= t) this.last = this.queue.shift().target;
    } else this.last = target;
    const smoothing = h.filter ? 1 - Math.exp((-dt * 1000) / h.filter) : 1;
    for (const k of keys) {
      const v = this.filtered[k] + (this.last[k] - this.filtered[k]) * smoothing;
      this.filtered[k] = Math.abs(v) < 1e-5 ? 0 : v;
    }
    return { ...this.filtered };
  }
}

// Convert a field-of-view angle measured along one axis ('vertical',
// 'horizontal' or 'diagonal') into all three, for a given aspect ratio.
export function optics(angle, axis, aspect) {
  const span = { vertical: 1, horizontal: aspect, diagonal: Math.hypot(aspect, 1) };
  const halfHeight = Math.tan((angle * Math.PI) / 360) / span[axis];
  return Object.fromEntries(
    Object.entries(span).map(([k, n]) => [k, (360 / Math.PI) * Math.atan(n * halfHeight)]),
  );
}

const DEG = Math.PI / 180;

// Neo 2 gimbal (GPS modes only). g holds the gimbal state:
//   gimbal      commanded tilt (rad), -90°..+70°
//   destination auto-move target (rad) or null (set by the G key)
//   gRate       current tilt speed
//   camYaw      camera heading, lags the drone's yaw a little
//   compPitch / compRoll  how much the gimbal is cancelling the body tilt
export function moveGimbal(g, d, wheel, dt) {
  const h = d.handling;
  if (d.isAcro) return;
  if (Math.abs(wheel) > 0.01) g.destination = null; // the wheel cancels an auto-move
  if (g.destination != null) g.destination = Math.max(g.destination, craft.gimbal[0] * DEG);
  const auto = g.destination != null;
  const maxSpeed = h.gSpeed * DEG;
  const targetRate = auto ? clamp((g.destination - g.gimbal) * 7, -maxSpeed, maxSpeed) : wheel * maxSpeed;
  g.gRate =
    (g.gRate || 0) + (targetRate - (g.gRate || 0)) * (1 - Math.exp((-dt * 1000) / Math.max(1, h.gSmooth)));
  const prev = g.gimbal;
  g.gimbal = clamp(prev + g.gRate * dt, craft.gimbal[0] * DEG, craft.gimbal[1] * DEG);
  const arrived =
    (g.destination - prev) * (g.destination - g.gimbal) <= 0 || Math.abs(g.destination - g.gimbal) < 0.001;
  if (auto && arrived) {
    g.gimbal = g.destination;
    g.destination = null;
    g.gRate = 0;
  }
  const follow = 1 - Math.exp((-dt * 1000) / Math.max(h.gFollow, 1));
  g.camYaw = (g.camYaw ?? d.yaw) + (d.yaw - (g.camYaw ?? d.yaw)) * follow;
  // The gimbal and the electronic stabiliser hold the horizon from gyro data,
  // so they keep up with any tilt the drone can make (S-mode reversals reach
  // ~320°/s). A slower limit here swings the picture on quick left-right moves.
  g.compPitch = approach(g.compPitch || 0, clamp(g.gimbal - d.tiltPitch, -130 * DEG, 110 * DEG), dt * 1500 * DEG);
  g.compRoll = approach(
    g.compRoll || 0,
    // a one-axis gimbal (DJI FPV) lets the horizon tilt with the body
    craft.banks && !d.levelView ? 0 : clamp(-d.tiltRoll, -h.compensation * DEG, h.compensation * DEG),
    dt * 1500 * DEG,
  );
}
