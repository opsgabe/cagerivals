// Quick Match, from the Gym's side: the wiring between the service's matchmaking (src/services/contract.js MatchmakingApi) and the
// Gym's card (src/ui/gym.js setQuick). It owns what the player is told while a search runs, the clock, the CPU fallback and the ways
// a search ends; the pairing itself and the room are the service's (src/services/fake/matchmaking.js).
//
//   const quick = createQuickShell({ service, gym, sparring });
//   quick.start();        // FIGHT in Quick Match: look for an opponent
//   quick.cancel();       // Cancel, or Escape
//   quick.state();        // 'idle' | 'searching' | 'found' | 'sparring', for tests
//
// What the player sees, in order:
//   Searching 0:05 and Cancel       the card's row, with a panel above it: where the search stands, and the honesty line
//   Match found: Kai                a pairing is made; the match starts by itself in a moment (nothing to confirm)
//   Sparring partner (CPU)          nobody was found in QUICK_MATCH_FALLBACK_SECONDS (8), or the pairing fell through: the page's
//                                   existing offline fight starts against a clearly labelled CPU, recorded as offline. This is
//                                   what "always a fight in about 8 seconds" means: the service never starts a fight against
//                                   the CPU itself, the screen does, once per search, and says so.
// A search also ends when the Gym is hidden for something else (Practice from Match options, the online hub, a fight), and the
// service ends it when this tab joins another room or a party grows a partner (the line it leaves is shown as a notice).
// Nothing here touches the DOM or the page: both come in as arguments, so the rules run in plain Node.

import { QUICK_MATCH_FALLBACK_SECONDS } from '../services/config.js';
import { HONESTY_LINE } from '../ui/lobby.js';

/** What the fight against the CPU is called wherever the player's opponent is named. */
export const SPARRING_NAME = 'Sparring partner (CPU)';

const clock = (ms) => {
  const whole = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

const ENDINGS = {
  NO_OPPONENT: 'Nobody else is searching, so you spar against the CPU instead.',
  OPPONENT_LEFT: 'Your opponent left, so you spar against the CPU instead.',
  MATCH_UNAVAILABLE: 'The match could not start, so you spar against the CPU instead.',
};

/**
 * @param {object} options
 * @param {import('../services/contract.js').GymGameService} options.service  must have `matchmaking`
 * @param {object} options.gym  the Gym screen: setQuick, setError, setNotice, onQuickCancel, onVisibility
 * @param {(cpuName: string) => void} options.sparring  starts the page's offline fight against the CPU, which it names `cpuName`
 * @param {() => number} [options.now]  epoch ms, the clock the service stamps with
 */
export function createQuickShell({
  service,
  gym,
  sparring,
  internet = null, // { quick(seconds), play({ room, role, name }) }: when there is one, a search also looks for a player on another computer
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  setTicker = (fn, ms) => setInterval(fn, ms),
  clearTicker = (id) => clearInterval(id),
}) {
  const matchmaking = service.matchmaking;
  let local = 'idle'; // 'sparring' from the moment the CPU fight is started until the Gym is shown again
  let fallbackTimer = null;
  let ticker = null;
  let armedFor = null; // the startedAt of the search the timers belong to
  let last = matchmaking.current();
  let noticed = null; // the notice already said (a revision of it)
  let netSearch = null; // the search for a player on another computer, while one runs

  function clearTimers() {
    if (fallbackTimer !== null) clearTimer(fallbackTimer);
    if (ticker !== null) clearTicker(ticker);
    fallbackTimer = null;
    ticker = null;
    armedFor = null;
  }

  // The CPU, once per search: the queue is left first, so nobody is paired with a tab that is no longer waiting.
  function toSparring(line) {
    if (local === 'sparring') return;
    local = 'sparring';
    clearTimers();
    stopNetSearch();
    gym.setQuick({
      status: 'sparring', title: SPARRING_NAME, line, hint: '', honesty: '',
    });
    matchmaking.cancel();
    sparring(SPARRING_NAME);
  }

  function stopNetSearch() {
    netSearch?.cancel();
    netSearch = null;
  }

  // A player on another computer answered: the local search is over and the fight starts over the internet. Kept as 'sparring'
  // so the rest of this file leaves the card alone until the Gym is shown again.
  function startNetSearch() {
    if (!internet) return;
    const search = internet.quick(QUICK_MATCH_FALLBACK_SECONDS - 1);
    netSearch = search;
    search.found.then((pair) => {
      if (netSearch !== search || !pair) return; // cancelled, or nobody: the CPU fallback goes on as before
      netSearch = null;
      local = 'sparring';
      clearTimers();
      matchmaking.cancel();
      gym.setQuick({
        status: 'found', title: 'Match found', line: 'Connecting to your opponent...', hint: '', honesty: HONESTY_LINE,
      });
      internet.play({ ...pair, name: service.identity?.get?.().displayName || 'You' });
    });
  }

  function searching(state) {
    const view = () => ({
      status: 'searching',
      elapsed: clock(now() - state.startedAt),
      title: 'Looking for an opponent',
      line: `If nobody answers in ${QUICK_MATCH_FALLBACK_SECONDS} s, the CPU steps in.`,
      // A one-tab player cannot be paired: say how to try it (the local fake pairs tabs of one browser).
      hint: service.kind === 'local' && (last.searchers ?? 1) <= 1 ? 'Nobody else is searching. Open a second tab and search there to test Quick Match.' : '',
      honesty: HONESTY_LINE,
    });
    if (armedFor !== state.startedAt) {
      clearTimers();
      armedFor = state.startedAt;
      fallbackTimer = setTimer(() => {
        fallbackTimer = null;
        // Paired in the meantime? Then the match is on its way and the CPU is not needed.
        const now0 = matchmaking.current();
        if (now0.status === 'searching' && now0.startedAt === armedFor) toSparring(ENDINGS.NO_OPPONENT);
      }, Math.max(0, state.fallbackAt - now()));
      ticker = setTicker(() => {
        if (matchmaking.current().status === 'searching') gym.setQuick(view());
      }, 1000);
    }
    gym.setQuick(view());
  }

  function render(state) {
    last = state;
    if (local === 'sparring') return;
    if (state.status === 'searching') {
      searching(state);
    } else if (state.status === 'found') {
      clearTimers();
      gym.setQuick({
        status: 'found',
        title: `Match found: ${state.opponent?.displayName ?? 'your opponent'}`,
        line: 'The fight starts in a moment.',
        // The local fake pairs tabs of one browser: say so, which is also what fills the line the Searching panel used for its hint.
        hint: service.kind === 'local' ? 'Your opponent is another tab of this browser.' : '',
        honesty: HONESTY_LINE,
      });
    } else if (state.status === 'failed') {
      toSparring(ENDINGS[state.error?.code] ?? ENDINGS.NO_OPPONENT);
    } else {
      clearTimers();
      gym.setQuick(null);
      // A search the player did not end (a party, a room): the service says why, once.
      if (state.notice && noticed !== state.revision) {
        noticed = state.revision;
        gym.setNotice(state.notice);
      }
    }
  }
  matchmaking.subscribe(render);

  async function start() {
    if (local === 'sparring' || ['searching', 'found'].includes(matchmaking.current().status)) return;
    gym.setError('');
    const result = await matchmaking.find();
    // A refusal says what to do next (leave the party, leave the room); nothing was started.
    if (!result.ok) gym.setError(result.error.message);
    else startNetSearch();
  }

  async function cancel() {
    if (local === 'sparring') return false;
    const status = matchmaking.current().status;
    if (status !== 'searching' && status !== 'found') return false;
    stopNetSearch();
    await matchmaking.cancel();
    return true;
  }

  gym.onQuickCancel(() => { cancel(); });
  gym.onVisibility((visible) => {
    if (visible) {
      // Back from the CPU fight (or anything else): a fresh card.
      if (local === 'sparring') {
        local = 'idle';
        gym.setQuick(null);
      }
    } else if (matchmaking.current().status === 'searching') {
      // Something else took the screen (Practice, the online hub, a fight): the search is not wanted any more.
      stopNetSearch();
      matchmaking.cancel();
    }
  });

  return {
    start,
    cancel,
    /** Escape: ends a search under way and says whether it did. */
    escape() {
      const status = matchmaking.current().status;
      if (local === 'sparring' || (status !== 'searching' && status !== 'found')) return false;
      stopNetSearch();
      matchmaking.cancel();
      return true;
    },
    state: () => (local === 'sparring' ? 'sparring' : matchmaking.current().status === 'failed' ? 'idle' : matchmaking.current().status),
    dispose() {
      clearTimers();
    },
  };
}
