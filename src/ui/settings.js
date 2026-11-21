// The settings dialog: graphics and interface choices, applied the moment they
// change. It only shows and reports choices; the page saves them, applies them
// and tells the dialog what is actually in effect, so the 'Automatic' hints
// can say what automatic picked on this device.
//
//   const settings = createSettings(document.getElementById('ui'), {
//     preferences,                       // the saved choices
//     effective,                         // what the running page uses
//     onChange: (next) => apply(next),   // every change, right away
//     onReset: () => restoreDefaults(),
//     onReload: () => location.reload(),
//     gameVersion: '0.2.0',              // shown as the last line of the dialog
//   });
//   settings.open(pauseButton);

import { createDialog, confirmDialog } from './overlay.js';
import { PREFERENCE_CHOICES, DEFAULT_PREFERENCES } from './preferences.js';

const QUALITY_HINT = 'Applies when the page reloads.';
const SOUND_NOTE = 'Sound settings will appear when the fight has sound.';
const NO_STORAGE_NOTE = 'This browser is not keeping settings, so they go back to the defaults when the page reloads or closes.';
// Without storage a reload forgets the new quality, so the dialog says so and
// does not offer a reload that would silently undo the choice.
const QUALITY_NO_STORAGE_HINT = 'Applies when the page reloads, but this browser is not keeping settings, so a reload would undo it.';
const REDUCE_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

// The choice segments, in the order they are shown. `auto` is the value that
// lets the page decide, and `describe(effective)` says what it decided.
const SEGMENTS = {
  glow: {
    label: 'Glow',
    hint: 'Soft glow around bright lights and screens.',
    auto: 'auto',
    describe: (effective) => (typeof effective.glow === 'boolean' ? `${effective.glow ? 'on' : 'off'} for this quality` : ''),
  },
  shadows: {
    label: 'Shadows',
    hint: 'Shadows under the fighters and the cage.',
    auto: 'auto',
    describe: (effective) => (typeof effective.shadows === 'boolean' ? `${effective.shadows ? 'on' : 'off'} for this quality` : ''),
  },
  resolution: {
    label: 'Resolution',
    hint: 'The sharpest the picture may get. Lower runs faster.',
    auto: 'auto',
    // The running pixel ratio depends on the screen as well as the quality
    // (a 1x screen never goes above 1x), so the hint names both.
    describe: (effective) => (Number.isFinite(effective.pixelRatio) && effective.pixelRatio > 0 ? `${formatRatio(effective.pixelRatio)} on this screen` : ''),
  },
  textSize: {
    label: 'Text size',
    hint: 'Size of the writing in the gym, the menus and the dialogs.',
    auto: null, // no automatic choice: the hint always shows
    describe: () => '',
  },
  hudSize: {
    label: 'HUD size',
    hint: 'Size of the health bars, the scorebug and the key hints in a fight.',
    auto: null, // no automatic choice: the hint always shows
    describe: () => '',
  },
  reduceMotion: {
    label: 'Reduce motion',
    hint: 'Turns off menu and HUD animations and transitions.',
    auto: 'system',
    describe: () => {
      const reduce = systemReducesMotion();
      if (reduce === null) return '';
      return reduce ? 'motion reduced on this device' : 'full motion on this device';
    },
  },
};

// Each dialog on the page gets its own number so label and hint ids never clash.
let settingsCount = 0;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// 1.5 -> '1.5x', 2 -> '2x', 1.25 -> '1.25x'.
function formatRatio(ratio) {
  return `${Math.round(ratio * 100) / 100}x`;
}

// null when the browser cannot tell (no matchMedia).
function systemReducesMotion() {
  try {
    return window.matchMedia(REDUCE_MOTION_QUERY).matches;
  } catch {
    return null;
  }
}

function choicesFor(key) {
  const list = PREFERENCE_CHOICES?.[key];
  return Array.isArray(list) ? list : [];
}

function choiceLabel(key, value) {
  const found = choicesFor(key).find(([choice]) => choice === String(value));
  return found ? found[1] : String(value);
}

// The page may call setEffective often (the running pixel ratio moves with the
// frame rate), so text and attributes are only written when they change.
function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function setAttr(node, name, value) {
  if (node.getAttribute(name) !== value) node.setAttribute(name, value);
}

function setHidden(node, hidden) {
  if (node.hidden !== hidden) node.hidden = hidden;
}

export function createSettings(parent, { preferences, effective, onChange, onReset, onReload, gameVersion = '' } = {}) {
  const uid = `cr-settings-${++settingsCount}`;
  let current = { ...DEFAULT_PREFERENCES, ...(preferences ?? {}) };
  let inEffect = { ...(effective ?? {}) };
  // The quality the running page was started with. When the player picks
  // 'auto' we cannot know what auto will choose after a reload, so a reload is
  // only offered if the page did not already start on 'auto'.
  const startedQuality = current.quality;

  const dialog = createDialog(parent, { title: 'Settings', wide: true, className: 'cr-settings' });
  const { body, actions } = dialog;

  // Builds one labelled row: the label and hint on one side, the control on
  // the other. Returns the parts the caller fills in and updates.
  function settingRow(key, labelText, labelTag = 'span') {
    const row = el('div', 'cr-setting');
    const text = el('div', 'cr-setting-text');
    const label = el(labelTag, 'cr-setting-label', labelText);
    label.id = `${uid}-${key}-label`;
    const hint = el('p', 'cr-setting-hint');
    hint.id = `${uid}-${key}-hint`;
    text.append(label, hint);
    const control = el('div', 'cr-setting-control');
    row.append(text, control);
    return { row, label, hint, control };
  }

  function section(titleText) {
    const node = el('section', 'cr-settings-section');
    const heading = el('h3', 'cr-settings-heading', titleText);
    heading.id = `${uid}-${titleText.toLowerCase()}`;
    node.setAttribute('aria-labelledby', heading.id);
    node.append(heading);
    return node;
  }

  function change(key, value) {
    if (current[key] === value) return;
    current = { ...current, [key]: value };
    renderAll();
    onChange?.({ ...current });
  }

  // Quality: a select, because it is the one choice that needs a reload.
  const quality = settingRow('quality', 'Quality', 'label');
  const qualitySelect = el('select', 'cr-select');
  qualitySelect.id = `${uid}-quality`;
  qualitySelect.name = 'quality';
  quality.label.htmlFor = qualitySelect.id;
  qualitySelect.setAttribute('aria-describedby', quality.hint.id);
  for (const [value, text] of choicesFor('quality')) qualitySelect.add(new Option(text, value));
  qualitySelect.addEventListener('change', () => change('quality', qualitySelect.value));
  const reloadButton = el('button', 'cr-btn cr-settings-reload', 'Reload now');
  reloadButton.type = 'button';
  reloadButton.hidden = true;
  reloadButton.addEventListener('click', () => onReload?.());
  quality.control.append(qualitySelect, reloadButton);

  // Glow, shadows, resolution and reduce motion: small button groups that act
  // like radio buttons, so every choice is one tap away.
  const segments = {};
  for (const [key, spec] of Object.entries(SEGMENTS)) {
    const parts = settingRow(key, spec.label);
    const group = el('div', 'cr-segment');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-labelledby', parts.label.id);
    group.setAttribute('aria-describedby', parts.hint.id);
    const buttons = choicesFor(key).map(([value, text]) => {
      const button = el('button', 'cr-segment-option', text);
      button.type = 'button';
      button.dataset.value = value;
      button.setAttribute('aria-pressed', 'false');
      button.addEventListener('click', () => change(key, value));
      group.append(button);
      return button;
    });
    parts.control.append(group);
    segments[key] = { ...parts, buttons, spec };
  }

  // Frame counter: a plain on/off switch.
  const counter = settingRow('frameCounter', 'Frame counter');
  counter.hint.textContent = 'Shows frames per second in the corner.';
  const counterSwitch = el('button', 'cr-switch');
  counterSwitch.type = 'button';
  counterSwitch.setAttribute('role', 'switch');
  counterSwitch.setAttribute('aria-checked', 'false');
  counterSwitch.setAttribute('aria-labelledby', counter.label.id);
  counterSwitch.setAttribute('aria-describedby', counter.hint.id);
  counterSwitch.addEventListener('click', () => change('frameCounter', !current.frameCounter));
  counter.control.append(counterSwitch);

  const graphics = section('Graphics');
  graphics.append(quality.row, segments.glow.row, segments.shadows.row, segments.resolution.row, counter.row);
  const interfaceSection = section('Interface');
  interfaceSection.append(segments.textSize.row, segments.hudSize.row, segments.reduceMotion.row);

  const storageNote = el('p', 'cr-settings-note', NO_STORAGE_NOTE);
  storageNote.hidden = true;
  const status = el('p', 'cr-settings-status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const soundNote = el('p', 'cr-settings-note', SOUND_NOTE);
  // The version moved here from the gym's top bar: it is for a bug report, not for every visit.
  const version = el('p', 'cr-settings-version', `Version ${gameVersion}`);
  version.hidden = !gameVersion;
  body.append(graphics, interfaceSection, storageNote, status, soundNote, version);

  const resetButton = el('button', 'cr-btn cr-btn-quiet', 'Restore defaults');
  resetButton.type = 'button';
  const doneButton = el('button', 'cr-btn cr-btn-primary', 'Done');
  doneButton.type = 'button';
  actions.append(resetButton, doneButton);

  let confirming = false;
  resetButton.addEventListener('click', async () => {
    if (confirming) return;
    confirming = true;
    try {
      const yes = await confirmDialog(parent, {
        title: 'Restore default settings?',
        message: 'Graphics and interface settings go back to their defaults.',
        confirmLabel: 'Restore defaults',
        danger: false,
      });
      // The dialog may have been closed underneath the question.
      if (!yes || !dialog.isOpen) return;
      current = { ...DEFAULT_PREFERENCES };
      renderAll();
      onReset?.();
    } finally {
      confirming = false;
    }
  });
  doneButton.addEventListener('click', () => dialog.close());

  // The system reduce-motion setting can change while the dialog is open.
  // The dialog lives as long as the page, so the listener is never removed.
  // Older Safari only has addListener.
  try {
    const query = window.matchMedia(REDUCE_MOTION_QUERY);
    const update = () => renderSegment('reduceMotion');
    if (typeof query.addEventListener === 'function') query.addEventListener('change', update);
    else query.addListener(update);
  } catch {
    // No matchMedia: the hint simply leaves out what the system does.
  }

  function renderQuality() {
    const chosen = String(current.quality);
    if (qualitySelect.value !== chosen) qualitySelect.value = chosen;
    const tier = inEffect.tier;
    const noStorage = inEffect.storage === false;
    const running = tier ? ` Running now: ${choiceLabel('quality', tier)}.` : '';
    setText(quality.hint, `${noStorage ? QUALITY_NO_STORAGE_HINT : QUALITY_HINT}${running}`);
    // Offer a reload only when the next page would actually look different,
    // and only when the choice will still be there after the reload.
    const differs = chosen === 'auto'
      ? startedQuality !== 'auto'
      : Boolean(tier) && chosen !== tier;
    const hideReload = noStorage || !differs;
    // Hiding the focused button would drop focus to the page behind the
    // dialog; keep it in the dialog on the select next to it.
    if (hideReload && document.activeElement === reloadButton) qualitySelect.focus();
    setHidden(reloadButton, hideReload);
  }

  function renderSegment(key) {
    const { hint, buttons, spec } = segments[key];
    const value = String(current[key]);
    for (const button of buttons) setAttr(button, 'aria-pressed', String(button.dataset.value === value));
    if (value === spec.auto) {
      const detail = spec.describe(inEffect);
      const name = choiceLabel(key, spec.auto);
      setText(hint, detail ? `${name} (${detail})` : name);
    } else {
      setText(hint, spec.hint);
    }
  }

  function renderAll() {
    renderQuality();
    for (const key of Object.keys(segments)) renderSegment(key);
    setAttr(counterSwitch, 'aria-checked', String(current.frameCounter === true));
    setHidden(storageNote, inEffect.storage !== false);
  }

  renderAll();

  return {
    open(returnFocusTo) {
      // Reading the system setting again is cheap and catches changes made
      // while the dialog was closed.
      renderAll();
      dialog.open(returnFocusTo);
    },

    close() {
      dialog.close();
    },

    get isOpen() {
      return dialog.isOpen;
    },

    // Refreshes every control from the saved choices.
    setPreferences(next) {
      current = { ...DEFAULT_PREFERENCES, ...(next ?? {}) };
      renderAll();
    },

    // { tier, glow, shadows, pixelRatio, storage }: what is actually in effect.
    setEffective(next) {
      inEffect = { ...(next ?? {}) };
      renderAll();
    },

    // One polite line, for example 'Saved'. An empty text clears it.
    setStatus(text) {
      setText(status, text ? String(text) : '');
    },
  };
}
