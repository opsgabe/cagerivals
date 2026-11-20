// Just enough of a page for src/ui/hud.js to build itself in plain node: elements with a class list, text, attributes,
// a dataset, hidden and child lists. Nothing is drawn; a test reads what the HUD wrote.
class FakeElement {
  constructor(tag) {
    this.tagName = tag; this.children = []; this.dataset = {}; this.style = {}; this.attributes = {};
    this.hidden = false; this.className = ''; this._text = '';
    const classes = new Set();
    this.classList = {
      add: (...c) => c.forEach(x => classes.add(x)),
      remove: (...c) => c.forEach(x => classes.delete(x)),
      toggle: (c, on) => { if (on ?? !classes.has(c)) classes.add(c); else classes.delete(c); return classes.has(c); },
      contains: c => classes.has(c),
    };
  }
  set textContent(v) { this._text = String(v); this.children = []; }
  get textContent() { return this._text + this.children.map(c => c.textContent).join(''); }
  append(...nodes) { for (const n of nodes) this.children.push(typeof n === 'string' ? Object.assign(new FakeElement('#text'), { _text: n }) : n); }
  appendChild(node) { this.children.push(node); return node; }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return this.attributes[k] ?? null; }
  addEventListener() {}
  removeEventListener() {}
  querySelector() { return null; }
}

// Adds the elements the HUD builds to the document a test already has (the strike harness's node environment keeps
// making canvases and images for the fight); returns the page's root element.
export function installFakeDom() {
  const base = globalThis.document ?? {};
  globalThis.document = {
    ...base,
    createElement: tag => (tag === 'canvas' || tag === 'img' ? base.createElement?.(tag) : new FakeElement(tag)),
    getElementById: () => null,
  };
  return new FakeElement('div');
}

// The HUD's centre message: the element with the class cr-hud-msg-main (and the tone on its parent).
export function findByClass(root, name) {
  if (root.className === name) return root;
  for (const c of root.children) { const hit = findByClass(c, name); if (hit) return hit; }
  return null;
}
