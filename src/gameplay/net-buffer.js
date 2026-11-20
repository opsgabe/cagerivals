// The guest's snapshot buffer for online fights: no scene, no network, so it runs in tests as is.
export const SNAP_HZ = 20;
export const INTERP_DELAY = 0.1; // seconds the guest draws behind the newest snapshot

// Keeps the newest snapshots and answers "what did the host's fight look like at draw time".
export function createSnapBuffer({ delay = INTERP_DELAY, max = 12 } = {}) {
  const snaps = [];
  let offset = null; // local clock minus host clock, smoothed
  return {
    get size() { return snaps.length; },
    push(snap, now) {
      const o = now - snap.ts;
      offset = offset === null ? o : offset + (Math.min(o, offset + 0.05) - offset) * 0.1; // follows the fastest packets, ignores late ones
      if (snaps.length && snap.ts <= snaps[snaps.length - 1].ts) return; // late or duplicate
      snaps.push(snap);
      if (snaps.length > max) snaps.shift();
    },
    // { a, b, k } between two snapshots, or the nearest one held (never extrapolated). null before the first.
    sample(now) {
      if (!snaps.length) return null;
      const t = now - offset - delay;
      if (t <= snaps[0].ts) return { a: snaps[0], b: snaps[0], k: 0 };
      for (let i = snaps.length - 1; i > 0; i--) {
        if (snaps[i - 1].ts <= t && t < snaps[i].ts) return { a: snaps[i - 1], b: snaps[i], k: (t - snaps[i - 1].ts) / (snaps[i].ts - snaps[i - 1].ts) };
      }
      const last = snaps[snaps.length - 1];
      return { a: last, b: last, k: 0 };
    },
    latest: () => snaps[snaps.length - 1] ?? null,
  };
}
