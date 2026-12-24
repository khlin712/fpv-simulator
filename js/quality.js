// Picture quality. "auto" is the smooth mode: it holds the screen's own frame
// rate by lowering the resolution in small steps, then the detail. The other
// levels stay as chosen.

const NEAR = { size: 34, height: 0.17, width: 0.007, blades: 7 };
const FAR = { size: 110, height: 0.26, width: 0.016, blades: 6 };
const LEVELS = {
  high: {
    label: '高',
    range: 1,
    pixels: 2450000,
    pipe: { samples: 4, ao: true, taps: 10, shadowEvery: 2 },
    shadow: [4096, 85],
    field: 4096,
    grass: [{ ...NEAR, count: 20000 }, { ...FAR, count: 26000 }],
  },
  mid: {
    label: '中',
    range: 0.8,
    pixels: 2100000,
    pipe: { samples: 4, ao: true, taps: 8, shadowEvery: 2 },
    shadow: [2048, 65],
    field: 2048,
    grass: [{ ...NEAR, size: 26, count: 8000 }, { ...FAR, size: 80, count: 9000 }],
  },
  low: {
    label: '低',
    range: 0.6,
    pixels: 1300000,
    pipe: { samples: 4, ao: false, shadowEvery: 2 },
    shadow: [2048, 60],
    field: 2048,
    grass: [],
  },
};
const AUTO = [
  ['high', 1],
  ['high', 0.8],
  ['mid', 0.85],
  ['mid', 0.62],
  ['low', 1],
  ['low', 0.7],
  ['low', 0.48],
];

const MEMORY = 'neoSimSmoothStep3'; // the step this computer had to go down to, and when
const remembered = () => {
  const [step, at] = (localStorage.getItem(MEMORY) || '').split('@').map(Number);
  // only for some hours: a computer that was busy once is not a slow computer
  return step > 0 && Date.now() - at < 6 * 3600e3 ? Math.min(AUTO.length - 1, step) : 0;
};
const remember = (step) => localStorage.setItem(MEMORY, step + '@' + Date.now());

export class Quality {
  constructor({ world, video, bake, onChange, resting = () => false }) {
    Object.assign(this, { world, video, bake, onChange, resting, field: 0, level: null, step: 0 });
  }
  choose(name) {
    this.auto = !LEVELS[name];
    this.step = this.auto ? Math.max(remembered(), this.first ?? 0) : 0;
    this.calm = 0;
    if (this.auto) this.apply(...AUTO[this.step]);
    else this.apply(name);
  }
  // At every start: time a few pictures and begin at a step it
  // can hold, instead of stuttering down from the top.
  probe(scene, cam) {
    if (!this.auto || this.level !== 'high') return; // remembered as slow
    const gl = this.video.renderer.getContext();
    const px = new Uint8Array(4);
    const draw = (n) => {
      for (let i = 0; i < n; i++) this.video.pipe.render(scene, cam);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); // wait until it is really drawn
    };
    draw(6);
    const t = performance.now();
    draw(12);
    this.speed = (performance.now() - t) / 12; // ms per picture at the top step; a short
    // burst runs about 2.5 times faster than steady flying does
    const room = [4.5, 7, 10, 14, 20, 28];
    const step = room.findIndex((ms) => this.speed < ms);
    this.first = step < 0 ? AUTO.length - 1 : step;
    if (this.first <= this.step) return;
    this.step = this.first;
    this.apply(...AUTO[this.step]);
  }
  apply(name, scale = 1) {
    this.frames = this.late = 0;
    this.wait = 1.5; // settling time: do not judge the first moments
    this.onChange(this.auto ? '流暢' : '固定「' + LEVELS[name].label + '」');
    const q = LEVELS[name];
    if (name !== this.level) {
      this.level = name;
      this.world.setShadows(...q.shadow);
      this.world.grass.set(q.grass);
      this.world.nature.setRange(q.range);
      this.video.pipe.setQuality(q.pipe);
      if (q.field !== this.field) this.bake((this.field = q.field));
    }
    this.video.budget = q.pixels * scale;
    this.video.resize();
  }
  // Called every frame with the real frame time. A window in the background is
  // throttled, so it does not count.
  watch(dt) {
    if (!this.auto || dt > 0.25 || !document.hasFocus()) return;
    if ((this.wait -= dt) > 0) return;
    this.frames++;
    if (dt > 1 / 45) this.late++; // missed a 60 Hz refresh
    if (this.frames < 60) return;
    const slow = this.late > 3;
    this.calm = this.late > 1 ? 0 : this.calm + 1;
    this.frames = this.late = 0;
    if (slow && this.step < AUTO.length - 1) {
      this.best = this.step + 1; // this computer cannot hold more just now
      this.calm = 0;
      this.apply(...AUTO[++this.step]);
      remember(this.step);
    }
    // Ten calm seconds: there may be room for a better picture. More pixels
    // can come at any time; a new level of detail takes a moment to prepare,
    // so it waits until the drone is on the ground or the game is paused.
    if (this.calm >= 10 && this.step > (this.best ?? 0) && (AUTO[this.step - 1][0] === this.level || this.resting())) {
      this.calm = 0;
      this.apply(...AUTO[--this.step]);
      remember(this.step);
    }
    if (this.calm >= 120) this.best = 0; // whatever kept it busy may be over
  }
}
