// Lets `node --test tools/tests/` work on Node 22, which reads a folder
// argument as a module to load rather than a place to look for tests. Every
// test file in this folder is listed here; add new ones to the list.
// `node --test` with no argument still finds the *.test.mjs files on its own.

for (const file of ['./services.test.mjs']) import(file);
