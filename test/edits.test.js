import assert from 'node:assert/strict';
import test from 'node:test';
import { checkEdit, fromComment } from '../server/edits.js';
import { applyEdits, applyVersionRule, dayFormatter, tally } from '../server/scoring.js';
import { summarise, trophiesByMonth } from '../server/summary.js';

const utc = dayFormatter('UTC');
const trophy = (id, type, earnedAt = '2026-01-05T12:00:00Z', gameId = 'G1', accountId = '1') => ({
  id, type, earnedAt, gameId, accountId, title: `Game ${gameId}`,
});
const change = (ids, how, gameId = 'G1') => ({ id: JSON.stringify([ids, how]), kind: 'trophies', trophies: [['1', gameId, ids]], note: '', ...how });
const january = (trophies, edits) => tally(applyEdits(applyVersionRule(trophies, utc), edits), utc,
  edits.filter((e) => e.kind === 'bonus')).months['2026-01'];

test('a multiplier or exact value replaces the normal points of the chosen trophies only', () => {
  const trophies = [trophy(0, 'platinum'), trophy(1, 'gold'), trophy(2, 'bronze')];
  const result = january(trophies, [change([0], { times: 2 }), change([1], { points: 500 })]);
  assert.equal(result.points, 600 + 500 + 15);
  assert.equal(result.changes, 300 + 410);
  assert.equal(result.trophies, 3);
  assert.equal(january(trophies, [change([2], { times: 1.5 })]).points, 300 + 90 + 23); // 22.5 rounds up
  assert.equal(january(trophies, [change([0], { points: 0 })]).points, 105);
});

test('changing a trophy again replaces the earlier change instead of stacking', () => {
  const edits = [change([0], { times: 2 }), change([0], { times: 3 })];
  assert.equal(january([trophy(0, 'gold')], edits).points, 270);
  assert.equal(january([trophy(0, 'gold')], [...edits, change([0], { times: 1 })]).points, 90);
});

test('added and subtracted points count in their month, year and all time, without any trophies', () => {
  const { all, years, months } = tally([], utc, [{ month: '2026-01', points: 500 }, { month: '2026-02', points: -700 }]);
  assert.equal(months['2026-01'].points, 500);
  assert.equal(months['2026-02'].points, -700);
  assert.equal(years['2026'].points, -200);
  assert.equal(all.points, -200);
  assert.equal(all.changes, -200);
  assert.equal(all.trophies, 0);
});

test('the pages get the changed totals, the months won and a readable list of changes', () => {
  const players = [
    { name: 'Ann', accounts: [{ onlineId: 'ann', accountId: '1' }, { onlineId: 'ann2', accountId: '3' }],
      trophies: [trophy(0, 'gold'), trophy(1, 'bronze', '2026-01-06T12:00:00Z', 'G1', '3')] },
    { name: 'Bo', accounts: [{ onlineId: 'bo', accountId: '2' }], trophies: [trophy(5, 'gold', undefined, 'G2', '2')] },
  ];
  const describe = (player, t) => ({ type: t.type, earnedAt: t.earnedAt, name: `T${t.id}`, game: t.title, platform: 'PS5', account: 'x' });
  const edits = [
    change([0], { times: 2 }),
    { id: 'b', kind: 'bonus', account: '3', month: '2026-01', points: -100, note: 'Late' }, // a second account is still Ann
    { id: 'c', kind: 'trophies', trophies: [['1', 'G1', [0]]], times: 3, note: '' },
    { id: 'd', kind: 'trophies', trophies: [['9', 'G9', [0]]], times: 3, note: '' }, // nobody's trophy
    { id: 'e', kind: 'trophies', trophies: [['3', 'G1', [1]]], times: 9, note: '' }, // left out by the version rule
  ];
  const state = summarise(players, '2026-01', describe, edits);
  assert.equal(state.players[0].months['2026-01'].points, 270 - 100);
  assert.equal(state.players[1].months['2026-01'].points, 90);
  assert.deepEqual(state.series.wins, [1, 0]);
  assert.deepEqual(state.changes.map((c) => [c.id, c.player, c.effect, c.replaced ?? 0]), [
    ['e', 0, 0, 0], ['c', 0, 180, 0], ['b', 0, -100, 0], [edits[0].id, 0, 0, 1],
  ]);
  const [anns, bos] = trophiesByMonth(players, '2026-01', describe, edits)['2026-01'];
  assert.deepEqual(anns.map((t) => [t.id, t.points, t.change]), [[0, 270, { times: 3 }]]);
  assert.equal(bos[0].points, 90);
});

test('edits are checked, and only comments by the owner or invited people count', () => {
  const good = { kind: 'bonus', account: '1', month: '2026-01', points: -50, note: '  Late \n night ' };
  assert.deepEqual(checkEdit({ ...good, extra: 1 }), { ...good, note: 'Late night' });
  for (const bad of [null, {}, { ...good, points: 1.5 }, { ...good, points: 0 }, { ...good, month: '2026-13' }, { ...good, points: '5' },
    { kind: 'trophies', trophies: [], times: 2 }, { kind: 'trophies', trophies: [['1', 'G', [1]]], times: -1 },
    { kind: 'trophies', trophies: [['1', 'G', [1]]] }, { kind: 'trophies', trophies: [['1', '../x', [1]]], times: 2 }]) {
    assert.throws(() => checkEdit(bad), undefined, JSON.stringify(bad));
  }
  const comment = (body, author = 'OWNER') => fromComment({ id: 7, body, created_at: 'now', author_association: author });
  const body = `\`\`\`json\n${JSON.stringify(good)}\n\`\`\``;
  assert.equal(comment(body).points, -50);
  assert.equal(comment(body).id, '7');
  assert.equal(comment(body, 'NONE'), null);
  assert.equal(comment('Nice game!'), null);
  assert.equal(comment('{"kind":"bonus"}'), null);
});
