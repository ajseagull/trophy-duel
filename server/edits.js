// Changes to points made after trophies were earned: multipliers, exact values, and points added or subtracted.
// On this computer they are kept in data/edits.json. The online version keeps each one as a comment on a
// GitHub issue, so saving one needs no server and two people saving at once can't overwrite each other.
import { BadInput } from './config.js';

const MAX_POINTS = 100_000;
const MAX_TIMES = 100;

const matches = (value, pattern) => typeof value === 'string' && pattern.test(value);
const isWhole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

/**
 * Returns a clean copy of an edit, or throws BadInput. There are two kinds:
 * { kind: 'bonus', account, month, points, note }: points is negative when subtracting.
 * { kind: 'trophies', trophies: [[accountId, gameId, [trophyId]]], times | points, note }: times multiplies
 * what each trophy is normally worth, points replaces it.
 */
export function checkEdit(input) {
  const note = String(input?.note ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (input?.kind === 'bonus') {
    const { account, month, points } = input;
    if (!matches(account, /^\d{1,20}$/)) throw new BadInput('Choose a player.');
    if (!matches(month, /^\d{4}-(0[1-9]|1[0-2])$/)) throw new BadInput('Choose a month.');
    if (!isWhole(points, -MAX_POINTS, MAX_POINTS) || points === 0) {
      throw new BadInput('Enter a whole number of points, from 1 to 100,000.');
    }
    return { kind: 'bonus', account, month, points, note };
  }
  if (input?.kind === 'trophies') {
    const { trophies, times, points } = input;
    const valid = Array.isArray(trophies) && trophies.length > 0 && trophies.every((entry) => Array.isArray(entry)
      && matches(entry[0], /^\d{1,20}$/) && matches(entry[1], /^[\w-]{1,40}$/)
      && Array.isArray(entry[2]) && entry[2].length > 0 && entry[2].every((id) => isWhole(id, 0, 100_000)));
    if (!valid) throw new BadInput('Choose at least one trophy.');
    const clean = { kind: 'trophies', trophies: trophies.map(([account, game, ids]) => [account, game, [...new Set(ids)]]), note };
    if (points !== undefined) {
      if (!isWhole(points, 0, MAX_POINTS)) throw new BadInput('Enter a whole number of points, from 0 to 100,000.');
      return { ...clean, points };
    }
    if (typeof times !== 'number' || !(times >= 0 && times <= MAX_TIMES)) throw new BadInput('Enter a multiplier from 0 to 100.');
    return { ...clean, times };
  }
  throw new BadInput('That is not a points change.');
}

/** One GitHub comment -> an edit, or null when it isn't one. */
export function fromComment({ id, body, created_at: at, author_association: author }) {
  // The repository is public, so only its owner and people they invited may change points.
  if (!['OWNER', 'COLLABORATOR', 'MEMBER'].includes(author)) return null;
  const text = body?.match(/\{.*\}/)?.[0];
  if (!text) return null;
  try {
    return { id: String(id), at, ...checkEdit(JSON.parse(text)) };
  } catch (error) {
    console.error(`Ignored comment ${id}: ${error.message}`);
    return null;
  }
}

/** Every saved edit, oldest first. Throws when GitHub can't be read, so scores are never published without them. */
export async function editsFromGitHub({ repo, issue }, token) {
  const edits = [];
  for (let page = 1; ; page += 1) {
    const response = await fetch(`https://api.github.com/repos/${repo}/issues/${issue}/comments?per_page=100&page=${page}`, {
      headers: {
        Accept: 'application/vnd.github+json', 'User-Agent': 'trophy-duel', ...(token && { Authorization: `Bearer ${token}` }),
      },
    });
    if (!response.ok) throw new Error(`Could not read the points changes from GitHub (HTTP ${response.status}).`);
    const comments = await response.json();
    edits.push(...comments.map(fromComment).filter(Boolean));
    if (comments.length < 100) return edits;
  }
}
