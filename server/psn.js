// Talks to PlayStation Network: sign-in, player lookup, trophies.
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  exchangeAccessCodeForAuthTokens,
  exchangeNpssoForAccessCode,
  exchangeRefreshTokenForAuthTokens,
  getProfileFromUserName,
} from 'psn-api';
import { load, save } from './store.js';

// psn-api's own trophy calls hide the HTTP status, which we need to spot rate limits
// and private profiles, so trophies are fetched directly.
const TROPHY_API = 'https://m.np.playstation.com/api/trophy/v1';

// PSN is reported to allow about 300 requests per 15 minutes. Stay under that.
const WINDOW_MS = 15 * 60_000;
const MAX_REQUESTS = 270;
const requestTimes = [];

export class PsnError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

/** How many requests can be made right now without waiting. */
export function requestsLeft() {
  while (requestTimes.length && Date.now() - requestTimes[0] > WINDOW_MS) requestTimes.shift();
  return MAX_REQUESTS - requestTimes.length;
}

async function takeRequestSlot() {
  while (requestsLeft() <= 0) await sleep(requestTimes[0] + WINDOW_MS - Date.now() + 50);
  requestTimes.push(Date.now());
}

const fingerprint = (npsso) => createHash('sha256').update(npsso).digest('hex');

let tokens = null;

function keepTokens(response, npsso) {
  if (!response.accessToken) return false;
  tokens = {
    npssoHash: fingerprint(npsso),
    accessToken: response.accessToken,
    refreshToken: response.refreshToken,
    // Renew a minute early so a token never expires mid-request.
    expiresAt: Date.now() + (response.expiresIn - 60) * 1000,
  };
  if (!process.env.FORGET_TOKENS) save('auth', tokens);
  return true;
}

export async function signIn(npsso, { renew = false } = {}) {
  tokens ??= load('auth', null);
  if (tokens && tokens.npssoHash !== fingerprint(npsso)) tokens = null;
  if (tokens && !renew && Date.now() < tokens.expiresAt) return tokens;

  if (tokens?.refreshToken) {
    const refreshed = await exchangeRefreshTokenForAuthTokens(tokens.refreshToken);
    if (keepTokens(refreshed, npsso)) return tokens;
  }

  let code;
  try {
    code = await exchangeNpssoForAccessCode(npsso);
  } catch (error) {
    // fetch() reports connection problems as TypeError; anything else is a refused code.
    if (error instanceof TypeError) throw error;
    const place = process.env.GITHUB_ACTIONS ? 'in the NPSSO secret on GitHub' : process.env.NPSSO ? 'in the .env file' : 'in Settings';
    throw new PsnError(`PSN did not accept the NPSSO code. It may have expired. Get a new one and save it ${place}.`, 'auth');
  }
  if (keepTokens(await exchangeAccessCodeForAuthTokens(code), npsso)) return tokens;
  throw new PsnError('PSN sign-in failed. Try again in a few minutes.', 'auth');
}

export async function findAccount(npsso, onlineId) {
  const auth = await signIn(npsso);
  await takeRequestSlot();
  let profile;
  try {
    ({ profile } = await getProfileFromUserName(auth, onlineId));
  } catch (error) {
    if (error instanceof TypeError) throw error;
    throw new PsnError(`PSN could not find "${onlineId}". Check the spelling. (PSN said: ${error.message})`, 'player');
  }
  if (!profile?.accountId) throw new PsnError(`PSN could not find "${onlineId}". Check the spelling.`, 'player');
  return {
    onlineId: profile.onlineId,
    accountId: profile.accountId,
    avatar: profile.personalDetail?.profilePictureUrls?.at(-1)?.profilePictureUrl
      ?? profile.avatarUrls?.at(-1)?.avatarUrl ?? null,
  };
}

async function get(npsso, path, params) {
  const url = `${TROPHY_API}${path}?${new URLSearchParams(params)}`;
  let renewed = false;
  for (let attempt = 1; ; attempt += 1) {
    const auth = await signIn(npsso);
    await takeRequestSlot();
    let response;
    try {
      response = await fetch(url, {
        headers: { Authorization: `Bearer ${auth.accessToken}` },
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      if (attempt >= 4) throw new PsnError('Could not reach PSN. Check your internet connection.', 'network');
      await sleep(attempt * 2000);
      continue;
    }
    if (response.ok) return response.json();
    if (response.status === 401 && !renewed) {
      renewed = true;
      await signIn(npsso, { renew: true });
      continue;
    }
    if (response.status === 429 && attempt < 20) {
      await sleep(60_000);
      continue;
    }
    if (response.status >= 500 && attempt < 4) {
      await sleep(attempt * 2000);
      continue;
    }
    const body = await response.json().catch(() => null);
    const code = { 401: 'auth', 403: 'private' }[response.status] ?? 'psn';
    throw new PsnError(body?.error?.message ?? `PSN answered with HTTP ${response.status}`, code);
  }
}

async function getAll(npsso, path, params, field) {
  const items = [];
  let offset = 0;
  for (;;) {
    const page = await get(npsso, path, { ...params, offset });
    items.push(...(page[field] ?? []));
    if (!page.nextOffset || page.nextOffset <= offset) return items;
    offset = page.nextOffset;
  }
}

export const getGames = (npsso, accountId) =>
  getAll(npsso, `/users/${accountId}/trophyTitles`, { limit: 800 }, 'trophyTitles');

export async function getEarnedTrophies(npsso, accountId, game) {
  const list = await getAll(
    npsso,
    `/users/${accountId}/npCommunicationIds/${game.npCommunicationId}/trophyGroups/all/trophies`,
    { npServiceName: game.npServiceName },
    'trophies',
  );
  return list.filter((trophy) => trophy.earned);
}

export const getTrophyNames = (npsso, gameId, service) =>
  getAll(npsso, `/npCommunicationIds/${gameId}/trophyGroups/all/trophies`, { npServiceName: service }, 'trophies');
