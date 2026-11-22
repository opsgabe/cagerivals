// The dialog behind Edit name, moved here unchanged from the old home hub (src/ui/home.js) so the gym can use it.
// Its styles (.cr-name-*) live in gym.css.
//
// The dialog shows saving, saved and failed states and closes itself once the name is saved. `onSave(name)` is given a
// cleaned name and resolves to a service Result.
//
//   const nameDialog = createNameDialog(ui, { onSave: (name) => service.identity.setDisplayName(name) });
//   gym.onEditName((button) => nameDialog.open(service.identity.get().displayName, button));

import { createDialog } from './overlay.js';
import { button, el } from './kit.js';
import { ERRORS, checkDisplayName } from '../services/contract.js';
import { NAME_MAX, NAME_MIN } from '../services/config.js';

let nameDialogCount = 0;

const SAVED_CLOSE_MS = 700;
const SAVE_FAILED = 'The name could not be saved. Try again.';

export function createNameDialog(parent, { onSave } = {}) {
  const uid = `cr-name-${++nameDialogCount}`;
  const dialog = createDialog(parent, {
    title: 'Your fighter name',
    className: 'cr-name-dialog',
    onClose: () => {
      // Whatever was still on its way (a save, the close after Saved) no
      // longer belongs to an open dialog.
      attempt++;
      clearTimeout(closeTimer);
    },
  });

  const form = el('form', 'cr-name-form');
  form.id = `${uid}-form`;
  form.noValidate = true;
  const label = el('label', 'cr-name-label', 'Display name');
  label.htmlFor = `${uid}-input`;
  const input = el('input', 'cr-name-input');
  input.id = `${uid}-input`;
  input.type = 'text';
  input.name = 'displayName';
  input.autocomplete = 'nickname';
  input.spellcheck = false;
  input.setAttribute('autocapitalize', 'words');
  input.setAttribute('enterkeyhint', 'done');
  // Room for a pasted name with extra spaces; checkDisplayName judges the rest.
  input.maxLength = NAME_MAX * 2;
  input.dataset.autofocus = '';
  const hint = el('p', 'cr-name-hint',
    `${NAME_MIN} to ${NAME_MAX} characters. Your opponent sees it in private rooms.`);
  hint.id = `${uid}-hint`;
  const problem = el('p', 'cr-name-problem');
  problem.id = `${uid}-problem`;
  problem.setAttribute('role', 'alert');
  const state = el('p', 'cr-name-state');
  state.setAttribute('role', 'status');
  input.setAttribute('aria-describedby', `${hint.id} ${problem.id}`);
  form.append(label, input, hint, problem, state);
  dialog.body.append(form);

  const cancelButton = button('', 'Cancel');
  const saveButton = button('cr-btn-primary cr-name-save', 'Save');
  saveButton.type = 'submit';
  saveButton.setAttribute('form', form.id);
  dialog.actions.append(cancelButton, saveButton);

  let attempt = 0;
  let saving = false;
  let checked = false; // once a bad name was refused, the check runs as they type
  let currentName = '';
  let closeTimer = 0;

  function setProblem(text) {
    problem.textContent = text;
    if (text) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }

  function setSaving(next, text = 'Save') {
    saving = next;
    input.readOnly = next;
    saveButton.textContent = text;
    if (next) {
      saveButton.setAttribute('aria-disabled', 'true');
      saveButton.setAttribute('aria-busy', 'true');
    } else {
      saveButton.removeAttribute('aria-disabled');
      saveButton.removeAttribute('aria-busy');
    }
  }

  // Typed letters belong to the name, not to the page's shortcut keys (G, P,
  // the tour's 1-6). Escape still goes on, so the page can close the dialog.
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') event.stopPropagation();
  });

  input.addEventListener('input', () => {
    state.textContent = '';
    if (checked) setProblem(checkDisplayName(input.value) ? '' : ERRORS.INVALID_NAME);
  });

  cancelButton.addEventListener('click', () => dialog.close());

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (saving) return;
    const clean = checkDisplayName(input.value);
    if (!clean) {
      checked = true;
      setProblem(ERRORS.INVALID_NAME);
      input.focus();
      return;
    }
    setProblem('');
    if (clean === currentName) {
      dialog.close();
      return;
    }

    const mine = ++attempt;
    setSaving(true, 'Saving');
    state.textContent = 'Saving...';
    let result;
    try {
      result = await onSave?.(clean);
    } catch {
      result = null;
    }
    if (mine !== attempt) return; // closed, or opened again, while saving

    if (result?.ok) {
      currentName = clean;
      input.value = clean;
      setSaving(true, 'Saved');
      saveButton.removeAttribute('aria-busy');
      state.textContent = `Saved. You are now ${clean}.`;
      // A short moment to read it, then back to where the player was.
      closeTimer = setTimeout(() => {
        if (mine === attempt) dialog.close();
      }, SAVED_CLOSE_MS);
      return;
    }

    setSaving(false);
    state.textContent = '';
    const code = result?.error?.code;
    if (code === 'INVALID_NAME') {
      checked = true;
      setProblem(result.error.message || ERRORS.INVALID_NAME);
      input.focus();
    } else {
      problem.textContent = result?.error?.message || SAVE_FAILED;
    }
  });

  return {
    element: dialog.element,

    // Opens with `name` in the box, selected so typing replaces it. Focus
    // goes back to `returnFocusTo` (the Edit name button) when it closes.
    open(name = '', returnFocusTo = document.activeElement) {
      if (dialog.isOpen) return;
      attempt++;
      clearTimeout(closeTimer);
      currentName = typeof name === 'string' ? name : '';
      checked = false;
      input.value = currentName;
      setProblem('');
      state.textContent = '';
      setSaving(false);
      dialog.open(returnFocusTo);
      input.select();
    },

    close: () => dialog.close(),

    get isOpen() {
      return dialog.isOpen;
    },
  };
}
