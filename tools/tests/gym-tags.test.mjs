// What the stage says about the party's pedestals reaches the page as custom properties on the gym's root (src/shell/gym-tags.js,
// Lobby v2 D95). Only a change of a whole pixel is written, a phone clears them all, and the `no-ghost` class says when the party has a
// slot to show and no room for its pedestal.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { createTagPainter } from '../../src/shell/gym-tags.js';

function root() {
  const props = new Map();
  const classes = new Set();
  let writes = 0;
  return {
    props,
    classes,
    get writes() { return writes; },
    style: {
      setProperty: (name, value) => { writes++; props.set(name, value); },
      removeProperty: (name) => { writes++; props.delete(name); },
    },
    classList: { toggle: (name, on) => { if (on) classes.add(name); else classes.delete(name); } },
  };
}
const read = (node) => Object.fromEntries([...node.props.entries()]);

describe('the tag painter', () => {
  test('a floating report sets the four numbers, in whole pixels', () => {
    const node = root();
    createTagPainter(node)({ float: true, hero: 12.4, partner: null, ghost: { dx: 410.6, y: 380.2 }, wanted: true });
    assert.deepEqual(read(node), { '--cr-tag-hero-dx': '12', '--cr-tag-ghost-dx': '411', '--cr-tag-ghost-y': '380' });
    assert.equal(node.classes.has('no-ghost'), false);
  });

  test('a partner puts his number there and the empty pedestal\'s away', () => {
    const node = root();
    const paint = createTagPainter(node);
    paint({ float: true, hero: -405, partner: 405, ghost: null, wanted: false });
    assert.deepEqual(read(node), { '--cr-tag-hero-dx': '-405', '--cr-tag-partner-dx': '405' });
    assert.equal(node.classes.has('no-ghost'), false, 'a slot that is not wanted has no ghost to miss');
  });

  test('a slot with no room for its pedestal says so with a class, and a pedestal that comes back clears it', () => {
    const node = root();
    const paint = createTagPainter(node);
    paint({ float: true, hero: 0, partner: null, ghost: null, wanted: true });
    assert.equal(node.classes.has('no-ghost'), true);
    paint({ float: true, hero: 0, partner: null, ghost: { dx: 300, y: 400 }, wanted: true });
    assert.equal(node.classes.has('no-ghost'), false);
  });

  test('a phone (float false) and nothing at all clear every property and the class', () => {
    const node = root();
    const paint = createTagPainter(node);
    paint({ float: true, hero: 5, partner: 6, ghost: { dx: 7, y: 8 }, wanted: true });
    paint({ float: false });
    assert.deepEqual(read(node), {});
    paint({ float: true, hero: 5, partner: null, ghost: null, wanted: true });
    paint(null);
    assert.deepEqual(read(node), {});
    assert.equal(node.classes.has('no-ghost'), false);
  });

  test('a number that did not change by a whole pixel writes nothing: a steady picture costs the page nothing', () => {
    const node = root();
    const paint = createTagPainter(node);
    paint({ float: true, hero: 100.2, partner: null, ghost: { dx: 300.1, y: 400.4 }, wanted: true });
    const before = node.writes;
    paint({ float: true, hero: 100.4, partner: null, ghost: { dx: 299.9, y: 400.1 }, wanted: true });
    assert.equal(node.writes, before);
    paint({ float: true, hero: 101.4, partner: null, ghost: { dx: 299.9, y: 400.1 }, wanted: true });
    assert.ok(node.writes > before);
  });

  test('junk numbers are no numbers: a property is removed, never set to NaN', () => {
    const node = root();
    createTagPainter(node)({ float: true, hero: NaN, partner: 'x', ghost: { dx: Infinity, y: undefined }, wanted: false });
    assert.deepEqual(read(node), {});
  });
});

// With a slot to show and no room for its pedestal, the invite tag stands beside the plate on the side the free width holds it.
describe('the invite tag with no pedestal', () => {
  const SIZES = { plate: 264, tag: 192, gap: 8 };
  const report = (hero, free, extra = {}) => ({
    float: true, hero, partner: null, ghost: null, wanted: true, free, width: 1366, ...extra,
  });
  const painter = (node, measure = () => SIZES) => createTagPainter(node, { measure, now: () => 0 });

  test('right of the plate when the free width has room: the middle of the tag is half a plate, a gap and half a tag from his', () => {
    const node = root();
    painter(node)(report(-142, { left: 292, right: 1054 }));
    assert.equal(node.classes.has('no-ghost'), true);
    assert.equal(node.classes.has('no-room'), false);
    // -142 + (264 + 192) / 2 + 8 = 94; its right edge is at -142 + 132 + 8 + 192 = 190, and the free width ends at 1054 - 683 - 8 = 363.
    assert.equal(read(node)['--cr-tag-slot2-dx'], '94');
  });

  test('left of the plate when the right has none and the left has', () => {
    const node = root();
    painter(node)(report(60, { left: 100, right: 700 }));
    // right: 60 + 132 + 8 + 192 = 392 > 700 - 683 - 8 = 9. left: 60 - 132 - 8 - 192 = -272 >= 100 - 683 + 8 = -575.
    assert.equal(read(node)['--cr-tag-slot2-dx'], String(60 - 228 - 8));
    assert.equal(node.classes.has('no-room'), false);
  });

  test('no room at either side: the tag is not shown (no-room) and has no place', () => {
    const node = root();
    painter(node)(report(-142, { left: 292, right: 793 }));
    assert.equal(node.classes.has('no-ghost'), true);
    assert.equal(node.classes.has('no-room'), true);
    assert.equal(read(node)['--cr-tag-slot2-dx'], undefined);
  });

  test('a pedestal, a partner or a slot not wanted never asks for the beside place, and the sizes are measured at most twice a second', () => {
    const node = root();
    let measured = 0;
    let clock = 0;
    const paint = createTagPainter(node, { measure: () => { measured++; return SIZES; }, now: () => clock });
    paint(report(0, { left: 292, right: 1054 }, { ghost: { dx: 300, y: 400 } }));
    paint(report(0, { left: 292, right: 1054 }, { partner: 400 }));
    paint(report(0, { left: 292, right: 1054 }, { wanted: false }));
    assert.equal(measured, 0);
    paint(report(0, { left: 292, right: 1054 }));
    paint(report(1, { left: 292, right: 1054 }));
    clock = 300;
    paint(report(2, { left: 292, right: 1054 }));
    assert.equal(measured, 1, 'one reading serves a while');
    clock = 600;
    paint(report(3, { left: 292, right: 1054 }));
    assert.equal(measured, 2);
  });

  test('a page that cannot be measured keeps the last sizes it had, and with none it shows the tag where the style sheet puts it', () => {
    const node = root();
    let answer = SIZES;
    let clock = 0;
    const paint = createTagPainter(node, { measure: () => answer, now: () => clock });
    paint(report(-142, { left: 292, right: 1054 }));
    assert.equal(read(node)['--cr-tag-slot2-dx'], '94');
    answer = null;
    clock = 1000;
    paint(report(-141, { left: 292, right: 1054 }));
    assert.equal(read(node)['--cr-tag-slot2-dx'], '95', 'the old sizes, the new place');
    const bare = root();
    createTagPainter(bare, { measure: () => null, now: () => 0 })(report(-142, { left: 292, right: 1054 }));
    assert.equal(bare.classes.has('no-room'), false);
    assert.equal(read(bare)['--cr-tag-slot2-dx'], undefined);
  });
});
