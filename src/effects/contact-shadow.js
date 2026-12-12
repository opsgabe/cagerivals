// A soft dark blob on the mat under a fighter, so the feet look planted even with shadow maps off (the medium and low quality
// tiers turn them off). It is centred under the bones it is given and grows to cover them, so it also lies under a fighter who
// is down. With shadow maps on it darkens the contact under the feet a little more, as a real contact shadow does.
import * as THREE from 'three';

const SIZE = 64, OPACITY = 0.45, MARGIN = 0.3; // texture pixels; darkness at the centre; metres past the outermost bone
let texture = null;
function blobTexture() { // alpha falls off as (1 - r)^2 from the centre; one texture shared by every blob
  if (texture) return texture;
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const r = Math.hypot(x + 0.5 - SIZE / 2, y + 0.5 - SIZE / 2) / (SIZE / 2);
    data[(y * SIZE + x) * 4 + 3] = Math.round(255 * Math.max(0, 1 - r) ** 2);
  }
  texture = new THREE.DataTexture(data, SIZE, SIZE);
  texture.magFilter = texture.minFilter = THREE.LinearFilter; // a DataTexture is nearest-filtered by default
  texture.needsUpdate = true;
  return texture;
}

const _pts = [], _c = new THREE.Vector3();
export function createContactShadow(scene, floorY = 0) {
  const material = new THREE.MeshBasicMaterial({ color: 0x000000, map: blobTexture(), transparent: true, opacity: OPACITY, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), material);
  mesh.name = 'contact-shadow';
  mesh.position.y = floorY + 0.005;
  scene.add(mesh);
  return {
    mesh,
    // Centres the blob under the bones (their mean on the mat) and sizes it to reach past the furthest one.
    place(bones, visible = true) {
      mesh.visible = visible;
      if (!visible) return;
      _c.set(0, 0, 0);
      bones.forEach((b, i) => _c.add(b.getWorldPosition(_pts[i] ??= new THREE.Vector3())));
      _c.divideScalar(bones.length);
      let reach = 0;
      for (let i = 0; i < bones.length; i++) reach = Math.max(reach, Math.hypot(_pts[i].x - _c.x, _pts[i].z - _c.z));
      const size = 2 * (reach + MARGIN);
      mesh.position.x = _c.x; mesh.position.z = _c.z;
      mesh.scale.set(size, 1, size);
    },
    dispose() { scene.remove(mesh); mesh.geometry.dispose(); material.dispose(); },
  };
}
