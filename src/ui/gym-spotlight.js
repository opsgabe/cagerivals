// What the Spotlight card at the top left of the Gym says (Lobby v2, D94): one real thing, chosen by a fixed rule from what the
// page already knows, and nothing when there is nothing true to say. It never counts down, rotates, discounts or sells, and a
// player who looks twice sees the same card (the same inputs give the same answer). Pure: the page hands in the catalog, what is
// owned, the balance, the record and which tabs exist, and gets back the card the Gym draws or null.
//
//   spotlightFor({ catalog, owned, balance, record: '4-1-0', tabs: ['gym', 'shop'] })
//     -> { kind: 'item', kicker: 'In the Shop', title: 'Gold shorts', line: '300 Cage Cash', swatch: '#d4a017', target: 'shop' }
//     -> { kind: 'record', kicker: 'Your record', title: '4-1-0', line: '4 wins, 1 loss, 0 draws', target: 'career' | undefined }
//     -> null
//
// An item is the cheapest thing in the shop the player does not own yet (the first in the catalog's order among equals), and the
// card opens the Shop, which exists only where the service has a wallet and an inventory. Without that, or with everything owned,
// the card is the record once there is a fight in it; it opens Career where a Career tab exists and is plain text where it does not.

import { itemName } from './shop-model.js';

const wins = (n) => `${n} ${n === 1 ? 'win' : 'wins'}`;
const losses = (n) => `${n} ${n === 1 ? 'loss' : 'losses'}`;
const draws = (n) => `${n} ${n === 1 ? 'draw' : 'draws'}`;

/** The card for these inputs, or null. */
export function spotlightFor({
  catalog = [], owned = [], balance = null, record = '', tabs = [],
} = {}) {
  const has = new Set(Array.isArray(tabs) ? tabs : []);
  const own = new Set(Array.isArray(owned) ? owned : []);
  if (has.has('shop')) {
    const pick = (Array.isArray(catalog) ? catalog : [])
      .filter((item) => item && Number.isFinite(item.price) && item.price > 0 && !own.has(item.id))
      .reduce((best, item) => (best === null || item.price < best.price ? item : best), null);
    if (pick) {
      // The kicker is the only thing the balance changes, and only once it is known: "You can afford this", else "In the Shop".
      const afford = Number.isFinite(balance) && balance >= pick.price;
      return {
        kind: 'item',
        kicker: afford ? 'You can afford this' : 'In the Shop',
        title: itemName(pick),
        line: `${pick.price} Cage Cash`,
        swatch: typeof pick.value === 'string' ? pick.value : '',
        target: 'shop',
      };
    }
  }
  const match = typeof record === 'string' ? /^(\d+)-(\d+)-(\d+)$/.exec(record.trim()) : null;
  if (match) {
    const [w, l, d] = match.slice(1).map(Number);
    if (w + l + d > 0) {
      return {
        kind: 'record',
        kicker: 'Your record',
        title: `${w}-${l}-${d}`,
        line: `${wins(w)}, ${losses(l)}, ${draws(d)}`,
        ...(has.has('career') ? { target: 'career' } : {}),
      };
    }
  }
  return null;
}
