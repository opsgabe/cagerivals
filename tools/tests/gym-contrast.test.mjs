// The colour rules of the Gym (spec 7.7): the design tokens are read out of src/ui/base.css and the contrast of every
// pair the gym puts text or a control on is computed with the WCAG formula, so a change to a token that breaks the
// 4.5:1 rule for text (3:1 for large text and interface parts) fails here and not in a player's eyes. The numbers in
// the spec's tables are asserted to two places.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (file) => readFileSync(new URL(`../../src/ui/${file}`, import.meta.url), 'utf8');
const base = read('base.css');
const gymCss = read('gym.css');

// --name: #rrggbb;
const token = (name) => {
  const match = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})\\b`).exec(base);
  assert.ok(match, `token ${name} is a six digit hex colour in base.css`);
  return match[1];
};
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const channel = (v) => {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
// `top` at opacity `alpha` over `under`.
const over = (top, alpha, under) => top.map((v, i) => v * alpha + under[i] * (1 - alpha));
const between = (value, low, high, what) => assert.ok(value >= low && value <= high, `${what}: ${value.toFixed(3)} is not in ${low} to ${high}`);

const BG = rgb(token('--cr-bg'));
const SURFACE = rgb(token('--cr-surface'));
const SURFACE_2 = rgb(token('--cr-surface-2'));
const TEXT = rgb(token('--cr-text'));
const DIM = rgb(token('--cr-dim'));
const GOLD = rgb(token('--cr-gold'));
const GOOD = rgb(token('--cr-good'));
const DANGER = rgb(token('--cr-danger'));
const RED = rgb(token('--cr-red'));
const BLUE = rgb(token('--cr-blue'));
const INK = rgb('#111111'); // the text on a gold fill

describe('the text tokens (the table in 7.7)', () => {
  const rows = [
    ['--cr-text', TEXT, [17.25, 16.01, 14.84]],
    ['--cr-dim', DIM, [8.51, 7.90, 7.32]],
    ['--cr-gold', GOLD, [10.36, 9.61, 8.91]],
    ['--cr-good', GOOD, [7.76, 7.20, 6.68]],
    ['--cr-danger', DANGER, [5.32, 4.94, 4.58]],
  ];
  for (const [name, color, expected] of rows) {
    test(`${name} on the page, the surface and the raised surface`, () => {
      [BG, SURFACE, SURFACE_2].forEach((under, i) => {
        const got = ratio(color, under);
        assert.ok(Math.abs(got - expected[i]) < 0.02, `${name} on column ${i}: ${got.toFixed(2)}, the spec says ${expected[i]}`);
        assert.ok(got >= 4.5, `${name} is text and needs 4.5:1, got ${got.toFixed(2)}`);
      });
    });
  }

  test('red and blue are accents only: they fail 4.5:1 as text and pass 3:1 as interface parts', () => {
    for (const [name, color] of [['red', RED], ['blue', BLUE]]) {
      for (const under of [BG, SURFACE]) {
        const got = ratio(color, under);
        assert.ok(got < 4.5, `${name} is not used as text, so it may not be sold as readable`);
        assert.ok(got >= 3, `${name} as a corner marker needs 3:1, got ${got.toFixed(2)}`);
      }
    }
  });
});

describe('pairs the table does not cover', () => {
  test('the primary button: #111 on gold is 9.77', () => {
    between(ratio(INK, GOLD), 9.75, 9.8, '#111 on gold');
  });

  test('the selected tab, the chosen mode row and the status word are text on the solid bar surface', () => {
    assert.ok(ratio(GOLD, SURFACE) >= 4.5, 'a selected tab (gold on the bar)');
    assert.ok(ratio(TEXT, SURFACE) >= 4.5, 'the status word');
    assert.ok(ratio(DIM, SURFACE) >= 4.5, 'the status line');
    assert.ok(ratio(INK, GOLD) >= 4.5, 'the chosen mode row at 844 wide has dark text on gold');
  });

  test('the name and record sit on the raised surface of the chip and on the surface of the record box', () => {
    assert.ok(ratio(TEXT, SURFACE_2) >= 4.5);
    assert.ok(ratio(DIM, SURFACE_2) >= 4.5, 'the empty name "Set name" is dim');
    assert.ok(ratio(TEXT, SURFACE) >= 4.5);
  });

  test('text on a red fill fails, so no red fill carries text', () => {
    assert.ok(ratio(TEXT, RED) < 4.5);
    for (const file of ['gym.css']) {
      assert.doesNotMatch(read(file), /background(-color)?:\s*var\(--cr-(red|blue)\)/, `${file} has no red or blue fill`);
    }
  });

  test('the button border is below 3:1 on the raised surface, so no state rests on a border alone', () => {
    // --cr-line-strong is rgba(232, 234, 240, 0.32)
    const line = over([232, 234, 240], 0.32, SURFACE_2);
    between(ratio(line, SURFACE_2), 2.5, 2.7, 'the border against the button');
  });

  test('a ring in the gold on a mid-tone warm backdrop would vanish: 1.25, which is why the gym backs what it draws on', () => {
    between(ratio(GOLD, [200, 160, 100]), 1.2, 1.3, 'gold on warm');
  });
});

describe('what sits over the 3D view has a backing (rule 3 and 7)', () => {
  const backing = /--cr-gym-backing:\s*rgba\(var\(--cr-shade-rgb\),\s*([0-9.]+)\)/.exec(gymCss);

  test('the gym backing is a scrim of at least 0.88', () => {
    assert.ok(backing, '--cr-gym-backing is a scrim made from --cr-shade-rgb');
    assert.ok(Number(backing[1]) >= 0.88, `opacity ${backing[1]}`);
  });

  test('with that backing over pure white the text tokens still pass: 13.4, 6.6, 8.0 and 6.0', () => {
    const shade = base.match(/--cr-shade-rgb:\s*(\d+),\s*(\d+),\s*(\d+)/).slice(1).map(Number);
    const scrim = over(shade, Number(backing[1]), [255, 255, 255]);
    between(ratio(TEXT, scrim), 13.2, 13.6, 'text');
    between(ratio(DIM, scrim), 6.5, 6.7, 'dim');
    between(ratio(GOLD, scrim), 7.9, 8.1, 'gold');
    between(ratio(GOOD, scrim), 5.9, 6.1, 'good');
  });

  test('the old 0.72 scrim is not enough for dim text over white, and is not used behind gym text', () => {
    const scrim72 = over([5, 6, 10], 0.72, [255, 255, 255]);
    assert.ok(ratio(DIM, scrim72) < 4.5);
    assert.doesNotMatch(gymCss, /background:[^;]*var\(--cr-scrim\)/);
  });

  test('error text is on a solid surface and never on the scene (it would be 4.13 there)', () => {
    const scrim = over([5, 6, 10], 0.88, [255, 255, 255]);
    assert.ok(ratio(DANGER, scrim) < 4.5);
    const errorRule = /\.cr-gym-error\s*\{[^}]*\}/.exec(gymCss)[0];
    assert.match(errorRule, /background:\s*var\(--cr-surface\)/);
  });

  test('the Quick Match panel is on a solid surface and every word in it passes there; the search row\'s gold is on the 0.9 backing and passes over pure white', () => {
    const panel = /\.cr-gym-quick\s*\{[^}]*\}/.exec(gymCss)[0];
    assert.match(panel, /background:\s*var\(--cr-surface\)/, 'a panel over the scene is solid, like the error box');
    for (const [name, color] of [['text', TEXT], ['dim', DIM]]) assert.ok(ratio(color, SURFACE) >= 4.5, `${name} on the panel`);
    // The row says Searching in gold on the card's own 0.9 backing of the surface colour, as the chosen mode does.
    const row = /\.cr-gym-search\s*\{[^}]*\}/.exec(gymCss)[0];
    assert.match(row, /background:\s*rgba\(var\(--cr-surface-rgb\),\s*0\.9\)/);
    assert.ok(ratio(GOLD, over(SURFACE, 0.9, [255, 255, 255])) >= 4.5, 'gold over a white scene');
    assert.match(/\.cr-gym-search-words\s*\{[^}]*\}/.exec(gymCss)[0], /color:\s*var\(--cr-gold\)/);
  });

  test('the top bar is a scrim of the surface colour over the picture, at least 0.88, and its text passes over pure white (Lobby v2, D63)', () => {
    const barRule = /\.cr-gym-bar\s*\{[^}]*\}/.exec(gymCss)[0];
    assert.match(barRule, /background:\s*var\(--cr-gym-bar-backing\)/);
    const tokens = /--cr-surface-rgb:\s*(\d+),\s*(\d+),\s*(\d+)/.exec(gymCss);
    const bar = /--cr-gym-bar-backing:\s*rgba\(var\(--cr-surface-rgb\),\s*([0-9.]+)\)/.exec(gymCss);
    assert.ok(tokens && bar, 'the bar backing is made from --cr-surface-rgb');
    assert.deepEqual(tokens.slice(1).map(Number), SURFACE, '--cr-surface-rgb is the surface colour');
    assert.ok(Number(bar[1]) >= 0.88, `opacity ${bar[1]}`);
    const scrim = over(SURFACE, Number(bar[1]), [255, 255, 255]);
    // The bar carries the text, dim and gold tokens (no error text: that is on its own solid box, above).
    for (const [name, color] of [['text', TEXT], ['dim', DIM], ['gold', GOLD]]) assert.ok(ratio(color, scrim) >= 4.5, `${name} over a white scene: ${ratio(color, scrim).toFixed(2)}`);
  });

  test('on a phone (900 px and narrower) the bar is solid, so the room\'s banner cannot show through it as a ghost word', () => {
    const compact = /@media \(max-width: 900px\)\s*\{\s*:root\s*\{([^}]*)\}/.exec(gymCss);
    assert.ok(compact, 'the 900 px block sets the root tokens');
    assert.match(compact[1], /--cr-gym-bar-backing:\s*rgb\(var\(--cr-surface-rgb\)\)/);
  });
});

describe('the party on a phone held sideways (Lobby v2 repair, D74 and D75)', () => {
  const social = read('gym-social.css');

  test('the side column is for a player alone: with a partner the strip is below, and the plate and the slots share a row from 840 px', () => {
    assert.equal(social.match(/--cr-gym-strip: side;/g).length, 1, 'one place says side');
    assert.match(social, /\.cr-gym\[data-tab="gym"\]:not\(\.is-friends-open\):not\(\.has-partner\) \{\s*--cr-gym-strip: side;/);
    assert.match(social, /@media \(max-height: 500px\) and \(orientation: landscape\) and \(min-width: 840px\) \{[\s\S]*?\.cr-gym\.has-partner\[data-tab="gym"\]:not\(\.is-friends-open\) \.cr-party-gym \{[^}]*left: calc\(var\(--cr-soc-free-left\) \+ var\(--cr-pair-plate\)/);
  });

  test('a slot label has a short form a phone shows, the long form is not drawn there, and the name plate is as tall as a slot', () => {
    assert.match(social, /\.cr-party-short \{\s*display: none;/);
    assert.match(social, /\.cr-party-gym \.cr-party-long \{\s*display: none;/);
    assert.match(social, /\.cr-party-gym \.cr-party-short \{\s*display: block;/);
    assert.match(social, /\.cr-party-long,\s*\.cr-party-short \{[^}]*white-space: nowrap;/);
    assert.match(social, /\.cr-gym-caption-row \{\s*min-height: var\(--cr-soc-slot-h\);/);
  });

  test('the friends handle is sized to its content: no fixed height, a width from a token, a gap under the bar from the panel\'s own top token', () => {
    const handle = /\.cr-soc-handle \{[^}]*\}/.exec(social)[0];
    assert.doesNotMatch(handle, /\n\s*height:/);
    assert.match(handle, /width: var\(--cr-soc-handle-w\)/);
    assert.match(handle, /top: var\(--cr-soc-top\)/);
    assert.match(social, /--cr-soc-top: calc\(var\(--cr-gym-bar\) \+ var\(--cr-gym-gap\)\)/, 'the same gap the cards keep');
  });
});

describe('the type scale follows the text size', () => {
  test('the four small steps are multiplied by --cr-text-scale, which defaults to 1', () => {
    for (const [step, px] of [['--cr-step--1', 13], ['--cr-step-0', 15], ['--cr-step-1', 18], ['--cr-step-2', 24]]) {
      assert.match(base, new RegExp(`${step}:\\s*calc\\(${px}px \\* var\\(--cr-text-scale, 1\\)\\)`), step);
    }
  });

  test('the two display steps are fluid and keep their size', () => {
    assert.match(base, /--cr-step-3:\s*clamp\(/);
    assert.match(base, /--cr-step-4:\s*clamp\(/);
    assert.doesNotMatch(/--cr-step-[34][^;]*;/.exec(base)[0], /text-scale/);
  });

  test('the gym sets type only through the steps, so Larger text reaches it (one exception: the phone input, kept at 16 px so a phone does not zoom)', () => {
    const literal = [...gymCss.matchAll(/font-size:\s*(\d+)px/g)].map((m) => m[1]);
    assert.deepEqual(literal, ['16']);
  });
});
