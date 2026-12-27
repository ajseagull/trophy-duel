// Updates once from PSN, then writes a finished copy of the site to ./site.
// With EDITS_ONLY=true it skips PSN and only applies the latest points changes, which is much quicker.
// GitHub runs this on a schedule (.github/workflows/publish.yml), so no server has to stay on.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The data folder ends up in a public repository, so sign-in tokens must never be written there.
process.env.FORGET_TOKENS = '1';

const { checkSettings, findPlayers, settingsFromEnv } = await import('./config.js');
const { load, save } = await import('./store.js');
const { defaultStart, summarise, trophiesByMonth } = await import('./summary.js');
const { editsFromGitHub } = await import('./edits.js');
const sync = await import('./sync.js');

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = process.env.SITE_DIR || path.join(ROOT, 'site');

const settings = settingsFromEnv(defaultStart());
if (!settings) {
  console.error('Add the NPSSO secret and the PSN_PLAYERS variable to the repository first. The README explains how.');
  process.exit(1);
}
const { npsso, wanted, challengeStart } = checkSettings(settings);

// Remembering who the players are keeps the site up when the sign-in code expires.
let known = load('players', null);
let changed = false;
if (JSON.stringify(known?.wanted) !== JSON.stringify(wanted)) {
  known = { wanted, players: await findPlayers(npsso, wanted) };
  save('players', known);
  changed = true;
}

/** When PSN was last checked, and any problem then, as the site shows it now. */
async function publishedStatus() {
  try {
    const [owner, name] = process.env.GITHUB_REPOSITORY.split('/');
    const response = await fetch(`https://${owner}.github.io/${name}/state.json?${Date.now()}`);
    return (await response.json()).sync;
  } catch {
    return null; // Nothing published yet, so do a full update.
  }
}

const before = sync.snapshot();
let status = process.env.EDITS_ONLY === 'true' ? await publishedStatus() : null;
if (!status) {
  await sync.sync({ npsso, players: known.players, challengeStart }, { force: true, stopAtLimit: true });
  changed ||= sync.snapshot() !== before;
  status = sync.status;
}

const { GITHUB_REPOSITORY: repo, POINTS_ISSUE: issue, GITHUB_TOKEN } = process.env;
const editing = repo && issue ? { repo, issue: Number(issue) } : null;
const edits = editing ? await editsFromGitHub(editing, GITHUB_TOKEN) : [];

const players = known.players.map((p) => ({ ...p, trophies: sync.trophiesOf(p) }));
const state = {
  configured: true, demo: false, sync: status, editing, ...summarise(players, challengeStart, sync.describe, edits),
};

fs.rmSync(SITE, { recursive: true, force: true });
fs.cpSync(path.join(ROOT, 'public'), SITE, {
  recursive: true, filter: (file) => !path.basename(file).startsWith('settings.'),
});
for (const page of ['index.html', 'stats.html', 'points.html']) {
  const file = path.join(SITE, page);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('<html lang="en">', '<html lang="en" data-published>'));
}
fs.writeFileSync(path.join(SITE, 'state.json'), JSON.stringify(state));
fs.mkdirSync(path.join(SITE, 'months'));
for (const [month, trophies] of Object.entries(trophiesByMonth(players, challengeStart, sync.describe, edits))) {
  fs.writeFileSync(path.join(SITE, 'months', `${month}.json`), JSON.stringify(trophies));
}

const { done, total, left, errors } = status;
console.log(`Read ${done} of ${total} changed games. ${left} left for the next run. ${edits.length} points changes.`);
for (const message of errors) console.log(`Problem shown on the site: ${message}`);
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
