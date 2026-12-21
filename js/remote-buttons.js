// RC-N series 0x06/0x27 telemetry. Reference layouts:
// github.com/gladiusxosmium/DJI-RC-N3-Joystick_MACOS/blob/main/dji_rcn3_gui.py
// github.com/iTzFrancesco/dji-rcn1c-flight-deck/blob/main/docs/protocollo-rcn1c.md
export const masks = { fn: 0x02, camera: 0x04, shutter: 0x60, rth: 0x80 };
export const names = { fn: 'Fn 自訂鍵', camera: '切換鍵', shutter: '快門鍵', rth: '返航鍵' };
export const defaults = {
  fn: 'gimbal',
  fnHold: 'view',
  camera: 'camera',
  cameraHold: 'hud',
  shutter: 'view',
  shutterHold: 'view',
  rth: 'brake',
  rthHold: 'home',
};
export function loadRemoteMap(settings) {
  const map = { ...defaults, ...settings.remoteMap };
  if (!settings.shutterViewMigrated) {
    for (const key of ['shutter', 'shutterHold']) {
      if (map[key] === 'shutter') map[key] = 'view';
    }
    settings.shutterViewMigrated = true;
  }
  settings.remoteMap = map;
}
export const actions = {
  off: '不使用',
  gimbal: '回正／俯拍',
  view: '切換視角',
  camera: '拍照／錄影',
  shutter: '快門／錄影',
  brake: '煞車懸停',
  home: '模擬返航／取消',
  land: '輔助降落／取消',
  pause: '暫停／繼續',
  rewind: '回溯 5 秒',
  restart: '重新練習',
  hud: '切換儀表',
  trail: '切換軌跡',
  modeC: 'C 平穩',
  modeN: 'N 一般',
  modeS: 'S 運動',
};
export function packetCRC(bytes) {
  let crc = 0x3692;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0x8408 : crc >>> 1;
  }
  return crc;
}
export function buttonWord(packet) {
  if (packet.length !== 58 || packet[9] !== 6 || packet[10] !== 0x27) return null;
  if (packetCRC(packet.subarray(0, 56)) !== (packet[56] | (packet[57] << 8))) return null;
  return (packet[28] << 8) | packet[29];
}
export function decode(word, reverse = false) {
  const keys = {};
  for (const [k, mask] of Object.entries(masks)) keys[k] = (word & mask) === mask;
  return { keys, mode: (reverse ? ['C', 'N', 'S'] : ['S', 'N', 'C'])[(word >> 12) & 3] ?? null };
}

// Use packet times, not frame rate. A held key at connect must be released
// before it can fire. A lost link must never synthesize a long press.
export class RemoteButtons {
  constructor() {
    this.reset();
  }
  reset() {
    this.last = -Infinity;
    this.mode = null;
    this.pending = null;
    this.held = {};
    this.down = {};
  }
  feed(keys, mode, now, map, enabled = true) {
    const events = [];
    if (now - this.last > 300) this.reset();
    const first = this.last === -Infinity;
    this.last = now;
    if (mode !== this.pending) {
      this.pending = mode;
      this.since = now;
    }
    if (mode && mode !== this.mode && now - this.since >= 65) {
      this.mode = mode;
      if (enabled) events.push('selector' + mode);
    }
    for (const k in keys) {
      const pressed = !!keys[k],
        short = map[k] || 'off',
        long = map[k + 'Hold'] || 'off';
      if (!enabled || first) {
        delete this.held[k];
        this.down[k] = pressed;
        continue;
      }
      if (pressed && !this.down[k]) {
        const immediate = short === 'brake' || short === long || long === 'off';
        this.held[k] = { start: now, immediate, done: false };
        if (immediate && short !== 'off') events.push(short);
      }
      const hold = this.held[k];
      if (hold && !hold.done && now - hold.start >= 800 && long !== 'off' && short !== long) {
        events.push(long);
        hold.done = true;
      }
      if (!pressed && hold) {
        if (!hold.done && !hold.immediate && short !== 'off') events.push(short);
        delete this.held[k];
      }
      this.down[k] = pressed;
    }
    return events;
  }
}
