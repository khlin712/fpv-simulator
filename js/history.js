// Ring of recent full-state snapshots (drone physics + mission + sticks),
// taken every 0.1 s of simulated time. Used to rewind after a mistake and
// to explain what happened right before a crash.

export class History {
  constructor(keepSeconds = 20, every = 0.1) {
    this.keep = keepSeconds;
    this.every = every;
    this.items = [];
    this.lastT = -Infinity;
  }

  maybeRecord(t, make) {
    if (t - this.lastT < this.every) return;
    this.lastT = t;
    this.items.push({ t, ...make() });
    while (this.items.length && this.items[0].t < t - this.keep) this.items.shift();
  }

  // latest snapshot at or before time t (or the oldest one we have)
  at(t) {
    let best = this.items[0] || null;
    for (const it of this.items) {
      if (it.t <= t) best = it;
      else break;
    }
    return best;
  }

  since(t) {
    return this.items.filter((it) => it.t >= t);
  }

  truncate(t) {
    while (this.items.length && this.items[this.items.length - 1].t > t) this.items.pop();
    this.lastT = this.items.length ? this.items[this.items.length - 1].t : -Infinity;
  }

  clear() {
    this.items = [];
    this.lastT = -Infinity;
  }
}
