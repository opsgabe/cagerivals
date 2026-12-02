// The one module src/main.js talks to for the Gym (spec 6.4, 9.3). It builds the gym's DOM (src/ui/gym.js), the Edit name
// dialog and the 3D stage (src/shell/gym-stage.js), connects them to each other, and gives the page a handful of
// methods: `gym` (the screen's setters), `active` and `frame` for the render loop, `preferencesChanged`, `memory`. The
// page's own wiring (starting a fight, opening Settings) comes in as callbacks, so this file never reaches for them.
//
//   const gymShell = createGymShell({ ui, container, renderer, scene, postFx, tier, governor, roster, service, menu,
//     onIdentity, go, fight, sparring, tour, settings, controls, retry });
//   const gym = gymShell.gym;   // gym.setStatus(...), gym.setRoomBadge(room), gym.setBusy(...), gym.show(), gym.hide()
//   gymShell.lookChoice();      // the player's own fighter as a FighterChoice: what a fight, a room and the gym all wear
//   gymShell.fightEnded({ matchId, mode, result, corner });  // a fight finished: pay it once (Cage Cash), whatever the page does next
//   gymShell.quick;             // Quick Match (src/shell/gym-quick-shell.js), or null when the service has no matchmaking: start(), cancel()
//
// In the render loop: `if (gymShell.active) gymShell.frame(dt, now)` draws the gym's scene; otherwise the page draws
// the arena as before.

import { createGym, gymFeatures } from '../ui/gym.js';
import { createCustomize } from '../ui/gym-customize.js';
import { createShop } from '../ui/gym-shop.js';
import { createBuyDialog } from '../ui/buy-dialog.js';
import { itemName } from '../ui/shop-model.js';
import { spotlightFor } from '../ui/gym-spotlight.js';
import { loadShape, migrateFighters, saveShape } from '../ui/fighter-store.js';
import { loadLook, lookToChoice, saveLook } from '../ui/look.js';
import { createNameDialog } from '../ui/name-dialog.js';
import { createGymStage } from './gym-stage.js';
import { createTagPainter } from './gym-tags.js';
import { createSocialShell } from './gym-social-shell.js';
import { createQuickShell } from './gym-quick-shell.js';
import { TARGET_FPS } from '../quality.js';
import { payFight } from './fight-pay.js';

// The tabs this build has, in the order the strip draws them. A tab joins the list when its content exists; the strip is
// drawn from two on. Customize is always there: Body needs no inventory. Shop is there when the service has a wallet and an
// inventory to spend it on (spec 8.6). Social is there when the service has friends.
const tabsFor = (features) => [
  { id: 'gym', label: 'Gym' },
  { id: 'customize', label: 'Customize' },
  ...(features.wallet && features.inventory ? [{ id: 'shop', label: 'Shop' }] : []),
  ...(features.social !== 'none' ? [{ id: 'social', label: 'Social' }] : []),
];

// Said once, the first time the fighter is on screen, for what the migration of an older save changed (spec 5.4, M10).
const MIGRATED = 'Your fighter now uses the body you set for online rooms. Your offline body is kept.';

export function createGymShell({
  ui, container, renderer, scene, postFx, tier, governor, roster, service, menu,
  onIdentity = () => {}, go, fight, sparring = () => fight(), internet = null, tour, settings, controls, retry,
}) {
  const features = gymFeatures(service);
  // Quick Match is a row of the mode card only where the service has the flag and the namespace (D96); none has either yet.
  const hasQuick = features.quickMatch && Boolean(service.matchmaking);
  const gym = createGym(ui, { quickMatch: hasQuick });
  const TABS = tabsFor(features);
  gym.setTabs(TABS);
  let socialShell = null; // made once the stage exists; the first look of the inventory is read before that

  // ---- The player's look: body picks, sliders and equipped items, put together ----
  // An older save gives its body to the new 'main' slot first (M5), before anything reads it.
  const migrated = migrateFighters();
  const inventory = features.inventory ? service.inventory : null;
  const notices = [...(migrated.hadRed ? [MIGRATED] : []), ...(inventory?.notices?.() ?? [])];
  const lookChoice = () => lookToChoice({
    roster,
    body: loadLook(roster),
    equipped: inventory?.current().equipped ?? {},
    shape: Array.isArray(roster.shape) ? loadShape('main') : null,
  });
  // The setup menu's red corner is this same fighter, so a fight from there wears it too.
  menu.setYours(lookChoice);
  const nameDialog = createNameDialog(ui, {
    async onSave(name) {
      const result = await service.identity.setDisplayName(name);
      socialShell?.refreshSelf();
      onIdentity();
      return result;
    },
  });

  // The skeleton in index.html gave way to the real thing in this task, on the same grid, so nothing moved.
  document.getElementById('boot')?.remove();

  // The widths the style sheet worked out for the plate and a tag, for the painter to find a place for the invite tag by.
  const paintTags = createTagPainter(gym.element, {
    measure() {
      const plate = gym.element.querySelector('.cr-gym-caption-row')?.getBoundingClientRect().width;
      // The party under the hero, not the second copy of it in the Social tab's panel (which a style rule hides and which has no width).
      const tag = gym.element.querySelector('.cr-party-gym .cr-party-slot2')?.getBoundingClientRect().width;
      const gap = Number.parseFloat(globalThis.getComputedStyle?.(gym.element).getPropertyValue('--cr-gym-gap')) || 8;
      return plate > 0 && tag > 0 ? { plate, tag, gap } : null;
    },
  });

  // The frame rate the page was drawing at before the gym took over, put back when the gym ends.
  let restoreFps = null;
  const stage = createGymStage({
    renderer,
    arenaScene: scene,
    postFx,
    tier,
    roster,
    veilParent: container,
    // One look for the gym, an offline fight and a private room.
    getLook: lookChoice,
    layout: () => gym.insets(),
    // The party's tags are laid over the picture where the screen has the room (D95): the stage says how, and where its pedestals are.
    tags: () => gym.tagMode(),
    slots: () => gym.partyShown,
    onTags: paintTags,
    onFighter: (state) => {
      gym.setFighterState(state);
      // The lines that wait for the fighter to be on screen: a few seconds is long enough only once he is.
      if (state === 'ready' && notices.length > 0) gym.setNotice(notices.splice(0).join(' '));
    },
    onActive(on) {
      if (on) {
        restoreFps = governor.target;
        governor.setTarget(tier.gymFps ?? TARGET_FPS.walkout);
      } else if (restoreFps !== null) {
        governor.setTarget(restoreFps);
        restoreFps = null;
      }
    },
  });

  // ---- Customize ----
  const customize = createCustomize({
    roster,
    catalog: () => inventory.catalog(),
    equip: (slot, itemId) => inventory.equip(slot, itemId),
  });
  gym.mount(customize.panel, { insets: () => customize.insets() });
  customize.setHasInventory(Boolean(inventory));
  inventory?.subscribe((state) => {
    customize.setInventory(state);
    stage.setLook();
    socialShell?.lookChanged();
  });
  // The body picks and the sliders are saved the moment they change, then the fighter is rebuilt for them. A hover never is.
  customize.onBody((field, value) => {
    saveLook(roster, { ...loadLook(roster), [field]: value });
    stage.setLook();
    socialShell?.lookChanged();
  });
  customize.onShape((shape) => {
    saveShape('main', shape);
    stage.setLook();
    socialShell?.lookChanged();
  });
  customize.onPreview((patch, item, line) => {
    stage.preview(patch);
    gym.setCaption(line);
  });
  customize.onCategory((id, pose) => stage.pose(pose));

  // ---- Wallet and the Shop: Cage Cash in the bar, the Shop tab, the buy confirm, Locked cards in Customize ----
  const wallet = features.wallet && inventory ? service.wallet : null;
  let balance = null; // the wallet's last snapshot, for the buy confirm
  let lastEarn = null; // what the last fight paid, for tests: the service's answer
  const shop = wallet ? createShop({
    catalog: () => inventory.catalog(),
    equip: (slot, itemId) => inventory.equip(slot, itemId),
  }) : null;
  const buy = wallet ? createBuyDialog(ui, { purchase: (request) => inventory.purchase(request) }) : null;
  if (wallet) {
    gym.mount(shop.panel, { insets: () => shop.insets() });
    gym.setWallet({ status: 'loading' }); // the figure reads ---- until the first snapshot, never a made-up 0
    inventory.subscribe((state) => shop.setInventory(state));
    wallet.subscribe((state) => {
      balance = state.balance;
      gym.setWallet({ status: 'ready', balance });
      customize.setWallet({ on: true, balance });
      shop.setWallet({ status: 'ready', balance });
      buy.setBalance(balance);
    });
    shop.onPreview((patch, item, line) => {
      stage.preview(patch);
      gym.setCaption(line);
    });
    gym.onDismiss(() => shop.dismiss());
    // A Locked card (in Customize or the Shop) asks for the confirm. Nothing is spent until Buy is pressed in it, and the
    // answer is the service's: the cards follow the inventory and the wallet snapshots that come with it.
    const requestBuy = async (item, card) => {
      const outcome = await buy.open(item, { balance, opener: card });
      if (outcome.status === 'bought') {
        if (gym.tab === 'shop') shop.bought(item);
        else gym.setNotice(`Bought ${itemName(item)}. Pick its card to wear it.`);
      } else if (outcome.status === 'gone') {
        (gym.tab === 'shop' ? shop : customize).say(outcome.message);
      }
    };
    shop.onBuy(requestBuy);
    customize.onBuy(requestBuy);
  }
  gym.onBusy((busy) => {
    customize.setBusy(busy);
    shop?.setBusy(busy);
  });

  // ---- Spotlight: the cheapest thing in the shop not yet owned, or the record, or nothing (D94) ----
  let shopItems = [];
  let ownedIds = [];
  const refreshSpotlight = () => gym.setSpotlight(spotlightFor({
    catalog: shopItems, owned: ownedIds, balance, record: gym.record, tabs: TABS.map((tab) => tab.id),
  }));
  gym.onRecord(refreshSpotlight);
  if (wallet) {
    inventory.catalog().then((answer) => {
      if (answer?.ok) {
        shopItems = answer.value;
        refreshSpotlight();
      }
    }, () => {});
    inventory.subscribe((state) => {
      ownedIds = state.owned ?? [];
      refreshSpotlight();
    });
    wallet.subscribe(refreshSpotlight);
  }
  // A press on the card goes where it says: the tab it names, which exists (the card is plain text otherwise).
  gym.onSpotlight((target) => go(target));

  // ---- Social: the friends panel, the Social tab and the party, when the service has friends ----
  if (features.social !== 'none') socialShell = createSocialShell({
    gym, ui, service, roster, stage, lookChoice, go,
  });

  // The tab says which panel is open and where the camera stands; a fight always comes back to the Gym tab.
  const openCustomize = () => {
    socialShell?.setTab(gym.tab); // first: the stage measures the panel it leaves room for
    const on = gym.isOpen && gym.tab === 'customize';
    if (on) {
      customize.setBody(loadLook(roster));
      customize.setShape(Array.isArray(roster.shape) ? loadShape('main') : null);
    }
    customize.setActive(on);
    shop?.setActive(gym.isOpen && gym.tab === 'shop');
    stage.pose(gym.tab === 'customize' ? customize.pose : gym.tab === 'shop' ? 'shop' : gym.tab === 'social' ? 'social' : 'gym');
    gym.setCaption('');
    if (gym.isOpen) stage.relayout();
  };
  gym.onTabChange(openCustomize);
  menu.onCustomize(() => go('customize'));

  // The 3D scene lives exactly as long as the panel is on screen.
  gym.onVisibility((visible) => {
    openCustomize(); // first: the stage measures the panel when it enters
    if (visible) stage.enter();
    else stage.leave();
  });
  gym.onTaunt(() => stage.taunt());
  gym.onFighterRetry(() => stage.retry());
  // Quick Match looks for an opponent and falls back to a labelled CPU (gym-quick-shell.js); Escape ends a search. Created here, after the
  // gym exists, so its visibility listener comes after the stage's.
  const quick = hasQuick ? createQuickShell({ service, gym, sparring, internet }) : null;
  gym.onDismiss(() => quick?.escape() ?? false);
  // A room already open returns to its lobby; a party of two makes (or is told it may not make) its own room; else the hub.
  gym.onFight((mode) => {
    if (mode === 'quick') quick?.start();
    else if (mode === 'practice') fight();
    else if (!socialShell?.privateFight()) go('lobby');
  });
  gym.onTab((id) => go(id));
  gym.onMatchOptions(() => go('setup'));
  gym.onReturnToRoom(() => go('lobby'));
  gym.onEditName((button) => nameDialog.open(service.identity.get().displayName, button));
  gym.onTour(tour);
  gym.onSettings(settings);
  gym.onControls(controls);
  gym.onRetry(retry);

  return {
    gym,
    /** The player's own fighter as a FighterChoice (null when the roster has no default fighter). */
    lookChoice,
    /** The social side (friends panel, Social tab, party), or null when the service has no friends; for tests. */
    social: socialShell,
    /** Quick Match: `start()` looks for an opponent, `cancel()` ends the search; null when the service has no matchmaking. */
    quick,
    /**
     * A fight finished: pays it once in Cage Cash (spec 5.3). The request id is the match id, so a result that is told
     * twice, or by two tabs, pays once; a no-contest pays nothing. The page does not wait for the answer. `corner` is the
     * player's corner in the match (0 offline). Resolves to the service's answer, or null when nothing was asked.
     * @param {{ matchId: string, mode: 'offline'|'private'|'casual'|'ranked', result: object|null, corner?: 0|1|'red'|'blue' }} fight
     */
    async fightEnded(fight) {
      const answer = await payFight(wallet, fight);
      if (answer === null) return null;
      lastEarn = answer;
      if (!answer.ok) console.warn(`[wallet] this fight did not earn any Cage Cash: ${answer.error.message}`);
      return answer;
    },
    /** The names of the tabs this build has, for the landing. */
    tabs: () => TABS.map((tab) => tab.id),
    /** True while the loop should draw the gym's scene instead of the arena's. */
    get active() { return stage.active; },
    /** True while the gym compiles shaders; the loop draws nothing meanwhile, as it does for the arena's own. */
    get compiling() { return stage.compiling; },
    /** Once per drawn frame while active. The arena is neither stepped nor drawn; the gym's scene is. */
    frame(dt) {
      stage.frame(dt);
      socialShell?.frame(dt);
      if (stage.wantsShadow) renderer.shadowMap.needsUpdate = true;
    },
    /** The player changed a setting: the Shadows switch changes every lit material of the gym too (6.6). */
    preferencesChanged(prefs, before) {
      if (!before || before.shadows !== prefs.shadows) stage.preferencesChanged();
    },
    /** What the GPU holds, for the leak check: { geometries, textures }. */
    memory: () => stage.memory(),
    /** The look in the three places it is read, for tests (read only): the choice, what an offline fight starts with, what the gym shows, where the camera is. */
    look: () => {
      const seen = stage.debug();
      return {
        choice: lookChoice(), offline: menu.getChoices()[0], shown: stage.fighter?.look ?? null, camera: seen.camera,
        party: seen.partner, hero: seen.hero, platform: seen.platform, social: socialShell?.state() ?? null,
        wallet: wallet ? { balance, lastEarn } : null,
      };
    },
    /** The stage, for tests and the preview. */
    stage,
  };
}

/**
 * The page's WebGL renderer. Where the browser cannot make one, the skeleton becomes a plain message with a Reload button
 * (spec 6.8) and this throws, which stops the page's module: without a renderer none of the game works, and a
 * half-working shell would be worse than a clear message. That one console error is expected on this path.
 */
export function openRenderer(THREE, options) {
  try {
    return new THREE.WebGLRenderer(options);
  } catch (error) {
    showNoWebgl();
    throw error;
  }
}

/** The message in place of the skeleton. Exported for the preview scene. */
export function showNoWebgl() {
  document.documentElement.dataset.gl = 'none';
  const boot = document.getElementById('boot');
  const text = document.getElementById('boot-text');
  if (!boot || !text) return;
  boot.querySelectorAll('.cr-boot-rail, .cr-boot-bar, .cr-boot-spot, .cr-boot-col, .cr-gym-silhouette').forEach((node) => node.remove());
  text.className = '';
  text.textContent = 'Your browser could not start 3D graphics. Turn on hardware acceleration in your browser settings, '
    + 'or try another browser, then reload.';
  const reload = document.createElement('button');
  reload.id = 'boot-reload';
  reload.type = 'button';
  reload.className = 'cr-btn cr-btn-primary';
  reload.textContent = 'Reload';
  reload.addEventListener('click', () => window.location.reload());
  boot.setAttribute('role', 'alert');
  boot.append(reload);
  document.getElementById('hint')?.setAttribute('hidden', ''); // the page's status line, which nothing will fill
}
