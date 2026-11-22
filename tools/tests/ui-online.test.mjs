// The online hub (src/ui/online.js) built in a fake page and written out as text for each state a player can reach,
// compared with tools/tests/snapshots/ui-online.txt. See ui-home.test.mjs for what these snapshots are for.
// Run `UPDATE_SNAPSHOTS=1 node --test tools/tests/ui-online.test.mjs` only for a change to the hub that is meant.

import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  describeFocus, findByClass, fire, installFakeDom, restoreDom, serializeTree,
} from './fake-dom.mjs';
import { createSnapshots } from './snapshot.mjs';

let root;
let createOnlineHub;
let parent;
const snaps = createSnapshots('ui-online');

before(async () => {
  root = installFakeDom();
  ({ createOnlineHub } = await import('../../src/ui/online.js'));
});
after(() => {
  snaps.finish();
  restoreDom();
});
beforeEach(() => {
  parent = document.createElement('div');
  root.append(parent);
  document.activeElement = root;
});

const look = (state, within) => {
  const node = within ? findByClass(parent, within) : parent;
  assert.ok(node, `no element with class ${within}`);
  snaps.check(state, `${describeFocus()}\n${serializeTree(node)}`);
};
const input = () => findByClass(parent, 'cr-online-input');
const form = () => findByClass(parent, 'cr-online-join');
const buttonText = (text) => {
  const hit = [];
  (function walk(n) { if (n.tagName === 'button' && n.textContent === text) hit.push(n); n.children.forEach(walk); })(parent);
  assert.equal(hit.length, 1, `one button "${text}"`);
  return hit[0];
};
const type = (value) => {
  input().value = value;
  fire(input(), 'input');
};

describe('online hub, looks', () => {
  test('hidden, then shown', () => {
    const hub = createOnlineHub(parent);
    look('hidden');
    hub.show();
    look('shown');
  });

  test('name and connection line', () => {
    const hub = createOnlineHub(parent);
    hub.setIdentity({ displayName: ' Kai ' });
    hub.setStatus({ kind: 'local', text: 'Local test mode: rooms work between tabs on this device' });
    hub.show();
    look('named with status');
    hub.setIdentity({});
    look('name cleared', 'cr-online-head');
  });

  test('connection line, every kind and the odd ones', () => {
    const hub = createOnlineHub(parent);
    hub.show();
    for (const kind of ['local', 'online', 'connecting', 'offline', 'error']) {
      hub.setStatus({ kind, text: `Line for ${kind}` });
      look(`status ${kind}`, 'cr-online-footer');
    }
    hub.setStatus({ kind: 'online', text: '' });
    look('status word only', 'cr-online-footer');
    hub.setStatus({ kind: 'nonsense', text: 'Only the text' });
    look('status unknown kind with text', 'cr-online-footer');
    hub.setStatus({ kind: 'nonsense', text: '' });
    look('status unknown kind no text', 'cr-online-footer');
    hub.setStatus();
    look('status reset', 'cr-online-footer');
  });

  test('busy creating, busy joining, free again', () => {
    const hub = createOnlineHub(parent);
    hub.show();
    hub.setBusy('create', 'Creating room...');
    look('busy create', 'cr-online-private');
    hub.setBusy('join', 'Joining...');
    look('busy join', 'cr-online-private');
    hub.setBusy('create');
    look('busy create no label', 'cr-online-private');
    hub.setBusy('something else');
    look('busy unknown action', 'cr-online-private');
    hub.setBusy(null);
    look('busy over', 'cr-online-private');
  });

  test('service error, then cleared', () => {
    const hub = createOnlineHub(parent);
    hub.show();
    hub.setError('No room uses that code. Check it and try again.');
    look('error', 'cr-online-column');
    hub.setError('');
    look('error cleared', 'cr-online-column');
  });

  test('a code from an invite link goes in the field and Join gets focus', () => {
    const hub = createOnlineHub(parent);
    hub.show();
    hub.setError('Old problem.');
    hub.prefillCode('hkx4m7');
    look('prefilled');
    hub.prefillCode('?room=abc234');
    look('prefilled from link text', 'cr-online-private');
    hub.prefillCode('zz');
    look('prefilled nonsense', 'cr-online-private');
  });

  test('typing a code shows capitals, typing a link leaves its letters', () => {
    const hub = createOnlineHub(parent);
    hub.show();
    type('abc234');
    look('typed code', 'cr-online-private');
    type('https://example.test/?room=abc');
    look('typed link', 'cr-online-private');
  });

  test('a bad code in the field, empty and mistyped, and the error going on typing', () => {
    const hub = createOnlineHub(parent);
    hub.show();
    form().requestSubmit();
    look('submit empty', 'cr-online-private');
    type('HKX');
    form().requestSubmit();
    look('submit bad code', 'cr-online-private');
    type('HKX4');
    look('error clears on typing', 'cr-online-private');
  });

  test('hiding while busy frees the form', () => {
    const hub = createOnlineHub(parent);
    hub.show();
    hub.setBusy('join', 'Joining...');
    hub.hide();
    look('hidden while busy', 'cr-online-private');
  });

  test('show() puts focus on the button given when it is inside the hub', () => {
    const hub = createOnlineHub(parent);
    hub.show(buttonText('Back'));
    look('focus on back', 'cr-online-footer');
    hub.hide();
    hub.show(document.createElement('button'));
    look('focus on a stranger falls back', 'cr-online-private');
  });

  test('ids are unique across two hubs', () => {
    createOnlineHub(parent);
    createOnlineHub(parent);
    const ids = [];
    (function walk(n) { if (n.id) ids.push(n.id); n.children.forEach(walk); })(parent);
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(ids.length >= 8);
  });
});

describe('online hub, behaviour', () => {
  test('Create room reports its button, and is ignored while hidden or busy', () => {
    const hub = createOnlineHub(parent);
    const seen = [];
    hub.onCreate((node) => seen.push(node.textContent));
    buttonText('Create room').click();
    assert.deepEqual(seen, [], 'hidden');
    hub.show();
    buttonText('Create room').click();
    hub.setBusy('create', 'Creating room...');
    buttonText('Creating room...').click();
    assert.deepEqual(seen, ['Create room']);
  });

  test('a good code or a whole invite link is joined as the clean code', () => {
    const hub = createOnlineHub(parent);
    hub.show();
    const joined = [];
    hub.onJoin((code) => joined.push(code));
    type('abc346');
    form().requestSubmit();
    type('https://example.test/play?room=hkx4m7');
    form().requestSubmit();
    assert.deepEqual(joined, ['ABC346', 'HKX4M7']);
    assert.equal(input().value, 'HKX4M7', 'a pasted link turns into the code that is joined');
  });

  test('callbacks may come in the options, and a listener can be removed', () => {
    const calls = [];
    const hub = createOnlineHub(parent, { onCreate: () => calls.push('create'), onBack: () => calls.push('back') });
    hub.show();
    const off = hub.onBack(() => calls.push('extra'));
    buttonText('Back').click();
    off();
    buttonText('Back').click();
    hub.back();
    assert.deepEqual(calls, ['back', 'extra', 'back', 'back']);
  });

  test('Back and Escape are locked while a request is busy', () => {
    const hub = createOnlineHub(parent);
    hub.show();
    let count = 0;
    hub.onBack(() => { count += 1; });
    hub.setBusy('join', 'Joining...');
    buttonText('Back').click();
    hub.back();
    assert.equal(count, 0);
    hub.setBusy(null);
    hub.back();
    assert.equal(count, 1);
  });

  test('typing in the field does not reach the page, and a tap does not either', () => {
    createOnlineHub(parent).show();
    const outside = [];
    parent.addEventListener('keydown', (e) => outside.push(`key ${e.key}`));
    parent.addEventListener('pointerdown', () => outside.push('pointer'));
    fire(input(), 'keydown', { key: 'a' });
    fire(input(), 'keydown', { key: 'Escape' });
    fire(buttonText('Back'), 'keydown', { key: 'a' });
    fire(buttonText('Back'), 'pointerdown');
    assert.deepEqual(outside, ['key Escape', 'key a']);
  });
});
