// Lets `node --test tools/tests/` work on Node 22, which reads a folder
// argument as a module to load rather than a place to look for tests. It
// loads every *.test.mjs file in this folder, so a new test file is picked up
// without editing a list here (a list once fell behind and skipped a file).
// `node --test` with no argument still finds the *.test.mjs files on its own.

import { readdirSync } from 'node:fs';

const here = new URL('./', import.meta.url);
for (const file of readdirSync(here).filter((name) => name.endsWith('.test.mjs')).sort()) {
  import(new URL(file, here).href);
}
