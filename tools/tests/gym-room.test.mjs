// The gym's rooftop (src/arena/gym/gym-room.js, docs/UI-GYM-HUB.md D67): the lights are a fixed number per tier, the hero's
// platform stands on y = 0 where the fighter's feet are, a platform for a party member is made and taken away by the stage,
// everything the room made is freed, and the side dressing is smaller and to the sides. No GPU needed; what it looks like is
// read on a real renderer (the V2 report).

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { installNodeEnv } from '../strike-harness/node-env.mjs';

installNodeEnv();
const THREE = await import('three');
const {
  GHOST, GYM_LIGHTING, PLATFORM, ROOF, SIGN_X, createGymRoom,
} = await import('../../src/arena/gym/gym-room.js');

const TIERS = { high: { label: 'high' }, medium: { label: 'medium' }, lite: { label: 'lite' } };
const lightsIn = (room) => { const found = []; room.group.traverse((o) => { if (o.isLight) found.push(o); }); return found; };
const box = (object) => new THREE.Box3().setFromObject(object);

describe('the lights', () => {
  for (const [label, count] of [['high', 5], ['medium', 4], ['lite', 2]]) {
    test(`${label}: ${count} real lights, as many as the scene holds, whatever the Shadows setting`, () => {
      for (const shadows of [false, true]) {
        const room = createGymRoom({ tier: TIERS[label], shadows });
        assert.equal(room.lightCount, count);
        assert.equal(lightsIn(room).length, count, 'and no light the count does not know of');
        room.setShadows(!shadows);
        assert.equal(lightsIn(room).length, count);
        room.dispose();
      }
    });
  }

  test('Shadows only flips the key light\'s castShadow, and hides the blobs while a real shadow is on', () => {
    const room = createGymRoom({ tier: TIERS.medium, shadows: false });
    const blob = room.addBlob(0, 0);
    assert.equal(room.lights.key.castShadow, false);
    assert.equal(blob.visible, true);
    room.setShadows(true);
    assert.equal(room.lights.key.castShadow, true);
    assert.equal(blob.visible, false);
    assert.equal(room.shadows, true);
    room.dispose();
  });

  test('the glow and exposure are set for a night roof: the rim of the platform is past the glow threshold', () => {
    assert.equal(GYM_LIGHTING.bloomThreshold, 1.1);
    const room = createGymRoom({ tier: TIERS.high });
    room.update(0.016, { seconds: 0 });
    const top = room.addPlatform().children.find((c) => c.material.emissiveMap);
    assert.ok(top.material.emissiveIntensity > GYM_LIGHTING.bloomThreshold, `${top.material.emissiveIntensity}`);
    room.dispose();
  });
});

describe('the platforms', () => {
  test('the hero\'s platform has its top on the floor the fighter stands on, and the roof is just below it', () => {
    const room = createGymRoom({ tier: TIERS.medium });
    const platform = room.addPlatform(0, 0, PLATFORM.hero);
    platform.updateMatrixWorld(true);
    const [plinth, top, glow] = platform.children;
    assert.ok(Math.abs(new THREE.Box3().setFromObject(top).max.y) < 1e-6, 'the top is at y = 0, where his feet are');
    assert.ok(Math.abs(box(plinth).min.y - ROOF.floorY) < 1e-6 && Math.abs(box(plinth).max.y) < 1e-6, 'the plinth runs from the roof up to the top');
    assert.ok(glow.position.y > ROOF.floorY && glow.position.y < ROOF.floorY + 0.02, 'the glow lies on the roof');
    const width = box(top).max.x - box(top).min.x;
    assert.ok(Math.abs(width - 2 * PLATFORM.hero) < 1e-6, `${width} m across`);
    assert.ok(PLATFORM.pair < PLATFORM.hero && 2 * PLATFORM.pair + 0.1 < 1.8, 'two pedestals fit side by side in the 1.8 m the pair stands apart');
    room.dispose();
  });

  test('addPlatform(x) puts one at x with its radius, and a platform is a group the stage can move and size', () => {
    const room = createGymRoom({ tier: TIERS.medium });
    assert.equal(room.platformCount, 0);
    const pedestal = room.addPlatform(0.9, 0, PLATFORM.pair);
    assert.equal(pedestal.position.x, 0.9);
    assert.deepEqual([pedestal.scale.x, pedestal.scale.y, pedestal.scale.z], [PLATFORM.pair, 1, PLATFORM.pair], 'sized across, never in height');
    pedestal.position.x = -0.9;
    pedestal.scale.set(0.9, 1, 0.9);
    pedestal.updateMatrixWorld(true);
    assert.ok(Math.abs((box(pedestal).min.x + box(pedestal).max.x) / 2 + 0.9) < 1e-6);
    assert.equal(room.addPlatform().position.x, 0, 'x defaults to the middle');
    assert.equal(room.platformCount, 2);
    room.dispose();
  });

  test('every platform shares one geometry set and one material set: a pedestal costs three draw calls and nothing in memory', () => {
    const room = createGymRoom({ tier: TIERS.high });
    const before = room.owned;
    const a = room.addPlatform(0, 0);
    const b = room.addPlatform(0.9, 0, PLATFORM.pair);
    assert.deepEqual(room.owned, before, 'making them allocates no geometry, material or texture');
    a.children.forEach((child, i) => {
      assert.equal(child.geometry, b.children[i].geometry);
      assert.equal(child.material, b.children[i].material);
    });
    assert.equal(a.children.length, 3);
    room.dispose();
  });

  test('removePlatform takes one out of the room and keeps what it shared; removing twice, or a stranger, does nothing', () => {
    const room = createGymRoom({ tier: TIERS.medium });
    const a = room.addPlatform(0.9, 0, PLATFORM.pair);
    const geometry = a.children[0].geometry;
    room.removePlatform(a);
    assert.equal(room.platformCount, 0);
    assert.equal(a.parent, null);
    room.removePlatform(a);
    room.removePlatform(new THREE.Group());
    assert.equal(room.platformCount, 0);
    const again = room.addPlatform(0.9);
    assert.equal(again.children[0].geometry, geometry, 'the geometry is still the room\'s');
    room.dispose();
  });
});

describe('the empty pedestal and the sign (Lobby v2 V3, D95 and D99)', () => {
  test('an empty pedestal is a plinth and a top in dimmer materials, with no glow on the roof, and the room owns two materials more only once one is asked for', () => {
    const room = createGymRoom({ tier: TIERS.medium });
    const before = room.owned;
    const lit = room.addPlatform(0, 0);
    assert.deepEqual(room.owned, before, 'a lit platform allocates nothing');
    const empty = room.addPlatform(GHOST.x, GHOST.z, GHOST.radius, { dim: true });
    assert.equal(room.owned.materials, before.materials + 2, 'the two dim materials, made on first use');
    assert.deepEqual([room.owned.geometries, room.owned.textures], [before.geometries, before.textures], 'the same geometry and texture');
    assert.equal(empty.name, 'gym-platform-empty');
    assert.equal(empty.children.length, 2);
    assert.equal(lit.children.length, 3);
    lit.children.slice(0, 2).forEach((child, i) => {
      assert.equal(empty.children[i].geometry, child.geometry);
      assert.ok(empty.children[i].material.emissiveIntensity <= child.material.emissiveIntensity * 0.31, 'about a third of the glow');
      assert.equal(empty.children[i].material.emissiveMap, child.material.emissiveMap, 'the same maps, so the same shader program');
    });
    room.addPlatform(GHOST.x, GHOST.z, GHOST.radius, { dim: true });
    assert.equal(room.owned.materials, before.materials + 2, 'and not again');
    room.dispose();
  });

  test('it stands to the hero\'s right and behind him, smaller than his platform, and its tag floats a hand over the roof', () => {
    assert.ok(GHOST.x > 0.6 && GHOST.x < 1.2, 'beside him');
    assert.ok(GHOST.z < -0.5, 'behind his line, so it is a slot and not a second hero');
    assert.ok(GHOST.radius < PLATFORM.pair && GHOST.radius > 0.25);
    assert.ok(GHOST.tagHeight > 0 && GHOST.tagHeight < 0.3);
  });

  test('the neon sign stands right of the middle on a wide window and beyond a tall window\'s edge, so half of it is never cut by it', () => {
    const room = createGymRoom({ tier: TIERS.lite });
    const sign = room.group.children.find((child) => child.geometry?.parameters?.width === 2.2 && child.geometry?.parameters?.height === 0.55);
    assert.ok(sign, 'the sign is in the room');
    assert.equal(sign.position.x, SIGN_X.wide);
    room.setView(16 / 9);
    assert.equal(sign.position.x, 1.8);
    room.setView(390 / 844);
    assert.equal(sign.position.x, 3.6);
    // A 390 x 844 view at the parapet's 13.1 m sees 1.62 m either side of the middle: the sign's near edge is past it.
    const visible = 13.1 * Math.tan((15 * Math.PI) / 180) * (390 / 844);
    assert.ok(sign.position.x - 1.1 > visible, `${sign.position.x - 1.1} against ${visible}`);
    room.setView(1);
    assert.equal(sign.position.x, SIGN_X.wide, 'a square window is a wide one');
    room.dispose();
  });
});

describe('the roof and the dressing', () => {
  test('the parapet stands across the back, the floor is under the platform, and nothing stands in front of the hero', () => {
    const room = createGymRoom({ tier: TIERS.high });
    room.group.updateMatrixWorld(true);
    let nearest = Infinity;
    room.group.traverse((o) => {
      if (!o.isMesh || o.parent?.name === 'gym-platform') return;
      const b = box(o);
      if (b.max.y > 0.05) nearest = Math.min(nearest, ...[b.max.z]);
    });
    const parapet = room.group.children.find((o) => o.isMesh && Math.abs(o.position.z - ROOF.parapetZ) < 1e-9 && o.geometry.parameters?.width === ROOF.size);
    assert.ok(parapet, 'a parapet as wide as the roof');
    assert.ok(Math.abs(box(parapet).max.y - ROOF.parapetTop) < 1e-6);
    const floor = room.group.children.find((o) => o.isMesh && o.geometry.type === 'PlaneGeometry' && o.rotation.x === -Math.PI / 2);
    assert.equal(floor.position.y, ROOF.floorY);
    assert.ok(box(floor).min.z <= ROOF.parapetZ && box(floor).max.z > 20, 'from under the parapet to behind the camera');
    assert.ok(nearest < 0, `nothing taller than a hand stands nearer than the hero's plane (z ${nearest})`);
    room.dispose();
  });

  test('the ring corner and the heavy bag are smaller than they were, and at the sides', () => {
    const room = createGymRoom({ tier: TIERS.high });
    room.group.updateMatrixWorld(true);
    const groups = room.group.children.filter((o) => o.isGroup && o.scale.x !== 1 && o.name !== 'gym-platform');
    assert.equal(groups.length, 2, 'the ring and the bag stand');
    const [ring, stand] = groups.sort((a, b) => b.position.x - a.position.x);
    assert.ok(ring.position.x > 2.5 && stand.position.x < -2, `x ${ring.position.x} and ${stand.position.x}`);
    assert.ok(ring.scale.x <= 0.7 && stand.scale.x <= 0.8, 'smaller than the 2.4 m apron and the 2.5 m stand they were');
    assert.ok(ring.position.z < -2 && stand.position.z < -2, 'behind the hero\'s plane, so they never stand over him');
    assert.ok(box(ring).max.y < 1.5 && box(stand).max.y < 2, 'a ring corner at head height, a stand below two metres');
    room.dispose();
  });

  test('the heavy bag sways only while its clip plays, never on lite or with motion reduced', () => {
    const swing = (tier, options) => {
      const room = createGymRoom({ tier: TIERS[tier] });
      for (let i = 0; i < 40; i++) room.update(0.05, { bagActive: true, seconds: 1 + i * 0.05, ...options });
      let angle = 0;
      room.group.traverse((o) => { if (o.type === 'Group' && o.children.length === 4) angle = Math.max(angle, Math.abs(o.rotation.z)); });
      room.dispose();
      return angle;
    };
    assert.ok(swing('high', {}) > 0.01);
    assert.equal(swing('lite', {}), 0);
    assert.equal(swing('high', { reduced: true }), 0);
  });
});

describe('freeing the room', () => {
  for (const label of ['high', 'medium', 'lite']) {
    test(`${label}: dispose frees every geometry, material and texture, and the platforms and blobs added later`, () => {
      const scene = new THREE.Scene();
      const room = createGymRoom({ tier: TIERS[label] });
      scene.add(room.group);
      room.addBlob(0, 0);
      room.addPlatform(0, 0);
      room.addPlatform(0.9, 0, PLATFORM.pair);
      const things = { geometry: new Set(), material: new Set(), texture: new Set() };
      const freed = { geometry: new Set(), material: new Set(), texture: new Set() };
      room.group.traverse((object) => {
        if (object.geometry) things.geometry.add(object.geometry);
        for (const material of [].concat(object.material ?? [])) {
          things.material.add(material);
          for (const key of ['map', 'emissiveMap']) if (material[key]) things.texture.add(material[key]);
        }
      });
      for (const kind of Object.keys(things)) for (const thing of things[kind]) thing.addEventListener('dispose', () => freed[kind].add(thing));
      room.dispose();
      for (const kind of Object.keys(things)) assert.equal(freed[kind].size, things[kind].size, `every ${kind} freed (${things[kind].size})`);
      assert.equal(room.group.parent, null);
      assert.equal(room.platformCount, 0);
      assert.deepEqual(room.owned, { geometries: 0, materials: 0, textures: 0 });
    });
  }

  test('what the room owns does not grow with the number of platforms or the time it runs', () => {
    const room = createGymRoom({ tier: TIERS.medium });
    const before = room.owned;
    for (let i = 0; i < 20; i++) {
      const p = room.addPlatform(i * 0.1);
      room.removePlatform(p);
      room.update(0.016, { seconds: i });
    }
    assert.deepEqual(room.owned, before);
    room.dispose();
  });
});
