// The Gym's top bar (spec 3.2, 4.2): the wordmark, the tab strip, and on the right the profile chip with its menu, the
// Settings button and the connection status. src/ui/gym.js builds one and lays the rest of the screen under it. Like
// every screen module it builds its own DOM and knows nothing about the game service: the page hands it the player's
// name, record, wallet and connection state, and listens for what the player picks.
//
//   const bar = createGymTopbar({ uid: 'cr-gym-1', locked: () => busy || hidden });
//   bar.setTabs([{ id: 'gym', label: 'Gym' }, ...]);   // the strip is drawn only from two tabs on (D18)
//   bar.setTab('gym');                                  // which one is selected
//   bar.setIdentity({ displayName: 'Kai' });  bar.setRecord('4-1-0');
//   bar.setWallet({ status: 'ready', balance: 1250 });  // Cage Cash, a link to the Shop tab when there is one; null leaves it out
//   bar.setStatus({ kind: 'local', text: '...' });
//   bar.onTab((id, button) => ...);  bar.onEditName((button) => ...);  bar.onSettings(...); ...
//
// The bar has a fixed height and every figure in it sits in a box of its own size (the name is cut at 12 letters, the
// record has a fixed box), so nothing in it moves when data arrives (spec 7.2). Styles are in gym.css.

import { STATUS_WORDS, button, channel, el, setAttr, setHidden, setText } from './kit.js';
import { attachRoving } from './focus-nav.js';
import { walletFace } from './shop-model.js';

// The profile menu, in order. Career is there only while a Career tab exists (absent beats coming later).
const MENU = [
  { id: 'editName', label: 'Edit name' },
  { id: 'career', label: 'Career' },
  { id: 'controls', label: 'Controls' },
  { id: 'tour', label: 'Arena tour' },
];

export function createGymTopbar({ uid, locked = () => false } = {}) {
  const channels = {
    tab: channel(),
    editName: channel(),
    controls: channel(),
    tour: channel(),
    settings: channel(),
  };
  const guarded = (handler) => (event) => {
    if (locked()) return;
    handler(event);
  };

  const element = el('header', 'cr-gym-bar');
  const wordmark = el('h1', 'cr-gym-wordmark', 'CAGE RIVALS');
  wordmark.id = `${uid}-title`;

  // ---- Tab strip ----

  const strip = el('div', 'cr-gym-tabs');
  strip.setAttribute('role', 'tablist');
  strip.setAttribute('aria-label', 'Sections');
  strip.hidden = true; // one tab is no tab
  let tabs = []; // { id, label, node }
  let selected = '';

  const tabNodes = () => tabs.map((tab) => tab.node);
  const tabNav = attachRoving(strip, {
    items: tabNodes,
    orientation: 'horizontal',
    selected: (node) => node.getAttribute('aria-selected') === 'true',
    onMove: (node) => reveal(node),
  });

  // The strip scrolls inside itself when the tabs do not fit; a selected or focused tab is brought into view, with the
  // next one half visible at the edge so it is clear there is more. Done by hand: scrollIntoView could move the page.
  function reveal(node) {
    if (strip.hidden || !node) return;
    const box = strip.getBoundingClientRect();
    const at = node.getBoundingClientRect();
    const peek = 24;
    if (at.left < box.left) strip.scrollLeft -= box.left - at.left + peek;
    else if (at.right > box.right) strip.scrollLeft += at.right - box.right + peek;
  }

  function renderTabs() {
    for (const tab of tabs) {
      const on = tab.id === selected;
      setAttr(tab.node, 'aria-selected', String(on));
      tab.node.classList.toggle('is-on', on);
    }
    // The selected tab is the Tab stop; arrow keys move it while focus is in the strip.
    tabNav.setCurrent(tabs.find((tab) => tab.id === selected)?.node ?? null);
  }

  // How many are waiting on a tab ('(2)' after its name; 0 draws nothing but keeps the room).
  const badges = new Map();
  function paintBadge(tab) {
    const n = badges.get(tab.id) ?? 0;
    const [, , badge, said] = tab.node.children;
    setText(badge, n > 0 ? `(${n})` : '');
    setText(said, n > 0 ? `, ${n} waiting` : '');
    if (n > 0) tab.node.dataset.badge = String(n);
    else delete tab.node.dataset.badge;
  }

  function setTabs(list) {
    const next = [];
    const seen = new Set();
    for (const entry of Array.isArray(list) ? list : []) {
      const id = typeof entry?.id === 'string' ? entry.id : '';
      const label = typeof entry?.label === 'string' ? entry.label : '';
      if (!id || !label || seen.has(id)) continue;
      seen.add(id);
      next.push({ id, label });
    }
    tabs = next.map(({ id, label }) => {
      const node = button('cr-gym-tab', '');
      node.setAttribute('role', 'tab');
      node.dataset.tab = id;
      // The brackets are the marker of the selected tab, kept in the box either way so a new selection moves nothing;
      // a screen reader hears only the label.
      const open = el('span', 'cr-gym-tab-mark', '[');
      const close = el('span', 'cr-gym-tab-mark', ']');
      open.setAttribute('aria-hidden', 'true');
      close.setAttribute('aria-hidden', 'true');
      // A count in text, never only a dot (spec 3.1). Its box is always there, so a number arriving moves nothing.
      const badge = el('span', 'cr-gym-tab-badge');
      badge.setAttribute('aria-hidden', 'true');
      const said = el('span', 'cr-visually-hidden');
      node.append(open, el('span', 'cr-gym-tab-label', label), badge, said, close);

      node.addEventListener('click', guarded(() => {
        if (id !== selected) channels.tab.emit(id, node);
      }));
      return { id, label, node };
    });
    strip.replaceChildren(...tabNodes());
    for (const tab of tabs) paintBadge(tab);
    if (!seen.has(selected)) selected = tabs[0]?.id ?? '';
    setHidden(strip, tabs.length < 2);
    renderTabs();
    updateMenu();
    renderWallet();
  }

  // ---- Profile chip and its menu ----

  const cluster = el('div', 'cr-gym-cluster');
  const profile = el('div', 'cr-gym-profile');
  const chip = button('cr-gym-chip', '');
  chip.id = `${uid}-chip`;
  chip.setAttribute('aria-haspopup', 'menu');
  chip.setAttribute('aria-expanded', 'false');
  chip.setAttribute('aria-controls', `${uid}-menu`);
  const chipName = el('span', 'cr-gym-profile-name');
  // Hidden until there is a record, but its box stays reserved (CSS), so the bar does not move when it arrives.
  const chipRecord = el('span', 'cr-gym-profile-record');
  chipRecord.hidden = true;
  const chipArrow = el('span', 'cr-gym-chip-arrow');
  chipArrow.setAttribute('aria-hidden', 'true');
  chip.append(chipName, chipRecord, chipArrow);

  const menu = el('div', 'cr-gym-menu');
  menu.id = `${uid}-menu`;
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-labelledby', chip.id);
  menu.hidden = true;
  const items = MENU.map((entry) => {
    const node = button('cr-gym-menu-item', entry.label);
    node.setAttribute('role', 'menuitem');
    node.tabIndex = -1;
    node.dataset.item = entry.id;
    return { ...entry, node };
  });
  menu.append(...items.map((item) => item.node));
  profile.append(chip, menu);
  const menuNav = attachRoving(menu, { items: () => items.map((item) => item.node), orientation: 'vertical', tabStop: false });

  let menuOpen = false;
  let displayName = '';
  let record = '';

  function updateMenu() {
    // Career is offered while the strip has a Career tab to go to.
    const career = items.find((item) => item.id === 'career');
    setHidden(career.node, !tabs.some((tab) => tab.id === 'career'));
    setText(items[0].node, displayName ? 'Edit name' : 'Set name');
  }

  function openMenu() {
    if (locked() || menuOpen) return;
    menuOpen = true;
    menu.hidden = false;
    chip.setAttribute('aria-expanded', 'true');
    items.find((item) => !item.node.hidden).node.focus({ preventScroll: true });
  }

  function closeMenu({ restoreFocus = true } = {}) {
    if (!menuOpen) return false;
    menuOpen = false;
    menu.hidden = true;
    chip.setAttribute('aria-expanded', 'false');
    if (restoreFocus) chip.focus({ preventScroll: true });
    return true;
  }

  chip.addEventListener('click', guarded(() => (menuOpen ? closeMenu() : openMenu())));
  chip.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' && !menuOpen) {
      event.preventDefault();
      openMenu();
    }
  });
  menu.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
    } else if (event.key === 'Tab') {
      closeMenu({ restoreFocus: false });
    }
  });
  // A press anywhere else closes it.
  const onPointerdown = (event) => {
    if (menuOpen && !profile.contains(event.target)) closeMenu({ restoreFocus: false });
  };
  document.addEventListener('pointerdown', onPointerdown);

  for (const item of items) {
    item.node.addEventListener('click', guarded(() => {
      closeMenu({ restoreFocus: false });
      // The dialog, the tour or the tab that follows takes focus; the dialog hands it back to the chip.
      if (item.id === 'career') channels.tab.emit('career', chip);
      else channels[item.id].emit(chip);
    }));
  }

  function renderChip() {
    setText(chipName, displayName || 'Set name');
    chipName.classList.toggle('is-empty', !displayName);
    setText(chipRecord, record);
    setHidden(chipRecord, record === '');
    // The visible text is the start of the name, so the whole name goes here, and the arrow is not read.
    setAttr(chip, 'aria-label', `${displayName || 'Set name'}${record ? ` ${record}` : ''}. Profile menu.`);
    updateMenu();
  }

  // ---- Settings and connection status ----

  const settingsButton = button('cr-gym-settings', '');
  const gearIcon = el('span', 'cr-gym-gear-icon');
  gearIcon.setAttribute('aria-hidden', 'true');
  // Below 1366 px only the icon shows (CSS); the name stays for a screen reader at every size.
  settingsButton.append(gearIcon, el('span', 'cr-gym-gear-label', 'Settings'));
  settingsButton.addEventListener('click', guarded(() => channels.settings.emit(settingsButton)));

  const status = el('p', 'cr-gym-status');
  status.setAttribute('role', 'status');
  const statusKind = el('span', 'cr-gym-status-kind');
  const statusText = el('span', 'cr-gym-status-text');
  status.append(statusKind, statusText);
  status.hidden = true; // until the page says how the game is connected

  // ---- Wallet: Cage Cash, a button to the Shop tab (plain text while there is no Shop tab) ----

  // Both faces hold the same three parts: the long word, the short word (CSS shows one) and the figure in a box that is
  // always the same size, so a new balance never moves the bar. Neither is drawn until the page has a wallet to show.
  const faceOf = (node) => {
    const words = el('span', 'cr-gym-wallet-words');
    words.setAttribute('aria-hidden', 'true');
    words.append(el('span', 'cr-gym-wallet-long', 'Cage Cash'), el('span', 'cr-gym-wallet-short', 'CC'));
    const figure = el('span', 'cr-gym-wallet-figure');
    figure.setAttribute('aria-hidden', 'true');
    node.append(words, figure);
    return figure;
  };
  const walletLink = button('cr-gym-wallet', '');
  const walletLinkFigure = faceOf(walletLink);
  const walletPlain = el('p', 'cr-gym-wallet cr-gym-wallet-plain');
  const walletPlainFigure = faceOf(walletPlain);
  const walletSaid = el('span', 'cr-visually-hidden');
  walletPlain.append(walletSaid);
  walletPlain.setAttribute('role', 'status');
  walletLink.hidden = true;
  walletPlain.hidden = true;
  walletLink.addEventListener('click', guarded(() => channels.tab.emit('shop', walletLink)));
  let wallet = null; // { status, balance } or null

  function renderWallet() {
    const link = tabs.some((tab) => tab.id === 'shop');
    setHidden(walletLink, !wallet || !link);
    setHidden(walletPlain, !wallet || link);
    if (!wallet) return;
    const face = walletFace({ ...wallet, link });
    setText(walletLinkFigure, face.figure);
    setText(walletPlainFigure, face.figure);
    setAttr(walletLink, 'aria-label', face.label);
    setText(walletSaid, face.label);
    walletLink.dataset.status = face.status;
    walletPlain.dataset.status = face.status;
  }

  cluster.append(walletLink, walletPlain, profile, settingsButton, status);
  element.append(wordmark, strip, cluster);

  renderChip();

  const lockable = () => [walletLink, chip, settingsButton, ...tabNodes(), ...items.map((item) => item.node)];

  return {
    element,
    /** The controls a fight that is loading locks. */
    controls: lockable,

    /** [{ id, label }]: the tabs that exist. The strip is drawn from two on. */
    setTabs,
    /** Marks one tab selected (an unknown id leaves the choice as it was) and brings it into view. */
    setTab(id) {
      if (!tabs.some((tab) => tab.id === id)) return;
      selected = id;
      renderTabs();
      reveal(tabs.find((tab) => tab.id === id).node);
    },
    /** The number waiting on a tab (friend requests and party invites on Social); 0 clears it. */
    setBadge(id, count) {
      const n = Number.isInteger(count) && count > 0 ? count : 0;
      if ((badges.get(id) ?? 0) === n) return;
      badges.set(id, n);
      const tab = tabs.find((entry) => entry.id === id);
      if (tab) paintBadge(tab);
    },
    get tab() { return selected; },
    get tabIds() { return tabs.map((tab) => tab.id); },
    get tabsShown() { return !strip.hidden; },
    /** Focus on the selected tab (Escape from another tab puts it there). False when no strip is drawn. */
    focusTab() {
      if (strip.hidden) return false;
      const node = tabs.find((tab) => tab.id === selected)?.node;
      if (!node) return false;
      tabNav.setCurrent(node);
      node.focus({ preventScroll: true });
      reveal(node);
      return true;
    },

    setIdentity({ displayName: name } = {}) {
      displayName = typeof name === 'string' ? name.trim() : '';
      renderChip();
    },
    /**
     * { status, balance }: 'ready' with the balance, 'loading' (the figure reads ----, never a false 0) or 'error' (the
     * figure reads ?). null takes the wallet out of the bar (the service has none). It opens the Shop tab when there is one.
     */
    setWallet(next) {
      wallet = next ? { status: next.status, balance: next.balance ?? null } : null;
      renderWallet();
    },
    get walletShown() { return Boolean(wallet); },
    setRecord(value) {
      record = typeof value === 'string' && /^\d+-\d+-\d+$/.test(value.trim()) ? value.trim() : '';
      renderChip();
    },
    // { kind, text }: kind is one of local, online, connecting, offline, error. The word and the dot always show; the
    // longer text shows beside them where there is room.
    setStatus({ kind = 'local', text = '' } = {}) {
      const known = Object.hasOwn(STATUS_WORDS, kind) ? kind : 'offline';
      status.dataset.kind = known;
      setText(statusKind, STATUS_WORDS[known]);
      setText(statusText, text ? String(text) : '');
      setHidden(statusText, !text);
      setHidden(status, false);
    },

    get menuOpen() { return menuOpen; },
    /** Closes the profile menu if it is open and says whether it did: the second step of Escape (spec 3.4). */
    dismiss: () => closeMenu(),
    closeMenu,
    focusChip: () => chip.focus({ preventScroll: true }),
    /** The profile chip, for focus to return to. */
    chip,

    /** While a fight loads every control in the bar is locked, and an open menu closes. */
    setBusy(isBusy) {
      if (isBusy) closeMenu({ restoreFocus: false });
      for (const node of lockable()) setAttr(node, 'aria-disabled', isBusy ? 'true' : null);
    },

    onTab: (cb) => channels.tab.add(cb),
    onEditName: (cb) => channels.editName.add(cb),
    onControls: (cb) => channels.controls.add(cb),
    onTour: (cb) => channels.tour.add(cb),
    onSettings: (cb) => channels.settings.add(cb),

    dispose() {
      document.removeEventListener('pointerdown', onPointerdown);
      tabNav.dispose();
      menuNav.dispose();
    },
  };
}
