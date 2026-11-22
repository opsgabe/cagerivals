// The Customize tab of the gym (spec 4.5, 5.4): categories on the left (a strip on top of the grid on a small screen)
// and an item grid on the right. Body has the Fighter, Height and Weight pickers and the body sliders; Skin, Shorts and
// Gloves have a grid of cards, each Equipped, Owned or (with a wallet) Locked. Hovering or focusing a card shows
// it on the fighter without keeping it; clicking or pressing Enter equips it. Like every screen module it builds its own
// DOM, knows nothing about the 3D scene or the game service, and gets what it needs from the page:
//
//   const customize = createCustomize({
//     roster,
//     catalog: () => service.inventory.catalog(),          // Promise<Result> of CatalogItem[]
//     equip: (slot, itemId) => service.inventory.equip(slot, itemId),   // Promise<Result>
//   });
//   gym.mount(customize.panel);                            // the gym's overlay holds it
//   customize.setInventory(service.inventory.current());   // owned and equipped, again on every change
//   customize.setWallet({ on: true, balance: 1250 });      // the service has a wallet: priced items are listed as Locked
//   customize.onBuy((item, card) => ...);                  // a Locked card was pressed: the page opens the buy confirm
//   customize.setBody({ model, height, weight });  customize.setShape({ arms: 3 });
//   customize.setActive(true);                             // the tab is open: the catalog loads the first time
//   customize.onPreview((patch, item) => ...);             // a hover or focus; patch null means put the look back
//   customize.onBody((field, value) => ...);  customize.onShape((shape) => ...);  customize.onCategory((id) => ...);
//
// The panel has a fixed size and the grid scrolls inside it, so nothing moves when the catalog arrives or a message
// appears (spec 7.2). Every card says its state in words, never by colour alone, and the text of an item is set as text.
// Styles are in gym-customize.css.

import {
  button, channel, el, formatCash, setAttr, setHidden, setText,
} from './kit.js';
import { attachRoving } from './focus-nav.js';
import { createBodySection, shapeKeysFor } from './body-sliders.js';
import {
  POSE_OF, cardAction, cardsFor, categoriesFor, createPreviewGate, previewPatch, previewingLine,
} from './customize-model.js';
import { bodyOptions } from './look.js';

const FIELD_LABELS = { model: 'Fighter', height: 'Height', weight: 'Weight class' };
const SKELETON_CARDS = 6;
const FALLBACK_COLUMNS = 3;

let count = 0;

// Puts `nodes` in `parent` in order, touching the DOM only when the list really changed: moving a focused button out of
// its parent and back would take its focus with it.
function setChildren(parent, nodes) {
  const now = [...parent.children];
  if (now.length === nodes.length && now.every((node, index) => node === nodes[index])) return;
  parent.replaceChildren(...nodes);
}

// The touch rule of spec D24: a screen that cannot hover previews on the first tap.
const touchOnly = () => typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(hover: none)').matches;

export function createCustomize({ roster, catalog, equip }) {
  const uid = `cr-cust-${++count}`;
  const channels = {
    preview: channel(), body: channel(), shape: channel(), category: channel(), buy: channel(),
  };

  // What the screen knows. Nothing here is the source of truth: the service and the stores are, and the page hands
  // their answers in.
  let items = []; // CatalogItem[]
  let catalogState = 'idle'; // idle | loading | ready | failed
  let catalogError = '';
  let inventory = { owned: [], equipped: {} };
  let body = {};
  let shape = null;
  let category = 'body';
  let active = false;
  let busy = false;
  let pending = null; // { slot, itemId } while an equip waits for its answer
  let previewId = null;
  let message = '';
  let hasInventory = false;
  let hasWallet = false; // the service has a wallet, so items that cost Cage Cash are listed (as Locked)
  let balance = null; // Cage Cash now, or null while the wallet has not answered

  // ---- DOM ----

  const panel = el('div', 'cr-cust');
  panel.hidden = true;

  const cats = el('div', 'cr-cust-cats');
  cats.setAttribute('role', 'tablist');
  cats.setAttribute('aria-label', 'Customize');

  const sheet = el('section', 'cr-cust-panel');
  sheet.setAttribute('role', 'tabpanel');
  const title = el('h2', 'cr-cust-title');
  title.id = `${uid}-title`;
  const scroll = el('div', 'cr-cust-scroll');
  const grid = el('div', 'cr-cust-grid');
  grid.setAttribute('role', 'group');

  // The line under the grid: a failed equip or a catalog that did not load, in the contract's plain words.
  const line = el('div', 'cr-cust-line');
  const lineText = el('p', 'cr-cust-line-text');
  lineText.setAttribute('role', 'alert');
  const lineRetry = button('cr-cust-retry', 'Try again');
  lineRetry.hidden = true;
  line.append(lineText, lineRetry);
  line.hidden = true;

  // Body: the pickers and the sliders. Built once; the cards are rebuilt as the state changes.
  const bodyPane = el('div', 'cr-cust-body');
  const selects = {};
  const options = bodyOptions(roster);
  for (const field of ['model', 'height', 'weight']) {
    if (!options[field]) continue;
    const id = `${uid}-${field}`;
    const wrap = el('div', 'cr-field');
    const label = el('label', 'cr-field-label', FIELD_LABELS[field]);
    label.htmlFor = id;
    const select = el('select', 'cr-field-select');
    select.id = id;
    select.name = field;
    for (const [text, value] of options[field]) select.add(new Option(text, value));
    select.addEventListener('change', () => {
      if (busy) return;
      body = { ...body, [field]: select.value };
      channels.body.emit(field, select.value);
    });
    wrap.append(label, select);
    bodyPane.append(wrap);
    selects[field] = select;
  }
  const shapeKeys = shapeKeysFor(roster?.shape);
  const bodySection = shapeKeys.length > 0
    ? createBodySection({
      idPrefix: `${uid}-shape`,
      cornerLabel: 'Your',
      keys: shapeKeys,
      initial: null,
      onChange: (next) => { channels.shape.emit(next); },
    })
    : null;
  if (bodySection) {
    bodySection.element.open = true;
    bodyPane.append(bodySection.element);
  }

  scroll.append(bodyPane, grid);
  sheet.append(title, scroll, line);
  panel.append(cats, sheet);

  // ---- Categories ----

  let catList = [];
  const catButtons = new Map();

  function renderCategories() {
    catList = categoriesFor({
      roster, items, hasInventory, wallet: hasWallet, loaded: catalogState === 'ready',
    });
    if (!catList.some((c) => c.id === category)) category = catList[0]?.id ?? 'body';
    for (const [id, node] of catButtons) {
      if (!catList.some((c) => c.id === id)) {
        node.remove();
        catButtons.delete(id);
      }
    }
    for (const entry of catList) {
      if (catButtons.has(entry.id)) continue;
      const node = button('cr-cust-cat', '');
      node.setAttribute('role', 'tab');
      node.id = `${uid}-cat-${entry.id}`;
      node.dataset.category = entry.id;
      const marker = el('span', 'cr-cust-cat-marker', '>');
      marker.setAttribute('aria-hidden', 'true');
      node.append(marker, el('span', 'cr-cust-cat-label', entry.label));
      node.addEventListener('click', () => choose(entry.id, true));
      catButtons.set(entry.id, node);
    }
    setChildren(cats, catList.map((entry) => catButtons.get(entry.id)));
    for (const [id, node] of catButtons) {
      const on = id === category;
      node.setAttribute('aria-selected', String(on));
      node.classList.toggle('is-on', on);
    }
    catNav.refresh();
  }

  const catNav = attachRoving(cats, {
    items: () => [...catButtons.values()],
    orientation: 'both',
    selected: (node) => node.getAttribute('aria-selected') === 'true',
    // An arrow only moves focus (the tab strip's rule); choosing is Enter, Space or a click, which a button already does.
  });

  function choose(id, fromUser) {
    if (!catList.some((c) => c.id === id) || (id === category && !fromUser)) return;
    const changed = id !== category;
    category = id;
    if (changed) {
      dropPreview();
      showLine('');
    }
    renderCategories();
    renderPanel();
    if (changed) channels.category.emit(id, POSE_OF[id] ?? 'body');
  }

  // ---- The panel for the chosen category ----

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

  function showLine(text, { retry = false } = {}) {
    message = text;
    setText(lineText, text);
    setHidden(line, !text);
    setHidden(lineRetry, !(retry && text));
  }

  function renderPanel() {
    const entry = catList.find((c) => c.id === category);
    setText(title, entry ? entry.label : 'Customize');
    sheet.setAttribute('aria-labelledby', catButtons.has(category) ? catButtons.get(category).id : title.id);
    const isBody = category === 'body';
    setHidden(bodyPane, !isBody);
    setHidden(grid, isBody);
    sheet.dataset.category = category;
    // A catalog that did not load speaks in the grid it would have filled, with a way to try again.
    if (isBody) showLine('');
    else if (catalogState === 'failed') showLine(catalogError, { retry: true });
    else if (message === catalogError && catalogError) showLine('');
    renderCards();
  }

  let cardNodes = []; // { node, item }
  const words = new WeakMap(); // card node -> the element that says its state
  let gridNav = null;

  function renderCards() {
    if (category === 'body') return;
    if (catalogState === 'loading' || catalogState === 'idle') {
      // Cards of the right size where the real ones will be, so nothing moves when the catalog arrives.
      setChildren(grid, Array.from({ length: SKELETON_CARDS }, () => {
        const card = el('div', 'cr-cust-card is-skeleton');
        card.setAttribute('aria-hidden', 'true');
        return card;
      }));
      grid.setAttribute('aria-busy', 'true');
      cardNodes = [];
      return;
    }
    grid.removeAttribute('aria-busy');
    const cards = cardsFor({
      slot: category, items, inventory, pending, previewId, balance, wallet: hasWallet,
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
    gridNav?.refresh();
  }

  function makeCard(card) {
    const node = button('cr-cust-card', '');
    node.dataset.item = card.id;
    const swatch = el('span', 'cr-cust-swatch');
    swatch.setAttribute('aria-hidden', 'true');
    // The colour of the item, set as a style value from the catalog (a '#rrggbb' the roster checked), never as markup.
    swatch.style.backgroundColor = card.value;
    const name = el('span', 'cr-cust-card-name', card.label);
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
    const word = touch && card.previewing ? (card.state === 'locked' ? `Buy, ${formatCash(card.price)} Cage Cash` : 'Equip')
      : card.previewing ? 'Previewing' : card.text;
    setText(words.get(node), word);
  }

  function activate(id) {
    if (busy || !active) return;
    const card = cardNodes.find((entry) => entry.item.id === id)?.item;
    const item = itemOf(id);
    if (!card || !item) return;
    const action = cardAction(card, { touch: touchOnly(), previewId });
    if (action === 'preview') {
      gate.show({ ...item, id });
    } else if (action === 'equip') {
      doEquip(item);
    } else if (action === 'buy') {
      // A Locked card opens the buy confirm; this panel never spends anything itself (spec 4.5).
      showLine('');
      channels.buy.emit({ ...item }, cardNodes.find((entry) => entry.item.id === id).node);
    }
  }

  async function doEquip(item) {
    if (pending) return;
    showLine('');
    pending = { slot: item.slot, itemId: item.id };
    renderCards();
    let result;
    try {
      result = await equip(item.slot, item.id);
    } catch {
      result = { ok: false, error: { message: 'That could not be saved. Try again.' } };
    }
    pending = null;
    if (!result.ok) showLine(result.error.message, { retry: false });
    renderCards();
  }

  // ---- Catalog ----

  async function loadCatalog() {
    if (catalogState === 'loading') return;
    catalogState = 'loading';
    catalogError = '';
    showLine('');
    renderCategories();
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
      renderCategories();
      renderPanel();
      return;
    }
    items = result.value;
    catalogState = 'ready';
    renderCategories();
    renderPanel();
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

  function setBusyState(next) {
    busy = Boolean(next);
    panel.classList.toggle('is-busy', busy);
    for (const select of Object.values(selects)) select.disabled = busy;
    bodySection?.setDisabled(busy);
    renderCards();
  }

  renderCategories();
  renderPanel();

  return {
    /** The element for the gym's overlay: gym.mount(customize.panel). */
    panel,

    /**
     * The tab is open or closed. Opening loads the catalog the first time (and again after a failure); closing takes
     * a preview off the fighter, so a hover never survives the tab.
     */
    setActive(on) {
      const now = Boolean(on);
      if (now === active) return;
      active = now;
      panel.hidden = !now;
      if (!now) {
        dropPreview();
        return;
      }
      if (catalogState === 'idle' || catalogState === 'failed') {
        if (hasInventory) loadCatalog();
        else { catalogState = 'ready'; renderCategories(); renderPanel(); }
      }
      choose(category, true);
    },
    get active() { return active; },

    /** Whether the service has an inventory at all; without one only Body is offered. */
    setHasInventory(on) {
      hasInventory = Boolean(on);
      if (!hasInventory) {
        catalogState = 'ready';
        items = [];
      }
      renderCategories();
      renderPanel();
    },

    /**
     * { on, balance }: whether the service has a wallet, and the balance in it (null while it has not answered). With a
     * wallet the items that cost Cage Cash are listed as Locked, each with its price and, when short, how much more.
     */
    setWallet(next) {
      hasWallet = Boolean(next?.on);
      balance = hasWallet && Number.isInteger(next?.balance) && next.balance >= 0 ? next.balance : null;
      renderCategories();
      renderPanel();
    },

    /** { owned, equipped } from the service, on every change. */
    setInventory(state) {
      inventory = { owned: state?.owned ?? [], equipped: state?.equipped ?? {} };
      renderCards();
    },

    /** The body picks and the sliders shown now: { model, height, weight } and a shape or null. */
    setBody(next) {
      body = { ...next };
      for (const [field, select] of Object.entries(selects)) {
        if (body[field] !== undefined && select.value !== String(body[field])) select.value = String(body[field]);
      }
    },
    setShape(next) {
      shape = next ?? null;
      bodySection?.set(shape);
    },

    /** Locks every control while a fight loads. */
    setBusy: setBusyState,

    /** Says a line under the grid in the contract's plain words (a purchase that found the item gone); '' clears it. */
    say(text) {
      showLine(text ? String(text) : '');
    },

    /** The category on show: 'body', 'skin', 'shorts' or 'gloves'. */
    get category() { return category; },
    get categories() { return catList.map((c) => c.id); },
    setCategory: (id) => choose(id, false),

    /** The pose the camera takes for the category on show. */
    get pose() { return POSE_OF[category] ?? 'body'; },

    /** The line under the grid, for tests: '' when there is none. */
    get message() { return message; },
    get previewId() { return previewId; },
    get catalogState() { return catalogState; },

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

    /** Focus to the chosen category (the tab was just opened with the keyboard). */
    focusCategory() {
      catNav.focusCurrent();
    },

    onPreview: (cb) => channels.preview.add(cb),
    onBody: (cb) => channels.body.add(cb),
    onShape: (cb) => channels.shape.add(cb),
    onCategory: (cb) => channels.category.add(cb),
    // cb(item, card): a Locked card was pressed (or its second tap on touch); the page opens the buy confirm.
    onBuy: (cb) => channels.buy.add(cb),
  };
}

