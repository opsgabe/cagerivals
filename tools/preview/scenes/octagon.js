// The cage alone on the floor, built and merged the way the arena does it.
//
// Extra URL options:
//   &msg=ROUND 2&colour=e8b23a   calls setApronMessage
//   &glow=house | fight          emissive level to show (default fight)
//   &fighters=on                 two stand-in figures, to judge the fence

import { buildOctagon } from '../../../src/arena/octagon.js';
import { mergeStatic } from '../../../src/arena/merge-static.js';

export function build({ THREE, config, materials }) {
  const params = new URLSearchParams(window.location.search);
  const cage = buildOctagon(config, materials);
  mergeStatic(cage.group);

  if (params.has('msg') || params.has('colour')) {
    const colour = params.has('colour') ? parseInt(params.get('colour'), 16) : undefined;
    cage.setApronMessage(params.get('msg') ?? undefined, colour);
  }
  const level = params.get('glow') === 'house' ? 'house' : 'fight';
  for (const material of Object.values(cage.glow ?? {})) {
    material.emissiveIntensity = material.userData.intensity[level];
  }

  if (params.get('fighters') === 'on') {
    const skin = new THREE.MeshStandardMaterial({ color: 0xb98a6a, roughness: 0.7 });
    for (const [key, shorts] of [['red', 0xd0202e], ['blue', 0x1e5bd8]]) {
      const at = cage.spawnPoints[key];
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 1.3, 6, 14), skin);
      body.position.set(at.x * 0.45, at.y + 0.87, at.z * 0.45);
      const trunks = new THREE.Mesh(
        new THREE.CylinderGeometry(0.235, 0.235, 0.34, 14),
        new THREE.MeshStandardMaterial({ color: shorts, roughness: 0.8 }),
      );
      trunks.position.set(body.position.x, at.y + 0.85, body.position.z);
      for (const mesh of [body, trunks]) {
        mesh.castShadow = true;
        mesh.userData.keepSeparate = true;
        cage.group.add(mesh);
      }
    }
  }

  // The preview turns shadows on for every mesh. Put the cage's own flags
  // back on the first frame, so shadows and draw calls match the game.
  const flags = [];
  cage.group.traverse((o) => { if (o.isMesh) flags.push([o, o.castShadow, o.receiveShadow]); });
  let restored = false;
  const meshes = flags.length;

  return {
    object: cage.group,
    camera: { position: [9, 6.5, 13], target: [0, 1.6, 0] },
    update() {
      if (restored) return;
      restored = true;
      let triangles = 0;
      for (const [mesh, cast, receive] of flags) {
        mesh.castShadow = cast;
        mesh.receiveShadow = receive;
        const g = mesh.geometry;
        triangles += (g.index ? g.index.count : g.getAttribute('position').count) / 3;
      }
      console.info(`[preview] octagon meshes=${meshes} triangles=${triangles}`);
    },
  };
}
