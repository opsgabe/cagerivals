// Shows the online hub or the private lobby on their own, over a plain dark
// background and with made-up rooms, so they can be checked and photographed
// without loading the arena or a game service. The callbacks only log what
// they would do, apart from a few that move the made-up room along.
//
//   /tools/preview/?scene=lobby                   the online hub (default)
//   &show=hub | hub-busy | hub-error | hub-bad-code
//   &show=empty                                   host alone, open seat, practice partner offered
//   &show=one-ready                               both present, opponent ready
//   &show=both-ready                              both ready: Start fight is live
//   &show=reconnecting                            opponent reconnecting, countdown running
//   &show=guest                                   seen by the guest (blue corner), host's rules read-only
//   &show=invalid                                 'Same weight class' with mismatched fighters
//   &show=loading                                 the match is loading, waiting for the opponent
//   &backdrop=off                                 show the preview's 3D floor behind the UI
//
// For checks in the browser console: window.cageRivalsLobbyPreview = { hub, lobby, room }.

import { createOnlineHub } from '../../../src/ui/online.js';
import { createLobby } from '../../../src/ui/lobby.js';
import { defaultRules } from '../../../src/services/contract.js';

const ROSTER = {
  pickers: ['model', 'height', 'weight', 'shorts'],
  models: [
    { id: 'Character_Male_34', label: 'Male 34' },
    { id: 'Character_Male_45', label: 'Male 45' },
    { id: 'Character_Female_12', label: 'Female 12' },
  ],
  skins: { Light: '#f1c9a5', Tan: '#d6a173', Brown: '#8d5a3b' },
  colors: { Red: '#c0182b', Blue: '#1d4fd6', Black: '#1a1a1a', White: '#e8e8e8', Gold: '#d4a017' },
  heights: { 'Short (172 cm)': '1.72', 'Average (180 cm)': '1.80', 'Tall (190 cm)': '1.90' },
  weights: { Lightweight: { kg: 68 }, Middleweight: { kg: 84 }, Heavyweight: { kg: 108 } },
  defaults: [
    { model: 'Character_Male_34', height: '1.80', weight: 'Middleweight', skin: '#d6a173', shorts: '#c0182b', gloves: '#1a1a1a' },
    { model: 'Character_Male_45', height: '1.80', weight: 'Middleweight', skin: '#8d5a3b', shorts: '#1d4fd6', gloves: '#e8e8e8' },
  ],
};

function addStyles(files) {
  return Promise.all(files.map((file) => new Promise((resolve) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL(`../../../src/ui/${file}`, import.meta.url).href;
    link.onload = resolve;
    link.onerror = resolve;
    document.head.append(link);
  })));
}

function member(id, name, corner, extra = {}) {
  return {
    id,
    displayName: name,
    corner,
    fighter: { ...ROSTER.defaults[corner === 'red' ? 0 : 1] },
    ready: false,
    loaded: false,
    connection: 'connected',
    graceEndsAt: null,
    pingMs: null,
    isPractice: false,
    ...extra,
  };
}

// A made-up room for each preview state.
function roomFor(show, now) {
  const host = member('p-host', 'Kai', 'red', { pingMs: 34 });
  const guest = member('p-guest', 'Rowan_Blue', 'blue', { pingMs: 92 });
  const base = {
    code: 'HKX4M7',
    revision: 5,
    status: 'lobby',
    hostId: host.id,
    gameVersion: '0.1.0',
    rules: defaultRules(),
    members: [host, guest],
    match: null,
    rematchVotes: [],
    expiresAt: now + 30 * 60000,
    notice: null,
  };
  switch (show) {
    case 'empty':
      return { room: { ...base, members: [host] }, selfId: host.id };
    case 'both-ready':
      host.ready = true;
      guest.ready = true;
      return { room: base, selfId: host.id };
    case 'reconnecting':
      guest.connection = 'reconnecting';
      guest.graceEndsAt = now + 14500;
      guest.pingMs = null;
      return { room: { ...base, notice: 'Rowan_Blue lost connection. Waiting 20 seconds for them.' }, selfId: host.id };
    case 'guest':
      host.ready = true;
      return { room: { ...base, rules: { ...base.rules, walkouts: false } }, selfId: guest.id };
    case 'invalid':
      guest.fighter.weight = 'Heavyweight';
      guest.ready = true;
      return { room: { ...base, rules: { ...base.rules, weightClass: 'matched' } }, selfId: host.id };
    case 'loading':
      host.ready = true;
      guest.ready = true;
      host.loaded = true;
      return {
        room: {
          ...base,
          status: 'match',
          match: { id: 'm1', status: 'loading', loadout: [host.fighter, guest.fighter], rules: base.rules, startAt: null, result: null },
        },
        selfId: host.id,
      };
    case 'one-ready':
    default:
      guest.ready = true;
      return { room: base, selfId: host.id };
  }
}

export async function build({ THREE }) {
  const params = new URLSearchParams(window.location.search);
  const show = params.get('show') ?? 'hub';

  await addStyles(['base.css', 'dialogs.css', 'lobby.css']);

  if (params.get('backdrop') !== 'off') {
    const backdrop = document.createElement('div');
    backdrop.style.cssText = 'position:fixed;inset:0;background:radial-gradient(circle at 60% 55%, #2a2f3d, #0b0c11 75%)';
    document.body.append(backdrop);
  }
  const ui = document.createElement('div');
  ui.id = 'ui';
  document.body.append(ui);

  const hub = createOnlineHub(ui);
  hub.setIdentity({ displayName: 'Kai' });
  hub.setStatus({ kind: 'local', text: 'Local test mode: rooms work between tabs on this device' });
  hub.onCreate(() => console.info('[preview] create room'));
  hub.onJoin((code) => console.info(`[preview] join ${code}`));
  hub.onBack(() => console.info('[preview] back'));

  const lobby = createLobby(ui, { roster: ROSTER });
  const state = roomFor(show, Date.now());
  let room = state.room;
  const next = (patch) => {
    room = { ...room, ...patch, revision: room.revision + 1 };
    lobby.render(room, { selfId: state.selfId, practiceAvailable: true });
  };
  const patchMember = (id, patch) => room.members.map((m) => (m.id === id ? { ...m, ...patch } : m));
  lobby.onFighterChange((choice) => {
    console.info('[preview] fighter', JSON.stringify(choice));
    setTimeout(() => next({ members: patchMember(state.selfId, { fighter: choice, ready: false }) }), 200);
  });
  lobby.onReadyChange((ready) => {
    console.info(`[preview] ready ${ready}`);
    lobby.setBusy('ready');
    setTimeout(() => {
      lobby.setBusy(null);
      next({ members: patchMember(state.selfId, { ready }) });
    }, 300);
  });
  lobby.onRulesChange((patch) => {
    console.info('[preview] rules', JSON.stringify(patch));
    setTimeout(() => next({ rules: { ...room.rules, ...patch }, members: room.members.map((m) => ({ ...m, ready: false })) }), 200);
  });
  lobby.onStart(() => console.info('[preview] start'));
  lobby.onLeave(() => console.info('[preview] leave'));
  lobby.onPractice(() => console.info('[preview] practice partner'));
  window.cageRivalsLobbyPreview = { hub, lobby, get room() { return room; }, next };

  if (show.startsWith('hub')) {
    hub.show();
    if (show === 'hub-busy') hub.setBusy('create', 'Creating room...');
    if (show === 'hub-error') {
      hub.prefillCode('HKX4M7');
      hub.setError('No room uses that code. Check it and try again.');
    }
    if (show === 'hub-bad-code') {
      const input = document.querySelector('.cr-online-input');
      input.value = 'HKX';
      input.form.requestSubmit();
    }
  } else {
    lobby.render(room, { selfId: state.selfId, practiceAvailable: show === 'empty' });
    lobby.show();
  }

  return { object: new THREE.Group() };
}
