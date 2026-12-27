// Checking settings, wherever they come from: the Settings page, .env, or GitHub.
import * as psn from './psn.js';

const MAX_ACCOUNTS = 10;

export class BadInput extends Error {}

function cleanNpsso(input) {
  const text = String(input ?? '').trim();
  // People often paste the whole {"npsso":"..."} line that Sony's page shows.
  const code = text.match(/"npsso"\s*:\s*"([^"]+)"/)?.[1] ?? text;
  if (code && !/^[A-Za-z0-9]{40,100}$/.test(code)) {
    throw new BadInput('That does not look like an NPSSO code. It should be 64 letters and numbers.');
  }
  return code;
}

/** Returns { npsso, wanted: [{ name, ids }], challengeStart }, or throws BadInput saying what to fix. */
export function checkSettings({ npsso, players, challengeStart }, savedCode) {
  const code = cleanNpsso(npsso) || savedCode;
  if (!code) throw new BadInput('Paste your NPSSO code.');
  if (!Array.isArray(players) || players.length !== 2) throw new BadInput('Enter two players.');
  const wanted = players.map((player) => ({
    name: String(player?.name ?? '').trim().slice(0, 24),
    ids: (Array.isArray(player?.accounts) ? player.accounts : []).map((id) => String(id ?? '').trim()).filter(Boolean),
  }));
  if (wanted.some(({ ids }) => ids.length === 0)) throw new BadInput('Each player needs at least one PSN ID.');
  if (wanted.some(({ ids }) => ids.length > MAX_ACCOUNTS)) throw new BadInput(`A player can have up to ${MAX_ACCOUNTS} accounts.`);
  const seen = new Set();
  for (const id of wanted.flatMap(({ ids }) => ids)) {
    if (!/^[A-Za-z0-9_-]{3,16}$/.test(id)) {
      throw new BadInput(`"${id}" is not a PSN ID. They are 3 to 16 letters, numbers, hyphens or underscores.`);
    }
    if (seen.has(id.toLowerCase())) throw new BadInput(`"${id}" is entered twice. Each account can only count once.`);
    seen.add(id.toLowerCase());
  }
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(challengeStart ?? '')) {
    throw new BadInput('Enter the month the challenge starts, such as 2026-01.');
  }
  return { npsso: code, wanted, challengeStart };
}

export async function findPlayers(npsso, wanted) {
  const players = [];
  for (const { name, ids } of wanted) {
    const accounts = [];
    for (const id of ids) accounts.push(await psn.findAccount(npsso, id));
    players.push({ name: name || accounts[0].onlineId, accounts });
  }
  return players;
}

/** PSN_PLAYERS looks like "main+second,friend", with optional names: "Sam=main+second,Alex=friend". */
export function settingsFromEnv(defaultStart) {
  const { NPSSO, PSN_PLAYERS, CHALLENGE_START } = process.env;
  if (!NPSSO || !PSN_PLAYERS) return null;
  return {
    npsso: NPSSO,
    players: PSN_PLAYERS.split(',').map((text) => {
      const [ids, name] = text.split('=').reverse();
      return { name, accounts: ids.split('+') };
    }),
    challengeStart: CHALLENGE_START || defaultStart,
  };
}
