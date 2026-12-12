// The loading screen: a full-screen cover shown while a fight loads. It names
// the two fighters, says what it is doing, and fades away when the fight is
// ready, so the fighters are simply there. It builds its own DOM inside the
// parent it is given and knows nothing about the 3D scene. Styles: loading.css.
//
//   const loading = createLoading(document.getElementById('ui'));
//   loading.show({ names: ['Rex', 'Ivy'], line: 'Loading fighters...' });
//   loading.setLine('Waiting for Ivy...');   // the status line under the names
//   loading.hide();                          // fades out; safe to call at any time

// Matches the fade in loading.css. The cover stays in the page this long after
// hide(), so a fade that never ends (reduced motion, a hidden tab) cannot
// leave it stuck on screen.
const FADE_MS = 280;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createLoading(parent) {
  const root = el('div', 'cr-loading');
  root.hidden = true;
  // Over the arena but under the Cancel button (#exit), which stays usable.
  root.setAttribute('aria-hidden', 'true');

  const title = el('div', 'cr-loading-title', 'Cage Rivals');
  const versus = el('div', 'cr-loading-versus');
  const first = el('span', 'cr-loading-name cr-loading-name--first');
  const vs = el('span', 'cr-loading-vs', 'vs');
  const second = el('span', 'cr-loading-name cr-loading-name--second');
  versus.append(first, vs, second);
  const bar = el('div', 'cr-loading-bar');
  bar.append(el('div', 'cr-loading-bar-fill'));
  // The one live line: screen readers hear it change. The cover itself is
  // hidden from them, so this line sits outside it.
  const line = el('div', 'cr-loading-line');
  line.setAttribute('role', 'status');
  line.hidden = true;

  const card = el('div', 'cr-loading-card');
  card.append(title, versus, bar);
  root.append(card);
  parent.append(root, line);

  let hideTimer = null;
  let showing = false;

  function show({ names = [], line: text = '' } = {}) {
    clearTimeout(hideTimer);
    hideTimer = null;
    first.textContent = names[0] ?? '';
    second.textContent = names[1] ?? '';
    versus.hidden = !names[0] && !names[1];
    setLine(text);
    root.hidden = false;
    showing = true;
    // One frame with the cover in place and transparent, so the fade-in runs.
    void root.offsetWidth;
    root.classList.add('is-in');
  }

  function setLine(text) {
    line.textContent = text;
    line.hidden = !text;
    line.classList.toggle('is-visible', Boolean(text) && showing);
  }

  function hide() {
    if (!showing) return;
    showing = false;
    root.classList.remove('is-in');
    line.classList.remove('is-visible');
    line.hidden = true;
    line.textContent = '';
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      hideTimer = null;
      if (!showing) root.hidden = true;
    }, FADE_MS);
  }

  return {
    element: root,
    show,
    setLine,
    hide,
    get visible() { return showing; },
  };
}
