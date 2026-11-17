// Shows a sample of the repo's character models standing in a row, to judge
// how they look and how big they are.

import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';

const SAMPLE = [
  ['male', 'Character_Male_33'], ['male', 'Character_Male_36'], ['male', 'Character_Male_39'],
  ['male', 'Character_Male_42'], ['male', 'Character_Male_45'],
  ['female', 'Character_34_Female'], ['female', 'Character_38_Female'], ['female', 'Character_42_Female'],
  ['female', 'Character_46_Female'], ['killer', 'Character_Killer_08'],
];

export async function build({ THREE }) {
  const group = new THREE.Group();
  const loader = new FBXLoader();
  const textures = new THREE.TextureLoader();
  await Promise.all(SAMPLE.map(async ([folder, name], i) => {
    const object = await loader.loadAsync(`/assets/models/characters/${folder}/${name}.fbx`);
    const map = await textures.loadAsync(`/assets/textures/characters/${name}.png`);
    map.colorSpace = THREE.SRGBColorSpace;
    object.traverse((o) => {
      if (o.isMesh) o.material = new THREE.MeshStandardMaterial({ map, roughness: 0.8 });
    });
    object.position.x = (i - (SAMPLE.length - 1) / 2) * 0.9;
    group.add(object);
  }));
  return { object: group, camera: { position: [0, 1.4, 6.2], target: [0, 0.9, 0] } };
}
