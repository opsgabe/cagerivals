// Module resolution hooks that point the bare imports the game uses ('three', 'three/addons/...') at the
// vendored copy under src/vendor/three, the way the page's import map does in a browser.
const VENDOR = new URL('../../src/vendor/three/', import.meta.url);

export async function resolve(specifier, context, next) {
  if (specifier === 'three') return next(new URL('three.module.js', VENDOR).href, context);
  if (specifier.startsWith('three/addons/')) return next(new URL(specifier.slice('three/addons/'.length), new URL('addons/', VENDOR)).href, context);
  return next(specifier, context);
}
