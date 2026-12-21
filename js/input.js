import { normalize } from './controls.js';
// Combines the DJI remote, any Gamepad-API controller and the keyboard into
// one set of sticks: {throttle, yaw, pitch, roll, wheel} in -1..1.

export class Input {
  constructor(rc, settings) {
    this.rc = rc;
    this.settings = settings; // {stickMode, invert:{throttle,yaw,pitch,roll}, deadzone}
    this.keys = new Set();
    this.source = '鍵盤';
    addEventListener('keydown', (e) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target.closest?.('#lab,#buttonPanel')
      )
        return;
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
  }

  _fromSticks(lx, ly, rx, ry, wheel) {
    const mode = this.settings.stickMode;
    let s;
    if (mode === 1) s = { throttle: ry, yaw: lx, pitch: ly, roll: rx };
    else s = { throttle: ly, yaw: lx, pitch: ry, roll: rx };
    this.raw = { ...s, wheel };
    for (const k of ['throttle', 'yaw', 'pitch', 'roll']) {
      const dz = this.settings.zones?.[k] ?? this.settings.deadzone;
      let v = Math.max(-1, Math.min(1, s[k]));
      if (this.settings.invert[k]) v = -v;
      if (Math.abs(v) < dz) v = 0;
      else v = (Math.sign(v) * (Math.abs(v) - dz)) / (1 - dz);
      s[k] = v;
    }
    s.wheel = Math.abs(wheel) < (this.settings.zones?.wheel ?? 0.02) ? 0 : wheel;
    return s;
  }

  read() {
    if (this.rc.live) {
      const a = this.rc.axes;
      const c = this.settings.rcCenter || { lx: 0, ly: 0, rx: 0, ry: 0 };
      this.source = 'RC-N3';
      const axis = (k) =>
        normalize(a[k], c[k] || 0, this.settings.range?.[k]?.min ?? -1, this.settings.range?.[k]?.max ?? 1);
      return this._fromSticks(...['lx', 'ly', 'rx', 'ry', 'wheel'].map(axis));
    }
    if (this.rc.everLive) {
      // the remote was working and dropped out: hold the sticks neutral
      // (the game pauses) instead of silently switching to the keyboard
      this.source = '遙控器斷線';
      return { throttle: 0, yaw: 0, pitch: 0, roll: 0, wheel: 0 };
    }
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) {
      if (!p || p.axes.length < 4) continue;
      const moved = p.axes.some((v) => Math.abs(v) > 0.05);
      if (!moved && this.source !== '手把') continue;
      this.source = '手把';
      return this._fromSticks(p.axes[0], -p.axes[1], p.axes[2], -p.axes[3], 0);
    }
    this.source = '鍵盤';
    this.raw = null;
    const k = (c) => (this.keys.has(c) ? 1 : 0);
    return {
      throttle: k('KeyW') - k('KeyS'),
      yaw: k('KeyD') - k('KeyA'),
      pitch: k('ArrowUp') - k('ArrowDown'),
      roll: k('ArrowRight') - k('ArrowLeft'),
      wheel: k('KeyE') - k('KeyQ'),
    };
  }
}
