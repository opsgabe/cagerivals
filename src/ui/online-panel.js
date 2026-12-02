// "Play online" panel: host a game (shows a room code) or join one with a code, then shows the ping.
//
// createOnlinePanel({ root, fight, onOnline }) builds the panel in `root`. It connects through src/net/,
// hands the link to the fight (fight.goOnline / fight.receive), and goes back to playing the CPU when
// the connection ends. onOnline(true | false) lets the page switch to play mode.

import { hostRoom, joinRoom, normalizeCode } from '../net/connection.js';

export function createOnlinePanel({ root, fight, onOnline = () => {} }) {
  root.innerHTML = `
    <button type="button" class="online-toggle">Play online</button>
    <div class="online-body" hidden>
      <div class="online-choose">
        <button type="button" class="online-host">Host a game</button>
        <form class="online-join">
          <input class="online-code" maxlength="4" autocomplete="off" spellcheck="false" placeholder="CODE" aria-label="Room code">
          <button type="submit">Join</button>
        </form>
      </div>
      <p class="online-status" role="status"></p>
      <button type="button" class="online-leave" hidden>Leave</button>
    </div>`;
  const $ = (sel) => root.querySelector(sel);
  const body = $('.online-body'), choose = $('.online-choose'), status = $('.online-status'), leave = $('.online-leave');
  const codeInput = $('.online-code');

  let link = null;
  let waiting = null; // a hosted room still waiting for a guest
  let pingTimer = 0;

  const setStatus = (text, kind = '') => { status.textContent = text; status.dataset.kind = kind; };
  const busy = (on) => { for (const b of choose.querySelectorAll('button, input')) b.disabled = on; };

  function connected(newLink) {
    link = newLink;
    waiting = null;
    choose.hidden = true;
    leave.hidden = false;
    fight.goOnline({ role: link.role, send: link.send, rtt: link.rtt });
    link.onMessage((msg) => fight.receive(msg));
    link.onClose((reason) => ended(reason));
    onOnline(true);
    const show = () => {
      const ms = Math.round(link.rtt());
      setStatus(`Online · room ${link.code} · you are ${link.role === 'host' ? 'red' : 'blue'} · ping ${ms ? `${ms} ms` : '...'}`, ms > 150 ? 'warn' : 'ok');
    };
    show();
    pingTimer = setInterval(show, 500);
  }

  function ended(reason) {
    clearInterval(pingTimer);
    if (link) fight.goOffline();
    link = null;
    choose.hidden = false;
    leave.hidden = true;
    busy(false);
    setStatus(reason ? `${reason} Back to fighting the CPU.` : '', 'error');
    onOnline(false);
  }

  $('.online-toggle').addEventListener('click', () => { body.hidden = !body.hidden; });

  $('.online-host').addEventListener('click', async () => {
    busy(true);
    try {
      const room = await hostRoom({ onStatus: (t) => setStatus(t) });
      waiting = room;
      leave.hidden = false;
      setStatus(`Room code: ${room.code} · send it to your opponent. Waiting...`, 'code');
      connected(await room.ready);
    } catch (err) {
      if (waiting) waiting = null;
      leave.hidden = true;
      busy(false);
      setStatus(err.message, 'error');
    }
  });

  $('.online-join').addEventListener('submit', async (event) => {
    event.preventDefault();
    const code = normalizeCode(codeInput.value);
    codeInput.value = code;
    busy(true);
    try {
      connected(await joinRoom(code, { onStatus: (t) => setStatus(t) }));
      codeInput.blur();
    } catch (err) {
      busy(false);
      setStatus(err.message, 'error');
    }
  });
  codeInput.addEventListener('input', () => { codeInput.value = normalizeCode(codeInput.value); });

  leave.addEventListener('click', () => {
    if (link) { link.close(); return; } // ended() runs from the link's close event
    if (waiting) { waiting.ready.cancel(); waiting = null; }
    leave.hidden = true;
    busy(false);
    setStatus('');
  });

  return { get online() { return !!link; } };
}
