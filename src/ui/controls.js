// The controls dialog: the keys the running fight and the page respond to,
// grouped under a heading each. The page supplies the list (the fight module
// reports its own bindings), so this only ever shows keys that do something.
//
//   const controls = createControlsPanel(document.getElementById('ui'));
//   controls.setBindings([
//     { title: 'Fight', rows: [{ keys: ['W', 'A', 'S', 'D'], action: 'Move' }] },
//     { title: 'Page', rows: [{ keys: ['Esc'], action: 'Pause' }] },
//   ]);
//   controls.open(controlsButton);

import { createDialog } from './overlay.js';

const EMPTY_GROUP = 'No controls reported by this fight.';
const NO_GROUPS = 'No controls to show.';

// Each panel on the page gets its own number so heading ids never clash.
let panelCount = 0;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Keeps only rows with at least one key and an action, so a sloppy list from
// a fight module cannot break the dialog. A number key (1, 2) is kept as text.
function cleanKey(key) {
  if (typeof key === 'number' && Number.isFinite(key)) return String(key);
  return typeof key === 'string' ? key.trim() : '';
}

function cleanRows(rows) {
  if (!Array.isArray(rows)) return [];
  return rows
    .map((row) => ({
      keys: (Array.isArray(row?.keys) ? row.keys : [row?.keys]).map(cleanKey).filter((key) => key !== ''),
      action: typeof row?.action === 'string' ? row.action.trim() : '',
    }))
    .filter((row) => row.keys.length > 0 && row.action !== '');
}

function renderGroup(group, id) {
  const node = el('section', 'cr-controls-group');
  const title = typeof group?.title === 'string' ? group.title.trim() : '';
  const heading = el('h3', 'cr-settings-heading', title || 'Controls');
  heading.id = id;
  node.setAttribute('aria-labelledby', id);
  node.append(heading);

  const rows = cleanRows(group?.rows);
  if (rows.length === 0) {
    node.append(el('p', 'cr-settings-note', EMPTY_GROUP));
    return node;
  }

  const list = el('dl', 'cr-controls-list');
  for (const row of rows) {
    const item = el('div', 'cr-controls-row');
    const keys = el('dt', 'cr-controls-keys');
    // Every key string is one cap, even a word like 'Space'. The spaces
    // between caps are real text so a screen reader says 'W A S D', not 'WASD'.
    row.keys.forEach((key, index) => {
      if (index > 0) keys.append(' ');
      keys.append(el('kbd', 'cr-key', key));
    });
    item.append(keys, el('dd', 'cr-controls-action', row.action));
    list.append(item);
  }
  node.append(list);
  return node;
}

export function createControlsPanel(parent) {
  const uid = `cr-controls-${++panelCount}`;
  const dialog = createDialog(parent, { title: 'Controls', wide: true, className: 'cr-controls' });
  const { body, actions } = dialog;

  const content = el('div', 'cr-controls-groups');
  body.append(content);

  const doneButton = el('button', 'cr-btn cr-btn-primary', 'Done');
  doneButton.type = 'button';
  doneButton.addEventListener('click', () => dialog.close());
  actions.append(doneButton);

  function setBindings(groups) {
    const list = Array.isArray(groups) ? groups.filter((group) => group && typeof group === 'object') : [];
    const nodes = list.map((group, index) => renderGroup(group, `${uid}-group-${index}`));
    content.replaceChildren(...(nodes.length > 0 ? nodes : [el('p', 'cr-settings-note', NO_GROUPS)]));
  }

  setBindings([]);

  return {
    open(returnFocusTo) {
      dialog.open(returnFocusTo);
    },

    close() {
      dialog.close();
    },

    get isOpen() {
      return dialog.isOpen;
    },

    // [{ title, rows: [{ keys: ['W', 'A', 'S', 'D'], action: 'Move' }] }]
    setBindings,
  };
}
