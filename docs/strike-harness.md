# Strike harness

`tools/strike-harness.mjs` presses every strike against the real fight and logs exactly one classified result per press, so
"my punch did not register" can be counted instead of felt. It runs `createFight` from `src/gameplay/fight.js` headless in node:
no browser, no GPU, no page.

## Run it

```
node tools/strike-harness.mjs --reduced --out rows.jsonl        small grid, about a minute
node tools/strike-harness.mjs --workers 4 --out rows.jsonl      the full grid, about 27 000 trials, 15 to 20 minutes on 4 cores
node tools/strike-harness.mjs --summary rows.jsonl              counts per result and per reason, ranked
node tools/strike-harness.mjs --probes probes.json              the targeted probes (see below); --only a,b runs some
node tools/strike-harness.mjs --hypotheses rows.jsonl --probe-file probes.json   the numbers behind each of the 18 audit hypotheses
node --test tools/tests/strike-harness.test.mjs                 the reduced-grid test
```

Options: `--seed N` (default 1), `--workers N` (default 1), `--fps N` (default 60), and `--strikes`, `--behaviours`, `--ranges`,
`--angles`, `--gaps` (comma lists) to narrow the grid. `--gaps none,0.1` means an isolated press and a second press 0.1 s later.

## The grid

| Axis | Values |
|---|---|
| strike | all 19 in `MOVES`: jab, cross, hook, rear hook, uppercut, overhand, three body punches, lead and rear elbow, knee, lead knee, body, head, thigh, calf, front and spinning kick |
| range | 0.4 to 1.6 m in 0.1 steps, root to root. The fight keeps bodies 0.6 m apart (`MIN_GAP`), so 0.4 and 0.5 m rows really fight at 0.6 m (`rangeAtHit` says so) |
| angle | 0, 20, 45 degrees: how far the player's facing is off the opponent at the press (side picked per trial from its seed) |
| opponent | `idle`, `walking_back`, `guarding`, `striking` (it throws a jab, cross, hook or body kick as the press lands), `getting_up` (pressed while down, rising or just risen), `live_ai` (the real CPU brain, from the press on) |
| timing | an isolated press, or a second press 0.05, 0.1, 0.15, 0.25 or 0.4 s after the first (the natural follow-up strike, or the same kick for the thigh kick) |

`getting_up` and `walking_back` use the fight's practice hooks; `walking_back` is the practice mode `retreat`, which only
`window.cageRivals.setPractice('retreat')` selects (it is not on the P/O cycle).

## Results

Every press ends as one of these, plus a `reason`:

| Result | Meaning | Reasons |
|---|---|---|
| `NO_START` | the strike never came out | `cooldown`, `cooldown_after_buffer`, `stamina`, `exhausted`, `opponent_down`, `became_counter`, `buffer_expired`, `buffer_replaced`, `buffer_cleared`, `over`, `ko`, `down`, `key_ignored` |
| `WHIFF` | it came out and touched nothing; `gapTarget`, `gapAny` and `gapBox` give the closest approach of the striking sphere to a hurtbox in metres (negative: overlapping) | `out_of_reach`, `overlap_outside_window`, `overlap_unregistered`, `limb_overlap`, `target_immune`, `target_down`, `target_ko` |
| `BLOCKED` | it hit a raised guard, a parry or a checked shin | `guard`, `parried`, `checked` |
| `GRAZE` | it touched, scored 30 percent and no significant strike | the hurtbox hit |
| `LANDED` | a clean hit | the zone hit |
| `CANCELLED_BY_REACTION` | a hit reaction or takedown replaced the strike before it resolved (`cancelAt`, `pastHit`) | the move that replaced it |
| `COUNTERED` | the opponent read it and the strike was voided | `counter_read`, `counter_abandoned` |

`overlap_unregistered` and `limb_overlap` are the two that must stay at zero: the sweep overlapped a hurtbox inside the frames
the fight tests, or the limb behind the striker (forearm, shin, thigh: `gapLimb`, `gapLimbBox`) was inside a hurtbox in them, and
the press still came back a miss. The frames the fight tests are the active window (0.05 s before to 0.07 s after the moment of
impact), the frame that crosses the end of the window (its path cut where the window ends) and, for a punch or an elbow
still on its way in, the other fighter's guard. `overlap_outside_window` is contact in a frame the fight does not test (a
target that walked out of the way before the window opened, mostly; `gapOutsideAt` says how long before or after the moment of
impact, in seconds).

Rows are JSON lines: `id`, `trial`, `press` (1 or 2), `strike`, `behaviour`, `sub`, `range`, `angle`, `gap`, `tPress`, `result`,
`reason`, the state at the press (`busy`, `lockLeft`, `stamina`, `cpu`, `cooldownLeft`), and for strikes that started the timing,
the gaps, `aimErr`, `freeze` (frames of hit-stop), `punishAfter`, `rangeAtHit`, `cpuAtOutcome` and the hit details.

## Determinism

- `Math.random` is replaced per trial by a generator seeded from the grid seed and the trial's own key, and the fight's clock
  is restarted per trial (`window.cageRivals.resetClock`), so a trial does not depend on the ones before it beyond sub-millimetre
  float noise in poses.
- Same seed, grid, fps and worker count give a byte-identical file. A different worker count can move a measurement by about
  a millimetre; it never moved a result in the checks made.
- Time moves in fixed steps through `fight.update`; keys go through the same `window` listeners as the game.

## How the real fight runs in node

`tools/strike-harness/node-env.mjs` stands in for the browser: a `window` with an event hub, a `fetch` that reads `file:` URLs,
images that load instantly at 64 x 64 and a canvas that draws nothing, and `three-hooks.mjs` points the bare `three` imports at
`src/vendor/three`. Textures are looks only. The cloth on the shorts is taken out of the scene graph (it costs most of a frame and
changes no bone). The fighters, clips, IK, hitboxes and rules are the game's own.

## Changes to `fight.js`

All additive and off by default:

- `window.cageRivals.setTrace(fn)`: the fight reports `press`, `no-start`, `queued`, `queue-drop`, `start`, `swing`, `outcome`, `hit`,
  `replaced`, `counter`, `counter-abandoned` and `counter-strike` events to `fn`. With no trace set it costs one null check.
- `window.cageRivals.resetClock()`: sets the sim clock to 0. `dispose()` also clears the trace.
- A strike press now carries an id (`queued.id`) so the trace can follow it. Behaviour is unchanged.
- Practice mode `retreat` (not on the P/O cycle).
- `window.cageRivals.aim`: the aim offsets (`punch`, `joint`, `up`, metres), so the harness can measure `aimErr` against the point the fight aims at.
- Trace events `sound` (`kind: 'swing'`, the move's own clock in `at`) and `ik` (`pass: 'posture'` or `'limbs'`, per fighter, in the order they run), and `tPrev` on `swing` (the move's clock at the previous frame).

The fight contract (`createFight` and its return value) is untouched.

## After the strike input fixes

`node tools/strike-harness.mjs --compare before.jsonl after.jsonl` puts two runs of the same grid and seed side by side (results,
reasons, second presses lost, refusals without a message). The fight now also reports `notice` (the on-screen message a refusal
gave, `shown: false` when the rate limit kept a repeat quiet) and `trade` (a strike past its hit time that took a hit and finished).
`queued` and `queue-drop` carry a `cause` (`busy`, `opponent_getting_up`, `cooldown`, `stamina`). Rows gain `message` (what the
player was told, or `rate_limited`) and `traded`. A press that waited out a cooldown or low stamina is `NO_START:cooldown` or
`NO_START:stamina`; `buffer_expired` is now only a press that waited for a busy fighter for 1.5 s. `became_counter` needs the
counter key (X) held, which the grid does not do.

## Probes

`--probes` runs the cases the grid cannot see by itself: cooldown re-presses, stamina and Shift, key chords, key repeat, the break,
aim order, the opponent's counter reads, frame rate, what the opponent does on its own and what the page is told. Each returns data and evidence lines.
`--hypotheses` turns the rows and probe results into the evidence for each audit hypothesis; it prints numbers, and a person marks each
confirmed, refuted or unmeasurable.

## After the strike geometry step

The grid now also measures the limb (`gapLimb`) and when an outside-window overlap happened (`gapOutsideAt`). The frame that
crosses the end of the active window counts as a tested frame (cut where the window ends), and so does the guard for a punch
or an elbow still on its way in. `aimErr` is the distance from the committed aim to the point the fight aims at (the head
joint plus `aim.punch` toward the attacker and `aim.up` up, for a head punch), for either fighter. The numbers before and after
the step are in the step's report.

## Takedown probe

`tools/strike-harness/takedown-probe.mjs` runs the same headless fight for the takedown (`start`, `grab`, `fence`, `reach`, `align`; see the
header of the file). `start` presses C (and the CPU's call) over ranges 0.5 to 1.8 m and facings, and says whether it started and whether it
finished or was stuffed; `grab` measures the hands against the victim's thighs, hip heights, body overlap and where both end up, per body pair;
`fence` puts the pair against two flats and two posts of the real octagon and reports where each fighter is before and after; `reach` samples
how close the live AI stands; `align` plays the raw clip pair for the start separation that `TD_PAIRS` in `fight.js` is fitted to.

## Knockdown probe

`tools/strike-harness/knockdown-probe.mjs` knocks a fighter out or down at the fence and measures it. `runFall` puts the defender at a flat or
a post (degrees from +X toward +Z, `edge` m from the centre, 4.1 is the root limit), forces `knockOut` (`ko` head shot, `koBody` body shot)
or `knockDown` (`down`), steps the real fight at any frame rate and records the hips, head and limbs every frame: `worst` is the furthest
any judged bone went past the fence line (negative: inside), `clear` how near the winner's body ended to the fallen one. `fling` throws the
ragdoll at the fence harder than the game does. `node tools/strike-harness/knockdown-probe.mjs cage [out.json] [fps]` prints the worst bone
for every flat and post. `tools/tests/knockdown.test.mjs` asserts the fence (a few cm at most), the winner giving way, and that the same
knockout lands within 0.5 m at 30, 60 and 144 fps.

## Fence probe

`tools/strike-harness/fence-probe.mjs` measures the whole grapple at the cage fence: for each of the 8 flats and 8 posts the victim is backed
against the fence (the root limit, 4.10 m from the centre at a flat, 4.44 m at a post), the player takes him down, mashes Space for 5 s
of the ground hold (ground and pound lands), and the referee stands them up; knockdown (with its get-up) and a head-shot knockout run at the same
spots. Every frame the depth of each bone of both fighters past the fence line (negative: inside; a post is the corner of the flats) is taken,
and the worst per bone group (hips, feet, head, hands, trunk) and per phase (shot, hold, up) is reported. `node tools/strike-harness/fence-probe.mjs table [out.json]`
prints every row; `lift [out.json]` follows the victim's hip height through the slam for both clip pairs and four body pairs.
`tools/tests/ground-fence.test.mjs` holds it: hips and feet inside the line, the head, hands and trunk at most 6 cm past it (the fight allows
`GRAPPLE_LEAN`, 5 cm), at all 16 spots, from the side along the fence, with the attacker at the fence and for a stuffed shot.

The takedown pair is clamped by `pairFence` in `fight.js` with the same `keepInCage` as a knockdown, after the pose is final, and the stand-up and
the get-up after the hold are clamped the same way. The victim of a takedown at the fence lies head toward it, so the pair slides inward by up to about
0.5 m along the flat (tangential motion is kept) instead of leaving his head and hands through the mesh.

## Win-pose probe

`node tools/strike-harness/win-probe.mjs [out.json] [seconds]` makes the player the winner (`knockOut`) and measures, every frame
of the win clip (8.5 s, so the default 10 s covers a loop point), how far each arm part's hurtbox capsule sinks into the chest,
neck and head capsules, for both sexes at the three weight classes, a tall and a short fighter and the body sliders at their
extremes. The sliders only reshape the visible mesh, so they do not move a capsule: the numbers are the same with and without.
Held to about 1 cm (`tools/tests/win-pose.test.mjs`): upper arm against neck and head, forearm and glove against chest, neck and
head, from 0.3 s after the win (the fight stance fades out by then). Reported but not held: the lower upper arm against chest
and abdomen, the forearm and glove against the abdomen. Those capsules are hit targets sized by weight class and are wider
than the visible torso, so an arm hanging at the winner's side overlaps them by up to 4 cm on a heavy female build with clear
daylight between arm and skin (checked on contact sheets), and pushing the arm out of them holds the arms out like a scarecrow.

## Trade probe

`tools/strike-harness/trade-probe.mjs` follows every strike of both fighters through the trace and counts the ones that were in flight
together (from the frame a strike starts until its hit, miss or reaction resolves it) and how each of them ended.

```
node tools/strike-harness/trade-probe.mjs pairs [out.json]   both strikes thrown on purpose (5 x 5 strikes, 3 ranges, starts -0.2 to 0.2 s apart), still bodies
node tools/strike-harness/trade-probe.mjs live  [out.json]   the player throws a combo for 10 s against the live CPU, 20 seeded fights
```

A hit used to replace the strike its target was in the middle of with a reaction, so of two strikes thrown together the earlier hit
cancelled the other (`CANCELLED_BY_REACTION`). Now a strike that is within `TRADE_WINDOW` (0.1 s) of its hit window opening, or past
it, finishes: it lands, the hit it took applies its damage at once, and the reaction to that hit plays when the strike has landed
(`pendingHit` in `fight.js`, the `trade` trace event). Earlier in the wind-up a hit still stops the strike and refunds it. No damage
changed, and the fight contract is untouched. The window is measured from where a strike can first touch (`hit` minus its
`activeBefore`), because kicks land up to 0.1 s before their nominal hit time.

## Takedown cost

A takedown costs 30 stamina (`COST.takedown`, the whole amount must be there: below it the press says LOW STAMINA) and has an 8 s
cooldown from the start of the shot (`COOLDOWN.takedown`; C in the cooldown says COOLDOWN). A stuffed shot costs the attacker 15 more
when the defender shoves him off (`TD_STUFFED`). The CPU pays and waits the same, and only shoots when it can.

## Ground probe

`tools/strike-harness/ground-probe.mjs` runs the ground hold headless, for the pose and for the Space contest.

```
node tools/strike-harness/ground-probe.mjs trace [out.json] [60,144]       every frame of a hold with ground and pound: the top fighter's hand step (m) and every bone's turn (degrees), four body pairs
node tools/strike-harness/ground-probe.mjs mash  [out.json] [runs] [cells] [stamina|natural] [fps] [pair]   presses per second against the outcome, seeded
```

`trace` mashes as the top fighter so the hold has bursts, and reports the worst hand step and bone turn from one frame to the next,
in a burst and in the plain hold. A ground and pound punch is a fist driven by two-bone IK on top of the held pose; the first version
sent the fist from the cocked position to the head along a straight line past the shoulder, switched hands with no easing, and turned
the arm half a turn in a frame where the arm lined up with the elbow hint (hand steps of 0.85 to 0.94 m, bone turns of 150 to 180
degrees). Each hand now has its own weight and path (`sweepFist` in `fight.js`: a turn about the shoulder, not a line through it), and
the elbow direction is carried from frame to frame (the optional `elbow` argument of `twoBoneIK`; the fight contract is untouched).
The worst frame after is about 0.2 m (12 m/s) and 30 to 40 degrees at 60 fps, 0.09 m and 20 degrees at 144 fps.

`mash` is the Space contest as the game plays it: one keydown per press through the window listeners (a held key repeat does not count),
the CPU mashing at its own rates. `cells` is `bottom:4,5,6;top:3,4` (the player's side and presses per second), `stamina` is
`top,bottom` at the start of the hold or `natural` for what the takedown cost leaves (the top has paid 30), `pair` a body pair from
the probe. 20 seeds per cell is the default; fps defaults to 30 (the result moves by a few runs at 120).

## Reach probe

`tools/strike-harness/reach-probe.mjs` counts how a strike scores (clean, graze, miss) over many presses at the spacing the live game keeps.

```
node tools/strike-harness/reach-probe.mjs grid out.jsonl [--n 20] [--strikes a,b] [--ranges 0.9,1.0] [--behaviours idle,walking_back] [--hold 0.15,0.6] [--fps 60] [--player Female:Lightweight:1.72] [--cpu Male:Heavyweight:1.90]
node tools/strike-harness/reach-probe.mjs table out.jsonl ...     the counts per strike, behaviour and range
node tools/strike-harness/reach-probe.mjs cpu out.json            the CPU's own strikes against a player who stands still
```

`grid` presses each strike N times per behaviour (`idle` is the still practice dummy, `walking_back` the retreating one) and range, each press with its
own jitter: the range moves up to 3 cm either way, and a retreating opponent has been walking 0.3 to 0.7 s, so the press lands at a different point of its
stride. The player faces the opponent squarely, as the game keeps him. `--hold` keeps the chord's modifier keys down that many seconds before the key
and after it, the way a player holds S for a body shot (S also walks the player back, which is why a body punch thrown that way is further from its target
than the range at the key press). `--player` and `--cpu` pick another body as `Body:Weight class:Height`. The runner accepts `holdPre`, `holdPost` and
`retreatRun` on a trial for these (all off by default).

## Strike reach

A punch or an elbow is pulled onto its aim point by IK (`applyLimbs`), so it connects only if the arm can get there. `startMove` brings the fighter forward
behind the strike by the distance the aim point lies past the arm's reach (`measure` records, per strike, where the arm's root joint is at the peak of
the clip and how far it stretches from there, so the step follows the target's height and size and not a fixed 0.9 m), up to `STEP_PUNCH` (0.28 m; 0.3 m
for the uppercut and the elbows). The lunge is delivered by the moment of impact, and a target backing away is led by its average pace over the last
quarter second (`backingAway`), not by one step of its stride. The aim point itself is committed `AIM_COMMIT` before impact as before, but a target that has
walked backward since (its root, not a slip, a duck or a pull back, which move the bones) is followed along the line. A hit on the aimed zone anywhere along
the fist's path of the frame is scored on that zone: a fist that climbs past the chest or shoulder into the face (a short fighter's jab at a tall one) used to
be scored on whatever it brushed first, a graze on the body. Damage, timings and the spacing barrier are unchanged. Kicks and knees keep their old step.

## Referee result probe

`tools/strike-harness/referee-win-probe.mjs` runs the real fight and the real referee (the character body) headless from a knockout
through the result pose, and measures every frame where the referee stands, which of his hands is up and how far it is from the
winner's nearer wrist, and his clearance from both bodies (`node tools/strike-harness/referee-win-probe.mjs [seconds] [out.json]`).

The winner's win clip (`stance/Victory`) has no one raised arm: both wrists hang at the sides (about 0.9 m up, 0.3 m out), then
swing through a double-bicep flex (about 1.6 m up, 0.1 to 0.55 m out, 0.4 m to and fro) from 1.2 to 5.8 s, then hang again. So the
referee takes the winner's wrist as it moves (`wrists` on the winner's entry in `getState().fighters`, only while the phase is `ko`
or `over`: an additive, optional field of the fight contract) instead of raising his hand to a fixed spot. His arm is 0.48 m from
shoulder to wrist, so he stands 0.9 to 1.1 m off the winner (0.9 is as near as he comes to a standing fighter) on the winner's
own side, within 25 degrees of square to the way he faces, with that shoulder turned in toward him. Hanging wrists are 0.9 m up and
below his shoulder, so for about 2.7 s of the 8.5 s clip his hand takes a low wrist (as near as his arm reaches); a clip that raises
one arm would hold it high. Held in `tools/tests/referee-result.test.mjs`: raised hand within 0.25 m of the wrist, 0.9 to 1.2 m
off the winner, 0.4 m off any of his bones, 1.0 m off the loser's body.
