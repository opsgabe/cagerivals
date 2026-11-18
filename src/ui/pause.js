// The pause menu: a small dialog over the frozen fight with Resume, Restart,
// Settings, Controls and Leave. It only reports what the player picked; the
// page decides what pausing, restarting and leaving mean.
//
//   const pause = createPauseMenu(document.getElementById('ui'), {
//     onResume: () => resumeFight(),
//     onRestart: () => restartFight(),
//     onSettings: () => settings.open(),   // opens on top, the pause menu stays
//     onControls: () => controls.open(),
//     onLeave: () => leaveFight(),
//   });
//   pause.open();

import { createDialog, confirmDialog, topDialog } from './overlay.js';

const LOST_MESSAGE = 'The current fight will be lost.';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className, text) {
  const node = el('button', className, text);
  node.type = 'button';
  return node;
}

export function createPauseMenu(parent, { onResume, onRestart, onSettings, onControls, onLeave } = {}) {
  const dialog = createDialog(parent, { title: 'Paused', className: 'cr-pause' });

  const note = el('p', 'cr-dim', 'The fight is paused.');
  const stack = el('div', 'cr-dialog-stack');

  const resumeButton = button('cr-btn cr-btn-primary', 'Resume');
  resumeButton.dataset.autofocus = '';
  const restartButton = button('cr-btn', 'Restart fight');
  const settingsButton = button('cr-btn', 'Settings');
  const controlsButton = button('cr-btn', 'Controls');
  const leaveButton = button('cr-btn cr-btn-danger', 'Leave fight');

  stack.append(resumeButton, restartButton, settingsButton, controlsButton, leaveButton);
  dialog.body.append(note, stack);

  // True while a 'Restart?' or 'Leave?' question is up, so a second click on
  // the menu underneath can never stack two questions or fire twice.
  let asking = false;

  // Asks first, then calls the callback only if the player said yes and the
  // menu is still open: the page may have closed it while the question was up
  // (the fight ended, the tab was hidden), and acting on a stale menu would
  // restart or leave a fight the player no longer sees.
  async function confirmThen(title, confirmLabel, callback) {
    if (asking) return;
    asking = true;
    let confirmed = false;
    try {
      confirmed = await confirmDialog(parent, { title, message: LOST_MESSAGE, confirmLabel, danger: true });
    } finally {
      asking = false;
    }
    if (confirmed && dialog.isOpen && callback) callback();
  }

  resumeButton.addEventListener('click', () => {
    if (onResume) onResume();
  });
  restartButton.addEventListener('click', () => {
    confirmThen('Restart this fight?', 'Restart', onRestart);
  });
  settingsButton.addEventListener('click', () => {
    if (onSettings) onSettings(settingsButton);
  });
  controlsButton.addEventListener('click', () => {
    if (onControls) onControls(controlsButton);
  });
  leaveButton.addEventListener('click', () => {
    confirmThen('Leave this fight?', 'Leave', onLeave);
  });

  return {
    element: dialog.element,

    // The fight was usually running with focus on the page, so there is
    // normally nothing to hand focus back to; a caller can still pass one.
    open(returnFocusTo) {
      dialog.open(returnFocusTo);
    },

    // A 'Restart?' or 'Leave?' question still up belongs to this menu, so it
    // goes too (answered no) rather than floating over a fight that resumed.
    close() {
      if (asking) {
        const top = topDialog();
        if (top && top.element.classList.contains('cr-dialog-confirm')) top.close();
      }
      dialog.close();
    },

    get isOpen() {
      return dialog.isOpen;
    },

    // Some fights cannot be restarted in place; the button goes away rather
    // than sitting there disabled with no reason given. The inline display
    // is needed because .cr-btn sets its own display, which beats [hidden].
    setCanRestart(canRestart) {
      const show = Boolean(canRestart);
      // Hiding the focused button would drop focus out of the dialog.
      if (!show && document.activeElement === restartButton) resumeButton.focus();
      restartButton.hidden = !show;
      restartButton.style.display = show ? '' : 'none';
    },
  };
}
