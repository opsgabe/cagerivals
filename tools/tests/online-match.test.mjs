// Tests for the online match controller (src/shell/online-match.js) after a
// page reload in the middle of a match. The real fake service runs in
// fake-env.mjs; the screen flow, HUD and panels are small stand-ins that
// record what the controller asked of them. Run from the repo root:
//   node --test tools/tests/

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createOnlineMatch } from '../../src/shell/online-match.js';
import { BLUE, RED, createEnv, memoryStorage } from './fake-env.mjs';

const room = (tab) => tab.service.rooms.current();

// Host and guest in an active match. Sessions are kept so a tab can reload.
async function activePair(env) {
  const sessions = { host: memoryStorage(), guest: memoryStorage() };
  const host = env.tab('host', { session: sessions.host });
  const guest = env.tab('guest', { session: sessions.guest });
  const created = await host.service.rooms.create();
  await guest.service.rooms.join(created.value.code);
  await host.service.rooms.setFighter(RED);
  await guest.service.rooms.setFighter(BLUE);
  await host.service.rooms.setReady(true);
  await guest.service.rooms.setReady(true);
  await host.service.rooms.start();
  await env.flush();
  const id = room(host).match.id;
  await host.service.rooms.reportLoaded(id);
  await guest.service.rooms.reportLoaded(id);
  await env.advance(3000);
  assert.equal(room(host).match.status, 'active');
  return { host, guest, sessions, id };
}

// A new page on the same tab session, with the controller wired to it.
function reloadTab(env, name, session, extraUi = {}) {
  const tab = env.tab(`${name}-reloaded`, { session });
  const noop = () => {};
  const panels = [];
  let screen = 'menu';
  const flow = {
    get screen() { return screen; },
    showOnlineResult() { screen = 'result'; },
    endOnline() { screen = 'result'; },
    startFight: noop,
    releaseOnlineStart: noop,
  };
  const resultPanel = {
    get isOpen() { return screen === 'result'; },
    show: (view) => panels.push(view),
    setOnline: noop,
    setBusy: noop,
  };
  const quiet = new Proxy({}, { get: () => noop });
  const controller = createOnlineMatch({
    service: tab.service,
    flow,
    hud: quiet,
    pauseMenu: quiet,
    resultPanel,
    ui: { exit: noop, confirm: async () => false, leaveRoom: noop, ...extraUi },
    now: () => env.clock.t,
    setTimer: tab.timers.set,
    clearTimer: tab.timers.clear,
    setTicker: () => 0,
    clearTicker: noop,
  });
  tab.service.rooms.subscribe((next) => controller.handleRoom(next));
  return { tab, panels, controller };
}

const historyOf = async (tab) => (await tab.service.history.list()).value.map((r) => [r.result.winner, r.result.method]);

test('a guest who reloads mid-fight waits for the host, and the host result counts', async () => {
  const env = createEnv();
  const { host, guest, sessions, id } = await activePair(env);
  guest.freeze();
  const page = reloadTab(env, 'guest', sessions.guest);
  await env.advance(3000);
  // Nothing was called off: the host's fight goes on.
  assert.equal(room(host).match.status, 'active');
  assert.equal(page.panels.at(-1).online.waitingForResult, true);

  assert.equal((await host.service.rooms.reportResult(id, { winner: 'red', method: 'ko', round: 1, timeSeconds: 30 })).ok, true);
  await env.advance(2000);
  const shown = page.panels.at(-1);
  assert.equal(shown.headline, 'YOU LOSE');
  assert.deepEqual(await historyOf(host), [['red', 'ko']]);
  assert.deepEqual(await historyOf(page.tab), [['red', 'ko']]);
  env.disposeAll();
});

test('a host who reloads mid-fight gives the match up as a forfeit, kept in both histories', async () => {
  const env = createEnv();
  const { host, guest, sessions } = await activePair(env);
  host.freeze();
  const page = reloadTab(env, 'host', sessions.host);
  await env.advance(3000);
  const result = room(guest).match.result;
  assert.equal(room(guest).match.status, 'completed');
  assert.equal(result.winner, 'blue');
  assert.equal(result.method, 'forfeit');
  assert.doesNotMatch(room(guest).notice ?? '', /could not run/);
  assert.equal(page.panels.at(-1).headline, 'YOU LOSE');
  assert.deepEqual(await historyOf(page.tab), [['blue', 'forfeit']]);
  assert.deepEqual(await historyOf(guest), [['blue', 'forfeit']]);
  env.disposeAll();
});

test('a page that reloads on the result screen shows the result again, without leaving it', async () => {
  const env = createEnv();
  const { host, guest, sessions, id } = await activePair(env);
  await host.service.rooms.reportResult(id, { winner: 'blue', method: 'ko', round: 1, timeSeconds: 12 });
  await env.advance(1000);
  guest.freeze();
  const page = reloadTab(env, 'guest', sessions.guest);
  await env.advance(3000);
  assert.equal(room(host).status, 'match');
  assert.equal(room(host).match.status, 'completed');
  assert.equal(page.panels.at(-1).headline, 'YOU WIN');
  env.disposeAll();
});

test('a decision shows the judges cards by corner and counts once in the record', async () => {
  const env = createEnv();
  const { host, guest, sessions, id } = await activePair(env);
  const decision = { winner: 'blue', kind: 'split', cards: [[29, 28], [28, 29], [27, 30]] };
  await host.service.rooms.reportResult(id, {
    winner: 'blue', method: 'decision', round: 3, timeSeconds: 180, roundTimeSeconds: 60, decision,
  });
  await env.advance(1000);
  guest.freeze();
  const recorded = [];
  const page = reloadTab(env, 'guest', sessions.guest, {
    recordResult: (info) => { recorded.push(info); return '1-0-0'; },
  });
  await env.advance(3000);
  const shown = page.panels.at(-1);
  assert.equal(shown.headline, 'YOU WIN');
  assert.equal(shown.time, '1:00', 'the time into the last round');
  assert.equal(shown.record, '1-0-0');
  // Corner order, with the winner as a corner index (1 is blue).
  assert.deepEqual(shown.result, { method: 'decision', round: 3, decision: { winner: 1, kind: 'split', cards: decision.cards } });
  assert.equal(recorded.length, 1);
  assert.equal(recorded[0].myCorner, 'blue');
  assert.equal(recorded[0].matchId, id);
  env.disposeAll();
});
