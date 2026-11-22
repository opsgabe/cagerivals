// The Shop tab of the gym (spec 4.5, 5.5): a panel over the right of the scene with the things that cost Cage Cash, as the
// same cards Customize uses (Locked, Owned or Equipped), filter buttons on top (All, Shorts, Gloves) and the player's
// balance in the header. Hovering or focusing a card shows it on the fighter without keeping it, so a Locked item can be
// seen before it is paid for. Pressing a Locked card asks the page to open the buy confirm (src/ui/buy-dialog.js); the
// Shop never spends anything itself. Like every screen module it builds its own DOM and knows nothing about the 3D scene
// or the game service; the page hands in what it needs:
//
//   const shop = createShop({
//     catalog: () => service.inventory.catalog(),                       // Promise<Result> of CatalogItem[]
//     equip: (slot, itemId) => service.inventory.equip(slot, itemId),   // Promise<Result>: the Equip button after a purchase
//   });
//   gym.mount(shop.panel, { insets: () => shop.insets() });
//   shop.setInventory(service.inventory.current());                     // owned and equipped, again on every change
//   shop.setWallet({ status: 'ready', balance: 1250 });                 // 'ready', 'loading' or 'error'
//   shop.setActive(true);                                               // the tab is open: the catalog loads the first time
//   shop.onBuy((item, card) => ...);  shop.onPreview((patch, item, line) => ...);
//   shop.bought(item);                                                  // after a purchase: the line with an Equip button
//   shop.dismiss();                                                     // Escape: takes that line away; true when it did
//
// The panel has the size and place of Customize's (it shares those rules and the cards in gym-customize.css), and the grid
// scrolls inside it, so nothing moves when the catalog arrives or a line appears (spec 7.2). Every card says its state in
// words, never by colour alone, and the text of an item is set as text. Styles are in gym-shop.css.

import {
  button, channel, el, formatCash, setAttr, setHidden, setText,
} from './kit.js';
import { attachRoving } from './focus-nav.js';
import { cardAction, createPreviewGate, previewPatch, previewingLine } from './customize-model.js';
import {
  boughtLine, equippedLine, ownedNote, ownsEverything, shopCards, shopFilters, walletFace,
} from './shop-model.js';

const SKELETON_CARDS = 6;
const FALLBACK_COLUMNS = 3;

let count = 0;

// The touch rule of spec D24: a screen that cannot hover previews on the first tap.
const touchOnly = () => typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(hover: none)').matches;

// Puts `nodes` in `parent` in order, touching the DOM only when the list really changed: moving a focused button out of
// its parent and back would take its focus with it.
function setChildren(parent, nodes) {
  const now = [...parent.children];
  if (now.length === nodes.length && now.every((node, index) => node === nodes[index])) return;
  parent.replaceChildren(...nodes);
}

export function createShop({ catalog, equip }) {
  const uid = `cr-shop-${++count}`;
  const channels = { buy: channel(), preview: channel() };

  let items = []; // CatalogItem[]
  let catalogState = 'idle'; // idle | loading | ready | failed
  let catalogError = '';
  let inventory = { owned: [], equipped: {} };
  let wallet = { status: 'loading', balance: null };
  let filter = 'all';
  let active = false;
  let busy = false;
  let pending = null; // { slot, itemId } while the Equip button waits for its answer
  let previewId = null;
  let boughtItem = null; // the item the line offers to put on
  let note = '';
  let problem = '';

  // ---- DOM ----

  const panel = el('div', 'cr-shop');
  panel.hidden = true;

  const sheet = el('section', 'cr-cust-panel cr-shop-panel');
  const head = el('div', 'cr-shop-head');
  const title = el('h2', 'cr-cust-title cr-shop-title', 'Shop');
  title.id = `${uid}-title`;
  sheet.setAttribute('aria-labelledby', title.id);
  const balanceText = el('p', 'cr-shop-balance');
  balanceText.setAttribute('role', 'status');
  const balanceWords = el('span', 'cr-shop-balance-words', 'Cage Cash');
  const balanceFigure = el('span', 'cr-shop-balance-figure');
  balanceText.append(balanceWords, ' ', balanceFigure);
  head.append(title, balanceText);

  const filters = el('div', 'cr-shop-filters');
  filters.setAttribute('role', 'group');
  filters.setAttribute('aria-label', 'Show');

  const scroll = el('div', 'cr-cust-scroll');
  const grid = el('div', 'cr-cust-grid');
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-labelledby', title.id);
  const empty = el('p', 'cr-shop-empty');
  empty.hidden = true;
  scroll.append(grid, empty);

  // A line that says what just happened or what a click did (not an error): after a purchase it carries the Equip button.
  const noteRow = el('div', 'cr-shop-note');
  const noteText = el('p', 'cr-shop-note-text');
  noteText.setAttribute('role', 'status');
  const equipButton = button('cr-shop-equip', 'Equip');
  equipButton.hidden = true;
  noteRow.append(noteText, equipButton);
  noteRow.hidden = true;

  // The line for a catalog that did not load or an equip that failed, in the contract's plain words.
  const line = el('div', 'cr-cust-line');
  const lineText = el('p', 'cr-cust-line-text');
  lineText.setAttribute('role', 'alert');
  const lineRetry = button('cr-cust-retry', 'Try again');
  lineRetry.hidden = true;
  line.append(lineText, lineRetry);
  line.hidden = true;

  sheet.append(head, filters, scroll, noteRow, line);
  panel.append(sheet);

  // ---- Filters ----

  let filterList = [];
  const filterButtons = new Map();

  function renderFilters() {
    filterList = shopFilters(items);
    if (!filterList.some((entry) => entry.id === filter)) filter = 'all';
    for (const [id, node] of filterButtons) {
      if (!filterList.some((entry) => entry.id === id)) {
        node.remove();
        filterButtons.delete(id);
      }
    }
    for (const entry of filterList) {
      if (filterButtons.has(entry.id)) continue;
      const node = button('cr-shop-filter', '');
      node.dataset.filter = entry.id;
      // The brackets mark the chosen filter (a shape, not only the gold); a screen reader hears only the label.
      const open = el('span', 'cr-shop-filter-mark', '[');
      const close = el('span', 'cr-shop-filter-mark', ']');
      open.setAttribute('aria-hidden', 'true');
      close.setAttribute('aria-hidden', 'true');
      node.append(open, el('span', 'cr-shop-filter-label', entry.label), close);
      node.addEventListener('click', () => choose(entry.id));
      filterButtons.set(entry.id, node);
    }
    setChildren(filters, filterList.map((entry) => filterButtons.get(entry.id)));
    setHidden(filters, filterList.length === 0);
    for (const [id, node] of filterButtons) {
      const on = id === filter;
      setAttr(node, 'aria-pressed', String(on));
      node.classList.toggle('is-on', on);
    }
    filterNav.refresh();
  }

  const filterNav = attachRoving(filters, {
    items: () => [...filterButtons.values()],
    orientation: 'horizontal',
    selected: (node) => node.getAttribute('aria-pressed') === 'true',
    // An arrow moves focus; choosing is Enter, Space or a click.
  });

  function choose(id) {
    if (busy || id === filter || !filterList.some((entry) => entry.id === id)) return;
    filter = id;
    dropPreview();
    clearNote();
    renderFilters();
    renderCards();
  }

  // ---- The balance in the header ----

  function renderBalance() {
    const face = walletFace({ status: wallet.status, balance: wallet.balance, link: false });
    setText(balanceFigure, face.figure);
    balanceText.dataset.status = face.status;
    setAttr(balanceText, 'aria-label', face.status === 'ready' ? `${balanceWords.textContent} ${face.figure}` : face.label);
  }

  // ---- Preview ----

  const gate = createPreviewGate({
    onPreview(item) {
      previewId = item.id;
      channels.preview.emit(previewPatch(item), item, previewingLine(item));
      renderCards();
    },
    onRestore() {
      previewId = null;
      channels.preview.emit(null, null, '');
      renderCards();
    },
  });

  function dropPreview() {
    gate.reset();
    if (previewId !== null) {
      previewId = null;
      channels.preview.emit(null, null, '');
    }
  }

  // ---- Lines ----

  function showNote(text, item = null) {
    // The Equip button is about to go while it has focus: the card it was about is the nearest thing that stays.
    const holder = text === '' && noteRow.contains(document.activeElement);
    const wasFor = boughtItem;
    note = text;
    boughtItem = item;
    setText(noteText, text);
    setHidden(noteRow, !text);
    setHidden(equipButton, !item);
    if (item) setAttr(equipButton, 'aria-label', `Equip ${item.label} ${item.slot}`);
    if (holder) (cardNodes.find((entry) => entry.item.id === wasFor?.id) ?? cardNodes[0])?.node.focus({ preventScroll: true });
  }

  function clearNote() {
    if (note !== '') showNote('');
  }

  function showProblem(text, { retry = false } = {}) {
    problem = text;
    setText(lineText, text);
    setHidden(line, !text);
    setHidden(lineRetry, !(retry && text));
  }

  // ---- Cards ----

  let cardNodes = []; // { node, item }
  const words = new WeakMap(); // card node -> the element that says its state
  let gridNav = null;

  function renderCards() {
    if (catalogState === 'loading' || catalogState === 'idle') {
      // Cards of the right size where the real ones will be, so nothing moves when the catalog arrives.
      setChildren(grid, Array.from({ length: SKELETON_CARDS }, () => {
        const card = el('div', 'cr-cust-card is-skeleton');
        card.setAttribute('aria-hidden', 'true');
        return card;
      }));
      grid.setAttribute('aria-busy', 'true');
      setHidden(grid, false);
      setHidden(empty, true);
      cardNodes = [];
      return;
    }
    grid.removeAttribute('aria-busy');
    const cards = shopCards({
      items, inventory, balance: wallet.status === 'ready' ? wallet.balance : null, filter, previewId, pending,
    });
    const touch = touchOnly();
    const next = cards.map((card) => {
      const existing = cardNodes.find((entry) => entry.item.id === card.id);
      const node = existing ? existing.node : makeCard(card);
      paintCard(node, card, touch);
      return { node, item: card };
    });
    cardNodes = next;
    setChildren(grid, next.map((entry) => entry.node));
    // Everything for sale is owned: say so, in the grid's place. Nothing for sale (a failed catalog) says nothing here.
    const owned = catalogState === 'ready' && ownsEverything(items, inventory);
    setHidden(grid, owned || next.length === 0);
    setHidden(empty, !(owned || (catalogState === 'ready' && next.length === 0)));
    setText(empty, owned ? 'You own everything in the shop.' : 'Nothing is for sale right now.');
    gridNav?.refresh();
  }

  function makeCard(card) {
    const node = button('cr-cust-card cr-shop-card', '');
    node.dataset.item = card.id;
    const swatch = el('span', 'cr-cust-swatch');
    swatch.setAttribute('aria-hidden', 'true');
    // The colour of the item, set as a style value from the catalog (a '#rrggbb' the roster checked), never as markup.
    swatch.style.backgroundColor = card.value;
    const name = el('span', 'cr-cust-card-name cr-shop-card-name', card.name);
    const state = el('span', 'cr-cust-card-state');
    const mark = el('span', 'cr-cust-card-mark');
    mark.setAttribute('aria-hidden', 'true');
    const word = el('span', 'cr-cust-card-word');
    words.set(node, word);
    state.append(mark, word);
    node.append(swatch, name, state);
    node.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'touch') return;
      gate.enter(currentCard(card.id));
    });
    node.addEventListener('pointerleave', (event) => {
      if (event.pointerType !== 'touch') gate.leave();
    });
    node.addEventListener('focus', () => gate.enter(currentCard(card.id)));
    node.addEventListener('blur', () => gate.leave());
    node.addEventListener('click', () => activate(card.id));
    return node;
  }

  const currentCard = (id) => cardNodes.find((entry) => entry.item.id === id)?.item ?? { id };
  const itemOf = (id) => items.find((item) => item.id === id);

  function paintCard(node, card, touch) {
    node.dataset.state = card.state;
    node.classList.toggle('is-previewing', card.previewing);
    // A toggle: pressed means worn. aria-disabled keeps a focused card focusable while busy (the shared rule).
    setAttr(node, 'aria-pressed', String(card.state === 'equipped'));
    setAttr(node, 'aria-busy', card.busy ? 'true' : null);
    setAttr(node, 'aria-disabled', busy ? 'true' : null);
    const word = touch && card.previewing && card.state === 'locked' ? `Buy, ${formatCash(card.price)} Cage Cash`
      : card.previewing ? 'Previewing' : card.text;
    setText(words.get(node), word);
  }

  function activate(id) {
    if (busy || !active) return;
    const card = cardNodes.find((entry) => entry.item.id === id);
    const item = itemOf(id);
    if (!card || !item) return;
    const action = cardAction(card.item, { touch: touchOnly(), previewId });
    clearNote();
    showProblem('');
    if (action === 'preview') {
      gate.show({ ...item, id });
    } else if (action === 'buy') {
      channels.buy.emit({ ...item }, card.node);
    } else {
      // Owned or Equipped: the Shop does not equip, Customize does. Say so.
      showNote(ownedNote());
    }
  }

  // ---- The Equip button after a purchase ----

  async function doEquip() {
    const item = boughtItem;
    if (!item || pending || busy) return;
    pending = { slot: item.slot, itemId: item.id };
    setAttr(equipButton, 'aria-busy', 'true');
    renderCards();
    let result;
    try {
      result = await equip(item.slot, item.id);
    } catch {
      result = { ok: false, error: { message: 'That could not be saved. Try again.' } };
    }
    pending = null;
    setAttr(equipButton, 'aria-busy', null);
    if (result.ok) {
      // The Equip button goes with the line; focus, if it was there, goes to the card (the equipped line replaces the
      // bought one, so showNote does not empty it: the card is named here).
      const holder = equipButton.contains(document.activeElement);
      showNote(equippedLine(item));
      if (holder) cardNodes.find((entry) => entry.item.id === item.id)?.node.focus({ preventScroll: true });
    } else {
      showProblem(result.error.message);
    }
    renderCards();
  }
  equipButton.addEventListener('click', () => { doEquip(); });

  // ---- Catalog ----

  async function loadCatalog() {
    if (catalogState === 'loading') return;
    catalogState = 'loading';
    catalogError = '';
    showProblem('');
    renderFilters();
    renderCards();
    let result;
    try {
      result = await catalog();
    } catch {
      result = { ok: false, error: { message: 'The list of items did not load. Try again.' } };
    }
    if (!result.ok) {
      catalogState = 'failed';
      catalogError = result.error.message;
      items = [];
      showProblem(catalogError, { retry: true });
      renderFilters();
      renderCards();
      return;
    }
    items = result.value;
    catalogState = 'ready';
    if (problem === catalogError && catalogError) showProblem('');
    renderFilters();
    renderCards();
  }
  lineRetry.addEventListener('click', () => { if (catalogState === 'failed') loadCatalog(); });

  // ---- Grid navigation: one Tab stop, arrows move in two dimensions ----

  gridNav = attachRoving(grid, {
    items: () => cardNodes.map((entry) => entry.node),
    orientation: 'grid',
    columns: () => {
      const columns = globalThis.getComputedStyle?.(grid)?.gridTemplateColumns;
      const found = typeof columns === 'string' ? columns.split(' ').filter(Boolean).length : 0;
      return found > 0 ? found : FALLBACK_COLUMNS;
    },
    selected: (node) => node.getAttribute('aria-pressed') === 'true',
  });

  renderBalance();
  renderFilters();
  renderCards();

  return {
    /** The element for the gym's overlay: gym.mount(shop.panel). */
    panel,

    /**
     * The tab is open or closed. Opening loads the catalog the first time (and again after a failure); closing takes a
     * preview off the fighter and the line about the last purchase away.
     */
    setActive(on) {
      const now = Boolean(on);
      if (now === active) return;
      active = now;
      panel.hidden = !now;
      if (!now) {
        dropPreview();
        clearNote();
        return;
      }
      if (catalogState === 'idle' || catalogState === 'failed') loadCatalog();
    },
    get active() { return active; },

    /** { owned, equipped } from the service, on every change. */
    setInventory(state) {
      inventory = { owned: state?.owned ?? [], equipped: state?.equipped ?? {} };
      renderCards();
    },

    /** { status: 'ready'|'loading'|'error', balance }: the header, and what each Locked card says about the shortfall. */
    setWallet(next) {
      wallet = { status: next?.status ?? 'ready', balance: Number.isInteger(next?.balance) ? next.balance : null };
      if (wallet.status === 'ready' && wallet.balance === null) wallet.status = 'error';
      renderBalance();
      renderCards();
    },

    /** Locks every control while a fight loads. */
    setBusy(next) {
      busy = Boolean(next);
      panel.classList.toggle('is-busy', busy);
      for (const node of filterButtons.values()) setAttr(node, 'aria-disabled', busy ? 'true' : null);
      setAttr(equipButton, 'aria-disabled', busy ? 'true' : null);
      renderCards();
    },

    /** An item was bought: the line says so and offers to put it on. Nothing is worn until the player presses Equip. */
    bought(item) {
      dropPreview();
      showProblem('');
      showNote(boughtLine(item), { ...item });
    },

    /** Escape: takes the line about a purchase away. True when there was one. */
    dismiss() {
      if (!active || note === '') return false;
      showNote('');
      return true;
    },

    /** An error the page wants said under the grid (a purchase that found the item gone). */
    say(text) {
      clearNote();
      showProblem(text ? String(text) : '');
    },

    /**
     * The room this panel leaves for the fighter, in pixels from the right and the bottom of the window, or null while it
     * is hidden: a side panel gives a right inset, a sheet that spans the window (a phone held upright) a bottom one.
     */
    insets() {
      if (panel.hidden) return null;
      const box = sheet.getBoundingClientRect();
      const width = globalThis.innerWidth;
      const height = globalThis.innerHeight;
      if (box.left <= 1 && box.right >= width - 1) return { right: 0, bottom: Math.max(0, height - box.top) };
      return { right: Math.max(0, width - box.left), bottom: 0 };
    },

    get filter() { return filter; },
    setFilter: choose,
    get filters() { return filterList.map((entry) => entry.id); },
    get catalogState() { return catalogState; },
    get message() { return problem; },
    get note() { return note; },
    get previewId() { return previewId; },

    onBuy: (cb) => channels.buy.add(cb),
    onPreview: (cb) => channels.preview.add(cb),
  };
}
