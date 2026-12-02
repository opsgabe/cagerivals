// The buy confirm (spec 4.5, 5.5): "Buy Gold shorts?" with three rows (the price, the balance now, the balance after), a
// Cancel button that has focus first and a Buy button. One dialog serves the Shop and the Locked cards of Customize.
//
//   const buy = createBuyDialog(ui, { purchase: (request) => service.inventory.purchase(request) });
//   const outcome = await buy.open(item, { balance: 1250, opener: card });
//   outcome.status    // 'bought' (outcome.balanceAfter is the service's figure), 'closed' (cancelled), or 'gone' (outcome.message says why)
//   buy.setBalance(n) // the wallet changed while the dialog is open (another tab, or a fight): the rows follow
//
// A request id is made when the dialog opens and kept until it closes, so a Buy that is pressed again, or retried after an
// error, is the same purchase and is charged once (the service answers it with `repeated: true`). While a purchase is in
// flight Cancel and Escape do nothing (overlay.js canClose), so the dialog never closes on an answer nobody saw. If the
// player cannot afford the item, Buy says why in words and the other button reads Close. An error shows the service's own
// plain-word message under the rows and Buy becomes Try again. `ALREADY_OWNED` is a success: the item is theirs. Like
// every screen module it builds its own DOM and knows nothing about the game service beyond the call it is handed.
// Styles are in gym-shop.css.

import { createDialog } from './overlay.js';
import {
  button, cashWords, el, setAttr, setHidden, setText,
} from './kit.js';
import { buyFacts, itemName, newRequestId } from './shop-model.js';

const FAILED = 'The purchase could not be made. Try again.';

let count = 0;

/**
 * @param {HTMLElement} parent  the page's #ui layer
 * @param {object} options
 * @param {(request: { requestId: string, itemId: string }) => Promise<object>} options.purchase  the service's purchase call
 * @param {() => string} [options.newId]  makes a request id; handed in by tests
 * @param {typeof createDialog} [options.dialog]  makes the dialog; handed in by tests (overlay.js needs a real browser)
 */
export function createBuyDialog(parent, { purchase, newId = newRequestId, dialog: makeDialog = createDialog } = {}) {
  const uid = `cr-buy-${++count}`;

  // What the dialog is doing: 'idle' (closed), 'ready', 'buying', 'error'.
  let phase = 'idle';
  let item = null;
  let balance = null;
  let requestId = '';
  let settle = null; // resolves the promise open() returned
  let settled = true;

  const dialog = makeDialog(parent, {
    title: 'Buy?',
    className: 'cr-buy-dialog',
    canClose: () => phase !== 'buying',
    onClose: () => finish({ status: 'closed' }),
  });

  // ---- DOM ----

  const head = el('div', 'cr-buy-item');
  const swatch = el('span', 'cr-buy-swatch');
  swatch.setAttribute('aria-hidden', 'true');
  const name = el('span', 'cr-buy-name');
  head.append(swatch, name);

  const rows = el('dl', 'cr-buy-rows');
  const rowOf = (label) => {
    const wrap = el('div', 'cr-buy-row');
    const term = el('dt', 'cr-buy-term', label);
    const value = el('dd', 'cr-buy-value');
    wrap.append(term, value);
    rows.append(wrap);
    return { wrap, value };
  };
  const priceRow = rowOf('Price');
  const nowRow = rowOf('Balance now');
  const afterRow = rowOf('Balance after');

  // Why Buy may not be pressed, always as text (never a tooltip or only a dimmed button), and the error of a failed try.
  const reason = el('p', 'cr-buy-reason');
  reason.id = `${uid}-reason`;
  reason.setAttribute('role', 'status');
  const problem = el('p', 'cr-buy-problem');
  problem.id = `${uid}-problem`;
  problem.setAttribute('role', 'alert');

  dialog.body.append(head, rows, reason, problem);

  const cancelButton = button('', 'Cancel');
  const buyButton = button('cr-btn-primary cr-buy-confirm', 'Buy');
  cancelButton.dataset.autofocus = ''; // Enter pressed out of habit never spends anything
  dialog.actions.append(cancelButton, buyButton);

  // ---- State ----

  function render() {
    if (!item) return;
    const facts = buyFacts(item, balance);
    setText(name, itemName(item));
    swatch.style.backgroundColor = item.value;
    dialog.setTitle(`Buy ${itemName(item)}?`);
    setText(priceRow.value, cashWords(facts.price));
    setText(nowRow.value, facts.known ? cashWords(facts.balance) : 'Not available');
    setText(afterRow.value, facts.after === null ? 'Not available' : cashWords(facts.after));
    afterRow.wrap.classList.toggle('is-short', !facts.affordable);

    const buying = phase === 'buying';
    // Buy is aria-disabled, never `disabled`, so a focused button keeps focus; the reason beside it says why.
    setAttr(buyButton, 'aria-disabled', buying || !facts.affordable ? 'true' : null);
    setAttr(buyButton, 'aria-busy', buying ? 'true' : null);
    setAttr(buyButton, 'aria-describedby', !facts.affordable && !buying ? reason.id : null);
    setText(buyButton, buying ? 'Buying...' : phase === 'error' && facts.affordable ? 'Try again' : 'Buy');
    setText(cancelButton, facts.affordable || buying ? 'Cancel' : 'Close');
    setAttr(cancelButton, 'aria-disabled', buying ? 'true' : null);
    setText(reason, buying ? '' : facts.reason);
    setHidden(reason, buying || facts.reason === '');
  }

  function showProblem(text) {
    setText(problem, text);
    setHidden(problem, text === '');
    if (text) problem.setAttribute('aria-live', 'assertive');
  }

  function finish(outcome) {
    if (settled) return;
    settled = true;
    phase = 'idle';
    const done = settle;
    settle = null;
    item = null;
    done?.({ ...outcome });
  }

  async function press() {
    if (phase === 'buying' || phase === 'idle' || !item) return;
    if (!buyFacts(item, balance).affordable) return; // the reason above the buttons says why
    phase = 'buying';
    showProblem('');
    render();
    const mine = item;
    let result;
    try {
      result = await purchase({ requestId, itemId: mine.id });
    } catch {
      result = { ok: false, error: { code: 'TIMEOUT', message: FAILED } };
    }
    if (settled || item !== mine) return; // the page took the dialog away meanwhile
    if (result.ok || result.error?.code === 'ALREADY_OWNED') {
      // The balance after is the service's own figure. An item that was already theirs has no new figure to tell.
      const balanceAfter = result.ok ? result.value.balanceAfter : balance;
      phase = 'ready'; // so close() is allowed
      finish({ status: 'bought', item: mine, balanceAfter, repeated: Boolean(result.ok && result.value.repeated) });
      dialog.close();
      return;
    }
    if (result.error?.code === 'ITEM_NOT_FOUND') {
      // The item is not in the shop any more: nothing to retry, so the dialog goes and the screen says why.
      phase = 'ready';
      finish({ status: 'gone', item: mine, message: result.error.message });
      dialog.close();
      return;
    }
    phase = 'error';
    showProblem(result.error?.message || FAILED);
    render();
    buyButton.focus({ preventScroll: true }); // Try again is where the player is looking
  }

  buyButton.addEventListener('click', () => { press(); });
  cancelButton.addEventListener('click', () => {
    if (phase !== 'buying') dialog.close();
  });

  showProblem('');
  setHidden(reason, true);

  return {
    /**
     * Opens the dialog for an item and resolves when it ends: 'bought', 'closed' or 'gone'. A dialog that is already open
     * is left alone and the new call is answered 'closed' at once.
     * @param {{ id: string, slot: string, label: string, price: number, value: string }} wanted
     * @param {{ balance?: number|null, opener?: HTMLElement|null }} [options]
     * @returns {Promise<{ status: 'bought'|'closed'|'gone', item?: object, balanceAfter?: number, repeated?: boolean, message?: string }>}
     */
    open(wanted, { balance: now = null, opener = null } = {}) {
      if (!settled || !wanted) return Promise.resolve({ status: 'closed' });
      item = { ...wanted };
      balance = now;
      requestId = newId();
      phase = 'ready';
      settled = false;
      showProblem('');
      render();
      dialog.open(opener ?? document.activeElement);
      return new Promise((resolve) => { settle = resolve; });
    },

    /** The wallet's balance changed while the dialog is open: the rows and Buy follow. */
    setBalance(next) {
      balance = Number.isInteger(next) ? next : null;
      render();
    },

    close: () => dialog.close(),
    get isOpen() { return dialog.isOpen; },
    /** 'idle', 'ready', 'buying' or 'error'; for tests. */
    get phase() { return phase; },
    /** The request id of the open dialog; for tests. */
    get requestId() { return requestId; },
    element: dialog.element,
  };
}
