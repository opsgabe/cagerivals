// Where the page gets its fight from. This is the one line to change when the
// real fight module arrives: point it at that module instead of the stand-in.
// `controls` is optional (see fight-contract.js); leave it out of this line if
// the module does not export it, and the Controls dialog says so.
export { createFight, roster, controls } from './standin-fight.js';
