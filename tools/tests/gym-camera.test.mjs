// The gym camera (src/arena/gym/gym-camera.js): pure poses and fit. The numbers come from spec 6.2 and 2.4: a 30 degree
// lens, a fighter at 5 m filling 67 percent of the view, and the head and the feet of every full-body pose inside the
// part of the screen no bar covers at 1920x1080, 1366x768 and 844x390.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { installNodeEnv } from '../strike-harness/node-env.mjs';

installNodeEnv();
const THREE = await import('three');
const cam = await import('../../src/arena/gym/gym-camera.js');

const SIZES = [
  { name: '1920x1080', width: 1920, height: 1080, bar: 56 },
  { name: '1366x768', width: 1366, height: 768, bar: 48 },
  { name: '844x390', width: 844, height: 390, bar: 44 },
];
const CAPTION = 56; // the strip along the bottom where the fighter's name and the Taunt button sit (Gym and Social only)
// The fit rule of 6.2: the view minus the top bar. The Gym and Social poses also keep clear of the name strip.
const stripFor = (name) => (name === 'gym' || name === 'social' ? CAPTION : 0);

// Where a point lands on the screen, in pixels from the top, through the real camera and view offset.
function pixelY(camera, point, height) {
  camera.updateMatrixWorld(true);
  const ndc = new THREE.Vector3(0, point, 0).project(camera);
  return (1 - ndc.y) * 0.5 * height;
}

describe('poses', () => {
  test('the table has the poses of the spec, with the numbers of 6.2', () => {
    assert.deepEqual(
      Object.fromEntries(Object.entries(cam.POSES).map(([k, p]) => [k, [p.distance, p.height]])),
      {
        gym: [5.0, 1.0], social: [5.0, 1.0], career: [5.6, 1.0], shop: [4.2, 1.0], body: [4.2, 1.0],
        skin: [2.2, 1.45], shorts: [2.6, 0.95], gloves: [2.2, 1.25],
      },
    );
    assert.equal(cam.GYM_FOV, 30);
  });

  test('an unknown name is the gym pose', () => {
    assert.equal(cam.poseNamed('nonsense'), cam.POSES.gym);
    assert.equal(cam.poseNamed(undefined), cam.POSES.gym);
  });

  test('a 1.8 m fighter at 5 m fills 67 percent of the view height', () => {
    const camera = new THREE.PerspectiveCamera();
    cam.placeGymCamera(camera, cam.POSES.gym, 0);
    cam.applyLens(camera, 1000, 1000);
    const share = (pixelY(camera, 0, 1000) - pixelY(camera, 1.8, 1000)) / 1000;
    assert.ok(Math.abs(share - 0.67) < 0.005, `share ${share}`);
  });

  test('a taller fighter is framed the same: the pose scales with the height', () => {
    const a = new THREE.PerspectiveCamera();
    const b = new THREE.PerspectiveCamera();
    cam.placeGymCamera(a, cam.POSES.gym, 0, { fighterHeight: 1.8 });
    cam.placeGymCamera(b, cam.POSES.gym, 0, { fighterHeight: 1.9 });
    assert.ok(Math.abs(b.position.z / a.position.z - 1.9 / 1.8) < 1e-9);
    assert.ok(Math.abs(b.position.y / a.position.y - 1.9 / 1.8) < 1e-9);
  });
});

describe('drift', () => {
  test('yaw swings six degrees either way in one 24 second cycle', () => {
    const pose = cam.POSES.gym;
    assert.equal(cam.driftYaw(pose, 0), 0);
    const quarter = cam.driftYaw(pose, 6);
    assert.ok(Math.abs(quarter - (6 * Math.PI) / 180) < 1e-9);
    assert.ok(Math.abs(cam.driftYaw(pose, 18) + (6 * Math.PI) / 180) < 1e-9);
    assert.ok(Math.abs(cam.driftYaw(pose, 24)) < 1e-9);
    assert.ok(Math.abs(cam.driftYaw(pose, 30) - quarter) < 1e-9, 'repeats');
  });

  test('reduced motion and still poses have none', () => {
    assert.equal(cam.driftYaw(cam.POSES.gym, 6, true), 0);
    assert.equal(cam.driftYaw(cam.POSES.body, 6), 0);
  });

  test('the camera stays at the same distance and height while it drifts', () => {
    const camera = new THREE.PerspectiveCamera();
    for (const t of [0, 3, 6, 11, 17, 23]) {
      cam.placeGymCamera(camera, cam.POSES.gym, t);
      assert.ok(Math.abs(Math.hypot(camera.position.x, camera.position.z) - 5) < 1e-9);
      assert.equal(camera.position.y, 1);
    }
  });
});

describe('moves between poses', () => {
  test('a move runs 650 ms, starts and ends at its poses and is eased', () => {
    const track = cam.createPoseTrack('gym');
    track.moveTo('skin', 10);
    assert.equal(track.at(10).distance, 5);
    assert.equal(track.at(10.65).distance, 2.2);
    assert.equal(track.at(12).distance, 2.2);
    const mid = track.at(10.325);
    assert.ok(Math.abs(mid.distance - 3.6) < 1e-9, 'halfway is the middle of an ease');
    assert.equal(track.settled(10.3), false);
    assert.equal(track.settled(10.65), true);
  });

  test('a cut goes straight there', () => {
    const track = cam.createPoseTrack('gym');
    track.moveTo('gloves', 3, true);
    assert.equal(track.at(3).distance, 2.2);
    assert.equal(track.settled(3), true);
  });

  test('a move started in the middle of another begins where the camera is', () => {
    const track = cam.createPoseTrack('gym');
    track.moveTo('skin', 0);
    const where = track.at(0.325).distance;
    track.moveTo('shorts', 0.325);
    assert.ok(Math.abs(track.at(0.325).distance - where) < 1e-9);
    assert.equal(track.at(1).distance, 2.6);
  });

  test('a pose with drift stills it when the move goes to a still pose', () => {
    const track = cam.createPoseTrack('gym');
    track.moveTo('body', 0);
    assert.equal(track.at(0).drift, true);
    assert.equal(track.at(1).drift, false);
  });
});

describe('fit: head and feet inside the part of the screen no bar covers', () => {
  for (const size of SIZES) {
    for (const name of cam.FULL_BODY) {
      test(`${name} at ${size.name}`, () => {
        const pose = cam.POSES[name];
        const rect = cam.freeRect(size.width, size.height, { top: size.bar, bottom: stripFor(name) });
        const offset = cam.fitOffset(pose, size.width, size.height, rect);
        const camera = new THREE.PerspectiveCamera();
        cam.placeGymCamera(camera, pose, 0);
        cam.applyLens(camera, size.width, size.height, offset);
        const head = pixelY(camera, 1.8, size.height);
        const feet = pixelY(camera, 0, size.height);
        assert.ok(head >= rect.top, `head at ${head.toFixed(1)} is under the bar (${rect.top})`);
        assert.ok(feet <= rect.bottom, `feet at ${feet.toFixed(1)} are above the name strip (${rect.bottom})`);
        // and the offset really is the projection formula's: the real camera agrees with projectY
        const predicted = cam.projectY(pose, 1.8, size.height) + offset.y;
        assert.ok(Math.abs(predicted - head) < 0.5, `predicted ${predicted} real ${head}`);
      });
    }
  }

  test('the fighter in guard (0.45 of his height wide) is narrower than the room beside the left rail', () => {
    // spec 2.4: 326, 232 and 118 px wide against free middles of 1132, 638 and 248
    for (const [size, width, free] of [[SIZES[0], 326, 1132], [SIZES[1], 232, 638], [SIZES[2], 118, 248]]) {
      const pose = cam.POSES.gym;
      const fighterHeightPx = cam.projectY(pose, 0, size.height) - cam.projectY(pose, 1.8, size.height);
      assert.ok(Math.abs(fighterHeightPx * 0.45 - width) < 1.5, `${size.name}: ${fighterHeightPx * 0.45} vs ${width}`);
      assert.ok(width < free);
    }
  });

  test('a free rectangle that is not the whole screen moves the fighter into it, sideways too', () => {
    const rect = cam.freeRect(1000, 800, { top: 50, bottom: 50, left: 0, right: 400 });
    const offset = cam.fitOffset(cam.POSES.gym, 1000, 800, rect);
    assert.equal(offset.x, -200);
    const head = cam.projectY(cam.POSES.gym, 1.8, 800) + offset.y;
    const feet = cam.projectY(cam.POSES.gym, 0, 800) + offset.y;
    assert.ok(Math.abs((head + feet) / 2 - 400) < 1e-9, 'centred between the bars');
  });

  test('fitPose leaves every full-body pose alone at the three sizes of the spec, with the name strip', () => {
    for (const size of SIZES) {
      const rect = cam.freeRect(size.width, size.height, { top: size.bar, bottom: CAPTION });
      assert.equal(cam.fitPose(cam.POSES.gym, size.height, rect), cam.POSES.gym, size.name);
    }
  });

  test('fitPose pulls a phone held upright back until the fighter fits between the bar and the rail', () => {
    const rect = cam.freeRect(390, 844, { top: 44, bottom: 56 + 220 });
    const fitted = cam.fitPose(cam.POSES.gym, 844, rect);
    assert.ok(fitted.distance > 5);
    const pose = { ...fitted };
    const head = cam.projectY(pose, 1.8, 844);
    const feet = cam.projectY(pose, 0, 844);
    assert.ok(feet - head <= (rect.bottom - rect.top) * 0.92 + 1e-6);
    const offset = cam.fitOffset(pose, 390, 844, rect);
    assert.ok(head + offset.y >= rect.top && feet + offset.y <= rect.bottom);
  });

  test('a span: two fighters side by side go back until both are in the free width, and one fighter never does', () => {
    // 1366x768 on the Social tab: the free width is what the rail and a 560 px panel leave, about 470 px.
    const rect = cam.freeRect(1366, 768, { top: 48, bottom: 56 + 72, left: 312, right: 592 });
    const alone = cam.fitPose(cam.POSES.social, 768, rect);
    assert.equal(alone, cam.POSES.social, 'one fighter fits at the pose as it is');
    const span = 2 * 0.9 + 0.8; // between the two, plus a fighter's width
    const two = cam.fitPose(cam.POSES.social, 768, rect, 0.92, span);
    assert.ok(two.distance > alone.distance, `pulled back: ${two.distance}`);
    // What was asked: the span, in pixels at that distance, is at most the share of the free width.
    const px = (span * 768) / (2 * Math.tan((cam.GYM_FOV * Math.PI) / 360) * two.distance);
    assert.ok(px <= (rect.right - rect.left) * 0.92 + 1e-6, `${px} fits ${(rect.right - rect.left) * 0.92}`);
    assert.ok(px > (rect.right - rect.left) * 0.92 - 1, 'and not further back than it needs');
    // A wide free area needs nothing: the height rule already put the pose far enough back.
    const wide = cam.freeRect(1920, 1080, { top: 56, bottom: 128 });
    assert.equal(cam.fitPose(cam.POSES.gym, 1080, wide, 0.92, span), cam.POSES.gym);
    // Close-ups ignore a span, and a span of zero is the old rule.
    assert.equal(cam.fitPose(cam.POSES.skin, 768, rect, 0.92, span), cam.POSES.skin);
    assert.equal(cam.fitPose(cam.POSES.social, 768, rect, 0.92, 0), cam.POSES.social);
  });

  test('close-ups are never pulled back', () => {
    const rect = cam.freeRect(390, 844, { top: 44, bottom: 300 });
    assert.equal(cam.fitPose(cam.POSES.skin, 844, rect), cam.POSES.skin);
  });

  test('a close-up centres the part of him that is in the picture in the free rectangle', () => {
    for (const size of SIZES) {
      for (const name of ['skin', 'shorts', 'gloves']) {
        const pose = cam.POSES[name];
        const rect = cam.freeRect(size.width, size.height, { top: size.bar, bottom: CAPTION });
        const offset = cam.fitOffset(pose, size.width, size.height, rect);
        const shownTop = Math.max(cam.projectY(pose, 1.8, size.height), 0);
        const shownBottom = Math.min(cam.projectY(pose, 0, size.height), size.height);
        assert.ok(Math.abs((shownTop + shownBottom) / 2 + offset.y - (rect.top + rect.bottom) / 2) < 1e-9, `${name} at ${size.name}`);
      }
    }
  });

  test('the slide is continuous from a full-body pose to a close-up', () => {
    const rect = cam.freeRect(1366, 768, { top: 48, bottom: 70 });
    let last = null;
    for (let t = 0; t <= 1.0001; t += 0.02) {
      const pose = cam.blendPoses(cam.POSES.gym, cam.POSES.shorts, t);
      const y = cam.fitOffset(pose, 1366, 768, rect).y;
      if (last !== null) assert.ok(Math.abs(y - last) < 60, `a jump of ${Math.abs(y - last).toFixed(1)} px at t=${t.toFixed(2)}`);
      last = y;
    }
  });

  test('applyLens with no offset clears any view offset', () => {
    const camera = new THREE.PerspectiveCamera();
    cam.applyLens(camera, 800, 600, { x: 10, y: 20 });
    assert.ok(camera.view?.enabled);
    cam.applyLens(camera, 800, 600);
    assert.ok(!camera.view?.enabled);
    assert.equal(camera.aspect, 800 / 600);
  });
});
