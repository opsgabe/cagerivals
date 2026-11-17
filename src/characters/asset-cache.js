// Shared downloads for character files. The crowd (src/arena/people-bake.js) and the fight
// (src/gameplay/fight.js) load some of the same models and skins at the same time; this makes
// each file download once. Results stay in memory, so only use it for files that are reused.

const buffers = new Map();
const images = new Map();

const absolute = (url) => new URL(url, document.baseURI).href;

// The file as an ArrayBuffer. Callers only read it (FBXLoader.parse does not change its input).
export function fetchBuffer(url) {
  const key = absolute(url);
  if (!buffers.has(key)) {
    const request = fetch(key).then((response) => {
      if (!response.ok) throw new Error(`${key}: ${response.status}`);
      return response.arrayBuffer();
    });
    request.catch(() => buffers.delete(key)); // a failed download can be tried again
    buffers.set(key, request);
  }
  return buffers.get(key);
}

// The image, decoded. Callers draw it into canvases or textures and do not change it.
export function loadImage(url) {
  const key = absolute(url);
  if (!images.has(key)) {
    const request = new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(`${key}: could not load image`));
      image.src = key;
    });
    request.catch(() => images.delete(key));
    images.set(key, request);
  }
  return images.get(key);
}
