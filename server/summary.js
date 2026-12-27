// Turns players and their trophies into the one object the pages draw.
import {
  POINTS, applyEdits, applyVersionRule, dayFormatter, mostRecent, records, series, setAside, tally, trophyKey,
} from './scoring.js';

const timeZone = process.env.TIMEZONE || Intl.DateTimeFormat().resolvedOptions().timeZone;
const toDay = dayFormatter(timeZone);

export const today = () => toDay(Date.now());
export const defaultStart = () => `${today().slice(0, 4)}-01`;

const monthOf = (trophy) => toDay(trophy.earnedAt).slice(0, 7);
const mark = (players, edits) => players.map((p) => applyEdits(applyVersionRule(p.trophies, toDay), edits));
const owns = (player, accountId) => player.accounts.some((a) => a.accountId === accountId);

/** How a trophy's points were changed, for the pages: { times } or { points }. */
const change = (edit) => edit && (edit.points === undefined ? { times: edit.times } : { points: edit.points });

/** The edits as the pages list them, newest first: who, which month, which trophies, and how many points it made. */
function listChanges(players, marked, edits, describe) {
  const byKey = new Map(marked.flatMap((trophies, player) => trophies
    .map((t) => [trophyKey(t.accountId, t.gameId, t.id), { ...t, player }])));
  return edits.map((edit) => {
    const { id, at, kind, note } = edit;
    if (kind === 'bonus') {
      const player = players.findIndex((p) => owns(p, edit.account));
      return player < 0 ? null : { id, at, kind, note, player, month: edit.month, effect: edit.points };
    }
    const trophies = edit.trophies
      .flatMap(([account, game, ids]) => ids.map((trophy) => byKey.get(trophyKey(account, game, trophy))))
      .filter((t) => t?.earnedAt);
    if (!trophies.length) return null;
    const games = {};
    for (const t of trophies) {
      const { game, name } = describe(players[t.player], t);
      (games[game] ??= []).push(name ?? `${t.type} trophy`);
    }
    const inUse = trophies.filter((t) => t.edit === edit);
    return {
      id, at, kind, note, player: trophies[0].player, month: monthOf(trophies[0]), ...change(edit),
      count: trophies.length,
      games: Object.entries(games).map(([game, names]) => ({ game, names })),
      replaced: trophies.length - inUse.length,
      effect: inUse.reduce((sum, t) => sum + (t.counted ? t.points - POINTS[t.type] : 0), 0),
    };
  }).filter(Boolean).reverse();
}

/** Every trophy that counts, for choosing which to change: month -> [player one's, player two's], newest first. */
export function trophiesByMonth(players, challengeStart, describe, edits) {
  const months = {};
  mark(players, edits).forEach((trophies, player) => {
    for (const t of mostRecent(trophies, Infinity)) {
      const month = monthOf(t);
      if (!t.counted || month < challengeStart) continue;
      const { name, game, platform, account } = describe(players[player], t);
      (months[month] ??= [[], []])[player].push({
        accountId: t.accountId, gameId: t.gameId, id: t.id, type: t.type, earnedAt: t.earnedAt, points: t.points,
        change: change(t.edit), name, game, platform, account,
      });
    }
  });
  return months;
}

/** players: [{ name, accounts, trophies }]. describe(player, trophy) supplies names and pictures. */
export function summarise(players, challengeStart, describe, edits = []) {
  const currentMonth = today().slice(0, 7);
  const marked = mark(players, edits);
  const tallies = marked.map((trophies, index) => tally(trophies, toDay,
    edits.filter((edit) => edit.kind === 'bonus' && owns(players[index], edit.account))));

  const recentFor = (p, index) => mostRecent(marked[index], 10)
    .map((t) => ({
      ...describe(p, t), counted: t.counted, player: index, points: t.points, change: change(t.edit),
      month: monthOf(t), key: trophyKey(t.accountId, t.gameId, t.id),
    }));

  const leftOut = (p, { trophy, insteadOf, count }) => {
    const { game, platform, account } = describe(p, trophy);
    const other = describe(p, insteadOf);
    return { game, platform, account, count, insteadOf: { platform: other.platform, account: other.account } };
  };
  const notCountedFor = (p, index) => Object.fromEntries(Object.entries(setAside(marked[index], toDay))
    .map(([month, entries]) => [month, entries.map((entry) => leftOut(p, entry))]));

  const shown = players.map((p, index) => ({
    name: p.name,
    avatar: p.accounts[0].avatar,
    accounts: p.accounts.map((a) => a.onlineId),
    accountId: p.accounts[0].accountId,
    ...tallies[index],
    records: records(tallies[index]),
    recent: recentFor(p, index),
    notCounted: notCountedFor(p, index),
  }));

  return {
    today: today(),
    currentMonth,
    challengeStart,
    series: series(tallies, challengeStart, currentMonth),
    players: shown,
    changes: listChanges(players, marked, edits, describe),
    recent: mostRecent(shown.flatMap((p) => p.recent), 10),
  };
}
