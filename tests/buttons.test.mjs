import test from 'node:test';
import assert from 'node:assert/strict';
import { DjiRemote } from '../js/rc.js';
import { decode, defaults, loadRemoteMap, packetCRC, RemoteButtons } from '../js/remote-buttons.js';
import { Drone } from '../js/physics.js';
import { FlightAssist } from '../js/sim-return.js';
import { zero } from '../js/controls.js';

function sample(n, word) {
  const f = new Uint8Array(n);
  f.set([0x55, n, 4, 0, 6, 10, 0xeb, 0x34, 0x80, 6, n === 58 ? 39 : 1]);
  if (n === 58) {
    f[28] = word >> 8;
    f[29] = word & 255;
  } else for (const i of [13, 16, 19, 22, 25]) f[i + 1] = 4;
  const crc = packetCRC(f.subarray(0, n - 2));
  f[n - 2] = crc & 255;
  f[n - 1] = crc >> 8;
  return f;
}
test('serial parser separates fragmented sticks and validated buttons; no polling feedback loop', () => {
  const rc = new DjiRemote(),
    log = [],
    writes = [];
  rc.onButtons = (v) => log.push(v);
  rc.writer = {
    write: (p) => {
      writes.push(Buffer.from(p).toString('hex'));
      return Promise.resolve();
    },
  };
  const corrupt = sample(58, 0x1080);
  corrupt[29] = 0;
  const all = Buffer.concat([sample(38), sample(58, 0x2082), corrupt, sample(58, 0x2060)]);
  let rest = new Uint8Array();
  for (let i = 0; i < all.length; i += 7) rest = rc._consume(Buffer.concat([rest, all.subarray(i, i + 7)]));
  assert.equal(rc.packetCount, 1);
  assert.deepEqual(log, [0x2082, 0x2060]);
  assert.deepEqual(writes, ['550d04330a06eb344006017424', '550d04330a06eb344006274060']);
});
test('all four signals in all three modes and partial shutter', () => {
  for (const [raw, m] of [
    [0, 'S'],
    [1, 'N'],
    [2, 'C'],
  ]) {
    const { keys, mode } = decode((raw << 12) | 0xe6);
    assert.equal(mode, m);
    assert.ok(Object.values(keys).every(Boolean));
  }
  assert.equal(decode(0x20).keys.shutter, false);
  assert.equal(decode(0x2000, true).mode, 'S');
});
test('hold, release, loss, reconnect and panel never double fire', () => {
  const b = new RemoteButtons(),
    events = [];
  function send(t, word, enable = true) {
    const { keys, mode } = decode(word);
    events.push(...b.feed(keys, mode, t, defaults, enable));
  }
  send(0, 2);
  send(100, 2);
  send(120, 0);
  send(150, 2);
  send(180, 0);
  send(200, 128);
  for (let i = 300; i <= 1300; i += 100) send(i, 128);
  send(1310, 0);
  send(1320, 2, false);
  send(1330, 0);
  send(1340, 2);
  send(2000, 0);
  send(2020, 4);
  send(2030, 0);
  assert.deepEqual(events, ['selectorS', 'gimbal', 'brake', 'home', 'camera']);
});
test('return from multiple headings ends at H, with no motor cut in air', () => {
  for (const mode of ['S', 'N', 'C']) {
    const d = new Drone(),
      a = new FlightAssist();
    d.setMode(mode);
    d.reset(d.pos.clone().set(-12, 6, 18), 1.85);
    d.armed = true;
    d.vel.z = 3;
    a.home(d);
    for (let i = 0; i < 240 * 120 && d.armed; i++) d.step(1 / 240, a.step(d, zero), null);
    assert.ok(!d.armed && !d.crashed && d.onGround && Math.hypot(d.pos.x, d.pos.z) < 0.5, mode);
  }
});
test('brake cancels landing and waits for neutral, then sticks can override return', () => {
  const d = new Drone(),
    a = new FlightAssist();
  d.pos.y = 8;
  d.armed = true;
  d.onGround = false;
  d.landing = true;
  a.brake(d);
  assert.equal(d.landing, false);
  assert.equal(a.step(d, { ...zero, pitch: 1 }).pitch, 0);
  a.home(d);
  a.step(d, zero);
  assert.equal(a.step(d, { ...zero, pitch: 0.5 }).pitch, 0.5);
  assert.equal(a.phase, '');
});

test('shutter switches view once per full press and migrates old defaults only once', () => {
  const settings = { remoteMap: { shutter: 'shutter', shutterHold: 'shutter', fn: 'pause' } };
  loadRemoteMap(settings);
  assert.deepEqual(settings.remoteMap, { ...defaults, fn: 'pause' });
  const buttons = new RemoteButtons();
  const events = [0, 32, 96, 96, 96, 96, 96, 32, 0, 96, 0].flatMap((word, i) =>
    buttons.feed(decode(word).keys, null, i * 200, settings.remoteMap),
  );
  assert.deepEqual(events, ['view', 'view']);
  settings.remoteMap.shutter = 'shutter';
  loadRemoteMap(settings);
  assert.equal(settings.remoteMap.shutter, 'shutter');
});
