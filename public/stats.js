import {
  EMPTY, TIERS, capital, changesRow, h, monthAbbr, monthName, nameTag, number, periodName, segments, start, tierRows, versus,
} from './app.js';

const METRICS = [['trophies', 'Trophies'], ['points', 'Points'], ['platinum', 'Platinums'], ['games', 'Games']];
let metric = 'trophies';
let chosenYear = null;

// ---------- chart ----------

function niceTicks(max) {
  const rough = Math.max(max, 1) / 4;
  const size = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 5, 10].find((n) => n * size >= rough) * size);
  const count = Math.max(1, Math.ceil(max / step));
  return Array.from({ length: count + 1 }, (_, i) => i * step);
}

const tip = h('div', { class: 'tip', hidden: true, 'aria-hidden': 'true' });
document.body.append(tip);
const hideTip = () => { tip.hidden = true; };
addEventListener('scroll', hideTip, { passive: true, capture: true });

function showTip(target, title, players, values) {
  tip.replaceChildren(h('strong', {}, title), ...players.map((player, i) =>
    h('div', {}, h('i', { style: `background:var(--p${i + 1})` }), player.name, h('b', {}, number(values[i])))));
  tip.hidden = false;
  const box = target.getBoundingClientRect();
  const left = box.left + box.width / 2 - tip.offsetWidth / 2;
  tip.style.left = `${Math.max(8, Math.min(left, innerWidth - tip.offsetWidth - 8))}px`;
  tip.style.top = `${Math.max(8, box.top - tip.offsetHeight + 20)}px`;
}

/** groups: [{ label, title, values: [playerOne, playerTwo] }] */
function chart(players, groups) {
  const ticks = niceTicks(Math.max(...groups.flatMap((g) => g.values)));
  const top = ticks.at(-1);
  const at = (value) => `${(Math.max(value, 0) / top) * 100}%`;
  return h('div', { class: 'scroll' }, h('div', { class: 'chart', style: `--chart-min:${groups.length * 26 + 60}px` },
    h('div', { class: 'ticks', 'aria-hidden': 'true' }, ticks.map((t) => h('span', { style: `bottom:${at(t)}` }, number(t)))),
    h('div', { class: 'plot' },
      ticks.map((t) => h('hr', { style: `bottom:${at(t)}`, 'aria-hidden': 'true' })),
      groups.map(({ title, values }) => {
        const show = (event) => showTip(event.currentTarget, title, players, values);
        return h('div', {
          class: 'group', tabindex: 0, role: 'img',
          'aria-label': `${title}: ${players.map((p, i) => `${p.name} ${number(values[i])}`).join(', ')}`,
          onpointerenter: show, onfocus: show, onpointerleave: hideTip, onblur: hideTip,
        }, values.map((value) => h('i', { style: `height:${at(value)}` })));
      })),
    h('div', { class: 'x', 'aria-hidden': 'true' }, groups.map((g) => h('span', {}, g.label)))));
}

const legend = (players) => h('div', { class: 'legend' }, players.map((player, i) => nameTag(player, i)));

// ---------- numbers behind the chart ----------

const COLUMNS = [['trophies', 'All'], ...TIERS.map(([tier]) => [tier, capital(tier)]), ['points', 'Points'], ['games', 'Games']];

function dataTable(players, heading, rows, open, onToggle) {
  return h('details', { open, ontoggle: (event) => onToggle(event.target.open) },
    h('summary', {}, 'Show every number'),
    h('div', { class: 'scroll' }, h('table', { class: 'data' },
      h('thead', {},
        h('tr', {}, h('th', {}), players.map((p, i) => h('th', { colspan: COLUMNS.length, scope: 'colgroup', class: 'split' }, nameTag(p, i)))),
        h('tr', {}, h('th', { scope: 'col' }, heading), players.map(() => COLUMNS.map(([, label], i) =>
          h('th', { scope: 'col', class: i ? null : 'split' }, label))))),
      h('tbody', {}, rows.map(({ label, buckets }) => h('tr', {}, h('th', { scope: 'row' }, label),
        buckets.map((bucket) => COLUMNS.map(([key], i) => h('td', { class: i ? null : 'split' }, number(bucket[key]))))))))));
}

const isOpen = { year: false, month: false };

// ---------- sections ----------

function allTime(players) {
  const buckets = players.map((p) => p.all);
  return h('section', { class: 'panel' }, h('h2', {}, 'All time'), versus(players, [
    { label: 'Trophies', values: buckets.map((b) => b.trophies) },
    { label: 'Points', values: buckets.map((b) => b.points) },
    ...changesRow(buckets),
    ...tierRows(buckets, false),
    { label: 'Games played', values: buckets.map((b) => b.games) },
  ]));
}

function recordsPanel(players) {
  const row = (key, period, title) => ({
    label: h('span', {}, title, h('small', {}, `in a ${period}`)),
    values: players.map((p) => p.records[key][period]?.value ?? 0),
    notes: players.map((p) => (p.records[key][period] ? periodName(p.records[key][period].period) : 'None yet')),
  });
  return h('section', { class: 'panel' }, h('h2', {}, 'Records'), versus(players, [
    row('points', 'month', 'Most points'), row('points', 'year', 'Most points'),
    row('games', 'month', 'Most games'), row('games', 'year', 'Most games'),
    row('platinum', 'month', 'Most platinums'), row('platinum', 'year', 'Most platinums'),
  ]), h('p', { class: 'muted', style: 'font-size:.875rem' }, 'A game counts as played when it gave at least one trophy in that month or year. Only one version of a game counts each month, so totals can be lower than on PSN.'));
}

start((content, state) => {
  const { players } = state;
  const thisYear = state.currentMonth.slice(0, 4);
  const firstYear = [...players.flatMap((p) => Object.keys(p.years)), thisYear].sort()[0];
  const years = [];
  for (let year = Number(firstYear); year <= Number(thisYear); year += 1) years.push(String(year));
  if (!years.includes(chosenYear)) chosenYear = thisYear;

  const charts = h('div', { style: 'display:contents' });

  function drawCharts() {
    hideTip();
    const metricName = METRICS.find(([key]) => key === metric)[1];
    const months = Array.from({ length: 12 }, (_, i) => `${chosenYear}-${String(i + 1).padStart(2, '0')}`)
      .filter((m) => m <= state.currentMonth);
    const inYear = (year) => players.map((p) => p.years[year] ?? EMPTY);
    const inMonth = (month) => players.map((p) => p.months[month] ?? EMPTY);

    charts.replaceChildren(
      h('div', { class: 'panel-head' }, h('h2', {}, 'Over the years'),
        segments('What the charts show', METRICS, metric, (value) => { metric = value; drawCharts(); })),
      h('section', { class: 'panel' },
        h('div', { class: 'panel-head' }, h('h2', {}, `${metricName} per year`), legend(players)),
        chart(players, years.map((year) => ({ label: year, title: year, values: inYear(year).map((b) => b[metric]) }))),
        dataTable(players, 'Year', years.toReversed().map((year) => ({ label: year, buckets: inYear(year) })),
          isOpen.year, (open) => { isOpen.year = open; })),
      h('section', { class: 'panel' },
        h('div', { class: 'panel-head' }, h('h2', {}, `${metricName} per month in ${chosenYear}`),
          h('label', { for: 'year' }, 'Year ', h('select', {
            id: 'year', onchange: (event) => { chosenYear = event.target.value; drawCharts(); document.getElementById('year').focus(); },
          }, years.toReversed().map((year) => h('option', { value: year, selected: year === chosenYear }, year))))),
        legend(players),
        chart(players, months.map((m) => ({ label: monthAbbr(m), title: monthName(m), values: inMonth(m).map((b) => b[metric]) }))),
        dataTable(players, 'Month', months.toReversed().map((m) => ({ label: monthAbbr(m), buckets: inMonth(m) })),
          isOpen.month, (open) => { isOpen.month = open; })));
  }

  drawCharts();
  content.replaceChildren(h('h1', {}, 'Stats'), h('div', { class: 'pair' }, allTime(players), recordsPanel(players)), charts);
});
