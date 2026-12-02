// The gym camera (src/arena/gym/gym-camera.js): pure poses and fit. The numbers come from spec 6.2 and 2.5 (Lobby v2): a
// 30 degree lens, a fighter at 4 m filling 84 percent of the view standing and about 77 percent in his guard, and the
// hero (the fighter in guard) between 72 and 80 percent of the view height at 1920x1080, 1366x768 and 844x390, with his
// head and feet inside the part of the screen the bars leave.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { installNodeEnv } from '../strike-harness/node-env.mjs';

installNodeEnv();
const THREE = await import('three');
const cam = await import('../../src/arena/gym/gym-camera.js');

// The measured layout of the Gym tab at the three sizes of the spec (2.2 and 2.5): the top bar, and the name and party
// stack under the hero (the caption's top edge to the foot of the window: 16 + the party slot + 8 + the 52 px name row).
// At 844x390 the stack stands beside him instead (gym-social.css, `--cr-gym-strip: side`), so it takes no height.
const SIZES = [
  { name: '1920x1080', width: 1920, height: 1080, bar: 56, stack: 148 },
  { name: '1366x768', width: 1366, height: 768, bar: 48, stack: 140 },
  { name: '844x390', width: 844, height: 390, bar: 44, stack: 0 },
];
const CAPTION = 56; // the strip along the bottom where a close-up's name sits (Customize and Shop: a hard strip, as before)
// The Gym and Social poses keep the stack and the bar clear only while he fits (D63); the rest take both as before.
const insetFor = (name, size) => (name === 'gym' || name === 'social'
  ? { bar: size.bar, stack: size.stack }
  : { top: size.bar, bottom: CAPTION });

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
        gym: [4.1, 1.0], social: [4.1, 1.0], career: [5.6, 1.0], shop: [4.2, 1.0], body: [4.2, 1.0],
        skin: [2.2, 1.45], shorts: [2.6, 0.95], gloves: [2.2, 1.25],
      },
    );
    assert.equal(cam.GYM_FOV, 30);
  });

  test('an unknown name is the gym pose', () => {
    assert.equal(cam.poseNamed('nonsense'), cam.POSES.gym);
    assert.equal(cam.poseNamed(undefined), cam.POSES.gym);
  });

  test('a 1.8 m fighter at 4.1 m fills 82 percent of the view height standing on his axis, 71 in guard, and 77 as a viewer sees him', () => {
    const camera = new THREE.PerspectiveCamera();
    cam.placeGymCamera(camera, cam.POSES.gym, 0);
    cam.applyLens(camera, 1000, 1000);
    const standing = (pixelY(camera, 0, 1000) - pixelY(camera, 1.8, 1000)) / 1000;
    assert.ok(Math.abs(standing - 0.819) < 0.003, `standing ${standing}`);
    const guard = (pixelY(camera, 0, 1000) - pixelY(camera, 1.8 * cam.GUARD_FACTOR, 1000)) / 1000;
    assert.ok(Math.abs(guard - 0.7127) < 0.003, `guard on his axis ${guard}`);
    const seen = cam.heroSpan(cam.POSES.gym, 1000);
    assert.ok(Math.abs((seen.feet - seen.head) / 1000 - cam.heroFraction(cam.POSES.gym)) < 1e-9, 'heroSpan and heroFraction agree');
    assert.ok(Math.abs(cam.heroFraction(cam.POSES.gym) - 0.7127 * (1 + (cam.NEAR.head + cam.NEAR.feet) / 4.1)) < 0.003);
    assert.ok(Math.abs(cam.heroFraction(cam.POSES.gym) - 0.769) < 0.003, `seen ${cam.heroFraction(cam.POSES.gym)}`);
  });

  test('the numbers measured on the shipped bounce idle (D64): head at 1.55 to 1.58 m of 1.8, and what the picture adds', () => {
    // From the page's own measurement at 1920x1080 on the high tier, 12 samples over the idle: worldTop 1.553 to 1.578.
    assert.ok(cam.GUARD_FACTOR * 1.8 > 1.553 && cam.GUARD_FACTOR * 1.8 < 1.578, `${cam.GUARD_FACTOR * 1.8}`);
    assert.deepEqual({ ...cam.NEAR }, { head: 0.056, feet: 0.268 }, '1.4 and 6.7 percent of the hero at 4 m');
  });

  test('the hero share is the 72 to 80 percent of D62, and the Gym and Social poses are inside it', () => {
    assert.deepEqual({ ...cam.HERO_SHARE }, { min: 0.72, max: 0.8 });
    for (const name of ['gym', 'social']) {
      const share = cam.heroFraction(cam.POSES[name]);
      assert.ok(share >= cam.HERO_SHARE.min && share <= cam.HERO_SHARE.max, `${name} ${share}`);
    }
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
      assert.ok(Math.abs(Math.hypot(camera.position.x, camera.position.z) - 4.1) < 1e-9);
      assert.equal(camera.position.y, 1);
    }
  });
});

describe('moves between poses', () => {
  test('a move runs 650 ms, starts and ends at its poses and is eased', () => {
    const track = cam.createPoseTrack('gym');
    track.moveTo('skin', 10);
    assert.equal(track.at(10).distance, 4.1);
    assert.equal(track.at(10.65).distance, 2.2);
    assert.equal(track.at(12).distance, 2.2);
    const mid = track.at(10.325);
    assert.ok(Math.abs(mid.distance - 3.15) < 1e-9, 'halfway is the middle of an ease');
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

// Places the camera as the stage does for one size and returns where the hero's head (in guard) and feet land, in pixels.
function place(name, size, inset, { span = 0, fighterHeight = 1.8, share = 0.92 } = {}) {
  const rect = cam.freeRect(size.width, size.height, inset);
  const pose = cam.fitPose(cam.POSES[name], size.height, rect, share, span);
  const offset = cam.fitOffset(pose, size.width, size.height, rect, fighterHeight);
  const camera = new THREE.PerspectiveCamera();
  cam.placeGymCamera(camera, pose, 0, { fighterHeight });
  cam.applyLens(camera, size.width, size.height, offset);
  // The axis points through the real camera, then what is nearer the lens: the head higher, the lowest toe lower (NEAR).
  const axisHead = pixelY(camera, fighterHeight * cam.GUARD_FACTOR, size.height);
  const axisFeet = pixelY(camera, 0, size.height);
  const standingHead = pixelY(camera, fighterHeight, size.height);
  const guardHead = axisHead - (cam.NEAR.head / pose.distance) * (axisFeet - axisHead);
  const feet = axisFeet + (cam.NEAR.feet / pose.distance) * (axisFeet - axisHead);
  return { rect, pose, offset, camera, axisHead, guardHead, standingHead, feet, fraction: (feet - guardHead) / size.height };
}

describe('the hero: 72 to 80 percent of the view height in guard (Lobby v2, D62)', () => {
  for (const size of SIZES) {
    for (const name of ['gym', 'social']) {
      test(`${name} at ${size.name}: fraction, head under the bar, feet above the stack, centred sideways`, () => {
        const got = place(name, size, insetFor(name, size));
        assert.ok(got.fraction >= cam.HERO_SHARE.min && got.fraction <= cam.HERO_SHARE.max, `hero is ${(got.fraction * 100).toFixed(1)} percent`);
        assert.ok(got.guardHead >= size.bar - 0.01, `his head at ${got.guardHead.toFixed(1)} is under the bar (${size.bar})`);
        assert.ok(got.feet <= size.height - size.stack + 0.01, `his feet at ${got.feet.toFixed(1)} are above the stack (${size.height - size.stack})`);
        // Standing tall, as in a taunt, his head is 13 percent of his height higher than in guard: at most 5 percent of the view above the picture, behind the bar.
        assert.ok(got.standingHead >= -0.05 * size.height, `standing head at ${got.standingHead.toFixed(1)}`);
        // the offset really is the projection formula's: the real camera agrees with projectY
        const predicted = cam.projectY(got.pose, 1.8 * cam.GUARD_FACTOR, size.height) + got.offset.y;
        assert.ok(Math.abs(predicted - got.axisHead) < 0.5, `predicted ${predicted} real ${got.axisHead}`);
      });
    }
  }

  test('the three numbers of the hero in the default state (kept for docs/UI-GYM-HUB.md 2.5)', () => {
    const rows = SIZES.map((size) => {
      const got = place('gym', size, insetFor('gym', size));
      return [size.name, Math.round(got.fraction * 1000) / 10];
    });
    // 1920x1080 and 844x390 stand at the pose's own 76.9 percent; 1366x768 is pulled back to fit between the bar, the stack and 8 px of air each side.
    assert.deepEqual(rows, [['1920x1080', 76.9], ['1366x768', 74.3], ['844x390', 76.9]]);
  });

  test('the old fit check: five metres made him 62 percent as seen, the figure that made the lobby feel plain', () => {
    const old = { distance: 5.0, height: 1.0, drift: true, full: true };
    assert.ok(Math.abs(cam.heroFraction(old) - 0.622) < 0.002, `${cam.heroFraction(old)}`);
    assert.ok(cam.heroFraction(old) < cam.HERO_SHARE.min);
  });

  test('a short window pulls him back to fit between the bar and the stack, never into either', () => {
    const size = { name: '1366x650', width: 1366, height: 650, bar: 48, stack: 140 };
    const got = place('gym', size, insetFor('gym', size));
    assert.ok(got.guardHead >= 48 - 0.01 && got.feet <= 650 - 140 + 0.01, `${got.guardHead} ${got.feet}`);
    assert.ok(got.fraction < cam.heroFraction(cam.POSES.gym));
  });

  test('a hero that needs the room takes the bar before the stack: head under the bar, never the name strip over his shins', () => {
    const rect = cam.freeRect(1000, 600, { bar: 50, stack: 140 });
    assert.deepEqual(cam.heroBand(rect, 400), { top: 50, bottom: 460 }, 'fits between: kept clear of both');
    assert.deepEqual(cam.heroBand(rect, 420), { top: 0, bottom: 460 }, 'does not: the bar is given up first');
    assert.deepEqual(cam.heroBand(rect, 500), { top: 0, bottom: 600 }, 'then the stack');
  });

  test('a hard bar or sheet (a phone held upright) is never given up', () => {
    const rect = cam.freeRect(390, 844, { top: 96, bottom: 300 });
    const pose = cam.fitPose(cam.POSES.gym, 844, rect);
    assert.ok(pose.distance > 4, `pulled back to ${pose.distance}`);
    const offset = cam.fitOffset(pose, 390, 844, rect);
    const head = cam.projectY(pose, 1.8 * cam.GUARD_FACTOR, 844) + offset.y;
    const feet = cam.projectY(pose, 0, 844) + offset.y;
    assert.ok(head >= rect.top - 1e-6 && feet <= rect.bottom + 1e-6, `${head} ${feet}`);
    assert.ok((feet - head) / (rect.bottom - rect.top) <= 0.92 + 1e-6);
  });
});

describe('the hero stands right of the middle on a wide screen (D65)', () => {
  test('4 percent of the width from 1100 px up, nothing below', () => {
    assert.equal(cam.heroShift(1920), 77);
    assert.equal(cam.heroShift(1366), 55);
    assert.equal(cam.heroShift(1100), 44);
    assert.equal(cam.heroShift(1099), 0);
    assert.equal(cam.heroShift(844), 0);
    assert.equal(cam.heroShift(390), 0);
  });

  test('a left inset of twice the shift moves the picture by the shift', () => {
    for (const width of [1920, 1366]) {
      const rect = cam.freeRect(width, 800, { left: 2 * cam.heroShift(width) });
      assert.equal(cam.fitOffset(cam.POSES.gym, width, 800, rect).x, cam.heroShift(width));
    }
  });

  test('the style sheet says the same numbers: --cr-hero-shift is 4vw from 1100 px', () => {
    const css = readFileSync(new URL('../../src/ui/gym.css', import.meta.url), 'utf8');
    assert.equal(cam.HERO_SHIFT.share, 0.04);
    assert.equal(cam.HERO_SHIFT.minWidth, 1100);
    assert.match(css, /@media \(min-width: 1100px\)\s*\{\s*:root\s*\{\s*--cr-hero-shift: 4vw;/);
  });
});

describe('the hero leans, so a screen with no right shift slides the picture by it (D73)', () => {
  test('HERO_LEAN of his height below 1100 px, nothing from 1100 px up, where the 4 percent shift is', () => {
    assert.equal(cam.HERO_LEAN, 0.04);
    assert.equal(cam.heroLean(1100, 800), 0);
    assert.equal(cam.heroLean(1920, 800), 0);
    assert.equal(cam.heroLean(1099, 800), 32);
    assert.equal(cam.heroLean(844, 300), 12);
    assert.equal(cam.heroLean(390, 400), 16);
  });

  test('fitOffset adds it on a full-body pose below 1100 px, and not for a close-up (which shows part of him)', () => {
    const rect = cam.freeRect(844, 390, { bar: 44 });
    const { head, feet } = cam.heroSpan(cam.POSES.gym, 390);
    assert.equal(cam.fitOffset(cam.POSES.gym, 844, 390, rect).x, cam.heroLean(844, feet - head));
    assert.equal(cam.fitOffset(cam.POSES.skin, 844, 390, rect).x, 0);
    assert.equal(cam.fitOffset(cam.POSES.gym, 1366, 768, cam.freeRect(1366, 768, {})).x, 0);
  });
});

describe('fit: the rest of the full-body poses and the close-ups', () => {
  for (const size of SIZES) {
    for (const name of ['career', 'shop', 'body']) {
      test(`${name} at ${size.name}: head under the bar, feet above the name strip`, () => {
        const got = place(name, size, insetFor(name, size));
        assert.ok(got.guardHead >= size.bar - 0.01, `head at ${got.guardHead.toFixed(1)} is under the bar (${size.bar})`);
        assert.ok(got.feet <= size.height - CAPTION + 0.01, `feet at ${got.feet.toFixed(1)} are above the name strip (${size.height - CAPTION})`);
      });
    }
  }

  test('the fighter in guard (0.45 of his height wide) is narrower than the room beside the left rail', () => {
    // The rail takes 304, 304 and 236 px; the hero is 0.45 of his guard height wide (D64), and the room is the rest of the width.
    for (const size of SIZES) {
      const got = place('gym', size, insetFor('gym', size));
      const width = (got.feet - got.guardHead) * 0.45;
      const rail = size.width < 900 ? 236 : 304;
      const left = size.width / 2 + cam.heroShift(size.width) - width / 2;
      assert.ok(left > rail, `${size.name}: his left edge ${left.toFixed(0)} is right of the rail (${rail})`);
    }
  });

  test('a free rectangle that is not the whole screen moves the fighter into it, sideways too', () => {
    const rect = cam.freeRect(1000, 800, { top: 50, bottom: 50, left: 0, right: 400 });
    const offset = cam.fitOffset(cam.POSES.gym, 1000, 800, rect);
    const seen = cam.heroSpan(cam.POSES.gym, 800);
    assert.equal(offset.x, -200 + cam.heroLean(1000, seen.feet - seen.head), 'the middle of the free width, plus the lean of his guard below 1100 px');
    assert.ok(Math.abs((seen.head + seen.feet) / 2 + offset.y - 400) < 1e-9, 'centred between the bars');
  });

  test('a span: two fighters side by side go back until both are in the free width, and one fighter never does', () => {
    // 1366x768 on the Social tab: the free width is what the rail and a 560 px panel leave, about 470 px.
    const rect = cam.freeRect(1366, 768, { bar: 48, stack: 128, left: 312, right: 592 });
    const alone = cam.fitPose(cam.POSES.social, 768, rect);
    assert.equal(alone.distance <= cam.POSES.social.distance * 1.1, true, 'one fighter stays about where the pose puts him');
    const span = 2 * 0.9 + 0.8; // between the two, plus a fighter's width
    const two = cam.fitPose(cam.POSES.social, 768, rect, 0.92, span);
    assert.ok(two.distance > alone.distance, `pulled back: ${two.distance}`);
    // What was asked: the span, in pixels at that distance, is at most the share of the free width.
    const px = (span * 768) / (2 * Math.tan((cam.GYM_FOV * Math.PI) / 360) * two.distance);
    assert.ok(px <= (rect.right - rect.left) * 0.92 + 1e-6, `${px} fits ${(rect.right - rect.left) * 0.92}`);
    assert.ok(px > (rect.right - rect.left) * 0.92 - 1, 'and not further back than it needs');
    // A wide free area needs nothing more than the height rule: the span fits at the pose.
    const wide = cam.freeRect(1920, 1080, { bar: 56, stack: 148 });
    assert.equal(cam.fitPose(cam.POSES.gym, 1080, wide, 0.92, span), cam.POSES.gym);
    // Close-ups ignore a span, and a span of zero is the old rule.
    assert.equal(cam.fitPose(cam.POSES.skin, 768, rect, 0.92, span), cam.POSES.skin);
    assert.deepEqual(cam.fitPose(cam.POSES.social, 768, rect, 0.92, 0), alone);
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
        const seen = cam.heroSpan(pose, size.height);
        const shownTop = Math.max(seen.head, 0);
        const shownBottom = Math.min(seen.feet, size.height);
        assert.ok(Math.abs((shownTop + shownBottom) / 2 + offset.y - (rect.top + rect.bottom) / 2) < 1e-9, `${name} at ${size.name}`);
      }
    }
  });

  test('a close-up treats the bar and the stack as taken, like a hard inset', () => {
    const hard = cam.fitOffset(cam.POSES.skin, 1366, 768, cam.freeRect(1366, 768, { top: 48, bottom: 140 }));
    const soft = cam.fitOffset(cam.POSES.skin, 1366, 768, cam.freeRect(1366, 768, { bar: 48, stack: 140 }));
    assert.deepEqual(soft, hard);
  });

  test('the slide is continuous from a full-body pose to a close-up', () => {
    const rect = cam.freeRect(1366, 768, { bar: 48, stack: 70 });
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

// ---- The hero's platform is part of the fit (Lobby v2 repair, D85) ----

// The Gym tab at the four sizes, as measured on the real page (the name and the party in one row under the platform on a laptop and
// wider, a column beside him on a phone held sideways, one row on the sheet of a phone held upright): what each bar, panel and
// stack takes, and the air kept between his platform and it (gym.js insets()).
const FOOTED = [
  { name: '1920x1080', width: 1920, height: 1080, inset: { bar: 56, stack: 84, air: 24, left: 2 * 77 }, clear: 'stack' },
  { name: '1366x768', width: 1366, height: 768, inset: { bar: 48, stack: 60, air: 24, left: 2 * 55 }, clear: 'stack' },
  { name: '844x390', width: 844, height: 390, inset: { bar: 44, stack: 0, air: 12, left: 252, right: 264 }, clear: 'edge' },
  // Between 901 and 1279 the name stands above the slots (two rows) and the hero is centred on the screen: his platform must keep
  // clear of the rail at the left, which is at 312.
  { name: '1024x768', width: 1024, height: 768, inset: { bar: 48, stack: 140, air: 24, reachLeft: 312 }, clear: 'stack', min: 0.6 },
  { name: '390x844', width: 390, height: 844, inset: { top: 96, bottom: 264, air: 24 }, clear: 'sheet' },
];

// Fits the gym pose the way the stage does and returns where the hero's head and toes, and every point of his platform's rim and
// skirt, land on the screen through the real camera, in pixels.
function seen(size, { radius = 0.66, inset = size.inset } = {}) {
  const rect = cam.freeRect(size.width, size.height, inset);
  const fit = cam.fitHero(cam.POSES.gym, size.width, size.height, rect, { maxRadius: radius });
  const camera = new THREE.PerspectiveCamera();
  cam.placeGymCamera(camera, fit.pose, 0, {});
  cam.applyLens(camera, size.width, size.height, fit.offset);
  camera.updateMatrixWorld(true);
  const project = (x, y, z) => {
    const p = new THREE.Vector3(x, y, z).project(camera);
    return { x: (p.x + 1) * 0.5 * size.width, y: (1 - p.y) * 0.5 * size.height };
  };
  const ring = [];
  for (let i = 0; i < 128; i++) {
    const a = (i / 128) * Math.PI * 2;
    for (const [y, wide] of [[0, 1], [-cam.FOOTING.drop, cam.FOOTING.skirt]]) {
      ring.push(project(Math.cos(a) * fit.radius * wide, y, Math.sin(a) * fit.radius * wide));
    }
  }
  const axisHead = project(0, 1.8 * cam.GUARD_FACTOR, 0).y;
  const axisFeet = project(0, 0, 0).y;
  const head = axisHead - (cam.NEAR.head / fit.pose.distance) * (axisFeet - axisHead);
  const toe = axisFeet + (cam.NEAR.feet / fit.pose.distance) * (axisFeet - axisHead);
  return {
    fit, head, toe, rect,
    left: Math.min(...ring.map((p) => p.x)),
    right: Math.max(...ring.map((p) => p.x)),
    bottom: Math.max(...ring.map((p) => p.y)),
    fraction: (toe - head) / size.height,
  };
}

describe('the platform is part of the fit (D85)', () => {
  test('the numbers the fit uses are the room\'s: the skirt is the plinth, the platform is as wide as the room says', async () => {
    const { PLATFORM, ROOF, createGymRoom } = await import('../../src/arena/gym/gym-room.js');
    const room = createGymRoom({ tier: { label: 'lite' } });
    const platform = room.addPlatform(0, 0, PLATFORM.hero);
    const geometry = platform.children[0].geometry.parameters; // the plinth
    assert.equal(geometry.radiusTop, 1);
    assert.equal(geometry.radiusBottom, cam.FOOTING.skirt, 'the skirt is this much wider at the roof');
    assert.ok(Math.abs(geometry.height - cam.FOOTING.drop) < 1e-9 && cam.FOOTING.drop === -ROOF.floorY, 'and this tall: the roof is that far under the top');
    room.dispose();
  });

  test('footingFront is where the lowest point of the rim and the skirt really lands, through the real camera', () => {
    const pose = cam.POSES.gym;
    for (const [height, radius, fighterHeight] of [[1080, 0.66, 1.8], [390, 0.6, 1.8], [844, 0.7, 1.95], [768, 0.66, 1.65]]) {
      const camera = new THREE.PerspectiveCamera();
      cam.placeGymCamera(camera, pose, 0, { fighterHeight });
      cam.applyLens(camera, height * 1.5, height, { x: 0, y: 0 });
      camera.updateMatrixWorld(true);
      let lowest = -Infinity;
      for (let i = 0; i < 360; i++) {
        const a = (i / 360) * Math.PI * 2;
        for (const [y, wide] of [[0, 1], [-cam.FOOTING.drop, cam.FOOTING.skirt]]) {
          const p = new THREE.Vector3(Math.cos(a) * radius * wide, y, Math.sin(a) * radius * wide).project(camera);
          lowest = Math.max(lowest, (1 - p.y) * 0.5 * height);
        }
      }
      const predicted = cam.footingFront(pose, height, radius, fighterHeight);
      assert.ok(Math.abs(predicted - lowest) < 0.6, `${height} px: predicted ${predicted.toFixed(1)}, real ${lowest.toFixed(1)}`);
    }
  });

  test('no platform, no change: the head and the toes are what they were, and a pose that has none is fitted as ever', () => {
    assert.equal(cam.heroSpan(cam.POSES.gym, 1080).base, cam.heroSpan(cam.POSES.gym, 1080).feet);
    assert.ok(cam.heroSpan(cam.POSES.gym, 1080, 1.8, 0.72).base > cam.heroSpan(cam.POSES.gym, 1080).feet, 'a platform reaches below his toes');
    const rect = cam.freeRect(1366, 768, { bar: 48, stack: 140 });
    const fit = cam.fitHero(cam.POSES.shop, 1366, 768, rect);
    assert.deepEqual(fit.pose, cam.fitPose(cam.POSES.shop, 768, rect));
    assert.deepEqual(fit.offset, cam.fitOffset(cam.fitPose(cam.POSES.shop, 768, rect), 1366, 768, rect));
  });

  for (const size of FOOTED) {
    test(`${size.name}: the whole platform is in the picture, 24 px clear of what lies over it, and the hero is big`, () => {
      const got = seen(size);
      // His head is under the bar.
      const barBottom = size.inset.bar ?? size.inset.top;
      assert.ok(got.head >= barBottom - 0.5, `head at ${got.head.toFixed(1)}, bar ends at ${barBottom}`);
      // Under the platform: the stack (24 px), the sheet (24 px) or the window's own edge (12 px).
      const floor = size.clear === 'sheet' ? size.height - size.inset.bottom : size.height - (size.inset.stack ?? 0);
      const air = size.clear === 'edge' ? cam.FOOTING.edge : cam.FOOTING.panel;
      assert.ok(got.bottom <= floor - air + 0.5, `the platform ends at ${got.bottom.toFixed(1)}, the stack starts at ${floor}: ${(floor - got.bottom).toFixed(1)} clear`);
      assert.ok(got.bottom > got.toe, 'and it reaches below his feet: a podium, not a smear');
      // Beside him: a panel (24 px) or the window's edge (12 px).
      const edge = (hasPanel) => (hasPanel ? cam.FOOTING.panel : cam.FOOTING.edge);
      const leftEdge = Math.max(size.name === '844x390' ? size.inset.left : 0, size.inset.reachLeft ?? 0);
      const rightEdge = size.name === '844x390' ? size.width - size.inset.right : size.width;
      assert.ok(got.left >= leftEdge + edge(leftEdge > 0) - 0.5, `left edge ${got.left.toFixed(1)} against ${leftEdge}`);
      assert.ok(got.right <= rightEdge - edge(rightEdge < size.width) + 0.5, `right edge ${got.right.toFixed(1)} against ${rightEdge}`);
      // The hero: 72 percent of the view or more, and on the phone held upright 75 percent of the room between the bar and the sheet.
      if (size.name === '390x844') {
        const band = 635 - 95; // the stage band of the real page: under the top bar (95), over the sheet (635)
        assert.ok((got.toe - got.head) / band >= 0.75, `${(((got.toe - got.head) / band) * 100).toFixed(1)} percent of the stage band`);
      } else {
        assert.ok(got.fraction >= (size.min ?? cam.HERO_SHARE.min - 0.005), `hero is ${(got.fraction * 100).toFixed(1)} percent`);
      }
      assert.ok(got.fraction <= cam.HERO_SHARE.max, `${got.fraction}`);
    });
  }

  test('a narrow free width makes the platform smaller, never below a pedestal, and a wide one lets it be as big as it may', () => {
    const pose = cam.POSES.gym;
    const wide = cam.footingRadius(pose, 1920, 1080, cam.freeRect(1920, 1080, { left: 154 }), 1.8, 0.66);
    assert.equal(wide, 0.66);
    const rect = (free) => cam.freeRect(844, 390, { left: 252, right: 844 - 252 - free });
    const roomy = cam.footingRadius(pose, 844, 390, rect(400), 1.8, 0.66);
    const tight = cam.footingRadius(pose, 844, 390, rect(280), 1.8, 0.66);
    const tiny = cam.footingRadius(pose, 844, 390, rect(60), 1.8, 0.66);
    assert.equal(roomy, 0.66);
    assert.ok(tight < roomy && tight > 0.5, `${tight}`);
    assert.equal(tiny, 0.5, 'a plate smaller than his feet is not a platform');
    // A party's second platform takes its share of the width.
    assert.ok(cam.footingRadius(pose, 844, 390, rect(400), 1.8, 0.66, 0.5, 0.9) < roomy);
  });

  test('a taller or shorter fighter has the whole platform in the picture just the same', () => {
    for (const fighterHeight of [1.65, 1.95]) {
      const size = FOOTED[1];
      const rect = cam.freeRect(size.width, size.height, size.inset);
      const fit = cam.fitHero(cam.POSES.gym, size.width, size.height, rect, { fighterHeight, maxRadius: 0.66 });
      const span = cam.heroSpan(fit.pose, size.height, fighterHeight, fit.radius * (cam.POSES.gym.platform ?? 0));
      const bottom = span.base + fit.offset.y;
      assert.ok(bottom <= size.height - size.inset.stack - cam.FOOTING.panel + 0.5, `${fighterHeight} m: ends at ${bottom.toFixed(1)}`);
    }
  });

  test('the poses: the Gym and Social show his platform whole, the rest do not ask for it, and a move blends the two', () => {
    assert.equal(cam.POSES.gym.platform, 1);
    assert.equal(cam.POSES.social.platform, 1);
    for (const name of ['career', 'shop', 'body', 'skin', 'shorts', 'gloves']) assert.equal(cam.POSES[name].platform ?? 0, 0, name);
    const half = cam.blendPoses(cam.POSES.gym, cam.POSES.shop, 0.5);
    assert.equal(half.platform, 0.5);
    assert.equal(cam.blendPoses(cam.POSES.gym, cam.POSES.social, 0.3).platform, 1);
  });

  test('gym.js keeps its own vertical air (12 px over the stack, 8 at the window\'s edge, 24 over a sheet) and the sides stay FOOTING\'s (24 and 12)', () => {
    const source = readFileSync(new URL('../../src/ui/gym.js', import.meta.url), 'utf8');
    assert.match(source, /FOOT_AIR = \{ panel: 12, edge: 8, sheet: 24 \}/);
    assert.equal(cam.FOOTING.panel, 24, 'the sides');
    assert.equal(cam.FOOTING.edge, 12);
  });
});

// ---- Sky over his head (Lobby v2 repair, D101) ----

describe('headroom: sky between the bar and his hair, and the hero stays 72 percent or more', () => {
  // The Gym tab as the real page lays it out, with the headroom gym.js asks for (3.2 percent of the height).
  const REAL = [
    { name: '1920x1080', width: 1920, height: 1080, inset: { bar: 64.8, stack: 70, air: 12, left: 2 * 77 } },
    { name: '1366x768', width: 1366, height: 768, inset: { bar: 46.1, stack: 52.4, air: 12, left: 2 * 55 } },
    { name: '844x390', width: 844, height: 390, inset: { bar: 44, stack: 0, air: 8, left: 252, right: 264 } },
  ];
  const withHead = (size) => ({ ...size.inset, head: Math.round(0.032 * size.height) });

  test('freeRect carries it, and a caller that says nothing has none', () => {
    assert.equal(cam.freeRect(1000, 600, { bar: 50 }).head, 0);
    assert.equal(cam.freeRect(1000, 600, { bar: 50, head: 20 }).head, 20);
  });

  test('a hero that fits is centred under the bar AND its sky: the band starts that much lower, and gives the sky up with the bar', () => {
    const rect = cam.freeRect(1000, 600, { bar: 50, stack: 140, head: 20 });
    assert.deepEqual(cam.heroBand(rect, 380), { top: 70, bottom: 460 }, 'fits: under the bar and the sky');
    assert.deepEqual(cam.heroBand(rect, 400), { top: 0, bottom: 460 }, 'does not: the bar and its sky go together');
  });

  for (const size of REAL) {
    test(`${size.name}: at least 3 percent of the height between the bar and the hair, the hero 72 to 80 percent, the platform whole above the stack`, () => {
      const got = seen({ ...size, inset: withHead(size) });
      const clear = got.head - size.inset.bar;
      assert.ok(clear >= 0.03 * size.height, `${clear.toFixed(1)} px of sky, ${(0.03 * size.height).toFixed(1)} wanted`);
      // The model says 73 or more because the real page reads up to 1.1 point under it (the bounce of his guard, the measure of the head): 72 is the floor there.
      assert.ok(got.fraction >= 0.73 && got.fraction <= cam.HERO_SHARE.max, `hero is ${(got.fraction * 100).toFixed(1)} percent`);
      const floor = size.height - (size.inset.stack ?? 0);
      assert.ok(got.bottom <= floor - size.inset.air + 0.5, `the platform ends at ${got.bottom.toFixed(1)}, over ${floor - size.inset.air}`);
    });
  }

  test('a phone held upright gives up less of the hero for it: 2 percent of the height of sky, 46 percent of the view (the sheet\'s room is his limit)', () => {
    const size = { name: '390x844', width: 390, height: 844, inset: { top: 96, bottom: 274, air: 24, head: Math.round(0.022 * 844) } };
    const got = seen(size);
    assert.ok(got.head - 96 >= 0.02 * 844, `${(got.head - 96).toFixed(1)} px of sky`);
    assert.ok(got.fraction >= 0.46, `hero is ${(got.fraction * 100).toFixed(1)} percent of the view`);
    assert.ok(got.bottom <= 844 - 274 - 24 + 0.5, 'and his platform is whole over the sheet');
    assert.ok(seen({ ...size, inset: { ...size.inset, head: 0 } }).head - 96 < 4, 'it stood 2 to 3 px under the bar without it');
  });

  test('without the headroom the hair stood about 5 px under the bar: the defect this fixes', () => {
    for (const size of REAL) assert.ok(seen({ ...size, inset: { ...size.inset, air: size.name === '844x390' ? 12 : 24 } }).head - size.inset.bar < 6, size.name);
  });
});
