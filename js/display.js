import * as THREE from '../vendor/three.module.js';
import { Controls, optics, zero } from './controls.js';
import { Drone } from './physics.js';
import { Pipeline } from './pipeline.js';

// Keep the HUD live. Buffer the rendered scene (including moving objects),
// never the physics clock. Limit GPU use on high-DPI screens.
export class Video {
  constructor(renderer, s, fpv, chase) {
    this.renderer = renderer;
    this.pipe = new Pipeline(renderer);
    this.budget = 3000000; // most pixels to render (set by the quality level)
    this.s = s;
    this.fpv = fpv;
    this.chase = chase;
    this.queue = [];
    this.pool = [];
    this.screen = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
    this.material = new THREE.ShaderMaterial({
      uniforms: { frame: { value: null }, lens: { value: 0 }, gain: { value: 1 } },
      vertexShader: 'varying vec2 coord; void main(){coord=uv;gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader: `varying vec2 coord; uniform sampler2D frame; uniform float gain,lens;
     void main(){
       vec2 p=coord*2.-1.;
       vec2 uv=.5+.5*p*(1.+lens*(dot(p,p)-1.));
       gl_FragColor=vec4(texture2D(frame,clamp(uv,0.,1.)).rgb*gain,1.);
       #include <colorspace_fragment>
     }`,
    });
    this.screen.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material));
    this.resize();
  }
  reset() {
    for (const frame of [...this.queue, ...this.pool]) frame.dispose();
    this.queue = [];
    this.pool = [];
    this.next = 0;
    this.shown = null;
  }
  resize() {
    this.reset();
    const h = this.s.handling;
    const aspect = h.aspect === 'wide' ? 16 / 9 : h.aspect === 'classic' ? 4 / 3 : innerWidth / innerHeight;
    this.w = Math.round(Math.min(innerWidth, innerHeight * aspect));
    this.h = Math.round(this.w / aspect);
    this.fpv.fov = optics(this.s.fov, h.axis, aspect).vertical;
    for (const c of [this.fpv, this.chase]) {
      c.aspect = aspect;
      c.updateProjectionMatrix();
    }
    const pixels = THREE.MathUtils.clamp(
      16000000 / (3 + Math.ceil(((h.video + h.jitter) * (h.fps || 120)) / 1000)),
      250000,
      this.budget,
    );
    const scale = Math.min(devicePixelRatio, 2, Math.sqrt(pixels / (this.w * this.h)));
    this.width = Math.round(this.w * scale);
    this.height = Math.round(this.h * scale);
    // The canvas has the same size as the picture; the browser enlarges it.
    // A full-size canvas would run the last pass on pixels nobody rendered.
    this.renderer.setPixelRatio(scale);
    this.renderer.setSize(this.w, this.h);
    this.pipe.resize(this.width, this.height);
  }
  draw(scene, cam, now) {
    const r = this.renderer,
      h = this.s.handling;
    // The pilot sees the aircraft directly, outside the simulated video link.
    if (this.s.view === 'ground') {
      this.pipe.render(scene, cam);
      return true;
    }
    const interval = h.fps ? 1000 / h.fps : 0;
    const capture = now >= this.next - 0.5;
    if (capture) this.next = Math.max(now - interval * 0.5, this.next) + interval;
    if (!h.video && !h.jitter && !h.lens && h.exposure === 1) {
      if (capture) this.pipe.render(scene, cam);
      return capture;
    }
    if (capture) {
      const frame =
        this.pool.pop() ||
        new THREE.WebGLRenderTarget(this.width, this.height, { colorSpace: THREE.SRGBColorSpace });
      frame.due = Math.max(
        now + Math.max(0, h.video + h.jitter * Math.sin(now * 0.011)),
        this.queue.at(-1)?.due || 0,
      );
      this.pipe.render(scene, cam, frame);
      this.queue.push(frame);
    }
    let ready = null;
    while (this.queue.length && (this.queue[0].due <= now || this.queue.length > 32)) {
      if (ready) this.pool.push(ready);
      ready = this.queue.shift();
    }
    if (!ready && this.shown) return;
    const frame = ready || this.queue[0];
    if (!frame) return;
    const u = this.material.uniforms;
    u.frame.value = frame.texture;
    u.gain.value = h.exposure;
    u.lens.value = h.lens;
    r.render(this.screen, this.cam);
    this.shown = true;
    if (ready) this.pool.push(ready);
    return true;
  }
}

export function createGuide(scene, world) {
  const sim = new Drone();
  sim.environment = world;
  const line = (color, n) => {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const obj = new THREE.Line(geom, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9 }));
    obj.frustumCulled = false;
    scene.add(obj);
    return obj;
  };
  const nose = line(0xffffff, 2),
    speed = line(0xffbf40, 2),
    path = line(0x31e8ed, 41);
  let next = 0;
  const prediction = new Controls();
  return (d, now, controls, time) => {
    const show = d.handling.guide && !d.isAcro && d.armed;
    nose.visible = speed.visible = path.visible = show;
    if (!show || now < next) return;
    next = now + 50;
    const p = d.pos,
      y = Math.max(0.12, p.y - 0.7);
    function vector(obj, x, z) {
      const attr = obj.geometry.attributes.position;
      attr.setXYZ(0, p.x, y, p.z);
      attr.setXYZ(1, p.x + x, y, p.z + z);
      attr.needsUpdate = true;
    }
    vector(nose, -Math.sin(d.yaw) * 5, -Math.cos(d.yaw) * 5);
    vector(speed, d.vel.x, d.vel.z);
    sim.handling = d.handling;
    sim.sportMul = d.sportMul;
    sim.restore(d.snapshot());
    prediction.copyFrom(controls);
    const attr = path.geometry.attributes.position;
    for (let i = 0; i <= 40; i++) {
      attr.setXYZ(i, sim.pos.x, y - 0.08, sim.pos.z);
      for (let j = 0; j < 12; j++) {
        time += 1 / 120;
        sim.step(1 / 120, prediction.step(zero, sim.handling, false, time, 1 / 120), null);
      }
    }
    attr.needsUpdate = true;
  };
}
