// The small helpers every screen in src/ui builds on, in one place so a new screen does not copy them again:
//
//   el(tag, className, text)       an element, with its class and its text (set as text, never as HTML)
//   button(className, text)        a .cr-btn button that never submits a form
//   channel()                      the listeners behind one on...(cb) method of a screen
//   STATUS_WORDS                   what a connection strip calls each kind of service state
//   setText / setHidden / setAttr / setData
//                                  writers that touch the DOM only when the value really changes
//   buttonsIn(root) / closestWithClass(node, name)
//                                  the two tree walks a screen needs (every button under a node, the nearest ancestor with a class), written
//                                  over children and parentNode so they work in the tests' bare page as in a browser
//   reducedMotion()                true when the player asked for less motion, in settings or in the system
//   applyTextSize(size)            sets the page-wide text scale the type tokens in base.css follow
//
// No state lives here, and nothing here touches the page until a helper is called, so any module can import it.

/**
 * A new element. `text` is set with textContent, so it is never read as markup; leave it out to add no text.
 * @param {string} tag
 * @param {string} [className]
 * @param {string} [text]
 * @returns {HTMLElement}
 */
export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * A button in the shared .cr-btn style, with `className` after it. It is type=button so it never submits a form
 * around it; make a submit button with el() and set its type.
 * @param {string} className  more classes, e.g. 'cr-btn-primary cr-gym-fight'
 * @param {string} [text]
 * @returns {HTMLButtonElement}
 */
export function button(className, text) {
  const node = el('button', `cr-btn ${className}`, text);
  node.type = 'button';
  return node;
}

/**
 * A set of listeners behind one on...(cb) method, which hands back the function that removes the listener again.
 * emit() calls every listener that was there when it started, so a listener that removes itself (or another)
 * does not make the next one skip its turn, and one added during an emit waits for the next.
 * @returns {{ add(cb: Function): () => boolean, emit(...args: unknown[]): void, readonly size: number }}
 */
export function channel() {
  const listeners = new Set();
  return {
    add(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    // A copy, so a listener that unsubscribes itself does not skip the next one.
    emit(...args) {
      for (const listener of [...listeners]) listener(...args);
    },
    // How many listeners there are now; a screen can tell whether anything is listening before it acts.
    get size() {
      return listeners.size;
    },
  };
}

/**
 * Every button under `root`, in tree order, `root` itself included when it is one.
 * @param {HTMLElement} root
 * @returns {HTMLElement[]}
 */
export function buttonsIn(root) {
  const found = [];
  const walk = (node) => {
    if (String(node.tagName).toLowerCase() === 'button') found.push(node);
    for (const child of node.children ?? []) walk(child);
  };
  walk(root);
  return found;
}

/**
 * The nearest element from `node` upward (the node itself first) that has the class, or null.
 * @param {HTMLElement|null} node
 * @param {string} className
 * @returns {HTMLElement|null}
 */
export function closestWithClass(node, className) {
  for (let n = node; n && n.classList; n = n.parentNode) if (n.classList.contains(className)) return n;
  return null;
}

// What a connection strip calls each kind of service state. The word is always shown next to the dot, so the
// state never rests on colour alone.
export const STATUS_WORDS = Object.freeze({
  local: 'No server',
  online: 'Online',
  connecting: 'Connecting',
  offline: 'Offline',
  error: 'Not connected',
});

// Writers that touch the DOM only when the value really changes, so a render with nothing new costs a few
// comparisons and no layout.
export function setText(node, text) {
  const value = text ?? '';
  if (node.textContent !== value) node.textContent = value;
}

export function setHidden(node, hidden) {
  if (node.hidden !== Boolean(hidden)) node.hidden = Boolean(hidden);
}

// null, undefined and false remove the attribute; anything else is written as text.
export function setAttr(node, name, value) {
  if (value === null || value === undefined || value === false) {
    if (node.hasAttribute(name)) node.removeAttribute(name);
  } else if (node.getAttribute(name) !== String(value)) {
    node.setAttribute(name, String(value));
  }
}

export function setData(node, name, value) {
  if (node.dataset[name] !== value) node.dataset[name] = value;
}

/**
 * True when motion should be cut: the Reduce motion setting says on (data-reduce-motion="true" on <html>), or it
 * follows the system and the system asks for less motion. The setting says off wins over the system, as base.css does.
 * Code that moves things from script (a camera drift, a count-up, a fade timer) asks this; CSS has the same rule in base.css.
 * @returns {boolean}
 */
export function reducedMotion() {
  const setting = globalThis.document?.documentElement?.dataset?.reduceMotion;
  if (setting === 'true') return true;
  if (setting === 'false') return false;
  const query = globalThis.window?.matchMedia;
  return typeof query === 'function' && Boolean(query.call(globalThis.window, '(prefers-reduced-motion: reduce)')?.matches);
}

// The Text size setting: a name for each scale. base.css multiplies its --cr-step tokens by --cr-text-scale.
export const TEXT_SCALES = Object.freeze({ normal: 1, large: 1.2, larger: 1.4 });

/**
 * Puts the Text size setting on the page: --cr-text-scale on <html> for the type tokens, and the name as data-text-size
 * for styles that change layout at a size. An unknown name is the normal size.
 * @param {string} size  'normal', 'large' or 'larger'
 * @returns {number}  the scale that was applied
 */
export function applyTextSize(size) {
  const name = Object.hasOwn(TEXT_SCALES, size) ? size : 'normal';
  const root = globalThis.document.documentElement;
  root.style.setProperty('--cr-text-scale', String(TEXT_SCALES[name]));
  root.dataset.textSize = name;
  return TEXT_SCALES[name];
}

/**
 * A whole amount of Cage Cash with thousands separated by commas: 1250 gives '1,250'. Anything that is not a whole number
 * of at least 0 gives '' so a screen never shows a made-up figure. Written by hand so it reads the same in every browser.
 * @param {unknown} amount
 * @returns {string}
 */
export function formatCash(amount) {
  if (!Number.isInteger(amount) || amount < 0) return '';
  return String(amount).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** 'Cage Cash' with an amount in words: cashWords(300) is '300 Cage Cash'. '' for an amount that is not a whole number. */
export function cashWords(amount) {
  const text = formatCash(amount);
  return text ? `${text} Cage Cash` : '';
}
