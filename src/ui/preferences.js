// The player's saved settings: graphics quality, glow, shadows, resolution,
// the frame counter, reduce motion and the size of the text. This module only
// checks and stores values; it builds no DOM and touches nothing in the browser
// until a load or save asks for storage, so it can be imported and tested anywhere.
//
//   const { preferences, problems, available } = loadPreferences();
//   savePreferences({ ...preferences, glow: 'off' });
//
// Saved data is never trusted: it may come from an older build, another tab or
// a hand edit. Anything unknown is dropped and anything wrong falls back to the
// default, so a bad save can never stop the game from starting.

export const PREFERENCES_KEY = 'cage-rivals.preferences';

export const DEFAULT_PREFERENCES = Object.freeze({
  version: 1,
  quality: 'auto',          // 'auto' | 'high' | 'medium' | 'lite'   (applies on reload)
  glow: 'auto',             // 'auto' | 'on' | 'off'   auto = what the quality tier picks
  shadows: 'auto',          // 'auto' | 'on' | 'off'
  resolution: 'auto',       // 'auto' | '1' | '1.5' | '2'   cap on device pixel ratio; auto = the tier's cap
  frameCounter: false,
  reduceMotion: 'system',   // 'system' | 'on' | 'off'
  hudSize: 'normal',        // 'small' | 'normal' | 'large'   fight HUD and scorebug
  textSize: 'normal',       // 'normal' | 'large' | 'larger'   the type of every screen (1, 1.2, 1.4 times)
});

// Allowed values per setting, as [value, label] pairs in the order the
// settings dialog shows them. frameCounter is a plain on/off switch and is
// checked as a boolean instead.
const ON_OFF = [['auto', 'Automatic'], ['on', 'On'], ['off', 'Off']];

export const PREFERENCE_CHOICES = deepFreeze({
  quality: [['auto', 'Automatic'], ['high', 'High'], ['medium', 'Medium'], ['lite', 'Lite']],
  glow: ON_OFF.map((pair) => [...pair]),
  shadows: ON_OFF.map((pair) => [...pair]),
  resolution: [['auto', 'Automatic'], ['1', '1x'], ['1.5', '1.5x'], ['2', '2x']],
  reduceMotion: [['system', 'Follow system'], ['on', 'On'], ['off', 'Off']],
  hudSize: [['small', 'Small'], ['normal', 'Normal'], ['large', 'Large']],
  textSize: [['normal', 'Normal'], ['large', 'Large'], ['larger', 'Larger']],
});

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function defaults() {
  return { ...DEFAULT_PREFERENCES };
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function describe(value) {
  if (typeof value === 'string') return JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}...` : value);
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'a list';
  if (typeof value === 'function') return 'a function';
  if (typeof value === 'object') return 'an object';
  return String(value);
}

// Checks one value. Returns the clean value, or undefined when it is not
// allowed. Resolution also accepts the plain numbers 1, 1.5 and 2, which an
// older or hand-made save might hold instead of strings.
function cleanValue(key, value) {
  if (key === 'frameCounter') return typeof value === 'boolean' ? value : undefined;
  const choices = PREFERENCE_CHOICES[key];
  if (!choices) return undefined;
  const text = key === 'resolution' && typeof value === 'number' && Number.isFinite(value) ? String(value) : value;
  if (typeof text !== 'string') return undefined;
  return choices.some(([allowed]) => allowed === text) ? text : undefined;
}

// Turns anything into a complete, valid set of preferences. Unknown keys are
// dropped, bad values are replaced by their defaults and a save from another
// version is replaced entirely. `problems` says what was changed, in plain
// words, for the console. Never throws.
export function validatePreferences(raw) {
  try {
    if (!isPlainObject(raw)) {
      return { preferences: defaults(), problems: [`Saved settings were ${describe(raw)}, not an object; using defaults`] };
    }
    if (raw.version !== DEFAULT_PREFERENCES.version) {
      return {
        preferences: defaults(),
        problems: [`Saved settings are version ${describe(raw.version)}, expected ${DEFAULT_PREFERENCES.version}; using defaults`],
      };
    }

    const preferences = defaults();
    const problems = [];
    for (const key of Object.keys(raw)) {
      if (key === 'version') continue;
      if (!Object.prototype.hasOwnProperty.call(DEFAULT_PREFERENCES, key)) {
        problems.push(`Unknown setting ${describe(key)} was dropped`);
        continue;
      }
      const value = cleanValue(key, raw[key]);
      if (value === undefined) {
        problems.push(`Setting "${key}" had ${describe(raw[key])}; using ${describe(DEFAULT_PREFERENCES[key])}`);
      } else {
        preferences[key] = value;
      }
    }
    return { preferences, problems };
  } catch (error) {
    // A getter or proxy that throws while being read. Start clean.
    return { preferences: defaults(), problems: [`Saved settings could not be read (${error?.message ?? error}); using defaults`] };
  }
}

// window.localStorage, or null when there is no window or the browser blocks
// storage (some private modes throw just for reading the property).
export function defaultStorage() {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

// Reads and checks the saved settings. `available` is false when storage
// could not be used at all, so the settings dialog can say changes will not
// be kept. Nothing saved yet is not a problem.
export function loadPreferences(storage = defaultStorage()) {
  if (!storage) {
    return { preferences: defaults(), problems: ['Browser storage is not available; settings will not be kept'], available: false };
  }
  let text;
  try {
    text = storage.getItem(PREFERENCES_KEY);
  } catch (error) {
    return {
      preferences: defaults(),
      problems: [`Browser storage could not be read (${error?.message ?? error}); settings will not be kept`],
      available: false,
    };
  }
  if (text === null || text === undefined) return { preferences: defaults(), problems: [], available: true };

  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { preferences: defaults(), problems: ['Saved settings were not valid JSON; using defaults'], available: true };
  }
  return { ...validatePreferences(raw), available: true };
}

// Saves the settings after checking them, so only clean values are ever
// stored. The values come from this build, so they are stamped with the
// current version rather than reset when a caller left it out. Returns false
// when storage is missing, full or blocked.
export function savePreferences(preferences, storage = defaultStorage()) {
  if (!storage) return false;
  try {
    const { preferences: clean } = validatePreferences({ ...preferences, version: DEFAULT_PREFERENCES.version });
    storage.setItem(PREFERENCES_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

// Forgets the saved settings, so the next load starts from the defaults.
export function clearPreferences(storage = defaultStorage()) {
  if (!storage) return false;
  try {
    storage.removeItem(PREFERENCES_KEY);
    return true;
  } catch {
    return false;
  }
}
