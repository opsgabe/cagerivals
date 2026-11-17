// Lays out and draws every seat. The layout is returned as plain data
// (x, y, z, yaw per seat) so a later crowd system can sit people in it.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { cutAtBoundary, listCuts, rowOffset, rowShade, rowY, sectionCount } from './bowl-path.js';

const STRIDE = 4; // x, y, z, yaw

function seatGeometry() {
  const pan = new THREE.BoxGeometry(0.44, 0.07, 0.4);
  pan.translate(0, 0.43, 0.02);
  const back = new THREE.BoxGeometry(0.44, 0.46, 0.06);
  back.translate(0, 0.67, -0.2);
  return mergeGeometries([pan, back]);
}

// Space to leave at one end of a section: half an aisle, or more beside a tunnel.
function endMargin(path, cuts, tier, segment, boundary, row) {
  const cut = cutAtBoundary(cuts, path, tier, segment, boundary, row);
  return cut ? cut.halfWidth + 0.25 : tier.aisle / 2;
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
      for (let s = 0; s < sections; s++) {
        const marginA = endMargin(path, cuts, tier, segment, s, row);
        const marginB = endMargin(path, cuts, tier, segment, s + 1, row);
        const usable = length / sections - marginA - marginB;
        const count = Math.floor(usable / seatWidth);
        if (count <= 0) continue;
        const first = (length * s) / sections + marginA + (usable - count * seatWidth) / 2 + seatWidth / 2;
        for (let k = 0; k < count; k++) {
          const p = path.pointAt(segment, (first + k * seatWidth) / length, d);
          out.push(p.x, y, p.z, Math.atan2(-p.nx, -p.nz));
          shade.push(rowShade(tier, row));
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

// Floor seats: blocks of chairs on all four sides of the cageside ring.
export function layoutFloorSeats(path, cfg) {
  const f = cfg.floorSeats;
  const seatWidth = cfg.seat.width;
  const onFloor = (x, z) => path.offsetOf(x, z) < -f.edgeMargin;
  const chunks = [];

  for (const sign of [-1, 1]) {
    // Ends of the floor. The +X end leaves a gap for the walkout.
    const out = [];
    const gap = sign > 0 ? cfg.walkout.halfWidth + 0.6 : f.aisle / 2;
    const line = blockLine(cfg.floor.halfZ, gap, seatWidth, f.blockSeats, f.aisle);
    for (let x = f.start; onFloor(sign * x, 0); x += f.rowSpacing) {
      for (const z of line) {
        if (onFloor(sign * x, z)) out.push(sign * x, 0, z, Math.atan2(-sign, 0));
      }
    }
    chunks.push({ data: new Float32Array(out) });
  }

  for (const sign of [-1, 1]) {
    // Long sides of the floor.
    const out = [];
    const line = blockLine(cfg.cageside.half + 1, f.aisle / 2, seatWidth, f.blockSeats, f.aisle);
    for (let z = f.start; onFloor(0, sign * z); z += f.rowSpacing) {
      for (const x of line) out.push(x, 0, sign * z, Math.atan2(0, -sign));
    }
    chunks.push({ data: new Float32Array(out) });
  }
  return chunks;
}

function instancedSeats(geometry, material, data, colour, shadeOf) {
  const count = data.length / STRIDE;
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0);
  const base = new THREE.Color(colour);
  const shade = new THREE.Color();
  for (let i = 0; i < count; i++) {
    position.set(data[i * STRIDE], data[i * STRIDE + 1], data[i * STRIDE + 2]);
    quaternion.setFromAxisAngle(up, data[i * STRIDE + 3]);
    mesh.setMatrixAt(i, matrix.compose(position, quaternion, scale));
    // Slight per-seat shade variation keeps large empty blocks from looking flat.
    const noise = Math.sin(i * 12.9898) * 43758.5453;
    const jitter = 0.86 + 0.26 * (noise - Math.floor(noise));
    mesh.setColorAt(i, shade.copy(base).multiplyScalar(jitter * (shadeOf ? shadeOf[i] : 1)));
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  return mesh;
}

export function buildSeats(path, cfg, mats) {
  const group = new THREE.Group();
  group.name = 'seats';
  const geometry = seatGeometry();
  const cuts = listCuts(path, cfg);
  const seats = [];
  let total = 0;

  const add = (tierId, colour, chunks) => {
    for (const { data, shade } of chunks) {
      if (data.length === 0) continue;
      group.add(instancedSeats(geometry, mats.seat, data, colour, shade));
      seats.push({ tier: tierId, data });
      total += data.length / STRIDE;
    }
  };

  for (const tier of cfg.tiers) add(tier.id, tier.seatColor, layoutBowlSeats(path, cfg, tier, cuts));
  add('floor', cfg.floorSeats.color, layoutFloorSeats(path, cfg));

  return { group, seats, total, stride: STRIDE };
}
