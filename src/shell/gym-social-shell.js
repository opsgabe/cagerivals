// The social side of the Gym, connected (spec 5.6, 5.7, 9.3): the friends panel, the Social tab and the party slots
// (src/ui/gym-social.js, gym-party.js) on one side, the game service's `social` and `party` on the other, and the 3D
// stage's second fighter between them. src/shell/gym-shell.js builds one when the service has social; nothing in
// src/main.js knows about it.
//
//   const social = createSocialShell({ gym, ui, service, roster, stage, lookChoice, go, narrow, params });
//   social.setTab(gym.tab);     // the tab changed: the panel or the Social tab shows
//   social.lookChanged();       // the player's look changed: the party is told
//   social.privateFight();      // FIGHT in Private Room: true when a party took it (a host makes the room, a guest is told no)
//   social.frame(dt);           // once per drawn frame: a guest joins the room the host made, when it is safe to
//
// The rules that live here, because they need the page: a guest is moved into the host's room by itself only while the
// gym is on screen with nothing in the way (no dialog, no fight loading, not already in a room), and only once per room;
// otherwise a Join button waits in her slot (D25). A partner's look is untrusted, so the stage checks it before it builds
// a body from it. Everything the player pressed that failed says so in the service's words, where it happened.

import { createGymSocial } from '../ui/gym-social.js';
import { createGymParty } from '../ui/gym-party.js';
import { fail } from '../services/contract.js';
import { topDialog } from '../ui/overlay.js';
import {
  badgeCount, errorLine, expiredLine, loadGymState, newEmote, partnerOf, saveGymState,
} from '../ui/social-model.js';

const LOOK_EVERY = 0.5; // seconds between looks at whether a guest may join, so a slow frame costs nothing

/**
 * @param {object} options
 * @param {ReturnType<import('../ui/gym.js').createGym>} options.gym
 * @param {HTMLElement} options.ui  the page's #ui layer, where dialogs live
 * @param {import('../services/contract.js').GymGameService} options.service  with `social` and `party`
 * @param {object} options.roster
 * @param {ReturnType<import('./gym-stage.js').createGymStage>} options.stage
 * @param {() => object|null} options.lookChoice  the player's own fighter as a FighterChoice
 * @param {(name: string) => void} options.go  shows a landing ('social', 'lobby', ...)
 * @param {() => boolean} [options.narrow]  true on a screen where the friends panel is a drawer
 * @param {URLSearchParams} [options.params]  the page's link, for `?friends=open`
 */
export function createSocialShell({
  gym, ui, service, roster, stage, lookChoice, go,
  narrow = () => globalThis.matchMedia?.('(max-width: 1099px)').matches === true,
  params = new URLSearchParams(globalThis.location?.search ?? ''),
}) {
  const social = service.social;
  const party = service.party;
  const mode = service.capabilities?.social === 'online' ? 'online' : 'local';

  let socialState = null;
  let partyState = { party: null, incoming: [], selfId: '' };
  let inRoom = Boolean(service.rooms?.current());
  let published = ''; // the look this player last gave the party, as text
  let seenEmote = 0;
  let lastParty = null; // the party before this one, for the invite that went unanswered
  let lastPartyId = null;
  const cancelled = new Set(); // invites this player took back themself
  const joinedRooms = new Set(); // `${party id}:${room code}` this guest has been moved into once already
  let joining = false;
  let creating = false;
  let since = 0;

  const me = () => partyState.selfId || service.identity.get().id;
  const self = () => ({ id: me(), displayName: service.identity.get().displayName });
  const run = (call) => Promise.resolve().then(call);

  // ---- The seat in a room ----
  // The seat starts wearing the player's own look (spec 8.3).
  async function wearLookInRoom() {
    const choice = lookChoice();
    if (choice) await service.rooms.setFighter(choice);
  }

  // The party's Ready flag becomes the room's, once both seats have a fighter: the room clears every Ready flag whenever a
  // fighter changes, so a flag set earlier would be gone the moment the second player put theirs on. Once per pair of
  // fighters, so a player who takes Ready back in the lobby is not made ready again.
  const readied = new Set();
  function syncReady(room) {
    const p = partyState.party;
    if (!p || !room || room.status !== 'lobby' || room.code !== p.roomCode || room.members.length < 2) return;
    if (!room.members.every((m) => m.fighter)) return;
    const mineInRoom = room.members.find((m) => m.id === service.identity.get().id);
    const mineInParty = p.members.find((m) => m.person.id === me());
    const key = `${room.code}:${JSON.stringify(room.members.map((m) => m.fighter))}`;
    if (!mineInRoom || !mineInParty?.ready || mineInRoom.ready || readied.has(key)) return;
    readied.add(key);
    service.rooms.setReady(true);
  }

  async function joinRoom(code) {
    if (joining) return fail('WRONG_STATE');
    joining = true;
    let result;
    try {
      result = await service.rooms.join(code);
      // One more try when the host's tab was slow to answer, as the Online hub does.
      if (!result.ok && result.error?.code === 'TIMEOUT') result = await service.rooms.join(code);
    } finally {
      joining = false;
    }
    if (!result.ok) {
      // The words go in her slot and Join stays, so she can try again.
      partyUi.set({ joinFailed: errorLine(result) });
      partyUi.say(errorLine(result));
      return result;
    }
    partyUi.set({ joinFailed: '' });
    await wearLookInRoom();
    return result;
  }

  async function createRoom() {
    if (creating) return;
    creating = true;
    const result = await service.rooms.create();
    creating = false;
    if (!result.ok) {
      gym.setError(errorLine(result));
      return;
    }
    // The page's room subscription opens the lobby: the gym is a landing.
    await wearLookInRoom();
  }

  // ---- The calls the screens make ----
  const actions = {
    add: (name) => run(() => social.add(name)),
    accept: (id) => run(() => social.accept(id)),
    decline: (id) => run(() => social.decline(id)),
    cancel: (id) => run(() => social.cancel(id)),
    remove: (id) => run(() => social.remove(id)),
    block: (id) => run(() => social.block(id)),
    unblock: (id) => run(() => social.unblock(id)),
    report: (id, reason) => run(() => social.report(id, reason)),
    invite: (id) => run(() => party.invite(id)),
    join: (friend) => run(() => (friend.joinable?.kind === 'room' ? joinRoom(friend.joinable.code) : party.join(friend.joinable?.code ?? ''))),
    acceptInvite: (id) => run(() => party.accept(id)),
    declineInvite: (id) => run(() => party.decline(id)),
    cancelInvite: (id) => run(() => {
      cancelled.add(id);
      return party.cancelInvite(id);
    }),
    setReady: (ready) => run(() => party.setReady(ready)),
    // The player's own fighter plays the emote too, so the two answer each other on screen.
    emote: (id) => run(async () => {
      const result = await party.emote(id);
      if (result.ok) stage.fighter?.play(id);
      return result;
    }),
    kick: (id) => run(() => party.kick(id)),
    leave: () => run(() => party.leave()),
    joinRoom: (code) => joinRoom(code),
    // "[+ Add a friend]": on a small screen the Social tab is where the field is.
    addFriend() {
      if (narrow()) {
        go('social');
        queueMicrotask(() => view.openAdd());
      } else {
        view.openAdd();
      }
    },
  };

  // ---- The views ----
  const view = createGymSocial(ui, { mode, actions, narrow });
  const partyUi = createGymParty({ actions, ask: view.ask });
  gym.mount(view.gymPanel, { insets: () => view.insets() });
  gym.mount(view.tabPanel, { insets: () => view.tabInsets() });
  gym.mountParty(partyUi.element);
  view.partyRow.append(partyUi.tabRow);
  gym.onDismiss(() => view.dismiss() || partyUi.dismiss());
  gym.onDismissDrawer(() => view.dismissDrawer());
  gym.onBusy((busy) => {
    view.setBusy(busy);
    partyUi.setBusy(busy);
  });
  view.setSelf(self());
  partyUi.set({ self: self(), roster, inRoom });

  // The friends panel: open or closed is remembered, and a link can open it (`?friends=open`), which is not remembered.
  const startOpen = params.get('friends') === 'open' || loadGymState().friendsOpen;
  // What is drawn (the player's choice, or the column a big screen keeps open) is what the layout follows (Lobby v2, D97).
  if (startOpen) view.open({ focus: false });
  gym.element.classList.toggle('is-friends-open', view.isOpen);
  view.onOpenChange((open) => {
    if (params.get('friends') !== 'open' || !open) saveGymState({ friendsOpen: open });
  });
  view.onShownChange((shown) => {
    gym.element.classList.toggle('is-friends-open', shown);
    stage.relayout();
  });

  // ---- The service's states ----
  const paintBadge = () => gym.setBadge('social', badgeCount(socialState, partyState));

  social.subscribe((state) => {
    socialState = state;
    view.setSocial(state);
    partyUi.set({ friends: state.friends });
    paintBadge();
  });

  // The player's own look, given to the party whenever it differs from what the party last heard.
  function publishLook() {
    if (!partyState.party) return;
    const choice = lookChoice();
    if (!choice) return;
    const text = JSON.stringify(choice);
    if (text === published) return;
    published = text;
    party.setFighter(choice).then((result) => {
      if (!result.ok) console.warn(`[gym] the party did not take the look: ${errorLine(result)}`);
    });
  }

  // A guest goes into the room her host made, by herself, only when nothing is in the way (D25).
  function maybeJoin() {
    const p = partyState.party;
    if (!p || !p.roomCode || p.hostId === me() || inRoom || joining) return;
    const key = `${p.id}:${p.roomCode}`;
    if (joinedRooms.has(key)) return;
    if (!gym.isOpen || gym.busy || topDialog()) return;
    joinedRooms.add(key);
    joinRoom(p.roomCode);
  }

  party.subscribe((state) => {
    const before = lastParty;
    partyState = state;
    const next = state.party;
    if ((next?.id ?? null) !== lastPartyId) {
      // A new party: an emote already in it was sent before this player came.
      lastPartyId = next?.id ?? null;
      seenEmote = next?.emote?.seq ?? 0;
      published = '';
    }
    view.setSelf(self());
    view.setParty(state);
    partyUi.set({
      party: next, incoming: state.incoming, self: self(),
    });
    paintBadge();
    const emote = newEmote(next, seenEmote);
    if (emote) {
      seenEmote = emote.seq;
      if (emote.from !== me()) stage.playPartner(emote.emote);
    }
    // The page is told whether two fighters stand in the picture, so a phone held sideways gives them the room (gym-social.css).
    const pair = Boolean(stage.setPartner(partnerOf(next, me())?.fighter ?? null));
    if (gym.element.classList.contains('has-partner') !== pair) {
      gym.element.classList.toggle('has-partner', pair);
      stage.relayout();
    }
    const line = expiredLine(before, next, [...cancelled]);
    if (line) partyUi.say(line);
    lastParty = next;
    publishLook();
    maybeJoin();
  });

  service.rooms.subscribe((room) => {
    inRoom = Boolean(room && room.status !== 'closed');
    partyUi.set({ inRoom });
    syncReady(room);
  });

  return {
    /** The tab changed: the panel or the Social tab shows, and a picker or menu left open closes. */
    setTab(tab) {
      view.setTab(tab);
      partyUi.dismiss();
    },
    /** The name changed: slot 1 and the party carry the new one. */
    refreshSelf() {
      view.setSelf(self());
      partyUi.set({ self: self() });
    },
    /** The player's look changed (an equip, a pick, a slider): the party hears it. */
    lookChanged: publishLook,
    /**
     * FIGHT in Private Room mode. True when a party took the press: a host with a partner makes the room for both, and a
     * guest is told only the host can. False leaves it to the Online hub (no pair, or a room is already open).
     */
    privateFight() {
      gym.setError('');
      const p = partyState.party;
      if (!p || p.members.length < 2 || inRoom) return false;
      if (p.hostId !== me()) {
        gym.setError(fail('NOT_PARTY_HOST').error.message);
        return true;
      }
      createRoom();
      return true;
    },
    /** Once per drawn frame while the gym is on screen. */
    frame(dt) {
      since += dt;
      if (since < LOOK_EVERY) return;
      since = 0;
      maybeJoin();
    },
    /** Read only, for the page's test hook. */
    state: () => ({
      social: socialState, party: partyState, open: view.isOpen, slots: partyUi.model, joinedRooms: [...joinedRooms],
    }),
    view,
    partyUi,
    /** The calls the screens make, for the page's tests. */
    actions,
  };
}
