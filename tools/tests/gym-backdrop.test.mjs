// The gym's backdrop (src/arena/gym/gym-backdrop.js, docs/UI-GYM-HUB.md D67): a gradient dome, two skylines drawn on canvases,
// a moon, beams and dust, with fog and a colour for the 3D scene. Checked here without a GPU: the pictures are the same on every
// load (the same commands drawn from the same seed), a skyline is laid on its cylinder the right way round, each tier makes
// what the budget says and no more, the dust moves and wraps and stands still with motion reduced, and everything it made is
// freed. The look itself is read on a real renderer (the V2 report).

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { installNodeEnv } from '../strike-harness/node-env.mjs';

installNodeEnv();
const THREE = await import('three');
const {
  GYM_SKY, LAYERS, MOON, azimuthToU, createGymBackdrop, drawMoon, drawSkyline, elevationOf, heightShare, moonDirection, moonScale, sequence, skylineSpec,
} = await import('../../src/arena/gym/gym-backdrop.js');

const TIERS = { high: { label: 'high' }, medium: { label: 'medium' }, lite: { label: 'lite' } };

// A 2d context that writes down what it is asked to draw, so a picture can be compared as a list of commands.
function recorder() {
  const log = [];
  const target = new Proxy({}, {
    get: (_, name) => {
      if (name === 'canvas') return {};
      if (name === 'createLinearGradient' || name === 'createRadialGradient') {
        return (...args) => { log.push([name, ...args]); return { addColorStop: (...stop) => log.push(['stop', ...stop]) }; };
      }
      return (...args) => { log.push([name, ...args]); };
    },
    set: (_, name, value) => { log.push(['set', name, String(value)]); return true; },
  });
  return { g: target, log };
}

describe('the random sequence', () => {
  test('the same seed gives the same numbers, a different seed another, all in 0 to 1', () => {
    const a = sequence(5);
    const b = sequence(5);
    const c = sequence(6);
    const first = Array.from({ length: 50 }, () => a());
    assert.deepEqual(first, Array.from({ length: 50 }, () => b()));
    assert.notDeepEqual(first, Array.from({ length: 50 }, () => c()));
    assert.ok(first.every((v) => v >= 0 && v < 1));
  });
});

describe('the skyline picture', () => {
  const moonU = azimuthToU(moonDirection(16 / 9).azimuth, LAYERS.near.arc);

  test('the same seed and size always give the same buildings, windows and stars', () => {
    const make = () => skylineSpec({ seed: 9051, width: 1024, height: 512, layer: 'near', moonU });
    assert.deepEqual(make(), make());
    assert.notDeepEqual(make().buildings, skylineSpec({ seed: 9052, width: 1024, height: 512, layer: 'near', moonU }).buildings);
  });

  test('the drawing is the same list of commands every time, and it starts by clearing so the sky shows through', () => {
    const spec = skylineSpec({ seed: 9051, width: 1024, height: 512, layer: 'near', moonU });
    const one = recorder();
    const two = recorder();
    drawSkyline(one.g, 1024, 512, spec);
    drawSkyline(two.g, 1024, 512, spec);
    assert.deepEqual(one.log, two.log);
    assert.deepEqual(one.log[0], ['clearRect', 0, 0, 1024, 512]);
    const windows = one.log.filter((c) => c[0] === 'fillRect').length;
    assert.ok(windows > spec.buildings.length * 3, `lit windows are drawn (${windows} fills for ${spec.buildings.length} buildings)`);
    assert.ok(one.log.some((c) => c[0] === 'set' && c[1] === 'globalAlpha'), 'windows have their own brightness');
  });

  test('the buildings run edge to edge, and are low in a valley under the moon, so the moon has sky', () => {
    for (const [layer, size] of [['near', [1024, 512]], ['near', [512, 256]], ['far', [512, 256]]]) {
      const u = azimuthToU(moonDirection(16 / 9).azimuth, LAYERS[layer].arc);
      const spec = skylineSpec({ seed: 3, width: size[0], height: size[1], layer, moonU: u });
      const first = spec.buildings[0];
      const last = spec.buildings.at(-1);
      assert.ok(first.x <= 0 && last.x + last.w >= size[0], `${layer} ${size}: covers the width`);
      for (let i = 1; i < spec.buildings.length; i++) {
        assert.ok(spec.buildings[i].x >= spec.buildings[i - 1].x + spec.buildings[i - 1].w - 1e-9, 'none overlaps the one before');
      }
      const cap = heightShare(layer === 'near' ? 1.8 : 2.6, layer) * size[1];
      const under = spec.buildings.filter((b) => Math.abs((b.x + b.w / 2) / size[0] - u) < 0.12);
      assert.ok(under.length > 0 && under.every((b) => b.h <= cap + 1e-9), `${layer} ${size}: every building under the moon stands no higher than ${cap} px`);
      assert.ok(spec.buildings.every((b) => b.h > 0 && b.h < size[1]), 'every one fits in the picture');
    }
  });

  test('a lite picture is the same city at half the size, and a tower stands as high above the horizon on every tier', () => {
    const big = skylineSpec({ seed: 9051, width: 1024, height: 512, layer: 'near', moonU });
    const small = skylineSpec({ seed: 9051, width: 512, height: 256, layer: 'near', moonU });
    assert.equal(big.buildings.length, small.buildings.length, 'same number of buildings');
    big.buildings.forEach((b, i) => {
      assert.ok(Math.abs(b.h / 512 - small.buildings[i].h / 256) < 1e-9, 'same share of the height');
      assert.ok(Math.abs(b.x / 1024 - small.buildings[i].x / 512) < 1e-9, 'same place across');
    });
  });

  test('no star is drawn in the moon\'s halo, and none lower than the towers', () => {
    const spec = skylineSpec({ seed: 9051, width: 1024, height: 512, layer: 'near', moonU });
    assert.ok(spec.stars.length > 20);
    assert.ok(spec.stars.every((s) => Math.abs(s.x / 1024 - moonU) >= 0.1));
    const towers = heightShare(7.4, 'near') * 512;
    assert.ok(spec.stars.every((s) => s.y < 512 - towers + 1), 'stars are above the tallest tower');
    assert.equal(skylineSpec({ seed: 1, width: 512, height: 256, layer: 'far', moonU }).stars.length, 0, 'the far layer has none');
  });
});

describe('the moon', () => {
  test('its picture is deterministic and has a halo and a disc', () => {
    const one = recorder();
    const two = recorder();
    drawMoon(one.g, 256);
    drawMoon(two.g, 256);
    assert.deepEqual(one.log, two.log);
    assert.equal(one.log.filter((c) => c[0] === 'arc').length, 2, 'the disc is filled and then clipped to');
    assert.equal(one.log.filter((c) => c[0] === 'clip').length, 1);
    assert.equal(one.log.filter((c) => c[0] === 'createRadialGradient').length, 2 + 9, 'a halo, the face, nine seas');
  });

  test('it stands at the same share of the half width whatever the window, and is smaller on a phone held upright', () => {
    const half = Math.tan((15 * Math.PI) / 180);
    for (const aspect of [16 / 9, 844 / 390, 1.4, 390 / 844]) {
      const { azimuth, elevation } = moonDirection(aspect);
      assert.ok(Math.abs(Math.tan((azimuth * Math.PI) / 180) / (half * aspect) - MOON.across) < 1e-9, `aspect ${aspect}`);
      assert.equal(elevation, MOON.elevation);
    }
    assert.ok(moonDirection(844 / 390).azimuth > moonDirection(16 / 9).azimuth);
    assert.equal(moonScale(16 / 9), 1);
    assert.ok(moonScale(390 / 844) < 0.7 && moonScale(390 / 844) > 0.4);
  });

  test('the heights it and the skyline use agree with the camera: a height share at an elevation reads back', () => {
    const { radius, bottom, top } = LAYERS.near;
    for (const degrees of [0, 2, 5, 8]) {
      const share = heightShare(degrees, 'near');
      const y = bottom + share * (top - bottom);
      assert.ok(Math.abs(elevationOf(y, radius + 4.1) - degrees) < 1e-6, `${degrees} degrees`);
    }
  });
});

describe('the backdrop made for a tier', () => {
  const expected = {
    high: { parts: ['gym-sky', 'gym-moon', 'gym-skyline-far', 'gym-skyline-near', 'gym-beams', 'gym-motes'], motes: 120, textures: 4, skyline: 1024 },
    medium: { parts: ['gym-sky', 'gym-moon', 'gym-skyline-far', 'gym-skyline-near', 'gym-beams', 'gym-motes'], motes: 70, textures: 4, skyline: 1024 },
    lite: { parts: ['gym-sky', 'gym-moon', 'gym-skyline-near'], motes: 0, textures: 2, skyline: 512 },
  };
  for (const [label, want] of Object.entries(expected)) {
    test(`${label}: ${want.parts.length} draw calls, ${want.motes} motes, ${want.textures} canvas textures, a ${want.skyline} px skyline`, () => {
      const backdrop = createGymBackdrop({ tier: TIERS[label] });
      assert.deepEqual(backdrop.parts, want.parts);
      assert.equal(backdrop.moteCount, want.motes);
      assert.equal(backdrop.beams, label !== 'lite');
      assert.equal(backdrop.owned.textures, want.textures);
      const near = backdrop.group.children.find((c) => c.name === 'gym-skyline-near');
      assert.equal(near.material.map.image.width, want.skyline);
      assert.equal(near.material.map.image.height, want.skyline / 2);
      const drawn = backdrop.group.children.filter((c) => c.isMesh || c.isPoints);
      assert.equal(drawn.length, want.parts.length, 'a mesh each: nothing is split into many draws');
      backdrop.dispose();
    });
  }

  test('every layer is drawn behind everything and writes no depth; the beams and the dust add light and light nothing', () => {
    const backdrop = createGymBackdrop({ tier: TIERS.high });
    const orders = backdrop.group.children.map((c) => c.renderOrder);
    assert.deepEqual(orders, [...orders].sort((a, b) => a - b), 'drawn in the order they are made: dome, moon, far, near, then the light');
    for (const c of backdrop.group.children) {
      assert.equal(c.material.depthWrite, false, c.name);
      assert.equal(c.frustumCulled, false, c.name);
    }
    for (const name of ['gym-beams', 'gym-motes']) {
      const c = backdrop.group.children.find((o) => o.name === name);
      assert.equal(c.material.blending, THREE.AdditiveBlending);
    }
    for (const name of ['gym-sky', 'gym-skyline-far', 'gym-skyline-near', 'gym-moon']) {
      assert.equal(backdrop.group.children.find((o) => o.name === name).material.fog, false, `${name} is its own haze, not the roof's fog`);
    }
    assert.ok(Math.max(...backdrop.group.children.filter((c) => c.name === 'gym-sky').map((c) => c.geometry.boundingSphere?.radius ?? LAYERS.dome)) <= LAYERS.dome + 1e-6);
    backdrop.dispose();
  });

  test('the fog and the background colour are the sky\'s, the fog starts near and ends far', () => {
    const backdrop = createGymBackdrop({ tier: TIERS.medium });
    assert.equal(backdrop.color.getHexString(), GYM_SKY.backdrop.slice(1));
    assert.equal(backdrop.fog.color.getHexString(), GYM_SKY.fog.slice(1));
    assert.ok(backdrop.fog.near > 0 && backdrop.fog.near < backdrop.fog.far && backdrop.fog.far < LAYERS.far.radius + 10);
    backdrop.dispose();
  });

  test('the sky is darkest at the top, warm at the horizon, and its vertex colours are in the geometry', () => {
    const backdrop = createGymBackdrop({ tier: TIERS.high });
    const sky = backdrop.group.children[0];
    const position = sky.geometry.getAttribute('position');
    const color = sky.geometry.getAttribute('color');
    assert.equal(color.count, position.count);
    let top = null;
    let horizon = null;
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i);
      if (top === null || y > position.getY(top)) top = i;
      if (Math.abs(y) < 0.5 && horizon === null) horizon = i;
    }
    const luminance = (i) => 0.2126 * color.getX(i) + 0.7152 * color.getY(i) + 0.0722 * color.getZ(i);
    assert.ok(luminance(horizon) > luminance(top) * 3, 'brighter at the horizon');
    assert.ok(color.getX(horizon) > color.getZ(horizon) * 0.5 && color.getX(horizon) > color.getX(top) * 5, 'and warmer there (red is high)');
    backdrop.dispose();
  });

  test('a skyline is laid on its cylinder the right way round: the right of the picture is the small end of the texture', () => {
    const backdrop = createGymBackdrop({ tier: TIERS.high });
    for (const name of ['gym-skyline-near', 'gym-skyline-far']) {
      const mesh = backdrop.group.children.find((c) => c.name === name);
      const layer = LAYERS[name.endsWith('near') ? 'near' : 'far'];
      const position = mesh.geometry.getAttribute('position');
      const uv = mesh.geometry.getAttribute('uv');
      let right = 0;
      for (let i = 0; i < position.count; i++) {
        const azimuth = (Math.atan2(position.getX(i), -position.getZ(i)) * 180) / Math.PI; // right of straight ahead (-z) is positive
        assert.ok(Math.abs(uv.getX(i) - azimuthToU(azimuth, layer.arc)) < 1e-6, `${name} vertex ${i}`);
        if (azimuth > 1) { right++; assert.ok(uv.getX(i) < 0.5); }
      }
      assert.ok(right > 0);
      const box = new THREE.Box3().setFromBufferAttribute(position);
      assert.ok(Math.abs(box.min.y - layer.bottom) < 1e-6 && Math.abs(box.max.y - layer.top) < 1e-6, 'from its bottom to its top');
      assert.ok(box.max.z < -layer.radius * Math.cos((layer.arc / 2) * Math.PI / 180) + 1e-6, 'all of it in front of the hero, none behind the camera');
    }
    backdrop.dispose();
  });

  test('setView puts the moon at the same share of the window width on a wide window and a phone, and keeps it behind the skylines', () => {
    const backdrop = createGymBackdrop({ tier: TIERS.high });
    const moon = backdrop.group.children.find((c) => c.name === 'gym-moon');
    const eye = new THREE.Vector3(0, 1, 0);
    const half = Math.tan((15 * Math.PI) / 180);
    for (const aspect of [16 / 9, 844 / 390, 390 / 844]) {
      backdrop.setView(aspect);
      const d = moon.position.clone().sub(eye);
      assert.ok(Math.abs(d.length() - LAYERS.moon) < 1e-6, 'on its sphere, behind the farthest skyline');
      assert.ok(Math.abs(d.x / -d.z / (half * aspect) - MOON.across) < 1e-6, `aspect ${aspect}`);
      assert.ok(Math.abs(d.y / Math.hypot(d.x, d.z) - Math.tan((MOON.elevation * Math.PI) / 180)) < 1e-6);
      assert.equal(moon.scale.x, moonScale(aspect));
    }
    const before = moon.position.clone();
    for (const bad of [0, -1, NaN, Infinity * 0, undefined]) backdrop.setView(bad);
    assert.deepEqual(moon.position, before, 'a window of no size leaves it alone');
    assert.ok(LAYERS.moon > LAYERS.far.radius && LAYERS.far.radius > LAYERS.near.radius && LAYERS.dome > LAYERS.moon);
    backdrop.dispose();
  });
});

describe('dust and beams in motion', () => {
  test('the dust rises, sways and wraps inside the roof\'s volume; with motion reduced it stands still', () => {
    const backdrop = createGymBackdrop({ tier: TIERS.high });
    const motes = backdrop.group.children.find((c) => c.name === 'gym-motes');
    const attribute = motes.geometry.getAttribute('position');
    const start = Float32Array.from(attribute.array);
    backdrop.update(1, { seconds: 1, reduced: true });
    assert.deepEqual(Array.from(attribute.array), Array.from(start), 'reduced: not a mote moved');
    backdrop.update(1, { seconds: 1 });
    let rose = 0;
    for (let i = 0; i < backdrop.moteCount; i++) if (attribute.array[i * 3 + 1] > start[i * 3 + 1]) rose++;
    assert.ok(rose > backdrop.moteCount * 0.8, `most of ${backdrop.moteCount} rose (${rose})`);
    for (let k = 0; k < 400; k++) backdrop.update(0.1, { seconds: 2 + k * 0.1 });
    for (let i = 0; i < backdrop.moteCount; i++) {
      const [x, y, z] = [attribute.array[i * 3], attribute.array[i * 3 + 1], attribute.array[i * 3 + 2]];
      assert.ok(y >= 0.1 - 1e-6 && y <= 3.4 + 1e-6, `height ${y}`);
      assert.ok(Math.abs(x) < 3.6 && z > -5.01 && z < 0.81, `place ${x}, ${z}`);
    }
    assert.equal(motes.geometry.getAttribute('position'), attribute, 'the same buffer is written, nothing is allocated');
    backdrop.dispose();
  });

  test('the beams breathe by a tenth and are steady with motion reduced', () => {
    const backdrop = createGymBackdrop({ tier: TIERS.medium });
    const beams = backdrop.group.children.find((c) => c.name === 'gym-beams');
    const values = [];
    for (let s = 0; s < 20; s += 0.5) { backdrop.update(0.016, { seconds: s }); values.push(beams.material.uniforms.uOpacity.value); }
    assert.ok(Math.max(...values) / Math.min(...values) < 1.25 && Math.max(...values) > Math.min(...values));
    backdrop.update(0.016, { seconds: 3, reduced: true });
    const steady = beams.material.uniforms.uOpacity.value;
    backdrop.update(0.016, { seconds: 7, reduced: true });
    assert.equal(beams.material.uniforms.uOpacity.value, steady);
    backdrop.dispose();
  });

  test('lite has nothing to move: update does no work and cannot fail', () => {
    const backdrop = createGymBackdrop({ tier: TIERS.lite });
    assert.doesNotThrow(() => { backdrop.update(0.016, { seconds: 1 }); backdrop.update(0.016, { reduced: true }); backdrop.update(0.016); });
    backdrop.dispose();
  });
});

describe('freeing it', () => {
  for (const label of ['high', 'medium', 'lite']) {
    test(`${label}: dispose frees every geometry, material and texture it made, takes it out of its scene, and can be called twice`, () => {
      const scene = new THREE.Scene();
      const backdrop = createGymBackdrop({ tier: TIERS[label] });
      scene.add(backdrop.group);
      const freed = { geometry: new Set(), material: new Set(), texture: new Set() };
      const things = { geometry: new Set(), material: new Set(), texture: new Set() };
      backdrop.group.traverse((object) => {
        if (object.geometry) things.geometry.add(object.geometry);
        for (const material of [].concat(object.material ?? [])) {
          things.material.add(material);
          if (material.map) things.texture.add(material.map);
        }
      });
      for (const kind of Object.keys(things)) for (const thing of things[kind]) thing.addEventListener('dispose', () => freed[kind].add(thing));
      const made = backdrop.owned;
      assert.equal(things.texture.size, made.textures, 'every texture is on a material (nothing hidden)');
      assert.equal(things.geometry.size, made.geometries);
      assert.equal(things.material.size, made.materials);
      backdrop.dispose();
      for (const kind of Object.keys(things)) assert.equal(freed[kind].size, things[kind].size, `every ${kind} freed`);
      assert.equal(backdrop.group.parent, null);
      assert.deepEqual(backdrop.owned, { geometries: 0, materials: 0, textures: 0 });
      assert.doesNotThrow(() => backdrop.dispose());
    });
  }

  test('making and freeing it ten times leaves nothing behind in the count it keeps', () => {
    for (let i = 0; i < 10; i++) {
      const backdrop = createGymBackdrop({ tier: TIERS.high });
      assert.deepEqual(backdrop.owned, { geometries: backdrop.owned.geometries, materials: backdrop.owned.materials, textures: 4 });
      backdrop.dispose();
      assert.deepEqual(backdrop.owned, { geometries: 0, materials: 0, textures: 0 });
    }
  });
});

describe('the page colours that match the scene', () => {
  const css = readFileSync(new URL('../../src/ui/gym.css', import.meta.url), 'utf8');

  test('--cr-gym-backdrop is the scene\'s background colour, and the veil picture ends in it', () => {
    const colour = css.match(/--cr-gym-backdrop:\s*(#[0-9a-fA-F]{6})\s*;/)?.[1];
    assert.equal(colour?.toLowerCase(), GYM_SKY.backdrop);
    const image = css.match(/--cr-gym-backdrop-image:\s*([^;]+);/)?.[1] ?? '';
    assert.ok(image.startsWith('linear-gradient('), image);
    assert.ok(image.trim().endsWith(`${GYM_SKY.backdrop} 100%)`), 'the last stop is the scene\'s colour, so the dip into the 3D scene does not jump');
  });

  test('the veil, the boot skeleton and the no-WebGL panel paint it, and the old near-black is nowhere', () => {
    const block = (selector) => css.match(new RegExp(`${selector.replace(/[.#]/g, '\\$&')}\\s*\\{[^}]*\\}`))?.[0] ?? '';
    assert.match(block('.cr-gym-veil'), /var\(--cr-gym-backdrop-image/);
    assert.match(block('#boot'), /background-image:\s*var\(--cr-gym-backdrop-image\)/);
    assert.match(block('#boot'), /background:\s*var\(--cr-gym-backdrop\)/);
    assert.match(block('.cr-gym-nogl'), /var\(--cr-gym-backdrop,/);
    assert.ok(!/#0f1013/i.test(css), 'no #0f1013 in gym.css');
    const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
    assert.ok(!/#0f1013/i.test(html));
  });
});
