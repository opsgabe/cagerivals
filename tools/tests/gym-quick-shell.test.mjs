// The Quick Match wiring of the Gym (src/shell/gym-quick-shell.js) over the real fake service in fake-env.mjs: what the card is told
// while a search runs, the 8 second fallback to a labelled CPU (once, and only when nobody was found), what ends a search, and what a
// refusal says. The Gym itself is a small stand-in that records what the shell asked of it. Time moves only when a test calls
// env.advance(), so eight seconds take no real time. Run from the repo root: node --test tools/tests/

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { QUICK_MATCH_FALLBACK_SECONDS } from '../../src/services/config.js';
import { createQuickShell, SPARRING_NAME } from '../../src/shell/gym-quick-shell.js';
import { HONESTY_LINE } from '../../src/ui/lobby.js';
import { BLUE, RED, createEnv } from './fake-env.mjs';

// A tab, its Gym stand-in and its shell. `ticks` are the shell's one-second clock, run by the test.
async function page(env, name, displayName, { noFallback = false } = {}) {
  const tab = env.tab(name);
  await env.flush();
  await tab.service.identity.setDisplayName(displayName);
  await env.flush();
  const calls = { quick: [], errors: [], notices: [], sparring: [] };
  const listeners = { cancel: [], visibility: [] };
  const gym = {
    setQuick: (view) => calls.quick.push(view),
    setError: (text) => calls.errors.push(text),
    setNotice: (text) => calls.notices.push(text),
    onQuickCancel: (cb) => listeners.cancel.push(cb),
    onVisibility: (cb) => listeners.visibility.push(cb),
  };
  const ticks = new Map();
  let tickId = 0;
  const shell = createQuickShell({
    service: tab.service,
    gym,
    sparring: (cpuName) => calls.sparring.push(cpuName),
    now: () => env.clock.t,
    setTimer: noFallback ? () => 0 : tab.timers.set,
    clearTimer: tab.timers.clear,
    setTicker: (fn) => { tickId += 1; ticks.set(tickId, fn); return tickId; },
    clearTicker: (id) => ticks.delete(id),
  });
  return {
    tab, gym, shell, calls, listeners, ticks,
    last: () => calls.quick.at(-1),
    state: () => tab.service.matchmaking.current(),
    tick: () => { for (const fn of [...ticks.values()]) fn(); },
    cancelPressed: () => listeners.cancel.forEach((cb) => cb()),
    visible: (on) => listeners.visibility.forEach((cb) => cb(on)),
  };
}

test('FIGHT in Quick Match starts a search and the card says so, with the honesty line, a clock and the hint for one tab', async () => {
  const env = createEnv();
  const a = await page(env, 'a', 'Alpha One');
  await a.shell.start();
  assert.equal(a.state().status, 'searching');
  assert.equal(a.last().status, 'searching');
  assert.equal(a.last().elapsed, '0:00');
  assert.equal(a.last().title, 'Looking for an opponent');
  assert.equal(a.last().honesty, HONESTY_LINE);
  assert.match(a.last().hint, /Open a second tab/);
  assert.match(a.last().line, new RegExp(`${QUICK_MATCH_FALLBACK_SECONDS} s,`));
  assert.match(a.last().line, /CPU steps in/);
  await env.advance(3000);
  a.tick();
  assert.equal(a.last().elapsed, '0:03');
  assert.equal(a.shell.state(), 'searching');
  env.disposeAll();
});

test('nobody in 8 seconds: the labelled CPU starts, once, the queue is left first, and the card says so', async () => {
  const env = createEnv();
  const a = await page(env, 'a', 'Alpha One');
  await a.shell.start();
  await env.advance(QUICK_MATCH_FALLBACK_SECONDS * 1000 - 200);
  assert.deepEqual(a.calls.sparring, [], 'not before the time');
  await env.advance(400);
  assert.deepEqual(a.calls.sparring, [SPARRING_NAME]);
  assert.equal(SPARRING_NAME, 'Sparring partner (CPU)');
  assert.equal(a.state().status, 'idle', 'out of the queue');
  assert.equal(a.last().status, 'sparring');
  assert.equal(a.last().title, SPARRING_NAME);
  assert.match(a.last().line, /spar against the CPU/);
  assert.equal(a.shell.state(), 'sparring');
  // Never twice for one search, however long the page waits and whatever happens after.
  await env.advance(QUICK_MATCH_FALLBACK_SECONDS * 3000);
  a.tick();
  assert.equal(a.calls.sparring.length, 1);
  env.disposeAll();
});

test('the fallback is by the service\'s own time: a later search gets a fresh 8 seconds, and a page that comes back shows a fresh card', async () => {
  const env = createEnv();
  const a = await page(env, 'a', 'Alpha One');
  await a.shell.start();
  await env.advance(QUICK_MATCH_FALLBACK_SECONDS * 1000 + 100);
  assert.equal(a.calls.sparring.length, 1);
  // The CPU fight ends and the Gym is shown again.
  a.visible(false);
  a.visible(true);
  assert.equal(a.last(), null, 'the card is clean again');
  assert.equal(a.shell.state(), 'idle');
  await a.shell.start();
  await env.advance(QUICK_MATCH_FALLBACK_SECONDS * 1000 - 500);
  assert.equal(a.calls.sparring.length, 1, 'not yet: the clock started again');
  await env.advance(1000);
  assert.equal(a.calls.sparring.length, 2);
  env.disposeAll();
});

test('two tabs that search are paired and neither falls back to the CPU: Match found names the opponent, with the honesty line', async () => {
  const env = createEnv();
  const a = await page(env, 'a', 'Alpha One');
  const b = await page(env, 'b', 'Bravo Two');
  await a.shell.start();
  await b.shell.start();
  await env.advance(800);
  assert.equal(a.last().status, 'found');
  assert.equal(a.last().title, 'Match found: Bravo Two');
  assert.equal(b.last().title, 'Match found: Alpha One');
  assert.equal(a.last().honesty, HONESTY_LINE);
  assert.equal(b.last().honesty, HONESTY_LINE);
  assert.equal(a.last().hint, 'Your opponent is another tab of this browser.', 'the local fake says what the opponent is');
  // Past the 8 seconds nothing is taken to the CPU: the match is on its way (a quick room starts itself once both looks are set,
  // which the page does as soon as the room appears).
  await a.tab.service.rooms.setFighter(RED);
  await b.tab.service.rooms.setFighter(BLUE);
  await env.advance(QUICK_MATCH_FALLBACK_SECONDS * 1000);
  assert.equal(a.tab.service.rooms.current().status, 'match');
  assert.deepEqual(a.calls.sparring, []);
  assert.deepEqual(b.calls.sparring, []);
  env.disposeAll();
});

test('a pairing that was made at the very end of the 8 seconds is not taken to the CPU', async () => {
  const env = createEnv();
  const a = await page(env, 'a', 'Alpha One');
  await a.shell.start();
  await env.advance(QUICK_MATCH_FALLBACK_SECONDS * 1000 - 600);
  const b = await page(env, 'b', 'Bravo Two');
  await b.shell.start();
  await env.advance(1500);
  assert.equal(a.calls.sparring.length, 0, 'paired in time');
  assert.equal(b.calls.sparring.length, 0);
  env.disposeAll();
});

test('Cancel and Escape end the search at once and the CPU never starts', async () => {
  const env = createEnv();
  const a = await page(env, 'a', 'Alpha One');
  await a.shell.start();
  a.cancelPressed();
  await env.flush();
  assert.equal(a.state().status, 'idle');
  assert.equal(a.last(), null);
  await env.advance(QUICK_MATCH_FALLBACK_SECONDS * 1000 * 2);
  assert.deepEqual(a.calls.sparring, []);
  assert.equal(a.shell.escape(), false, 'nothing to end');
  await a.shell.start();
  assert.equal(a.shell.escape(), true, 'Escape ends a search');
  await env.flush();
  assert.equal(a.state().status, 'idle');
  await env.advance(QUICK_MATCH_FALLBACK_SECONDS * 1000 * 2);
  assert.deepEqual(a.calls.sparring, []);
  env.disposeAll();
});

test('Cancel in the Match found moment takes both out, and the other page starts the CPU instead', async () => {
  const env = createEnv();
  const a = await page(env, 'a', 'Alpha One');
  const b = await page(env, 'b', 'Bravo Two');
  await a.shell.start();
  await b.shell.start();
  await env.advance(800);
  a.cancelPressed();
  await env.advance(800);
  assert.equal(a.state().status, 'idle');
  assert.deepEqual(a.calls.sparring, []);
  assert.deepEqual(b.calls.sparring, [SPARRING_NAME], 'never a dead end');
  assert.match(b.last().line, /opponent left/);
  assert.equal(b.tab.service.rooms.current(), null, 'the room is gone');
  env.disposeAll();
});

test('the Gym going away for something else ends a plain search, but not a pairing that is about to start', async () => {
  const env = createEnv();
  const a = await page(env, 'a', 'Alpha One');
  await a.shell.start();
  a.visible(false); // Practice from Match options, the online hub, a fight
  await env.flush();
  assert.equal(a.state().status, 'idle');
  await env.advance(QUICK_MATCH_FALLBACK_SECONDS * 1000 * 2);
  assert.deepEqual(a.calls.sparring, [], 'the other screen took the player: no CPU on top of it');
  const b = await page(env, 'b', 'Bravo Two');
  await a.shell.start();
  await b.shell.start();
  await env.advance(800);
  assert.equal(a.state().status, 'found');
  a.visible(false);
  await env.flush();
  assert.equal(a.state().status, 'found', 'the match goes on');
  env.disposeAll();
});

test('a refusal is said where FIGHT is, and nothing starts: a party with a partner, a room that is held', async () => {
  const env = createEnv();
  const a = await page(env, 'a', 'Alpha One');
  const b = await page(env, 'b', 'Bravo Two');
  await a.tab.service.social.add('bravo two');
  await env.flush();
  await b.tab.service.social.accept(b.tab.service.social.current().incoming[0].id);
  await env.flush();
  await a.tab.service.party.invite('bravo two');
  await env.flush();
  await b.tab.service.party.accept(b.tab.service.party.current().incoming[0].id);
  await env.flush();
  await a.shell.start();
  assert.equal(a.state().status, 'idle');
  assert.match(a.calls.errors.at(-1), /Leave your party/);
  assert.equal(a.calls.quick.length === 0 || a.last()?.status !== 'searching', true);
  await a.tab.service.party.leave();
  await env.flush();
  await a.tab.service.rooms.create();
  await a.shell.start();
  assert.equal(a.calls.errors.at(-1), 'Leave your current room first.');
  env.disposeAll();
});

test('a search ended by the service (a party formed) is said once, as a notice', async () => {
  const env = createEnv();
  const a = await page(env, 'a', 'Alpha One');
  const b = await page(env, 'b', 'Bravo Two');
  await a.tab.service.social.add('bravo two');
  await env.flush();
  await b.tab.service.social.accept(b.tab.service.social.current().incoming[0].id);
  await env.flush();
  await b.shell.start();
  await a.tab.service.party.invite('bravo two');
  await env.flush();
  await b.tab.service.party.accept(b.tab.service.party.current().incoming[0].id);
  await env.flush();
  assert.deepEqual(b.calls.notices, ['Search ended: you joined a party.']);
  assert.equal(b.last(), null);
  await env.advance(QUICK_MATCH_FALLBACK_SECONDS * 1000 * 2);
  assert.deepEqual(b.calls.sparring, []);
  env.disposeAll();
});

test('a search that fails on the service\'s side (nobody for two minutes) goes to the CPU at once, whatever the page\'s own timer did', async () => {
  const env = createEnv();
  const c = await page(env, 'c', 'Charlie Three', { noFallback: true });
  await c.shell.start();
  await env.advance(QUICK_MATCH_FALLBACK_SECONDS * 1000 * 2);
  assert.deepEqual(c.calls.sparring, [], 'the page\'s fallback timer was taken away, so only the service can end this');
  await env.advance(121000);
  assert.equal(c.state().status, 'idle', 'the failure was cleared by the fallback');
  assert.deepEqual(c.calls.sparring, [SPARRING_NAME]);
  assert.match(c.last().line, /Nobody else is searching/);
  env.disposeAll();
});
