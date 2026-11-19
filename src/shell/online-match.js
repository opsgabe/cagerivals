// The online match, from the room's point of view: when the room starts a
// match this file starts the fight on this screen, tells the room when it has
// loaded, lets it begin at the shared start time, reports how it ended (the
// host only), and shows the result the room settles on, with the rematch vote.
//
// It builds no DOM and never touches storage or channels. Everything comes in
// through createOnlineMatch: the game service (src/services/contract.js), the
// screen flow, the HUD, the pause menu, the result panel, and `ui` for the few
// things only the page can do (go back to a landing screen, ask a question).
// src/main.js does the wiring.
//
// There is no netcode. Each tab runs its own fight against the CPU:
//   - The fight's index 0 is always the player on this screen and index 1 the
//     opponent, played by the CPU here. The corners never move: a guest is
//     BLUE in the HUD and the result, even though their fighter is index 0.
//   - The host's result is the room's result. A guest shows their own fight
//     as "waiting for the host's result" until the room has it.
//
// One match on this screen, step by step:
//
//   (room match 'loading', new id)  startFight([mine, theirs], { online })
//   loading                         walkout; the fight loads
//     loaded                        reportLoaded(matchId)
//     failed to load                reportFailed(matchId); back to the lobby
//   (room match 'active')           wait until startAt, then releaseOnlineStart()
//   holding at the gate             "Waiting for {opponent}..." until released
//   fighting                        pause opens the menu, the fight runs on
//     opponent reconnecting         HUD chip with the grace countdown, once a second
//   fight over on this screen       host: reportResult (one retry on TIMEOUT)
//                                   guest: result panel waits for the host
//   (room match 'completed')        result panel shows the room's result
//     opponent forfeits mid-fight   endOnline(): straight to the result
//   result                          Rematch votes; both voted -> a new match id
//                                   in 'loading' -> back to the top
//     Back to lobby                 backToLobby(); the lobby
//     Main menu / Leave match       leave(); home or the online hub
//   (room match 'cancelled'/'failed', or the room back in the lobby)
//                                   back to the lobby
//   (room gone)                     the online hub, with a message

const CORNERS = ['red', 'blue'];
const KO_METHODS = ['ko', 'countout', 'tko', 'submission', 'decision'];
const TICK_MS = 1000;

const clock = (seconds) => {
  const whole = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

const otherCorner = (corner) => (corner === 'blue' ? 'red' : 'blue');
const cornerIndex = (corner) => Math.max(0, CORNERS.indexOf(corner));

export function createOnlineMatch({
  service,
  flow,
  hud,
  pauseMenu,
  resultPanel,
  labelOf = (choice) => choice?.model ?? '',
  // exit(landing, message): back to 'lobby', 'online' or 'home' from a match.
  // confirm({ title, message, confirmLabel }): resolves true or false.
  // leaveRoom(): leaves the room the way the lobby does; resolves when done.
  // loadingText: the HUD line while an online fight loads.
  ui,
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  setTicker = (fn, ms) => setInterval(fn, ms),
  clearTicker = (id) => clearInterval(id),
}) {
  let room = null;           // the latest snapshot
  let match = null;          // the match this screen is presenting, see startMatch
  let local = null;          // this screen's fight once it is over: { state, method, timeSeconds, knockdowns }
  let officialShown = false; // the room's result is on the result panel
  let releaseTimer = null;
  let ticker = null;
  let asking = false;        // a leave question is up
  const handledOrphans = new Set(); // match ids found without a fight here, already dealt with

  const selfId = () => service.identity.get().id;
  const memberOf = (r, id) => r?.members?.find((m) => m.id === id) ?? null;
  const opponentOf = (r) => r?.members?.find((m) => m.id !== selfId()) ?? null;
  const isHost = () => Boolean(room) && room.hostId === selfId();
  // The corner of a fight index on this screen: 0 is this player.
  const cornerAt = (index) => (index === 0 ? match.myCorner : otherCorner(match.myCorner));

  // A command with one retry when the room did not answer in time.
  async function send(run) {
    let result = await run();
    if (!result.ok && result.error?.code === 'TIMEOUT') result = await run();
    return result;
  }

  // ---- Presentation ----------------------------------------------------

  // The HUD and pause menu as an online match needs them.
  function presentOnline() {
    hud.setCorners(match.myCorner === 'blue' ? ['blue', 'red'] : ['red', 'blue']);
    hud.setFighterNames([match.myName, match.oppName]);
    hud.setConnection(null);
    pauseMenu.setMode('online');
  }

  // Back to the offline HUD and pause menu. Safe to call any time; the page
  // calls it before every fight on this device too.
  function resetPresentation() {
    hud.setCorners(['red', 'blue']);
    hud.setFighterNames(null);
    hud.setConnection(null);
    pauseMenu.setMode('offline');
  }

  function clearRelease() {
    if (releaseTimer !== null) clearTimer(releaseTimer);
    releaseTimer = null;
  }

  function startTicker() {
    if (ticker === null) ticker = setTicker(updateConnection, TICK_MS);
  }

  function stopTicker() {
    if (ticker !== null) clearTicker(ticker);
    ticker = null;
  }

  // This screen stops presenting the match (it does not leave the room).
  function endPresentation() {
    clearRelease();
    stopTicker();
    match = null;
    local = null;
    officialShown = false;
  }

  function exitTo(landing, message = '') {
    endPresentation();
    ui.exit(landing, message);
    resetPresentation();
  }

  // ---- Starting --------------------------------------------------------

  function startMatch(next) {
    const roomMatch = next.match;
    const me = memberOf(next, selfId());
    if (!me) return;
    const opponent = opponentOf(next);
    endPresentation();
    match = {
      id: roomMatch.id,
      myCorner: me.corner,
      myName: me.displayName,
      oppName: opponent?.displayName ?? 'Opponent',
      loadout: roomMatch.loadout,
      released: false,
    };
    presentOnline();
    const mine = cornerIndex(me.corner);
    // Index 0 is always the player on this screen, whatever their corner.
    const order = [roomMatch.loadout[mine], roomMatch.loadout[1 - mine]];
    const id = match.id;
    flow.startFight(order, {
      skipWalk: roomMatch.rules?.walkouts === false,
      online: {
        opponentName: match.oppName,
        loadingText: ui.loadingText,
        onLoaded: () => loaded(id),
        onFailed: (error) => failed(id, error),
        onOver: (info) => localOver(id, info),
      },
    });
    startTicker();
    updateConnection();
  }

  async function loaded(id) {
    if (match?.id !== id) return;
    const result = await send(() => service.rooms.reportLoaded(id));
    if (!result.ok && result.error?.code !== 'STALE') console.warn('[online] reportLoaded failed:', result.error?.message);
  }

  async function failed(id, error) {
    if (match?.id !== id) return;
    const reason = error?.message ? String(error.message) : String(error ?? 'unknown');
    exitTo('lobby', 'The fight could not be loaded on this screen, so the match was called off.');
    const result = await service.rooms.reportFailed(id, reason);
    if (!result.ok && result.error?.code !== 'STALE') console.warn('[online] reportFailed failed:', result.error?.message);
  }

  // The fight may begin at the room's start time, not before.
  function scheduleRelease(startAt) {
    if (match.released || releaseTimer !== null) return;
    const id = match.id;
    const wait = Math.max(0, (Number.isFinite(startAt) ? startAt : now()) - now());
    releaseTimer = setTimer(() => {
      releaseTimer = null;
      if (match?.id !== id || room?.match?.id !== id || room.match.status !== 'active') return;
      match.released = true;
      flow.releaseOnlineStart();
    }, wait);
  }

  // ---- Ending ----------------------------------------------------------

  function localState() {
    if (local?.state) return local.state;
    try {
      return flow.fight?.getState() ?? null;
    } catch {
      return null;
    }
  }

  // This screen's fight is over.
  function localOver(id, info) {
    if (match?.id !== id) return;
    local = info;
    const official = room?.match?.id === id ? room.match.result : null;
    if (official) {
      showOfficial(official);
      return;
    }
    showWaiting();
    if (isHost()) reportResult(id, info);
  }

  async function reportResult(id, info) {
    const { state } = info;
    const winnerIndex = state.winner === 0 || state.winner === 1 ? state.winner : null;
    const stats = {};
    for (const index of [0, 1]) {
      const fighter = state.fighters?.[index];
      stats[cornerAt(index)] = {
        health: Math.max(0, Math.min(100, Math.round(Number(fighter?.health) || 0))),
        knockdowns: info.knockdowns?.[index] ?? 0,
      };
    }
    const result = await send(() => service.rooms.reportResult(id, {
      winner: winnerIndex === null ? null : cornerAt(winnerIndex),
      method: winnerIndex === null ? 'no-contest' : (KO_METHODS.includes(info.method) ? info.method : 'ko'),
      round: 1,
      timeSeconds: Math.round(Math.max(0, Number(info.timeSeconds) || 0) * 10) / 10,
      stats,
    }));
    // On success the room's snapshot brings the result; nothing else to do.
    if (!result.ok && match?.id === id && !officialShown) {
      console.warn('[online] reportResult failed:', result.error?.message);
      resultPanel.setOnline({ ...rematchView(), rematch: 'unavailable', canRematch: false, reason: result.error?.message });
    }
  }

  // The fighters as this screen saw them, each with the corner it really stood in.
  function fightersFor(statsByCorner = null) {
    const state = localState();
    return [0, 1].map((index) => {
      const corner = cornerAt(index);
      const fromRoom = statsByCorner?.[corner];
      const fromHere = state?.fighters?.[index];
      return {
        corner,
        name: index === 0 ? match.myName : match.oppName,
        model: labelOf(match.loadout?.[cornerIndex(corner)]),
        health: fromRoom?.health ?? fromHere?.health ?? 100,
        knockdowns: fromRoom?.knockdowns ?? local?.knockdowns?.[index] ?? 0,
      };
    });
  }

  function showWaiting() {
    resultPanel.show({
      winner: null,
      fighters: fightersFor(),
      online: { waitingForResult: true, rematch: 'none', opponent: match.oppName },
    });
  }

  function showOfficial(result) {
    if (officialShown) return;
    const decidedWithoutUs = result.method === 'forfeit' || result.method === 'no-contest';
    if (flow.screen !== 'result') {
      if (!decidedWithoutUs && flow.screen === 'fight') {
        // The host finished first. This fight carries on; the result shows
        // when it ends (or straight away if the player leaves the fight).
        hud.setNotice("The host's result is in. It shows when your fight ends.");
        return;
      }
      flow.endOnline();
    }
    officialShown = true;
    const winner = result.winner === null ? null : result.winner === match.myCorner ? 0 : 1;
    let note;
    if (result.method === 'forfeit') {
      note = winner === 0 ? `${match.oppName} left the match. You win by forfeit.` : 'You left the match, so it counts as a forfeit.';
    } else {
      note = isHost() ? 'Your result is the room result. No netcode yet.' : "Host's result. No netcode yet.";
    }
    resultPanel.show({
      winner,
      headline: winner === null ? 'NO CONTEST' : winner === 0 ? 'YOU WIN' : 'YOU LOSE',
      method: result.method,
      time: clock(result.timeSeconds),
      note,
      fighters: fightersFor(result.stats),
      online: rematchView(),
    });
  }

  // Where the rematch stands, in the result panel's words.
  function rematchView() {
    const opponent = opponentOf(room);
    const name = opponent?.displayName ?? match?.oppName ?? 'your opponent';
    if (!opponent || opponent.connection === 'disconnected') {
      return { rematch: 'unavailable', canRematch: false, opponent: name, reason: 'A rematch needs both players in the room.' };
    }
    const votes = room?.rematchVotes ?? [];
    const mine = votes.includes(selfId());
    const theirs = votes.includes(opponent.id);
    const rematch = mine && theirs ? 'starting' : mine ? 'you' : theirs ? 'them' : 'none';
    return { rematch, canRematch: true, opponent: name };
  }

  // ---- The HUD's connection chip -----------------------------------------

  function updateConnection() {
    if (!match || !['walkout', 'fight'].includes(flow.screen)) {
      hud.setConnection(null);
      return;
    }
    const opponent = opponentOf(room);
    if (opponent?.connection === 'reconnecting') {
      const left = Number.isFinite(opponent.graceEndsAt) ? Math.max(0, Math.ceil((opponent.graceEndsAt - now()) / 1000)) : null;
      hud.setConnection({
        level: left !== null && left <= 5 ? 'bad' : 'warn',
        text: left === null ? `${opponent.displayName} reconnecting` : `${opponent.displayName} reconnecting: ${left} s`,
        spoken: `${opponent.displayName} lost connection. Waiting for them to come back.`,
      });
    } else if (opponent?.connection === 'disconnected') {
      hud.setConnection({ level: 'bad', text: `${opponent.displayName} disconnected` });
    } else {
      hud.setConnection(null);
    }
  }

  // ---- The room ----------------------------------------------------------

  // A match this screen is not presenting: after a reload the room may still
  // be in a match whose fight was lost with the page.
  function handleOrphan(next) {
    const roomMatch = next.match;
    if (next.status !== 'match' || !roomMatch || handledOrphans.has(roomMatch.id)) return;
    if (roomMatch.status === 'active') {
      handledOrphans.add(roomMatch.id);
      service.rooms.reportFailed(roomMatch.id, 'This screen reloaded during the fight.');
    } else if (roomMatch.status === 'completed') {
      // The result screen went with the reload; start again from the lobby.
      handledOrphans.add(roomMatch.id);
      service.rooms.backToLobby();
    }
  }

  function handleRoom(next) {
    room = next;
    if (!next) {
      if (match) exitTo('online', 'You are no longer in that room.');
      return;
    }
    const roomMatch = next.match;
    if (next.status === 'match' && roomMatch?.status === 'loading' && roomMatch.id !== match?.id) {
      startMatch(next);
      return;
    }
    if (!match) {
      handleOrphan(next);
      return;
    }
    // Back in the lobby: the match was cancelled or failed, or a player chose
    // Back to lobby after it. The room's notice says which.
    if (next.status === 'lobby' || !roomMatch || roomMatch.id !== match.id) {
      exitTo('lobby');
      return;
    }
    if (roomMatch.status === 'active') scheduleRelease(roomMatch.startAt);
    else if (roomMatch.status === 'completed' && roomMatch.result) showOfficial(roomMatch.result);
    if (officialShown && resultPanel.isOpen) resultPanel.setOnline(rematchView());
    updateConnection();
  }

  // ---- What the player asks for ------------------------------------------

  async function rematch() {
    if (!match || !officialShown) return false;
    const view = rematchView();
    if (!view.canRematch || !['none', 'them'].includes(view.rematch)) return false;
    const id = match.id;
    resultPanel.setBusy(true);
    const result = await service.rooms.requestRematch(id);
    resultPanel.setBusy(false);
    if (match?.id !== id) return true; // the rematch already started
    if (!result.ok) resultPanel.setOnline({ ...rematchView(), rematch: 'unavailable', canRematch: false, reason: result.error?.message });
    else resultPanel.setOnline(rematchView());
    return true;
  }

  async function backToLobby() {
    if (!match) return;
    resultPanel.setBusy(true);
    const result = await service.rooms.backToLobby();
    resultPanel.setBusy(false);
    if (!result.ok) {
      if (match) resultPanel.setOnline({ ...rematchView(), reason: result.error?.message });
      return;
    }
    if (match) exitTo('lobby');
  }

  // Leaves the room from a match, without asking (the pause menu already did).
  async function leaveMatch(landing = 'online') {
    endPresentation();
    await ui.leaveRoom();
    ui.exit(landing, '');
    resetPresentation();
  }

  // Asks first, in the words for where the player is, then leaves.
  async function askLeave() {
    if (!match || asking) return;
    asking = true;
    const fighting = !officialShown && room?.match?.status !== 'completed';
    let yes = false;
    try {
      yes = await ui.confirm(fighting
        ? { title: 'Leave this match?', message: 'Leaving counts as a forfeit. Your opponent wins.', confirmLabel: 'Leave match' }
        : { title: 'Leave this room?', message: 'You go back to the main menu and your opponent stays in the room.', confirmLabel: 'Leave room' });
    } finally {
      asking = false;
    }
    if (yes && match) await leaveMatch(fighting ? 'online' : 'home');
  }

  return {
    // True while this screen presents an online match (fight or result).
    get active() {
      return Boolean(match);
    },
    get matchId() {
      return match?.id ?? null;
    },
    handleRoom,
    rematch,
    backToLobby,
    leaveMatch,
    askLeave,
    resetPresentation,
    dispose() {
      endPresentation();
    },
  };
}
