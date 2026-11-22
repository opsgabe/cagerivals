// What the Gym must never do with other people's words (spec 7.8): a friend's name is user content and is only ever text; the
// only messages one player can send another are the four emotes; the only text fields are the friend-name field and the
// room code. This is a scan of the source, so a later change that breaks a rule fails here and not in a player's eyes, plus
// the name cases: what a display name can and cannot hold, and what the service does with a name that tries.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

import { checkDisplayName } from '../../src/services/contract.js';
import { createEnv } from './fake-env.mjs';

const SRC = new URL('../../src/', import.meta.url);
const read = (path) => readFileSync(new URL(path, SRC), 'utf8');

// Comments say what a rule is, so they are taken out before a scan: only code can break it.
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/([^:'"`])\/\/.*$/gm, '$1');

const gymFiles = readdirSync(new URL('ui/', SRC)).filter((name) => /^gym.*\.js$/.test(name) || name === 'name-dialog.js' || name === 'social-model.js');
const socialFiles = ['ui/gym-social.js', 'ui/gym-party.js', 'ui/social-model.js', 'shell/gym-social-shell.js'];
const serviceFiles = ['services/fake/presence.js', 'services/fake/social.js', 'services/fake/party.js'];

describe('source scan: nothing a name says becomes markup', () => {
  test('the files of the gym never use innerHTML, insertAdjacentHTML or outerHTML', () => {
    assert.ok(gymFiles.includes('gym-social.js') && gymFiles.includes('gym-party.js') && gymFiles.includes('name-dialog.js'), `scanned: ${gymFiles.join(', ')}`);
    for (const file of gymFiles) {
      const text = code(read(`ui/${file}`));
      assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML/.test(text), `${file} sets markup`);
    }
  });

  test('nor does anything in src outside the vendored libraries and the arena\'s own painting', () => {
    const walk = (dir, out = []) => {
      for (const entry of readdirSync(new URL(dir, SRC), { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (entry.name !== 'vendor') walk(`${dir}${entry.name}/`, out);
        } else if (entry.name.endsWith('.js')) out.push(`${dir}${entry.name}`);
      }
      return out;
    };
    const offenders = walk('').filter((file) => /innerHTML|insertAdjacentHTML|outerHTML|document\.write\b|\beval\(|new Function\(/.test(code(read(file))));
    assert.deepEqual(offenders, []);
  });

  test('the social screens set a name only through kit.js el() (textContent), never with an assignment that reads markup', () => {
    for (const file of socialFiles.slice(0, 2)) {
      const text = code(read(file));
      assert.ok(!/\.(innerText|outerText)\s*=/.test(text), `${file}: innerText`);
      assert.ok(!/\bcreateContextualFragment|DOMParser|\.append\(\s*`/.test(text), `${file}: builds markup`);
      assert.ok(/from '\.\/kit\.js'/.test(text), `${file} builds its elements with kit.js`);
    }
  });

  test('a name is drawn as its own isolated run, cut and never wider than its row (CSS)', () => {
    const css = read('ui/gym-social.css');
    const rule = /\.cr-soc-name,\s*\.cr-party-name\s*\{([^}]*)\}/.exec(css);
    assert.ok(rule, 'the name rule exists');
    assert.match(rule[1], /unicode-bidi:\s*isolate/);
    assert.match(rule[1], /text-overflow:\s*ellipsis/);
    assert.match(rule[1], /overflow-wrap:\s*anywhere/);
    assert.match(rule[1], /white-space:\s*nowrap/);
    const js = code(read('ui/gym-social.js')) + code(read('ui/gym-party.js'));
    assert.ok(/setAttribute\('dir', 'auto'\)/.test(js), 'dir="auto" on every name');
  });
});

describe('source scan: no chat', () => {
  test('the only text fields are the friend-name field and the room code', () => {
    for (const file of socialFiles) {
      const text = code(read(file));
      assert.ok(!/textarea|contenteditable|contentEditable/i.test(text), `${file}: a free text control`);
    }
    // One text input in the social screens, and it is the friend's name.
    const social = code(read('ui/gym-social.js'));
    assert.equal((social.match(/\.type = 'text'/g) ?? []).length, 1);
    assert.ok(/name = 'friendName'/.test(social));
    // The report form is radio buttons.
    assert.equal((social.match(/\.type = 'radio'/g) ?? []).length, 1);
    // The party has no text input at all.
    assert.ok(!/\.type = 'text'/.test(code(read('ui/gym-party.js'))));
  });

  test('the words "chat" and "message" are not in the social code, and there are exactly four emotes', () => {
    for (const file of [...socialFiles, ...serviceFiles]) {
      assert.ok(!/\bchat\b/i.test(code(read(file))), `${file} mentions chat`);
    }
    const model = code(read('ui/social-model.js'));
    const emotes = /export const EMOTES = Object\.freeze\(\[([\s\S]*?)\]\)/.exec(model);
    assert.equal((emotes[1].match(/id:/g) ?? []).length, 4);
    const party = code(read('services/fake/party.js'));
    assert.match(party, /EMOTE_IDS = Object\.freeze\(\['taunt', 'pump', 'thump', 'battlecry'\]\)/);
  });

  test('what one tab can send another is a fixed list of message types, and none carries a text field', () => {
    const allowed = new Set(['here', 'who', 'bye', 'rpc', 'rpc-reply', 'social-dirty', 'party', 'party-gone', 'invite-cancel', 'invite-declined']);
    const seen = new Set();
    for (const file of serviceFiles) {
      const text = code(read(file));
      for (const match of text.matchAll(/post\(\s*\{\s*type:\s*'([a-z-]+)'([^}]*)\}/g)) {
        seen.add(match[1]);
        assert.ok(allowed.has(match[1]), `${file} sends an unlisted message: ${match[1]}`);
        assert.ok(!/\b(text|chat|note|comment|body)\s*:/.test(match[2]), `${file}: ${match[1]} carries free text`);
      }
    }
    for (const type of ['here', 'who', 'bye', 'social-dirty', 'party', 'party-gone', 'invite-declined']) assert.ok(seen.has(type), `${type} is sent somewhere`);
  });

  test('every control that sends something to a person takes its value from a list: reasons, emotes, friends', () => {
    const social = code(read('ui/gym-social.js'));
    // report(personId, reason) is only ever called with a chosen reason id.
    assert.ok(/actions\.report\(person\.id, chosen\)/.test(social));
    const reasons = code(read('services/fake/social.js'));
    assert.match(reasons, /REPORT_REASONS = Object\.freeze\(\['abusive-name', 'harassment', 'cheating', 'spam', 'other'\]\)/);
  });
});

describe('source scan: block and report are on every entry', () => {
  test('a friend row has Block and Report (the menu or buttons), a request row and an invite row have Block, in every view', () => {
    const text = code(read('ui/gym-social.js'));
    assert.ok(/\['block', 'Block'\], \['report', 'Report'\]/.test(text), 'the menu of a friend');
    assert.ok(/row\.block = labelled\('cr-soc-block', 'Block'\);\s*row\.report = labelled\('cr-soc-report', 'Report'\)/.test(text), 'the buttons of a friend on the tab');
    // makeRequest and makeInvite each build a Block button.
    const request = /function makeRequest[\s\S]*?\n  }\n/.exec(text)[0];
    const invite = /function makeInvite[\s\S]*?\n  }\n/.exec(text)[0];
    assert.ok(/'Block'/.test(request) && /ask\.block/.test(request));
    assert.ok(/'Block'/.test(invite) && /ask\.block/.test(invite));
    const partyCode = code(read('ui/gym-party.js'));
    assert.ok(/cr-party-invite-block/.test(partyCode), 'the invite toast under the fighter');
    assert.ok(/cr-party-block/.test(partyCode) && /cr-party-report/.test(partyCode), 'Block and Report on the party member, in the party menu');
  });
});

describe('what a display name can hold', () => {
  const refused = [
    ['markup', '<b>Kai</b>'], ['a script', '<script>x</script>'], ['an ampersand', 'Kai&Co'], ['a quote', 'Kai"s'], ['a backtick', 'Kai`s'],
    ['a right to left override', 'Kai‮evil'], ['a left to right mark', 'Kai‎ab'], ['a bidi isolate', 'Kai⁦ab'], ['a zero width space', 'Kai​ab'],
    ['a zero width joiner', 'Ka‍i'], ['a combining accent', 'Kaíb'], ['a control character', 'Kai\u0007b'], ['a null', 'Kai\u0000b'],
    ['an emoji', 'Kai \u{1F600}'], ['a slash', 'Kai/Storm'], ['a dot', 'Kai.Storm'], ['too short', 'ab'], ['too long', 'x'.repeat(17)], ['nothing', ''], ['only spaces', '   '],
    ['a number', 42], ['null', null], ['an object', { toString: () => 'Kai Storm' }],
  ];
  for (const [what, name] of refused) {
    test(`${what} is refused`, () => assert.equal(checkDisplayName(name), null));
  }

  test('what is allowed: letters of any script, numbers, spaces, dash and underscore, cleaned of extra spaces', () => {
    assert.equal(checkDisplayName('Zoë_99-x'), 'Zoë_99-x');
    assert.equal(checkDisplayName('  Kai \n\t Storm '), 'Kai Storm', 'a line break is a space, not a line break');
    assert.equal(checkDisplayName('Кай'), 'Кай');
    assert.equal(checkDisplayName('שלום'), 'שלום', 'a right to left name is allowed, and drawn as its own run');
  });

  test('a look-alike name is a different person, which is what Block and the "Offensive name" report are for', () => {
    assert.notEqual(checkDisplayName('Rook'), checkDisplayName('Rооk'), 'a Cyrillic o is not an o');
  });

  test('the service refuses every one of them at add, before anything is stored', async () => {
    const env = createEnv();
    const tab = env.tab('kai');
    await env.flush();
    await tab.service.identity.setDisplayName('Kai Storm');
    for (const [, name] of refused.slice(0, 20)) {
      const result = await tab.service.social.add(name);
      assert.equal(result.ok, false);
      assert.equal(result.error.code, 'INVALID_NAME');
    }
    const keys = [...env.local.map.keys()].filter((key) => key.startsWith('cage-rivals.social.'));
    assert.deepEqual(keys, [], 'nothing was written');
    env.disposeAll();
  });

  test('the same rules hold for the name of the player, so a bad name never becomes a friend\'s name', async () => {
    const env = createEnv();
    const tab = env.tab('kai');
    await env.flush();
    const result = await tab.service.identity.setDisplayName('Kai‮evil');
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'INVALID_NAME');
    env.disposeAll();
  });
});
