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
//     Main menu / Leave match       leave(); the gym or the online hub
//   (room match 'cancelled'/'failed', or the room back in the lobby)
//                                   back to the lobby
//   (room gone)                     the online hub, with a message
//
// A Quick Match room (mode 'casual', made by the service's matchmaking, not by a player) has no lobby and no hub to go back
// to. Wherever the list above says lobby or online hub, a casual room is left and the player lands in the Gym with a
// line, and the result offers Rematch, Find another opponent (leave, then search again) and Back to Gym.
//
// After a reload in the middle of a match the fight is gone with the old
// page, but the match is not, so nobody can wipe a fight they are losing:
//   guest, match 'active'           result screen, waiting for the host's result
//   host, match 'active'            the host's fight was the one that counted,
//                                   so the match is reported as a forfeit by
//                                   the host (it goes into both histories)
//   anyone, match 'completed'       result screen with the room's result and
//                                   the rematch vote, as if nothing happened

import { BREAK_SECONDS, ROUND_SECONDS, RULE_OPTIONS } from '../services/config.js';

const CORNERS = ['red', 'blue'];
const KO_METHODS = ['ko', 'countout', 'tko', 'submission', 'decision'];
// How long the all-clear ('Rook is back') stays on the HUD chip, in ticks.
const BACK_TICKS = 3;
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
  // exit(landing, message): back to 'lobby', 'online' or 'gym' from a match.
  // findAnother(): after a Quick Match, the page searches again (the room has been left by then).
  // confirm({ title, message, confirmLabel }): resolves true or false.
  // leaveRoom(): leaves the room the way the lobby does; resolves when done.
  // loadingText: the HUD line while an online fight loads.
  // recordResult({ matchId, myCorner, result, mode }): optional; mode is 'private' or 'casual'; counts the room's
  //   result in this player's record (once per match) and returns the
  //   record to show, such as '4-1-0', or ''.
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
  let reloaded = false;      // the match is shown after this page reloaded, with no fight here
  let leaving = false;       // this screen is leaving the room: the last snapshots on the way out are not a match to show
  let opponentWas = null;    // the opponent's connection at the last check, for 'is back'
  let backTicks = 0;         // ticks left on the 'is back' chip
  const handledOrphans = new Set(); // match ids found without a fight here, already dealt with

  const selfId = () => service.identity.get().id;
  const memberOf = (r, id) => r?.members?.find((m) => m.id === id) ?? null;
  const opponentOf = (r) => r?.members?.find((m) => m.id !== selfId()) ?? null;
  const isHost = () => Boolean(room) && room.hostId === selfId();
  // Away past the grace time: still listed so the result has both names,
  // but no longer able to vote or go back to the lobby.
  const isGone = () => memberOf(room, selfId())?.connection === 'disconnected';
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
    reloaded = false;
    opponentWas = null;
    backTicks = 0;
  }

  function exitTo(landing, message = '') {
    endPresentation();
    ui.exit(landing, message);
    resetPresentation();
  }

  // Leaves the room without the snapshots on the way out being taken for a match this screen has to show (a finished match
  // that is still in the room while this player is going is the shape of one found after a reload).
  async function leaveRoomQuietly() {
    leaving = true;
    try {
      await ui.leaveRoom();
    } finally {
      leaving = false;
    }
  }

  // A Quick Match room has no lobby: it is left, and the player lands in the Gym.
  function exitCasual(message = '') {
    endPresentation();
    ui.exit('gym', message);
    resetPresentation();
    leaveRoomQuietly().catch((error) => console.error('[online] could not leave the quick room:', error));
  }

  // ---- Starting --------------------------------------------------------

  function startMatch(next) {
    const roomMatch = next.match;
    const me = memberOf(next, selfId());
    if (!me) return;
    endPresentation();
    match = matchRecord(next, me);
    presentOnline();
    const mine = cornerIndex(me.corner);
    // Index 0 is always the player on this screen, whatever their corner.
    const order = [roomMatch.loadout[mine], roomMatch.loadout[1 - mine]];
    const id = match.id;
    flow.startFight(order, {
      skipWalk: roomMatch.rules?.walkouts === false,
      rules: fightRules(roomMatch.rules),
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

  // The fight's rules from the room's frozen ones. A room from before rounds
  // were a rule fights the default number.
  function fightRules(rules) {
    const rounds = RULE_OPTIONS.rounds.includes(rules?.rounds) ? rules.rounds : RULE_OPTIONS.rounds[0];
    return { rounds, roundSeconds: ROUND_SECONDS, breakSeconds: BREAK_SECONDS };
  }

  // What this screen keeps about the room's current match.
  function matchRecord(next, me) {
    return {
      id: next.match.id,
      myCorner: me.corner,
      myId: me.id,
      myName: me.displayName,
      casual: next.mode === 'casual',
      oppId: opponentOf(next)?.id ?? null,
      oppName: opponentOf(next)?.displayName ?? 'Opponent',
      rules: next.match.rules ?? null,
      loadout: next.match.loadout,
      released: false,
    };
  }

  async function loaded(id) {
    if (match?.id !== id) return;
    const result = await send(() => service.rooms.reportLoaded(id));
    if (!result.ok && result.error?.code !== 'STALE') console.warn('[online] reportLoaded failed:', result.error?.message);
  }

  async function failed(id, error) {
    if (match?.id !== id) return;
    const reason = error?.message ? String(error.message) : String(error ?? 'unknown');
    const words = 'The fight could not be loaded on this screen, so the match was called off.';
    if (match.casual) {
      // Tell the room first, then leave it: a room that is gone cannot be told. The room's own note for this ends "Back to the
      // lobby", which a quick room has none of, so these words are the ones said.
      match.exitLine = words;
      const told = await service.rooms.reportFailed(id, reason);
      if (!told.ok && told.error?.code !== 'STALE') console.warn('[online] reportFailed failed:', told.error?.message);
      if (match?.id === id) exitCasual(words);
      return;
    }
    exitTo('lobby', words);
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

  // How the fight says it ended, in the room's words. A fight with rounds
  // gives state.result (a decision, a draw, the round); an older one only
  // the 'ko' event's method, and always ends in round 1.
  function outcomeOf(info) {
    const { state } = info;
    const told = state.result && typeof state.result === 'object' ? state.result : null;
    const rawWinner = told && 'winner' in told ? told.winner : state.winner;
    const winnerIndex = rawWinner === 0 || rawWinner === 1 ? rawWinner : null;
    const round = Number.isInteger(told?.round) && told.round >= 1 ? told.round : 1;
    if (told?.method === 'draw') return { winnerIndex: null, method: 'decision', round };
    if (told?.method === 'decision') return { winnerIndex, method: 'decision', round };
    const given = typeof told?.method === 'string' ? told.method : info.method;
    if (winnerIndex === null) return { winnerIndex, method: given === 'decision' ? 'decision' : 'no-contest', round };
    return { winnerIndex, method: KO_METHODS.includes(given) ? given : 'ko', round };
  }

  async function reportResult(id, info) {
    const { state } = info;
    const { winnerIndex, method, round } = outcomeOf(info);
    const stats = {};
    for (const index of [0, 1]) {
      const fighter = state.fighters?.[index];
      stats[cornerAt(index)] = {
        health: Math.max(0, Math.min(100, Math.round(Number(fighter?.health) || 0))),
        knockdowns: info.knockdowns?.[index] ?? 0,
      };
    }
    const report = {
      winner: winnerIndex === null ? null : cornerAt(winnerIndex),
      method,
      round,
      timeSeconds: Math.round(Math.max(0, Number(info.timeSeconds) || 0) * 10) / 10,
      stats,
    };
    const told = state.result && typeof state.result === 'object' ? state.result : null;
    if (told && Number.isFinite(told.time)) report.roundTimeSeconds = Math.round(Math.max(0, told.time) * 10) / 10;
    const decision = method === 'decision' ? decisionByCorner(told?.decision) : null;
    if (decision) report.decision = decision;
    const result = await send(() => service.rooms.reportResult(id, report));
    // On success the room's snapshot brings the result; nothing else to do.
    if (!result.ok && match?.id === id && !officialShown) {
      console.warn('[online] reportResult failed:', result.error?.message);
      resultPanel.setOnline({ ...rematchView(), rematch: 'unavailable', canRematch: false, reason: result.error?.message });
    }
  }

  // The judges' verdict from this screen's fight (fight index order: 0 is
  // this player) in the room's corner order, or null.
  function decisionByCorner(decision) {
    if (!decision || !Array.isArray(decision.cards)) return null;
    const swap = cornerAt(0) === 'blue';
    const winner = decision.winner === 0 || decision.winner === 1 ? cornerAt(decision.winner) : null;
    return {
      winner,
      kind: decision.kind,
      cards: decision.cards.map((card) => (swap ? [card[1], card[0]] : [card[0], card[1]])),
    };
  }

  // The room's result in the fight contract's shape, for the result panel:
  // decision.winner and the cards stay by corner (0 and the first number are
  // red). Null for a method no fight reports (forfeit, no-contest).
  function contractResult(result) {
    const draw = result.method === 'decision' && result.winner === null;
    const method = draw ? 'draw' : result.method;
    if (!['ko', 'tko', 'countout', 'submission', 'decision', 'draw'].includes(method)) return null;
    const shaped = { method, round: result.round };
    const decision = result.decision;
    if (decision && Array.isArray(decision.cards)) {
      shaped.decision = {
        winner: decision.winner === null ? null : cornerIndex(decision.winner),
        kind: decision.kind,
        cards: decision.cards,
      };
    }
    return shaped;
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

  // The live HUD shows this screen's own copy of the fight, which for a guest
  // is a CPU stand-in and may end the other way, so it goes while the result
  // panel is up: the panel alone says how the match ended.
  function showWaiting() {
    hud.hide();
    resultPanel.show({
      winner: null,
      fighters: fightersFor(),
      online: {
        waitingForResult: true, isHost: isHost(), rematch: 'none', opponent: match.oppName, casual: match.casual,
      },
    });
  }

  // The line under the result, in this player's words.
  function noteFor(result, winner) {
    const opp = match.oppName;
    if (result.method === 'forfeit') {
      const them = memberOf(room, opponentOf(room)?.id ?? '');
      if (winner === 0) {
        if (!them || them.connection === 'disconnected') {
          return /did not come back/.test(room?.notice ?? '')
            ? `${opp} was away too long. You win by forfeit.`
            : `${opp} left the match. You win by forfeit.`;
        }
        return `${opp} could not finish the fight on their screen. You win by forfeit.`;
      }
      if (isGone()) return 'You were away too long, so it counts as a forfeit.';
      if (reloaded) return 'Your fight was lost when this page reloaded, so it counts as a forfeit.';
      return 'The match counts as a forfeit.';
    }
    if (isHost()) {
      return match.casual
        ? `Your result is the room result. No netcode yet: ${opp} was played by the CPU on your screen.`
        : 'Your result is the room result. No netcode yet.';
    }
    if (reloaded) return "The host's result counts. No netcode yet.";
    return `The host's result counts. Your screen showed the CPU standing in for ${opp}, so it may have ended differently.`;
  }

  function showOfficial(result) {
    if (officialShown) return;
    if (!match) return;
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
    hud.hide();
    const winner = result.winner === null ? null : result.winner === match.myCorner ? 0 : 1;
    const note = noteFor(result, winner);
    const draw = winner === null && result.method === 'decision';
    let record = '';
    try {
      record = ui.recordResult?.({
        matchId: match.id, myCorner: match.myCorner, result, mode: match.casual ? 'casual' : 'private',
      }) ?? '';
    } catch (error) {
      console.error('[online] the record could not be kept:', error);
    }
    const shaped = contractResult(result);
    resultPanel.show({
      winner,
      headline: winner === null ? (draw ? 'DRAW' : 'NO CONTEST') : winner === 0 ? 'YOU WIN' : 'YOU LOSE',
      method: result.method,
      result: shaped,
      record,
      time: clock(shaped && Number.isFinite(result.roundTimeSeconds) ? result.roundTimeSeconds : result.timeSeconds),
      note,
      fighters: fightersFor(result.stats),
      online: rematchView(),
    });
  }

  // Where the rematch stands, in the result panel's words.
  function rematchView() {
    const opponent = opponentOf(room);
    const name = opponent?.displayName ?? match?.oppName ?? 'your opponent';
    const casual = Boolean(match?.casual);
    if (isGone()) {
      return {
        rematch: 'unavailable',
        canRematch: false,
        opponent: name,
        casual,
        reason: casual
          ? 'You were away too long and lost your place in this match. Back to Gym takes you home.'
          : 'You were away too long and lost your place in this room. Back to lobby takes you to the online menu.',
      };
    }
    if (!opponent || opponent.connection === 'disconnected') {
      return {
        rematch: 'unavailable', canRematch: false, opponent: name, casual, reason: 'A rematch needs both players in the room.',
      };
    }
    const votes = room?.rematchVotes ?? [];
    const mine = votes.includes(selfId());
    const theirs = votes.includes(opponent.id);
    const rematch = mine && theirs ? 'starting' : mine ? 'you' : theirs ? 'them' : 'none';
    return {
      rematch, canRematch: true, opponent: name, casual,
    };
  }

  // ---- The HUD's connection chip -----------------------------------------

  function updateConnection() {
    if (!match || !['walkout', 'fight'].includes(flow.screen)) {
      hud.setConnection(null);
      return;
    }
    const opponent = opponentOf(room);
    const was = opponentWas;
    opponentWas = opponent?.connection ?? null;
    if (was === 'reconnecting' && opponent?.connection === 'connected') backTicks = BACK_TICKS;
    if (opponent?.connection === 'reconnecting') {
      backTicks = 0;
      const left = Number.isFinite(opponent.graceEndsAt) ? Math.max(0, Math.ceil((opponent.graceEndsAt - now()) / 1000)) : null;
      hud.setConnection({
        level: left !== null && left <= 5 ? 'bad' : 'warn',
        text: left === null ? `${opponent.displayName} reconnecting` : `${opponent.displayName} reconnecting: ${left} s`,
        spoken: `${opponent.displayName} lost connection. Waiting for them to come back.`,
      });
    } else if (opponent?.connection === 'disconnected') {
      hud.setConnection({ level: 'bad', text: `${opponent.displayName} disconnected` });
    } else if (opponent && backTicks > 0) {
      // A short all-clear, so a screen reader hears the end of the wait too.
      backTicks -= 1;
      hud.setConnection({ level: 'good', text: `${opponent.displayName} is back` });
    } else {
      hud.setConnection(null);
    }
  }

  // ---- The room ----------------------------------------------------------

  // A match this screen is not presenting: after a reload the room may still
  // be in a match whose fight was lost with the page. The match goes on (see
  // the top of this file): nothing here calls it off, and the other player
  // is never told the fight "could not run".
  function handleOrphan(next) {
    const roomMatch = next.match;
    if (next.status !== 'match' || !roomMatch || handledOrphans.has(roomMatch.id)) return;
    if (roomMatch.status !== 'active' && roomMatch.status !== 'completed') return;
    const me = memberOf(next, selfId());
    if (!me) return;
    handledOrphans.add(roomMatch.id);
    match = matchRecord(next, me);
    match.released = true;
    reloaded = true;
    hud.setCorners(match.myCorner === 'blue' ? ['blue', 'red'] : ['red', 'blue']);
    hud.setFighterNames([match.myName, match.oppName]);
    hud.setConnection(null);
    pauseMenu.setMode('online');
    flow.showOnlineResult({ opponentName: match.oppName });
    if (roomMatch.status === 'completed' && roomMatch.result) {
      showOfficial(roomMatch.result);
      return;
    }
    if (isHost()) {
      // The host's fight is the one that counts and it is gone, so the host
      // gives the match up. Reloading can never undo a fight that was going
      // badly, and both histories keep it.
      resultPanel.show({
        winner: null,
        fighters: [],
        online: {
          waitingForResult: true, isHost: true, rematch: 'none', opponent: match.oppName, casual: match.casual,
        },
      });
      concede(roomMatch);
      return;
    }
    resultPanel.show({
      winner: null,
      fighters: [],
      note: "This page reloaded, so your fight is gone. The host's fight goes on and its result counts.",
      online: {
        waitingForResult: true, rematch: 'none', opponent: match.oppName, casual: match.casual,
      },
    });
  }

  async function concede(roomMatch) {
    const id = roomMatch.id;
    const result = await send(() => service.rooms.reportResult(id, {
      winner: otherCorner(match?.myCorner ?? 'red'),
      method: 'forfeit',
      round: 1,
      timeSeconds: Math.round(Math.max(0, (now() - (roomMatch.startAt ?? now())) / 1000) * 10) / 10,
    }));
    if (!result.ok && match?.id === id && !officialShown) {
      resultPanel.setOnline({ ...rematchView(), rematch: 'unavailable', canRematch: false, reason: result.error?.message });
    }
  }

  function handleRoom(next) {
    room = next;
    if (leaving) return;
    if (!next) {
      if (match?.casual) exitCasual('You are no longer in that match.');
      else if (match) exitTo('online', 'You are no longer in that room.');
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
      if (match.casual) exitCasual(match.exitLine ?? (next.notice && !/lobby/i.test(next.notice) ? next.notice : 'The match was called off.'));
      else exitTo('lobby');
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
    if (match.casual) {
      await leaveMatch('gym');
      return;
    }
    if (isGone()) {
      // This player's seat is already gone, so the room has no lobby for
      // them: leave properly and say why on the online menu.
      endPresentation();
      await leaveRoomQuietly();
      ui.exit('online', 'You were away too long and lost your place in that room.');
      resetPresentation();
      return;
    }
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
    await leaveRoomQuietly();
    ui.exit(landing, '');
    resetPresentation();
  }

  // After a Quick Match: leave the room, land in the Gym and search again.
  async function findAnother() {
    if (!match?.casual) return;
    await leaveMatch('gym');
    ui.findAnother?.();
  }

  // Asks first, in the words for where the player is, then leaves.
  async function askLeave() {
    if (!match || asking) return;
    asking = true;
    const status = room?.match?.id === match.id ? room.match.status : null;
    const fighting = !officialShown && status !== 'completed';
    // A quick match that is over has nothing to lose: the Gym is the way back, with no question.
    if (match.casual && !fighting) {
      asking = false;
      await leaveMatch('gym');
      return;
    }
    // While the fight is still loading nobody has won yet: the room calls
    // the match off instead of giving it to the opponent.
    const question = !fighting
      ? { title: 'Leave this room?', message: 'You go back to the main menu and your opponent stays in the room.', confirmLabel: 'Leave room' }
      : status === 'loading'
        ? { title: 'Leave this match?', message: 'The match has not started, so it is called off. Nobody wins.', confirmLabel: 'Leave match' }
        : { title: 'Leave this match?', message: 'Leaving counts as a forfeit. Your opponent wins.', confirmLabel: 'Leave match' };
    let yes = false;
    try {
      yes = await ui.confirm(question);
    } finally {
      asking = false;
    }
    if (yes && match) await leaveMatch(fighting && !match.casual ? 'online' : 'gym');
  }

  return {
    // True while this screen presents an online match (fight or result).
    get active() {
      return Boolean(match);
    },
    get matchId() {
      return match?.id ?? null;
    },
    // Who is who in the match on this screen, for the scorebug, or null:
    // { id, myCorner, myId, myName, oppId, oppName, loadout, rules }.
    get presentation() {
      return match ? { ...match } : null;
    },
    handleRoom,
    rematch,
    backToLobby,
    findAnother,
    leaveMatch,
    askLeave,
    resetPresentation,
    dispose() {
      endPresentation();
    },
  };
}
