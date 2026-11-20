// A small stand-in for the browser, enough for the real fight module to load its fighters and run in plain
// node: window and its event hub, a fetch that reads file: URLs, images that load instantly at a fixed size,
// and a canvas whose 2d context draws nothing. Textures are looks only, so none of it changes hit registration.
// Install with installNodeEnv() before importing src/gameplay/fight.js.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { register } from 'node:module';

const IMAGE_SIZE = 64;

class FakeImage {
  constructor() { this.width = IMAGE_SIZE; this.height = IMAGE_SIZE; this.listeners = {}; this._src = ''; }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] ?? []).filter(f => f !== fn); }
  set src(v) {
    this._src = v;
    queueMicrotask(() => {
      const event = { target: this, type: 'load' };
      this.onload?.(event);
      for (const fn of this.listeners.load ?? []) fn(event);
    });
  }
  get src() { return this._src; }
}

function fakeContext(canvas) {
  const image = (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(128) });
  const own = {
    canvas,
    getImageData: (x, y, w, h) => image(w, h),
    createImageData: (w, h) => image(w, h),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    measureText: () => ({ width: 0 }),
  };
  return new Proxy(own, { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, v) => { t[k] = v; return true; } });
}

function fakeCanvas() {
  const c = { width: 300, height: 150, style: {}, addEventListener() {}, removeEventListener() {} };
  const ctx = fakeContext(c);
  c.getContext = () => ctx;
  return c;
}

export function installNodeEnv() {
  if (globalThis.__strikeHarnessEnv) return;
  globalThis.__strikeHarnessEnv = true;
  register('./three-hooks.mjs', import.meta.url);

  // window is the global object; its event methods are the ones fight.js uses for the keyboard.
  const hub = new EventTarget();
  globalThis.window = globalThis;
  globalThis.addEventListener = (t, fn, o) => hub.addEventListener(t, fn, o);
  globalThis.removeEventListener = (t, fn, o) => hub.removeEventListener(t, fn, o);
  globalThis.dispatchEvent = e => hub.dispatchEvent(e);
  globalThis.innerWidth = 1280; globalThis.innerHeight = 720; globalThis.devicePixelRatio = 1;
  globalThis.ProgressEvent ??= class ProgressEvent extends Event { constructor(type, init = {}) { super(type); Object.assign(this, init); } };
  globalThis.Image = FakeImage;
  globalThis.document = {
    createElement: tag => (tag === 'canvas' ? fakeCanvas() : new FakeImage()),
    createElementNS: (ns, tag) => (tag === 'canvas' ? fakeCanvas() : new FakeImage()),
  };

  // fetch reads file: URLs from disk (the assets are loaded by URL relative to the modules).
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url;
    if (!url.startsWith('file:')) return realFetch(input, init);
    try {
      return new Response(await readFile(fileURLToPath(url)), { status: 200 });
    } catch {
      return new Response(null, { status: 404, statusText: 'Not Found' });
    }
  };
}
