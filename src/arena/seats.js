// Lays out and draws every seat. The layout is returned as plain data
// (x, y, z, yaw per seat) so the crowd system can sit people in it.

import * as THREE from 'three';
import { blockedSpans, listCuts, rowOffset, rowShade, rowY, sectionCount } from './bowl-path.js';
import { CHAIR, createChairs } from './chairs.js';
import { distanceToAisle, walkoutAisle } from './floor-layout.js';

const STRIDE = 4; // x, y, z, yaw

// What is left of [from, to] once the blocked stretches are taken out.
function freeSpans(from, to, blocked) {
  let spans = [[from, to]];
  for (const [b0, b1] of blocked) {
    spans = spans.flatMap(([a, b]) => {
      if (b1 <= a || b0 >= b) return [[a, b]];
      const parts = [];
      if (b0 > a) parts.push([a, b0]);
      if (b1 < b) parts.push([b1, b]);
      return parts;
    });
  }
  return spans;
}

// One chunk of seats per bowl segment, so off-screen parts can be culled.
// Each chunk carries a baked brightness per seat alongside the seat data.
export function layoutBowlSeats(path, cfg, tier, cuts) {
  const chunks = [];
  const seatWidth = cfg.seat.width;
  for (let segment = 0; segment < path.segments.length; segment++) {
    const out = [];
    const shade = [];
    const sections = sectionCount(path, tier, segment);
    for (let row = 0; row < tier.rows; row++) {
      const d = rowOffset(tier, row) + tier.rowDepth * 0.55;
      const y = rowY(tier, row);
      const length = path.lengthAt(segment, d);
      const blocked = blockedSpans(cuts, path, tier, segment, row, d);
      for (let s = 0; s < sections; s++) {
        const from = (length * s) / sections + tier.aisle / 2;
        const to = (length * (s + 1)) / sections - tier.aisle / 2;
        for (const [a, b] of freeSpans(from, to, blocked)) {
          const count = Math.floor((b - a) / seatWidth);
          const first = a + (b - a - count * seatWidth) / 2 + seatWidth / 2;
          for (let k = 0; k < count; k++) {
            const p = path.pointAt(segment, (first + k * seatWidth) / length, d);
            out.push(p.x, y, p.z, Math.atan2(-p.nx, -p.nz));
            shade.push(rowShade(tier, row));
          }
        }
      }
    }
    chunks.push({ data: new Float32Array(out), shade });
  }
  return chunks;
}

// Positions along a row, in blocks separated by aisles, mirrored about the centre.
function blockLine(halfLength, firstGap, seatWidth, blockSeats, aisle) {
  const out = [];
  let pos = firstGap + seatWidth / 2;
  let inBlock = 0;
  while (pos < halfLength) {
    out.push(pos, -pos);
    pos += seatWidth;
    if (++inBlock === blockSeats) {
      inBlock = 0;
      pos += aisle;
    }
  }
  return out;
}

// Floor seats: blocks of chairs on all four sides of the ringside barricade,
// facing the cage, with the diagonal walkout aisle kept clear.
export function layoutFloorSeats(path, cfg) {
  const f = cfg.floorSeats;
  const seatWidth = cfg.seat.width;
  const aisle = walkoutAisle(cfg);
  const keepOut = aisle.halfWidth + 0.1 + f.aisleClearance;
  const free = (x, z) => path.offsetOf(x, z) < -f.edgeMargin && distanceToAisle(aisle, x, z) > keepOut;
  const onFloor = (x, z) => path.offsetOf(x, z) < -f.edgeMargin;
  const chunks = [];

  for (const sign of [-1, 1]) {
    // Ends of the floor.
    const out = [];
    const line = blockLine(cfg.floor.halfZ, f.aisle / 2, seatWidth, f.blockSeats, f.aisle);
    for (let x = f.start; onFloor(sign * x, 0); x += f.rowSpacing) {
      for (const z of line) {
        if (free(sign * x, z)) out.push(sign * x, 0, z, Math.atan2(-sign, 0));
      }
    }
    chunks.push({ data: new Float32Array(out) });
  }

  for (const sign of [-1, 1]) {
    // Long sides of the floor.
    const out = [];
    const line = blockLine(cfg.ringside.barrier + 0.4, f.aisle / 2, seatWidth, f.blockSeats, f.aisle);
    for (let z = f.start; onFloor(0, sign * z); z += f.rowSpacing) {
      for (const x of line) {
        if (free(x, sign * z)) out.push(x, 0, sign * z, Math.atan2(0, -sign));
      }
    }
    chunks.push({ data: new Float32Array(out) });
  }
  return chunks;
}

// `lift` raises every chair by that many metres, for a chair model whose seat
// sits lower than the one the crowd was placed for.
function instancedSeats(chair, data, colour, shadeOf, lift = 0) {
  const count = data.length / STRIDE;
  const mesh = new THREE.InstancedMesh(chair.geometry, chair.material, count);
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0);
  const base = new THREE.Color(chair.tint ? colour : 0xffffff);
  const shade = new THREE.Color();
  for (let i = 0; i < count; i++) {
    position.set(data[i * STRIDE], data[i * STRIDE + 1] + lift, data[i * STRIDE + 2]);
    quaternion.setFromAxisAngle(up, data[i * STRIDE + 3]);
    mesh.setMatrixAt(i, matrix.compose(position, quaternion, scale));
    // Slight per-seat shade variation keeps large empty blocks from looking flat.
    const noise = Math.sin(i * 12.9898) * 43758.5453;
    const jitter = chair.tint ? 0.86 + 0.26 * (noise - Math.floor(noise)) : 0.94 + 0.1 * (noise - Math.floor(noise));
    mesh.setColorAt(i, shade.copy(base).multiplyScalar(jitter * (shadeOf ? shadeOf[i] : 1)));
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  return mesh;
}

// Stops drawing the given seats of one seat mesh, by moving the seats that
// stay to the front of its instance list and shortening the list. Used on
// slow machines for chairs that are hidden behind a spectator anyway.
export function dropSeats(mesh, indices) {
  const drop = new Set(indices);
  if (drop.size === 0) return;
  const matrices = mesh.instanceMatrix.array;
  const colours = mesh.instanceColor ? mesh.instanceColor.array : null;
  let kept = 0;
  for (let i = 0; i < mesh.count; i++) {
    if (drop.has(i)) continue;
    if (kept !== i) {
      matrices.copyWithin(kept * 16, i * 16, i * 16 + 16);
      if (colours) colours.copyWithin(kept * 3, i * 3, i * 3 + 3);
    }
    kept++;
  }
  mesh.count = kept;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}

// Cheaper stand-ins for each chair model, used when quality is 'low'.
const LOW_QUALITY_KIND = { ringside: 'floor', floor: 'floor', stadium: 'stadiumFar', stadiumFar: 'stadiumFar' };

export function buildSeats(path, cfg, mats, quality = 'high') {
  const group = new THREE.Group();
  group.name = 'seats';
  const models = createChairs(mats);
  const chairs = quality === 'low'
    ? Object.fromEntries(Object.keys(models).map((kind) => [kind, models[LOW_QUALITY_KIND[kind]]]))
    : models;
  const cuts = listCuts(path, cfg);
  const seats = [];
  let total = 0;

  // `kind` names the chair model, so the crowd knows the seat height. `model`
  // draws a different chair for the same seats, raised by `lift`.
  const add = (tierId, kind, colour, chunks, { model = kind, lift = 0 } = {}) => {
    for (const { data, shade } of chunks) {
      if (data.length === 0) continue;
      const mesh = instancedSeats(chairs[model], data, colour, shade, lift);
      mesh.userData.tier = tierId;
      group.add(mesh);
      seats.push({ tier: tierId, kind, data });
      total += data.length / STRIDE;
    }
  };

  const [lower, upper] = cfg.tiers;
  add(lower.id, 'stadium', lower.seatColor, layoutBowlSeats(path, cfg, lower, cuts));
  add(upper.id, 'stadiumFar', upper.seatColor, layoutBowlSeats(path, cfg, upper, cuts));
  // Floor seats: the rows nearest the cage get the detailed chair.
  const nearLimit = cfg.floorSeats.start + cfg.floorSeats.rowSpacing * (cfg.floorSeats.detailedRows - 0.5);
  for (const { data } of layoutFloorSeats(path, cfg)) {
    const near = [];
    const far = [];
    for (let i = 0; i < data.length; i += STRIDE) {
      const reach = Math.max(Math.abs(data[i]), Math.abs(data[i + 2]));
      (reach < nearLimit ? near : far).push(data[i], data[i + 1], data[i + 2], data[i + 3]);
    }
    add('floor', 'ringside', cfg.floorSeats.color, [{ data: new Float32Array(near) }]);
    // On a slow machine the rows past the detailed ones use the plainest seat
    // (24 triangles, not 108); there are about 1,900 of them, and 3 cm of lift
    // keeps its seat at the height the crowd sits for.
    const farLook = quality === 'low'
      ? { model: 'stadiumFar', lift: CHAIR.floor.seatHeight - CHAIR.stadiumFar.seatHeight }
      : {};
    add('floor', 'floor', cfg.floorSeats.color, [{ data: new Float32Array(far) }], farLook);
  }

  return { group, seats, total, stride: STRIDE };
}
