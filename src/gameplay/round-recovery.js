// The recovery rule for the break between rounds, shared by the real fight and the stand-in.
// A fighter gets BREAK.heal health back but never starts the next round under BREAK.floor
// health, and his stamina refills to its current cap (a cap lost to exhaustion stays lost).
// The bars climb over the break instead of jumping; the next bell snaps whatever is left,
// so rounds 2 and later always start at the floor with a full tank.

export const BREAK = { heal: 10, floor: 50, climb: 4 };

// Targets and climb rates for one fighter at the bell. breakSeconds may be 0 (straight into the next round).
export function planRecovery(health, stamina, cap, breakSeconds) {
  const secs = Math.max(0.05, Math.min(BREAK.climb, 0.8 * (breakSeconds || 0)));
  const target = Math.max(Math.min(100, health + BREAK.heal), BREAK.floor);
  return { health: target, stamina: cap, healthRate: (target - health) / secs, staminaRate: (cap - stamina) / secs };
}

// One frame of the climb: returns the new { health, stamina }.
export function stepRecovery(plan, health, stamina, dt) {
  return {
    health: Math.min(plan.health, health + plan.healthRate * dt),
    stamina: Math.min(plan.stamina, stamina + plan.staminaRate * dt),
  };
}
