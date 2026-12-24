// Direct connection between two simulators. A public meeting point (the free
// PeerJS server) only introduces the two computers to each other, by room
// code; after that everything goes straight from one to the other (WebRTC).
const MEET = 'wss://0.peerjs.com/peerjs?key=peerjs&version=1.5.4';
const ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // none that look alike
const PREFIX = 'neofpv-duo-';
const LIMIT = 16000; // longest message taken from the other side

const random = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => LETTERS[b % 32]).join('');
export const cleanCode = (text) =>
  [...String(text).toUpperCase()].filter((c) => LETTERS.includes(c)).join('').slice(0, 6);

export class Link {
  constructor() {
    this.code = null;
    this.open = false;
    this.rtt = null;
    this.offset = 0; // the other clock minus this one, ms
    this.onOpen = this.onClose = this.onMessage = this.onStatus = () => {};
  }
  host() {
    this.hosting = true;
    this.code = random(6);
    this.id = PREFIX + this.code;
    this._meet();
  }
  join(code) {
    this.hosting = false;
    this.code = cleanCode(code);
    this.id = PREFIX + 'g-' + random(12);
    this.tries = 0;
    this._meet();
  }

  // ---------- the meeting point ----------
  _meet() {
    if (this.done) return;
    this.token ??= random(12).toLowerCase();
    const ws = (this.ws = new WebSocket(`${MEET}&id=${this.id}&token=${this.token}`));
    clearInterval(this.beat);
    this.beat = setInterval(() => ws.readyState === 1 && ws.send('{"type":"HEARTBEAT"}'), 5000);
    ws.onmessage = (e) => {
      let m;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      if (ws === this.ws) this._news(m).catch((err) => console.warn('link', err));
    };
    ws.onclose = () => {
      if (ws !== this.ws || this.done) return;
      if (!this.open) this.onStatus('meet-lost');
      this.again = setTimeout(() => this._meet(), 3000);
    };
  }
  _post(type, dst, payload) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify({ type, dst, payload }));
  }
  async _news(m) {
    if (m.type === 'OPEN') {
      if (this.hosting) this.onStatus('waiting');
      else if (!this.open) this._call();
    } else if (m.type === 'ID-TAKEN') {
      if (!this.hosting) return;
      this.code = random(6);
      this.id = PREFIX + this.code;
      this.ws.close();
    } else if (m.type === 'OFFER' && this.hosting) {
      // one guest at a time; the same guest may come back after a break
      if (this.open && this.other !== m.src) return this._post('LEAVE', m.src, {});
      this._drop();
      this.other = m.src;
      const pc = this._peer();
      pc.ondatachannel = (e) => this._channel(e.channel);
      this.talkId = String(m.payload?.connectionId);
      await pc.setRemoteDescription({ type: 'offer', sdp: String(m.payload?.sdp?.sdp) });
      await pc.setLocalDescription(await pc.createAnswer());
      this._post('ANSWER', m.src, this._note(pc));
      this._late();
    } else if (m.type === 'ANSWER' && !this.hosting && m.src === this.other) {
      if (m.payload?.connectionId !== this.talkId) return; // to an earlier call
      await this.pc?.setRemoteDescription({ type: 'answer', sdp: String(m.payload?.sdp?.sdp) });
      this._late();
    } else if (m.type === 'CANDIDATE' && m.src === this.other && m.payload?.candidate && m.payload.connectionId === this.talkId) {
      if (this.pc?.remoteDescription) await this.pc.addIceCandidate(m.payload.candidate).catch(() => {});
      else (this.early ??= []).push(m.payload.candidate);
    } else if (m.type === 'LEAVE' && !this.hosting && !this.open) this._fail('full');
    else if (m.type === 'EXPIRE' && !this.hosting && !this.open) this._fail('nobody');
  }
  // the meeting point only passes on messages in the form PeerJS uses
  _note(pc) {
    const { type, sdp } = pc.localDescription;
    return { sdp: { type, sdp }, type: 'data', connectionId: this.talkId, label: this.talkId, reliable: false, serialization: 'json', browser: 'chrome' };
  }
  _late() {
    for (const c of this.early ?? []) this.pc.addIceCandidate(c).catch(() => {});
    this.early = null;
  }
  _fail(why) {
    clearTimeout(this.wait);
    this.onStatus(why);
  }

  // ---------- the direct connection ----------
  async _call() {
    this._drop();
    this.other = PREFIX + this.code;
    this.onStatus('calling');
    this.talkId = 'dc_' + random(10).toLowerCase();
    const pc = this._peer();
    this._channel(pc.createDataChannel('talk'));
    this._channel(pc.createDataChannel('live', { ordered: false, maxRetransmits: 0 }));
    await pc.setLocalDescription(await pc.createOffer());
    this._post('OFFER', this.other, this._note(pc));
    clearTimeout(this.wait);
    this.wait = setTimeout(() => {
      if (this.open || this.done) return;
      if (++this.tries < 3) this._call();
      else this._fail(pc.remoteDescription ? 'blocked' : 'nobody');
    }, 9000);
  }
  _peer() {
    const pc = (this.pc = new RTCPeerConnection({ iceServers: ICE }));
    const other = this.other;
    pc.onicecandidate = (e) => e.candidate && this._post('CANDIDATE', other, { candidate: e.candidate.toJSON(), type: 'data', connectionId: this.talkId });
    pc.onconnectionstatechange = () => pc === this.pc && ['failed', 'closed'].includes(pc.connectionState) && this._lost();
    return pc;
  }
  _channel(ch) {
    const pc = this.pc;
    if (!['talk', 'live'].includes(ch.label)) return ch.close();
    this[ch.label] = ch;
    ch.onopen = () => {
      if (pc !== this.pc || this.talk?.readyState !== 'open' || this.live?.readyState !== 'open' || this.open) return;
      this.open = true;
      this.tries = 0;
      this.heard = performance.now();
      clearTimeout(this.wait);
      this.samples = [];
      this.pulse = setInterval(() => this._ping(), 500);
      this.onOpen();
    };
    ch.onclose = () => pc === this.pc && this._lost();
    ch.onmessage = (e) => {
      if (pc !== this.pc || typeof e.data !== 'string' || e.data.length > LIMIT) return;
      let m;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      if (!m || typeof m !== 'object') return;
      this.heard = performance.now();
      if (m.k === 'ping') this.send({ k: 'pong', t: m.t, u: performance.now() });
      else if (m.k === 'pong') this._pong(m);
      else this.onMessage(m);
    };
  }
  // the clock difference, from the quickest of the last few round trips
  _ping() {
    if (performance.now() - this.heard > 6000) return this._lost();
    this.send({ k: 'ping', t: performance.now() });
  }
  _pong({ t, u }) {
    const now = performance.now();
    if (!Number.isFinite(t) || !Number.isFinite(u) || t > now) return;
    this.samples.push([now - t, u - (t + now) / 2]);
    if (this.samples.length > 12) this.samples.shift();
    const [rtt, offset] = this.samples.reduce((a, b) => (b[0] < a[0] ? b : a));
    this.rtt = rtt;
    // follow it slowly: a jump of 10 ms would move a fast car by half a metre
    const first = this.samples.length < 4;
    this.offset += (offset - this.offset) * (first ? 1 : 0.12);
  }
  send(m) {
    if (this.live?.readyState === 'open' && this.live.bufferedAmount < 60000) this.live.send(JSON.stringify(m));
  }
  tell(m) {
    if (this.talk?.readyState === 'open') this.talk.send(JSON.stringify(m));
  }
  _drop() {
    clearInterval(this.pulse);
    clearTimeout(this.wait);
    const { pc } = this;
    this.pc = this.talk = this.live = this.early = null;
    pc?.close();
    const was = this.open;
    this.open = false;
    return was;
  }
  _lost() {
    if (!this._drop() || this.done) return;
    this.onClose();
    // the guest calls again; the room stays open for it
    if (!this.hosting) this.again = setTimeout(() => (this.ws?.readyState === 1 ? this._call() : null), 1000);
  }
  close() {
    this.done = true;
    clearTimeout(this.again);
    clearInterval(this.beat);
    // give a last word on the way out the time to leave
    const { ws } = this;
    setTimeout(() => {
      this._drop();
      ws?.close();
    }, 150);
  }
}
