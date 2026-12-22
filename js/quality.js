// Picture quality. "auto" is the smooth mode: it holds the screen's own frame
// rate by lowering the resolution in small steps, then the detail. The other
// levels stay as chosen.

const NEAR = { size: 34, height: 0.17, width: 0.007, blades: 7 };
const FAR = { size: 110, height: 0.26, width: 0.016, blades: 6 };
const LEVELS = {
  high: {
    label: '高',
    pixels: 2700000,
    pipe: { samples: 4, ao: true, taps: 12, shadowEvery: 1 },
    shadow: [4096, 85],
    field: 4096,
    grass: [{ ...NEAR, count: 20000 }, { ...FAR, count: 26000 }],
  },
  mid: {
    label: '中',
    pixels: 2100000,
    pipe: { samples: 4, ao: true, taps: 8, shadowEvery: 2 },
    shadow: [2048, 65],
    field: 2048,
    grass: [{ ...NEAR, size: 26, count: 8000 }, { ...FAR, size: 80, count: 9000 }],
  },
  low: {
    label: '低',
    pixels: 1000000,
    pipe: { samples: 2, ao: false, shadowEvery: 2 },
    shadow: [1024, 45],
    field: 2048,
    grass: [],
  },
};
const AUTO = [
  ['mid', 0.85],
  ['mid', 0.62],
  ['low', 1],
  ['low', 0.7],
  ['low', 0.48],
];

const MEMORY = 'neoSimSmoothStep'; // the step this computer needed last time

export class Quality {
  constructor({ world, video, bake, onChange }) {
    Object.assign(this, { world, video, bake, onChange, field: 0, level: null, step: 0 });
  }
  choose(name) {
    this.auto = !LEVELS[name];
    this.step = this.auto ? Math.min(AUTO.length - 1, Number(localStorage.getItem(MEMORY)) || 0) : 0;
    this.calm = 0;
    if (this.auto) this.apply(...AUTO[this.step]);
    else this.apply(name);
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
    this.calm = this.late ? 0 : this.calm + 1;
    this.frames = this.late = 0;
    if (slow && this.step < AUTO.length - 1) {
      this.apply(...AUTO[++this.step]);
      localStorage.setItem(MEMORY, this.step);
    }
    // A minute without one late frame: try a step better at the next start,
    // not now, because the change itself would show.
    if (this.calm === 60) localStorage.setItem(MEMORY, Math.max(0, this.step - 1));
  }
}
