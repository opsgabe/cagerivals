// The party under the fighter (spec 4.4, 5.7): two slots, the invites that came in, a menu of party actions, and a line for
// what went wrong. Slot 1 is you (a Ready toggle once there is a partner); slot 2 is "[+ Invite]" (a small picker of the
// friends who can be invited), "Invited Rook, waiting..." with Cancel, or the partner. A host who started a room leaves a
// Join button in the guest's slot. The same slots are drawn twice from one model: under the fighter on the Gym tab and
// Social tab, and as the first row of the Social panel on a small screen (CSS shows the one that fits). Like every screen
// module it builds its own DOM and knows nothing about the game service: the page hands in the party and social states and
// the calls to make, and every call resolves to a Result. A friend's name is only ever set as text. Styles are in
// gym-social.css.
//
//   const party = createGymParty({ actions, ask });   // ask: { block(person, button), report(person, button) }
//   gym.mountParty(party.element);  social.partyRow.append(party.tabRow);
//   party.set({ party: partyState, self, friends, roster, inRoom: false });

import {
  button, buttonsIn, closestWithClass, el, setAttr, setHidden, setText,
} from './kit.js';
import { attachRoving } from './focus-nav.js';
import {
  EMOTES, NOBODY_ONLINE, errorLine, errorRule, inviteCandidates, partySlots,
} from './social-model.js';

let count = 0;

const FAILED = { ok: false, error: { code: 'WRONG_STATE', message: 'Something went wrong. Try again.' } };

// A call as a button's job: busy while it runs, never an exception in the screen (the same shape as gym-social.js).
async function press(node, call) {
  if (node.getAttribute('aria-busy') === 'true') return null;
  const label = node.dataset.label ?? node.textContent;
  setAttr(node, 'aria-busy', 'true');
  setAttr(node, 'aria-disabled', 'true');
  if (node.dataset.busy) setText(node, node.dataset.busy);
  let result;
  try {
    result = await call();
  } catch (error) {
    console.error('[party] a call failed:', error);
    result = FAILED;
  }
  setAttr(node, 'aria-busy', null);
  setAttr(node, 'aria-disabled', null);
  if (node.dataset.busy) setText(node, label);
  return result ?? FAILED;
}

function labelled(className, text, busy) {
  const node = button(className, text);
  node.dataset.label = text;
  if (busy) node.dataset.busy = busy;
  return node;
}

const nameNode = (name) => {
  const node = el('span', 'cr-party-name', name);
  node.setAttribute('dir', 'auto');
  return node;
};

// A label with two forms in one box: the full one, and a short one a phone shows (gym-social.css hides the one that does not
// fit the screen, so a label is never cut or wrapped: "Kai (you)" or "You", "[+ Invite]" or "+ Invite", Lobby v2 repair D75).
const twoForms = (node) => {
  const long = el('span', 'cr-party-long');
  const short = el('span', 'cr-party-short');
  node.append(long, short);
  return { long, short };
};

/**
 * @param {{ actions: object, ask: { block(person: object, returnTo: HTMLElement): void, report(person: object, returnTo: HTMLElement): void } }} options
 *   actions: { setReady, invite, cancelInvite, emote, kick, leave, joinRoom, addFriend, acceptInvite, declineInvite }
 */
export function createGymParty({ actions, ask }) {
  const uid = `cr-party-${++count}`;

  // ---- State ----
  let model = partySlots({ selfId: '', selfName: '' });
  let input = {
    party: null, incoming: [], selfId: '', selfName: '', friends: [], roster: null, inRoom: false, joinFailed: '',
  };
  let busy = false;
  let pickerOpen = null; // { close } of the open invite picker or party menu
  let message = '';
  let messageTimer = 0;

  // ---- The line above the slots: what went wrong, in the service's words ----
  function say(text, ms = 8000) {
    message = text;
    clearTimeout(messageTimer);
    for (const line of lines) {
      setText(line, text);
      setHidden(line, !text);
    }
    if (text && ms > 0) messageTimer = setTimeout(() => say(''), ms);
  }
  const lines = [];

  function failed(result) {
    say(errorLine(result));
    return errorRule(result?.error?.code);
  }

  function closePopups({ restoreFocus = false } = {}) {
    if (!pickerOpen) return false;
    return pickerOpen.close({ restoreFocus });
  }

  // ---- One drawing of the slots ----
  function build(kind) {
    const root = el('div', `cr-party cr-party-${kind}`);
    root.setAttribute('role', 'group');
    root.setAttribute('aria-label', 'Party');
    const line = el('p', 'cr-party-line');
    line.setAttribute('role', 'alert');
    line.hidden = true;
    lines.push(line);

    // Invites that came in: shown here while the friends panel is closed (the panel shows its own).
    const invites = el('ul', 'cr-party-invites');
    const slots = el('div', 'cr-party-slots');

    // Slot 1: you.
    const you = el('div', 'cr-party-slot cr-party-you');
    const youName = nameNode('');
    const youForms = twoForms(youName);
    const youState = el('span', 'cr-party-state');
    you.append(youName, youState);
    const youToggle = button('cr-party-slot cr-party-you cr-party-ready', '');
    const youToggleName = nameNode('');
    const youToggleForms = twoForms(youToggleName);
    const youToggleState = el('span', 'cr-party-state');
    youToggle.append(youToggleName, youToggleState);

    // Slot 2.
    const empty = button('cr-party-slot cr-party-empty', '');
    const emptyForms = twoForms(empty);
    // A whole chip is the button (a 44 px target): "Invited Rook" and the word Cancel, which takes the invite back.
    const invited = button('cr-party-slot cr-party-invited cr-party-cancel', '');
    const invitedName = nameNode('');
    const invitedState = el('span', 'cr-party-state', 'Cancel');
    invited.append(invitedName, invitedState);
    const cancel = invited;
    // The partner. When his room is open the whole chip is the Join button.
    const member = el('div', 'cr-party-slot cr-party-member');
    const memberName = nameNode('');
    const memberState = el('span', 'cr-party-state');
    member.append(memberName, memberState);
    const roomJoin = button('cr-party-slot cr-party-room cr-party-join', '');
    const roomName = nameNode('');
    const roomState = el('span', 'cr-party-state', 'Join');
    roomJoin.append(roomName, roomState);
    const join = roomJoin;

    // The picker under "[+ Invite]": the friends who can be invited now, or why nobody can.
    const picker = el('div', 'cr-party-picker');
    picker.setAttribute('role', 'group');
    picker.setAttribute('aria-label', 'Invite a friend');
    picker.hidden = true;
    const pickerList = el('div', 'cr-party-picker-list');
    const pickerNone = el('p', 'cr-party-picker-none', NOBODY_ONLINE);
    picker.append(pickerList, pickerNone);
    const slot2 = el('div', 'cr-party-slot2');
    slot2.append(empty, invited, member, roomJoin, picker);

    // Party actions: the four emotes, Kick and Leave. Only while there is a partner.
    const more = button('cr-party-more', '...');
    more.dataset.label = '...';
    more.setAttribute('aria-haspopup', 'menu');
    more.setAttribute('aria-expanded', 'false');
    more.setAttribute('aria-label', 'Party actions');
    const menu = el('div', 'cr-party-menu');
    menu.setAttribute('role', 'menu');
    menu.hidden = true;
    const emoteItems = EMOTES.map((emote) => {
      const node = button('cr-party-menu-item', emote.label);
      node.setAttribute('role', 'menuitem');
      node.dataset.emote = emote.id;
      node.dataset.label = emote.label;
      node.tabIndex = -1;
      return node;
    });
    const kick = button('cr-party-menu-item cr-party-kick', 'Kick');
    kick.setAttribute('role', 'menuitem');
    kick.dataset.label = 'Kick';
    kick.tabIndex = -1;
    // Block and Report are on every party member (spec 7.8), here as well as on the friend's own row.
    const report = button('cr-party-menu-item cr-party-report', 'Report');
    report.setAttribute('role', 'menuitem');
    report.tabIndex = -1;
    const block = button('cr-party-menu-item cr-party-block', 'Block');
    block.setAttribute('role', 'menuitem');
    block.tabIndex = -1;
    const leave = button('cr-party-menu-item cr-party-leave', 'Leave party');
    leave.setAttribute('role', 'menuitem');
    leave.dataset.label = 'Leave party';
    leave.tabIndex = -1;
    menu.append(...emoteItems, kick, report, block, leave);
    attachRoving(menu, {
      items: () => [...emoteItems, kick, report, block, leave],
      orientation: 'vertical',
      tabStop: false,
    });
    const actionBox = el('div', 'cr-party-more-box');
    actionBox.append(more, menu);
    slots.append(you, youToggle, slot2, actionBox);

    // On the Social tab the party is also a row of plain buttons.
    const leaveRow = labelled('cr-party-leave-row', 'Leave party', 'Leaving...');
    const kickRow = labelled('cr-party-kick-row', 'Kick', 'Removing...');
    const above = el('div', 'cr-party-above');
    above.append(invites, line);
    if (kind === 'tab') {
      const row = el('div', 'cr-party-row-actions');
      row.append(leaveRow, kickRow);
      root.append(above, slots, row);
    } else {
      root.append(above, slots);
    }

    // ---- Popups: one open at a time, Escape closes it, a press elsewhere closes it ----
    const popup = (opener, box, firstFocus) => {
      const close = ({ restoreFocus = true } = {}) => {
        if (box.hidden) return false;
        box.hidden = true;
        opener.setAttribute('aria-expanded', 'false');
        if (pickerOpen?.box === box) pickerOpen = null;
        if (restoreFocus) opener.focus({ preventScroll: true });
        return true;
      };
      const show = () => {
        closePopups();
        box.hidden = false;
        opener.setAttribute('aria-expanded', 'true');
        pickerOpen = { box, close };
        firstFocus()?.focus({ preventScroll: true });
      };
      return { close, show };
    };
    const morePopup = popup(more, menu, () => emoteItems[0]);
    const pickPopup = popup(empty, picker, () => buttonsIn(pickerList)[0] ?? pickerNone);
    empty.setAttribute('aria-haspopup', 'true');
    empty.setAttribute('aria-expanded', 'false');
    pickerNone.tabIndex = -1;
    for (const box of [menu, picker]) {
      box.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          closePopups();
        } else if (event.key === 'Tab') {
          closePopups({ restoreFocus: false });
        }
      });
    }

    more.addEventListener('click', () => (menu.hidden ? (busy || morePopup.show()) : morePopup.close()));
    more.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' && menu.hidden && !busy) {
        event.preventDefault();
        morePopup.show();
      }
    });
    empty.addEventListener('click', () => {
      if (busy) return;
      if (model.slot2.action === 'add') {
        actions.addFriend();
        return;
      }
      if (picker.hidden) {
        paintPicker();
        pickPopup.show();
      } else {
        pickPopup.close();
      }
    });

    function paintPicker() {
      const candidates = inviteCandidates(input.friends, input.party, input.selfId);
      const nodes = candidates.map((friend) => {
        const node = labelled('cr-party-pick', friend.displayName);
        node.setAttribute('aria-label', `Invite ${friend.displayName}`);
        node.addEventListener('click', async () => {
          pickPopup.close({ restoreFocus: false });
          say('');
          const result = await press(empty, () => actions.invite(friend.id));
          if (!result) return;
          if (!result.ok) failed(result);
          empty.focus({ preventScroll: true });
        });
        return node;
      });
      pickerList.replaceChildren(...nodes);
      setHidden(pickerNone, nodes.length > 0);
    }

    // ---- Actions ----
    youToggle.addEventListener('click', async () => {
      if (busy) return;
      say('');
      const result = await press(youToggle, () => actions.setReady(!model.slot1.ready));
      if (result && !result.ok) failed(result);
    });
    cancel.addEventListener('click', async () => {
      say('');
      const result = await press(cancel, () => actions.cancelInvite(model.slot2.inviteId));
      if (result && !result.ok) failed(result);
    });
    join.addEventListener('click', async () => {
      if (busy || !model.roomLine) return;
      say('');
      const result = await press(join, () => actions.joinRoom(model.roomLine.code));
      if (result && !result.ok) failed(result);
    });
    for (const node of emoteItems) {
      node.addEventListener('click', async () => {
        closePopups({ restoreFocus: false });
        say('');
        const result = await press(more, () => actions.emote(node.dataset.emote));
        if (result && !result.ok) failed(result);
        more.focus({ preventScroll: true });
      });
    }
    const doKick = async (via) => {
      closePopups({ restoreFocus: false });
      say('');
      const result = await press(via, () => actions.kick(model.slot2.id));
      if (result && !result.ok) failed(result);
    };
    const doLeave = async (via) => {
      closePopups({ restoreFocus: false });
      say('');
      const result = await press(via, () => actions.leave());
      if (result && !result.ok) failed(result);
    };
    const partner = () => ({ id: model.slot2.id, displayName: model.slot2.name });
    report.addEventListener('click', () => {
      closePopups({ restoreFocus: false });
      ask.report(partner(), more);
    });
    block.addEventListener('click', () => {
      closePopups({ restoreFocus: false });
      ask.block(partner(), more);
    });
    kick.addEventListener('click', () => doKick(kick));
    leave.addEventListener('click', () => doLeave(leave));
    kickRow.addEventListener('click', () => doKick(kickRow));
    leaveRow.addEventListener('click', () => doLeave(leaveRow));

    const inviteRows = new Map();
    function paintInvites() {
      const next = [];
      for (const invite of model.invites) {
        let row = inviteRows.get(invite.id);
        if (!row) {
          const node = el('li', 'cr-party-invite');
          const text = el('span', 'cr-party-invite-text');
          const who = nameNode(invite.name);
          text.append(who, ' invited you');
          const accept = labelled('cr-party-invite-join', 'Join', 'Joining...');
          const decline = labelled('cr-party-invite-decline', 'Decline', 'Declining...');
          const block = labelled('cr-party-invite-block', 'Block');
          node.append(text, accept, decline, block);
          row = {
            node, who, accept, decline, block, id: invite.id, personId: invite.personId, name: invite.name,
          };
          accept.addEventListener('click', async () => {
            if (busy) return;
            say('');
            const result = await press(accept, () => actions.acceptInvite(row.id));
            if (result && !result.ok) failed(result);
          });
          decline.addEventListener('click', async () => {
            if (busy) return;
            const result = await press(decline, () => actions.declineInvite(row.id));
            if (result && !result.ok) failed(result);
          });
          block.addEventListener('click', () => ask.block({ id: row.personId, displayName: row.name }, block));
          inviteRows.set(invite.id, row);
        }
        row.name = invite.name;
        setText(row.who, invite.name);
        setAttr(row.accept, 'aria-label', `Join ${invite.name}'s party`);
        setAttr(row.decline, 'aria-label', `Decline ${invite.name}'s invite`);
        setAttr(row.block, 'aria-label', `Block ${invite.name}`);
        next.push(row.node);
      }
      for (const [id, row] of inviteRows) {
        if (!model.invites.some((i) => i.id === id)) {
          row.node.remove();
          inviteRows.delete(id);
        }
      }
      const now = [...invites.children];
      if (now.length !== next.length || now.some((node, index) => node !== next[index])) invites.replaceChildren(...next);
    }

    function paint() {
      const { slot1, slot2: two } = model;
      const hadFocus = root.contains(document.activeElement);
      const you1 = slot1.name;
      setText(youForms.long, `${you1} (you)`);
      setText(youForms.short, 'You');
      setText(youState, '');
      setHidden(you, slot1.toggle);
      setHidden(youToggle, !slot1.toggle);
      setText(youToggleForms.long, `${you1} (you)`);
      setText(youToggleForms.short, 'You');
      setText(youToggleState, slot1.readyWord);
      setAttr(youToggle, 'aria-pressed', String(slot1.ready));
      youToggle.classList.toggle('is-on', slot1.ready);
      setAttr(youToggle, 'aria-label', `${you1}, ${slot1.readyWord}. ${slot1.ready ? 'Press to get ready no more.' : 'Press to get ready.'}`);
      setHidden(empty, two.kind !== 'empty');
      setHidden(invited, two.kind !== 'invited');
      const room = two.kind === 'member' ? model.roomLine : null;
      setHidden(member, two.kind !== 'member' || Boolean(room));
      setHidden(roomJoin, !room);
      if (two.kind === 'empty') {
        setText(emptyForms.long, two.label);
        setText(emptyForms.short, two.action === 'invite' ? '+ Invite' : '+ Friend');
        empty.dataset.label = two.label;
        setAttr(empty, 'aria-haspopup', two.action === 'invite' ? 'true' : null);
        setAttr(empty, 'aria-expanded', two.action === 'invite' ? String(!picker.hidden) : null);
      } else if (!picker.hidden) {
        pickPopup.close({ restoreFocus: false });
      }
      if (two.kind === 'invited') {
        setText(invitedName, `Invited ${two.name}`);
        setAttr(cancel, 'aria-label', `Invited ${two.name}, waiting. Cancel the invite.`);
      }
      if (two.kind === 'member') {
        setText(memberName, two.name);
        setText(memberState, `${two.stateLine}${two.note ? '. Look not loaded.' : ''}`);
        member.classList.toggle('has-note', two.note !== '');
        if (room) {
          setText(roomName, room.text);
          setAttr(roomJoin, 'aria-label', `${room.text}. Join the room.`);
        }
      }
      // The actions menu is there only while there is a partner.
      setHidden(actionBox, !model.canLeave);
      if (!model.canLeave && !menu.hidden) morePopup.close({ restoreFocus: false });
      setText(kick, two.kind === 'member' ? `Kick ${two.name}` : 'Kick');
      setHidden(kick, !(two.kind === 'member' && two.kick));
      setText(report, two.kind === 'member' ? `Report ${two.name}` : 'Report');
      setText(block, two.kind === 'member' ? `Block ${two.name}` : 'Block');
      setHidden(leaveRow, !model.canLeave);
      setHidden(kickRow, !(two.kind === 'member' && two.kick));
      setText(kickRow, two.kind === 'member' ? `Kick ${two.name}` : 'Kick');
      kickRow.dataset.label = kickRow.textContent;
      for (const node of emoteItems) setAttr(node, 'aria-disabled', model.emotes ? null : 'true');
      setHidden(invites, model.invites.length === 0);
      paintInvites();
      if (hadFocus && (!document.activeElement || document.activeElement === document.body || !root.contains(document.activeElement))) {
        const fallback = [youToggle, empty, more].find((node) => !node.hidden && node.getAttribute('aria-disabled') !== 'true');
        fallback?.focus({ preventScroll: true });
      }
    }

    function lock(on) {
      for (const node of buttonsIn(root)) setAttr(node, 'aria-disabled', on ? 'true' : null);
      if (!on) paint();
    }

    return {
      root, paint, lock, popups: { more: morePopup, pick: pickPopup }, more, empty, youToggle,
    };
  }

  const gymSlots = build('gym');
  const tabSlots = build('tab');
  const instances = [gymSlots, tabSlots];

  // A press anywhere else closes a popup.
  const onPointerdown = (event) => {
    if (!pickerOpen) return;
    const inside = ['cr-party-picker', 'cr-party-menu', 'cr-party-empty', 'cr-party-more'].some((name) => closestWithClass(event.target, name));
    if (!inside) pickerOpen.close({ restoreFocus: false });
  };
  document.addEventListener('pointerdown', onPointerdown);

  function recompute() {
    model = partySlots(input);
    for (const view of instances) view.paint();
  }

  recompute();

  return {
    /** Under the fighter (Gym tab and Social tab). */
    element: gymSlots.root,
    /** The first row of the Social panel. */
    tabRow: tabSlots.root,

    /**
     * The party now: { party, incoming } from the service plus what the screen knows. A field left out keeps its last value.
     * @param {{ party?: object|null, incoming?: object[], self?: { id: string, displayName: string }, friends?: object[], roster?: object|null, inRoom?: boolean, joinFailed?: string }} next
     */
    set(next) {
      input = {
        ...input,
        ...(next.party !== undefined ? { party: next.party } : {}),
        ...(next.incoming !== undefined ? { incoming: next.incoming } : {}),
        ...(next.self ? { selfId: next.self.id, selfName: next.self.displayName } : {}),
        ...(next.friends !== undefined ? { friends: next.friends } : {}),
        ...(next.roster !== undefined ? { roster: next.roster } : {}),
        ...(next.inRoom !== undefined ? { inRoom: next.inRoom } : {}),
        ...(next.joinFailed !== undefined ? { joinFailed: next.joinFailed } : {}),
      };
      recompute();
    },

    /** A line above the slots, in the service's words ('' clears it); the page uses it for a failed room join. */
    say,

    setBusy(on) {
      busy = Boolean(on);
      if (busy) closePopups();
      for (const view of instances) view.lock(busy);
    },

    /** Escape, the second step: closes the picker or the menu if one is open, and says whether it did. */
    dismiss() {
      const had = Boolean(pickerOpen);
      if (had) closePopups({ restoreFocus: true });
      return had;
    },

    /** What the slots show now, for tests. */
    get model() { return model; },
    dispose() {
      document.removeEventListener('pointerdown', onPointerdown);
      clearTimeout(messageTimer);
    },
  };
}
