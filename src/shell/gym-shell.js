// The one module src/main.js talks to for the Gym (spec 6.4, 9.3). It builds the gym's DOM (src/ui/gym.js), the Edit name
// dialog and the 3D stage (src/shell/gym-stage.js), connects them to each other, and gives the page a handful of
// methods: `gym` (the screen's setters), `active` and `frame` for the render loop, `preferencesChanged`, `memory`. The
// page's own wiring (starting a fight, opening Settings) comes in as callbacks, so this file never reaches for them.
//
//   const gymShell = createGymShell({ ui, container, renderer, scene, postFx, tier, governor, roster, service, menu,
//     onIdentity, go, fight, tour, settings, controls, retry });
//   const gym = gymShell.gym;   // gym.setStatus(...), gym.setRoomBadge(room), gym.setBusy(...), gym.show(), gym.hide()
//
// In the render loop: `if (gymShell.active) gymShell.frame(dt, now)` draws the gym's scene; otherwise the page draws
// the arena as before.

import { createGym } from '../ui/gym.js';
import { createNameDialog } from '../ui/name-dialog.js';
import { createGymStage } from './gym-stage.js';
import { TARGET_FPS } from '../quality.js';

// The tabs this build has, in the order the strip draws them. A tab joins the list when its content exists (step 3
// adds Customize); the strip itself is drawn only from two on, so today the bar shows none.
const TABS = [{ id: 'gym', label: 'Gym' }];

export function createGymShell({
  ui, container, renderer, scene, postFx, tier, governor, roster, service, menu,
  onIdentity = () => {}, go, fight, tour, settings, controls, retry,
}) {
  const gym = createGym(ui);
  gym.setTabs(TABS);
  const nameDialog = createNameDialog(ui, {
    async onSave(name) {
      const result = await service.identity.setDisplayName(name);
      onIdentity();
      return result;
    },
  });

  // The skeleton in index.html gave way to the real thing in this task, on the same grid, so nothing moved.
  document.getElementById('boot')?.remove();

  // The frame rate the page was drawing at before the gym took over, put back when the gym ends.
  let restoreFps = null;
  const stage = createGymStage({
    renderer,
    arenaScene: scene,
    postFx,
    tier,
    roster,
    veilParent: container,
    // The look is the red corner's choice in the setup menu, so the gym and the fight agree (spec 5.2, step 1).
    getLook: () => menu.getChoices()[0],
    layout: () => gym.insets(),
    onFighter: (state) => gym.setFighterState(state),
    onActive(on) {
      if (on) {
        restoreFps = governor.target;
        governor.setTarget(tier.gymFps ?? TARGET_FPS.walkout);
      } else if (restoreFps !== null) {
        governor.setTarget(restoreFps);
        restoreFps = null;
      }
    },
  });

  // The 3D scene lives exactly as long as the panel is on screen.
  gym.onVisibility((visible) => (visible ? stage.enter() : stage.leave()));
  gym.onTaunt(() => stage.taunt());
  gym.onFighterRetry(() => stage.retry());
  gym.onFight((mode) => (mode === 'practice' ? fight() : go('lobby'))); // a room already open returns to its lobby; else the hub
  gym.onTab((id) => go(id));
  gym.onMatchOptions(() => go('setup'));
  gym.onReturnToRoom(() => go('lobby'));
  gym.onEditName((button) => nameDialog.open(service.identity.get().displayName, button));
  gym.onTour(tour);
  gym.onSettings(settings);
  gym.onControls(controls);
  gym.onRetry(retry);

  return {
    gym,
    /** The names of the tabs this build has, for the landing. */
    tabs: () => TABS.map((tab) => tab.id),
    /** True while the loop should draw the gym's scene instead of the arena's. */
    get active() { return stage.active; },
    /** True while the gym compiles shaders; the loop draws nothing meanwhile, as it does for the arena's own. */
    get compiling() { return stage.compiling; },
    /** Once per drawn frame while active. The arena is neither stepped nor drawn; the gym's scene is. */
    frame(dt) {
      stage.frame(dt);
      if (stage.wantsShadow) renderer.shadowMap.needsUpdate = true;
    },
    /** The player changed a setting: the Shadows switch changes every lit material of the gym too (6.6). */
    preferencesChanged(prefs, before) {
      if (!before || before.shadows !== prefs.shadows) stage.preferencesChanged();
    },
    /** What the GPU holds, for the leak check: { geometries, textures }. */
    memory: () => stage.memory(),
    /** The stage, for tests and the preview. */
    stage,
  };
}

/**
 * The page's WebGL renderer. Where the browser cannot make one, the skeleton becomes a plain message with a Reload button
 * (spec 6.8) and this throws, which stops the page's module: without a renderer none of the game works, and a
 * half-working shell would be worse than a clear message. That one console error is expected on this path.
 */
export function openRenderer(THREE, options) {
  try {
    return new THREE.WebGLRenderer(options);
  } catch (error) {
    showNoWebgl();
    throw error;
  }
}

/** The message in place of the skeleton. Exported for the preview scene. */
export function showNoWebgl() {
  document.documentElement.dataset.gl = 'none';
  const boot = document.getElementById('boot');
  const text = document.getElementById('boot-text');
  if (!boot || !text) return;
  boot.querySelectorAll('.cr-boot-rail, .cr-boot-bar, .cr-gym-silhouette').forEach((node) => node.remove());
  text.className = '';
  text.textContent = 'Your browser could not start 3D graphics. Turn on hardware acceleration in your browser settings, '
    + 'or try another browser, then reload.';
  const reload = document.createElement('button');
  reload.id = 'boot-reload';
  reload.type = 'button';
  reload.className = 'cr-btn cr-btn-primary';
  reload.textContent = 'Reload';
  reload.addEventListener('click', () => window.location.reload());
  boot.setAttribute('role', 'alert');
  boot.append(reload);
  document.getElementById('hint')?.setAttribute('hidden', ''); // the page's status line, which nothing will fill
}
