// Shows the home hub on its own, over a plain dark background and with
// made-up data, so it can be checked and photographed without loading the
// arena. No game service is involved: the buttons only log what they would do.
//
//   /tools/preview/?scene=home                    the hub (default)
//   &show=busy | error | room | empty | name | name-error | name-failed
//                                                 loading, a failed fight, still in a room,
//                                                 no name yet, the name dialog and its problems
//   &backdrop=off                                 show the preview's 3D floor behind the UI
//
// For checks in the browser console: window.cageRivalsHomePreview = { home, nameDialog }.

import { createHome, createNameDialog } from '../../../src/ui/home.js';
import { GAME_VERSION } from '../../../src/services/config.js';
import { fail, ok } from '../../../src/services/contract.js';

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

export async function build({ THREE }) {
  const params = new URLSearchParams(window.location.search);
  const show = params.get('show') ?? 'home';

  await addStyles(['base.css', 'dialogs.css', 'home.css']);

  if (params.get('backdrop') !== 'off') {
    const backdrop = document.createElement('div');
    backdrop.style.cssText = 'position:fixed;inset:0;background:radial-gradient(circle at 60% 55%, #2a2f3d, #0b0c11 75%)';
    document.body.append(backdrop);
  }
  const ui = document.createElement('div');
  ui.id = 'ui';
  document.body.append(ui);

  let name = show === 'empty' ? '' : 'Kai';
  const home = createHome(ui, { gameVersion: GAME_VERSION });
  const nameDialog = createNameDialog(ui, {
    async onSave(next) {
      await new Promise((resolve) => { setTimeout(resolve, 400); });
      if (show === 'name-failed') return fail('STORAGE_UNAVAILABLE');
      name = next;
      home.setIdentity({ displayName: name });
      return ok({ displayName: name });
    },
  });

  home.setIdentity({ displayName: name });
  home.setMatchup({ red: 'Male 34', blue: 'Male 45' });
  home.setStatus({ kind: 'local', text: 'Local test mode: online rooms work between tabs on this device' });
  home.onEditName((button) => nameDialog.open(name, button));
  home.onQuickFight(() => console.info('[preview] quick fight'));
  home.onChooseFighters(() => console.info('[preview] choose fighters'));
  home.onOnline(() => console.info('[preview] online'));
  home.onTour(() => console.info('[preview] tour'));
  home.onSettings(() => console.info('[preview] settings'));
  home.onControls(() => console.info('[preview] controls'));
  home.onReturnToRoom(() => console.info('[preview] return to room'));
  home.onRetry(() => console.info('[preview] retry'));
  home.onUnavailable((section) => console.info(`[preview] unavailable ${section}`));
  window.cageRivalsHomePreview = { home, nameDialog };

  home.show();
  if (show === 'busy') home.setBusy(true, 'LOADING...');
  if (show === 'error') home.setError('Could not load fighters: Character_Male_45.fbx was not found (404).', { retry: true });
  if (show === 'room') home.setRoomBadge({ code: 'ABC234', status: 'lobby', match: null });
  if (show.startsWith('name')) {
    nameDialog.open(name, document.querySelector('.cr-home-edit'));
    if (show === 'name-error') {
      const input = document.querySelector('.cr-name-input');
      input.value = 'K!';
      input.form.requestSubmit();
    }
  }

  return { object: new THREE.Group() };
}
