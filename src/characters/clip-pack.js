// Animation clip pack: many clips in one small download instead of one FBX file per clip.
//
// The pack is two files made by tools/bake-clips.html from the FBX clips:
//   <name>.json  the header: per clip its source path, duration and tracks
//   <name>.bin   gzip-compressed data: Float32 times and positions, then Int16 rotations
// Only the tracks the fight uses are kept: every bone rotation, and the hips position.
// Rotations are stored as 16-bit numbers (largest error measured: 0.06 degrees), everything else as 32-bit floats.

import * as THREE from 'three';

const Q = 32767;
const isHipsPosition = (name) => /Hips\.position$/.test(name);

// clips: { key: { source, clip: THREE.AnimationClip } } → { json, bin (Uint8Array, gzip) }
export async function encodeClipPack(clips) {
  const floats = [];
  const shorts = [];
  const head = { version: 1, clips: {} };
  for (const [key, { source, clip }] of Object.entries(clips)) {
    const tracks = [];
    const timesAt = new Map(); // identical time arrays are stored once per clip
    for (const original of clip.tracks) {
      const rotation = original.name.endsWith('.quaternion');
      if (!rotation && !isHipsPosition(original.name)) continue;
      const track = original.clone().optimize(); // drops keys equal to both neighbours (no visible change)
      const id = `${track.times.length}:${track.times.join(',')}`;
      let t = timesAt.get(id);
      if (t === undefined) {
        t = floats.length;
        timesAt.set(id, t);
        floats.push(...track.times);
      }
      const entry = { name: track.name, n: track.times.length, t };
      if (rotation) {
        entry.q = shorts.length;
        for (const v of track.values) shorts.push(Math.round(THREE.MathUtils.clamp(v, -1, 1) * Q));
      } else {
        entry.v = floats.length;
        floats.push(...track.values);
      }
      tracks.push(entry);
    }
    head.clips[key] = { source, name: clip.name, duration: clip.duration, tracks };
  }
  head.floats = floats.length;
  head.shorts = shorts.length;
  const raw = new Uint8Array(floats.length * 4 + shorts.length * 2);
  new Float32Array(raw.buffer, 0, floats.length).set(floats);
  new Int16Array(raw.buffer, floats.length * 4, shorts.length).set(shorts);
  const bin = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  return { json: JSON.stringify(head), bin };
}

// Loads a pack. Returns { key: { source, clip } }, or null if the pack is missing or the browser cannot unzip it.
export async function loadClipPack(baseUrl) {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    const [head, zipped] = await Promise.all([
      fetch(`${baseUrl}.json`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.statusText)))),
      fetch(`${baseUrl}.bin`).then((r) => (r.ok ? r.body : Promise.reject(new Error(r.statusText)))),
    ]);
    const raw = await new Response(zipped.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    const floats = new Float32Array(raw, 0, head.floats);
    const shorts = new Int16Array(raw, head.floats * 4, head.shorts);
    const out = {};
    for (const [key, c] of Object.entries(head.clips)) {
      const tracks = c.tracks.map((tr) => {
        const times = floats.slice(tr.t, tr.t + tr.n);
        if (tr.q === undefined) return new THREE.VectorKeyframeTrack(tr.name, times, floats.slice(tr.v, tr.v + tr.n * 3));
        const values = new Float32Array(tr.n * 4);
        for (let i = 0; i < values.length; i += 4) {
          const x = shorts[tr.q + i] / Q, y = shorts[tr.q + i + 1] / Q, z = shorts[tr.q + i + 2] / Q, w = shorts[tr.q + i + 3] / Q;
          const len = Math.hypot(x, y, z, w) || 1;
          values[i] = x / len; values[i + 1] = y / len; values[i + 2] = z / len; values[i + 3] = w / len;
        }
        return new THREE.QuaternionKeyframeTrack(tr.name, times, values);
      });
      out[key] = { source: c.source, clip: new THREE.AnimationClip(c.name, c.duration, tracks) };
    }
    return out;
  } catch (err) {
    console.warn('[clips] pack not used, loading FBX files instead:', err.message);
    return null;
  }
}
