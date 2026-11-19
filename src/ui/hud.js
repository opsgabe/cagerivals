// The fight HUD: a health and stamina bar for each corner at the top, the
// round clock between them, one centred message line, a short line of key
// prompts at the bottom and a small notice line. It builds its own DOM inside
// the parent it is given, never blocks clicks or taps meant for the canvas,
// and only writes to the page when a shown value changed, because render()
// runs on every drawn frame.
//
//   const hud = createHud(document.getElementById('ui'));
//   fight.onEvent(hud.handleEvent);
//   hud.setFighterLabels(['Male 34', 'Male 45']);
//   hud.setPrompts([{ keys: ['Esc'], action: 'Pause' }]);
//   hud.show();                        // then, once per drawn frame:
//   hud.render(fight.getState());
//
// How the parts show and hide:
// - The bars, message and prompts appear after show() AND the first render()
//   that follows it, so they never show values left over from an older fight.
// - The notice line shows whenever setNotice() was given a text, even while
//   the rest is hidden (the walkout uses it). hide() and reset() clear it.
// - Once the phase is 'over' the centre message and the prompts go away,
//   because the result panel takes that space.
// - setPaused(true) dims everything and hides the centre message. hide()
//   also clears it, so a new fight never starts dimmed.
// - For a rematch call reset() BEFORE fight.restart(), so the FIGHT! flash
//   that restart sends is not wiped again.
//
// It needs dialogs.css for the shared kbd.cr-key, .cr-corner-tag and
// .cr-visually-hidden classes, and base.css for the tokens.

const FLASH_MS = 800;
const START_FLASH_MS = 1200;
const METER_STEPS = 10;
const SEP = ' · ';
// The live region is emptied first and filled a moment later, so a screen
// reader still speaks a line that is the same as the last one ('Fight' on a
// rematch).
const ANNOUNCE_DELAY_MS = 60;

// Which centre message may replace which. A flash only replaces one of the
// same or lower importance that is still showing; the knockdown count and
// the result are drawn from the state and always win over flashes.
const PRIORITY = Object.freeze({
  status: 1,    // camera style, sound on or off
  exhausted: 2,
  move: 3,      // takedown, sprawl, parry, check kick
  start: 3,     // FIGHT!
  count: 4,
  result: 5,
});

// The main line of the result and what the live region says for it, by the
// ko event's method. Anything not listed (or no method) reads as a knockout.
const METHOD_WORDS = { tko: 'TKO', submission: 'SUBMISSION', decision: 'DECISION' };
const METHOD_SPOKEN = { tko: 'Technical knockout', submission: 'Submission', decision: 'Decision' };

const CORNERS = [
  { side: 'red', tag: 'RED' },
  { side: 'blue', tag: 'BLUE' },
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
const cleanText = (value) => (typeof value === 'string' ? value.trim() : '');

function buildBar({ side, tag }) {
  const root = el('div', `cr-bar cr-bar-${side}`);
  const name = el('div', 'cr-bar-name');
  const corner = el('span', `cr-corner-tag cr-${side} cr-bar-tag`, tag);
  // One text run after the tag, so a narrow screen can cut it with an
  // ellipsis as a whole.
  const text = el('span', 'cr-bar-text');
  const who = el('span', 'cr-bar-who');
  const label = el('span', 'cr-bar-label');
  const stats = el('span', 'cr-bar-stats');
  text.append(who, label, stats);
  name.append(corner, text);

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
    root, who, label, stats, ghost, fill, stamina, sfill, lost,
    // What is on screen now, so render() can skip values that did not change.
    name: null, labelText: null, statsText: null,
    health: null, energy: null, lostShare: null, tired: null,
  };
}

export function createHud(parent) {
  const element = el('div', 'cr-hud');

  // The bars and clock change many times a second; a screen reader hears the
  // moments that matter through the live region below instead.
  const top = el('div', 'cr-hud-top');
  top.setAttribute('aria-hidden', 'true');
  const bars = CORNERS.map(buildBar);
  const clock = el('div', 'cr-hud-clock');
  const roundLine = el('div', 'cr-hud-round');
  const timeLine = el('div', 'cr-hud-time');
  clock.append(roundLine, timeLine);
  top.append(bars[0].root, clock, bars[1].root);

  const message = el('div', 'cr-hud-msg');
  message.setAttribute('aria-hidden', 'true');
  const mainLine = el('div', 'cr-hud-msg-main');
  const subLine = el('div', 'cr-hud-msg-sub');
  const meter = el('div', 'cr-hud-meter');
  const cells = [];
  for (let i = 0; i < METER_STEPS; i++) cells.push(meter.appendChild(el('span', 'cr-hud-meter-cell')));
  message.append(mainLine, subLine, meter);

  const live = el('div', 'cr-visually-hidden');
  live.setAttribute('aria-live', 'polite');
  live.setAttribute('aria-atomic', 'true');

  const bottom = el('div', 'cr-hud-bottom');
  const notice = el('div', 'cr-hud-notice');
  notice.setAttribute('role', 'status');
  notice.hidden = true;
  const prompts = el('div', 'cr-hud-prompts');
  prompts.hidden = true;
  bottom.append(notice, prompts);

  element.append(top, message, bottom, live);
  parent.append(element);

  // ---- What is on screen now ----
  const shown = {
    live: false, over: false, paused: false, clock: false, round: null, time: null,
    main: '', sub: '', cells: -1, tone: '', notice: '', prompts: '',
  };

  // ---- Message state ----
  let visible = false;      // show() was called
  let hasState = false;     // render() ran since show()
  let flashText = '';
  let flashPriority = 0;
  let flashTimer = 0;
  let ended = false;        // phase is 'ko' or 'over'
  let over = false;         // phase is 'over'
  let winner = null;
  let method = '';          // from the ko event, when the module gives one
  let down = false;         // a knockdown count is running
  let downFighter = 0;
  let downCount = 0;
  let downCells = 0;

  // ---- What the live region already said for this fight ----
  let wasDown = false;
  let wasDownFighter = 0;
  let saidEnd = false;
  let announceTimer = 0;

  // Labels the page gave, by corner. A label from getState() is the fallback.
  let labels = ['', ''];

  function setLive() {
    const on = visible && hasState;
    if (shown.live === on) return;
    shown.live = on;
    element.classList.toggle('cr-hud-live', on);
  }

  function setOver(value) {
    if (shown.over === value) return;
    shown.over = value;
    element.classList.toggle('cr-hud-over', value);
  }

  function announce(text) {
    if (announceTimer) clearTimeout(announceTimer);
    live.textContent = '';
    announceTimer = setTimeout(() => {
      announceTimer = 0;
      live.textContent = text;
    }, ANNOUNCE_DELAY_MS);
  }

  function clearAnnouncement() {
    if (announceTimer) clearTimeout(announceTimer);
    announceTimer = 0;
    live.textContent = '';
  }

  // The name a screen reader hears for a corner: the fighter's own name
  // ('You' or 'CPU'), which says whose turn it is to get up better than a
  // model label does. The label, then the corner, stand in when there is none.
  function spokenName(index) {
    const bar = bars[index];
    return bar.name || bar.labelText || CORNERS[index].tag.toLowerCase();
  }

  function announceDown(index) {
    const name = spokenName(index);
    announce(name.toLowerCase() === 'you' ? 'Knockdown, you are down' : `Knockdown, ${name} is down`);
  }

  function announceUp(index) {
    const name = spokenName(index);
    announce(name.toLowerCase() === 'you' ? 'You are back up' : `${name} is back up`);
  }

  function announceEnd() {
    if (saidEnd) return;
    saidEnd = true;
    announce(METHOD_SPOKEN[method] || 'Knockout');
  }

  function clearFlash() {
    if (flashTimer) clearTimeout(flashTimer);
    flashTimer = 0;
    flashText = '';
    flashPriority = 0;
  }

  // Works out what the message line should say and writes only what changed.
  // Order of importance: fight result, knockdown count, flash, nothing. Once
  // the fight is over the result panel says it all, so the line is empty.
  function paintMessage() {
    let main = '';
    let sub = '';
    let tone = '';
    let filled = -1;
    if (over) {
      // Nothing: the result panel takes over.
    } else if (ended) {
      main = METHOD_WORDS[method] || 'KO';
      if (winner === 0 || winner === 1) {
        sub = winner === 0 ? 'YOU WIN' : 'YOU LOSE';
        tone = winner === 0 ? 'win' : 'lose';
      }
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
    if (shown.tone !== tone) { shown.tone = tone; message.dataset.tone = tone; }
    if (shown.cells !== filled) {
      shown.cells = filled;
      meter.classList.toggle('cr-hud-meter-on', filled >= 0);
      for (let i = 0; i < METER_STEPS; i++) cells[i].classList.toggle('cr-hud-meter-full', i < filled);
    }
  }

  function flash(text, priority, ms = FLASH_MS) {
    // The result and the knockdown count are never replaced by a flash, and
    // a flash never replaces a more important one that is still showing.
    if (ended || down) return;
    if (flashText && flashPriority > priority) return;
    clearFlash();
    flashText = text;
    flashPriority = priority;
    flashTimer = setTimeout(() => {
      flashTimer = 0;
      flashText = '';
      flashPriority = 0;
      paintMessage();
    }, ms);
    paintMessage();
  }

  function renderBar(bar, fighter, index) {
    const name = cleanText(fighter.name);
    if (bar.name !== name) {
      bar.name = name;
      bar.who.textContent = name;
    }
    // The module's own label names the fighter it actually shows (a pick that
    // failed to load is swapped for a default), so it wins over the menu's.
    const label = cleanText(fighter.label) || labels[index];
    if (bar.labelText !== label) {
      bar.labelText = label;
      bar.label.textContent = label ? `${SEP}${label}` : '';
    }
    // Compared as text: a missing height would be NaN, which never equals
    // itself and would rewrite the line on every frame.
    const cm = Math.round(fighter.height * 100);
    const kg = Math.round(fighter.mass);
    const statsText = Number.isFinite(cm) && Number.isFinite(kg) ? `${SEP}${cm} cm${SEP}${kg} kg` : '';
    if (bar.statsText !== statsText) {
      bar.statsText = statsText;
      bar.stats.textContent = statsText;
    }

    // The fill jumps to the exact value at once; the ghost behind it follows
    // through its own CSS transition, so a hit shows how much it took.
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
    const round = Number.isInteger(state.round) ? state.round : null;
    if (shown.round !== round) {
      shown.round = round;
      roundLine.textContent = round === null ? '' : `ROUND ${round}`;
    }
    const seconds = Math.max(0, Math.ceil(state.timeLeft));
    if (shown.time !== seconds) {
      shown.time = seconds;
      timeLine.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    }
  }

  function render(state) {
    // A broken state is the contract checker's to report; the HUD keeps its
    // last picture rather than throwing inside the game loop.
    if (!state || !Array.isArray(state.fighters) || !state.fighters[0] || !state.fighters[1]) return;
    if (!hasState) {
      hasState = true;
      setLive();
    }
    renderBar(bars[0], state.fighters[0], 0);
    renderBar(bars[1], state.fighters[1], 1);
    renderClock(state);

    over = state.phase === 'over';
    ended = over || state.phase === 'ko';
    winner = state.winner ?? null;
    const knock = ended ? null : state.knockdown;
    down = Boolean(knock);
    if (down) {
      downFighter = knock.fighter === 1 ? 1 : 0;
      downCount = Number.isFinite(knock.secondsLeft) ? Math.max(0, Math.ceil(knock.secondsLeft)) : 0;
      downCells = clamp(Math.round(knock.progress * METER_STEPS), 0, METER_STEPS);
    }

    // The live region follows the state rather than the optional knockdown
    // and getUp events, so it works for modules that do not send them. A
    // fight that ends with nobody winning is not a knockout; the result
    // panel says what happened.
    if (ended) {
      if (winner === 0 || winner === 1) announceEnd();
    } else if (down && (!wasDown || downFighter !== wasDownFighter)) {
      announceDown(downFighter);
    } else if (!down && wasDown) {
      announceUp(wasDownFighter);
    }
    wasDown = down;
    if (down) wasDownFighter = downFighter;

    if ((ended || down) && flashText) clearFlash();
    setOver(over);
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
        method = '';
        down = false;
        wasDown = false;
        saidEnd = false;
        setOver(false);
        clearFlash();
        flash('FIGHT!', PRIORITY.start, START_FLASH_MS);
        announce('Fight');
        break;
      case 'exhausted':
        if (event.fighter === 0) flash('GASSED OUT!', PRIORITY.exhausted);
        break;
      case 'parry':
        flash('PARRY!', PRIORITY.move);
        break;
      case 'check':
        flash('CHECKED!', PRIORITY.move);
        break;
      case 'takedown':
        flash('TAKEDOWN!', PRIORITY.move);
        break;
      case 'takedownDefended':
        flash(event.sprawled ? 'SPRAWL!' : 'PUSHED OFF!', PRIORITY.move);
        break;
      case 'cameraStyle':
        flash(`CAMERA: ${String(event.style ?? '').toUpperCase()}`, PRIORITY.status);
        break;
      case 'mute':
        flash(event.muted ? 'SOUND OFF' : 'SOUND ON', PRIORITY.status);
        break;
      case 'ko':
        // Show the result at once; the next render() confirms it from the state.
        clearFlash();
        ended = true;
        down = false;
        winner = event.winner ?? null;
        method = typeof event.method === 'string' ? event.method : '';
        announceEnd();
        paintMessage();
        break;
      default:
        // 'knockdown' and 'getUp' need nothing here: the count and what the
        // live region says are drawn from state.knockdown in render().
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

  // items: [{ keys: ['Esc'], action: 'Pause' }, ...]. Each key is one cap,
  // so 'Esc' or 'Space' is never split. An empty list hides the line.
  function setPrompts(items) {
    const list = Array.isArray(items)
      ? items
        .filter(Boolean)
        .map((item) => ({
          keys: Array.isArray(item.keys) ? item.keys.map((key) => String(key ?? '').trim()).filter(Boolean) : [],
          action: cleanText(item.action),
        }))
        .filter((item) => item.keys.length || item.action)
      : [];
    const key = JSON.stringify(list);
    if (shown.prompts === key) return;
    shown.prompts = key;

    const parts = list.map(({ keys, action }) => {
      const part = el('span', 'cr-hud-prompt');
      for (const name of keys) part.append(el('kbd', 'cr-key', name));
      if (action) part.append(el('span', 'cr-hud-prompt-action', action));
      return part;
    });
    prompts.replaceChildren(...parts);
    prompts.hidden = parts.length === 0;
  }

  // labels: [redLabel, blueLabel], e.g. the model names from the roster.
  // A missing or empty label falls back to the one in getState(), if any.
  function setFighterLabels(list) {
    const next = Array.isArray(list) ? list : [];
    labels = [cleanText(next[0]), cleanText(next[1])];
    // The bars pick these up on the next render(); nothing to write until then.
  }

  function setPaused(value) {
    const paused = Boolean(value);
    if (shown.paused === paused) return;
    shown.paused = paused;
    element.classList.toggle('cr-hud-paused', paused);
  }

  // Clears the message line, the notice and the live region. The bars keep
  // their last values until the next render(), so a rematch does not blink.
  function reset() {
    clearFlash();
    clearAnnouncement();
    ended = false;
    over = false;
    winner = null;
    method = '';
    down = false;
    wasDown = false;
    saidEnd = false;
    setOver(false);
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
      setPaused(false);
      reset();
    },

    reset,
    render,
    handleEvent,
    setNotice,
    setPrompts,
    setFighterLabels,
    setPaused,
  };
}
