// Pose sync for online fights (host-authoritative). The host runs the real fight and sends each fighter's pose
// about SNAP_HZ times a second; the guest only draws what it is sent, a little in the past so it can blend
// between two snapshots. Pure functions: no scene, no network (see net-transport.js for the wire).
import * as THREE from 'three';

import { INTERP_DELAY, SNAP_HZ, createSnapBuffer } from './net-buffer.js';
export { INTERP_DELAY, SNAP_HZ, createSnapBuffer };

const Q = 32767;
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion();

// [x, y, z, yaw, hipsX, hipsY, hipsZ, ...four ints per bone]
export function encodeFighter(f, keys) {
  const hips = f.bones.Hips.position;
  const out = [round(f.root.position.x), round(f.root.position.y), round(f.root.position.z), round(f.root.rotation.y), round(hips.x), round(hips.y), round(hips.z)];
  for (const k of keys) {
    const q = f.bones[k].quaternion;
    out.push(Math.round(q.x * Q), Math.round(q.y * Q), Math.round(q.z * Q), Math.round(q.w * Q));
  }
  return out;
}
const round = v => Math.round(v * 10000) / 10000;

function boneQuat(arr, i, out) {
  const o = 7 + i * 4;
  return out.set(arr[o] / Q, arr[o + 1] / Q, arr[o + 2] / Q, arr[o + 3] / Q).normalize();
}

// Pose `f` at fraction k between encoded poses a and b (b may equal a).
export function applyFighter(f, keys, a, b = a, k = 0) {
  f.root.position.set(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k);
  let dy = b[3] - a[3];
  if (dy > Math.PI) dy -= 2 * Math.PI; else if (dy < -Math.PI) dy += 2 * Math.PI;
  f.root.rotation.y = a[3] + dy * k;
  f.bones.Hips.position.set(a[4] + (b[4] - a[4]) * k, a[5] + (b[5] - a[5]) * k, a[6] + (b[6] - a[6]) * k);
  for (let i = 0; i < keys.length; i++) {
    const bone = f.bones[keys[i]];
    if (!bone) continue;
    boneQuat(a, i, q1);
    if (b !== a && k > 0) bone.quaternion.copy(q1.slerp(boneQuat(b, i, q2), k)); else bone.quaternion.copy(q1);
  }
  f.root.updateMatrixWorld(true);
}

// Key codes the guest may send. Local-only keys (camera, mute, hitboxes, practice) never leave the guest.
export const NET_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'KeyR', 'KeyF', 'KeyC', 'KeyV', 'Space', 'ShiftLeft', 'ShiftRight']);
