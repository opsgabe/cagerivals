# Clip harness

`tools/clip-harness.mjs` plays scripted fights against the real fight and measures every frame on the fighters the player sees:
limbs through the other fighter, arms through their own body, bones past the fence, pose pops and a planted foot that moves. It runs
`createFight` from `src/gameplay/fight.js` headless in node (the same stand-ins as the strike harness: no browser, no GPU, no page),
so "it clips" can be counted instead of felt, and a fix can be shown to help.

## Run it

```
node tools/clip-harness.mjs --out rows.jsonl                     the reduced set, strike variants off, about 4 minutes
node tools/clip-harness.mjs --variety on --out rows-on.jsonl     with the animation variety on (strike variants, strafe footwork, reaction clips)
node tools/clip-harness.mjs --bodies --out rows.jsonl            also a small set on a light woman against a tall heavyweight, and back
node tools/clip-harness.mjs --full --out rows.jsonl              every strike at six ranges, five takedown ranges, 10 bot fights of 60 s
node tools/clip-harness.mjs --summary rows.jsonl                 ranked tables for one run
node tools/clip-harness.mjs --compare before.jsonl after.jsonl   the headline numbers side by side
node tools/clip-harness.mjs --calibrate                          the hurtbox radii against the visible skin, per body type
node tools/clip-harness.mjs --frametime                          milliseconds per fight.update over a 20 s fight (add --time to a run to store it)
node --test tools/tests/clip-harness.test.mjs                    the maths, the report, and a repeatable one-scenario run
```

Options: `--only text` (scenarios whose id contains it, e.g. `--only takedown`), `--seed N` (default 1). The same seed, set and
variety give a byte-identical file.

## What is measured

The harness measures the visible fighter, not the hidden rig that drives it. Points are sampled from the skinned body mesh and the
glove mesh (70 per region, 14 limb regions, grouped by the bone that moves each vertex most), and the other fighter's body is a set
of capsules whose radii are fitted to that skin. The hurtboxes in `src/gameplay/hitboxes.js` decide where a strike lands; they are
only a guide here. `--calibrate` prints how far they differ from the skin:

| Capsule | Hurtbox | Skin p90 |
|---|---|---|
| head, neck, shoulders | `HURTBOXES` radius at the fighter's bulk | the 90th percentile of the skin's distance from the capsule axis |
| chest, abdomen | a round capsule | an ellipse: the skin's across and along-the-facing extents, because a torso is wider than deep |

| Metric | What it is | Line it must stay under |
|---|---|---|
| limb into the other fighter | the deepest sampled point of a forearm, upper arm, hand, glove, thigh, shin or foot inside the other's head, neck, chest, abdomen or shoulder capsule, in cm | 2 cm |
| body into the other fighter | the same for the torso and head | 2 cm |
| arm into own body | forearm, hand or glove inside the fighter's own chest, abdomen, head or neck, in cm | 2 cm |
| bone past the fence | hand, glove, foot or head skin, or an elbow or knee joint, past the fence panels (octagon, inradius 4.57 m), in cm | 0.5 cm |
| pose pop | the largest per-frame rotation of any body joint (fingers and toes left out), in degrees, with the clip switch in the last two frames that caused it | 25 degrees |
| hip jump | the hips' movement in the root's frame in one frame, in cm | 3 cm |
| planted foot slide | a foot the foot planter holds (`FootPlanter.weight` above 0.95, locked, not stepping) that moves in the world, in cm per frame: the least of its ankle's and its ball's move, so a foot turning on either is not counted | 1 cm |

Every measurement is per fighter per frame; a row says which fighter, the state (standing, moving, striking, hit, takedown, ground,
getting up, down, knockout), the clip playing (`f.current`) and the move (`f.move.anim`).

## Scenarios

Each starts from a seeded fresh fight with both fighters settled; the opponent is still, guarding or the live CPU.

| Group | What it does |
|---|---|
| `strike` | each strike (reduced: jab, cross, hook, uppercut, lead elbow, knee, body kick, head kick, front kick, spinning kick) at 0.6, 0.9 and 1.2 m against a still, a guarding and a live opponent; 1.6 s each |
| `takedown` | a takedown that always finishes, from both fighters, at 0.8 and 1.0 m (and against a guard), then the ground game, a mash to get up, and standing; 10 s each |
| `knockdown`, `knockout` | each fighter knocked down and mashing back up; each fighter knocked out |
| `fence` | a fighter pinned against a flat and against a post (backing into it, then throwing strikes there), both fighters in turn; 9 s each |
| `fight` | a scripted player (closes to range, throws a mix, shoots now and then) against the live CPU; 20 s each, 60 s with `--full` |
| `body1`, `body2` | with `--bodies`: strikes at 0.9 and 1.2 m, a takedown and a knockdown on a light woman against a tall heavyweight, and back |

## Reading a run

`--summary` prints the headline table (max, 95th percentile, frames over the line, and the worst frame with its scenario and frame
number so it can be replayed), then the worst states and clips for each metric, the clip switches that caused the biggest pops, and
the worst frames. Rows are JSON lines (`s` scenario, `t` frame, `who` 0 you or 1 CPU, `st` state, `clip`, `mv`, `x`, `b`, `self`, `fn`
with `cm` and `at` for the part and the capsule, `pop` with `deg`, `bone` and `cause`, `hip`, `sl`, `d` the distance between the fighters).

## Limits

- The measuring capsules are fitted to the skin in the pose the fight starts in: a very bulky or very thin body is judged by its own
  fitted radii, but a pose that stretches the skin (a deep squat, a twist) is measured by the same fixed radii.
- Cloth (shorts) and hair are not measured; only the body and the gloves.
- The scripted player and the strike presses call the fight's own moves (`startMove`, `attemptTakedown`, `knockDown`), not key
  chords; angles other than facing the opponent are not in the grid yet.

## Baseline (before any contact fix)

`node tools/clip-harness.mjs --bodies` on the reduced set: 49 200 fighter-frames in 150 scenarios (default pair, plus a light woman
against a tall heavyweight and back). Commit `gameplay/contact-realism`, before the first fix. Hurtboxes are within 1 to 3 cm of the
visible skin (p90) except the chest, which is round in the hurtbox and an ellipse 16.6 across by 13.1 deep in the skin.

| Metric | Limit | Variety off: max / p95 / frames over | Variety on: max / p95 / frames over |
|---|---|---|---|
| limb into the other fighter (cm) | 2 | 12.2 / 8.0 / 7 882 | 11.4 / 7.8 / 7 756 |
| body into the other fighter (cm) | 2 | 5.2 / 0.0 / 14 | 5.2 / 0.0 / 14 |
| arm into own body (cm) | 2 | 11.8 / 1.8 / 1 129 | 11.5 / 1.6 / 777 |
| bone past the fence (cm) | 0.5 | 26.2 / 0.0 / 5 | 9.1 / 0.0 / 6 |
| pose pop (degrees in one frame) | 25 | 180 / 20.5 / 1 643 | 180 / 19.9 / 1 573 |
| hip jump (cm in one frame) | 3 | 265 / 2.1 / 1 247 | 265 / 2.1 / 1 244 |
| planted foot slide (cm in one frame) | 1 | 2.8 / 0.0 / 63 | 3.9 / 0.0 / 113 |

Frame time of `fight.update` over a 20 s fight, headless: p50 2.15 ms, p95 2.59 ms, max 4.67 ms (variety off); p50 1.58, p95 2.37,
max 4.67 (variety on).

Where it comes from (variety off):

- Limbs into the other fighter: striking 12.2 cm max, ground 11.1, takedown 10.9, hit 8.1. The biggest: a foot into the chest
  (kicks), a glove into the chest or head (hooks, jabs), and a glove into the chest through the whole attacker's takedown clip.
- Arm into own body: striking 11.8 cm (hook and uppercut: the lead forearm crosses the chest), ground 11.5, and a stance that sits
  1 to 2 cm in the chest in 500 standing frames.
- Fence: five frames, all inside a takedown against the flat (the victim's foot goes 26 cm past, then the attacker's).
- Pops: 761 striking frames and 302 hit frames over 25 degrees. The left arm is by far the worst joint (656 striking and 193 hit
  frames), then the ground game's arms; the top pops are 180 degrees (a joint flipping) in the lead arm in a hook, an uppercut and
  a lead elbow. The worst clip switches are `idle` to `tdAtt` (90 degrees at the foot) and `idle` to `tdVic`.
- Hip jumps: 1 247 frames over 3 cm, nearly all in the attacker's and victim's takedown clips (the clips carry their own travel).
  Over 15 cm in 68 frames, all in `tdAtt`.
- Foot slide: 63 frames over 1 cm; the worst is a kick.

Pictures of the three worst moments, from `--render` (blue is the player, red the CPU; dots are the sampled skin, the soft shapes the
fitted capsules, the black ring the deepest point, the red ring a bone past the fence):
`docs/clip-harness/baseline-limb-into-body.svg`, `baseline-pose-pop.svg`, `baseline-fence.svg`.

## After the contact fixes

Four passes in `src/gameplay/fight.js`, each behind a switch in `CONTACT` (all on; `window.cageRivals.contact`, and
`--contact off` in the harness gives the old fight). They run after the strikes are checked, so they never change what landed:

| Pass (switch) | What it does |
|---|---|
| `stopLimb` (`stop`) | once a hit is decided, the striking glove, foot or elbow comes back out to the target's skin (hurtbox radius plus the measured skin offset, `SKIN`) for as long as the clip holds it inside; knees are left to the clip |
| `pushLimbs` (`limbs`) | in every state, a hand or foot inside the other fighter's head, neck, chest, abdomen or shoulders is brought out to the skin with the same IK chains, each frame from the clip's own pose |
| `pushFence` (`cage`) | a hand or foot carried past the fence is bent back inside with IK, not by sliding the root |
| `pushSelf` (`self`) | a glove left inside the fighter's own chest, belly, head or neck is brought out, radii scaled by bulk |

Reduced set with `--bodies`, contact off against on (max / 95th percentile / frames over the line):

| Metric | Limit | Variety off: before | Variety off: after | Variety on: before | Variety on: after |
|---|---|---|---|---|---|
| limb into the other fighter (cm) | 2 | 12.2 / 8.0 / 7 143 | 10.2 / 5.5 / 5 462 | 11.4 / 7.8 / 7 042 | 10.7 / 5.1 / 5 321 |
| body into the other fighter (cm) | 2 | 5.2 / 0.0 / 14 | 5.2 / 0.0 / 14 | 5.2 / 0.0 / 14 | 5.2 / 0.0 / 14 |
| arm into own body (cm) | 2 | 11.8 / 1.9 / 1 631 | 11.8 / 1.8 / 1 146 | 11.5 / 1.8 / 1 260 | 11.5 / 1.7 / 927 |
| bone past the fence (cm) | 0.5 | 26.2 / 0.0 / 5 | 7.2 / 0.0 / 5 | 9.1 / 0.0 / 6 | 2.5 / 0.0 / 6 |
| pose pop (degrees) | 25 | 180 / 20.5 / 1 643 | 180 / 21.4 / 1 844 | 180 / 19.9 / 1 573 | 180 / 21.4 / 1 809 |
| hip jump (cm) | 3 | 265 / 2.1 / 1 247 | 265 / 2.1 / 1 247 | 265 / 2.1 / 1 244 | 265 / 2.1 / 1 244 |
| planted foot slide (cm) | 1 | 2.8 / 0.0 / 63 | 2.8 / 0.0 / 63 | 3.9 / 0.0 / 113 | 3.9 / 0.0 / 113 |

(The baseline table above was measured with a round chest; these numbers use the torso ellipse oriented with the body, so a lying or
leaning body is judged right. The "contact off" columns are the old fight under the new measurement.)

Strike harness (`node tools/strike-harness.mjs --reduced`, 600 presses) before and after every pass: byte-identical results, so
landed, whiff and graze are unchanged. Frame time of `fight.update`, headless, contact off against on: median 2.05 to 2.30 ms,
95th percentile 2.5 to 2.85 ms (about 0.25 to 0.35 ms for the four passes, under the 1 ms budget).

Pictures of the same three moments after the fixes: `docs/clip-harness/after-limb-into-body.svg` (the foot into the chest: 11.1
to 4.4 cm), `after-fence.svg` (the foot past the fence: 26.4 to 7.3 cm) and `after-pose-pop.svg`.

### Not done, and why

- **Pose pops under the 25 degree line.** A legitimate fast punch turns a joint up to about 46 degrees in a frame, so a limit of 25 would cut real motion. The limiter below removes the flips; the frames between 25 and 45 degrees are mostly real motion and the spread-out flips.
- **Hip jumps.** Nearly all are the takedown clips' own travel (the pair is lined up by `TD_PAIRS`); not touched.
- **Ground game and takedown overlap.** Most of the remaining limb-into-body frames are the top fighter's thigh and forearm inside the
  bottom fighter's belly in held positions. Moving them needs the hips or the pair moved, which the ground code owns.
- **Weight (foot-driven step-in, planted feet during strikes).** Not started: it changes how far a strike reaches.
- **Knees** are not pushed out by `stopLimb`, and elbows and knees are not pushed out by `pushFence`.

## Pose pops and inertialization (accepted strike drift)

Both are behind `CONTACT` switches (`pops`, `inertia`), default on; `--without pops,inertia` turns them off in the harness.

**`limitPops`.** Holds a joint that turns far more in one frame than it did the frame before (above `POP.hard`, 32 degrees, or 1.2
times the frame before) to that turn, so an IK arm flipping round or a bad clip switch catches up over a few frames. Reduced strike
harness, before and after: landed 24.0 to 23.7 percent, whiff 27.2 to 27.2, graze 18.8 to 18.8, blocked 2.0 to 2.3. Pose pop frames
over 70 degrees: 302 to 74; over 100 degrees: 138 to 0; worst 180 to 96 degrees. Cost: frames over 25 degrees went from 1 844 to
2 045 (a flip is now several frames of 25 to 40 degrees instead of one), and the worst foot slide went from 2.8 to 13.1 cm. An
earlier version had a bug (the held joint did not move at all), which is why the first tries cost strikes so much.

**Inertialization (`startInertia`, `applyInertia`).** `play()` records the pose the fighter was in (every frame, after the IK
passes) and its velocity; when the clip changes, the new clip plays from its first frame as always, and the difference from the old
pose (a rotation per body bone, and the hips' position) is added back each frame after the mixer and before the IK passes,
decaying along a critically damped curve that starts with the old pose's rate minus the new clip's. `INERTIA.time` is the time to
95 percent gone: 0.2 s, 0.12 s for a strike starting, 0.3 s for a hit, knockdown, get-up or grapple. Fingers and toes are skipped; a
switch in mid-decay starts from the pose being shown; root-motion clips (the takedown pair) and pose blends keep their own
transitions, and inertia stands aside for them. Strike timing is the clip's own: `tools/tests/inertia.test.mjs` checks the jab
resolves in the same frame with and without it.

Reduced set with `--bodies`, variety off, inertia off against on (limiter and contact passes on in both):

| Metric | Limit | Inertia off: max / p95 / frames over | Inertia on: max / p95 / frames over |
|---|---|---|---|
| pose pop (degrees) | 25 | 95.6 / 22.4 / 2 045 | 96.7 / 21.4 / 1 768 |
| hip jump (cm) | 3 | 265 / 2.0 / 1 216 | 265 / 2.0 / 1 174 |
| planted foot slide (cm) | 1 | 13.1 / 0.0 / 70 | 12.7 / 0.0 / 117 |
| bone past the fence (cm) | 0.5 | 1.1 / 0.0 / 3 | 1.1 / 0.0 / 4 |
| limb into the other fighter (cm) | 2 | 10.2 / 5.7 / 5 575 | 10.7 / 5.9 / 5 674 |

Frames over 25 degrees fall by 14 percent and the 95th percentile of the largest joint turn by 1 degree; the biggest single pops are
IK flips and takedown clips, which inertia does not remove. The hip jump max of 265 cm is the takedown clip's own teleport (root
motion, left alone). Foot slide frames over 1 cm went up (70 to 117): the leg offset decays while the foot planter holds the foot.
Strike harness against the original (before the pop work): landed 144 and whiff 163 unchanged, graze 113 to 110, blocked 12 to 15
(within 0.5 points on every row). Frame time of `fight.update` with and without it: within noise (at most about 0.2 ms).

## Defended takedowns, and the hip snap metric

New scenarios `defended:you@t` and `defended:cpu@t` (t = 0.1, 0.2, 0.4, 0.6 s): a takedown that always finishes, defended t seconds
into the shot with `window.cageRivals.defendShot`. A shot cannot be defended once it has been lifted (about 0.35 s), so the 0.4 and 0.6 s
scenarios run the takedown through; they stay in the set as the late end of the window. New metric `hw`, the hip snap in the world:
how much a frame's hip step differs from the last frame's step (a root handover is not a snap, a pop is). `--without defence` (or any
`ALIVE` or `CONTACT` key, comma separated) turns a system off.

Defence window (the 90 frames after the defence starts), old cut against the exchange:

| Defended at | Old cut: pop max / hip snap max | Exchange: pop max / hip snap max |
|---|---|---|
| 0.1 s | 16.2 deg / 85.0 cm | 40.8 deg / 8.3 cm |
| 0.2 s | 16.7 deg / 117.8 cm | 38.9 deg / 4.0 cm |

The old cut put the hips 85 to 118 cm out of place for a frame (the new root under the old clip's hips). The exchange keeps the hips
in place (4 to 8 cm of snap, over the 3 cm line in 2 to 4 frames) but its pops are the shot's own: the 40 degrees at 0.1 s is the grab
IK of the attacker's clip before the defence starts (the same in the old path), and the rest are the defender's elbows as the hands reach.
