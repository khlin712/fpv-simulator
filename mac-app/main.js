// Neo FPV 練習場 — Mac app shell.
// Serves the simulator from inside the app bundle on a private neo://
// scheme (ES modules do not load from file://) and lets the page use Web
// Serial for the DJI RC-N3.
const { app, BrowserWindow, protocol, net, session, dialog, powerSaveBlocker, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

const DJI_VENDOR_ID = 0x2ca3;
const WEB = path.join(__dirname, 'web');

// The RC-N3 is a USB serial device. Do not scan Bluetooth serial ports
// (that would also trigger a macOS Bluetooth permission prompt).
// Two players on one Wi-Fi find each other by their real local address (only
// sent to the other player's computer, by way of the meeting point).
app.commandLine.appendSwitch('disable-features', 'EnableBluetoothSerialPortProfileInSerialApi,WebRtcHideLocalIpsWithMdns');

protocol.registerSchemesAsPrivileged([
  { scheme: 'neo', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

// The port picker gives vendorId (a string), the permission check gives
// vendor_id (a number).
function isDji(device) {
  const id = device.vendorId ?? device.vendor_id;
  return Number(id) === DJI_VENDOR_ID || parseInt(id, 16) === DJI_VENDOR_ID;
}

// Ports worth offering: DJI ones, and only /dev/cu.* (macOS also lists each
// port as /dev/tty.*, which waits for a modem carrier and cannot be used).
function candidates(ports) {
  const dji = ports.filter(isDji);
  let list = dji.length ? dji : ports;
  const callout = list.filter((p) => !/^tty\./.test(p.portName || ''));
  if (callout.length) list = callout;
  return list.sort((a, b) => String(a.portName).localeCompare(String(b.portName)));
}

// ---------------------------------------------------------------- auto connect
// The RC-N3 shows up as two ports and only one of them sends stick data.
// The app connects by itself: it tries the port that worked last time, and
// if no stick data arrives it switches to the other one. It also reconnects
// after the cable is unplugged and plugged back in. Pressing 中斷 stops this
// until 連接 RC-N3 is pressed again.
const prefsFile = () => path.join(app.getPath('userData'), 'remote.json');
let prefs = {};
const auto = { pending: false, attempt: 0, waited: 0, tried: null, busyUntil: 0 };

function loadPrefs() {
  try {
    prefs = JSON.parse(fs.readFileSync(prefsFile(), 'utf8'));
  } catch {
    prefs = {};
  }
}
function savePrefs() {
  try {
    fs.writeFileSync(prefsFile(), JSON.stringify(prefs));
  } catch {}
}
function remotePlugged() {
  try {
    return fs.readdirSync('/dev').some((n) => n.startsWith('cu.usbmodem'));
  } catch {
    return false;
  }
}
function autoChoice(ports) {
  const list = candidates(ports);
  if (!list.length) return null;
  let start = list.findIndex((p) => p.portName === prefs.portName);
  if (start < 0) start = 0;
  return list[(start + auto.attempt) % list.length];
}

async function autoConnectTick(win) {
  if (win.isDestroyed() || Date.now() < auto.busyUntil) return;
  const wc = win.webContents;
  let state;
  try {
    state = await wc.executeJavaScript(
      `(() => { const r = window.sim && window.sim.rc; if (!r) return null;
        return { connected: r.connected, live: r.live, manualOff: !!window.__neoManualOff }; })()`,
    );
  } catch {
    return;
  }
  if (!state || state.manualOff) return;
  if (state.live) {
    auto.waited = 0;
    if (auto.tried && prefs.portName !== auto.tried) {
      prefs.portName = auto.tried;
      savePrefs();
    }
    return;
  }
  if (state.connected) {
    // port is open but no stick data: give it ~5 s, then try the other port
    if (++auto.waited >= 2) {
      auto.waited = 0;
      // If the page opened a port by itself (auto.tried unknown), go back to
      // the port that worked last time; otherwise move on to the next port.
      if (auto.tried) auto.attempt++;
      else auto.attempt = 0;
      auto.tried = null;
      auto.busyUntil = Date.now() + 1500;
      wc.executeJavaScript(`window.sim.rc.disconnect()`).catch(() => {});
    }
    return;
  }
  if (!remotePlugged()) return;
  auto.pending = true;
  auto.busyUntil = Date.now() + 5000;
  // a click with a user gesture, so the page runs its normal connect flow
  // (status message, centre calibration)
  wc.executeJavaScript(`document.getElementById('rcConnect').click()`, true).catch(() => {});
}

// 連接 RC-N3 pressed by the user: let them pick which of the remote's ports
async function pickPort(win, ports) {
  const list = candidates(ports);
  if (!list.length) {
    await dialog.showMessageBox(win, {
      type: 'warning',
      message: '找不到 DJI 遙控器',
      detail: '請用 USB-C 線接上 RC-N3（遙控器底部的孔），開機後再按一次「連接 RC-N3」。',
    });
    return '';
  }
  if (list.length === 1) {
    auto.tried = list[0].portName;
    return list[0].portId;
  }
  const labels = list.map((p) => `${p.displayName || 'DJI'}（${p.portName}）`);
  const { response } = await dialog.showMessageBox(win, {
    type: 'question',
    message: '選擇遙控器連接埠',
    detail: 'RC-N3 會出現兩個連接埠。先選第一個；如果搖桿沒有反應，按「中斷」後再連一次，改選另一個。',
    buttons: [...labels, '取消'],
    cancelId: labels.length,
    defaultId: 0,
  });
  if (response >= list.length) return '';
  auto.tried = list[response].portName;
  return list[response].portId;
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#000000',
    title: 'Neo FPV 練習場',
    webPreferences: {
      autoplayPolicy: 'no-user-gesture-required', // motor sound without clicking first
      backgroundThrottling: true,
      spellcheck: false,
    },
  });
  win.loadURL('neo://app/index.html');

  // remember when the user presses 中斷 / 連接 themselves
  win.webContents.on('did-finish-load', () => {
    win.webContents
      .executeJavaScript(
        `document.getElementById('rcDisconnect')?.addEventListener('click', (e) => { if (e.isTrusted) window.__neoManualOff = true; });
         document.getElementById('rcConnect')?.addEventListener('click', () => { window.__neoManualOff = false; });`,
      )
      .catch(() => {});
  });
  const timer = setInterval(() => autoConnectTick(win), 2500);
  win.on('closed', () => clearInterval(timer));

  // keep the screen awake while flying
  const blocker = powerSaveBlocker.start('prevent-display-sleep');
  win.on('closed', () => powerSaveBlocker.stop(blocker));

  // links (for example to GitHub in the notes) open in the normal browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('neo://')) {
      e.preventDefault();
      if (/^https?:/.test(url)) shell.openExternal(url);
    }
  });
  return win;
}

app.whenReady().then(() => {
  loadPrefs();
  protocol.handle('neo', (request) => {
    let file = decodeURIComponent(new URL(request.url).pathname);
    if (file === '/' || file === '') file = '/index.html';
    const full = path.normalize(path.join(WEB, file));
    if (!full.startsWith(WEB + path.sep)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(full).toString());
  });

  const ses = session.defaultSession;
  // Web Serial: only the simulator page, only DJI devices
  ses.setPermissionCheckHandler((wc, permission, origin) => permission === 'serial' ? origin.startsWith('neo://') : true);
  ses.setDevicePermissionHandler(
    (details) =>
      details.deviceType === 'serial' && String(details.origin || '').startsWith('neo://') && isDji(details.device),
  );
  ses.on('select-serial-port', (event, ports, webContents, callback) => {
    event.preventDefault();
    if (auto.pending) {
      auto.pending = false;
      const port = autoChoice(ports);
      auto.tried = port ? port.portName : null;
      callback(port ? port.portId : '');
      return;
    }
    const win = BrowserWindow.fromWebContents(webContents);
    auto.busyUntil = Date.now() + 60000; // no auto attempts while the dialog is open
    pickPort(win, ports)
      .then(callback, () => callback(''))
      .finally(() => (auto.busyUntil = Date.now() + 3000));
  });

  createWindow();
  app.on('activate', () => {
    if (!BrowserWindow.getAllWindows().length) createWindow();
  });
});

app.on('window-all-closed', () => app.quit());
