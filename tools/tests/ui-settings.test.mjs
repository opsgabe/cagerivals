// The Settings dialog (src/ui/settings.js), built in a fake page and not opened: the Text size row of the Gym Hub work
// (three choices, one pressed, a change reaches the page at once, Restore defaults path leaves it alone here) and the
// game version that moved into the dialog from the gym's top bar.

import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { fire, installFakeDom, restoreDom } from './fake-dom.mjs';

let root;
let createSettings;
let DEFAULT_PREFERENCES;
let parent;

before(async () => {
  root = installFakeDom();
  ({ createSettings } = await import('../../src/ui/settings.js'));
  ({ DEFAULT_PREFERENCES } = await import('../../src/ui/preferences.js'));
});
after(() => restoreDom());
beforeEach(() => {
  parent = document.createElement('div');
  root.append(parent);
});

const all = (node = parent, out = []) => { out.push(node); node.children.forEach((c) => all(c, out)); return out; };
const rowFor = (label) => all().find((n) => n.classList?.contains('cr-setting') && n.textContent.startsWith(label));
const optionsOf = (row) => all(row).filter((n) => n.classList?.contains('cr-segment-option'));

describe('text size row', () => {
  test('is there, in the Interface section before HUD size, with Normal, Large and Larger', () => {
    createSettings(parent, { preferences: DEFAULT_PREFERENCES });
    const row = rowFor('Text size');
    assert.ok(row, 'a Text size row');
    assert.deepEqual(optionsOf(row).map((n) => n.textContent), ['Normal', 'Large', 'Larger']);
    const rows = all().filter((n) => n.classList?.contains('cr-setting')).map((n) => n.children[0].children[0].textContent);
    assert.ok(rows.indexOf('Text size') < rows.indexOf('HUD size'), rows.join(', '));
    assert.ok(rows.indexOf('HUD size') < rows.indexOf('Reduce motion'));
  });

  test('exactly the saved choice is pressed, and the hint says what the setting does', () => {
    createSettings(parent, { preferences: { ...DEFAULT_PREFERENCES, textSize: 'large' } });
    const row = rowFor('Text size');
    assert.deepEqual(optionsOf(row).map((n) => n.getAttribute('aria-pressed')), ['false', 'true', 'false']);
    assert.match(row.textContent, /Size of the writing/);
  });

  test('a press reports the whole new set of choices right away and moves the pressed mark', () => {
    const seen = [];
    createSettings(parent, { preferences: DEFAULT_PREFERENCES, onChange: (next) => seen.push(next) });
    const row = rowFor('Text size');
    fire(optionsOf(row)[2], 'click');
    assert.equal(seen.length, 1);
    assert.equal(seen[0].textSize, 'larger');
    assert.equal(seen[0].hudSize, 'normal', 'the other settings travel with it');
    assert.deepEqual(optionsOf(row).map((n) => n.getAttribute('aria-pressed')), ['false', 'false', 'true']);
    fire(optionsOf(row)[2], 'click');
    assert.equal(seen.length, 1, 'pressing the chosen one again reports nothing');
  });

  test('setPreferences from the page moves the mark too', () => {
    const settings = createSettings(parent, { preferences: DEFAULT_PREFERENCES });
    settings.setPreferences({ ...DEFAULT_PREFERENCES, textSize: 'larger' });
    assert.deepEqual(optionsOf(rowFor('Text size')).map((n) => n.getAttribute('aria-pressed')), ['false', 'false', 'true']);
  });
});

describe('version', () => {
  const versionLine = () => all().find((n) => n.classList?.contains('cr-settings-version'));

  test('the last line of the dialog says which version this is', () => {
    createSettings(parent, { preferences: DEFAULT_PREFERENCES, gameVersion: '0.2.0' });
    assert.equal(versionLine().textContent, 'Version 0.2.0');
    assert.equal(versionLine().hidden, false);
    const body = all().find((n) => n.classList?.contains('cr-dialog-body'));
    assert.ok(body.children[body.children.length - 1] === versionLine(), 'after every other part of the body');
  });

  test('no version given draws none', () => {
    createSettings(parent, { preferences: DEFAULT_PREFERENCES });
    assert.equal(versionLine().hidden, true);
  });
});
