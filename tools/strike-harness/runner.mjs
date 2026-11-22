// Runs trials against the real createFight (src/gameplay/fight.js) in node: key events go through the same
// window listeners the game uses, time moves in fixed steps through fight.update, and Math.random is seeded per
// trial. Every press is followed through the fight's trace (window.cageRivals.setTrace) and classified.
import { installNodeEnv } from './node-env.mjs';
import { STRIKES, classifyPress, mulberry32 } from './grid.mjs';

const SETTLE = 0.4;     // seconds of stance before the first press
const TAIL = 0.2;       // seconds watched after the last press resolves (whiff punishes, hit-stop)
const MAX_AFTER = 3.0;  // a press unresolved this long after the last press is reported as UNRESOLVED
const DEG = Math.PI / 180;
const round = (v, n = 3) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 10 ** n) / 10 ** n);

export async function createRunner({ fps: fps0 = 60, rules = null, arena = null, fighters = undefined } = {}) {
  installNodeEnv();
  const warn = console.warn;
  console.warn = (...a) => { if (!String(a[0]).startsWith('THREE.FBXLoader')) warn(...a); };
  const THREE = await import('three');
  const { HURTBOXES, STRIKERS, TRAILS, closestSegments, hurtboxEnds, hurtboxRadius, strikerPosition, trailPoints } = await import('../../src/gameplay/hitboxes.js');
  const { createFight } = await import('../../src/gameplay/fight.js');
  const fight = createFight({ scene: new THREE.Scene(), rules, arena, ...(fighters ? { fighters } : {}) });
  for (let i = 0; i < 1200 && window.cageRivals?.fighters().length !== 2; i++) await new Promise(r => setTimeout(r, 25));
  const hooks = window.cageRivals;
  // Strike variants (fight.js VARIANTS) are random clips: the grid measures the pressed strikes, so they are off unless STRIKE_VARIANTS=1.
  if (!process.env.STRIKE_VARIANTS) hooks.variety.strikes = false;
  if (hooks.fighters().length !== 2) throw new Error('strike harness: the fighters did not load');
  console.warn = warn;
  const [you, cpu] = hooks.fighters();
  // The cloth on the shorts is only a look and costs most of a frame: take it out of the scene graph.
  for (const f of [you, cpu]) f.shorts?.group.removeFromParent();

  let fps = fps0, dt = 1 / fps;
  const frames = s => Math.max(1, Math.round(s * fps));
  const V = () => new THREE.Vector3();
  const A = V(), B = V(), C1 = V(), C2 = V(), P = V();
  const dist = () => Math.hypot(cpu.root.position.x - you.root.position.x, cpu.root.position.z - you.root.position.z);
  fight.update(dt); // the first update starts the fight

  // Closest approach of the striking sphere's path to the opponent's hurtboxes, as a gap in metres (< 0: overlap).
  // chamber: the fight ignores zones other than the aimed one (and the guard) for a kick or a knee before the moment of
  // impact (it chambers over the legs and belly on the way up); `ignored` is the closest approach to those.
  function gapOf(def, mv, from, now, onlyZone = null, chamber = false) {
    let any = Infinity, target = Infinity, ignored = Infinity, box = null;
    const r0 = STRIKERS[mv.limb].r;
    for (const hb of HURTBOXES) {
      if (onlyZone && hb.zone !== onlyZone) continue;
      if (hb.zone === 'arm' && !def.blocking) continue;
      hurtboxEnds(def, hb, A, B);
      const gap = closestSegments(from, now, A, B, C1, C2).dist - r0 - hurtboxRadius(def, hb, def.blocking);
      if (chamber && hb.zone !== mv.target && hb.zone !== 'arm') { if (gap < ignored) ignored = gap; continue; }
      if (gap < any) { any = gap; box = hb.name; }
      if (hb.zone === mv.target && gap < target) target = gap;
    }
    return { any, target, ignored, box };
  }

  // How far the striking limb itself (the sphere and the limb behind it, as the fight sweeps it) is from the opponent's
  // hurtboxes in this frame, as a gap in metres (< 0: inside). Negative here with no hit is a limb that looks to be in the target.
  const limbPts = [];
  function gapOfLimb(def, att, mv) {
    const tip = strikerPosition(att, mv.limb, P), trail = TRAILS[mv.limb], rTip = STRIKERS[mv.limb].r;
    limbPts.length = 0; limbPts.push(tip.clone(), ...trailPoints(att, mv.limb).map(v => v.clone()));
    let any = Infinity, ignored = Infinity, box = null;
    for (const hb of HURTBOXES) {
      if (hb.zone === 'arm' && !def.blocking) continue;
      hurtboxEnds(def, hb, A, B);
      const rb = hurtboxRadius(def, hb, def.blocking);
      let gap = closestSegments(limbPts[0], limbPts[0], A, B, C1, C2).dist - rTip - rb;
      for (let i = 0; i < limbPts.length - 1; i++) gap = Math.min(gap, closestSegments(limbPts[i], limbPts[i + 1], A, B, C1, C2).dist - trail.r - rb);
      // the fight lands the limb behind the striker on the aimed zone or the guard only
      if (hb.zone !== mv.target && hb.zone !== 'arm') { if (gap < ignored) ignored = gap; continue; }
      if (gap < any) { any = gap; box = hb.name; }
    }
    return { any, ignored, box };
  }

  const send = (type, code) => {
    const e = new Event(type);
    e.code = code; e.repeat = false; e.preventDefault = () => {};
    window.dispatchEvent(e);
  };
  // Puts the opponent back on the line between the two at the asked range (keeping whatever it is doing) and turns the player.
  const place = (range, yawOffset) => {
    const dir = new THREE.Vector3().subVectors(cpu.root.position, you.root.position).setY(0);
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
    dir.normalize();
    cpu.root.position.copy(you.root.position).addScaledVector(dir, range);
    you.root.rotation.y = Math.atan2(dir.x, dir.z) + yawOffset;
  };

  function runTrial(spec) {
    Math.random = mulberry32(spec.seed);
    const presses = [], byId = new Map(), byMove = new Map();
    let cur = null, order = 0, frameNo = 0;

    const pressOf = ev => byId.get(ev.id);
    const onTrace = ev => {
      order++;
      switch (ev.type) {
        case 'press':
          cur.seen = true; cur.id = ev.id; cur.name = ev.name; cur.tSim = ev.t; byId.set(ev.id, cur);
          cur.cooldownLeft = Math.max(0, (you.cooldowns?.[ev.name] ?? 0) - ev.t);
          break;
        case 'no-start': { const p = pressOf(ev); if (p) p.noStart = { reason: ev.reason, buffered: !!ev.buffered }; break; }
        case 'queued': { const p = pressOf(ev); if (p) p.queued = { t: ev.t, busy: ev.busy }; break; }
        case 'queue-drop': { const p = pressOf(ev); if (p) p.dropped = { reason: ev.reason, cause: ev.cause, age: ev.age }; break; }
        case 'notice': { const p = pressOf(ev); if (p) p.notice = { reason: ev.reason, text: ev.text, shown: ev.shown }; break; }
        case 'trade': { if (ev.fighter !== 0) break; const p = byMove.get(ev.moveId); if (p) p.traded = true; break; }
        case 'start': {
          const p = pressOf(ev);
          if (!p) break;
          p.started = true; p.startT = ev.t; p.buffered = ev.buffered; byMove.set(ev.moveId, p);
          const mv = you.move;
          p.mv = { anim: mv.anim, limb: mv.limb, target: mv.target, hit: mv.hit, dur: mv.dur };
          p.swept = { any: Infinity, target: Infinity, box: null }; p.window = { any: Infinity, target: Infinity, ignored: Infinity, box: null }; p.unswept = { any: Infinity, at: null };
          p.limb = { any: Infinity, ignored: Infinity, box: null };
          p.flags = new Set(); p.aimErr = null;
          break;
        }
        case 'swing': {
          if (ev.att !== you) break;
          const p = byMove.get(you.moveId);
          if (!p || p.outcome) break;
          const { mv } = ev, t = you.t;
          // The frames the game sweeps: from hit - ACTIVE_BEFORE to hit + ACTIVE_AFTER, and the frame that crosses it,
          // whose path is cut where the window ends.
          const tPrev = ev.tPrev ?? t, end = mv.hit + 0.07, crossing = t > end && tPrev <= end;
          const inWin = t >= mv.hit - 0.05 && (t <= end || crossing);
          const now = crossing && t > tPrev ? ev.from.clone().lerp(ev.now, (end - tPrev) / (t - tPrev)) : ev.now;
          const leg = /Foot|Leg$/.test(mv.limb), g = gapOf(cpu, mv, ev.from, now, null, leg && t < mv.hit);
          const voided = cpu.ko ? 'target_ko' : cpu.move?.immune ? 'target_immune' : cpu.down ? 'target_down' : you.countered === you.moveId ? 'countered' : null;
          if (inWin) {
            const lg = gapOfLimb(cpu, you, mv);
            if (lg.any < p.limb.any) { p.limb.any = lg.any; p.limb.box = lg.box; }
            if (lg.ignored < p.limb.ignored) p.limb.ignored = lg.ignored;
            if (g.ignored < p.window.ignored) p.window.ignored = g.ignored;
            if (g.any < p.window.any) { p.window.any = g.any; p.window.box = g.box; }
            if (g.target < p.window.target) p.window.target = g.target;
            if (voided) p.flags.add(voided);
            else {
              if (g.any < p.swept.any) { p.swept.any = g.any; p.swept.box = g.box; }
              if (g.target < p.swept.target) p.swept.target = g.target;
            }
          } else {
            // A punch or an elbow still on its way in: the fight tests the guard for the whole swing, nothing else yet.
            if (t < mv.hit - 0.05 && !/Foot$|Leg$/.test(mv.limb) && cpu.blocking && !voided) {
              const ge = gapOf(cpu, mv, ev.from, ev.now, 'arm');
              if (ge.any < p.swept.any) { p.swept.any = ge.any; p.swept.box = ge.box; }
              if (ge.any < p.window.any) { p.window.any = ge.any; p.window.box = ge.box; }
            }
            if (t > mv.hit - 0.4 && t < mv.hit + 0.4 && g.any < p.unswept.any) { p.unswept.any = g.any; p.unswept.at = t - mv.hit; }
          }
          if (you.aimPoint && Math.abs(t - mv.hit) <= 0.5 * dt + 1e-6 && mv.target !== 'leg') {
            const dir = V().subVectors(you.root.position, cpu.root.position).setY(0).normalize();
            const punch = /Hand$|ForeArm$/.test(mv.limb), at = cpu.bones[mv.target === 'head' ? 'Head' : 'Spine1'].getWorldPosition(P);
            at.addScaledVector(dir, punch ? hooks.aim.punch : hooks.aim.joint);
            if (punch && mv.target === 'head') at.y += hooks.aim.up;
            p.aimErr = you.aimPoint.distanceTo(at);
          }
          break;
        }
        case 'outcome': {
          if (ev.fighter !== 0) break;
          const p = byMove.get(ev.moveId);
          if (!p || p.outcome) break;
          Object.assign(p, { outcome: { text: ev.text, order, t: ev.t }, rangeAtHit: dist(), cpuAtOutcome: cpu.dodge ? `dodge_${cpu.dodge.dir}` : cpu.blocking ? 'guard' : cpu.check ? 'check' : cpu.counter ? 'counter' : cpu.move ? cpu.move.anim : cpu.down ? 'down' : 'none', frameAtOutcome: frameNo, cpuMoveAtOutcome: cpu.moveId, freeze: 0, punishAfter: null });
          break;
        }
        case 'hit': {
          if (ev.fighter !== 0) break;
          const p = byMove.get(ev.moveId);
          if (p) p.hit = { zone: ev.zone, box: ev.box, depth: ev.depth, dmg: ev.dmg };
          break;
        }
        case 'replaced': {
          if (ev.fighter !== 0) break;
          const p = byMove.get(ev.moveId);
          if (p && !p.cancel) p.cancel = { by: ev.by, at: ev.at, order, pastHit: ev.at >= p.mv.hit };
          break;
        }
        case 'counter':
          if (ev.against === 0) { const p = byMove.get(ev.moveId); if (p) p.counteredBy = { left: ev.left, dodge: ev.dodge, strike: ev.strike }; }
          else if (cur) cur.counter = { left: ev.left, dodge: ev.dodge, strike: ev.strike };
          break;
        case 'counter-abandoned': { if (ev.against === 0) { const p = byMove.get(ev.moveId); if (p) p.counterAbandoned = true; } break; }
        default: break;
      }
    };

    let cpuFirst = null, cpuMove0 = null; // the opponent's first strike of its own after the first press
    let release = null; // spec.holdPost: the chord's modifier keys stay down until this frame (a player holding S through a body shot)
    const step = () => {
      if (release && frameNo >= release.at) { for (const m of release.mods) send('keyup', m); release = null; }
      const prevT = you.t, prevMove = you.move;
      fight.update(dt); frameNo++;
      if (presses.length && cpuMove0 !== null && !cpuFirst && cpu.moveId !== cpuMove0 && cpu.move?.limb) cpuFirst = { anim: cpu.move.anim, at: (frameNo - 1) * dt };
      for (const p of presses) {
        if (!p.outcome || p.watch === false) continue;
        const since = frameNo - p.frameAtOutcome;
        if (since <= frames(0.15) && you.move === prevMove && you.t === prevT) p.freeze++;
        if (p.punishAfter === null && cpu.moveId !== p.cpuMoveAtOutcome && cpu.move?.limb && since <= frames(0.5)) p.punishAfter = since * dt;
        if (since > frames(0.5)) p.watch = false;
      }
    };
    const run = n => { for (let i = 0; i < n; i++) step(); };

    // ----- set up the stance and the opponent's behaviour -----
    hooks.setTrace(null);
    fight.reset();
    hooks.resetClock();
    // A planted foot keeps the spot it was first planted on, so it is planted twice: once now and again after the
    // stance has settled, or the transient of the first frames would stay in the foot for the whole trial.
    const unplant = () => { for (const f of [you, cpu]) for (const foot of Object.values(f.feet)) { foot.lock = null; foot.step = null; foot.weight = 1; foot.hasPrev = false; foot.vel.set(0, 0, 0); } };
    unplant();
    you.root.position.set(0, 0, 0); you.root.rotation.y = 0;
    cpu.root.position.set(0, 0, spec.range); cpu.root.rotation.y = Math.PI;
    hooks.setPractice(spec.behaviour === 'guarding' ? 'block' : 'still');
    run(frames(SETTLE * 0.6));
    unplant();
    run(frames(SETTLE * 0.4));
    if (spec.behaviour === 'walking_back') { hooks.setPractice('retreat'); run(frames(spec.retreatRun ?? 0.4)); }
    let riseAt = null; // 'down': the meter fills this many frames after the first press
    if (spec.behaviour === 'getting_up') {
      hooks.knockDown(cpu, you);
      cpu.down.cpuRate = 0; // the harness does the mashing, so the rise starts when it says
      while (cpu.down.t < 0.7) step();
      const mash = n => { for (let i = 0; i < n; i++) hooks.mash(cpu); };
      // (a meter of ten presses adds to just under 1 in floating point, so the last one needs a spare)
      if (spec.phase === 'down') { mash(9); riseAt = frames(0.15); }
      else { mash(11); while (cpu.down) step(); run(frames(spec.phase === 'rise' ? 0.1 : 0.5)); }
    }
    if (spec.behaviour === 'striking') { place(spec.range, 0); hooks.startMove(cpu, spec.cpuStrike); run(frames(0.05)); }
    if (spec.behaviour === 'live_ai') { cpu.think = Math.random() * (spec.thinkMax ?? 0.75); hooks.setPractice(null); }
    // the player's stance and the opponent's position are fixed by the clock below, whatever the set-up moved
    frameNo = 0;

    // ----- the presses -----
    hooks.setTrace(onTrace);
    const gapFrames = spec.gap === null ? null : frames(spec.gap);
    const pressNow = n => {
      const name = n === 1 ? spec.strike : STRIKES[spec.strike].follow, chord = STRIKES[name];
      const p = { n, want: name, frameAt: frameNo };
      if (n === 1) cpuMove0 = cpu.moveId;
      presses.push(p); cur = p;
      p.state = {
        busy: you.move ? you.move.anim : you.dodge ? 'dodge' : you.check ? 'check' : null,
        lockLeft: you.move ? Math.max(0, (you.move.dur ?? 0) + (you.whiff ?? 0) - you.t) : 0,
        stamina: you.stamina, exhausted: you.exhausted, rangeAtPress: dist(),
        cpu: cpu.down ? 'down' : cpu.move?.immune ? 'immune' : cpu.move ? cpu.move.anim : cpu.dodge ? 'dodge' : cpu.blocking ? 'guard' : cpu.locomotion ? 'walking' : 'idle',
      };
      // spec.holdPre / spec.holdPost (seconds, first press only): the modifier keys go down that long before the key and stay down that
      // long after it, as a player holding S for a body shot does. The default is the harness's: the chord on a single frame.
      const hold = n === 1 && (spec.holdPre || spec.holdPost);
      for (const m of chord.mods) send('keydown', m);
      if (hold && spec.holdPre) { run(frames(spec.holdPre)); p.frameAt = frameNo; if (n === 1) cpuMove0 = cpu.moveId; }
      send('keydown', chord.key);
      step();
      if (hold && spec.holdPost) release = { at: frameNo + frames(spec.holdPost), mods: chord.mods };
      else for (const m of chord.mods) send('keyup', m);
      send('keyup', chord.key);
      cur = null;
    };
    place(spec.range, spec.side * spec.angle * DEG);
    pressNow(1);
    let k = 1, doneAt = null;
    const last = gapFrames ?? 0;
    for (; ; k++) {
      if (gapFrames !== null && k === gapFrames) pressNow(2); else step();
      if (riseAt !== null && k === riseAt && cpu.down) hooks.mash(cpu), hooks.mash(cpu);
      if (k >= last && presses.length === (gapFrames === null ? 1 : 2) && presses.every(p => finalize(p) !== null)) {
        doneAt ??= k;
        if (k - doneAt >= frames(TAIL)) break;
      }
      if (k - last > frames(MAX_AFTER)) break;
    }
    hooks.setTrace(null);
    const rangeEnd = dist();

    // ----- one row per press -----
    return presses.map(p => {
      const c = finalize(p) ?? { result: 'UNRESOLVED', reason: p.queued ? 'buffer_pending' : 'no_outcome' };
      const row = {
        id: `${spec.id}.${p.n}`, trial: spec.id, press: p.n, strike: p.want, behaviour: spec.behaviour,
        sub: spec.behaviour === 'striking' ? spec.cpuStrike : spec.behaviour === 'getting_up' ? spec.phase : null,
        range: spec.range, angle: spec.angle, side: spec.side, gap: spec.gap, tPress: round((p.frameAt - 0) * dt - 0),
        result: c.result, reason: c.reason, pressed: p.name ?? null,
        busy: p.state.busy, lockLeft: round(p.state.lockLeft), stamina: round(p.state.stamina, 1), cpu: p.state.cpu, rangeAtPress: round(p.state.rangeAtPress),
        cooldownLeft: round(p.cooldownLeft),
      };
      if (p.started) {
        Object.assign(row, {
          limb: p.mv.limb, hitT: p.mv.hit, startDelay: round(p.startT - p.tSim), rangeAtHit: round(p.rangeAtHit), cpuAtOutcome: p.cpuAtOutcome ?? null,
          gapTarget: round(p.window.target), gapAny: round(p.window.any), gapBox: p.window.box, gapOutside: round(p.unswept.any), gapOutsideAt: round(p.unswept.at), gapLimb: round(p.limb.any), gapLimbBox: p.limb.box, aimErr: round(p.aimErr),
          freeze: p.freeze ?? null, punishAfter: round(p.punishAfter),
        });
        if (p.hit) Object.assign(row, { zone: p.hit.zone, box: p.hit.box, depth: round(p.hit.depth), dmg: round(p.hit.dmg, 2) });
        if (p.cancel) Object.assign(row, { cancelAt: round(p.cancel.at), pastHit: p.cancel.pastHit });
        if (p.counteredBy) Object.assign(row, { counterLeft: round(p.counteredBy.left), counterDodge: p.counteredBy.dodge });
      }
      if (p.n === 1 && spec.behaviour === 'live_ai') Object.assign(row, { cpuFirst: cpuFirst?.anim ?? null, cpuFirstAt: round(cpuFirst?.at) });
      row.rangeEnd = round(rangeEnd);
      if (p.queued) row.queuedBusy = p.queued.busy;
      if (p.notice) row.message = p.notice.shown ? p.notice.text : 'rate_limited';
      if (p.traded) row.traded = true;
      if (p.dropped) row.droppedAge = round(p.dropped.age);
      if (p.counter) Object.assign(row, { becameCounter: `${p.counter.dodge}+${p.counter.strike}`, becameCounterLeft: round(p.counter.left) });
      return row;
    });
  }

  // Works out a press's result once it is known (null while it is not); sets the whiff's reason first.
  function finalize(p) {
    if (p.started && p.outcome?.text === 'MISS' && !p.counteredBy && p.voided === undefined) {
      const flag = ['target_immune', 'target_down', 'target_ko'].find(f => p.flags.has(f));
      p.voided = flag ?? (p.swept.any > 0 ? (p.limb.any <= 0 ? 'limb_overlap' : Math.min(p.window.ignored, p.limb.ignored) <= 0 ? 'ignored_zone' : p.unswept.any <= 0 ? 'overlap_outside_window' : 'out_of_reach') : 'overlap_unregistered');
    }
    return classifyPress(p);
  }

  // Low-level pieces for the probes (probes.mjs): a seeded, settled stance and key chords, without the grid's bookkeeping.
  const lab = {
    get dt() { return dt; },
    frames, dist, send,
    step: (n = 1) => { for (let i = 0; i < n; i++) fight.update(dt); },
    run: seconds => { for (let i = 0; i < frames(seconds); i++) fight.update(dt); },
    // A fresh fight with both fighters facing at `range`, the opponent doing `practice` (null: the live AI).
    prepare({ seed = 1, range = 1, practice = 'still' } = {}) {
      Math.random = mulberry32(seed);
      hooks.setTrace(null);
      fight.reset(); hooks.resetClock();
      const unplant = () => { for (const f of [you, cpu]) for (const foot of Object.values(f.feet)) { foot.lock = null; foot.step = null; foot.weight = 1; foot.hasPrev = false; foot.vel.set(0, 0, 0); } };
      unplant();
      you.root.position.set(0, 0, 0); you.root.rotation.y = 0;
      cpu.root.position.set(0, 0, range); cpu.root.rotation.y = Math.PI;
      hooks.setPractice(practice === null ? 'still' : practice);
      lab.run(SETTLE * 0.6); unplant(); lab.run(SETTLE * 0.4);
      if (practice === null) { cpu.think = Math.random() * 0.75; hooks.setPractice(null); }
    },
    // Throws a strike the way a player does (its modifier keys held for one frame); returns nothing.
    chord(name, extra = []) {
      const c = STRIKES[name];
      for (const m of [...c.mods, ...extra]) send('keydown', m);
      send('keydown', c.key);
      fight.update(dt);
      for (const m of [...c.mods, ...extra]) send('keyup', m);
      send('keyup', c.key);
    },
    // Records the fight's raw trace events (and its page events) while fn runs.
    record(fn) {
      const trace = [], page = [];
      hooks.setTrace(ev => { const { att, def, mv, from, now, ...rest } = ev; if (ev.type !== 'swing' && ev.type !== 'ik') trace.push(rest); });
      const off = fight.onEvent(e => page.push({ ...e, at: trace.length }));
      try { fn({ trace, page }); } finally { hooks.setTrace(null); off(); }
      return { trace, page };
    },
  };
  return {
    fight, hooks, you, cpu, lab, runTrial, dispose: () => fight.dispose(),
    setFps(n) { fps = n; dt = 1 / n; },
  };
}
