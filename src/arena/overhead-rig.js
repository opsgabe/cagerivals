// The square lighting truss hung over the cage, its light fixtures, and the
// four big screens that face each side of the bowl.

import * as THREE from 'three';

export function buildOverheadRig(cfg, mats) {
  const r = cfg.rig;
  const group = new THREE.Group();
  group.name = 'overhead-rig';
  const half = r.size / 2;

  const { steel, lens, screen } = mats;

  // Truss chords: top and bottom rectangles plus a grid across the middle.
  const chord = (length) => new THREE.BoxGeometry(length, 0.12, 0.12);
  const addBeam = (geometry, x, y, z, turn) => {
    const beam = new THREE.Mesh(geometry, steel);
    beam.position.set(x, y, z);
    if (turn) beam.rotation.y = Math.PI / 2;
    group.add(beam);
  };
  const long = chord(r.size);
  for (const y of [r.y, r.y + r.depth]) {
    for (let i = 0; i <= 4; i++) {
      const offset = -half + (r.size * i) / 4;
      addBeam(long, 0, y, offset, false);
      addBeam(long, offset, y, 0, true);
    }
  }
  // Vertical webs at the grid nodes.
  const web = new THREE.BoxGeometry(0.08, r.depth, 0.08);
  for (let i = 0; i <= 4; i++) {
    for (let j = 0; j <= 4; j++) {
      addBeam(web, -half + (r.size * i) / 4, r.y + r.depth / 2, -half + (r.size * j) / 4, false);
    }
  }

  // Light fixtures under the grid, drawn as two instanced meshes.
  const spots = [];
  for (let i = 0; i <= 8; i++) {
    for (let j = 0; j <= 8; j++) {
      if ((i + j) % 2 === 0) spots.push([-half + (r.size * i) / 8, -half + (r.size * j) / 8]);
    }
  }
  const cans = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.2, 0.26, 0.5, 10), steel, spots.length);
  const lenses = new THREE.InstancedMesh(new THREE.CircleGeometry(0.24, 12), lens, spots.length);
  const m = new THREE.Matrix4();
  const down = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
  const one = new THREE.Vector3(1, 1, 1);
  spots.forEach(([x, z], i) => {
    cans.setMatrixAt(i, m.makeTranslation(x, r.y - 0.3, z));
    lenses.setMatrixAt(i, m.compose(new THREE.Vector3(x, r.y - 0.56, z), down, one));
  });
  group.add(cans, lenses);

  // Four screens, tilted down toward the seats.
  const screenGeometry = new THREE.PlaneGeometry(r.screenWidth, r.screenHeight);
  const frameGeometry = new THREE.BoxGeometry(r.screenWidth + 0.4, r.screenHeight + 0.4, 0.3);
  const screenY = r.y + r.depth + r.screenHeight / 2 + 0.4;
  for (let k = 0; k < 4; k++) {
    const angle = (k * Math.PI) / 2;
    const holder = new THREE.Group();
    holder.position.set(Math.sin(angle) * (half + 0.6), screenY, Math.cos(angle) * (half + 0.6));
    holder.rotation.y = angle;
    const tilt = new THREE.Group();
    tilt.rotation.x = 0.2;
    const frame = new THREE.Mesh(frameGeometry, steel);
    frame.position.z = -0.17;
    tilt.add(frame, new THREE.Mesh(screenGeometry, screen));
    holder.add(tilt);
    group.add(holder);
  }

  // Cables up to the roof.
  const cableLength = cfg.roofY - (r.y + r.depth);
  const cable = new THREE.CylinderGeometry(0.03, 0.03, cableLength, 5);
  for (const x of [-half, 0, half]) {
    for (const z of [-half, 0, half]) {
      if (x === 0 && z === 0) continue;
      const line = new THREE.Mesh(cable, steel);
      line.position.set(x, r.y + r.depth + cableLength / 2, z);
      group.add(line);
    }
  }

  // Soft cone of light from the rig to the cage, shown only on fight night.
  const beamHeight = r.y - cfg.cage.platformHeight;
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(half * 0.85, cfg.cage.acrossFlats * 0.62, beamHeight, 32, 1, true),
    mats.beam,
  );
  beam.position.y = cfg.cage.platformHeight + beamHeight / 2;
  beam.userData.keepSeparate = true;
  group.add(beam);

  return { group, beam };
}
