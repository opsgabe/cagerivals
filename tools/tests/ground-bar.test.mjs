// The ground game's tug of war on the page: getState().ground is accepted by the contract, and the HUD draws it as a
// red and blue bar whose red share is the red fighter's hold (the fighter on top holds `control`, the other holds the
// rest), with the corners swapped for a guest in an online match. The HUD is built on the fake DOM; nothing is drawn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findByClass, installFakeDom } from './fake-dom.mjs';

const root = installFakeDom();
const { createHud } = await import('../../src/ui/hud.js');
const { checkState } = await import('../../src/shell/fight-contract.js');

const fighter = name => ({ name, label: 'Male', height: 1.8, mass: 84, health: 100, stamina: 100, maxStamina: 100, exhausted: false, x: 0, z: 0, down: false });
const state = (ground, extra = {}) => ({
  phase: 'fight', round: 1, rounds: 3, timeLeft: 120, winner: null, walkIn: false, knockdown: null, result: null,
  fighters: [fighter('You'), fighter('CPU')], ...(ground === undefined ? {} : { ground }), ...extra,
});
const tugOf = hud => ({ box: findByClass(hud.element, 'cr-hud-tug'), red: findByClass(hud.element, 'cr-hud-tug-red') });
const redPercent = hud => Number(String(tugOf(hud).red.style.flexBasis).replace('%', ''));

test('the contract accepts the ground state and rejects a broken one', () => {
  assert.deepEqual(checkState(state(null)), []);
  assert.deepEqual(checkState(state(undefined)), [], 'the field is optional');
  assert.deepEqual(checkState(state({ top: 0, control: 0.6 })), []);
  assert.deepEqual(checkState(state({ top: 1, control: 0 })), []);
  assert.ok(checkState(state({ top: 2, control: 0.5 })).some(p => /ground\.top/.test(p)), 'top must be 0 or 1');
  assert.ok(checkState(state({ top: 0, control: 1.5 })).some(p => /ground\.control/.test(p)), 'control must be 0 to 1');
  assert.ok(checkState(state('yes')).some(p => /ground/.test(p)), 'a non-object is refused');
});

test('the bar is hidden without a ground state and shows the red fighter\'s share with one', () => {
  const hud = createHud(root);
  try {
    hud.show();
    hud.render(state(null));
    assert.equal(tugOf(hud).box.hidden, true, 'hidden outside the ground game');
    // fighter 0 is red; on top with 0.3 of the contest, red holds 30 percent
    hud.render(state({ top: 0, control: 0.3 }));
    assert.equal(tugOf(hud).box.hidden, false);
    assert.equal(redPercent(hud), 30);
    // the same contest seen with fighter 1 (blue) on top: red is the bottom fighter and holds 70 percent
    hud.render(state({ top: 1, control: 0.3 }));
    assert.equal(redPercent(hud), 70);
    // the extremes: red full is red winning, whichever way it got there
    hud.render(state({ top: 0, control: 1 }));
    assert.equal(redPercent(hud), 100);
    hud.render(state({ top: 1, control: 0 }));
    assert.equal(redPercent(hud), 100, 'blue on top with an empty meter: the red bottom fighter has escaped');
    hud.render(state({ top: 0, control: 0 }));
    assert.equal(redPercent(hud), 0);
    hud.render(state(null));
    assert.equal(tugOf(hud).box.hidden, true, 'gone when the hold ends');
  } finally { hud.reset(); }
});

test('with the corners swapped (a guest online) the red bar belongs to fight index 1', () => {
  const hud = createHud(root);
  try {
    hud.setCorners(['blue', 'red']);
    hud.show();
    // fight index 0 is the blue corner now, so index 1 is red: with index 0 on top at 0.3, red (index 1) holds 70
    hud.render(state({ top: 0, control: 0.3 }));
    assert.equal(redPercent(hud), 70);
    hud.render(state({ top: 1, control: 0.3 }));
    assert.equal(redPercent(hud), 30);
  } finally { hud.setCorners(['red', 'blue']); hud.reset(); }
});

test('the bar goes away when the fight ends and on reset, and is hidden from screen readers', () => {
  const hud = createHud(root);
  try {
    hud.show();
    hud.render(state({ top: 0, control: 0.5 }));
    assert.equal(tugOf(hud).box.hidden, false);
    assert.equal(tugOf(hud).box.getAttribute('aria-hidden'), 'true');
    hud.render(state({ top: 0, control: 0.5 }, { phase: 'over', winner: 0, result: { winner: 0, method: 'tko', round: 1, time: 30 } }));
    assert.equal(tugOf(hud).box.hidden, true, 'the result panel takes the space');
    hud.render(state({ top: 0, control: 0.5 }));
    assert.equal(tugOf(hud).box.hidden, false);
    hud.reset();
    assert.equal(tugOf(hud).box.hidden, true, 'reset clears it');
  } finally { hud.reset(); }
});
