// Turns players and their trophies into the one object the pages draw.
import {
  applyVersionRule, dayFormatter, mostRecent, records, series, setAside, tally,
} from './scoring.js';

const timeZone = process.env.TIMEZONE || Intl.DateTimeFormat().resolvedOptions().timeZone;
const toDay = dayFormatter(timeZone);

export const today = () => toDay(Date.now());
export const defaultStart = () => `${today().slice(0, 4)}-01`;

/** players: [{ name, accounts, trophies }]. describe(player, trophy) supplies names and pictures. */
export function summarise(players, challengeStart, describe) {
  const currentMonth = today().slice(0, 7);
  const marked = players.map((p) => applyVersionRule(p.trophies, toDay));
  const tallies = marked.map((trophies) => tally(trophies, toDay));

  const recentFor = (p, index) => mostRecent(marked[index], 10)
    .map((t) => ({ ...describe(p, t), counted: t.counted, player: index }));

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
    recent: mostRecent(shown.flatMap((p) => p.recent), 10),
  };
}
