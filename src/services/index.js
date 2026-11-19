// The one place the page gets its GameService from. Today that is the local
// fake (src/services/fake/), which links tabs of one browser through
// BroadcastChannel and localStorage. The real backend replaces the body of
// createGameService later; the screens keep calling the same operations
// (see contract.js).
//
//   const service = createGameService({ roster });
//   service.rooms.subscribe((room) => lobby.render(room));
//   await service.rooms.create();
//
// Everything the fake reaches for in the browser can be handed in instead,
// so tests can run it in Node with fake storage, a fake clock and their own
// timers.

import { createFakeService } from './fake/fake-service.js';

// A browser global, or null when it is missing or the browser blocks it
// (some private modes throw just for reading localStorage).
function browserGlobal(name) {
  try {
    return globalThis[name] ?? null;
  } catch {
    return null;
  }
}

function defaultChannelFactory(name) {
  return typeof BroadcastChannel === 'function' ? new BroadcastChannel(name) : null;
}

/**
 * @param {object} options
 * @param {import('../shell/fight-contract.js').Roster} options.roster  the fight module's roster, for fighter checks
 * @param {Storage|null} [options.storage]        shared by every tab: room registry, history, default name
 * @param {Storage|null} [options.session]        this tab only: player id, own name, the room to come back to
 * @param {(name: string) => object} [options.channelFactory]  a BroadcastChannel or anything with postMessage, onmessage and close
 * @param {() => number} [options.now]            epoch ms
 * @param {() => number} [options.random]         0 to 1, like Math.random
 * @param {(fn: () => void, ms: number) => any} [options.setTimer]
 * @param {(id: any) => void} [options.clearTimer]
 * @param {string} [options.gameVersion]          only for tests of version checks
 * @param {EventTarget|null} [options.pageEvents] where 'pagehide' is heard; the window in a browser
 * @returns {import('./contract.js').GameService}
 */
export function createGameService({
  roster,
  storage = browserGlobal('localStorage'),
  session = browserGlobal('sessionStorage'),
  channelFactory = defaultChannelFactory,
  now = () => Date.now(),
  random = Math.random,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  gameVersion,
  pageEvents = typeof globalThis.addEventListener === 'function' ? globalThis : null,
} = {}) {
  return createFakeService({
    roster, storage, session, channelFactory, now, random, setTimer, clearTimer, gameVersion, pageEvents,
  });
}
