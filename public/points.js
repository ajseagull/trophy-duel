// Changing points by hand: adding and subtracting, multipliers, and the list of changes with Undo.
import {
  TIERS, capital, changeItem, changeLabel, cup, h, mark, monthName, number, plural, segments, shiftMonth, start,
} from './app.js';
import {
  canEdit, forgetKey, saveEdit, stillPending, undoEdit, useKey,
} from './edit.js';

const WORTH = Object.fromEntries(TIERS);
const asked = new URLSearchParams(location.search);
const gameOf = (t) => `${t.accountId}/${t.gameId}`;
const keyOf = (t) => `${gameOf(t)}/${t.id}`;
const flip = (set, item, on) => (on ? set.add(item) : set.delete(item));

let state;
let reload;
let mode = null;
let picker = null;

const tools = h('div', { style: 'display:contents' });
const history = h('section', { class: 'panel' });

// ---------- form pieces ----------

const field = (label, control, hint) => h('div', { class: 'field' },
  h('label', { for: control.id }, label), control, hint && h('p', { class: 'muted' }, hint));

function monthSelect(id, onchange) {
  const months = [];
  for (let month = state.currentMonth; month >= state.challengeStart; month = shiftMonth(month, -1)) months.push(month);
  const select = h('select', { id, onchange }, months.map((m) => h('option', { value: m }, monthName(m))));
  select.value = months.includes(asked.get('month')) ? asked.get('month') : months[0];
  return select;
}

const noteInput = (id) => h('input', { id, maxlength: 100, autocomplete: 'off', placeholder: 'Halloween challenge' });
const messageLine = () => h('p', { class: 'form-message', role: 'alert' });

/** A row of buttons where one is chosen. The choice is in .value. */
function choice(label, options, value, onchange = () => {}) {
  const holder = h('div');
  const draw = () => holder.replaceChildren(segments(label, options, holder.value, (next) => {
    holder.set(next);
    holder.querySelector('[aria-pressed="true"]').focus();
  }));
  holder.value = value;
  holder.set = (next) => {
    holder.value = next;
    draw();
    onchange();
  };
  draw();
  return holder;
}

const playerChoice = (onchange) => choice('Player', state.players.map((p, i) => [i, [mark(i, 12), p.name]]), 0, onchange);

/** Runs a save, shows what went wrong next to the button, and blocks a second click meanwhile. */
async function attempt(button, message, work) {
  message.textContent = '';
  button.disabled = true;
  try {
    await work();
    await reload();
    return true;
  } catch (error) {
    message.textContent = error.message;
    return false;
  } finally {
    button.disabled = false;
  }
}

// ---------- add or subtract ----------

function bonusForm() {
  const player = playerChoice();
  const button = h('button', { class: 'primary' }, 'Add points');
  const sign = choice('Add or subtract', [[1, 'Add'], [-1, 'Subtract']], 1, () => {
    button.textContent = sign.value > 0 ? 'Add points' : 'Subtract points';
  });
  const points = h('input', { id: 'bonus-points', type: 'number', inputmode: 'numeric', min: 1, max: 100000, step: 1, required: true });
  const month = monthSelect('bonus-month');
  const note = noteInput('bonus-note');
  const message = messageLine();

  async function submit(event) {
    event.preventDefault();
    const saved = await attempt(button, message, () => saveEdit(state.editing, {
      kind: 'bonus', account: state.players[player.value].accountId, month: month.value,
      points: sign.value * Number(points.value), note: note.value,
    }));
    if (saved) {
      points.value = '';
      note.value = '';
    }
  }

  return h('form', { class: 'panel', onsubmit: submit },
    h('h2', {}, 'Add or subtract points'),
    h('div', { class: 'row' }, player, sign),
    h('div', { class: 'fields' },
      field('Points', points), field('Month', month), field('Reason (optional)', note)),
    h('div', { class: 'actions' }, button, message));
}

// ---------- change trophies ----------

function trophyForm() {
  const chosen = new Set();
  const open = new Set();
  let lists = null; // [player one's trophies, player two's]
  let jumpTo = asked.get('trophy');
  let latestLoad = 0;

  const list = h('div', { class: 'games' });
  const summary = h('p', { class: 'muted', role: 'status' });
  const button = h('button', { class: 'primary' });
  const message = messageLine();
  const note = noteInput('trophy-note');
  const amount = h('input', { id: 'amount', type: 'number', oninput: () => count() });
  const amountField = field('Multiplier', amount);
  amountField.hidden = true;

  const clear = () => {
    chosen.clear();
    open.clear();
    draw();
  };
  const player = playerChoice(clear);
  const month = monthSelect('trophy-month', () => {
    lists = null;
    clear();
    load();
  });
  const how = choice('New points', [
    [2, '×2'], [3, '×3'], [5, '×5'], ['times', 'Other multiplier'], ['points', 'Exact points'], [1, 'Normal'],
  ], 2, () => {
    const exact = how.value === 'points';
    amountField.hidden = typeof how.value === 'number';
    amountField.querySelector('label').textContent = exact ? 'Points for each trophy' : 'Multiplier';
    Object.assign(amount, { value: '', required: !amountField.hidden, min: 0, max: exact ? 100000 : 100, step: exact ? 1 : 0.01 });
    count();
  });

  const picked = () => (lists?.[player.value] ?? []).filter((t) => chosen.has(keyOf(t)));

  function newPoints(trophy) {
    if (typeof how.value === 'number') return WORTH[trophy.type] * how.value;
    if (amount.value === '') return null;
    return how.value === 'points' ? Number(amount.value) : Math.round(WORTH[trophy.type] * Number(amount.value));
  }

  function count() {
    const items = picked();
    const sum = (values) => number(values.reduce((total, n) => total + n, 0));
    const after = items.map(newPoints);
    button.disabled = !items.length;
    button.textContent = items.length ? `Change ${plural(items.length, 'trophy', 'trophies')}` : 'Change trophies';
    summary.textContent = items.length
      ? `${sum(items.map((t) => t.points))} points now${after.includes(null) ? '' : `, ${sum(after)} after the change`}.`
      : 'Tick the games or trophies to change.';
  }

  function trophyRow(trophy, box) {
    const when = new Date(trophy.earnedAt)
      .toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    return h('li', {}, h('label', {}, box, cup(trophy.type, 18),
      h('span', { class: 'what' }, trophy.name ?? `${capital(trophy.type)} trophy`, h('small', {}, when)),
      h('span', { class: 'worth' }, number(trophy.points), trophy.change && h('small', {}, changeLabel(trophy.change)))));
  }

  function gameBlock(items) {
    const { game, platform, account } = items[0];
    const id = gameOf(items[0]);
    const severalAccounts = state.players[player.value].accounts.length > 1;

    const boxes = items.map((t) => {
      const box = h('input', { type: 'checkbox', onchange: () => {
        flip(chosen, keyOf(t), box.checked);
        showChosen();
      } });
      box.checked = chosen.has(keyOf(t));
      return box;
    });
    const all = h('input', { type: 'checkbox', onchange: () => {
      items.forEach((t, i) => {
        boxes[i].checked = all.checked;
        flip(chosen, keyOf(t), all.checked);
      });
      showChosen();
    } });
    function showChosen() {
      const on = boxes.filter((box) => box.checked).length;
      all.checked = on === boxes.length;
      all.indeterminate = on > 0 && on < boxes.length;
      count();
    }
    showChosen();

    const rows = h('ul', {}, items.map((t, i) => trophyRow(t, boxes[i])));
    const toggle = h('button', { type: 'button', onclick: () => {
      flip(open, id, rows.hidden);
      showOpen();
    } });
    function showOpen() {
      rows.hidden = !open.has(id);
      toggle.setAttribute('aria-expanded', String(!rows.hidden));
      toggle.replaceChildren(rows.hidden ? 'Show trophies' : 'Hide trophies', h('span', { class: 'sr' }, ` in ${game}`));
    }
    showOpen();

    const about = [platform.replaceAll(',', ', '), severalAccounts && account, plural(items.length, 'trophy', 'trophies'),
      `${number(items.reduce((sum, t) => sum + t.points, 0))} points`].filter(Boolean).join(' · ');
    return h('div', { class: 'game' },
      h('div', { class: 'game-head' },
        h('label', {}, all, h('span', { class: 'what' }, h('strong', {}, game), h('small', {}, about))), toggle),
      rows);
  }

  function draw() {
    const games = {};
    for (const t of lists?.[player.value] ?? []) (games[gameOf(t)] ??= []).push(t);
    const blocks = Object.values(games).map(gameBlock);
    list.replaceChildren(...(blocks.length ? blocks
      : [h('p', { class: 'muted' }, lists ? 'No trophies in this month.' : 'Loading trophies')]));
    count();
  }

  /** Follows an "Edit points" link from the Duel page: opens that trophy's game and ticks the trophy. */
  function jump() {
    const wanted = jumpTo;
    jumpTo = null;
    const owner = lists.findIndex((trophies) => trophies.some((t) => keyOf(t) === wanted));
    if (owner < 0) return;
    player.set(owner);
    chosen.add(wanted);
    open.add(wanted.slice(0, wanted.lastIndexOf('/')));
    draw();
    list.querySelector('li input:checked').scrollIntoView({ block: 'center' });
  }

  async function load() {
    latestLoad += 1;
    const mine = latestLoad;
    try {
      const response = await fetch(`months/${month.value}.json`, { cache: 'no-cache' });
      // The online site only has files for months with trophies in them.
      if (!response.ok && response.status !== 404) throw new Error(`HTTP ${response.status}`);
      const loaded = response.ok ? await response.json() : [[], []];
      if (mine !== latestLoad) return;
      lists = loaded;
      draw();
      if (jumpTo) jump();
    } catch (error) {
      console.error(error);
      if (mine === latestLoad && !lists) {
        list.replaceChildren(h('p', { class: 'muted' }, 'Could not load the trophies. Reload the page to try again.'));
      }
    }
  }

  async function submit(event) {
    event.preventDefault();
    const groups = {};
    for (const t of picked()) (groups[gameOf(t)] ??= [t.accountId, t.gameId, []])[2].push(t.id);
    const value = typeof how.value === 'number' ? how.value : Number(amount.value);
    const saved = await attempt(button, message, () => saveEdit(state.editing, {
      kind: 'trophies', trophies: Object.values(groups), [how.value === 'points' ? 'points' : 'times']: value, note: note.value,
    }));
    if (saved) {
      note.value = '';
      clear();
    }
  }

  const form = h('form', { class: 'panel', onsubmit: submit },
    h('h2', {}, 'Change what trophies are worth'),
    h('div', { class: 'row' }, player, h('label', { for: 'trophy-month' }, 'Month ', month)),
    list,
    how,
    h('div', { class: 'fields' }, amountField, field('Reason (optional)', note)),
    h('div', { class: 'actions' }, button, summary, message),
    h('p', { class: 'muted' }, 'Multipliers use the normal value: bronze 15, silver 30, gold 90, platinum 300. Changing a trophy again replaces its earlier change.'));
  draw();
  load();
  return { form, load };
}

// ---------- edit key (online site only) ----------

function keyForm() {
  const [owner, name] = state.editing.repo.split('/');
  const create = `https://github.com/settings/personal-access-tokens/new?${new URLSearchParams({
    name: 'Trophy Duel points',
    description: 'Lets the Trophy Duel site save points changes',
    target_name: owner,
    expires_in: 366,
    issues: 'write',
  })}`;
  const input = h('input', { id: 'key', type: 'password', required: true, autocomplete: 'off', placeholder: 'github_pat_...' });
  const button = h('button', { class: 'primary' }, 'Turn on editing');
  const message = messageLine();

  async function submit(event) {
    event.preventDefault();
    if (await attempt(button, message, () => useKey(state.editing, input.value))) drawAll();
  }

  return h('form', { class: 'panel', onsubmit: submit },
    h('h2', {}, 'Turn on editing'),
    h('p', {}, `Anyone can open this site, so changing points needs a key that only ${state.players[0].name} and ${state.players[1].name} have. Enter it once on each device.`),
    field('Edit key', input, 'Kept in this browser and sent only to GitHub.'),
    h('div', { class: 'actions' }, button, message),
    h('details', {}, h('summary', {}, 'How to make the key'),
      h('ol', { class: 'steps-list' },
        h('li', {}, `Signed in to GitHub as ${owner}, open `, h('a', { href: create, target: '_blank', rel: 'noreferrer' }, 'the new key page'), '. The name, expiry and permission are already filled in.'),
        h('li', {}, `Under "Repository access", choose "Only select repositories" and pick ${name}.`),
        h('li', {}, 'Under "Permissions", check that Issues says "Read and write".'),
        h('li', {}, 'Press "Generate token", copy the key and paste it above.'),
        h('li', {}, 'Send the same key to the other player in a private message. It works for a year.'))));
}

// ---------- page ----------

function drawTools() {
  const next = canEdit(state) ? 'edit' : state.editing ? 'locked' : 'off';
  if (next === mode) {
    // Forms stay as they are, so new scores never wipe something half filled in.
    picker?.load();
    return;
  }
  mode = next;
  picker = mode === 'edit' ? trophyForm() : null;
  if (mode === 'edit') {
    const turnOff = () => {
      forgetKey();
      drawAll();
    };
    tools.replaceChildren(bonusForm(), picker.form);
    if (!state.editing.local) {
      tools.append(h('div', { class: 'row muted' }, 'Editing is on in this browser.', h('button', { type: 'button', onclick: turnOff }, 'Turn off')));
    }
  } else if (mode === 'locked') {
    tools.replaceChildren(keyForm());
  } else {
    tools.replaceChildren(h('div', { class: 'notice' }, h('p', {}, state.demo
      ? 'Points can\'t be changed in the example data.' : 'Points can only be changed on the computer running the site.')));
  }
}

function drawHistory() {
  const undoing = new Set(stillPending(state).filter((p) => p.undo).map((p) => p.id));
  const undo = (change) => {
    const message = messageLine();
    const button = h('button', { type: 'button', disabled: undoing.has(change.id), onclick: async () => {
      if (await attempt(button, message, () => undoEdit(state.editing, change.id))) drawHistory();
    } }, undoing.has(change.id) ? 'Undoing' : 'Undo');
    return h('div', { class: 'undo' }, button, message);
  };
  history.replaceChildren(h('h2', {}, 'All changes'), state.changes.length
    ? h('ul', { class: 'changes' }, state.changes.map((change) => changeItem(state, change, canEdit(state) && undo(change), true)))
    : h('p', { class: 'muted' }, 'No points have been changed.'));
}

function drawAll() {
  drawTools();
  drawHistory();
}

start((content, fresh, refresh) => {
  state = fresh;
  reload = refresh;
  if (!tools.isConnected) content.replaceChildren(h('h1', {}, 'Points'), tools, history);
  drawAll();
});
