// Runs a whole import against a pretend PSN, so no account or internet connection is needed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'trophy-duel-'));
after(() => fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }));

const counts = (bronze, platinum = 0) => ({ bronze, silver: 0, gold: 0, platinum });
const game = (id, updated, earned) => ({
  npCommunicationId: id, npServiceName: 'trophy2', trophyTitleName: `Game ${id}`, trophyTitleIconUrl: `https://img/${id}.png`,
  trophyTitlePlatform: 'PS5', lastUpdatedDateTime: updated, earnedTrophies: earned,
});
const pretend = {
  games: {
    111: [game('A', '2026-02-01T10:00:00Z', counts(1, 1)), game('UNPLAYED', '2026-01-01T00:00:00Z', counts(0))],
    222: [game('A', '2026-01-10T10:00:00Z', counts(1))],
  },
  earned: {
    '111/A': [
      { trophyId: 0, trophyType: 'platinum', earned: true, earnedDateTime: '2026-02-01T10:00:00Z' },
      { trophyId: 1, trophyType: 'bronze', earned: true, earnedDateTime: '2026-02-01T10:00:00Z' },
      { trophyId: 2, trophyType: 'gold', earned: false },
    ],
    '222/A': [{ trophyId: 1, trophyType: 'bronze', earned: true, earnedDateTime: '2026-01-10T10:00:00Z' }],
  },
  private: new Set(),
  validToken: 'token-1',
};
let calls = [];

const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });
globalThis.fetch = async (input, options = {}) => {
  const url = new URL(input);
  calls.push(url.pathname);
  if (url.pathname.endsWith('/authorize')) {
    return new Response(null, { status: 302, headers: { location: 'com.scee.psxandroid.scecompcall://redirect/?code=v3.abc' } });
  }
  if (url.pathname.endsWith('/token')) {
    return reply({ access_token: pretend.validToken, refresh_token: 'refresh', expires_in: 3600 });
  }
  if (options.headers.Authorization !== `Bearer ${pretend.validToken}`) return reply({ error: { message: 'Expired token' } }, 401);
  const [, account, rest] = url.pathname.match(/users\/(\d+)\/(.*)/) ?? [];
  if (pretend.private.has(account)) return reply({ error: { message: 'Not permitted by access control' } }, 403);
  if (rest === 'trophyTitles') return reply({ trophyTitles: pretend.games[account] });
  if (rest) return reply({ trophies: pretend.earned[`${account}/${rest.split('/')[1]}`] });
  return reply({ trophies: [0, 1, 2].map((id) => ({ trophyId: id, trophyName: `Trophy ${id}`, trophyDetail: 'Do it', trophyIconUrl: null })) });
};

const { status, sync, trophiesOf, describe } = await import('../server/sync.js');
const config = { npsso: 'x'.repeat(64), players: [
  { name: 'Ann', accounts: [{ onlineId: 'Ann', accountId: '111' }] },
  { name: 'Bo', accounts: [{ onlineId: 'BoMain', accountId: '222' }] },
] };
const [ann, bo] = config.players;
const run = async () => { calls = []; await sync(config, { force: true }); };
const trophyCalls = () => calls.filter((c) => c.includes('/users/') && c.endsWith('/trophies'));

test('first import reads earned trophies and names, and skips games without any', async () => {
  await run();
  assert.deepEqual(status.errors, []);
  assert.equal(trophiesOf(ann).length, 2);
  assert.equal(trophiesOf(bo).length, 1);
  assert.equal(trophyCalls().length, 2);
  assert.equal(describe(ann, trophiesOf(ann)[0]).name, 'Trophy 0');
});

test('later updates only read games that changed, and renew an expired sign-in', async () => {
  pretend.validToken = 'token-2';
  pretend.games[222] = [game('A', '2026-02-03T10:00:00Z', counts(2))];
  pretend.earned['222/A'].push({ trophyId: 2, trophyType: 'gold', earned: true, earnedDateTime: '2026-02-03T10:00:00Z' });
  await run();
  assert.deepEqual(status.errors, []);
  assert.equal(trophyCalls().length, 1);
  assert.equal(trophiesOf(bo).length, 2);
});

test('a private friend is reported, keeps old data, and does not stop the other player', async () => {
  pretend.private.add('222');
  pretend.games[111][0] = game('A', '2026-02-04T10:00:00Z', counts(1, 1));
  await run();
  assert.equal(status.errors.length, 1);
  assert.match(status.errors[0], /BoMain's trophies are private/);
  assert.equal(trophiesOf(bo).length, 2);
  assert.equal(trophyCalls().length, 1);
});

test('a second account joins the same player, and a repeat of the same game that month is left out', async () => {
  const { applyVersionRule, tally, dayFormatter } = await import('../server/scoring.js');
  pretend.games[333] = [game('A', '2026-02-05T10:00:00Z', counts(1))];
  pretend.earned['333/A'] = [{ trophyId: 1, trophyType: 'bronze', earned: true, earnedDateTime: '2026-02-05T10:00:00Z' }];
  ann.accounts.push({ onlineId: 'AnnAlt', accountId: '333' });
  await run();
  const utc = dayFormatter('UTC');
  assert.equal(trophiesOf(ann).length, 3);
  const { all } = tally(applyVersionRule(trophiesOf(ann), utc), utc);
  assert.equal(all.points, 300 + 15);
  assert.equal(all.games, 1);
  const newest = trophiesOf(ann).find((x) => x.accountId === '333');
  assert.equal(describe(ann, newest).account, 'AnnAlt');
});
