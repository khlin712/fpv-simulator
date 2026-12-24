import * as THREE from '../vendor/three.module.js';

const DEG = Math.PI / 180;
export const views = ['fpv', 'chase', 'ground'];

// World-fixed eye, five metres behind the launch pad. Let the aircraft
// cross the central part of the frame before turning the observer's head.
export class Observer {
  constructor() {
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.05, 1500);
    this.camera.position.set(0, 1.65, 5);
    this.delta = new THREE.Vector3();
    this.reset();
  }
  reset() {
    this.yaw = 0;
    this.pitch = 0;
  }
  update(pos, aspect, fov, track, lockPitch = -8) {
    const c = this.camera;
    if (c.aspect !== aspect || c.fov !== fov) {
      c.aspect = aspect;
      c.fov = fov;
      c.updateProjectionMatrix();
    }
    const { x, y, z } = this.delta.subVectors(pos, c.position);
    const horizontal = Math.hypot(x, z);
    if (track) {
      const hfov = 2 * Math.atan(Math.tan((fov * DEG) / 2) * aspect);
      if (horizontal > 0.01) {
        const error = Math.atan2(-x, -z) - this.yaw;
        const turn = Math.atan2(Math.sin(error), Math.cos(error));
        this.yaw += turn - THREE.MathUtils.clamp(turn, -hfov * 0.29, hfov * 0.29);
      }
      const margin = fov * DEG * 0.2;
      const pitch = Math.atan2(y, horizontal);
      this.pitch = THREE.MathUtils.clamp(this.pitch, pitch - margin, pitch + margin);
    } else {
      this.yaw = 0;
      this.pitch = lockPitch * DEG;
    }
    c.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    c.updateMatrixWorld();
    return c;
  }
}

export const noseStart = new THREE.Vector3(0, 2.55, -3);
export const noseTargets = [-2.35, 0, 2.35, 0];
// Use the actual attitude for A/M. drone.yaw alone is only valid in GPS modes.
const forward = new THREE.Vector3();
export function noseCheck(d, index) {
  const heading = forward.set(0, 0, -1).applyQuaternion(d.quat);
  const aligned = heading.z > Math.cos(25 * DEG) * Math.hypot(heading.x, heading.z);
  const dx = noseTargets[index] - d.pos.x,
    dy = noseStart.y - d.pos.y,
    dz = noseStart.z - d.pos.z;
  const inside = Math.hypot(dx, dy, dz) <= 0.65;
  return { aligned, inside, ready: aligned && inside && d.armed && d.speed < 0.65, dx, dy, dz };
}
