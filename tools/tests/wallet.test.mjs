// The local fake's wallet (src/services/fake/wallet.js): a new player has 0 Cage Cash, a fight pays by its reason and
// never by an amount a screen names, the same request id pays once (also across two tabs of one browser), the history
// keeps the newest 100, and stored data is never trusted (docs/UI-GYM-HUB.md 8.4, 8.7). Run from the repo root:
// node --test tools/tests/

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { createWallet } from '../../src/services/fake/wallet.js';
import { KEYS, createStore } from '../../src/services/fake/store.js';
import { REWARDS, rewardFor, rewardReason } from '../../src/services/catalog.js';
import { ERRORS } from '../../src/services/contract.js';
import { memoryStorage, throwingStorage } from './fake-env.mjs';

const make = (storage = memoryStorage(), now = () => 5000) => {
  const store = createStore(storage);
  return { storage, store, wallet: createWallet({ store, now }) };
};
const win = (id, extra = {}) => ({ requestId: id, reason: 'fight-win', matchId: id, mode: 'offline', ...extra });
const file = (storage) => JSON.parse(storage.getItem(KEYS.wallet));
const holding = (content) => {
  const storage = memoryStorage();
  storage.setItem(KEYS.wallet, typeof content === 'string' ? content : JSON.stringify(content));
  return storage;
};

describe('a new wallet', () => {
  test('holds 0 Cage Cash at revision 0, and a snapshot is a copy', () => {
    const { wallet, storage } = make();
    assert.deepEqual(wallet.current(), { revision: 0, balance: 0, currency: 'Cage Cash' });
    wallet.current().balance = 99;
    assert.equal(wallet.current().balance, 0);
    assert.equal(storage.getItem(KEYS.wallet), null, 'nothing is written until something happens');
  });

  test('the rewards are 100, 60 and 40, the same in every mode (D10)', () => {
    assert.deepEqual({ ...REWARDS }, { 'fight-win': 100, 'fight-draw': 60, 'fight-loss': 40 });
    assert.equal(rewardFor('fight-win'), 100);
    assert.equal(rewardFor('nonsense'), 0);
    assert.equal(rewardFor('__proto__'), 0);
    assert.equal(rewardFor(undefined), 0);
    assert.equal(rewardReason('win'), 'fight-win');
    assert.equal(rewardReason('draw'), 'fight-draw');
    assert.equal(rewardReason('loss'), 'fight-loss');
    assert.equal(rewardReason('no-contest'), null);
    assert.ok(Object.isFrozen(REWARDS));
  });
});

describe('earn', () => {
  test('pays by the reason, answers the balance and the entry, and writes the whole file once', async () => {
    const { wallet, storage } = make();
    const result = await wallet.earn(win('m1', { mode: 'private' }));
    assert.equal(result.ok, true);
    assert.equal(result.value.balance, 100);
    assert.equal(result.value.repeated, false);
    assert.deepEqual(result.value.entry, {
      id: 'm1', at: 5000, amount: 100, reason: 'fight-win', balanceAfter: 100, matchId: 'm1', mode: 'private',
    });
    assert.equal(wallet.current().balance, 100);
    assert.equal(wallet.current().revision, 1);
    const saved = file(storage);
    assert.equal(saved.version, 1);
    assert.equal(saved.balance, 100);
    assert.deepEqual(saved.seen, ['m1']);
  });

  test('a draw pays 60 and a loss 40', async () => {
    const { wallet } = make();
    assert.equal((await wallet.earn({ requestId: 'd', reason: 'fight-draw', matchId: 'd', mode: 'offline' })).value.entry.amount, 60);
    assert.equal((await wallet.earn({ requestId: 'l', reason: 'fight-loss', matchId: 'l', mode: 'offline' })).value.entry.amount, 40);
    assert.equal(wallet.current().balance, 100);
  });

  test('a screen cannot name an amount: an `amount` in the request is ignored', async () => {
    const { wallet } = make();
    const result = await wallet.earn({ ...win('cheat'), amount: 1000000 });
    assert.equal(result.value.entry.amount, 100);
    assert.equal(wallet.current().balance, 100);
  });

  test('the same request id pays once: the first entry comes back with repeated true and nothing changes', async () => {
    const { wallet } = make();
    await wallet.earn(win('m1'));
    const again = await wallet.earn(win('m1'));
    assert.equal(again.ok, true);
    assert.equal(again.value.repeated, true);
    assert.equal(again.value.balance, 100);
    assert.equal(again.value.entry.amount, 100);
    assert.equal(wallet.current().balance, 100);
    assert.equal(wallet.current().revision, 1);
    // Even when the retry names another reason: the id was used.
    const other = await wallet.earn({ requestId: 'm1', reason: 'fight-loss', matchId: 'm1', mode: 'offline' });
    assert.equal(other.value.repeated, true);
    assert.equal(wallet.current().balance, 100);
  });

  test('a burst of the same request id pays once', async () => {
    const { wallet } = make();
    const all = await Promise.all([1, 2, 3, 4, 5].map(() => wallet.earn(win('burst'))));
    assert.deepEqual(all.map((r) => r.value.repeated), [false, true, true, true, true]);
    assert.equal(wallet.current().balance, 100);
  });

  test('a reload remembers the ids: the same match paid once, not once per page load', async () => {
    const { wallet, storage } = make();
    await wallet.earn(win('m1'));
    const { wallet: again } = make(storage);
    assert.equal(again.current().balance, 100);
    assert.equal((await again.earn(win('m1'))).value.repeated, true);
    assert.equal(again.current().balance, 100);
  });

  test('two tabs of one browser finishing the same match pay once', async () => {
    const storage = memoryStorage();
    const a = make(storage).wallet;
    const b = make(storage).wallet;
    assert.equal((await a.earn(win('shared'))).value.repeated, false);
    assert.equal((await b.earn(win('shared'))).value.repeated, true);
    assert.equal(b.current().balance, 100);
    assert.equal(file(storage).balance, 100);
  });

  test('two tabs paying different matches add up, and neither writes over the other', async () => {
    const storage = memoryStorage();
    const a = make(storage).wallet;
    const b = make(storage).wallet;
    await a.earn(win('one'));
    await b.earn(win('two'));
    await a.earn(win('three'));
    assert.equal(file(storage).balance, 300);
    assert.equal(a.current().balance, 300);
  });

  test('WRONG_STATE for a reason the table does not know, a mode that does not exist, or a missing id', async () => {
    const { wallet } = make();
    for (const bad of [
      undefined, null, {}, win('x', { reason: 'purchase' }), win('x', { reason: 'jackpot' }), win('x', { reason: '__proto__' }),
      win('x', { mode: 'god' }), { ...win('x'), requestId: '' }, { ...win('x'), requestId: 7 }, { ...win('x'), matchId: '' },
      { ...win('x'), requestId: 'x'.repeat(500) },
    ]) {
      const result = await wallet.earn(bad);
      assert.equal(result.ok, false, JSON.stringify(bad));
      assert.equal(result.error.code, 'WRONG_STATE');
    }
    assert.equal(wallet.current().balance, 0);
  });

  test('STORAGE_UNAVAILABLE when the browser refuses the write, and the balance does not change', async () => {
    const { wallet } = make(throwingStorage());
    const result = await wallet.earn(win('m1'));
    assert.equal(result.ok, false);
    assert.equal(result.error.code, 'STORAGE_UNAVAILABLE');
    assert.equal(result.error.message, ERRORS.STORAGE_UNAVAILABLE);
    assert.equal(wallet.current().balance, 0);
    assert.equal(wallet.current().revision, 0);
    // The refused write is not read back as news, and the same match can still be paid once storage works.
    wallet.sync();
    assert.equal(wallet.current().balance, 0);
    assert.deepEqual((await wallet.history()).value, []);
  });

  test('every call returns a Result and none rejects', async () => {
    const { wallet } = make();
    for (const call of [() => wallet.earn(), () => wallet.earn(null), () => wallet.earn(7), () => wallet.history(null), () => wallet.history('x')]) {
      const result = await call();
      assert.equal(typeof result.ok, 'boolean');
    }
  });
});

describe('history', () => {
  test('lists entries newest first, and limits to what was asked', async () => {
    const { wallet } = make(memoryStorage(), (() => { let t = 0; return () => ++t; })());
    for (const id of ['a', 'b', 'c']) await wallet.earn(win(id));
    assert.deepEqual((await wallet.history()).value.map((e) => e.id), ['c', 'b', 'a']);
    assert.deepEqual((await wallet.history(2)).value.map((e) => e.id), ['c', 'b']);
    assert.deepEqual((await wallet.history(0)).value.map((e) => e.id), ['c', 'b', 'a'], 'a limit that is not a positive whole is no limit');
    assert.equal((await wallet.history(1)).value[0].balanceAfter, 300);
  });

  test('keeps the newest 100, and an id that aged out is still not paid twice', async () => {
    const { wallet } = make();
    for (let i = 0; i < 130; i += 1) await wallet.earn(win(`m${i}`));
    const all = (await wallet.history(1000)).value;
    assert.equal(all.length, 100);
    assert.equal(all[0].id, 'm129');
    assert.equal(all[99].id, 'm30');
    assert.equal(wallet.current().balance, 13000);
    const old = await wallet.earn(win('m5'));
    assert.equal(old.value.repeated, true, 'm5 is no longer in the history, but it is still remembered');
    assert.equal(old.value.entry.amount, 0, 'and nothing more is paid');
    assert.equal(wallet.current().balance, 13000);
  });

  test('entries are copies: changing one changes nothing', async () => {
    const { wallet } = make();
    await wallet.earn(win('a'));
    (await wallet.history()).value[0].amount = 99999;
    assert.equal((await wallet.history()).value[0].amount, 100);
  });
});

describe('subscribe', () => {
  test('calls back at once with the current state, then on each change, and stops when asked', async () => {
    const { wallet } = make();
    const seen = [];
    const stop = wallet.subscribe((state) => seen.push([state.revision, state.balance]));
    assert.deepEqual(seen, [[0, 0]]);
    await wallet.earn(win('a'));
    assert.deepEqual(seen, [[0, 0], [1, 100]]);
    await wallet.earn(win('a'));
    assert.equal(seen.length, 2, 'a repeat is no change');
    stop();
    await wallet.earn(win('b'));
    assert.equal(seen.length, 2);
  });

  test('a subscriber that throws does not stop the others or the earn', async () => {
    const { wallet } = make();
    const errors = console.error;
    console.error = () => {};
    try {
      let second = 0;
      wallet.subscribe((state) => { if (state.revision > 0) throw new Error('boom'); });
      wallet.subscribe(() => { second += 1; });
      assert.equal((await wallet.earn(win('a'))).ok, true);
      assert.equal(second, 2);
    } finally {
      console.error = errors;
    }
  });

  test('a callback that is not a function is ignored, and a stale tab is told when it reads the other tab\'s write', async () => {
    const storage = memoryStorage();
    const a = make(storage).wallet;
    const b = make(storage).wallet;
    assert.equal(typeof a.subscribe(null), 'function');
    const seen = [];
    a.subscribe((state) => seen.push(state.balance));
    await b.earn(win('x'));
    assert.deepEqual(seen, [0]);
    a.sync();
    assert.deepEqual(seen, [0, 100]);
    a.sync();
    assert.deepEqual(seen, [0, 100], 'nothing new, nothing said');
  });
});

describe('stored data is never trusted', () => {
  test('a bad entry is dropped, the rest of the file is kept', () => {
    const { wallet } = make(holding({
      version: 1, revision: 3, balance: 250,
      entries: [
        { id: 'ok', at: 1, amount: 100, reason: 'fight-win', balanceAfter: 250, matchId: 'ok', mode: 'offline' },
        { id: 'neg', at: 1, amount: 100, reason: 'fight-win', balanceAfter: -5 },
        { id: 'reason', at: 1, amount: 100, reason: 'gift', balanceAfter: 5 },
        null, 7, 'x', { id: 4 },
      ],
      seen: ['ok', 3, null, '', 'x'.repeat(500)],
    }));
    assert.equal(wallet.current().balance, 250);
    assert.equal(wallet.current().revision, 3);
  });

  test('the history of a file read back holds only the good entries', async () => {
    const { wallet } = make(holding({
      version: 1, revision: 1, balance: 100,
      entries: [{ id: 'ok', at: 1, amount: 100, reason: 'fight-win', balanceAfter: 100, extra: 'x' }, { id: 'bad' }],
    }));
    assert.deepEqual((await wallet.history()).value, [{ id: 'ok', at: 1, amount: 100, reason: 'fight-win', balanceAfter: 100 }]);
  });

  test('a file of another version, or with a balance that is not a whole number, is left alone: memory only', async () => {
    for (const content of [
      { version: 9, balance: 5000 }, { version: 1, balance: -1 }, { version: 1, balance: 1.5 }, { version: 1, balance: '100' },
      { version: 1 }, [], '"text"', 7,
    ]) {
      const storage = holding(content);
      const before = storage.getItem(KEYS.wallet);
      const { wallet } = make(storage);
      assert.equal(wallet.current().balance, 0, `${JSON.stringify(content)} is not read`);
      assert.equal((await wallet.earn(win('m1'))).ok, true);
      assert.equal(wallet.current().balance, 100, 'this session still works');
      assert.equal(storage.getItem(KEYS.wallet), before, 'and nothing was written over the file');
    }
  });

  test('broken JSON is the same as nothing saved (the store cannot tell the two apart)', () => {
    const { wallet } = make(holding('{broken'));
    assert.equal(wallet.current().balance, 0);
  });

  test('a negative or fractional revision starts again from 0', () => {
    assert.equal(make(holding({ version: 1, balance: 10, revision: -4 })).wallet.current().revision, 0);
    assert.equal(make(holding({ version: 1, balance: 10, revision: 2.5 })).wallet.current().revision, 0);
  });
});

describe('the store\'s writeOrKeep', () => {
  test('writes the new value when the browser keeps it', () => {
    const storage = memoryStorage();
    const store = createStore(storage);
    assert.equal(store.writeOrKeep('k', { a: 2 }, { a: 1 }), true);
    assert.deepEqual(store.read('k'), { a: 2 });
  });

  test('when the browser refuses, the previous value is what this tab reads back, not the refused one', () => {
    const store = createStore(throwingStorage());
    assert.equal(store.writeOrKeep('k', { a: 2 }, { a: 1 }), false);
    assert.deepEqual(store.read('k'), { a: 1 });
    // A plain write, by contrast, keeps its refused value in memory for the tab (the existing rule).
    assert.equal(store.write('j', { a: 5 }), false);
    assert.deepEqual(store.read('j'), { a: 5 });
  });
});
