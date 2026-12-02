// The Gym's layout is one scaling unit (Lobby v2 step V3, D90 to D100): `--u` is a hundredth of the shorter of the window's height and its
// 16:9 width, and the bar, the cards, FIGHT and the type are clamps of it, so they are the same share of the screen at every 16:9 size and
// keep a floor on a phone. These tests evaluate the real tokens in the style sheets at the sizes the screen is checked at, and pin the
// things the older layout coupled by hand (the rail's width, the sheet's 224 px) to the tokens that replaced them. What the picture
// looks like is read on screenshots (docs/UI-GYM-HUB.md 9.12); this is the part a stand-in page can check.

import { before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

import { installFakeDom } from './fake-dom.mjs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const gym = read('src/ui/gym.css');
const social = read('src/ui/gym-social.css');
const customize = read('src/ui/gym-customize.css');
const shop = read('src/ui/gym-shop.css');
const index = read('index.html');

// u in px for a window.
const unit = (w, h) => Math.min(h / 100, (0.5625 * w) / 100);
// The value of `--name: clamp(MINpx, calc(K * var(--u)), MAXpx)` at a window size; a plain `Npx` is itself.
function token(name, w, h) {
  const text = new RegExp(`${name}:\\s*([^;]+);`).exec(gym)?.[1];
  assert.ok(text, `${name} is a token in gym.css`);
  // A box that holds words is also scaled by --cr-gym-grow (1 at the normal text size: see the test on it below).
  const clamp = /^(?:calc\()?clamp\(([\d.]+)px,\s*calc\(([\d.]+) \* var\(--u\)\),\s*([\d.]+)px\)(?: \* var\(--cr-gym-grow\)\))?$/.exec(text.trim());
  if (clamp) return Math.min(Number(clamp[3]), Math.max(Number(clamp[1]), Number(clamp[2]) * unit(w, h)));
  const plain = /^([\d.]+)px$/.exec(text.trim());
  assert.ok(plain, `${name}: ${text}`);
  return Number(plain[1]);
}

describe('one unit scales the gym', () => {
  test('--u is the shorter of 1vh and 0.5625vw, which is the same share of the screen at every 16:9 size', () => {
    assert.match(gym, /--u:\s*min\(1vh, 0\.5625vw\);/);
    for (const [w, h] of [[1920, 1080], [1366, 768], [1280, 720], [2560, 1440]]) assert.ok(Math.abs(unit(w, h) - h / 100) < 1e-9, `${w}x${h}`);
    assert.ok(Math.abs(unit(844, 390) - 3.9) < 1e-9, 'a phone held sideways is limited by its height');
    assert.ok(Math.abs(unit(390, 844) - 2.19375) < 1e-9, 'and one held upright by its width');
  });

  test('on a 16:9 screen the bar, the card, FIGHT and the column are the same share of it at 1920, 1366 and 1280', () => {
    for (const [w, h] of [[1920, 1080], [1366, 768], [1280, 720]]) {
      const bar = token('--cr-gym-bar', w, h);
      const card = token('--cr-gym-card-w', w, h);
      const fight = token('--cr-gym-fight-h', w, h);
      assert.ok(bar / h >= 0.055 && bar / h <= 0.066, `${w}: the bar is ${(100 * bar / h).toFixed(1)} percent of the height`);
      assert.ok(card / w >= 0.195 && card / w <= 0.215, `${w}: the card is ${(100 * card / w).toFixed(1)} percent of the width, about a fifth`);
      assert.ok(fight / h >= 0.082 && fight / h <= 0.09, `${w}: FIGHT is ${(100 * fight / h).toFixed(1)} percent of the height`);
    }
    // The column has a floor (its rows need 300 px), so it is a fifth from 1366 up and a little more below.
    for (const [w, h] of [[1920, 1080], [1366, 768]]) {
      const column = token('--cr-gym-col-w', w, h);
      assert.ok(column / w >= 0.19 && column / w <= 0.225, `${w}: the column is ${(100 * column / w).toFixed(1)} percent`);
    }
  });

  test('FIGHT is the biggest control: at 1920 x 1080 it is 90 px or more tall, in 45 px type, in a card about 390 px wide', () => {
    assert.ok(token('--cr-gym-fight-h', 1920, 1080) >= 90);
    assert.ok(token('--cr-gym-card-w', 1920, 1080) >= 385 && token('--cr-gym-card-w', 1920, 1080) <= 395);
    assert.match(gym, /--cr-gym-fs-xl:\s*calc\(clamp\(24px, calc\(4\.2 \* var\(--u\)\), 60px\) \* var\(--cr-text-scale, 1\)\)/);
    assert.ok(4.2 * unit(1920, 1080) >= 45);
  });

  test('on a phone every size is the floor of its clamp: a 44 px bar, a 220 px card, a 52 px FIGHT (60 px held upright), 13 px small type', () => {
    for (const [w, h] of [[844, 390], [390, 844]]) {
      assert.equal(token('--cr-gym-bar', w, h), 44);
      assert.equal(token('--cr-gym-card-w', w, h), 220);
      assert.equal(token('--cr-gym-fight-h', w, h), 52);
      assert.equal(token('--cr-gym-row-h', w, h), 44, 'a row is a tap target');
    }
    assert.match(gym, /@media \(max-width: 560px\) and \(orientation: portrait\) \{\s*:root \{\s*--cr-gym-fight-h: 60px;/);
    assert.match(gym, /--cr-gym-fs-s:\s*calc\(clamp\(13px,/);
  });

  test('the boxes that hold words grow with the Text size from 1100 px up: by 60 percent of the type\'s growth, and not at all below', () => {
    assert.match(gym, /--cr-gym-grow: 1;/);
    assert.match(gym, /@media \(min-width: 1100px\) \{\s*:root \{[^}]*--cr-gym-grow: calc\(0\.4 \+ 0\.6 \* var\(--cr-text-scale, 1\)\);/);
    for (const name of ['--cr-gym-card-w', '--cr-gym-col-w', '--cr-plate-w', '--cr-tag-w']) assert.match(gym, new RegExp(`${name}: calc\\(clamp\\([^;]*\\* var\\(--cr-gym-grow\\)\\);`), name);
    for (const scale of [1, 1.2, 1.4]) assert.ok(Math.abs((0.4 + 0.6 * scale) - [1, 1.12, 1.24][[1, 1.2, 1.4].indexOf(scale)]) < 1e-9);
  });

  test('type follows the Text size setting, through --cr-text-scale, in all four gym sizes', () => {
    for (const name of ['--cr-gym-fs-s', '--cr-gym-fs-m', '--cr-gym-fs-l', '--cr-gym-fs-xl']) {
      assert.match(gym, new RegExp(`${name}:\\s*calc\\(clamp\\([^;]*\\* var\\(--cr-text-scale, 1\\)\\);`), name);
    }
  });
});

describe('the bar at bigger type (D91)', () => {
  test('the optional words of the bar wait for the room the bigger type needs: the thresholds of Large and Larger are one size above the old ones', () => {
    const at = (head) => {
      const i = gym.indexOf(head);
      assert.ok(i >= 0, head);
      return gym.slice(i, i + 160);
    };
    assert.match(at('@media (min-width: 2240px) {\n  :root[data-text-size="large"] .cr-gym-gear-label'), /2240px/);
    assert.match(at('@media (min-width: 2800px) {\n  :root[data-text-size="larger"] .cr-gym-gear-label'), /2800px/);
    assert.match(at('@media (min-width: 2240px) {\n  :root[data-text-size="large"] .cr-gym-wallet-figure'), /2240px/);
    assert.match(at('@media (min-width: 2800px) {\n  :root[data-text-size="larger"] .cr-gym-wallet-figure'), /2800px/);
    assert.match(at('@media (max-width: 1791px) {\n  :root[data-text-size="large"] .cr-gym-wordmark'), /display: none/);
    assert.match(at('@media (max-width: 2047px) {\n  :root[data-text-size="larger"] .cr-gym-wordmark'), /display: none/);
  });
});

describe('nothing is coupled by hand any more (D92)', () => {
  test('the old rail width is gone: no style sheet or script names --cr-gym-fight-w', () => {
    const files = ['src/ui', 'src/shell', 'src/arena/gym'].flatMap((dir) => readdirSync(new URL(`../../${dir}/`, import.meta.url)).map((name) => `${dir}/${name}`));
    for (const file of files.filter((name) => /\.(css|js)$/.test(name))) assert.doesNotMatch(read(file), /--cr-gym-fight-w/, file);
    assert.doesNotMatch(index, /--cr-gym-fight-w/);
  });

  test('the panels and the party read where the left cards end from one token, --cr-gym-left', () => {
    assert.match(gym, /--cr-gym-left:\s*calc\(var\(--cr-gym-gutter\) \+ var\(--cr-gym-card-w\)\)/);
    assert.match(social, /--cr-soc-free-left:\s*calc\(var\(--cr-gym-left\) \+ var\(--cr-space-4\)\)/);
    for (const [name, css] of [['customize', customize], ['shop', shop]]) {
      assert.match(css, /var\(--cr-gym-left\)/, name);
    }
  });

  test('a phone held upright has one number for the sheet, --cr-gym-sheet, and no style sheet lifts anything by its own 224, 220, 228 or 236 px', () => {
    assert.match(gym, /--cr-gym-sheet:\s*232px/);
    assert.match(gym, /:root\[data-text-size="large"\]\s*\{\s*--cr-gym-sheet:\s*240px/);
    assert.match(gym, /:root\[data-text-size="larger"\]\s*\{\s*--cr-gym-sheet:\s*248px/);
    for (const [name, css] of [['gym', gym], ['social', social], ['customize', customize], ['shop', shop]]) {
      assert.doesNotMatch(css, /bottom:[^;]*\b(224|220|228|236)px/, name);
    }
    for (const [name, css] of [['social', social], ['customize', customize], ['shop', shop]]) assert.match(css, /var\(--cr-gym-sheet\)/, name);
  });

  test('while Quick Match is under way the left column stands over the party\'s slots, so a phone held upright does not draw them over the panel', () => {
    const rule = /\.cr-gym\.is-searching \.cr-gym-left \{([^}]*)\}/.exec(gym)?.[1] ?? '';
    const z = Number(/z-index:\s*(\d+)/.exec(rule)?.[1]);
    const slotZ = Math.max(...[...social.matchAll(/\.cr-party-gym[^{]*\{[^}]*z-index:\s*(\d+)/g)].map((m) => Number(m[1])), 0);
    assert.ok(z > slotZ && slotZ >= 3, `the column's z-index ${z} is above the slots' ${slotZ}`);
  });

  test('the boot skeleton is made of the same tokens as the real card, so nothing moves when the page takes over', () => {
    const rule = (css, selector) => new RegExp(`${selector.replace(/[.()]/g, '\\$&')} \\{([^}]*)\\}`).exec(css)?.[1] ?? '';
    const rail = rule(gym, '.cr-boot-rail');
    assert.match(rail, /width: var\(--cr-gym-card-w\)/);
    assert.match(rail, /padding: var\(--cr-gym-gap\)/);
    assert.match(rail, /gap: var\(--cr-gym-gap\)/);
    assert.match(rule(gym, '.cr-boot-rail .cr-boot-block:nth-child(1)'), /var\(--cr-gym-rows\) \* var\(--cr-gym-row-h\)/);
    assert.match(gym, /--cr-gym-rows: 3;/, 'the card lists Quick Match, Practice and Private, and so does the skeleton (D96)');
    assert.match(rule(gym, '.cr-boot-rail .cr-boot-block:last-child'), /height: var\(--cr-gym-fight-h\)/);
    assert.match(rule(gym, '.cr-gym-rail'), /width: var\(--cr-gym-card-w\)/);
    assert.match(rule(gym, '.cr-gym-rail'), /padding: var\(--cr-gym-gap\)/);
    assert.match(rule(gym, '.cr-gym-fight'), /height: var\(--cr-gym-fight-h\)/);
    assert.match(rule(gym, '.cr-gym-mode'), /min-height: var\(--cr-gym-row-h\)/);
    assert.match(index, /class="cr-boot-spot"/);
    assert.match(index, /class="cr-boot-col"/);
    // The skeleton draws Spotlight and the column where the page does.
    assert.match(gym, /@media \(min-width: 900px\) and \(min-height: 620px\) \{\s*\.cr-boot-spot/);
    assert.match(gym, /@media \(min-width: 900px\) and \(min-height: 620px\) \{\s*\.cr-gym\[data-tab="gym"\] \.cr-gym-spot/);
    assert.match(gym, /@media \(min-width: 1366px\) and \(min-height: 600px\) and \(orientation: landscape\) \{\s*\.cr-boot-col/);
  });
});

describe('where the party and the plate stand (D95)', () => {
  const block = (css, head) => {
    const at = css.indexOf(head);
    assert.ok(at >= 0, `${head} is in the style sheet`);
    let depth = 0;
    for (let i = css.indexOf('{', at); i < css.length; i++) {
      if (css[i] === '{') depth++;
      if (css[i] === '}' && --depth === 0) return css.slice(at, i + 1);
    }
    return css.slice(at);
  };
  const FLOAT = '@media (min-width: 700px) and (min-height: 501px) {';
  const DOCK = '@media (max-width: 699px), (max-height: 500px) {';

  test('the two ways are complements: a screen is floating or docked, never both and never neither', () => {
    // float: width >= 700 and height >= 501. dock: width <= 699 or height <= 500. Their negations.
    for (const [w, h] of [[1920, 1080], [1366, 768], [1024, 768], [844, 390], [390, 844], [700, 501], [699, 900], [900, 500], [700, 500]]) {
      const float = w >= 700 && h >= 501;
      const dock = w <= 699 || h <= 500;
      assert.notEqual(float, dock, `${w}x${h}`);
    }
    assert.ok(social.includes(FLOAT) && social.includes(DOCK));
    assert.equal(social.match(/--cr-gym-tags: float;/g).length, 1, 'one place says float');
  });

  test('floating tags move by transform only: the plate by the hero\'s number, the slots by theirs, so nothing shifts', () => {
    assert.match(gym, /\.cr-gym-caption \{[^}]*transform: translateX\(calc\(-50% \+ var\(--cr-tag-hero-dx, 0\) \* 1px\)\)/);
    const float = block(social, FLOAT);
    assert.match(float, /\.cr-party-ready \{[^}]*transform: translateX\(calc\(-50% \+ var\(--cr-tag-hero-dx, 0\) \* 1px \+ var\(--cr-beside\)\)\)/);
    assert.match(float, /\.cr-gym\.has-partner \.cr-party-gym \.cr-party-slot2 \{[^}]*transform: translate\(calc\(-50% \+ var\(--cr-tag-partner-dx, 0\) \* 1px\), var\(--cr-tag-row-y\)\)/);
    assert.match(float, /\.cr-gym:not\(\.has-partner\) \.cr-party-gym \.cr-party-slot2 \{[^}]*transform: translate\(calc\(-50% \+ var\(--cr-tag-ghost-dx, 0\) \* 1px\), calc\(var\(--cr-tag-ghost-y, 0\) \* 1px - 100%\)\)/);
    // The properties the stage sets are never used as a left, a top or a width in the floating rules: those would lay the page out again.
    const code = float.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const name of ['--cr-tag-hero-dx', '--cr-tag-partner-dx', '--cr-tag-ghost-dx', '--cr-tag-ghost-y', '--cr-tag-slot2-dx', '--cr-tag-row-y']) {
      for (const use of code.match(new RegExp(`[a-z-]+: [^;]*var\\(${name}`, 'g')) ?? []) assert.match(use, /^transform:/, use);
    }
  });

  test('the invite tag (slot 2) has one anchor in every state: only its transform changes between the pedestal, the plate\'s row and the partner\'s place (D102)', () => {
    const float = block(social, FLOAT);
    // Every rule that places slot 2 in the layer, whatever the class (ghost, no-ghost, no-room, has-partner).
    const rules = [...float.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]*\.cr-party-slot2)\s*\{([^}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));
    assert.ok(rules.length >= 4, 'the base anchor and the three states');
    const anchor = rules.find((r) => r.selector === '.cr-party-gym .cr-party-slot2');
    assert.ok(anchor, 'one rule anchors it');
    assert.match(anchor.body, /position: absolute;/);
    assert.match(anchor.body, /left: 50%;/);
    assert.match(anchor.body, /top: 0;/);
    for (const rule of rules) {
      if (rule === anchor) continue;
      // A state never sets the box's place: no top, bottom, left, right, margin, inset or size. The class toggles with the camera, so
      // any of these would move the box (a layout shift of about 0.003 on four of the tab changes, measured before D102).
      assert.doesNotMatch(rule.body, /(^|[\s;])(top|bottom|left|right|inset|margin[a-z-]*|width|height):/, rule.selector);
    }
    // And the row under the pedestals is a transform's number too, worked out from the layer's own height.
    assert.match(float, /--cr-tag-row-y: calc\(100vh - var\(--cr-row-bottom\) - var\(--cr-tag-h\)\);/);
    assert.match(float, /@supports \(height: 1cqh\) \{\s*\.cr-gym \{\s*--cr-tag-row-y: calc\(100cqh - var\(--cr-row-bottom\) - var\(--cr-tag-h\)\);/);
    assert.match(float, /\.cr-party-gym \{[^}]*container-type: size;/);
  });

  test('a slot as tall and wide as the plate\'s row, so the plate and the tags stand in one line', () => {
    const float = block(social, FLOAT);
    assert.match(float, /--cr-soc-slot-w: var\(--cr-tag-w\);/);
    assert.match(float, /--cr-soc-slot-h: var\(--cr-tag-h\);/);
    assert.match(gym, /\.cr-gym-caption-row \{[^}]*min-height: var\(--cr-tag-h\);/);
    assert.match(float, /--cr-beside: calc\(\(var\(--cr-plate-w\) \+ var\(--cr-tag-w\)\) \/ 2 \+ var\(--cr-gym-gap\)\)/);
  });

  test('with no room for the empty pedestal the invite tag stands in the plate\'s row, at the side the page found room, or is hidden', () => {
    const float = block(social, FLOAT);
    assert.match(float, /\.cr-gym\.no-ghost:not\(\.has-partner\) \.cr-party-gym \.cr-party-slot2 \{[^}]*transform: translate\(calc\(-50% \+ var\(--cr-tag-slot2-dx, 0\) \* 1px\), var\(--cr-tag-row-y\)\)/);
    assert.match(float, /\.cr-gym\.no-room:not\(\.has-partner\) \.cr-party-gym \.cr-party-slot2 \{\s*visibility: hidden;/, 'hidden, not removed: the page measures its box');
  });

  test('slot 1 is only the Ready button while floating (the plate has his name), and a phone keeps the old rows', () => {
    const float = block(social, FLOAT);
    assert.match(float, /\.cr-party-you:not\(\.cr-party-ready\) \{\s*display: none;/);
    const dock = block(social, DOCK);
    assert.match(dock, /\.cr-gym\.has-party\[data-tab="gym"\] \.cr-gym-caption/);
  });

  test('the friends column: the same query in script and style, no Close button, and the party\'s invites are in it', async () => {
    installFakeDom();
    const { PERSISTENT_QUERY } = await import('../../src/ui/gym-social.js');
    assert.equal(PERSISTENT_QUERY, '(min-width: 1366px) and (min-height: 600px) and (orientation: landscape)');
    assert.ok(social.includes(`@media ${PERSISTENT_QUERY} {`));
    assert.match(social, /\.cr-soc-gym\.is-persistent \.cr-soc-close \{\s*display: none;/);
    assert.match(block(social, `@media ${PERSISTENT_QUERY} {`), /\.cr-party-invites \{\s*display: none;/);
    assert.ok(gym.includes(`@media ${PERSISTENT_QUERY.replace(' and (orientation: landscape)', '')}`) || gym.includes('@media (min-width: 1366px) and (min-height: 600px) and (orientation: landscape)'));
  });

  test('the persistent column is a column in the picture\'s free width, a fifth of the width, as tall as what it holds (D102)', () => {
    const rule = /\.cr-soc-panel,\s*\.cr-soc-tabpanel \{([^}]*)\}/.exec(social)[1];
    assert.match(rule, /top: var\(--cr-soc-top\)/);
    assert.match(rule, /bottom: var\(--cr-soc-bottom\)/, 'the Social tab\'s panel and the drawer keep the full height');
    assert.match(social, /--cr-soc-w: var\(--cr-gym-col-w\);/);
    // The column hangs from the same top but not to the foot: a player with no friends sees the night under a short card, and a long
    // list stops at the gutter and scrolls inside.
    const column = /\.cr-soc-gym\.is-persistent \.cr-soc-panel \{([^}]*)\}/.exec(social)?.[1] ?? '';
    assert.match(column, /bottom: auto;/);
    assert.match(column, /max-height: calc\(100% - var\(--cr-soc-top\) - var\(--cr-soc-bottom\)\);/);
    assert.doesNotMatch(column, /(^|[\s;])(top|height):/, 'its top is the one the panel has, so a row that arrives moves nothing');
  });

  test('Match options is a closed disclosure: a bordered row as tall as a mode row, with a chevron, never a bare label (D103)', () => {
    assert.match(gym, /\.cr-gym-reserved \{[^}]*height: var\(--cr-gym-row-h\);/);
    assert.match(gym, /\.cr-boot-rail \.cr-boot-block:nth-child\(2\) \{\s*height: var\(--cr-gym-row-h\);/, 'the skeleton keeps the same row');
    const rule = /\.cr-gym-reserved \.cr-gym-options \{([^}]*)\}/.exec(gym)?.[1] ?? '';
    assert.match(rule, /border-color: var\(--cr-line-strong\);/);
    assert.match(rule, /justify-content: space-between;/);
    const chevron = /\.cr-gym-options::after \{([^}]*)\}/.exec(gym)?.[1] ?? '';
    assert.match(chevron, /border-right: 2px solid currentColor;/);
    assert.match(chevron, /rotate\(45deg\)/);
  });

  test('slot 1 where it is drawn as a slot is an avatar and the word YOU in a slot as tall as the plate, with the plate\'s gold edge (D104)', () => {
    const slot = /\.cr-party-you:not\(\.cr-party-ready\) \{([^}]*)\}/.exec(social)?.[1] ?? '';
    assert.match(slot, /flex-direction: row;/);
    assert.match(slot, /border-left: 3px solid var\(--cr-gold\);/);
    assert.match(social, /\.cr-party-you:not\(\.cr-party-ready\)::before \{[^}]*border-radius: 50%;/);
    assert.match(social, /\.cr-party-you:not\(\.cr-party-ready\) \.cr-party-name \{[^}]*text-transform: uppercase;/);
    // The slot is the plate's height wherever both are drawn (the docked rule sets the plate's row to the slot's height).
    assert.match(social, /\.cr-gym-caption-row \{[^}]*min-height: var\(--cr-soc-slot-h\);/);
  });

  test('on a phone the profile chip drops the record and shows the name with at least 8 letters (D104)', () => {
    const phone = /@media \(max-width: 900px\) \{([\s\S]*?)\n\}\n/.exec(gym.slice(gym.indexOf('844 x 390 and the like: with a tab strip')))?.[1] ?? '';
    assert.match(phone, /\.cr-gym \.cr-gym-profile \.cr-gym-chip \.cr-gym-profile-record\[hidden\] \{\s*display: none !important;/);
    assert.match(phone, /\.cr-gym\.has-tabs \.cr-gym-profile-name \{\s*width: 12ch;/);
    const upright = /@media \(max-width: 480px\) \{[\s\S]*?\.cr-gym-profile-name,\s*\.cr-gym\.has-tabs \.cr-gym-profile-name \{\s*width: (\d+)ch;/.exec(gym);
    assert.ok(upright && Number(upright[1]) >= 8, 'a phone held upright');
    const larger = /:root\[data-text-size="larger"\] \.cr-gym-profile-name,\s*:root\[data-text-size="larger"\] \.cr-gym\.has-tabs \.cr-gym-profile-name \{\s*width: (\d+)ch;/.exec(gym);
    assert.ok(larger && Number(larger[1]) >= 8, 'and at Larger text');
  });
});

describe('Customize and Shop keep room beside the new card', () => {
  test('where the stage does not float the plate (a phone) it is centred by hand between the card and the panel', () => {
    for (const [tab, css] of [['customize', customize], ['shop', shop]]) {
      const rule = new RegExp(`@media \\(max-width: 699px\\), \\(max-height: 500px\\) \\{\\s*\\.cr-gym\\[data-tab="${tab}"\\] \\.cr-gym-caption \\{([^}]*)\\}`).exec(css);
      assert.ok(rule, tab);
      assert.match(rule[1], /var\(--cr-gym-left\)/);
      assert.match(rule[1], /var\(--cr-cust-w\)/);
    }
  });
});

describe('Spotlight and the card keep to the left column', () => {
  test('Spotlight is at the top of the column and the card at the bottom: the column pushes them apart, so a long message fits between', () => {
    assert.match(gym, /\.cr-gym-spot \{[^}]*margin-bottom: auto;/);
    assert.match(gym, /\.cr-gym-left \{[^}]*justify-content: flex-end;/);
  });

  test('Spotlight is drawn only from 900 x 620 up and only on the Gym tab: a phone and the other tabs have no room for it', () => {
    assert.match(gym, /\.cr-gym-spot \{\s*display: none;/);
    assert.match(gym, /\.cr-gym\[data-tab="gym"\] \.cr-gym-spot:not\(\[hidden\]\) \{\s*display: flex;/);
  });

  test('a mode\'s own line is dim text and never uppercase: the button it is in sets uppercase', () => {
    assert.match(gym, /\.cr-gym-mode-desc \{[^}]*text-transform: none;/);
    assert.match(gym, /\.cr-gym-spot-words > \.cr-gym-spot-line \{[^}]*text-transform: none;/);
  });
});

// Quick Match where there is the least room (V4 repair, D115). Two things were measured in a browser and are pinned here as rules of the
// style sheet, which is the part a stand-in page can check; the numbers are in docs/UI-GYM-HUB.md.
describe('a Quick Match search where there is the least room (D115)', () => {
  const block = (start) => {
    const from = gym.indexOf(start);
    assert.ok(from >= 0, start);
    return gym.slice(from, gym.indexOf('\n}\n', from));
  };

  test('bigger text on a phone held sideways: FIGHT\'s label and the row\'s words are smaller while it searches, so SEARCHING and "Searching 0:05" stay in their boxes', () => {
    const rules = block('@media (max-width: 900px) and (max-height: 680px) and (orientation: landscape) {');
    assert.match(rules, /:root\[data-text-size="large"\] \{\s*--cr-quick-small: 0\.9;/);
    assert.match(rules, /:root\[data-text-size="larger"\] \{\s*--cr-quick-small: 0\.8;/);
    assert.match(rules, /\.cr-gym\.is-searching \.cr-gym-fight \{\s*letter-spacing: 0\.06em;/);
    assert.match(rules, /:root\[data-text-size="larger"\] \.cr-gym\.is-searching \.cr-gym-fight \{\s*font-size: calc\(var\(--cr-step-2\) \* 0\.84\);/);
    assert.match(rules, /:root\[data-text-size="larger"\] \.cr-gym-search-words \{\s*display: flex;\s*flex-direction: column;[^}]*font-size: calc\(var\(--cr-gym-fs-s\) \* var\(--cr-quick-small\)\);/);
    assert.match(rules, /:root\[data-text-size="larger"\] \.cr-gym-reserved \.cr-gym-cancel \{[^}]*font-size: calc\(var\(--cr-gym-fs-s\) \* var\(--cr-quick-small\)\);/);
    // The quiet line of the reserved row is two lines of the smaller type there, not one cut short.
    assert.match(rules, /:root\[data-text-size="larger"\] \.cr-gym-idle-words > \.cr-gym-idle-short \{[^}]*white-space: normal;/);
  });

  test('and the panel is pulled down over the mode strip (Large, and Larger on a window wider than 900) or over the three rows of the list (Larger at 900 or less), above the card\'s row', () => {
    const strip = block('@media (max-height: 500px) and (orientation: landscape) {\n  :root[data-text-size="large"] .cr-gym-quick');
    const stripRule = /:root\[data-text-size="larger"\] \.cr-gym-quick \{([^}]*)\}/.exec(strip)?.[1] ?? '';
    assert.match(stripRule, /position: relative;/);
    assert.match(stripRule, /z-index: 1;/);
    assert.match(stripRule, /width: min\(330px, 39vw\);/);
    assert.match(stripRule, /margin-bottom: calc\(-1 \* \(var\(--cr-space-2\) \+ 44px \+ 4px \+ 5px\)\);/);
    const rows = block('@media (max-width: 900px) and (max-height: 680px) and (orientation: landscape) {');
    assert.match(rows, /:root\[data-text-size="larger"\] \.cr-gym-quick \{\s*margin-bottom: calc\(-1 \* \(var\(--cr-space-2\) \+ 3 \* 44px \+ 2 \* 2px \+ 4px \+ 2px\)\);/);
    // The rows' block comes after the strip's, so at 900 or less the list wins at Larger text.
    assert.ok(gym.indexOf('@media (max-width: 900px) and (max-height: 680px) and (orientation: landscape) {') > gym.indexOf('@media (max-height: 500px) and (orientation: landscape) {\n  :root[data-text-size="large"] .cr-gym-quick'));
    // The strip is 44 px (the number the margin counts) and the list's rows are 44 px with 2 px between.
    assert.match(gym, /\.cr-gym-mode \{[^}]*min-height: 44px;/);
  });

  test('on a laptop\'s height at bigger text Spotlight gives its place to a search, so the panel has the room for the honesty line', () => {
    const rules = block('@media (min-width: 901px) and (max-height: 820px) {');
    assert.match(rules, /:root\[data-text-size="large"\] \.cr-gym\.is-searching \.cr-gym-spot,\s*:root\[data-text-size="larger"\] \.cr-gym\.is-searching \.cr-gym-spot \{\s*display: none !important;/);
  });

  test('a phone held upright: the panel does not stand over the fighter, it is pulled down over the mode strip, and the hint for a second tab is not drawn', () => {
    const rules = block('@media (max-width: 560px) and (orientation: portrait) {');
    const panel = /\.cr-gym-quick \{([^}]*)\}/.exec(rules)?.[1] ?? '';
    assert.match(panel, /position: relative;/);
    assert.match(panel, /z-index: 1;/);
    assert.match(panel, /margin: 0 var\(--cr-space-2\) calc\(-1 \* \(var\(--cr-space-2\) \* 2 \+ 44px \+ 2px\)\);/);
    assert.match(rules, /\.cr-gym-quick > \.cr-gym-quick-hint \{\s*display: none;/);
    // At Large and Larger text the panel is the title and the honesty line only: the fighter is smaller and the platform lower.
    assert.match(rules, /:root\[data-text-size="large"\] \.cr-gym-quick > \.cr-gym-quick-line,\s*:root\[data-text-size="larger"\] \.cr-gym-quick > \.cr-gym-quick-line \{\s*display: none;/);
    // Pulled down by the strip's 44 px: the segmented control's height is the number the margin counts.
    assert.match(gym, /\.cr-gym-mode \{[^}]*min-height: 44px;/);
  });
});
