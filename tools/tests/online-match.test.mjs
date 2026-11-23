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

// ---- A Quick Match room (mode 'casual') ------------------------------------------------------------------------------

// Two tabs paired by Quick Match, each with the controller wired to a small page. The page records what it was asked to do.
async function casualPage(env, tab) {
  const log = { exits: [], fights: [], panels: [], records: [], leaves: 0, again: 0, confirms: 0, online: [] };
  let screen = 'menu';
  const flow = {
    get screen() { return screen; },
    startFight: (order, options) => { screen = 'walkout'; log.fights.push({ order, options }); },
    showOnlineResult() { screen = 'result'; },
    endOnline() { screen = 'result'; },
    releaseOnlineStart() { screen = 'fight'; },
    toMenu() { screen = 'menu'; },
  };
  const quiet = new Proxy({}, { get: () => () => {} });
  const resultPanel = {
    get isOpen() { return screen === 'result'; },
    show: (view) => log.panels.push(view),
    setOnline: (view) => log.online.push(view),
    setBusy() {},
  };
  const controller = createOnlineMatch({
    service: tab.service,
    flow,
    hud: quiet,
    pauseMenu: quiet,
    resultPanel,
    ui: {
      exit: (landing, message) => { log.exits.push([landing, message]); if (screen !== 'menu') screen = 'menu'; },
      confirm: async () => { log.confirms += 1; return true; },
      leaveRoom: async () => { log.leaves += 1; await tab.service.rooms.leave(); },
      recordResult: (info) => { log.records.push(info); return '1-0-0'; },
      findAnother: () => { log.again += 1; },
    },
    now: () => env.clock.t,
    setTimer: tab.timers.set,
    clearTimer: tab.timers.clear,
    setTicker: () => 0,
    clearTicker: () => {},
  });
  tab.service.rooms.subscribe((next) => controller.handleRoom(next));
  // This page's own fight ends: the screen flow moves to the result, then the controller is told.
  const fightOver = (info) => { screen = 'result'; log.fights.at(-1).options.online.onOver(info); };
  return { tab, log, controller, flow, fightOver, get screen() { return screen; } };
}

// Both searched, set their looks as the page does, and the room started the match.
async function casualMatch(env) {
  const a = env.tab('qa');
  const b = env.tab('qb');
  await env.flush();
  await a.service.identity.setDisplayName('Alpha One');
  await b.service.identity.setDisplayName('Bravo Two');
  await env.flush();
  const pa = await casualPage(env, a);
  const pb = await casualPage(env, b);
  await a.service.matchmaking.find();
  await b.service.matchmaking.find();
  await env.advance(600);
  await a.service.rooms.setFighter(RED);
  await b.service.rooms.setFighter(BLUE);
  await env.advance(2600);
  return { a, b, pa, pb };
}

async function playedOut(env, { a, b, pa, pb }) {
  const id = room(a).match.id;
  for (const page of [pa, pb]) page.log.fights.at(-1).options.online.onLoaded();
  await env.advance(3000);
  assert.equal(room(a).match.status, 'active');
  // Each page's own fight ends; the host's is the one that counts, so it goes first.
  const hostIsA = room(a).hostId === a.service.identity.get().id;
  const [host, guest] = hostIsA ? [pa, pb] : [pb, pa];
  const over = { state: { winner: 0, fighters: [{ health: 60 }, { health: 0 }] }, method: 'ko', timeSeconds: 20, knockdowns: [0, 1] };
  host.fightOver(over);
  await env.advance(800);
  guest.fightOver(over);
  await env.advance(800);
  return { id, host, guest };
}

test('a quick room starts the fight on both pages with no lobby, and the result is a casual one: Find another opponent, Back to Gym, counted as casual', async () => {
  const env = createEnv();
  const match = await casualMatch(env);
  const { a, b, pa, pb } = match;
  assert.equal(room(a).mode, 'casual');
  for (const page of [pa, pb]) {
    assert.equal(page.log.fights.length, 1, 'the fight started by itself');
    assert.deepEqual(page.log.exits, [], 'no lobby, nothing to exit');
  }
  assert.equal(pa.log.fights[0].options.skipWalk, true, 'a quick match goes straight to the cage');
  await playedOut(env, match);
  for (const page of [pa, pb]) {
    const shown = page.log.panels.at(-1);
    assert.equal(shown.online.casual, true);
    assert.deepEqual(page.log.records.map((r) => r.mode), ['casual'], 'counted once, as casual');
  }
  const hostPage = room(a).hostId === a.service.identity.get().id ? pa : pb;
  assert.match(hostPage.log.panels.at(-1).note, /played by the CPU on your screen/, 'the host is told what its opponent was');
  assert.equal(hostPage.log.online.every((v) => v.casual !== false), true);
  env.disposeAll();
});

test('Find another opponent leaves the room, lands in the Gym and searches again; the other page keeps its result and cannot rematch', async () => {
  const env = createEnv();
  const match = await casualMatch(env);
  const { a, b, pa, pb } = match;
  await playedOut(env, match);
  await pa.controller.findAnother();
  await env.advance(500);
  assert.deepEqual(pa.log.exits, [['gym', '']]);
  assert.equal(pa.log.leaves, 1);
  assert.equal(pa.log.again, 1, 'the page was told to search again, after the room was left');
  assert.equal(room(a), null);
  assert.equal(pa.controller.active, false);
  // The other player is still looking at their result, with the rematch closed and Back to Gym still there.
  assert.equal(pb.controller.active, true);
  const last = pb.log.online.at(-1);
  assert.equal(last.rematch, 'unavailable');
  assert.equal(last.casual, true);
  assert.equal(room(b).status, 'match');
  env.disposeAll();
});

test('Back to Gym from a finished quick match asks nothing and leaves; Find another is only for a quick room', async () => {
  const env = createEnv();
  const match = await casualMatch(env);
  const { a, pa, pb } = match;
  await playedOut(env, match);
  await pa.controller.askLeave();
  await env.advance(300);
  assert.equal(pa.log.confirms, 0, 'a finished quick match has nothing to lose');
  assert.deepEqual(pa.log.exits, [['gym', '']]);
  assert.equal(room(a), null);
  await pb.controller.backToLobby(); // the keyboard route of the lobby button: a quick room has no lobby, so it is the Gym again
  assert.deepEqual(pb.log.exits.at(-1), ['gym', '']);
  env.disposeAll();
});

test('leaving a quick match that is still being fought is a forfeit and still asks, and lands in the Gym', async () => {
  const env = createEnv();
  const match = await casualMatch(env);
  const { a, pa } = match;
  await pa.controller.askLeave();
  await env.advance(300);
  assert.equal(pa.log.confirms, 1);
  assert.deepEqual(pa.log.exits.at(-1), ['gym', '']);
  assert.equal(room(a), null);
  env.disposeAll();
});

test('an opponent who leaves while the fight loads calls the match off: the Gym, with the room\'s words, and the room is left', async () => {
  const env = createEnv();
  const { a, b, pa, pb } = await casualMatch(env);
  assert.equal(pa.log.fights.length, 1);
  await b.service.rooms.leave();
  await env.advance(800);
  assert.equal(pa.log.exits.length, 1);
  assert.equal(pa.log.exits[0][0], 'gym', 'not the lobby: a quick room has none');
  assert.match(pa.log.exits[0][1], /cancelled|called off/i);
  assert.equal(pa.log.leaves, 1);
  assert.equal(room(a), null);
  void pb;
  env.disposeAll();
});

test('a quick room that closes under a page that is fighting sends it to the Gym, not the online hub', async () => {
  const env = createEnv();
  const { a, pa } = await casualMatch(env);
  await a.service.rooms.leave(); // the room goes from under the controller (not through it)
  await env.advance(300);
  assert.deepEqual(pa.log.exits.at(-1), ['gym', 'You are no longer in that match.']);
  assert.equal(pa.controller.active, false);
  env.disposeAll();
});

test('the page that did not fail to load is told the match was called off, without a lobby to go back to', async () => {
  const env = createEnv();
  const { pa, pb } = await casualMatch(env);
  pa.log.fights.at(-1).options.online.onFailed(new Error('model missing'));
  await env.advance(800);
  assert.equal(pb.log.exits.length, 1);
  assert.equal(pb.log.exits[0][0], 'gym');
  assert.doesNotMatch(pb.log.exits[0][1], /lobby/i, 'the room\'s note ends "Back to the lobby", which a quick room has none of');
  assert.match(pb.log.exits[0][1], /called off/);
  env.disposeAll();
});

test('a fight that cannot load on this page tells the room first and then leaves it, in the Gym', async () => {
  const env = createEnv();
  const { a, pa } = await casualMatch(env);
  pa.log.fights.at(-1).options.online.onFailed(new Error('model missing'));
  await env.advance(500);
  assert.equal(pa.log.exits.length, 1);
  assert.equal(pa.log.exits[0][0], 'gym');
  assert.match(pa.log.exits[0][1], /could not be loaded/);
  assert.equal(room(a), null);
  env.disposeAll();
});

test('a host who leaves a private match from the result goes to the Gym once: the room\'s last snapshots on the way out are not a match to show', async () => {
  const env = createEnv();
  const host = env.tab('ph');
  const guest = env.tab('pg');
  await env.flush();
  const ph = await casualPage(env, host);
  const pg = await casualPage(env, guest);
  const created = await host.service.rooms.create();
  await guest.service.rooms.join(created.value.code);
  await host.service.rooms.setFighter(RED);
  await guest.service.rooms.setFighter(BLUE);
  await host.service.rooms.setReady(true);
  await guest.service.rooms.setReady(true);
  await host.service.rooms.start();
  await env.flush();
  assert.equal(room(host).mode, 'private');
  for (const page of [ph, pg]) page.log.fights.at(-1).options.online.onLoaded();
  await env.advance(3000);
  const over = { state: { winner: 0, fighters: [{ health: 60 }, { health: 0 }] }, method: 'ko', timeSeconds: 20, knockdowns: [0, 1] };
  ph.fightOver(over);
  await env.advance(800);
  pg.fightOver(over);
  await env.advance(800);
  assert.equal(ph.log.panels.at(-1).online.casual, false, 'a private room is not a quick one');
  assert.deepEqual(ph.log.records.map((r) => r.mode), ['private']);
  await ph.controller.leaveMatch('gym');
  await env.advance(500);
  assert.deepEqual(ph.log.exits, [['gym', '']]);
  assert.equal(ph.controller.active, false);
  env.disposeAll();
});
