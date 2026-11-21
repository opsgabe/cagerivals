// Quality tiers and the frame-rate governor.
//
// A tier is chosen once, before the arena is built, because it decides which
// chair models and how many people are created. After that the governor
// keeps the frame rate on target by lowering the drawing resolution a little
// at a time, and raising it again when there is room.

export const TIERS = {
  high: {
    label: 'high', chairs: 'detailed', maxPixelRatio: 2, minScale: 0.7, antialias: true,
    bloom: true, shadows: true, lightSet: 'full', backdropSize: 2048, gymFps: 60,
    people: { maxDetailed: 450 },
  },
  medium: {
    label: 'medium', chairs: 'detailed', maxPixelRatio: 1.25, minScale: 0.6, antialias: true,
    bloom: false, shadows: false, lightSet: 'reduced', backdropSize: 1024, gymFps: 60,
    people: { maxDetailed: 220 },
  },
  lite: {
    label: 'lite', chairs: 'cheap', maxPixelRatio: 1, minScale: 0.4, antialias: false, // no multisampling: it costs a lot on built-in graphics
    bloom: false, shadows: false, lightSet: 'minimal', backdropSize: 1024, gymFps: 30,
    people: { maxDetailed: 60 }, thinSeats: true,
    fightDome: true, // in a fight the stands are one plain dome with a picture on it
  },
};

// Frames per second each mode aims for. The gym's own rate is per tier (gymFps above): the fighter and the room are
// light, and a slow machine is better served at 30 than at a lowered resolution.
export const TARGET_FPS = { walkout: 30, fight: 60 };

// Reads the graphics chip's name from a drawing context, where the browser allows it.
function nameOf(gl) {
  try {
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  } catch {
    return '';
  }
}

// The name of the graphics chip, read before the real renderer exists (the
// tier decides how that renderer is made). Uses a context that is thrown away.
export function probeGraphicsName() {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return '';
    const name = nameOf(gl);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return name;
  } catch {
    return '';
  }
}

// A first guess from the hardware. The governor corrects for a wrong guess
// within its range; ?quality=high|medium|lite overrides it. `graphics` is the
// chip's name from probeGraphicsName(), or a renderer to read it from.
export function chooseTier(graphics, requested) {
  if (requested === 'low') return TIERS.lite; // older name for the same thing
  if (TIERS[requested]) return TIERS[requested];
  const name = (typeof graphics === 'string' ? graphics : nameOf(graphics.getContext())).toLowerCase();
  const cores = navigator.hardwareConcurrency || 4;
  const software = /swiftshader|llvmpipe|software/.test(name);
  const strong = /nvidia|geforce|rtx|gtx|radeon rx|apple m\d|apple gpu|arc\b/.test(name);
  const fair = /iris|xe graphics|radeon|apple/.test(name);
  if (software) return TIERS.medium;
  // Entry-level Intel graphics (UHD or HD, as in an N100 or N200) in a small chip.
  if (/intel/.test(name) && /\buhd\b|hd graphics/.test(name) && cores <= 8) return TIERS.lite;
  // Phones and tablets have little memory to spare, whatever their graphics chip.
  if (/android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent)) return TIERS.lite;
  if (strong && cores >= 6) return TIERS.high;
  if (strong || (fair && cores >= 8)) return TIERS.high;
  if (fair) return TIERS.medium;
  // Basic built-in graphics (for example a Pentium or Celeron), or unknown.
  return cores <= 4 ? TIERS.lite : TIERS.medium;
}

// Holds a target frame rate: caps how often a frame is drawn, and adjusts the
// drawing resolution when frames take too long.
export function createGovernor({ tier, applyScale }) {
  let targetFps = TARGET_FPS.walkout;
  let wanted = targetFps; // what the page asked for; targetFps can be lower, see below
  let halved = false; // true once the lowest resolution still could not hold the rate
  let scale = 1;
  let lastDraw = 0;
  let lastTick = 0;
  let refresh = 0; // the screen's own frame interval in milliseconds, 0 until measured
  let slow = 0;
  let fast = 0;
  let measuredFps = 0;
  let frames = 0;
  let windowStart = 0;

  return {
    get scale() { return scale; },
    get fps() { return measuredFps; },
    get target() { return targetFps; },
    setTarget(fps) {
      wanted = fps;
      targetFps = halved ? Math.min(fps, TARGET_FPS.walkout) : fps;
      slow = fast = 0;
    },
    // Call every animation frame with the time in milliseconds. Returns true
    // when a frame should be drawn now.
    shouldDraw(now) {
      // The shortest gap between animation frames is the screen's refresh interval.
      if (lastTick && now - lastTick > 2 && (!refresh || now - lastTick < refresh)) refresh = now - lastTick;
      lastTick = now;
      const interval = 1000 / targetFps;
      // The small allowance stops a 60 Hz screen from skipping to 20 or 30.
      if (now - lastDraw < interval - 2) return false;
      const elapsed = lastDraw ? now - lastDraw : interval;
      lastDraw = now;

      frames++;
      if (now - windowStart >= 1000) {
        measuredFps = Math.round((frames * 1000) / (now - windowStart));
        frames = 0;
        windowStart = now;
      }

      // Count consecutive slow or comfortable frames, then step the resolution.
      // A screen can only draw on its own refresh ticks: at a 60 target a
      // 144 Hz screen draws every third tick, 20.8 ms apart, and that is on
      // time, not slow. A gap of 20 ms or more is not a screen's refresh rate
      // but a machine that cannot keep up, so it is not trusted.
      const onTime = refresh && refresh < 20 ? Math.max(interval, Math.ceil((interval - 2) / refresh) * refresh) : interval;
      if (elapsed > onTime * 1.25) {
        slow++;
        fast = 0;
      } else if (elapsed < onTime * 1.08) {
        fast++;
        slow = 0;
      }
      if (slow >= 12 && scale > tier.minScale) {
        scale = Math.max(tier.minScale, scale - 0.1);
        slow = 0;
        applyScale(scale);
      } else if (slow >= 60 && scale <= tier.minScale && !halved && wanted > TARGET_FPS.walkout) {
        // A full second of slow frames at the lowest resolution: this machine
        // cannot do the fast rate, so hold the slower one for the rest of the visit.
        halved = true;
        targetFps = TARGET_FPS.walkout;
        slow = fast = 0;
      } else if (fast >= 240 && scale < 1) {
        scale = Math.min(1, scale + 0.05);
        fast = 0;
        applyScale(scale);
      }
      return true;
    },
  };
}
