// Shows the gym's DOM on its own, over a plain dark backdrop and with made-up data, so it can be checked and
// photographed without loading the arena or the 3D gym. No game service is involved: the buttons only log what they
// would do. (The real page draws the 3D gym under this; open /?screen=gym for that.)
//
//   /tools/preview/?scene=gym                      the gym (default)
//   &show=busy | error | errorlong | loading | failed | lost | room | private | noname | skeleton | nowebgl
//                                                  a fight loading, a failed fight, a fighter that is slow, could not
//                                                  load or lost the graphics, in a room, Private Room chosen, no name
//                                                  yet, the static skeleton from index.html, the no-WebGL message;
//                                                  errorlong is a failed fight with a loader's long message and a room
//                                                  chip, the tallest the error box gets
//   &show=topbar | profile-menu | status-kinds | text-large | settings
//                                                  the top bar with all five tabs (the strip is drawn from two on; the
//                                                  real page has one tab until step 3), the profile menu open (with
//                                                  &tabs=1 for the real page's four items), five bars one under the
//                                                  other, one per connection state, the whole gym at Larger text (or
//                                                  &size=large), the Settings dialog with its Text size row
//   &show=customize | customize-skin | customize-shorts | customize-gloves | customize-error | customize-loading | customize-nocatalog
//                                                  the Customize tab (Body, Skin, Shorts or Gloves), with an equip that
//                                                  fails, a catalog that is still loading, one that did not load; the
//                                                  cards are real ones over the fake inventory, and hovering one
//                                                  previews it (the preview has no fighter; the caption says what it
//                                                  would show). Add &touch=1 to act as a screen with no hover.
//   &show=shop | shop-confirm | shop-poor | shop-confirm-poor | shop-error | shop-empty | shop-loading | shop-bought | shop-failed | wallet-loading | customize-locked
//                                                  the Shop tab and the Locked cards of Customize over the fake wallet and
//                                                  inventory (in memory, a balance of 1,250 unless &balance=N): the grid, the
//                                                  buy confirm for Gold shorts, a balance that is too low (the cards say how
//                                                  much more, and the confirm says why Buy is off), a catalog that did not
//                                                  load, everything owned, a catalog on its way, the line after a purchase
//                                                  with its Equip button, a purchase that fails; wallet-loading shows the
//                                                  figure as ---- before the wallet has answered; customize-locked is the
//                                                  Shorts category with its priced colours. The buttons work.
//   &show=friends | friends-open | requests | friends-empty | friends-error | friends-loading | party-invited | party-full | party-picker | report | block
//                                                  the social side over an in-memory stand-in for the service (it keeps
//                                                  friends, requests, blocks and a party, and the buttons work): the Gym tab with the
//                                                  friends handle, the panel open, the Social tab (with sent requests and blocked),
//                                                  an empty list, a failed add and a failed row action, the first snapshot still
//                                                  on its way, a party invite that came in, a party of two, the invite picker, the
//                                                  report dialog, the block question
//   &show=spotlight | spotlight-record | quickmatch | searching | found | sparring
//                                                  the Spotlight card at the top left (a shop item, or the record as plain
//                                                  text; the default shows the item), and the mode card with Quick Match
//                                                  in it; searching, found and sparring are the card and the panel above it
//                                                  while a Quick Match search runs, a pairing is made, and the CPU fallback
//                                                  starts (Cancel works: it ends the state)
//   &tabs=1|5                                      how many tabs the bar has (default 1, as the real page; topbar,
//                                                  profile-menu and text-large use 5); &tab=customize marks one selected
//   &status=local | online | connecting | offline | error     the connection state (default local)
//   &name=Some+Long+Name                           the player's name (default Kai), for checking how the bar copes
//   &backdrop=off                                  show the preview's 3D floor behind the UI
//
// For checks in the browser console: window.cageRivalsGymPreview = { gym, nameDialog }.

import { createGym } from '../../../src/ui/gym.js';
import { createGymTopbar } from '../../../src/ui/gym-topbar.js';
import { createSettings } from '../../../src/ui/settings.js';
import { DEFAULT_PREFERENCES } from '../../../src/ui/preferences.js';
import { applyTextSize } from '../../../src/ui/kit.js';
import { createNameDialog } from '../../../src/ui/name-dialog.js';
import { showNoWebgl } from '../../../src/shell/gym-shell.js';
import { GAME_VERSION } from '../../../src/services/config.js';
import { HONESTY_LINE } from '../../../src/ui/lobby.js';
import { fail, ok } from '../../../src/services/contract.js';
import { createCustomize } from '../../../src/ui/gym-customize.js';
import { createShop } from '../../../src/ui/gym-shop.js';
import { createBuyDialog } from '../../../src/ui/buy-dialog.js';
import { itemName } from '../../../src/ui/shop-model.js';
import { createWallet } from '../../../src/services/fake/wallet.js';
import { KEYS } from '../../../src/services/fake/store.js';
import { CATALOG, pricedItems } from '../../../src/services/catalog.js';
import { createSocialShell } from '../../../src/shell/gym-social-shell.js';
import { createInventory } from '../../../src/services/fake/inventory.js';
import { createStore } from '../../../src/services/fake/store.js';
import { loadLook } from '../../../src/ui/look.js';
import { SHAPE_KEYS } from '../../../src/shell/fight-contract.js';

function addStyles(files) {
  return Promise.all(files.map((file) => new Promise((resolve) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL(`../../../src/ui/${file}`, import.meta.url).href;
    link.onload = resolve;
    link.onerror = resolve;
    document.head.append(link);
  })));
}

// The same markup as the #boot skeleton in index.html (which the real page paints before any script runs).
function addSkeleton() {
  const boot = document.createElement('div');
  boot.id = 'boot';
  boot.setAttribute('role', 'status');
  boot.innerHTML = `
    <span id="boot-text" class="cr-visually-hidden">Getting the gym ready</span>
    <div class="cr-boot-bar" aria-hidden="true"><span class="cr-boot-block"></span><span class="cr-boot-block"></span><span class="cr-boot-block"></span></div>
    <div class="cr-gym-silhouette" aria-hidden="true"><span class="cr-gym-silhouette-head"></span><span class="cr-gym-silhouette-torso"></span><span class="cr-gym-silhouette-legs"></span></div>
    <div class="cr-boot-spot" aria-hidden="true"></div>
    <div class="cr-boot-col" aria-hidden="true"></div>
    <div class="cr-boot-rail" aria-hidden="true"><span class="cr-boot-block"></span><span class="cr-boot-block"></span><span class="cr-boot-block"></span><span class="cr-boot-block"></span></div>`;
  document.body.append(boot);
  return boot;
}

const TABS = [
  { id: 'gym', label: 'Gym' }, { id: 'customize', label: 'Customize' }, { id: 'shop', label: 'Shop' },
  { id: 'career', label: 'Career' }, { id: 'social', label: 'Social' },
];
// The real roster's tables, copied so the preview needs no fight module (the real page reads them from src/gameplay).
const ROSTER = {
  models: [{ id: 'Male', label: 'Male' }, { id: 'Female', label: 'Female' }],
  skins: { Light: '#f1d2bb', Tan: '#d6a173', Olive: '#b08355', Brown: '#7d5236', Dark: '#4a2f22' },
  colors: { Red: '#c0182b', Blue: '#1d4fd6', Black: '#1a1a1a', White: '#e8e8e8', Gold: '#d4a017', Green: '#1f8a3a', Purple: '#6b2fb3' },
  heights: { 'Short (172 cm)': '1.72', 'Average (180 cm)': '1.80', 'Tall (190 cm)': '1.90' },
  weights: { Lightweight: {}, Middleweight: {}, Heavyweight: {} },
  defaults: [{
    model: 'Male', height: '1.80', weight: 'Middleweight', skin: '#d6a173', shorts: '#c0182b', gloves: '#1a1a1a',
  }],
  shape: SHAPE_KEYS,
};

// The Customize tab over the fake inventory (in memory), with the same wiring the page does in gym-shell.js, minus the
// 3D fighter: a preview shows only its caption.
async function customizePreview(gym, show, params) {
  const inventory = createInventory({ store: createStore(null), roster: ROSTER });
  const category = show.split('-')[1];
  const failing = show === 'customize-error';
  if (params.get('touch') === '1') {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (query) => (query === '(hover: none)' ? { matches: true, addEventListener() {}, removeEventListener() {} } : real(query));
  }
  const customize = createCustomize({
    roster: ROSTER,
    catalog: () => (show === 'customize-loading' ? new Promise(() => {}) : show === 'customize-nocatalog'
      ? Promise.resolve(fail('TIMEOUT', 'The service did not answer. Check your connection and try again.')) : inventory.catalog()),
    equip: (slot, itemId) => (failing ? Promise.resolve(fail('STORAGE_UNAVAILABLE')) : inventory.equip(slot, itemId)),
  });
  gym.mount(customize.panel, { insets: () => customize.insets() });
  customize.setHasInventory(true);
  inventory.subscribe((state) => customize.setInventory(state));
  customize.setBody(loadLook(ROSTER, null));
  customize.onPreview((patch, item, line) => {
    console.info(`[preview] preview ${JSON.stringify(patch)}`);
    gym.setCaption(line);
  });
  customize.onCategory((id, pose) => console.info(`[preview] category ${id} pose ${pose}`));
  customize.onBody((field, value) => console.info(`[preview] body ${field} ${value}`));
  customize.onShape((shape) => console.info(`[preview] shape ${JSON.stringify(shape)}`));
  gym.onTabChange((id) => customize.setActive(gym.isOpen && id === 'customize'));
  gym.setTab('customize');
  customize.setActive(true);
  await new Promise((resolve) => { setTimeout(resolve, 0); }); // the catalog answers on the next tick; the cosmetic categories follow it
  if (['skin', 'shorts', 'gloves'].includes(category)) customize.setCategory(category);
  window.cageRivalsGymPreview.customize = customize;
  window.cageRivalsGymPreview.inventory = inventory;
}


// ---- The Shop and the Locked cards of Customize, over the fake wallet and inventory (in memory) ----

// A storage that keeps what it is given for this page only, so a purchase in the preview really changes the balance.
function memoryBacking() {
  const map = new Map();
  return { getItem: (key) => (map.has(key) ? map.get(key) : null), setItem: (key, value) => { map.set(key, String(value)); }, removeItem: (key) => { map.delete(key); } };
}

async function shopPreview(gym, ui, show, params) {
  const store = createStore(memoryBacking());
  const balance = Number.isInteger(Number(params.get('balance'))) && params.get('balance') !== null ? Number(params.get('balance')) : (show === 'shop-poor' || show === 'shop-confirm-poor' ? 120 : 1250);
  store.write(KEYS.wallet, { version: 1, revision: 1, balance, entries: [], seen: [] });
  if (show === 'shop-empty') {
    store.write(KEYS.inventory, { version: 1, revision: 1, owned: pricedItems().map((item) => item.id), equipped: {} });
  }
  const wallet = createWallet({ store });
  const inventory = createInventory({ store, roster: ROSTER, wallet });
  const failing = show === 'shop-failed';
  const shop = createShop({
    catalog: () => (show === 'shop-loading' ? new Promise(() => {}) : show === 'shop-error'
      ? Promise.resolve(fail('TIMEOUT', 'The service did not answer. Check your connection and try again.')) : inventory.catalog()),
    equip: (slot, itemId) => inventory.equip(slot, itemId),
  });
  const buy = createBuyDialog(ui, {
    purchase: (request) => (failing ? Promise.resolve(fail('TIMEOUT', 'The service did not answer. Check your connection and try again.')) : inventory.purchase(request)),
  });
  const customize = createCustomize({
    roster: ROSTER,
    catalog: () => inventory.catalog(),
    equip: (slot, itemId) => inventory.equip(slot, itemId),
  });
  gym.mount(customize.panel, { insets: () => customize.insets() });
  gym.mount(shop.panel, { insets: () => shop.insets() });
  customize.setHasInventory(true);
  let now = null;
  gym.setWallet({ status: 'loading' });
  shop.setWallet({ status: 'loading' });
  if (show !== 'wallet-loading') {
    wallet.subscribe((state) => {
      now = state.balance;
      gym.setWallet({ status: 'ready', balance: now });
      shop.setWallet({ status: 'ready', balance: now });
      customize.setWallet({ on: true, balance: now });
      buy.setBalance(now);
    });
  }
  inventory.subscribe((state) => { customize.setInventory(state); shop.setInventory(state); });
  customize.setBody(loadLook(ROSTER, null));
  for (const panel of [shop, customize]) {
    panel.onPreview((patch, item, line) => {
      console.info(`[preview] preview ${JSON.stringify(patch)}`);
      gym.setCaption(line);
    });
  }
  gym.onDismiss(() => shop.dismiss());
  const requestBuy = async (item, card) => {
    const outcome = await buy.open(item, { balance: now, opener: card });
    console.info(`[preview] buy ${outcome.status} ${item.id} ${outcome.balanceAfter ?? ''}`);
    if (outcome.status === 'bought') {
      if (gym.tab === 'shop') shop.bought(item);
      else gym.setNotice(`Bought ${itemName(item)}. Pick its card to wear it.`);
    } else if (outcome.status === 'gone') (gym.tab === 'shop' ? shop : customize).say(outcome.message);
  };
  shop.onBuy(requestBuy);
  customize.onBuy(requestBuy);
  gym.onTabChange((id) => {
    shop.setActive(gym.isOpen && id === 'shop');
    customize.setActive(gym.isOpen && id === 'customize');
  });
  const onCustomize = show === 'customize-locked';
  gym.setTab(onCustomize ? 'customize' : 'shop');
  shop.setActive(!onCustomize);
  customize.setActive(onCustomize);
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  if (onCustomize) customize.setCategory('shorts');
  if (show === 'shop-confirm' || show === 'shop-confirm-poor' || show === 'shop-failed') {
    document.querySelector('.cr-shop-card[data-item="shorts-gold"]').click();
  }
  if (show === 'shop-bought') {
    document.querySelector('.cr-shop-card[data-item="shorts-gold"]').click();
    document.querySelector('.cr-buy-confirm').click();
  }
  window.cageRivalsGymPreview.shop = shop;
  window.cageRivalsGymPreview.buy = buy;
  window.cageRivalsGymPreview.wallet = wallet;
  window.cageRivalsGymPreview.inventory = inventory;
  window.cageRivalsGymPreview.customize = customize;
  void CATALOG;
}

// ---- The social side, over an in-memory stand-in for the service ----

const PEOPLE = {
  mara: ['Mara Vale', 'online', { kind: 'party', code: 'pt-mara' }],
  rook: ['Rook Ames', 'online', null],
  sam: ['Sam Okoye', 'lobby', { kind: 'room', code: 'ABC234' }],
  dex: ['Dex Moreau', 'away', null],
  juno: ['Juno Park', 'offline', null],
};
const EXTRA = { tess: 'Tess Ford', vex: 'Vex Ito' };
const person = (id) => ({ id, displayName: PEOPLE[id]?.[0] ?? EXTRA[id] ?? id });

// A service with the parts the screens call: friends, requests, blocks, reports and a party, all kept in memory, with the
// answers a real one gives (a name nobody has is USER_UNAVAILABLE, a second request is REQUEST_PENDING, and so on).
function stubService(show) {
  const me = { id: 'p-preview', displayName: 'Kai' };
  const social = {
    revision: 1,
    friends: show === 'friends-empty' || show === 'friends-loading' ? [] : Object.keys(PEOPLE).map((id) => ({
      id, displayName: PEOPLE[id][0], presence: PEOPLE[id][1], lastSeenAt: null, joinable: PEOPLE[id][2], fighter: null,
    })),
    incoming: show === 'friends-empty' ? [] : [
      { id: 'q-1', direction: 'in', person: person('tess'), sentAt: 1 }, { id: 'q-2', direction: 'in', person: person('vex'), sentAt: 2 },
    ],
    outgoing: show === 'requests' ? [{ id: 'q-3', direction: 'out', person: { id: 'lio', displayName: 'Lio Tran' }, sentAt: 3 }] : [],
    blocked: show === 'requests' ? [{ id: 'zed', displayName: 'Zed Black' }] : [],
  };
  const state = { party: null, selfId: 'kai', incoming: [] };
  if (show === 'party-invited') {
    state.incoming = [{ id: 'iv-1', partyId: 'pt-mara', person: person('mara'), expiresAt: Date.now() + 60000 }];
    state.party = null;
  }
  if (show === 'party-full' || show === 'party-picker') {
    const look = ROSTER.defaults[0];
    state.party = {
      id: 'pt-kai', revision: 3, hostId: 'kai', status: 'open', roomCode: null, invites: [], emote: null,
      members: [
        {
          person: { id: 'kai', displayName: 'Kai' }, slot: 0, ready: true, fighter: look, presence: 'online', connection: 'connected',
        },
        {
          person: person('rook'), slot: 1, ready: show === 'party-full', fighter: { ...look, shorts: '#1d4fd6' }, presence: 'online', connection: 'connected',
        },
      ],
    };
  }
  if (show === 'party-picker') {
    state.party = null;
  }
  const subs = { social: new Set(), party: new Set() };
  const emit = (kind) => {
    const value = kind === 'social' ? social : state;
    if (kind === 'social') value.revision += 1;
    for (const cb of subs[kind]) cb(structuredClone(value));
  };
  const find = (list, id) => list.find((x) => x.id === id);
  const done = (value) => Promise.resolve(ok(value));
  const error = (code, message) => Promise.resolve(fail(code, message));
  const wait = (ms, make) => new Promise((resolve) => { setTimeout(() => resolve(make()), ms); });
  const failing = show === 'friends-error';
  return {
    kind: 'local',
    capabilities: {
      practiceGuest: true, quickMatch: false, inventory: false, social: 'local', party: true,
    },
    identity: { get: () => me, setDisplayName: (name) => done({ displayName: name }) },
    rooms: { current: () => null, subscribe: (cb) => { cb(null); return () => {}; }, join: () => done(), create: () => done() },
    social: {
      current: () => structuredClone(social),
      subscribe(cb) {
        subs.social.add(cb);
        if (show === 'friends-loading') return () => subs.social.delete(cb);
        cb(structuredClone(social));
        return () => subs.social.delete(cb);
      },
      add(name) {
        const id = name.toLowerCase();
        if (failing) return error('USER_UNAVAILABLE');
        if (id === 'kai') return error('SELF_TARGET');
        if (PEOPLE[id.split(' ')[0]] && social.friends.some((f) => f.displayName.toLowerCase() === id)) return error('ALREADY_FRIENDS');
        if (!Object.values(PEOPLE).some(([n]) => n.toLowerCase() === id)) return error('USER_UNAVAILABLE');
        return wait(250, () => {
          social.outgoing.push({ id: `q-${social.outgoing.length + 10}`, direction: 'out', person: { id, displayName: name }, sentAt: Date.now() });
          emit('social');
          return ok({ request: { person: { id, displayName: name } } });
        });
      },
      accept(id) {
        const request = find(social.incoming, id);
        if (!request) return error('REQUEST_NOT_FOUND');
        social.incoming = social.incoming.filter((r) => r.id !== id);
        social.friends.push({
          id: request.person.id, displayName: request.person.displayName, presence: 'offline', lastSeenAt: null, joinable: null, fighter: null,
        });
        emit('social');
        return done({ friend: person(request.person.id) });
      },
      decline(id) {
        social.incoming = social.incoming.filter((r) => r.id !== id);
        emit('social');
        return done();
      },
      cancel(id) {
        social.outgoing = social.outgoing.filter((r) => r.id !== id);
        emit('social');
        return done();
      },
      remove(id) {
        if (failing) return error('FRIEND_NOT_FOUND');
        social.friends = social.friends.filter((f) => f.id !== id);
        emit('social');
        return done();
      },
      block(id) {
        const who = social.friends.find((f) => f.id === id) ?? social.incoming.find((r) => r.person.id === id)?.person ?? { id, displayName: id };
        social.friends = social.friends.filter((f) => f.id !== id);
        social.incoming = social.incoming.filter((r) => r.person.id !== id);
        social.blocked.push({ id, displayName: who.displayName });
        emit('social');
        return wait(250, () => ok());
      },
      unblock(id) {
        social.blocked = social.blocked.filter((p) => p.id !== id);
        emit('social');
        return done();
      },
      report: (id, reason) => (reason ? wait(250, () => ok()) : error('INVALID_REASON')),
    },
    party: {
      current: () => structuredClone(state),
      subscribe(cb) {
        subs.party.add(cb);
        cb(structuredClone(state));
        return () => subs.party.delete(cb);
      },
      invite(id) {
        if (failing) return error('FRIEND_OFFLINE');
        const invite = { id: 'iv-9', partyId: 'pt-kai', person: person(id), expiresAt: Date.now() + 60000 };
        state.party = {
          id: 'pt-kai', revision: 1, hostId: 'kai', status: 'open', roomCode: null, invites: [invite], emote: null,
          members: [{ person: { id: 'kai', displayName: 'Kai' }, slot: 0, ready: false, fighter: null, presence: 'online', connection: 'connected' }],
        };
        emit('party');
        return done({ invite });
      },
      cancelInvite() {
        state.party = null;
        emit('party');
        return done();
      },
      accept(id) {
        const invite = find(state.incoming, id);
        if (!invite) return error('INVITE_NOT_FOUND');
        state.incoming = [];
        state.party = {
          id: invite.partyId, revision: 2, hostId: invite.person.id, status: 'open', roomCode: null, invites: [], emote: null,
          members: [
            { person: invite.person, slot: 0, ready: false, fighter: null, presence: 'online', connection: 'connected' },
            { person: { id: 'kai', displayName: 'Kai' }, slot: 1, ready: false, fighter: null, presence: 'online', connection: 'connected' },
          ],
        };
        emit('party');
        return done({ party: state.party });
      },
      decline() {
        state.incoming = [];
        emit('party');
        return done();
      },
      join: () => error('INVITE_NOT_FOUND'),
      leave() {
        state.party = null;
        emit('party');
        return done();
      },
      kick() {
        if (state.party) state.party.members.pop();
        emit('party');
        return done();
      },
      setReady(ready) {
        state.party.members.find((m) => m.person.id === 'kai').ready = ready;
        emit('party');
        return done();
      },
      setFighter: () => done(),
      emote: () => done(),
    },
    dispose() {},
  };
}

// The social side wired the way the page wires it (src/shell/gym-social-shell.js), with a stand-in for the 3D stage.
async function socialPreview(gym, ui, show) {
  const service = stubService(show);
  const stage = { fighter: null, setPartner: (look) => console.info(`[preview] partner ${look ? 'shown' : 'none'}`), playPartner() {}, relayout() {} };
  const shell = createSocialShell({
    gym,
    ui,
    service,
    roster: ROSTER,
    stage,
    lookChoice: () => ROSTER.defaults[0],
    go: (name) => { console.info(`[preview] go ${name}`); gym.setTab(name); },
    params: new URLSearchParams(show === 'friends-open' || show === 'friends-empty' || show === 'friends-error' || show === 'friends-loading' ? 'friends=open' : ''),
  });
  gym.onTabChange((id) => shell.setTab(id));
  gym.onBusy(() => {});
  window.cageRivalsGymPreview.social = shell;
  window.cageRivalsGymPreview.service = service;
  shell.setTab(gym.tab);
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  return { service, shell };
}

const KINDS = ['local', 'online', 'connecting', 'offline', 'error'];

// Five top bars, one under the other, each in one connection state: the word and the dot of every kind side by side.
function statusKinds(ui) {
  const stack = document.createElement('div');
  stack.className = 'cr-gym'; // the gym's own rules (hidden menus, box sizes) apply inside this class
  stack.style.cssText = 'display:grid;align-content:start;gap:12px;pointer-events:auto';
  KINDS.forEach((kind, index) => {
    const bar = createGymTopbar({ uid: `cr-gym-kinds-${index}` });
    bar.element.style.position = 'relative';
    bar.setTabs(TABS);
    bar.setIdentity({ displayName: 'Kai' });
    bar.setRecord('5-1-0');
    bar.setStatus({ kind, text: 'Local test mode: online rooms work between tabs on this device' });
    stack.append(bar.element);
  });
  ui.append(stack);
}

export async function build({ THREE }) {
  const params = new URLSearchParams(window.location.search);
  const show = params.get('show') ?? 'default';

  await addStyles(['base.css', 'dialogs.css', 'gym.css', 'gym-customize.css', 'gym-shop.css', 'gym-social.css', 'settings.css', 'menu.css']);
  const size = params.get('size') ?? (show === 'text-large' ? 'larger' : 'normal');
  applyTextSize(size);

  if (show === 'skeleton' || show === 'nowebgl') {
    addSkeleton();
    if (show === 'nowebgl') showNoWebgl();
    document.documentElement.dataset.gl = show === 'nowebgl' ? 'none' : '';
    return { object: new THREE.Group() };
  }

  if (params.get('backdrop') !== 'off') {
    const backdrop = document.createElement('div');
    backdrop.style.cssText = 'position:fixed;inset:0;background:var(--cr-gym-backdrop-image, #0d1335)'; // the rooftop's night, as the veil paints it
    document.body.append(backdrop);
  }
  const ui = document.createElement('div');
  ui.id = 'ui';
  document.body.append(ui);

  if (show === 'status-kinds') {
    statusKinds(ui);
    return { object: new THREE.Group() };
  }

  let name = show === 'noname' ? '' : (params.get('name') ?? 'Kai');
  const gym = createGym(ui, { gameVersion: GAME_VERSION, quickMatch: ['quickmatch', 'searching', 'found', 'sparring'].includes(show) });
  const nameDialog = createNameDialog(ui, {
    async onSave(next) {
      await new Promise((resolve) => { setTimeout(resolve, 400); });
      name = next;
      gym.setIdentity({ displayName: name });
      return ok({ displayName: name });
    },
  });

  const social = ['friends', 'friends-open', 'requests', 'friends-empty', 'friends-error', 'friends-loading', 'party-invited', 'party-full', 'party-picker', 'report', 'block'].includes(show);
  const fiveTabs = ['topbar', 'profile-menu', 'text-large'].includes(show) || params.get('tabs') === '5';
  const socialTabs = [TABS[0], TABS[1], TABS[4]];
  const shopShow = show.startsWith('shop') || show === 'wallet-loading' || show === 'customize-locked';
  gym.setTabs(social ? socialTabs : shopShow ? [TABS[0], TABS[1], TABS[2], TABS[4]] : fiveTabs ? TABS : TABS.slice(0, show.startsWith('customize') ? 2 : 1));
  // The wallet is in the bar of the topbar states too, so the bar is seen as it is with a wallet.
  if (['topbar', 'profile-menu', 'text-large', 'default'].includes(show)) gym.setWallet({ status: 'ready', balance: Number(params.get('balance') ?? 1250) });
  if (params.get('tab')) gym.setTab(params.get('tab'));
  gym.onTab((id) => {
    console.info(`[preview] tab ${id}`);
    gym.setTab(id);
  });
  gym.setIdentity({ displayName: name });
  gym.setRecord('5-1-0');
  gym.setStatus({ kind: params.get('status') ?? 'local', text: 'Local test mode: online rooms work between tabs on this device' });
  gym.setFighterState(show === 'loading' ? 'slow' : ['failed', 'lost'].includes(show) ? show : 'ready');
  gym.onEditName((button) => nameDialog.open(name, button));
  gym.onFight((mode) => console.info(`[preview] fight ${mode}`));
  gym.onMatchOptions(() => console.info('[preview] match options'));
  gym.onReturnToRoom(() => console.info('[preview] return to room'));
  gym.onTour(() => console.info('[preview] tour'));
  gym.onSettings(() => console.info('[preview] settings'));
  gym.onControls(() => console.info('[preview] controls'));
  gym.onRetry(() => console.info('[preview] retry'));
  gym.onTaunt(() => console.info('[preview] taunt'));
  gym.onFighterRetry(() => console.info('[preview] fighter retry'));
  window.cageRivalsGymPreview = { gym, nameDialog };

  gym.show();
  // Spotlight: the cheapest thing in the shop not yet owned (a real catalog item), or the record, as the page's rule says (src/ui/gym-spotlight.js).
  if (show === 'spotlight-record') gym.setSpotlight({ kind: 'record', kicker: 'Your record', title: '5-1-0', line: '5 wins, 1 loss, 0 draws' });
  else if (!show.startsWith('customize') && !shopShow && !social) {
    gym.setSpotlight({
      kind: 'item', kicker: 'In the Shop', title: 'Gold gloves', line: '250 Cage Cash', swatch: '#d4a017', target: 'shop',
    });
    gym.onSpotlight((target) => console.info(`[preview] spotlight to ${target}`));
  }
  if (show.startsWith('customize') && show !== 'customize-locked') await customizePreview(gym, show, params);
  if (shopShow) await shopPreview(gym, ui, show, params);
  if (social) {
    const { service, shell } = await socialPreview(gym, ui, show === 'report' || show === 'block' ? 'friends-open' : show);
    if (show === 'requests') gym.setTab('social');
    if (show === 'party-picker') {
      // No party yet: slot 2 reads [+ Invite] and its picker is open.
      shell.partyUi.element.querySelector('.cr-party-empty').click();
    }
    if (show === 'report' || show === 'block') {
      await new Promise((resolve) => { setTimeout(resolve, 0); });
      const more = document.querySelector('.cr-soc-panel .cr-soc-more');
      more.click();
      document.querySelector(`.cr-soc-panel .cr-soc-menu-item[data-item="${show}"]`).click();
    }
    if (show === 'friends-error') {
      // A failed add and a failed row action, the words of both on screen.
      const input = document.querySelector('.cr-soc-panel .cr-soc-input');
      input.value = 'Nobody Here';
      document.querySelector('.cr-soc-panel .cr-soc-add').dispatchEvent(new Event('submit', { cancelable: true }));
      document.querySelector('.cr-soc-panel .cr-soc-friend .cr-soc-invite')?.click();
      void service;
    }
  }
  if (['searching', 'found', 'sparring'].includes(show)) {
    const states = {
      searching: {
        status: 'searching',
        elapsed: '0:05',
        title: 'Looking for an opponent',
        line: 'If nobody answers in 8 seconds you spar against the CPU.',
        hint: 'Nobody else is searching. Open a second tab and search there to test Quick Match.',
        honesty: HONESTY_LINE,
      },
      found: {
        status: 'found', title: 'Match found: Rook', line: 'The fight starts in a moment.', hint: 'Your opponent is another tab of this browser.', honesty: HONESTY_LINE,
      },
      sparring: {
        status: 'sparring', title: 'Sparring partner (CPU)', line: 'Nobody else is searching, so you spar against the CPU instead.', hint: '', honesty: '',
      },
    };
    gym.setQuick(states[show]);
    gym.onQuickCancel(() => {
      console.info('[preview] quick cancel');
      gym.setQuick(null);
    });
  }
  if (show === 'busy') gym.setBusy(true);
  if (show === 'error') gym.setError('The fight could not be loaded. Character_Male_45.fbx was not found (404).', { retry: true });
  if (show === 'errorlong') {
    gym.setRoomBadge({ code: 'ABC234', status: 'lobby', match: null });
    gym.setError('The fight could not be loaded. Failed to fetch assets/models/characters/male/Character_Male_45.fbx: 404 Not Found. Check your connection and try again.', { retry: true });
  }
  if (show === 'room') gym.setRoomBadge({ code: 'ABC234', status: 'lobby', match: null });
  if (show === 'private') gym.setMode('private');
  if (show === 'profile-menu') document.querySelector('.cr-gym-chip').click();
  if (show === 'settings') {
    const settings = createSettings(ui, {
      preferences: { ...DEFAULT_PREFERENCES, textSize: size },
      effective: { tier: 'medium', glow: true, shadows: false, pixelRatio: 1, storage: true },
      onChange: (next) => applyTextSize(next.textSize),
      gameVersion: GAME_VERSION,
    });
    settings.open(document.querySelector('.cr-gym-settings'));
    window.cageRivalsGymPreview.settings = settings;
  }

  return { object: new THREE.Group() };
}
