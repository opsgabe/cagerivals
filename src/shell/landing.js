// Which landing panel the menu screen shows, and what Escape does there (spec 3.4, 3.6, 3.8). The page keeps one
// current name; the five gym tabs share one panel, so showing 'customize' shows the gym panel on that tab.
//
//   const landing = createLanding({ gym, menu, onlineHub, lobby, hasRoom: () => Boolean(service.rooms.current()),
//     tabs: () => ['gym', ...] });
//   landing.show('gym', button);     // one panel visible, the rest hidden; a lobby with no room falls back to the hub
//   landing.is('online');            // what the page tests instead of comparing a string
//   landing.escape();                // the landing steps of the Escape table; true when it did something
//   screenFlow({ menu: landing.panels });
//
// The module touches no page element itself: the panels come in as arguments, so the rules (names, aliases, deep links
// and the Escape table) run and are tested in plain Node.

/** The five tabs of the gym panel, in the order the strip draws them. */
export const TAB_NAMES = Object.freeze(['gym', 'customize', 'shop', 'career', 'social']);
/** Every landing name. */
export const LANDING_NAMES = Object.freeze([...TAB_NAMES, 'setup', 'online', 'lobby']);
// Old names that still work in ?screen= links. 'menu' was the landing's name before the gym.
const ALIASES = Object.freeze({ menu: 'gym' });

/** True for the five names that show the gym panel. */
export const isGymName = (name) => TAB_NAMES.includes(name);

/**
 * A landing name from anything: an alias becomes its name and a name nobody knows becomes 'gym'.
 * @param {unknown} name
 * @returns {string}
 */
export function normalizeLanding(name) {
  const value = typeof name === 'string' ? (ALIASES[name] ?? name) : '';
  return LANDING_NAMES.includes(value) ? value : 'gym';
}

/**
 * What a test or preview link asks for (spec 3.6): the tab named by `tab` when this build has it, else the gym. An
 * invite (`?room=CODE`) wins and opens the online hub. A tab that exists in the game but not on this service (Shop
 * without a wallet) comes with a warning; a word that is no tab at all is quietly the gym.
 * @param {URLSearchParams} params
 * @param {{ tabs?: string[], invited?: boolean }} [options]  tabs: the tab names this build offers, invited: a room code came in the link
 * @returns {{ landing: string, friendsOpen: boolean, warning: string }}
 */
export function resolveLink(params, { tabs = ['gym'], invited = false } = {}) {
  const friendsOpen = params.get('friends') === 'open';
  if (invited) return { landing: 'online', friendsOpen, warning: '' };
  const asked = params.get('tab');
  if (!asked || asked === 'gym' || !isGymName(asked)) return { landing: 'gym', friendsOpen, warning: '' };
  if (!tabs.includes(asked)) {
    return { landing: 'gym', friendsOpen, warning: `[gym] there is no "${asked}" tab on this build; showing the gym` };
  }
  return { landing: asked, friendsOpen, warning: '' };
}

/**
 * The Escape table of spec 3.4 as a pure function. In order, the first thing that applies:
 * a dialog, a small menu, the friends drawer, then the landing itself.
 * @param {{ dialog?: boolean, menu?: boolean, drawer?: boolean, landing: string }} state
 * @returns {'dialog'|'menu'|'drawer'|'tab'|'none'|'setup'|'online'|'lobby'}
 *   dialog, menu, drawer: close it; tab: go to the gym tab; none: nothing; setup: back to the gym;
 *   online: the hub's own back; lobby: the lobby's own back, which asks before leaving the room
 */
export function escapeStep({ dialog = false, menu = false, drawer = false, landing }) {
  if (dialog) return 'dialog';
  if (menu) return 'menu';
  if (drawer) return 'drawer';
  const name = normalizeLanding(landing);
  if (name === 'gym') return 'none';
  if (isGymName(name)) return 'tab';
  return name; // setup, online, lobby
}

/**
 * @param {object} parts
 * @param {{ show(target?: HTMLElement): void, hide(): void, setTab?(name: string): void, focusTab?(): boolean,
 *           dismiss?(): boolean, dismissDrawer?(): boolean, setBusy(busy: boolean, text?: string): void, setError(text: string, options?: object): void }} parts.gym
 * @param {{ showSetup(): void, hide(): void, setBusy(...args: unknown[]): void, setError(...args: unknown[]): void }} parts.menu
 * @param {{ show(target?: HTMLElement | null): void, hide(): void, back(): void }} parts.onlineHub
 * @param {{ show(): void, hide(): void, back(): void }} parts.lobby
 * @param {() => boolean} parts.hasRoom  whether there is a room to show in the lobby
 * @param {() => string[]} [parts.tabs]  the gym tabs this build offers, which always include 'gym'
 */
export function createLanding({ gym, menu, onlineHub, lobby, hasRoom, tabs = () => ['gym'] }) {
  let current = 'gym';
  let error = ''; // the failed offline load the gym or setup panel is showing
  let linked = false; // a link named a tab: the first time the panels show, they show that tab, not the gym

  // Shows one landing panel and hides the others. A lobby with no room to show falls back to the online hub, and a tab
  // this build does not have falls back to the gym.
  function show(name, target) {
    let next = normalizeLanding(name);
    if (next === 'lobby' && !hasRoom()) next = 'online';
    if (isGymName(next) && next !== 'gym' && !tabs().includes(next)) next = 'gym';
    current = next;
    if (!isGymName(next)) gym.hide();
    if (next !== 'setup') menu.hide();
    if (next !== 'online') onlineHub.hide();
    if (next !== 'lobby') lobby.hide();
    if (isGymName(next)) {
      gym.setTab?.(next);
      gym.show(target);
    } else if (next === 'setup') menu.showSetup();
    else if (next === 'online') onlineHub.show(target);
    else lobby.show();
  }

  // What the screen flow calls 'the menu': the landing panels as one. Busy and error states of an offline load show on
  // both the gym and setup, so the player sees them wherever they started the fight.
  const panels = {
    show() {
      // A fight always comes back to the gym tab, whichever tab FIGHT was pressed on; and back on setup only after a
      // fight from there failed.
      if (!linked && (isGymName(current) || (current === 'setup' && !error))) current = 'gym';
      linked = false;
      show(current);
    },
    hide() {
      gym.hide();
      menu.hide();
      onlineHub.hide();
      lobby.hide();
    },
    setBusy(isBusy, text) {
      gym.setBusy(isBusy, text);
      menu.setBusy(isBusy, text);
    },
    setError(text, options) {
      error = text ? String(text) : '';
      gym.setError(text, options);
      menu.setError(text, options);
    },
  };

  return {
    panels,
    show,
    /** The current landing name. */
    get name() { return current; },
    is: (name) => current === name,
    /** True on any of the five gym tabs. */
    isGym: () => isGymName(current),
    /** Sets the name without showing anything: for a page that is about to show it by other means (a link, a match ending). */
    set(name) { current = normalizeLanding(name); },
    /** The landing a link asks for; sets it and warns in the console when the tab is missing. Returns the link's other parts. */
    start(params, invited = false) {
      const link = resolveLink(params, { tabs: tabs(), invited });
      if (link.warning) console.warn(link.warning);
      current = link.landing;
      linked = true;
      return link;
    },
    /**
     * The landing's part of Escape: the small menu first, then the tab or panel rule of spec 3.4. Dialogs are the page's
     * own step before this. Returns true when it did something.
     */
    escape() {
      // A menu or drawer of the gym is only the gym's to close while the gym is what is on screen: on Match options, the
      // online hub or a lobby, Escape goes back one step and leaves them as they are.
      const onGym = isGymName(current);
      const menuClosed = onGym && Boolean(gym.dismiss?.());
      // The friends drawer is the next layer: it closes only when no small menu did.
      const drawerClosed = onGym && !menuClosed && Boolean(gym.dismissDrawer?.());
      const step = escapeStep({ menu: menuClosed, drawer: drawerClosed, landing: current });
      if (step === 'menu' || step === 'drawer') return true;
      if (step === 'tab') {
        show('gym');
        gym.focusTab?.();
        return true;
      }
      if (step === 'setup') show('gym');
      else if (step === 'online') onlineHub.back();
      else if (step === 'lobby') lobby.back();
      return step !== 'none';
    },
  };
}
