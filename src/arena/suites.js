// The suite level: one ring of small rooms between the lower bowl and the
// upper deck. Each bay is a window opening between piers, with a recessed
// room behind the glass.

import * as THREE from 'three';
import { suiteFrame } from './bowl-path.js';
import { QuadBuilder } from './quad-builder.js';
import { SUITE_PANELS } from './textures.js';

export function buildSuites(path, cfg, mats) {
  const group = new THREE.Group();
  group.name = 'suites';
  const s = cfg.suite;
  const { front, back, floorY, topY } = suiteFrame(cfg);
  const sillY = floorY + s.sill;
  const headY = floorY + s.head;

  const walls = new QuadBuilder();
  const dark = new QuadBuilder();
  const glass = new QuadBuilder();
  const rooms = new QuadBuilder();
  const floors = new QuadBuilder();

  // Front wall: solid below the sill and above the head, glass in between.
  walls.strip(path, front, floorY, front, sillY);
  walls.strip(path, front, headY, front, topY);
  glass.strip(path, front, sillY, front, headY);
  // Room floor and ceiling.
  floors.strip(path, front, floorY, back, floorY, { shade: 0.35 });
  dark.strip(path, front, topY, back, topY);

  let index = 0;
  for (let segment = 0; segment < path.segments.length; segment++) {
    const count = Math.max(1, Math.round(path.lengthAt(segment, front) / s.width));
    const parts = path.segments[segment].type === 'arc' ? 2 : 1;
    for (let k = 0; k < count; k++) {
      const panel = (index++ * 7 + 3) % SUITE_PANELS;
      // Back wall of the room, lit from the room atlas.
      for (let j = 0; j < parts; j++) {
        const ta = (k + j / parts) / count;
        const tb = (k + (j + 1) / parts) / count;
        const a = path.pointAt(segment, ta, back);
        const b = path.pointAt(segment, tb, back);
        rooms.quad(
          [a.x, floorY, a.z], [b.x, floorY, b.z], [b.x, topY, b.z], [a.x, topY, a.z],
          { u0: (panel + j / parts) / SUITE_PANELS, u1: (panel + (j + 1) / parts) / SUITE_PANELS },
        );
      }
      // Pier between this bay and the previous one: a front face and two sides.
      const f = path.pointAt(segment, k / count, front - 0.04);
      const r = path.pointAt(segment, k / count, back);
      const tx = (-f.nz * s.pier) / 2;
      const tz = (f.nx * s.pier) / 2;
      walls.quad(
        [f.x - tx, floorY, f.z - tz], [f.x + tx, floorY, f.z + tz],
        [f.x + tx, topY, f.z + tz], [f.x - tx, topY, f.z - tz],
      );
      for (const side of [-1, 1]) {
        dark.quad(
          [f.x + tx * side, floorY, f.z + tz * side], [r.x + tx * side, floorY, r.z + tz * side],
          [r.x + tx * side, topY, r.z + tz * side], [f.x + tx * side, topY, f.z + tz * side],
        );
      }
    }
  }

  group.add(
    walls.mesh(mats.wallPad), dark.mesh(mats.darkWall), floors.mesh(mats.concrete),
    rooms.mesh(mats.suites), glass.mesh(mats.glass),
  );
  return { group, bays: index };
}
