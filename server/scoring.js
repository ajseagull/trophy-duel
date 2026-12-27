// Pure scoring logic: no network, no files. Everything the site shows is derived here.

export const POINTS = { bronze: 15, silver: 30, gold: 90, platinum: 300 };

const emptyBucket = () => ({
  bronze: 0, silver: 0, gold: 0, platinum: 0, trophies: 0, points: 0, changes: 0, games: 0,
});

export function dayFormatter(timeZone) {
  // sv-SE formats dates as YYYY-MM-DD
  const format = new Intl.DateTimeFormat('sv-SE', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  });
  return (time) => format.format(new Date(time));
}

/**
 * PSN gives every version of a game its own id, so versions are matched by name:
 * "Cat Quest III", "CAT QUEST III™ (PS5)" and "Cat Quest III PS4 & PS5" are the same game.
 */
export function gameKey(title) {
  const words = title.replace(/[™®©℠]/g, '').normalize('NFKD').toLowerCase()
    .replace(/['’]/g, '').replace(/\p{M}/gu, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ');
  const platform = '(?:ps ?[345]|ps ?vita|playstation ?(?:[345]|vita))';
  const suffix = new RegExp(`(?: (?:for |on )?${platform}(?: (?:and )?${platform})*(?: (?:version|edition))?| trophy set| trophies)$`);
  let key = words;
  while (suffix.test(key)) key = key.replace(suffix, '');
  return key || title;
}

/**
 * One version of a game counts per player per month: the one whose first trophy that month
 * came earliest. Other platforms, regions and accounts of the same game are set aside for
 * that month. Adds to each trophy: game (matches versions), counted, and insteadOf, which is
 * the first trophy of the version that counts when this one doesn't.
 */
export function applyVersionRule(trophies, toDay) {
  const version = (t) => `${t.accountId}|${t.gameId}`;
  const keys = new Map();
  const first = new Map();
  const marked = trophies.map((t) => {
    if (!keys.has(t.title)) keys.set(t.title, gameKey(t.title));
    const game = keys.get(t.title);
    const slot = t.earnedAt && `${toDay(t.earnedAt).slice(0, 7)}|${game}`;
    const leader = first.get(slot);
    if (slot && (!leader || Date.parse(t.earnedAt) < Date.parse(leader.earnedAt))) first.set(slot, t);
    return { ...t, game, slot };
  });
  return marked.map(({ slot, ...t }) => {
    const leader = first.get(slot);
    const counted = !leader || version(leader) === version(t);
    return { ...t, counted, insteadOf: counted ? null : leader };
  });
}

/** What the version rule left out: month -> [{ trophy, insteadOf, count }], one entry per version. */
export function setAside(marked, toDay) {
  const months = {};
  for (const trophy of marked) {
    if (trophy.counted) continue;
    const list = (months[toDay(trophy.earnedAt).slice(0, 7)] ??= []);
    const entry = list.find((e) => e.trophy.gameId === trophy.gameId && e.trophy.accountId === trophy.accountId);
    if (entry) entry.count += 1;
    else list.push({ trophy, insteadOf: trophy.insteadOf, count: 1 });
  }
  return months;
}

export const trophyKey = (accountId, gameId, id) => `${accountId}/${gameId}/${id}`;

/**
 * Gives every trophy its points, and edit: the points change behind them, if any.
 * When a trophy was changed more than once, only the latest change counts. They don't stack.
 */
export function applyEdits(trophies, edits) {
  const latest = new Map();
  for (const edit of edits) {
    if (edit.kind !== 'trophies') continue;
    for (const [accountId, gameId, ids] of edit.trophies) {
      for (const id of ids) latest.set(trophyKey(accountId, gameId, id), edit);
    }
  }
  return trophies.map((t) => {
    const edit = latest.get(trophyKey(t.accountId, t.gameId, t.id)) ?? null;
    const normal = POINTS[t.type];
    return { ...t, edit, points: edit ? edit.points ?? Math.round(normal * edit.times) : normal };
  });
}

/**
 * Totals for one player, from trophies marked by applyVersionRule and applyEdits: all time, per year ("2026") and per month ("2026-12").
 * "games" is the number of different games that gave at least one trophy in the period.
 * "changes" is how much of the points comes from edits. bonuses are the points added or subtracted: [{ month, points }].
 * Trophies PSN has no date for (some old PS3 ones) count towards the all-time total only.
 */
export function tally(trophies, toDay, bonuses = []) {
  const all = emptyBucket();
  const years = {};
  const months = {};
  const gamesIn = new Map();

  const add = (bucket, trophy) => {
    bucket[trophy.type] += 1;
    bucket.trophies += 1;
    const points = trophy.points ?? POINTS[trophy.type];
    bucket.points += points;
    bucket.changes += points - POINTS[trophy.type];
    if (!gamesIn.has(bucket)) gamesIn.set(bucket, new Set());
    gamesIn.get(bucket).add(trophy.game);
  };

  for (const trophy of trophies) {
    if (!trophy.counted || !(trophy.type in POINTS)) continue;
    add(all, trophy);
    if (!trophy.earnedAt) continue;
    const month = toDay(trophy.earnedAt).slice(0, 7);
    add((years[month.slice(0, 4)] ??= emptyBucket()), trophy);
    add((months[month] ??= emptyBucket()), trophy);
  }

  for (const { month, points } of bonuses) {
    for (const bucket of [all, (years[month.slice(0, 4)] ??= emptyBucket()), (months[month] ??= emptyBucket())]) {
      bucket.points += points;
      bucket.changes += points;
    }
  }

  for (const [bucket, ids] of gamesIn) bucket.games = ids.size;
  return { all, years, months };
}

/** Best period for a metric. When periods tie, the earliest one keeps the record. */
export function best(periods, metric) {
  let record = null;
  for (const period of Object.keys(periods).sort()) {
    const value = periods[period][metric];
    if (value > 0 && (!record || value > record.value)) record = { period, value };
  }
  return record;
}

export function records({ years, months }) {
  const pair = (metric) => ({ month: best(months, metric), year: best(years, metric) });
  return { points: pair('points'), games: pair('games'), platinum: pair('platinum') };
}

/** Months won by each player, from the challenge start up to but not including this month. */
export function series([a, b], start, currentMonth) {
  const result = { wins: [0, 0], ties: 0 };
  for (const month of new Set([...Object.keys(a.months), ...Object.keys(b.months)])) {
    if (month < start || month >= currentMonth) continue;
    const diff = (a.months[month]?.points ?? 0) - (b.months[month]?.points ?? 0);
    if (diff > 0) result.wins[0] += 1;
    else if (diff < 0) result.wins[1] += 1;
    else result.ties += 1;
  }
  return result;
}

const RANK = { platinum: 0, gold: 1, silver: 2, bronze: 3 };

/** Newest first. A platinum lands in the same second as the trophy that unlocked it, so it goes on top. */
export function mostRecent(trophies, count) {
  return trophies
    .filter((t) => t.earnedAt)
    .sort((x, y) => Date.parse(y.earnedAt) - Date.parse(x.earnedAt) || RANK[x.type] - RANK[y.type])
    .slice(0, count);
}
