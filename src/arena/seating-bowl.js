// Builds the fixed structure of the stands: stepped concrete, front walls and
// rails, tunnels cut through the rows, the fighter tunnel, and the roof.
// Seats are added in seats.js and the suite level in suites.js.

import * as THREE from 'three';
import { listCuts, openRanges, rowOffset, rowShade, rowY, suiteFrame } from './bowl-path.js';
import { QuadBuilder } from './quad-builder.js';

export function buildSeatingBowl(path, cfg, mats) {
  const group = new THREE.Group();
  group.name = 'seating-bowl';

  const steps = new QuadBuilder();
  const darkWalls = new QuadBuilder();
  const pads = new QuadBuilder();
  const rails = new QuadBuilder();
  const ribbons = new QuadBuilder();
  const portals = new QuadBuilder();
  const tunnel = new QuadBuilder();
  const lamps = new QuadBuilder();

  const [lower, upper] = cfg.tiers;
  const cuts = listCuts(path, cfg);
  const suites = suiteFrame(cfg);

  // Stepped rows for each tier. Risers are shaded darker than treads.
  for (const tier of cfg.tiers) {
    for (let row = 0; row < tier.rows; row++) {
      const d = rowOffset(tier, row);
      const y = rowY(tier, row);
      const shade = rowShade(tier, row);
      const ranges = (segment) => openRanges(cuts, tier, segment, row);
      steps.strip(path, d, y - tier.rowRise, d, y, { ranges, shade: shade * 0.62 });
      steps.strip(path, d, y, d + tier.rowDepth, y, { ranges, shade });
    }
  }

  // Lower bowl: padded front wall, glass rail, and the concourse behind it.
  const lowerFront = lower.startOffset;
  const frontRanges = (segment) => openRanges(cuts, lower, segment, 0);
  pads.strip(path, lowerFront, 0, lowerFront, lower.startY - lower.rowRise, { ranges: frontRanges });
  rails.strip(path, lowerFront, lower.startY, lowerFront, lower.startY + 0.9, { ranges: frontRanges });
  const lowerEnd = rowOffset(lower, lower.rows);
  steps.strip(path, lowerEnd, suites.floorY - lower.rowRise, lowerEnd, suites.floorY, { shade: 0.4 });
  steps.strip(path, lowerEnd, suites.floorY, suites.front, suites.floorY, { shade: 0.55 });

  // Upper deck: underside, LED fascia and glass rail.
  const upperFront = upper.startOffset;
  const fasciaTop = upper.startY - upper.rowRise;
  darkWalls.strip(path, upperFront, suites.topY, suites.front, suites.topY);
  ribbons.strip(path, upperFront, suites.topY, upperFront, fasciaTop, { fitV: true, uScale: 16 });
  rails.strip(path, upperFront, upper.startY, upperFront, upper.startY + 0.9);

  // Top of the upper deck: a walkway, then a wall up to the roof.
  const upperEnd = rowOffset(upper, upper.rows);
  const upperTop = rowY(upper, upper.rows);
  steps.strip(path, upperEnd, upperTop - upper.rowRise, upperEnd, upperTop, { shade: 0.4 });
  steps.strip(path, upperEnd, upperTop, upperEnd + 1.5, upperTop, { shade: 0.5 });
  darkWalls.strip(path, upperEnd + 1.5, upperTop, upperEnd + 1.5, cfg.roofY);

  // Tunnels: openings cut through the rows, each with side walls, a floor,
  // a doorway at the back and glass rails round the top.
  for (const cut of cuts) {
    const { tier, segment, ta, tb, rowStart, rowEnd, floorY } = cut;
    const only = (i) => (i === segment ? [[ta, tb]] : []);
    const front = rowOffset(tier, rowStart);
    const back = rowOffset(tier, rowEnd);
    if (floorY > 0) steps.strip(path, front, floorY, back, floorY, { ranges: only, shade: 0.5 });

    for (const t of [ta, tb]) {
      for (let row = rowStart; row < rowEnd; row++) {
        const y = rowY(tier, row);
        const a = path.pointAt(segment, t, rowOffset(tier, row));
        const b = path.pointAt(segment, t, rowOffset(tier, row + 1));
        steps.quad([a.x, floorY, a.z], [b.x, floorY, b.z], [b.x, y, b.z], [a.x, y, a.z],
          { u1: tier.rowDepth, v1: y - floorY, shade: 0.5 });
        rails.quad([a.x, y, a.z], [b.x, y, b.z], [b.x, y + 1, b.z], [a.x, y + 1, a.z]);
      }
      if (rowStart === 0) {
        // Close the gap between the floor edge and the first row.
        const f0 = path.pointAt(segment, t, 0);
        const f1 = path.pointAt(segment, t, front);
        const h = tier.startY - tier.rowRise;
        pads.quad([f0.x, 0, f0.z], [f1.x, 0, f1.z], [f1.x, h, f1.z], [f0.x, h, f0.z]);
      }
    }

    const backTop = rowY(tier, rowEnd - 1);
    const doorTop = floorY + Math.min(cut.portalHeight, backTop - floorY - 0.2);
    steps.strip(path, back, doorTop, back, backTop, { ranges: only, shade: 0.6 });
    const railY = rowY(tier, rowEnd);
    rails.strip(path, back + 0.05, railY, back + 0.05, railY + 1, { ranges: only });

    if (cut.kind === 'walkout') {
      // The fighter tunnel is a real enclosed passage under the rows above:
      // walls, a ceiling with strip lights, and a dark far end.
      const end = back + cfg.walkout.tunnelDepth;
      for (const t of [ta, tb]) {
        const a = path.pointAt(segment, t, back);
        const b = path.pointAt(segment, t, end);
        tunnel.quad([a.x, 0, a.z], [b.x, 0, b.z], [b.x, doorTop, b.z], [a.x, doorTop, a.z],
          { u1: cfg.walkout.tunnelDepth, v1: doorTop });
      }
      tunnel.strip(path, back, doorTop, end, doorTop, { ranges: only });
      darkWalls.strip(path, end, 0, end, doorTop, { ranges: only });
      const mid = (ta + tb) / 2;
      const half = (tb - ta) * 0.18;
      for (let k = 0; k < 3; k++) {
        const d0 = back + 0.8 + k * 2.1;
        lamps.strip(path, d0, doorTop - 0.02, d0 + 1.1, doorTop - 0.02,
          { ranges: (i) => (i === segment ? [[mid - half, mid + half]] : []) });
      }
    } else {
      portals.strip(path, back, floorY, back, doorTop, { ranges: only, fitV: true });
    }
  }

  group.add(
    steps.mesh(mats.concrete), darkWalls.mesh(mats.darkWall), pads.mesh(mats.wallPad),
    ribbons.mesh(mats.ribbon), portals.mesh(mats.portal), tunnel.mesh(mats.tunnelWall),
    lamps.mesh(mats.tunnelLamp), rails.mesh(mats.glass),
  );

  // Roof and its trusses.
  const roof = new THREE.Mesh(new THREE.PlaneGeometry(170, 140), mats.darkWall);
  roof.rotation.x = Math.PI / 2;
  roof.position.y = cfg.roofY;
  group.add(roof);
  const crossBeam = new THREE.BoxGeometry(0.8, 1.8, 130);
  for (let x = -60; x <= 60; x += 12) {
    const beam = new THREE.Mesh(crossBeam, mats.steel);
    beam.position.set(x, cfg.roofY - 1.2, 0);
    group.add(beam);
  }
  const longBeam = new THREE.BoxGeometry(160, 1.2, 0.8);
  for (const z of [-24, 0, 24]) {
    const beam = new THREE.Mesh(longBeam, mats.steel);
    beam.position.set(0, cfg.roofY - 2.4, z);
    group.add(beam);
  }

  return { group };
}
