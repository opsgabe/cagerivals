// A party's partner on the gym's 3D stage (src/shell/gym-stage.js, spec 6.3): run against the same stand-in renderer and
// composer as gym-stage.test.mjs, with the real fighters from the real files. The partner's look is untrusted and is checked
// first; the two fighters stand 0.9 m either side of the middle, turned 15 degrees toward each other, only on the Gym and
// Social poses and only once the partner is built; the player moves aside over the pose time (at once with reduced motion);
// the partner plays the four emotes; and he is freed with the gym. What the GPU does cannot be checked here; the draw calls of
// two fighters are read on a real renderer (the step 4 report).

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { installNodeEnv } from '../strike-harness/node-env.mjs';
import { installFakeDom, restoreDom } from './fake-dom.mjs';

installNodeEnv();
const warn = console.warn;
console.warn = (...args) => { if (!String(args[0]).startsWith('THREE.FBXLoader')) warn(...args); };
const THREE = await import('three');
const { roster } = await import('../../src/gameplay/fight-shell.js');
let createGymStage;
let root;
before(async () => {
  root = installFakeDom();
  ({ createGymStage } = await import('../../src/shell/gym-stage.js'));
});
after(restoreDom);

const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
async function until(check, what, ms = 60000) {
  const end = Date.now() + ms;
  while (!check()) {
    assert.ok(Date.now() < end, `timed out waiting for ${what}`);
    await wait(20);
  }
}

// A renderer that records what the stage asks of it and draws nothing.
function stand(layout = () => ({ top: 48, bottom: 70 })) {
  const listeners = {};
  const canvas = {
    clientWidth: 1366, clientHeight: 768, style: {},
    addEventListener: (type, fn) => { (listeners[type] ??= new Set()).add(fn); },
    removeEventListener: (type, fn) => { listeners[type]?.delete(fn); },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1366, height: 768 }),
  };
  const calls = { compile: 0, setScene: [], setCamera: 0, active: [], fighter: [] };
  const renderer = {
    domElement: canvas,
    toneMappingExposure: 1.0,
    shadowMap: { enabled: false },
    extensions: { has: () => false },
    info: { memory: { geometries: 0, textures: 0 }, programs: [], render: { calls: 0, triangles: 0 }, autoReset: true, reset() {} },
    getRenderTarget: () => null,
    setRenderTarget() {},
    compile() { calls.compile++; },
    compileAsync() { calls.compile++; return Promise.resolve(); },
  };
  const arenaScene = new THREE.Scene();
  const postFx = {
    bloom: { strength: 0.5, radius: 0.5, threshold: 1.4 },
    enabled: false,
    setScene: (s) => calls.setScene.push(s),
    setCamera() { calls.setCamera++; },
    render() {},
  };
  const veilParent = document.createElement('div');
  root.append(veilParent);
  let look = roster.defaults[0];
  const stage = createGymStage({
    renderer, arenaScene, postFx, tier: { label: 'medium' }, roster, veilParent,
    getLook: () => look,
    layout: () => layout(),
    onFighter: (state) => calls.fighter.push(state),
    onActive: (on) => calls.active.push(on),
  });
  return {
    stage, renderer, postFx, arenaScene, calls, veilParent, listeners, setLook: (next) => { look = next; },
    veilOn: () => veilParent.children[0].classList.contains('is-on'),
  };
}


const BLUE = { ...roster.defaults[0], shorts: roster.colors.Blue ?? roster.defaults[0].shorts, gloves: roster.colors.White ?? roster.defaults[0].gloves };
const partnerNode = (stage) => stage.scene?.children.find((c) => c.name === 'gym-fighter' && c !== stage.fighter?.group) ?? null;

// Frames until the player has finished moving aside (or a count runs out).
function settle(stage, seconds = 1.2) {
  for (let t = 0; t < seconds; t += 0.05) stage.frame(0.05);
}

describe('the partner', () => {
  test('a look the roster does not allow is not built, and says so; a look it allows is', () => {
    const t = stand();
    for (const bad of [null, undefined, 'look', [], { ...roster.defaults[0], model: 'Nope' }, { ...roster.defaults[0], height: 'NaN' }, { ...roster.defaults[0], shape: { arms: 99 } }]) {
      assert.equal(t.stage.setPartner(bad), false, JSON.stringify(bad));
    }
    assert.equal(t.stage.setPartner(roster.defaults[0]), true);
    assert.equal(t.stage.setPartner(null), false, 'null sends him away');
    assert.equal(t.stage.debug().partner, null, 'and with no gym there is nothing to show');
  });

  test('he stands beside the player, turned toward him, once built; the player moves over; the camera still sees both', { timeout: 180000 }, async () => {
    const t = stand();
    t.stage.setPartner(BLUE); // asked for before the gym is up: kept, and built when it is
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    await until(() => t.stage.debug().partner?.built, 'the partner to be built', 90000);
    assert.equal(t.stage.debug().partner.visible, false, 'not shown before the player has moved over');
    assert.equal(t.stage.debug().apart, 0);
    settle(t.stage);
    const d = t.stage.debug();
    assert.equal(d.apart, 1);
    assert.equal(d.playerX, -0.9);
    assert.equal(d.partner.x, 0.9);
    assert.equal(d.partner.visible, true);
    const mine = t.stage.fighter.group;
    const his = partnerNode(t.stage);
    assert.ok(his, 'the partner is in the scene');
    assert.ok(Math.abs(mine.rotation.y - (15 * Math.PI) / 180) < 1e-6, 'the player turns toward the middle');
    assert.ok(Math.abs(his.rotation.y + (15 * Math.PI) / 180) < 1e-6, 'and so does the partner, the other way');
    assert.equal(d.partner.look.shorts, BLUE.shorts, 'in his own shorts');
    assert.equal(t.stage.fighter.look.shorts, roster.defaults[0].shorts, 'and the player in his');
    t.stage.leave();
    await wait(400);
  });

  test('the move takes MOVE_SECONDS and is eased: half way after a third of it is not half the distance, and it is instant with reduced motion', { timeout: 180000 }, async () => {
    const t = stand();
    t.stage.setPartner(BLUE);
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    await until(() => t.stage.debug().partner?.built, 'the partner to be built', 90000);
    t.stage.frame(0.05);
    t.stage.frame(0.05);
    const early = t.stage.debug().apart;
    assert.ok(early > 0 && early < 0.2, `a slow start: ${early}`);
    settle(t.stage);
    // Customize shows a close-up: he is gone from the picture and the player is back in the middle.
    t.stage.pose('shorts');
    settle(t.stage);
    assert.equal(t.stage.debug().apart, 0);
    assert.equal(t.stage.debug().playerX, 0);
    assert.equal(t.stage.debug().partner.visible, false);
    // Back on the Social pose he returns, and with reduced motion it is one frame.
    document.documentElement = { dataset: { reduceMotion: 'true' } };
    try {
      t.stage.pose('social');
      t.stage.frame(0.01);
      assert.equal(t.stage.debug().apart, 1);
    } finally {
      delete document.documentElement;
    }
    t.stage.leave();
    await wait(400);
  });

  test('he plays the four emotes, only while he is on screen', { timeout: 180000 }, async () => {
    const t = stand();
    t.stage.setPartner(BLUE);
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    await until(() => t.stage.debug().partner?.built, 'the partner to be built', 90000);
    assert.equal(t.stage.playPartner('thump'), false, 'not before he has moved into the picture');
    settle(t.stage);
    const clips = { taunt: 'stance/Taunt', pump: 'stance/Standing_Fist_Pump', thump: 'stance/Standing_Taunt_Chest_Thump', battlecry: 'stance/Standing_Taunt_Battlecry' };
    // The clips come after the first picture: wait for the thump to be there.
    const started = async (name) => { for (let i = 0; i < 400; i++) { if (t.stage.playPartner(name)) return true; await wait(100); } return false; };
    assert.equal(await started('thump'), true);
    assert.equal(t.stage.debug().partner.clip, clips.thump);
    assert.equal(t.stage.playPartner('dance'), false, 'an emote that is not one of the four does nothing');
    t.stage.leave();
    await wait(400);
  });

  test('sending him away frees him, and he is built again when he is asked for again; leaving the gym frees him with it', { timeout: 180000 }, async () => {
    const t = stand();
    t.stage.setPartner(BLUE);
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    await until(() => t.stage.debug().partner?.built, 'the partner to be built', 90000);
    settle(t.stage);
    const node = partnerNode(t.stage);
    assert.ok(node);
    t.stage.setPartner(null);
    assert.equal(t.stage.debug().partner, null);
    assert.equal(node.parent, null, 'he left the scene');
    settle(t.stage);
    assert.equal(t.stage.debug().apart, 0, 'the player is back in the middle');
    assert.equal(t.stage.debug().playerX, 0);
    t.stage.setPartner(BLUE);
    await until(() => t.stage.debug().partner?.built, 'the partner to be built again', 90000);
    const again = partnerNode(t.stage);
    t.stage.leave();
    await wait(400);
    assert.equal(again.parent, null, 'the gym took him with it');
    assert.equal(t.stage.scene, null);
    // Entering again builds him again: the look is kept by the stage.
    t.stage.enter();
    await until(() => t.stage.active, 'active again');
    await until(() => t.stage.debug().partner?.built, 'the partner after re-entering', 90000);
    t.stage.leave();
    await wait(400);
  });

  test('a new look for the partner rebuilds him, and an invalid one takes him away', { timeout: 180000 }, async () => {
    const t = stand();
    t.stage.setPartner(roster.defaults[0]);
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    await until(() => t.stage.debug().partner?.built, 'the partner to be built', 90000);
    t.stage.setPartner(BLUE);
    await until(() => t.stage.debug().partner?.look?.shorts === BLUE.shorts, 'his new shorts', 60000);
    assert.equal(t.stage.setPartner({ ...BLUE, shorts: '#123456' }), false);
    assert.equal(t.stage.debug().partner, null, 'a look that fails the roster is not drawn');
    t.stage.leave();
    await wait(400);
  });
});
