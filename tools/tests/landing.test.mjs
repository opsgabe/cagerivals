// The landing rules (src/shell/landing.js): the names and their aliases, the deep links of spec 3.6, which panel shows for
// which name, what a fight does to the landing, and the Escape table of spec 3.4, row by row. The panels are logging
// stand-ins, so none of this needs a page.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  LANDING_NAMES, TAB_NAMES, createLanding, escapeStep, isGymName, normalizeLanding, resolveLink,
} from '../../src/shell/landing.js';

const links = (query, options) => resolveLink(new URLSearchParams(query), options);
const ALL_TABS = ['gym', 'customize', 'shop', 'career', 'social'];

// Panels that write what they were asked to do into one log.
function panels({ room = true, tabs = ['gym'], menuOpen = false, drawerOpen = false } = {}) {
  const log = [];
  const state = { room, menuOpen, drawerOpen };
  const gym = {
    show: (target) => log.push(['gym.show', target ?? null]),
    hide: () => log.push(['gym.hide']),
    setTab: (name) => log.push(['gym.setTab', name]),
    focusTab: () => { log.push(['gym.focusTab']); return true; },
    dismiss: () => {
      if (!state.menuOpen) return false;
      state.menuOpen = false;
      log.push(['gym.dismiss']);
      return true;
    },
    dismissDrawer: () => {
      if (!state.drawerOpen) return false;
      state.drawerOpen = false;
      log.push(['gym.dismissDrawer']);
      return true;
    },
    setBusy: (...a) => log.push(['gym.setBusy', ...a]),
    setError: (...a) => log.push(['gym.setError', ...a]),
  };
  const menu = {
    showSetup: () => log.push(['menu.showSetup']),
    hide: () => log.push(['menu.hide']),
    setBusy: (...a) => log.push(['menu.setBusy', ...a]),
    setError: (...a) => log.push(['menu.setError', ...a]),
  };
  const onlineHub = { show: (t) => log.push(['hub.show', t ?? null]), hide: () => log.push(['hub.hide']), back: () => log.push(['hub.back']) };
  const lobby = { show: () => log.push(['lobby.show']), hide: () => log.push(['lobby.hide']), back: () => log.push(['lobby.back']) };
  const landing = createLanding({ gym, menu, onlineHub, lobby, hasRoom: () => state.room, tabs: () => tabs });
  return { landing, log, state };
}
const called = (log, name) => log.filter(([n]) => n === name);
const shown = (log) => log.filter(([n]) => ['gym.show', 'menu.showSetup', 'hub.show', 'lobby.show'].includes(n)).map(([n]) => n);

describe('names', () => {
  test('five tabs, then setup, online and lobby', () => {
    assert.deepEqual([...TAB_NAMES], ['gym', 'customize', 'shop', 'career', 'social']);
    assert.deepEqual([...LANDING_NAMES], [...TAB_NAMES, 'setup', 'online', 'lobby']);
    assert.ok(TAB_NAMES.every(isGymName));
    assert.ok(!isGymName('setup') && !isGymName('online') && !isGymName('lobby') && !isGymName('menu'));
  });

  test('menu, the old name of the landing, is the gym; a name nobody knows is the gym', () => {
    assert.equal(normalizeLanding('menu'), 'gym');
    for (const name of LANDING_NAMES) assert.equal(normalizeLanding(name), name);
    for (const bad of ['', 'home', 'Gym', 'rankings', null, undefined, 3, {}, ['gym']]) assert.equal(normalizeLanding(bad), 'gym', String(bad));
  });
});

describe('deep links (spec 3.6)', () => {
  test('no parameters: the gym tab', () => {
    assert.deepEqual(links(''), { landing: 'gym', friendsOpen: false, warning: '' });
  });

  test('tab=gym, and a tab word that is not one of the five, quietly give the gym', () => {
    assert.equal(links('tab=gym').landing, 'gym');
    assert.deepEqual(links('tab=rankings', { tabs: ALL_TABS }), { landing: 'gym', friendsOpen: false, warning: '' });
    assert.equal(links('tab=setup', { tabs: ALL_TABS }).landing, 'gym', 'a landing that is not a tab is no tab');
    assert.equal(links('tab=', { tabs: ALL_TABS }).landing, 'gym');
  });

  test('each tab this build has opens', () => {
    for (const tab of ALL_TABS) assert.equal(links(`tab=${tab}`, { tabs: ALL_TABS }).landing, tab);
  });

  test('a tab that exists in the game but not on this build falls back to the gym with a warning that names it', () => {
    const link = links('tab=shop', { tabs: ['gym', 'customize'] });
    assert.equal(link.landing, 'gym');
    assert.match(link.warning, /no "shop" tab/);
    assert.equal(links('tab=customize', { tabs: ['gym', 'customize'] }).warning, '');
  });

  test('friends=open is read, for the friends panel of step 4', () => {
    assert.equal(links('friends=open').friendsOpen, true);
    assert.equal(links('friends=closed').friendsOpen, false);
    assert.equal(links('tab=social&friends=open', { tabs: ALL_TABS }).landing, 'social');
  });

  test('an invite opens the online hub and wins over a tab', () => {
    assert.equal(links('tab=social', { tabs: ALL_TABS, invited: true }).landing, 'online');
    assert.equal(links('', { invited: true }).landing, 'online');
  });

  test('the screen word is the page own business: only tab decides here', () => {
    assert.equal(links('screen=menu').landing, 'gym');
    assert.equal(links('screen=gym&tab=career', { tabs: ALL_TABS }).landing, 'career');
  });
});

describe('the Escape table (spec 3.4), row by row', () => {
  test('1 a dialog: it closes, whatever else is open and wherever the player is', () => {
    for (const landing of LANDING_NAMES) {
      assert.equal(escapeStep({ dialog: true, menu: true, drawer: true, landing }), 'dialog');
    }
  });

  test('2 a menu: it closes, before the drawer and before leaving a tab', () => {
    assert.equal(escapeStep({ menu: true, drawer: true, landing: 'shop' }), 'menu');
    assert.equal(escapeStep({ menu: true, landing: 'gym' }), 'menu');
  });

  test('3 the friends drawer: it closes before the landing moves', () => {
    assert.equal(escapeStep({ drawer: true, landing: 'social' }), 'drawer');
    assert.equal(escapeStep({ drawer: true, landing: 'gym' }), 'drawer');
  });

  test('4 customize, shop, career and social go to the gym tab', () => {
    for (const landing of ['customize', 'shop', 'career', 'social']) assert.equal(escapeStep({ landing }), 'tab', landing);
  });

  test('5 the gym tab: nothing', () => {
    assert.equal(escapeStep({ landing: 'gym' }), 'none');
    assert.equal(escapeStep({ landing: 'menu' }), 'none', 'by its old name too');
  });

  test('setup goes back to the gym, the online hub and the lobby use their own back', () => {
    assert.equal(escapeStep({ landing: 'setup' }), 'setup');
    assert.equal(escapeStep({ landing: 'online' }), 'online');
    assert.equal(escapeStep({ landing: 'lobby' }), 'lobby');
  });
});

describe('show', () => {
  test('one panel is shown and the others hidden', () => {
    const { landing, log } = panels();
    landing.show('setup');
    assert.deepEqual(log, [['gym.hide'], ['hub.hide'], ['lobby.hide'], ['menu.showSetup']]);
    log.length = 0;
    landing.show('online');
    assert.deepEqual(log, [['gym.hide'], ['menu.hide'], ['lobby.hide'], ['hub.show', null]]);
    log.length = 0;
    landing.show('lobby');
    assert.deepEqual(log, [['gym.hide'], ['menu.hide'], ['hub.hide'], ['lobby.show']]);
  });

  test('a tab name shows the gym panel on that tab, with the button focus is to go to', () => {
    const { landing, log } = panels({ tabs: ALL_TABS });
    const button = { name: 'chip' };
    landing.show('customize', button);
    assert.deepEqual(called(log, 'gym.setTab'), [['gym.setTab', 'customize']]);
    assert.deepEqual(called(log, 'gym.show'), [['gym.show', button]]);
    assert.equal(called(log, 'gym.hide').length, 0);
    assert.equal(landing.name, 'customize');
    assert.equal(landing.isGym(), true);
  });

  test('menu shows the gym, and a tab this build does not have falls back to it', () => {
    const { landing } = panels({ tabs: ['gym'] });
    landing.show('menu');
    assert.equal(landing.name, 'gym');
    landing.show('shop');
    assert.equal(landing.name, 'gym');
    landing.show('nonsense');
    assert.equal(landing.name, 'gym');
  });

  test('a lobby with no room to show is the online hub', () => {
    const { landing, log, state } = panels({ room: false });
    landing.show('lobby');
    assert.equal(landing.name, 'online');
    assert.deepEqual(shown(log), ['hub.show']);
    state.room = true;
    landing.show('lobby');
    assert.equal(landing.name, 'lobby');
  });

  test('the name, is() and isGym() follow what was shown', () => {
    const { landing } = panels({ tabs: ALL_TABS });
    assert.equal(landing.name, 'gym');
    assert.equal(landing.is('gym'), true);
    landing.show('online');
    assert.equal(landing.is('online'), true);
    assert.equal(landing.isGym(), false);
    landing.show('social');
    assert.equal(landing.is('gym'), false);
    assert.equal(landing.isGym(), true);
  });

  test('set() changes the name without showing anything, and cleans it', () => {
    const { landing, log } = panels();
    landing.set('online');
    assert.equal(landing.name, 'online');
    landing.set('menu');
    assert.equal(landing.name, 'gym');
    landing.set('nonsense');
    assert.equal(landing.name, 'gym');
    assert.deepEqual(log, []);
  });

  test('show is a plain function, so the page can take it out of the object', () => {
    const { landing } = panels();
    const { show } = landing;
    show('setup');
    assert.equal(landing.name, 'setup');
  });
});

describe('the panels the screen flow calls the menu', () => {
  test('after a fight the landing is the gym tab, whichever tab FIGHT was pressed on', () => {
    const { landing, log } = panels({ tabs: ALL_TABS });
    landing.show('career');
    log.length = 0;
    landing.panels.show();
    assert.equal(landing.name, 'gym');
    assert.deepEqual(called(log, 'gym.setTab'), [['gym.setTab', 'gym']]);
  });

  test('a link that names a tab shows that tab the first time the panels show; after that a fight comes back to the gym', () => {
    const { landing } = panels({ tabs: ALL_TABS });
    landing.start(new URLSearchParams('tab=customize'));
    landing.panels.show();
    assert.equal(landing.name, 'customize', 'the page starts on the menu screen through these panels');
    landing.panels.show();
    assert.equal(landing.name, 'gym', 'the next time is a fight coming back');
  });

  test('a link with no tab, or one this build lacks, starts on the gym and does not hold the next return', () => {
    const { landing } = panels();
    landing.start(new URLSearchParams('tab=shop'));
    landing.panels.show();
    assert.equal(landing.name, 'gym');
    landing.show('career');
    landing.panels.show();
    assert.equal(landing.name, 'gym');
  });

  test('setup comes back to the gym, unless the fight that started from it failed', () => {
    const { landing } = panels();
    landing.show('setup');
    landing.panels.show();
    assert.equal(landing.name, 'gym');
    landing.show('setup');
    landing.panels.setError('Could not load.', { retry: true });
    landing.panels.show();
    assert.equal(landing.name, 'setup', 'the error stays where it was shown');
    landing.panels.setError('');
    landing.panels.show();
    assert.equal(landing.name, 'gym');
  });

  test('the online hub and the lobby stay where they were', () => {
    const { landing } = panels();
    landing.show('online');
    landing.panels.show();
    assert.equal(landing.name, 'online');
    landing.show('lobby');
    landing.panels.show();
    assert.equal(landing.name, 'lobby');
  });

  test('hide hides all four; busy and error reach the gym and setup', () => {
    const { landing, log } = panels();
    landing.panels.hide();
    assert.deepEqual(log.map(([n]) => n), ['gym.hide', 'menu.hide', 'hub.hide', 'lobby.hide']);
    log.length = 0;
    landing.panels.setBusy(true, 'Loading');
    landing.panels.setError('Oops', { retry: true });
    assert.deepEqual(log, [
      ['gym.setBusy', true, 'Loading'], ['menu.setBusy', true, 'Loading'],
      ['gym.setError', 'Oops', { retry: true }], ['menu.setError', 'Oops', { retry: true }],
    ]);
  });
});

describe('start, from a link', () => {
  const warned = [];
  const original = console.warn;
  const capture = () => { warned.length = 0; console.warn = (...a) => warned.push(a.join(' ')); };
  const restore = () => { console.warn = original; };

  test('sets the landing a link names and returns the rest of what it said', () => {
    const { landing } = panels({ tabs: ALL_TABS });
    const link = landing.start(new URLSearchParams('tab=career&friends=open'));
    assert.equal(landing.name, 'career');
    assert.equal(link.friendsOpen, true);
  });

  test('an invite starts on the online hub', () => {
    const { landing } = panels({ tabs: ALL_TABS });
    landing.start(new URLSearchParams('tab=career'), true);
    assert.equal(landing.name, 'online');
  });

  test('a tab this build lacks warns once and starts on the gym', () => {
    capture();
    try {
      const { landing } = panels({ tabs: ['gym'] });
      landing.start(new URLSearchParams('tab=shop'));
      assert.equal(landing.name, 'gym');
      assert.equal(warned.length, 1);
      assert.match(warned[0], /no "shop" tab/);
    } finally {
      restore();
    }
  });

  test('a link with nothing to say warns about nothing', () => {
    capture();
    try {
      const { landing } = panels();
      landing.start(new URLSearchParams(''));
      landing.start(new URLSearchParams('tab=rankings'));
      assert.deepEqual(warned, []);
    } finally {
      restore();
    }
  });
});

describe('escape, as the page runs it', () => {
  test('on the gym tab nothing happens and nothing is called', () => {
    const { landing, log } = panels();
    assert.equal(landing.escape(), false);
    assert.deepEqual(log, []);
    assert.equal(landing.name, 'gym');
  });

  test('a menu that is open is closed first and the landing stays', () => {
    const { landing, log, state } = panels({ tabs: ALL_TABS, menuOpen: true });
    landing.show('shop');
    log.length = 0;
    assert.equal(landing.escape(), true);
    assert.deepEqual(log, [['gym.dismiss']]);
    assert.equal(landing.name, 'shop');
    assert.equal(state.menuOpen, false);
    log.length = 0;
    assert.equal(landing.escape(), true, 'the next press leaves the tab');
    assert.equal(landing.name, 'gym');
  });

  test('the friends drawer is the layer after a menu: it closes on its own press, and the tab or the gym stays', () => {
    const { landing, log, state } = panels({ tabs: ALL_TABS, menuOpen: true, drawerOpen: true });
    assert.equal(landing.escape(), true);
    assert.deepEqual(log, [['gym.dismiss']], 'the menu first, the drawer untouched');
    assert.equal(state.drawerOpen, true);
    log.length = 0;
    assert.equal(landing.escape(), true);
    assert.deepEqual(log, [['gym.dismissDrawer']]);
    assert.equal(landing.name, 'gym');
    log.length = 0;
    assert.equal(landing.escape(), false, 'then the gym tab has nothing left');
    const onTab = panels({ tabs: ALL_TABS, drawerOpen: true });
    onTab.landing.show('social');
    onTab.log.length = 0;
    assert.equal(onTab.landing.escape(), true);
    assert.deepEqual(onTab.log, [['gym.dismissDrawer']], 'a drawer that is open closes before the tab is left');
    assert.equal(onTab.landing.name, 'social');
    onTab.log.length = 0;
    assert.equal(onTab.landing.escape(), true);
    assert.equal(onTab.landing.name, 'gym');
  });

  test('on Match options, the hub and a lobby the gym\'s menu and drawer are left alone: Escape goes back one step', () => {
    for (const name of ['setup', 'online', 'lobby']) {
      const { landing, log, state } = panels({ tabs: ALL_TABS, menuOpen: true, drawerOpen: true });
      landing.show(name);
      log.length = 0;
      assert.equal(landing.escape(), true, name);
      assert.equal(called(log, 'gym.dismiss').length + called(log, 'gym.dismissDrawer').length, 0, `${name}: the gym is not asked`);
      assert.equal(state.menuOpen && state.drawerOpen, true, `${name}: both are still open for when the gym is back`);
    }
  });

  test('on customize, shop, career and social it goes to the gym tab and puts focus on the Gym tab button', () => {
    for (const tab of ['customize', 'shop', 'career', 'social']) {
      const { landing, log } = panels({ tabs: ALL_TABS });
      landing.show(tab);
      log.length = 0;
      assert.equal(landing.escape(), true, tab);
      assert.equal(landing.name, 'gym', tab);
      assert.deepEqual(called(log, 'gym.setTab'), [['gym.setTab', 'gym']]);
      assert.equal(called(log, 'gym.focusTab').length, 1, 'the Gym tab button gets focus');
    }
  });

  test('setup goes back to the gym, which puts focus back on Match options by itself', () => {
    const { landing, log } = panels();
    landing.show('setup');
    log.length = 0;
    assert.equal(landing.escape(), true);
    assert.equal(landing.name, 'gym');
    assert.deepEqual(shown(log), ['gym.show']);
    assert.equal(called(log, 'gym.focusTab').length, 0);
  });

  test('the online hub is left by its own back, the lobby by its own (which asks first)', () => {
    const hub = panels();
    hub.landing.show('online');
    hub.log.length = 0;
    assert.equal(hub.landing.escape(), true);
    assert.deepEqual(hub.log, [['hub.back']]);
    const room = panels();
    room.landing.show('lobby');
    room.log.length = 0;
    assert.equal(room.landing.escape(), true);
    assert.deepEqual(room.log, [['lobby.back']]);
  });

  test('a gym without dismiss or focusTab (an older panel) still follows the table', () => {
    const log = [];
    const gym = { show: () => log.push('show'), hide() {}, setBusy() {}, setError() {} };
    const none = { show() {}, hide() {}, showSetup() {}, back() {}, setBusy() {}, setError() {} };
    const landing = createLanding({ gym, menu: none, onlineHub: none, lobby: none, hasRoom: () => true, tabs: () => ALL_TABS });
    landing.show('career');
    assert.equal(landing.escape(), true);
    assert.equal(landing.name, 'gym');
  });
});
