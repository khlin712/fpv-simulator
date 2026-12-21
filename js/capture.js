// Capture the rendered canvas locally, without desktop or microphone access.
export class Capture {
  constructor(canvas, flash) {
    this.canvas = canvas;
    this.flash = flash;
    this.video = false;
    this.pending = false;
  }
  get recording() {
    return this.recorder?.state === 'recording';
  }
  get label() {
    return this.recording
      ? '🔴 REC ' + Math.floor((performance.now() - this.start) / 1000) + ' s'
      : this.video
        ? '錄影'
        : '拍照';
  }
  toggle() {
    if (this.recording) {
      this.flash('請先按快門停止錄影');
      return;
    }
    this.video = !this.video;
    this.flash('已切換至' + this.label);
  }
  add(blob, ext) {
    if (!blob?.size) {
      this.flash('無法擷取，請重試');
      return;
    }
    const a = document.createElement('a'),
      row = document.createElement('div'),
      del = document.createElement('button');
    a.href = URL.createObjectURL(blob);
    a.download = 'Neo-' + Date.now() + '.' + ext;
    a.textContent = '儲存 ' + ext.toUpperCase() + ' · ' + new Date().toLocaleTimeString();
    del.textContent = '移除';
    del.onclick = () => {
      URL.revokeObjectURL(a.href);
      row.remove();
    };
    row.className = 'row';
    row.append(a, del);
    document.getElementById('captures').prepend(row);
    this.flash('已擷取 · 在設定的「遙控器按鍵與撥桿」儲存');
  }
  shutter() {
    if (!this.video) {
      this.pending = true;
      return;
    }
    if (this.recording) {
      this.recorder.stop();
      return;
    }
    let stream;
    try {
      stream = this.canvas.captureStream(30);
      const recorder = new MediaRecorder(stream);
      const chunks = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        const mime = recorder.mimeType || chunks[0]?.type || 'video/webm';
        this.add(new Blob(chunks, { type: mime }), mime.includes('mp4') ? 'mp4' : 'webm');
      };
      recorder.start(1000);
      this.start = performance.now();
      this.recorder = recorder;
      this.flash('錄影中 · 再按快門停止');
    } catch {
      stream?.getTracks().forEach((track) => track.stop());
      this.flash('無法錄影，請確認瀏覽器支援畫布錄影');
    }
  }
  afterDraw() {
    if (!this.pending) return;
    this.pending = false;
    this.canvas.toBlob((blob) => this.add(blob, 'png'));
  }
}
