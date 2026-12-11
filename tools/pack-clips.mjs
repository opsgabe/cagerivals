// Packs every clip the fight plays (FIGHT_CLIPS in src/gameplay/fight.js) into assets/animations/fight-clips.bin
// (src/characters/clip-pack.js), straight from what FBXLoader makes of each FBX. Run it after adding or changing a fight
// clip; tools/tests/clip-pack.test.mjs fails while the pack is out of date.
//   node tools/pack-clips.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { installNodeEnv } from './strike-harness/node-env.mjs';

installNodeEnv();
const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
const { FIGHT_CLIPS } = await import('../src/gameplay/fight.js');
const { writeClipPack } = await import('../src/characters/clip-pack.js');

const ANIM = new URL('../assets/animations/', import.meta.url);
const loader = new FBXLoader();
const clips = new Map(FIGHT_CLIPS.map(path => {
  const buf = readFileSync(new URL(`${path}.fbx`, ANIM));
  const clip = loader.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), '').animations[0];
  if (!clip) throw new Error(`${path}: no animation in file`);
  return [path, clip];
}));
const buffer = writeClipPack(clips);
writeFileSync(new URL('fight-clips.bin', ANIM), new Uint8Array(buffer));
console.log(`${clips.size} clips -> assets/animations/fight-clips.bin, ${(buffer.byteLength / 1048576).toFixed(2)} MB`);
process.exit(0);
