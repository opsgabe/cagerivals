// The camera move the page plays on its own: the slow circle round the cage
// behind the menu and the loading screen. The function places a camera for a
// given moment and keeps nothing between calls, so the move can be replayed or
// tested at any point.

export const MENU_ORBIT = {
  radius: 17, // metres from the cage centre
  height: 7,
  target: [0, 2.4, 0],
  lapSeconds: 60,
  startAngle: Math.PI * 0.25, // begins over the entrance aisle
};

// Places the camera on the menu's circle. `seconds` is time since the menu opened.
export function placeMenuOrbit(camera, seconds, orbit = MENU_ORBIT) {
  const angle = orbit.startAngle + (seconds / orbit.lapSeconds) * Math.PI * 2;
  camera.position.set(Math.cos(angle) * orbit.radius, orbit.height, Math.sin(angle) * orbit.radius);
  camera.lookAt(orbit.target[0], orbit.target[1], orbit.target[2]);
}
