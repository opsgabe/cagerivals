// Builds the fixed structure of the stands: stepped concrete, front walls and
// rails, one level of suites, tunnels cut through the rows, and the roof.
// Seats are added separately in seats.js.

import * as THREE from 'three';
import { listCuts, openRanges, rowOffset, rowShade, rowY } from './bowl-path.js';
import { SUITE_PANELS } from './textures.js';

const ARC_STEPS = 14;
const frac = (v) => v - Math.floor(v);

// Collects quads into one geometry so each material is a single draw call.
// UVs are in metres unless a strip asks to be fitted, and every vertex
// carries a baked brightness in its colour.
class QuadBuilder {
  constructor() {
    this.positions = [];
    this.uvs = [];
    this.colors = [];
  }

  // Corners: a and b lie on the first edge, c and d on the second (d above a).
  quad(a, b, c, d, { u0 = 0, u1 = 1, v0 = 0, v1 = 1, shade = 1 } = {}) {
    this.positions.push(...a, ...b, ...c, ...a, ...c, ...d);
    this.uvs.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
    for (let i = 0; i < 18; i++) this.colors.push(shade);
  }

  // A band that runs around the loop between two (offset, height) edges.
  strip(path, d0, y0, d1, y1, { ranges = null, fitV = false, uScale = 1, shade = 1 } = {}) {
    const width = Math.hypot(d1 - d0, y1 - y0);
    const v0 = fitV ? 0 : frac(d0 * 0.37 + y0 * 0.61) * 4;
    const v1 = fitV ? 1 : v0 + width;
    let travelled = 0;
    for (let i = 0; i < path.segments.length; i++) {
      const length = path.lengthAt(i, d0);
      const parts = ranges ? ranges(i) : [[0, 1]];
      for (const [t0, t1] of parts) {
        const isArc = path.segments[i].type === 'arc';
        const steps = isArc ? Math.max(1, Math.ceil(ARC_STEPS * (t1 - t0))) : 1;
        for (let k = 0; k < steps; k++) {
          const ta = t0 + ((t1 - t0) * k) / steps;
          const tb = t0 + ((t1 - t0) * (k + 1)) / steps;
          const a0 = path.pointAt(i, ta, d0);
          const b0 = path.pointAt(i, tb, d0);
          const a1 = path.pointAt(i, ta, d1);
          const b1 = path.pointAt(i, tb, d1);
          this.quad(
            [a0.x, y0, a0.z], [b0.x, y0, b0.z], [b1.x, y1, b1.z], [a1.x, y1, a1.z],
            { u0: (travelled + length * ta) / uScale, u1: (travelled + length * tb) / uScale, v0, v1, shade },
          );
        }
      }
      travelled += length;
    }
  }

  mesh(material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, material);
    mesh.userData.keepSeparate = true; // already one draw call per material
    return mesh;
  }
}

export function buildSeatingBowl(path, cfg, mats) {
  const group = new THREE.Group();
  group.name = 'seating-bowl';

  const steps = new QuadBuilder();
  const darkWalls = new QuadBuilder();
  const pads = new QuadBuilder();
  const rails = new QuadBuilder();
  const ribbons = new QuadBuilder();
  const suiteWalls = new QuadBuilder();
  const portals = new QuadBuilder();

  const [lower, upper] = cfg.tiers;
  const cuts = listCuts(path, cfg);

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
  const lowerTop = rowY(lower, lower.rows);
  const suiteFront = lowerEnd + cfg.concourse.depth;
  steps.strip(path, lowerEnd, lowerTop - lower.rowRise, lowerEnd, lowerTop, { shade: 0.4 });
  steps.strip(path, lowerEnd, lowerTop, suiteFront, lowerTop, { shade: 0.55 });

  // One level of suites: each is a recessed room behind a glass front.
  const suiteBack = suiteFront + cfg.suite.depth;
  const suiteTop = lowerTop + cfg.suite.height;
  steps.strip(path, suiteFront, lowerTop, suiteBack, lowerTop, { shade: 0.35 });
  darkWalls.strip(path, suiteFront, suiteTop, suiteBack, suiteTop);
  pads.strip(path, suiteFront, lowerTop, suiteFront, lowerTop + 0.55);
  rails.strip(path, suiteFront, lowerTop + 0.55, suiteFront, suiteTop);
  let suiteIndex = 0;
  for (let segment = 0; segment < path.segments.length; segment++) {
    const count = Math.max(1, Math.round(path.lengthAt(segment, suiteFront) / cfg.suite.width));
    const parts = path.segments[segment].type === 'arc' ? 3 : 1;
    for (let k = 0; k < count; k++) {
      const panel = (suiteIndex++ * 7 + 3) % SUITE_PANELS;
      // Back wall, lit from the room atlas.
      for (let j = 0; j < parts; j++) {
        const ta = (k + j / parts) / count;
        const tb = (k + (j + 1) / parts) / count;
        const a = path.pointAt(segment, ta, suiteBack);
        const b = path.pointAt(segment, tb, suiteBack);
        suiteWalls.quad(
          [a.x, lowerTop, a.z], [b.x, lowerTop, b.z], [b.x, suiteTop, b.z], [a.x, suiteTop, a.z],
          { u0: (panel + j / parts) / SUITE_PANELS, u1: (panel + (j + 1) / parts) / SUITE_PANELS },
        );
      }
      // Dividing wall between this suite and the previous one.
      const f = path.pointAt(segment, k / count, suiteFront);
      const r = path.pointAt(segment, k / count, suiteBack);
      const tx = -f.nz * 0.12;
      const tz = f.nx * 0.12;
      for (const s of [-1, 1]) {
        darkWalls.quad(
          [f.x + tx * s, lowerTop, f.z + tz * s], [r.x + tx * s, lowerTop, r.z + tz * s],
          [r.x + tx * s, suiteTop, r.z + tz * s], [f.x + tx * s, suiteTop, f.z + tz * s],
        );
      }
      pads.quad(
        [f.x - tx, lowerTop, f.z - tz], [f.x + tx, lowerTop, f.z + tz],
        [f.x + tx, suiteTop, f.z + tz], [f.x - tx, suiteTop, f.z - tz],
      );
    }
  }

  // Upper deck: underside, LED fascia and glass rail.
  const upperFront = upper.startOffset;
  const fasciaTop = upper.startY - upper.rowRise;
  darkWalls.strip(path, upperFront, suiteTop, suiteFront, suiteTop);
  ribbons.strip(path, upperFront, suiteTop, upperFront, fasciaTop, { fitV: true, uScale: 16 });
  rails.strip(path, upperFront, upper.startY, upperFront, upper.startY + 0.9);

  // Top of the upper deck: a walkway, then a wall up to the roof.
  const upperEnd = rowOffset(upper, upper.rows);
  const upperTop = rowY(upper, upper.rows);
  steps.strip(path, upperEnd, upperTop - upper.rowRise, upperEnd, upperTop, { shade: 0.4 });
  steps.strip(path, upperEnd, upperTop, upperEnd + 1.5, upperTop, { shade: 0.5 });
  darkWalls.strip(path, upperEnd + 1.5, upperTop, upperEnd + 1.5, cfg.roofY);

  // Tunnels: openings cut through the rows, each with side walls, a floor,
  // a lit doorway at the back and glass rails round the top.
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
    portals.strip(path, back, floorY, back, doorTop, { ranges: only, fitV: true });
    steps.strip(path, back, doorTop, back, backTop, { ranges: only, shade: 0.6 });
    const railY = rowY(tier, rowEnd);
    rails.strip(path, back + 0.05, railY, back + 0.05, railY + 1, { ranges: only });
  }

  group.add(
    steps.mesh(mats.concrete), darkWalls.mesh(mats.darkWall), pads.mesh(mats.wallPad),
    ribbons.mesh(mats.ribbon), suiteWalls.mesh(mats.suites), portals.mesh(mats.portal),
    rails.mesh(mats.glass),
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
