// The guest's snapshot buffer for online fights: no scene, no network, so it runs in tests as is.
export const SNAP_HZ = 30; // 33 ms between snapshots: about 85 KB/s up from the host
export const INTERP_DELAY = 0.1; // seconds the guest draws behind the newest snapshot

// Keeps the newest snapshots and answers "what did the host's fight look like at draw time".
// delay is how far behind the newest snapshot it draws. With adaptive: { hz } it uses only what the network needs: one and a fifth
// snapshot intervals plus three times the measured jitter (never above delay, so delay is the ceiling), and shows the picture that
// much sooner on a good connection.
export function createSnapBuffer({ delay = INTERP_DELAY, max = 12, adaptive = null } = {}) {
  const snaps = [];
  let offset = null; // local clock minus host clock, smoothed
  let transit = null, jitter = 0, arrivals = 0;
  const wanted = () => (adaptive && arrivals > 8 ? Math.min(delay, 1.2 / adaptive.hz + 3 * jitter) : delay);
  return {
    get size() { return snaps.length; },
    push(snap, now) {
      const o = now - snap.ts;
      if (transit !== null) jitter += (Math.abs(o - transit) - jitter) * 0.1; // how much the travel time changes from packet to packet
      transit = o; arrivals++;
      offset = offset === null ? o : offset + (Math.min(o, offset + 0.05) - offset) * 0.1; // follows the fastest packets, ignores late ones
      if (snaps.length && snap.ts <= snaps[snaps.length - 1].ts) return; // late or duplicate
      snaps.push(snap);
      if (snaps.length > max) snaps.shift();
    },
    // { a, b, k } between two snapshots, or the nearest one held (never extrapolated). null before the first.
    sample(now) {
      if (!snaps.length) return null;
      const t = now - offset - wanted();
      if (t <= snaps[0].ts) return { a: snaps[0], b: snaps[0], k: 0 };
      for (let i = snaps.length - 1; i > 0; i--) {
        if (snaps[i - 1].ts <= t && t < snaps[i].ts) return { a: snaps[i - 1], b: snaps[i], k: (t - snaps[i - 1].ts) / (snaps[i].ts - snaps[i - 1].ts) };
      }
      const last = snaps[snaps.length - 1];
      return { a: last, b: last, k: 0 };
    },
    latest: () => snaps[snaps.length - 1] ?? null,
    get delay() { return wanted(); },
  };
}
