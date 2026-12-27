// Invented players, games and trophies, so the site can be looked at before it is connected to PSN.
const GAMES = [
  'Hollow Lantern', 'Rally Meridian', 'Saltmarsh', 'Iron Choir', 'The Ninth Orchard', 'Skyhook Racers',
  'Vault of Ash', 'Paper Samurai', 'Deepwater Signal', 'Kestrel Down', 'Midnight Freight', 'Little Titans',
  'Copper Canyon', 'Glasswing', 'Orbital Janitor', 'Wren and the Wolf', 'Static Bloom', 'Harbour Lights',
  'Last Bus to Nowhere', 'Emberfall', 'Quiet Kingdom', 'Neon Dojo', 'Snowline', 'Beacon Nine',
];
const NAMES = [
  'First Steps', 'No Stone Unturned', 'Untouchable', 'Night Shift', 'Full House', 'Against the Clock',
  'Old Friends', 'Perfect Landing', 'Master Angler', 'Not Even Close', 'The Long Way Round', 'Sharp Shooter',
  'Lights Out', 'Pocket Change', 'One More Try', 'Speed Demon',
];
const MONTHS_OF_HISTORY = 42;

function random(seed) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function trophiesFor(seed, now) {
  const rand = random(seed);
  const pick = (max) => Math.floor(rand() * max);
  const today = new Date(now);
  const monthStart = (back) => Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - back, 1);
  const trophies = [];

  for (let back = MONTHS_OF_HISTORY - 1; back >= 0; back -= 1) {
    const start = monthStart(back);
    const end = Math.min(monthStart(back - 1), now);
    for (let games = 1 + pick(4); games > 0; games -= 1) {
      const title = pick(GAMES.length);
      const platform = rand() < 0.7 ? 'PS5' : 'PS4';
      const shared = { gameId: `${title}-${platform}`, title: GAMES[title], platform };
      const finished = rand() < 0.34;
      const count = finished ? 24 + pick(14) : 3 + pick(16);
      const from = start + rand() * (end - start) * 0.6;
      let time = from;
      for (let id = 0; id < count; id += 1) {
        time += rand() * ((end - from) / count);
        const roll = rand();
        trophies.push({
          ...shared, id, name: NAMES[pick(NAMES.length)], earnedAt: new Date(time).toISOString(),
          type: roll < 0.06 ? 'gold' : roll < 0.24 ? 'silver' : 'bronze',
        });
      }
      if (finished) {
        trophies.push({
          ...shared, id: count, name: `${shared.title} Complete`, earnedAt: new Date(time).toISOString(), type: 'platinum',
        });
      }
    }
  }
  return trophies;
}

export const demoPlayers = (now) => [
  { name: 'ExampleOne', accounts: [{ onlineId: 'ExampleOne', avatar: null }], trophies: trophiesFor(11, now) },
  { name: 'ExampleTwo', accounts: [{ onlineId: 'ExampleTwo', avatar: null }], trophies: trophiesFor(52, now) },
];
