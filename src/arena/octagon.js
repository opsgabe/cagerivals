// The cage: a raised eight-sided platform ringed with LED boards, a canvas
// mat, padded posts and rails, chain-link panels, two gates with steps, and a
// red and a blue corner.
// Flat k faces the angle k * 45 degrees, where 0 is +X and 90 is +Z.
//
// buildOctagon(cfg, mats) returns:
//   group, bounds, spawnPoints, corners   as used by arena.js and gameplay
//   setApronMessage(text, colour)         redraws the LED boards; `text` is one
//                                         string for all eight boards, or two
//                                         strings that alternate round the cage
//   glow                                  emissive materials for the lighting pass

import * as THREE from 'three';
import { BRAND } from './arena-config.js';
import { CHAIN_LINK_PITCH, chainLinkArt, createLedArt, deckArt, matArt, padMarkArt } from './octagon-art.js';
import { weaveNormal } from './surface-textures.js';

const EIGHTH = Math.PI / 8;
const TAN = Math.tan(EIGHTH);
const DEFAULT_MESSAGES = ['CAGE RIVALS', 'ROUND 1'];
const PRINTED_MESSAGES = ['CAGE RIVALS', 'FIGHT NIGHT'];

// Pad and gate sizes, in metres.
const RAIL = { depth: 0.17, height: 0.22, corner: 0.055, above: 0.02 }; // top pad; `above` the fence height
const BASE = { depth: 0.15, height: 0.17, corner: 0.055 };
const POST = { radius: 0.165, above: 0.13, dome: 0.1, segments: 28 };
const GATE = { half: 0.56, jamb: 0.09, jambDepth: 0.13, leaf: 0.055, leafDepth: 0.11, gap: 0.014 };
const STEPS = { half: 0.75, side: 0.04, rise: 0.2 };
const SKIRT = { inset: 0.14, lip: 0.04, kick: 0.1, kickOut: 0.02 };
// The shared vinyl grain is drawn for larger pads; on these it reads as vinyl
// when laid on at twice the density.
const PAD_GRAIN = 2;

// Gathers triangles for one material, unindexed, with position, normal and
// uv, already in the cage's own coordinates.
function createShell() {
  const position = [];
  const normal = [];
  const uv = [];
  const n = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const corner = (p, uvPair) => {
    position.push(p.x, p.y, p.z);
    normal.push(n.x, n.y, n.z);
    uv.push(uvPair[0], uvPair[1]);
  };

  return {
    // A flat triangle. `facing` is any vector on its visible side.
    tri(a, b, c, uvs, facing) {
      n.crossVectors(e1.subVectors(b, a), e2.subVectors(c, a)).normalize();
      const flip = n.dot(facing) < 0;
      if (flip) n.negate();
      corner(a, uvs[0]);
      corner(flip ? c : b, uvs[flip ? 2 : 1]);
      corner(flip ? b : c, uvs[flip ? 1 : 2]);
    },
    // A flat four-sided face; corners and uvs go round it in the same order.
    quad(corners, uvs, facing) {
      this.tri(corners[0], corners[1], corners[2], [uvs[0], uvs[1], uvs[2]], facing);
      this.tri(corners[0], corners[2], corners[3], [uvs[0], uvs[2], uvs[3]], facing);
    },
    // A curved sheet. `sample(s, t)` returns { p, n, uv } as arrays for s and t in 0..1.
    grid(columns, rows, sample, matrix) {
      const points = [];
      for (let j = 0; j <= rows; j++) {
        for (let i = 0; i <= columns; i++) {
          const v = sample(i / columns, j / rows);
          points.push({
            p: new THREE.Vector3(...v.p).applyMatrix4(matrix),
            n: new THREE.Vector3(...v.n).transformDirection(matrix),
            uv: v.uv,
          });
        }
      }
      const emit = (v) => {
        position.push(v.p.x, v.p.y, v.p.z);
        normal.push(v.n.x, v.n.y, v.n.z);
        uv.push(v.uv[0], v.uv[1]);
      };
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < columns; i++) {
          const a = points[j * (columns + 1) + i];
          const b = points[j * (columns + 1) + i + 1];
          const c = points[(j + 1) * (columns + 1) + i + 1];
          const d = points[(j + 1) * (columns + 1) + i];
          n.crossVectors(e1.subVectors(b.p, a.p), e2.subVectors(d.p, a.p));
          const order = n.dot(a.n) >= 0 ? [a, b, c, a, c, d] : [a, c, b, a, d, c];
          order.forEach(emit);
        }
      }
    },
    // A ready-made geometry, moved into place by `matrix`.
    add(geometry, matrix) {
      const source = geometry.index ? geometry.toNonIndexed() : geometry.clone();
      source.applyMatrix4(matrix);
      position.push(...source.getAttribute('position').array);
      normal.push(...source.getAttribute('normal').array);
      uv.push(...source.getAttribute('uv').array);
      source.dispose();
    },
    build() {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      return geometry;
    },
  };
}

// Rounded rectangle outline, `width` by `height`, as [across, up] pairs.
// It starts at the middle of the bottom edge, where the seam is least seen.
function roundedRect(width, height, radius, steps = 5) {
  const points = [[0, -height / 2]];
  const cx = width / 2 - radius;
  const cy = height / 2 - radius;
  const corners = [[cx, -cy, -90], [cx, cy, 0], [-cx, cy, 90], [-cx, -cy, 180]];
  for (const [x, y, start] of corners) {
    for (let i = 0; i <= steps; i++) {
      const a = ((start + (i / steps) * 90) * Math.PI) / 180;
      points.push([x + Math.cos(a) * radius, y + Math.sin(a) * radius]);
    }
  }
  return points;
}

function circle(radius, segments) {
  const points = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    points.push([Math.cos(a) * radius, Math.sin(a) * radius]);
  }
  return points;
}

// Skins a closed outline along a run of rings into one smooth surface. Each
// ring is a list of [x, y, z] points and all rings have the same count.
// UVs follow the surface, along the run and round the outline, in metres
// times PAD_GRAIN.
function loft(rings) {
  const count = rings[0].length;
  const columns = count + 1; // the first point repeats so the uv can wrap
  const position = [];
  const uv = [];
  const index = [];
  const around = [0];
  for (let i = 1; i <= count; i++) {
    const a = rings[0][i - 1];
    const b = rings[0][i % count];
    around.push(around[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
  }
  const centres = rings.map((ring) => {
    const c = [0, 0, 0];
    for (const p of ring) for (let k = 0; k < 3; k++) c[k] += p[k] / count;
    return c;
  });
  let along = 0;
  rings.forEach((ring, r) => {
    if (r > 0) {
      const a = centres[r - 1];
      const b = centres[r];
      along += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    }
    for (let i = 0; i <= count; i++) {
      position.push(...ring[i % count]);
      uv.push(along * PAD_GRAIN, around[i] * PAD_GRAIN);
    }
  });
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < count; i++) {
      const a = r * columns + i;
      const c = a + columns;
      index.push(a, c, a + 1, a + 1, c, c + 1);
    }
  }

  // Make the surface face outward, whichever way round the outline was given.
  let outward = 0;
  const edge1 = new THREE.Vector3();
  const edge2 = new THREE.Vector3();
  const point = (i) => new THREE.Vector3(position[i * 3], position[i * 3 + 1], position[i * 3 + 2]);
  for (let f = 0; f < index.length; f += 3) {
    const a = point(index[f]);
    edge1.subVectors(point(index[f + 1]), a);
    edge2.subVectors(point(index[f + 2]), a);
    const centre = centres[Math.floor(index[f] / columns)];
    outward += edge1.cross(edge2).dot(a.sub(new THREE.Vector3(...centre)));
  }
  if (outward < 0) {
    for (let f = 0; f < index.length; f += 3) [index[f + 1], index[f + 2]] = [index[f + 2], index[f + 1]];
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  // Blend the normals across the seam so it does not show as a crease.
  const normals = geometry.getAttribute('normal');
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  for (let r = 0; r < rings.length; r++) {
    const first = r * columns;
    const last = first + count;
    a.fromBufferAttribute(normals, first);
    b.fromBufferAttribute(normals, last);
    a.add(b).normalize();
    normals.setXYZ(first, a.x, a.y, a.z);
    normals.setXYZ(last, a.x, a.y, a.z);
  }
  return geometry;
}

// A padded bar: `outline` swept along `stations`, a list of [distance, scale]
// pairs. `place(distance, across, up)` puts an outline point in space.
function sweep(outline, stations, place) {
  return loft(stations.map(([t, scale]) => outline.map(([a, b]) => place(t, a * scale, b * scale))));
}

// Stations for a bar from `from` to `to` with a shallow pinch at each joint,
// as where two pad sections butt together.
function padStations(from, to, joints = []) {
  const stations = [[from, 1]];
  for (const t of joints) stations.push([t - 0.035, 1], [t - 0.01, 0.9], [t + 0.01, 0.9], [t + 0.035, 1]);
  stations.push([to, 1]);
  return stations;
}

export function buildOctagon(cfg, mats) {
  const c = cfg.cage;
  const group = new THREE.Group();
  group.name = 'octagon';

  const inradius = c.acrossFlats / 2;
  const circumradius = inradius / Math.cos(EIGHTH);
  const side = 2 * inradius * TAN;
  const top = c.platformHeight;
  const fenceTop = c.fenceHeight;

  // Each flat has its own frame: origin on the fence line at mat height,
  // +X along the fence, +Y up and +Z pointing out of the cage.
  const frame = (angle, radius) => new THREE.Matrix4()
    .makeRotationY(Math.PI / 2 - angle)
    .setPosition(Math.cos(angle) * radius, top, Math.sin(angle) * radius);
  const flatFrames = [];
  const postFrames = [];
  for (let k = 0; k < 8; k++) {
    flatFrames.push(frame((k * Math.PI) / 4, inradius));
    // Post k stands between flat k and flat k + 1.
    postFrames.push(frame(EIGHTH + (k * Math.PI) / 4, circumradius));
  }
  const offset = (matrix, x, y, z) => matrix.clone().multiply(new THREE.Matrix4().makeTranslation(x, y, z));
  // Half the width of a flat at a distance `z` outside the fence line.
  const halfWidth = (z) => (inradius + z) * TAN;

  const isGate = (flat) => c.gateFlats.includes(flat);
  const colourOf = (flat) => (flat === c.redFlat ? 'red' : flat === c.blueFlat ? 'blue' : 'black');
  const postColour = (post) => {
    const flats = [post, (post + 1) % 8];
    return flats.includes(c.redFlat) ? 'red' : flats.includes(c.blueFlat) ? 'blue' : 'black';
  };

  // Key distances outside the fence line.
  const apronInner = 0.03;
  const boardTop = c.apron;
  const boardFoot = c.apron + c.bumper.out;
  const boardDrop = -c.bumper.drop;
  const skirtZ = boardFoot - SKIRT.inset;
  const skirtTop = boardDrop - SKIRT.lip;
  const skirtFoot = -top + SKIRT.kick;
  // The steps stop a centimetre short of their limit so that the nosing and
  // the side cappings stay inside it.
  const stepsOuter = (cfg.ringside?.aisleInner ?? inradius + boardFoot + 0.03) + c.stepRun - inradius - 0.01;
  const stepRun = stepsOuter - boardTop;
  const treads = Math.max(1, Math.round(top / STEPS.rise) - 1);
  const rise = top / (treads + 1);
  const going = stepRun / treads;
  const stepHalf = STEPS.half + STEPS.side;

  // Artwork and the materials that are the cage's own.
  const brand = BRAND;
  const span = 2 * (inradius + apronInner);
  const weave = weaveNormal(0.16);
  weave.repeat.set(span / 0.16, span / 0.16);
  const matMaterial = new THREE.MeshStandardMaterial({
    map: matArt(brand, { span, redFlat: c.redFlat, blueFlat: c.blueFlat }),
    roughness: 0.93, normalMap: weave, normalScale: new THREE.Vector2(0.4, 0.4),
  });

  // The sloping boards are optional. With cfg.cage.bumper.out and .drop at
  // zero the platform has a plain square edge and a full-height skirt, as on a
  // real cage. With a slope they are screens (bumper.led true) or printed
  // black vinyl pads (led false).
  const boardSlope = Math.hypot(c.bumper.out, c.bumper.drop);
  const hasBoards = boardSlope > 0.01;
  const lit = hasBoards && c.bumper.led === true;
  const led = hasBoards
    ? createLedArt({
      topWidth: 2 * halfWidth(boardTop), bottomWidth: 2 * halfWidth(boardFoot), slope: boardSlope, gateHalf: stepHalf,
    })
    : { texture: null, draw() {}, row: () => ({ v0: 0, v1: 1 }) };
  let ledColour = lit ? brand.gold : brand.ink;
  led.draw(lit ? DEFAULT_MESSAGES : PRINTED_MESSAGES, ledColour);
  const ledMaterial = lit
    ? new THREE.MeshStandardMaterial({ color: 0x050506, roughness: 0.8, emissive: 0xffffff, emissiveMap: led.texture })
    : new THREE.MeshStandardMaterial({
      map: led.texture, roughness: 0.5, normalMap: mats.vinylBlack.normalMap, normalScale: new THREE.Vector2(0.4, 0.4),
    });
  // Up close a board shows its grid of LEDs; the grid fades out before it is
  // small enough on screen to shimmer. `ledCells` is LEDs per unit of uv.
  const ledPitch = 0.01;
  const ledCells = new THREE.Vector2((2 * halfWidth(boardFoot)) / ledPitch, (4 * boardSlope) / ledPitch);
  if (lit) ledMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.ledCells = { value: ledCells };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec2 ledCells;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        vec2 ledCell = vEmissiveMapUv * ledCells;
        vec2 ledEdge = abs( fract( ledCell ) - 0.5 );
        float ledLamp = 1.0 - smoothstep( 0.3, 0.46, max( ledEdge.x, ledEdge.y ) );
        float ledDetail = 1.0 - smoothstep( 0.1, 0.24, max( fwidth( ledCell.x ), fwidth( ledCell.y ) ) );
        totalEmissiveRadiance *= mix( 1.0, mix( 0.3, 1.5, ledLamp ), ledDetail );`);
  };
  // Bright enough to read across the arena, but low enough to keep the board's
  // colour and stay under the level where bloom smears the letters.
  if (lit) {
    ledMaterial.userData.intensity = { house: 1.0, fight: 0.9 };
    ledMaterial.emissiveIntensity = ledMaterial.userData.intensity.fight;
  }

  const deck = deckArt(brand, {
    skirtWidth: 2 * halfWidth(skirtZ), skirtHeight: skirtTop - skirtFoot,
    stepRun, stepRise: rise, stepHeight: top,
  });
  const deckMaterial = new THREE.MeshStandardMaterial({ map: deck.texture, roughness: 0.8 });

  const railSection = (side - 0.12) / 3;
  const markSize = { post: [1.26, 0.207], rail: [1.0, 0.1016] };
  const marks = padMarkArt(brand, markSize);
  const markMaterial = new THREE.MeshStandardMaterial({
    map: marks.map, alphaMap: marks.alphaMap, transparent: true, depthWrite: false, roughness: 0.55,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });

  const link = chainLinkArt();
  const fenceMaterial = new THREE.MeshStandardMaterial({
    map: link.map, alphaMap: link.alphaMap, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    forceSinglePass: true, roughness: 0.42, metalness: 0.3,
  });

  const shells = {
    black: createShell(), red: createShell(), blue: createShell(), mat: createShell(), deck: createShell(),
    led: createShell(), metal: createShell(), marks: createShell(), fence: createShell(),
  };
  const vector = (matrix, x, y, z) => new THREE.Vector3(x, y, z).applyMatrix4(matrix);
  const direction = (matrix, x, y, z) => new THREE.Vector3(x, y, z).transformDirection(matrix);
  const within = (r, s, t) => [r.u0 + (r.u1 - r.u0) * s, r.v0 + (r.v1 - r.v0) * t];

  // A face that follows a flat between two edges, each given as [z, y] in the
  // flat's frame. By default it runs the full mitred width of the flat. The
  // first edge takes the top of the artwork `area`.
  const band = (shell, matrix, edgeA, edgeB, area, facing, limits) => {
    const reference = Math.max(halfWidth(edgeA[0]), halfWidth(edgeB[0]));
    const xs = limits ?? [-halfWidth(edgeA[0]), halfWidth(edgeA[0]), halfWidth(edgeB[0]), -halfWidth(edgeB[0])];
    const corners = [
      [xs[0], edgeA, 1], [xs[1], edgeA, 1], [xs[2], edgeB, 0], [xs[3], edgeB, 0],
    ];
    shell.quad(
      corners.map(([x, edge]) => vector(matrix, x, edge[1], edge[0])),
      corners.map(([x, , t]) => within(area, x / (2 * reference) + 0.5, t)),
      direction(matrix, ...facing),
    );
  };

  // ---- Mat -----------------------------------------------------------------
  {
    const matRadius = (inradius + apronInner) / Math.cos(EIGHTH);
    const up = new THREE.Vector3(0, 1, 0);
    const at = (x, z) => [new THREE.Vector3(x, top, z), [x / span + 0.5, 0.5 - z / span]];
    const centre = at(0, 0);
    for (let k = 0; k < 8; k++) {
      const a0 = EIGHTH + (k * Math.PI) / 4;
      const a1 = a0 + Math.PI / 4;
      const p0 = at(Math.cos(a0) * matRadius, Math.sin(a0) * matRadius);
      const p1 = at(Math.cos(a1) * matRadius, Math.sin(a1) * matRadius);
      shells.mat.tri(centre[0], p0[0], p1[0], [centre[1], p0[1], p1[1]], up);
    }
  }

  // ---- Platform, LED boards, skirt and steps --------------------------------
  const boardFacing = [0, c.bumper.out, c.bumper.drop];
  for (let k = 0; k < 8; k++) {
    const m = flatFrames[k];
    const gate = isGate(k);
    const r = deck.regions;

    band(shells.deck, m, [boardTop, 0], [apronInner, 0], r.apron, [0, 1, 0]);

    // LED board: one sloping face, or two with a gap where the steps stand.
    const row = led.row((k % 2) + (gate ? 2 : 0));
    const face = { u0: 0, u1: 1, v0: row.v0, v1: row.v1 };
    const pieces = gate
      ? [[-halfWidth(boardTop), -stepHalf, -stepHalf, -halfWidth(boardFoot)],
        [stepHalf, halfWidth(boardTop), halfWidth(boardFoot), stepHalf]]
      : [undefined];
    for (const limits of pieces) {
      if (hasBoards) band(shells.led, m, [boardTop, 0], [boardFoot, boardDrop], face, boardFacing, limits);
      // Lower edge of the LED cabinets.
      const lip = limits && [limits[3], limits[2], limits[2], limits[3]];
      band(shells.deck, m, [boardFoot, boardDrop], [boardFoot, skirtTop], r.plain, [0, 0, 1], lip);
    }
    band(shells.deck, m, [boardFoot, skirtTop], [skirtZ, skirtTop], r.plain, [0, -1, 0]);

    const skirtArt = gate ? r.skirtGate : { red: r.skirtRed, blue: r.skirtBlue, black: r.skirtPlain }[colourOf(k)];
    band(shells.deck, m, [skirtZ, skirtTop], [skirtZ, skirtFoot], skirtArt, [0, 0, 1]);
    // Kick plate at the floor, standing a little proud of the skirt.
    const kickZ = skirtZ + SKIRT.kickOut;
    band(shells.deck, m, [skirtZ, skirtFoot], [kickZ, skirtFoot - 0.014], r.kick, [0, 1, 1]);
    band(shells.deck, m, [kickZ, skirtFoot - 0.014], [kickZ, -top], r.kick, [0, 0, 1]);

    if (!gate) continue;

    // Steps: treads and risers between two closed side panels.
    const z = (i) => boardTop + i * going;
    const y = (i) => -i * rise;
    const w = STEPS.half;
    for (let i = 1; i <= treads; i++) {
      band(shells.deck, m, [z(i - 1), y(i)], [z(i), y(i)], r.tread, [0, 1, 0], [-w, w, w, -w]);
      band(shells.deck, m, [z(i - 1), y(i - 1)], [z(i - 1), y(i)], r.plain, [0, 0, 1], [-w, w, w, -w]);
    }
    band(shells.deck, m, [z(treads), y(treads)], [z(treads), -top], r.plain, [0, 0, 1], [-w, w, w, -w]);
    // Metal nosing on the platform edge and on every tread.
    for (let i = 0; i <= treads; i++) {
      const nosing = new THREE.BoxGeometry(2 * w, 0.034, 0.05);
      shells.metal.add(nosing, offset(m, 0, y(i) - 0.013, z(i) - 0.019));
    }
    for (const sideSign of [-1, 1]) {
      const inner = sideSign * w;
      const outer = sideSign * stepHalf;
      const outline = [[z(0), 0], [z(0), -top], [z(treads), -top], [z(treads), y(treads)]];
      const uvs = [[0, 1], [0, 0], [1, 0], [1, rise / top]].map(([s, t]) => within(r.stepSide, s, t));
      const plain = outline.map(() => within(r.plain, 0.5, 0.5));
      const points = (x) => outline.map(([pz, py]) => vector(m, x, py, pz));
      shells.deck.quad(points(outer), uvs, direction(m, sideSign, 0, 0));
      shells.deck.quad(points(inner), plain, direction(m, -sideSign, 0, 0));
      // Front end of the panel, and a metal capping along its sloping top.
      band(shells.deck, m, [z(treads), y(treads)], [z(treads), -top], r.plain, [0, 0, 1], [inner, outer, outer, inner]);
      const length = Math.hypot(stepRun, top - rise);
      const cap = new THREE.BoxGeometry(STEPS.side + 0.012, 0.014, length);
      const tilt = new THREE.Matrix4().makeRotationX(Math.atan2(top - rise, stepRun));
      const middle = offset(m, (inner + outer) / 2, y(treads) / 2 + 0.004, (z(0) + z(treads)) / 2);
      shells.metal.add(cap, middle.multiply(tilt));
    }
  }

  // ---- Pads ----------------------------------------------------------------
  const railOutline = roundedRect(RAIL.depth, RAIL.height, RAIL.corner);
  const baseOutline = roundedRect(BASE.depth, BASE.height, BASE.corner);
  const railY = fenceTop + RAIL.above - RAIL.height / 2;
  const railEnd = (side - 0.12) / 2;
  const jambX = GATE.half + GATE.jamb / 2;
  for (let k = 0; k < 8; k++) {
    const m = flatFrames[k];
    const shell = shells[colourOf(k)];
    const along = (cy) => (x, a, b) => [x, cy + b, a];
    shell.add(sweep(railOutline, padStations(-railEnd, railEnd, [-railSection / 2, railSection / 2]), along(railY)), m);
    const runs = isGate(k) ? [[-railEnd, -jambX], [jambX, railEnd]] : [[-railEnd, railEnd]];
    for (const [from, to] of runs) {
      shell.add(sweep(baseOutline, padStations(from, to), along(BASE.height / 2)), m);
    }
  }

  // Post pads: a fat round pad with a domed cap and two strap grooves.
  {
    const height = fenceTop + POST.above;
    const ring = circle(1, POST.segments);
    const profile = [[0, 0.86], [0.012, 0.95], [0.04, 1]];
    for (const strap of [0.2, fenceTop - 0.23]) {
      profile.push([strap - 0.03, 1], [strap - 0.012, 0.93], [strap + 0.012, 0.93], [strap + 0.03, 1]);
    }
    const shoulder = height - POST.dome;
    for (let i = 0; i <= 6; i++) {
      const a = (i / 6) * (Math.PI / 2);
      profile.push([shoulder + Math.sin(a) * POST.dome, Math.max(Math.cos(a), 0.02)]);
    }
    const stations = profile.map(([y, scale]) => [y, scale * POST.radius]);
    const pad = sweep(ring, stations, (y, a, b) => [a, y, b]);
    for (let k = 0; k < 8; k++) shells[postColour(k)].add(pad, postFrames[k]);
  }

  // ---- Fence ---------------------------------------------------------------
  {
    const half = side / 2 - 0.08;
    const y0 = BASE.height - 0.05;
    const y1 = railY - RAIL.height / 2 + 0.05;
    for (let k = 0; k < 8; k++) {
      const m = flatFrames[k];
      const corners = [[-half, y0], [half, y0], [half, y1], [-half, y1]];
      shells.fence.quad(
        corners.map(([x, y]) => vector(m, x, y, 0)),
        corners.map(([x, y]) => [x / CHAIN_LINK_PITCH, y / CHAIN_LINK_PITCH]),
        direction(m, 0, 0, 1),
      );
    }
  }

  // ---- Gates ---------------------------------------------------------------
  {
    const railFoot = railY - RAIL.height / 2;
    const jamb = roundedRect(GATE.jamb, GATE.jambDepth, 0.022, 4);
    const leaf = roundedRect(GATE.leaf, GATE.leafDepth, 0.022, 3);
    const leafX = GATE.half - GATE.gap - GATE.leaf / 2;
    const leafFoot = 0.03;
    const leafTop = railFoot - 0.02;
    const face = GATE.jambDepth / 2;
    const upright = (cx) => (y, a, b) => [cx + a, y, b];
    const turn = (x, y, z2) => new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(x, y, z2));

    for (const k of c.gateFlats) {
      const m = flatFrames[k];
      for (const s of [-1, 1]) {
        shells.black.add(sweep(jamb, padStations(0, railFoot + 0.04), upright(s * jambX)), m);
        shells.black.add(sweep(leaf, padStations(leafFoot, leafTop), upright(s * leafX)), m);
      }
      // Top and bottom bars of the gate leaf, a little slimmer than its
      // uprights so that their faces do not lie in the same plane.
      for (const y of [leafFoot + GATE.leaf / 2, leafTop - GATE.leaf / 2]) {
        shells.black.add(sweep(leaf, padStations(-leafX, leafX), (x, a, b) => [x, y + a * 0.9, b * 0.92]), m);
      }

      // Hinges on one side: a barrel with a plate on the jamb and on the leaf.
      const barrel = new THREE.CylinderGeometry(0.017, 0.017, 0.13, 10);
      const pin = new THREE.CylinderGeometry(0.021, 0.021, 0.012, 10);
      for (const y of [0.3, 0.9, leafTop - 0.24]) {
        const hingeX = GATE.half - GATE.gap / 2;
        shells.metal.add(barrel, offset(m, hingeX, y, face + 0.016));
        shells.metal.add(pin, offset(m, hingeX, y + 0.071, face + 0.016));
        shells.metal.add(pin, offset(m, hingeX, y - 0.071, face + 0.016));
        shells.metal.add(new THREE.BoxGeometry(0.06, 0.1, 0.008), offset(m, hingeX + 0.04, y, face + 0.002));
        shells.metal.add(
          new THREE.BoxGeometry(0.05, 0.1, 0.03), offset(m, hingeX - 0.036, y, GATE.leafDepth / 2 + 0.013),
        );
      }

      // Latch on the other side: a slide bolt in two guides, shot into a
      // keeper on the jamb, with a pull handle below it.
      const latchX = -GATE.half + GATE.gap;
      const latchY = 1.02;
      const leafFace = GATE.leafDepth / 2;
      shells.metal.add(new THREE.BoxGeometry(0.2, 0.07, 0.008), offset(m, latchX + 0.1, latchY, leafFace + 0.003));
      for (const x of [0.04, 0.15]) {
        shells.metal.add(new THREE.BoxGeometry(0.026, 0.05, 0.034), offset(m, latchX + x, latchY, leafFace + 0.02));
      }
      shells.metal.add(
        new THREE.CylinderGeometry(0.011, 0.011, 0.27, 10),
        offset(m, latchX + 0.045, latchY, leafFace + 0.022).multiply(turn(0, 0, Math.PI / 2)),
      );
      shells.metal.add(
        new THREE.CylinderGeometry(0.009, 0.009, 0.05, 8),
        offset(m, latchX + 0.095, latchY, leafFace + 0.05).multiply(turn(Math.PI / 2, 0, 0)),
      );
      shells.metal.add(new THREE.BoxGeometry(0.05, 0.07, 0.03), offset(m, latchX - 0.06, latchY, face + 0.012));
      shells.metal.add(
        new THREE.CylinderGeometry(0.011, 0.011, 0.2, 8), offset(m, latchX + 0.1, latchY - 0.24, leafFace + 0.05),
      );
      for (const dy of [-0.09, 0.09]) {
        shells.metal.add(
          new THREE.CylinderGeometry(0.008, 0.008, 0.05, 8),
          offset(m, latchX + 0.1, latchY - 0.24 + dy, leafFace + 0.025).multiply(turn(Math.PI / 2, 0, 0)),
        );
      }

      // Threshold plate under the gate.
      shells.metal.add(new THREE.BoxGeometry(2 * GATE.half, 0.008, 0.24), offset(m, 0, 0.004, 0.01));
    }
  }

  // ---- Marks on the pads ---------------------------------------------------
  {
    // Post pads: a mark reading downward on the outer and on the inner side.
    const y0 = 0.3;
    const y1 = y0 + markSize.post[0];
    const radius = POST.radius + 0.002;
    const sweepAngle = markSize.post[1] / POST.radius;
    for (let k = 0; k < 8; k++) {
      for (const [turned, pick] of [[0, k], [Math.PI, k + 2]]) {
        const area = marks.regions.post[pick % marks.regions.post.length];
        const m = postFrames[k].clone().multiply(new THREE.Matrix4().makeRotationY(turned));
        shells.marks.grid(8, 1, (s, t) => {
          const a = (s - 0.5) * sweepAngle;
          return {
            p: [Math.sin(a) * radius, y0 + (y1 - y0) * t, Math.cos(a) * radius],
            n: [Math.sin(a), 0, Math.cos(a)],
            uv: within(area, 1 - t, s),
          };
        }, m);
      }
    }
    // Top rail pads: one mark per pad section, on both faces.
    const z = RAIL.depth / 2 + 0.0015;
    const [length, height] = markSize.rail;
    for (let k = 0; k < 8; k++) {
      const m = flatFrames[k];
      for (let section = -1; section <= 1; section++) {
        const x = section * railSection;
        for (const s of [-1, 1]) {
          const kinds = marks.regions.rail;
          const area = kinds[section === 0 ? 0 : 1 + ((k + (s > 0 ? 0 : 1)) % (kinds.length - 1))];
          const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
          shells.marks.quad(
            corners.map(([cx, cy]) => vector(m, x + (cx * length) / 2, railY + (cy * height) / 2, s * z)),
            corners.map(([cx, cy]) => within(area, (cx * s + 1) / 2, (cy + 1) / 2)),
            direction(m, 0, 0, s),
          );
        }
      }
    }
  }

  // ---- Meshes --------------------------------------------------------------
  const metalMaterial = mats.chairFrame ?? mats.steel;
  const add = (name, shell, material, cast, receive, renderOrder = 0) => {
    const mesh = new THREE.Mesh(shell.build(), material);
    mesh.name = name;
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    mesh.renderOrder = renderOrder;
    // Each mesh is already one draw call and several have a set draw order.
    mesh.userData.keepSeparate = true;
    group.add(mesh);
    return mesh;
  };
  add('cage-platform', shells.deck, deckMaterial, true, true);
  add('cage-mat', shells.mat, matMaterial, false, true);
  if (hasBoards) add('cage-led-boards', shells.led, ledMaterial, false, false);
  add('cage-pads-black', shells.black, mats.vinylBlack, true, true);
  add('cage-pads-red', shells.red, mats.vinylRed, true, true);
  add('cage-pads-blue', shells.blue, mats.vinylBlue, true, true);
  add('cage-hardware', shells.metal, metalMaterial, true, true);
  // The marks sit on the pads and the fence is see-through, so both draw
  // after the solid parts, fence last.
  add('cage-pad-marks', shells.marks, markMaterial, false, true, 1);
  add('cage-fence', shells.fence, fenceMaterial, false, false, 2);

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
    // Call when the message changes, not every frame: it redraws a texture.
    setApronMessage(text, colour) {
      if (!lit) return; // printed pads cannot change
      if (colour !== undefined) ledColour = colour;
      const messages = (Array.isArray(text) ? text : [text]).map((line) => String(line ?? '').toUpperCase());
      led.draw(messages.length && messages[0] ? messages : DEFAULT_MESSAGES, ledColour);
    },
    glow: lit ? { ledBoards: ledMaterial } : {},
  };
}
