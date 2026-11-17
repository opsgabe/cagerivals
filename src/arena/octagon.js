// The cage: a raised eight-sided platform with a canvas mat, padded posts,
// chain-link panels, two gates and a red and a blue corner.
// Flat k faces the angle k * 45 degrees, where 0 is +X and 90 is +Z.

import * as THREE from 'three';

const EIGHTH = Math.PI / 8;

export function buildOctagon(cfg, mats) {
  const c = cfg.cage;
  const group = new THREE.Group();
  group.name = 'octagon';

  const inradius = c.acrossFlats / 2;
  const circumradius = inradius / Math.cos(EIGHTH);
  const side = 2 * inradius * Math.tan(EIGHTH);
  const top = c.platformHeight;

  const black = mats.vinylBlack;
  const red = mats.vinylRed;
  const blue = mats.vinylBlue;
  const padFor = (flat) => (flat === c.redFlat ? red : flat === c.blueFlat ? blue : black);

  // Platform with a branded skirt.
  const platformRadius = (inradius + c.apron) / Math.cos(EIGHTH);
  const platform = new THREE.Mesh(
    new THREE.CylinderGeometry(platformRadius, platformRadius, top, 8, 1, false, EIGHTH),
    [mats.skirt, black, black],
  );
  platform.position.y = top / 2;
  platform.castShadow = true;
  platform.receiveShadow = true;
  group.add(platform);

  // Canvas mat inside the fence.
  const mat = new THREE.Mesh(
    new THREE.CircleGeometry(circumradius, 8, EIGHTH, Math.PI * 2),
    mats.mat,
  );
  mat.rotation.x = -Math.PI / 2;
  mat.position.y = top + 0.012;
  mat.receiveShadow = true;
  group.add(mat);

  // Fence panels, top and bottom pads, gate frames.
  const fence = mats.fence;
  fence.map.repeat.set(side / 0.09, c.fenceHeight / 0.09);
  const panelGeometry = new THREE.PlaneGeometry(side - 0.3, c.fenceHeight);
  const railGeometry = new THREE.BoxGeometry(side - 0.28, 0.17, 0.17);
  const frameSide = new THREE.BoxGeometry(0.07, c.fenceHeight - 0.2, 0.07);

  for (let k = 0; k < 8; k++) {
    const angle = (k * Math.PI) / 4;
    const flat = new THREE.Group();
    flat.position.set(Math.cos(angle) * inradius, top, Math.sin(angle) * inradius);
    flat.rotation.y = Math.PI / 2 - angle; // local +Z points outward

    const panel = new THREE.Mesh(panelGeometry, fence);
    panel.position.y = c.fenceHeight / 2;
    flat.add(panel);

    const topRail = new THREE.Mesh(railGeometry, padFor(k));
    topRail.position.y = c.fenceHeight;
    topRail.castShadow = true;
    flat.add(topRail);

    const bottomRail = new THREE.Mesh(railGeometry, black);
    bottomRail.position.y = 0.085;
    flat.add(bottomRail);

    if (c.gateFlats.includes(k)) {
      for (const x of [-0.6, 0.6]) {
        const post = new THREE.Mesh(frameSide, black);
        post.position.set(x, c.fenceHeight / 2, 0);
        flat.add(post);
      }
      // Steps from the floor up to the gate.
      for (let s = 0; s < 3; s++) {
        const step = new THREE.Mesh(new THREE.BoxGeometry(1.6, top * (1 - (s + 1) / 4), 0.34), black);
        step.position.set(0, -top + step.geometry.parameters.height / 2, c.apron + 0.17 + s * 0.34);
        flat.add(step);
      }
    }
    group.add(flat);
  }

  // Padded posts at the eight corners.
  const postGeometry = new THREE.CylinderGeometry(0.15, 0.15, c.fenceHeight + 0.1, 12);
  for (let k = 0; k < 8; k++) {
    const angle = EIGHTH + (k * Math.PI) / 4;
    // Post k sits between flat k and flat k + 1.
    const material = [k, (k + 1) % 8].includes(c.redFlat) ? red
      : [k, (k + 1) % 8].includes(c.blueFlat) ? blue : black;
    const post = new THREE.Mesh(postGeometry, material);
    post.position.set(Math.cos(angle) * circumradius, top + (c.fenceHeight + 0.1) / 2, Math.sin(angle) * circumradius);
    post.castShadow = true;
    group.add(post);
  }

  const cornerPoint = (flat, distance) => {
    const angle = (flat * Math.PI) / 4;
    return new THREE.Vector3(Math.cos(angle) * distance, top, Math.sin(angle) * distance);
  };

  return {
    group,
    // Used by gameplay code to keep fighters inside the fence and to place them.
    bounds: { shape: 'octagon', inradius: inradius - 0.2, floorY: top },
    spawnPoints: { red: cornerPoint(c.redFlat, inradius - 1.5), blue: cornerPoint(c.blueFlat, inradius - 1.5) },
    corners: { red: cornerPoint(c.redFlat, inradius), blue: cornerPoint(c.blueFlat, inradius) },
  };
}
