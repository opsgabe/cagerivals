// The packed fight clips (assets/animations/fight-clips.bin, src/characters/clip-pack.js): every clip the fight plays is in
// it, and each comes out exactly as FBXLoader makes it from its FBX. Fails when a clip changes or is added without
// re-running `node tools/pack-clips.mjs`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installNodeEnv } from '../strike-harness/node-env.mjs';

installNodeEnv();
const THREE = await import('three');
const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
const { FIGHT_CLIPS } = await import('../../src/gameplay/fight.js');
const { readClipPack, writeClipPack } = await import('../../src/characters/clip-pack.js');

const ANIM = new URL('../../assets/animations/', import.meta.url);
const bytes = f => { const b = fs.readFileSync(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };
const pack = readClipPack(bytes(new URL('fight-clips.bin', ANIM)));

const same = (made, want, what) => {
  assert.equal(made.name, want.name, `${what}: name`);
  assert.equal(made.duration, want.duration, `${what}: duration`);
  assert.deepEqual(made.tracks.map(t => [t.name, t.constructor.name, t.getInterpolation()]), want.tracks.map(t => [t.name, t.constructor.name, t.getInterpolation()]), `${what}: tracks`);
  made.tracks.forEach((t, i) => {
    assert.ok(t.times instanceof Float32Array && t.values instanceof Float32Array, `${what}: ${t.name} float32`);
    assert.deepEqual(t.times, want.tracks[i].times, `${what}: ${t.name} times`);
    assert.deepEqual(t.values, want.tracks[i].values, `${what}: ${t.name} values`);
  });
};

test('every clip the fight plays is in the pack, and the pack holds nothing else', () => {
  assert.deepEqual([...pack.keys()].sort(), [...FIGHT_CLIPS].sort());
});

test('each packed clip is exactly what FBXLoader makes of its FBX', () => {
  const loader = new FBXLoader();
  for (const path of FIGHT_CLIPS) same(pack.get(path)(), loader.parse(bytes(new URL(`${path}.fbx`, ANIM)), '').animations[0], path);
});

test('each clip made from the pack has arrays of its own', () => {
  const [path] = FIGHT_CLIPS, a = pack.get(path)(), b = pack.get(path)();
  a.tracks[0].values[0] += 1;
  assert.notEqual(a.tracks[0].values[0], b.tracks[0].values[0]);
  assert.notEqual(a.tracks[0].times, a.tracks[1].times);
});

test('a written pack reads back the same, and a track it cannot hold is refused', () => {
  const clip = new THREE.AnimationClip('c', 2, [
    new THREE.VectorKeyframeTrack('h.position', new Float32Array([0, 1, 2]), new Float32Array([0, 1, 2, 3, 4, 5, 6, 7, 8])),
    new THREE.QuaternionKeyframeTrack('h.quaternion', new Float32Array([0, 1, 2]), new Float32Array(12).fill(0.5)),
  ]);
  same(readClipPack(writeClipPack(new Map([['x/clip', clip]]))).get('x/clip')(), clip, 'round trip');
  const odd = new THREE.AnimationClip('c', 1, [new THREE.NumberKeyframeTrack('m.morphTargetInfluences[0]', [0, 1], [0, 1])]);
  assert.throws(() => writeClipPack(new Map([['x/odd', odd]])), /not a linear quaternion or vector track/);
});
