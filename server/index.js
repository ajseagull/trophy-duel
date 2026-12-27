import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Read .env before the other modules load, because they look at process.env.
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
try {
  process.loadEnvFile(path.join(ROOT, '.env'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const { load, save } = await import('./store.js');
const { BadInput, checkSettings, findPlayers, settingsFromEnv } = await import('./config.js');
const { defaultStart, summarise, today, trophiesByMonth } = await import('./summary.js');
const { demoPlayers } = await import('./demo.js');
const psn = await import('./psn.js');
const { checkEdit } = await import('./edits.js');
const sync = await import('./sync.js');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_DIR = path.join(ROOT, 'public');
const envSettings = settingsFromEnv(defaultStart());

let config = load('config', null);
let edits = load('edits', []);

// ---------- what the pages see ----------

let cache = { key: null, summary: null };

const playersNow = () => config.players.map((p) => ({ ...p, trophies: sync.trophiesOf(p) }));

function state(demo, canEdit) {
  if (demo) {
    return {
      configured: true,
      demo: true,
      editing: null,
      sync: { running: false, errors: [], lastSync: null },
      ...summarise(demoPlayers(Date.now()), defaultStart(), (p, { type, earnedAt, name, title, platform }) => ({
        type, earnedAt, name, detail: null, icon: null, game: title, platform, account: p.name,
      })),
    };
  }
  if (!config) return { configured: false, demo: false, sync: sync.status };

  const { npsso, ...visible } = config;
  const key = JSON.stringify([sync.revision, today(), visible, edits]);
  if (cache.key !== key) {
    cache = { key, summary: summarise(playersNow(), config.challengeStart, sync.describe, edits) };
  }
  return { configured: true, demo: false, sync: sync.status, editing: canEdit ? { local: true } : null, ...cache.summary };
}

function setEdits(list) {
  edits = list;
  save('edits', edits);
}

// ---------- settings ----------

/** Settings hold a PSN sign-in code, so only a browser on this machine may touch them. */
function isLocal(request) {
  const { headers, socket } = request;
  const host = (headers.host ?? '').replace(/:\d+$/, '');
  const proxied = headers['x-forwarded-for'] || headers.forwarded || headers['cf-connecting-ip'];
  return !proxied
    && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(socket.remoteAddress)
    && ['localhost', '127.0.0.1', '[::1]'].includes(host);
}

async function applySettings(input) {
  const { npsso, wanted, challengeStart } = checkSettings(input, config?.npsso);
  config = { npsso, players: await findPlayers(npsso, wanted), challengeStart };
  save('config', config);
}

async function readJson(request) {
  if (!(request.headers['content-type'] ?? '').startsWith('application/json')) throw new BadInput('Expected JSON.');
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 60_000) throw new BadInput('That is too much text.');
  }
  try {
    return JSON.parse(body) ?? {};
  } catch {
    throw new BadInput('Expected JSON.');
  }
}

// ---------- web server ----------

const PAGES = { '/': 'index.html', '/stats': 'stats.html', '/points': 'points.html', '/settings': 'settings.html' };
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function json(response, code, value) {
  response.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

function serveFile(response, pathname) {
  const file = path.join(PUBLIC_DIR, PAGES[pathname] ?? pathname);
  const type = TYPES[path.extname(file)];
  if (!type || !file.startsWith(PUBLIC_DIR + path.sep) || !fs.existsSync(file)) {
    response.writeHead(404, { 'Content-Type': 'text/plain' });
    response.end('Page not found');
    return;
  }
  response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
  response.end(fs.readFileSync(file));
}

async function handle(request, response) {
  const url = new URL(request.url, 'http://localhost');

  if (url.pathname === '/api/state' && request.method === 'GET') {
    return json(response, 200, state(url.searchParams.has('demo'), isLocal(request)));
  }

  const month = url.pathname.match(/^\/months\/(\d{4}-\d{2})\.json$/)?.[1];
  if (month && config && request.method === 'GET') {
    return json(response, 200, trophiesByMonth(playersNow(), config.challengeStart, sync.describe, edits)[month] ?? [[], []]);
  }

  if (url.pathname === '/api/edits') {
    if (!isLocal(request)) return json(response, 403, { error: 'Points can only be changed on the computer running the site, at localhost.' });
    if (request.method === 'POST') {
      const edit = { id: randomUUID(), at: new Date().toISOString(), ...checkEdit(await readJson(request)) };
      setEdits([...edits, edit]);
      return json(response, 200, { id: edit.id });
    }
    if (request.method === 'DELETE') {
      setEdits(edits.filter((edit) => edit.id !== url.searchParams.get('id')));
      return json(response, 200, { ok: true });
    }
  }

  if (url.pathname === '/api/sync' && request.method === 'POST') {
    sync.sync(config);
    return json(response, 202, sync.status);
  }

  if (url.pathname === '/api/settings') {
    if (envSettings) return json(response, 403, { error: 'Settings come from the .env file on the server. Change them there, then restart.' });
    if (!isLocal(request)) return json(response, 403, { error: 'Settings can only be changed on the computer running the site, at localhost.' });
    if (request.method === 'GET') {
      return json(response, 200, {
        hasCode: Boolean(config),
        players: config?.players.map((p) => ({
          // Left empty when it just follows the first PSN ID, so changing that ID changes the name too.
          name: p.name === p.accounts[0].onlineId ? '' : p.name,
          accounts: p.accounts.map((a) => a.onlineId),
        }))
          ?? [{ name: '', accounts: [''] }, { name: '', accounts: [''] }],
        challengeStart: config?.challengeStart ?? defaultStart(),
      });
    }
    if (request.method === 'POST') {
      await applySettings(await readJson(request));
      sync.sync(config, { force: true });
      return json(response, 200, { ok: true });
    }
  }

  if (request.method === 'GET') return serveFile(response, decodeURIComponent(url.pathname));
  return json(response, 405, { error: 'Not supported.' });
}

const server = http.createServer((request, response) => {
  handle(request, response).catch((error) => {
    const expected = error instanceof BadInput || error instanceof psn.PsnError || error instanceof URIError;
    if (!expected) console.error(error);
    if (response.headersSent) return response.end();
    return json(response, expected ? 400 : 500, {
      error: expected ? error.message : 'Something went wrong. Check your internet connection and try again.',
    });
  });
});

server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE'
    ? `Port ${PORT} is already in use. Close the other program, or set PORT in .env.`
    : error);
  process.exit(1);
});

server.listen(PORT, HOST, async () => {
  console.log(`Trophy Duel is running at http://localhost:${PORT}`);
  if (envSettings) {
    try {
      await applySettings(envSettings);
    } catch (error) {
      console.error(`Could not apply the .env settings: ${error.message}`);
    }
  }
  sync.startSchedule(() => config);
});
