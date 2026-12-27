// Shared by every page: building elements, formatting, the header, and loading data.
import { anyPending, stillPending } from './edit.js';

export const TIERS = [['platinum', 300], ['gold', 90], ['silver', 30], ['bronze', 15]];
export const EMPTY = { bronze: 0, silver: 0, gold: 0, platinum: 0, trophies: 0, points: 0, changes: 0, games: 0 };

/** h('p', { class: 'x', onclick: fn }, 'text', child) - text is always inserted as text, never as HTML. */
export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'style') node.style.cssText = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter((child) => child != null && child !== false));
  return node;
}

function icon(size, className, markup) {
  const holder = document.createElement('template');
  holder.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true" class="${className}">${markup}</svg>`;
  return holder.content.firstChild;
}

/** The player's sign: a cross for player one, a circle for player two. */
export const mark = (index, size = 16, plain = false) => icon(size, plain ? '' : `mark-${index}`, index === 0
  ? '<path d="M4 4l16 16M20 4L4 20" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>'
  : '<circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="4"/>');

export const cup = (tier, size = 20) => icon(size, `cup-${tier}`,
  '<path fill="currentColor" d="M7 2h10v7a5 5 0 0 1-10 0z"/><path d="M7 4H3v2a4 4 0 0 0 4 4M17 4h4v2a4 4 0 0 1-4 4" stroke="currentColor" stroke-width="2"/><path fill="currentColor" d="M11 13h2v4h3v1.5l1 2.500H7l1-2.500V17h3z"/>');

export const nameTag = (player, index) => h('span', { class: 'name-tag' }, mark(index), player.name);

// ---------- formatting ----------

const dateFormat = (options) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...options });
const monthYear = dateFormat({ month: 'long', year: 'numeric' });
const monthOnly = dateFormat({ month: 'long' });
const monthShort = dateFormat({ month: 'short' });
const asDate = (month) => new Date(`${month}-01T00:00:00Z`);

export const number = (value) => value.toLocaleString('en-GB');
export const signed = (value) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${number(Math.abs(value))}`;
export const plural = (count, one, many = `${one}s`) => `${number(count)} ${count === 1 ? one : many}`;
export const monthName = (month) => monthYear.format(asDate(month));
export const monthWord = (month) => monthOnly.format(asDate(month));
export const monthAbbr = (month) => monthShort.format(asDate(month));
export const periodName = (period) => (period.length === 4 ? period : monthName(period));
export const capital = (word) => word[0].toUpperCase() + word.slice(1);

export function shiftMonth(month, by) {
  const date = asDate(month);
  date.setUTCMonth(date.getUTCMonth() + by);
  return date.toISOString().slice(0, 7);
}

export function ago(time) {
  const minutes = Math.floor((Date.now() - Date.parse(time)) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  const days = Math.floor(minutes / (24 * 60));
  if (days < 7) return plural(days, 'day') + ' ago';
  return new Date(time).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

// ---------- shared pieces ----------

/** rows: [{ label, values: [a, b], notes?: [a, b], format?: fn }]. The higher number gets the player's sign. */
export function versus(players, rows) {
  const cell = (row, index) => {
    const value = row.values[index];
    const leads = value > row.values[1 - index];
    return h('td', { class: leads ? 'lead' : null },
      h('span', { class: 'value' }, (row.format ?? number)(value), leads && mark(index, 13), leads && h('span', { class: 'sr' }, '(ahead)')),
      row.notes?.[index] && h('small', {}, row.notes[index]));
  };
  // The visible names sit outside the table so long ones can use half the width each.
  return h('div', {},
    h('div', { class: 'versus-names', 'aria-hidden': 'true' }, players.map((player, i) => nameTag(player, i))),
    h('table', { class: 'versus' },
      h('thead', { class: 'sr' }, h('tr', {},
        h('th', { scope: 'col' }, players[0].name), h('th', {}, 'Compared'), h('th', { scope: 'col' }, players[1].name))),
      h('tbody', {}, rows.map((row) => h('tr', {},
        cell(row, 0), h('th', { scope: 'row' }, row.label), cell(row, 1))))));
}

export const tierRows = (buckets, showWorth) => TIERS.map(([tier, worth]) => ({
  label: h('span', {}, h('span', { class: 'tier' }, cup(tier), capital(tier)), showWorth && h('small', {}, `${worth} points`)),
  values: buckets.map((bucket) => bucket[tier]),
}));

/** How much of the points comes from changes made by hand. No row when there are none. */
export const changesRow = (buckets) => (buckets.some((b) => b.changes)
  ? [{ label: 'Points changes', values: buckets.map((b) => b.changes), format: signed }] : []);

export const changeLabel = ({ times, points }) => {
  if (points !== undefined) return 'Set by hand';
  return times === 1 ? 'Normal' : `×${times}`;
};

/** One entry in a list of points changes. */
export function changeItem(state, change, action, showMonth) {
  const { kind, note, count, times, points, replaced, effect } = change;
  let what = effect > 0 ? 'Points added' : 'Points subtracted';
  if (kind === 'trophies') {
    const worth = points === undefined ? (times === 1 ? 'Normal points' : `×${times}`) : plural(points, 'point');
    what = `${worth} for ${count === 1 ? '1 trophy' : `each of ${number(count)} trophies`}`;
  }
  const listed = (names) => (names.length > 3 ? plural(names.length, 'trophy', 'trophies') : names.join(', '));
  const extra = [note && what, showMonth && monthName(change.month)].filter(Boolean);
  return h('li', {},
    h('div', { class: 'effect' }, signed(effect)),
    h('div', {},
      h('strong', {}, note || what),
      h('p', {}, nameTag(state.players[change.player], change.player), extra.map((text) => ` · ${text}`)),
      (change.games ?? []).map(({ game, names }) => h('p', {}, `${game}: ${listed(names)}`)),
      replaced > 0 && h('p', {}, replaced === count ? 'Replaced by a later change.' : `${number(replaced)} of these replaced by a later change.`)),
    action);
}

export function segments(label, options, selected, choose) {
  return h('div', { class: 'segments', role: 'group', 'aria-label': label },
    options.map(([value, content]) => h('button', {
      type: 'button', 'aria-pressed': String(value === selected), onclick: () => choose(value),
    }, content)));
}

// ---------- page frame ----------

// The published copy is plain files: scores come from state.json and there is no server to ask for anything.
const published = document.documentElement.hasAttribute('data-published');

export const isDemo = !published && new URLSearchParams(location.search).has('demo');

/** Links between pages keep the example data on while you are looking around. */
export function link(path, params = {}) {
  const query = new URLSearchParams(params);
  if (isDemo) query.set('demo', '1');
  return query.size ? `${path}?${query}` : path;
}

function header(syncArea) {
  // Addresses are relative because a published copy can live in a subfolder.
  const here = location.pathname.split('/').pop().replace('.html', '').replace('index', '') || './';
  const page = (path, label) => h('a', {
    href: path === 'settings' ? path : link(path), 'aria-current': here === path ? 'page' : null,
  }, label);
  return h('header', { class: 'top' },
    h('a', { class: 'brand', href: link('./') }, 'Trophy Duel'),
    h('nav', { 'aria-label': 'Pages' }, page('./', 'Duel'), page('stats', 'Stats'), page('points', 'Points'), !published && page('settings', 'Settings')),
    syncArea);
}

function syncStatus(state, refresh) {
  if (!state.configured || state.demo) return [];
  const { running, done, total, lastSync } = state.sync;
  let text = lastSync ? `Updated ${ago(lastSync)}` : 'Not updated yet';
  if (running) text = total ? `Reading game ${number(Math.min(done + 1, total))} of ${number(total)}` : 'Checking PSN';
  return [
    h('span', { role: 'status' }, text),
    !published && h('button', { type: 'button', disabled: running, onclick: refresh }, 'Update now'),
  ].filter(Boolean);
}

function notices(state) {
  if (state.demo) {
    return [h('div', { class: 'notice' },
      h('strong', {}, 'Example data'),
      h('p', {}, 'These players and games are invented. ', h('a', { href: 'settings' }, 'Connect your PSN accounts'), ' to see your own.'))];
  }
  const list = state.sync.errors.map((message) => h('div', { class: 'notice problem' },
    h('strong', {}, 'Update problem'), h('p', {}, message)));
  if (state.sync.running && !state.sync.lastSync && state.sync.total) {
    list.push(h('div', { class: 'notice' },
      h('strong', {}, 'Importing trophy history'),
      h('p', {}, 'The newest games come first, so older months and records fill in last. PSN limits how fast this can go: a big collection can take an hour or more. You can close this page while it runs.')));
  }
  if (stillPending(state).length) {
    list.push(h('div', { class: 'notice', role: 'status' },
      h('strong', {}, 'Points change saved'), h('p', {}, 'The scores update by themselves in a minute or two.')));
  }
  if (state.sync.left) {
    list.push(h('div', { class: 'notice' },
      h('strong', {}, 'Importing trophy history'),
      h('p', {}, `${plural(state.sync.left, 'game')} still to read. The newest games come first, so older months and records fill in last. Each update reads about 200 more.`)));
  }
  return list;
}

/** Loads the data, draws the page, and redraws whenever the data changes. draw also gets a function that reloads now. */
export async function start(draw) {
  const syncArea = h('div', { class: 'sync' });
  const alerts = h('div', { style: 'display:contents' });
  const content = h('div', { style: 'display:contents' });
  document.body.append(header(syncArea), h('main', {}, alerts, content));

  let drawn = '';
  let timer;

  async function refresh() {
    clearTimeout(timer);
    let wait = 60_000;
    try {
      const response = await (published ? fetch(anyPending() ? `state.json?${Date.now()}` : 'state.json', { cache: 'no-cache' }) : fetch(isDemo ? 'api/state?demo' : 'api/state'));
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const state = await response.json();
      if (!state.configured) {
        location.replace('settings');
        return;
      }
      if (state.sync.running) wait = 2500;
      else if (stillPending(state).length) wait = 5000;
      syncArea.replaceChildren(...syncStatus(state, askForUpdate));
      alerts.replaceChildren(...notices(state));
      const { sync, ...data } = state;
      const fresh = JSON.stringify(data);
      if (fresh !== drawn) {
        drawn = fresh;
        draw(content, state, refresh);
      }
    } catch (error) {
      console.error(error);
      wait = 10_000;
      alerts.replaceChildren(h('div', { class: 'notice problem' },
        h('strong', {}, 'Could not load the scores'),
        h('p', {}, `${published ? 'Check your internet connection.' : 'Check that the server window is still open.'} This page keeps trying.`)));
    }
    if (!isDemo) timer = setTimeout(refresh, wait);
  }

  async function askForUpdate(event) {
    event.currentTarget.disabled = true;
    try { await fetch('api/sync', { method: 'POST' }); } catch { /* refresh() reports it */ }
    await refresh();
  }

  await refresh();
}
