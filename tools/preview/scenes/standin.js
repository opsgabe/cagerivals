// The stand-in fight on its own in the cage, drawn through the fight's own
// broadcast camera, with the fight contract checked as it runs.
//
// Extra URL options:
//   &standin=fast        the 12 second test fight (read by the stand-in itself)
//   &at=6.5              play this many seconds at once, then hold still there
//   &style=Tight | Wide  press the camera style key before playing
//   &red=Character_Male_40&blue=Character_38_Female   fighter models
//   &free=on             keep the preview's orbit camera (use &cam= and &target=)
//
// Everything it reports starts with "[preview]": contract problems from
// checkFight, checkRoster, checkState and checkEvent, each event, and the
// state at the moment shown.

import { buildOctagon } from '../../../src/arena/octagon.js';
import { mergeStatic } from '../../../src/arena/merge-static.js';
import { createFight, roster } from '../../../src/shell/standin-fight.js';
import { checkEvent, checkFight, checkRoster, checkState } from '../../../src/shell/fight-contract.js';

const STEP = 1 / 30;

export async function build({ THREE, config, materials }) {
  const params = new URLSearchParams(window.location.search);
  const cage = buildOctagon(config, materials);
  mergeStatic(cage.group);
  for (const material of Object.values(cage.glow ?? {})) material.emissiveIntensity = material.userData.intensity.fight;

  // The fight only gets what it may use of the arena.
  const arena = { bounds: cage.bounds, spawnPoints: cage.spawnPoints, corners: cage.corners };
  const root = new THREE.Group();
  root.add(cage.group);

  const problems = new Set();
  const report = (where, list) => {
    for (const problem of list) {
      if (problems.has(problem)) continue;
      problems.add(problem);
      console.warn(`[preview] ${where}: ${problem}`);
    }
  };
  report('checkRoster', checkRoster(roster));

  const fighters = roster.defaults.map((choice, i) => ({ ...choice, model: params.get(i === 0 ? 'red' : 'blue') ?? choice.model }));
  const fight = await createFight({ scene: root, arena, fighters });
  report('checkFight', checkFight(fight));

  let time = 0;
  fight.onEvent((event) => {
    report('checkEvent', checkEvent(event));
    const { type, ...fields } = event;
    console.info(`[preview] event ${time.toFixed(2)}s ${type} ${JSON.stringify(fields)}`);
  });
  const advance = (dt) => {
    time += dt;
    fight.update(dt);
    report('checkState', checkState(fight.getState()));
  };
  const describe = () => {
    const state = fight.getState();
    const bars = state.fighters.map((f) => (
      `${f.name} health ${f.health.toFixed(0)} stamina ${f.stamina.toFixed(0)}/${f.maxStamina}${f.exhausted ? ' exhausted' : ''}`));
    const count = state.knockdown ? ` count ${state.knockdown.secondsLeft.toFixed(1)}s progress ${state.knockdown.progress.toFixed(2)}` : '';
    return `phase ${state.phase} winner ${state.winner}${count} | ${bars.join(' | ')}`;
  };

  fight.camera.aspect = window.innerWidth / window.innerHeight;
  const style = params.get('style');
  if (style) {
    advance(0); // the stand-in ignores the style key until its first update
    let shown = 'Medium';
    const stop = fight.onEvent((event) => { if (event.type === 'cameraStyle') shown = event.style; });
    for (let presses = 0; presses < 3 && shown !== style; presses++) {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyB', key: 'b' }));
    }
    stop();
  }

  const hold = params.has('at');
  const until = Number(params.get('at')) || 0;
  while (time < until - 1e-6) advance(Math.min(STEP, until - time));
  if (hold) console.info(`[preview] standin at ${time.toFixed(2)}s: ${describe()}`);
  console.info(`[preview] standin contract problems: ${problems.size}`);

  // The preview turns shadows on for every mesh. Put each mesh's own flags
  // back on the first frame, so the cage and the fighters look as in the game.
  const flags = [];
  root.traverse((o) => { if (o.isMesh) flags.push([o, o.castShadow, o.receiveShadow]); });
  let restored = false;
  let last = null;
  const free = params.get('free') === 'on';

  // The preview page draws with its own camera. Just before each frame is
  // drawn, that camera is moved onto the fight's, so the picture is the
  // fight's own framing. The aspect goes the other way, as the game page does.
  const follow = (renderer, scene, pageCamera) => {
    const from = fight.camera;
    from.aspect = pageCamera.aspect;
    from.updateMatrixWorld();
    pageCamera.position.copy(from.position);
    pageCamera.quaternion.copy(from.quaternion);
    pageCamera.fov = from.fov;
    pageCamera.updateProjectionMatrix();
    pageCamera.updateMatrixWorld();
  };

  return {
    object: root,
    camera: { position: [7, 4.5, 7], target: [0, 2.2, 0] },
    update(seconds) {
      if (!restored) {
        restored = true;
        for (const [mesh, cast, receive] of flags) {
          mesh.castShadow = cast;
          mesh.receiveShadow = receive;
        }
        if (!free && root.parent) root.parent.onBeforeRender = follow;
      }
      const dt = last === null ? 0 : Math.min(Math.max(seconds - last, 0), 0.05);
      last = seconds;
      if (!hold) advance(dt);
    },
  };
}
