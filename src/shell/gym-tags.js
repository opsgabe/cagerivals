// Puts what the 3D stage reports about the party's pedestals on the gym's DOM (Lobby v2, D95). The stage says where, in pixels from
// the middle of the window, the hero's pedestal and his partner's are and where the tag of the empty pedestal stands; this sets them as
// custom properties on the gym's root, which gym.css and gym-social.css turn into transforms. The tags are anchored once (the plate at
// the foot, slot 2 at the window's top) and a number only moves a transform, whatever class is on the root: the classes `no-ghost` and
// `no-room` change which transform, never a top or a bottom (D102; a test pins it, and a layout-shift pass over a tab loop checks it
// on the real page: tools/preview/shift-loop.cjs). The root is written only when a number changed by a whole pixel, so a steady picture costs the page nothing.
//
//   const paint = createTagPainter(gym.element, { measure });
//   paint({ float: true, hero: 12.3, partner: null, ghost: { dx: 410, y: 380 }, wanted: true, free: { left: 292, right: 1054 }, width: 1366 });
//   paint({ float: false });   // phones: the properties go and the plate and slots stand where the style sheet docks them
//
// The properties: --cr-tag-hero-dx, --cr-tag-partner-dx, --cr-tag-ghost-dx, --cr-tag-ghost-y and --cr-tag-slot2-dx (unitless pixels).
// The class `no-ghost` says the party has a slot to show and no room beside the hero for its pedestal, so the invite tag stands in the
// plate's row, at the side of the plate where the free width has room for it (--cr-tag-slot2-dx); `no-room` says it has room at neither
// side, and the tag is not shown (the friends list has an Invite on every row). `measure()` gives the widths the style sheet worked out,
// { plate, tag, gap } in pixels, or null; it is read at most twice a second.

const PROPS = ['--cr-tag-hero-dx', '--cr-tag-partner-dx', '--cr-tag-ghost-dx', '--cr-tag-ghost-y', '--cr-tag-slot2-dx'];
const MEASURE_EVERY_MS = 500;
const EDGE = 8; // pixels the invite tag keeps from the free width's edges
const round = (value) => Math.round(value);
const finite = (value) => typeof value === 'number' && Number.isFinite(value);

/**
 * @param {{ style: { setProperty(name: string, value: string): void, removeProperty(name: string): void }, classList: { toggle(name: string, on: boolean): void } }} root
 * @param {{ measure?: () => ({ plate: number, tag: number, gap: number }|null), now?: () => number }} [options]
 * @returns {(tags: { float: boolean, hero?: number|null, partner?: number|null, ghost?: { dx: number, y: number }|null, wanted?: boolean, free?: { left: number, right: number }, width?: number }|null) => void}
 */
export function createTagPainter(root, { measure = () => null, now = () => Date.now() } = {}) {
  let last = '';
  let sized = null;
  let sizedAt = -Infinity;
  const set = (name, value) => {
    if (value === null) root.style.removeProperty(name);
    else root.style.setProperty(name, String(value));
  };

  // Where the invite tag stands with no pedestal to float over: right of the plate if the free width holds it, else left of it, else nowhere.
  function beside(tags) {
    const stamp = now();
    if (sized === null || stamp - sizedAt >= MEASURE_EVERY_MS) {
      sized = measure() ?? sized;
      sizedAt = stamp;
    }
    if (!sized || !finite(tags.hero) || !finite(tags.width) || !tags.free) return { dx: null, room: true };
    const { plate, tag, gap } = sized;
    const middle = tags.width / 2;
    const roomRight = tags.free.right - middle - EDGE;
    const roomLeft = tags.free.left - middle + EDGE;
    const toRight = tags.hero + plate / 2 + gap + tag;
    const toLeft = tags.hero - plate / 2 - gap - tag;
    if (toRight <= roomRight) return { dx: tags.hero + (plate + tag) / 2 + gap, room: true };
    if (toLeft >= roomLeft) return { dx: tags.hero - (plate + tag) / 2 - gap, room: true };
    return { dx: null, room: false };
  }

  return (tags) => {
    const on = Boolean(tags?.float);
    const noGhost = on && tags.wanted === true && !tags.ghost && !finite(tags.partner);
    const place = noGhost ? beside(tags) : { dx: null, room: true };
    const values = on
      ? [
        finite(tags.hero) ? round(tags.hero) : null,
        finite(tags.partner) ? round(tags.partner) : null,
        finite(tags.ghost?.dx) ? round(tags.ghost.dx) : null,
        finite(tags.ghost?.y) ? round(tags.ghost.y) : null,
        place.dx === null ? null : round(place.dx),
      ]
      : [null, null, null, null, null];
    const key = `${values.join(',')}|${noGhost}|${place.room}`;
    if (key === last) return;
    last = key;
    PROPS.forEach((name, index) => set(name, values[index]));
    root.classList.toggle('no-ghost', noGhost);
    root.classList.toggle('no-room', noGhost && !place.room);
  };
}
