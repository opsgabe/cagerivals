#!/usr/bin/env node
// A simulated online fight with a bad network: the host and the guest each run the real fight in their own process, and this relay sits
// between them, delaying messages (half the round trip each way plus jitter) and dropping snapshots. The guest presses a jab key
// every two seconds; it measures how long until the jab shows on the host and on the guest, how smooth the guest's picture is, and
// whether the two agree on health when it is over.
//
//   node tools/net-sim.mjs [--rtt 80] [--jitter 15] [--loss 3] [--presses 5]       (milliseconds, percent)
//   node tools/net-sim.mjs --matrix                                                  a table of RTT x loss
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, all) => (x.startsWith('--') ? [...a, [x.slice(2), all[i + 1]?.startsWith('--') || all[i + 1] === undefined ? true : all[i + 1]]] : a), []));
const PEER = fileURLToPath(new URL('./net-sim/peer.mjs', import.meta.url));
const median = v => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] ?? NaN;
const pct = (v, p) => [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor((p / 100) * v.length))] ?? NaN;

export async function simulate({ rtt = 80, jitter = 15, loss = 3, presses = 5, quiet = false } = {}) {
  const peers = { host: fork(PEER, ['host']), guest: fork(PEER, ['guest']) };
  const frames = { host: [], guest: [] }, ready = new Set();
  const snapGaps = [], snapLog = []; let lastSnap = null, lastEvtDue = { host: 0, guest: 0 };
  const other = { host: 'guest', guest: 'host' };
  for (const [name, p] of Object.entries(peers)) {
    p.on('error', () => {}); // a message in flight when a side has stopped
    p.on('message', m => {
      const now = performance.now();
      if (m.type === 'ready') ready.add(name);
      else if (m.type === 'frame') frames[name].push({ t: now, ...m });
      else if (m.type === 'net') {
        let delay = rtt / 2 + (Math.random() * 2 - 1) * jitter;
        if (m.kind === 'snap') {
          if (name === 'host') { if (lastSnap !== null) snapGaps.push(now - lastSnap); lastSnap = now; }
          const gone = Math.random() * 100 < loss; if (name === 'host') snapLog.push({ t: now, gone });
          if (gone) return; // unreliable: gone
        } else {
          if (Math.random() * 100 < loss) delay += rtt * 1.5; // reliable: a lost packet is sent again, late
          const due = Math.max(now + delay, lastEvtDue[name]); // and in order
          lastEvtDue[name] = due; delay = due - now;
        }
        setTimeout(() => peers[other[name]].connected && peers[other[name]].send(m), Math.max(0, delay));
      }
    });
  }
  while (ready.size < 2) await new Promise(r => setTimeout(r, 50));
  await new Promise(r => setTimeout(r, 1500));

  const pressAt = [];
  for (let i = 0; i < presses; i++) {
    pressAt.push(performance.now());
    peers.guest.send({ type: 'key', code: 'KeyQ', down: true });
    await new Promise(r => setTimeout(r, 90));
    peers.guest.send({ type: 'key', code: 'KeyQ', down: false });
    await new Promise(r => setTimeout(r, 2000));
  }
  await new Promise(r => setTimeout(r, 1200));

  // How long after a press until fighters[1]'s lead hand has come out 12 cm further than it rested?
  const reach = f => Math.hypot(f.fighters[1][3] - f.fighters[1][0], f.fighters[1][5] - f.fighters[1][2]);
  const latency = side => pressAt.map(t0 => {
    const before = frames[side].filter(f => f.t > t0 - 400 && f.t <= t0).map(reach), rest = median(before);
    const hit = frames[side].find(f => f.t > t0 && reach(f) - rest > 0.12);
    return hit ? hit.t - t0 : NaN;
  });
  const host = latency('host'), guest = latency('guest');
  // Smoothness: how long the guest's picture of its own fighter stood still while the host's was moving.
  const gaps = [], gapList = []; let stillSince = null, counting = false;
  frames.guest.forEach((f, i) => {
    const prev = frames.guest[i - 1];
    const moved = prev && f.fighters[1].some((v, k) => Math.abs(v - prev.fighters[1][k]) > 1e-4);
    if (moved) { if (counting) { gaps.push(f.t - stillSince); gapList.push({ at: stillSince, len: f.t - stillSince }); } counting = true; stillSince = f.t; } else stillSince ??= f.t; // the wait for the first snapshot is not a stall
  });
  const gh = frames.host.at(-1)?.st.hp ?? [], gg = frames.guest.at(-1)?.st.hp ?? [];
  const result = {
    rtt, jitter, loss, hostMs: median(host), guestMs: median(guest), addedMs: median(guest) - median(host), worstAddedMs: Math.max(...guest.map((g, i) => g - host[i])),
    pictureGapP95: pct(gaps, 95), pictureGapMax: Math.max(...gaps, 0), snapGapMax: Math.max(...snapGaps, 0), snapsPerSecond: snapGaps.length / ((snapGaps.reduce((a, b) => a + b, 0) / 1000) || 1),
    healthAgrees: gh.length === gg.length && gh.every((v, i) => Math.abs(v - gg[i]) < 0.2), detected: guest.filter(Number.isFinite).length + '/' + presses,
  };
  for (const p of Object.values(peers)) if (p.connected) p.send({ type: 'stop' });
  if (args.debug) { const t0 = frames.guest[0]?.t ?? 0; for (const g of gapList.sort((a, b) => b.len - a.len).slice(0, 3)) console.log(`stall ${g.len.toFixed(0)} ms at +${(g.at - t0).toFixed(0)} ms: snapshots sent in it ${snapLog.filter(x => x.t >= g.at - 100 && x.t <= g.at + g.len).length}, dropped ${snapLog.filter(x => x.gone && x.t >= g.at - 100 && x.t <= g.at + g.len).length}; guest frames in it ${frames.guest.filter(f => f.t >= g.at && f.t <= g.at + g.len).length}`); }
  if (!quiet) console.log(result);
  return result;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (args.matrix) {
    const rows = [];
    for (const rtt of [20, 60, 120]) for (const loss of [0, 5]) { const r = await simulate({ rtt, loss, jitter: Math.min(20, rtt / 4), presses: 4, quiet: true }); rows.push(r); console.log(`rtt ${String(rtt).padStart(3)} ms  loss ${loss}%   jab shows on host after ${r.hostMs.toFixed(0)} ms, on guest after ${r.guestMs.toFixed(0)} ms (+${r.addedMs.toFixed(0)}, worst +${r.worstAddedMs.toFixed(0)})   picture stalls p95 ${r.pictureGapP95.toFixed(0)} ms, max ${r.pictureGapMax.toFixed(0)} ms   health agrees ${r.healthAgrees}`); }
  } else await simulate({ rtt: Number(args.rtt ?? 80), jitter: Number(args.jitter ?? 15), loss: Number(args.loss ?? 3), presses: Number(args.presses ?? 5) });
  process.exit(0);
}
