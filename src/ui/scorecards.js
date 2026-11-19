// The judges' scorecards when a fight goes the distance: the decision line
// ("UNANIMOUS DECISION", "SPLIT DRAW", ...) and one row per judge with that
// judge's totals and who they scored it for, named in words. It also has the
// words for how a fight ended, for the result panel.
//
//   renderScorecards(container, {
//     decision: { winner: 0, kind: 'split', cards: [[29, 28], [28, 29], [29, 28]] },
//     corners: { red: 'YOU', blue: 'CPU' },        // names by corner
//   });
//   decisionHeadline(decision)   // 'SPLIT DECISION'
//   methodText(result)           // 'Decision (split)'
//
// - Cards are [red, blue] as in the fight contract. A row shows the winning
//   judge's score first ("30-27") and names the corner; an even card shows
//   "EVEN".
// - Calling renderScorecards again on the same container updates the block
//   in place, and writes nothing when the decision has not changed.
// - Draws are told apart by the cards: one judge each way is a split draw,
//   two even cards a majority draw, three even cards a plain draw.
//
// Styles live in scorecards.css; it also needs dialogs.css for the shared
// .cr-corner-tag and .cr-visually-hidden classes, and base.css for the tokens.

import { readCards, JUDGES } from '../shell/fight-contract.js';

const CORNERS = ['red', 'blue'];
const CORNER_TAGS = { red: 'RED', blue: 'BLUE' };
const CORNER_NAMES = { red: 'Red', blue: 'Blue' };

const HEADLINES = {
  unanimous: 'UNANIMOUS DECISION',
  split: 'SPLIT DECISION',
  majority: 'MAJORITY DECISION',
};
const DRAW_HEADLINES = { split: 'SPLIT DRAW', majority: 'MAJORITY DRAW', plain: 'DRAW' };

// How a fight ended, by result.method. Anything else, or none, reads as a
// knockout, as the fight contract says.
const METHODS = {
  ko: 'KO',
  tko: 'TKO',
  countout: 'KO (count out)',
  submission: 'Submission',
};

// What the block in each container was built from, and its parts.
const built = new WeakMap();

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const cleanText = (value) => (typeof value === 'string' ? value.trim() : '');

const isCard = (card) => Array.isArray(card) && card.length === 2 && card.every((n) => Number.isFinite(n));
const validCards = (cards) => Array.isArray(cards) && cards.length === JUDGES && cards.every(isCard);

// Which way a draw went on the cards: 'split' (one judge each way, one even),
// 'majority' (two even, one either way) or 'plain' (all even, or no cards).
function drawKind(cards) {
  if (!validCards(cards)) return 'plain';
  let even = 0;
  for (const [red, blue] of cards) if (red === blue) even++;
  if (even === 1) return 'split';
  if (even === 2) return 'majority';
  return 'plain';
}

// The decision kind, from the decision itself or, when it has none, the cards.
function kindOf(decision) {
  if (typeof decision?.kind === 'string' && (HEADLINES[decision.kind] || decision.kind === 'draw')) return decision.kind;
  return validCards(decision?.cards) ? readCards(decision.cards).kind : 'draw';
}

/**
 * The decision line in capitals: 'UNANIMOUS DECISION', 'SPLIT DECISION',
 * 'MAJORITY DECISION', 'DRAW', 'SPLIT DRAW' or 'MAJORITY DRAW'.
 * @param {{ kind?: string, cards?: [number, number][] }} decision
 * @returns {string}
 */
export function decisionHeadline(decision) {
  const kind = kindOf(decision);
  if (kind === 'draw') return DRAW_HEADLINES[drawKind(decision?.cards)];
  return HEADLINES[kind];
}

/**
 * How the fight ended, in words for the result panel: 'KO', 'TKO',
 * 'KO (count out)', 'Submission', 'Decision (unanimous)', 'Draw' or
 * 'Draw (split)'. Covers every method in RESULT_METHODS.
 * @param {{ method?: string, decision?: object }} result
 * @returns {string}
 */
export function methodText(result) {
  const method = result?.method;
  if (method === 'decision') {
    const kind = kindOf(result.decision);
    return kind === 'draw' ? 'Decision' : `Decision (${kind})`;
  }
  if (method === 'draw') {
    const kind = drawKind(result.decision?.cards);
    return kind === 'plain' ? 'Draw' : `Draw (${kind})`;
  }
  return METHODS[method] ?? METHODS.ko;
}

function build(container) {
  const root = el('div', 'cr-cards');
  const headline = el('p', 'cr-cards-headline');
  const list = el('ol', 'cr-cards-list');
  list.setAttribute('aria-label', "Judges' scorecards");
  const rows = [];
  for (let i = 0; i < JUDGES; i++) {
    const row = el('li', 'cr-cards-row');
    // Screen readers hear one plain sentence; the columns are for the eye.
    const said = el('span', 'cr-visually-hidden');
    const judge = el('span', 'cr-cards-judge', `Judge ${i + 1}`);
    const score = el('span', 'cr-cards-score');
    const verdict = el('span', 'cr-cards-verdict');
    const tag = el('span', 'cr-corner-tag');
    const name = el('span', 'cr-cards-name');
    verdict.append(tag, name);
    for (const part of [judge, score, verdict]) part.setAttribute('aria-hidden', 'true');
    row.append(said, judge, score, verdict);
    list.append(row);
    rows.push({ row, said, score, tag, name });
  }
  root.append(headline, list);
  container.append(root);
  return { root, headline, list, rows, key: '' };
}

function fillRow(parts, card, index, names) {
  if (!isCard(card)) {
    parts.row.hidden = true;
    return;
  }
  parts.row.hidden = false;
  const [red, blue] = card.map((n) => Math.round(n));
  const corner = red > blue ? 'red' : blue > red ? 'blue' : null;
  const high = Math.max(red, blue);
  const low = Math.min(red, blue);
  parts.score.textContent = `${high}-${low}`;
  parts.row.dataset.corner = corner ?? 'even';
  if (corner) {
    parts.tag.className = `cr-corner-tag cr-${corner}`;
    parts.tag.textContent = CORNER_TAGS[corner];
    parts.tag.hidden = false;
    parts.name.textContent = names[corner];
    parts.said.textContent = `Judge ${index + 1}: ${high} to ${low} for ${CORNER_NAMES[corner]} corner${names[corner] ? `, ${names[corner]}` : ''}`;
  } else {
    parts.tag.className = 'cr-corner-tag';
    parts.tag.textContent = '';
    parts.tag.hidden = true;
    parts.name.textContent = 'EVEN';
    parts.said.textContent = `Judge ${index + 1}: ${high} to ${low}, even`;
  }
}

/**
 * Builds the scorecards block inside `container`, or updates the one already
 * there.
 * @param {HTMLElement} container
 * @param {{ decision: { kind?: string, cards: [number, number][], winner?: 0|1|null },
 *           corners?: { red?: string, blue?: string } }} options
 * @returns {HTMLElement} the block's root element
 */
export function renderScorecards(container, { decision, corners } = {}) {
  let parts = built.get(container);
  if (!parts || !container.contains(parts.root)) {
    parts = build(container);
    built.set(container, parts);
  }
  const names = {
    red: cleanText(corners?.red).toUpperCase(),
    blue: cleanText(corners?.blue).toUpperCase(),
  };
  const cards = Array.isArray(decision?.cards) ? decision.cards : [];
  const key = JSON.stringify([decision?.kind, decision?.winner, cards, names]);
  if (parts.key === key) return parts.root;
  parts.key = key;

  const headline = decisionHeadline(decision);
  parts.headline.textContent = headline;
  const kind = kindOf(decision);
  parts.root.dataset.kind = kind;
  // The winner's corner from the decision, or from the cards when it has none.
  const winner = decision?.winner === 0 || decision?.winner === 1
    ? decision.winner
    : validCards(cards) ? readCards(cards).winner : null;
  parts.root.dataset.winner = winner === null ? 'none' : CORNERS[winner];
  parts.rows.forEach((row, i) => fillRow(row, cards[i], i, names));
  parts.list.hidden = !cards.some(isCard);
  return parts.root;
}
