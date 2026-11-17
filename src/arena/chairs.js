// Chair models, built in code and drawn with instancing.
//
// Contract used by seats.js, ringside.js and people.js:
//   - A chair's origin is on the floor under the centre of its seat.
//   - It faces local +Z (the back rest is on the -Z side).
//   - CHAIR.<kind>.seatHeight is the top of the cushion, where a person sits.
//   - A kind's `material` may be one material or an array matched to the
//     geometry's groups.
//   - `tint: true` means seats.js may colour each instance; `tint: false`
//     means the chair keeps its own material colours.
//
// The four kinds:
//   ringside    padded stacking chair seen from a metre away (fabric + metal)
//   floor       the same chair cut down for the rows further back
//   stadium     moulded plastic seat with armrests, on two standards bolted to the tread
//   stadiumFar  the stadium seat reduced to its outline for the upper deck

import * as THREE from 'three';

export const CHAIR = {
  ringside: { seatHeight: 0.47, width: 0.5, depth: 0.5 },
  floor: { seatHeight: 0.47, width: 0.5, depth: 0.5 },
  stadium: { seatHeight: 0.44, width: 0.48, depth: 0.45 },
  stadiumFar: { seatHeight: 0.44, width: 0.48, depth: 0.45 },
};

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const DOWN = new THREE.Vector3(0, -1, 0);
const vec = (x, y, z) => new THREE.Vector3(x, y, z);

// ---------------------------------------------------------------------------
// Mesh assembly. A surface is a patch of triangles that share vertices, so it
// shades smoothly. A hard edge is made by starting another surface.

const pa = new THREE.Vector3();
const pb = new THREE.Vector3();
const pc = new THREE.Vector3();
const ab = new THREE.Vector3();
const ac = new THREE.Vector3();
const faceNormal = new THREE.Vector3();
const faceCentre = new THREE.Vector3();

function createSurface(material = 0) {
  return { material, pos: [], uv: [], tri: [] };
}

function addVertex(surface, p, u, v) {
  surface.pos.push(p.x, p.y, p.z);
  surface.uv.push(u, v);
  return surface.pos.length / 3 - 1;
}

const readPoint = (surface, i, out) => out.fromArray(surface.pos, i * 3);

// Adds triangles, turning them all over if they face away from `facingAt`,
// which gives the wanted outward direction at a point on the surface.
function addOriented(surface, tris, facingAt) {
  let agreement = 0;
  for (let i = 0; i < tris.length; i += 3) {
    readPoint(surface, tris[i], pa);
    readPoint(surface, tris[i + 1], pb);
    readPoint(surface, tris[i + 2], pc);
    faceNormal.crossVectors(ab.subVectors(pb, pa), ac.subVectors(pc, pa));
    faceCentre.copy(pa).add(pb).add(pc).multiplyScalar(1 / 3);
    agreement += faceNormal.dot(facingAt(faceCentre));
  }
  for (let i = 0; i < tris.length; i += 3) {
    if (agreement < 0) surface.tri.push(tris[i], tris[i + 2], tris[i + 1]);
    else surface.tri.push(tris[i], tris[i + 1], tris[i + 2]);
  }
}

// Closed band of quads between two loops of vertices, facing away from the
// middle of the two loops.
function addBand(surface, loopA, loopB) {
  const centre = new THREE.Vector3();
  for (const i of loopA) centre.add(readPoint(surface, i, pa));
  for (const i of loopB) centre.add(readPoint(surface, i, pa));
  centre.multiplyScalar(1 / (loopA.length + loopB.length));
  const tris = [];
  for (let i = 0; i < loopA.length; i++) {
    const j = (i + 1) % loopA.length;
    tris.push(loopA[i], loopA[j], loopB[j], loopA[i], loopB[j], loopB[i]);
  }
  const out = new THREE.Vector3();
  addOriented(surface, tris, (p) => out.subVectors(p, centre));
}

// Fills a loop of vertices by sweeping from its highest `keys` value to its
// lowest, advancing along both sides in step. The triangles then run across
// the sweep like rungs, so a surface that bends along the sweep keeps its bend.
function addSweep(surface, loop, keys, facing) {
  const n = loop.length;
  let a = 0;
  for (let i = 1; i < n; i++) if (keys[i] > keys[a]) a = i;
  let b = a;
  const tris = [];
  for (let t = 0; t < n - 2; t++) {
    const nextA = (a + 1) % n;
    const nextB = (b - 1 + n) % n;
    if (a === b) {
      tris.push(loop[a], loop[nextA], loop[nextB]);
      a = nextA;
      b = nextB;
    } else if (keys[nextA] >= keys[nextB]) {
      tris.push(loop[a], loop[nextA], loop[b]);
      a = nextA;
    } else {
      tris.push(loop[a], loop[nextB], loop[b]);
      b = nextB;
    }
  }
  addOriented(surface, tris, () => facing);
}

// Strip of quads between two open lines of points; each call makes its own
// vertices, so the strip is smooth along its length and creased at its edges.
function addStrip(surface, lineA, lineB, facing) {
  const uvOf = boxUv(facing);
  const a = lineA.map((p) => addVertex(surface, p, ...uvOf(p)));
  const b = lineB.map((p) => addVertex(surface, p, ...uvOf(p)));
  const tris = [];
  for (let i = 0; i < a.length - 1; i++) tris.push(a[i], a[i + 1], b[i + 1], a[i], b[i + 1], b[i]);
  addOriented(surface, tris, () => facing);
}

const addQuad = (surface, p0, p1, p2, p3, facing) => addStrip(surface, [p0, p1], [p3, p2], facing);

// Texture coordinates in metres, projected along the axis the face looks down.
function boxUv(facing) {
  const x = Math.abs(facing.x);
  const y = Math.abs(facing.y);
  const z = Math.abs(facing.z);
  if (x >= y && x >= z) return (p) => [p.z + 0.5, p.y];
  if (y >= z) return (p) => [p.x + 0.5, p.z + 0.5];
  return (p) => [p.x + 0.5, p.y];
}

// Tube along a path, with mitred joints so its thickness holds through bends.
// `radius` is one number or one per path point. The end cuts can be tilted,
// for example to sit a leaning leg flat on the floor.
function addTube(surface, points, radius, sides, { startNormal, endNormal, uvAt } = {}) {
  const count = points.length;
  const radiusAt = (i) => (Array.isArray(radius) ? radius[i] : radius);
  const dirs = [];
  for (let i = 0; i < count - 1; i++) dirs.push(points[i + 1].clone().sub(points[i]).normalize());
  const planeAt = (i) => {
    if (i === 0) return startNormal ?? dirs[0];
    if (i === count - 1) return endNormal ?? dirs[count - 2];
    return dirs[i - 1].clone().add(dirs[i]).normalize();
  };
  const slide = (p, dir, origin, normal) => {
    const t = pa.subVectors(origin, p).dot(normal) / dir.dot(normal);
    return p.addScaledVector(dir, t);
  };

  const side = new THREE.Vector3().crossVectors(dirs[0], Math.abs(dirs[0].x) < 0.9 ? X : Z).normalize();
  const up = new THREE.Vector3().crossVectors(side, dirs[0]);
  let ring = [];
  for (let k = 0; k < sides; k++) {
    const angle = ((k + 0.5) / sides) * Math.PI * 2;
    const p = points[0].clone()
      .addScaledVector(side, Math.cos(angle) * radiusAt(0))
      .addScaledVector(up, Math.sin(angle) * radiusAt(0));
    ring.push(slide(p, dirs[0], points[0], planeAt(0)));
  }

  let length = 0;
  let previous = null;
  for (let i = 0; i < count; i++) {
    if (i > 0) {
      length += points[i].distanceTo(points[i - 1]);
      const grow = radiusAt(i) / radiusAt(i - 1);
      ring = ring.map((p) => {
        const q = slide(p.clone(), dirs[i - 1], points[i], planeAt(i));
        return q.sub(points[i]).multiplyScalar(grow).add(points[i]);
      });
    }
    const loop = ring.map((p, k) => {
      const [u, v] = uvAt ? uvAt(k / sides, length) : [(k / sides) * 0.08, length];
      return addVertex(surface, p, u, v);
    });
    if (previous) addBand(surface, previous, loop);
    previous = loop;
  }
}

// Angle-weighted vertex normals for one surface.
function surfaceNormals(surface) {
  const normals = new Float32Array(surface.pos.length);
  const corners = [pa, pb, pc];
  const { tri } = surface;
  for (let i = 0; i < tri.length; i += 3) {
    for (let k = 0; k < 3; k++) readPoint(surface, tri[i + k], corners[k]);
    faceNormal.crossVectors(ab.subVectors(pb, pa), ac.subVectors(pc, pa));
    if (faceNormal.lengthSq() === 0) continue;
    faceNormal.normalize();
    for (let k = 0; k < 3; k++) {
      ab.subVectors(corners[(k + 1) % 3], corners[k]);
      ac.subVectors(corners[(k + 2) % 3], corners[k]);
      const angle = ab.angleTo(ac);
      const o = tri[i + k] * 3;
      normals[o] += faceNormal.x * angle;
      normals[o + 1] += faceNormal.y * angle;
      normals[o + 2] += faceNormal.z * angle;
    }
  }
  for (let o = 0; o < normals.length; o += 3) {
    const inv = 1 / (Math.hypot(normals[o], normals[o + 1], normals[o + 2]) || 1);
    normals[o] *= inv;
    normals[o + 1] *= inv;
    normals[o + 2] *= inv;
  }
  return normals;
}

// Joins surfaces into one indexed geometry. With more than one material the
// triangles are sorted into one group per material index.
function compose(surfaces, materialCount = 1) {
  const position = [];
  const normal = [];
  const uv = [];
  const index = [];
  const geometry = new THREE.BufferGeometry();
  for (let m = 0; m < materialCount; m++) {
    const first = index.length;
    for (const surface of surfaces) {
      if (surface.material !== m) continue;
      const base = position.length / 3;
      for (const value of surface.pos) position.push(value);
      for (const value of surfaceNormals(surface)) normal.push(value);
      for (const value of surface.uv) uv.push(value);
      for (const i of surface.tri) index.push(base + i);
    }
    if (materialCount > 1) geometry.addGroup(first, index.length - first, m);
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

// ---------------------------------------------------------------------------
// Padded stacking chair: two cushions on a bent tube frame.

// Material slots: the upholstery texture (cloth, plus the dark plastic of the
// shells and feet) and the frame metal.
const FABRIC = 0;
const METAL = 1;

// One square texture covers every upholstered part. It spans this many metres,
// so the fabric grain keeps one scale across the chair.
const ATLAS_METRES = 1.4;
const ATLAS = {
  seat: [0.36, 0.36], // seat pad, unfolded flat
  backFront: [1.05, 0.24], // back pad
  backRear: [1.05, 0.7], // moulded shell behind the back pad
  fabric: [0.36, 1.06], // plain fabric for the cut-down chair
  shell: [1.05, 1.17], // plain plastic: undersides and feet
};
const FABRIC_PATCH = { x: 0.04, y: 0.74, w: 0.64, h: 0.64 };

// Rounded four-sided outline in a flat (a, b) plane, counter-clockwise from
// the middle of the low edge. The low and high edges can differ in width,
// corner radius and corner point count, and can bow outward. Corner points
// sit where the tangents meet, so every point turns the outline by the same
// angle and no single corner reads as a chamfer. `inset` shrinks the outline.
function outline(shape, inset = 0) {
  const { half0, half1, b0, b1, r0, r1, bow0 = 0, bow1 = 0, corners, centres } = shape;
  const points = [];
  const lo = b0 + inset;
  const hi = b1 - inset;
  const q0 = Math.max(r0 - inset, 0.004);
  const q1 = Math.max(r1 - inset, 0.004);
  const arc = (cx, cy, r, from, count) => {
    const step = Math.PI / 2 / count;
    const reach = r / Math.cos(step / 2);
    for (let k = 0; k < count; k++) {
      const t = from + (k + 0.5) * step;
      points.push([cx + Math.cos(t) * reach, cy + Math.sin(t) * reach]);
    }
  };
  if (centres) points.push([0, lo - bow0]);
  arc(half0 - inset - q0, lo + q0, q0, -Math.PI / 2, corners[0]);
  arc(half1 - inset - q1, hi - q1, q1, 0, corners[1]);
  if (centres) points.push([0, hi + bow1]);
  arc(-(half1 - inset - q1), hi - q1, q1, Math.PI / 2, corners[1]);
  arc(-(half0 - inset - q0), lo + q0, q0, Math.PI, corners[0]);
  return points;
}

// One face of a cushion: a filled cap ring, then bands stepping out to the
// edge ring. The cap is swept front to back for a seat (`across`), so it can
// roll off at the front, or side to side for a back, so it can wrap round the
// sitter. Texture coordinates unfold the skin flat around the cap, so the
// grain is not stretched over the rounded edge.
//   rings: from the cap outward, each { inset, lift }
//   place(a, b, lift): the 3D point
//   patch: { centre: [u, v] in atlas metres, scale }
//   crease: keep the cap flat-shaded instead of blending it into the first band
// Returns the texture coordinates of every ring, for drawing seams.
function addCushionFace(surfaces, { shape, rings, place, facing, across, patch, crease = false }) {
  const surface = createSurface(FABRIC);
  const middle = (shape.b0 + shape.b1) / 2;
  const loops = [];
  const flats = [];
  let previous = null;
  for (const ring of rings) {
    const flat = outline(shape, ring.inset);
    const points = flat.map(([a, b]) => place(a, b, ring.lift));
    const coords = flat.map(([a, b], i) => {
      if (!previous) return { u: a, v: b - middle, du: 0, dv: 0 };
      const before = previous.coords[i];
      // Unfold along the way the outline grew at the first step.
      let { du, dv } = before;
      if (du === 0 && dv === 0) {
        du = a - previous.flat[i][0];
        dv = b - previous.flat[i][1];
        const step = Math.hypot(du, dv) || 1;
        du /= step;
        dv /= step;
      }
      const reach = points[i].distanceTo(previous.points[i]);
      return { u: before.u + du * reach, v: before.v + dv * reach, du, dv };
    });
    const mapped = coords.map(({ u, v }) => [
      (patch.centre[0] + u * patch.scale) / ATLAS_METRES,
      (patch.centre[1] + v * patch.scale) / ATLAS_METRES,
    ]);
    loops.push(points.map((p, i) => addVertex(surface, p, mapped[i][0], mapped[i][1])));
    flats.push(mapped);
    previous = { flat, points, coords };
  }
  for (let r = 1; r < loops.length; r++) addBand(surface, loops[r - 1], loops[r]);
  surfaces.push(surface);

  let cap = surface;
  let capLoop = loops[0];
  if (crease) {
    cap = createSurface(FABRIC);
    capLoop = loops[0].map((i, k) => addVertex(cap, readPoint(surface, i, pa), flats[0][k][0], flats[0][k][1]));
    surfaces.push(cap);
  }
  addSweep(cap, capLoop, outline(shape, rings[0].inset).map(([a, b]) => (across ? b : a)), facing);
  return flats;
}

// Frame and cushion measurements shared by both padded chairs.
const TUBE = 0.0135; // a 25 mm steel tube, drawn a touch heavy so it holds up at a distance
const FOOT_HEIGHT = 0.035;
const SEAT_THICK = 0.056;
const SEAT_ROLL = 0.03; // depth of cushion that takes part in the roll-off at the front
const BACK_TILT = 0.19; // radians the back rest leans away from the sitter
const BACK_WRAP = 0.55; // how strongly the back rest curves round the sitter
const BACK_ORIGIN = vec(0, 0.565, -0.214);

function seatPlace(top) {
  // The front of the cushion rolls off downward so it does not cut into the legs.
  return (a, b, lift) => {
    const t = THREE.MathUtils.smoothstep(b, 0.04, 0.225);
    const share = THREE.MathUtils.clamp(1 + lift / SEAT_ROLL, 0, 1);
    return vec(a, top + lift - 0.022 * t * t * share, b);
  };
}

const backUp = vec(0, Math.cos(BACK_TILT), -Math.sin(BACK_TILT));
const backForward = vec(0, Math.sin(BACK_TILT), Math.cos(BACK_TILT));
const backRearward = backForward.clone().negate();

function backPlace(a, b, lift) {
  const normal = backForward.clone().addScaledVector(X, -2 * BACK_WRAP * a).normalize();
  return BACK_ORIGIN.clone()
    .addScaledVector(X, a)
    .addScaledVector(backUp, b)
    .addScaledVector(backForward, BACK_WRAP * a * a)
    .addScaledVector(normal, lift);
}

const between = (from, to, t) => from.map(([u, v], i) => [u + (to[i][0] - u) * t, v + (to[i][1] - v) * t]);

// Builds the padded chair at one of two levels of detail. When `marks` is
// given, the outlines to draw on the fabric texture are added to it.
function paddedChair(detail, marks) {
  const surfaces = [];
  const top = CHAIR.ringside.seatHeight;
  const fine = detail === 'ringside';
  const place = seatPlace(top);

  const seatShape = {
    half0: 0.2, half1: 0.222, b0: -0.2, b1: 0.225, r0: 0.055, r1: 0.085,
    corners: fine ? [3, 4] : [2, 2], centres: false,
  };
  const backShape = {
    half0: 0.186, half1: 0.206, b0: 0, b1: 0.3, r0: 0.075, r1: 0.095, bow1: 0.012,
    corners: fine ? [4, 4] : [2, 3], centres: true,
  };
  // Plain patches are drawn a little small so they stay inside their part of the texture.
  const plain = (name) => ({ centre: ATLAS[name], scale: 0.9 });
  const unfolded = (name) => ({ centre: ATLAS[name], scale: 1 });
  const seatBase = { shape: seatShape, place, across: true };
  const backBase = { shape: backShape, place: backPlace, across: false };

  if (fine) {
    // Seat: one thick cushion, rounded over the top edge, on a flat plastic pan.
    const seat = addCushionFace(surfaces, {
      ...seatBase, facing: Y, patch: unfolded('seat'),
      rings: [{ inset: 0.044, lift: 0 }, { inset: 0.013, lift: -0.012 }, { inset: 0.003, lift: -SEAT_THICK }],
    });
    addCushionFace(surfaces, {
      ...seatBase, facing: DOWN, patch: plain('shell'), rings: [{ inset: 0.003, lift: -SEAT_THICK }],
    });
    // Back rest: fabric pad in front, moulded shell behind.
    const pad = addCushionFace(surfaces, {
      ...backBase, facing: backForward, patch: unfolded('backFront'),
      rings: [{ inset: 0.032, lift: 0.024 }, { inset: 0, lift: 0 }],
    });
    const shell = addCushionFace(surfaces, {
      ...backBase, facing: backRearward, patch: unfolded('backRear'),
      rings: [{ inset: 0.036, lift: -0.022 }, { inset: 0, lift: 0 }],
    });
    if (marks) {
      marks.fabric.push(seat[2], pad[1]);
      marks.seams.push(
        { groove: between(seat[0], seat[1], 0.8), cord: between(seat[1], seat[2], 0.12) },
        { groove: between(pad[0], pad[1], 0.42), cord: between(pad[0], pad[1], 0.62) },
      );
      marks.ribs.push(between(shell[0], shell[1], -0.3));
    }
  } else {
    // Cut-down chair: each cushion is a slab with one bevel and a flat rear.
    addCushionFace(surfaces, {
      ...seatBase, facing: Y, patch: plain('fabric'), crease: true,
      rings: [{ inset: 0.032, lift: 0 }, { inset: 0.003, lift: -SEAT_THICK }],
    });
    addCushionFace(surfaces, {
      ...seatBase, facing: DOWN, patch: plain('shell'), rings: [{ inset: 0.003, lift: -SEAT_THICK }],
    });
    addCushionFace(surfaces, {
      ...backBase, facing: backForward, patch: plain('fabric'), crease: true,
      rings: [{ inset: 0.03, lift: 0.024 }, { inset: 0, lift: -0.012 }],
    });
    addCushionFace(surfaces, {
      ...backBase, facing: backRearward, patch: plain('shell'), rings: [{ inset: 0, lift: -0.012 }],
    });
  }

  // Frame, built for the +X side and mirrored. One tube runs up the front
  // leg, back along the seat and up into the back rest; the rear leg is a
  // second tube welded under the seat rail.
  const railY = top - SEAT_THICK - TUBE + 0.003; // the rail beds a little into the pan
  const frontFoot = vec(0.216, FOOT_HEIGHT, 0.21);
  const rearFoot = vec(0.216, FOOT_HEIGHT, -0.238);
  // The rail runs just inside the cushion edge, so it does not show from above.
  const legTop = vec(0.199, railY - 0.041, 0.206);
  const railFront = vec(0.185, railY, 0.165);
  const railRear = vec(0.185, railY, -0.165);
  const riseTop = vec(0.182, railY + 0.039, -0.208);
  const backEnd = backPlace(0.164, 0.08, -0.002);
  const rearJoin = vec(0.187, railY, -0.1);
  const sides = fine ? 4 : 3;

  for (const mirror of [1, -1]) {
    const m = (p) => vec(p.x * mirror, p.y, p.z);
    const frame = createSurface(METAL);
    if (fine) {
      const bendFront = vec(0.191, railY - 0.015, 0.191);
      const bendRear = vec(0.184, railY + 0.014, -0.191); // clear of the cushion's rear corner
      const path = [frontFoot, legTop, bendFront, railFront, railRear, bendRear, riseTop, backEnd];
      addTube(frame, path.map(m), TUBE, sides, { startNormal: Y });
      addTube(frame, [rearFoot, rearJoin].map(m), TUBE, sides, { startNormal: Y });
    } else {
      // From ten metres only the legs and the back supports show.
      const onFloor = (foot, towards) => {
        const dir = towards.clone().sub(foot).normalize();
        return foot.clone().addScaledVector(dir, -foot.y / dir.y);
      };
      addTube(frame, [onFloor(frontFoot, legTop), railFront].map(m), TUBE, sides, { startNormal: Y });
      addTube(frame, [onFloor(rearFoot, rearJoin), railRear, backEnd].map(m), TUBE, sides, { startNormal: Y });
    }
    surfaces.push(frame);

    if (fine) {
      // Dark plastic feet: short tapered caps between the tube ends and the floor.
      const feet = createSurface(FABRIC);
      for (const [foot, towards] of [[frontFoot, legTop], [rearFoot, rearJoin]]) {
        const dir = towards.clone().sub(foot).normalize();
        const base = foot.clone().addScaledVector(dir, -foot.y / dir.y);
        addTube(feet, [base, foot].map(m), [TUBE * 1.5, TUBE * 1.2], 3, {
          startNormal: Y,
          endNormal: Y,
          uvAt: (around, along) => [
            (ATLAS.shell[0] + 0.24 + around * 0.06) / ATLAS_METRES, (ATLAS.shell[1] + along) / ATLAS_METRES,
          ],
        });
      }
      surfaces.push(feet);
    }
  }

  return compose(surfaces, 2);
}

// ---------------------------------------------------------------------------
// Fabric textures, drawn once. The colour image carries the cloth tone, the
// darker plastic parts and the seams; a small second image makes the cloth
// fully rough and the plastic smoother.

function atlasCanvas(size, background) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  const grey = (v) => `rgb(${v},${v},${v})`;
  g.lineJoin = 'round';
  g.fillStyle = grey(background);
  g.fillRect(0, 0, size, size);
  return {
    canvas,
    g,
    // Line width in pixels for a width in millimetres on the chair.
    mm: (value) => (value / 1000 / ATLAS_METRES) * size,
    fill(points, tone) {
      this.trace(points);
      g.fillStyle = grey(tone);
      g.fill();
    },
    stroke(points, tone, width) {
      this.trace(points);
      g.strokeStyle = grey(tone);
      g.lineWidth = this.mm(width);
      g.stroke();
    },
    trace(points) {
      g.beginPath();
      points.forEach(([u, v], i) => {
        if (i === 0) g.moveTo(u * size, (1 - v) * size);
        else g.lineTo(u * size, (1 - v) * size);
      });
      g.closePath();
    },
  };
}

const patchCorners = ({ x, y, w, h }) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]
  .map(([u, v]) => [u / ATLAS_METRES, v / ATLAS_METRES]);

function fabricColourTexture(marks) {
  const size = 1024;
  const tone = { fabric: 214, plastic: 160, groove: 120, cord: 250, rib: 200 };
  const atlas = atlasCanvas(size, tone.plastic);
  atlas.fill(patchCorners(FABRIC_PATCH), tone.fabric);
  for (const edge of marks.fabric) atlas.fill(edge, tone.fabric);

  // Fine speckle on the cloth only, like a woven two-tone yarn.
  const image = atlas.g.getImageData(0, 0, size, size);
  let seed = 7919;
  for (let i = 0; i < image.data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    if (image.data[i] !== tone.fabric) continue;
    const v = tone.fabric + ((seed >>> 16) / 65536 - 0.5) * 50;
    image.data[i] = image.data[i + 1] = image.data[i + 2] = v;
  }
  atlas.g.putImageData(image, 0, 0);

  for (const { groove, cord } of marks.seams) {
    // A raised cord round the cushion with a stitched groove inside it.
    atlas.stroke(cord, tone.cord, 5.5);
    atlas.stroke(groove, tone.groove, 3.5);
  }
  // Moulded panel line on the plastic shell behind the back rest.
  for (const rib of marks.ribs) atlas.stroke(rib, tone.rib, 3.5);

  const texture = new THREE.CanvasTexture(atlas.canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function fabricRoughnessTexture(marks) {
  // Roughness is read from the green channel; grey fills every channel.
  const cloth = 245;
  const plastic = 135;
  const atlas = atlasCanvas(256, plastic);
  atlas.fill(patchCorners(FABRIC_PATCH), cloth);
  for (const edge of marks.fabric) atlas.fill(edge, cloth);
  return new THREE.CanvasTexture(atlas.canvas);
}

function fabricMaterial(mats, marks) {
  const fabric = mats.upholstery.clone();
  fabric.name = 'chair-fabric';
  // Charcoal cloth; the texture darkens the plastic parts and the seams further.
  fabric.color.set(0x44464d);
  fabric.roughness = 1;
  fabric.map = fabricColourTexture(marks);
  fabric.roughnessMap = fabricRoughnessTexture(marks);
  if (mats.upholstery.normalMap) {
    fabric.normalMap = mats.upholstery.normalMap.clone();
    fabric.normalMap.wrapS = fabric.normalMap.wrapT = THREE.RepeatWrapping;
    fabric.normalMap.repeat.setScalar(ATLAS_METRES / 0.11); // a fine weave: the grain tiles every 0.11 m
    fabric.normalMap.needsUpdate = true;
    fabric.normalScale.setScalar(0.5);
  }
  return fabric;
}

// ---------------------------------------------------------------------------
// Moulded stadium seat.

function stadiumSeat(far) {
  const surface = createSurface();
  const top = CHAIR.stadium.seatHeight;
  const wide = 0.24; // half-width of the back and of the whole seat
  const half = 0.2; // half-width of the pan, which sits between the armrests
  const back = vec(0, 0, -1);
  const left = vec(-1, 0, 0);

  // Back shell: wraps forward at the sides, leans back, top corners dropped.
  // Neighbouring backs almost meet, so its side edges are left open.
  const columns = far ? [-wide, wide] : [-wide, -0.09, 0.09, wide];
  const wrap = (x) => (far ? 0.014 : 0.036 * (x / wide) ** 2);
  const crown = (x) => (far ? 0.014 : 0.036 * (x / wide) ** 2);
  const frontLow = columns.map((x) => vec(x, top - 0.05, -0.216 + wrap(x)));
  const frontHigh = columns.map((x) => vec(x, 0.86 - crown(x), -0.27 + wrap(x)));
  const thick = vec(0, 0, -0.03);
  const rearLow = frontLow.map((p) => p.clone().add(thick));
  const rearHigh = frontHigh.map((p) => p.clone().add(thick));
  addStrip(surface, frontLow, frontHigh, Z);
  addStrip(surface, rearLow, rearHigh, back);
  addStrip(surface, frontHigh, rearHigh, Y);

  // Seat pan: slightly dished, rolling off into a lip at the front.
  const profile = (x) => [vec(x, top - 0.012, -0.2), vec(x, top, 0.13), vec(x, top - 0.046, 0.228)];
  const under = (x) => vec(x, top - 0.058, -0.2);
  const panLeft = profile(-half);
  const panRight = profile(half);
  addStrip(surface, panLeft, panRight, Y);
  addQuad(surface, panLeft[2], panRight[2], under(half), under(-half), DOWN);
  if (!far) {
    addQuad(surface, ...panLeft, under(-half), left);
    addQuad(surface, ...panRight, under(half), X);
  }

  // Each side: an armrest butted against the back, on a steel standard that
  // widens toward the foot where it bolts to the tread.
  for (const sign of [-1, 1]) {
    const out = vec(sign, 0, 0);
    const inn = vec(-sign, 0, 0);
    const arm = (x) => [vec(x, 0.598, -0.215), vec(x, 0.598, 0.126), vec(x, 0.632, 0.152), vec(x, 0.632, -0.215)];
    const post = (x) => [vec(x, 0, -0.2), vec(x, 0, -0.08), vec(x, 0.6, -0.14), vec(x, 0.6, -0.2)];
    if (far) {
      // The standard as a zero-thickness plate, and only the top of the armrest.
      const plate = post(sign * 0.226);
      plate[2].y = plate[3].y = 0.632;
      addQuad(surface, ...plate, out);
      addQuad(surface, ...plate, inn);
      const [, , tipIn, heelIn] = arm(sign * half);
      const [, , tipOut, heelOut] = arm(sign * wide);
      addQuad(surface, heelIn, tipIn, tipOut, heelOut, Y);
      continue;
    }
    const armIn = arm(sign * half);
    const armOut = arm(sign * wide);
    addQuad(surface, ...armOut, out);
    addQuad(surface, ...armIn, inn);
    addQuad(surface, armIn[3], armIn[2], armOut[2], armOut[3], Y);
    addQuad(surface, armIn[1], armIn[2], armOut[2], armOut[1], vec(0, -0.4, 1).normalize());
    addQuad(surface, armIn[0], armIn[1], armOut[1], armOut[0], DOWN);
    const postIn = post(sign * 0.212);
    const postOut = post(sign * wide);
    addQuad(surface, ...postOut, out);
    addQuad(surface, ...postIn, inn);
    addQuad(surface, postIn[1], postIn[2], postOut[2], postOut[1], vec(0, 0.1, 1).normalize());
    addQuad(surface, postIn[0], postIn[3], postOut[3], postOut[0], back);
  }

  return compose([surface]);
}

// ---------------------------------------------------------------------------

const cache = new WeakMap();

export function createChairs(mats) {
  if (cache.has(mats)) return cache.get(mats);
  const marks = { fabric: [], seams: [], ribs: [] };
  const ringside = paddedChair('ringside', marks);
  const padded = [fabricMaterial(mats, marks), mats.chairFrame];
  const chairs = {
    // Padded stacking chair for the rows nearest the cage, seen up close.
    ringside: { geometry: ringside, material: padded, tint: false },
    // The same chair with less detail, for the floor rows further back.
    floor: { geometry: paddedChair('floor'), material: padded, tint: false },
    // Moulded stadium seat for the lower bowl.
    stadium: { geometry: stadiumSeat(false), material: mats.seat, tint: true },
    // Cheapest version of the stadium seat, for the distant upper deck.
    stadiumFar: { geometry: stadiumSeat(true), material: mats.seat, tint: true },
  };
  cache.set(mats, chairs);
  return chairs;
}

// One chair as a plain mesh, for desks and close-up props. The geometry and
// materials are the shared ones, so do not modify them. The stadium kinds
// come out in the white seat material; give the mesh another material to
// colour them.
export function buildChairMesh(kind, mats) {
  const chair = createChairs(mats)[kind];
  const mesh = new THREE.Mesh(chair.geometry, chair.material);
  mesh.name = `chair-${kind}`;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
