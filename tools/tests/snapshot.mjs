// Saved copies ("snapshots") of text a test produces, kept in tools/tests/snapshots/<name>.txt so a change shows up as
// a readable diff in review. One file holds many named states:
//
//   ##### home default
//   <the text>
//
// A test calls check(state, text); the text must equal the saved one. To write or refresh the files after a change
// you meant to make, run the tests with UPDATE_SNAPSHOTS=1 and review the diff before committing.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const MARK = '##### ';

export function createSnapshots(name) {
  const dir = new URL('./snapshots/', import.meta.url);
  const file = new URL(`${name}.txt`, dir);
  const updating = process.env.UPDATE_SNAPSHOTS === '1';
  const saved = new Map();
  if (!updating && existsSync(file)) {
    let key = null;
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (line.startsWith(MARK)) { key = line.slice(MARK.length); saved.set(key, []); } else if (key !== null) saved.get(key).push(line);
    }
    for (const [k, lines] of saved) saved.set(k, lines.join('\n').replace(/\n+$/, '\n'));
  }
  const seen = new Map();

  return {
    check(state, text) {
      assert.ok(!seen.has(state), `snapshot "${state}" checked twice`);
      assert.ok(text.endsWith('\n'), `snapshot "${state}" must end with a newline`);
      seen.set(state, text);
      if (updating) return;
      assert.ok(saved.has(state), `no saved snapshot "${state}" in ${name}.txt; run with UPDATE_SNAPSHOTS=1 to write it`);
      assert.equal(text, saved.get(state), `snapshot "${state}" changed`);
    },
    // Writes the file when updating; otherwise checks that no saved state was left unused.
    finish() {
      if (updating) {
        mkdirSync(dir, { recursive: true });
        writeFileSync(file, [...seen].map(([k, v]) => `${MARK}${k}\n${v}`).join('\n'));
        return;
      }
      const unused = [...saved.keys()].filter(k => !seen.has(k));
      assert.deepEqual(unused, [], `saved snapshots in ${name}.txt that no test checks`);
    },
  };
}
