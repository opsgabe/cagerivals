// Who is playing in this tab, until accounts exist. The id is made here and
// kept in sessionStorage, so it belongs to one tab (two tabs are two players)
// and survives a reload (so a reload can step back into its room). The name
// is kept twice: in sessionStorage as this tab's own, and in localStorage as
// the default a new tab starts with.

import { checkDisplayName, fail, ok } from '../contract.js';
import { KEYS } from './store.js';

const ID_PATTERN = /^p-[a-z0-9]{6,24}$/;

// A short random id such as 'p-k3v9x0q2m1'. `random` is Math.random or a stand-in.
export function makeId(random, prefix = '', length = 10) {
  let text = '';
  while (text.length < length) text += Math.floor(random() * 36).toString(36);
  return `${prefix}${text}`;
}

function defaultName(random) {
  return `Fighter ${1000 + Math.floor(random() * 9000)}`;
}

/**
 * @param {{ local: object, session: object, random: () => number }} options
 *   local and session are stores from store.js
 */
export function createIdentity({ local, session, random }) {
  let id = session.read(KEYS.identityId);
  if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
    id = makeId(random, 'p-');
    session.write(KEYS.identityId, id);
  }

  let displayName = checkDisplayName(session.read(KEYS.displayName)) ?? checkDisplayName(local.read(KEYS.displayName));
  if (!displayName) {
    // A made-up name stays with this tab only, so two new tabs do not end up
    // with the same one. It becomes the default for new tabs only when the
    // player picks a name themselves.
    displayName = defaultName(random);
    session.write(KEYS.displayName, displayName);
  }

  return {
    get: () => ({ id, displayName }),
    // Always applies to this tab when the name is allowed. The value says
    // whether it was saved: { displayName, persisted: false } means the
    // browser would not keep it, so it lasts only until the tab closes.
    set(name) {
      const clean = checkDisplayName(name);
      if (!clean) return fail('INVALID_NAME');
      displayName = clean;
      const inTab = session.write(KEYS.displayName, clean);
      const forNewTabs = local.write(KEYS.displayName, clean);
      return ok({ displayName: clean, persisted: inTab && forNewTabs });
    },
  };
}
