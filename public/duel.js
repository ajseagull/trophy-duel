import {
  EMPTY, ago, capital, changeItem, changeLabel, changesRow, cup, h, link, mark, monthName, monthWord, nameTag, number,
  plural, segments, shiftMonth, signed, start, tierRows, versus,
} from './app.js';
import { canEdit } from './edit.js';

let recentFilter = 'both';

function chosenMonth(state) {
  const asked = new URLSearchParams(location.search).get('month');
  return /^\d{4}-\d{2}$/.test(asked ?? '') && asked <= state.currentMonth ? asked : state.currentMonth;
}

function firstMonth(state) {
  const all = state.players.flatMap((p) => Object.keys(p.months));
  return [...all, state.currentMonth].sort()[0];
}

function timeLeft(state, month) {
  if (month !== state.currentMonth) return 'Finished';
  const [year, m, day] = state.today.split('-').map(Number);
  const left = new Date(Date.UTC(year, m, 0)).getUTCDate() - day;
  return left === 0 ? 'Last day' : `${plural(left, 'day')} left`;
}

function monthHead(state, month) {
  const step = (by, label, allowed) => (allowed
    ? h('a', { class: 'button', href: link('./', { month: shiftMonth(month, by) }) }, label)
    : h('button', { disabled: true }, label));
  return h('div', { class: 'month-head' },
    h('h1', {}, monthName(month)),
    h('span', { class: 'muted' }, timeLeft(state, month)),
    h('div', { class: 'steps' },
      step(-1, 'Previous month', month > firstMonth(state)),
      step(1, 'Next month', month < state.currentMonth)));
}

function standing(state, month, points, index) {
  const gap = points[index] - points[1 - index];
  const live = month === state.currentMonth;
  if (gap === 0) return live ? 'Level' : 'Tied';
  if (gap > 0) return `${live ? 'Leads' : 'Won'} by ${number(gap)} points`;
  return `${live ? 'Behind' : 'Lost'} by ${number(-gap)} points`;
}

function board(state, month, buckets) {
  const points = buckets.map((bucket) => bucket.points);
  const side = (player, index) => h('div', { class: `side ${index ? 'two' : 'one'}` },
    h('div', { class: 'who' },
      player.avatar && h('img', { src: player.avatar, alt: '', onerror: (event) => event.target.remove() }),
      mark(index, 22, true),
      h('span', {}, player.name)),
    h('div', { class: 'score' }, number(points[index]), h('span', { class: 'sr' }, ' points')),
    h('div', { class: 'standing' }, standing(state, month, points, index)),
    h('div', { class: 'wins' }, `${plural(state.series.wins[index], 'month')} won`));
  return h('div', { class: 'board' }, state.players.map(side));
}

function tug(points) {
  // Subtracting points can take a score below zero, which has no share to draw.
  const share = points.map((n) => Math.max(n, 0));
  const [a, b] = share[0] + share[1] ? share : [1, 1];
  return h('div', { class: 'tug', 'aria-hidden': 'true', title: 'Share of this month\'s points' },
    h('i', { style: `flex:${a} 0 0` }), h('i', { style: `flex:${b} 0 0` }));
}

function tiers(state, buckets) {
  return h('section', { class: 'panel a-tiers' },
    h('h2', {}, 'This month\'s trophies'),
    versus(state.players, [
      ...tierRows(buckets, true),
      ...changesRow(buckets),
      { label: 'All trophies', values: buckets.map((b) => b.trophies) },
      { label: 'Games played', values: buckets.map((b) => b.games) },
    ]));
}

function recentItem(state, trophy) {
  // Only say which account it was when the player has more than one.
  const hasSeveral = state.players[trophy.player].accounts.length > 1;
  const fallback = () => cup(trophy.type, 26);
  const art = h('div', { class: 'art' }, trophy.icon
    ? h('img', { src: trophy.icon, alt: '', loading: 'lazy', onerror: (event) => event.target.replaceWith(fallback()) })
    : fallback());
  return h('li', {}, art,
    h('div', {},
      h('strong', {}, trophy.name ?? `${capital(trophy.type)} trophy`),
      trophy.detail && h('p', {}, trophy.detail),
      h('p', {}, [trophy.game, trophy.platform.replaceAll(',', ', '), hasSeveral && trophy.account].filter(Boolean).join(' · '))),
    h('div', { class: 'side-info' },
      h('span', { class: 'worth', title: capital(trophy.type) }, 
        trophy.counted && trophy.change && h('small', {}, changeLabel(trophy.change)),
        cup(trophy.type, 16), h('span', { class: 'sr' }, `${trophy.type}, `), trophy.counted ? signed(trophy.points) : 'Not counted'),
      nameTag(state.players[trophy.player], trophy.player),
      h('span', {}, h('time', { datetime: trophy.earnedAt, title: new Date(trophy.earnedAt).toLocaleString('en-GB') }, ago(trophy.earnedAt)),
        ...(trophy.counted && canEdit(state) && trophy.month >= state.challengeStart
          ? [' · ', h('a', { href: link('points', { month: trophy.month, trophy: trophy.key }), 'aria-label': `Edit points for ${trophy.name ?? 'this trophy'}` }, 'Edit')] : []))));
}

function recent(state) {
  const section = h('section', { class: 'panel a-recent' });
  const draw = () => {
    const list = recentFilter === 'both' ? state.recent : state.players[recentFilter].recent;
    section.replaceChildren(
      h('div', { class: 'panel-head' },
        h('h2', {}, 'Latest 10 trophies'),
        segments('Whose trophies', [
          ['both', 'Both'],
          [0, [mark(0, 12), state.players[0].name]],
          [1, [mark(1, 12), state.players[1].name]],
        ], recentFilter, (value) => { recentFilter = value; draw(); })),
      list.length
        ? h('ol', { class: 'recent' }, list.map((trophy) => recentItem(state, trophy)))
        : h('p', { class: 'muted' }, 'No trophies yet. They show up here after the next update.'));
  };
  draw();
  return section;
}

function changes(state, month) {
  const list = state.changes.filter((change) => change.month === month);
  if (!list.length) return null;
  return h('section', { class: 'panel' },
    h('div', { class: 'panel-head' }, h('h2', {}, 'Points changes'),
      canEdit(state) && h('a', { class: 'button', href: link('points', { month }) }, 'Change points')),
    h('ul', { class: 'changes' }, list.map((change) => changeItem(state, change))));
}

function notCounted(state, month) {
  const items = state.players.flatMap((player, index) => (player.notCounted[month] ?? []).map((entry) => {
    const { insteadOf } = entry;
    const version = ({ platform, account }) => platform.replaceAll(',', ', ') + (player.accounts.length > 1 ? ` on ${account}` : '');
    // Two regional versions can look identical here, so say so instead of repeating the same words.
    const winner = version(insteadOf) === version(entry) ? 'Another version' : version(insteadOf);
    return h('li', {}, nameTag(player, index),
      h('strong', {}, `${entry.game}, ${version(entry)}`),
      h('p', { class: 'muted' }, `${plural(entry.count, 'trophy', 'trophies')} left out. ${winner} was started first that month.`));
  }));
  if (!items.length) return null;
  return h('section', { class: 'panel' },
    h('h2', {}, 'Not counted'),
    h('p', { class: 'muted' }, 'Only one version of a game counts per player each month, across platforms and accounts.'),
    h('ul', { class: 'left-out' }, items));
}

function yearList(state, month) {
  const year = month.slice(0, 4);
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`)
    .filter((m) => m <= state.currentMonth).reverse();
  const row = (m) => {
    const points = state.players.map((p) => p.months[m]?.points ?? 0);
    const winner = points[0] === points[1] ? null : Number(points[1] > points[0]);
    const cell = (index) => h('span', { class: `n${winner === index ? ' lead' : ''}` }, number(points[index]));
    return h('li', {}, h('a', { href: link('./', { month: m }), 'aria-current': m === month ? 'true' : null },
      h('span', {}, monthWord(m)), cell(0),
      h('span', { class: 'mid' }, winner === null ? '–' : mark(winner, 13),
        h('span', { class: 'sr' }, winner === null ? 'tied' : `${state.players[winner].name} ahead`)),
      cell(1)));
  };
  const { ties } = state.series;
  return h('section', { class: 'panel a-year' },
    h('h2', {}, `${year} month by month`),
    h('ol', { class: 'year-list' }, months.map(row)),
    h('p', { class: 'muted', style: 'font-size:.875rem' },
      `Months won count from ${monthName(state.challengeStart)}, once each month is over.${ties ? ` ${plural(ties, 'month')} tied so far.` : ''}`));
}

start((content, state) => {
  const month = chosenMonth(state);
  const buckets = state.players.map((p) => p.months[month] ?? EMPTY);
  document.title = `${monthName(month)} · Trophy Duel`;
  const tierPanel = tiers(state, buckets);
  if (month !== state.currentMonth) tierPanel.querySelector('h2').textContent = `Trophies in ${monthWord(month)}`;
  content.replaceChildren(
    monthHead(state, month),
    board(state, month, buckets),
    tug(buckets.map((b) => b.points)),
    h('div', { class: 'duel-grid' }, tierPanel, recent(state), yearList(state, month)),
    ...[changes(state, month), notCounted(state, month)].filter(Boolean));
});
