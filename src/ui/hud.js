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
// - A 'message' event with callout: true (MISS, GRAZE, CLEAN, COUNTER!, GUARD,
//   COOLDOWN ...) shows as a small line for a moment, below every other flash.
// - Once the phase is 'over' the centre message and the prompts go away,
//   because the result panel takes that space.
// - The prompts fade a while after the fight starts. A state with
//   walkIn: true (the fighters still walking to the cage) holds them up
//   until the walk-in ends, so the fade counts from the first bell.
// - While getState().ground is set (the ground game), a slanted red and blue
//   tug-of-war bar sits under the clock: the red share is the red fighter's
//   hold on the contest, and it slides as the two mash Space. Full red or
//   full blue ends it. It is decoration for sighted players: the centre
//   message says what to do, so the bar is hidden from screen readers.
// - setPaused(true) dims everything and hides the centre message. hide()
//   also clears it, so a new fight never starts dimmed.
// - For a rematch call reset() BEFORE fight.restart(), so the FIGHT! flash
//   that restart sends is not wiped again.
//
// Online matches (see issue #11) add three settings, all optional; a page that
// never calls them gets the offline HUD unchanged:
//
//   hud.setCorners(['blue', 'red']);   // the corner of fight index 0 and 1
//   hud.setFighterNames(['Kai', 'Rook']);
//   hud.setConnection({ level: 'warn', text: 'Opponent reconnecting: 14 s' });   // or 'bad', 'good'
//   hud.setClock(false);               // the scorebug has the clock: no ROUND and time here
//
// - The fight always runs the local player as index 0. A guest is the blue
//   corner in the lobby and the result, so setCorners(['blue', 'red']) puts
//   index 0 in the blue bar on the right and index 1 in the red bar on the
//   left. Names, labels, the knockdown line and what the live region says all
//   follow the fighter, not the bar.
// - setFighterNames gives display names by fight index; the local player's
//   bar gets a 'You' tag so the player can find their own bar either side.
// - setConnection(null) hides the connection chip. It sits under the clock,
//   clear of the bars and the fighters, and shows even before the first
//   render(), like the notice line. hide() and reset() do not clear it: the
//   page owns the connection and clears it itself.
//
// It needs dialogs.css for the shared kbd.cr-key, .cr-corner-tag and
// .cr-visually-hidden classes, and base.css for the tokens.

const FLASH_MS = 800;
const START_FLASH_MS = 1200;
const CALLOUT_MS = 600;
const METER_STEPS = 10;
// The key prompt line fades out once the fight has run this long (from the
// end of the walk-in, when there is one), and again this long after a resume.
const PROMPTS_QUIET_MS = 8000;
const PROMPTS_RESUME_MS = 4000;
// Health at or under these shares turns the bar amber, then red.
const HEALTH_MID = 50;
const HEALTH_LOW = 25;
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
  callout: 2,   // the word for a strike just thrown or refused: MISS, GRAZE, CLEAN, COOLDOWN ...
  exhausted: 3,
  move: 4,      // takedown, sprawl, parry, check kick
  start: 4,     // FIGHT!
  count: 5,
  result: 6,
});

// The main line of the result and what the live region says for it, by the
// ko event's method. Anything not listed (or no method) reads as a knockout.
const METHOD_WORDS = {
  tko: 'TKO', submission: 'SUBMISSION', decision: 'DECISION', forfeit: 'FORFEIT', 'no-contest': 'NO CONTEST',
};
const METHOD_SPOKEN = {
  tko: 'Technical knockout', submission: 'Submission', decision: 'Decision', forfeit: 'Forfeit', 'no-contest': 'No contest',
};

// A tag beside the local player's display name, so their bar is easy to find
// when it is on the right in an online match. It is its own element next to
// the corner tag, not part of the name, so a narrow screen shortens the name
// and never cuts the tag.
const YOU_MARK = 'You';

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
  const you = el('span', 'cr-bar-you', YOU_MARK);
  you.hidden = true;
  // One text run after the tag, so a narrow screen can cut it with an
  // ellipsis as a whole.
  const text = el('span', 'cr-bar-text');
  const who = el('span', 'cr-bar-who');
  const label = el('span', 'cr-bar-label');
  const stats = el('span', 'cr-bar-stats');
  text.append(who, label, stats);
  name.append(corner, you, text);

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
    root, who, you, label, stats, ghost, fill, stamina, sfill, lost,
    // What is on screen now, so render() can skip values that did not change.
    name: null, labelText: null, statsText: null, isYou: null,
    health: null, level: null, energy: null, lostShare: null, tired: null,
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

  // The connection chip under the clock. It is a status line of its own, so
  // it is kept out of the aria-hidden top row. `spoken` holds what a screen
  // reader hears; it only changes when the page says something new, so a
  // countdown on screen does not get read out every second.
  const connection = el('div', 'cr-hud-conn');
  connection.hidden = true;
  const connectionText = el('span', 'cr-hud-conn-text');
  connectionText.setAttribute('aria-hidden', 'true');
  const connectionSpoken = el('span', 'cr-visually-hidden');
  connectionSpoken.setAttribute('role', 'status');
  connection.append(connectionText);

  const head = el('div', 'cr-hud-head');
  head.append(top, connection);

  const message = el('div', 'cr-hud-msg');
  message.setAttribute('aria-hidden', 'true');
  const mainLine = el('div', 'cr-hud-msg-main');
  const subLine = el('div', 'cr-hud-msg-sub');
  const meter = el('div', 'cr-hud-meter');
  const cells = [];
  for (let i = 0; i < METER_STEPS; i++) cells.push(meter.appendChild(el('span', 'cr-hud-meter-cell')));
  message.append(mainLine, subLine, meter);

  // The ground game's tug of war: a slanted bar, red on the left, blue on the right, the line between them slides.
  const tug = el('div', 'cr-hud-tug');
  tug.setAttribute('aria-hidden', 'true');
  tug.hidden = true;
  const tugLabel = el('div', 'cr-hud-tug-label', 'MASH SPACE');
  const tugBar = el('div', 'cr-hud-tug-bar');
  const tugRed = el('div', 'cr-hud-tug-red');
  const tugBlue = el('div', 'cr-hud-tug-blue');
  tugBar.append(tugRed, tugBlue);
  tug.append(tugLabel, tugBar);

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

  element.append(head, message, tug, bottom, live, connectionSpoken);
  parent.append(element);

  // ---- What is on screen now ----
  const shown = {
    live: false, over: false, paused: false, clock: false, round: null, time: null,
    main: '', sub: '', cells: -1, tone: '', notice: '', prompts: '',
    connection: '', connectionLevel: '', connectionSpoken: '', tug: -1,
  };

  // ---- Message state ----
  let clockOn = true;       // setClock(): the round and clock are drawn here
  let visible = false;      // show() was called
  let hasState = false;     // render() ran since show()
  let flashText = '';
  let flashTone = '';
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
  let promptsTimer = 0;
  let walkingIn = false; // the last state said the fighters are still walking in

  // ---- What the live region already said for this fight ----
  let wasDown = false;
  let wasDownFighter = 0;
  let saidEnd = false;
  let announceTimer = 0;

  // Labels the page gave, by fight index. A label from getState() is the fallback.
  let labels = ['', ''];
  // Display names the page gave, by fight index; empty means the name in getState().
  let names = ['', ''];
  // The bar each fight index is drawn in. Offline index 0 is red on the left.
  let slots = [bars[0], bars[1]];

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
  // Online the bar shows a display name, so the local player (always index
  // 0) is heard as 'you' through the page's names rather than the bar text.
  function spokenName(index) {
    if (names[index]) return names[index];
    const bar = slots[index];
    return bar.name || bar.labelText || (bar === bars[0] ? CORNERS[0] : CORNERS[1]).tag.toLowerCase();
  }

  function isYou(index) {
    if (names[0]) return index === 0;
    return spokenName(index).toLowerCase() === 'you';
  }

  function announceDown(index) {
    announce(isYou(index) ? 'Knockdown, you are down' : `Knockdown, ${spokenName(index)} is down`);
  }

  function announceUp(index) {
    announce(isYou(index) ? 'You are back up' : `${spokenName(index)} is back up`);
  }

  function announceEnd() {
    if (saidEnd) return;
    saidEnd = true;
    announce(METHOD_SPOKEN[method] || 'Fight over');
  }

  // The prompt line shows at the start of a fight and on pause, then fades.
  function quietPrompts(afterMs) {
    if (promptsTimer) clearTimeout(promptsTimer);
    promptsTimer = 0;
    prompts.classList.remove('cr-hud-prompts-quiet');
    if (afterMs === null) return;
    promptsTimer = setTimeout(() => {
      promptsTimer = 0;
      prompts.classList.add('cr-hud-prompts-quiet');
    }, afterMs);
  }

  function clearFlash() {
    if (flashTimer) clearTimeout(flashTimer);
    flashTimer = 0;
    flashText = '';
    flashTone = '';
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
      sub = downFighter === 0 ? 'MASH SPACE TO GET UP!' : names[1] ? `${names[1].toUpperCase()} IS DOWN!` : 'CPU IS DOWN!';
      filled = downCells;
      tone = 'count';
    } else {
      main = flashText;
      tone = flashTone;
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

  function flash(text, priority, ms = FLASH_MS, flashedTone = '') {
    // The result and the knockdown count are never replaced by a flash, and
    // a flash never replaces a more important one that is still showing.
    if (ended || down) return;
    if (flashText && flashPriority > priority) return;
    clearFlash();
    flashText = text;
    flashTone = flashedTone;
    flashPriority = priority;
    flashTimer = setTimeout(() => {
      flashTimer = 0;
      flashText = '';
      flashTone = '';
      flashPriority = 0;
      paintMessage();
    }, ms);
    paintMessage();
  }

  function renderBar(bar, fighter, index) {
    const name = names[index] || cleanText(fighter.name);
    if (bar.name !== name) {
      bar.name = name;
      bar.who.textContent = name;
    }
    const isYouBar = index === 0 && Boolean(names[0]);
    if (bar.isYou !== isYouBar) {
      bar.isYou = isYouBar;
      bar.you.hidden = !isYouBar;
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
    const level = health > HEALTH_MID ? 'high' : health > HEALTH_LOW ? 'mid' : 'low';
    if (bar.level !== level) {
      bar.level = level;
      bar.root.dataset.level = level;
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
    const timed = clockOn && typeof state.timeLeft === 'number' && Number.isFinite(state.timeLeft);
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

  // The tug of war: ground is getState().ground ({ top, control }) or null. control is the top fighter's share of the
  // contest; the bar is red on the left, so it shows the share of whoever fights from the red corner.
  function renderTug(ground) {
    const on = Boolean(ground) && Number.isFinite(ground.control);
    let percent = -1;
    if (on) {
      const topShare = clamp(ground.control, 0, 1);
      const redIsTop = (ground.top === 1 ? 1 : 0) === (slots[0] === bars[0] ? 0 : 1);
      percent = Math.round((redIsTop ? topShare : 1 - topShare) * 1000) / 10;
    }
    if (shown.tug === percent) return;
    shown.tug = percent;
    tug.hidden = !on;
    if (on) tugRed.style.flexBasis = `${percent}%`;
  }

  function render(state) {
    // A broken state is the contract checker's to report; the HUD keeps its
    // last picture rather than throwing inside the game loop.
    if (!state || !Array.isArray(state.fighters) || !state.fighters[0] || !state.fighters[1]) return;
    if (!hasState) {
      hasState = true;
      setLive();
    }
    renderBar(slots[0], state.fighters[0], 0);
    renderBar(slots[1], state.fighters[1], 1);
    renderClock(state);

    const walkIn = state.walkIn === true;
    if (walkIn !== walkingIn) {
      walkingIn = walkIn;
      if (!shown.paused) quietPrompts(walkIn ? null : PROMPTS_QUIET_MS);
    }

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

    renderTug(ended ? null : state.ground);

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
        quietPrompts(PROMPTS_QUIET_MS);
        break;
      case 'exhausted':
        if (event.fighter === 0) flash('GASSED OUT!', PRIORITY.exhausted);
        break;
      case 'parry':
        // by: who parried. A fight that does not say reads as the player's parry.
        flash(event.by === 1 ? 'PARRIED!' : 'PARRY!', PRIORITY.move);
        break;
      case 'message':
        // The fight's on-screen text. Only its callouts (the word for the strike just thrown or refused) are shown here:
        // the rest has an event of its own above, and the count and the result are drawn from the state.
        if (event.callout === true && typeof event.text === 'string' && event.text !== '') {
          flash(event.text, PRIORITY.callout, CALLOUT_MS, 'callout');
        }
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

  // labels: [label0, label1] by fight index, e.g. the model names from the
  // roster. Offline index 0 is red and 1 is blue; setCorners can swap the
  // bars, and the labels follow their fighters. A missing or empty label falls
  // back to the one in getState(), if any.
  function setFighterLabels(list) {
    const next = Array.isArray(list) ? list : [];
    labels = [cleanText(next[0]), cleanText(next[1])];
    // The bars pick these up on the next render(); nothing to write until then.
  }

  // names: [name0, name1] by fight index, or null to use the names in
  // getState() ('You' and 'CPU' offline).
  function setFighterNames(list) {
    const next = Array.isArray(list) ? list : [];
    names = [cleanText(next[0]), cleanText(next[1])];
    // Picked up by the next render(), like the labels.
  }

  // corners: the corner of fight index 0 and 1, ['red', 'blue'] (the default)
  // or ['blue', 'red']. Anything else is read as the default.
  function setCorners(corners) {
    const swapped = Array.isArray(corners) && corners[0] === 'blue' && corners[1] === 'red';
    const next = swapped ? [bars[1], bars[0]] : [bars[0], bars[1]];
    if (next[0] === slots[0]) return;
    slots = next;
    // Each bar now shows the other fighter: forget what it showed, so the
    // next render() writes everything. Call it before the fight starts; the
    // ghost would otherwise slide across from the other fighter's health.
    for (const bar of bars) {
      bar.name = null;
      bar.isYou = null;
      bar.labelText = null;
      bar.statsText = null;
      bar.health = null;
      bar.level = null;
      bar.energy = null;
      bar.lostShare = null;
      bar.tired = null;
    }
  }

  // value: null to hide the chip, or { level: 'warn' | 'bad' | 'good', text, spoken? }.
  // 'good' is for a short all-clear ('Rook is back') before the chip goes.
  // `spoken` is what a screen reader hears; without it, `text` is used. Give
  // a steady `spoken` ('Opponent reconnecting') when `text` counts down.
  function setConnection(value) {
    const text = value ? cleanText(value.text) : '';
    const level = text ? (['bad', 'good'].includes(value.level) ? value.level : 'warn') : '';
    const spoken = text ? cleanText(value.spoken) || text : '';
    if (shown.connection !== text) {
      shown.connection = text;
      connectionText.textContent = text;
      connection.hidden = text === '';
    }
    if (shown.connectionLevel !== level) {
      shown.connectionLevel = level;
      connection.dataset.level = level;
    }
    if (shown.connectionSpoken !== spoken) {
      shown.connectionSpoken = spoken;
      connectionSpoken.textContent = spoken;
    }
  }

  // false while another part of the page (the scorebug) shows the round
  // and clock, so the screen never has two clocks. Takes effect on the next
  // render().
  function setClock(on) {
    clockOn = Boolean(on);
  }

  function setPaused(value) {
    const paused = Boolean(value);
    if (shown.paused === paused) return;
    shown.paused = paused;
    element.classList.toggle('cr-hud-paused', paused);
    quietPrompts(paused || walkingIn ? null : PROMPTS_RESUME_MS);
  }

  // Clears the message line, the notice and the live region. The bars keep
  // their last values until the next render(), so a rematch does not blink.
  function reset() {
    clearFlash();
    quietPrompts(null);
    walkingIn = false;
    clearAnnouncement();
    ended = false;
    over = false;
    winner = null;
    method = '';
    down = false;
    wasDown = false;
    saidEnd = false;
    setOver(false);
    renderTug(null);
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
    setFighterNames,
    setCorners,
    setConnection,
    setPaused,
    setClock,
  };
}
