// Roving focus: a row, list or grid of controls that is one Tab stop, with the arrow keys moving inside it (spec 7.7).
// The tab strip, the mode radio list and the profile menu use it today; the category list and the item grid of the next
// steps will. Two parts:
//
//   moveIndex(count, from, key, options)   a pure function: where does this key take the focus?
//   attachRoving(container, options)       puts that on a real container: tab stops, key handling, focus tracking
//
// Nothing here knows what the controls do. Activation (Enter, Space) is the control's own click, except where a caller
// asks for it with onActivate (a radio button that selects on Space).

const ARROWS = {
  horizontal: { ArrowRight: 1, ArrowLeft: -1 },
  vertical: { ArrowDown: 1, ArrowUp: -1 },
  both: { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 },
};

/**
 * Where a key moves the focus among `count` items in a row (`horizontal`), a column (`vertical`), a list that answers
 * to every arrow (`both`) or a grid of `columns` (`grid`: Left and Right step by one, Up and Down by a row).
 * Home and End go to the ends everywhere. A row, column or `both` list wraps round (unless `wrap` is false); a grid
 * never leaves its edges, so Down on the last row stays where it is.
 * @param {number} count
 * @param {number} from  the index that has focus now, or -1
 * @param {string} key  a KeyboardEvent.key
 * @param {{ orientation?: 'horizontal'|'vertical'|'both'|'grid', columns?: number, wrap?: boolean }} [options]
 * @returns {number}  the index to focus (the same as `from` when the key is a navigation key that goes nowhere),
 *                    or -1 when the key is not one this list uses
 */
export function moveIndex(count, from, key, { orientation = 'horizontal', columns = 1, wrap = true } = {}) {
  if (!(count > 0)) return -1;
  const last = count - 1;
  if (key === 'Home') return 0;
  if (key === 'End') return last;
  const at = from < 0 ? 0 : Math.min(from, last);
  if (orientation === 'grid') {
    const width = Math.max(1, Math.floor(columns));
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: width, ArrowUp: -width }[key];
    if (step === undefined) return -1;
    if (from < 0) return 0;
    const next = at + step;
    return next < 0 || next > last ? at : next;
  }
  const step = (ARROWS[orientation] ?? ARROWS.horizontal)[key];
  if (step === undefined) return -1;
  if (from < 0) return step > 0 ? 0 : last;
  const next = at + step;
  if (next >= 0 && next <= last) return next;
  return wrap ? (next + count) % count : at;
}

/**
 * Makes `container` a roving-focus group.
 * @param {HTMLElement} container  listens for keydown and focusin; the items may be anywhere inside it
 * @param {object} options
 * @param {() => HTMLElement[]} options.items  the controls now, in order (called every time, so it may follow the DOM)
 * @param {'horizontal'|'vertical'|'both'|'grid'} [options.orientation]
 * @param {number | (() => number)} [options.columns]  for a grid
 * @param {boolean} [options.wrap]
 * @param {boolean} [options.tabStop]  false for a menu, whose items are all out of the Tab order and are reached by
 *                                     arrows after the menu opens
 * @param {(node: HTMLElement) => boolean} [options.selected]  the item that keeps its place in the Tab order while
 *                                     focus is moved elsewhere in the group (a radio list's checked one)
 * @param {(node: HTMLElement, event: KeyboardEvent) => void} [options.onActivate]  Enter and Space on an item
 * @param {(node: HTMLElement) => void} [options.onMove]  after the focus has moved by key
 */
export function attachRoving(container, {
  items, orientation = 'horizontal', columns = 1, wrap = true, tabStop = true, selected, onActivate, onMove,
}) {
  let current = null;

  const live = () => items().filter((node) => node && !node.hidden);

  function paint() {
    const nodes = live();
    if (!tabStop) {
      for (const node of nodes) node.tabIndex = -1;
      return nodes;
    }
    const stop = nodes.includes(current) ? current : nodes.find((node) => selected?.(node)) ?? nodes[0] ?? null;
    current = stop;
    for (const node of nodes) node.tabIndex = node === stop || (selected?.(node) ?? false) ? 0 : -1;
    return nodes;
  }

  function setCurrent(node) {
    current = node;
    paint();
  }

  function onKeydown(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const nodes = live();
    const at = nodes.indexOf(globalThis.document.activeElement);
    if (at < 0) return;
    if ((event.key === 'Enter' || event.key === ' ') && onActivate) {
      event.preventDefault();
      onActivate(nodes[at], event);
      return;
    }
    const columnCount = typeof columns === 'function' ? columns() : columns;
    const to = moveIndex(nodes.length, at, event.key, { orientation, columns: columnCount, wrap });
    if (to < 0) return;
    event.preventDefault();
    const next = nodes[to];
    if (next !== nodes[at]) {
      if (tabStop) setCurrent(next);
      next.focus({ preventScroll: false });
    }
    onMove?.(next);
  }

  // A click or a script that focuses an item moves the Tab stop to it.
  function onFocusin(event) {
    if (tabStop && live().includes(event.target)) setCurrent(event.target);
  }

  container.addEventListener('keydown', onKeydown);
  container.addEventListener('focusin', onFocusin);
  paint();

  return {
    /** The Tab stop, or null while the group is empty. */
    get current() { return current; },
    setCurrent,
    /**
     * Call after the items change (a tab added, a radio selected): the chosen item, when there is one, becomes the Tab
     * stop again; otherwise the one that has it keeps it, or the first takes over.
     */
    refresh() {
      const chosen = selected ? live().find((node) => selected(node)) : null;
      if (chosen) current = chosen;
      paint();
    },
    focusCurrent() {
      const nodes = paint();
      (nodes.includes(current) ? current : nodes[0])?.focus({ preventScroll: true });
    },
    dispose() {
      container.removeEventListener('keydown', onKeydown);
      container.removeEventListener('focusin', onFocusin);
    },
  };
}
