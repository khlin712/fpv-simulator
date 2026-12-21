import { loadRemoteMap, actions, defaults, names, decode, RemoteButtons } from './remote-buttons.js';

export function remotePanel({ rc, settings, save, dispatch, panel }) {
  const box = document.getElementById('buttonPanel');
  const $ = (id) => document.getElementById(id);
  const serial = new RemoteButtons(),
    padKeys = new RemoteButtons();
  let raw = null,
    latest = '',
    lastPad = '',
    next = 0;
  loadRemoteMap(settings);
  settings.padMaps ??= {};
  settings.syncSwitch ??= true;
  box.innerHTML = `<summary>遙控器按鍵與撥桿</summary>
 <div id="btnState" role="status"></div>
 <div id="keyLamps">${Object.keys(names)
   .map(
     (k) =>
       `<span id="btn-${k}">${k === 'rth' ? '煞車' : k === 'fn' ? 'Fn' : k === 'camera' ? '切換' : '快門'}</span>`,
   )
   .join('')}</div>
 <label><input id="syncSwitch" type="checkbox"> 依實體撥桿切換 C／N／S</label>
 <div class="row"><label><input id="reverseSwitch" type="checkbox"> 對調 C 和 S</label><button id="syncNow">套用目前檔位</button></div>
 <div class="note">面板開啟時可測按鍵，不執行飛行動作。撥桿停穩後切換模式，進入 A／M 後請用「套用目前檔位」回到 DJI 模式。</div>
 <div id="buttonRows"></div>
 <div class="row"><button id="resetKeys">還原按鍵預設</button></div>
 <div class="note">長按為 0.8 秒。預設按下煞車鍵立即制動，長按模擬返航。先回中再推桿或再按煞車即可接管。返航沿直線飛回 H 點，沒有自動避障。A／M 模式的煞車鍵改為暫停。</div>
 <div class="note">快門鍵預設循環切換第一人稱、跟隨與地面目視。若要拍攝，可將任一按鍵設為「快門／錄影」。拍攝目前模擬視角，不含儀表與聲音。停止錄影後可在下方儲存，重新整理將清除未儲存的檔案。電源鍵保留原硬體功能。</div>
 <div id="captures"></div>
 <details><summary>USB 手把／FPV 遙控器</summary><div class="note">未連接序列埠時，按一下手把按鍵。只有瀏覽器提供的按鍵才可指派。</div><div id="padState"></div><div id="padRows"></div></details>`;
  function rows(el, labels, map) {
    el.replaceChildren();
    const row = document.createElement('div');
    row.className = 'bindingRow';
    row.innerHTML = '<span>按鍵</span><span>短按</span><span>長按</span>';
    el.append(row);
    for (const [k, label] of Object.entries(labels)) {
      const r = document.createElement('div');
      r.className = 'bindingRow';
      const title = document.createElement('span');
      title.textContent = label;
      r.append(title);
      for (const suffix of ['', 'Hold']) {
        const id = k + suffix,
          select = document.createElement('select');
        select.setAttribute('aria-label', label + (suffix ? '長按' : '短按'));
        for (const [v, t] of Object.entries(actions)) select.add(new Option(t, v));
        select.value = map[id] || 'off';
        select.onchange = () => {
          map[id] = select.value;
          save();
        };
        r.append(select);
      }
      el.append(r);
    }
  }
  rows($('buttonRows'), names, settings.remoteMap);
  $('resetKeys').onclick = () => {
    settings.remoteMap = { ...defaults };
    rows($('buttonRows'), names, settings.remoteMap);
    save();
  };
  for (const k of ['syncSwitch', 'reverseSwitch']) {
    $(k).checked = !!settings[k];
    $(k).onchange = () => {
      settings[k] = $(k).checked;
      save();
    };
  }
  const allowed = () => !panel.classList.contains('open') && !document.hidden && document.hasFocus();
  const active = () => rc.live && raw != null && performance.now() - rc.lastButtonsAt < 350;
  $('syncNow').onclick = () => {
    const m = active() && decode(raw, settings.reverseSwitch).mode;
    if (m) {
      dispatch('mode' + m, true);
      latest = '已套用 ' + m;
    }
  };
  const pressed = (keys) => Object.keys(keys).filter((k) => keys[k]);
  let pendingMode = null;
  rc.onButtons = (word, now) => {
    raw = word;
    const { keys, mode } = decode(word, settings.reverseSwitch);
    const list = pressed(keys);
    if (list.length) latest = '最近按鍵 · ' + list.map((k) => names[k]).join(' + ');
    const enabled = allowed() && rc.live;
    const events = serial.feed(keys, mode, now, settings.remoteMap, enabled);
    // Remember a stable selector change while the settings panel is open.
    if (
      !enabled &&
      serial.mode === mode &&
      mode &&
      (panel.classList.contains('open') || !rc.live) &&
      mode !== lastMode
    )
      pendingMode = mode;
    if (serial.mode === mode) lastMode = mode;
    for (const action of events) {
      if (action.startsWith('selector')) {
        pendingMode = null;
        if (settings.syncSwitch) dispatch('mode' + mode, false, true);
      } else dispatch(action);
    }
  };
  let lastMode = null;
  const originalStatus = rc.onStatus;
  rc.onStatus = (status, e) => {
    raw = null;
    pendingMode = lastMode = null;
    latest = '';
    serial.reset();
    originalStatus(status, e);
  };
  function padTick() {
    const pad =
      !rc.live &&
      !rc.everLive &&
      Array.from(navigator.getGamepads?.() || []).find((p) => p && p.buttons.length && p.axes.length >= 4);
    const key = pad ? pad.id + '-' + pad.buttons.length : '';
    if (key !== lastPad) {
      lastPad = key;
      padKeys.reset();
      $('padRows').replaceChildren();
      if (pad) {
        const labels = Object.fromEntries(pad.buttons.map((_, i) => ['B' + i, 'B' + i]));
        rows($('padRows'), labels, (settings.padMaps[key] ??= {}));
      }
    }
    if (!pad) {
      if ($('padState').textContent !== '未連接') $('padState').textContent = '未連接';
      return;
    }
    const keys = Object.fromEntries(pad.buttons.map((b, i) => ['B' + i, b.pressed]));
    if (box.open) $('padState').textContent = pad.id + ' · ' + (pressed(keys).join(' + ') || '待命');
    for (const action of padKeys.feed(keys, null, performance.now(), settings.padMaps[key], allowed()))
      dispatch(action);
  }
  return (now) => {
    padTick();
    if (pendingMode && allowed() && rc.live) {
      if (active() && settings.syncSwitch && decode(raw, settings.reverseSwitch).mode === pendingMode)
        dispatch('mode' + pendingMode, false, true);
      pendingMode = null;
    }
    if (!box.open || now < next) return;
    next = now + 60;
    const live = active(),
      data = decode(raw || 0, settings.reverseSwitch);
    $('syncNow').disabled = !live || !data.mode;
    $('btnState').textContent = live
      ? '撥桿 ' + (data.mode || '—') + ' · 0x' + raw.toString(16).padStart(4, '0') + '　' + latest
      : rc.live
        ? '搖桿已連線，尚未收到按鍵訊號'
        : '請先連接遙控器';
    for (const k in names) $('btn-' + k).classList.toggle('pressed', live && data.keys[k]);
  };
}
