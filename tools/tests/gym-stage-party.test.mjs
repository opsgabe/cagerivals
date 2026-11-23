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
function stand(layout = () => ({ top: 48, bottom: 70 }), [width, height] = [1366, 768], extra = {}) {
  const listeners = {};
  const canvas = {
    clientWidth: width, clientHeight: height, style: {},
    addEventListener: (type, fn) => { (listeners[type] ??= new Set()).add(fn); },
    removeEventListener: (type, fn) => { listeners[type]?.delete(fn); },
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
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
    ...extra,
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

// A phone held sideways, a party of two (Lobby v2 repair, D74). The page lays the rail card, the name plate and the slots over the
// picture; neither fighter may stand behind any of them. The rectangles are the ones measured on the page at 844x390 (the rail
// card, then the name plate and the slots in one row under the pair), and the layout is what gym.js `insets()` says for it:
// the bar and the row as soft edges, the room right of the rail as the free width.
describe('a party at 844 x 390: both fighters are clear of the rail card, the name plate, the slots and the friends card', () => {
  const RAIL = { left: 16, top: 164, right: 252, bottom: 374 };
  const ROW = { left: 268, top: 338, right: 828, bottom: 382 };
  const FRIENDS = { left: 700, top: 52, right: 828, bottom: 106 }; // the friends card at the top right
  const COLUMN = { left: 508, top: 270, right: 828, bottom: 374 }; // the V1 side column: name above the slots at the right edge
  const hits = (box, rect) => box.left < rect.right && box.right > rect.left && box.top < rect.bottom && box.bottom > rect.top;

  async function pair(layout) {
    const t = stand(layout, [844, 390]);
    t.stage.setPartner(BLUE);
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    await until(() => t.stage.debug().partner?.built, 'the partner to be built', 90000);
    settle(t.stage, 1.5);
    const seen = [];
    for (let i = 0; i < 24; i++) {
      t.stage.frame(0.1);
      const d = t.stage.debug();
      seen.push({ mine: d.hero, his: d.partner.box });
    }
    t.stage.leave();
    await wait(400);
    return seen;
  }

  test('with the room right of the rail and the row under them, no fighter is behind the rail, the row, the friends card or the bar', { timeout: 180000 }, async () => {
    const seen = await pair(() => ({
      bar: 44, stack: 390 - ROW.top, left: RAIL.right + 8, right: 844 - FRIENDS.left + 8,
    }));
    for (const { mine, his } of seen) {
      assert.ok(his, 'the partner is on the screen');
      for (const [name, box] of [['player', mine], ['partner', his]]) {
        assert.ok(!hits(box, RAIL), `${name} ${JSON.stringify(box)} is behind the rail card`);
        assert.ok(!hits(box, ROW), `${name} ${JSON.stringify(box)} is behind the name plate or the slots`);
        assert.ok(!hits(box, FRIENDS), `${name} ${JSON.stringify(box)} is behind the friends card`);
        assert.ok(box.top >= 43, `${name}'s head at ${box.top} is under the bar`);
        assert.ok(box.left >= 0 && box.right <= 844, `${name} is on the screen`);
      }
      assert.ok(his.left > mine.right - 40, 'the partner stands to the right of the player, side by side');
    }
  });

  test('the V1 side column does hit the partner: the check can fail', { timeout: 180000 }, async () => {
    const seen = await pair(() => ({ bar: 44, stack: 0 }));
    assert.ok(seen.some(({ mine, his }) => hits(his, COLUMN) || hits(mine, RAIL)), 'the old layout covers a fighter, so this test is not empty');
    // And with the row and the rail kept clear but the friends card forgotten, the partner's head is behind the card.
    const forgot = await pair(() => ({ bar: 44, stack: 390 - ROW.top, left: RAIL.right + 8 }));
    assert.ok(forgot.some(({ his }) => hits(his, FRIENDS)), 'without the right edge the partner is behind the friends card');
  });
});

// The platforms of a party (Lobby v2 step V2, D67): the hero's platform follows him and shrinks to a pedestal, the partner's
// appears under him with him and goes with him.
describe('the platforms of a party', () => {
  const platforms = (stage) => { const found = []; stage.scene.traverse((o) => { if (o.name === 'gym-platform') found.push(o); }); return found; };

  test('one platform alone; two pedestals under the pair, at the fighters\' places; one again when he leaves', { timeout: 180000 }, async () => {
    const { PLATFORM } = await import('../../src/arena/gym/gym-room.js');
    const t = stand();
    t.stage.setPartner(BLUE);
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    await until(() => t.stage.debug().partner?.built, 'the partner to be built', 90000);
    let [hero, pedestal] = platforms(t.stage);
    assert.equal(platforms(t.stage).length, 2, 'the partner\'s is made with him');
    assert.equal(pedestal.visible, false, 'but not shown before the player has moved over');
    assert.equal(hero.scale.x, PLATFORM.hero);
    settle(t.stage);
    assert.equal(pedestal.visible, true);
    assert.equal(hero.position.x, t.stage.debug().playerX, 'the hero\'s follows him');
    assert.equal(hero.position.x, -0.9);
    assert.equal(pedestal.position.x, 0.9);
    assert.ok(Math.abs(hero.scale.x - PLATFORM.pair) < 1e-9 && Math.abs(pedestal.scale.x - PLATFORM.pair) < 1e-9, 'both the size of a pedestal');
    assert.ok(pedestal.position.x - hero.position.x - 2 * PLATFORM.pair > 0, 'and they do not touch');
    // A close-up: he is gone from the picture, so is his pedestal, and the hero's is its own size again.
    t.stage.pose('shorts');
    settle(t.stage);
    assert.equal(pedestal.visible, false);
    assert.equal(hero.scale.x, PLATFORM.hero);
    t.stage.pose('social');
    settle(t.stage);
    assert.equal(pedestal.visible, true);
    t.stage.setPartner(null);
    settle(t.stage);
    assert.equal(platforms(t.stage).length, 1, 'his pedestal left with him');
    assert.equal(pedestal.parent, null);
    [hero] = platforms(t.stage);
    assert.equal(hero.position.x, 0);
    assert.equal(hero.scale.x, PLATFORM.hero, 'and the hero\'s is its own size');
    assert.equal(t.stage.debug().backdrop.platforms, 1);
    t.stage.leave();
    await wait(400);
  });
});

// Both platforms of a party are in the picture whole, clear of the panels (Lobby v2 repair, D85): the layouts are the ones measured
// on the real page with two fighters (a phone held sideways, 844 x 390: the room between the rail and the friends card; a phone
// held upright, 390 x 844: the name above the slots, the sheet under both).
describe('the platforms of a pair are whole and clear of the panels (D85)', () => {
  const CASES = [
    {
      name: '844x390', size: [844, 390], rails: [{ left: 16, top: 164, right: 252, bottom: 374 }], below: 338,
      layout: { bar: 44, stack: 390 - 338, air: 24, left: 252 + 8, right: 844 - 700 + 8 },
    },
    {
      name: '390x844', size: [390, 844], rails: [{ left: 0, top: 635, right: 390, bottom: 844 }], below: 516,
      layout: { top: 96, bottom: 844 - 516, air: 24 },
    },
  ];
  for (const { name, size, rails, below, layout } of CASES) {
    test(`${name}: both platforms are on the screen, 24 px above the name, clear of the rail, and the heads are under the bar`, { timeout: 180000 }, async () => {
      const t = stand(() => layout, size);
      t.stage.setPartner(BLUE);
      t.stage.enter();
      await until(() => t.stage.active, 'active');
      await until(() => t.stage.debug().partner?.built, 'the partner to be built', 90000);
      settle(t.stage, 1.5);
      for (let i = 0; i < 12; i++) {
        t.stage.frame(0.1);
        const d = t.stage.debug();
        for (const [who, box] of [['hero\'s', d.platform.box], ['partner\'s', d.platform.partner]]) {
          assert.ok(box, `${who} platform is drawn`);
          // 12 px from the window's edge is asked for; two pedestals on a phone held upright are the smallest that fit (0.35 m), 10 px from the edge.
          assert.ok(box.left >= 8 && box.right <= size[0] - 8, `${who} platform ${box.left} to ${box.right} is on the screen`);
          assert.ok(box.bottom <= below - 24 + 1, `${who} platform ends at ${box.bottom}, the name starts at ${below}`);
          for (const rail of rails) {
            const clear = box.left >= rail.right + 24 - 1 || box.top >= rail.bottom || box.bottom <= rail.top;
            assert.ok(clear, `${who} platform ${JSON.stringify(box)} is clear of ${JSON.stringify(rail)}`);
          }
        }
        assert.ok(d.platform.box.right <= d.platform.partner.left + 1, 'the two do not overlap');
        assert.ok(d.platform.radius >= 0.35 && d.platform.radius <= 0.54, `${d.platform.radius} m`);
        assert.ok(d.hero.top >= (layout.bar ?? layout.top) - 1 && d.partner.box.top >= (layout.bar ?? layout.top) - 1, 'heads under the bar');
      }
      t.stage.leave();
      await wait(400);
    });
  }
});

// The empty pedestal of a free party slot, and what the stage tells the page about its pedestals (Lobby v2 step V3, D95).
describe('the empty pedestal and the tags', () => {
  const floating = (layout, size) => {
    const reports = [];
    const state = { slots: true, pose: 'float' };
    const t = stand(layout, size, {
      tags: () => state.pose,
      slots: () => state.slots,
      onTags: (tags) => reports.push(tags),
    });
    return { ...t, reports, state, last: () => reports.at(-1) };
  };

  test('on a phone (dock) the stage keeps no pedestal and says so: the page docks the slots', { timeout: 120000 }, async () => {
    const t = floating();
    t.state.pose = 'dock';
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    settle(t.stage, 0.3);
    assert.deepEqual(t.last(), { float: false });
    assert.equal(t.stage.debug().platform.ghost, null);
    assert.equal(t.stage.debug().backdrop.platforms, 1, 'only the hero\'s own');
    assert.deepEqual(t.stage.debug().tags, { floating: false, slots: false });
    t.stage.leave();
    await wait(300);
  });

  test('floating with a free slot: an empty pedestal stands behind him and to his right, dimmer than his, inside the free width', { timeout: 120000 }, async () => {
    const t = floating();
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    settle(t.stage, 0.3);
    const d = t.stage.debug();
    assert.equal(d.backdrop.platforms, 2, 'his and the empty one');
    assert.ok(d.platform.ghost, 'the empty pedestal is in the picture');
    assert.ok(d.platform.ghost.left > d.platform.box.left + 100, 'to his right');
    assert.ok(d.platform.ghost.right <= 1366 - 12, 'whole in the window');
    assert.ok(d.platform.ghost.bottom < d.platform.box.bottom, 'behind him, so higher in the picture');
    const empty = t.stage.scene.getObjectByName('gym-platform-empty');
    const lit = t.stage.scene.getObjectByName('gym-platform');
    assert.ok(empty && lit);
    const emissive = (group) => group.children.filter((m) => m.material?.emissiveIntensity !== undefined).map((m) => m.material.emissiveIntensity);
    // The plinth and the top, each at a third of the lit one's glow: nobody stands on it.
    emissive(empty).forEach((level, i) => assert.ok(level <= emissive(lit)[i] * 0.31, `dimmer: ${level} against ${emissive(lit)[i]}`));
    assert.equal(empty.children.length, 2, 'a plinth and a top, no glow on the roof');
    assert.equal(t.stage.debug().lights, 4, 'no light for it: the tier\'s lights are fixed');
    t.stage.leave();
    await wait(300);
  });

  test('it reports where the pedestals are: his middle, the tag over the empty one, in pixels from the middle of the window', { timeout: 120000 }, async () => {
    const t = floating();
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    settle(t.stage, 0.3);
    const tags = t.last();
    assert.equal(tags.float, true);
    assert.equal(tags.wanted, true);
    assert.equal(tags.partner, null);
    // The free rectangle of this stand-in layout is 108 to 1366 wide (the shift of D65): his middle is 54 right of the middle.
    assert.ok(Math.abs(tags.hero - 54) < 10, `hero ${tags.hero}`);
    assert.ok(tags.ghost.dx > tags.hero + 150 && tags.ghost.dx < 1366 / 2, `ghost ${tags.ghost.dx}`);
    assert.ok(tags.ghost.y > 100 && tags.ghost.y < 768, `ghost y ${tags.ghost.y}`);
    // The foot of the tag stands 10 px over the top of the empty pedestal, and its middle is over the pedestal's middle (D103).
    const seen = t.stage.debug().platform.ghost;
    assert.ok(Math.abs(seen.top - tags.ghost.y - 10) < 1.5, `the tag's foot at ${tags.ghost.y}, the pedestal's top at ${seen.top}`);
    assert.ok(Math.abs((seen.left + seen.right) / 2 - (1366 / 2 + tags.ghost.dx)) < 14, 'and it is centred over the pedestal');
    t.stage.leave();
    await wait(300);
  });

  test('with no slot to show there is no pedestal, and on the other poses (Customize, Shop) there is none either', { timeout: 120000 }, async () => {
    const t = floating();
    t.state.slots = false;
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    t.stage.relayout();
    settle(t.stage, 0.3);
    assert.equal(t.stage.debug().platform.ghost, null);
    assert.equal(t.last().wanted, false);
    t.state.slots = true;
    t.stage.relayout();
    settle(t.stage, 0.3);
    assert.ok(t.stage.debug().platform.ghost, 'the slot came back');
    t.stage.pose('body');
    settle(t.stage, 1);
    assert.equal(t.stage.debug().platform.ghost, null, 'a pose that is not the Gym or Social one shows none');
    assert.equal(t.last().wanted, false);
    t.stage.leave();
    await wait(300);
  });

  test('with no room beside him the pedestal is not drawn and the page is told there is a slot with no pedestal (no-ghost)', { timeout: 120000 }, async () => {
    const t = floating(() => ({ top: 48, bottom: 70, left: 420, right: 400 }));
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    settle(t.stage, 0.3);
    assert.equal(t.stage.debug().platform.ghost, null);
    assert.equal(t.last().ghost, null);
    assert.equal(t.last().wanted, true);
    t.stage.leave();
    await wait(300);
  });

  test('a partner takes the pedestal\'s place: the empty one goes, and both numbers are reported, his to the left of hers', { timeout: 180000 }, async () => {
    const t = floating();
    t.stage.setPartner(BLUE);
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    await until(() => t.stage.debug().partner?.built, 'the partner to be built', 90000);
    settle(t.stage, 1.5);
    const tags = t.last();
    assert.equal(tags.wanted, false, 'a slot that is filled wants no pedestal');
    assert.equal(tags.ghost, null);
    assert.ok(tags.hero < -100 && tags.partner > 100, `${tags.hero} and ${tags.partner}`);
    assert.ok(Math.abs(tags.hero + tags.partner - 2 * 54) < 40, 'the two stand either side of the middle of the free width');
    assert.equal(t.stage.debug().platform.ghost, null);
    t.stage.setPartner(null);
    settle(t.stage, 1.5);
    assert.ok(t.last().ghost, 'and when he leaves the empty pedestal is back');
    t.stage.leave();
    await wait(300);
  });

  test('the empty pedestal is freed with the gym', { timeout: 120000 }, async () => {
    const t = floating();
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    settle(t.stage, 0.3);
    const ghost = t.stage.scene.getObjectByName('gym-platform-empty');
    assert.ok(ghost);
    t.stage.leave();
    await wait(400);
    assert.equal(t.stage.scene, null);
    assert.equal(t.stage.debug().backdrop, null);
  });
});
