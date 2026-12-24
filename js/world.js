import { HAZE } from './landscape.js';
import { SUN, shared, surface } from './surfaces.js';
import { Grass, Nature, chance } from './foliage.js';
import { piece, roundBar } from './kit.js';
import * as THREE from '../vendor/three.module.js';
import { buildScenery } from './scenery.js';
import { groundAt } from './place.js';
import { RaceTrack, TRACK_RECT } from './racetrack.js';

// Small seeded RNG so the world looks the same every time.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function padTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#2b2f36';
  g.beginPath();
  g.arc(128, 128, 126, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#f2c94c';
  g.lineWidth = 10;
  g.beginPath();
  g.arc(128, 128, 105, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = '#fff';
  g.save();
  g.translate(128,128);
  for(let i=0;i<36;i++){
    if(i%9===0) g.fillRect(-6,-124,12,22);
    else g.fillRect(-1,-121,2,6);
    g.rotate(Math.PI/18);
  }
  g.restore();
  g.font = 'bold 140px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('H', 128, 136);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Fabric over foam, as on real race gates: seams, weave and dark chevrons.
let cloth;
export function gateCloth(color) {
  if (!cloth) {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = '#f4f4f4';
    g.fillRect(0, 0, 256, 64);
    for (let y = 0; y < 64; y += 2) {
      g.fillStyle = 'rgba(0,0,0,.05)';
      g.fillRect(0, y, 256, 1);
    }
    g.fillStyle = '#23262b';
    for (const x of [20, 58]) {
      g.beginPath();
      g.moveTo(x, 8);
      g.lineTo(x + 16, 8);
      g.lineTo(x + 36, 32);
      g.lineTo(x + 16, 56);
      g.lineTo(x, 56);
      g.lineTo(x + 20, 32);
      g.fill();
    }
    g.fillStyle = 'rgba(0,0,0,.28)';
    g.fillRect(250, 0, 2, 64);
    cloth = new THREE.CanvasTexture(c);
    cloth.wrapS = cloth.wrapT = THREE.RepeatWrapping;
    cloth.colorSpace = THREE.SRGBColorSpace;
    cloth.anisotropy = 8;
  }
  const m = new THREE.MeshStandardMaterial({ color, map: cloth, roughness: 0.8 });
  m.userData.raw = true;
  return m;
}

function numberTexture(n) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#111';
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#fff';
  g.font = 'bold 96px sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(String(n), 64, 70);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Gate course: centre position, opening centre height. Direction is derived
// from the neighbouring gates so the course reads as a loop.
const COURSE = [
  { x: 0, z: -22, y: 2.0 },
  { x: 16, z: -46, y: 3.0 },
  { x: 42, z: -52, y: 5.0 },
  { x: 64, z: -30, y: 2.2 },
  { x: 58, z: 2, y: 1.6 },
  { x: 36, z: 22, y: 4.0 },
  { x: 10, z: 26, y: 2.5 },
  { x: -8, z: 8, y: 2.0 },
];

// Fixed training areas (see missions.js)
export const TRAINING = {
  brakeZ: -122,
  slalomZ: -150,
  orbit: { x: 28, z: -12 },
  eight: { x: 0, z: 140 }, // figure-eight pylons
  dollyZ: -172, // reverse-dolly lane
  // gate courses built by missions.js (kept clear of trees and rocks)
  courseWest: { x0: -180, x1: -108, z0: -48, z1: 46 },
  courseEast: { x0: 122, x1: 182, z0: -58, z1: 44 },
  courseNW: { x0: -102, x1: -42, z0: 120, z1: 176 },
  courseNE: { x0: 94, x1: 154, z0: 100, z1: 142 },
  courseSE: { x0: 84, x1: 142, z0: -152, z1: -94 },
  courseS: { x0: 42, x1: 102, z0: -190, z1: -162 },
};

// light-space axes, matching DirectionalLight's own shadow camera
const sunRight = new THREE.Vector3(0, 1, 0).cross(SUN).normalize();
const sunUp = new THREE.Vector3().crossVectors(SUN, sunRight).normalize();
const look = new THREE.Vector3();
const target = new THREE.Vector3();

export class World {
  constructor(scene) {
    this.scene = scene;
    this.boxes = []; // {min: Vector3, max: Vector3}
    this.cylinders = []; // {x, z, r, y0, y1}
    this.spheres = []; // {x, y, z, r}
    this.segments = []; // {a: Vector3, b: Vector3, r} (wires)
    this.dynamicBoxes = []; // moving cars, updated every frame
    this.discs = []; // spinning windmill blades {x, y, z, r, thick}
    this.water = []; // {x, z, r}
    this.zones = []; // keep-out circles for random placement {x, z, r}
    this.rects = []; // keep-out rectangles {x0, x1, z0, z1}
    this.gates = [];
    this.gateSize = { w: 3.0, h: 2.4 };
    // keep the training areas clear of random trees, rocks and bushes
    this.rects.push({ x0: -78, x1: 78, z0: TRAINING.brakeZ - 9, z1: TRAINING.brakeZ + 9 });
    this.rects.push({ x0: -78, x1: 78, z0: TRAINING.slalomZ - 13, z1: TRAINING.slalomZ + 13 });
    this.zones.push({ x: TRAINING.orbit.x, z: TRAINING.orbit.z, r: 21 });
    this.rects.push({ x0: TRAINING.eight.x - 42, x1: TRAINING.eight.x + 42, z0: TRAINING.eight.z - 32, z1: TRAINING.eight.z + 34 });
    this.rects.push({ x0: -40, x1: 40, z0: TRAINING.dollyZ - 8, z1: TRAINING.dollyZ + 8 });
    this.rects.push(TRACK_RECT); // race track (racetrack.js)
    this.rects.push(TRAINING.courseWest, TRAINING.courseEast, TRAINING.courseNW, TRAINING.courseNE, TRAINING.courseSE, TRAINING.courseS);
    this._build();
  }

  _build() {
    const s = this.scene;
    this.nature = new Nature(); // trees, rocks and repeated props
    this._light(0.0021);

    // Ground
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(800, 800),
      surface(new THREE.MeshLambertMaterial(), 'ground')
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    ground.userData.noBake = true;
    s.add(ground);
    this.grass = new Grass(s);

    this._pad();

    // Dirt path loosely following the course
    const pathMat = new THREE.MeshLambertMaterial({ color: '#8c7b61', polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    for (let i = 0; i < COURSE.length; i++) {
      const a = COURSE[i];
      const b = COURSE[(i + 1) % COURSE.length];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      const seg = new THREE.Mesh(new THREE.PlaneGeometry(2.2, len), pathMat);
      seg.rotation.x = -Math.PI / 2;
      seg.rotation.z = -Math.atan2(dx, -dz);
      seg.position.set((a.x + b.x) / 2, 0.005, (a.z + b.z) / 2);
      seg.receiveShadow = true;
      s.add(seg);
    }

    this._buildGates();
    this._buildBuildings();
    this.race = new RaceTrack(this);
    this._updateScenery = buildScenery(this, rng(2024));
    this._buildTrees();
    this._buildHoverTarget();
  }

  _light(haze) {
    const s = this.scene;
    s.background = HAZE.clone();
    s.fog = new THREE.FogExp2(HAZE, haze);

    // strong warm sun against weak blue sky light: the contrast between lit
    // and shaded sides is what makes shapes read as solid
    const hemi = new THREE.HemisphereLight('#a9c8f5', '#5f6b3a', 1.25);
    s.add(hemi);
    this.hemi = hemi;
    const sun = new THREE.DirectionalLight('#ffe9c8', 4.3);
    sun.castShadow = true;
    s.add(sun, sun.target);
    this.sun = sun;
    this.setShadows(2048, 70);
  }

  _pad() {
    const s = this.scene;
    // Launch pad
    const pad = new THREE.Mesh(
      new THREE.CircleGeometry(1.2, 48),
      new THREE.MeshLambertMaterial({ map: padTexture(), polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -12 })
    );
    pad.rotation.x = -Math.PI / 2;
    pad.position.y = 0.01;
    pad.receiveShadow = true;
    s.add(pad);
  }
  ground(x, z) {
    return groundAt(x, z);
  }

  _buildGates() {
    const { w, h } = this.gateSize;
    const t = 0.18; // bar thickness
    const postMat = new THREE.MeshLambertMaterial({ color: '#33363d' });
    for (let i = 0; i < COURSE.length; i++) {
      const g = COURSE[i];
      const prev = COURSE[(i - 1 + COURSE.length) % COURSE.length];
      const next = COURSE[(i + 1) % COURSE.length];
      const dir = new THREE.Vector3(next.x - prev.x, 0, next.z - prev.z).normalize();
      const center = new THREE.Vector3(g.x, g.y, g.z);
      const group = new THREE.Group();
      group.position.set(g.x, 0, g.z);
      group.rotation.y = Math.atan2(-dir.x, -dir.z); // local -Z = travel direction

      const frameMat = gateCloth('#ff7a1a');
      const top = g.y + h / 2;
      const bottom = g.y - h / 2;
      const bars = [
        // [cx, cy, sx, sy]
        [-(w / 2 + t / 2), top / 2 + t / 4, t, top + t / 2], // left post from ground
        [w / 2 + t / 2, top / 2 + t / 4, t, top + t / 2], // right post
        [0, top + t / 2, w + 2 * t, t], // top bar
      ];
      if (bottom > 0.3) bars.push([0, bottom - t / 2, w + 2 * t, t]); // bottom bar if raised
      const local = [];
      for (const [cx, cy, sx, sy] of bars) {
        const m = new THREE.Mesh(roundBar(sx, sy, t), frameMat);
        m.position.set(cx, cy, 0);
        m.castShadow = true;
        group.add(m);
        local.push({ cx, cy, hx: sx / 2, hy: sy / 2, hz: t / 2 });
      }
      // Number plate on top
      const plate = new THREE.Mesh(
        new THREE.PlaneGeometry(0.8, 0.8),
        new THREE.MeshBasicMaterial({ map: numberTexture(i + 1), side: THREE.DoubleSide })
      );
      plate.position.set(0, top + t + 0.45, 0);
      group.add(plate);
      // feet
      for (const sx of [-1, 1]) {
        const foot = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.1, 0.8), postMat);
        foot.position.set(sx * (w / 2 + t / 2), 0.05, 0);
        group.add(foot);
      }
      this.scene.add(group);
      const right = new THREE.Vector3(1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), group.rotation.y);
      this.gates.push({ index: i, center, dir, right, group, frameMat, bars: local, yaw: group.rotation.y });
    }
  }

  _nearCourse(x, z, margin) {
    if (Math.hypot(x, z) < 10) return true;
    for (let i = 0; i < COURSE.length; i++) {
      const a = COURSE[i];
      const b = COURSE[(i + 1) % COURSE.length];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const t = Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / (abx * abx + abz * abz)));
      if (Math.hypot(x - (a.x + abx * t), z - (a.z + abz * t)) < margin) return true;
    }
    return false;
  }

  _buildTrees() {
    const r = rng(42);
    const N = 380;
    let n = 0;
    let tries = 0;
    while (n < N && tries < 5000) {
      tries++;
      const x = (r() - 0.5) * 300;
      const z = (r() - 0.5) * 300;
      // denser near the course for slalom practice, but never on the line
      if (this._nearCourse(x, z, 5)) continue;
      if (Math.hypot(x, z) > 180 || this.blocked(x, z, 3)) continue;
      const trunkH = 1.5 + r() * 2;
      const crownH = 3 + r() * 5;
      const crownR = 1.2 + r() * 1.6;
      const pick = r();
      r();
      this.nature.fir(x, z, trunkH + crownH, crownR, pick);
      // some undergrowth at the foot of the tree (nothing to crash into)
      if (chance(x, z) < 0.5) {
        const a = chance(x, z, 1) * 6.28;
        const d = 0.7 + chance(x, z, 2);
        this.nature.shrub(x + Math.cos(a) * d, z + Math.sin(a) * d, 0.7 + 0.5 * chance(x, z, 3), chance(x, z, 4));
      }
      this.cylinders.push({ x, z, r: 0.25, y0: 0, y1: trunkH });
      // crown as a stack of shrinking cylinders (approximates the cone)
      for (let k = 0; k < 3; k++) {
        const y0 = trunkH + (crownH * k) / 3;
        const rr = crownR * (1 - (k + 0.5) / 3) * 0.9;
        this.cylinders.push({ x, z, r: rr, y0, y1: y0 + crownH / 3 });
      }
      n++;
    }
  }

  _buildBuildings() {
    const r = rng(99);
    const spots = [
      // three southern buildings made room for the race track
      [-30, -40], [-45, -10], [-35, 30], [95, 10], [80, 45],
    ];
    for (const [x, z] of spots) {
      const w = 6 + r() * 8;
      const d = 6 + r() * 8;
      const h = 4 + r() * 10;
      r(); // (once picked the wall colour)
      // modelled for exactly this size (art/place.py)
      this.scene.add(piece('block_' + spots.findIndex((q) => q[0] === x && q[1] === z), x, 0, z));
      this.boxes.push({ min: new THREE.Vector3(x - w / 2 - 0.2, 0, z - d / 2 - 0.2), max: new THREE.Vector3(x + w / 2 + 0.2, h + 0.4, z + d / 2 + 0.2) });
      this.zones.push({ x, z, r: Math.max(w, d) * 0.75 + 2 });
    }
    // A few tall poles to fly around
    const poleMat = new THREE.MeshLambertMaterial({ color: '#e8e8e8' });
    const stripe = new THREE.MeshLambertMaterial({ color: '#d33' });
    for (const [x, z] of [[-18, -18], [-22, -30], [-14, -42], [-24, -54]]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 8, 10), poleMat);
      p.position.set(x, 4, z);
      p.castShadow = true;
      this.scene.add(p);
      const s = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.6, 10), stripe);
      s.position.set(x, 7.6, z);
      this.scene.add(s);
      this.cylinders.push({ x, z, r: 0.2, y0: 0, y1: 8 });
      this.zones.push({ x, z, r: 2 });
    }
  }

  blocked(x, z, margin = 0) {
    if (this._nearCourse(x, z, margin + 2)) return true;
    for (const c of this.zones) if (Math.hypot(x - c.x, z - c.z) < c.r + margin) return true;
    for (const q of this.rects) if (x > q.x0 - margin && x < q.x1 + margin && z > q.z0 - margin && z < q.z1 + margin) return true;
    return false;
  }

  update(dt, t, cam) {
    this._updateScenery(dt, t, cam);
    this.nature.update(cam);
    // Live shadows cover the area ahead of the camera. Move in whole texels,
    // otherwise shadow edges crawl while flying.
    const { size, reach } = this.shadow;
    cam.getWorldDirection(look);
    const flat = Math.hypot(look.x, look.z) || 1;
    const ahead = (reach * 0.62 * Math.min(1, flat * 1.4)) / flat;
    const at = target.set(cam.position.x + look.x * ahead, 0, cam.position.z + look.z * ahead);
    at.y = groundAt(at.x, at.z);
    const gx = at.x;
    const gz = at.z;
    const along = at.dot(SUN); // keeps the lit slab around places far from the pad
    const texel = (reach * 2) / size;
    const u = Math.round(at.dot(sunRight) / texel) * texel;
    const v = Math.round(at.dot(sunUp) / texel) * texel;
    at.copy(sunRight).multiplyScalar(u).addScaledVector(sunUp, v).addScaledVector(SUN, along);
    this.sun.target.position.copy(at);
    this.sun.position.copy(at).addScaledVector(SUN, 220);
    // centre of that area on the ground, for the hand-over to baked shadows
    shared.uShadowAt.value.set(gx, gz, reach);
  }

  setShadows(size, reach) {
    this.shadow = { size, reach };
    const { shadow } = this.sun;
    shadow.mapSize.set(size, size);
    const c = shadow.camera;
    c.left = c.bottom = -reach;
    c.right = c.top = reach;
    c.near = 1;
    c.far = 440;
    c.updateProjectionMatrix();
    shadow.normalBias = 0.05 + (reach * 0.9) / size;
    shadow.bias = -0.0002;
    shadow.map?.dispose();
    shadow.map = null;
  }

  _buildHoverTarget() {
    const g = new THREE.Group();
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(1.3, 1.5, 48),
      new THREE.MeshBasicMaterial({ color: '#00e0ff', side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.02;
    g.add(ring);
    // translucent column showing the height band to hold
    const band = new THREE.Mesh(
      new THREE.CylinderGeometry(1.5, 1.5, 2, 32, 1, true),
      new THREE.MeshBasicMaterial({ color: '#00e0ff', transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false })
    );
    band.position.y = 3;
    g.add(band);
    g.visible = false;
    this.scene.add(g);
    this.hoverTarget = { group: g, band, ring, x: 0, z: 0, yMin: 2, yMax: 4, radius: 1.5 };
  }

  placeHoverTarget(r) {
    const t = this.hoverTarget;
    let x, z;
    do {
      x = (r() - 0.5) * 40;
      z = -5 - r() * 25;
    } while (Math.hypot(x, z) < 6);
    const yMin = 1.5 + Math.floor(r() * 4);
    t.x = x;
    t.z = z;
    t.yMin = yMin;
    t.yMax = yMin + 2;
    t.group.position.set(x, 0, z);
    t.band.position.y = yMin + 1;
  }

  setGateHighlight(nextIndex, active) {
    for (const g of this.gates) {
      const isNext = active && g.index === nextIndex;
      g.frameMat.color.set(isNext ? '#19e36b' : '#ff7a1a');
      g.frameMat.emissive.set(isNext ? '#0a6b2f' : '#933505');
    }
  }

  // Returns a reason string if a sphere at p with radius r hits anything solid.
  collides(p, r) {
    for (const w of this.water) {
      if (p.y < (w.y ?? 0) + r + 0.08 && Math.hypot(p.x - w.x, p.z - w.z) < w.r) return '掉進湖裡';
    }
    for (const sph of this.spheres) {
      if ((p.x - sph.x) ** 2 + (p.y - sph.y) ** 2 + (p.z - sph.z) ** 2 < (sph.r + r) ** 2) return '撞到障礙物';
    }
    for (const b of this.dynamicBoxes) {
      if (p.x > b.min.x - r && p.x < b.max.x + r && p.y > b.min.y - r && p.y < b.max.y + r && p.z > b.min.z - r && p.z < b.max.z + r) return '被車撞了';
    }
    for (const sg of this.segments) {
      if (Math.abs(p.z - sg.a.z) > 1 || p.x < Math.min(sg.a.x, sg.b.x) - 1 || p.x > Math.max(sg.a.x, sg.b.x) + 1) continue;
      const abx = sg.b.x - sg.a.x, aby = sg.b.y - sg.a.y, abz = sg.b.z - sg.a.z;
      const t = Math.max(0, Math.min(1, ((p.x - sg.a.x) * abx + (p.y - sg.a.y) * aby + (p.z - sg.a.z) * abz) / (abx * abx + aby * aby + abz * abz)));
      const dx = p.x - (sg.a.x + abx * t), dy = p.y - (sg.a.y + aby * t), dz = p.z - (sg.a.z + abz * t);
      if (dx * dx + dy * dy + dz * dz < (sg.r + r) ** 2) return '撞到電線';
    }
    for (const d of this.discs) {
      if (Math.abs(p.z - d.z) < d.thick + r && Math.hypot(p.x - d.x, p.y - d.y) < d.r + r) return '被風車葉片打到';
    }
    for (const b of this.boxes) {
      const cx = Math.max(b.min.x, Math.min(p.x, b.max.x));
      const cy = Math.max(b.min.y, Math.min(p.y, b.max.y));
      const cz = Math.max(b.min.z, Math.min(p.z, b.max.z));
      if ((p.x - cx) ** 2 + (p.y - cy) ** 2 + (p.z - cz) ** 2 < r * r) return '撞到障礙物';
    }
    for (const c of this.cylinders) {
      if (p.y < c.y0 - r || p.y > c.y1 + r) continue;
      if ((p.x - c.x) ** 2 + (p.z - c.z) ** 2 < (c.r + r) ** 2) return '撞到障礙物';
    }
    for (const g of this.gates) {
      const dx = p.x - g.center.x;
      const dz = p.z - g.center.z;
      if (dx * dx + dz * dz > 64) continue;
      // into gate-local space
      const c = Math.cos(-g.yaw);
      const s = Math.sin(-g.yaw);
      const lx = dx * c + dz * s;
      const lz = -dx * s + dz * c;
      const ly = p.y;
      for (const b of g.bars) {
        if (
          Math.abs(lx - b.cx) < b.hx + r &&
          Math.abs(ly - b.cy) < b.hy + r &&
          Math.abs(lz) < b.hz + r
        ) return '撞到圈';
      }
    }
    return false;
  }

  // Did the segment a->b pass through gate g's opening in the right direction?
  passedGate(g, a, b) {
    const da = (a.x - g.center.x) * g.dir.x + (a.z - g.center.z) * g.dir.z;
    const db = (b.x - g.center.x) * g.dir.x + (b.z - g.center.z) * g.dir.z;
    if (!(da < 0 && db >= 0)) return false;
    const lateral = (b.x - g.center.x) * g.right.x + (b.z - g.center.z) * g.right.z;
    return Math.abs(lateral) < this.gateSize.w / 2 && Math.abs(b.y - g.center.y) < this.gateSize.h / 2;
  }
}

export { rng };
