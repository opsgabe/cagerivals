// The shared UI helpers in src/ui/kit.js: el, button, channel, STATUS_WORDS and the change-only writers.

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { installFakeDom, restoreDom } from './fake-dom.mjs';

let kit;
before(async () => {
  installFakeDom();
  kit = await import('../../src/ui/kit.js');
});
after(restoreDom);

describe('el', () => {
  test('makes the tag with its class and text', () => {
    const node = kit.el('p', 'cr-a cr-b', 'Hello');
    assert.equal(node.tagName, 'p');
    assert.equal(node.className, 'cr-a cr-b');
    assert.equal(node.textContent, 'Hello');
  });

  test('no class and no text add neither', () => {
    const node = kit.el('div');
    assert.equal(node.className, '');
    assert.equal(node.textContent, '');
    assert.equal(node.children.length, 0);
  });

  test('empty text is still set, and an empty class adds no class', () => {
    const node = kit.el('span', '', '');
    assert.equal(node.className, '');
    assert.equal(node.textContent, '');
  });

  test('text is text: markup in it stays as typed', () => {
    const node = kit.el('p', '', '<img src=x onerror=alert(1)>');
    assert.equal(node.textContent, '<img src=x onerror=alert(1)>');
    assert.equal(node.children.length, 1, 'one text node, no element');
    assert.equal(node.children[0].tagName, '#text');
  });
});

describe('button', () => {
  test('is a .cr-btn button that does not submit', () => {
    const node = kit.button('cr-btn-primary cr-home-fight', 'Quick fight');
    assert.equal(node.tagName, 'button');
    assert.equal(node.className, 'cr-btn cr-btn-primary cr-home-fight');
    assert.equal(node.type, 'button');
    assert.equal(node.textContent, 'Quick fight');
  });

  test('an empty class gives plain .cr-btn, and no text leaves it empty', () => {
    const node = kit.button('');
    assert.equal(node.className, 'cr-btn');
    assert.equal(node.textContent, '');
  });

  test('empty text is kept, so a label can be added later as child elements', () => {
    const node = kit.button('x', '');
    node.append(kit.el('span', '', 'Online'));
    assert.equal(node.textContent, 'Online');
  });
});

describe('channel', () => {
  test('emit gives every listener the arguments, in the order they were added', () => {
    const c = kit.channel();
    const seen = [];
    c.add((...a) => seen.push(['one', ...a]));
    c.add((...a) => seen.push(['two', ...a]));
    c.emit('x', 2);
    assert.deepEqual(seen, [['one', 'x', 2], ['two', 'x', 2]]);
  });

  test('emit with nobody listening does nothing', () => {
    assert.doesNotThrow(() => kit.channel().emit(1, 2, 3));
  });

  test('add returns a function that removes just that listener', () => {
    const c = kit.channel();
    const seen = [];
    const off = c.add(() => seen.push('a'));
    c.add(() => seen.push('b'));
    c.emit();
    assert.equal(off(), true);
    c.emit();
    assert.deepEqual(seen, ['a', 'b', 'b']);
  });

  test('removing twice is harmless and says nothing was removed', () => {
    const c = kit.channel();
    const off = c.add(() => {});
    assert.equal(off(), true);
    assert.equal(off(), false);
    assert.equal(c.size, 0);
  });

  test('size counts the listeners now', () => {
    const c = kit.channel();
    assert.equal(c.size, 0);
    const offA = c.add(() => {});
    const offB = c.add(() => {});
    assert.equal(c.size, 2);
    offA();
    assert.equal(c.size, 1);
    offB();
    assert.equal(c.size, 0);
  });

  test('the same function added twice is one listener', () => {
    const c = kit.channel();
    let calls = 0;
    const cb = () => { calls += 1; };
    c.add(cb);
    c.add(cb);
    assert.equal(c.size, 1);
    c.emit();
    assert.equal(calls, 1);
  });

  test('size is a read-only view, not a field a caller can change', () => {
    const c = kit.channel();
    assert.throws(() => { c.size = 5; }, TypeError);
    assert.equal(c.size, 0);
  });

  test('a listener that removes itself does not make the next one skip its turn', () => {
    const c = kit.channel();
    const seen = [];
    const off = c.add(() => { seen.push('first'); off(); });
    c.add(() => seen.push('second'));
    c.add(() => seen.push('third'));
    c.emit();
    assert.deepEqual(seen, ['first', 'second', 'third']);
    c.emit();
    assert.deepEqual(seen, ['first', 'second', 'third', 'second', 'third']);
  });

  test('emit walks a copy: a listener removed by an earlier one still runs this time, not the next', () => {
    const c = kit.channel();
    const seen = [];
    let offLater;
    c.add(() => { seen.push('early'); offLater(); });
    offLater = c.add(() => seen.push('later'));
    c.emit();
    c.emit();
    assert.deepEqual(seen, ['early', 'later', 'early']);
  });

  test('a listener added during emit waits for the next emit', () => {
    const c = kit.channel();
    const seen = [];
    c.add(() => {
      seen.push('adder');
      c.add(() => seen.push('added'));
    });
    c.emit();
    assert.deepEqual(seen, ['adder']);
    c.emit();
    assert.deepEqual(seen, ['adder', 'adder', 'added']);
  });

  test('a listener that throws stops the emit, as a plain loop would', () => {
    const c = kit.channel();
    const seen = [];
    c.add(() => { throw new Error('boom'); });
    c.add(() => seen.push('after'));
    assert.throws(() => c.emit(), /boom/);
    assert.deepEqual(seen, []);
  });

  test('two channels do not share listeners', () => {
    const a = kit.channel();
    const b = kit.channel();
    let calls = 0;
    a.add(() => { calls += 1; });
    b.emit();
    assert.equal(calls, 0);
    assert.equal(b.size, 0);
  });
});

describe('STATUS_WORDS', () => {
  test('names the five kinds of service state', () => {
    assert.deepEqual({ ...kit.STATUS_WORDS }, {
      local: 'No server', online: 'Online', connecting: 'Connecting', offline: 'Offline', error: 'Not connected',
    });
  });

  test('cannot be edited by a screen', () => {
    assert.equal(Object.isFrozen(kit.STATUS_WORDS), true);
  });
});

describe('change-only writers', () => {
  // A node that counts how often its text, hidden flag, attributes and data are really written.
  function counted() {
    const node = kit.el('p');
    const writes = { text: 0, hidden: 0, attr: 0, data: 0 };
    let text = '';
    Object.defineProperty(node, 'textContent', {
      get: () => text,
      set: (v) => { text = v; writes.text += 1; },
    });
    let hidden = false;
    Object.defineProperty(node, 'hidden', {
      get: () => hidden,
      set: (v) => { hidden = v; writes.hidden += 1; },
    });
    const setAttribute = node.setAttribute.bind(node);
    node.setAttribute = (k, v) => { writes.attr += 1; setAttribute(k, v); };
    const removeAttribute = node.removeAttribute.bind(node);
    node.removeAttribute = (k) => { writes.attr += 1; removeAttribute(k); };
    node.dataset = new Proxy({}, { set(target, key, value) { writes.data += 1; target[key] = value; return true; } });
    return { node, writes };
  }

  test('setText writes only a new text, and null or undefined mean empty', () => {
    const { node, writes } = counted();
    kit.setText(node, '');
    assert.equal(writes.text, 0, 'empty over empty');
    kit.setText(node, 'a');
    kit.setText(node, 'a');
    assert.equal(writes.text, 1);
    kit.setText(node, null);
    assert.equal(node.textContent, '');
    kit.setText(node, undefined);
    assert.equal(writes.text, 2);
  });

  test('setHidden writes only a changed flag, and any falsy or truthy value is a flag', () => {
    const { node, writes } = counted();
    kit.setHidden(node, false);
    kit.setHidden(node, 0);
    assert.equal(writes.hidden, 0);
    kit.setHidden(node, 'yes');
    kit.setHidden(node, true);
    assert.equal(node.hidden, true);
    assert.equal(writes.hidden, 1);
    kit.setHidden(node, null);
    assert.equal(node.hidden, false);
    assert.equal(writes.hidden, 2);
  });

  test('setAttr sets text values, removes on null, undefined and false, and skips what is already right', () => {
    const { node, writes } = counted();
    kit.setAttr(node, 'aria-busy', null);
    assert.equal(writes.attr, 0, 'nothing to remove');
    kit.setAttr(node, 'aria-busy', 'true');
    kit.setAttr(node, 'aria-busy', 'true');
    kit.setAttr(node, 'aria-busy', true);
    assert.equal(writes.attr, 1);
    assert.equal(node.getAttribute('aria-busy'), 'true');
    kit.setAttr(node, 'aria-busy', false);
    assert.equal(node.hasAttribute('aria-busy'), false);
    kit.setAttr(node, 'aria-busy', undefined);
    assert.equal(writes.attr, 2);
    kit.setAttr(node, 'aria-valuenow', 0);
    assert.equal(node.getAttribute('aria-valuenow'), '0', 'zero is a value, not an absence');
    kit.setAttr(node, 'aria-label', '');
    assert.equal(node.getAttribute('aria-label'), '', 'an empty string is a value too');
  });

  test('setData writes only a changed value', () => {
    const { node, writes } = counted();
    kit.setData(node, 'state', 'filled');
    kit.setData(node, 'state', 'filled');
    assert.equal(writes.data, 1);
    kit.setData(node, 'state', 'empty');
    assert.equal(writes.data, 2);
    assert.equal(node.dataset.state, 'empty');
  });
});

describe('reducedMotion', () => {
  const real = { documentElement: document.documentElement, window: globalThis.window, hadWindow: 'window' in globalThis };
  const setup = (attribute, systemWants) => {
    document.documentElement = { dataset: attribute === undefined ? {} : { reduceMotion: attribute } };
    globalThis.window = { matchMedia: (query) => ({ matches: systemWants && query === '(prefers-reduced-motion: reduce)' }) };
  };
  after(() => {
    document.documentElement = real.documentElement;
    if (real.hadWindow) globalThis.window = real.window; else delete globalThis.window;
  });

  test('the setting on cuts motion whatever the system says', () => {
    setup('true', false);
    assert.equal(kit.reducedMotion(), true);
  });

  test('the setting off keeps motion even when the system asks for less', () => {
    setup('false', true);
    assert.equal(kit.reducedMotion(), false);
  });

  test('without a setting the system decides', () => {
    setup(undefined, true);
    assert.equal(kit.reducedMotion(), true);
    setup(undefined, false);
    assert.equal(kit.reducedMotion(), false);
  });

  test('a page with no matchMedia and no setting means motion is fine', () => {
    document.documentElement = { dataset: {} };
    globalThis.window = {};
    assert.equal(kit.reducedMotion(), false);
    document.documentElement = undefined;
    assert.equal(kit.reducedMotion(), false);
  });
});

describe('applyTextSize', () => {
  const real = document.documentElement;
  const page = () => {
    const props = {};
    document.documentElement = { dataset: {}, style: { setProperty: (name, value) => { props[name] = value; } } };
    return props;
  };
  after(() => { document.documentElement = real; });

  test('the three sizes are 1, 1.2 and 1.4 times the type', () => {
    assert.deepEqual({ ...kit.TEXT_SCALES }, { normal: 1, large: 1.2, larger: 1.4 });
  });

  test('puts the scale on the page for base.css and the name for layout rules, and says what it applied', () => {
    const props = page();
    assert.equal(kit.applyTextSize('larger'), 1.4);
    assert.equal(props['--cr-text-scale'], '1.4');
    assert.equal(document.documentElement.dataset.textSize, 'larger');
    assert.equal(kit.applyTextSize('large'), 1.2);
    assert.equal(props['--cr-text-scale'], '1.2');
    assert.equal(kit.applyTextSize('normal'), 1);
    assert.equal(props['--cr-text-scale'], '1');
  });

  test('a name nobody knows is the normal size, including names that are only on Object.prototype', () => {
    for (const bad of ['huge', '', undefined, null, 2, 'toString', '__proto__', 'constructor']) {
      const props = page();
      assert.equal(kit.applyTextSize(bad), 1, String(bad));
      assert.equal(props['--cr-text-scale'], '1');
      assert.equal(document.documentElement.dataset.textSize, 'normal');
    }
  });
});

describe('buttonsIn and closestWithClass', () => {
  test('buttonsIn lists every button under a node in tree order, the node itself when it is one', () => {
    const outer = kit.el('div');
    const a = kit.button('one', 'A');
    const inner = kit.el('div');
    const b = kit.button('two', 'B');
    const text = kit.el('span', '', 'not a button');
    inner.append(b, text);
    outer.append(a, inner);
    assert.deepEqual(kit.buttonsIn(outer), [a, b]);
    assert.deepEqual(kit.buttonsIn(a), [a]);
    assert.deepEqual(kit.buttonsIn(kit.el('div')), []);
  });

  test('closestWithClass finds the nearest ancestor, the node first, and null when there is none', () => {
    const outer = kit.el('div', 'row');
    const middle = kit.el('div', 'row inner');
    const leaf = kit.el('span', 'leaf');
    middle.append(leaf);
    outer.append(middle);
    assert.equal(kit.closestWithClass(leaf, 'row'), middle);
    assert.equal(kit.closestWithClass(leaf, 'leaf'), leaf);
    assert.equal(kit.closestWithClass(leaf, 'nothing'), null);
    assert.equal(kit.closestWithClass(null, 'row'), null);
  });
});

describe('formatCash and cashWords', () => {
  test('thousands are separated by commas, small amounts are left alone', () => {
    assert.equal(kit.formatCash(0), '0');
    assert.equal(kit.formatCash(40), '40');
    assert.equal(kit.formatCash(999), '999');
    assert.equal(kit.formatCash(1000), '1,000');
    assert.equal(kit.formatCash(1250), '1,250');
    assert.equal(kit.formatCash(12345678), '12,345,678');
  });

  test('anything that is not a whole number of at least 0 is no figure at all', () => {
    for (const bad of [-1, 1.5, NaN, Infinity, '100', null, undefined, {}, []]) assert.equal(kit.formatCash(bad), '', String(bad));
    assert.equal(kit.cashWords(undefined), '');
  });

  test('cashWords spells the currency out', () => {
    assert.equal(kit.cashWords(300), '300 Cage Cash');
    assert.equal(kit.cashWords(1250), '1,250 Cage Cash');
    assert.equal(kit.cashWords(0), '0 Cage Cash');
  });
});
