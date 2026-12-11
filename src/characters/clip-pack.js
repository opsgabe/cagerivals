// The fight's animation clips in one file (built by tools/pack-clips.mjs): for each clip FBX, the tracks FBXLoader makes
// from it, as the same float32 times and values, so a fight downloads one file instead of 60-odd and skips parsing them,
// with exactly the same clips. A clip missing from the pack, or a pack that does not load, falls back to its FBX.
//
// File: uint32 (little-endian) header length, the header as UTF-8 JSON, padding to 4 bytes, then float32 data.
// Header: { data: byte offset of the floats, times: [[start, count]], clips: { path: { name, duration, tracks: [[name, kind, times, [start, count]]] } } }
// kind is 'q' (quaternion) or 'v' (vector); times indexes the shared time arrays (many tracks of a clip share theirs).
import * as THREE from 'three';

export const PACK_VERSION = 1;
const TRACK = { q: THREE.QuaternionKeyframeTrack, v: THREE.VectorKeyframeTrack };

// Reads a pack into path -> a function making that clip (its own arrays each time, as a fresh FBX load would).
export function readClipPack(buffer) {
  const size = new DataView(buffer).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, size)));
  if (head.version !== PACK_VERSION) throw new Error(`clip pack version ${head.version}, expected ${PACK_VERSION}`);
  const data = new Float32Array(buffer, head.data);
  const slice = ([start, count]) => data.slice(start, start + count);
  return new Map(Object.entries(head.clips).map(([path, c]) => [path, () => new THREE.AnimationClip(
    c.name, c.duration, c.tracks.map(([name, kind, t, values]) => new TRACK[kind](name, slice(head.times[t]), slice(values))),
  )]));
}

export async function loadClipPack(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status}`);
    return readClipPack(await res.arrayBuffer());
  } catch (err) {
    console.warn(`[fight] clip pack not loaded (${err.message}); loading each clip's FBX`);
    return new Map();
  }
}

// Builds a pack from path -> AnimationClip (tools/pack-clips.mjs). Only the track kinds above, with linear interpolation.
export function writeClipPack(clips) {
  const floats = [], times = [], timeIndex = new Map(), out = {};
  let length = 0;
  const put = arr => { floats.push(arr); const at = [length, arr.length]; length += arr.length; return at; };
  for (const [path, clip] of clips) {
    out[path] = {
      name: clip.name, duration: clip.duration,
      tracks: clip.tracks.map(t => {
        const kind = t instanceof THREE.QuaternionKeyframeTrack ? 'q' : t instanceof THREE.VectorKeyframeTrack ? 'v' : null;
        if (!kind || t.getInterpolation() !== THREE.InterpolateLinear) throw new Error(`${path}: ${t.name} is not a linear quaternion or vector track`);
        if (!(t.times instanceof Float32Array) || !(t.values instanceof Float32Array)) throw new Error(`${path}: ${t.name} is not float32`);
        const key = `${path}|${Array.from(t.times).join(',')}`;
        if (!timeIndex.has(key)) { timeIndex.set(key, times.length); times.push(put(t.times)); }
        return [t.name, kind, timeIndex.get(key), put(t.values)];
      }),
    };
  }
  const head = { version: PACK_VERSION, data: 0, times, clips: out };
  // The header holds its own end offset, so measure it with the final number in place (the length only grows when the digits do).
  let json;
  for (let at = 0; ; ) {
    head.data = at;
    json = new TextEncoder().encode(JSON.stringify(head));
    const need = Math.ceil((4 + json.length) / 4) * 4;
    if (need === at) break;
    at = need;
  }
  const buffer = new ArrayBuffer(head.data + length * 4);
  new DataView(buffer).setUint32(0, json.length, true);
  new Uint8Array(buffer, 4, json.length).set(json);
  const data = new Float32Array(buffer, head.data);
  let o = 0;
  for (const arr of floats) { data.set(arr, o); o += arr.length; }
  return buffer;
}
