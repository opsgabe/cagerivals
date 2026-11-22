// The gym's 3D stage (src/shell/gym-stage.js) run against a stand-in renderer and composer: it makes its scene, loads
// the real fighter from the real files, becomes active only once that fighter is built and compiled, dips between
// scenes, puts the arena's scene, exposure and glow back, frees what it made one task after leaving, survives a
// leave in the middle of a load, and can try again after a fighter that did not load. What the GPU does cannot be
// checked here; the leak count on a real renderer is read with window.cageRivalsShell.gymMemory() (docs/UI-GYM-HUB.md 6.7).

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
function stand(layout = () => ({ top: 48, bottom: 70 }), [width, height] = [1366, 768], tierLabel = 'medium') {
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
    renderer, arenaScene, postFx, tier: { label: tierLabel }, roster, veilParent,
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

describe('the stage', () => {
  test('before enter it is off, the veil is not covering anything and nothing is listening', () => {
    const t = stand();
    assert.equal(t.stage.phase, 'off');
    assert.equal(t.stage.active, false);
    assert.equal(t.veilOn(), false, 'a page that starts on the tour or a fight must not be covered');
    assert.equal(Object.values(t.listeners).reduce((n, set) => n + set.size, 0), 0);
  });

  test('enter loads the fighter behind the veil and activates once it is built', { timeout: 120000 }, async () => {
    const t = stand();
    t.stage.enter();
    assert.equal(t.stage.phase, 'loading');
    assert.equal(t.veilOn(), true, 'the veil covers the arena while the gym loads');
    assert.equal(t.stage.active, false, 'the arena keeps drawing while the gym loads');
    assert.deepEqual(t.calls.fighter, [], 'the gym panel starts in "loading", so the first state is not announced again');
    assert.ok(t.listeners.pointerdown.size === 1 && t.listeners.webglcontextlost.size === 1, 'listening to the canvas');
    await until(() => t.stage.active, 'the stage to become active');
    assert.equal(t.stage.phase, 'on');
    assert.deepEqual(t.calls.fighter, ['ready']);
    assert.deepEqual(t.calls.active, [true]);
    assert.ok(t.calls.compile >= 1, 'shaders compiled before the first frame');
    assert.equal(t.veilOn(), false, 'the veil lifts');
    assert.equal(t.calls.setScene.at(-1), t.stage.scene, 'the composer draws the gym scene');
    assert.equal(t.renderer.toneMappingExposure, 1.05, 'the gym exposure');
    const { GYM_LIGHTING } = await import('../../src/arena/gym/gym-room.js');
    assert.deepEqual([t.postFx.bloom.strength, t.postFx.bloom.radius, t.postFx.bloom.threshold], [GYM_LIGHTING.bloomStrength, GYM_LIGHTING.bloomRadius, GYM_LIGHTING.bloomThreshold]);
    assert.ok(t.stage.scene.environment === t.arenaScene.environment, 'the arena\'s environment texture is shared');
    t.stage.leave();
    await wait(400);
  });

  test('a frame moves the fighter and the camera, and the camera looks at him from the pose', { timeout: 120000 }, async () => {
    const t = stand();
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    const before = t.stage.debug();
    assert.equal(before.clip, 'stance/Bouncing_Fight_Idle');
    assert.equal(before.lights, 4, 'a medium gym has four lights');
    t.stage.frame(1 / 60);
    const cam = t.stage.camera;
    // The pose is four and a tenth metres away (Lobby v2, D62); his platform is part of what the fit keeps in the picture, so the
    // camera is a little further back than the pose when the room is no taller than this one (D85).
    const away = Math.hypot(cam.position.x, cam.position.z);
    assert.ok(away >= 4.1 - 0.01 && away < 5, `${away} metres away`);
    assert.ok(Math.abs(cam.position.y - 1) < 0.01);
    assert.equal(cam.fov, 30);
    t.stage.leave();
    await wait(400);
  });

  test('leave dips for 160 ms, then puts the arena\'s scene, exposure and glow back and frees the gym one task later', { timeout: 120000 }, async () => {
    const t = stand();
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    const fighterGroup = t.stage.fighter.group;
    t.stage.leave();
    assert.equal(t.stage.phase, 'leaving');
    assert.equal(t.stage.active, true, 'still drawn while the picture dips');
    assert.equal(t.veilOn(), true);
    await wait(250);
    assert.equal(t.stage.phase, 'off');
    assert.equal(t.stage.active, false);
    assert.equal(t.calls.setScene.at(-1), t.arenaScene, 'the arena scene is back');
    assert.equal(t.renderer.toneMappingExposure, 1.0, 'exposure as the arena had it');
    assert.deepEqual([t.postFx.bloom.strength, t.postFx.bloom.radius, t.postFx.bloom.threshold], [0.5, 0.5, 1.4]);
    assert.deepEqual(t.calls.active, [true, false]);
    assert.equal(t.veilOn(), false, 'the veil fades out over the arena');
    assert.equal(Object.values(t.listeners).reduce((n, set) => n + set.size, 0), 0, 'no listener left on the canvas');
    await wait(20);
    assert.equal(fighterGroup.parent, null, 'the fighter left its scene');
    assert.equal(t.stage.scene, null);
  });

  test('entering again during the dip keeps the gym', { timeout: 120000 }, async () => {
    const t = stand();
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    t.stage.leave();
    t.stage.enter();
    await wait(300);
    assert.equal(t.stage.phase, 'on');
    assert.equal(t.veilOn(), false);
    assert.deepEqual(t.calls.active, [true], 'never switched off');
    t.stage.leave();
    await wait(400);
  });

  test('leaving in the middle of the load never activates, and what was built is freed', { timeout: 120000 }, async () => {
    const t = stand();
    t.stage.enter();
    const scene = t.stage.scene;
    t.stage.leave();
    assert.equal(t.stage.phase, 'off');
    await wait(5000);
    assert.equal(t.stage.active, false);
    assert.deepEqual(t.calls.active, []);
    assert.equal(t.calls.setScene.filter((s) => s !== t.arenaScene).length, 0, 'the gym scene was never handed to the composer');
    assert.ok(scene.children.length === 0, 'the abandoned scene was emptied');
  });

  test('ten enter and leave loops leave nothing running and one scene at a time', { timeout: 240000 }, async () => {
    const t = stand();
    for (let i = 0; i < 3; i++) {
      t.stage.enter();
      assert.equal(t.stage.phase, 'loading');
      t.stage.leave();
    }
    for (let i = 0; i < 7; i++) {
      t.stage.enter();
      t.stage.leave();
    }
    await wait(300);
    assert.equal(t.stage.phase, 'off');
    assert.equal(t.stage.scene, null);
    assert.deepEqual(t.calls.active, []);
  });

  test('a fighter that cannot be built is reported, FIGHT is not blocked, and Retry builds it', { timeout: 120000 }, async () => {
    const t = stand();
    const error = console.error;
    console.error = () => {};
    try {
      t.setLook({ ...roster.defaults[0], weight: 'Nonsense' });
      t.stage.enter();
      await until(() => t.calls.fighter.includes('failed'), 'the failure');
      assert.equal(t.stage.active, false);
      assert.equal(t.stage.fighterState, 'failed');
      t.setLook(roster.defaults[0]);
      t.stage.retry();
      assert.equal(t.stage.fighterState, 'loading');
      assert.deepEqual(t.calls.fighter, ['failed', 'loading']);
      await until(() => t.stage.active, 'the retry to work');
      assert.equal(t.stage.fighterState, 'ready');
    } finally {
      console.error = error;
    }
    t.stage.leave();
    await wait(400);
  });

  test('retry does nothing when the fighter did not fail', { timeout: 60000 }, async () => {
    const t = stand();
    t.stage.retry();
    assert.deepEqual(t.calls.fighter, []);
  });

  test('the Taunt button plays a taunt once the gym is on, and the taunts rotate', { timeout: 120000 }, async () => {
    const t = stand();
    assert.equal(t.stage.taunt(), false, 'nothing to taunt with before the gym is on');
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    await until(() => t.stage.fighter.actionFor('stance/Standing_Taunt_Battlecry'), 'the taunt clips', 60000);
    const seen = [];
    for (let i = 0; i < 4; i++) {
      assert.equal(t.stage.taunt(), true);
      seen.push(t.stage.fighter.clip);
      assert.equal(t.stage.taunt(), false, 'a second press during a taunt is ignored');
      for (let k = 0; k < 80; k++) t.stage.frame(0.05); // four seconds: the taunt ends, the plan takes over
    }
    assert.deepEqual(seen, ['stance/Taunt', 'stance/Standing_Fist_Pump', 'stance/Standing_Taunt_Chest_Thump', 'stance/Standing_Taunt_Battlecry']);
    t.stage.leave();
    await wait(400);
  });

  test('a click on the fighter taunts, a click beside him does not', { timeout: 120000 }, async () => {
    const t = stand();
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    await until(() => t.stage.fighter.actionFor('stance/Taunt'), 'the taunt clip', 60000);
    t.stage.frame(0.02);
    const press = (x, y) => [...t.listeners.pointerdown].forEach((fn) => fn({ button: 0, target: t.renderer.domElement, clientX: x, clientY: y }));
    press(30, 400);
    assert.equal(t.stage.fighter.taunting, false, 'a click on the left wall');
    press(683, 400);
    assert.equal(t.stage.fighter.taunting, true, 'a click on the middle of the fighter');
    t.stage.leave();
    await wait(400);
  });

  test('the Shadows setting flips the room\'s light and compiles again', { timeout: 120000 }, async () => {
    const t = stand();
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    assert.equal(t.stage.debug().shadows, false);
    const compiled = t.calls.compile;
    t.renderer.shadowMap.enabled = true;
    t.stage.preferencesChanged();
    assert.equal(t.stage.debug().shadows, true);
    assert.equal(t.stage.wantsShadow, true);
    assert.ok(t.calls.compile > compiled);
    t.stage.leave();
    await wait(400);
  });
});

describe('the stage for Customize: poses, the committed look and previews', () => {
  const distance = (stage) => Math.hypot(stage.camera.position.x, stage.camera.position.z);

  test('a pose asked for before the gym draws is where the camera starts, with no move', { timeout: 120000 }, async () => {
    const t = stand();
    t.stage.pose('skin');
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    t.stage.frame(1 / 60);
    assert.ok(Math.abs(distance(t.stage) - 2.2 * (roster.defaults[0].height / 1.8)) < 0.01, 'the skin close-up, at once');
    t.stage.leave();
    await wait(400);
  });

  test('a pose asked for while it draws is a move over 650 ms, and a pose of the same name does nothing', { timeout: 120000 }, async () => {
    const t = stand();
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    t.stage.frame(1 / 60);
    t.stage.pose('gloves');
    t.stage.frame(0.05);
    const early = distance(t.stage);
    assert.ok(early < 5 && early > 2.2, `on its way, at ${early}`);
    for (let i = 0; i < 20; i++) t.stage.frame(0.05);
    assert.ok(Math.abs(distance(t.stage) - 2.2 * (roster.defaults[0].height / 1.8)) < 0.01, 'arrived');
    t.stage.pose('gloves');
    t.stage.frame(0.05);
    assert.ok(Math.abs(distance(t.stage) - 2.2 * (roster.defaults[0].height / 1.8)) < 0.01, 'stays');
    t.stage.leave();
    await wait(400);
  });

  test('the free area slides to the panel: the picture is offset sideways once the layout has a right side', { timeout: 120000 }, async () => {
    let free = { top: 48, bottom: 70 };
    const t = stand(() => free);
    const { stage } = t;
    stage.enter();
    await until(() => stage.active, 'active');
    stage.frame(1 / 60);
    // nothing at the sides on a 1366 wide screen: the hero stands 4 percent of the width (55 px) right of the middle (D65)
    assert.ok(Math.abs(stage.camera.view.offsetX + 55) < 1e-9, `offset ${stage.camera.view?.offsetX}`);
    free = { top: 48, bottom: 70, left: 300, right: 420 };
    stage.relayout();
    for (let i = 0; i < 30; i++) stage.frame(0.05);
    // the free middle is 300..946 of 1366, centre 623, so the picture moves 60 pixels to the left of the screen centre
    assert.ok(Math.abs(stage.camera.view.offsetX - 60) < 1, `offset ${stage.camera.view.offsetX}`);
    stage.leave();
    await wait(400);
  });

  // The fighter as the viewer sees him (every vertex of his posed body through the real camera), at the four sizes of the
  // spec with the bar, the name and party stack and the room each leaves (2.5, as measured on the real page, D85): the hero is
  // 72 to 80 percent of the view height in guard (on a phone held upright: 75 percent of the room between the bar and the
  // sheet), under the bar, with the whole of his platform in the picture and 24 px clear of what lies under and beside it (12
  // from the window's own edge).
  const SIZES = [
    { width: 1920, height: 1080, layout: { bar: 56, stack: 84, air: 24 }, floor: 84, air: 24 },
    { width: 1366, height: 768, layout: { bar: 48, stack: 60, air: 24 }, floor: 60, air: 24 },
    { width: 844, height: 390, layout: { bar: 44, stack: 0, air: 12, left: 252, right: 264 }, floor: 0, air: 12 },
    { width: 390, height: 844, layout: { top: 96, bottom: 264, air: 24 }, floor: 264, air: 24, band: 540 },
  ];
  for (const { width, height, layout, floor, air, band } of SIZES) {
    test(`the hero at ${width}x${height}: his size in guard, under the bar, with the whole platform clear of the panels`, { timeout: 180000 }, async () => {
      const t = stand(() => layout, [width, height]);
      const { stage } = t;
      stage.enter();
      await until(() => stage.active, 'active');
      const seen = [];
      const platforms = [];
      for (let i = 0; i < 30; i++) {
        stage.frame(0.1);
        if (i % 3 === 0) {
          const debug = stage.debug();
          seen.push(debug.hero);
          platforms.push(debug.platform);
        }
      }
      assert.equal(stage.debug().clip, 'stance/Bouncing_Fight_Idle', 'measured while he is in his guard');
      const barBottom = layout.bar ?? layout.top;
      for (const hero of seen) {
        // 72 percent of the view (the brief), or 75 percent of the room the bar and the sheet leave on a phone held upright.
        if (band) assert.ok((hero.bottom - hero.top) / band >= 0.75, `hero is ${((hero.bottom - hero.top) / band).toFixed(3)} of the room`);
        else assert.ok(hero.fraction >= 0.715 && hero.fraction <= 0.8, `hero is ${hero.fraction} of the view`);
        assert.ok(hero.top >= barBottom - 1, `his head at ${hero.top} is under the bar (${barBottom})`);
        assert.ok(hero.worldTop > 1.5 && hero.worldTop < 1.62, `his head is ${hero.worldTop} m high in guard (GUARD_FACTOR is measured on this)`);
      }
      for (const { box, radius } of platforms) {
        assert.ok(radius >= 0.5 && radius <= 0.66, `the platform is ${radius} m`);
        assert.ok(box.bottom <= height - floor - air + 1, `the platform ends at ${box.bottom}; what lies under it starts at ${height - floor} (${air} px clear)`);
        assert.ok(box.bottom > seen[0].bottom, 'and reaches below his toes');
        const leftLimit = layout.left > 0 ? layout.left + 24 : 12;
        const rightLimit = layout.right > 0 ? width - layout.right - 24 : width - 12;
        assert.ok(box.left >= leftLimit - 1, `its left edge ${box.left} against ${leftLimit}`);
        assert.ok(box.right <= rightLimit + 1, `its right edge ${box.right} against ${rightLimit}`);
      }
      // Right of the middle by 4 percent of the width on a wide screen with nothing at the sides; elsewhere the picture is centred in what is free.
      if (width >= 1100) assert.equal(Math.abs(stage.camera.view?.offsetX ?? 0), Math.round(width * 0.04));
      // The box round him, as seen, is centred within 2 percent of the width of the middle of the free room (3 on a phone held upright, where his lead hand reaches further back in proportion to the width), averaged over the idle (D73).
      // (On a wide screen with nothing at the sides, his axis is 4 percent right of the middle and his lead hand reaches back to it: the box is centred on the middle.)
      const centre = layout.left !== undefined && layout.right !== undefined ? (layout.left + width - layout.right) / 2 : width / 2;
      const middle = seen.reduce((sum, hero) => sum + (hero.left + hero.right) / 2, 0) / seen.length;
      assert.ok(Math.abs(middle - centre) <= (band ? 0.03 : 0.02) * width, `he is centred at ${middle.toFixed(1)} of ${width}, the free room's middle is ${centre}`);
      stage.leave();
      await wait(400);
    });
  }

  test('a short window pulls him and his platform back to fit between the bar and the stack; a tall one leaves the pose alone', { timeout: 120000 }, async () => {
    const layout = { bar: 48, stack: 140, air: 24 };
    const short = stand(() => layout, [1366, 560]);
    short.stage.enter();
    await until(() => short.stage.active, 'active');
    short.stage.frame(1 / 60);
    const debug = short.stage.debug();
    assert.ok(Math.hypot(short.stage.camera.position.x, short.stage.camera.position.z) > 4.5, 'pulled back');
    assert.ok(debug.hero.top >= 47 && debug.platform.box.bottom <= 560 - 140 - 24 + 1, `${debug.hero.top} ${debug.platform.box.bottom}`);
    short.stage.leave();
    await wait(400);
    // A window tall enough takes the pose as it is: his platform and the stack fit under the pose's 77 percent.
    const tall = stand(() => layout, [1366, 1800]);
    tall.stage.enter();
    await until(() => tall.stage.active, 'active');
    tall.stage.frame(1 / 60);
    assert.ok(Math.abs(Math.hypot(tall.stage.camera.position.x, tall.stage.camera.position.z) - 4.1) < 0.01, 'the pose as it is');
    tall.stage.leave();
    await wait(400);
  });

  test('setLook asks for the committed look again; the last call wins and an unchanged look builds nothing', { timeout: 120000 }, async () => {
    const t = stand();
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    const fighter = t.stage.fighter;
    t.stage.setLook();
    assert.equal(fighter.building, false, 'the same look is already on show');
    t.setLook({ ...roster.defaults[0], shorts: roster.colors.Blue });
    t.stage.setLook();
    t.setLook({ ...roster.defaults[0], shorts: roster.colors.White });
    t.stage.setLook();
    await until(() => !fighter.building && fighter.look.shorts === roster.colors.White, 'the last look', 90000);
    assert.equal(fighter.look.shorts, roster.colors.White);
    t.stage.leave();
    await wait(400);
  });

  test('a gloves preview is a material swap: no build, at once, and null puts the old ones back', { timeout: 120000 }, async () => {
    const t = stand();
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    const fighter = t.stage.fighter;
    const was = fighter.look.gloves;
    t.stage.preview({ gloves: roster.colors.Blue });
    assert.equal(fighter.building, false);
    assert.equal(fighter.look.gloves, roster.colors.Blue);
    t.stage.preview(null);
    assert.equal(fighter.look.gloves, was);
    assert.equal(fighter.building, false);
    t.stage.leave();
    await wait(400);
  });

  test('a shorts preview builds a body behind the one on show, which stays until it is ready; null restores the committed look', { timeout: 180000 }, async () => {
    const t = stand();
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    const fighter = t.stage.fighter;
    const was = fighter.look.shorts;
    t.stage.preview({ shorts: roster.colors.Gold });
    assert.equal(fighter.building, true);
    assert.equal(fighter.look.shorts, was, 'the old body is still the one on show');
    await until(() => !fighter.building && fighter.look.shorts === roster.colors.Gold, 'the preview', 90000);
    t.stage.preview(null);
    await until(() => !fighter.building && fighter.look.shorts === was, 'the committed look again', 90000);
    assert.equal(t.stage.debug().fighter, 'ready');
    t.stage.leave();
    await wait(400);
  });

  test('a preview that moved on before its body was ready is thrown away without being shown', { timeout: 180000 }, async () => {
    const t = stand();
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    const fighter = t.stage.fighter;
    const was = fighter.look.shorts;
    t.stage.preview({ shorts: roster.colors.Green });
    t.stage.preview(null);
    await until(() => !fighter.building, 'the build to end', 90000);
    assert.equal(fighter.look.shorts, was, 'the green shorts never appeared');
    t.stage.leave();
    await wait(400);
  });

  test('the gym is freed whole after a preview: nothing of the previews is left on the GPU side', { timeout: 180000 }, async () => {
    const t = stand();
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    const fighter = t.stage.fighter;
    t.stage.preview({ skin: roster.skins.Dark });
    await until(() => !fighter.building && fighter.look.skin === roster.skins.Dark, 'the preview', 90000);
    t.stage.leave();
    await wait(400);
    assert.equal(t.stage.fighter, null);
    assert.equal(t.stage.scene, null);
  });
});

// The rooftop on the stage (Lobby v2 step V2, D67): the sky and the fog are in the scene before the shaders compile, the lit
// platform stands under the hero, and everything the backdrop and the room made is freed with the gym.
describe('the rooftop on the stage', () => {
  const nodes = (scene, named) => { const found = []; scene.traverse((o) => { if (o.name === named) found.push(o); }); return found; };

  test('the scene has the night\'s colour, the fog and the sky before anything compiles, and the camera sees the whole dome', { timeout: 120000 }, async () => {
    const { GYM_SKY, LAYERS } = await import('../../src/arena/gym/gym-backdrop.js');
    const t = stand();
    let atCompile = null;
    const compile = t.renderer.compile;
    t.renderer.compile = (scene, camera) => { atCompile ??= { fog: scene.fog?.color.getHexString(), background: scene.background?.getHexString(), sky: nodes(scene, 'gym-sky').length, platforms: nodes(scene, 'gym-platform').length }; compile(scene, camera); };
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    const scene = t.stage.scene;
    assert.equal(scene.background.getHexString(), GYM_SKY.backdrop.slice(1));
    assert.equal(scene.fog.color.getHexString(), GYM_SKY.fog.slice(1));
    assert.deepEqual(atCompile, { fog: GYM_SKY.fog.slice(1), background: GYM_SKY.backdrop.slice(1), sky: 1, platforms: 1 }, 'the first compile already had the fog, the sky and the platform');
    assert.ok(t.stage.camera.far > LAYERS.dome, 'the camera sees the dome');
    assert.equal(nodes(scene, 'gym-backdrop').length, 1);
    t.stage.leave();
    await wait(400);
  });

  test('the platform stands under the hero, follows him and costs no light', { timeout: 120000 }, async () => {
    const t = stand();
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    const { PLATFORM } = await import('../../src/arena/gym/gym-room.js');
    const [platform] = nodes(t.stage.scene, 'gym-platform');
    assert.equal(t.stage.debug().backdrop.platforms, 1);
    assert.equal(platform.position.x, t.stage.fighter.group.position.x);
    assert.equal(platform.scale.x, PLATFORM.hero, 'the hero\'s own size when he is alone and the room is wide');
    assert.equal(t.stage.debug().lights, 4, 'a medium gym has four lights, rooftop or not');
    t.stage.frame(1 / 60);
    assert.equal(t.stage.debug().backdrop.fog, true);
    t.stage.leave();
    await wait(400);
  });

  for (const [label, parts, lights] of [['high', 6, 5], ['medium', 6, 4], ['lite', 3, 2]]) {
    test(`${label}: ${parts} backdrop draws, ${lights} lights, and the dust moves with the frames`, { timeout: 120000 }, async () => {
      const t = stand(undefined, undefined, label);
      t.stage.enter();
      await until(() => t.stage.active, 'active');
      assert.equal(t.stage.debug().backdrop.parts.length, parts);
      assert.equal(t.stage.debug().lights, lights);
      const motes = nodes(t.stage.scene, 'gym-motes')[0];
      if (label === 'lite') {
        assert.equal(motes, undefined, 'no dust on lite');
        assert.equal(t.stage.debug().backdrop.beams, false, 'and no beams');
      } else {
        const before = Array.from(motes.geometry.getAttribute('position').array.slice(0, 30));
        for (let i = 0; i < 10; i++) t.stage.frame(0.05);
        assert.notDeepEqual(Array.from(motes.geometry.getAttribute('position').array.slice(0, 30)), before);
      }
      t.stage.leave();
      await wait(400);
    });
  }

  test('a window of another shape moves the moon, and leaving frees the backdrop, the room and the platforms with it', { timeout: 120000 }, async () => {
    const t = stand();
    t.stage.enter();
    await until(() => t.stage.active, 'active');
    const scene = t.stage.scene;
    const moon = nodes(scene, 'gym-moon')[0];
    const before = moon.position.clone();
    t.renderer.domElement.clientWidth = 390;
    t.renderer.domElement.clientHeight = 844;
    t.stage.frame(0.05);
    assert.ok(moon.position.x < before.x && moon.scale.x < 1, 'on a phone held upright the moon stands nearer the middle and is smaller');
    const things = { geometry: new Set(), material: new Set(), texture: new Set() };
    const freed = { geometry: new Set(), material: new Set(), texture: new Set() };
    for (const group of [...nodes(scene, 'gym-backdrop'), ...nodes(scene, 'gym-room')]) {
      group.traverse((object) => {
        if (object.geometry) things.geometry.add(object.geometry);
        for (const material of [].concat(object.material ?? [])) {
          things.material.add(material);
          for (const key of ['map', 'emissiveMap']) if (material[key]) things.texture.add(material[key]);
        }
      });
    }
    assert.ok(things.geometry.size > 20 && things.texture.size > 8, `${things.geometry.size} geometries and ${things.texture.size} textures to free`);
    for (const kind of Object.keys(things)) for (const thing of things[kind]) thing.addEventListener('dispose', () => freed[kind].add(thing));
    t.stage.leave();
    await wait(400);
    for (const kind of Object.keys(things)) assert.equal(freed[kind].size, things[kind].size, `every ${kind} the gym made was freed`);
    assert.equal(nodes(scene, 'gym-backdrop').length, 0, 'and nothing is left in the scene');
  });
});
