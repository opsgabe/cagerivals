// Lays out and draws every seat. The layout is returned as plain data
// (x, y, z, yaw per seat) so the crowd system can sit people in it.

import * as THREE from 'three';
import { blockedSpans, listCuts, rowOffset, rowShade, rowY, sectionCount } from './bowl-path.js';
import { CHAIR, createChairs } from './chairs.js';
import { distanceToAisle, walkoutAisle } from './floor-layout.js';

const STRIDE = 4; // x, y, z, yaw
// Seat numbers: chunk number times this, plus the seat's place in the chunk.
// The crowd picks who sits where from these numbers.
export const SEAT_ID_STEP = 100003;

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

// Rows per spatial batch in the stands. A batch is one seating section (the
// seats between two aisles) over this many rows, small enough that the parts
// of the bowl behind the camera are culled and that each batch can switch to
// a plainer chair on its own when it is far away.
const ROWS_PER_BATCH = 10;

// One chunk of seats per bowl segment. Each chunk carries a baked brightness
// per seat alongside the seat data, and the batch each seat belongs to.
export function layoutBowlSeats(path, cfg, tier, cuts, rowsPerBatch = ROWS_PER_BATCH) {
  const chunks = [];
  const seatWidth = cfg.seat.width;
  for (let segment = 0; segment < path.segments.length; segment++) {
    const out = [];
    const shade = [];
    const batch = [];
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
            batch.push(s * 64 + Math.floor(row / rowsPerBatch));
          }
        }
      }
    }
    chunks.push({ data: new Float32Array(out), shade, batch });
  }
  return chunks;
}

// Floor seats in batches of FLOOR_BATCH metres square, so the blocks behind
// the camera are culled. Each batch of padded chairs costs two draw calls
// (fabric and frame); smaller batches cull more but cost more calls.
const FLOOR_BATCH = 16;
function floorBatches(list) {
  const batch = [];
  for (let i = 0; i < list.length; i += STRIDE) {
    batch.push(Math.floor(list[i] / FLOOR_BATCH) * 1000 + Math.floor(list[i + 2] / FLOOR_BATCH));
  }
  return { data: new Float32Array(list), shade: null, batch };
}

// Splits one chunk of seats into its batches, keeping the seats' order.
// `ids` gives each seat the number it had before the split, so the crowd
// fills exactly the same seats as it did when a chunk was a whole segment.
function splitBatches({ data, shade, batch }, idBase) {
  if (!batch) return [{ data, shade, ids: null }];
  const parts = new Map();
  for (let i = 0; i < batch.length; i++) {
    if (!parts.has(batch[i])) parts.set(batch[i], { data: [], shade: [], ids: [] });
    const part = parts.get(batch[i]);
    part.data.push(data[i * STRIDE], data[i * STRIDE + 1], data[i * STRIDE + 2], data[i * STRIDE + 3]);
    if (shade) part.shade.push(shade[i]);
    part.ids.push(idBase + i);
  }
  return [...parts.values()].map((part) => ({
    data: new Float32Array(part.data), shade: shade ? part.shade : null, ids: Uint32Array.from(part.ids),
  }));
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
  const switching = []; // seat meshes that change chair model with distance
  let total = 0;
  let chunkNumber = 0; // counts chunks as they were before batching; see splitBatches

  // `kind` names the chair model, so the crowd knows the seat height. `model`
  // draws a different chair for the same seats, raised by `lift`. `farModel`
  // is a plainer chair of the same height drawn when the batch is far away.
  const add = (tierId, kind, colour, chunks, { model = kind, lift = 0, farModel = null } = {}) => {
    for (const chunk of chunks) {
      if (chunk.data.length === 0) continue;
      const idBase = chunkNumber++ * SEAT_ID_STEP;
      for (const { data, shade, ids } of splitBatches(chunk, idBase)) {
        const mesh = instancedSeats(chairs[model], data, colour, shade, lift);
        mesh.userData.tier = tierId;
        if (farModel && chairs[farModel] !== chairs[model]) {
          mesh.userData.detail = { near: chairs[model].geometry, far: chairs[farModel].geometry, isFar: false };
          switching.push(mesh);
        }
        group.add(mesh);
        seats.push({ tier: tierId, kind, data, ids: ids ?? null, idBase });
        total += data.length / STRIDE;
      }
    }
  };

  const [lower, upper] = cfg.tiers;
  add(lower.id, 'stadium', lower.seatColor, layoutBowlSeats(path, cfg, lower, cuts), { farModel: 'stadiumFar' });
  // The upper deck already has the plainest chair, so its batches are whole
  // sections, only split for culling.
  add(upper.id, 'stadiumFar', upper.seatColor, layoutBowlSeats(path, cfg, upper, cuts, upper.rows));
  // Floor seats: the rows nearest the cage get the detailed chair.
  const nearLimit = cfg.floorSeats.start + cfg.floorSeats.rowSpacing * (cfg.floorSeats.detailedRows - 0.5);
  for (const { data } of layoutFloorSeats(path, cfg)) {
    const near = [];
    const far = [];
    for (let i = 0; i < data.length; i += STRIDE) {
      const reach = Math.max(Math.abs(data[i]), Math.abs(data[i + 2]));
      (reach < nearLimit ? near : far).push(data[i], data[i + 1], data[i + 2], data[i + 3]);
    }
    add('floor', 'ringside', cfg.floorSeats.color, [floorBatches(near)], { farModel: 'floor' });
    // On a slow machine the rows past the detailed ones use the plainest seat
    // (24 triangles, not 108); there are about 1,900 of them, and 3 cm of lift
    // keeps its seat at the height the crowd sits for.
    const farLook = quality === 'low'
      ? { model: 'stadiumFar', lift: CHAIR.floor.seatHeight - CHAIR.stadiumFar.seatHeight }
      : {};
    add('floor', 'floor', cfg.floorSeats.color, [floorBatches(far)], farLook);
  }

  // Batches whose nearest seat is further than FAR_SWITCH from the camera
  // draw the plain chair; they come back to the detailed one inside
  // NEAR_SWITCH. The gap stops a batch flicking between the two when the
  // camera rests near the boundary. Both chairs have the same seat height and
  // material, so only the shape of the seat changes, at a distance where a
  // chair is a few dozen pixels wide.
  const FAR_SWITCH = 26;
  const NEAR_SWITCH = 23;
  const centre = new THREE.Vector3();
  function updateDetail(cameraPosition) {
    for (const mesh of switching) {
      const sphere = mesh.boundingSphere;
      const detail = mesh.userData.detail;
      const gap = centre.copy(sphere.center).applyMatrix4(mesh.matrixWorld).distanceTo(cameraPosition) - sphere.radius;
      const far = detail.isFar ? gap > NEAR_SWITCH : gap > FAR_SWITCH;
      if (far === detail.isFar) continue;
      detail.isFar = far;
      mesh.geometry = far ? detail.far : detail.near;
    }
  }

  return { group, seats, total, stride: STRIDE, updateDetail };
}
