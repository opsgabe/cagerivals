# Animation library

`assets/animations/` holds more clips than the fight plays. `CLIPS` in `src/gameplay/fight.js` names the ones in use; every
strike there is tuned to its clip (`MOVES`: `hit`, `dur`, `limb`, and the extension peak `measure()` finds), and the takedown
pairs are fitted in `TD_PAIRS`. Swapping a clip under a tuned entry changes when and where it lands, so new clips are added
beside the old ones and only take over after the strike harness (`docs/strike-harness.md`) and `tools/tests/` pass with them.

The fight loads its clips from one packed file, `assets/animations/fight-clips.bin` (`src/characters/clip-pack.js`): the same
float32 tracks FBXLoader makes from each FBX, so the clips are identical, in one 2.8 MB download (2 MB compressed) instead of
63 files, and without parsing them (about 1 s on a desktop). After adding or changing a fight clip, run
`node tools/pack-clips.mjs`; `tools/tests/clip-pack.test.mjs` fails until the pack matches the FBX files. A clip missing from
the pack still loads from its FBX.

## Second set (2026-11-20)

113 clips from the Mixamo mirror in `docs/CREDITS.md`. Ten are now wired in as add-ons (next section); the rest are not used yet.

| Folder | Clips | Could become |
|---|---|---|
| `footwork/` | Strafe, Strafe_2 to 7, Strafe_Left, Strafe_Right, Walk_Strafe_Left, Walk_Strafe_Right, Short/Long_Left/Right_Side_Step, Stepping_Forward, Stepping_Backward, Stepping_Left, Step_Backward, Walk_In_Circle | circling and side steps in stance (`LOCO` clips use root motion: check `f.travel`) |
| `punch/` | Boxing_4 to 10, Lead_Jab_3 to 6, Hook_4 to 6, Jab_Cross_3, Punching_3, Punching_4, Headbutt | alternate takes of jab, hook and combos (each needs its own `MOVES` timing) |
| `kick/` | Mma_Kick_4, Mma_Kick_6, Kicking_4 to 11, Leg_Sweep to Leg_Sweep_5 | more kicks; a sweep knockdown |
| `hit/` | Head_Hit_2 to 9, Hit_Reaction_2 to 9, Hit_To_Body_2 to 5, Light/Medium/Big_Hit_To_Head_2 and 3, Dizzy_Idle, Injured_Idle, Injured_Hurting_Idle | variety in `HITS`; a rocked or gassed idle |
| `ko/` | Tripping, Sweep_Fall, Falling_From_Losing_Balance, Turn_To_Knocked_Unconscious, Knocked_Out_2 | flash knockdowns, sweep falls |
| `block/` | Standing_Dodge_Left/Right, Dodging_2, Dodging_3, Left/Right/Center_Block_2 | slips and parries |
| `stance/` | Sitting_Idle, Sitting_Dazed, Wiping_Sweat, Breathing_Idle, Victory_2, Victory_3, Fist_Pump_2 to 5, Taunt_2 to 5, Quick_Formal_Bow | corner stool in round breaks, celebrations |
| `crowd/` | Cheering, Standing_Cheering, Clapping, Sitting_Clap | the people in the seats (arena) |

Not in either set: real ground positions (mount, guard, side control), the clinch, a sprawl. Those still need making.

## Wired in (2026-11-21): variety on the same controls

No key changed. The extra clips play on their own, chosen at random, so the same keys look different each time. Nothing in
`CLIPS`, `MOVES`, `HITS`, `TD_PAIRS`, `LOCO` or `LOOPING` was edited (variants and clips are added next to them). The switches
are `footwork.circle` (chance a burst of A/D steps uses the strafe clips) and `variety.on` / `variety.strikes` in
`src/gameplay/fight.js`, also on `window.cageRivals`; set them to `0` / `false` to get the old fight back.

**Strike variants (`VARIANTS`).** When a strike starts, the pressed move or one of its variants is picked at random among the ones
that fit the distance. The pressed move always stays in the pool, still pays the cost and cooldown, and the CPU throws them too.
A variant keeps the pressed move's `hit` and `dur` (so buffering and counters time the same) and takes limb, target and reach from
its own clip. It is left out when the target is past its measured reach, and kicks need room (`from`).

| Key | Pool | Notes |
|---|---|---|
| Q jab | `Lead_Jab`, `Lead_Jab_3`, `_4` (head), `_5`, `_6` (to the body) | any range inside reach |
| E cross | `Cross_Punch`, `Punching_2` | |
| Shift+Q hook | `Hook`, `Hook_2`, `Hook_6` | |
| R uppercut | `Uppercut`, `Surprise_Uppercut` (reach 0.85, lands 0.23 s in) | |
| F body kick | `Roundhouse_Kick`, then from 0.7 m: `Mma_Kick_6`, `Standing_Melee_Kick`, `Kicking_6`, `Side_Kick` (pushes); from 0.85 m: head kicks `Mma_Kick_4`, `Kicking_7` | too close (under 0.7 m): only the body kick; far enough: head kicks too |
| D+F head kick | `Mma_Kick_2`, then from 0.85 m: `Mma_Kick_4`, `Kicking_7` | |

**Footwork.** `Walk_Strafe_Left` / `_Right` (`circleLeft`, `circleRight`, added to `LOCO` and measured into `f.travel` like the
other steps: 0.77 m per 1.47 s cycle, equal both ways) are used for half the bursts of A/D steps (and the CPU's circling), one
style per burst so a held key never swaps clips. Sprinting still uses the run clips.

**Reactions** (`HIT_VARIETY`): a clean uppercut or surprise uppercut plays `Receive_Uppercut_To_The_Face`, a clean liver hook plays
`Kidney_Hit` (each keeps the duration of the reaction it replaces), and a clean heavy head hit on a fighter at 25 hp or less plays a
1.2 s `Dizzy_Idle` stun. Guarded hits, grazes and every other hit keep their clips.

**Break and finish.** While a fighter waits in the corner in a round break, `idle` is `Wiping_Sweat`. The winner's `win` can be `Victory_2`
or `Fist_Pump_2`, picked at random (`restVariety`), but that is off by default (`variety.victory`): the win pose and the referee's raised
hand are fitted to `Victory` and tested (`tools/tests/win-pose`, `referee-result`).

**Strike harness.** It turns strike variants off so the grid measures the pressed strikes; `STRIKE_VARIANTS=1 node
tools/strike-harness.mjs ...` runs it with them. Reduced grid (600 presses): original 21.7 % landed, with variants 26.8 % landed
(whiffs 27.2 % to 28.5 %, all `out_of_reach`; none of `overlap_unregistered` / `limb_overlap`).

Not wired, and why:

- `stance/Sitting_Idle`, `Sitting_Dazed`: there is no stool in the corner, so the fighter would sit on air. Needs a prop from arena.
- `crowd/`: belongs to arena.
- The rest of the `footwork/`, `punch/`, `kick/`, `hit/`, `ko/` and `block/` clips: each needs its own timing measured first.

## Takedown defence, head movement and turning (2026-11-21)

Procedural layers on top of the clips; no clip, `CLIPS`, `MOVES`, `HITS` or `TD_PAIRS` entry changed. Every system has a switch in
`ALIVE` in `src/gameplay/fight.js` (all on except `autoDefend`; `window.cageRivals.alive`).

| Switch | What it does |
|---|---|
| `defence` | A defended takedown plays out as an exchange instead of a clip cut half-way. `defendShot(defender, attacker)` converts a shot in progress (before the lift) into it: the defender sprawls (defended in the first 0.28 s: hips back and down, feet kept where they were and spread, back folding over the shooter, hands on his back) or turns it into a whizzer (later: hips swung to the side, spine twisted), the shooter's drive carries on 0.06 s and he is stuffed (hips back, head down, hands sliding down the thighs), then both reset to distance. Both start from the pose they are in (`snapshotPose` and a 0.5 s pose blend) and the procedural motion (`defenceMotion`) is added after the mixer. The defender's Space during a shot defends it (90 percent, at 8 stamina or more); a shot decided at its start (`takedownChance`) uses the same exchange at the old cut's moment. Built procedurally: no clip in `assets/animations/` is a sprawl (see "Not in either set" above) |
| `reactive` | The head and upper back slip, a little, as a strike aimed at the head winds up (scaled by stamina) |
| `afterThrow` | After a strike ends, the head rolls a little off the centre line, alternating sides |
| `hitFollow` | A landed hit pushes the head and upper back along its direction, with its power (`headKick` from `rock`), then the spring brings them back |
| `bob` | A slow weave in stance, faster when fresh, slower when tired |
| `turn` | The lead shoulder comes round to the opponent when circling or stepping sideways |
| `autoDefend` (off) | Puts the head movement on the hitbox rig too, before the IK, so strikes really miss |

The head movement is a spring-damper (`stepHead`, `HEAD`) on Spine1, Spine2, Neck and Head, drawn on the visible body after the
retarget, so by default it changes nothing the hitboxes read (`tools/tests/defence.test.mjs` checks that the hitbox head does not move).
Already in the fight before this (not changed): the torso twists to face the opponent (`bodyMotion`), the root follows at `TURN_RATE`
so the hips lag the chest, and a fighter turning in place steps its feet with the foot planter.
