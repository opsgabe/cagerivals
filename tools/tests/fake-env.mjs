// A pretend browser for the service tests: storage in memory, one shared
// clock, a timer queue per tab and a message hub that stands in for
// BroadcastChannel. Time only moves when a test calls advance(), so a 20
// second grace period takes no real time and every run is the same.
//
// A tab can be frozen (its timers stop and its messages are lost both ways),
// which is what a closed laptop lid or a crashed tab looks like to the others.

import { createGameService } from '../../src/services/index.js';

// A small roster in the fight-contract shape. The real one lives in the
// fight module, which needs three.js and a page to load.
export const ROSTER = {
  pickers: ['model', 'height', 'weight', 'shorts'],
  models: [{ id: 'Character_Male_34', label: 'Male 34' }, { id: 'Character_Male_45', label: 'Male 45' }],
  skins: { Tan: '#d6a173', Brown: '#8d5a3b' },
  colors: { Red: '#c0182b', Blue: '#1d4fd6', Black: '#1a1a1a', White: '#e8e8e8' },
  heights: { Average: '1.80', Tall: '1.90' },
  weights: { Lightweight: { kg: 68 }, Middleweight: { kg: 84 }, Heavyweight: { kg: 108 } },
  defaults: [
    { model: 'Character_Male_34', height: '1.80', weight: 'Middleweight', skin: '#d6a173', shorts: '#c0182b', gloves: '#1a1a1a' },
    { model: 'Character_Male_45', height: '1.80', weight: 'Middleweight', skin: '#8d5a3b', shorts: '#1d4fd6', gloves: '#e8e8e8' },
  ],
};

export const RED = ROSTER.defaults[0];
export const BLUE = ROSTER.defaults[1];

export function memoryStorage() {
  const map = new Map();
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}

// Storage that refuses everything, like a locked-down private window.
export function throwingStorage() {
  const no = () => {
    throw new Error('SecurityError: storage is blocked');
  };
  return { getItem: no, setItem: no, removeItem: no };
}

// Storage where every value is broken JSON, like a bad hand edit.
export function corruptStorage() {
  return { getItem: () => '{not json', setItem() {}, removeItem() {} };
}

// Lets queued messages and promise callbacks run.
export async function flush() {
  for (let i = 0; i < 3; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

function createTimers() {
  let nextId = 1;
  const queue = new Map();
  return {
    paused: false,
    set: (fn, ms) => {
      const id = nextId;
      nextId += 1;
      queue.set(id, { fn, at: null, ms });
      return id;
    },
    clear: (id) => queue.delete(id),
    queue,
    // Timers are given their due time on the shared clock when they are set.
  };
}

function createHub() {
  const channels = new Set();
  const muted = new Set();
  return {
    muted,
    factory(tag) {
      return (name) => {
        const channel = {
          tag,
          name,
          closed: false,
          onmessage: null,
          postMessage(message) {
            if (channel.closed || muted.has(tag)) return;
            const data = structuredClone(message);
            const targets = [...channels].filter((c) => c !== channel && c.name === name && !c.closed);
            queueMicrotask(() => {
              for (const target of targets) {
                if (!target.closed && !muted.has(target.tag)) target.onmessage?.({ data });
              }
            });
          },
          close() {
            channel.closed = true;
            channels.delete(channel);
          },
        };
        channels.add(channel);
        return channel;
      };
    },
  };
}

/**
 * A set of tabs sharing one localStorage, one clock and one message hub.
 * @param {{ channels?: 'fake'|'real' }} [options]  'real' uses Node's BroadcastChannel
 */
export function createEnv({ channels = 'fake' } = {}) {
  const clock = { t: Date.UTC(2026, 10, 19, 12, 0, 0) };
  const local = memoryStorage();
  const hub = createHub();
  const tabs = [];
  let seed = 1;

  // Each timer queue stamps due times from the shared clock.
  function timersFor() {
    const timers = createTimers();
    const set = timers.set;
    timers.set = (fn, ms) => {
      const id = set(fn, ms);
      timers.queue.get(id).at = clock.t + ms;
      return id;
    };
    timers.runDue = () => {
      if (timers.paused) return;
      for (;;) {
        let due = null;
        for (const [id, entry] of timers.queue) {
          if (entry.at <= clock.t && (!due || entry.at < due[1].at)) due = [id, entry];
        }
        if (!due) return;
        timers.queue.delete(due[0]);
        due[1].fn();
      }
    };
    return timers;
  }

  function tab(name, options = {}) {
    const timers = timersFor();
    // A simple repeatable random source per tab, so codes and ids differ.
    let state = (seed += 7919) % 2147483647;
    const random = () => {
      state = (state * 48271) % 2147483647;
      return state / 2147483647;
    };
    const service = createGameService({
      roster: options.roster ?? ROSTER,
      storage: options.storage ?? local,
      session: options.session ?? memoryStorage(),
      channelFactory: channels === 'real' ? (n) => new BroadcastChannel(n) : hub.factory(name),
      now: () => clock.t,
      random,
      setTimer: timers.set,
      clearTimer: timers.clear,
      gameVersion: options.gameVersion,
      pageEvents: null,
      hidden: options.hidden,
    });
    const handle = {
      name,
      service,
      timers,
      freeze() {
        timers.paused = true;
        hub.muted.add(name);
      },
      thaw() {
        timers.paused = false;
        hub.muted.delete(name);
      },
    };
    tabs.push(handle);
    return handle;
  }

  // Moves the clock forward in small steps, running due timers and letting
  // messages arrive after each step.
  async function advance(ms, step = 100) {
    // Commands the test just started set their timers first, at today's time.
    await flush();
    let left = ms;
    while (left > 0) {
      const d = Math.min(step, left);
      clock.t += d;
      left -= d;
      for (const t of tabs) t.timers.runDue();
      await flush();
    }
  }

  function disposeAll() {
    for (const t of tabs) t.service.dispose();
  }

  return { clock, local, tab, advance, flush, disposeAll };
}
