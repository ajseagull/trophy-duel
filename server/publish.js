// Updates once from PSN, then writes a finished copy of the site to ./site.
// GitHub runs this on a schedule (.github/workflows/publish.yml), so no server has to stay on.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The data folder ends up in a public repository, so sign-in tokens must never be written there.
process.env.FORGET_TOKENS = '1';

const { checkSettings, findPlayers, settingsFromEnv } = await import('./config.js');
const { load, save } = await import('./store.js');
const { defaultStart, summarise } = await import('./summary.js');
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

const before = sync.snapshot();
await sync.sync({ npsso, players: known.players, challengeStart }, { force: true, stopAtLimit: true });
changed ||= sync.snapshot() !== before;

const players = known.players.map((p) => ({ ...p, trophies: sync.trophiesOf(p) }));
const state = {
  configured: true, demo: false, sync: sync.status, ...summarise(players, challengeStart, sync.describe),
};

fs.rmSync(SITE, { recursive: true, force: true });
fs.cpSync(path.join(ROOT, 'public'), SITE, {
  recursive: true, filter: (file) => !path.basename(file).startsWith('settings.'),
});
for (const page of ['index.html', 'stats.html']) {
  const file = path.join(SITE, page);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('<html lang="en">', '<html lang="en" data-published>'));
}
fs.writeFileSync(path.join(SITE, 'state.json'), JSON.stringify(state));

const { done, total, left, errors } = sync.status;
console.log(`Read ${done} of ${total} changed games. ${left} left for the next run.`);
for (const message of errors) console.log(`Problem shown on the site: ${message}`);
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
