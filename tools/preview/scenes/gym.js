// Shows the gym's DOM on its own, over a plain dark backdrop and with made-up data, so it can be checked and
// photographed without loading the arena or the 3D gym. No game service is involved: the buttons only log what they
// would do. (The real page draws the 3D gym under this; open /?screen=gym for that.)
//
//   /tools/preview/?scene=gym                      the gym (default)
//   &show=busy | error | errorlong | loading | failed | lost | room | private | noname | skeleton | nowebgl
//                                                  a fight loading, a failed fight, a fighter that is slow, could not
//                                                  load or lost the graphics, in a room, Private Room chosen, no name
//                                                  yet, the static skeleton from index.html, the no-WebGL message;
//                                                  errorlong is a failed fight with a loader's long message and a room
//                                                  chip, the tallest the error box gets
//   &status=local | online | connecting | offline | error     the connection state (default local)
//   &name=Some+Long+Name                           the player's name (default Kai), for checking how the bar copes
//   &backdrop=off                                  show the preview's 3D floor behind the UI
//
// For checks in the browser console: window.cageRivalsGymPreview = { gym, nameDialog }.

import { createGym } from '../../../src/ui/gym.js';
import { createNameDialog } from '../../../src/ui/name-dialog.js';
import { showNoWebgl } from '../../../src/shell/gym-shell.js';
import { GAME_VERSION } from '../../../src/services/config.js';
import { ok } from '../../../src/services/contract.js';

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

// The same markup as the #boot skeleton in index.html (which the real page paints before any script runs).
function addSkeleton() {
  const boot = document.createElement('div');
  boot.id = 'boot';
  boot.setAttribute('role', 'status');
  boot.innerHTML = `
    <span id="boot-text" class="cr-visually-hidden">Getting the gym ready</span>
    <div class="cr-boot-bar" aria-hidden="true"><span class="cr-boot-block"></span><span class="cr-boot-block"></span><span class="cr-boot-block"></span></div>
    <div class="cr-gym-silhouette" aria-hidden="true"><span class="cr-gym-silhouette-head"></span><span class="cr-gym-silhouette-torso"></span><span class="cr-gym-silhouette-legs"></span></div>
    <div class="cr-boot-rail" aria-hidden="true"><span class="cr-boot-block"></span><span class="cr-boot-block"></span><span class="cr-boot-block"></span><span class="cr-boot-block"></span></div>`;
  document.body.append(boot);
  return boot;
}

export async function build({ THREE }) {
  const params = new URLSearchParams(window.location.search);
  const show = params.get('show') ?? 'default';

  await addStyles(['base.css', 'dialogs.css', 'gym.css']);

  if (show === 'skeleton' || show === 'nowebgl') {
    addSkeleton();
    if (show === 'nowebgl') showNoWebgl();
    document.documentElement.dataset.gl = show === 'nowebgl' ? 'none' : '';
    return { object: new THREE.Group() };
  }

  if (params.get('backdrop') !== 'off') {
    const backdrop = document.createElement('div');
    backdrop.style.cssText = 'position:fixed;inset:0;background:radial-gradient(circle at 50% 55%, #3a3f4d, #0f1013 75%)';
    document.body.append(backdrop);
  }
  const ui = document.createElement('div');
  ui.id = 'ui';
  document.body.append(ui);

  let name = show === 'noname' ? '' : (params.get('name') ?? 'Kai');
  const gym = createGym(ui, { gameVersion: GAME_VERSION });
  const nameDialog = createNameDialog(ui, {
    async onSave(next) {
      await new Promise((resolve) => { setTimeout(resolve, 400); });
      name = next;
      gym.setIdentity({ displayName: name });
      return ok({ displayName: name });
    },
  });

  gym.setIdentity({ displayName: name });
  gym.setRecord('5-1-0');
  gym.setStatus({ kind: params.get('status') ?? 'local', text: 'Local test mode: online rooms work between tabs on this device' });
  gym.setFighterState(show === 'loading' ? 'slow' : ['failed', 'lost'].includes(show) ? show : 'ready');
  gym.onEditName((button) => nameDialog.open(name, button));
  gym.onFight((mode) => console.info(`[preview] fight ${mode}`));
  gym.onMatchOptions(() => console.info('[preview] match options'));
  gym.onReturnToRoom(() => console.info('[preview] return to room'));
  gym.onTour(() => console.info('[preview] tour'));
  gym.onSettings(() => console.info('[preview] settings'));
  gym.onControls(() => console.info('[preview] controls'));
  gym.onRetry(() => console.info('[preview] retry'));
  gym.onTaunt(() => console.info('[preview] taunt'));
  gym.onFighterRetry(() => console.info('[preview] fighter retry'));
  window.cageRivalsGymPreview = { gym, nameDialog };

  gym.show();
  if (show === 'busy') gym.setBusy(true);
  if (show === 'error') gym.setError('The fight could not be loaded. Character_Male_45.fbx was not found (404).', { retry: true });
  if (show === 'errorlong') {
    gym.setRoomBadge({ code: 'ABC234', status: 'lobby', match: null });
    gym.setError('The fight could not be loaded. Failed to fetch assets/models/characters/male/Character_Male_45.fbx: 404 Not Found. Check your connection and try again.', { retry: true });
  }
  if (show === 'room') gym.setRoomBadge({ code: 'ABC234', status: 'lobby', match: null });
  if (show === 'private') gym.setMode('private');

  return { object: new THREE.Group() };
}
