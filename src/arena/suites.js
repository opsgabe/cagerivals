// The suite level: one ring of small rooms between the lower bowl and the
// upper deck. Each bay is a window opening between piers in a solid wall,
// with a real recessed room behind the glass: floor, ceiling, side walls and
// back wall, furniture, a wall screen and now and then a few people.
//
// Nothing in here is lit by a real light. Room surfaces, furniture and people
// are self-lit, and each room's light level and tint are baked into vertex
// and instance colours, so every room can have its own mood in one draw call.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BRAND } from './arena-config.js';
import { suiteFrame } from './bowl-path.js';
import { SUITE_ATLAS, suiteInteriorTexture } from './suite-art.js';

// Section through the front wall, in metres outward from the wall face.
const WALL = 0.25; // wall thickness: the room starts this far behind the face
const PIER_OUT = 0.14; // piers stand this far proud of the spandrels
const GLASS_AT = 0.13; // the glass sits back from the face, inside the reveal
const LEDGE_OUT = 0.09; // sill ledge overhang outside
const LEDGE_IN = 0.5; // the ledge carries on inside as a drink rail
const LEDGE_THICK = 0.07;
const BAND = 0.1; // height of the slab edge at the floor and of the cornice
const BAND_OUT = 0.07;
const PARTITION = 0.06; // half the thickness of the wall between two rooms
const MULLION = 0.07;

// Furniture heights.
const STOOL_SEAT = 0.76;
const COUNTER = 1.04;

const UP = new THREE.Vector3(0, 1, 0);
const UNIT_UV = { u0: 0, u1: 1, v0: 0, v1: 1 };

// Wall tones for the vertex colours of the front wall (multiplied by concrete).
const PIER_TONE = [0.25, 0.245, 0.24];
const PIER_SIDE = [0.17, 0.168, 0.165];
const SPANDREL = [0.095, 0.1, 0.112];
const REVEAL = [0.13, 0.13, 0.135];
const WHITE = [1, 1, 1];

const linear = (hexColour) => new THREE.Color(hexColour).toArray();

// Furniture and clothing colours, as linear RGB.
const TONE = {
  walnut: linear(0x4a3324),
  charcoal: linear(0x2a2c33),
  stone: linear(0xb9b3a7),
  leather: linear(0x4a3428),
  slate: linear(0x353a44),
  red: linear(0x7a1c24),
  blue: linear(0x1c3a7c),
  oak: linear(0x7a5c3e),
};
// Clothing stays in a narrow dark band, because the head's tint is a multiple of it.
const CLOTHES = [0x23252c, 0x2b2927, 0x302b2a, 0x262c35, 0x34343a, 0x3b3735, 0x3a3230, 0x2c313b].map(linear);
const SOFAS = [TONE.leather, TONE.slate, TONE.charcoal, TONE.red];
const SEATS = [TONE.charcoal, TONE.slate, TONE.red, TONE.blue];

function makeRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A material that shows its emissive colour times the vertex (or instance)
// colour and ignores the scene's lights, so baked room lighting survives.
function selfLit(options) {
  const material = new THREE.MeshStandardMaterial({
    color: 0x000000, emissive: 0xffffff, roughness: 1, vertexColors: true, ...options,
  });
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance *= vColor.rgb;',
    );
  };
  return material;
}

// Collects coloured quads into one geometry with explicit normals.
class Faces {
  constructor() {
    this.position = [];
    this.normal = [];
    this.uv = [];
    this.color = [];
  }

  // a, b, c, d go round the face. `colors` gives one colour per corner.
  quad(a, b, c, d, { uv = UNIT_UV, color = WHITE, colors = null } = {}) {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = d[0] - a[0];
    const vy = d[1] - a[1];
    const vz = d[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz) || 1;
    nx /= length;
    ny /= length;
    nz /= length;
    const [ca, cb, cc, cd] = colors ?? [color, color, color, color];
    this.position.push(...a, ...b, ...c, ...a, ...c, ...d);
    this.uv.push(uv.u0, uv.v0, uv.u1, uv.v0, uv.u1, uv.v1, uv.u0, uv.v0, uv.u1, uv.v1, uv.u0, uv.v1);
    this.color.push(...ca, ...cb, ...cc, ...ca, ...cc, ...cd);
    for (let i = 0; i < 6; i++) this.normal.push(nx, ny, nz);
  }

  mesh(material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.color, 3));
    const mesh = new THREE.Mesh(g, material);
    mesh.userData.keepSeparate = true; // already one draw call per material
    return mesh;
  }
}

// Collects instance transforms and colours for one InstancedMesh.
class Instances {
  constructor() {
    this.matrices = [];
    this.colors = [];
  }

  add(matrix, colour) {
    for (let i = 0; i < 16; i++) this.matrices.push(matrix.elements[i]);
    this.colors.push(colour[0], colour[1], colour[2]);
  }

  mesh(geometry, material, name) {
    const mesh = new THREE.InstancedMesh(geometry, material, this.colors.length / 3);
    mesh.name = name;
    mesh.instanceMatrix.array.set(this.matrices);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.colors), 3);
    return mesh;
  }
}

// ---- Furniture and figure geometry ----------------------------------------

// Bakes simple top-down room lighting into vertex colours: tops brightest,
// the faces toward the back wall next, undersides darkest. `tint` is the
// surface colour, or white when the instance colour carries it.
function shaded(geometry, tint = WHITE) {
  const normal = geometry.getAttribute('normal');
  const colors = new Float32Array(normal.count * 3);
  for (let i = 0; i < normal.count; i++) {
    const ny = normal.getY(i);
    const nz = normal.getZ(i);
    const shade = 0.52 + 0.48 * Math.max(ny, 0) - 0.2 * Math.max(-ny, 0) + 0.1 * Math.max(nz, 0)
      + 0.2 * Math.max(-nz, 0);
    colors[i * 3] = shade * tint[0];
    colors[i * 3 + 1] = shade * tint[1];
    colors[i * 3 + 2] = shade * tint[2];
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

// A box whose top is a different size from its bottom, for limbs and torsos.
function taperedBox(widthTop, widthBottom, depthTop, depthBottom, height) {
  const g = new THREE.BoxGeometry(1, height, 1);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const top = p.getY(i) > 0;
    p.setX(i, p.getX(i) * (top ? widthTop : widthBottom));
    p.setZ(i, p.getZ(i) * (top ? depthTop : depthBottom));
  }
  return g;
}

const at = (geometry, x, y, z, tiltX = 0) => {
  if (tiltX) geometry.rotateX(tiltX);
  return geometry.translate(x, y, z);
};

// Bar stool: round padded seat on a chrome post and foot plate.
function stoolGeometry() {
  const pad = [0.055, 0.05, 0.045];
  const chrome = [0.32, 0.32, 0.34];
  const cap = new THREE.CircleGeometry(0.185, 8).rotateX(-Math.PI / 2);
  const plate = new THREE.CircleGeometry(0.2, 8).rotateX(-Math.PI / 2);
  return mergeGeometries([
    shaded(at(cap, 0, STOOL_SEAT, 0), pad),
    shaded(at(new THREE.CylinderGeometry(0.185, 0.16, 0.07, 8, 1, true), 0, STOOL_SEAT - 0.035, 0), pad),
    shaded(at(new THREE.CylinderGeometry(0.028, 0.028, STOOL_SEAT - 0.08, 3, 1, true), 0, STOOL_SEAT / 2 - 0.03, 0), chrome),
    shaded(at(plate, 0, 0.012, 0), chrome),
  ]);
}

// People are plain dark shapes: at 40 m only the silhouette reads. The head
// is tinted up from the clothing colour so it reads as skin in a lit room.
const SKIN = [9.5, 6.6, 5];
function headGeometry(y, z) {
  const head = new THREE.IcosahedronGeometry(0.108, 0);
  head.scale(0.92, 1.14, 1);
  const position = head.getAttribute('position');
  // Shade it as a ball, not as twenty flat facets.
  const normals = new Float32Array(position.count * 3);
  const order = [];
  for (let i = 0; i < position.count; i++) {
    const length = Math.hypot(position.getX(i), position.getY(i), position.getZ(i));
    normals.set([position.getX(i) / length, position.getY(i) / length, position.getZ(i) / length], i * 3);
    order.push(i);
  }
  const indexed = new THREE.BufferGeometry();
  indexed.setAttribute('position', position);
  indexed.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  indexed.setAttribute('uv', head.getAttribute('uv'));
  indexed.setIndex(order);
  return shaded(at(indexed, 0, y, z), SKIN);
}

// Torso: waist to shoulders, then a short yoke sloping in to the neck.
function torsoParts(y, z, lean) {
  return [
    shaded(at(taperedBox(0.44, 0.33, 0.22, 0.2, 0.48), 0, y + 0.24, z, lean)),
    shaded(at(taperedBox(0.16, 0.44, 0.13, 0.22, 0.11), 0, y + 0.535, z + lean * 0.5, lean)),
  ];
}

// Standing figure, 1.7 m tall, feet at the origin, facing +Z.
function standingGeometry() {
  const parts = [...torsoParts(0.85, 0, 0), headGeometry(1.575, 0.01)];
  for (const side of [-1, 1]) {
    parts.push(shaded(at(taperedBox(0.16, 0.11, 0.17, 0.12, 0.86), side * 0.09, 0.43, 0)));
    parts.push(shaded(at(taperedBox(0.1, 0.075, 0.11, 0.08, 0.6), side * 0.27, 1.02, 0.01)));
  }
  return mergeGeometries(parts);
}

// Seated figure, hips at the origin on the seat surface, facing +Z, with the
// forearms reaching forward to a rail or a lap.
function seatedGeometry() {
  const parts = [
    ...torsoParts(0, 0.02, 0.1),
    headGeometry(0.72, 0.1),
    shaded(at(new THREE.BoxGeometry(0.36, 0.14, 0.46), 0, 0.06, 0.2)),
    shaded(at(taperedBox(0.32, 0.26, 0.13, 0.1, 0.46), 0, -0.2, 0.4)),
  ];
  for (const side of [-1, 1]) {
    parts.push(shaded(at(taperedBox(0.1, 0.075, 0.11, 0.08, 0.5), side * 0.26, 0.26, 0.2, 0.75)));
  }
  return mergeGeometries(parts);
}

// ---- Bays ------------------------------------------------------------------

// A flat frame on the ring: origin on the wall face, `t` along the wall to the
// right as seen from the arena, `n` outward into the room.
function frameAt(x, z, nx, nz) {
  return { x, z, tx: -nz, tz: nx, nx, nz, yaw: Math.atan2(-nx, -nz) };
}

// A point `s` along the frame, at height `y`, `w` metres behind the wall face.
const point = (f, s, y, w) => [f.x + f.tx * s + f.nx * w, y, f.z + f.tz * s + f.nz * w];

// One bay per `width` of wall. On the corner arcs each bay is a flat facet, so
// the glass is flat and the piers stand on the kinks; the room behind widens
// toward its back wall by `splay` metres per metre of depth.
function listBays(path, suite, front, back) {
  const bays = [];
  for (let segment = 0; segment < path.segments.length; segment++) {
    const count = Math.max(1, Math.round(path.lengthAt(segment, front) / suite.width));
    for (let k = 0; k < count; k++) {
      const a = path.pointAt(segment, k / count, front);
      const b = path.pointAt(segment, (k + 1) / count, front);
      const a2 = path.pointAt(segment, k / count, back);
      const b2 = path.pointAt(segment, (k + 1) / count, back);
      const half = Math.hypot(b.x - a.x, b.z - a.z) / 2;
      const tx = (b.x - a.x) / (half * 2);
      const tz = (b.z - a.z) / (half * 2);
      const bay = frameAt((a.x + b.x) / 2, (a.z + b.z) / 2, tz, -tx);
      bay.half = half;
      bay.depth = (a2.x - a.x) * bay.nx + (a2.z - a.z) * bay.nz;
      bay.splay = (Math.hypot(b2.x - a2.x, b2.z - a2.z) / 2 - half) / bay.depth;
      bay.pier = frameAt(a.x, a.z, a.nx, a.nz);
      bays.push(bay);
    }
  }
  return bays;
}

// ---- Rooms -----------------------------------------------------------------

const ROOM_TYPES = 4; // bar, lounge, island, seats
const WALL_KINDS = SUITE_ATLAS.walls.length;

// Light level and tint for each room, its layout and its back wall, chosen so
// that neighbours never match.
function planRooms(count, random) {
  const rooms = [];
  for (let i = 0; i < count; i++) {
    const before = rooms[i - 1] ?? { type: -1, wall: -1, level: -1 };
    const after = i === count - 1 ? rooms[0] : { type: -1, wall: -1 };
    let type;
    let wall;
    do type = Math.floor(random() * ROOM_TYPES); while (type === before.type || type === after.type);
    do wall = Math.floor(random() * WALL_KINDS); while (wall === before.wall || wall === after.wall);
    // Most rooms are lit and warm, some are dim, a few are dark.
    let level;
    do {
      const roll = random();
      level = roll < 0.14 ? 0.035 : roll < 0.42 ? 0.16 + random() * 0.16 : 0.5 + random() * 0.5;
    } while (Math.abs(level - before.level) < 0.12);
    const warmth = random();
    const tint = [1, 0.74 + 0.16 * warmth, 0.44 + 0.3 * warmth];
    const dark = level < 0.1;
    // A screen left on in a dark room throws a little cool light around it.
    const screenOn = random() < (dark ? 0.5 : 0.85);
    const screen = screenOn ? 0.45 + random() * 0.75 : 0.02;
    const light = dark && screenOn ? [0.03, 0.04, 0.06] : tint.map((c) => c * level);
    rooms.push({
      type, wall, level, light, screen,
      picture: random() < 0.65 ? 0 : 1,
      mirror: random() < 0.5 ? -1 : 1,
      // How full the room is: empty when dark, and not every lit room is busy.
      crowd: dark ? 0 : Math.min(1, (level < 0.4 ? 0.45 : 1) * (0.25 + random() * 0.95)),
    });
  }
  return rooms;
}

export function buildSuites(path, cfg, mats) {
  const group = new THREE.Group();
  group.name = 'suites';
  const s = cfg.suite;
  const { front, back, floorY, topY } = suiteFrame(cfg);
  const sillY = floorY + s.sill;
  const headY = floorY + s.head;

  const bays = listBays(path, s, front, back);
  const random = makeRandom(20260);
  const rooms = planRooms(bays.length, random);

  const facade = new Faces();
  const trim = new Faces();
  const glass = new Faces();
  const shell = new Faces();
  const boxes = new Instances();
  const stools = new Instances();
  const standing = new Instances();
  const seated = new Instances();

  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const scale = new THREE.Vector3();

  // A band on a frame between two (w, y) edges, from s0 to s1.
  const band = (faces, f, s0, s1, w0, y0, w1, y1, options) => faces.quad(
    point(f, s0, y0, w0), point(f, s1, y0, w0), point(f, s1, y1, w1), point(f, s0, y1, w1), options,
  );
  const metres = (u0, u1, v0, v1) => ({ u0, u1, v0, v1 });

  bays.forEach((bay, index) => {
    const room = rooms[index];
    const { half, depth, splay, pier } = bay;

    // ---- Front wall --------------------------------------------------------
    // Spandrels below the sill and above the head, and the head's underside.
    band(facade, bay, -half, half, 0, floorY, 0, sillY, { color: SPANDREL, uv: metres(0, half * 2, 0, s.sill) });
    band(facade, bay, -half, half, 0, headY, 0, topY, { color: SPANDREL, uv: metres(0, half * 2, 0, topY - headY) });
    band(facade, bay, -half, half, 0, headY, WALL, headY, { color: REVEAL, uv: metres(0, half * 2, 0, WALL) });
    // Pier on the boundary with the previous bay: a face and two deep sides.
    const p = s.pier / 2;
    const pierBack = WALL + 0.08;
    const height = topY - floorY;
    band(facade, pier, -p, p, -PIER_OUT, floorY, -PIER_OUT, topY, { color: PIER_TONE, uv: metres(0, s.pier, 0, height) });
    for (const side of [-1, 1]) {
      facade.quad(
        point(pier, side * p, floorY, -PIER_OUT), point(pier, side * p, floorY, pierBack),
        point(pier, side * p, topY, pierBack), point(pier, side * p, topY, -PIER_OUT),
        { color: PIER_SIDE, uv: metres(0, pierBack + PIER_OUT, 0, height) },
      );
    }

    // ---- Metal trim --------------------------------------------------------
    // Sill ledge: overhangs outside and carries on inside as a drink rail.
    const ledgeY = sillY - LEDGE_THICK;
    band(trim, bay, -half, half, -LEDGE_OUT, ledgeY, -LEDGE_OUT, sillY);
    band(trim, bay, -half, half, -LEDGE_OUT, sillY, LEDGE_IN, sillY);
    band(trim, bay, -half, half, -LEDGE_OUT, ledgeY, 0, ledgeY);
    band(trim, bay, -half, half, LEDGE_IN, ledgeY, LEDGE_IN, sillY);
    // Slab edge at the floor and a cornice under the deck above. Both lap over
    // the edges of the walkway and of the deck's underside, which are built
    // elsewhere with a different number of facets on the corners.
    band(trim, bay, -half, half, -BAND_OUT, floorY, -BAND_OUT, floorY + BAND);
    band(trim, bay, -half, half, -BAND_OUT, floorY + BAND, 0, floorY + BAND);
    band(trim, bay, -half, half, -BAND_OUT, topY - BAND, -BAND_OUT, topY);
    band(trim, bay, -half, half, -BAND_OUT, topY - BAND, 0, topY - BAND);
    // Window frame: a head channel and two mullions, wrapped round the glass.
    const frameFront = GLASS_AT - 0.06;
    const frameBack = GLASS_AT + 0.06;
    band(trim, bay, -half, half, frameFront, headY - MULLION, frameFront, headY);
    band(trim, bay, -half, half, frameFront, headY - MULLION, frameBack, headY - MULLION);
    const pane = ((half - p) * 2) / 3;
    for (const centre of [-pane / 2, pane / 2]) {
      const m0 = centre - MULLION / 2;
      const m1 = centre + MULLION / 2;
      band(trim, bay, m0, m1, frameFront, sillY, frameFront, headY);
      for (const edge of [m0, m1]) {
        trim.quad(
          point(bay, edge, sillY, frameFront), point(bay, edge, sillY, frameBack),
          point(bay, edge, headY, frameBack), point(bay, edge, headY, frameFront),
        );
      }
    }

    // ---- Glass -------------------------------------------------------------
    band(glass, bay, -half, half, GLASS_AT, sillY, GLASS_AT, headY);

    // ---- Room shell --------------------------------------------------------
    // Half the clear width of the room at a given depth.
    const clear = (w) => half + splay * w - PARTITION;
    const lit = room.light;
    const dim = lit.map((c) => c * 0.62); // surfaces fall off toward the window
    const ws = clear(WALL);
    const wd = clear(depth);
    for (const [y, uv] of [[floorY, SUITE_ATLAS.floor], [topY, SUITE_ATLAS.ceiling]]) {
      shell.quad(
        point(bay, -ws, y, WALL), point(bay, ws, y, WALL), point(bay, wd, y, depth), point(bay, -wd, y, depth),
        { uv, colors: [dim, dim, lit, lit] },
      );
    }
    band(shell, bay, -wd, wd, depth, floorY, depth, topY, { uv: SUITE_ATLAS.walls[room.wall], color: lit });
    for (const side of [-1, 1]) {
      shell.quad(
        point(bay, side * ws, floorY, WALL), point(bay, side * wd, floorY, depth),
        point(bay, side * wd, topY, depth), point(bay, side * ws, topY, WALL),
        { uv: SUITE_ATLAS.side, colors: [dim, lit, lit, dim] },
      );
    }
    // Wall screen, between the wall art and the door. It floats just off the
    // wall and its picture includes the bezel.
    const glow = [room.screen, room.screen, room.screen];
    const screenWidth = Math.min(1.25, wd * 0.5) * (0.82 + 0.18 * room.level);
    const screenHeight = screenWidth * 0.5;
    const screenS = wd * 0.25;
    const screenY = floorY + 1.84;
    band(
      shell, bay, screenS - screenWidth / 2, screenS + screenWidth / 2,
      depth - 0.06, screenY - screenHeight / 2, depth - 0.06, screenY + screenHeight / 2,
      { uv: SUITE_ATLAS.screens[room.picture], color: glow },
    );

    // ---- Furniture and people ----------------------------------------------
    const place = (list, x, y, w, yaw, sx, sy, sz, colour, gain = 0.85) => {
      position.set(...point(bay, x, floorY + y, w));
      turn.setFromAxisAngle(UP, bay.yaw + yaw);
      matrix.compose(position, turn, scale.set(sx, sy, sz));
      list.add(matrix, [colour[0] * lit[0] * gain, colour[1] * lit[1] * gain, colour[2] * lit[2] * gain]);
    };
    // A box standing on the floor (or at `y`), `sx` wide, `sz` deep.
    const box = (x, w, sx, sy, sz, colour, y = 0) => place(boxes, x, y + sy / 2, w, 0, sx, sy, sz, colour);
    const counter = (x, w, sx, sz, body, top = TONE.stone, high = COUNTER) => {
      box(x, w, sx, high - 0.04, sz, body);
      box(x, w, sx + 0.08, 0.05, sz + 0.08, top, high - 0.05);
    };
    const stool = (x, w) => place(stools, x, 0, w, 0, 1, 1, 1, WHITE);
    const cloth = () => CLOTHES[Math.floor(random() * CLOTHES.length)];
    const size = () => 0.93 + random() * 0.13;
    // People turn up at a spot with a chance that scales with how full the room is.
    const here = (chance) => random() < chance * room.crowd;
    const sit = (x, w, y, yaw = 0) => {
      const k = size();
      place(seated, x, y, w, yaw + (random() - 0.5) * 0.5, k, k, k, cloth(), 1);
    };
    const stand = (x, w, yaw = 0) => {
      const k = size();
      place(standing, x, 0, w, yaw + (random() - 0.5) * 0.7, k, k, k, cloth(), 1);
    };
    // A row of stools at the window rail, some of them taken.
    const windowStools = (count, centre, spacing, chance) => {
      for (let i = 0; i < count; i++) {
        const x = centre + (i - (count - 1) / 2) * spacing;
        stool(x, 0.92);
        if (here(chance)) sit(x, 0.9, STOOL_SEAT);
      }
    };

    const m = room.mirror;
    const near = clear(1); // half width near the window
    if (room.type === 0) {
      // Bar: a counter in front of the back-bar wall, stools along the window.
      const barX = -wd * 0.38;
      counter(barX, depth - 0.95, wd * 1.1, 0.5, room.wall === 0 ? TONE.walnut : TONE.charcoal);
      windowStools(4, m * 0.12, Math.min(0.82, (near * 2 - 0.9) / 3), 0.6);
      if (here(0.8)) stand(barX + (random() - 0.5) * 0.8, depth - 0.4);
      if (here(0.6)) stand(barX + wd * 0.3, depth - 1.5, Math.PI);
      if (here(0.45)) stand(wd * 0.62, depth - 1.1, -0.6);
    } else if (room.type === 1) {
      // Lounge: a sofa along the left wall, a low table, a credenza under the screen.
      const sofa = SOFAS[Math.floor(random() * SOFAS.length)];
      const wallX = -clear(1.2);
      const length = depth - 1.45;
      const middle = 1.2 + length / 2;
      box(wallX + 0.47, middle, 0.74, 0.42, length, sofa);
      box(wallX + 0.12, middle, 0.2, 0.84, length, sofa);
      for (const end of [1.2 + 0.08, 1.2 + length - 0.08]) box(wallX + 0.45, end, 0.86, 0.6, 0.16, sofa);
      box(wallX + 1.4, middle, 0.5, 0.36, 0.95, TONE.oak);
      counter(wd * 0.22, depth - 0.3, wd * 0.7, 0.45, TONE.walnut, TONE.oak, 0.9);
      windowStools(3, near * 0.32, 0.72, 0.55);
      for (const w of [middle - 0.35, middle + 0.35]) if (here(0.6)) sit(wallX + 0.5, w, 0.42, Math.PI / 2);
      if (here(0.5)) stand(wd * 0.1, depth - 0.95, Math.PI * 0.8);
    } else if (room.type === 2) {
      // Island: a high table across the room with stools behind it.
      counter(m * 0.2, 1.75, 1.7, 0.55, TONE.charcoal);
      for (const x of [m * 0.2 - 0.45, m * 0.2 + 0.45]) {
        stool(x, 2.28);
        if (here(0.65)) sit(x, 2.26, STOOL_SEAT);
      }
      counter(-wd * 0.52, depth - 0.24, wd * 0.8, 0.36, TONE.walnut);
      windowStools(3, -m * 0.35, 0.78, 0.45);
      if (here(0.5)) stand(m * 0.2 + m * 1.2, 1.7, -m * Math.PI / 2);
      if (here(0.35)) stand(wd * 0.6, depth - 0.8, -0.4);
    } else {
      // Seats: a row of upholstered seats at the window, a standing rail behind.
      const seat = SEATS[Math.floor(random() * SEATS.length)];
      const count = near > 2.05 ? 5 : 4;
      const spacing = 0.66;
      box(0, 1.02, count * spacing, 0.3, 0.52, TONE.charcoal);
      for (let i = 0; i < count; i++) {
        const x = (i - (count - 1) / 2) * spacing;
        box(x, 1.0, 0.56, 0.15, 0.5, seat, 0.3);
        box(x, 1.3, 0.56, 0.55, 0.12, seat, 0.38);
        if (here(0.6)) sit(x, 1.02, 0.45);
      }
      counter(m * 0.3, 1.95, 1.9, 0.3, TONE.charcoal);
      for (const x of [m * 0.3 - 0.5, m * 0.3 + 0.5]) {
        stool(x, 2.38);
        if (here(0.5)) sit(x, 2.36, STOOL_SEAT);
      }
      counter(-wd * 0.45, depth - 0.3, wd * 0.9, 0.5, TONE.walnut, TONE.stone, 0.95);
    }
  });

  // ---- Materials and meshes --------------------------------------------------
  // Each has two levels: `house` for the bright preset, `fight` for the dark one.
  const concrete = mats.concrete;
  const wallMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff, vertexColors: true, side: THREE.DoubleSide, roughness: 1,
    map: concrete.map, roughnessMap: concrete.roughnessMap, normalMap: concrete.normalMap,
    normalScale: new THREE.Vector2(0.3, 0.3),
  });
  const trimMaterial = new THREE.MeshStandardMaterial({
    color: 0x565962, roughness: 0.4, metalness: 0.7, side: THREE.DoubleSide,
  });
  const interior = selfLit({ emissiveMap: suiteInteriorTexture(BRAND), side: THREE.DoubleSide });
  interior.userData.intensity = { house: 0.9, fight: 0.6 };
  const contents = selfLit({});
  contents.userData.intensity = { house: 0.9, fight: 0.6 };
  interior.emissiveIntensity = interior.userData.intensity.fight;
  contents.emissiveIntensity = contents.userData.intensity.fight;

  const shellMesh = shell.mesh(interior);
  shellMesh.name = 'suite-rooms';
  const glassMesh = glass.mesh(mats.glass);
  glassMesh.name = 'suite-glass';
  group.add(
    facade.mesh(wallMaterial), trim.mesh(trimMaterial), shellMesh,
    boxes.mesh(shaded(new THREE.BoxGeometry(1, 1, 1)), contents, 'suite-furniture'),
    stools.mesh(stoolGeometry(), contents, 'suite-stools'),
    standing.mesh(standingGeometry(), contents, 'suite-standing'),
    seated.mesh(seatedGeometry(), contents, 'suite-seated'),
    glassMesh,
  );

  return { group, bays: bays.length, glow: { interior, contents } };
}
