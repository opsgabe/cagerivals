// Collapses the many small fixed meshes in a group into one mesh per material,
// which cuts draw calls. Instanced meshes, multi-material meshes and anything
// marked `userData.keepSeparate` are left alone.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export function mergeStatic(root) {
  root.updateMatrixWorld(true);
  const buckets = new Map();
  const merged = [];

  root.traverse((object) => {
    if (!object.isMesh || object.isInstancedMesh) return;
    if (Array.isArray(object.material) || object.userData.keepSeparate) return;
    const key = `${object.material.uuid}|${object.castShadow}|${object.receiveShadow}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(object);
  });

  for (const meshes of buckets.values()) {
    if (meshes.length < 2) continue;
    const parts = meshes.map((mesh) => {
      const source = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
      const part = new THREE.BufferGeometry();
      for (const name of ['position', 'normal', 'uv']) part.setAttribute(name, source.getAttribute(name));
      return part.applyMatrix4(mesh.matrixWorld);
    });
    const combined = new THREE.Mesh(mergeGeometries(parts), meshes[0].material);
    combined.castShadow = meshes[0].castShadow;
    combined.receiveShadow = meshes[0].receiveShadow;
    for (const mesh of meshes) mesh.removeFromParent();
    merged.push(combined);
  }

  for (const mesh of merged) root.add(mesh);
  return root;
}
