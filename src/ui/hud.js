// The fight HUD: a health and stamina bar for each fighter at the top, the
// round clock between them, one centred message line, the key help strip at
// the bottom and a small notice line. It builds its own DOM inside the parent
// it is given, never blocks clicks or taps meant for the canvas, and only
// writes to the page when a shown value changed, because render() runs on
// every drawn frame.
//
//   const hud = createHud(document.getElementById('ui'));
//   fight.onEvent(hud.handleEvent);
//   hud.show();                        // then, once per drawn frame:
//   hud.render(fight.getState());
//
// How the parts show and hide:
// - The bars, message and key help appear after show() AND the first render()
//   that follows it, so they never show values left over from an older fight.
// - The notice line shows whenever setNotice() was given a text, even while
//   the rest is hidden (the walkout uses it). hide() and reset() clear it.
// - For a rematch call reset() BEFORE fight.restart(), so the FIGHT! flash
//   that restart sends is not wiped again.

const FLASH_MS = 800;
const METER_STEPS = 10;
const RESULT_HINT = 'Enter or tap: rematch · Esc: change fighters';
const SEP = ' · ';

// Key help. A word in [square brackets] is drawn as a key cap.
const HELP_ROWS = [
  ['Move', '[WASD] move · [Shift] sprint'],
  ['Strike', '[Q] jab · [E] cross · [R] uppercut (Shift: hook / hook / overhand · V: elbow / elbow / knee · hold S: to the body) · [F] body kick (W front · D head · A thigh · S calf · Shift spinning · V knee) · [C] takedown'],
  ['Defend', '[Space] guard, tap to parry (+Shift body guard · +A/D slip · +S pull back · +W duck · +F check kick, hold vs takedown to sprawl)'],
  ['Other', '[H] hitboxes · [B] camera · [M] sound · [Esc] menu · [G] glow · [P] frame counter'],
];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const clamp = (value, low, high) => (value > low ? (value < high ? value : high) : low);
// Bars move in half percent steps, which is finer than a pixel on most screens.
const halfSteps = (value) => (Number.isFinite(value) ? clamp(Math.round(value * 2) / 2, 0, 100) : 0);

function buildBar(side) {
  const root = el('div', `cr-bar cr-bar-${side}`);
  const name = el('div', 'cr-bar-name');
  const who = el('span', 'cr-bar-who');
  const stats = el('span', 'cr-bar-stats');
  name.append(who, stats);

  const track = el('div', 'cr-bar-track');
  const ghost = el('div', 'cr-bar-ghost');
  const fill = el('div', 'cr-bar-fill');
  track.append(ghost, fill);

  const stamina = el('div', 'cr-bar-stamina');
  const sfill = el('div', 'cr-bar-sfill');
  const lost = el('div', 'cr-bar-lost');
  stamina.append(sfill, lost);

  root.append(name, track, stamina);
  return {
    root, who, stats, ghost, fill, stamina, sfill, lost,
    // What is on screen now, so render() can skip values that did not change.
    name: null, cm: null, kg: null, health: null, energy: null, lostShare: null, tired: null,
  };
}

function buildHelp() {
  const help = el('div', 'cr-hud-help');
  for (const [label, text] of HELP_ROWS) {
    const line = el('div', 'cr-hud-help-text');
    text.split(/\[([^\]]+)\]/).forEach((part, index) => {
      if (index % 2 === 1) line.append(el('kbd', 'cr-key', part));
      else if (part) line.append(part);
    });
    help.append(el('div', 'cr-hud-help-label', label), line);
  }
  return help;
}

export function createHud(parent) {
  const element = el('div', 'cr-hud');

  const top = el('div', 'cr-hud-top');
  const bars = [buildBar('red'), buildBar('blue')];
  const clock = el('div', 'cr-hud-clock');
  const roundLine = el('div', 'cr-hud-round');
  const timeLine = el('div', 'cr-hud-time');
  clock.append(roundLine, timeLine);
  top.append(bars[0].root, clock, bars[1].root);

  const message = el('div', 'cr-hud-msg');
  message.setAttribute('aria-live', 'polite');
  const mainLine = el('div', 'cr-hud-msg-main');
  const subLine = el('div', 'cr-hud-msg-sub');
  const meter = el('div', 'cr-hud-meter');
  meter.setAttribute('aria-hidden', 'true');
  const cells = [];
  for (let i = 0; i < METER_STEPS; i++) cells.push(meter.appendChild(el('span', 'cr-hud-meter-cell')));
  const hintLine = el('div', 'cr-hud-msg-hint');
  message.append(mainLine, subLine, meter, hintLine);

  const bottom = el('div', 'cr-hud-bottom');
  const notice = el('div', 'cr-hud-notice');
  notice.setAttribute('role', 'status');
  notice.hidden = true;
  bottom.append(notice, buildHelp());

  element.append(top, message, bottom);
  parent.append(element);

  // ---- What is on screen now ----
  const shown = {
    live: false, clock: false, round: null, time: null,
    main: '', sub: '', cells: -1, hint: '', tone: '', notice: '',
  };

  // ---- Message state ----
  let visible = false;      // show() was called
  let hasState = false;     // render() ran since show()
  let flashText = '';
  let flashTimer = 0;
  let ended = false;        // phase is 'ko' or 'over'
  let over = false;         // phase is 'over'
  let winner = null;
  let down = false;         // a knockdown count is running
  let downFighter = 0;
  let downCount = 0;
  let downCells = 0;

  function setLive() {
    const live = visible && hasState;
    if (shown.live === live) return;
    shown.live = live;
    element.classList.toggle('cr-hud-live', live);
  }

  function clearFlash() {
    if (flashTimer) clearTimeout(flashTimer);
    flashTimer = 0;
    flashText = '';
  }

  // Works out what the message line should say and writes only what changed.
  // Order of importance: fight result, knockdown count, flash, nothing.
  function paintMessage() {
    let main = '';
    let sub = '';
    let hint = '';
    let tone = '';
    let filled = -1;
    if (ended) {
      if (winner === 0 || winner === 1) {
        main = winner === 0 ? 'KO! YOU WIN' : 'KO! YOU LOSE';
        tone = winner === 0 ? 'win' : 'lose';
      } else if (over) {
        main = 'FIGHT OVER';
      }
      if (over) hint = RESULT_HINT;
    } else if (down) {
      main = String(downCount);
      sub = downFighter === 0 ? 'MASH SPACE TO GET UP!' : 'CPU IS DOWN!';
      filled = downCells;
      tone = 'count';
    } else {
      main = flashText;
    }

    if (shown.main !== main) { shown.main = main; mainLine.textContent = main; }
    if (shown.sub !== sub) { shown.sub = sub; subLine.textContent = sub; }
    if (shown.hint !== hint) { shown.hint = hint; hintLine.textContent = hint; }
    if (shown.tone !== tone) { shown.tone = tone; message.dataset.tone = tone; }
    if (shown.cells !== filled) {
      shown.cells = filled;
      meter.classList.toggle('cr-hud-meter-on', filled >= 0);
      for (let i = 0; i < METER_STEPS; i++) cells[i].classList.toggle('cr-hud-meter-full', i < filled);
    }
  }

  function flash(text) {
    // The result and the knockdown count are never replaced by a flash.
    if (ended || down) return;
    clearFlash();
    flashText = text;
    flashTimer = setTimeout(() => {
      flashTimer = 0;
      flashText = '';
      paintMessage();
    }, FLASH_MS);
    paintMessage();
  }

  function renderBar(bar, fighter) {
    const cm = Math.round(fighter.height * 100);
    const kg = Math.round(fighter.mass);
    if (bar.name !== fighter.name) {
      bar.name = fighter.name;
      bar.who.textContent = fighter.name;
    }
    if (bar.cm !== cm || bar.kg !== kg) {
      bar.cm = cm;
      bar.kg = kg;
      bar.stats.textContent = `${SEP}${cm} cm${SEP}${kg} kg`;
    }

    const health = halfSteps(fighter.health);
    if (bar.health !== health) {
      bar.health = health;
      const scale = `scaleX(${health / 100})`;
      bar.fill.style.transform = scale;
      bar.ghost.style.transform = scale;
    }
    const energy = halfSteps(fighter.stamina);
    if (bar.energy !== energy) {
      bar.energy = energy;
      bar.sfill.style.transform = `scaleX(${energy / 100})`;
    }
    const lostShare = halfSteps(100 - fighter.maxStamina);
    if (bar.lostShare !== lostShare) {
      bar.lostShare = lostShare;
      bar.lost.style.width = `${lostShare}%`;
    }
    const tired = Boolean(fighter.exhausted);
    if (bar.tired !== tired) {
      bar.tired = tired;
      bar.stamina.classList.toggle('cr-bar-tired', tired);
    }
  }

  function renderClock(state) {
    const timed = typeof state.timeLeft === 'number' && Number.isFinite(state.timeLeft);
    if (shown.clock !== timed) {
      shown.clock = timed;
      clock.classList.toggle('cr-hud-clock-on', timed);
    }
    if (!timed) return;
    if (shown.round !== state.round) {
      shown.round = state.round;
      roundLine.textContent = `ROUND ${state.round}`;
    }
    const seconds = Math.max(0, Math.ceil(state.timeLeft));
    if (shown.time !== seconds) {
      shown.time = seconds;
      timeLine.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    }
  }

  function render(state) {
    if (!hasState) {
      hasState = true;
      setLive();
    }
    renderBar(bars[0], state.fighters[0]);
    renderBar(bars[1], state.fighters[1]);
    renderClock(state);

    over = state.phase === 'over';
    ended = over || state.phase === 'ko';
    winner = state.winner ?? null;
    const knock = ended ? null : state.knockdown;
    down = Boolean(knock);
    if (down) {
      downFighter = knock.fighter;
      downCount = Math.max(0, Math.ceil(knock.secondsLeft));
      downCells = clamp(Math.round(knock.progress * METER_STEPS), 0, METER_STEPS);
    }
    if ((ended || down) && flashText) clearFlash();
    paintMessage();
  }

  function handleEvent(event) {
    if (!event) return;
    switch (event.type) {
      case 'start':
        // A new fight: whatever the last one left on screen is out of date.
        ended = false;
        over = false;
        winner = null;
        down = false;
        flash('FIGHT!');
        break;
      case 'exhausted':
        if (event.fighter === 0) flash('GASSED OUT!');
        break;
      case 'parry':
        flash('PARRY!');
        break;
      case 'check':
        flash('CHECKED!');
        break;
      case 'takedown':
        flash('TAKEDOWN!');
        break;
      case 'takedownDefended':
        flash(event.sprawled ? 'SPRAWL!' : 'PUSHED OFF!');
        break;
      case 'cameraStyle':
        flash(`CAMERA: ${String(event.style ?? '').toUpperCase()}`);
        break;
      case 'mute':
        flash(event.muted ? 'SOUND OFF' : 'SOUND ON');
        break;
      case 'ko':
        // Show the result at once; the next render() confirms it from the state.
        clearFlash();
        ended = true;
        down = false;
        winner = event.winner ?? null;
        paintMessage();
        break;
      default:
        // 'knockdown' and 'getUp' need nothing here: the count is drawn from
        // state.knockdown in render().
        break;
    }
  }

  function setNotice(text) {
    const value = text ? String(text) : '';
    if (shown.notice === value) return;
    shown.notice = value;
    notice.textContent = value;
    notice.hidden = value === '';
  }

  // Clears the message line and the notice. The bars keep their last values
  // until the next render(), so a rematch does not blink.
  function reset() {
    clearFlash();
    ended = false;
    over = false;
    winner = null;
    down = false;
    paintMessage();
    setNotice('');
  }

  return {
    element,

    show() {
      visible = true;
      setLive();
    },

    hide() {
      visible = false;
      hasState = false;
      setLive();
      reset();
    },

    reset,
    render,
    handleEvent,
    setNotice,
  };
}
