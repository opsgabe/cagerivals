// quietly() in src/arena/gym/rig-kit.js drops the three harmless FBXLoader notes and makes 2d canvases read-friendly
// while a gym load is in flight, and puts both back when the last load ends, whatever happens in it.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { installNodeEnv } from '../strike-harness/node-env.mjs';

installNodeEnv();
const { quietly } = await import('../../src/arena/gym/rig-kit.js');

const NOTES = [
  'THREE.FBXLoader: Vertex has more than 4 skinning weights assigned to vertex. Deleting additional weights.',
  'THREE.FBXLoader: You are loading an asset with a Z-UP coordinate system. The loader just rotates the asset to transform it into Y-UP.',
  'THREE.FBXLoader: %s map is not supported in three.js, skipping texture.',
];

function spy() {
  const seen = [];
  const real = console.warn;
  console.warn = (...args) => { seen.push(String(args[0])); };
  return { seen, put: () => { console.warn = real; } };
}

describe('quietly', () => {
  test('drops the three notes and lets every other warning through', async () => {
    const s = spy();
    const mine = console.warn;
    try {
      await quietly(async () => {
        for (const note of NOTES) console.warn(note, 'x');
        console.warn('THREE.FBXLoader: unknown material type "%s". Defaulting to MeshPhongMaterial.', 'Y');
        console.warn('something else');
      });
    } finally {
      s.put();
    }
    assert.deepEqual(s.seen, ['THREE.FBXLoader: unknown material type "%s". Defaulting to MeshPhongMaterial.', 'something else']);
    assert.notEqual(console.warn, undefined);
    assert.equal(typeof mine, 'function');
  });

  test('console.warn is the same function after, also after a failure, and with loads that overlap', async () => {
    const before = console.warn;
    await quietly(async () => {});
    assert.equal(console.warn, before);
    await assert.rejects(quietly(async () => { throw new Error('load failed'); }), /load failed/);
    assert.equal(console.warn, before);
    let release;
    const slow = quietly(() => new Promise((resolve) => { release = resolve; }));
    const quick = quietly(async () => {});
    await quick;
    assert.notEqual(console.warn, before, 'still quiet while the slow load is in flight');
    release();
    await slow;
    assert.equal(console.warn, before, 'put back when the last one ends');
  });

  test('canvases made during a load are asked for willReadFrequently unless the caller said otherwise, and put back after', async () => {
    const asked = [];
    class Canvas { getContext(type, options) { asked.push([type, options]); return {}; } }
    const real = Object.getOwnPropertyDescriptor(globalThis, 'HTMLCanvasElement');
    globalThis.HTMLCanvasElement = Canvas;
    const original = Canvas.prototype.getContext;
    try {
      const canvas = new Canvas();
      await quietly(async () => {
        canvas.getContext('2d');
        canvas.getContext('2d', { alpha: false });
        canvas.getContext('webgl');
      });
      canvas.getContext('2d');
      assert.deepEqual(asked, [
        ['2d', { willReadFrequently: true }], ['2d', { alpha: false }], ['webgl', undefined], ['2d', undefined],
      ]);
      assert.equal(Canvas.prototype.getContext, original);
    } finally {
      if (real) Object.defineProperty(globalThis, 'HTMLCanvasElement', real); else delete globalThis.HTMLCanvasElement;
    }
  });

  test('it returns what the task returns', async () => {
    assert.equal(await quietly(async () => 42), 42);
  });
});
