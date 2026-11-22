// "Absent beats Coming later" (spec 7.4): nothing the player can read in the game says a part is coming, and no
// "Coming later" tile, dialog or box is left in the sources. Comments are not read by a player, so they are skipped;
// every string, template and style rule in src/ (and index.html) is scanned.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';

const root = new URL('../../', import.meta.url);

function* files(dir) {
  for (const name of readdirSync(dir)) {
    if (name === 'vendor') continue;
    const path = new URL(`${name}`, dir);
    if (statSync(path).isDirectory()) yield* files(new URL(`${name}/`, dir));
    else if (/\.(js|css|html)$/.test(name)) yield path;
  }
}

// The text of a source file with its comments cut out. Good enough for a scan: a `//` inside a string such as a URL
// would cut the rest of that line, which can only hide a match, and none of these files has "coming later" after one.
const withoutComments = (text) => text
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

const PHRASES = /coming later|coming soon|coming in a later|not built yet|under construction/i;

describe('nothing says a part is coming', () => {
  const scanned = [...files(new URL('src/', root)), new URL('index.html', root)];

  test('the scan reaches the screens and the shell', () => {
    const names = scanned.map((u) => u.pathname);
    for (const must of ['/src/ui/gym.js', '/src/ui/online.js', '/src/ui/settings.js', '/src/main.js', '/src/shell/gym-shell.js', '/index.html']) {
      assert.ok(names.some((n) => n.endsWith(must)), `${must} was not scanned`);
    }
  });

  test('no string, template or style in src/ or index.html says so', () => {
    const hits = [];
    for (const url of scanned) {
      const body = withoutComments(readFileSync(url, 'utf8'));
      body.split('\n').forEach((line, i) => { if (PHRASES.test(line)) hits.push(`${url.pathname.replace(root.pathname, '')}:${i + 1}: ${line.trim()}`); });
    }
    assert.deepEqual(hits, []);
  });

  test('the old tiles and boxes are gone: no is-later class, no LATER table, no onUnavailable', () => {
    for (const url of scanned) {
      const body = withoutComments(readFileSync(url, 'utf8'));
      assert.doesNotMatch(body, /is-later|\bLATER\b|onUnavailable|cr-online-later|cr-home-tile/, url.pathname);
    }
  });

  test('home.js, home.css and the home preview scene are gone', () => {
    for (const path of ['src/ui/home.js', 'src/ui/home.css', 'tools/preview/scenes/home.js', 'tools/tests/ui-home.test.mjs', 'tools/tests/snapshots/ui-home.txt']) {
      assert.throws(() => statSync(new URL(path, root)), /ENOENT/, path);
    }
  });
});
