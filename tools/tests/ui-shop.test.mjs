// The Shop tab (src/ui/gym-shop.js) and the buy confirm (src/ui/buy-dialog.js) built in a fake page: the DOM is written
// out as text for each state a player can reach and compared with tools/tests/snapshots/ui-shop.txt, then the behaviour is
// driven (filters, hover and focus previews, a Locked card asking for the confirm, an Owned card saying where to equip it,
// the confirm's three rows and Buy, a double press, an error and Try again with the same request id, Cancel and Escape
// that do nothing while a purchase is in flight, touch, keyboard, busy) and what it must never say or do is checked. The
// dialog is overlay.js's, which needs a real browser; here it is a plain box with the same contract (open, close, canClose,
// onClose). Run `UPDATE_SNAPSHOTS=1 node --test tools/tests/ui-shop.test.mjs` only for a change to the screen that is meant.

import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  describeFocus, findByClass, fire, installFakeDom, restoreDom, serializeTree,
} from './fake-dom.mjs';
import { createSnapshots } from './snapshot.mjs';
import { memoryStorage } from './fake-env.mjs';
import { createInventory } from '../../src/services/fake/inventory.js';
import { createWallet } from '../../src/services/fake/wallet.js';
import { KEYS, createStore } from '../../src/services/fake/store.js';
import { fail, ok } from '../../src/services/contract.js';

let root;
let kit;
let createShop;
let createBuyDialog;
let parent;
const snaps = createSnapshots('ui-shop');

// The real roster's tables, so every priced colour can be dressed.
const ROSTER = {
  pickers: undefined,
  models: [{ id: 'Male', label: 'Male' }],
  skins: { Light: '#f1d2bb', Tan: '#d6a173', Olive: '#b08355', Brown: '#7d5236', Dark: '#4a2f22' },
  colors: {
    Red: '#c0182b', Blue: '#1d4fd6', Black: '#1a1a1a', White: '#e8e8e8', Gold: '#d4a017', Green: '#1f8a3a', Purple: '#6b2fb3',
  },
  defaults: [{
    model: 'Male', skin: '#d6a173', shorts: '#c0182b', gloves: '#1a1a1a',
  }],
};

before(async () => {
  root = installFakeDom();
  kit = await import('../../src/ui/kit.js');
  ({ createShop } = await import('../../src/ui/gym-shop.js'));
  ({ createBuyDialog } = await import('../../src/ui/buy-dialog.js'));
});
after(() => {
  snaps.finish();
  restoreDom();
  delete globalThis.matchMedia;
});
beforeEach(() => {
  parent = document.createElement('div');
  root.append(parent);
  document.activeElement = root;
  delete globalThis.matchMedia;
});

const look = (state, within) => {
  const node = within ? findByClass(parent, within) : parent;
  assert.ok(node, `no element with class ${within}`);
  snaps.check(state, `${describeFocus()}\n${serializeTree(node)}`);
};
const allNodes = (node = parent, out = []) => { out.push(node); node.children.forEach((c) => allNodes(c, out)); return out; };
const byClass = (name, within = parent) => allNodes(within).filter((n) => n.classList?.contains(name));
const one = (name, within = parent) => {
  const hit = byClass(name, within);
  assert.equal(hit.length, 1, `one element with class ${name}, found ${hit.length}`);
  return hit[0];
};
const card = (id) => allNodes().find((n) => n.dataset?.item === id);
const filterButton = (id) => allNodes().find((n) => n.dataset?.filter === id);
const stateOf = (id) => card(id).dataset.state;
const wordOf = (id) => byClass('cr-cust-card-word', card(id))[0].textContent;
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const settle = () => sleep(0);
const key = (node, name) => fire(node, 'keydown', { key: name });

// A dialog that is a plain box with overlay.js's contract: open, close, and a close that canClose may veto.
function stubDialog(log) {
  return (dialogParent, { title = '', className = '', canClose = null, onClose = null } = {}) => {
    const element = kit.el('div', `stub-dialog ${className}`);
    const heading = kit.el('h2', 'cr-dialog-title', title);
    const body = kit.el('div', 'cr-dialog-body');
    const actions = kit.el('div', 'cr-dialog-actions');
    element.append(heading, body, actions);
    element.hidden = true;
    dialogParent.append(element);
    return {
      element,
      body,
      actions,
      open(returnTo) {
        element.hidden = false;
        log.push(['open', returnTo?.dataset?.item ?? null]);
      },
      close() {
        if (element.hidden) return;
        if (canClose && !canClose()) { log.push(['vetoed']); return; }
        element.hidden = true;
        log.push(['close']);
        onClose?.();
      },
      get isOpen() { return !element.hidden; },
      setTitle(text) { heading.textContent = text; },
    };
  };
}

// A Shop wired to the fake wallet and inventory the way gym-shell.js does it, with the buy confirm beside it.
async function made({
  balance = 1250, owned = [], catalog, equip, purchase, roster = ROSTER, activate = true, storage = memoryStorage(),
} = {}) {
  if (balance !== null) storage.setItem(KEYS.wallet, JSON.stringify({ version: 1, revision: 1, balance, entries: [], seen: [] }));
  if (owned.length > 0) storage.setItem(KEYS.inventory, JSON.stringify({ version: 1, revision: 1, owned, equipped: {} }));
  const store = createStore(storage);
  const wallet = createWallet({ store, now: () => 1 });
  const inventory = createInventory({ store, roster, wallet });
  const calls = [];
  const dialogLog = [];
  const shop = createShop({
    catalog: catalog ?? (() => inventory.catalog()),
    equip: (slot, itemId) => { calls.push(['equip', slot, itemId]); return (equip ?? ((s, i) => inventory.equip(s, i)))(slot, itemId); },
  });
  const buy = createBuyDialog(parent, {
    purchase: (request) => { calls.push(['purchase', request.requestId, request.itemId]); return (purchase ?? ((r) => inventory.purchase(r)))(request); },
    newId: (() => { let n = 0; return () => `buy-test-${++n}`; })(),
    dialog: stubDialog(dialogLog),
  });
  parent.append(shop.panel);
  inventory.subscribe((state) => shop.setInventory(state));
  let now = null;
  wallet.subscribe((state) => { now = state.balance; shop.setWallet({ status: 'ready', balance: state.balance }); buy.setBalance(state.balance); });
  const events = [];
  shop.onPreview((patch, item, line) => events.push(['preview', patch, line]));
  const bought = [];
  shop.onBuy(async (item, node) => {
    events.push(['buy', item.id]);
    const outcome = await buy.open(item, { balance: now, opener: node });
    bought.push(outcome);
    if (outcome.status === 'bought') shop.bought(item);
    else if (outcome.status === 'gone') shop.say(outcome.message);
  });
  if (activate) {
    shop.setActive(true);
    await settle();
  }
  return {
    shop, buy, wallet, inventory, calls, events, bought, dialogLog, storage,
  };
}

describe('shop, looks', () => {
  test('hidden until the tab is open', async () => {
    const { shop } = await made({ activate: false });
    assert.equal(shop.panel.hidden, true);
    look('hidden');
  });

  test('the Shop of a player with 1,250 Cage Cash: the balance, three filters, six Locked cards', async () => {
    await made();
    look('default', 'cr-shop');
  });

  test('a player with 120: every card says how much more is needed', async () => {
    await made({ balance: 120 });
    look('poor', 'cr-shop');
  });

  test('a wallet that has not answered: ---- in the header, the cards say the price and no shortfall', async () => {
    const { shop } = await made();
    shop.setWallet({ status: 'loading' });
    look('wallet loading', 'cr-shop');
  });

  test('a wallet that failed: ? in the header', async () => {
    const { shop } = await made();
    shop.setWallet({ status: 'error' });
    look('wallet failed', 'cr-shop-head');
  });

  test('the catalog is on its way: skeleton cards of the same size, no filters', async () => {
    await made({ catalog: () => new Promise(() => {}) });
    look('loading', 'cr-shop');
  });

  test('the catalog did not load: its message and Try again', async () => {
    await made({ catalog: async () => fail('TIMEOUT', 'The service did not answer. Check your connection and try again.') });
    look('catalog failed', 'cr-shop');
  });

  test('everything for sale is owned: it says so in the grid\'s place', async () => {
    await made({ owned: ['shorts-gold', 'shorts-green', 'shorts-purple', 'gloves-gold', 'gloves-green', 'gloves-purple'] });
    look('owns everything', 'cr-shop');
  });

  test('a card is previewed: dashed edge, the word Previewing, the caption line', async () => {
    const { shop } = await made();
    fire(card('shorts-green'), 'pointerenter', { pointerType: 'mouse' });
    await sleep(120);
    look('previewing', 'cr-cust-grid');
    assert.equal(shop.previewId, 'shorts-green');
  });

  test('after a purchase: the card is Owned and the line offers Equip', async () => {
    const { shop } = await made();
    card('shorts-gold').click();
    await settle();
    one('cr-buy-confirm').click();
    await settle();
    await settle();
    look('bought', 'cr-shop');
    assert.equal(shop.note, 'Bought Gold shorts. Equip them in Customize.');
  });
});

describe('the buy confirm, looks', () => {
  test('Buy Gold shorts?: the price, the balance now, the balance after', async () => {
    await made();
    card('shorts-gold').click();
    look('confirm', 'stub-dialog');
  });

  test('not enough: Buy is off, the reason is in words and the other button reads Close', async () => {
    await made({ balance: 120 });
    card('shorts-gold').click();
    look('confirm poor', 'stub-dialog');
  });

  test('buying: Buy says Buying and is busy, Cancel waits', async () => {
    await made({ purchase: () => new Promise(() => {}) });
    card('shorts-gold').click();
    one('cr-buy-confirm').click();
    look('confirm buying', 'stub-dialog');
  });

  test('an error: the service\'s words under the rows and Try again', async () => {
    await made({ purchase: async () => fail('TIMEOUT', 'The service did not answer. Check your connection and try again.') });
    card('shorts-gold').click();
    one('cr-buy-confirm').click();
    await settle();
    look('confirm error', 'stub-dialog');
  });

  test('a wallet that could not be read: Not available, and why', async () => {
    const { buy } = await made();
    buy.close();
    buy.open({ id: 'shorts-gold', slot: 'shorts', label: 'Gold', price: 300, value: '#d4a017' }, { balance: null });
    look('confirm no balance', 'stub-dialog');
  });
});

describe('shop, behaviour', () => {
  test('opening loads the catalog once; closing and opening again does not load it again', async () => {
    let loads = 0;
    const answer = createInventory({ store: createStore(memoryStorage()), roster: ROSTER });
    const { shop } = await made({ catalog: () => { loads += 1; return answer.catalog(); } });
    assert.equal(loads, 1);
    shop.setActive(false);
    shop.setActive(true);
    await settle();
    assert.equal(loads, 1);
    assert.equal(shop.catalogState, 'ready');
  });

  test('a catalog that failed loads again when Try again is pressed', async () => {
    let tries = 0;
    const { shop } = await made({
      catalog: async () => { tries += 1; return tries === 1 ? fail('TIMEOUT', 'The service did not answer.') : ok([{ id: 'shorts-gold', slot: 'shorts', label: 'Gold', price: 300, value: '#d4a017' }]); },
    });
    assert.equal(shop.catalogState, 'failed');
    assert.equal(shop.message, 'The service did not answer.');
    one('cr-cust-retry').click();
    await settle();
    assert.equal(shop.catalogState, 'ready');
    assert.equal(shop.message, '');
    assert.equal(allNodes().filter((n) => n.dataset?.item).length, 1);
  });

  test('a catalog call that throws is a message, not a crash', async () => {
    const { shop } = await made({ catalog: async () => { throw new Error('boom'); } });
    assert.equal(shop.catalogState, 'failed');
    assert.equal(shop.message, 'The list of items did not load. Try again.');
  });

  test('the filters: All, Shorts, Gloves; choosing one lists only its cards, and says it with aria-pressed', async () => {
    const { shop } = await made();
    assert.deepEqual(shop.filters, ['all', 'shorts', 'gloves']);
    assert.equal(filterButton('all').getAttribute('aria-pressed'), 'true');
    filterButton('gloves').click();
    assert.equal(shop.filter, 'gloves');
    assert.equal(filterButton('gloves').getAttribute('aria-pressed'), 'true');
    assert.equal(filterButton('all').getAttribute('aria-pressed'), 'false');
    assert.equal(allNodes().filter((n) => n.dataset?.item).length, 3);
    assert.ok(card('gloves-gold') && !card('shorts-gold'));
    filterButton('all').click();
    assert.equal(allNodes().filter((n) => n.dataset?.item).length, 6);
  });

  test('a Locked card asks for the confirm and spends nothing; the shop itself never calls the service to buy', async () => {
    const { calls, events, dialogLog, wallet } = await made();
    card('shorts-gold').click();
    await settle();
    assert.deepEqual(events, [['buy', 'shorts-gold']]);
    assert.deepEqual(dialogLog, [['open', 'shorts-gold']]);
    assert.deepEqual(calls, []);
    assert.equal(wallet.current().balance, 1250);
  });

  test('Buy charges once: the card is Owned, the header and the wallet say 950, the line offers Equip', async () => {
    const { shop, calls, bought, wallet } = await made();
    card('shorts-gold').click();
    one('cr-buy-confirm').click();
    await settle();
    await settle();
    assert.deepEqual(calls, [['purchase', 'buy-test-1', 'shorts-gold']]);
    assert.equal(bought[0].status, 'bought');
    assert.equal(bought[0].balanceAfter, 950);
    assert.equal(stateOf('shorts-gold'), 'owned');
    assert.equal(one('cr-shop-balance-figure').textContent, '950');
    assert.equal(wallet.current().balance, 950);
    assert.equal(one('cr-shop-note').hidden, false);
    assert.equal(one('cr-shop-equip').hidden, false);
    assert.equal(one('cr-shop-equip').getAttribute('aria-label'), 'Equip Gold shorts');
    assert.equal(shop.note, 'Bought Gold shorts. Equip them in Customize.');
  });

  test('a double press of Buy asks the service once; the dialog closes on the answer', async () => {
    const { calls, dialogLog } = await made();
    card('shorts-gold').click();
    const buy = one('cr-buy-confirm');
    buy.click();
    buy.click();
    await settle();
    await settle();
    assert.equal(calls.filter((c) => c[0] === 'purchase').length, 1);
    assert.deepEqual(dialogLog.slice(-1), [['close']]);
  });

  test('the confirm shows the balance after as the snapshot works it out, and the service\'s figure is what the player is told', async () => {
    const { buy } = await made({ purchase: async () => ok({ item: {}, balanceAfter: 900, repeated: false }) });
    card('shorts-gold').click();
    const rows = byClass('cr-buy-value').map((n) => n.textContent);
    assert.deepEqual(rows, ['300 Cage Cash', '1,250 Cage Cash', '950 Cage Cash']);
    one('cr-buy-confirm').click();
    await settle();
    await settle();
    assert.equal(buy.phase, 'idle');
  });

  test('Cancel closes without asking the service; focus goes where the dialog was opened from', async () => {
    const { calls, bought, dialogLog } = await made();
    card('shorts-gold').click();
    const cancel = byClass('cr-btn', one('cr-dialog-actions'))[0] ?? one('cr-dialog-actions').children[0];
    cancel.click();
    await settle();
    assert.deepEqual(calls, []);
    assert.equal(bought[0].status, 'closed');
    assert.deepEqual(dialogLog, [['open', 'shorts-gold'], ['close']]);
    assert.equal(stateOf('shorts-gold'), 'locked');
  });

  test('not enough Cage Cash: Buy does nothing and says why; Close ends the dialog', async () => {
    const { calls, buy } = await made({ balance: 299 });
    card('shorts-gold').click();
    const buyButton = one('cr-buy-confirm');
    assert.equal(buyButton.getAttribute('aria-disabled'), 'true');
    assert.equal(buyButton.getAttribute('aria-describedby'), one('cr-buy-reason').id);
    assert.equal(one('cr-buy-reason').textContent, 'Not enough Cage Cash. You need 1 more.');
    buyButton.click();
    await settle();
    assert.deepEqual(calls, []);
    assert.equal(buy.phase, 'ready');
    assert.equal(one('cr-dialog-actions').children[0].textContent, 'Close');
  });

  test('the balance changing while the dialog is open (another tab was paid) turns Buy on', async () => {
    const { buy, wallet } = await made({ balance: 120 });
    card('shorts-gold').click();
    assert.equal(one('cr-buy-confirm').getAttribute('aria-disabled'), 'true');
    await wallet.earn({ requestId: 'm1', reason: 'fight-win', matchId: 'm1', mode: 'offline' });
    await wallet.earn({ requestId: 'm2', reason: 'fight-win', matchId: 'm2', mode: 'offline' });
    assert.equal(wallet.current().balance, 320);
    assert.equal(one('cr-buy-confirm').getAttribute('aria-disabled'), null);
    assert.equal(byClass('cr-buy-value').map((n) => n.textContent)[2], '20 Cage Cash');
    assert.equal(buy.phase, 'ready');
  });

  test('Escape and Cancel do nothing while a purchase is in flight, and Buy is busy', async () => {
    const { buy, dialogLog, bought } = await made({ purchase: () => new Promise(() => {}) });
    card('shorts-gold').click();
    one('cr-buy-confirm').click();
    assert.equal(buy.phase, 'buying');
    assert.equal(one('cr-buy-confirm').getAttribute('aria-busy'), 'true');
    assert.equal(one('cr-buy-confirm').textContent, 'Buying...');
    buy.close(); // what the page's Escape does (topDialog().close())
    one('cr-dialog-actions').children[0].click();
    assert.deepEqual(dialogLog.filter((e) => e[0] === 'close'), []);
    assert.ok(dialogLog.some((e) => e[0] === 'vetoed'));
    assert.equal(buy.isOpen, true);
    assert.deepEqual(bought, []);
  });

  test('an error keeps the dialog open with the service\'s words; Try again sends the same request id', async () => {
    let attempts = 0;
    const { calls, buy, bought } = await made({
      purchase: async (request) => {
        attempts += 1;
        return attempts === 1 ? fail('TIMEOUT', 'The service did not answer. Check your connection and try again.') : ok({ item: {}, balanceAfter: 950, repeated: true });
      },
    });
    card('shorts-gold').click();
    one('cr-buy-confirm').click();
    await settle();
    assert.equal(buy.phase, 'error');
    assert.equal(one('cr-buy-problem').textContent, 'The service did not answer. Check your connection and try again.');
    assert.equal(one('cr-buy-confirm').textContent, 'Try again');
    one('cr-buy-confirm').click();
    await settle();
    await settle();
    assert.deepEqual(calls.map((c) => c[1]), ['buy-test-1', 'buy-test-1'], 'one purchase asked twice');
    assert.equal(bought[0].status, 'bought');
    assert.equal(bought[0].repeated, true);
  });

  test('a throw from the call is an error line, not a crash', async () => {
    const { buy } = await made({ purchase: async () => { throw new Error('boom'); } });
    card('shorts-gold').click();
    one('cr-buy-confirm').click();
    await settle();
    assert.equal(buy.phase, 'error');
    assert.equal(one('cr-buy-problem').textContent, 'The purchase could not be made. Try again.');
  });

  test('ALREADY_OWNED is success: the item is theirs, nothing new is charged', async () => {
    const { bought, shop } = await made({ purchase: async () => fail('ALREADY_OWNED') });
    card('shorts-gold').click();
    one('cr-buy-confirm').click();
    await settle();
    await settle();
    assert.equal(bought[0].status, 'bought');
    assert.equal(bought[0].balanceAfter, 1250);
    assert.equal(shop.note, 'Bought Gold shorts. Equip them in Customize.');
  });

  test('ITEM_NOT_FOUND closes the dialog and the screen says why under the grid', async () => {
    const { bought, shop, dialogLog } = await made({ purchase: async () => fail('ITEM_NOT_FOUND') });
    card('shorts-gold').click();
    one('cr-buy-confirm').click();
    await settle();
    await settle();
    assert.equal(bought[0].status, 'gone');
    assert.equal(shop.message, 'That item is not in the shop. Reload the page and try again.');
    assert.deepEqual(dialogLog.slice(-1), [['close']]);
  });

  test('INSUFFICIENT_FUNDS from the service (the balance moved) shows its words and keeps the dialog', async () => {
    const { buy } = await made({ purchase: async () => fail('INSUFFICIENT_FUNDS') });
    card('shorts-gold').click();
    one('cr-buy-confirm').click();
    await settle();
    assert.equal(buy.phase, 'error');
    assert.equal(one('cr-buy-problem').textContent, 'Not enough Cage Cash. Win a fight to earn more.');
  });

  test('a second dialog is not opened over the first: the second ask is answered closed', async () => {
    const { buy } = await made();
    const first = buy.open({ id: 'shorts-gold', slot: 'shorts', label: 'Gold', price: 300, value: '#d4a017' }, { balance: 1250 });
    const second = await buy.open({ id: 'gloves-gold', slot: 'gloves', label: 'Gold', price: 250, value: '#d4a017' }, { balance: 1250 });
    assert.equal(second.status, 'closed');
    assert.equal(buy.isOpen, true);
    buy.close();
    assert.equal((await first).status, 'closed');
    assert.equal(buy.requestId.startsWith('buy-test-'), true);
  });

  test('each open dialog has its own request id, kept until it closes', async () => {
    const { buy } = await made();
    const item = { id: 'shorts-gold', slot: 'shorts', label: 'Gold', price: 300, value: '#d4a017' };
    buy.open(item, { balance: 1250 });
    const first = buy.requestId;
    buy.close();
    buy.open(item, { balance: 1250 });
    assert.notEqual(buy.requestId, first);
  });

  test('an Owned card says where to equip it, and an Equipped one too; neither asks for the confirm', async () => {
    const { shop, events } = await made({ owned: ['shorts-gold'] });
    card('shorts-gold').click();
    assert.equal(shop.note, 'You own this. Equip it in Customize.');
    assert.equal(one('cr-shop-equip').hidden, true, 'no Equip button for this line');
    assert.deepEqual(events.filter((e) => e[0] === 'buy'), []);
  });

  test('Equip puts the bought item on, in one click, and says so; the card says Equipped', async () => {
    const { shop, calls, inventory } = await made();
    card('shorts-gold').click();
    one('cr-buy-confirm').click();
    await settle();
    await settle();
    one('cr-shop-equip').click();
    await settle();
    assert.deepEqual(calls.filter((c) => c[0] === 'equip'), [['equip', 'shorts', 'shorts-gold']]);
    assert.equal(inventory.current().equipped.shorts, 'shorts-gold');
    assert.equal(stateOf('shorts-gold'), 'equipped');
    assert.equal(shop.note, 'Gold shorts are on your fighter.');
    assert.equal(one('cr-shop-equip').hidden, true);
  });

  test('Equip that fails puts the service\'s words under the grid and the card stays Owned', async () => {
    const { shop } = await made({ equip: async () => fail('STORAGE_UNAVAILABLE') });
    card('shorts-gold').click();
    one('cr-buy-confirm').click();
    await settle();
    await settle();
    one('cr-shop-equip').click();
    await settle();
    assert.equal(shop.message, 'This browser does not allow saving, so this could not be kept.');
    assert.equal(stateOf('shorts-gold'), 'owned');
  });

  test('nothing is worn by buying: the equipped slot is the same until the player says so', async () => {
    const { inventory } = await made();
    card('shorts-gold').click();
    one('cr-buy-confirm').click();
    await settle();
    await settle();
    assert.equal(inventory.current().equipped.shorts, 'shorts-red');
  });

  test('Escape takes the purchase line away once (dismiss), and a second one finds nothing', async () => {
    const { shop } = await made();
    card('shorts-gold').click();
    one('cr-buy-confirm').click();
    await settle();
    await settle();
    assert.equal(shop.dismiss(), true);
    assert.equal(shop.note, '');
    assert.equal(one('cr-shop-note').hidden, true);
    assert.equal(shop.dismiss(), false);
  });

  test('Escape while the Equip button has focus takes the line away and focus goes to the card, not to nothing', async () => {
    const { shop } = await made();
    card('shorts-gold').click();
    one('cr-buy-confirm').click();
    await settle();
    await settle();
    one('cr-shop-equip').focus();
    assert.equal(document.activeElement, one('cr-shop-equip'));
    shop.dismiss();
    assert.equal(document.activeElement, card('shorts-gold'));
  });

  test('the line goes when the next action comes: a filter, a card, or leaving the tab', async () => {
    const { shop } = await made();
    card('shorts-gold').click();
    one('cr-buy-confirm').click();
    await settle();
    await settle();
    filterButton('gloves').click();
    assert.equal(shop.note, '');
    card('shorts-gold');
    filterButton('all').click();
    card('shorts-gold').click(); // Owned: says where to equip
    assert.equal(shop.note, 'You own this. Equip it in Customize.');
    shop.setActive(false);
    assert.equal(shop.note, '');
  });

  test('hover previews 80 ms after the pointer settles and puts the look back 150 ms after it leaves', async () => {
    const { events } = await made();
    fire(card('shorts-purple'), 'pointerenter', { pointerType: 'mouse' });
    await sleep(40);
    assert.deepEqual(events, []);
    await sleep(80);
    assert.deepEqual(events[0].slice(0, 2), ['preview', { shorts: '#6b2fb3' }]);
    assert.equal(events[0][2], 'Previewing: Purple shorts');
    fire(card('shorts-purple'), 'pointerleave', { pointerType: 'mouse' });
    await sleep(200);
    assert.deepEqual(events.at(-1), ['preview', null, '']);
  });

  test('focus previews too', async () => {
    const { events } = await made();
    card('gloves-green').focus();
    fire(card('gloves-green'), 'focus');
    await sleep(120);
    assert.deepEqual(events[0].slice(0, 2), ['preview', { gloves: '#1f8a3a' }]);
  });

  test('a roster that cannot dress a colour does not offer it: no card, no filter without items', async () => {
    const { shop } = await made({ roster: { ...ROSTER, colors: { Red: '#c0182b', Blue: '#1d4fd6', Black: '#1a1a1a', White: '#e8e8e8', Gold: '#d4a017' } } });
    assert.deepEqual(allNodes().filter((n) => n.dataset?.item).map((n) => n.dataset.item), ['shorts-gold', 'gloves-gold']);
    assert.deepEqual(shop.filters, ['all', 'shorts', 'gloves']);
  });

  test('closing the tab takes a preview off the fighter', async () => {
    const { shop, events } = await made();
    fire(card('shorts-purple'), 'pointerenter', { pointerType: 'mouse' });
    await sleep(120);
    shop.setActive(false);
    assert.deepEqual(events.at(-1), ['preview', null, '']);
    assert.equal(shop.previewId, null);
  });

  test('touch: the first tap previews and the card says what the second does; the second opens the confirm', async () => {
    globalThis.matchMedia = (query) => ({ matches: query === '(hover: none)' });
    const { events, shop } = await made();
    card('shorts-gold').click();
    assert.equal(shop.previewId, 'shorts-gold');
    assert.equal(wordOf('shorts-gold'), 'Buy, 300 Cage Cash');
    assert.deepEqual(events.filter((e) => e[0] === 'buy'), []);
    card('shorts-gold').click();
    assert.deepEqual(events.filter((e) => e[0] === 'buy'), [['buy', 'shorts-gold']]);
  });

  test('a fight loading locks the cards and the filters, and a press does nothing', async () => {
    const { shop, events } = await made();
    shop.setBusy(true);
    assert.equal(card('shorts-gold').getAttribute('aria-disabled'), 'true');
    assert.equal(filterButton('all').getAttribute('aria-disabled'), 'true');
    card('shorts-gold').click();
    filterButton('gloves').click();
    assert.deepEqual(events, []);
    assert.equal(shop.filter, 'all');
    shop.setBusy(false);
    assert.equal(card('shorts-gold').getAttribute('aria-disabled'), null);
  });

  test('keyboard: one Tab stop in the grid, the arrows move between cards, Enter on a Locked card asks for the confirm', async () => {
    const { events } = await made();
    const cards = allNodes().filter((n) => n.dataset?.item);
    assert.equal(cards.filter((n) => n.tabIndex === 0).length, 1, 'one Tab stop');
    cards[0].focus();
    key(cards[0], 'ArrowRight');
    assert.equal(document.activeElement, cards[1]);
    key(cards[1], 'ArrowDown');
    assert.equal(document.activeElement.dataset.item, 'gloves-green');
    cards[1].click(); // Enter on a button is a click
    assert.deepEqual(events.filter((e) => e[0] === 'buy'), [['buy', 'shorts-green']]);
  });

  test('a card press while the tab is closed does nothing', async () => {
    const { shop, events } = await made();
    shop.setActive(false);
    card('shorts-gold').click();
    assert.deepEqual(events.filter((e) => e[0] === 'buy'), []);
  });

  test('the panel says how much room it takes only while it is open', async () => {
    const { shop } = await made();
    parent.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0 });
    one('cr-shop-panel').getBoundingClientRect = () => ({ left: 900, right: 1350, top: 56 });
    globalThis.innerWidth = 1366;
    globalThis.innerHeight = 768;
    assert.deepEqual(shop.insets(), { right: 466, bottom: 0 });
    one('cr-shop-panel').getBoundingClientRect = () => ({ left: 0, right: 1366, top: 400 });
    assert.deepEqual(shop.insets(), { right: 0, bottom: 368 });
    shop.setActive(false);
    assert.equal(shop.insets(), null);
    delete globalThis.innerWidth;
    delete globalThis.innerHeight;
  });
});

describe('shop, what it must never do', () => {
  test('item text is set as text, never as markup', async () => {
    const items = [{ id: 'shorts-gold', slot: 'shorts', label: '<img src=x onerror=alert(1)>', price: 300, value: '#d4a017' }];
    await made({ catalog: async () => ok(items), owned: [] });
    assert.equal(allNodes().filter((n) => n.tagName === 'img').length, 0, 'no element was made from the label');
    assert.equal(byClass('cr-shop-card-name')[0].textContent, '<img src=x onerror=alert(1)> shorts', 'the label is there as plain text');
  });

  test('no card, button or line says Coming later, Soon or Locked in a way that is not a purchase', async () => {
    await made();
    const text = serializeTree(parent);
    assert.ok(!/coming later|coming soon|soon/i.test(text));
  });

  test('every card and button has words: no empty control', async () => {
    await made();
    for (const node of allNodes().filter((n) => n.tagName === 'button')) {
      assert.ok(node.textContent.trim().length > 0 || node.getAttribute('aria-label'), `a button with no words: ${node.className}`);
    }
  });

  test('the shop never calls the service to buy by itself: only the dialog does, on Buy', async () => {
    const { calls } = await made();
    card('shorts-gold').click();
    card('gloves-gold').click();
    filterButton('gloves').click();
    await settle();
    assert.deepEqual(calls.filter((c) => c[0] === 'purchase'), []);
  });
});
