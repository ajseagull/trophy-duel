// Keeps data/trophies.json up to date with PSN.
import { load, save } from './store.js';
import { mostRecent } from './scoring.js';
import * as psn from './psn.js';

const EVERY_MS = 15 * 60_000;
const COOLDOWN_MS = 60_000;
// Requests kept back for trophy names when a run has to stop at PSN's limit.
const RESERVE = 25;

// accounts: accountId -> { games: { gameId -> { name, icon, platform, service, updated, count, trophies: [[id, type, earnedAt]] } } }
// names:    gameId -> { trophyId -> { name, detail, icon } }
const library = load('trophies', { accounts: {}, names: {}, lastSync: null });

export const status = { running: false, done: 0, total: 0, left: 0, errors: [], lastSync: library.lastSync };
export let revision = 1;

let lastStart = 0;
let runNext = null;

const sum = (counts) => Object.values(counts).reduce((total, n) => total + n, 0);

/** Every trophy a player has, from all of their PSN accounts together. */
export function trophiesOf(player) {
  return player.accounts.flatMap(({ accountId }) =>
    Object.entries(library.accounts[accountId]?.games ?? {}).flatMap(([gameId, game]) =>
      game.trophies.map(([id, type, earnedAt]) => ({ id, type, earnedAt, gameId, accountId, title: game.name }))));
}

export function describe(player, trophy) {
  const game = library.accounts[trophy.accountId].games[trophy.gameId];
  const details = library.names[trophy.gameId]?.[trophy.id];
  return {
    type: trophy.type,
    earnedAt: trophy.earnedAt,
    name: details?.name ?? null,
    detail: details?.detail ?? null,
    icon: details?.icon ?? game.icon,
    game: game.name,
    platform: game.platform,
    account: player.accounts.find((a) => a.accountId === trophy.accountId).onlineId,
  };
}

/** For telling whether an update changed anything. */
export const snapshot = () => JSON.stringify([library.accounts, library.names]);

function commit() {
  revision += 1;
  save('trophies', library);
}

const stopsEverything = (error) => !(error instanceof psn.PsnError) || ['auth', 'network'].includes(error.code);

/** Names cost an extra request per game, so they are only fetched for trophies someone can see. */
async function fetchNames(config, trophies, spareOnly = false) {
  const failed = new Set();
  for (const trophy of trophies) {
    if (library.names[trophy.gameId]?.[trophy.id] || failed.has(trophy.gameId)) continue;
    if (spareOnly && psn.requestsLeft() <= RESERVE) return;
    const { service, name } = library.accounts[trophy.accountId].games[trophy.gameId];
    try {
      const list = await psn.getTrophyNames(config.npsso, trophy.gameId, service);
      library.names[trophy.gameId] = Object.fromEntries(list.map((t) => [t.trophyId, {
        name: t.trophyName, detail: t.trophyDetail, icon: t.trophyIconUrl,
      }]));
      // Remember a missing name as missing, so it is not asked for again every time.
      library.names[trophy.gameId][trophy.id] ??= { name: null, detail: null, icon: null };
      commit();
    } catch (error) {
      if (stopsEverything(error)) throw error;
      failed.add(trophy.gameId);
      console.error(`No trophy names for ${name}: ${error.message}`);
    }
  }
}

const latestTen = (config) => config.players.flatMap((player) => mostRecent(trophiesOf(player), 10));

/** The Points page lists every trophy since the challenge started. */
const sinceStart = (config) => mostRecent(config.players.flatMap(trophiesOf), Infinity)
  .filter((t) => t.earnedAt.slice(0, 7) >= config.challengeStart);

function explain(error, account) {
  if (error.code === 'private' && account) {
    return `${account.onlineId}'s trophies are private. That account's PSN privacy settings need to let you see its trophies.`;
  }
  if (error instanceof psn.PsnError) return account ? `${account.onlineId}: ${error.message}` : error.message;
  if (error instanceof TypeError && error.message === 'fetch failed') return 'Could not reach PSN. Check your internet connection.';
  console.error(error);
  return 'Something went wrong during the update. Details are in the server log.';
}

async function run(config, stopAtLimit) {
  await psn.signIn(config.npsso);

  const queue = [];
  for (const account of config.players.flatMap((player) => player.accounts)) {
    try {
      const listed = await psn.getGames(config.npsso, account.accountId);
      const known = library.accounts[account.accountId]?.games ?? {};
      const games = {};
      for (const game of listed) {
        const old = known[game.npCommunicationId];
        const count = sum(game.earnedTrophies);
        if (old) games[game.npCommunicationId] = old;
        if (count > 0 && (!old || old.updated !== game.lastUpdatedDateTime || old.count !== count)) {
          queue.push({ account, game, count });
        }
      }
      library.accounts[account.accountId] = { games };
    } catch (error) {
      if (stopsEverything(error)) throw error;
      status.errors.push(explain(error, account));
    }
  }

  // Newest games first with all accounts mixed, so the current month fills in before the history.
  queue.sort((a, b) => Date.parse(b.game.lastUpdatedDateTime) - Date.parse(a.game.lastUpdatedDateTime));
  status.total = queue.length;

  let failed = 0;
  for (const { account, game, count } of queue) {
    if (stopAtLimit && psn.requestsLeft() <= RESERVE) break;
    try {
      const earned = await psn.getEarnedTrophies(config.npsso, account.accountId, game);
      library.accounts[account.accountId].games[game.npCommunicationId] = {
        name: game.trophyTitleName,
        icon: game.trophyTitleIconUrl,
        platform: game.trophyTitlePlatform,
        service: game.npServiceName,
        updated: game.lastUpdatedDateTime,
        count,
        trophies: earned.map((t) => [t.trophyId, t.trophyType, t.earnedDateTime ?? null]),
      };
      commit();
    } catch (error) {
      if (stopsEverything(error)) throw error;
      failed += 1;
      console.error(`Skipped ${game.trophyTitleName} (${account.onlineId}): ${error.message}`);
    }
    status.done += 1;
    if (status.done === 20) await fetchNames(config, latestTen(config));
  }
  status.left = status.total - status.done;
  if (failed) status.errors.push(`${failed} ${failed === 1 ? 'game' : 'games'} could not be read. The next update tries again.`);

  await fetchNames(config, latestTen(config));
  if (!status.left) await fetchNames(config, sinceStart(config), true);
  library.lastSync = new Date().toISOString();
  status.lastSync = library.lastSync;
  commit();
}

/** stopAtLimit ends the run when PSN's request limit is near, instead of waiting for it to reset. */
export async function sync(config, { force = false, stopAtLimit = false } = {}) {
  if (!config) return;
  if (status.running) {
    if (force) runNext = config;
    return;
  }
  if (!force && Date.now() - lastStart < COOLDOWN_MS) return;
  lastStart = Date.now();
  Object.assign(status, { running: true, done: 0, total: 0, left: 0, errors: [] });
  try {
    await run(config, stopAtLimit);
  } catch (error) {
    status.errors.push(explain(error));
  } finally {
    status.running = false;
    revision += 1;
  }
  if (runNext) {
    const next = runNext;
    runNext = null;
    await sync(next, { force: true });
  }
}

export function startSchedule(getConfig) {
  sync(getConfig());
  setInterval(() => sync(getConfig()), EVERY_MS).unref();
}
