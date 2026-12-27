import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyVersionRule, best, dayFormatter, gameKey, mostRecent, records, series, setAside, tally,
} from '../server/scoring.js';

const utc = dayFormatter('UTC');
const t = (type, earnedAt, gameId = 'a') => ({ type, earnedAt, gameId, game: gameId, counted: true });

test('points per tier', () => {
  const day = '2026-01-01T00:00:00Z';
  const { all } = tally([t('bronze', day), t('silver', day), t('gold', day), t('platinum', day)], utc);
  assert.equal(all.points, 15 + 30 + 90 + 300);
  assert.equal(all.trophies, 4);
});

test('splits by month and year, counting each game once per period', () => {
  const result = tally([
    t('bronze', '2025-12-31T23:59:59Z', 'a'), t('gold', '2026-01-01T00:00:00Z', 'a'),
    t('bronze', '2026-01-05T00:00:00Z', 'a'), t('bronze', '2026-02-05T00:00:00Z', 'b'),
  ], utc);
  assert.equal(result.months['2025-12'].points, 15);
  assert.equal(result.months['2026-01'].points, 105);
  assert.equal(result.months['2026-01'].games, 1);
  assert.equal(result.years['2026'].games, 2);
  assert.equal(result.years['2026'].trophies, 3);
});

test('game names match across versions, but not across sequels', () => {
  const same = ['Cat Quest III', 'CAT QUEST III™', 'Cat Quest III (PS5)', 'Cat Quest III PS4 & PS5', 'Cat Quest III: PlayStation®5 Version', 'Cat Quest III Trophies'];
  assert.deepEqual([...new Set(same.map(gameKey))], ['cat quest iii']);
  assert.notEqual(gameKey('Cat Quest II'), gameKey('Cat Quest III'));
  assert.equal(gameKey("Marvel's Spider-Man"), gameKey('Marvel’s Spider-Man'));
  assert.equal(gameKey('ペルソナ5'), 'ペルソナ5'.normalize('NFKD').replace(/\p{M}/gu, ''));
});

test('only the version started first each month counts, across accounts and platforms', () => {
  const v = (accountId, gameId, title, earnedAt, type = 'bronze') => ({ accountId, gameId, title, earnedAt, type });
  const marked = applyVersionRule([
    v('main', 'ps4', 'Cat Quest III', '2026-01-10T00:00:00Z', 'platinum'),
    v('alt', 'ps4', 'Cat Quest III', '2026-01-05T00:00:00Z'), // first in January, so this one counts
    v('alt', 'ps4', 'Cat Quest III', '2026-01-20T00:00:00Z', 'gold'),
    v('alt', 'ps5', 'Cat Quest III (PS5)', '2026-01-06T00:00:00Z'),
    v('main', 'other', 'Something Else', '2026-01-07T00:00:00Z'),
    v('alt', 'ps5', 'Cat Quest III (PS5)', '2026-02-01T00:00:00Z', 'silver'), // February starts fresh
    v('alt', 'ps4', 'Cat Quest III', '2026-02-02T00:00:00Z'),
    v('main', 'ps3', 'Cat Quest III', null),
  ], utc);
  const { months, years, all } = tally(marked, utc);
  assert.equal(months['2026-01'].points, 15 + 90 + 15);
  assert.equal(months['2026-01'].games, 2);
  assert.equal(months['2026-02'].points, 30);
  assert.equal(years['2026'].points, 150);
  assert.equal(years['2026'].games, 2);
  assert.equal(all.points, 165);
  const left = setAside(marked, utc);
  assert.deepEqual(left['2026-01'].map((e) => [e.trophy.accountId, e.trophy.gameId, e.count, e.insteadOf.accountId]),
    [['main', 'ps4', 1, 'alt'], ['alt', 'ps5', 1, 'alt']]);
  assert.equal(left['2026-02'].length, 1);
});

test('month boundaries follow the time zone', () => {
  // 23:30 UTC on 30 June is already 1 July in London (BST)
  const trophy = [t('bronze', '2026-06-30T23:30:00Z')];
  assert.deepEqual(Object.keys(tally(trophy, dayFormatter('Europe/London')).months), ['2026-07']);
  assert.deepEqual(Object.keys(tally(trophy, utc).months), ['2026-06']);
});

test('undated trophies only count all time', () => {
  const result = tally([t('gold', null)], utc);
  assert.equal(result.all.points, 90);
  assert.deepEqual(result.months, {});
});

test('records: highest wins, earliest keeps a tie, zero is no record', () => {
  const periods = { '2026-03': { points: 50 }, '2026-01': { points: 50 }, '2026-02': { points: 20 } };
  assert.deepEqual(best(periods, 'points'), { period: '2026-01', value: 50 });
  assert.equal(records(tally([t('bronze', '2026-01-01T00:00:00Z')], utc)).platinum.month, null);
});

test('series counts finished months since the start', () => {
  const m = (points) => ({ points });
  const a = { months: { '2025-12': m(999), '2026-01': m(100), '2026-02': m(10), '2026-03': m(5), '2026-04': m(900) } };
  const b = { months: { '2026-01': m(90), '2026-02': m(20), '2026-03': m(5) } };
  assert.deepEqual(series([a, b], '2026-01', '2026-04'), { wins: [1, 1], ties: 1 });
});

test('recent list is newest first with the platinum above its trigger', () => {
  const list = mostRecent([t('bronze', '2026-01-01T00:00:00Z'), t('gold', '2026-01-02T00:00:00Z'),
    t('platinum', '2026-01-02T00:00:00Z'), t('silver', null)], 10);
  assert.deepEqual(list.map((x) => x.type), ['platinum', 'gold', 'bronze']);
});
