// Collects quads into one geometry so each material is a single draw call.
// UVs are in metres unless a strip asks to be fitted, and every vertex
// carries a baked brightness in its colour.

import * as THREE from 'three';

const ARC_STEPS = 14;
const frac = (v) => v - Math.floor(v);

export class QuadBuilder {
  constructor() {
    this.positions = [];
    this.uvs = [];
    this.colors = [];
  }

  get isEmpty() {
    return this.positions.length === 0;
  }

  // Corners: a and b lie on the first edge, c and d on the second (d above a).
  quad(a, b, c, d, { u0 = 0, u1 = 1, v0 = 0, v1 = 1, shade = 1 } = {}) {
    this.positions.push(...a, ...b, ...c, ...a, ...c, ...d);
    this.uvs.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
    for (let i = 0; i < 18; i++) this.colors.push(shade);
  }

  // A band that follows the bowl path between two (offset, height) edges.
  // `ranges(segment)` limits it to parts of each segment, as [t0, t1] pairs.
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
