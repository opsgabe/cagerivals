// Modal dialogs for the page: the pause menu, settings, controls and the short
// yes/no questions all open through here, so they share one look, one focus
// trap and one stack. The page's key router closes the newest dialog on
// Escape through topDialog(); dialogs never listen for Escape themselves, so a
// key press is never handled twice.
//
//   const dialog = createDialog(document.getElementById('ui'), { title: 'Paused' });
//   dialog.body.append(...);
//   dialog.actions.append(resumeButton);
//   dialog.open();
//
//   if (await confirmDialog(ui, { title: 'Leave this fight?', confirmLabel: 'Leave' })) leave();
//
// Styles live in dialogs.css.

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

// Open dialogs, oldest first, as the internal records built by createDialog.
// Confirm dialogs are in here too.
const stack = [];

// Each dialog gets its own number so title and message ids never clash.
let dialogCount = 0;

// The confirm currently on screen, if any: { settle, returnTo }.
let activeConfirm = null;

let guardsInstalled = false;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function newest() {
  return stack[stack.length - 1];
}

// Shown on screen: connected, laid out (not inside display: none or [hidden])
// and not visibility: hidden.
function isVisible(node) {
  if (!node || !node.isConnected || typeof node.getClientRects !== 'function') return false;
  if (node.getClientRects().length === 0) return false;
  return getComputedStyle(node).visibility !== 'hidden';
}

function focusablesIn(container) {
  return Array.from(container.querySelectorAll(FOCUSABLE)).filter(isVisible);
}

// A plain focus(), so a control further down a long dialog (settings on a
// small phone) is scrolled into view when Tab wraps round to it.
function focusNode(node) {
  node.focus();
}

// Where focus goes when a dialog opens: an element marked data-autofocus,
// else the first control in the body, else the panel itself so Tab still
// starts inside the dialog. The actions are not a fallback: they sit under
// the body, and focusing one on a long dialog (the key list) scrolled the
// panel down to it. The panel is at the top, so nothing scrolls, and the next
// Tab goes to the first control.
function focusInitial(record) {
  const marked = Array.from(record.panel.querySelectorAll('[data-autofocus]')).find(isVisible);
  const target = marked ?? focusablesIn(record.body)[0] ?? record.panel;
  focusNode(target);
}

// Back into a dialog after focus strayed: to the control the player was last
// on if it is still there, so a stray click does not lose their place.
function focusInside(record) {
  const last = record.lastFocus;
  if (last && record.panel.contains(last) && isVisible(last)) focusNode(last);
  else focusInitial(record);
}

// Installed once for the whole page, the first time any dialog opens.
//
// Focus that lands outside the newest dialog (a script calling focus(), a
// click on something above the scrim) is pulled back in, so keyboard players
// can never end up behind the dialog they are looking at.
//
// Tab and Shift+Tab wrap inside the newest dialog. The listener sits on the
// document in the capture phase so it still works when focus has fallen to
// the body (a click on the bare scrim) and when a control inside the dialog
// stops its key events from bubbling. Only the newest dialog traps, so one
// opened on top of another behaves on its own.
function installGuards() {
  if (guardsInstalled) return;
  guardsInstalled = true;

  document.addEventListener('focusin', (event) => {
    const record = newest();
    if (!record) return;
    if (record.panel.contains(event.target)) {
      record.lastFocus = event.target;
      return;
    }
    focusInside(record);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return;
    const record = newest();
    if (!record) return;
    const { panel } = record;
    const items = focusablesIn(panel);
    if (items.length === 0) {
      event.preventDefault();
      focusNode(panel);
      return;
    }
    const active = document.activeElement;
    const first = items[0];
    const last = items[items.length - 1];
    const inside = panel.contains(active) && active !== panel;
    if (event.shiftKey && (!inside || active === first)) {
      event.preventDefault();
      focusNode(last);
    } else if (!event.shiftKey && (!inside || active === last)) {
      event.preventDefault();
      focusNode(first);
    }
  }, true);
}

// `canClose` (optional) is asked before every close, Escape included: it answers false while something that cannot be
// taken back is in flight (a purchase), and the dialog then stays open.
export function createDialog(parent, {
  title = '', wide = false, className = '', role = 'dialog', layer = '', onClose = null, canClose = null,
} = {}) {
  const uid = `cr-dialog-${++dialogCount}`;

  const element = el('div', layer ? `cr-dialog-scrim ${layer}` : 'cr-dialog-scrim');
  element.hidden = true;

  const panel = el('div', ['cr-dialog', wide ? 'cr-dialog-wide' : '', className].filter(Boolean).join(' '));
  panel.setAttribute('role', role);
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', `${uid}-title`);
  panel.tabIndex = -1;

  const heading = el('h2', 'cr-dialog-title', title);
  heading.id = `${uid}-title`;
  const body = el('div', 'cr-dialog-body');
  const actions = el('div', 'cr-dialog-actions');

  panel.append(heading, body, actions);
  element.append(panel);
  parent.append(element);

  // What the stack and the page-wide guards work with. Kept apart from the
  // returned object so callers cannot change where focus goes back to.
  const record = { element, panel, body, actions, close, returnTo: null, lastFocus: null };

  // The page has a "tap anywhere" handler; a tap on a dialog must not reach
  // it. Taps on the scrim outside the panel do nothing on purpose, so a stray
  // tap never throws away a dialog.
  element.addEventListener('pointerdown', (event) => event.stopPropagation());

  function open(returnTo = document.activeElement) {
    if (!element.hidden) return;
    record.returnTo = returnTo && returnTo !== document.body ? returnTo : null;
    record.lastFocus = null;
    installGuards();
    // Join the stack before focusing, so the focus guard already sees this
    // dialog as the newest one.
    stack.push(record);
    // Dialogs share one layer, so the one opened last must also come last in
    // the page to sit on top (Settings opened from the pause menu, say).
    if (element.parentNode && element !== element.parentNode.lastElementChild) element.parentNode.append(element);
    element.hidden = false;
    focusInitial(record);
  }

  function close() {
    if (element.hidden) return;
    if (canClose && !canClose()) return;
    const index = stack.indexOf(record);
    const wasNewest = index === -1 || index === stack.length - 1;
    element.hidden = true;
    if (index !== -1) stack.splice(index, 1);

    const target = record.returnTo;
    record.returnTo = null;
    record.lastFocus = null;

    if (!wasNewest) {
      // A dialog underneath another one was closed (say the page ended the
      // fight while settings was open over the pause menu). The player is
      // still in the dialog on top, so focus stays put. Dialogs above that
      // would have handed focus back into this one hand it on instead.
      for (const other of stack.slice(index)) {
        if (other.returnTo && panel.contains(other.returnTo)) other.returnTo = target;
      }
    } else {
      const below = newest();
      if (target && isVisible(target) && (!below || below.panel.contains(target))) {
        focusNode(target);
      } else if (below) {
        // The element that opened this dialog is gone or hidden, but another
        // dialog is still open underneath: carry on in that one.
        focusInside(below);
      } else if (panel.contains(document.activeElement)) {
        document.activeElement.blur();
      }
    }
    if (onClose) onClose();
  }

  return {
    element,
    panel,
    body,
    actions,
    open,
    close,
    get isOpen() {
      return !element.hidden;
    },
    setTitle(text) {
      heading.textContent = text;
    },
  };
}

// A short yes/no question above every other dialog. Resolves true when the
// player confirms and false when they cancel, or when the page closes it (for
// example on Escape). Only one can be open: asking a second question answers
// the first one with false.
export function confirmDialog(parent, { title = '', message = '', confirmLabel = 'OK', cancelLabel = 'Cancel', danger = true } = {}) {
  // A question that replaces another one hands focus back to wherever the
  // first one came from, not to the first question's buttons.
  const returnTo = activeConfirm ? activeConfirm.returnTo : document.activeElement;
  if (activeConfirm) activeConfirm.settle(false);

  return new Promise((resolve) => {
    let settled = false;
    const dialog = createDialog(parent, {
      title,
      role: 'alertdialog',
      layer: 'cr-dialog-confirm',
      className: 'cr-dialog-question',
      onClose: () => settle(false),
    });

    if (message) {
      const text = el('p', 'cr-dialog-message', message);
      text.id = `${dialog.panel.getAttribute('aria-labelledby')}-message`;
      dialog.panel.setAttribute('aria-describedby', text.id);
      dialog.body.append(text);
    }

    const cancel = el('button', 'cr-btn', cancelLabel);
    cancel.type = 'button';
    const confirm = el('button', danger ? 'cr-btn cr-btn-danger' : 'cr-btn cr-btn-primary', confirmLabel);
    confirm.type = 'button';
    // A destructive question starts on Cancel, so Enter pressed out of habit
    // never throws away a fight.
    (danger ? cancel : confirm).dataset.autofocus = '';
    cancel.addEventListener('click', () => settle(false));
    confirm.addEventListener('click', () => settle(true));
    dialog.actions.append(cancel, confirm);

    function settle(answer) {
      if (settled) return;
      settled = true;
      if (activeConfirm && activeConfirm.settle === settle) activeConfirm = null;
      dialog.close();
      dialog.element.remove();
      resolve(answer);
    }

    activeConfirm = { settle, returnTo };
    dialog.open(returnTo);
  });
}

// The newest open dialog, or null when none is open. The page's key router
// calls topDialog()?.close() on Escape.
export function topDialog() {
  const record = newest();
  if (!record) return null;
  return { element: record.element, panel: record.panel, close: () => record.close() };
}
