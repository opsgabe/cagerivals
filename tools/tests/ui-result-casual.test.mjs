// The result panel (src/ui/result.js) after a Quick Match: a room of mode casual has no lobby, so the buttons are Rematch, Find another
// opponent and Back to Gym. A private room keeps Rematch, Back to lobby and Main menu, and an offline fight keeps its own, word for word.
// Built in the fake page of fake-dom.mjs; the layout is checked in a browser. Run from the repo root: node --test tools/tests/

import {
  after, before, beforeEach, describe, test,
} from 'node:test';
import assert from 'node:assert/strict';

import {
  fire, installFakeDom, restoreDom,
} from './fake-dom.mjs';

let root;
let createResultPanel;
let parent;

before(async () => {
  root = installFakeDom();
  ({ createResultPanel } = await import('../../src/ui/result.js'));
});
after(() => restoreDom());
beforeEach(() => {
  parent = document.createElement('div');
  root.append(parent);
});

const allNodes = (node = parent, out = []) => { out.push(node); node.children.forEach((c) => allNodes(c, out)); return out; };
const buttons = () => allNodes().filter((n) => n.tagName === 'button' && n.classList.contains('cr-btn'));
const shown = () => buttons().filter((b) => !b.hidden).map((b) => b.textContent);
const press = (label) => fire(buttons().find((b) => b.textContent === label), 'click');

const fighters = [
  { corner: 'red', name: 'You', model: 'Male 34', health: 64, knockdowns: 0 },
  { corner: 'blue', name: 'Rook', model: 'Male 45', health: 0, knockdowns: 2 },
];
const result = (online) => ({
  winner: 0, headline: 'YOU WIN', method: 'ko', time: '0:20', fighters, online,
});

describe('the buttons of the result panel', () => {
  test('a quick match: Rematch, Find another opponent, Back to Gym, and nothing about a lobby', () => {
    const panel = createResultPanel(parent, {});
    panel.show(result({ rematch: 'none', canRematch: true, opponent: 'Rook', casual: true }));
    assert.deepEqual(shown(), ['Rematch', 'Find another opponent', 'Back to Gym']);
  });

  test('the same panel then shows a private room and an offline fight as before', () => {
    const panel = createResultPanel(parent, {});
    panel.show(result({ rematch: 'none', canRematch: true, opponent: 'Rook', casual: true }));
    panel.show(result({ rematch: 'none', canRematch: true, opponent: 'Rook' }));
    assert.deepEqual(shown(), ['Rematch', 'Back to lobby', 'Main menu']);
    panel.show({ winner: 0, headline: 'YOU WIN', method: 'ko', time: '0:20', fighters });
    assert.deepEqual(shown(), ['Rematch', 'Change fighters', 'Main menu']);
    panel.show(result({ rematch: 'none', canRematch: true, opponent: 'Rook', casual: true }));
    assert.deepEqual(shown(), ['Rematch', 'Find another opponent', 'Back to Gym'], 'and back to a quick match again');
  });

  test('each button calls its own callback, and none while the panel is busy', () => {
    const calls = [];
    const panel = createResultPanel(parent, {
      onRematch: () => calls.push('rematch'),
      onFindAnother: () => calls.push('find'),
      onMenu: () => calls.push('menu'),
      onLobby: () => calls.push('lobby'),
      onSetup: () => calls.push('setup'),
    });
    panel.show(result({ rematch: 'none', canRematch: true, opponent: 'Rook', casual: true }));
    press('Rematch');
    press('Find another opponent');
    press('Back to Gym');
    assert.deepEqual(calls, ['rematch', 'find', 'menu']);
    panel.setBusy(true);
    press('Find another opponent');
    press('Back to Gym');
    assert.deepEqual(calls, ['rematch', 'find', 'menu'], 'busy locks them');
    assert.equal(buttons().find((b) => b.textContent === 'Find another opponent').getAttribute('aria-disabled'), 'true');
  });

  test('a rematch that is not possible says why and the other two buttons still work', () => {
    const calls = [];
    const panel = createResultPanel(parent, { onFindAnother: () => calls.push('find'), onRematch: () => calls.push('rematch') });
    panel.show(result({
      rematch: 'unavailable', canRematch: false, opponent: 'Rook', casual: true, reason: 'A rematch needs both players in the room.',
    }));
    press('Rematch');
    press('Find another opponent');
    assert.deepEqual(calls, ['find']);
    const status = allNodes().find((n) => n.classList?.contains('cr-result-status'));
    assert.equal(status.textContent, 'A rematch needs both players in the room.');
  });

  test('the casual flag survives setOnline, which updates the rematch without saying the result again', () => {
    const panel = createResultPanel(parent, {});
    panel.show(result({ rematch: 'none', canRematch: true, opponent: 'Rook', casual: true }));
    panel.setOnline({ rematch: 'them', canRematch: true, opponent: 'Rook', casual: true });
    assert.deepEqual(shown(), ['Accept rematch', 'Find another opponent', 'Back to Gym']);
  });

  test('focus does not stay on a button that goes away: from Find another opponent to a private result it lands on Rematch', () => {
    const panel = createResultPanel(parent, {});
    panel.show(result({ rematch: 'none', canRematch: true, opponent: 'Rook', casual: true }));
    buttons().find((b) => b.textContent === 'Find another opponent').focus();
    panel.show(result({ rematch: 'none', canRematch: true, opponent: 'Rook' }));
    assert.equal(document.activeElement.textContent, 'Rematch');
  });
});
