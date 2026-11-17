// Free orbit camera plus named viewpoints around the arena.

import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export const VIEWS = {
  cageside: { position: [0, 3.4, 13.5], target: [0, 2.3, 0] },
  lower: { position: [7, 7.3, 27.5], target: [0, 1.8, 0] },
  upper: { position: [56, 22.2, 22], target: [0, 2, 0] },
  overview: { position: [-38, 19.5, 30], target: [0, 3, 0] },
  walkout: { position: [36, 1.9, 0], target: [0, 2.6, 0] },
};

export function createCameraRig(camera, domElement) {
  const controls = new OrbitControls(camera, domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI * 0.495; // never below the floor
  controls.minDistance = 3;
  controls.maxDistance = 62; // keeps the camera inside the building

  let current = null;
  function setView(name) {
    const view = VIEWS[name];
    if (!view) return;
    current = name;
    camera.position.set(...view.position);
    controls.target.set(...view.target);
    controls.update();
  }

  return {
    controls,
    setView,
    get view() { return current; },
    names: Object.keys(VIEWS),
    update: () => controls.update(),
  };
}
