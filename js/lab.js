import { defaults, curve, clamp } from './handling.js';
import { keys, shape, optics } from './controls.js';
import { bench, metrics, fit } from './bench.js';

const groups = {
  '搖桿曲線 · DJI': [
    ['pitch', '前後 Expo', 0, 0.85, 0.01],
    ['roll', '側移 Expo', 0, 0.85, 0.01],
    ['yaw', '轉向 Expo', 0, 0.85, 0.01],
    ['throttle', '升降 Expo', 0, 0.85, 0.01],
    ['wheel', '撥輪 Expo', 0, 0.85, 0.01],
  ],
  '機身與煞車 · DJI': [
    ['accel', '加速倍率', 0.4, 1.4, 0.01],
    ['brake', '收桿制動', 0.4, 1.3, 0.01],
    ['reverse', '反向制動', 0.4, 1.4, 0.01],
    ['jerk', '加速度變化 m/s³', 20, 120, 1],
    ['attitude', '姿態響應 ms', 30, 150, 5],
    ['lift', '升降響應', 0.5, 1.3, 0.05],
    ['yawMax', 'S 轉向 °/s', 60, 240, 1],
    ['yawAccel', '轉向加速 °/s²', 100, 1500, 10],
    ['yawBrake', '轉向制動 °/s²', 100, 1800, 10],
    ['guide', '航向、速度與放桿預測線'],
  ],
  '手動飛行 · A / M': [
    ['pitchRate', 'M 俯仰倍率', 0.2, 1.5, 0.05],
    ['rollRate', 'M 橫滾倍率', 0.2, 1.5, 0.05],
    ['yawRate', '偏航倍率', 0.2, 1.5, 0.05],
    ['pitchTrim', '俯仰 Expo 修正', -0.45, 0.45, 0.01],
    ['rollTrim', '橫滾 Expo 修正', -0.45, 0.45, 0.01],
    ['yawTrim', '偏航 Expo 修正', -0.45, 0.45, 0.01],
    ['fpvThrottle', '油門 Expo', 0, 0.8, 0.01],
    ['wash', '下降亂流', 0, 0.2, 0.01],
  ],
  '風場與推力 · 共用': [
    ['wind', '基礎風速 m/s', 0, 15, 0.5],
    ['direction', '吹往 °（北為 0）', 0, 360, 5],
    ['gust', '陣風幅度 m/s', 0, 6, 0.25],
    ['drag', '風阻倍率', 0.4, 2, 0.05],
    ['motor', '馬達響應 ms', 10, 90, 5],
    ['ground', '近地推力增益', 0, 0.1, 0.005],
  ],
  '輸入與圖傳 · 額外延遲': [
    ['filter', '輸入平滑 ms', 0, 100, 1],
    ['control', '控制延遲 ms', 0, 100, 1],
    ['video', '影像延遲 ms', 0, 200, 1],
    ['jitter', '延遲波動 ms', 0, 30, 1],
    ['fps', '影像更新上限', { 0: '不限', 30: '30 FPS', 60: '60 FPS', 120: '120 FPS' }],
  ],
  鏡頭與聲音: [
    ['axis', '視野角定義', { diagonal: '對角', horizontal: '水平', vertical: '垂直' }],
    ['aspect', '畫面比例', { auto: '全視窗', wide: '16 : 9', classic: '4 : 3' }],
    ['gSpeed', '雲台速度 °/s', 15, 120, 5],
    ['gSmooth', '雲台平滑 ms', 0, 250, 5],
    ['gFollow', '轉向跟隨 ms', 0, 180, 5],
    ['compensation', '橫滾補償上限 °', 0, 60, 1],
    ['exposure', '曝光倍率', 0.6, 1.5, 0.05],
    ['vibration', '鏡頭震動 °', 0, 0.6, 0.01],
    ['lens', '邊緣畸變', -0.1, 0.1, 0.01],
    ['soundView', '聲音視角', { auto: '隨視角（第一人稱＝機載）', aboard: '機載', outside: '機外', phone: '手機遠端（飛遠就聽不到）' }],
    ['windAudio', '風切音量', 0, 1, 0.05],
  ],
};
const profiles = {
  'Neo 2 · S': ['S', {}, 100],
  平滑空拍: ['N', { pitch: 0.4, roll: 0.4, yaw: 0.5, gSmooth: 165, yawAccel: 300 }, 100],
  '高速挑戰 1.5×': ['S', { brake: 1 }, 100, 1.5],
  'FPV 入門': ['A', { axis: 'vertical', fpvThrottle: 0.25 }, 78],
  'FPV Acro': ['M', { axis: 'vertical', filter: 0 }, 90],
};
const $ = (id) => document.getElementById(id);
const labels = ['前後', '側移', '轉向', '升降', '撥輪'];
const colors = ['#56ddac', '#75bfff', '#ffbe68', '#d692ff', '#f27b86'];
const physical = ['lx', 'ly', 'rx', 'ry', 'wheel'];
export function buildLab({ s, rc, input, save, refresh, mode }) {
  const lab = $('lab'),
    h = s.handling;
  lab.innerHTML = `<summary>飛行手感實驗室 <small>ENGINE 2.0</small></summary>
 <div class="note">動態參數與視野為估值。調整立即生效，切換預設會重開練習。先儲存可保留目前設定。</div>
 <div class="row"><select id="profiles" aria-label="設定檔"></select><button id="loadPreset">套用</button><button id="storePreset">另存</button></div>
 <div class="row"><button id="testFlight" class="primary">自由試飛</button><button id="restoreLab">還原 S 預設</button></div>
 <div id="labStatus" role="status"></div>
 <details><summary>遙控器校準與診斷</summary>
 <p class="note">RC-N3 先放開雙桿和撥輪，取樣 1 秒後依提示繞滿兩圈，撥輪轉到兩端。死區數值為百分比，優先於共用設定。</p>
 <button id="calibrate">開始校準</button> <button id="resetCal">清除校準</button>
 <p id="calStatus"></p><table><thead><tr><th>軸</th><th>原始</th><th>校準</th><th>曲線後</th><th>死區</th></tr></thead>
 <tbody>${keys.map((k, i) => `<tr><td>${labels[i]}</td><td id="raw${k}"></td><td id="in${k}"></td><td id="out${k}"></td><td><input type="number" aria-label="${labels[i]}死區" id="dz${k}" min="0" max="20" step=".1"></td></tr>`).join('')}</tbody></table><div class="note" id="timing"></div></details>
 ${Object.entries(groups)
   .map(
     ([name, rows], i) => `<details><summary>${name} <span class="changed-count" id="chg-${i}"></span></summary>
 <div class="row"><button class="group-reset" data-group="${i}">還原這組預設</button></div>
 ${i === 0 ? '<canvas id="curves" width="600" height="240"></canvas>' : ''}
 ${i === 1 ? '<p class="note">白線為機頭方向，黃線為當前速度，青線為立即回中後的估計軌跡。預測線不判斷碰撞。</p>' : ''}
 ${i === 2 ? '<p class="note">倍率與修正套用至面板下方的 A/M 基準轉速和 Expo。A 偏航上限 200°/s。</p>' : ''}
 ${i === 4 ? '<p class="note">疊加於現有裝置延遲。只延遲飛行畫面，儀表即時更新。</p>' : ''}
 ${i === 5 ? '<div id="angles" class="note"></div><div class="row"><button id="phone">手機 16:9</button><button id="wide">FPV 廣角</button></div>' : ''}
 ${rows
   .map(
     ([k, label, min, max, step], j) =>
       `<div class="row"><label for="lab-${k}" style="color:${i === 0 ? colors[j] : 'inherit'}">${label}</label>${
         min == null
           ? `<input type="checkbox" id="lab-${k}">`
           : typeof min === 'object'
             ? `<select id="lab-${k}">${Object.entries(min)
                 .map(([v, x]) => `<option value="${v}">${x}</option>`)
                 .join('')}</select>`
             : `<input type="range" min="${min}" max="${max}" step="${step}" id="lab-${k}"><output id="val-${k}"></output>`
       }</div>`,
   )
   .join('')}</details>`,
   )
   .join('')}
 <details><summary>真機對照 · S 1× 無風</summary>
 <p class="note">目前所有手感參數都是估計值。用真機 Neo 2 照下面的方法量，填進「實測」欄，再按「擬合參數」，模擬器就會往真機的手感調。不必全部都量，填幾項就調幾項。</p>
 <ol class="note measure-steps">
  <li><b>準備</b>：找空曠、無風（或微風）的地方，S 模式，高度 10 m 左右。在 DJI Fly 打開螢幕錄影（或用另一支手機錄影），之後一格一格看畫面上的速度和時間。</li>
  <li><b>1 秒／2 秒速度</b>：懸停靜止，右搖桿一次推到底，記下 1 秒和 2 秒時 DJI Fly 顯示的水平速度（H.S）。</li>
  <li><b>停止距離／停止時間</b>：滿桿飛 6 秒以上到全速，放開搖桿。從放開那一刻到速度低於 0.2 m/s，量花了幾秒、飛了幾公尺（看地圖或地面參照物，例如球場的線）。</li>
  <li><b>半桿速度</b>：右搖桿推一半穩住，等速度不再變化，記下速度。</li>
  <li><b>轉向 180°</b>：懸停，左搖桿往右打到底，量機頭轉半圈要幾秒。</li>
  <li><b>上升／下降 0.5 秒</b>：懸停，左搖桿推到底 0.5 秒時的垂直速度（V.S）；下降前先回中 1 秒，再拉到底量一次。</li>
  <li><b>俯轉 60°</b>：雲台在水平，撥輪轉到底，量鏡頭從 0° 轉到 -60° 要幾秒。</li>
 </ol>
 <p class="note">量 2–3 次取平均會更準。模擬這邊的測試固定是 S 1×、無風、校準後輸入、不含圖傳延遲。</p>
 <table><thead><tr><th>測項</th><th>模擬</th><th>實測</th><th>差值</th></tr></thead><tbody>${Object.entries(
   metrics,
 )
   .map(
     ([k, v]) =>
       `<tr><td>${v}</td><td id="m-${k}"></td><td><input type="number" min="0" step=".01" aria-label="${v}" id="t-${k}"></td><td id="d-${k}"></td></tr>`,
   )
   .join('')}</tbody></table>
 <div class="row"><button id="measure">重新量測</button><button id="fit">擬合參數</button><button id="undoFit">撤銷</button><button id="csv">匯出曲線</button></div><p id="fitStatus"></p>
 <p class="note">視野與端到端延遲需另行量測。以下用同一水平面上的參照物換算水平視野，延遲為真機減去本機。</p><div class="row">畫面全寬 <input type="number" min=".01" id="widthM" aria-label="全寬公尺"> m　距離 <input type="number" min=".01" id="distM" aria-label="距離公尺"> m</div>
 <div class="row">真機 <input type="number" min="0" id="remoteMs" aria-label="真機毫秒"> ms　本機 <input type="number" id="localMs" min="0" aria-label="本機毫秒"> ms</div>
 <button id="applyOptics">換算視野與額外影像延遲</button><p id="opticsStatus"></p>
 <textarea id="memo" placeholder="真機量測筆記"></textarea></details>`;
  const rows = Object.values(groups).flat();
  function draw() {
    const ctx = $('curves').getContext('2d');
    ctx.clearRect(0, 0, 600, 240);
    keys.forEach((k, i) => {
      ctx.strokeStyle = colors[i];
      ctx.lineWidth = 4;
      ctx.beginPath();
      for (let x = 0; x <= 600; x += 3) ctx.lineTo(x, 238 - 236 * curve(x / 600, h[k]));
      ctx.stroke();
    });
    const a = optics(
      s.fov,
      h.axis,
      h.aspect === 'wide' ? 16 / 9 : h.aspect === 'classic' ? 4 / 3 : innerWidth / innerHeight,
    );
    $('angles').textContent =
      '水平 ' +
      a.horizontal.toFixed(1) +
      '°　垂直 ' +
      a.vertical.toFixed(1) +
      '°　對角 ' +
      a.diagonal.toFixed(1) +
      '°';
  }
  function sync() {
    for (const [k] of rows) {
      const el = $('lab-' + k);
      if (el.type === 'checkbox') el.checked = h[k];
      else el.value = h[k];
      if ($('val-' + k)) $('val-' + k).textContent = h[k];
    }
    markChanged();
    keys.forEach(
      (k) => ($('dz' + k).value = +((s.zones?.[k] ?? (k === 'wheel' ? 0.02 : s.deadzone)) * 100).toFixed(1)),
    );
    draw();
  }
  // Highlight parameters that differ from the default and count them per
  // group, so it is easy to see (and undo) what has been changed.
  function markChanged() {
    Object.values(groups).forEach((groupRows, i) => {
      let n = 0;
      for (const [k] of groupRows) {
        const changed = h[k] !== defaults[k];
        if (changed) n++;
        $('lab-' + k).closest('.row').classList.toggle('changed', changed);
      }
      $('chg-' + i).textContent = n ? `已改 ${n} 項` : '';
    });
  }
  lab.querySelectorAll('.group-reset').forEach((b) => {
    b.onclick = () => {
      const [name, groupRows] = Object.entries(groups)[+b.dataset.group];
      for (const [k] of groupRows) h[k] = defaults[k];
      sync();
      save();
      refresh(false);
      $('labStatus').textContent = '已還原「' + name + '」';
    };
  });
  for (const [k] of rows)
    $('lab-' + k).oninput = (e) => {
      const el = e.target;
      h[k] = el.type === 'checkbox' ? el.checked : typeof defaults[k] === 'number' ? +el.value : el.value;
      if ($('val-' + k)) $('val-' + k).textContent = h[k];
      markChanged();
      save();
      draw();
      refresh(false);
    };
  const files = JSON.parse(localStorage.getItem('neo2Profiles') || '[]');
  function list() {
    $('profiles').replaceChildren(
      ...[...Object.keys(profiles), ...files.map((x) => '個人 · ' + x.name)].map((x, i) => new Option(x, i)),
    );
  }
  list();
  const fields = [
    'mode',
    'fov',
    'rate',
    'expo',
    'twr',
    'centerHover',
    'uptilt',
    'sportMul',
    'stickMode',
    'invert',
    'zones',
    'range',
    'rcCenter',
    'deadzone',
    'sound',
  ];
  $('storePreset').onclick = () => {
    const name = prompt('設定檔名稱', '我的手感 ' + (files.length + 1))?.trim();
    if (!name) return;
    const file = structuredClone({ name, h, settings: Object.fromEntries(fields.map((k) => [k, s[k]])) });
    files.push(file);
    localStorage.setItem('neo2Profiles', JSON.stringify(files));
    list();
    $('profiles').selectedIndex = $('profiles').length - 1;
    $('labStatus').textContent = '已儲存 ' + name;
  };
  function load(i) {
    const preset = Object.values(profiles)[i];
    if (preset) {
      const [m, params, fov, mul = 1] = preset;
      Object.assign(h, defaults, params);
      Object.assign(s, {
        mode: m,
        fov,
        sportMul: mul,
        rate: 500,
        expo: 0.45,
        twr: 3.5,
        centerHover: true,
        uptilt: m === 'A' ? 10 : 20,
      });
    } else {
      const file = files[i - Object.keys(profiles).length];
      Object.assign(s, structuredClone(file.settings));
      Object.assign(h, defaults, file.h);
    }
    before = null;
    sync();
    refresh(true);
    $('labStatus').textContent = '已套用 ' + $('profiles').selectedOptions[0].text;
  }
  $('restoreLab').onclick = () => {
    $('profiles').selectedIndex = 0;
    load(0);
  };
  $('loadPreset').onclick = () => load($('profiles').selectedIndex);
  $('testFlight').onclick = () => refresh(true, true);
  $('phone').onclick = () => {
    h.aspect = 'wide';
    h.axis = 'diagonal';
    s.fov = 100;
    sync();
    refresh(false);
  };
  $('wide').onclick = () => {
    h.aspect = 'classic';
    h.axis = 'vertical';
    s.fov = 90;
    sync();
    refresh(false);
  };
  $('lab-axis').addEventListener('change', draw);
  $('fov').addEventListener('input', draw);
  $('deadzone').addEventListener('input', () => {
    delete s.zones;
    sync();
    save();
  });
  addEventListener('resize', draw);
  keys.forEach(
    (k) =>
      ($('dz' + k).onchange = (e) => {
        s.zones ??= {};
        s.zones[k] = clamp(+e.target.value, 0, 20) / 100;
        sync();
        save();
      }),
  );
  let samples = null,
    range = null,
    started = 0,
    packet = -1;
  const status = $('calStatus');
  $('resetCal').onclick = () => {
    samples = range = null;
    delete s.range;
    delete s.zones;
    s.rcCenter = { lx: 0, ly: 0, rx: 0, ry: 0, wheel: 0 };
    sync();
    save();
    status.textContent = '已清除';
    $('calibrate').textContent = '開始校準';
  };
  $('calibrate').onclick = () => {
    if (!rc.live) {
      status.textContent = '請先連接 RC-N3';
      return;
    }
    if (!range) {
      samples = [];
      started = performance.now();
      status.textContent = '請放開搖桿與撥輪…';
      return;
    }
    if (physical.some((k) => range[k].min > -0.5 || range[k].max < 0.5)) {
      status.textContent = '行程不足，請把雙桿和撥輪推到兩端。';
      return;
    }
    s.range = range;
    s.zones = {};
    const names = s.stickMode === 2 ? ['ry', 'rx', 'lx', 'ly', 'wheel'] : ['ly', 'rx', 'lx', 'ry', 'wheel'];
    keys.forEach((k, i) => {
      const axis = names[i],
        avg = samples.reduce((n, a) => n + a[axis], 0) / samples.length;
      s.rcCenter[axis] = avg;
      s.range[axis].noise = Math.max(...samples.map((a) => Math.abs(a[axis] - avg)));
      s.zones[k] = Math.min(0.2, 0.012 + s.range[axis].noise);
    });
    status.textContent = '校準完成，中心抖動及行程已儲存。';
    samples = range = null;
    $('calibrate').textContent = '開始校準';
    sync();
    save();
  };
  function sample(now) {
    if (!samples) return;
    if (!rc.live || !$('panel').classList.contains('open')) {
      samples = range = null;
      status.textContent = '已取消校準';
      $('calibrate').textContent = '開始校準';
      return;
    }
    if (packet === rc.packetCount) return;
    packet = rc.packetCount;
    const a = rc.axes;
    if (range) {
      physical.forEach((k) => {
        range[k].min = Math.min(range[k].min, a[k]);
        range[k].max = Math.max(range[k].max, a[k]);
      });
      status.textContent =
        '繞滿兩圈，再轉動撥輪　' +
        physical.map((k) => k + ' ' + Math.round((range[k].max - range[k].min) * 50) + '%').join(' ');
      return;
    }
    if (physical.some((k) => Math.abs(a[k]) > 0.12)) {
      samples = null;
      status.textContent = '中心取樣失敗，請放開後重試。';
      return;
    }
    samples.push(a);
    if (now - started > 1000 && samples.length >= 8) {
      range = Object.fromEntries(physical.map((k) => [k, { min: 0, max: 0 }]));
      $('calibrate').textContent = '完成行程校準';
    }
  }
  let before;
  const targets = () =>
    Object.fromEntries(
      Object.keys(metrics)
        .map((k) => [k, +$('t-' + k).value])
        .filter(([, v]) => Number.isFinite(v) && v > 0),
    );
  function measure() {
    const { out, trace } = bench(h),
      goals = targets();
    for (const k in metrics) {
      $('m-' + k).textContent = out[k]?.toFixed(2) ?? '—';
      $('d-' + k).textContent = goals[k] && out[k] ? (out[k] - goals[k]).toFixed(2) : '—';
    }
    s.targets = goals;
    save();
    return trace;
  }
  $('measure').onclick = measure;
  $('measure').closest('details').ontoggle = (e) => {
    if (e.target.open) measure();
  };
  $('applyOptics').onclick = () => {
    const w = +$('widthM').value,
      d = +$('distM').value,
      remote = $('remoteMs').value,
      local = $('localMs').value;
    const report = [];
    if (w > 0 && d > 0) {
      const angle = Math.round((360 / Math.PI) * Math.atan(w / (2 * d)));
      if (angle >= 35 && angle <= 150) {
        s.fov = angle;
        h.axis = 'horizontal';
        report.push('水平 ' + angle + '°');
      } else report.push('水平視野超出 35–150°');
    }
    if (remote && local && +remote >= 0 && +local >= 0) {
      h.video = clamp(Math.round(remote - local - h.control), 0, 200);
      report.push('扣除控制延遲後另加 ' + h.video + ' ms');
    }
    $('opticsStatus').textContent = report.join(' · ') || '請輸入一組完整數據';
    sync();
    refresh(false);
  };
  $('memo').value = s.memo || '';
  $('memo').onchange = (e) => {
    s.memo = e.target.value;
    save();
  };
  for (const k in metrics) {
    $('t-' + k).value = s.targets?.[k] ?? '';
    $('t-' + k).onchange = measure;
  }
  $('fit').onclick = () => {
    if (!Object.keys(targets()).length) {
      $('fitStatus').textContent = '先填寫至少一筆正值。';
      return;
    }
    before = { ...h };
    Object.assign(h, fit(h, targets()));
    measure();
    sync();
    refresh(false);
    $('fitStatus').textContent =
      '已套用試算 · 加速 ' +
      h.accel +
      ' / 收桿 ' +
      h.brake +
      ' / 前後 Expo ' +
      h.pitch +
      ' / 轉向 ' +
      h.yawMax +
      '°/s · 升降 ' +
      h.lift +
      ' · 雲台 ' +
      h.gSpeed +
      '°/s';
  };
  $('undoFit').onclick = () => {
    if (before) {
      Object.assign(h, before);
      before = null;
      measure();
      sync();
      refresh(false);
      $('fitStatus').textContent = '已撤銷';
    }
  };
  $('csv').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(
      new Blob([
        'time_s,speed_mps\n' +
          measure()
            .map((r) => r.map((x) => x.toFixed(4)).join(','))
            .join('\n'),
      ]),
    );
    a.download = 'neo2-s.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  sync();
  let next = 0;
  return (now, sticks, dt) => {
    sample(now);
    if (!lab.open || now < next || !$('panel').classList.contains('open')) return;
    next = now + 100;
    const fpv = ['A', 'M'].includes(mode()),
      out = shape(sticks, h, fpv);
    if (fpv) {
      for (const k of keys.slice(0, 3)) out[k] = curve(out[k], clamp(s.expo + h[k + 'Trim'], 0, 0.95));
      out.throttle = curve(out.throttle, h.fpvThrottle);
    }
    const fmt = (x) => Math.round(x * 100) + '%';
    const a = rc.live ? rc.axes : null;
    const raw = a
      ? {
          pitch: s.stickMode === 2 ? a.ry : a.ly,
          roll: a.rx,
          yaw: a.lx,
          throttle: s.stickMode === 2 ? a.ly : a.ry,
          wheel: a.wheel,
        }
      : input.raw || sticks;
    keys.forEach((k) => {
      $('raw' + k).textContent = fmt(raw[k]);
      $('in' + k).textContent = fmt(sticks[k]);
      $('out' + k).textContent = fmt(out[k]);
    });
    $('timing').textContent =
      input.source +
      ' · 畫面間隔 ' +
      Math.round(dt * 1000) +
      ' ms' +
      (rc.live
        ? ' · ' + rc.hz + ' Hz · 最新封包 ' + Math.max(0, Math.round(now - rc.lastPacketAt)) + ' ms 前'
        : '') +
      (s.range
        ? ' · 中心最大偏移 ' +
          (100 * Math.max(...physical.map((k) => s.range[k]?.noise || 0))).toFixed(1) +
          '%'
        : '');
  };
}
