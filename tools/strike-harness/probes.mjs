// Targeted probes for the audit hypotheses the grid cannot see by itself (cooldown re-presses, stamina, key chords,
// key repeat, the break, aim order, frame rate). Each probe runs the real fight through runner.lab and returns plain
// data: { id, hyp, title, data, evidence: [lines] }.
import { readFileSync } from 'node:fs';
import { STRIKES, mulberry32 } from './grid.mjs';

const SRC = new URL('../../src/', import.meta.url);
const fmt = (v, n = 3) => (Number.isFinite(v) ? Number(v.toFixed(n)) : v);
const OUTCOME_WORDS = /^(MISS|GUARD|GRAZE|CLEAN|COUNTER!|COUNTERED!|PARRY!|CHECKED!|FIGHT!)$/;
const mean = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);

// ---------- Hypothesis 2: a refused press leaves no message (cooldowns) ----------
const COOLDOWN_MOVES = ['overhand', 'bodyKick', 'headKick', 'thighKick', 'calfKick', 'frontKick', 'spinKick', 'knee', 'leadKnee', 'leadElbow', 'rearElbow'];
function cooldownRepress({ lab, you }) {
  const data = [];
  for (const move of COOLDOWN_MOVES) for (const variant of [{ name: 'lands', range: 0.9 }, { name: 'whiffs', range: 2.4 }]) {
    const cells = [];
    let cooldown = null, dur = null;
    for (let g = 0.1; g <= 2.9 + 1e-9; g += 0.1) {
      lab.prepare({ seed: 11, range: variant.range, practice: 'still' });
      let first = null;
      const { trace, page } = lab.record(rec => {
        lab.chord(move);
        first = { cd: you.cooldowns?.[move], t: rec.trace.find(e => e.type === 'start')?.t, dur: you.move?.dur };
        lab.step(lab.frames(g) - 1);
        lab.chord(move);
        lab.run(2.2);
      });
      const presses = trace.filter(e => e.type === 'press');
      const id = presses[1]?.id;
      const ev = trace.filter(e => e.id === id);
      const noStart = ev.find(e => e.type === 'no-start'), dropped = ev.find(e => e.type === 'queue-drop'), start = ev.find(e => e.type === 'start');
      const second = start ? (start.buffered ? 'thrown_from_buffer' : 'thrown') : noStart ? (noStart.buffered && noStart.reason === 'cooldown' ? 'cooldown_after_buffer' : noStart.reason) : dropped ? `buffer_${dropped.reason}` : 'none';
      // anything the fight said on screen after the second press, apart from the call-outs for strikes that were thrown
      const at = trace.findIndex((e, i) => e.type === 'press' && trace.slice(0, i).some(x => x.type === 'press'));
      const said = page.filter(e => e.type === 'message' && e.text && e.at >= at && !OUTCOME_WORDS.test(e.text));
      cells.push({ gap: fmt(g, 2), result: second, said: said.map(e => e.text) });
      if (cooldown === null && first?.t !== undefined) { cooldown = fmt(first.cd - first.t, 2); dur = first.dur; }
    }
    data.push({ move, variant: variant.name, dur, cooldown, cells });
  }
  const silent = data.flatMap(d => d.cells.filter(c => /^cooldown/.test(c.result)));
  const gone = data.flatMap(d => d.cells.filter(c => /^(cooldown|buffer_expired|stamina)/.test(c.result)));
  return {
    id: 'cooldown_repress', hyp: 2, title: 'Same strike pressed again, every 0.1 s from 0.1 s to 2.9 s after the first',
    data,
    evidence: [
      `${silent.length} of ${data.reduce((n, d) => n + d.cells.length, 0)} re-presses were refused by a cooldown (${silent.filter(c => c.result === 'cooldown_after_buffer').length} of them after waiting in the buffer)`,
      `${silent.filter(c => c.said.length > 0).length} of those cooldown refusals showed an on-screen message`,
      `${gone.length} re-presses were lost in total (cooldown, expired buffer or stamina)`,
    ],
  };
}

// ---------- Hypotheses 12 and 13: gassing out, and Shift as sprint and hook key ----------
function stamina({ lab, you, cpu }) {
  const run = (cap, label) => {
    lab.prepare({ seed: 5, range: 3, practice: 'still' });
    if (cap) { you.staminaCap = cap; you.stamina = cap; }
    const line = { label, cap: you.staminaCap, thrown: 0, refused: 0, gassedAt: null, notices: 0, restSeconds: null, guardSeconds: null, capAfter: null };
    const combo = ['hook', 'rearHook', 'uppercut', 'hook', 'rearHook', 'bodyHook'];
    const { trace, page } = lab.record(() => {
      let t = 0, k = 0;
      while (t < 14) { // a new press every 0.15 s: the buffer keeps the newest
        lab.chord(combo[k++ % combo.length]); lab.run(0.15 - lab.dt); t += 0.15;
        if (you.exhausted && line.gassedAt === null) line.gassedAt = fmt(t, 2);
      }
    });
    line.thrown = trace.filter(e => e.type === 'start').length;
    line.refused = trace.filter(e => e.type === 'no-start' && e.reason === 'exhausted').length;
    line.notices = page.filter(e => e.type === 'message' && e.text === 'GASSED OUT!').length;
    line.capAfter = you.staminaCap;
    // after the mash: how long until the fighter can throw again, standing still and holding the guard
    const recover = guard => {
      lab.prepare({ seed: 5, range: 3, practice: 'still' });
      you.staminaCap = line.capAfter; you.stamina = 0; you.exhausted = true;
      if (guard) lab.send('keydown', 'Space');
      let t = 0;
      while (you.exhausted && t < 30) { lab.run(0.05); t += 0.05; }
      if (guard) lab.send('keyup', 'Space');
      return you.exhausted ? null : fmt(t, 2);
    };
    line.restSeconds = recover(false); line.guardSeconds = recover(true);
    return line;
  };
  const full = run(null, 'full tank'), low = run(40, 'cap 40');
  // Shift is the sprint key and the hook key: sprint to close the distance, then hook.
  lab.prepare({ seed: 6, range: 3, practice: 'still' });
  cpu.root.position.set(0, 0, 5.8);
  const before = you.stamina;
  lab.send('keydown', 'ShiftLeft'); lab.send('keydown', 'KeyW');
  lab.run(1.5);
  const afterSprint = you.stamina, sprinting = you.sprinting;
  const rec = lab.record(() => { lab.chord('hook'); lab.run(0.3); });
  const hook = { staminaStart: fmt(before, 1), afterSprint1_5s: fmt(afterSprint, 1), sprinting, afterHook: fmt(you.stamina, 1), hookThrown: rec.trace.some(e => e.type === 'start') };
  lab.send('keyup', 'KeyW'); lab.send('keyup', 'ShiftLeft');
  return {
    id: 'stamina', hyp: '12,13', title: 'Mashing hooks and uppercuts every 0.15 s for 14 s; sprinting then hooking with Shift',
    data: { full, low, sprintThenHook: hook },
    evidence: [
      `full tank: gassed out ${full.gassedAt} s into the mash after ${full.thrown} strikes; ${full.refused} later presses were refused; ${full.notices} GASSED OUT notice(s); the cap fell to ${full.capAfter}; able to throw again ${full.restSeconds} s after stopping (standing), ${full.guardSeconds} s holding the guard`,
      `cap 40: gassed out ${low.gassedAt} s in after ${low.thrown} strikes; ${low.refused} refused presses, ${low.notices} notice(s); back in ${low.restSeconds} s standing, ${low.guardSeconds} s guarding`,
      `Shift+W sprint for 1.5 s took stamina ${hook.staminaStart} -> ${hook.afterSprint1_5s} (sprinting: ${hook.sprinting}); the Shift+Q hook then left it at ${hook.afterHook} (thrown: ${hook.hookThrown})`,
    ],
  };
}

// ---------- Hypothesis 14: held direction keys change the strike ----------
function keyChords({ lab }) {
  const held = { none: [], 'S (back)': ['KeyS'], 'W (forward)': ['KeyW'], 'A (left)': ['KeyA'], 'D (right)': ['KeyD'], Shift: ['ShiftLeft'], V: ['KeyV'] };
  const table = {};
  for (const [label, mods] of Object.entries(held)) {
    table[label] = {};
    for (const key of ['KeyQ', 'KeyE', 'KeyR', 'KeyF']) {
      lab.prepare({ seed: 3, range: 3, practice: 'still' });
      const { trace } = lab.record(() => {
        for (const m of mods) lab.send('keydown', m);
        lab.send('keydown', key); lab.step(); lab.send('keyup', key);
        for (const m of mods) lab.send('keyup', m);
      });
      table[label][key.slice(3)] = trace.find(e => e.type === 'press')?.name ?? null;
    }
  }
  // D+F twice, 1.0 s apart: the head kick lasts 0.85 s but cools down for 1.8 s.
  lab.prepare({ seed: 3, range: 3, practice: 'still' });
  const second = lab.record(() => { lab.chord('headKick'); lab.step(lab.frames(1.0) - 1); lab.chord('headKick'); lab.run(0.3); }).trace;
  const id = second.filter(e => e.type === 'press')[1]?.id;
  const result = second.filter(e => e.id === id && e.type !== 'press').map(e => e.type === 'no-start' ? `no-start:${e.reason}` : e.type);
  return {
    id: 'key_chords', hyp: 14, title: 'Which strike each key throws with another key held',
    data: { table, headKickTwice1s: result },
    evidence: [
      `S held: Q/E/R threw ${table['S (back)'].Q}/${table['S (back)'].E}/${table['S (back)'].R}; F threw ${table['S (back)'].F}`,
      `W/A/D held with F threw ${table['W (forward)'].F}/${table['A (left)'].F}/${table['D (right)'].F}; Shift with Q/E/R/F threw ${['Q', 'E', 'R', 'F'].map(k => table.Shift[k]).join('/')}`,
      `D+F pressed again 1.0 s after a head kick: ${result.join(', ')}`,
    ],
  };
}

// ---------- Hypothesis 15: key repeat ----------
function keyRepeat({ lab }) {
  lab.prepare({ seed: 2, range: 3, practice: 'still' });
  const { trace } = lab.record(() => {
    lab.send('keydown', 'KeyQ'); lab.step();
    for (let i = 0; i < 40; i++) { const e = new Event('keydown'); e.code = 'KeyQ'; e.repeat = true; e.preventDefault = () => {}; window.dispatchEvent(e); lab.step(); }
    lab.send('keyup', 'KeyQ');
  });
  const presses = trace.filter(e => e.type === 'press').length, starts = trace.filter(e => e.type === 'start').length;
  return { id: 'key_repeat', hyp: 15, title: 'Q held down: one real key-down and forty auto-repeats over 0.67 s', data: { presses, starts }, evidence: [`${presses} press and ${starts} strike thrown from 41 key-down events`] };
}

// ---------- Hypothesis 10: aim order ----------
function aimOrder({ lab, you, cpu, hooks }) {
  const side = { you: [], cpu: [] };
  for (const range of [0.8, 0.9, 1.0]) for (const name of ['jab', 'cross', 'hook']) for (const who of ['you', 'cpu']) {
    lab.prepare({ seed: 9, range, practice: 'still' });
    const att = who === 'you' ? you : cpu, def = who === 'you' ? cpu : you;
    let err = null;
    hooks.setTrace(ev => {
      if (ev.type !== 'swing' || ev.att !== att || !att.aimPoint) return;
      if (Math.abs(att.t - ev.mv.hit) > 0.5 * lab.dt + 1e-6) return;
      const dir = att.root.position.clone().sub(def.root.position).setY(0).normalize();
      const at = def.bones.Head.getWorldPosition(att.aimPoint.clone().set(0, 0, 0)); // where the aim should be: toward the attacker and up from the head
      at.addScaledVector(dir, hooks.aim.punch); at.y += hooks.aim.up;
      err = att.aimPoint.distanceTo(at);
    });
    if (who === 'you') lab.chord(name); else hooks.startMove(cpu, name);
    lab.run(0.7);
    hooks.setTrace(null);
    if (err !== null) side[who].push(err);
  }
  return {
    id: 'aim_order', hyp: 10, title: 'How far the committed aim point is from the target head at the moment of impact, still target',
    data: { you: side.you.map(v => fmt(v)), cpu: side.cpu.map(v => fmt(v)) },
    evidence: [`player aiming at a still opponent: mean error ${fmt(mean(side.you) * 100, 1)} cm over ${side.you.length} strikes; opponent aiming at a still player: ${fmt(mean(side.cpu) * 100, 1)} cm over ${side.cpu.length}`],
  };
}

// ---------- Hypothesis 4b and 4: the opponent's read counters ----------
function counters(runner) {
  const out = { runs: 0, countered: 0, abandoned: 0, read: 0, byStrike: {}, quickThinker: { runs: 0, countered: 0, abandoned: 0 } };
  const batch = (n, thinkMax, base, into) => {
    for (let i = 0; i < n; i++) {
      const strike = ['jab', 'cross', 'hook', 'uppercut', 'bodyKick', 'headKick'][i % 6];
      const spec = { id: i, key: `counter-${base}-${i}`, strike, behaviour: 'live_ai', range: 1.0 + (i % 4) * 0.1, angle: 0, gap: null, seed: base + i * 7919, side: 1, cpuStrike: 'jab', phase: 'down', thinkMax };
      for (const r of runner.runTrial(spec)) into(r);
    }
  };
  batch(400, 0.75, 1000, r => {
    out.runs++;
    const s = (out.byStrike[r.strike] ??= { n: 0, countered: 0, abandoned: 0 });
    s.n++;
    if (r.result === 'COUNTERED') { out.countered++; s.countered++; if (r.reason === 'counter_abandoned') { out.abandoned++; s.abandoned++; } else out.read++; }
  });
  // The same, with the opponent's think timer about to run out when the strike comes (which is what abandons a counter).
  batch(400, 0.25, 90000, r => {
    out.quickThinker.runs++;
    if (r.result === 'COUNTERED') { out.quickThinker.countered++; if (r.reason === 'counter_abandoned') out.quickThinker.abandoned++; }
  });
  return {
    id: 'counters', hyp: '4,4b', title: '800 presses against the live AI at 1.0-1.3 m (half with its think timer set to expire soon): how often it reads and voids the strike',
    data: out,
    evidence: [
      `${out.countered} of ${out.runs} presses were voided by an opponent read (${fmt(100 * out.countered / out.runs, 1)}%); the opponent abandoned its counter in ${out.abandoned} of them`,
      `with the think timer set to expire within 0.25 s: ${out.quickThinker.countered} of ${out.quickThinker.runs} voided, ${out.quickThinker.abandoned} of those with the counter abandoned (strike voided for nothing)`,
    ],
  };
}

// ---------- Hypothesis 11: the opponent's punish roll, and frame rate ----------
function punishAndFps(runner) {
  const out = {};
  for (const fps of [30, 60, 144]) {
    runner.setFps(fps);
    const delays = [];
    let n = 0, punished = 0;
    for (let i = 0; i < 80; i++) {
      const spec = { id: i, key: `p-${i}`, strike: 'cross', behaviour: 'guarding', range: [0.4, 0.5, 0.6, 0.7][i % 4], angle: 0, gap: null, seed: 500 + i * 31, side: 1, cpuStrike: 'jab', phase: 'down' };
      const [row] = runner.runTrial(spec);
      if (row.result !== 'WHIFF') continue;
      n++;
      if (row.punishAfter !== null) { punished++; delays.push(row.punishAfter); }
    }
    out[fps] = { whiffs: n, punished, meanDelay: fmt(mean(delays), 3) };
  }
  runner.setFps(60);
  const grid = {};
  for (const fps of [30, 60, 144]) {
    runner.setFps(fps);
    const counts = {};
    for (const strike of ['jab', 'hook', 'uppercut', 'bodyKick', 'headKick']) for (const behaviour of ['idle', 'walking_back']) for (const range of [0.6, 0.8, 1.0, 1.2, 1.4]) {
      const spec = { id: 0, key: `f-${strike}-${behaviour}-${range}`, strike, behaviour, range, angle: 0, gap: null, seed: 77, side: 1, cpuStrike: 'jab', phase: 'down' };
      const [row] = runner.runTrial(spec);
      counts[row.result] = (counts[row.result] ?? 0) + 1;
    }
    grid[fps] = counts;
  }
  runner.setFps(60);
  return {
    id: 'punish_and_fps', hyp: '11 and frame rate', title: 'Crosses at a guarding opponent from 0.4 to 0.7 m that whiff (80 tried at each frame rate), and 50 presses per frame rate',
    data: { punish: out, grid },
    evidence: [
      ...Object.entries(out).map(([fps, v]) => `${fps} fps: ${v.punished} of ${v.whiffs} whiffs were punished by the opponent's roll, after ${v.meanDelay} s on average`),
      ...Object.entries(grid).map(([fps, c]) => `${fps} fps, 50 presses: ${Object.entries(c).map(([k, n]) => `${k} ${n}`).join(', ')}`),
    ],
  };
}

// ---------- Hypotheses 3 and 6: what the live opponent does when the player stands still ----------
function cpuBehaviour({ lab, you, cpu, hooks }) {
  let frames = 0, exposed = 0, striking = 0;
  const starts = [], bands = {};
  const isLeg = mv => /Foot|Leg$/.test(mv.limb ?? '');
  for (let run = 0; run < 12; run++) {
    lab.prepare({ seed: 300 + run, range: 2.0, practice: null });
    let moveId = cpu.moveId;
    for (let i = 0; i < lab.frames(20); i++) {
      lab.step();
      you.hp = 100; you.stamina = 100; you.exhausted = false; // the player only stands there
      frames++;
      const d = lab.dist();
      const band = d < 0.7 ? '<0.7' : d < 1.0 ? '0.7-1.0' : d < 1.3 ? '1.0-1.3' : d < 1.6 ? '1.3-1.6' : '>=1.6';
      bands[band] = (bands[band] ?? 0) + 1;
      const mv = cpu.move;
      if (mv?.dmg) {
        striking++;
        if (!isLeg(mv) && mv.hit - cpu.t >= 0.06) exposed++;
        if (cpu.moveId !== moveId) { moveId = cpu.moveId; starts.push({ anim: mv.anim, range: Number(d.toFixed(2)), kick: /Foot/.test(mv.limb) }); }
      }
    }
  }
  const kicks = starts.filter(s => s.kick), byAnim = {};
  for (const s of starts) byAnim[s.anim] = (byAnim[s.anim] ?? 0) + 1;
  const mid = starts.filter(s => s.range >= 0.8);
  return {
    id: 'cpu_behaviour', hyp: '3,6', title: '12 live-AI fights of 20 s against a player who stands still',
    data: { frames, exposed, striking, bands, starts: starts.length, byAnim },
    evidence: [
      `a Q/E/R press would have become a counter in ${fmt(100 * exposed / frames, 1)}% of frames (${fmt(100 * exposed / Math.max(1, striking), 1)}% of the frames the opponent spent in a strike); the opponent was in a strike for ${fmt(100 * striking / frames, 1)}% of the time`,
      `the opponent's strikes: ${starts.length} thrown; kicks ${kicks.length} (${fmt(100 * kicks.length / Math.max(1, starts.length), 1)}%); from 0.8 m or further ${mid.length} of which ${mid.filter(s => s.kick).length} were kicks; by move ${Object.entries(byAnim).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ')}`,
      `time spent at each root distance: ${Object.entries(bands).map(([k, n]) => `${k} m ${fmt(100 * n / frames, 0)}%`).join(', ')}`,
    ],
  };
}

// ---------- Hypothesis 16: keys during the break ----------
function breakKeys({ lab, hooks, fight, you }) {
  lab.prepare({ seed: 4, range: 3, practice: 'still' });
  let phase = () => fight.getState().phase;
  const log = {};
  // Hold Shift from near the end of round 1 through the break, then press Q as round 2 starts.
  lab.run(2.5);
  lab.send('keydown', 'ShiftLeft');
  let guard = 0;
  while (phase() !== 'break' && guard++ < 2000) lab.step();
  log.phaseAfterRound1 = phase();
  const during = lab.record(() => { lab.chord('jab'); lab.run(0.3); });
  log.pressesSeenDuringBreak = during.trace.filter(e => e.type === 'press').length;
  guard = 0;
  while (phase() !== 'fight' && guard++ < 4000) lab.step();
  log.phaseAtRound2 = phase();
  lab.run(0.2);
  log.shiftStillHeld = hooks.keys.has('ShiftLeft');
  const after = lab.record(() => { lab.send('keydown', 'KeyQ'); lab.step(); lab.send('keyup', 'KeyQ'); });
  log.qAfterRound2 = after.trace.find(e => e.type === 'press')?.name ?? null;
  lab.send('keyup', 'ShiftLeft');
  return {
    id: 'break_keys', hyp: 16, title: 'Fight keys during the break, and Shift held across the round change',
    data: log,
    evidence: [
      `during the break ${log.pressesSeenDuringBreak} of 1 presses reached the strike code (the rest were dropped silently)`,
      `Shift held physically through the break: the fight still counts it held after the bell: ${log.shiftStillHeld}; Q then threw ${log.qAfterRound2} (a hook is expected with Shift)`,
    ],
  };
}

// ---------- Hypothesis 17: feedback ----------
function feedback({ lab, you, cpu, hooks }) {
  const shell = readFileSync(new URL('gameplay/fight-shell.js', SRC), 'utf8');
  const pageEvents = /PAGE_EVENTS = new Set\(\[([^\]]*)\]/s.exec(shell)?.[1].match(/'([^']+)'/g)?.map(s => s.slice(1, -1)) ?? [];
  const fightSrc = readFileSync(new URL('gameplay/fight.js', SRC), 'utf8');
  const lineOf = re => fightSrc.slice(0, fightSrc.search(re)).split('\n').length;
  const results = {};
  const wanted = { MISS: 'MISS', CLEAN: 'CLEAN', GUARD: 'GUARD', GRAZE: 'GRAZE' };
  const scan = [['still', 1.5, 'jab'], ['still', 0.8, 'jab'], ['block', 0.8, 'jab'], ['block', 0.9, 'cross'], ['block', 1.0, 'jab'], ['block', 0.8, 'hook'], ['retreat', 1.0, 'jab'], ['retreat', 0.9, 'jab'], ['retreat', 0.8, 'cross'], ['retreat', 1.1, 'cross'], ['still', 0.9, 'hook'], ['still', 1.0, 'uppercut']];
  for (const [practice, range, name] of scan) {
    if (Object.keys(wanted).every(k => results[k])) break;
    lab.prepare({ seed: 8, range, practice });
    if (practice === 'retreat') { lab.run(0.4); }
    const { trace, page } = lab.record(() => { lab.chord(name); lab.run(0.8); });
    const outcome = trace.find(e => e.type === 'outcome' && e.fighter === 0)?.text;
    if (wanted[outcome] && !results[outcome]) results[outcome] = { scenario: `${practice} ${range} m ${name}`, outcome, pageEvents: page.filter(e => e.type !== 'start').map(e => e.type === 'message' ? `message:${e.text}` : e.type), deliveredToHud: page.filter(e => pageEvents.includes(e.type)).map(e => e.type) };
  }
  // The opponent parries the player's jab: the page gets a bare 'parry' event.
  lab.prepare({ seed: 8, range: 0.8, practice: 'still' });
  const parry = lab.record(() => { lab.chord('jab'); lab.step(3); hooks.startParry(cpu); lab.run(0.4); });
  const parryEvent = (({ at, ...bare }) => bare)(parry.page.find(e => e.type === 'parry') ?? {});
  return {
    id: 'feedback', hyp: 17, title: 'What the page is told about misses, guarded shots, parries and swings',
    data: { pageEvents, results, parryEvent },
    evidence: [
      `fight-shell.js PAGE_EVENTS: ${pageEvents.join(', ')}; 'message' in it: ${pageEvents.includes('message')}`,
      ...Object.entries(results).map(([k, v]) => `${k} (${v.scenario}): events the fight emitted: ${v.pageEvents.join(', ') || 'none'}; delivered to the HUD: ${v.deliveredToHud.join(', ') || 'nothing'}`),
      parryEvent.by === undefined
        ? `CPU parry of the player's jab emits ${JSON.stringify(parryEvent)}: no field says who parried, and the HUD shows PARRY! for it`
        : `CPU parry of the player's jab emits ${JSON.stringify(parryEvent)}: by says who parried, so the HUD can show PARRIED!`,
      /setTimeout\(\(\) => sfx\.swing/.test(fightSrc)
        ? `swing sound is scheduled with setTimeout (wall clock) at fight.js line ${lineOf(/setTimeout\(\(\) => sfx\.swing/)}, not cancelled when the strike is`
        : `swing sound is played from the move's own clock (a 'sound' trace event), not a timer`,
      /if \(!guarded && contact\.zone !== 'arm'\) hitStop/.test(fightSrc)
        ? `guarded hits skip hit-stop: the hit-stop line is gated on !guarded at fight.js line ${lineOf(/if \(!guarded && contact\.zone !== 'arm'\) hitStop/)}`
        : `guarded hits freeze the frame too (HIT_STOP.guard)`,
    ],
  };
}

export const PROBES = { cooldownRepress, stamina, keyChords, keyRepeat, aimOrder, counters, punishAndFps, feedback, cpuBehaviour };
export { breakKeys };
export const RULES_FOR_BREAK = { rounds: 3, roundSeconds: 3, breakSeconds: 3 };

// Runs the probes (one fight each). `names` picks some; default all but the break probe, which needs its own fight with rules.
export function runProbes(runner, names = Object.keys(PROBES), done = () => {}) {
  const out = [];
  for (const name of names) {
    const probe = PROBES[name] ?? (name === 'breakKeys' ? breakKeys : null);
    if (!probe) throw new Error(`unknown probe ${name}`);
    const result = probe(runner);
    out.push(result);
    done(result);
  }
  return out;
}
