// Roving focus (src/ui/focus-nav.js): the pure rule for where a key takes the focus, and the container that applies it
// to real controls (one Tab stop, arrows move inside, hidden items skipped, Enter and Space only when asked for).

import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { fire, installFakeDom, restoreDom } from './fake-dom.mjs';

let root;
let moveIndex;
let attachRoving;

before(async () => {
  root = installFakeDom();
  ({ attachRoving, moveIndex } = await import('../../src/ui/focus-nav.js'));
});
after(() => restoreDom());

describe('moveIndex, the pure rule', () => {
  test('a row: Right and Left step and wrap, Home and End jump', () => {
    assert.equal(moveIndex(4, 0, 'ArrowRight'), 1);
    assert.equal(moveIndex(4, 3, 'ArrowRight'), 0, 'wraps forward');
    assert.equal(moveIndex(4, 0, 'ArrowLeft'), 3, 'wraps back');
    assert.equal(moveIndex(4, 2, 'Home'), 0);
    assert.equal(moveIndex(4, 1, 'End'), 3);
    assert.equal(moveIndex(4, 1, 'ArrowDown'), -1, 'a row does not use Down');
    assert.equal(moveIndex(4, 1, 'a'), -1);
  });

  test('a column answers to Up and Down only', () => {
    const column = { orientation: 'vertical' };
    assert.equal(moveIndex(3, 0, 'ArrowDown', column), 1);
    assert.equal(moveIndex(3, 0, 'ArrowUp', column), 2);
    assert.equal(moveIndex(3, 0, 'ArrowRight', column), -1);
  });

  test('a list that answers to every arrow, as a radio group does', () => {
    const both = { orientation: 'both' };
    assert.equal(moveIndex(2, 0, 'ArrowRight', both), 1);
    assert.equal(moveIndex(2, 0, 'ArrowDown', both), 1);
    assert.equal(moveIndex(2, 0, 'ArrowLeft', both), 1);
    assert.equal(moveIndex(2, 1, 'ArrowUp', both), 0);
  });

  test('no wrap stops at the ends and says so by returning the same index', () => {
    const still = { wrap: false };
    assert.equal(moveIndex(3, 2, 'ArrowRight', still), 2);
    assert.equal(moveIndex(3, 0, 'ArrowLeft', still), 0);
    assert.equal(moveIndex(3, 1, 'ArrowRight', still), 2);
  });

  test('a grid: Left and Right by one, Up and Down by a row, never off an edge', () => {
    const grid = { orientation: 'grid', columns: 3 }; // 7 items: rows of 3, 3, 1
    assert.equal(moveIndex(7, 0, 'ArrowRight', grid), 1);
    assert.equal(moveIndex(7, 2, 'ArrowRight', grid), 3, 'the end of a row goes on to the next');
    assert.equal(moveIndex(7, 0, 'ArrowDown', grid), 3);
    assert.equal(moveIndex(7, 4, 'ArrowUp', grid), 1);
    assert.equal(moveIndex(7, 1, 'ArrowUp', grid), 1, 'the top row stays');
    assert.equal(moveIndex(7, 4, 'ArrowDown', grid), 4, 'the short last row has nothing under the middle');
    assert.equal(moveIndex(7, 6, 'ArrowRight', grid), 6);
    assert.equal(moveIndex(7, 5, 'End', grid), 6);
  });

  test('focus that is nowhere yet lands on the first item, or the last when going back; an empty list answers nothing', () => {
    assert.equal(moveIndex(3, -1, 'ArrowRight'), 0);
    assert.equal(moveIndex(3, -1, 'ArrowLeft'), 2);
    assert.equal(moveIndex(3, -1, 'ArrowDown', { orientation: 'grid', columns: 2 }), 0);
    assert.equal(moveIndex(0, -1, 'ArrowRight'), -1);
    assert.equal(moveIndex(0, 0, 'Home'), -1);
  });

  test('a count of one stays put on every key it uses', () => {
    assert.equal(moveIndex(1, 0, 'ArrowRight'), 0);
    assert.equal(moveIndex(1, 0, 'End'), 0);
  });
});

describe('attachRoving, on real controls', () => {
  const make = (count = 4, options = {}) => {
    const container = document.createElement('div');
    root.append(container);
    const nodes = Array.from({ length: count }, (_, i) => {
      const node = document.createElement('button');
      node.textContent = `item ${i}`;
      container.append(node);
      return node;
    });
    const nav = attachRoving(container, { items: () => nodes, ...options });
    return { container, nodes, nav };
  };
  const key = (node, name, props = {}) => fire(node, 'keydown', { key: name, ...props });
  const stops = (nodes) => nodes.map((n) => n.tabIndex).join(',');

  test('exactly one item is in the Tab order, the first to start with', () => {
    const { nodes } = make();
    assert.equal(stops(nodes), '0,-1,-1,-1');
  });

  test('an arrow moves focus and the Tab stop with it, and prevents the page scrolling', () => {
    const { nodes } = make();
    nodes[0].focus();
    const proceed = key(nodes[0], 'ArrowRight');
    assert.equal(proceed, false, 'default prevented');
    assert.ok(document.activeElement === nodes[1]);
    assert.equal(stops(nodes), '-1,0,-1,-1');
    key(nodes[1], 'End');
    assert.ok(document.activeElement === nodes[3]);
    key(nodes[3], 'ArrowRight');
    assert.ok(document.activeElement === nodes[0], 'wraps');
    assert.equal(stops(nodes), '0,-1,-1,-1');
  });

  test('keys it does not use, and keys with a modifier, are left alone', () => {
    const { nodes } = make();
    nodes[0].focus();
    assert.equal(key(nodes[0], 'a'), true);
    assert.equal(key(nodes[0], 'ArrowRight', { ctrlKey: true }), true);
    assert.equal(key(nodes[0], 'ArrowRight', { altKey: true }), true);
    assert.ok(document.activeElement === nodes[0]);
  });

  test('a key pressed while focus is somewhere else in the page does nothing', () => {
    const { nodes, container } = make();
    const outside = document.createElement('button');
    root.append(outside);
    outside.focus();
    key(container, 'ArrowRight');
    assert.ok(document.activeElement === outside);
    assert.equal(stops(nodes), '0,-1,-1,-1');
  });

  test('hidden items are skipped, by the arrows and by the Tab stop', () => {
    const { nodes, nav } = make(4);
    nodes[1].hidden = true;
    nav.refresh();
    nodes[0].focus();
    key(nodes[0], 'ArrowRight');
    assert.ok(document.activeElement === nodes[2]);
    nodes[2].hidden = true;
    nodes[3].hidden = true;
    nav.refresh();
    assert.equal(stops([nodes[0]]), '0', 'one left, one stop');
  });

  test('when the Tab stop item disappears the first one takes over', () => {
    const { nodes, nav } = make(3);
    nodes[0].focus();
    key(nodes[0], 'ArrowRight');
    nodes[1].hidden = true;
    nav.refresh();
    assert.equal(nav.current, nodes[0]);
  });

  test('a menu (tabStop false) keeps every item out of the Tab order and still moves focus by arrows', () => {
    const { nodes } = make(3, { orientation: 'vertical', tabStop: false });
    assert.equal(stops(nodes), '-1,-1,-1');
    nodes[0].focus();
    key(nodes[0], 'ArrowDown');
    assert.ok(document.activeElement === nodes[1]);
    assert.equal(stops(nodes), '-1,-1,-1');
    key(nodes[1], 'ArrowRight');
    assert.ok(document.activeElement === nodes[1], 'a column ignores Right');
  });

  test('selected: the chosen item keeps its place in the Tab order while focus is on another', () => {
    const { nodes, nav } = make(3, { orientation: 'both', selected: (n) => n.getAttribute('aria-checked') === 'true' });
    nodes[1].setAttribute('aria-checked', 'true');
    nav.refresh();
    assert.equal(stops(nodes), '-1,0,-1', 'the chosen one, not the first');
    nodes[1].focus();
    key(nodes[1], 'ArrowDown');
    assert.ok(document.activeElement === nodes[2]);
    assert.equal(stops(nodes), '-1,0,0', 'the chosen one and the one with focus');
    nodes[2].setAttribute('aria-checked', 'true');
    nodes[1].setAttribute('aria-checked', 'false');
    nav.setCurrent(nodes[2]);
    assert.equal(stops(nodes), '-1,-1,0');
  });

  test('onActivate takes Enter and Space on an item and nothing else', () => {
    const seen = [];
    const { nodes } = make(3, { onActivate: (node) => seen.push(node.textContent) });
    nodes[2].focus();
    assert.equal(key(nodes[2], ' '), false);
    assert.equal(key(nodes[2], 'Enter'), false);
    assert.deepEqual(seen, ['item 2', 'item 2']);
    key(nodes[2], 'ArrowLeft');
    assert.deepEqual(seen, ['item 2', 'item 2']);
  });

  test('without onActivate, Enter and Space are the control own business and are not prevented', () => {
    const { nodes } = make(2);
    nodes[0].focus();
    assert.equal(key(nodes[0], 'Enter'), true);
    assert.equal(key(nodes[0], ' '), true);
  });

  test('focus that arrives some other way (a click, a script) moves the Tab stop', () => {
    const { nodes } = make(3);
    fire(nodes[2], 'focusin');
    assert.equal(stops(nodes), '-1,-1,0');
  });

  test('onMove hears every key that moved or tried to, with the item that now has focus', () => {
    const seen = [];
    const { nodes } = make(3, { onMove: (n) => seen.push(n.textContent) });
    nodes[0].focus();
    key(nodes[0], 'ArrowRight');
    key(nodes[1], 'End');
    assert.deepEqual(seen, ['item 1', 'item 2']);
  });

  test('a grid reads its column count when the key is pressed, so a layout change is followed', () => {
    let columns = 2;
    const { nodes } = make(6, { orientation: 'grid', columns: () => columns });
    nodes[0].focus();
    key(nodes[0], 'ArrowDown');
    assert.ok(document.activeElement === nodes[2]);
    columns = 3;
    key(nodes[2], 'ArrowDown');
    assert.ok(document.activeElement === nodes[5]);
  });

  test('focusCurrent puts focus on the Tab stop, and dispose stops listening', () => {
    const { nodes, nav, container } = make(3);
    nav.setCurrent(nodes[2]);
    nav.focusCurrent();
    assert.ok(document.activeElement === nodes[2]);
    nav.dispose();
    key(nodes[2], 'Home');
    assert.ok(document.activeElement === nodes[2], 'no longer moves');
    assert.ok(container);
  });

  test('an empty group has no Tab stop and no focus to give', () => {
    const container = document.createElement('div');
    root.append(container);
    const nav = attachRoving(container, { items: () => [] });
    assert.equal(nav.current, null);
    nav.focusCurrent();
    assert.equal(nav.current, null);
  });
});
