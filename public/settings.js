import { h } from './app.js';

const MAX_ACCOUNTS = 10;
const form = document.getElementById('form');
const message = document.getElementById('message');
const saveButton = form.querySelector('.primary');

function show(text) {
  message.hidden = !text;
  message.querySelector('p').textContent = text;
  if (text) message.scrollIntoView({ block: 'nearest' });
}

async function call(options) {
  let response;
  try {
    response = await fetch('api/settings', options);
  } catch {
    throw new Error('Could not reach the server. Check that its window is still open.');
  }
  const body = await response.json();
  if (!response.ok) throw new Error(body.error);
  return body;
}

/** Fills one player's panel and returns a function that reads it back. */
function playerFields(index, saved) {
  const panel = form.querySelector(`[data-player="${index}"]`);
  const name = h('input', { id: `name-${index}`, maxlength: 24, autocomplete: 'off', placeholder: 'Same as the first PSN ID' });
  name.value = saved.name;

  const list = h('div', { class: 'field' });
  const add = h('button', { type: 'button', onclick: () => addAccount('').focus() }, 'Add another account');

  function refresh() {
    const rows = [...list.children];
    rows.forEach((row, i) => {
      const [input, remove] = row.children;
      input.setAttribute('aria-label', `PSN ID ${i + 1}`);
      input.required = i === 0;
      remove.hidden = rows.length === 1;
      remove.setAttribute('aria-label', `Remove PSN ID ${i + 1}`);
    });
    add.hidden = rows.length >= MAX_ACCOUNTS;
  }

  function addAccount(value) {
    const input = h('input', { maxlength: 16, autocomplete: 'off', spellcheck: 'false' });
    input.value = value;
    const row = h('div', { class: 'account' }, input,
      h('button', { type: 'button', onclick: () => { row.remove(); refresh(); add.focus(); } }, 'Remove'));
    list.append(row);
    refresh();
    return input;
  }

  saved.accounts.forEach(addAccount);
  panel.append(
    h('div', { class: 'field', role: 'group', 'aria-labelledby': `ids-${index}` },
      h('span', { class: 'field-label', id: `ids-${index}` }, 'PSN IDs'), list, add),
    h('div', { class: 'field' }, h('label', { for: name.id }, 'Name to show (optional)'), name));

  return () => ({ name: name.value, accounts: [...list.querySelectorAll('input')].map((input) => input.value) });
}

let readPlayers = [];
try {
  const saved = await call();
  readPlayers = saved.players.map((player, index) => playerFields(index, player));
  form.start.value = saved.challengeStart;
  if (saved.hasCode) {
    form.npsso.required = false;
    form.npsso.placeholder = 'Saved. Leave empty to keep it.';
    document.getElementById('demo').hidden = true;
  }
} catch (error) {
  form.hidden = true;
  show(error.message);
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  show('');
  saveButton.disabled = true;
  saveButton.textContent = 'Checking with PSN';
  try {
    await call({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        npsso: form.npsso.value,
        players: readPlayers.map((read) => read()),
        challengeStart: form.start.value,
      }),
    });
    location.href = './';
  } catch (error) {
    show(error.message);
    saveButton.disabled = false;
    saveButton.textContent = 'Save and import trophies';
  }
});
