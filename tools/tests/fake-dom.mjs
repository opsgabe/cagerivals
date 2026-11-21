// Just enough of a page for the UI modules (src/ui/hud.js, home.js, online.js, lobby.js) to build themselves in plain
// node: elements with a class list, text, attributes, a dataset, hidden and a child tree with parents, listeners that
// bubble, focus, and the few form elements the screens use. Nothing is drawn; a test reads what the code wrote, or
// turns the whole tree into text with serializeTree() to compare it with a saved copy.
//
// Where this differs from a browser, on purpose: `children` holds every child node, text included (the HUD tests
// walk it that way); layout is not simulated (getBoundingClientRect gives a fixed box); and only the selectors a
// screen really uses are understood (closest('[attr]')).

const BOOLEAN_PROPS = { hidden: 'hidden', disabled: 'disabled', readOnly: 'readonly', noValidate: 'novalidate', selected: 'selected', checked: 'checked' };
const STRING_PROPS = {
  id: 'id', type: 'type', name: 'name', placeholder: 'placeholder', autocomplete: 'autocomplete',
  htmlFor: 'for', min: 'min', max: 'max', step: 'step', title: 'title',
};
const NUMBER_PROPS = { tabIndex: 'tabindex', maxLength: 'maxlength' };

class FakeElement {
  constructor(tag) {
    this.tagName = tag; this.children = []; this.dataset = {}; this.style = {}; this.attributes = {};
    this.parentNode = null; this.scrollTop = 0;
    this._text = ''; this._classes = new Set(); this._listeners = new Map();
    const classes = () => this._classes;
    this.classList = {
      add: (...c) => c.forEach(x => classes().add(x)),
      remove: (...c) => c.forEach(x => classes().delete(x)),
      toggle: (c, on) => { if (on ?? !classes().has(c)) classes().add(c); else classes().delete(c); return classes().has(c); },
      contains: c => classes().has(c),
    };
  }

  // The class attribute and the class list are one thing, as in a browser.
  get className() { return [...this._classes].join(' '); }
  set className(v) { this._classes = new Set(String(v).split(/\s+/).filter(Boolean)); }

  // Setting the text replaces every child with one text node (none for ''), as in a browser.
  set textContent(v) {
    if (this.tagName === '#text') { this._text = String(v); return; }
    this._detachChildren();
    if (String(v) !== '') this.append(String(v));
  }
  get textContent() { return this.tagName === '#text' ? this._text : this.children.map(c => c.textContent).join(''); }

  // ---- Tree ----
  _adopt(node) {
    if (node.parentNode) node.parentNode.children.splice(node.parentNode.children.indexOf(node), 1);
    node.parentNode = this;
  }
  _detachChildren() {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
  }
  _node(n) { return typeof n === 'string' ? Object.assign(new FakeElement('#text'), { _text: n }) : n; }
  append(...nodes) { for (const n of nodes) { const node = this._node(n); this._adopt(node); this.children.push(node); } }
  prepend(...nodes) {
    const made = nodes.map(n => this._node(n));
    for (const node of made) this._adopt(node);
    this.children.unshift(...made);
  }
  appendChild(node) { this.append(node); return node; }
  insertBefore(node, ref) {
    this._adopt(node);
    const at = ref ? this.children.indexOf(ref) : -1;
    if (at < 0) this.children.push(node); else this.children.splice(at, 0, node);
    return node;
  }
  replaceChildren(...nodes) { this._detachChildren(); this.append(...nodes); }
  remove() { this._unlink(); }
  _unlink() {
    if (!this.parentNode) return;
    this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
    this.parentNode = null;
  }
  contains(other) {
    for (let n = other; n; n = n.parentNode) if (n === this) return true;
    return false;
  }
  get isConnected() {
    let n = this;
    while (n.parentNode) n = n.parentNode;
    return n._isRoot === true;
  }
  get firstChild() { return this.children[0] ?? null; }
  // Only '[attribute]' is understood: the screens ask whether a control sits inside something hidden.
  closest(selector) {
    const match = /^\[([a-z-]+)\]$/.exec(selector);
    if (!match) throw new Error(`fake-dom: closest(${selector}) is not supported`);
    for (let n = this; n && n.tagName; n = n.parentNode) if (n.hasAttribute(match[1])) return n;
    return null;
  }

  // ---- Attributes ----
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return this.attributes[k] ?? null; }
  hasAttribute(k) { return Object.hasOwn(this.attributes, k); }
  removeAttribute(k) { delete this.attributes[k]; }
  toggleAttribute(k, force) {
    const on = force ?? !this.hasAttribute(k);
    if (on) this.attributes[k] = ''; else delete this.attributes[k];
    return on;
  }
  get spellcheck() { return this.attributes.spellcheck !== 'false'; }
  set spellcheck(v) { this.attributes.spellcheck = String(Boolean(v)); }

  // ---- Events ----
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this._listeners.get(type);
    if (list) this._listeners.set(type, list.filter(f => f !== fn));
  }
  // Runs the listeners on this element and, when the event bubbles, on every parent, unless one stops it.
  dispatchEvent(event) {
    const ev = {
      ...event, type: event.type, bubbles: Boolean(event.bubbles), target: this, defaultPrevented: false, stopped: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.stopped = true; },
    };
    for (let n = this; n && !ev.stopped; n = ev.bubbles ? n.parentNode : null) {
      ev.currentTarget = n;
      for (const fn of [...(n._listeners.get(ev.type) ?? [])]) fn(ev);
    }
    return !ev.defaultPrevented;
  }
  click() { if (!this.disabled) this.dispatchEvent({ type: 'click', bubbles: true }); }

  // ---- Focus and layout ----
  _focusable() {
    if (!this.isConnected || this.disabled) return false;
    for (let n = this; n && n.tagName; n = n.parentNode) if (n.hidden) return false;
    return true;
  }
  focus() { if (this._focusable()) globalThis.document.activeElement = this; }
  blur() { if (globalThis.document.activeElement === this) globalThis.document.activeElement = globalThis.document.body; }
  scrollIntoView() {}
  getBoundingClientRect() { return { top: 0, bottom: 100, left: 0, right: 100, width: 100, height: 100 }; }
  querySelector() { return null; }
}

for (const [prop, attr] of Object.entries(BOOLEAN_PROPS)) {
  Object.defineProperty(FakeElement.prototype, prop, {
    get() { return this.hasAttribute(attr); },
    set(v) { this.toggleAttribute(attr, Boolean(v)); },
  });
}
for (const [prop, attr] of Object.entries(STRING_PROPS)) {
  Object.defineProperty(FakeElement.prototype, prop, {
    get() { return this.attributes[attr] ?? ''; },
    set(v) { this.attributes[attr] = String(v); },
  });
}
for (const [prop, attr] of Object.entries(NUMBER_PROPS)) {
  Object.defineProperty(FakeElement.prototype, prop, {
    get() { return this.hasAttribute(attr) ? Number(this.attributes[attr]) : -1; },
    set(v) { this.attributes[attr] = String(v); },
  });
}

class FakeInput extends FakeElement {
  constructor(tag = 'input') { super(tag); this._value = ''; this.selectionStart = 0; this.selectionEnd = 0; }
  get value() { return this._value; }
  set value(v) { this._value = String(v); }
  setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; }
  select() {}
}

class FakeOption extends FakeElement {
  constructor(text = '', value) {
    super('option');
    if (text !== '') this.textContent = text;
    this.attributes.value = String(value ?? text);
  }
  get value() { return this.attributes.value; }
  set value(v) { this.attributes.value = String(v); }
}

class FakeSelect extends FakeElement {
  constructor() { super('select'); this._value = null; }
  get options() { return this.children.filter(c => c.tagName === 'option'); }
  add(option) { this.append(option); }
  get value() {
    const options = this.options;
    if (this._value !== null && options.some(o => o.value === this._value)) return this._value;
    return options[0]?.value ?? '';
  }
  set value(v) { this._value = String(v); }
}

class FakeForm extends FakeElement {
  constructor() { super('form'); }
  requestSubmit() { this.dispatchEvent({ type: 'submit', bubbles: true }); }
}

function createElement(tag) {
  switch (tag) {
    case 'input': return new FakeInput(tag);
    case 'select': return new FakeSelect();
    case 'form': return new FakeForm();
    case 'option': return new FakeOption();
    default: return new FakeElement(tag);
  }
}

// The globals installFakeDom sets, so a test file can put things back for the next one when several share a process.
const GLOBALS = ['document', 'HTMLElement', 'HTMLInputElement', 'HTMLSelectElement', 'Option'];
let previous = null;

export function restoreDom() {
  if (!previous) return;
  for (const [name, descriptor] of Object.entries(previous)) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name];
  }
  previous = null;
}

// Adds the elements the screens build to the document a test already has (the strike harness's node environment keeps
// making canvases and images for the fight); returns the page's root element, which counts as attached to the page.
export function installFakeDom() {
  if (!previous) previous = Object.fromEntries(GLOBALS.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const base = globalThis.document ?? {};
  const root = new FakeElement('div');
  root._isRoot = true;
  globalThis.document = {
    ...base,
    body: base.body ?? root,
    activeElement: root,
    createElement: tag => (tag === 'canvas' || tag === 'img' ? base.createElement?.(tag) : createElement(tag)),
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.HTMLElement = FakeElement;
  globalThis.HTMLInputElement = FakeInput;
  globalThis.HTMLSelectElement = FakeSelect;
  globalThis.Option = FakeOption;
  return root;
}

// The HUD's centre message: the element with the class cr-hud-msg-main (and the tone on its parent).
export function findByClass(root, name) {
  if (root.classList?.contains(name)) return root;
  for (const c of root.children) { const hit = findByClass(c, name); if (hit) return hit; }
  return null;
}

// Sends an event of `type` to `node` that bubbles, with `props` on it (key, ctrlKey...). Returns false when a
// listener called preventDefault.
export function fire(node, type, props = {}) {
  return node.dispatchEvent({ type, bubbles: true, ...props });
}

// ---- A tree as text ----

const kebab = name => name.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`);

// Everything a person could see or a screen reader could read, one element per line, children indented. Attributes
// come in name order (data-* from the dataset included) and the class list in the order it was written, so two runs
// of the same code give the same text. A form control's current value shows as .value; the inline style as style.
// Ids that carry a per-screen counter (cr-home-3, cr-gym-2, cr-lobby-2) are written with a # so the text does not depend on
// how many screens were built before.
export function serializeTree(node, indent = '') {
  if (node.tagName === '#text') return `${indent}${JSON.stringify(node._text)}\n`;
  const attrs = { ...node.attributes };
  for (const [k, v] of Object.entries(node.dataset)) attrs[`data-${kebab(k)}`] = String(v);
  const style = Object.entries(node.style).filter(([, v]) => v !== '' && v != null).sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${kebab(k)}:${v}`).join(';');
  if (style) attrs.style = style;
  if (node instanceof FakeInput || node instanceof FakeSelect) attrs['.value'] = node.value;
  const parts = [`<${node.tagName}`];
  if (node._classes.size > 0) parts.push(`class="${node.className}"`);
  for (const k of Object.keys(attrs).sort()) parts.push(attrs[k] === '' && k !== '.value' ? k : `${k}=${JSON.stringify(attrs[k])}`);
  const open = parts.join(' ') + '>';
  let out = `${indent}${open}`;
  const [only] = node.children;
  if (node.children.length === 0) out += `</${node.tagName}>\n`;
  else if (node.children.length === 1 && only.tagName === '#text') out += `${JSON.stringify(only._text)}</${node.tagName}>\n`;
  else {
    out += '\n';
    for (const child of node.children) out += serializeTree(child, `${indent}  `);
    out += `${indent}</${node.tagName}>\n`;
  }
  return indent === '' ? out.replace(/\b(cr-(?:home|gym|online|lobby|name))-\d+/g, '$1-#') : out;
}

// Where focus is, as a short line a snapshot can hold.
export function describeFocus() {
  const n = globalThis.document.activeElement;
  if (!n || n === globalThis.document.body) return 'focus: none';
  return `focus: ${n.tagName}${n.className ? `.${n.className.split(' ').join('.')}` : ''}`;
}
