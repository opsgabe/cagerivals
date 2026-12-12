// Everything that hangs over the cage: the centre-hung scoreboard, the square
// lattice truss with its four diagonal arms, the moving-head fixtures, the
// light shafts they throw on fight night, and the work lights under the roof.
//
// buildOverheadRig(cfg, mats) returns
//   group    the whole rig
//   beam     one Object3D holding the light shafts; lighting shows or hides it
//   glow     emissive materials made here, with their house and fight levels
//   update   call with the elapsed seconds; drifts the haze in the shafts

import * as THREE from 'three';
import { BRAND } from './arena-config.js';
import { ledCellTexture, scoreboardTexture, tickerTexture } from './rig-art.js';

// Square truss: centre line `half` from the middle, box section `section`.
// Its bottom chord is high enough that the fixtures under it stay above 10.5 m.
const TRUSS = { half: 3.5, section: 0.6, bottom: 11.45, bays: 12, chord: 0.035, web: 0.02 };
// Diagonal arms: from the truss corners out to `reach` from the centre, rising as they go.
const ARM = { section: 0.45, reach: 8.7, rise: 1.0, bays: 8, chord: 0.03, web: 0.018 };
// Scoreboard: screen centres at `centre`, `face` out from the middle, leaning
// out by `slope` metres per metre of height so the screens look down.
const BOARD = { centre: 15.6, face: 5.0, slope: 0.1585, flat: 4.22 };
// Fixture head: tilt from straight down, and where the lens sits on its axis.
const HEAD = { tilt: 0.49, pivot: 0.5, lens: 0.254, lensRadius: 0.08 };
// Catwalks and work lights under the roof beams.
const ROOF = { lightDrop: 2.38, lightPitch: 6, catwalkDrop: 3.4, wallX: 59.6, wallZ: 45.6, cornerX: 22, cornerZ: 8 };

const UP = new THREE.Vector3(0, 1, 0);
const ONE = new THREE.Vector3(1, 1, 1);
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const UNIT_PLANE = new THREE.PlaneGeometry(1, 1);
const tubes = new Map();
const unitTube = (sides) => {
  if (!tubes.has(sides)) tubes.set(sides, new THREE.CylinderGeometry(1, 1, 1, sides, 1, true));
  return tubes.get(sides);
};

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _m = new THREE.Matrix4();
const _normal = new THREE.Matrix3();

// Position, then yaw about Y, then pitch about X.
function at(x, y, z, yaw = 0, pitch = 0) {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(_e.set(pitch, yaw, 0, 'YXZ')), ONE,
  );
}
const shifted = (matrix, x, y, z) => matrix.clone().multiply(_m.makeTranslation(x, y, z));
// Unit vector at `degrees` from +X toward +Z.
const heading = (degrees) => {
  const a = (degrees * Math.PI) / 180;
  return new THREE.Vector3(Math.round(Math.cos(a) * 1e6) / 1e6, 0, Math.round(Math.sin(a) * 1e6) / 1e6);
};

// Collects many small parts into one geometry, so each material is one draw call.
class Solid {
  constructor() {
    this.positions = [];
    this.normals = [];
    this.uvs = [];
  }

  add(geometry, matrix, uScale = 1) {
    const position = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');
    const uv = geometry.getAttribute('uv');
    const index = geometry.index;
    _normal.getNormalMatrix(matrix);
    const count = index ? index.count : position.count;
    for (let i = 0; i < count; i++) {
      const k = index ? index.getX(i) : i;
      _v.fromBufferAttribute(position, k).applyMatrix4(matrix);
      _n.fromBufferAttribute(normal, k).applyMatrix3(_normal).normalize();
      this.positions.push(_v.x, _v.y, _v.z);
      this.normals.push(_n.x, _n.y, _n.z);
      this.uvs.push(uv.getX(k) * uScale, uv.getY(k));
    }
  }

  box(sx, sy, sz, matrix, uScale = 1) {
    this.add(UNIT_BOX, matrix.clone().scale(_v.set(sx, sy, sz)), uScale);
  }

  tube(a, b, radius, sides = 6) {
    _c.subVectors(b, a);
    const length = _c.length();
    _q.setFromUnitVectors(UP, _c.divideScalar(length));
    _c.addVectors(a, b).multiplyScalar(0.5);
    this.add(unitTube(sides), _m.compose(_c, _q, _v.set(radius, length, radius)));
  }

  // A flat triangle that faces the same way as `facing`.
  tri(a, b, c, facing, uvs) {
    _n.crossVectors(_a.subVectors(b, a), _b.subVectors(c, a)).normalize();
    const flip = _n.dot(facing) < 0;
    if (flip) _n.negate();
    const order = flip ? [0, 2, 1] : [0, 1, 2];
    const points = [a, b, c];
    for (const k of order) {
      this.positions.push(points[k].x, points[k].y, points[k].z);
      this.normals.push(_n.x, _n.y, _n.z);
      this.uvs.push(uvs[k][0], uvs[k][1]);
    }
  }

  // A flat panel a-b-c-d that faces `facing`; a and b share v0, c and d share v1.
  panel(a, b, c, d, facing, u0 = 0, u1 = 1, v0 = 0, v1 = 1) {
    this.tri(a, b, c, facing, [[u0, v0], [u1, v0], [u1, v1]]);
    this.tri(a, c, d, facing, [[u0, v0], [u1, v1], [u0, v1]]);
  }

  mesh(material, name) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    return mesh;
  }
}

// A box truss from a to b: four chords, a square frame at every bay and one
// diagonal on each face per bay, zigzagging. `extend` runs the chords on past
// both ends so two runs can share a corner block.
function latticeRun(solid, a, b, { section, bays, chord, web }, extend = 0) {
  const along = b.clone().sub(a);
  const length = along.length();
  along.divideScalar(length);
  const up = UP.clone().addScaledVector(along, -along.y).normalize();
  const side = new THREE.Vector3().crossVectors(along, up);
  const h = section / 2;
  const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  const corner = (i, distance) => a.clone()
    .addScaledVector(along, distance).addScaledVector(side, ring[i][0] * h).addScaledVector(up, ring[i][1] * h);
  const step = length / bays;
  for (let i = 0; i < 4; i++) solid.tube(corner(i, -extend), corner(i, length + extend), chord, 6);
  for (let k = 0; k <= bays; k++) {
    for (let i = 0; i < 4; i++) solid.tube(corner(i, k * step), corner((i + 1) % 4, k * step), web, 4);
  }
  for (let k = 0; k < bays; k++) {
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const flip = (k + i) % 2 === 1;
      solid.tube(corner(flip ? j : i, k * step), corner(flip ? i : j, (k + 1) * step), web, 4);
    }
  }
  return { along, up, side, length };
}

// The eight corners of the scoreboard's outline at one height: four flat
// faces `half` out and `flat` either side of centre, joined by corner faces.
// They go round so that a viewer outside reads each face left to right.
function outline(y, half, flat) {
  return [
    [-flat, half], [flat, half], [half, flat], [half, -flat],
    [flat, -half], [-flat, -half], [-half, -flat], [-half, flat],
  ].map(([x, z]) => new THREE.Vector3(x, y, z));
}

function buildScoreboard(cfg, steel, screens, ticker) {
  const { screenWidth, screenHeight } = cfg.rig;
  const tilt = Math.atan(BOARD.slope);
  const faceAt = (y) => BOARD.face + (y - BOARD.centre) * BOARD.slope;
  // The screen band: the screen plus its bezel, measured up the slope.
  const reach = (screenHeight / 2 + 0.24) * Math.cos(tilt);
  const low = BOARD.centre - reach;
  const high = BOARD.centre + reach;
  const lowFace = faceAt(low);
  const highFace = faceAt(high);

  // Housing profile from the underside up: [height, half-size, flat half-width].
  const profile = [
    [low - 0.64, lowFace - 0.56, 3.8],
    [low - 0.52, lowFace - 0.19, 4.2], // bottom bevel
    [low - 0.16, lowFace - 0.13, 4.2], // band for the lower ticker
    [low - 0.08, lowFace - 0.05, BOARD.flat],
    [low, lowFace, BOARD.flat],
    [high, highFace, BOARD.flat], // screen faces
    [high + 0.08, highFace + 0.07, BOARD.flat],
    [high + 0.46, highFace + 0.07, BOARD.flat], // band for the upper ticker
    [high + 0.62, highFace - 0.09, 4.1], // top bevel
  ];
  const rings = profile.map(([y, half, flat]) => outline(y, half, flat));
  const outward = new THREE.Vector3();
  const wrap = (solid, lower, upper, uvOf) => {
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      outward.addVectors(lower[i], lower[j]).setY(0);
      const [u0, u1] = uvOf ? uvOf(i) : [0, 1];
      solid.panel(lower[i], lower[j], upper[j], upper[i], outward, u0, u1);
    }
  };
  for (let k = 0; k + 1 < rings.length; k++) wrap(steel, rings[k], rings[k + 1]);
  const cap = (ring, facing) => {
    const centre = new THREE.Vector3(0, ring[0].y, 0);
    for (let i = 0; i < 8; i++) steel.tri(centre, ring[i], ring[(i + 1) % 8], facing, [[0.5, 0.5], [0, 0], [1, 0]]);
  };
  const bottom = profile[0][0];
  const top = profile[profile.length - 1][0];
  cap(rings[0], new THREE.Vector3(0, -1, 0));
  cap(rings[rings.length - 1], UP);

  // Screens, each inside a raised bezel that stands proud of the face.
  for (let k = 0; k < 4; k++) {
    const yaw = (k * Math.PI) / 2;
    const frame = at(Math.sin(yaw) * BOARD.face, BOARD.centre, Math.cos(yaw) * BOARD.face, yaw, tilt);
    screens.add(UNIT_PLANE, shifted(frame, 0, 0, 0.03).scale(_v.set(screenWidth, screenHeight, 1)));
    for (const s of [-1, 1]) {
      steel.box(screenWidth + 0.24, 0.12, 0.1, shifted(frame, 0, s * (screenHeight / 2 + 0.06), 0.02));
      steel.box(0.12, screenHeight, 0.1, shifted(frame, s * (screenWidth / 2 + 0.06), 0, 0.02));
    }
  }

  // LED ticker rings on the two bands, a little proud of the housing.
  const band = (k, from, to) => {
    const [y0, half0, flat0] = profile[k];
    const [y1, half1, flat1] = profile[k + 1];
    const edge = (t) => outline(
      y0 + (y1 - y0) * t, half0 + (half1 - half0) * t + 0.02, flat0 + (flat1 - flat0) * t,
    );
    const half = (half0 + half1) / 2;
    const flat = (flat0 + flat1) / 2;
    const cornerWidth = (half - flat) * Math.SQRT2;
    // One texture repeat per quarter turn, with the wrap point on the corner.
    const c = cornerWidth / (2 * (2 * flat + cornerWidth));
    wrap(ticker, edge(from), edge(to), (i) => {
      const quarter = Math.floor(i / 2);
      return i % 2 === 0 ? [quarter + c, quarter + 1 - c] : [quarter + 1 - c, quarter + 1 + c];
    });
  };
  band(1, 0.14, 0.86);
  band(6, 0.1, 0.9);

  // A vertical run of the same ticker up each corner column, reading upward.
  const lowRing = rings[4];
  const highRing = rings[5];
  for (let i = 1; i < 8; i += 2) {
    const j = (i + 1) % 8;
    const base = new THREE.Vector3().addVectors(lowRing[i], lowRing[j]).multiplyScalar(0.5);
    const rise = new THREE.Vector3().addVectors(highRing[i], highRing[j]).multiplyScalar(0.5).sub(base);
    const right = new THREE.Vector3().subVectors(lowRing[j], lowRing[i]).normalize();
    outward.copy(base).setY(0).normalize();
    const point = (t, s) => base.clone().addScaledVector(rise, t).addScaledVector(right, s * 0.16)
      .addScaledVector(outward, 0.02);
    ticker.panel(point(0.14, 1), point(0.86, 1), point(0.86, -1), point(0.14, -1), outward, 0.03, 0.38);
  }

  // Lifting frame on top: four beams in a hash, with eight rods up to the roof
  // and a chain hoist on each.
  const hoist = new THREE.CylinderGeometry(0.15, 0.15, 0.5, 10);
  const lugs = [];
  for (const s of [-1, 1]) {
    steel.box(9.2, 0.3, 0.25, at(0, top + 0.15, s * 1.6));
    steel.box(0.25, 0.3, 9.2, at(s * 1.6, top + 0.14, 0));
    for (const e of [-1, 1]) lugs.push([e * 4.3, s * 1.6], [s * 1.6, e * 4.3]);
  }
  for (const [x, z] of lugs) {
    steel.tube(new THREE.Vector3(x, top + 0.3, z), new THREE.Vector3(x, cfg.roofY, z), 0.04, 6);
    steel.add(hoist, at(x, top + 0.95, z));
    steel.box(0.2, 0.12, 0.2, at(x, top + 0.36, z));
  }
  // Power and signal loom.
  steel.tube(new THREE.Vector3(0.5, top, 0.5), new THREE.Vector3(0.5, cfg.roofY, 0.5), 0.07, 8);

  // Underside: a steel frame that the truss hangs from.
  const drop = bottom - 0.08;
  for (const s of [-1, 1]) {
    steel.box(7.9, 0.16, 0.74, at(0, drop, s * TRUSS.half));
    steel.box(0.74, 0.16, 7.9, at(s * TRUSS.half, drop - 0.01, 0));
  }
  const trussTop = TRUSS.bottom + TRUSS.section;
  for (let k = 0; k < 4; k++) {
    const out = heading(k * 90);
    const across = new THREE.Vector3(-out.z, 0, out.x);
    for (const u of [-2.4, 0, 2.4]) {
      for (const s of [-1, 1]) {
        const foot = out.clone().multiplyScalar(TRUSS.half + (s * TRUSS.section) / 2).addScaledVector(across, u);
        steel.tube(foot.clone().setY(trussTop), foot.clone().setY(drop), 0.025, 6);
      }
    }
  }
}

// The square truss, its corner blocks and the four arms. Returns each arm's
// frame so fixtures and LED battens can be placed along it.
function buildTruss(truss, steel, roofY) {
  const { half, section, bottom } = TRUSS;
  const mid = bottom + section / 2;
  for (let k = 0; k < 4; k++) {
    const out = heading(k * 90);
    const across = new THREE.Vector3(-out.z, 0, out.x);
    const centre = out.clone().multiplyScalar(half).setY(mid);
    const span = half - section / 2;
    latticeRun(truss, centre.clone().addScaledVector(across, -span), centre.clone().addScaledVector(across, span),
      TRUSS, section);
  }
  const arms = [];
  const hoist = new THREE.CylinderGeometry(0.12, 0.12, 0.4, 10);
  const block = half + section / 2;
  for (let k = 0; k < 4; k++) {
    const degrees = 45 + k * 90;
    const out = heading(degrees);
    // Corner block: the outer upright and a brace across its top and bottom.
    const sx = Math.sign(out.x);
    const sz = Math.sign(out.z);
    const post = new THREE.Vector3(sx * block, bottom, sz * block);
    truss.tube(post, post.clone().setY(bottom + section), TRUSS.chord, 6);
    for (const y of [bottom, bottom + section]) {
      truss.tube(new THREE.Vector3(sx * block, y, sz * (block - section)),
        new THREE.Vector3(sx * (block - section), y, sz * block), TRUSS.web, 4);
    }

    const root = block * Math.SQRT2 + 0.03;
    const a = out.clone().multiplyScalar(root).setY(mid);
    const b = out.clone().multiplyScalar(ARM.reach).setY(mid + ARM.rise);
    const frame = latticeRun(truss, a, b, ARM);
    // Plate that joins the arm to the corner block.
    const plate = root - 0.02;
    truss.box(0.56, section + 0.06, 0.05, at(out.x * plate, mid, out.z * plate, Math.atan2(out.x, out.z)));

    // Bridle from the arm's tip up to a hoist and a cable to the roof.
    const h = ARM.section / 2;
    const tip = b.clone().addScaledVector(frame.along, -0.06).addScaledVector(frame.up, h);
    const eye = new THREE.Vector3(b.x - out.x * 0.15, b.y + 0.95, b.z - out.z * 0.15);
    for (const s of [-1, 1]) steel.tube(tip.clone().addScaledVector(frame.side, s * h), eye, 0.014, 5);
    steel.add(hoist, at(eye.x, eye.y + 0.2, eye.z));
    steel.tube(eye.clone().setY(eye.y + 0.4), eye.clone().setY(roofY), 0.025, 6);

    arms.push({ degrees, out, a, b, ...frame });
  }
  return arms;
}

// Turns a geometry to face inward, for the inside wall of a hollow part.
function insideOut(geometry) {
  const index = geometry.index;
  for (let i = 0; i < index.count; i += 3) {
    const b = index.getX(i + 1);
    index.setX(i + 1, index.getX(i + 2));
    index.setX(i + 2, b);
  }
  const normal = geometry.getAttribute('normal');
  for (let i = 0; i < normal.count; i++) normal.setXYZ(i, -normal.getX(i), -normal.getY(i), -normal.getZ(i));
  return geometry;
}

// One fixture, hanging from the origin and throwing its light toward +Z:
// a bar across the truss chords, a base, a yoke and a tilted head. The lens
// is a separate geometry so it can take the shared lens material.
function fixtureGeometry() {
  const body = new Solid();
  const beamAxis = new THREE.Vector3(0, -Math.cos(HEAD.tilt), Math.sin(HEAD.tilt));
  const pivot = new THREE.Vector3(0, -HEAD.pivot, 0);
  body.box(0.66, 0.05, 0.07, at(0, -0.025, 0));
  body.box(0.1, 0.08, 0.1, at(0, -0.08, 0));
  body.box(0.36, 0.12, 0.28, at(0, -0.17, 0));
  body.box(0.46, 0.05, 0.14, at(0, -0.255, 0));
  for (const s of [-1, 1]) body.box(0.04, 0.34, 0.12, at(s * 0.21, -0.425, 0));
  const tilted = (distance) => {
    const p = pivot.clone().addScaledVector(beamAxis, distance);
    return at(p.x, p.y, p.z, 0, Math.PI - HEAD.tilt);
  };
  body.add(new THREE.CylinderGeometry(0.17, 0.162, 0.3, 14), tilted(0.1));
  body.add(new THREE.CylinderGeometry(0.13, 0.1, 0.14, 12), tilted(-0.12));
  // A hood round the lens: it hides the lens from the side, so a row of
  // fixtures seen at a shallow angle does not smear into one glow.
  const rim = pivot.clone().addScaledVector(beamAxis, 0.31);
  body.add(new THREE.CylinderGeometry(0.185, 0.168, 0.12, 14, 1, true), tilted(0.25));
  body.add(insideOut(new THREE.CylinderGeometry(0.16, 0.16, 0.06, 14, 1, true)), tilted(0.28));
  body.add(new THREE.RingGeometry(0.16, 0.185, 14), at(rim.x, rim.y, rim.z, 0, Math.PI / 2 - HEAD.tilt));
  const lensAt = pivot.clone().addScaledVector(beamAxis, HEAD.lens);
  const lens = new THREE.CircleGeometry(HEAD.lensRadius, 16)
    .applyMatrix4(at(lensAt.x, lensAt.y, lensAt.z, 0, Math.PI / 2 - HEAD.tilt));
  return { body: body.mesh(null).geometry, lens, lensAt, beamAxis };
}

// Where the fixtures hang: six under each side of the square, aimed straight
// across it, and three under each arm, aimed back down the arm.
function fixtureMounts(arms, cfg) {
  const mounts = [];
  const y = TRUSS.bottom - TRUSS.chord;
  for (let k = 0; k < 4; k++) {
    const out = heading(k * 90);
    const across = new THREE.Vector3(-out.z, 0, out.x);
    for (let i = 0; i < 6; i++) {
      const position = out.clone().multiplyScalar(TRUSS.half).addScaledVector(across, i - 2.5).setY(y);
      mounts.push({ position, aim: out.clone().negate(), shaft: i % 2 === k % 2, tint: i % 4 < 2 ? 'warm' : 'cool' });
    }
  }
  for (const arm of arms) {
    const run = ARM.reach - Math.hypot(arm.a.x, arm.a.z);
    [6.05, 6.95, 7.85].forEach((radius, i) => {
      const centreY = arm.a.y + ((radius - Math.hypot(arm.a.x, arm.a.z)) / run) * ARM.rise;
      const position = arm.out.clone().multiplyScalar(radius).setY(centreY - ARM.section / 2 - 0.045);
      let tint = 'cool';
      if (arm.degrees === cfg.cage.redFlat * 45) tint = 'red';
      if (arm.degrees === cfg.cage.blueFlat * 45) tint = 'blue';
      mounts.push({ position, aim: arm.out.clone().negate(), shaft: i === 2, tint });
    });
  }
  return mounts;
}

const SHAFT_TINTS = {
  warm: [1.0, 0.93, 0.82],
  cool: [0.82, 0.9, 1.0],
  red: [1.0, 0.16, 0.24],
  blue: [0.2, 0.42, 1.0],
};

// Light shafts: open cones that fade to nothing where the surface turns
// edge-on to the camera, so no outline shows from any side. They also fade in
// just below the lens and fade out before they reach the mat.
function buildShafts(shafts, floorY) {
  const SEGMENTS = 24;
  const positions = [];
  const normals = [];
  const uvs = [];
  const tints = [];
  const u = new THREE.Vector3();
  const w = new THREE.Vector3();
  const radial = new THREE.Vector3();
  const rim = (source, axis, length, r0, r1, angle, t, tint, phase) => {
    radial.copy(u).multiplyScalar(Math.cos(angle)).addScaledVector(w, Math.sin(angle));
    const r = r0 + (r1 - r0) * t;
    _v.copy(source).addScaledVector(axis, length * t).addScaledVector(radial, r);
    _n.copy(radial).addScaledVector(axis, -(r1 - r0) / length).normalize();
    positions.push(_v.x, _v.y, _v.z);
    normals.push(_n.x, _n.y, _n.z);
    uvs.push(angle / (Math.PI * 2), t);
    tints.push(tint[0], tint[1], tint[2], phase);
  };
  shafts.forEach(({ source, axis, length, r0, r1, colour, strength }, index) => {
    u.crossVectors(axis, Math.abs(axis.y) > 0.9 ? _a.set(1, 0, 0) : UP).normalize();
    w.crossVectors(axis, u);
    const tint = colour.map((channel) => channel * strength);
    const phase = index * 2.4;
    for (let i = 0; i < SEGMENTS; i++) {
      const a0 = (i / SEGMENTS) * Math.PI * 2;
      const a1 = ((i + 1) / SEGMENTS) * Math.PI * 2;
      for (const [angle, t] of [[a0, 0], [a0, 1], [a1, 1], [a0, 0], [a1, 1], [a1, 0]]) {
        rim(source, axis, length, r0, r1, angle, t, tint, phase);
      }
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('tint', new THREE.Float32BufferAttribute(tints, 4));

  const material = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uFloor: { value: floorY } },
    vertexShader: /* glsl */ `
      attribute vec4 tint;
      varying vec3 vNormal;
      varying vec3 vView;
      varying vec2 vUv;
      varying vec4 vTint;
      varying float vHeight;
      void main() {
        vec4 eye = modelViewMatrix * vec4(position, 1.0);
        vHeight = (modelMatrix * vec4(position, 1.0)).y;
        vNormal = normalMatrix * normal;
        vView = -eye.xyz;
        vUv = uv;
        vTint = tint;
        gl_Position = projectionMatrix * eye;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uFloor;
      varying vec3 vNormal;
      varying vec3 vView;
      varying vec2 vUv;
      varying vec4 vTint;
      varying float vHeight;
      void main() {
        // 1 where the surface faces the camera, 0 at the cone's silhouette.
        // Across the shaft that is sqrt(1 - x*x); cubed, the brightness falls
        // away smoothly from the middle instead of staying flat and then
        // dropping off near the sides, which read as a hard edge.
        float facing = abs(dot(normalize(vNormal), normalize(vView)));
        float sides = facing * facing * facing;
        // Fades in over the first part of the shaft so it does not start as
        // a bright ring at the lens. Clamped: with MSAA an edge pixel can read
        // vUv.y just past 1, and pow of a negative is NaN, which the bloom
        // blur spreads over the whole frame (the fight then draws black).
        float along = smoothstep(0.0, 0.16, vUv.y) * pow(max(1.0 - vUv.y, 0.0), 1.7);
        // The haze thins out over the last two metres above the mat, so the
        // shafts never end in a hard line where they meet the fence, the
        // platform, the floor or a person.
        float low = smoothstep(uFloor, uFloor + 2.0, vHeight);
        float drift = 0.9 + 0.1 * sin(uTime * 0.7 + vTint.a);
        gl_FragColor = vec4(vTint.rgb * (sides * along * low * drift), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'light-shafts';
  mesh.userData.keepSeparate = true;
  return { mesh, material };
}

// How far the roof space reaches along one axis at a given distance along
// the other; the building's corners are rounded.
function roofReach(across, wall, cornerAlong, cornerAcross) {
  const radius = wall - cornerAlong;
  const beyond = Math.abs(across) - cornerAcross;
  if (beyond <= 0) return wall;
  if (beyond >= radius) return 0;
  return cornerAlong + Math.sqrt(radius * radius - beyond * beyond);
}

// Catwalks hung under the roof beams, and the pipes that carry the work
// lights. Returns where the work lights go.
function buildRoofGrid(cfg, steel) {
  const deck = cfg.roofY - ROOF.catwalkDrop;
  const beamUnder = cfg.roofY - 2.1;
  const catwalk = (alongX, offset, reach) => {
    const size = (length, height, width) => (alongX ? [length, height, width] : [width, height, length]);
    const place = (along, y, across) => (alongX ? at(along, y, offset + across) : at(offset + across, y, along));
    steel.box(...size(reach * 2, 0.08, 1.1), place(0, deck, 0));
    for (const s of [-1, 1]) {
      steel.box(...size(reach * 2, 0.05, 0.05), place(0, deck + 1.05, s * 0.55));
      steel.box(...size(reach * 2, 0.04, 0.04), place(0, deck + 0.55, s * 0.55));
      for (let d = -Math.floor(reach / 4) * 4; d <= reach; d += 4) {
        steel.box(0.05, 1.05, 0.05, place(d, deck + 0.525, s * 0.55));
        // Hangers up to the roof beams every third post.
        const rail = deck + 1.05;
        if (d % 12 === 0) steel.box(0.05, beamUnder - rail, 0.05, place(d, (beamUnder + rail) / 2, s * 0.55));
      }
    }
  };
  for (const z of [-12, 12]) catwalk(true, z, roofReach(z, ROOF.wallX, ROOF.cornerX, ROOF.cornerZ) - 1);
  for (const x of [-48, -24, 24, 48]) catwalk(false, x, roofReach(x, ROOF.wallZ, ROOF.cornerZ, ROOF.cornerX) - 1);

  const lights = [];
  const y = cfg.roofY - ROOF.lightDrop;
  for (let z = -45 + ROOF.lightPitch / 2 - 3; z <= 45; z += ROOF.lightPitch) {
    const reach = roofReach(z, ROOF.wallX, ROOF.cornerX, ROOF.cornerZ);
    if (reach < 6) continue;
    steel.box(reach * 2, 0.1, 0.1, at(0, y + 0.12, z));
    for (let x = -57; x <= 57; x += ROOF.lightPitch) {
      if (Math.abs(x) < reach - 1.5) lights.push(x, y, z);
    }
  }
  return lights;
}

export function buildOverheadRig(cfg, mats) {
  const group = new THREE.Group();
  group.name = 'overhead-rig';

  const standard = (options) => new THREE.MeshStandardMaterial(options);
  const cellMap = ledCellTexture();
  const glow = {
    ticker: standard({ color: 0x000000, emissive: 0xffffff, emissiveMap: tickerTexture(BRAND) }),
    armLed: standard({ color: 0x050505, emissive: 0xff1c2c, emissiveMap: cellMap }),
    workLight: standard({ color: 0x15161a, emissive: 0xfff0d8 }),
  };
  glow.ticker.userData.intensity = { house: 0.8, fight: 1.1 };
  glow.armLed.userData.intensity = { house: 1.4, fight: 2.8 };
  glow.workLight.userData.intensity = { house: 2.2, fight: 0.5 };
  for (const material of Object.values(glow)) material.emissiveIntensity = material.userData.intensity.fight;
  const aluminium = standard({ color: 0x8f939b, roughness: 0.5, metalness: 0.45 });

  const steel = new Solid();
  const truss = new Solid();
  const screens = new Solid();
  const ticker = new Solid();
  const leds = new Solid();

  buildScoreboard(cfg, steel, screens, ticker);
  const arms = buildTruss(truss, steel, cfg.roofY);

  // Red LED battens along the outside of each arm, top and bottom.
  for (const arm of arms) {
    const centre = arm.a.clone().lerp(arm.b, 0.5);
    const basis = new THREE.Matrix4().makeBasis(arm.along, arm.up, arm.side);
    const h = ARM.section / 2;
    const length = arm.length - 0.2;
    for (const s of [-1, 1]) {
      for (const v of [-1, 1]) {
        const p = centre.clone().addScaledVector(arm.side, s * (h + 0.065)).addScaledVector(arm.up, v * h);
        leds.box(length, 0.05, 0.05, basis.clone().setPosition(p), length / 0.09);
      }
    }
  }

  // One more batten along the outer bottom chord of each side of the square,
  // so the square reads from the floor and the stands when the house is dark.
  for (let k = 0; k < 4; k++) {
    const out = heading(k * 90);
    const reach = TRUSS.half + TRUSS.section / 2 + 0.065;
    const length = TRUSS.half * 2 + TRUSS.section - 0.3;
    const turn = Math.atan2(out.x, out.z);
    leds.box(length, 0.05, 0.05, at(out.x * reach, TRUSS.bottom, out.z * reach, turn), length / 0.09);
  }

  // Fixtures: one instanced body and one instanced lens.
  const mounts = fixtureMounts(arms, cfg);
  const fixture = fixtureGeometry();
  const bodies = new THREE.InstancedMesh(fixture.body, mats.plastic, mounts.length);
  const lenses = new THREE.InstancedMesh(fixture.lens, mats.lens, mounts.length);
  bodies.name = 'fixture-bodies';
  lenses.name = 'fixture-lenses';
  const matTop = cfg.cage.platformHeight;
  const shafts = [];
  mounts.forEach(({ position, aim, shaft, tint }, i) => {
    const matrix = at(position.x, position.y, position.z, Math.atan2(aim.x, aim.z));
    bodies.setMatrixAt(i, matrix);
    lenses.setMatrixAt(i, matrix);
    if (!shaft) return;
    const source = fixture.lensAt.clone().applyMatrix4(matrix);
    const axis = fixture.beamAxis.clone().transformDirection(matrix);
    const length = (source.y - matTop) / -axis.y;
    const coloured = tint === 'red' || tint === 'blue';
    shafts.push({
      source, axis, length, r0: HEAD.lensRadius, r1: HEAD.lensRadius + length * 0.1,
      colour: SHAFT_TINTS[tint], strength: coloured ? 0.08 : 0.045,
    });
  });
  // A broad, faint haze under the whole rig ties the shafts together.
  shafts.push({
    source: new THREE.Vector3(0, TRUSS.bottom - 0.4, 0), axis: new THREE.Vector3(0, -1, 0),
    length: TRUSS.bottom - 0.4 - 0.2, r0: TRUSS.half - 0.4, r1: 7.4, colour: SHAFT_TINTS.cool, strength: 0.016,
  });

  const lightPoints = buildRoofGrid(cfg, steel);
  const workLights = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.42, 0.1, 0.42), glow.workLight, lightPoints.length / 3,
  );
  workLights.name = 'roof-work-lights';
  for (let i = 0; i < workLights.count; i++) {
    workLights.setMatrixAt(i, _m.makeTranslation(lightPoints[i * 3], lightPoints[i * 3 + 1], lightPoints[i * 3 + 2]));
  }

  const light = buildShafts(shafts, matTop);
  const beam = new THREE.Group();
  beam.name = 'light-shafts';
  beam.userData.keepSeparate = true;
  beam.add(light.mesh);

  group.add(
    steel.mesh(mats.steel, 'rig-steel'), truss.mesh(aluminium, 'rig-truss'), screens.mesh(mats.screen, 'rig-screens'),
    ticker.mesh(glow.ticker, 'rig-ticker'), leds.mesh(glow.armLed, 'rig-arm-leds'), bodies, lenses, workLights, beam,
  );

  return {
    group,
    beam,
    glow,
    update(seconds) {
      light.material.uniforms.uTime.value = seconds;
    },
  };
}
