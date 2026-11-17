// Checks the people on their own.
//
//   (default)        rows of ringside chairs, a desk and a camera stand-in with
//                    fake seats and stations, filled by buildPeople
//   &mode=wide       about 200 people on floor chairs plus a block of far seats
//   &mode=arena      the real seats and ringside stations, without the building
//   &mode=cast       every character standing, males in front, females behind
//   &mode=poses      one character in every pose (&who=Character_Male_36&poses=desk,knees)

import { BODY } from '../../../src/arena/body-contract.js';
import { CHAIR, createChairs } from '../../../src/arena/chairs.js';
import { buildPeople, CHARACTER_NAMES } from '../../../src/arena/people.js';
import { POSES, bakeFigure, createAtlas, loadCharacter } from '../../../src/arena/people-bake.js';
import { buildRingside } from '../../../src/arena/ringside.js';
import { buildSeats } from '../../../src/arena/seats.js';

const params = new URLSearchParams(window.location.search);

export async function build(ctx) {
  const { THREE, materials } = ctx;
  const mode = params.get('mode') ?? 'rows';
  const group = new THREE.Group();
  const chairs = createChairs(materials);
  const matrix = new THREE.Matrix4();
  const turn = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const one = new THREE.Vector3(1, 1, 1);

  const placeChairs = (kind, spots) => {
    const chair = chairs[kind];
    const mesh = new THREE.InstancedMesh(chair.geometry, chair.material, spots.length);
    const tone = new THREE.Color(chair.tint ? 0x2a2e38 : 0xffffff);
    spots.forEach(([x, y, z, yaw], i) => {
      mesh.setMatrixAt(i, matrix.compose(new THREE.Vector3(x, y, z), turn.setFromAxisAngle(up, yaw), one));
      mesh.setColorAt(i, tone);
    });
    group.add(mesh);
  };
  const block = (w, h, d, x, y, z, colour = 0x15171c) => {
    const material = new THREE.MeshStandardMaterial({ color: colour, roughness: 0.7 });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  };

  if (mode === 'cast' || mode === 'poses') {
    const names = mode === 'cast' ? CHARACTER_NAMES : [params.get('who') ?? 'Character_Male_36'];
    const characters = await Promise.all(names.map((name) => loadCharacter(name)));
    const atlas = createAtlas(characters);
    const material = new THREE.MeshStandardMaterial({ map: atlas.texture, roughness: 0.85 });
    const poses = mode === 'cast'
      ? [params.get('pose') ?? 'down']
      : (params.get('poses')?.split(',') ?? Object.keys(POSES));
    const spots = [];
    characters.forEach((c, i) => {
      poses.forEach((pose, k) => {
        const geometry = bakeFigure(c, pose, { cell: atlas.cells.get(c.name) });
        const mesh = new THREE.Mesh(geometry, material);
        const n = mode === 'cast' ? i : k;
        const x = mode === 'cast' ? ((n % 13) - 6) * 0.75 : (k - (poses.length - 1) / 2) * 0.9;
        const z = mode === 'cast' ? -Math.floor(n / 13) * 1.2 : 0;
        mesh.position.set(x, 0, z);
        group.add(mesh);
        const d = geometry.userData;
        const fixed = (v) => v.toFixed(3);
        const box = geometry.boundingBox;
        console.info(`[preview] ${c.name} ${pose}: head ${d.head.map(fixed)} scale ${fixed(d.scale)}`
          + ` shin ${fixed(d.shin)} spine ${fixed(d.spine)} back ${fixed(box.min.z)} low ${fixed(box.min.y)}`
          + ` tris ${geometry.index.count / 3} verts ${geometry.attributes.position.count}`);
        if (POSES[pose].seated) spots.push([x, 0, z, 0]);
        if (pose === 'desk') block(0.8, 0.04, 0.79, x, BODY.seated.deskHandHeight - 0.03, 0.8 - 0.025);
        if (pose === 'grips') {
          const g = BODY.standing;
          for (const side of [-1, 1]) {
            block(0.03, 0.03, 0.12, x + side * g.gripHalfSpread, g.gripHeight, g.gripForward, 0x666a70);
          }
        }
      });
    });
    if (spots.length) placeChairs('ringside', spots);
    return { object: group, camera: { position: [0, 1.3, 6], target: [0, 0.9, 0] } };
  }

  // Fake seats and stations, laid out like a corner of the real floor.
  const seats = [];
  const stations = [];
  const row = (kind, count, x0, z, yaw, pitch = 0.5) => {
    const data = [];
    for (let i = 0; i < count; i++) data.push(x0 + i * pitch, 0, z, yaw);
    placeChairs(kind, data.reduce((list, v, i) => (i % 4 ? list : [...list, data.slice(i, i + 4)]), []));
    return data;
  };
  if (mode === 'arena') {
    const ringside = buildRingside(ctx.config, materials);
    const seating = buildSeats(ctx.path, ctx.config, materials);
    group.add(ringside.group, seating.group);
    seats.push(...seating.seats);
    stations.push(...ringside.stations);
  } else if (mode === 'wide') {
    const near = [];
    const far = [];
    for (let r = 0; r < 6; r++) near.push(...row('ringside', 24, -5.75, -r * 0.9, 0));
    for (let r = 6; r < 14; r++) far.push(...row('floor', 24, -5.75, -r * 0.9, 0));
    seats.push({ tier: 'floor', kind: 'ringside', data: new Float32Array(near) });
    seats.push({ tier: 'floor', kind: 'floor', data: new Float32Array(far) });
  } else {
    const near = [];
    for (let r = 0; r < 3; r++) near.push(...row('ringside', 8, -1.75, -1.6 - r * 0.9, 0));
    seats.push({ tier: 'floor', kind: 'ringside', data: new Float32Array(near) });
    // A three-seat desk in front of the rows, people facing +Z.
    const deskZ = 1.2;
    block(3.6, 0.04, 0.79, 0, BODY.seated.deskHandHeight - 0.03, deskZ + 0.8 - 0.025);
    block(3.6, 0.72, 0.03, 0, 0.36, deskZ + 0.8 + 0.38);
    const deskChairs = [];
    ['commentator', 'commentator', 'judge'].forEach((role, i) => {
      const x = (i - 1) * 1.2;
      deskChairs.push([x, 0, deskZ, 0]);
      const station = { id: `desk-${i}`, role, pose: 'seated', deskId: 'desk', x, y: 0, z: deskZ, yaw: 0 };
      if (i < 2) station.equipment = 'headset';
      stations.push(station);
    });
    placeChairs('ringside', deskChairs);
    // Standing staff: a camera operator at two grip stand-ins, security, an official.
    const camera = { x: 3.4, z: 1.2 };
    const g = BODY.standing;
    for (const side of [-1, 1]) {
      block(0.03, 0.03, 0.12, camera.x + side * g.gripHalfSpread, g.gripHeight, camera.z + g.gripForward, 0x666a70);
    }
    block(0.2, 0.25, 0.5, camera.x, 1.43, camera.z + 0.75, 0x22252b);
    const seatHeight = CHAIR.ringside.seatHeight;
    block(0.34, seatHeight, 0.34, -2.4, seatHeight / 2, 1.2, 0x2a2d33);
    const at = (x, yaw = 0) => ({ x, y: 0, z: 1.2, yaw });
    stations.push(
      { id: 'camera-0', role: 'camera', pose: 'standing', equipment: 'camera', ...at(camera.x) },
      { id: 'security-0', role: 'security', pose: 'standing', ...at(-3.2) },
      { id: 'security-1', role: 'security', pose: 'standing', ...at(-4.0, 0.3) },
      { id: 'official-0', role: 'official', pose: 'standing', ...at(4.4, -0.3) },
      { id: 'photographer-0', role: 'press', pose: 'seated', equipment: 'camera', seatHeight, ...at(-2.4) },
      // A role and pose this code has never heard of must still get a person.
      { id: 'mystery', role: 'something-new', pose: 'crouching', ...at(5.2) },
    );
  }

  // The preview does not hand out its renderer. The distant crowd only needs
  // to know that there is one, so a stand-in is passed.
  const people = await buildPeople({
    cfg: ctx.config, mats: materials, seats, seatStride: 4, stations, renderer: {},
    options: mode === 'wide' ? { maxDetailed: Number(params.get('max')) || 130 } : undefined,
  });
  group.add(people.group);
  let triangles = 0;
  let meshes = 0;
  people.group.traverse((o) => {
    if (!o.isMesh) return;
    meshes++;
    const g = o.geometry;
    const each = (g.index ? g.index.count : g.attributes.position.count) / 3;
    triangles += each * (o.count ?? g.instanceCount ?? 1);
  });
  console.info(`[preview] people=${people.count} meshes=${meshes} triangles=${Math.round(triangles)}`
    + ` info=${JSON.stringify(people.info ?? {})}`);
  return {
    object: group,
    camera: { position: [0, 1.25, 4.2], target: [0, 0.95, 0] },
    update: (seconds) => people.update(seconds),
  };
}
