// The broadcast scorebug: one thin dark bar low on the screen with both
// fighters' names and records, the CR mark, the round clock in its own cell,
// the round and a pip for each scheduled round, a thin corner-colour edge at
// each end, and a small gold tab under it with the bout name.
// The red corner is always on the left and blue on the right, whichever
// fighter the player picked. It builds its own DOM inside the parent it is
// given, never blocks clicks or taps meant for the canvas, and only writes to
// the page when a shown value changed, because render() runs every frame.
//
//   const bug = createScorebug(document.getElementById('ui'));
//   bug.setCorners(['red', 'blue']);              // corner of fight index 0, 1
//   bug.setFighters([{ name: 'Mercer', record: '7-2-0' }, { name: 'Vance Jr.', record: '' }]);
//   bug.setBout('Lightweight bout');
//   bug.show();                                    // then, once per drawn frame:
//   bug.render(fight.getState());
//
// What it reads from the state: round, rounds, timeLeft, phase and
// breakLeft, plus each fighter's name when setFighters() gave none.
// - timeLeft null: no clock and no round chip, only the names and the mark.
// - phase 'break': 'BREAK' and the rest countdown, the chip reads 'END R1'
//   (on a narrow screen just an outlined 'R1').
// The clock has the middle of the bar to itself, so it stays in the same
// place whatever the names say and whether it is a round or the break.
// - The last 10 seconds of a round: the clock turns urgent (colour, weight
//   and an outline, so it does not rely on colour alone).
//
// The bar appears after show() AND the first render() that follows it. The
// ticking clock is not a live region: screen readers get one label for the
// whole bar, rewritten only when the names, the round or the break change.
// Styles live in scorebug.css; it needs base.css for the tokens.

const URGENT_SECONDS = 10;
const SCALES = [0.85, 1, 1.15];
const MOST_PIPS = 5;

// The two slots, left to right. Red is always left; the bar's label says the
// corners in words, so a corner is never told apart by colour alone.
const SLOTS = [
  { corner: 'red', word: 'RED', letter: 'R', spoken: 'Red' },
  { corner: 'blue', word: 'BLUE', letter: 'B', spoken: 'Blue' },
];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const cleanText = (value) => (typeof value === 'string' ? value.trim() : '');
const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const isRound = (value) => Number.isInteger(value) && value >= 1;

// '7-2-0', or { wins: 7, losses: 2, draws: 0 }. Anything else is unknown and
// hides the chip.
function cleanRecord(value) {
  if (typeof value === 'string') return /^\d{1,3}-\d{1,3}(-\d{1,3})?$/.test(value.trim()) ? value.trim() : '';
  if (value && typeof value === 'object') {
    const parts = [value.wins, value.losses, value.draws];
    if (parts.every((n) => Number.isInteger(n) && n >= 0)) return parts.join('-');
  }
  return '';
}

// 62 -> '1:02'. Whole seconds, rounded up, so 0:00 only shows at the bell.
function clockText(seconds) {
  const whole = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

// The surname, for a narrow screen: the last word that is not a suffix such
// as Jr. 'Vance Jr.' -> 'Vance'. One word stays as it is.
const SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv']);
function shortName(name) {
  const words = name.split(/\s+/).filter((word) => !SUFFIXES.has(word.toLowerCase().replace(/\.$/, '')));
  return words.length ? words[words.length - 1] : name;
}

// '7-2-0' -> '7 wins, 2 losses, 0 draws' for the spoken label.
function spokenRecord(record) {
  const [w, l, d] = record.split('-').map(Number);
  const part = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const parts = [part(w, 'win', 'wins'), part(l, 'loss', 'losses')];
  if (Number.isInteger(d)) parts.push(part(d, 'draw', 'draws'));
  return parts.join(', ');
}

function buildSide({ corner, word, letter }) {
  const root = el('div', `cr-scorebug-side cr-scorebug-${corner}`);
  const record = el('span', 'cr-scorebug-record');
  record.hidden = true;
  // The whole name, and the surname alone that a narrow screen shows instead.
  const name = el('span', 'cr-scorebug-name');
  const fullName = el('span', 'cr-scorebug-name-full');
  const surname = el('span', 'cr-scorebug-name-short');
  name.append(fullName, surname);
  root.append(record, name);

  // A short block in the corner colour with the corner's name on it, or
  // just its first letter on a narrow screen.
  const stripe = el('span', `cr-scorebug-stripe cr-scorebug-stripe-${corner}`);
  stripe.append(el('span', 'cr-scorebug-stripe-word', word), el('span', 'cr-scorebug-stripe-letter', letter));
  return {
    root, record, fullName, surname, stripe,
    // What is on screen now, so render() can skip values that did not change.
    // spokenName keeps the name as given, for the label.
    nameText: null, spokenName: '', recordText: null,
  };
}

export function createScorebug(parent) {
  const element = el('div', 'cr-scorebug');
  element.setAttribute('role', 'group');

  // Everything inside is drawn for the eye; the label on the group says it.
  // Three parts: the red half, the clock in the middle, the blue half. The
  // mark and BREAK sit on the clock's left, the round and pips on its right.
  const bar = el('div', 'cr-scorebug-bar');
  bar.setAttribute('aria-hidden', 'true');
  const sides = SLOTS.map(buildSide);

  const mark = el('span', 'cr-scorebug-mark');
  mark.append(el('span', 'cr-scorebug-mark-long', 'CAGE RIVALS'), el('span', 'cr-scorebug-mark-short', 'CR'));
  const breakWord = el('span', 'cr-scorebug-break', 'BREAK');
  const clock = el('span', 'cr-scorebug-clock');
  const roundChip = el('span', 'cr-scorebug-round');
  const pips = el('span', 'cr-scorebug-pips');
  const pipList = [];
  for (let i = 0; i < MOST_PIPS; i++) pipList.push(pips.appendChild(el('span', 'cr-scorebug-pip')));

  const lead = el('div', 'cr-scorebug-half cr-scorebug-lead');
  lead.append(sides[0].root, sides[0].stripe, mark, breakWord);
  const trail = el('div', 'cr-scorebug-half cr-scorebug-trail');
  trail.append(roundChip, pips, sides[1].stripe, sides[1].root);
  bar.append(lead, clock, trail);

  const bout = el('div', 'cr-scorebug-bout');
  bout.setAttribute('aria-hidden', 'true');
  bout.hidden = true;

  element.append(bar, bout);
  parent.append(element);

  // ---- What is on screen now ----
  const shown = {
    live: false, timed: null, breaking: null, urgent: null, clock: null,
    chip: null, pips: null, done: null, current: null, label: null, bout: null, scale: null,
  };

  let visible = false;     // show() was called
  let hasState = false;    // render() ran since show()
  let corners = ['red', 'blue'];
  let fighters = [{ name: '', record: '' }, { name: '', record: '' }];
  let boutText = '';

  function setLive() {
    const on = visible && hasState;
    if (shown.live === on) return;
    shown.live = on;
    element.classList.toggle('cr-scorebug-live', on);
  }

  // The fight index shown in each slot: the left slot is red, the right blue.
  function indexFor(slot) {
    const found = corners.indexOf(SLOTS[slot].corner);
    return found === -1 ? slot : found;
  }

  function renderSide(slot, state) {
    const side = sides[slot];
    const index = indexFor(slot);
    const given = fighters[index] || {};
    const fromState = state.fighters?.[index]?.name;
    const spoken = cleanText(given.name) || cleanText(fromState);
    const name = spoken.toUpperCase();
    side.spokenName = spoken;
    if (side.nameText !== name) {
      side.nameText = name;
      side.fullName.textContent = name;
      side.surname.textContent = shortName(name);
    }
    const record = given.record;
    if (side.recordText !== record) {
      side.recordText = record;
      side.record.textContent = record;
      side.record.hidden = record === '';
    }
  }

  // Rounds already fought: the round before this one, plus this one once its
  // bell has gone (a break, or a fight that went the distance).
  function roundsDone(state, round, rounds) {
    let done = round - 1;
    if (state.phase === 'break') done = round;
    else if ((state.phase === 'over' || state.phase === 'ko') && isNumber(state.timeLeft) && state.timeLeft <= 0) done = round;
    return Math.min(Math.max(done, 0), rounds);
  }

  function renderCentre(state) {
    const timed = isNumber(state.timeLeft);
    if (shown.timed !== timed) {
      shown.timed = timed;
      element.classList.toggle('cr-scorebug-timed', timed);
    }
    const round = isRound(state.round) ? state.round : 1;
    const rounds = isRound(state.rounds) ? Math.min(state.rounds, MOST_PIPS) : 0;
    const breaking = timed && state.phase === 'break';
    if (shown.breaking !== breaking) {
      shown.breaking = breaking;
      element.classList.toggle('cr-scorebug-breaking', breaking);
    }

    let seconds = 0;
    if (breaking) seconds = isNumber(state.breakLeft) ? state.breakLeft : 0;
    else if (timed) seconds = state.timeLeft;
    const live = state.phase === 'fight' || state.phase === 'knockdown';
    const urgent = timed && !breaking && live && seconds > 0 && seconds <= URGENT_SECONDS;
    if (shown.urgent !== urgent) {
      shown.urgent = urgent;
      element.classList.toggle('cr-scorebug-urgent', urgent);
    }

    const time = timed ? clockText(seconds) : '';
    if (shown.clock !== time) {
      shown.clock = time;
      clock.textContent = time;
    }

    // 'END ' is its own part so a narrow screen can leave it out and keep the
    // chip the same width in the break.
    const chip = timed ? `${breaking ? 'END ' : ''}R${round}` : '';
    if (shown.chip !== chip) {
      shown.chip = chip;
      roundChip.replaceChildren();
      if (breaking) roundChip.append(el('span', 'cr-scorebug-round-end', 'END '));
      if (timed) roundChip.append(`R${round}`);
    }

    const done = timed ? roundsDone(state, round, rounds) : 0;
    const current = breaking ? 0 : round;
    const pipCount = timed ? rounds : 0;
    if (shown.pips !== pipCount || shown.done !== done || shown.current !== current) {
      shown.pips = pipCount;
      shown.done = done;
      shown.current = current;
      pipList.forEach((pip, i) => {
        pip.hidden = i >= pipCount;
        pip.classList.toggle('cr-scorebug-pip-done', i < done);
        pip.classList.toggle('cr-scorebug-pip-now', i + 1 === current && i >= done);
      });
      pips.hidden = pipCount === 0;
    }
    return { timed, round, rounds, breaking };
  }

  // The one line a screen reader hears for the bar. It changes with the
  // names, the round or the break, never with the clock.
  function renderLabel({ timed, round, rounds, breaking }) {
    const parts = sides.map((side, slot) => {
      const who = side.spokenName || 'unnamed';
      const record = side.recordText ? `, ${spokenRecord(side.recordText)}` : '';
      return `${SLOTS[slot].spoken} corner ${who}${record}`;
    });
    let label = `Scorebug. ${parts[0]}, against ${parts[1]}.`;
    if (timed) {
      const of = rounds ? ` of ${rounds}` : '';
      label += breaking ? ` Break after round ${round}${of}.` : ` Round ${round}${of}.`;
    }
    if (boutText) label += ` ${boutText}.`;
    if (shown.label !== label) {
      shown.label = label;
      element.setAttribute('aria-label', label);
    }
  }

  function renderBout() {
    const text = boutText.toUpperCase();
    if (shown.bout === text) return;
    shown.bout = text;
    bout.textContent = text;
    bout.hidden = text === '';
  }

  function render(state) {
    // A broken state is the contract checker's to report; the bar keeps its
    // last picture rather than throwing inside the game loop.
    if (!state || typeof state !== 'object') return;
    if (!hasState) {
      hasState = true;
      setLive();
    }
    renderSide(0, state);
    renderSide(1, state);
    const centreState = renderCentre(state);
    renderBout();
    renderLabel(centreState);
  }

  // ['red', 'blue'] or ['blue', 'red']: the corner of fight index 0 and 1.
  function setCorners(list) {
    const next = Array.isArray(list) && list[0] === 'blue' && list[1] === 'red' ? ['blue', 'red'] : ['red', 'blue'];
    corners = next;
    // The slots pick this up on the next render().
  }

  // [{ name, record }, { name, record }] by fight index. A missing name falls
  // back to the one in getState(); an unknown record hides its chip.
  function setFighters(list) {
    const next = Array.isArray(list) ? list : [];
    fighters = [0, 1].map((i) => ({ name: cleanText(next[i]?.name), record: cleanRecord(next[i]?.record) }));
  }

  function setBout(text) {
    boutText = cleanText(text);
  }

  // 0.85, 1 or 1.15, from the HUD size setting. Anything else snaps to the
  // nearest of those.
  function setScale(value) {
    const wanted = isNumber(value) ? value : 1;
    const scale = SCALES.reduce((best, s) => (Math.abs(s - wanted) < Math.abs(best - wanted) ? s : best), 1);
    if (shown.scale === scale) return;
    shown.scale = scale;
    element.style.setProperty('--cr-scorebug-scale', String(scale));
  }

  setScale(1);

  return {
    element,

    show() {
      visible = true;
      setLive();
    },

    // The next show() waits for a fresh render(), so a new fight never shows
    // the last one's clock.
    hide() {
      visible = false;
      hasState = false;
      setLive();
    },

    render,
    setCorners,
    setFighters,
    setBout,
    setScale,
  };
}
