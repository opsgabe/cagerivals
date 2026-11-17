// All game sound, synthesized with Web Audio (no audio files): impacts, swings, footsteps, falls,
// the bell, and a crowd that reacts to the fight.
let ctx, master, crowdGain, noise;
let muted = false;

function setup() {
  if (ctx) return true;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return false;
  ctx = new AC();
  master = ctx.createGain(); master.gain.value = 0.8; master.connect(ctx.destination);
  noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  startCrowd();
  return true;
}

// Browsers only allow sound after a click or key press; call this from one.
export function unlock() { if (setup() && ctx.state === 'suspended') ctx.resume(); }
export function toggleMute() { muted = !muted; if (master) master.gain.value = muted ? 0 : 0.8; return muted; }
const ready = () => ctx && ctx.state === 'running' && !muted;

function noiseBurst({ time = ctx.currentTime, dur, type = 'lowpass', freq, freqEnd, q = 1, gain, attack = 0.002 }) {
  const src = ctx.createBufferSource(); src.buffer = noise;
  src.playbackRate.value = 0.8 + Math.random() * 0.4;
  const flt = ctx.createBiquadFilter(); flt.type = type; flt.Q.value = q;
  flt.frequency.setValueAtTime(freq, time);
  if (freqEnd) flt.frequency.exponentialRampToValueAtTime(freqEnd, time + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, time);
  g.gain.linearRampToValueAtTime(gain, time + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
  src.connect(flt).connect(g).connect(master);
  src.start(time, Math.random()); src.stop(time + dur + 0.05);
}

function tone({ time = ctx.currentTime, freq, freqEnd, dur, gain, type = 'sine' }) {
  const o = ctx.createOscillator(); o.type = type;
  o.frequency.setValueAtTime(freq, time);
  if (freqEnd) o.frequency.exponentialRampToValueAtTime(freqEnd, time + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, time);
  g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
  o.connect(g).connect(master); o.start(time); o.stop(time + dur + 0.05);
}

// A strike landing. zone: head | body | leg | arm. strength ~0..1.
export function hit(zone, strength, guarded) {
  if (!ready()) return;
  const s = Math.min(1, strength);
  if (guarded) { // glove on glove: dull pad slap
    noiseBurst({ dur: 0.07, freq: 2200, freqEnd: 600, gain: 0.25 + 0.2 * s });
    tone({ freq: 140, freqEnd: 90, dur: 0.06, gain: 0.25 });
    return;
  }
  const deep = zone === 'body' ? 1 : zone === 'leg' ? 0.8 : 0.5;
  noiseBurst({ dur: 0.06 + 0.05 * s, freq: 3500 - 1500 * deep, freqEnd: 500, gain: 0.5 + 0.5 * s }); // slap
  tone({ freq: 110 - 40 * deep, freqEnd: 45, dur: 0.12 + 0.08 * s, gain: 0.6 + 0.4 * s }); // thump
  if (s > 0.7) crowdSwell(0.5 + 0.5 * s);
}

// A fist or foot cutting the air, plus the short exhale fighters make when they throw.
export function swing(kind) {
  if (!ready()) return;
  const kick = kind === 'kick';
  noiseBurst({ dur: kick ? 0.28 : 0.18, type: 'bandpass', freq: kick ? 400 : 700, freqEnd: kick ? 1500 : 2600, q: 1.4, gain: kick ? 0.22 : 0.15, attack: 0.05 });
  noiseBurst({ dur: 0.12, type: 'highpass', freq: 3000, gain: 0.06, attack: 0.01 });
}

export function step(strength = 0.5) {
  if (!ready()) return;
  noiseBurst({ dur: 0.05, freq: 900, freqEnd: 200, gain: 0.05 + 0.06 * strength });
}

// A body hitting the canvas.
export function fall(speed) {
  if (!ready()) return;
  const s = Math.min(1, speed / 5);
  noiseBurst({ dur: 0.2 + 0.2 * s, freq: 700, freqEnd: 120, gain: 0.4 + 0.5 * s });
  tone({ freq: 80, freqEnd: 35, dur: 0.3, gain: 0.5 + 0.4 * s });
}

export function bell(rings = 1) {
  if (!ready()) return;
  for (let i = 0; i < rings; i++) {
    const t = ctx.currentTime + i * 0.35;
    for (const [mult, g] of [[1, 0.35], [2.76, 0.18], [5.4, 0.1], [8.9, 0.05]]) tone({ time: t, freq: 830 * mult, dur: 1.6 / mult ** 0.3, gain: g });
  }
}

export function whiff() { if (ready()) noiseBurst({ dur: 0.1, type: 'bandpass', freq: 1200, q: 2, gain: 0.08 }); }

// ---------- Crowd ----------
function startCrowd() {
  const src = ctx.createBufferSource(); src.buffer = noise; src.loop = true;
  const lp = ctx.createBiquadFilter(); lp.type = 'bandpass'; lp.frequency.value = 650; lp.Q.value = 0.6;
  crowdGain = ctx.createGain(); crowdGain.gain.value = 0.035;
  // Slow random movement in the murmur so it never sounds like a static hiss.
  const lfo = ctx.createOscillator(); lfo.frequency.value = 0.23;
  const lfoGain = ctx.createGain(); lfoGain.gain.value = 0.012;
  lfo.connect(lfoGain).connect(crowdGain.gain); lfo.start();
  src.connect(lp).connect(crowdGain).connect(master); src.start();
}

export function crowdSwell(amount = 1, hold = 0.6) {
  if (!ready() || !crowdGain) return;
  const t = ctx.currentTime, g = crowdGain.gain;
  g.cancelScheduledValues(t);
  g.setValueAtTime(g.value, t);
  g.linearRampToValueAtTime(0.035 + 0.16 * amount, t + 0.15);
  g.setValueAtTime(0.035 + 0.16 * amount, t + 0.15 + hold);
  g.linearRampToValueAtTime(0.035, t + 1.6 + hold);
}
