// The judges' scorecards when a fight goes the distance: the decision line
// ("UNANIMOUS DECISION", "SPLIT DRAW", ...) and a broadcast-style table with
// a RED column on the left and a BLUE column on the right, one row per judge,
// and the corner that judge scored it for, named in words. It also has the
// words for how a fight ended, for the result panel.
//
//   renderScorecards(container, {
//     decision: { winner: 0, kind: 'split', cards: [[29, 28], [28, 29], [29, 28]] },
//     corners: { red: 'YOU', blue: 'CPU' },        // names by corner
//   });
//   decisionHeadline(decision)   // 'SPLIT DECISION'
//   methodText(result)           // 'Decision (split)'
//
// - Cards are [red, blue] as in the fight contract. Red's total is always
//   in the left column and blue's in the right, whoever won; the higher one
//   is marked and the last column names the corner the judge scored it for,
//   or "EVEN".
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

// A broadcast card: one table with a fixed RED column on the left and a
// fixed BLUE column on the right, a row per judge, and the corner each judge
// scored it for in the last column.
function build(container) {
  const root = el('div', 'cr-cards');
  const headline = el('p', 'cr-cards-headline');
  const table = el('table', 'cr-cards-table');
  const caption = el('caption', 'cr-visually-hidden', "Judges' scorecards, red corner then blue corner");
  const head = el('thead');
  const headRow = el('tr');
  const judgeHead = el('th', 'cr-cards-judge-head');
  judgeHead.scope = 'col';
  judgeHead.append(el('span', 'cr-visually-hidden', 'Judge'));
  const cornerHeads = {};
  for (const corner of CORNERS) {
    const th = el('th', `cr-cards-corner cr-cards-corner-${corner}`);
    th.scope = 'col';
    const name = el('span', 'cr-cards-corner-name');
    th.append(el('span', `cr-corner-tag cr-${corner}`, CORNER_TAGS[corner]), name);
    cornerHeads[corner] = name;
  }
  const verdictHead = el('th', 'cr-cards-verdict-head');
  verdictHead.scope = 'col';
  verdictHead.append(el('span', 'cr-visually-hidden', 'Scored for'));
  headRow.append(judgeHead, cornerHeads.red.parentElement, cornerHeads.blue.parentElement, verdictHead);
  head.append(headRow);

  const body = el('tbody');
  const rows = [];
  for (let i = 0; i < JUDGES; i++) {
    const row = el('tr', 'cr-cards-row');
    const judge = el('th', 'cr-cards-judge', `Judge ${i + 1}`);
    judge.scope = 'row';
    const red = el('td', 'cr-cards-score cr-cards-score-red');
    const blue = el('td', 'cr-cards-score cr-cards-score-blue');
    const verdict = el('td', 'cr-cards-verdict');
    const tag = el('span', 'cr-corner-tag');
    verdict.append(tag);
    row.append(judge, red, blue, verdict);
    body.append(row);
    rows.push({ row, red, blue, tag });
  }
  table.append(caption, head, body);
  root.append(headline, table);
  container.append(root);
  return { root, headline, table, cornerHeads, rows, key: '' };
}

function fillRow(parts, card) {
  if (!isCard(card)) {
    parts.row.hidden = true;
    return;
  }
  parts.row.hidden = false;
  const [red, blue] = card.map((n) => Math.round(n));
  const corner = red > blue ? 'red' : blue > red ? 'blue' : null;
  parts.red.textContent = String(red);
  parts.blue.textContent = String(blue);
  parts.red.classList.toggle('is-ahead', corner === 'red');
  parts.blue.classList.toggle('is-ahead', corner === 'blue');
  parts.row.dataset.corner = corner ?? 'even';
  parts.tag.className = corner ? `cr-corner-tag cr-${corner}` : 'cr-corner-tag cr-cards-even';
  parts.tag.textContent = corner ? CORNER_TAGS[corner] : 'EVEN';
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
  for (const corner of CORNERS) {
    parts.cornerHeads[corner].textContent = names[corner];
    parts.cornerHeads[corner].hidden = names[corner] === '';
  }
  parts.rows.forEach((row, i) => fillRow(row, cards[i]));
  parts.table.hidden = !cards.some(isCard);
  return parts.root;
}
