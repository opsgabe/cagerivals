// What the player is told about a strike, from the fight to the page: the contract knows the message event and the parry
// event's `by`, the shell lets message through (PAGE_EVENTS), and the HUD shows MISS, GUARD, GRAZE, CLEAN, COUNTER! and the
// refusal words as small callouts that never cover a more important flash, and PARRY or PARRIED by who parried.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { installNodeEnv } from '../strike-harness/node-env.mjs';
import { findByClass, installFakeDom } from './fake-dom.mjs';

installNodeEnv(); // registers the loader that maps `three`, and gives the fight the browser it needs
const root = installFakeDom();
const { createHud } = await import('../../src/ui/hud.js');
const { EVENT_TYPES, checkEvent } = await import('../../src/shell/fight-contract.js');

function makeHud() {
  const hud = createHud(root);
  const main = () => findByClass(hud.element, 'cr-hud-msg-main').textContent;
  const tone = () => findByClass(hud.element, 'cr-hud-msg').dataset.tone;
  return { hud, main, tone };
}
const callout = text => ({ type: 'message', text, sub: '', callout: true });

test('the contract knows the message event and the parry event\'s by', () => {
  assert.ok(EVENT_TYPES.includes('message'));
  assert.deepEqual(checkEvent(callout('MISS')), []);
  assert.deepEqual(checkEvent({ type: 'message', text: '', sub: '' }), [], 'text empty clears the line');
  assert.deepEqual(checkEvent({ type: 'message', text: 'FIGHT!' }), []);
  assert.notDeepEqual(checkEvent({ type: 'message' }), []);
  assert.notDeepEqual(checkEvent({ type: 'message', text: 5 }), []);
  assert.notDeepEqual(checkEvent({ type: 'message', text: 'MISS', callout: 'yes' }), []);
  assert.deepEqual(checkEvent({ type: 'parry' }), [], 'a fight that does not say who parried is still fine');
  assert.deepEqual(checkEvent({ type: 'parry', by: 1 }), []);
  assert.notDeepEqual(checkEvent({ type: 'parry', by: 2 }), []);
});

test('the HUD shows each callout as a small line: MISS, GUARD, GRAZE, CLEAN, COUNTER!, COUNTERED! and the refusals', () => {
  const { hud, main, tone } = makeHud();
  try {
    for (const text of ['MISS', 'GUARD', 'GRAZE', 'CLEAN', 'COUNTER!', 'COUNTERED!', 'COOLDOWN', 'LOW STAMINA', 'OPPONENT DOWN', 'GET UP FIRST', 'TOO LATE']) {
      hud.handleEvent(callout(text));
      assert.equal(main(), text);
      assert.equal(tone(), 'callout');
    }
  } finally { hud.reset(); }
});

test('only callouts are shown from message events: the fight\'s other text has events of its own', () => {
  const { hud, main } = makeHud();
  try {
    hud.handleEvent({ type: 'message', text: 'TAKEDOWN!', sub: '' });
    hud.handleEvent({ type: 'message', text: 'KO! YOU WIN', sub: 'Enter rematch' });
    hud.handleEvent({ type: 'message', text: '', sub: '', callout: true });
    hud.handleEvent({ type: 'message', callout: true });
    assert.equal(main(), '');
  } finally { hud.reset(); }
});

test('a callout never replaces a more important flash, and the next one replaces a callout; callouts go away by themselves', () => {
  const { hud, main } = makeHud();
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    hud.handleEvent({ type: 'takedown' });
    hud.handleEvent(callout('MISS'));
    assert.equal(main(), 'TAKEDOWN!');
    hud.reset();
    hud.handleEvent({ type: 'exhausted', fighter: 0 });
    hud.handleEvent(callout('GRAZE'));
    assert.equal(main(), 'GASSED OUT!');
    hud.reset();
    hud.handleEvent(callout('MISS'));
    hud.handleEvent(callout('CLEAN'));
    assert.equal(main(), 'CLEAN');
    hud.handleEvent({ type: 'parry' });
    assert.equal(main(), 'PARRY!', 'a parry is bigger than a callout');
    hud.reset();
    hud.handleEvent(callout('GUARD'));
    mock.timers.tick(700);
    assert.equal(main(), '', 'gone after its short time');
  } finally { hud.reset(); mock.timers.reset(); }
});

test('PARRY! when the player parried, PARRIED! when the CPU parried the player', () => {
  const { hud, main } = makeHud();
  try {
    hud.handleEvent({ type: 'parry', by: 0 });
    assert.equal(main(), 'PARRY!');
    hud.handleEvent({ type: 'parry', by: 1 });
    assert.equal(main(), 'PARRIED!');
    hud.handleEvent({ type: 'parry' });
    assert.equal(main(), 'PARRY!', 'a fight that does not say reads as the player\'s parry');
  } finally { hud.reset(); }
});

test('in the shell the page gets the fight\'s message events, and the HUD shows the MISS of a punch thrown at nobody', async () => {
  const THREE = await import('three');
  const { createFight } = await import('../../src/gameplay/fight-shell.js');
  const arena = { bounds: { shape: 'octagon', inradius: 4.4, floorY: 0, fenceTop: 2 }, spawnPoints: { red: new THREE.Vector3(0, 0, -2), blue: new THREE.Vector3(0, 0, 2) } };
  const warn = console.warn;
  console.warn = (...a) => { if (!String(a[0]).startsWith('THREE.FBXLoader')) warn(...a); };
  const fight = await createFight({ scene: new THREE.Scene(), arena });
  console.warn = warn;
  const { hud, main, tone } = makeHud();
  mock.timers.enable({ apis: ['setTimeout'] }); // the HUD's own flash times run on the test's clock, not the wall clock
  const events = [], problems = [];
  fight.onEvent(e => { events.push(e); problems.push(...checkEvent(e)); hud.handleEvent(e); });
  const send = (type, code) => { const e = new Event(type); e.code = code; e.repeat = false; e.preventDefault = () => {}; window.dispatchEvent(e); };
  const dt = 1 / 30;
  try {
    fight.update(dt);
    send('keydown', 'Space'); send('keyup', 'Space'); // skips the walk-in
    fight.update(dt);
    assert.equal(fight.getState().walkIn, false);
    for (let i = 0; i < 40; i++) fight.update(dt);
    mock.timers.tick(1500); // the FIGHT! flash is over
    send('keydown', 'KeyQ'); send('keyup', 'KeyQ');
    let shown = '';
    for (let i = 0; i < 45 && shown !== 'MISS'; i++) { fight.update(dt); if (main() === 'MISS') shown = main(); }
    const miss = events.find(e => e.type === 'message' && e.text === 'MISS');
    assert.ok(miss, 'the page was sent the MISS');
    assert.equal(miss.callout, true);
    assert.equal(shown, 'MISS', 'and the HUD shows it');
    assert.equal(tone(), 'callout');
    assert.deepEqual([...new Set(problems)], [], 'every event the page got passes the contract check');
  } finally { hud.reset(); mock.timers.reset(); fight.dispose(); }
});
