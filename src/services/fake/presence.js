// Who is on this device right now, and the one small message bus the fake's friends and party share (spec 8.7). Every tab
// of the browser opens the same BroadcastChannel and says "here" every HEARTBEAT_MS, with its person's name, what it is
// doing (Online, In lobby, In match, Away), whether it has an open party or an open room and whether it is looking for a
// Quick Match (`queue`: since when, and on which game version). A tab that has not been
// heard for STALE_AFTER_MS is gone. Social and party calls ride the same channel: plain posts, and one request and reply
// pair (`request` and `handle`) for the calls that need an answer from another tab.
//
//   const presence = createPresence({ channelFactory, now, random, setTimer, clearTimer, self, state });
//   presence.find('mara');            // the freshest live tab of that person: { tabId, personId, displayName, presence, party, room, queue } or null
//   presence.onChange(() => ...);     // someone arrived, left or changed what they are doing
//   presence.handle('invite', (args, from) => ok());          // answer a request from another tab
//   await presence.request(tabId, 'invite', { ... });         // Result, or TIMEOUT when the tab does not answer
//
// A person here is the lower-case display name (finding F1: the tab's own id changes with every tab), so two tabs with
// the same name are one person to everyone else. `tabId` says which tab to talk to. Nothing in this file is trusted
// beyond its shape: every message is checked before it is kept, and a text field is only ever kept as a string.

import { HEARTBEAT_MS, REQUEST_TIMEOUT_MS, STALE_AFTER_MS } from '../config.js';
import { fail } from '../contract.js';
import { makeId } from './identity.js';

export const PRESENCE_CHANNEL = 'cage-rivals-presence-v1';
export const PRESENCE_KINDS = Object.freeze(['online', 'lobby', 'match', 'away']);
// How long a person who left is still remembered, for "last seen".
const REMEMBER_MS = 10 * 60 * 1000;
export const TIMEOUT_WORDS = 'The service did not answer. Check your connection and try again.';

const text = (value, max = 64) => (typeof value === 'string' ? value.slice(0, max) : '');

function cleanHere(message) {
  const tabId = text(message.tabId);
  const personId = text(message.personId);
  if (!tabId || !personId) return null;
  const kind = PRESENCE_KINDS.includes(message.presence) ? message.presence : 'online';
  const party = message.party && typeof message.party === 'object' && text(message.party.id)
    ? {
      id: text(message.party.id),
      open: message.party.open === true,
      // Who is in it, so a member can tell when the host has let them go.
      members: Array.isArray(message.party.members) ? message.party.members.slice(0, 2).map((id) => text(id, 32)) : [],
    } : null;
  const room = message.room && typeof message.room === 'object' && text(message.room.code, 12)
    ? { code: text(message.room.code, 12), open: message.room.open === true } : null;
  // A tab in the Quick Match queue says since when (its own clock, only ever compared with other tabs' on one device) and on
  // which version: tabs on another version are never paired.
  const q = message.queue;
  const queue = q && typeof q === 'object' && Number.isFinite(q.since) && text(q.gameVersion, 24)
    ? { since: q.since, gameVersion: text(q.gameVersion, 24) } : null;
  return { tabId, personId, displayName: text(message.displayName, 32) || personId, presence: kind, party, room, queue };
}

/**
 * @param {object} options
 * @param {(name: string) => object|null} options.channelFactory
 * @param {() => number} options.now
 * @param {() => number} options.random
 * @param {(fn: () => void, ms: number) => any} options.setTimer
 * @param {(id: any) => void} options.clearTimer
 * @param {() => { tabId: string, personId: string, displayName: string }} options.self  who this tab is
 * @param {() => { presence: string, party: object|null, room: object|null, queue?: object|null }} options.state  what this tab is doing
 */
export function createPresence({ channelFactory, now, random, setTimer, clearTimer, self, state }) {
  const peers = new Map(); // tabId -> { ...entry, heardAt }
  const gone = new Map(); // personId -> epoch ms they were last heard
  const changeListeners = new Set();
  const tickListeners = new Set();
  const messageListeners = new Map(); // type -> Set(cb)
  const handlers = new Map(); // op -> fn
  const pending = new Map(); // requestId -> { resolve, timer }
  let channel = null;
  let timer = null;
  let disposed = false;
  let lastSignature = '';

  try {
    channel = channelFactory ? channelFactory(PRESENCE_CHANNEL) : null;
  } catch {
    channel = null;
  }
  // A channel that nobody else holds must not keep a test process alive on its own.
  channel?.unref?.();

  const live = () => [...peers.values()].filter((entry) => now() - entry.heardAt <= STALE_AFTER_MS);

  function signature() {
    return JSON.stringify(live().map((e) => [e.tabId, e.personId, e.displayName, e.presence, e.party, e.room, e.queue]).sort());
  }

  function changed() {
    const next = signature();
    if (next === lastSignature) return;
    lastSignature = next;
    for (const cb of [...changeListeners]) {
      try {
        cb();
      } catch (error) {
        console.error('[services] presence listener failed', error);
      }
    }
  }

  function post(message, { toTabs = null } = {}) {
    if (disposed || !channel) return;
    try {
      channel.postMessage({ ...message, from: self().tabId, ...(toTabs ? { toTabs } : {}) });
    } catch {
      // A closed channel: the heartbeat notices the silence.
    }
  }

  function publish() {
    const me = self();
    const mine = state();
    post({
      type: 'here',
      tabId: me.tabId,
      personId: me.personId,
      displayName: me.displayName,
      presence: mine.presence,
      party: mine.party ?? null,
      room: mine.room ?? null,
      queue: mine.queue ?? null,
    });
  }

  function sweep() {
    for (const [tabId, entry] of [...peers]) {
      if (now() - entry.heardAt > STALE_AFTER_MS) {
        peers.delete(tabId);
        gone.set(entry.personId, entry.heardAt);
      }
    }
    for (const [personId, at] of [...gone]) if (now() - at > REMEMBER_MS) gone.delete(personId);
    changed();
  }

  function tick() {
    timer = null;
    if (disposed) return;
    publish();
    sweep();
    // A tab in the background has its timers held back but still answers a question, so anyone who has gone quiet is asked.
    if ([...peers.values()].some((e) => now() - e.heardAt > HEARTBEAT_MS * 2)) post({ type: 'who' });
    for (const cb of [...tickListeners]) {
      try {
        cb();
      } catch (error) {
        console.error('[services] presence tick listener failed', error);
      }
    }
    timer = setTimer(tick, HEARTBEAT_MS);
  }

  function onMessage(message) {
    if (disposed || !message || typeof message !== 'object') return;
    const me = self().tabId;
    if (message.from === me) return;
    if (Array.isArray(message.toTabs) && !message.toTabs.includes(me)) return;
    switch (message.type) {
      case 'here': {
        const entry = cleanHere(message);
        if (!entry || entry.tabId === me) return;
        peers.set(entry.tabId, { ...entry, heardAt: now() });
        gone.delete(entry.personId);
        changed();
        return;
      }
      case 'bye': {
        const tabId = text(message.tabId);
        const entry = peers.get(tabId);
        if (!entry) return;
        peers.delete(tabId);
        gone.set(entry.personId, now());
        changed();
        return;
      }
      case 'who':
        publish();
        return;
      case 'rpc':
        if (message.toTab === me) runRequest(message);
        return;
      case 'rpc-reply': {
        if (message.toTab !== me) return;
        const wait = pending.get(message.requestId);
        if (!wait) return;
        pending.delete(message.requestId);
        clearTimer(wait.timer);
        wait.resolve(message.result && typeof message.result === 'object' ? message.result : fail('TIMEOUT', TIMEOUT_WORDS));
        return;
      }
      default:
        for (const cb of [...(messageListeners.get(message.type) ?? [])]) {
          try {
            cb(message);
          } catch (error) {
            console.error('[services] bus listener failed', error);
          }
        }
    }
  }

  async function runRequest(message) {
    const handler = handlers.get(message.op);
    let result;
    try {
      result = handler ? await handler(message.args, { tabId: text(message.from), personId: text(message.fromPerson) }) : fail('UNSUPPORTED');
    } catch (error) {
      console.error('[services] a request failed', error);
      result = fail('WRONG_STATE');
    }
    post({ type: 'rpc-reply', requestId: message.requestId, toTab: message.from, result }, { toTabs: [message.from] });
  }

  if (channel) channel.onmessage = (event) => onMessage(event?.data);
  // Say hello at once and ask who is there, so a tab opened second sees the first without waiting a heartbeat.
  publish();
  post({ type: 'who' });
  timer = setTimer(tick, HEARTBEAT_MS);

  return {
    /** The freshest live tab of a person, or null. */
    find(personId) {
      let best = null;
      for (const entry of live()) if (entry.personId === personId && (!best || entry.heardAt >= best.heardAt)) best = entry;
      return best ? { ...best } : null;
    },
    /** Every live tab but this one. */
    peers: () => live().map((e) => ({ ...e })),
    /** When a person was last heard, once they are gone (epoch ms), or null. */
    lastSeen: (personId) => gone.get(personId) ?? null,
    onChange(cb) {
      changeListeners.add(cb);
      return () => changeListeners.delete(cb);
    },
    /** Called once a heartbeat, after the sweep; the party uses it to notice a member that went quiet. */
    onTick(cb) {
      tickListeners.add(cb);
      return () => tickListeners.delete(cb);
    },
    /** Says what this tab is doing now, without waiting for the next heartbeat. */
    publish,
    post,
    /** Listens for a kind of plain message from another tab. */
    on(type, cb) {
      if (!messageListeners.has(type)) messageListeners.set(type, new Set());
      messageListeners.get(type).add(cb);
      return () => messageListeners.get(type)?.delete(cb);
    },
    /** Answers a request from another tab. fn(args, { tabId, personId }) returns a Result (or a promise of one). */
    handle(op, fn) {
      handlers.set(op, fn);
    },
    /** Asks one tab to do something and waits for its Result; TIMEOUT when it does not answer. */
    request(toTab, op, args = {}) {
      if (disposed || !channel) return Promise.resolve(fail('TIMEOUT', TIMEOUT_WORDS));
      const requestId = makeId(random, 'r-', 12);
      return new Promise((resolve) => {
        const wait = setTimer(() => {
          pending.delete(requestId);
          resolve(fail('TIMEOUT', TIMEOUT_WORDS));
        }, REQUEST_TIMEOUT_MS);
        pending.set(requestId, { resolve, timer: wait });
        post({ type: 'rpc', requestId, toTab, op, args, fromPerson: self().personId }, { toTabs: [toTab] });
      });
    },
    /** Tells the other tabs this one is going (the page is closing). */
    bye() {
      post({ type: 'bye', tabId: self().tabId });
    },
    dispose() {
      if (disposed) return;
      post({ type: 'bye', tabId: self().tabId });
      disposed = true;
      if (timer !== null) clearTimer(timer);
      timer = null;
      for (const [, wait] of pending) {
        clearTimer(wait.timer);
        wait.resolve(fail('WRONG_STATE'));
      }
      pending.clear();
      if (channel) {
        channel.onmessage = null;
        try {
          channel.close();
        } catch {
          // Already closed.
        }
      }
      channel = null;
      changeListeners.clear();
      tickListeners.clear();
      messageListeners.clear();
    },
  };
}
