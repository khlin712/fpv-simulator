import * as THREE from '../vendor/three.module.js';
import { F1 } from './place.js';

// Joins the thousands of small still meshes into one mesh per material and
// map square. The picture is the same; the computer issues far fewer draws.

const CELL = F1 ? 240 : 90;

function keyOf(m) {
  return [
    m.type,
    m.color.getHex(),
    m.emissive?.getHex(),
    m.map?.uuid,
    m.userData.surface,
    m.customProgramCacheKey(),
    m.side,
    m.polygonOffset && m.polygonOffsetFactor + ',' + m.polygonOffsetUnits,
    m.vertexColors,
    m.alphaTest,
    m.flatShading,
  ].join('|');
}

export function mergeStill(scene) {
  const bins = new Map();
  const gone = [];
  const collect = (o) => {
    if (!o.visible || o.userData.moving || o.userData.noBake) return;
    for (const c of o.children) collect(c);
    if (!o.isMesh || o.isInstancedMesh || o.children.length) return;
    const mats = [o.material].flat();
    if (!mats.every((m) => m.isMeshLambertMaterial && !m.transparent)) return;
    const g = o.geometry;
    if (g.isInstancedBufferGeometry || !g.attributes.normal || g.attributes.road || o.userData.whole) return;
    o.updateWorldMatrix(true, false);
    const at = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
    const cell = Math.round(at.x / CELL) + ',' + Math.round(at.z / CELL);
    const total = g.index ? g.index.count : g.attributes.position.count;
    const parts = Array.isArray(o.material) ? g.groups : [{ start: 0, count: total, materialIndex: 0 }];
    for (const p of parts) {
      const m = mats[p.materialIndex];
      const k = [cell, keyOf(m), o.castShadow, o.receiveShadow].join('/');
      if (!bins.has(k)) bins.set(k, { m, cast: o.castShadow, receive: o.receiveShadow, list: [] });
      bins.get(k).list.push({ o, start: p.start, count: Math.min(p.count, total - p.start) });
    }
    gone.push(o);
  };
  for (const c of [...scene.children]) collect(c);

  const v = new THREE.Vector3();
  const nm = new THREE.Matrix3();
  for (const { m, cast, receive, list } of bins.values()) {
    const pos = [];
    const nor = [];
    const uv = [];
    const col = [];
    const idx = [];
    for (const { o, start, count } of list) {
      const g = o.geometry;
      const a = g.attributes;
      const seen = new Map();
      nm.getNormalMatrix(o.matrixWorld);
      const order = [0, 1, 2];
      if (o.matrixWorld.determinant() < 0) order.reverse();
      for (let t = start; t < start + count; t += 3)
        for (const k of order) {
          const i = g.index ? g.index.getX(t + k) : t + k;
          if (!seen.has(i)) {
            seen.set(i, pos.length / 3);
            v.fromBufferAttribute(a.position, i).applyMatrix4(o.matrixWorld);
            pos.push(v.x, v.y, v.z);
            v.fromBufferAttribute(a.normal, i).applyMatrix3(nm).normalize();
            nor.push(v.x, v.y, v.z);
            if (m.map) uv.push(a.uv.getX(i), a.uv.getY(i));
            if (m.vertexColors) col.push(a.color.getX(i), a.color.getY(i), a.color.getZ(i));
          }
          idx.push(seen.get(i));
        }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    if (m.map) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    if (m.vertexColors) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    const mesh = new THREE.Mesh(g, m);
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    mesh.matrixAutoUpdate = false;
    scene.add(mesh);
  }
  for (const o of gone) o.removeFromParent();
  return { before: gone.length, after: bins.size };
}
