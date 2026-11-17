// Fight HUD: health and stamina bars for both fighters plus the centre message.
// createHud(root) returns { update(state), message(event), setVisible(on) }.

export function createHud(root) {
  root.innerHTML = '<div class="hud-bars"><div class="hud-bar"></div><div class="hud-bar hud-right"></div></div><div class="hud-msg"></div>';
  const bars = [...root.querySelectorAll('.hud-bar')];
  const msg = root.querySelector('.hud-msg');
  let last = '';

  return {
    update(state) {
      const key = state.fighters.map((f) => `${f.health | 0},${f.stamina | 0},${f.maxStamina | 0}`).join();
      if (key === last) return;
      last = key;
      state.fighters.forEach((f, i) => {
        bars[i].innerHTML =
          `<b>${f.name} · ${Math.round(f.height * 100)} cm · ${Math.round(f.mass)} kg</b>` +
          `<div class="hud-track"><div class="hud-hp" style="width:${f.health}%"></div></div>` +
          `<div class="hud-st" style="width:${(f.stamina * f.maxStamina) / 100}%"></div>`;
      });
    },
    message(event) {
      msg.innerHTML = event.text ? `${event.text}<small>${event.sub ?? ''}</small>` : '';
    },
    setVisible(on) {
      root.hidden = !on;
    },
  };
}
