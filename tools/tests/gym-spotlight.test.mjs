// The Spotlight card's rule (src/ui/gym-spotlight.js, Lobby v2 D94): one real thing from what the page knows, the same answer for the
// same inputs, nothing when there is nothing true to say. No timers, no rotation, no pressure.

import { before, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDom } from './fake-dom.mjs';
import { CATALOG } from '../../src/services/catalog.js';

let spotlightFor;
before(async () => {
  installFakeDom();
  ({ spotlightFor } = await import('../../src/ui/gym-spotlight.js'));
});

const FREE = CATALOG.filter((item) => item.price === 0).map((item) => item.id);
const SHOP = ['gym', 'customize', 'shop', 'social'];

describe('the item: the cheapest thing in the shop the player does not own yet', () => {
  test('the real catalog gives the gold gloves (250) before the gold shorts (300), a real colour, a link to the Shop', () => {
    const card = spotlightFor({ catalog: CATALOG, owned: FREE, balance: 0, tabs: SHOP });
    assert.equal(card.kind, 'item');
    assert.equal(card.kicker, 'In the Shop');
    assert.equal(card.title, 'Gold gloves');
    assert.equal(card.swatch, '#d4a017');
    assert.equal(card.target, 'shop');
  });

  test('the line is the price; the balance changes only the kicker, and only once it is known, never a made-up number', () => {
    for (const balance of [0, 40, 249, null, undefined]) {
      const card = spotlightFor({ catalog: CATALOG, owned: FREE, balance, tabs: SHOP });
      assert.equal(card.line, '250 Cage Cash');
      assert.equal(card.kicker, 'In the Shop', `a balance of ${balance} cannot buy it`);
    }
    for (const balance of [250, 251, 9999]) assert.equal(spotlightFor({ catalog: CATALOG, owned: FREE, balance, tabs: SHOP }).kicker, 'You can afford this');
  });

  test('owning the cheapest moves it to the next; the first of equal prices wins, so the order is the catalog\'s', () => {
    const owned = [...FREE, 'gloves-gold'];
    assert.equal(spotlightFor({ catalog: CATALOG, owned, tabs: SHOP }).title, 'Green gloves');
    const same = [{ id: 'b', slot: 'shorts', label: 'B', price: 100, value: '#111111' }, { id: 'a', slot: 'gloves', label: 'A', price: 100, value: '#222222' }];
    assert.equal(spotlightFor({ catalog: same, owned: [], tabs: SHOP }).title, 'B shorts');
  });

  test('without a Shop tab there is no item, whatever the catalog holds', () => {
    assert.equal(spotlightFor({ catalog: CATALOG, owned: FREE, tabs: ['gym', 'customize'] }), null);
  });

  test('the same inputs give the same card, every time (nothing rotates)', () => {
    const inputs = { catalog: CATALOG, owned: FREE, balance: 10, record: '2-0-0', tabs: SHOP };
    const first = JSON.stringify(spotlightFor(inputs));
    for (let i = 0; i < 20; i++) assert.equal(JSON.stringify(spotlightFor(inputs)), first);
  });
});

describe('the record: when there is no item and a fight has been fought', () => {
  const owned = CATALOG.map((item) => item.id);

  test('with everything owned the card is the record, in words, and links to Career only where that tab exists', () => {
    const plain = spotlightFor({ catalog: CATALOG, owned, record: '4-1-0', tabs: SHOP });
    assert.deepEqual(plain, { kind: 'record', kicker: 'Your record', title: '4-1-0', line: '4 wins, 1 loss, 0 draws' });
    assert.equal('target' in plain, false, 'plain text: there is nothing to open');
    assert.equal(spotlightFor({ catalog: CATALOG, owned, record: '1-2-1', tabs: [...SHOP, 'career'] }).target, 'career');
    assert.equal(spotlightFor({ record: '1-2-1', tabs: ['career'] }).line, '1 win, 2 losses, 1 draw');
  });

  test('a record with no fight in it, a bad record and no record all give nothing: absent beats an empty card', () => {
    assert.equal(spotlightFor({ record: '0-0-0', tabs: SHOP }), null);
    assert.equal(spotlightFor({ record: 'abc', tabs: SHOP }), null);
    assert.equal(spotlightFor({ record: '', tabs: SHOP }), null);
    assert.equal(spotlightFor(), null);
    assert.equal(spotlightFor({ catalog: 'x', owned: 'y', record: 7, tabs: 3 }), null, 'junk is no input');
  });
});
