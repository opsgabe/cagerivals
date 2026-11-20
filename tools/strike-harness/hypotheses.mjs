// Evidence for the 18 audit hypotheses (scratchpad strike-audit.md), computed from harness rows and probe results.
// It prints numbers, not verdicts: a person reads them and marks each hypothesis confirmed, refuted or unmeasurable.
const sum = a => a.reduce((x, y) => x + y, 0);
const mean = a => (a.length ? sum(a) / a.length : NaN);
const median = a => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const pct = (a, b) => (b ? `${(100 * a / b).toFixed(1)}%` : 'n/a');
const f2 = (v, n = 3) => (Number.isFinite(v) ? v.toFixed(n) : 'n/a');
const keyOf = strike => ({ jab: 'Q', bodyJab: 'Q', hook: 'Q', leadElbow: 'Q', cross: 'E', bodyCross: 'E', rearHook: 'E', rearElbow: 'E', uppercut: 'R', bodyHook: 'R', overhand: 'R', knee: 'R' }[strike] ?? 'F');
const KICKS = ['bodyKick', 'headKick', 'thighKick', 'calfKick', 'frontKick', 'spinKick'];
const FIRST_FRAME = 1 / 60;

export function evidence(rows, probes = []) {
  const probe = id => probes.find(p => p.id === id);
  const out = [];
  const add = (hyp, claim, lines) => out.push({ hyp, claim, lines });
  const trials = new Map();
  for (const r of rows) { if (!trials.has(r.trial)) trials.set(r.trial, {}); trials.get(r.trial)[r.press] = r; }
  const first = rows.filter(r => r.press === 1), second = rows.filter(r => r.press === 2);
  const contacted = r => r.result === 'LANDED' || r.result === 'GRAZE' || r.result === 'BLOCKED';

  // 1. Buffer expiry
  {
    const lost = second.filter(r => r.reason === 'buffer_expired');
    const lines = [`second presses: ${second.length}; lost because the buffer expired: ${lost.length} (${pct(lost.length, second.length)}); all NO_START rows: ${rows.filter(r => r.result === 'NO_START').length}`];
    for (const gap of [0.05, 0.1, 0.15, 0.25, 0.4]) {
      const g = second.filter(r => r.gap === gap);
      const after = res => g.filter(r => res.includes(trials.get(r.trial)[1].result));
      const a = after(['LANDED', 'GRAZE', 'BLOCKED']), w = after(['WHIFF']);
      lines.push(`gap ${gap} s: lost ${pct(g.filter(r => r.reason === 'buffer_expired').length, g.length)} of ${g.length}; after a contact ${pct(a.filter(r => r.reason === 'buffer_expired').length, a.length)} of ${a.length}; after a whiff ${pct(w.filter(r => r.reason === 'buffer_expired').length, w.length)} of ${w.length}`);
    }
    const byStrike = {};
    for (const r of second) { const s = trials.get(r.trial)[1].strike; (byStrike[s] ??= []).push(r); }
    lines.push(`lost share by first strike (all gaps): ${Object.entries(byStrike).map(([s, a]) => `${s} ${pct(a.filter(r => r.reason === 'buffer_expired').length, a.length)}`).join(', ')}`);
    const late = second.filter(r => r.startDelay !== undefined && r.startDelay > 0.01 && ['LANDED', 'GRAZE', 'BLOCKED'].includes(trials.get(r.trial)[1].result)).map(r => (r.startDelay - r.lockLeft) / FIRST_FRAME);
    lines.push(`buffered presses that did start (first strike made contact, so no whiff extension): ${late.length}; they started ${f2(mean(late), 2)} frames after the lockout the press saw (median ${f2(median(late), 2)}; the audit says one frame late)`);
    add(1, 'a buffered press expires 0.25 s after it was made, shorter than most lockouts; updateQueued starts a frame late', lines);
  }
  // 2. Silent refusals
  {
    const r = rows.filter(x => ['cooldown', 'cooldown_after_buffer', 'stamina'].includes(x.reason));
    const lines = [`grid rows refused by cooldown or stamina: ${r.length} (${r.map(x => x.reason).filter((v, i, a) => a.indexOf(v) === i).join(', ') || 'none'}); the grid's second presses are at most 0.4 s after the first, so most never reach a cooldown`];
    lines.push(...(probe('cooldown_repress')?.evidence ?? ['probe not run']));
    add(2, 'a press refused by a cooldown or low stamina is dropped with no queue and no message', lines);
  }
  // 3. Counter conversion
  {
    const becameC = rows.filter(r => r.reason === 'became_counter');
    const lines = [`presses that became a counter instead of the strike asked for: ${becameC.length} of ${rows.length} (${pct(becameC.length, rows.length)})`];
    for (const b of ['striking', 'live_ai', 'idle', 'guarding', 'walking_back', 'getting_up']) {
      const g = first.filter(r => r.behaviour === b && 'QER'.includes(keyOf(r.strike)));
      lines.push(`${b}${b === 'striking' ? ' (the opponent is in the wind-up of a scripted strike at every range)' : ''}: ${pct(g.filter(r => r.reason === 'became_counter').length, g.length)} of ${g.length} Q/E/R first presses`);
    }
    const kicks = first.filter(r => keyOf(r.strike) === 'F' && r.behaviour === 'striking');
    lines.push(`F kicks against a striking opponent: ${kicks.filter(r => r.reason === 'became_counter').length} of ${kicks.length} became counters (the counter keys are Q, E and R only)`);
    const lefts = becameC.map(r => r.becameCounterLeft).filter(Number.isFinite);
    lines.push(`time left to the opponent's impact when the press was turned into a counter: mean ${f2(mean(lefts))} s, range ${f2(Math.min(...lefts))} to ${f2(Math.max(...lefts))} s`);
    const kinds = {};
    for (const r of becameC) kinds[r.becameCounter] = (kinds[r.becameCounter] ?? 0) + 1;
    lines.push(`the counters thrown instead: ${Object.entries(kinds).map(([k, n]) => `${k} x${n}`).join(', ')}`);
    lines.push(...(probe('cpu_behaviour')?.evidence.slice(0, 1) ?? []));
    add(3, 'Q/E/R pressed during the CPU wind-up becomes a counter and a different strike', lines);
  }
  // 4. CPU auto counter
  {
    const live = first.filter(r => r.behaviour === 'live_ai' && r.range <= 1.6 && r.press === 1);
    const counters = live.filter(r => r.result === 'COUNTERED');
    const lines = [`live AI first presses within 1.6 m: ${live.length}; voided by an opponent read: ${counters.length} (${pct(counters.length, live.length)}); COUNTER.cpuChance is 16 percent`];
    const read = live.filter(r => r.reason !== 'became_counter');
    lines.push(`among presses that actually started a strike: ${pct(counters.length, live.filter(r => r.result !== 'NO_START').length)} were voided`);
    for (const fam of ['Q', 'E', 'R', 'F']) { const g = live.filter(r => keyOf(r.strike) === fam && r.result !== 'NO_START'); lines.push(`key ${fam}: ${pct(g.filter(r => r.result === 'COUNTERED').length, g.length)} of ${g.length}`); }
    const pen = counters.filter(r => r.counterLeft !== undefined);
    lines.push(`the strike was voided with ${f2(mean(pen.map(r => r.counterLeft)))} s to impact on average; outcome logged as a miss with the 0.25 s whiff penalty`);
    lines.push(`reasons: ${[...new Set(counters.map(r => r.reason))].map(k => `${k} x${counters.filter(r => r.reason === k).length}`).join(', ') || 'none'}`);
    add(4, 'the CPU reads any strike within 1.6 m with 16 percent and the strike cannot connect', lines);
  }
  // 4b. Abandoned counter
  {
    const aband = rows.filter(r => r.reason === 'counter_abandoned');
    add('4b', 'a counter that is abandoned leaves the strike voided', [`grid rows COUNTERED:counter_abandoned: ${aband.length}`, ...(probe('counters')?.evidence ?? ['probe not run'])]);
  }
  // 5. Trades
  {
    const canc = rows.filter(r => r.result === 'CANCELLED_BY_REACTION');
    const lines = [`cancelled strikes: ${canc.length} (${pct(canc.length, rows.length)} of presses); by behaviour: ${['striking', 'live_ai', 'guarding', 'walking_back', 'idle', 'getting_up'].map(b => `${b} ${canc.filter(r => r.behaviour === b).length}`).join(', ')}`];
    const past = canc.filter(r => r.pastHit);
    lines.push(`cancelled after their own hit time had passed (so the strike had already reached the target): ${past.length} of ${canc.length}`);
    const st = first.filter(r => r.behaviour === 'striking' && r.result !== 'NO_START');
    for (const cs of ['jab', 'cross', 'hook', 'bodyKick']) {
      const g = st.filter(r => r.sub === cs);
      lines.push(`opponent throws ${cs} as you press: ${pct(g.filter(r => r.result === 'CANCELLED_BY_REACTION').length, g.length)} of ${g.length} started strikes were cancelled, ${pct(g.filter(r => r.result === 'LANDED' || r.result === 'GRAZE').length, g.length)} landed`);
    }
    const byBy = {};
    for (const r of canc) byBy[r.reason] = (byBy[r.reason] ?? 0) + 1;
    lines.push(`what replaced them: ${Object.entries(byBy).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} x${n}`).join(', ')}`);
    add(5, 'any non-arm hit on you replaces your strike with a reaction', lines);
  }
  // 6. Range, step-in, knockback
  {
    const idle = first.filter(r => r.behaviour === 'idle' && r.angle === 0 && r.gap === null && r.result !== 'NO_START');
    const lines = [];
    const reach = {};
    for (const s of [...new Set(idle.map(r => r.strike))]) {
      const hits = idle.filter(r => r.strike === s && contacted(r)).map(r => r.range);
      reach[s] = hits.length ? Math.max(...hits) : null;
    }
    lines.push(`longest root distance at which each strike touched an idle opponent: ${Object.entries(reach).map(([s, v]) => `${s} ${v ?? 'never'}`).join(', ')}`);
    const miss = idle.filter(r => r.result === 'WHIFF');
    lines.push(`idle opponent, straight on: ${pct(miss.length, idle.length)} of started strikes whiffed, ${pct(miss.filter(r => r.reason === 'out_of_reach').length, miss.length)} of those simply out of reach (no step-in)`);
    const ai = first.filter(r => r.behaviour === 'live_ai' && r.cpuFirst);
    const kicks = ai.filter(r => /Kick|spin|body/i.test(r.cpuFirst));
    const kinds = {};
    for (const r of ai) kinds[r.cpuFirst] = (kinds[r.cpuFirst] ?? 0) + 1;
    lines.push(`live AI's first strike after your press: ${ai.length} cases, kicks ${pct(kicks.length, ai.length)}; ${Object.entries(kinds).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ')}`);
    const kb = idle.filter(r => r.result === 'LANDED' && r.range >= 0.7 && r.rangeEnd !== undefined);
    lines.push(`clean hit on an idle opponent: the gap grew from the press to the end of the exchange by ${f2(mean(kb.map(r => r.rangeEnd - r.range)))} m on average (${kb.length} hits; the audit says about 0.18 m per clean hit)`);
    const jj = second.filter(r => r.result !== 'NO_START' && ['LANDED', 'GRAZE'].includes(trials.get(r.trial)[1].result) && r.behaviour === 'idle' && r.range >= 0.7);
    lines.push(`second strike of a combination after a landed first: thrown ${f2(mean(jj.map(r => r.rangeAtPress - r.range)))} m further away than the first (${jj.length} cases)`);
    lines.push(...(probe('cpu_behaviour')?.evidence.slice(1) ?? []));
    add(6, 'no range check or step-in for the player; the CPU parks at the reach of its own move; knockback of about 0.18 m', lines);
  }
  // 7. Aim commit
  {
    const body = first.filter(r => r.aimErr !== null && r.aimErr !== undefined && r.gap === null && r.limb && !/Foot|Leg/.test(r.limb) || (r.aimErr !== null && r.aimErr !== undefined && r.gap === null && /Hand|ForeArm/.test(r.limb ?? '')));
    const lines = [];
    for (const b of ['idle', 'walking_back', 'guarding', 'live_ai']) {
      const g = body.filter(r => r.behaviour === b && /Hand|ForeArm/.test(r.limb ?? ''));
      lines.push(`${b}: aim error at impact mean ${f2(mean(g.map(r => r.aimErr)) * 100, 1)} cm, share over 10 cm ${pct(g.filter(r => r.aimErr > 0.1).length, g.length)} (${g.length} punches)`);
    }
    for (const s of ['jab', 'cross', 'hook', 'uppercut']) {
      const g = body.filter(r => r.strike === s && r.behaviour === 'walking_back');
      lines.push(`walking back, ${s}: mean aim error ${f2(mean(g.map(r => r.aimErr)) * 100, 1)} cm, whiffs ${pct(g.filter(r => r.result === 'WHIFF').length, g.length)} of ${g.length}`);
    }
    const near = beh => first.filter(r => r.behaviour === beh && r.range <= 0.8 && r.angle === 0 && r.gap === null && /Hand/.test(r.limb ?? '') && r.result !== 'NO_START');
    lines.push(`punches at 0.8 m or closer, straight on, where an idle opponent is always hit: whiffed ${pct(near('idle').filter(r => r.result === 'WHIFF').length, near('idle').length)} against idle, ${pct(near('walking_back').filter(r => r.result === 'WHIFF').length, near('walking_back').length)} against an opponent walking back (${near('walking_back').length} punches)`);
    add(7, 'aim locks 0.15 s before impact, which is the first frame for a jab, so a moving target is missed', lines);
  }
  // 8. Knees and elbows
  {
    const lines = [];
    for (const s of ['knee', 'leadKnee', 'leadElbow', 'rearElbow']) {
      const g = first.filter(r => r.strike === s && r.behaviour === 'idle' && r.angle === 0 && r.gap === null && r.result !== 'NO_START');
      const byRange = [...new Set(g.map(r => r.range))].sort((a, b) => a - b).map(rg => { const x = g.find(r => r.range === rg); return `${rg}:${x.result[0]}`; }).join(' ');
      lines.push(`${s} against an idle opponent by range (L landed, G graze, B blocked, W whiff): ${byRange}`);
    }
    const all = first.filter(r => ['knee', 'leadKnee', 'leadElbow', 'rearElbow'].includes(r.strike) && r.result !== 'NO_START');
    lines.push(`knees and elbows overall: ${pct(all.filter(r => r.result === 'WHIFF').length, all.length)} whiffed; at 0.7 m or closer ${pct(all.filter(r => r.range <= 0.7 && r.result === 'WHIFF').length, all.filter(r => r.range <= 0.7).length)}`);
    add(8, 'knees get no IK and elbows reach only about 0.4 m, so they always miss at normal range', lines);
  }
  // 9. Graze
  {
    const lines = [];
    const idle = first.filter(r => r.behaviour === 'idle' && r.gap === null);
    for (const s of ['jab', 'cross', 'hook', 'rearHook', 'uppercut', 'overhand', 'bodyJab', 'bodyCross', 'bodyHook']) {
      const g = idle.filter(r => r.strike === s && (r.result === 'LANDED' || r.result === 'GRAZE'));
      lines.push(`${s}: ${pct(g.filter(r => r.result === 'GRAZE').length, g.length)} of ${g.length} contacts on an idle opponent were grazes; mean depth ${f2(mean(g.map(r => r.depth)) * 100, 1)} cm`);
    }
    const hu = idle.filter(r => ['hook', 'rearHook', 'uppercut', 'overhand'].includes(r.strike) && (r.result === 'LANDED' || r.result === 'GRAZE'));
    const st = idle.filter(r => ['jab', 'cross'].includes(r.strike) && (r.result === 'LANDED' || r.result === 'GRAZE'));
    lines.push(`hooks and uppercuts: ${pct(hu.filter(r => r.result === 'GRAZE').length, hu.length)} grazes; jab and cross: ${pct(st.filter(r => r.result === 'GRAZE').length, st.length)}`);
    for (const s of ['cross', 'rearHook', 'jab']) {
      const near = idle.filter(r => r.strike === s && r.range <= 0.8 && (r.result === 'LANDED' || r.result === 'GRAZE')), far = idle.filter(r => r.strike === s && r.range > 0.8 && (r.result === 'LANDED' || r.result === 'GRAZE'));
      lines.push(`${s}: grazes ${pct(near.filter(r => r.result === 'GRAZE').length, near.length)} of ${near.length} contacts at 0.8 m or closer, ${pct(far.filter(r => r.result === 'GRAZE').length, far.length)} of ${far.length} further out`);
    }
    add(9, 'hooks and uppercuts mostly graze', lines);
  }
  // 10. Aim order
  add(10, 'the player is aimed from the opponent raw clip pose (IK order)', probe('aim_order')?.evidence ?? ['probe not run']);
  // 11. Presses while down or getting up
  {
    const g = first.filter(r => r.behaviour === 'getting_up');
    const lines = [];
    for (const ph of ['down', 'rise', 'late']) {
      const x = g.filter(r => r.sub === ph);
      lines.push(`phase ${ph}: ${x.length} presses; ${[...new Set(x.map(r => `${r.result}:${r.reason}`))].map(k => `${k} ${pct(x.filter(r => `${r.result}:${r.reason}` === k).length, x.length)}`).join(', ')}`);
    }
    const gu = first.filter(r => r.behaviour === 'guarding' && r.result === 'WHIFF');
    lines.push(`punish roll: against a guarding opponent ${pct(gu.filter(r => r.punishAfter !== null && r.punishAfter !== undefined).length, gu.length)} of ${gu.length} whiffs were punished within 0.5 s, after ${f2(mean(gu.map(r => r.punishAfter).filter(Number.isFinite)))} s on average`);
    for (const [lo, hi] of [[0.4, 0.8], [0.9, 1.1], [1.2, 1.6]]) {
      const x = gu.filter(r => r.range >= lo && r.range <= hi);
      lines.push(`guarding opponent, whiff at ${lo} to ${hi} m: ${pct(x.filter(r => Number.isFinite(r.punishAfter)).length, x.length)} of ${x.length} punished, after ${f2(mean(x.map(r => r.punishAfter).filter(Number.isFinite)))} s on average`);
    }
    lines.push(...(probe('punish_and_fps')?.evidence ?? []));
    add(11, 'presses while the CPU is down are dropped; strikes pass through its get-up; the whiff punish rolls per frame', lines);
  }
  add(12, 'while gassed every press is refused; recovery is slow', (probe('stamina')?.evidence ?? ['probe not run']).slice(0, 2));
  add(13, 'Shift is both sprint (24 stamina a second) and the hook modifier', (probe('stamina')?.evidence ?? ['probe not run']).slice(2));
  add(14, 'held direction keys change the strike, and each kick has its own cooldown', probe('key_chords')?.evidence ?? ['probe not run']);
  add(15, 'holding Q throws one jab (key repeat ignored)', probe('key_repeat')?.evidence ?? ['probe not run']);
  add(16, 'keys are ignored in the break and the held bell, and keys are cleared at round start', probe('break_keys')?.evidence ?? ['probe not run']);
  // 17. Feedback
  {
    const lines = [...(probe('feedback')?.evidence ?? ['probe not run'])];
    const fr = r => mean(r.map(x => x.freeze).filter(Number.isFinite));
    const by = res => rows.filter(r => r.result === res && r.press === 1 && Number.isFinite(r.freeze));
    lines.push(`hit-stop frames after the outcome (60 fps): LANDED ${f2(fr(by('LANDED')), 2)}, GRAZE ${f2(fr(by('GRAZE')), 2)}, BLOCKED ${f2(fr(by('BLOCKED')), 2)}, WHIFF ${f2(fr(by('WHIFF')), 2)}`);
    lines.push(`strikes cancelled after the swing sound was already scheduled: ${rows.filter(r => r.result === 'CANCELLED_BY_REACTION').length}`);
    add(17, 'the HUD never shows MISS, GUARD, GRAZE, CLEAN; guarded hits get no hit-stop; PARRY! label; swing sound is a wall-clock timeout', lines);
  }
  // 18. CPU defence
  {
    const live = first.filter(r => r.behaviour === 'live_ai' && r.result !== 'NO_START' && r.range <= 1.2);
    const lines = [];
    const dodge = live.filter(r => r.result === 'WHIFF' && /^dodge_/.test(r.cpuAtOutcome ?? ''));
    lines.push(`live AI, started strikes within 1.2 m: ${live.length}; BLOCKED ${pct(live.filter(r => r.result === 'BLOCKED').length, live.length)}, whiffed against a slip or lean ${pct(dodge.length, live.length)}, COUNTERED ${pct(live.filter(r => r.result === 'COUNTERED').length, live.length)}, landed ${pct(live.filter(r => r.result === 'LANDED').length, live.length)}`);
    const idle = first.filter(r => r.behaviour === 'idle' && r.result !== 'NO_START' && r.range <= 1.2);
    lines.push(`same range against an idle opponent: BLOCKED ${pct(idle.filter(r => r.result === 'BLOCKED').length, idle.length)}, landed ${pct(idle.filter(r => r.result === 'LANDED').length, idle.length)}`);
    const kinds = {};
    for (const r of dodge) kinds[r.cpuAtOutcome] = (kinds[r.cpuAtOutcome] ?? 0) + 1;
    lines.push(`dodges seen at the miss: ${Object.entries(kinds).map(([k, n]) => `${k} x${n}`).join(', ') || 'none'}`);
    add(18, 'the CPU defends on reaction: head shots block 35 percent, slip 12, duck 8, parry 10', lines);
  }
  return out;
}

// Causes ranked by count: every press, the isolated presses, and the second presses of the combinations.
export function rankings(rows) {
  const solo = rows.filter(r => r.press === 1 && r.gap === null), second = rows.filter(r => r.press === 2);
  const table = set => {
    const m = new Map();
    for (const r of set) { const k = `${r.result}:${r.reason}`; m.set(k, (m.get(k) ?? 0) + 1); }
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, n]) => `${String(n).padStart(6)}  ${pct(n, set.length).padStart(6)}  ${k}`);
  };
  return [['all presses', rows], ['isolated presses', solo], ['second presses', second]].map(([name, set]) => `#### ${name} (${set.length})\n${table(set).map(l => `    ${l}`).join('\n')}`).join('\n\n');
}

export function formatEvidence(list) {
  return list.map(h => `### Hypothesis ${h.hyp}: ${h.claim}\n${h.lines.map(l => `- ${l}`).join('\n')}`).join('\n\n');
}
