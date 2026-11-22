// The gym fighter wears what the fight's red corner wears (spec 6.3, Hair): the fight takes hair, beard and outfit from
// DEFAULT_FIGHTERS in src/gameplay/fight.js, not from the menu's choice, so the gym keeps constants of its own that must
// equal that table. This reads the table through the strike harness's Node environment and compares.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { installNodeEnv } from '../strike-harness/node-env.mjs';

installNodeEnv();
const { DEFAULT_FIGHTERS } = await import('../../src/gameplay/fight.js');
const { roster } = await import('../../src/gameplay/fight-shell.js');
const { GYM_LOOK, toGymConfig } = await import('../../src/arena/gym/gym-fighter.js');

describe('gym look against the fight\'s default fighter', () => {
  const red = DEFAULT_FIGHTERS[0];

  test('hair, hair colour, beard, outfit and name are the red corner\'s', () => {
    for (const key of ['name', 'hair', 'hairColor', 'beard', 'outfit']) assert.equal(GYM_LOOK[key], red[key], key);
  });

  test('the roster\'s first default turned into a gym config is exactly the fight\'s red fighter', () => {
    const config = toGymConfig(roster.defaults[0], roster);
    assert.deepEqual({ ...config, shape: undefined }, { ...red, shape: undefined });
  });

  test('a Female choice has long hair and no beard, as fight-shell.js forces', () => {
    const config = toGymConfig({ ...roster.defaults[0], model: 'Female' }, roster);
    assert.equal(config.hair, 'Long');
    assert.equal(config.beard, false);
    assert.equal(config.body, 'Female');
    assert.equal(config.outfit, red.outfit);
  });

  test('every skin colour of the roster maps back to its label, and a colour the roster does not know is Tan', () => {
    for (const [label, hex] of Object.entries(roster.skins)) {
      assert.equal(toGymConfig({ ...roster.defaults[0], skin: hex }, roster).skinTone, label);
    }
    assert.equal(toGymConfig({ ...roster.defaults[0], skin: '#123456' }, roster).skinTone, 'Tan');
    assert.equal(toGymConfig({ ...roster.defaults[0], skin: undefined }, roster).skinTone, 'Tan');
  });

  test('the choice\'s body, build, shorts and gloves reach the config; the sliders come along', () => {
    const choice = {
      model: 'Male', height: '1.90', weight: 'Heavyweight', skin: roster.skins.Dark, shorts: roster.colors.Gold, gloves: roster.colors.Green, shape: { arms: 3 },
    };
    const config = toGymConfig(choice, roster);
    assert.deepEqual(
      [config.body, config.height, config.weight, config.skinTone, config.shorts, config.gloves, config.shape],
      ['Male', '1.90', 'Heavyweight', 'Dark', roster.colors.Gold, roster.colors.Green, { arms: 3 }],
    );
  });

  test('the gym look is frozen, so nothing can change it for the next fighter', () => {
    assert.ok(Object.isFrozen(GYM_LOOK));
  });
});
