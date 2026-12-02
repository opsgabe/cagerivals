// The friends panel, the Social tab and the party slots (src/ui/gym-social.js, gym-party.js) in a fake page: what each row
// says and offers, the add field and the words of every error, the request inbox, the "..." menu with Remove, Block and
// Report, the block question and the report form, the drawer, the skeleton before the first snapshot, the tab's wider
// buttons, the party's two slots with the invite picker, Ready, the party menu, the invites that came in, and what the
// screen must never do (set a name as markup). The service is a recording stand-in; the real one is in social.test.mjs and
// party.test.mjs, and the real page in the two-tab check of the step report.

import {
  after, before, beforeEach, describe, mock, test,
} from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  fire, installFakeDom, restoreDom,
} from './fake-dom.mjs';
import { ERRORS } from '../../src/services/contract.js';
import { BLUE, ROSTER } from './fake-env.mjs';

let root;
let parent;
let kit;
let createGymSocial;
let createGymParty;

before(async () => {
  root = installFakeDom();
  kit = await import('../../src/ui/kit.js');
  ({ createGymSocial } = await import('../../src/ui/gym-social.js'));
  ({ createGymParty } = await import('../../src/ui/gym-party.js'));
});
after(() => {
  mock.timers.reset();
  restoreDom();
});
beforeEach(() => {
  parent = document.createElement('div');
  root.append(parent);
  document.activeElement = root;
});

// ---- Helpers ----
const all = (node, out = []) => { out.push(node); node.children.forEach((c) => all(c, out)); return out; };
const byClass = (within, name) => all(within).filter((n) => n.classList?.contains(name));
const one = (within, name) => {
  const hit = byClass(within, name);
  assert.equal(hit.length, 1, `one .${name}, found ${hit.length}`);
  return hit[0];
};
// Whether a node is shown, as far as its own screen goes: the panel's drawer, the tab and the gym around it are not asked, so a
// test of a row does not need the drawer open (the tests of the drawer itself look at the panel node).
const STOP = ['cr-soc', 'cr-soc-panel', 'cr-soc-tabpanel', 'cr-soc-view', 'cr-party'];
const visible = (node) => {
  for (let n = node; n && n.tagName; n = n.parentNode) {
    if (n !== node && STOP.some((name) => n.classList?.contains(name))) return true;
    if (n.hidden) return false;
  }
  return true;
};
const shown = (within, name) => byClass(within, name).filter(visible);
const click = (node) => fire(node, 'click');
// Two nodes are the same node. Never assert.equal on nodes: when it fails it prints both whole pages and takes minutes.
const same = (a, b, what) => assert.ok(a === b, `${what}: not the same element`);
const tick = () => new Promise((resolve) => { setImmediate(resolve); });
const friend = (id, presence, extra = {}) => ({
  id, displayName: id.split(' ').map((w) => w[0].toUpperCase() + w.slice(1)).join(' '), presence, lastSeenAt: null, joinable: null, fighter: null, ...extra,
});
const request = (id, name) => ({ id, direction: 'in', person: { id: name.toLowerCase(), displayName: name }, sentAt: 1 });
const snapshot = (extra = {}, revision = 1) => ({
  revision, friends: [], incoming: [], outgoing: [], blocked: [], ...extra,
});
const member = (id, slot, extra = {}) => ({
  person: { id, displayName: id.split(' ').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') }, slot, ready: false, fighter: null, presence: 'online', connection: 'connected', ...extra,
});
const party = (members, extra = {}) => ({
  id: 'pt-1', revision: 1, hostId: members[0].person.id, members, status: 'open', roomCode: null, invites: [], emote: null, ...extra,
});

// A service stand-in: every call is recorded, answers come from `answers` by name (a function, a Result, or nothing for ok).
function actions() {
  const calls = [];
  const answers = {};
  const gate = {};
  const make = (name) => (...args) => {
    calls.push([name, ...args]);
    const answer = answers[name];
    const result = typeof answer === 'function' ? answer(...args) : (answer ?? { ok: true, value: {} });
    if (gate[name]) return gate[name].promise.then(() => result);
    return Promise.resolve(result);
  };
  const names = ['add', 'accept', 'decline', 'cancel', 'remove', 'block', 'unblock', 'report', 'invite', 'join', 'acceptInvite', 'declineInvite',
    'cancelInvite', 'setReady', 'emote', 'kick', 'leave', 'joinRoom', 'addFriend'];
  const api = Object.fromEntries(names.map((n) => [n, make(n)]));
  // A call that waits until the test lets it go, to look at the busy state.
  const hold = (name) => {
    let release;
    const promise = new Promise((resolve) => { release = resolve; });
    gate[name] = { promise, release };
    return () => release();
  };
  return {
    api, calls, answers, hold,
  };
}
const fail = (code, message) => ({ ok: false, error: { code, message: message ?? ERRORS[code] } });

// A dialog that is a plain box: the page's own (overlay.js) needs a real browser; its use is checked there.
function stubDialog(box) {
  return (dialogParent, { title = '' } = {}) => {
    const element = kit.el('div', 'stub-dialog');
    element.hidden = true;
    const body = kit.el('div', 'stub-body');
    const actionsBox = kit.el('div', 'stub-actions');
    element.append(body, actionsBox);
    dialogParent.append(element);
    const record = {
      element, body, actions: actionsBox, title, opens: 0,
      open(returnTo) { element.hidden = false; record.opens += 1; record.returnTo = returnTo; },
      close() { element.hidden = true; },
      get isOpen() { return !element.hidden; },
      setTitle(text) { record.title = text; },
    };
    box.push(record);
    return record;
  };
}

function built({
  mode = 'local', narrow = false, open = true, persistent = () => false,
} = {}) {
  const a = actions();
  const dialogs = [];
  const social = createGymSocial(parent, {
    mode, actions: a.api, narrow: () => narrow, persistent, dialog: stubDialog(dialogs),
  });
  parent.append(social.gymPanel, social.tabPanel);
  social.setSelf({ id: 'kai', displayName: 'Kai' });
  social.setTab('gym');
  // Open, so its controls can take focus as they can on a page; the tests of the drawer itself shut it.
  if (open) social.open({ focus: false });
  return {
    social, a, dialogs, [Symbol.for('narrow')]: () => narrow,
  };
}

describe('the friends panel, before and after the first snapshot', () => {
  test('before the first snapshot: skeleton rows, a skeleton in the handle, and no inbox', () => {
    const { social } = built({ open: false });
    const view = social.views.panel.element;
    assert.equal(visible(one(view, 'cr-soc-skeleton')), true);
    assert.equal(visible(one(social.gymPanel, 'cr-soc-handle-skeleton')), true);
    assert.equal(visible(one(view, 'cr-soc-requests')), false);
    assert.equal(one(view, 'cr-soc-friends').children.find((c) => c.classList?.contains('cr-soc-list')).getAttribute('aria-busy'), 'true');
    assert.equal(visible(one(view, 'cr-soc-empty-friends')), false, 'not "no friends" while it is not known');
  });

  test('the first snapshot takes the skeleton away and says what the handle says', () => {
    const { social } = built({ open: false });
    social.setSocial(snapshot({ friends: [friend('mara vale', 'online'), friend('rook ames', 'offline')], incoming: [request('q-1', 'Tess')] }));
    const view = social.views.panel.element;
    assert.equal(visible(one(view, 'cr-soc-skeleton')), false);
    assert.equal(visible(one(social.gymPanel, 'cr-soc-handle-skeleton')), false);
    const lines = shown(social.gymPanel, 'cr-soc-handle-line').map((n) => n.textContent);
    assert.deepEqual(lines, ['1 online', '1 request']);
    assert.match(social.handle.getAttribute('aria-label'), /Friends, 1 online, 1 request/);
  });

  test('an empty list says what to do, and on this device how to try it', () => {
    const local = built();
    local.social.setSocial(snapshot());
    assert.equal(one(local.social.views.panel.element, 'cr-soc-empty-friends').textContent,
      'No friends yet. Add a friend by name above. Friends on this device appear when you open a second tab.');
    assert.equal(visible(one(local.social.views.panel.element, 'cr-soc-empty-friends')), true);
    parent = document.createElement('div');
    root.append(parent);
    const online = built({ mode: 'online' });
    online.social.setSocial(snapshot());
    assert.equal(one(online.social.views.panel.element, 'cr-soc-empty-friends').textContent, 'No friends yet. Add a friend by name above.');
    assert.equal(one(online.social.gymPanel, 'cr-soc-where').textContent, '');
    assert.equal(visible(one(online.social.views.panel.element, 'cr-soc-requests')), false, 'the gym panel has no inbox at none');
  });

  test('the Social tab says there are no requests, where the panel just has none', () => {
    const { social } = built();
    social.setSocial(snapshot());
    const tab = social.views.tab.element;
    assert.equal(visible(one(tab, 'cr-soc-requests')), true);
    assert.equal(one(tab, 'cr-soc-empty-requests').textContent, 'No requests right now.');
    assert.equal(visible(one(tab, 'cr-soc-empty-requests')), true);
  });
});

describe('a friend row', () => {
  test('sorted by presence, each with its word, its dot kind and its actions', () => {
    const { social } = built();
    const joinable = { kind: 'room', code: 'ABC234' };
    social.setSocial(snapshot({
      friends: [friend('zed', 'offline'), friend('sam', 'lobby', { joinable }), friend('mara', 'online'), friend('dex', 'away'), friend('vin', 'match')],
    }));
    const rows = byClass(social.views.panel.element, 'cr-soc-friend');
    assert.deepEqual(rows.map((r) => r.dataset.key), ['friend:mara', 'friend:sam', 'friend:vin', 'friend:dex', 'friend:zed']);
    assert.deepEqual(rows.map((r) => one(r, 'cr-soc-presence').textContent), ['Online', 'In lobby', 'In match', 'Away', 'Offline']);
    assert.deepEqual(rows.map((r) => r.dataset.presence), ['online', 'lobby', 'match', 'away', 'offline']);
    const invite = (r) => visible(one(r, 'cr-soc-invite'));
    assert.deepEqual(rows.map(invite), [true, true, false, true, false], 'Invite for online, lobby and away');
    assert.deepEqual(rows.map((r) => visible(one(r, 'cr-soc-join'))), [false, true, false, false, false], 'Join only where there is somewhere to join');
    assert.equal(one(rows[2], 'cr-soc-reason-text-inline').textContent, 'In a match', 'the reason where there is no Invite');
    assert.equal(visible(one(rows[4], 'cr-soc-reason-text-inline')), false, 'Offline is not said twice');
  });

  test('a friend with an invite waiting has no Invite button and says "Invited, waiting"', () => {
    const { social } = built();
    social.setSocial(snapshot({ friends: [friend('mara', 'online')] }));
    social.setParty({
      party: party([member('kai', 0)], { invites: [{ id: 'iv-1', partyId: 'pt-1', person: { id: 'mara', displayName: 'Mara' }, expiresAt: 9 }] }), incoming: [],
    });
    const row = byClass(social.views.panel.element, 'cr-soc-friend')[0];
    assert.equal(visible(one(row, 'cr-soc-invite')), false);
    assert.equal(one(row, 'cr-soc-reason-text-inline').textContent, 'Invited, waiting');
  });

  test('a full party disables Invite and says why in text, and the partner is marked', () => {
    const { social } = built();
    social.setSocial(snapshot({ friends: [friend('mara', 'online'), friend('rook', 'online')] }));
    social.setParty({ party: party([member('kai', 0), member('rook', 1)]), incoming: [] });
    const [mara, rook] = byClass(social.views.panel.element, 'cr-soc-friend');
    const maraInvite = one(mara, 'cr-soc-invite');
    assert.equal(maraInvite.getAttribute('aria-disabled'), 'true');
    assert.equal(one(mara, 'cr-soc-reason-text-inline').textContent, 'Party is full.');
    assert.equal(maraInvite.getAttribute('aria-describedby'), one(mara, 'cr-soc-reason-text-inline').id, 'the reason is what describes the button');
    assert.equal(one(rook, 'cr-soc-reason-text-inline').textContent, 'In your party');
    assert.equal(visible(one(rook, 'cr-soc-invite')), false);
  });

  test('a name is user content: it is only ever text, in its own isolated run, and nothing it says becomes an element', () => {
    const { social } = built();
    const hostile = '<img src=x onerror=alert(1)><script>alert(2)</script>';
    social.setSocial(snapshot({ friends: [{ ...friend('x', 'online'), displayName: hostile }], incoming: [request('q-1', hostile)] }));
    social.setParty({ party: null, incoming: [{ id: 'iv-1', partyId: 'p', person: { id: 'x', displayName: hostile }, expiresAt: 1 }] });
    for (const el of all(social.gymPanel).concat(all(social.tabPanel))) {
      assert.ok(!['img', 'script', 'iframe', 'svg'].includes(el.tagName), `no <${el.tagName}> from a name`);
    }
    const names = byClass(social.views.panel.element, 'cr-soc-name');
    assert.ok(names.length >= 3);
    for (const name of names) {
      assert.equal(name.textContent, hostile);
      assert.equal(name.getAttribute('dir'), 'auto');
      assert.equal(name.children.length, 1);
      assert.equal(name.children[0].tagName, '#text');
    }
    assert.match(one(social.views.panel.element, 'cr-soc-more').getAttribute('aria-label'), /^More actions for <img/, 'the full name is in the label');
  });

  test('rows are kept, not rebuilt, when the list changes: the one with focus keeps it', () => {
    const { social } = built();
    social.setSocial(snapshot({ friends: [friend('mara', 'online'), friend('rook', 'online')] }, 1));
    const before = byClass(social.views.panel.element, 'cr-soc-friend')[0];
    const invite = one(before, 'cr-soc-invite');
    invite.focus();
    same(document.activeElement, invite, 'focus');
    social.setSocial(snapshot({ friends: [friend('mara', 'lobby'), friend('rook', 'online'), friend('sam', 'online')] }, 2));
    const after = byClass(social.views.panel.element, 'cr-soc-friend');
    assert.ok(after.includes(before), 'the same row element');
    same(document.activeElement, invite, 'focus stays');
    assert.equal(one(before, 'cr-soc-presence').textContent, 'In lobby');
    assert.equal(after.length, 3);
  });

  test('a snapshot older than the one shown is ignored, and null starts a new subscription', () => {
    const { social } = built();
    social.setSocial(snapshot({ friends: [friend('mara', 'online')] }, 5));
    social.setSocial(snapshot({ friends: [] }, 4));
    assert.equal(byClass(social.views.panel.element, 'cr-soc-friend').length, 1);
    social.setSocial(null);
    social.setSocial(snapshot({ friends: [] }, 1));
    assert.equal(byClass(social.views.panel.element, 'cr-soc-friend').length, 0, 'a new subscription replaces, whatever its number');
  });
});

describe('Invite, Join and the other buttons of a row', () => {
  test('Invite calls the service with the friend, shows Inviting... and gives the label back', async () => {
    const { social, a } = built();
    social.setSocial(snapshot({ friends: [friend('mara vale', 'online')] }));
    const button = one(social.views.panel.element, 'cr-soc-invite');
    const release = a.hold('invite');
    click(button);
    await tick();
    assert.deepEqual(a.calls.at(-1), ['invite', 'mara vale']);
    assert.equal(button.textContent, 'Inviting...');
    assert.equal(button.getAttribute('aria-busy'), 'true');
    assert.equal(button.getAttribute('aria-disabled'), 'true');
    click(button);
    await tick();
    assert.equal(a.calls.filter((c) => c[0] === 'invite').length, 1, 'a second press while busy does nothing');
    release();
    await tick();
    assert.equal(button.textContent, 'Invite');
    assert.equal(button.getAttribute('aria-busy'), null);
  });

  test('a failed Invite puts the service\'s words under the row, and the next action clears them', async () => {
    const { social, a } = built();
    a.answers.invite = fail('FRIEND_OFFLINE');
    social.setSocial(snapshot({ friends: [friend('mara', 'online')] }));
    const row = byClass(social.views.panel.element, 'cr-soc-friend')[0];
    click(one(row, 'cr-soc-invite'));
    await tick();
    const error = one(row, 'cr-soc-row-error');
    assert.equal(visible(error), true);
    assert.equal(error.textContent, 'That friend is offline. Invite them when they are online.');
    assert.equal(error.getAttribute('role'), 'alert');
    a.answers.invite = { ok: true, value: {} };
    click(one(row, 'cr-soc-invite'));
    await tick();
    assert.equal(visible(error), false);
  });

  test('Join on a party friend joins the party, on a room friend the room', async () => {
    const { social, a } = built();
    const party = { kind: 'party', code: 'pt-9' };
    social.setSocial(snapshot({ friends: [friend('mara', 'online', { joinable: party })] }));
    click(one(social.views.panel.element, 'cr-soc-join'));
    await tick();
    assert.equal(a.calls.at(-1)[0], 'join');
    assert.deepEqual(a.calls.at(-1)[1].joinable, party);
  });

  test('an error that says the row is gone takes the row away until the next snapshot', async () => {
    const { social, a } = built();
    a.answers.invite = fail('FRIEND_NOT_FOUND');
    social.setSocial(snapshot({ friends: [friend('mara', 'online'), friend('rook', 'online')] }, 1));
    click(one(byClass(social.views.panel.element, 'cr-soc-friend')[0], 'cr-soc-invite'));
    await tick();
    assert.deepEqual(byClass(social.views.panel.element, 'cr-soc-friend').map((r) => r.dataset.key), ['friend:rook']);
    social.setSocial(snapshot({ friends: [friend('mara', 'online'), friend('rook', 'online')] }, 2));
    assert.equal(byClass(social.views.panel.element, 'cr-soc-friend').length, 2, 'a snapshot is the truth');
  });
});

describe('the add field', () => {
  const submit = (social, text) => {
    social.open({ focus: false });
    const view = social.views.panel;
    view.input.value = text;
    fire(one(view.element, 'cr-soc-add'), 'submit');
  };

  test('a name that would be refused never leaves the screen', async () => {
    const { social, a } = built();
    social.setSocial(snapshot());
    submit(social, 'no');
    await tick();
    assert.equal(a.calls.length, 0);
    const error = one(social.views.panel.element, 'cr-soc-line-error');
    assert.equal(error.textContent, ERRORS.INVALID_NAME);
    assert.equal(social.views.panel.input.getAttribute('aria-invalid'), 'true');
    same(document.activeElement, social.views.panel.input, 'focus');
    // Typing again clears the complaint.
    fire(social.views.panel.input, 'input');
    assert.equal(error.textContent, '');
    assert.equal(social.views.panel.input.getAttribute('aria-invalid'), null);
  });

  test('a good name is sent cleaned, the field is read-only while it goes, and the note says who', async () => {
    const { social, a } = built();
    a.answers.add = { ok: true, value: { request: { person: { id: 'mara vale', displayName: 'Mara Vale' } } } };
    social.setSocial(snapshot());
    const release = a.hold('add');
    const view = social.views.panel;
    submit(social, '  mara   vale ');
    await tick();
    assert.deepEqual(a.calls.at(-1), ['add', 'mara vale']);
    assert.equal(view.input.readOnly, true);
    assert.equal(one(view.element, 'cr-soc-add-button').getAttribute('aria-busy'), 'true');
    assert.equal(one(view.element, 'cr-soc-add-button').textContent, 'Sending...');
    release();
    await tick();
    assert.equal(view.input.readOnly, false);
    assert.equal(view.input.value, '');
    assert.equal(one(view.element, 'cr-soc-line-note').textContent, 'Request sent to Mara Vale.');
    assert.equal(one(view.element, 'cr-soc-line-error').textContent, '');
  });

  test('the "Request sent" note goes by itself after a few seconds', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const { social, a } = built();
      a.answers.add = { ok: true, value: { request: { person: { id: 'mara vale', displayName: 'Mara Vale' } } } };
      social.setSocial(snapshot());
      submit(social, 'Mara Vale');
      await tick();
      const note = one(social.views.panel.element, 'cr-soc-line-note');
      assert.equal(note.textContent, 'Request sent to Mara Vale.');
      mock.timers.tick(5900);
      assert.equal(note.textContent, 'Request sent to Mara Vale.');
      mock.timers.tick(200);
      assert.equal(note.textContent, '');
    } finally {
      mock.timers.reset();
    }
  });

  test('when she had already asked, the answer is that you are friends', async () => {
    const { social, a } = built();
    a.answers.add = { ok: true, value: { friend: { id: 'mara', displayName: 'Mara Vale' } } };
    social.setSocial(snapshot());
    submit(social, 'Mara Vale');
    await tick();
    assert.equal(one(social.views.panel.element, 'cr-soc-line-note').textContent, 'You and Mara Vale are friends.');
  });

  for (const [code, check] of [
    ['USER_UNAVAILABLE', (view) => assert.equal(view.input.value, 'Nobody Here', 'the name stays')],
    ['SELF_TARGET', (view) => same(document.activeElement, view.input, 'focus stays in the field')],
    ['ALREADY_FRIENDS', (view) => assert.equal(view.input.value, '', 'the field is cleared')],
    ['REQUEST_PENDING', (view) => assert.equal(view.input.value, '')],
    ['FRIEND_LIMIT', (view) => same(document.activeElement, view.input, 'no Remove to go to yet, so the field')],
  ]) {
    test(`${code}: the contract's words under the field, and what the screen does besides`, async () => {
      const { social, a } = built();
      a.answers.add = fail(code);
      social.setSocial(snapshot());
      submit(social, 'Nobody Here');
      await tick();
      const view = social.views.panel;
      assert.equal(one(view.element, 'cr-soc-line-error').textContent, ERRORS[code]);
      assert.equal(view.input.getAttribute('aria-invalid'), 'true');
      check(view);
    });
  }

  test('FRIEND_LIMIT moves focus to the first Remove action when there is a friend to remove', async () => {
    const { social, a } = built();
    a.answers.add = fail('FRIEND_LIMIT');
    social.setSocial(snapshot({ friends: [friend('mara', 'online')] }));
    submit(social, 'Someone New');
    await tick();
    same(document.activeElement, one(social.views.panel.element, 'cr-soc-more'), 'focus');
  });

  test('RATE_LIMITED switches Add off for three seconds and says why in words', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const { social, a } = built();
      a.answers.add = fail('RATE_LIMITED');
      social.setSocial(snapshot());
      submit(social, 'Someone New');
      await tick();
      const add = one(social.views.panel.element, 'cr-soc-add-button');
      assert.equal(one(social.views.panel.element, 'cr-soc-line-error').textContent, ERRORS.RATE_LIMITED);
      assert.equal(add.getAttribute('aria-disabled'), 'true');
      submit(social, 'Another One');
      await tick();
      assert.equal(a.calls.length, 1, 'nothing is sent while it is off');
      mock.timers.tick(3100);
      assert.equal(add.getAttribute('aria-disabled'), null);
    } finally {
      mock.timers.reset();
    }
  });

  test('typed letters stay with the field, and Escape goes on', () => {
    const { social } = built();
    const input = social.views.panel.input;
    const letter = { key: 'g' };
    let reached = false;
    parent.addEventListener('keydown', () => { reached = true; });
    fire(input, 'keydown', letter);
    assert.equal(reached, false, 'a letter does not reach the page\'s shortcuts');
    fire(input, 'keydown', { key: 'Escape' });
    assert.equal(reached, true);
  });
});

describe('the request inbox', () => {
  test('a row for each, with Accept, Decline and Block; Accept shows Accepting... and calls the service', async () => {
    const { social, a } = built();
    social.setSocial(snapshot({ incoming: [request('q-1', 'Tess Ford'), request('q-2', 'Vex Ito')] }));
    const rows = byClass(social.views.panel.element, 'cr-soc-request');
    assert.equal(rows.length, 2);
    assert.equal(one(social.views.panel.element, 'cr-soc-disclosure').textContent, 'Requests (2)');
    const accept = one(rows[0], 'cr-soc-accept');
    assert.equal(accept.getAttribute('aria-label'), 'Accept Tess Ford');
    const release = a.hold('accept');
    click(accept);
    await tick();
    assert.deepEqual(a.calls.at(-1), ['accept', 'q-1']);
    assert.equal(accept.textContent, 'Accepting...');
    release();
    await tick();
    assert.equal(accept.textContent, 'Accept');
  });

  test('Decline calls decline, and a request that is gone says so and leaves the list', async () => {
    const { social, a } = built();
    a.answers.decline = fail('REQUEST_NOT_FOUND');
    social.setSocial(snapshot({ incoming: [request('q-1', 'Tess Ford'), request('q-2', 'Vex Ito')] }));
    const first = byClass(social.views.panel.element, 'cr-soc-request')[0];
    click(one(first, 'cr-soc-decline'));
    await tick();
    assert.deepEqual(a.calls.at(-1), ['decline', 'q-1']);
    assert.equal(byClass(social.views.panel.element, 'cr-soc-request').length, 1);
    assert.equal(ERRORS.REQUEST_NOT_FOUND, 'That request is gone. Refresh the list.');
  });

  test('the inbox is a disclosure: its button opens and closes the list', () => {
    const { social } = built();
    social.setSocial(snapshot({ incoming: [request('q-1', 'Tess')] }));
    const toggle = one(social.views.panel.element, 'cr-soc-disclosure');
    const list = one(social.views.panel.element, 'cr-soc-requests').children.find((c) => c.classList?.contains('cr-soc-list'));
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(visible(list), true);
    click(toggle);
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.equal(visible(list), false);
  });

  test('answering the request that has focus puts focus on the add field, not nowhere', async () => {
    const { social } = built();
    social.setSocial(snapshot({ incoming: [request('q-1', 'Tess')] }, 1));
    const accept = one(social.views.panel.element, 'cr-soc-accept');
    accept.focus();
    social.setSocial(snapshot({ friends: [friend('tess', 'offline')] }, 2));
    same(document.activeElement, social.views.panel.input, 'focus');
  });
});

describe('Remove, Block and Report', () => {
  test('the "..." button is a real button that opens a menu of three, arrows move, Escape closes it', () => {
    const { social } = built();
    social.setSocial(snapshot({ friends: [friend('mara vale', 'online')] }));
    const view = social.views.panel.element;
    const more = one(view, 'cr-soc-more');
    const menu = one(view, 'cr-soc-menu');
    assert.equal(more.tagName, 'button');
    assert.equal(more.getAttribute('aria-label'), 'More actions for Mara Vale');
    assert.equal(more.getAttribute('aria-haspopup'), 'menu');
    assert.equal(visible(menu), false);
    click(more);
    assert.equal(visible(menu), true);
    assert.equal(more.getAttribute('aria-expanded'), 'true');
    const items = byClass(menu, 'cr-soc-menu-item');
    assert.deepEqual(items.map((i) => i.textContent), ['Remove', 'Block', 'Report']);
    same(document.activeElement, items[0], 'focus');
    fire(items[0], 'keydown', { key: 'ArrowDown' });
    same(document.activeElement, items[1], 'focus');
    // Escape inside the menu closes it and hands focus back; the page's router asks dismiss() for the same thing.
    fire(items[1], 'keydown', { key: 'Escape' });
    assert.equal(visible(menu), false);
    same(document.activeElement, more, 'focus');
    click(more);
    assert.equal(social.dismiss(), true, 'Escape\'s second step closes it');
    assert.equal(visible(menu), false);
    assert.equal(social.dismiss(), false, 'and says so when there is nothing to close');
  });

  test('only one menu is open at a time, and a tab change closes it', () => {
    const { social } = built();
    social.setSocial(snapshot({ friends: [friend('mara', 'online'), friend('rook', 'online')] }));
    const [a, b] = byClass(social.views.panel.element, 'cr-soc-friend');
    click(one(a, 'cr-soc-more'));
    click(one(b, 'cr-soc-more'));
    assert.equal(visible(one(a, 'cr-soc-menu')), false);
    assert.equal(visible(one(b, 'cr-soc-menu')), true);
    social.setTab('customize');
    assert.equal(visible(one(b, 'cr-soc-menu')), false);
  });

  test('Remove calls the service at once, with no question: nothing is lost', async () => {
    const { social, a } = built();
    social.setSocial(snapshot({ friends: [friend('mara vale', 'online')] }));
    click(one(social.views.panel.element, 'cr-soc-more'));
    click(byClass(social.views.panel.element, 'cr-soc-menu-item')[0]);
    await tick();
    assert.deepEqual(a.calls.at(-1), ['remove', 'mara vale']);
  });

  test('Block asks first, names the person, and blocks only when told to; a failure stays in the question', async () => {
    const { social, a, dialogs } = built();
    social.setSocial(snapshot({ friends: [friend('mara vale', 'online')] }));
    const view = social.views.panel.element;
    const more = one(view, 'cr-soc-more');
    click(more);
    click(byClass(view, 'cr-soc-menu-item')[1]);
    assert.equal(a.calls.filter((c) => c[0] === 'block').length, 0, 'the question comes first');
    const question = dialogs[0];
    assert.equal(question.isOpen, true);
    assert.equal(question.title, 'Block Mara Vale?');
    same(question.returnTo, more, 'focus goes back to the button that opened it');
    assert.equal(one(question.body, 'cr-dialog-message').textContent, 'Mara Vale cannot invite you, and you will not see each other online.');
    const [cancel, go] = question.actions.children;
    assert.equal(cancel.dataset.autofocus, '', 'the dialog starts on Cancel');
    a.answers.block = fail('TIMEOUT', 'The service did not answer. Check your connection and try again.');
    click(go);
    await tick();
    assert.deepEqual(a.calls.at(-1), ['block', 'mara vale']);
    assert.equal(question.isOpen, true);
    assert.equal(one(question.body, 'cr-soc-dialog-problem').textContent, 'The service did not answer. Check your connection and try again.');
    a.answers.block = { ok: true };
    const release = a.hold('block');
    click(go);
    await tick();
    assert.equal(go.textContent, 'Blocking...');
    assert.equal(go.getAttribute('aria-busy'), 'true');
    release();
    await tick();
    assert.equal(question.isOpen, false, 'a block that worked closes it');
  });

  test('Block is on a request row and on a party invite too, with the same question', () => {
    const { social, dialogs } = built();
    social.setSocial(snapshot({ incoming: [request('q-1', 'Tess Ford')] }));
    social.setParty({ party: null, incoming: [{ id: 'iv-1', partyId: 'p', person: { id: 'mara vale', displayName: 'Mara Vale' }, expiresAt: 1 }] });
    click(one(byClass(social.views.panel.element, 'cr-soc-request')[0], 'cr-soc-block'));
    assert.equal(dialogs[0].title, 'Block Tess Ford?');
    click(one(byClass(social.views.panel.element, 'cr-soc-invite-row')[0], 'cr-soc-block'));
    assert.equal(dialogs[0].title, 'Block Mara Vale?');
  });

  test('Report offers the five reasons and nothing else, and Send waits for one, with the reason in text', async () => {
    const { social, a, dialogs } = built();
    social.setSocial(snapshot({ friends: [friend('mara vale', 'online')] }));
    const view = social.views.panel.element;
    click(one(view, 'cr-soc-more'));
    click(byClass(view, 'cr-soc-menu-item')[2]);
    const form = dialogs[1];
    assert.equal(form.title, 'Report Mara Vale');
    const radios = all(form.body).filter((n) => n.tagName === 'input');
    assert.deepEqual(radios.map((r) => r.value), ['abusive-name', 'harassment', 'cheating', 'spam', 'other']);
    assert.deepEqual(byClass(form.body, 'cr-soc-reason-text').map((n) => n.textContent), ['Offensive name', 'Harassment', 'Cheating', 'Spam', 'Something else']);
    assert.equal(all(form.body).filter((n) => n.tagName === 'textarea').length, 0, 'no free text');
    const send = byClass(form.actions, 'cr-btn-primary')[0];
    assert.equal(send.getAttribute('aria-disabled'), 'true');
    assert.equal(one(form.body, 'cr-soc-dialog-why').textContent, 'Choose a reason.');
    assert.equal(send.getAttribute('aria-describedby'), one(form.body, 'cr-soc-dialog-why').id);
    click(send);
    await tick();
    assert.equal(a.calls.filter((c) => c[0] === 'report').length, 0, 'nothing is sent without a reason');
    assert.equal(one(form.body, 'cr-soc-dialog-problem').textContent, 'Choose a reason.');
    radios[1].checked = true;
    fire(radios[1], 'change');
    assert.equal(send.getAttribute('aria-disabled'), null);
    assert.equal(one(form.body, 'cr-soc-dialog-why').textContent, '');
    click(send);
    await tick();
    assert.deepEqual(a.calls.at(-1), ['report', 'mara vale', 'harassment']);
    assert.equal(one(form.body, 'cr-soc-dialog-state').textContent, 'Report saved on this device. Local test mode has nobody to send it to.');
    assert.equal(visible(send), false);
    assert.equal(byClass(form.actions, 'cr-btn').find((n) => visible(n)).textContent, 'Close');
  });

  test('online, a report says it was sent; a failed one says why and Send is still there', async () => {
    const { social, a, dialogs } = built({ mode: 'online' });
    social.setSocial(snapshot({ friends: [friend('mara vale', 'online')] }));
    const view = social.views.panel.element;
    click(one(view, 'cr-soc-more'));
    click(byClass(view, 'cr-soc-menu-item')[2]);
    const form = dialogs[1];
    const radios = all(form.body).filter((n) => n.tagName === 'input');
    const send = byClass(form.actions, 'cr-btn-primary')[0];
    radios[3].checked = true;
    fire(radios[3], 'change');
    a.answers.report = fail('RATE_LIMITED');
    click(send);
    await tick();
    assert.equal(one(form.body, 'cr-soc-dialog-problem').textContent, ERRORS.RATE_LIMITED);
    assert.equal(visible(send), true);
    a.answers.report = { ok: true };
    click(send);
    await tick();
    assert.equal(one(form.body, 'cr-soc-dialog-state').textContent, 'Report sent.');
  });
});

describe('the drawer', () => {
  test('closed it is the handle; opening hides the handle, shows the panel, moves focus in, and the link or the click calls it', () => {
    const { social } = built({ open: false });
    social.setTab('gym');
    social.setSocial(snapshot());
    const changes = [];
    social.onOpenChange((open) => changes.push(open));
    assert.equal(social.isOpen, false);
    assert.equal(visible(social.handle), true);
    assert.equal(visible(one(social.gymPanel, 'cr-soc-panel')), false);
    click(social.handle);
    assert.equal(social.isOpen, true);
    assert.equal(visible(social.handle), false);
    assert.equal(visible(one(social.gymPanel, 'cr-soc-panel')), true);
    same(document.activeElement, one(social.gymPanel, 'cr-soc-panel'), 'focus goes into the panel');
    click(one(social.gymPanel, 'cr-soc-close'));
    assert.equal(social.isOpen, false);
    same(document.activeElement, social.handle, 'and back to the handle');
    assert.deepEqual(changes, [true, false]);
  });

  test('Escape closes the drawer only when it is one (narrow), only when open, and only on the Gym tab', () => {
    const wide = built({ narrow: false, open: false });
    wide.social.setTab('gym');
    wide.social.open();
    assert.equal(wide.social.dismissDrawer(), false, 'a panel on a wide screen stays');
    assert.equal(wide.social.isOpen, true);
    parent = document.createElement('div');
    root.append(parent);
    const narrow = built({ narrow: true, open: false });
    narrow.social.setTab('gym');
    assert.equal(narrow.social.dismissDrawer(), false, 'nothing to close');
    narrow.social.open();
    assert.equal(narrow.social.dismissDrawer(), true);
    assert.equal(narrow.social.isOpen, false);
    narrow.social.open();
    narrow.social.setTab('social');
    assert.equal(narrow.social.dismissDrawer(), false, 'the Social tab has no drawer');
    // With the gym panel hidden (another landing) it is not the drawer's to close either.
    narrow.social.setTab('gym');
    narrow.social.gymPanel.hidden = true;
    assert.equal(narrow.social.dismissDrawer(), false);
    assert.equal(narrow.social.isOpen, true);
  });

  test('the Gym tab shows the handle and panel, the Social tab shows its own panel, any other tab shows neither', () => {
    const { social } = built({ open: false });
    social.setTab('gym');
    assert.deepEqual([visible(social.gymPanel), visible(social.tabPanel)], [true, false]);
    social.setTab('social');
    assert.deepEqual([visible(social.gymPanel), visible(social.tabPanel)], [false, true]);
    social.setTab('customize');
    assert.deepEqual([visible(social.gymPanel), visible(social.tabPanel)], [false, false]);
  });

  test('"[+ Add a friend]" opens the panel with the field focused, or goes to the field on the tab', () => {
    const { social } = built({ open: false });
    social.setTab('gym');
    social.openAdd();
    assert.equal(social.isOpen, true);
    same(document.activeElement, social.views.panel.input, 'focus');
    social.setTab('social');
    social.openAdd();
    same(document.activeElement, social.views.tab.input, 'focus');
  });

  test('the panel reports how much of the window it takes, once there is a layout to measure', () => {
    const { social } = built({ open: false });
    social.setTab('gym');
    assert.equal(social.insets(), null, 'closed, it takes nothing');
    assert.equal(social.tabInsets(), null);
    social.open();
    const take = social.insets();
    assert.ok(take && Object.hasOwn(take, 'right'));
  });

  test('while a fight loads every control is off and the handle too', () => {
    const { social } = built({ open: false });
    social.setSocial(snapshot({ friends: [friend('mara', 'online')], incoming: [request('q-1', 'Tess')] }));
    social.setBusy(true);
    assert.equal(social.handle.getAttribute('aria-disabled'), 'true');
    assert.equal(one(social.views.panel.element, 'cr-soc-invite').getAttribute('aria-disabled'), 'true');
    assert.equal(one(social.views.panel.element, 'cr-soc-accept').getAttribute('aria-disabled'), 'true');
    click(social.handle);
    assert.equal(social.isOpen, false, 'a locked handle does not open');
    social.setBusy(false);
    assert.equal(one(social.views.panel.element, 'cr-soc-accept').getAttribute('aria-disabled'), null);
  });
});

// Lobby v2 step V3 (D97): from 1366 px wide the Gym tab keeps the panel open as a column; below that it is a drawer.
describe('the friends column', () => {
  const column = (on = true) => {
    const state = { on };
    return { state, persistent: () => state.on };
  };

  test('where the screen is big enough the panel is drawn without being opened: no handle, no Close button, the room it takes is reported', () => {
    const { state, persistent } = column(true);
    const { social } = built({ open: false, persistent });
    social.setTab('gym');
    social.setSocial(snapshot());
    assert.equal(social.isOpen, true, 'shown');
    assert.equal(social.isColumn, true);
    assert.equal(visible(social.handle), false, 'the handle is not drawn');
    assert.equal(visible(one(social.gymPanel, 'cr-soc-panel')), true);
    assert.equal(social.gymPanel.classList.contains('is-persistent'), true, 'the style sheet drops the Close button on it');
    assert.ok(social.insets(), 'the picture is centred in what is left');
    state.on = false;
    social.setTab('gym');
    assert.equal(social.isOpen, false, 'a smaller window is the drawer again: nothing was opened');
    assert.equal(visible(social.handle), true);
    assert.equal(social.gymPanel.classList.contains('is-persistent'), false);
    assert.equal(social.insets(), null);
  });

  test('with nobody to show the column draws itself small, and with anything in the list it does not (D116)', () => {
    const { persistent } = column(true);
    const { social } = built({ open: false, persistent });
    social.setTab('gym');
    const small = () => social.gymPanel.classList.contains('is-bare') || one(social.gymPanel, 'cr-soc-panel').classList.contains('is-bare');
    assert.equal(small(), false, 'before the first snapshot it keeps the size of the loading rows, it does not jump');
    social.setSocial(snapshot());
    assert.equal(small(), true, 'no friends, no requests, no invites');
    assert.equal(social.views.panel.element.classList.contains('is-bare'), true);
    assert.equal(social.views.tab.element.classList.contains('is-bare'), false, 'the Social tab is never small');
    social.setSocial(snapshot({ friends: [friend('mara', 'online')] }));
    assert.equal(small(), false, 'a friend');
    social.setSocial(snapshot());
    assert.equal(small(), true);
    social.setSocial(snapshot({ incoming: [request('q-1', 'Tess')] }));
    assert.equal(small(), false, 'a friend request');
    social.setSocial(snapshot());
    social.setParty({ party: null, incoming: [{ id: 'iv-1', partyId: 'p', person: { id: 'x', displayName: 'Rook' }, expiresAt: 1 }] });
    assert.equal(small(), false, 'a party invite');
    social.setParty({ party: null, incoming: [] });
    assert.equal(small(), true, 'gone again');
  });

  test('the small column still says everything to a screen reader: the field keeps its description and the empty line is the same words', () => {
    const { persistent } = column(true);
    const { social } = built({ open: false, persistent });
    social.setTab('gym');
    social.setSocial(snapshot());
    const view = social.views.panel.element;
    const input = one(view, 'cr-soc-input');
    const hint = one(view, 'cr-soc-hint');
    assert.match(input.getAttribute('aria-describedby'), new RegExp(hint.id));
    assert.match(hint.textContent, /^3 to 16 letters, numbers, spaces, - or _\./);
    const empty = one(view, 'cr-soc-empty-friends');
    assert.equal(one(empty, 'cr-soc-empty-lead').textContent, 'No friends yet.');
    assert.equal(`${one(empty, 'cr-soc-empty-lead').textContent}${one(empty, 'cr-soc-empty-more').textContent}`, empty.textContent);
  });

  test('with nobody to show the field\'s message line says "No friends yet." and gives it up to a message of the field\'s own', () => {
    const { persistent } = column(true);
    const { social } = built({ open: false, persistent });
    social.setTab('gym');
    const view = social.views.panel.element;
    const idle = () => one(view, 'cr-soc-line-idle').textContent;
    assert.equal(idle(), '', 'not before the first snapshot');
    social.setSocial(snapshot());
    assert.equal(idle(), 'No friends yet.');
    assert.equal(one(social.views.tab.element, 'cr-soc-line-idle').textContent, '', 'the Social tab keeps its paragraph and says nothing here');
    social.setSocial(snapshot({ friends: [friend('mara', 'online')] }));
    assert.equal(idle(), '', 'a friend: the line is empty again');
  });

  test('the style sheet draws the column as a tile in every state, so a friend arriving only grows it downward, and only for the column (D117)', () => {
    const css = readFileSync(new URL('../../src/ui/gym-social.css', import.meta.url), 'utf8');
    // The same head, padding, hint and message line whether or not there is a friend: nothing above the list changes with the data.
    assert.match(css, /\.cr-soc-gym\.is-persistent \.cr-soc-panel \.cr-soc-head \{\s*display: flex;/);
    assert.match(css, /\.cr-soc-gym\.is-persistent \.cr-soc-panel \{\s*gap: var\(--cr-space-1\);\s*padding: var\(--cr-space-2\) var\(--cr-space-3\);/);
    assert.match(css, /\.cr-soc-gym\.is-persistent \.cr-soc-view-panel \.cr-soc-hint \{\s*position: absolute;[^}]*clip: rect\(0 0 0 0\);/);
    assert.match(css, /\.cr-soc-gym\.is-persistent \.cr-soc-view-panel \.cr-soc-lines \{\s*min-height: 1\.3em;/);
    // Only what the empty list says is by state.
    assert.match(css, /\.cr-soc-view-panel\.is-bare \.cr-soc-empty-friends \{\s*display: none;/);
    assert.match(css, /\.cr-soc-gym\.is-persistent \.cr-soc-line-error:not\(:empty\) ~ \.cr-soc-line-idle,\s*\.cr-soc-gym\.is-persistent \.cr-soc-line-note:not\(:empty\) ~ \.cr-soc-line-idle \{\s*display: none;/);
    // Nothing of it applies to the drawer a player opens, or to the Social tab: every selector of it starts with the column.
    for (const rule of css.match(/[^{}]*(?:is-bare|\.cr-soc-view-panel \.cr-soc-(?:hint|lines)|\.cr-soc-panel \.cr-soc-head)[^{}]*\{/g)) {
      assert.match(rule.trim(), /^(\/\*[\s\S]*?\*\/\s*)?\.cr-soc-gym\.is-persistent /, rule.trim().slice(0, 80));
    }
  });

  test('it is the Gym tab\'s panel only: the Social tab has its own and any other tab has none', () => {
    const { persistent } = column(true);
    const { social } = built({ open: false, persistent });
    social.setTab('social');
    assert.deepEqual([visible(social.gymPanel), visible(social.tabPanel)], [false, true]);
    social.setTab('customize');
    assert.deepEqual([visible(social.gymPanel), visible(social.tabPanel)], [false, false]);
    assert.equal(social.insets(), null, 'a hidden panel takes no room');
  });

  test('Escape does not close a column, even on a narrow-width query, and the player\'s own open choice is kept for when it is a drawer', () => {
    const { state, persistent } = column(true);
    const { social } = built({ narrow: true, open: false, persistent });
    social.setTab('gym');
    social.open({ focus: false });
    assert.equal(social.dismissDrawer(), false, 'a column stays');
    assert.equal(social.isOpen, true);
    state.on = false;
    assert.equal(social.dismissDrawer(), true, 'the drawer the player opened closes');
  });

  test('a window that grows into the column\'s size, or out of it, tells the page what is drawn now, and what the player chose is not touched', () => {
    const real = globalThis.matchMedia;
    const listeners = [];
    globalThis.matchMedia = () => ({ matches: false, addEventListener: (type, fn) => { if (type === 'change') listeners.push(fn); } });
    try {
      const { state, persistent } = column(false);
      const { social } = built({ open: false, persistent });
      social.setTab('gym');
      const drawn = [];
      const chosen = [];
      social.onShownChange((value) => drawn.push(value));
      social.onOpenChange((value) => chosen.push(value));
      assert.equal(listeners.length, 1, 'one listener on the query');
      state.on = true;
      listeners[0]();
      assert.deepEqual(drawn, [true]);
      assert.equal(visible(one(social.gymPanel, 'cr-soc-panel')), true);
      state.on = false;
      listeners[0]();
      assert.deepEqual(drawn, [true, false]);
      assert.equal(visible(social.handle), true);
      assert.deepEqual(chosen, [], 'growing the window is not the player opening it: nothing is remembered');
      social.open({ focus: false });
      assert.deepEqual([drawn.at(-1), chosen.at(-1)], [true, true], 'the player\'s own open says both');
    } finally {
      if (real) globalThis.matchMedia = real; else delete globalThis.matchMedia;
    }
  });
});

describe('the Social tab', () => {
  test('every action is a button on the row: Invite, Join, Remove, Block and Report, with no menu', () => {
    const { social } = built();
    social.setSocial(snapshot({ friends: [friend('mara', 'online', { joinable: { kind: 'party', code: 'pt-1' } })] }));
    const row = byClass(social.views.tab.element, 'cr-soc-friend')[0];
    for (const name of ['cr-soc-invite', 'cr-soc-join', 'cr-soc-remove', 'cr-soc-block', 'cr-soc-report']) assert.equal(visible(one(row, name)), true, name);
    assert.equal(byClass(row, 'cr-soc-more').length, 0);
  });

  test('sent requests have Cancel, blocked people have Unblock, and both sections are absent when empty', async () => {
    const { social, a } = built();
    social.setSocial(snapshot());
    assert.equal(visible(one(social.views.tab.element, 'cr-soc-sent')), false);
    assert.equal(visible(one(social.views.tab.element, 'cr-soc-blocked')), false);
    social.setSocial(snapshot({
      outgoing: [{ id: 'q-3', direction: 'out', person: { id: 'lio', displayName: 'Lio Tran' }, sentAt: 1 }], blocked: [{ id: 'zed', displayName: 'Zed Black' }],
    }, 2));
    assert.equal(visible(one(social.views.tab.element, 'cr-soc-sent')), true);
    const cancel = one(social.views.tab.element, 'cr-soc-cancel');
    assert.equal(cancel.getAttribute('aria-label'), 'Cancel the request to Lio Tran');
    click(cancel);
    await tick();
    assert.deepEqual(a.calls.at(-1), ['cancel', 'q-3']);
    click(one(social.views.tab.element, 'cr-soc-unblock'));
    await tick();
    assert.deepEqual(a.calls.at(-1), ['unblock', 'zed']);
    assert.equal(byClass(social.views.panel.element, 'cr-soc-sent-row').length, 0, 'the gym panel does not list them');
  });

  test('party invites that came in are listed at the top of both views, with Join, Decline and Block', async () => {
    const { social, a } = built();
    social.setSocial(snapshot());
    social.setParty({ party: null, incoming: [{ id: 'iv-1', partyId: 'pt-9', person: { id: 'mara vale', displayName: 'Mara Vale' }, expiresAt: 9 }] });
    for (const view of [social.views.panel, social.views.tab]) {
      assert.equal(visible(one(view.element, 'cr-soc-invites')), true);
      assert.equal(byClass(view.element, 'cr-soc-invite-row').length, 1);
    }
    click(one(byClass(social.views.tab.element, 'cr-soc-invite-row')[0], 'cr-soc-accept'));
    await tick();
    assert.deepEqual(a.calls.at(-1), ['acceptInvite', 'iv-1']);
    click(one(byClass(social.views.panel.element, 'cr-soc-invite-row')[0], 'cr-soc-decline'));
    await tick();
    assert.deepEqual(a.calls.at(-1), ['declineInvite', 'iv-1']);
    social.setParty({ party: null, incoming: [] });
    assert.equal(visible(one(social.views.tab.element, 'cr-soc-invites')), false);
  });

  test('Up and Down move between rows, to the same button in the next', () => {
    const { social } = built();
    social.setTab('social');
    social.setSocial(snapshot({ friends: [friend('mara', 'online'), friend('rook', 'online')] }));
    const [first, second] = byClass(social.views.tab.element, 'cr-soc-friend');
    const block = one(first, 'cr-soc-block');
    block.focus();
    const prevented = [];
    fire(block, 'keydown', { key: 'ArrowDown', preventDefault() { prevented.push(1); } });
    same(document.activeElement, one(second, 'cr-soc-block'), 'focus');
    fire(document.activeElement, 'keydown', { key: 'ArrowUp' });
    same(document.activeElement, block, 'focus');
  });
});

// ---- The party ----

function partyBuilt() {
  const a = actions();
  const asks = [];
  const ui = createGymParty({ actions: a.api, ask: { block: (person, returnTo) => asks.push(['block', person, returnTo]), report: (person, returnTo) => asks.push(['report', person, returnTo]) } });
  parent.append(ui.element, ui.tabRow);
  ui.set({
    self: { id: 'kai', displayName: 'Kai' }, friends: [friend('mara vale', 'online'), friend('rook ames', 'offline')], roster: ROSTER, inRoom: false,
  });
  return {
    ui, a, asks,
  };
}

describe('the party slots', () => {
  const state = (ui, name) => {
    const slots = ui.element;
    return {
      you: byClass(slots, 'cr-party-you')[0],
      ready: byClass(slots, 'cr-party-ready')[0],
      empty: one(slots, 'cr-party-empty'),
      invited: one(slots, 'cr-party-invited'),
      member: one(slots, 'cr-party-member'),
      more: one(slots, 'cr-party-more'),
      name,
    };
  };

  test('alone: your name, then [+ Invite]; no Ready toggle, no menu, nothing dead', () => {
    const { ui } = partyBuilt();
    const slots = state(ui);
    assert.equal(one(slots.you, 'cr-party-long').textContent, 'Kai (you)');
    assert.equal(one(slots.you, 'cr-party-short').textContent, 'You', 'a phone shows the short form (gym-social.css), so the label stays on one line');
    assert.equal(visible(slots.empty), true);
    assert.equal(one(slots.empty, 'cr-party-long').textContent, '[+ Invite]');
    assert.equal(one(slots.empty, 'cr-party-short').textContent, '+ Invite');
    assert.equal(visible(slots.ready), false);
    assert.equal(visible(slots.invited), false);
    assert.equal(visible(slots.member), false);
    assert.equal(visible(one(ui.element, 'cr-party-more-box')), false);
  });

  test('the two drawings of the party say the same thing', () => {
    const { ui } = partyBuilt();
    ui.set({ party: party([member('kai', 0, { ready: true }), member('rook ames', 1, { fighter: BLUE })]) });
    const words = (node) => byClass(node, 'cr-party-state').filter(visible).map((n) => n.textContent);
    assert.deepEqual(words(ui.element), words(ui.tabRow));
    assert.ok(words(ui.element).includes('Ready'));
  });

  test('[+ Invite] opens a picker of the friends who can be invited; picking one invites', async () => {
    const { ui, a } = partyBuilt();
    const empty = one(ui.element, 'cr-party-empty');
    click(empty);
    const picker = one(ui.element, 'cr-party-picker');
    assert.equal(visible(picker), true);
    assert.equal(empty.getAttribute('aria-expanded'), 'true');
    const picks = byClass(picker, 'cr-party-pick');
    assert.deepEqual(picks.map((p) => p.textContent), ['Mara Vale'], 'the offline friend is not offered');
    assert.equal(picks[0].getAttribute('aria-label'), 'Invite Mara Vale');
    assert.equal(visible(one(picker, 'cr-party-picker-none')), false);
    click(picks[0]);
    await tick();
    assert.deepEqual(a.calls.at(-1), ['invite', 'mara vale']);
    assert.equal(visible(picker), false);
  });

  test('with nobody online the picker says why, in text', () => {
    const { ui } = partyBuilt();
    ui.set({ friends: [friend('rook ames', 'offline')] });
    click(one(ui.element, 'cr-party-empty'));
    const none = one(ui.element, 'cr-party-picker-none');
    assert.equal(visible(none), true);
    assert.equal(none.textContent, 'Nobody is online. Friends appear here when they come online.');
  });

  test('with no friends at all the slot reads [+ Add a friend] and goes to the add field', () => {
    const { ui, a } = partyBuilt();
    ui.set({ friends: [] });
    const empty = one(ui.element, 'cr-party-empty');
    assert.equal(one(empty, 'cr-party-long').textContent, '[+ Add a friend]');
    assert.equal(one(empty, 'cr-party-short').textContent, '+ Friend');
    click(empty);
    assert.deepEqual(a.calls.at(-1), ['addFriend']);
    assert.equal(visible(one(ui.element, 'cr-party-picker')), false);
  });

  test('Escape closes the picker (the second step) and says so', () => {
    const { ui } = partyBuilt();
    click(one(ui.element, 'cr-party-empty'));
    assert.equal(ui.dismiss(), true);
    assert.equal(visible(one(ui.element, 'cr-party-picker')), false);
    assert.equal(ui.dismiss(), false);
  });

  test('a waiting invite shows "Invited Mara Vale" with Cancel, which takes it back', async () => {
    const { ui, a } = partyBuilt();
    ui.set({ party: party([member('kai', 0)], { invites: [{ id: 'iv-1', partyId: 'pt-1', person: { id: 'mara vale', displayName: 'Mara Vale' }, expiresAt: 5 }] }) });
    const invited = one(ui.element, 'cr-party-invited');
    assert.equal(visible(invited), true);
    assert.equal(invited.tagName, 'button', 'the whole chip is the button, a 44 px target');
    assert.equal(one(invited, 'cr-party-name').textContent, 'Invited Mara Vale');
    assert.equal(one(invited, 'cr-party-state').textContent, 'Cancel', 'what pressing it does is in words');
    assert.equal(invited.getAttribute('aria-label'), 'Invited Mara Vale, waiting. Cancel the invite.');
    assert.equal(visible(one(ui.element, 'cr-party-empty')), false);
    click(invited);
    await tick();
    assert.deepEqual(a.calls.at(-1), ['cancelInvite', 'iv-1']);
  });

  test('a partner: names, presence, Ready as words; the Ready toggle is pressed, and a press asks for the opposite', async () => {
    const { ui, a } = partyBuilt();
    ui.set({ party: party([member('kai', 0), member('rook ames', 1, { ready: true, fighter: BLUE })]) });
    const toggle = one(ui.element, 'cr-party-ready');
    assert.equal(visible(toggle), true);
    assert.equal(toggle.getAttribute('aria-pressed'), 'false');
    assert.equal(one(toggle, 'cr-party-state').textContent, 'Not ready');
    const partner = one(ui.element, 'cr-party-member');
    assert.equal(one(partner, 'cr-party-name').textContent, 'Rook Ames');
    assert.equal(one(partner, 'cr-party-state').textContent, 'Ready', 'a partner who is just online is Ready or Not ready; the presence is said when it is something else');
    ui.set({ party: party([member('kai', 0), member('rook ames', 1, { ready: false, presence: 'lobby', fighter: BLUE })]) });
    assert.equal(one(one(ui.element, 'cr-party-member'), 'cr-party-state').textContent, 'In lobby, not ready');
    click(toggle);
    await tick();
    assert.deepEqual(a.calls.at(-1), ['setReady', true]);
    ui.set({ party: party([member('kai', 0, { ready: true }), member('rook ames', 1)]) });
    assert.equal(toggle.getAttribute('aria-pressed'), 'true');
    click(toggle);
    await tick();
    assert.deepEqual(a.calls.at(-1), ['setReady', false]);
  });

  test('a look that did not load is said in the slot, and the party menu has the emotes, Kick for the host, and Leave', async () => {
    const { ui, a } = partyBuilt();
    ui.set({ party: party([member('kai', 0), member('rook ames', 1)]) });
    assert.match(one(ui.element, 'cr-party-member').children.find((c) => c.classList?.contains('cr-party-state')).textContent, /Look not loaded/);
    const more = one(ui.element, 'cr-party-more');
    const menu = one(ui.element, 'cr-party-menu');
    assert.equal(visible(menu), false);
    click(more);
    assert.equal(visible(menu), true);
    const items = byClass(menu, 'cr-party-menu-item').filter(visible);
    assert.deepEqual(items.map((i) => i.textContent), ['Taunt', 'Fist pump', 'Chest thump', 'Battle cry', 'Kick Rook Ames', 'Report Rook Ames', 'Block Rook Ames', 'Leave party']);
    click(items[2]);
    await tick();
    assert.deepEqual(a.calls.at(-1), ['emote', 'thump']);
    click(more);
    click(byClass(menu, 'cr-party-menu-item').find((i) => i.textContent === 'Kick Rook Ames'));
    await tick();
    assert.deepEqual(a.calls.at(-1), ['kick', 'rook ames']);
    click(more);
    click(byClass(menu, 'cr-party-menu-item').find((i) => i.textContent === 'Leave party'));
    await tick();
    assert.deepEqual(a.calls.at(-1), ['leave']);
  });

  test('Report and Block are on the partner in the party menu, and ask first with the menu button to come back to', () => {
    const { ui, asks } = partyBuilt();
    ui.set({ party: party([member('kai', 0), member('rook ames', 1, { fighter: BLUE })]) });
    const menu = one(ui.element, 'cr-party-menu');
    const more = one(ui.element, 'cr-party-more');
    click(more);
    click(one(menu, 'cr-party-report'));
    same(asks.at(-1)[2], more, 'the report form gives focus back to the menu button');
    assert.deepEqual(asks.at(-1).slice(0, 2), ['report', { id: 'rook ames', displayName: 'Rook Ames' }]);
    click(more);
    click(one(menu, 'cr-party-block'));
    assert.deepEqual(asks.at(-1).slice(0, 2), ['block', { id: 'rook ames', displayName: 'Rook Ames' }]);
    assert.equal(visible(menu), false, 'the menu closes first');
  });

  test('a guest has no Kick', () => {
    const { ui } = partyBuilt();
    ui.set({ self: { id: 'rook ames', displayName: 'Rook Ames' }, party: party([member('kai', 0), member('rook ames', 1)]) });
    const menu = one(ui.element, 'cr-party-menu');
    const kick = one(menu, 'cr-party-kick');
    assert.equal(visible(kick), false);
    assert.equal(visible(one(ui.tabRow, 'cr-party-kick-row')), false);
    assert.equal(visible(one(ui.tabRow, 'cr-party-leave-row')), true, 'Leave is a button on the Social tab');
  });

  test('on the Social tab Leave and Kick are plain buttons under the slots', async () => {
    const { ui, a } = partyBuilt();
    ui.set({ party: party([member('kai', 0), member('rook ames', 1)]) });
    click(one(ui.tabRow, 'cr-party-leave-row'));
    await tick();
    assert.deepEqual(a.calls.at(-1), ['leave']);
    click(one(ui.tabRow, 'cr-party-kick-row'));
    await tick();
    assert.deepEqual(a.calls.at(-1), ['kick', 'rook ames']);
    ui.set({ party: null });
    assert.equal(visible(one(ui.tabRow, 'cr-party-leave-row')), false, 'no party, no Leave');
  });

  test('the host started a room: the guest\'s slot says so and has Join, which joins; the failure stays in words', async () => {
    const { ui, a } = partyBuilt();
    ui.set({ self: { id: 'kai', displayName: 'Kai' }, party: party([member('rook ames', 0), member('kai', 1)], { roomCode: 'ABC234', status: 'room' }) });
    assert.equal(visible(one(ui.element, 'cr-party-member')), false, 'the plain chip gives way to the Join chip');
    const join = one(ui.element, 'cr-party-room');
    assert.equal(join.tagName, 'button', 'the whole chip is Join');
    assert.equal(one(join, 'cr-party-name').textContent, 'Rook Ames started a room');
    assert.equal(one(join, 'cr-party-state').textContent, 'Join');
    assert.equal(visible(join), true);
    a.answers.joinRoom = fail('ROOM_FULL');
    click(join);
    await tick();
    assert.deepEqual(a.calls.at(-1), ['joinRoom', 'ABC234']);
    assert.equal(one(ui.element, 'cr-party-line').textContent, ERRORS.ROOM_FULL);
    assert.equal(visible(join), true, 'Join stays so she can try again');
    ui.set({ inRoom: true });
    assert.equal(visible(join), false, 'in the room, there is nothing to join');
  });

  test('a received invite stands apart with Join, Decline and Block; Join accepts', async () => {
    const { ui, a, asks } = partyBuilt();
    ui.set({ incoming: [{ id: 'iv-7', partyId: 'pt-7', person: { id: 'sam okoye', displayName: 'Sam Okoye' }, expiresAt: 9 }] });
    const row = one(ui.element, 'cr-party-invite');
    assert.equal(visible(one(ui.element, 'cr-party-invites')), true);
    assert.equal(one(row, 'cr-party-name').textContent, 'Sam Okoye');
    click(one(row, 'cr-party-invite-join'));
    await tick();
    assert.deepEqual(a.calls.at(-1), ['acceptInvite', 'iv-7']);
    click(one(row, 'cr-party-invite-decline'));
    await tick();
    assert.deepEqual(a.calls.at(-1), ['declineInvite', 'iv-7']);
    click(one(row, 'cr-party-invite-block'));
    assert.deepEqual(asks.at(-1).slice(0, 2), ['block', { id: 'sam okoye', displayName: 'Sam Okoye' }]);
    ui.set({ incoming: [] });
    assert.equal(visible(one(ui.element, 'cr-party-invites')), false);
  });

  test('what failed is said above the slots in the service\'s words and goes by itself', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const { ui, a } = partyBuilt();
      a.answers.invite = fail('PARTY_FULL');
      click(one(ui.element, 'cr-party-empty'));
      click(byClass(ui.element, 'cr-party-pick')[0]);
      await tick();
      const line = one(ui.element, 'cr-party-line');
      assert.equal(line.textContent, ERRORS.PARTY_FULL);
      assert.equal(visible(line), true);
      assert.equal(line.getAttribute('role'), 'alert');
      mock.timers.tick(9000);
      assert.equal(visible(line), false);
    } finally {
      mock.timers.reset();
    }
  });

  test('while a fight loads every slot control is off, and a popup that was open closes', () => {
    const { ui } = partyBuilt();
    ui.set({ party: party([member('kai', 0), member('rook ames', 1, { fighter: BLUE })]) });
    click(one(ui.element, 'cr-party-more'));
    ui.setBusy(true);
    assert.equal(visible(one(ui.element, 'cr-party-menu')), false);
    assert.equal(one(ui.element, 'cr-party-ready').getAttribute('aria-disabled'), 'true');
    ui.setBusy(false);
    assert.equal(one(ui.element, 'cr-party-ready').getAttribute('aria-disabled'), null);
  });
});
