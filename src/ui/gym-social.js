// The friends panel on the Gym tab and the Social tab (spec 3.5, 4.4, 5.6): two views of one list. The panel is a compact
// column behind a handle that says "Friends, 3 online, 2 requests"; the tab shows the same list across a wider panel with
// every action a button. Each row has a name (set as text, shown as its own isolated run), a dot and a presence word, and
// the actions that fit: Invite or the reason there is none, Join when the friend has somewhere to join, and a menu with
// Remove, Block and Report (on the Social tab they are three buttons). A request row has Accept, Decline and Block.
// Like every screen module it builds its own DOM and knows nothing about the game service: the page hands in the social
// and party states and the calls to make, and every call resolves to a Result.
//
//   const social = createGymSocial(ui, { mode: 'local', actions });
//   gym.mount(social.gymPanel, { insets: () => social.insets() });  gym.mount(social.tabPanel, { insets: () => social.tabInsets() });
//   social.setSocial(state);  social.setParty(state);  social.setSelf({ id, displayName });  social.setTab('gym');
//   social.open();            // the handle's panel; focus goes into it
//
// A friend's name is user content: it is only ever set with textContent (kit.js el), never as markup, and a scan test
// (gym-safety.test.mjs) fails the build if a file here builds markup. Nothing in a row changes size when data arrives:
// the panel has a fixed width, the lists scroll inside it, and a message has a line reserved for it. Styles are in
// gym-social.css.

import {
  button, buttonsIn, channel, closestWithClass, el, setAttr, setHidden, setText,
} from './kit.js';
import { attachRoving } from './focus-nav.js';
import { createDialog } from './overlay.js';
import { NAME_MAX } from '../services/config.js';
import {
  EMPTY_FRIENDS, EMPTY_FRIENDS_LOCAL, EMPTY_REQUESTS, PRESENCE_WORDS, RATE_LIMIT_PAUSE_MS, REPORT_DONE, REPORT_REASONS,
  checkNameField, errorLine, errorRule, friendAction, handleLines, modeLabel, requestsLabel, sortFriends,
} from './social-model.js';

let count = 0;
// From this size on the Gym tab keeps the friends panel open as a column at the right (Lobby v2, D97). The same query is in
// gym-social.css, where the invites and the Close button follow it.
export const PERSISTENT_QUERY = '(min-width: 1366px) and (min-height: 600px) and (orientation: landscape)';
const NOTE_MS = 6000; // how long "Request sent to Mara Vale." stays under the field

// Puts `nodes` in `parent` in order, touching the DOM only when the list really changed: moving a focused button out of
// its parent and back would take its focus with it.
function setChildren(parent, nodes) {
  const now = [...parent.children];
  if (now.length === nodes.length && now.every((node, index) => node === nodes[index])) return;
  parent.replaceChildren(...nodes);
}

const FAILED = { ok: false, error: { code: 'WRONG_STATE', message: 'Something went wrong. Try again.' } };

// One call, as a button's job: locks the button (aria-disabled, so a focused one keeps focus), says it is busy, and gives
// back the Result. A call that throws is a failed Result, never an exception in the screen.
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
    console.error('[social] a call failed:', error);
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

// The name of a person as its own run: it never joins the text around it (a right-to-left name cannot reorder a sentence).
function nameNode(className, name) {
  const node = el('span', `cr-soc-name ${className}`.trim(), name);
  node.setAttribute('dir', 'auto');
  return node;
}

/**
 * The block question and the report form, shared by every place a person can be blocked or reported (spec 4.4).
 * @param {HTMLElement} parent
 * @param {{ mode: string, actions: object, dialog?: typeof createDialog }} options  `dialog` is for tests: the page's dialogs are overlay.js's
 */
export function createSafetyDialogs(parent, { mode, actions, dialog = createDialog }) {
  const blockDialog = dialog(parent, { title: 'Block', className: 'cr-soc-dialog' });
  const blockText = el('p', 'cr-dialog-message');
  const blockProblem = el('p', 'cr-soc-dialog-problem');
  blockProblem.setAttribute('role', 'alert');
  blockDialog.body.append(blockText, blockProblem);
  const blockCancel = button('', 'Cancel');
  const blockGo = labelled('cr-btn-danger', 'Block', 'Blocking...');
  blockDialog.actions.append(blockCancel, blockGo);
  blockCancel.dataset.autofocus = '';
  let blocking = null;
  blockCancel.addEventListener('click', () => blockDialog.close());
  blockGo.addEventListener('click', async () => {
    if (!blocking) return;
    const person = blocking;
    blockProblem.textContent = '';
    const result = await press(blockGo, () => actions.block(person.id));
    if (!result) return;
    if (result.ok) blockDialog.close();
    else blockProblem.textContent = errorLine(result);
  });

  const reportDialog = dialog(parent, { title: 'Report', className: 'cr-soc-dialog' });
  const reasons = el('div', 'cr-soc-reasons');
  reasons.setAttribute('role', 'radiogroup');
  reasons.setAttribute('aria-label', 'Reason');
  const reportProblem = el('p', 'cr-soc-dialog-problem');
  reportProblem.setAttribute('role', 'alert');
  const reportState = el('p', 'cr-soc-dialog-state');
  reportState.setAttribute('role', 'status');
  const why = el('p', 'cr-soc-dialog-why');
  why.id = `cr-soc-why-${++count}`;
  reportDialog.body.append(reasons, why, reportProblem, reportState);
  const reportCancel = button('', 'Cancel');
  const reportGo = labelled('cr-btn-primary', 'Send', 'Sending...');
  reportDialog.actions.append(reportCancel, reportGo);
  reportGo.setAttribute('aria-describedby', why.id);
  let reporting = null;
  let chosen = '';
  let sent = false;
  const radios = REPORT_REASONS.map((reason, index) => {
    const row = el('label', 'cr-soc-reason');
    const input = el('input');
    input.type = 'radio';
    input.name = `cr-soc-reason-${count}`;
    input.value = reason.id;
    if (index === 0) input.dataset.autofocus = '';
    input.addEventListener('change', () => {
      chosen = reason.id;
      paintReport();
    });
    row.append(input, el('span', 'cr-soc-reason-text', reason.label));
    reasons.append(row);
    return input;
  });
  function paintReport() {
    const ready = chosen !== '' && !sent;
    setAttr(reportGo, 'aria-disabled', ready ? null : 'true');
    setText(why, sent || chosen ? '' : 'Choose a reason.');
    reportCancel.textContent = sent ? 'Close' : 'Cancel';
    setHidden(reportGo, sent);
    setHidden(reasons, sent);
  }
  reportCancel.addEventListener('click', () => reportDialog.close());
  reportGo.addEventListener('click', async () => {
    if (!reporting || sent) return;
    if (!chosen) {
      reportProblem.textContent = 'Choose a reason.';
      radios[0].focus();
      return;
    }
    const person = reporting;
    reportProblem.textContent = '';
    const result = await press(reportGo, () => actions.report(person.id, chosen));
    if (!result) return;
    if (!result.ok) {
      reportProblem.textContent = errorLine(result);
      if (errorRule(result.error?.code).focus === 'reasons') radios[0].focus();
      return;
    }
    sent = true;
    reportState.textContent = mode === 'local' ? REPORT_DONE.local : REPORT_DONE.online;
    paintReport();
    reportCancel.focus();
  });

  return {
    block(person, returnTo) {
      blocking = person;
      blockDialog.setTitle(`Block ${person.displayName}?`);
      blockText.textContent = `${person.displayName} cannot invite you, and you will not see each other online.`;
      blockProblem.textContent = '';
      blockDialog.open(returnTo);
    },
    report(person, returnTo) {
      reporting = person;
      chosen = '';
      sent = false;
      for (const input of radios) input.checked = false;
      reportDialog.setTitle(`Report ${person.displayName}`);
      reportProblem.textContent = '';
      reportState.textContent = '';
      paintReport();
      reportDialog.open(returnTo);
    },
  };
}

/**
 * The list itself: the add field, the party invites, the request inbox, the friends and (on the tab) the sent requests and
 * the blocked. `variant` is 'panel' (the Gym tab's column, actions in a menu) or 'tab' (every action a button).
 */
function createFriendsView({
  uid, variant, mode, actions, ask,
}) {
  const wide = variant === 'tab';
  const channels = { add: channel() };
  const root = el('div', `cr-soc-view cr-soc-view-${variant}`);

  // ---- The add field ----
  const form = el('form', 'cr-soc-add');
  form.noValidate = true;
  const fieldLabel = el('label', 'cr-visually-hidden', 'Friend\'s name');
  fieldLabel.htmlFor = `${uid}-name`;
  const input = el('input', 'cr-soc-input');
  input.id = `${uid}-name`;
  input.type = 'text';
  input.name = 'friendName';
  input.placeholder = 'Add by name';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.maxLength = NAME_MAX * 2;
  input.setAttribute('autocapitalize', 'words');
  input.setAttribute('enterkeyhint', 'send');
  const addButton = labelled('cr-soc-add-button', 'Add', 'Sending...');
  addButton.type = 'submit';
  const hint = el('p', 'cr-soc-hint', `3 to ${NAME_MAX} letters, numbers, spaces, - or _.${mode === 'local' ? ' Only people on this device.' : ''}`);
  hint.id = `${uid}-hint`;
  const problem = el('p', 'cr-soc-line cr-soc-line-error');
  problem.id = `${uid}-problem`;
  problem.setAttribute('role', 'alert');
  const note = el('p', 'cr-soc-line cr-soc-line-note');
  note.setAttribute('role', 'status');
  input.setAttribute('aria-describedby', `${hint.id} ${problem.id}`);
  // The column with nobody in it says so here, in the line the field's messages use, until one of them has something to say (D117).
  const idleLine = el('p', 'cr-soc-line cr-soc-line-idle');
  const lines = el('div', 'cr-soc-lines');
  lines.append(problem, note, idleLine);
  form.append(fieldLabel, input, addButton);
  // Typed letters belong to the name, not to the page's shortcut keys. Escape still goes on, so the page can close the panel.
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') event.stopPropagation();
  });

  let pause = 0;
  let noteTimer = 0;
  const fieldError = (text) => {
    setText(problem, text);
    setAttr(input, 'aria-invalid', text ? 'true' : null);
  };
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (addButton.getAttribute('aria-disabled') === 'true') return;
    setText(note, '');
    // The same check the service runs, here first, so a typo never reaches it (spec 5.6).
    const checked = checkNameField(input.value);
    if (!checked.ok) {
      fieldError(checked.message);
      input.focus();
      return;
    }
    fieldError('');
    input.readOnly = true;
    const result = await press(addButton, () => actions.add(checked.name));
    input.readOnly = false;
    if (!result) return;
    if (result.ok) {
      input.value = '';
      const friend = result.value?.friend;
      setText(note, friend ? `You and ${friend.displayName} are friends.` : `Request sent to ${result.value?.request?.person?.displayName ?? checked.name}.`);
      // News for a few seconds, not a fact that stays: the list below says who is a friend.
      clearTimeout(noteTimer);
      noteTimer = setTimeout(() => setText(note, ''), NOTE_MS);
      noteTimer?.unref?.(); // in a browser a number: nothing to do; in the tests' Node it must not keep the process up
      return;
    }
    const rule = errorRule(result.error?.code);
    fieldError(errorLine(result));
    if (rule.clear) input.value = '';
    if (rule.select) input.select();
    if (rule.pause) {
      setAttr(addButton, 'aria-disabled', 'true');
      clearTimeout(pause);
      pause = setTimeout(() => setAttr(addButton, 'aria-disabled', null), RATE_LIMIT_PAUSE_MS);
    }
    const remover = rule.focus === 'remove' ? buttonsIn(friendsSection.list).find((node) => node.classList.contains('cr-soc-remove') || node.classList.contains('cr-soc-more')) : null;
    (remover ?? input).focus();
  });
  input.addEventListener('input', () => {
    if (problem.textContent) fieldError('');
    setText(note, '');
  });

  // ---- Sections ----
  const section = (className, title) => {
    const node = el('section', `cr-soc-section ${className}`);
    const heading = el('h3', 'cr-soc-heading', title);
    heading.id = `${uid}-${className}`;
    node.setAttribute('aria-labelledby', heading.id);
    const list = el('ul', 'cr-soc-list');
    node.append(heading, list);
    return { node, heading, list };
  };

  const invites = section('cr-soc-invites', 'Party invites');
  const requests = section('cr-soc-requests', '');
  // The inbox is a disclosure: its heading is the button.
  const requestsToggle = button('cr-soc-disclosure', '');
  requestsToggle.setAttribute('aria-expanded', 'true');
  requestsToggle.setAttribute('aria-controls', `${uid}-requests-list`);
  requests.list.id = `${uid}-requests-list`;
  requests.heading.replaceChildren(requestsToggle);
  let requestsOpen = true;
  requestsToggle.addEventListener('click', () => {
    requestsOpen = !requestsOpen;
    renderRequests();
  });
  const friendsSection = section('cr-soc-friends', 'Friends');
  const sent = section('cr-soc-sent', 'Sent');
  const blocked = section('cr-soc-blocked', 'Blocked');
  // The first sentence and the rest in two runs of one paragraph (its text is the same): a column with nobody in it says only the first (D117).
  const empty = el('p', 'cr-soc-empty cr-soc-empty-friends');
  const emptyLead = el('span', 'cr-soc-empty-lead');
  const emptyMore = el('span', 'cr-soc-empty-more');
  empty.append(emptyLead, emptyMore);
  const emptyRequests = el('p', 'cr-soc-empty cr-soc-empty-requests', EMPTY_REQUESTS);
  const skeleton = el('div', 'cr-soc-skeleton');
  skeleton.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 4; i += 1) skeleton.append(el('span', 'cr-soc-skeleton-row'));
  friendsSection.node.insertBefore(skeleton, friendsSection.list);
  friendsSection.node.append(empty);
  requests.node.append(emptyRequests);

  const scroll = el('div', 'cr-soc-scroll');
  scroll.append(invites.node, requests.node, friendsSection.node, sent.node, blocked.node);
  root.append(form, hint, lines, scroll);

  // ---- State ----
  let social = null;
  let partyState = null; // { party, incoming } from the service
  let self = { id: '', displayName: '' };
  let busy = false;
  let bare = false;
  const dropped = new Set(); // rows the service said are gone, until the next snapshot says otherwise
  let revision = -1;
  const rows = new Map(); // key -> { node, ... }
  let openMenu = null; // { button, menu }

  // ---- Rows ----
  const lockable = () => buttonsIn(root).filter((node) => !node.classList.contains('cr-soc-disclosure'));

  function rowError(row, text) {
    setText(row.error, text);
    setHidden(row.error, !text);
  }

  // A button in a row: runs its call, shows the busy state, and puts the words of a failure under the row.
  function wire(row, node, call) {
    node.addEventListener('click', async () => {
      if (busy) return;
      rowError(row, '');
      const result = await press(node, call);
      if (!result) return;
      if (result.ok) return;
      const rule = errorRule(result.error?.code);
      rowError(row, errorLine(result));
      if (rule.drop) {
        dropped.add(row.key);
        render();
      }
    });
  }

  function makeRow(key, className) {
    const node = el('li', `cr-soc-row ${className}`);
    node.dataset.key = key;
    const who = el('div', 'cr-soc-who');
    const actionsBox = el('div', 'cr-soc-actions');
    const error = el('p', 'cr-soc-row-error');
    error.setAttribute('role', 'alert');
    error.hidden = true;
    node.append(who, actionsBox, error);
    return {
      key, node, who, actions: actionsBox, error,
    };
  }

  // The "..." menu of a friend: Remove, Block, Report.
  function makeMenu(row, person) {
    const more = button('cr-soc-more', '...');
    more.dataset.label = '...';
    more.setAttribute('aria-haspopup', 'menu');
    more.setAttribute('aria-expanded', 'false');
    more.setAttribute('aria-label', `More actions for ${person.displayName}`);
    const menu = el('div', 'cr-soc-menu');
    menu.setAttribute('role', 'menu');
    menu.hidden = true;
    const items = [
      ['remove', 'Remove'], ['block', 'Block'], ['report', 'Report'],
    ].map(([id, label]) => {
      const node = button('cr-soc-menu-item', label);
      node.setAttribute('role', 'menuitem');
      node.dataset.label = label;
      node.dataset.item = id;
      node.tabIndex = -1;
      return node;
    });
    menu.append(...items);
    const nav = attachRoving(menu, { items: () => items, orientation: 'vertical', tabStop: false });
    const close = ({ restoreFocus = true } = {}) => {
      if (menu.hidden) return false;
      menu.hidden = true;
      more.setAttribute('aria-expanded', 'false');
      if (openMenu?.menu === menu) openMenu = null;
      if (restoreFocus) more.focus({ preventScroll: true });
      return true;
    };
    more.addEventListener('click', () => {
      if (busy) return;
      if (!menu.hidden) {
        close();
        return;
      }
      closeMenus({ restoreFocus: false });
      menu.hidden = false;
      more.setAttribute('aria-expanded', 'true');
      openMenu = { button: more, menu, close };
      items[0].focus({ preventScroll: true });
    });
    more.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' && menu.hidden) {
        event.preventDefault();
        more.click();
      }
    });
    menu.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (event.key === 'Tab') {
        close({ restoreFocus: false });
      }
    });
    wire(row, items[0], () => { close({ restoreFocus: false }); return actions.remove(person.id); });
    const whom = () => ({ id: row.id, displayName: row.friend?.displayName ?? person.displayName });
    items[1].addEventListener('click', () => { close({ restoreFocus: false }); ask.block(whom(), more); });
    items[2].addEventListener('click', () => { close({ restoreFocus: false }); ask.report(whom(), more); });
    return {
      more, menu, nav, items, close,
    };
  }

  function closeMenus(options) {
    if (!openMenu) return false;
    return openMenu.close(options);
  }

  // A friend row.
  function makeFriend(friend) {
    const row = makeRow(`friend:${friend.id}`, 'cr-soc-friend');
    row.id = friend.id;
    const dot = el('span', 'cr-soc-dot');
    dot.setAttribute('aria-hidden', 'true');
    row.name = nameNode('', friend.displayName);
    row.presence = el('span', 'cr-soc-presence');
    row.who.append(dot, row.name, row.presence);
    row.reason = el('span', 'cr-soc-reason-text-inline');
    row.reason.id = `${uid}-reason-${++count}`;
    row.invite = labelled('cr-soc-invite', 'Invite', 'Inviting...');
    row.join = labelled('cr-soc-join', 'Join', 'Joining...');
    wire(row, row.invite, () => actions.invite(row.id));
    wire(row, row.join, () => actions.join(row.friend));
    if (wide) {
      row.remove = labelled('cr-soc-remove', 'Remove');
      row.block = labelled('cr-soc-block', 'Block');
      row.report = labelled('cr-soc-report', 'Report');
      wire(row, row.remove, () => actions.remove(row.id));
      row.block.addEventListener('click', () => ask.block({ id: row.id, displayName: row.friend.displayName }, row.block));
      row.report.addEventListener('click', () => ask.report({ id: row.id, displayName: row.friend.displayName }, row.report));
      row.actions.append(row.invite, row.reason, row.join, row.remove, row.block, row.report);
    } else {
      row.menu = makeMenu(row, friend);
      row.actions.append(row.invite, row.reason, row.join, row.menu.more, row.menu.menu);
    }
    return row;
  }

  function paintFriend(row, friend) {
    row.friend = friend;
    const live = friendAction(friend, { party: partyState?.party ?? null, selfId: self.id });
    setText(row.name, friend.displayName);
    setText(row.presence, PRESENCE_WORDS[friend.presence] ?? PRESENCE_WORDS.offline);
    row.node.dataset.presence = friend.presence;
    setHidden(row.invite, live.invite === 'none');
    setAttr(row.invite, 'aria-disabled', live.invite === 'disabled' || busy ? 'true' : null);
    setAttr(row.invite, 'aria-describedby', live.invite === 'disabled' ? row.reason.id : null);
    // The reason beside a missing Invite, unless the presence word already says it ("Offline" twice reads badly).
    const said = live.reason === PRESENCE_WORDS[friend.presence];
    setText(row.reason, said ? '' : live.reason);
    setHidden(row.reason, live.reason === '' || said);
    setHidden(row.join, !live.join);
    setAttr(row.invite, 'aria-label', `Invite ${friend.displayName}`);
    setAttr(row.join, 'aria-label', `Join ${friend.displayName}`);
    if (!wide) setAttr(row.menu.more, 'aria-label', `More actions for ${friend.displayName}`);
  }

  // A request row: Accept, Decline and Block.
  function makeRequest(request) {
    const row = makeRow(`request:${request.id}`, 'cr-soc-request');
    row.requestId = request.id;
    row.name = nameNode('', request.person.displayName);
    row.who.append(row.name);
    row.accept = labelled('cr-soc-accept', 'Accept', 'Accepting...');
    row.decline = labelled('cr-soc-decline', 'Decline', 'Declining...');
    row.block = labelled('cr-soc-block', 'Block');
    wire(row, row.accept, () => actions.accept(row.requestId));
    wire(row, row.decline, () => actions.decline(row.requestId));
    row.block.addEventListener('click', () => ask.block(row.person, row.block));
    row.actions.append(row.accept, row.decline, row.block);
    return row;
  }

  function makeSent(request) {
    const row = makeRow(`sent:${request.id}`, 'cr-soc-sent-row');
    row.requestId = request.id;
    row.name = nameNode('', request.person.displayName);
    row.who.append(row.name, el('span', 'cr-soc-presence', 'waiting'));
    row.cancel = labelled('cr-soc-cancel', 'Cancel', 'Cancelling...');
    wire(row, row.cancel, () => actions.cancel(row.requestId));
    row.actions.append(row.cancel);
    return row;
  }

  function makeBlocked(person) {
    const row = makeRow(`blocked:${person.id}`, 'cr-soc-blocked-row');
    row.personId = person.id;
    row.name = nameNode('', person.displayName);
    row.who.append(row.name);
    row.unblock = labelled('cr-soc-unblock', 'Unblock', 'Unblocking...');
    wire(row, row.unblock, () => actions.unblock(row.personId));
    row.actions.append(row.unblock);
    return row;
  }

  function makeInvite(invite) {
    const row = makeRow(`invite:${invite.id}`, 'cr-soc-invite-row');
    row.inviteId = invite.id;
    row.name = nameNode('', invite.person.displayName);
    row.who.append(row.name, el('span', 'cr-soc-presence', 'invited you'));
    row.accept = labelled('cr-soc-accept', 'Join', 'Joining...');
    row.decline = labelled('cr-soc-decline', 'Decline', 'Declining...');
    row.block = labelled('cr-soc-block', 'Block');
    wire(row, row.accept, () => actions.acceptInvite(row.inviteId));
    wire(row, row.decline, () => actions.declineInvite(row.inviteId));
    row.block.addEventListener('click', () => ask.block(row.person, row.block));
    row.actions.append(row.accept, row.decline, row.block);
    return row;
  }

  // Keeps a row per item, updating what is there and touching the list only when it changed.
  function reconcile(list, items, keyOf, make, paint) {
    const next = [];
    const seen = new Set();
    for (const item of items) {
      const key = keyOf(item);
      if (dropped.has(key)) continue;
      seen.add(key);
      let row = rows.get(key);
      if (!row) {
        row = make(item);
        rows.set(key, row);
      }
      paint(row, item);
      next.push(row.node);
    }
    for (const [key, row] of rows) {
      if (row.node.parentNode === list && !seen.has(key)) {
        row.node.remove();
        rows.delete(key);
      }
    }
    setChildren(list, next);
  }

  function renderRequests() {
    const incoming = social?.incoming ?? [];
    // The gym panel has no inbox at all while there is nothing in it; the tab says so.
    const hide = social === null || (incoming.length === 0 && !wide);
    setHidden(requests.node, hide);
    setText(requestsToggle, requestsLabel(incoming.length));
    setAttr(requestsToggle, 'aria-expanded', String(requestsOpen));
    setHidden(requests.list, !requestsOpen || incoming.length === 0);
    setHidden(emptyRequests, !(wide && social !== null && incoming.length === 0 && requestsOpen));
    requestsToggle.classList.toggle('is-open', requestsOpen);
  }

  function render() {
    const hadFocus = root.contains(document.activeElement) && document.activeElement !== document.body;
    const friends = sortFriends(social?.friends ?? []);
    setHidden(skeleton, social !== null);
    reconcile(friendsSection.list, friends, (f) => `friend:${f.id}`, makeFriend, paintFriend);
    const incoming = social?.incoming ?? [];
    reconcile(requests.list, incoming, (r) => `request:${r.id}`, makeRequest, (row, request) => {
      row.person = request.person;
      setText(row.name, request.person.displayName);
      setAttr(row.accept, 'aria-label', `Accept ${request.person.displayName}`);
      setAttr(row.decline, 'aria-label', `Decline ${request.person.displayName}`);
      setAttr(row.block, 'aria-label', `Block ${request.person.displayName}`);
    });
    reconcile(invites.list, partyState?.incoming ?? [], (i) => `invite:${i.id}`, makeInvite, (row, invite) => {
      row.person = invite.person;
      setText(row.name, invite.person.displayName);
      setAttr(row.accept, 'aria-label', `Join ${invite.person.displayName}'s party`);
      setAttr(row.decline, 'aria-label', `Decline ${invite.person.displayName}'s invite`);
      setAttr(row.block, 'aria-label', `Block ${invite.person.displayName}`);
    });
    setHidden(invites.node, (partyState?.incoming ?? []).length === 0);
    if (wide) {
      reconcile(sent.list, social?.outgoing ?? [], (r) => `sent:${r.id}`, makeSent, (row, request) => {
        setText(row.name, request.person.displayName);
        setAttr(row.cancel, 'aria-label', `Cancel the request to ${request.person.displayName}`);
      });
      reconcile(blocked.list, social?.blocked ?? [], (p) => `blocked:${p.id}`, makeBlocked, (row, person) => {
        setText(row.name, person.displayName);
        setAttr(row.unblock, 'aria-label', `Unblock ${person.displayName}`);
      });
      setHidden(sent.node, (social?.outgoing ?? []).length === 0);
      setHidden(blocked.node, (social?.blocked ?? []).length === 0);
    } else {
      setHidden(sent.node, true);
      setHidden(blocked.node, true);
    }
    renderRequests();
    const none = social !== null && friends.length === 0;
    setHidden(empty, !none);
    const emptyText = mode === 'local' ? EMPTY_FRIENDS_LOCAL : EMPTY_FRIENDS;
    const cut = emptyText.indexOf('. ') + 1;
    setText(emptyLead, emptyText.slice(0, cut));
    setText(emptyMore, emptyText.slice(cut));
    // Nobody to show: no friends, no requests, no party invites (and not waiting on the first answer, which has its own size). The column
    // draws itself small then, a title, the add field and one line (D117); the Social tab never does.
    bare = !wide && social !== null && friends.length === 0 && incoming.length === 0 && (partyState?.incoming ?? []).length === 0;
    root.classList.toggle('is-bare', bare);
    setText(idleLine, bare ? emptyText.slice(0, cut) : '');
    setAttr(friendsSection.list, 'aria-busy', social === null ? 'true' : null);
    // A control that was focused and is gone (a request just answered, a friend removed) hands focus to the add field,
    // so a keyboard player is never left on the page behind.
    if (hadFocus && (!document.activeElement || document.activeElement === document.body || !root.contains(document.activeElement))) {
      input.focus({ preventScroll: true });
    }
  }

  // The first Tab stop and the last: Up and Down move between rows from the same place in each.
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const target = event.target;
    if (String(target?.tagName).toLowerCase() !== 'button' || closestWithClass(target, 'cr-soc-menu') || target.getAttribute('aria-haspopup')) return;
    const row = closestWithClass(target, 'cr-soc-row');
    if (!row) return;
    const list = [...row.parentNode.children].filter((node) => !node.hidden);
    const next = list[list.indexOf(row) + (event.key === 'ArrowDown' ? 1 : -1)];
    if (!next) return;
    const same = buttonsIn(row).filter((node) => !node.hidden);
    const index = same.indexOf(target);
    const there = buttonsIn(next).filter((node) => !node.hidden);
    const pick = there[Math.min(index, there.length - 1)];
    if (pick) {
      event.preventDefault();
      pick.focus({ preventScroll: true });
    }
  });

  return {
    element: root,
    input,
    set(next) {
      if (next.social !== undefined) {
        const incoming = next.social;
        if (incoming !== null && incoming.revision !== revision) dropped.clear();
        // A snapshot older than the one shown is stale (contract rule 3), unless it is the first of a new subscription.
        if (incoming !== null && social !== null && incoming.revision < revision) return;
        social = incoming;
        revision = incoming ? incoming.revision : -1;
      }
      if (next.party !== undefined) partyState = next.party;
      if (next.self) self = next.self;
      render();
    },
    setBusy(on) {
      busy = Boolean(on);
      for (const node of lockable()) {
        if (node === addButton) continue;
        setAttr(node, 'aria-disabled', busy ? 'true' : null);
      }
      if (!busy) render();
    },
    closeMenus,
    get menuOpen() { return Boolean(openMenu); },
    focusAdd() {
      input.focus({ preventScroll: true });
    },
    onAdd: (cb) => channels.add.add(cb),
    get friendCount() { return (social?.friends ?? []).length; },
    /** True while the list has nothing to show (no friends, requests or invites) and the panel draws itself small. */
    get bare() { return bare; },
  };
}

/**
 * The friends panel and the Social tab.
 * @param {HTMLElement} parent  the page's #ui layer, which dialogs also live in
 * @param {{ mode: 'local'|'online', actions: object, narrow?: () => boolean, dialog?: Function }} options
 *   actions: { add, accept, decline, cancel, remove, block, unblock, report, invite, join, acceptInvite, declineInvite }, each
 *   returning a Promise of a Result
 */
export function createGymSocial(parent, {
  mode = 'local', actions, narrow = () => globalThis.matchMedia?.('(max-width: 1099px)').matches === true, dialog = createDialog,
  persistent = () => globalThis.matchMedia?.(PERSISTENT_QUERY).matches === true,
}) {
  const uid = `cr-soc-${++count}`;
  const channels = { open: channel(), shown: channel() };
  const dialogs = createSafetyDialogs(parent, { mode, actions, dialog });
  const ask = { block: dialogs.block, report: dialogs.report };

  // ---- The Gym tab: a handle that opens a panel ----
  const gymPanel = el('div', 'cr-soc cr-soc-gym');
  gymPanel.hidden = true;

  const handle = button('cr-soc-handle', '');
  handle.setAttribute('aria-expanded', 'false');
  handle.setAttribute('aria-controls', `${uid}-panel`);
  const handleTitle = el('span', 'cr-soc-handle-title', 'Friends');
  const handleStatus = el('span', 'cr-soc-handle-line');
  const handleRequests = el('span', 'cr-soc-handle-line');
  const handleSkeleton = el('span', 'cr-soc-handle-skeleton');
  handleSkeleton.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 3; i += 1) handleSkeleton.append(el('span', 'cr-soc-skeleton-row'));
  handle.append(handleTitle, handleStatus, handleRequests, handleSkeleton);

  const panel = el('aside', 'cr-soc-panel');
  panel.id = `${uid}-panel`;
  panel.tabIndex = -1;
  panel.setAttribute('role', 'region');
  panel.setAttribute('aria-labelledby', `${uid}-title`);
  panel.hidden = true;
  const head = el('div', 'cr-soc-head');
  const title = el('h2', 'cr-soc-title', 'Friends');
  title.id = `${uid}-title`;
  const where = el('span', 'cr-soc-where', modeLabel(mode));
  const closeButton = button('cr-soc-close', 'Close');
  closeButton.setAttribute('aria-label', 'Close friends');
  const arrow = el('span', 'cr-soc-close-arrow');
  arrow.setAttribute('aria-hidden', 'true');
  closeButton.prepend(arrow);
  head.append(title, where, closeButton);
  const panelView = createFriendsView({
    uid: `${uid}-p`, variant: 'panel', mode, actions, ask,
  });
  panel.append(head, panelView.element);
  gymPanel.append(handle, panel);

  // ---- The Social tab ----
  const tabPanel = el('section', 'cr-soc-tabpanel');
  tabPanel.hidden = true;
  tabPanel.setAttribute('role', 'region');
  tabPanel.setAttribute('aria-labelledby', `${uid}-tab-title`);
  const tabHead = el('div', 'cr-soc-head');
  const tabTitle = el('h2', 'cr-soc-title', 'Friends');
  tabTitle.id = `${uid}-tab-title`;
  tabHead.append(tabTitle, el('span', 'cr-soc-where', modeLabel(mode)));
  const tabView = createFriendsView({
    uid: `${uid}-t`, variant: 'tab', mode, actions, ask,
  });
  // The party as the first row of the panel (a small screen has no room under the fighter), filled by the page.
  const partyRow = el('div', 'cr-soc-partyrow');
  tabPanel.append(tabHead, partyRow, tabView.element);

  // ---- State ----
  let tab = 'gym';
  let open = false;
  let social = null;
  let busy = false;

  const views = [panelView, tabView];

  function paintHandle() {
    const lines = handleLines(social);
    setHidden(handleSkeleton, lines.ready);
    setHidden(handleStatus, !lines.ready);
    setHidden(handleRequests, !lines.ready || lines.requests === '');
    setText(handleStatus, lines.status);
    setText(handleRequests, lines.requests);
    handle.setAttribute('aria-label', `Friends${lines.ready ? `, ${lines.status}${lines.requests ? `, ${lines.requests}` : ''}` : ''}. Open the friends list.`);
  }

  // The panel is small while there is nothing in its list; the style sheet reads the class (and only for the column).
  function paintBare() {
    panel.classList.toggle('is-bare', panelView.bare);
  }

  // Whether the panel is drawn: when the player opened it, or always while the screen is big enough to keep it as a column.
  const column = () => persistent() === true;
  const shown = () => open || column();

  function paint() {
    const onGym = tab === 'gym';
    const on = shown();
    gymPanel.hidden = !onGym;
    tabPanel.hidden = tab !== 'social';
    setHidden(handle, on);
    setHidden(panel, !on);
    handle.setAttribute('aria-expanded', String(on));
    gymPanel.classList.toggle('is-open', on && onGym);
    gymPanel.classList.toggle('is-persistent', column());
  }

  function setOpen(next, { focus = true } = {}) {
    const now = Boolean(next);
    if (now === open) return;
    open = now;
    paint();
    channels.open.emit(open);
    channels.shown.emit(shown());
    if (!focus) return;
    if (open) panel.focus({ preventScroll: true });
    else handle.focus({ preventScroll: true });
  }

  handle.addEventListener('click', () => { if (!busy) setOpen(true); });
  closeButton.addEventListener('click', () => setOpen(false));

  // A window that grows into (or out of) the column's size changes what is drawn; the page's layout is told like any open or close.
  const query = globalThis.matchMedia?.(PERSISTENT_QUERY);
  const onQuery = () => {
    paint();
    channels.shown.emit(shown());
  };
  query?.addEventListener?.('change', onQuery);

  paintHandle();
  paint();

  return {
    gymPanel,
    tabPanel,
    /** The row at the top of the Social tab, for the party summary the page draws there. */
    partyRow,
    /** The block question and the report form, for the party slots to share. */
    ask,
    handle,

    setSocial(state) {
      social = state;
      for (const view of views) view.set({ social: state });
      paintHandle();
      paintBare();
    },
    setParty(state) {
      for (const view of views) view.set({ party: state });
      paintBare();
    },
    setSelf(self) {
      for (const view of views) view.set({ self });
    },
    setTab(id) {
      tab = id;
      for (const view of views) view.closeMenus({ restoreFocus: false });
      paint();
    },
    setBusy(on) {
      busy = Boolean(on);
      for (const view of views) view.setBusy(busy);
      setAttr(handle, 'aria-disabled', busy ? 'true' : null);
    },

    /** True while the panel is drawn on the Gym tab: opened by the player, or kept open as a column on a big screen. */
    get isOpen() { return shown(); },
    /** True while the screen is big enough that the panel is a column the player cannot close. */
    get isColumn() { return column(); },
    get tab() { return tab; },
    /** Opens the panel on the Gym tab and puts focus in it (focus: false leaves it where it is: a link opened it). */
    open: (options) => setOpen(true, options),
    close: (options) => setOpen(false, options),
    /** Opens the panel with the add field focused (the "[+ Add a friend]" slot). */
    openAdd() {
      if (tab === 'social') {
        tabView.focusAdd();
        return;
      }
      setOpen(true, { focus: false });
      panelView.focusAdd();
    },

    /** Escape, the second step (spec 3.4): a small menu in a row, then the panel when it is a drawer. True when it closed something. */
    dismiss() {
      return panelView.closeMenus() || tabView.closeMenus();
    },
    dismissDrawer() {
      if (!open || column() || tab !== 'gym' || gymPanel.hidden || !narrow()) return false;
      setOpen(false);
      return true;
    },

    /** The room this panel leaves for the fighter: { right } while the Gym tab's panel is open. */
    insets() {
      if (!shown() || panel.hidden || gymPanel.hidden) return null;
      const box = panel.getBoundingClientRect();
      const width = globalThis.innerWidth;
      if (box.left <= 1 && box.right >= width - 1) return { right: 0, bottom: Math.max(0, globalThis.innerHeight - box.top) };
      return { right: Math.max(0, width - box.left), bottom: 0 };
    },
    tabInsets() {
      if (tabPanel.hidden) return null;
      const box = tabPanel.getBoundingClientRect();
      const width = globalThis.innerWidth;
      if (box.left <= 1 && box.right >= width - 1) return { right: 0, bottom: Math.max(0, globalThis.innerHeight - box.top) };
      return { right: Math.max(0, width - box.left), bottom: 0 };
    },
    /** cb(open) when the player opens or closes the panel: the choice that is remembered. */
    onOpenChange: (cb) => channels.open.add(cb),
    /** cb(shown) whenever what is drawn changes: the player's choice, or the window growing into or out of the column's size. */
    onShownChange: (cb) => channels.shown.add(cb),
    /** For tests: what is in each view. */
    get views() { return { panel: panelView, tab: tabView }; },
  };
}
