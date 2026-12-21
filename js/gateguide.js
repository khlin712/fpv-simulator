// Shows which way to fly through the next gate:
//  - the gate opening gets a green face on the entry side and a red ✕ face on
//    the exit side (each face is one-sided, so you only see the one you face)
//  - flat green chevrons slide toward the gate along the approach
//    (for a horizontal hoop they hang above it and point down)
// Works with any gate that has { center, dir, w, h, hoop }.
import * as THREE from '../vendor/three.module.js';

function faceTexture(kind) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  if (kind === 'go') {
    g.fillStyle = 'rgba(25,227,107,0.08)';
    g.fillRect(0, 0, 256, 256);
    g.strokeStyle = 'rgba(25,227,107,0.95)';
    g.lineWidth = 6;
    g.strokeRect(6, 6, 244, 244);
    // corner brackets read well at a distance
    g.lineWidth = 12;
    for (const [x, y, dx, dy] of [
      [12, 12, 1, 1],
      [244, 12, -1, 1],
      [12, 244, 1, -1],
      [244, 244, -1, -1],
    ]) {
      g.beginPath();
      g.moveTo(x, y + dy * 60);
      g.lineTo(x, y);
      g.lineTo(x + dx * 60, y);
      g.stroke();
    }
  } else {
    g.fillStyle = 'rgba(229,57,53,0.12)';
    g.fillRect(0, 0, 256, 256);
    g.strokeStyle = 'rgba(229,57,53,0.95)';
    g.lineCap = 'round';
    g.lineWidth = 16;
    g.beginPath();
    g.moveTo(64, 64);
    g.lineTo(192, 192);
    g.moveTo(192, 64);
    g.lineTo(64, 192);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function chevronGeometry() {
  // a flat ">" pointing along -Z, 1.6 m wide
  const s = new THREE.Shape();
  s.moveTo(0, -0.55);
  s.lineTo(0.8, 0.25);
  s.lineTo(0.8, 0.6);
  s.lineTo(0, -0.2);
  s.lineTo(-0.8, 0.6);
  s.lineTo(-0.8, 0.25);
  s.closePath();
  const geo = new THREE.ShapeGeometry(s);
  geo.rotateX(Math.PI / 2); // lie flat, tip toward -Z
  return geo;
}

export class GateGuide {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.visible = false;
    scene.add(this.group);
    const faceGeo = new THREE.PlaneGeometry(1, 1);
    const faceMat = (kind) =>
      new THREE.MeshBasicMaterial({
        map: faceTexture(kind),
        transparent: true,
        depthWrite: false,
        side: THREE.FrontSide,
        fog: false,
      });
    this.go = new THREE.Mesh(faceGeo, faceMat('go'));
    this.no = new THREE.Mesh(faceGeo, faceMat('no'));
    this.go.renderOrder = this.no.renderOrder = 2;
    this.chevMat = new THREE.MeshBasicMaterial({
      color: '#19e36b',
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
      fog: false,
    });
    const chevGeo = chevronGeometry();
    this.chevrons = [0, 1, 2, 3].map(() => {
      const m = new THREE.Mesh(chevGeo, this.chevMat.clone());
      m.renderOrder = 2;
      this.group.add(m);
      return m;
    });
    this.group.add(this.go, this.no);
    this.gate = null;
  }
  setGate(gate) {
    this.gate = gate;
    this.group.visible = !!gate;
    if (!gate) return;
    const { center, dir, w, h, hoop } = gate;
    const yaw = Math.atan2(-dir.x, -dir.z); // local -Z = travel direction
    if (hoop) {
      // a horizontal ring, passed downward: green face looks up, red looks down
      const r = (gate.r ?? w / 2) * 1.35;
      for (const [m, up] of [
        [this.go, true],
        [this.no, false],
      ]) {
        m.position.set(center.x, center.y + (up ? 0.02 : -0.02), center.z);
        m.rotation.set(up ? -Math.PI / 2 : Math.PI / 2, 0, 0);
        m.scale.set(r, r, 1);
      }
    } else {
      for (const [m, entry] of [
        [this.go, true],
        [this.no, false],
      ]) {
        // the entry face faces back toward the approaching drone (+dir side is the exit)
        m.position.copy(center).addScaledVector(dir, entry ? -0.03 : 0.03);
        m.rotation.set(0, entry ? yaw : yaw + Math.PI, 0);
        m.scale.set(w * 0.98, h * 0.98, 1);
      }
    }
    this.yaw = yaw;
  }
  update(t, camPos) {
    const g = this.gate;
    if (!g) return;
    const phase = (t * 0.9) % 1; // chevrons slide toward the gate
    const { center, dir } = g;
    const near = camPos.distanceTo(center) < 4 ? 0.3 : 1; // fade when you're at the gate
    const face = Math.atan2(camPos.x - center.x, camPos.z - center.z);
    for (let i = 0; i < this.chevrons.length; i++) {
      const m = this.chevrons[i];
      const k = i + 1 - phase; // 0..4 steps from the gate
      const fade = Math.max(0, Math.min(1, k / 0.6, (4 - k) / 0.8));
      m.visible = fade > 0.02;
      m.material.opacity = 0.6 * fade * near;
      if (g.hoop) {
        // stacked above the ring, tip down, turned toward the camera
        m.position.set(center.x, center.y + 1.0 + k * 1.4, center.z);
        m.rotation.set(-Math.PI / 2, face, 0, 'YXZ');
        m.scale.setScalar(0.6);
      } else {
        m.position.copy(center).addScaledVector(dir, -(0.8 + k * 2.4));
        m.position.y = center.y - Math.min(0.5, g.h * 0.2);
        // tip along the travel direction, tilted up so it reads from behind
        m.rotation.set(0.6, this.yaw, 0, 'YXZ');
        m.scale.setScalar(Math.min(0.6, g.w / 4));
      }
    }
  }
  dispose() {
    this.scene.remove(this.group);
  }
}

// +1 entry side, -1 exit side, for a point p (hoops: above = entry)
export function gateSide(gate, p) {
  if (gate.hoop) return p.y > gate.center.y ? 1 : -1;
  return (p.x - gate.center.x) * gate.dir.x + (p.z - gate.center.z) * gate.dir.z < 0 ? 1 : -1;
}

// true when the drone just went through the gate's opening the wrong way
export function wrongWay(gate, a, b) {
  const c = gate.center;
  if (gate.hoop) {
    const r = gate.r ?? gate.w / 2;
    return a.y < c.y && b.y >= c.y && Math.hypot(b.x - c.x, b.z - c.z) < r;
  }
  const da = (a.x - c.x) * gate.dir.x + (a.z - c.z) * gate.dir.z;
  const db = (b.x - c.x) * gate.dir.x + (b.z - c.z) * gate.dir.z;
  if (!(da >= 0 && db < 0)) return false;
  const rx = -gate.dir.z;
  const rz = gate.dir.x;
  const lateral = (b.x - c.x) * rx + (b.z - c.z) * rz;
  return Math.abs(lateral) < gate.w / 2 && Math.abs(b.y - c.y) < gate.h / 2;
}
