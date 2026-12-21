import { buttonWord } from './remote-buttons.js';
// DJI RC-N1 / RC-N2 / RC-N3 over Web Serial.
// Protocol (from the open-source DJI_RCNx_for_drone_simulators project):
//   - open the "C5" / "DJI USB VCOM For Protocol" port at 921600 baud
//   - send a fixed query packet; the remote answers with a 38-byte packet
//   - stick values are uint16 little-endian, 364..1684, centre 1024 (±660)
//       offset 13: right stick X (roll)     offset 16: right stick Y (pitch)
//       offset 19: left stick Y (throttle)  offset 22: left stick X (yaw)
//       offset 25: gimbal wheel
//   - send the query again after every answer (and on a 25 ms watchdog)

const DJI_VENDOR_ID = 0x2ca3;
const BAUD = 921600;
const PING = new Uint8Array([0x55, 0x0d, 0x04, 0x33, 0x0a, 0x06, 0xeb, 0x34, 0x40, 0x06, 0x01, 0x74, 0x24]);
// Read-only button status request. Do not issue flight or configuration commands.
const BUTTON_QUERY = new Uint8Array([
  0x55, 0x0d, 0x04, 0x33, 0x0a, 0x06, 0xeb, 0x34, 0x40, 0x06, 0x27, 0x40, 0x60,
]);
const CENTER = 1024;
const SPAN = 660;

export class DjiRemote {
  constructor() {
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.connected = false;
    this.raw = { rx: 0, ry: 0, ly: 0, lx: 0, wheel: 0 }; // -660..660
    this.lastPacketAt = -Infinity;
    this.packetCount = 0;
    this.hz = 0;
    this._hzCount = 0;
    this._hzT = performance.now();
    this.buttonPoll = -Infinity;
    this.lastButtonsAt = -Infinity;
    this.onButtons = () => {};
    this.onStatus = () => {};
  }

  static supported() {
    return 'serial' in navigator;
  }

  // Normalised -1..1 values (stick up / right = positive)
  get axes() {
    const n = (v) => Math.max(-1, Math.min(1, v / SPAN));
    return {
      rx: n(this.raw.rx),
      ry: n(this.raw.ry),
      ly: n(this.raw.ly),
      lx: n(this.raw.lx),
      wheel: n(this.raw.wheel),
    };
  }

  get live() {
    return this.connected && performance.now() - this.lastPacketAt < 300;
  }

  // connect / autoConnect / disconnect run one at a time: an auto-connect
  // and a click must never open two ports at once.
  _serial(fn) {
    const run = (this._queue || Promise.resolve()).then(fn, fn);
    this._queue = run.catch(() => {});
    return run;
  }

  connect() {
    return this._serial(() => this._connect());
  }

  async _connect() {
    if (!DjiRemote.supported()) throw new Error('這個瀏覽器不支援 Web Serial，請用桌面版 Chrome 或 Edge。');
    let port;
    try {
      port = await navigator.serial.requestPort({ filters: [{ usbVendorId: DJI_VENDOR_ID }] });
    } catch (e) {
      throw new Error('沒有選擇連接埠。');
    }
    try {
      await this._open(port);
    } catch (first) {
      // The remote shows up as two ports and only one may open (or the
      // picked one is busy). Try the other DJI ports we are allowed to use.
      const others = (await navigator.serial.getPorts()).filter(
        (p) => p !== port && p.getInfo().usbVendorId === DJI_VENDOR_ID,
      );
      for (const other of others) {
        try {
          await this._open(other);
          return;
        } catch {}
      }
      throw first;
    }
  }

  // Reconnect to a port the user already granted earlier (no picker needed)
  autoConnect() {
    return this._serial(() => this._autoConnect());
  }

  async _autoConnect() {
    if (!DjiRemote.supported()) return false;
    const ports = await navigator.serial.getPorts();
    const saved = localStorage.getItem('rcPortIndex');
    const dji = ports.filter((p) => p.getInfo().usbVendorId === DJI_VENDOR_ID);
    if (!dji.length) return false;
    const port = dji[Number(saved) || 0] || dji[0];
    try {
      await this._open(port);
      return true;
    } catch {
      return false;
    }
  }

  async _open(port) {
    await this._disconnect();
    try {
      await port.open({ baudRate: BAUD, bufferSize: 4096 });
      (this._openPorts ||= new Set()).add(port);
    } catch (e) {
      // Usually another program already has the port open
      throw new Error(
        '無法開啟遙控器連接埠，通常是被其他程式佔用了。請關掉：Chrome 裡開著的練習場網頁、FPV Festival、或另一個開著的練習場 App。' +
          '還是不行就拔掉 USB 線、遙控器關機再開機，重新接上後再按「連接 RC-N3」。（' + e.message + '）',
      );
    }
    this.port = port;
    this.writer = port.writable.getWriter();
    this.connected = true;
    this.onStatus('connected');
    navigator.serial.getPorts().then((ports) => {
      const dji = ports.filter((p) => p.getInfo().usbVendorId === DJI_VENDOR_ID);
      const i = dji.indexOf(port);
      if (i >= 0) localStorage.setItem('rcPortIndex', String(i));
    });
    this._ping();
    this._watchdog = setInterval(() => {
      if (performance.now() - this.lastPacketAt > 25) this._ping();
    }, 25);
    this._loopDone = this._readLoop(port, ++this._gen);
  }

  // Called when the user presses 中斷 (and before opening a port). An
  // intentional disconnect may fall back to the keyboard; an unplugged
  // cable does not come through here, so the game pauses instead.
  disconnect() {
    return this._serial(() => this._disconnect());
  }

  async _disconnect() {
    this._gen = (this._gen || 0) + 1; // stops the read loop of the old port
    clearInterval(this._watchdog);
    this.connected = false;
    this.buttonPoll = this.lastButtonsAt = -Infinity;
    this.lastPacketAt = -Infinity;
    this.everLive = false;
    try {
      if (this.reader) await this.reader.cancel();
    } catch {}
    try {
      if (this.reader) this.reader.releaseLock();
    } catch {}
    try {
      if (this.writer) this.writer.releaseLock();
    } catch {}
    // let the read loop release its lock before closing, or close() fails
    // and the port stays busy until the app quits
    if (this._loopDone) await Promise.race([this._loopDone, new Promise((r) => setTimeout(r, 600))]);
    this._loopDone = null;
    for (const p of [...(this._openPorts || [])]) {
      try {
        await p.close();
        this._openPorts.delete(p);
      } catch (e) {
        console.warn('serial close failed', e);
      }
    }
    this.reader = this.writer = this.port = null;
    this.raw = { rx: 0, ry: 0, ly: 0, lx: 0, wheel: 0 };
    this.onStatus('disconnected');
  }

  _ping() {
    if (!this.writer) return;
    const now = performance.now();
    this.writer.write(PING).catch(() => {});
    // Keep stick requests independent if a firmware ignores 0x27.
    if (now - this.buttonPoll >= 25) {
      this.buttonPoll = now;
      this.writer.write(BUTTON_QUERY).catch(() => {});
    }
  }

  async _readLoop(port, gen) {
    let buf = new Uint8Array(0);
    while (this._gen === gen && port.readable && this.connected) {
      const reader = port.readable.getReader();
      this.reader = reader;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          if (!value) continue;
          const merged = new Uint8Array(buf.length + value.length);
          merged.set(buf);
          merged.set(value, buf.length);
          buf = this._consume(merged);
        }
      } catch (e) {
        // device unplugged or read error (not our own cancel)
        if (this._gen === gen) {
          this.connected = false;
          this.onStatus('error', e);
        }
      } finally {
        try {
          reader.releaseLock();
        } catch {}
        if (this.reader === reader) this.reader = null;
      }
    }
  }

  _consume(buf) {
    let i = 0;
    while (i < buf.length) {
      if (buf[i] !== 0x55) {
        i++;
        continue;
      }
      if (buf.length - i < 3) break;
      const len = (buf[i + 1] | (buf[i + 2] << 8)) & 0x03ff;
      if (len < 6 || len > 120) {
        i++;
        continue;
      }
      if (buf.length - i < len) break;
      const packet = buf.subarray(i, i + len);
      if (len === 38) {
        this._handle(packet);
        this._ping();
      } else if (len === 58) {
        const word = buttonWord(packet);
        if (word !== null) {
          this.lastButtonsAt = performance.now();
          // UI errors must not terminate the stick read loop.
          try {
            this.onButtons(word, this.lastButtonsAt);
          } catch (e) {
            console.error('Controller action failed', e);
          }
        }
      }
      i += len;
    }
    return buf.slice(i);
  }

  _handle(p) {
    const u16 = (o) => p[o] | (p[o + 1] << 8);
    const v = (o) => Math.max(-SPAN, Math.min(SPAN, u16(o) - CENTER));
    this.raw = { rx: v(13), ry: v(16), ly: v(19), lx: v(22), wheel: v(25) };
    this.lastPacketAt = performance.now();
    this.everLive = true; // once the remote has worked, never fall back to the keyboard
    this.packetCount++;
    this._hzCount++;
    const now = performance.now();
    if (now - this._hzT >= 1000) {
      this.hz = Math.round((this._hzCount * 1000) / (now - this._hzT));
      this._hzCount = 0;
      this._hzT = now;
    }
  }
}
