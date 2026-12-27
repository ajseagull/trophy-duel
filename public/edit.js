// Saving points changes. The online site has no server of its own, so each change becomes a comment on one
// GitHub issue, and GitHub then republishes the scores. That needs a key, which stays in this browser.
const KEY = 'trophy-duel-key';
const PENDING = 'trophy-duel-pending';
const GIVE_UP_MS = 10 * 60_000;

export const hasKey = () => Boolean(localStorage.getItem(KEY));
export const forgetKey = () => localStorage.removeItem(KEY);
export const canEdit = (state) => Boolean(state.editing && (state.editing.local || hasKey()));

async function request(url, options) {
  try {
    return await fetch(url, options);
  } catch {
    throw new Error('Could not connect. Check your internet connection and try again.');
  }
}

async function github({ repo }, path, key, options = {}) {
  const response = await request(`https://api.github.com/repos/${repo}/issues/${path}`, {
    cache: 'no-store', ...options, headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${key}` },
  });
  if (response.status === 401) throw new Error('GitHub does not accept this edit key. It may have expired or been deleted, so make a new one.');
  return response;
}

function mustBeOk(response) {
  if (response.ok) return;
  if ([403, 404].includes(response.status)) {
    throw new Error('This edit key is not allowed to save changes. It needs "Issues: Read and write" for this site\'s repository.');
  }
  throw new Error(`GitHub could not save the change (error ${response.status}). Try again in a minute.`);
}

/** Checks the key with GitHub, then keeps it in this browser. */
export async function useKey(editing, text) {
  const key = text.trim();
  if (!/^github_pat_\w{20,}$/.test(key)) throw new Error('That is not an edit key. It starts with "github_pat_".');
  mustBeOk(await github(editing, editing.issue, key));
  localStorage.setItem(KEY, key);
}

async function local(url, options) {
  const response = await request(url, options);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error);
}

export async function saveEdit(editing, edit) {
  if (editing.local) {
    await local('api/edits', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(edit) });
    return;
  }
  const response = await github(editing, `${editing.issue}/comments`, localStorage.getItem(KEY), {
    method: 'POST', body: JSON.stringify({ body: `\`\`\`json\n${JSON.stringify(edit)}\n\`\`\`` }),
  });
  mustBeOk(response);
  remember({ id: String((await response.json()).id), undo: false });
}

export async function undoEdit(editing, id) {
  if (editing.local) {
    await local(`api/edits?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    return;
  }
  const response = await github(editing, `comments/${id}`, localStorage.getItem(KEY), { method: 'DELETE' });
  if (response.status !== 404) mustBeOk(response); // 404: someone already undid it
  remember({ id, undo: true });
}

// ---------- changes GitHub has saved but not published yet ----------

const readPending = () => JSON.parse(localStorage.getItem(PENDING) ?? '[]');
const writePending = (list) => localStorage.setItem(PENDING, JSON.stringify(list));

function remember(change) {
  writePending([...readPending().filter((p) => p.id !== change.id), { ...change, at: Date.now() }]);
}

export const anyPending = () => readPending().length > 0;

/** The saved changes that these scores don't show yet. */
export function stillPending(state) {
  if (!state.editing?.repo) return [];
  const shown = new Set(state.changes.map((c) => c.id));
  const list = readPending().filter((p) => shown.has(p.id) === p.undo && Date.now() - p.at < GIVE_UP_MS);
  writePending(list);
  return list;
}
