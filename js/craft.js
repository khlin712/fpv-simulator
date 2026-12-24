// The two aircraft that can be flown. Speeds and climb / descent rates are
// DJI's published figures (dji.com/neo-2/specs, dji.com/support/product/dji-fpv);
// everything listed in a mode's `est` is an estimate.
export const CRAFTS = {
  neo2: {
    name: 'DJI Neo 2',
    sub: '航拍 · 151 g',
    radius: 0.13,
    gimbal: [-90, 70], // degrees
    banks: false, // the picture stays level when the body rolls
    air: 1, // drag for its weight, compared with the Neo 2
    push: 20, // most thrust in the GPS modes, m/s²
    tiltCap: 55,
    acro: { dragLin: 0.25, dragQuad: 0.035 },
    manual: 16, // rough level top speed in A / M (estimate)
    tone: 1, // pitch of the motors
    own: { fov: 100, uptilt: 20, rate: 500, expo: 0.45, twr: 3.5 },
    modes: {
      C: { label: 'C 平穩', vmax: 3, vup: 0.5, vdown: 0.5, yawRate: 30, maxTilt: 12, accelK: 1.6, brakeK: 2.0, est: ['vmax', 'yawRate', 'maxTilt', 'accelK', 'brakeK'] },
      N: { label: 'N 一般', vmax: 8, vup: 3, vdown: 3, yawRate: 90, maxTilt: 25, accelK: 2.2, brakeK: 2.6, est: ['yawRate', 'maxTilt', 'accelK', 'brakeK'] },
      // Sport reacts more directly: the acceleration builds up 1.2× faster
      // (multiplier on the lab's 加速度變化).
      S: { label: 'S 運動', vmax: 12, vup: 5, vdown: 3, yawRate: 150, maxTilt: 40, accelK: 4.0, brakeK: 3.8, jerkK: 1.2, est: ['yawRate', 'maxTilt', 'accelK', 'brakeK'] },
    },
  },
  // DJI FPV (2021). Official: 795 g, 245 mm between motors, tilt up to 60°,
  // one-axis (pitch) gimbal -65°..70°, 39 m/s in M mode.
  fpv: {
    name: 'DJI FPV',
    sub: '競速 · 795 g',
    radius: 0.17,
    gimbal: [-65, 70],
    banks: true, // one-axis gimbal: the horizon tilts with the body
    air: 0.5,
    push: 30,
    tiltCap: 60,
    acro: { dragLin: 0.1, dragQuad: 0.0157 }, // level top speed 39 m/s at thrust-to-weight 3
    manual: 39,
    tone: 0.72,
    own: { fov: 120, uptilt: 25, rate: 600, expo: 0.45, twr: 3 },
    modes: {
      C: { label: 'N 一般', vmax: 15, vup: 8, vdown: 7, yawRate: 100, maxTilt: 35, accelK: 2, brakeK: 2.2, est: ['yawRate', 'maxTilt', 'accelK', 'brakeK'] },
      N: { label: 'N 一般', vmax: 15, vup: 8, vdown: 7, yawRate: 100, maxTilt: 35, accelK: 2, brakeK: 2.2, est: ['yawRate', 'maxTilt', 'accelK', 'brakeK'] },
      S: { label: 'S 運動', vmax: 27, vup: 15, vdown: 10, yawRate: 180, maxTilt: 60, accelK: 3, brakeK: 3, jerkK: 1.4, est: ['yawRate', 'accelK', 'brakeK'] },
    },
  },
};

// The aircraft in use. Every Drone (also the ones that only predict a stopping
// point) flies this one.
export const craft = { id: 'neo2', ...CRAFTS.neo2 };
export const MODES = {
  C: {},
  N: {},
  S: {},
  // A (Angle) and M (Manual / Acro): FPV flight-controller modes
  A: { label: 'A 自穩', acro: true, angle: true, maxAngle: 45 },
  M: { label: 'M 手動', acro: true },
};
export function chooseCraft(id) {
  if (!CRAFTS[id]) id = 'neo2';
  Object.assign(craft, CRAFTS[id], { id });
  for (const m of ['C', 'N', 'S']) {
    for (const k of Object.keys(MODES[m])) delete MODES[m][k];
    Object.assign(MODES[m], craft.modes[m]);
  }
}
chooseCraft('neo2');
