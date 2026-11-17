// Free orbit camera plus named viewpoints around the arena.

import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export const VIEWS = {
  cageside: { position: [0, 3.4, 13.5], target: [0, 2.3, 0] },
  lower: { position: [7, 8.3, 28.2], target: [0, 1.6, 0] },
  upper: { position: [56, 21.6, 22], target: [0, 2, 0] },
  overview: { position: [-38, 18.9, 30], target: [0, 3, 0] },
  // A fighter's view stepping out of the tunnel onto the diagonal walkout aisle.
  walkout: { position: [16.1, 1.75, 16.2], target: [0, 2.6, 0] },
  // Seated eye height in the front row, beside the commentary desk.
  frontrow: { position: [3.4, 1.22, 10.35], target: [0, 2.5, 0] },
};

export function createCameraRig(camera, domElement) {
  const controls = new OrbitControls(camera, domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  // Allows looking up from a seat; the floor check in update() keeps the
  // camera above ground.
  controls.maxPolarAngle = Math.PI * 0.62;
  controls.minDistance = 1;
  controls.maxDistance = 62; // keeps the camera inside the building

  let current = null;
  function place(position, target) {
    camera.position.set(...position);
    controls.target.set(...target);
    controls.update();
  }
  function setView(name) {
    const view = VIEWS[name];
    if (!view) return;
    current = name;
    place(view.position, view.target);
  }
  // A free viewpoint, used for close-up checks: ?cam=x,y,z&target=x,y,z
  function setCustom(position, target) {
    current = 'custom';
    place(position, target);
  }

  return {
    controls,
    setView,
    setCustom,
    get view() { return current; },
    names: Object.keys(VIEWS),
    update() {
      controls.update();
      if (camera.position.y < 0.4) camera.position.y = 0.4;
    },
  };
}
