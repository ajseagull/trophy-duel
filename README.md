# Trophy Duel

A monthly 1v1 PSN trophy challenge. Bronze 15, silver 30, gold 90, platinum 300. Most points in the month wins it.

## Start it

Double-click `start.bat`, or run `npm install` once and then `npm start`. The site opens at http://localhost:3000.

The Settings page asks for each player's PSN IDs and a sign-in code (NPSSO) from one of your own accounts, and shows where to get it.
A player can have several accounts, which are scored together. No other account signs in, but each one's PSN privacy settings
must let the signed-in account see its trophies.

The site checks PSN every 15 minutes while its window is open. The first import reads one game at a time and is
limited to 270 requests per 15 minutes, so large collections take a while. It carries on where it stopped if you close it.

## How things are counted

- A trophy belongs to the month it was earned in, using this computer's time zone (`TIMEZONE` in `.env` changes that).
- A game counts as played in a month or year when it gave at least one trophy in it. PSN has no month-by-month play history.
- Only one version of a game counts per player each month, across all their accounts and across PS3, PS4, PS5 and regional
  versions: the one whose first trophy that month came earliest. The Duel page lists what was left out. The next month starts
  fresh, so a different version can count then. The same rule shapes the yearly and all-time totals.
- Versions are matched by name, ignoring capitals, punctuation and endings like "(PS5)". A version with a different name, such
  as a translated one, is not recognised, and two different games with exactly the same name are treated as one.
- Trophies without a date on PSN count in the all-time totals only.
- When two months or years tie for a record, the earlier one keeps it.

## Changing points

The Points page adds or subtracts points for a player, and multiplies or replaces what chosen trophies are worth. Every change
can have a reason, is listed on the Duel page of its month, and can be undone. Changes count in the monthly, yearly and all-time
points, the records and the months won.

- A multiplier uses the trophy's normal value. Changing a trophy again replaces the earlier change, so ×2 then ×3 is ×3.
- Trophies left out by the one-version rule stay at nothing, even when multiplied.
- On your PC, changes are kept in `data/edits.json`. The online site keeps its own, so the two don't share them.

## Putting it online for free (GitHub Pages)

GitHub fetches new trophies about every half hour and publishes the site at `https://<your GitHub name>.github.io/trophy-duel/`.
Your PC can be off. The code, both players' PSN IDs and their trophies are public. The sign-in code is stored as a secret.

In PowerShell, in this folder, with your own values:

```powershell
git init -b main
git config user.email "<your GitHub name>@users.noreply.github.com"   # keeps your real address out of the public history
git add .
git commit -m "Trophy Duel"
gh repo create trophy-duel --public --source .
gh secret set NPSSO                                              # paste the code when asked
gh variable set PSN_PLAYERS --body "Sam=samMain+samAlt,Alex=alexPsn"
gh variable set CHALLENGE_START --body "2026-01"
gh variable set TIMEZONE --body "Europe/London"
git push -u origin main
gh api -X POST "repos/{owner}/{repo}/pages" -f build_type=workflow
```

To let the online site change points, give it one issue to keep the changes in. Locking it stops strangers from commenting:

```powershell
gh issue create --title "Points changes" --body "Kept by the Trophy Duel site. Each comment is one change."
gh issue lock 1                                                  # the number the command above shows
gh variable set POINTS_ISSUE --body "1"
gh workflow run publish.yml
```

Then open the Points page, which explains how to make the edit key. The key can only write issues in this repository. It can't
change the code or read the sign-in code. Anyone who has it can change points, and deleting it on GitHub turns it off.

`gh run watch` shows the progress. Later on:

- About every two months the sign-in code expires and the site says so. Run `gh secret set NPSSO` again with a new one.
- To change players, set `PSN_PLAYERS` again, then run `gh workflow run publish.yml`.
- GitHub pauses scheduled runs after 60 days without activity in a public repository. The Actions page has a button to resume.

## Opening it on your home network

Copy `.env.example` to `.env`, set `HOST=0.0.0.0`, and open `http://<your PC's IP>:3000` on the other device.

The `data` folder holds your sign-in code and the imported trophies. Don't share it or upload it anywhere.

## Code

- `server/scoring.js`: points, totals, records, months won
- `server/sync.js`, `server/psn.js`: importing from PSN
- `server/index.js`, `server/config.js`: web server and settings
- `server/summary.js`: everything the pages show
- `server/edits.js`, `public/edit.js`: points changes
- `server/publish.js`, `.github/workflows/publish.yml`: the free online version
- `public/`: the pages (no build step)
- `npm test`: checks the scoring, and an import against a pretend PSN
