const { test, expect, webkit, devices } = require('@playwright/test');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

test('Elo placements and team ratings replay deterministically after history changes', async ({ page }) => {
  const players = [
    { name: 'Alice', champion: 'arien', team: 'blue' },
    { name: 'Bob', champion: 'bain', team: 'orange' },
  ];
  const game = (id, day, winner, lineup = players) => ({
    id, createdAt: `2026-06-0${day}T12:00:00.000Z`, winner, winType: 'kills', players: lineup,
  });
  let games = [game('b', 2, 'blue'), game('a', 1, 'blue')];
  await page.route('**/api/groups**', route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    if (pathname.endsWith('/players')) return route.fulfill({ json: { playerNames: ['Alice', 'Bob', 'Carol', 'Dana'], added: false } });
    if (request.method() === 'PUT' && pathname.includes('/games/')) {
      const id = pathname.split('/').pop();
      const { playedOn, ...changes } = request.postDataJSON();
      const saved = { ...games.find(entry => entry.id === id), ...changes, createdAt: playedOn + 'T12:00:00.000Z' };
      games = games.map(entry => entry.id === id ? saved : entry);
      return route.fulfill({ json: saved });
    }
    return route.fulfill({ json: { code: 'ABCDEFGH', playerNames: ['Alice', 'Bob', 'Carol', 'Dana'], games } });
  });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  await page.click('#recordsRosterToggle');
  await expect(page.locator('#recordsRoster li', { hasText: 'Dana' })).toContainText('Placement 0/3');
  await page.click('#statsTab');
  const alice = page.locator('#recordsStatsList .records-stat', { hasText: 'Alice' });
  const bob = page.locator('#recordsStatsList .records-stat', { hasText: 'Bob' });
  await expect(alice).toContainText('Placement 2/3');
  await expect(alice).not.toContainText('Elo 1031');
  await page.click('#dashboardTab');
  await expect(page.locator('#recordsDashboardContent .records-rating')).toHaveText('Rating: Placement 2/3');

  games.unshift(game('c', 3, 'blue'));
  await page.click('#refreshRecords');
  await expect(page.locator('#recordsDashboardContent .records-rating')).toHaveText('Rating: Elo 1044');
  await page.click('#statsTab');
  await expect(bob).toContainText('Elo 956');

  const lineup = [...players, { name: 'Carol', champion: 'cutter', team: 'orange' }];
  games.unshift(game('d', 3, 'orange', lineup));
  await page.click('#refreshRecords');
  await expect(alice).toContainText('Elo 1025');
  await expect(bob).toContainText('Elo 975');
  await expect(page.locator('#recordsStatsList .records-stat', { hasText: 'Carol' })).toContainText('Placement 1/3');
  await page.selectOption('#playerStatsSort', 'elo');
  await expect(page.locator('#recordsStatsList .records-stat summary strong')).toHaveText(['Alice', 'Bob', 'Carol']);
  games.reverse();
  await page.click('#refreshRecords');
  await expect(alice).toContainText('Elo 1025');

  await page.click('#historyTab');
  await page.locator('[data-game-id="a"] [data-edit-game]').click();
  await page.selectOption('[name=winner]', 'orange');
  await page.click('button:has-text("Save game")');
  await page.click('#statsTab');
  await expect(alice).toContainText('Elo 1000');
  await expect(bob).toContainText('Elo 1000');
  await expect(page.locator('#recordsStatsList .records-stat', { hasText: 'Carol' })).toContainText('Placement 1/3');
  await page.click('#dashboardTab');
  await expect(page.locator('#recordsDashboardContent .records-rating')).toHaveText('Rating: Elo 1000');
});

test('group games and player statistics are shared across devices', async ({ browser }) => {
  const games = [];
  const playerNames = [];
  let failEdit = true;
  const contexts = await Promise.all([browser.newContext(), browser.newContext({ viewport: { width: 375, height: 812 } })]);
  for (const context of contexts) {
    await context.route('**/api/groups**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === 'POST' && url.pathname === '/api/groups') {
        const name = request.postDataJSON().name;
        playerNames.push(name);
        return route.fulfill({ status: 201, json: { code: 'ABCDEFGH', playerNames: [...playerNames] } });
      }
      if (request.method() === 'POST' && url.pathname === '/api/groups/ABCDEFGH/players') {
        const name = request.postDataJSON().name;
        const added = !playerNames.some(playerName => playerName.toLowerCase() === name.toLowerCase());
        if (added) playerNames.push(name);
        return route.fulfill({ json: { playerNames: [...playerNames], added } });
      }
      if (request.method() === 'POST' && url.pathname === '/api/groups/ABCDEFGH/games') {
        const { playedOn, ...gameData } = request.postDataJSON();
        const game = { ...gameData, id: String(games.length), createdAt: new Date(playedOn + 'T12:00:00.000Z').toISOString() };
        games.unshift(game);
        return route.fulfill({ status: 201, json: game });
      }
      if (request.method() === 'PUT' && url.pathname.startsWith('/api/groups/ABCDEFGH/games/')) {
        if (failEdit) {
          failEdit = false;
          return route.fulfill({ status: 500, json: { error: 'Edit failed.' } });
        }
        const index = games.findIndex(game => game.id === url.pathname.split('/').pop());
        if (index < 0) return route.fulfill({ status: 404, json: { error: 'Game not found.' } });
        const { playedOn, ...gameData } = request.postDataJSON();
        games[index] = { ...games[index], ...gameData, ...(playedOn ? { createdAt: new Date(playedOn + 'T12:00:00.000Z').toISOString() } : {}) };
        return route.fulfill({ json: games[index] });
      }
      if (url.pathname === '/api/groups/ABCDEFGH') return route.fulfill({ json: { code: 'ABCDEFGH', playerNames: [...playerNames], games } });
      return route.fulfill({ status: 404, json: { error: 'Group not found.' } });
    });
  }
  const [first, second] = await Promise.all(contexts.map(context => context.newPage()));
  const url = pathToFileURL(path.join(__dirname, '..', 'index.html')).href;
  await first.goto(url);
  await first.fill('#nameInput', 'Host');
  await first.click('#btnRecords');
  await first.click('#toggleCreateGroup');
  await first.click('#createGroup');
  await expect(first.locator('#recordsCode')).toHaveText('ABCDEFGH');
  await expect(first.locator('#addGroupPlayerForm')).toBeHidden();
  await first.locator('#recordsRosterToggle').focus();
  await first.keyboard.press('Enter');
  await expect(first.locator('#addGroupPlayerForm')).toBeVisible();
  await first.keyboard.press('Enter');
  await expect(first.locator('#addGroupPlayerForm')).toBeHidden();
  await first.keyboard.press('Enter');
  await expect(first.locator('#recordsRoster')).toContainText('Host');
  await first.fill('#newGroupPlayerName', ' c arol ');
  await first.click('#addGroupPlayerForm button[type=submit]');
  await expect(first.locator('#recordsRoster')).toContainText('Carol');
  await first.click('#showGameForm');
  const rows = first.locator('.records-player-row');
  await expect(rows).toHaveCount(4);
  await expect(rows.locator('[name=team]').evaluateAll(teams => teams.map(team => team.value))).resolves.toEqual(['blue', 'blue', 'orange', 'orange']);
  await first.click('#addRecordPlayer');
  await expect(rows).toHaveCount(6);
  await rows.nth(5).getByRole('button', { name: 'Remove player' }).click();
  await rows.nth(4).getByRole('button', { name: 'Remove player' }).click();
  await expect(rows).toHaveCount(4);
  await first.selectOption('[name=winner]', 'blue');
  await first.selectOption('[name=winType]', 'end-game-push');
  await rows.nth(0).locator('[name=player]').fill(' a lice ');
  await rows.nth(0).locator('[name=champion]').selectOption('arien');
  await rows.nth(1).locator('[name=player]').fill('Bob');
  await rows.nth(1).locator('[name=champion]').selectOption('bain');
  await rows.nth(1).locator('[name=player]').fill('A l i c e');
  await rows.nth(2).locator('[name=player]').fill('Carol');
  await rows.nth(2).locator('[name=champion]').selectOption('cutter');
  await rows.nth(3).locator('[name=player]').fill('Diane');
  await rows.nth(3).locator('[name=champion]').selectOption('brynn');
  await first.click('button:has-text("Save game")');
  await expect(first.locator('#recordsStatus')).toContainText('unique players');
  expect(games).toHaveLength(0);
  await rows.nth(1).locator('[name=player]').fill('Bob');
  await first.click('button:has-text("Save game")');
  await expect(first.locator('#recordsHistory')).toContainText('End game push victory');
  expect(games[0].players).toEqual([
    { name: 'Alice', champion: 'arien', team: 'blue' },
    { name: 'Bob', champion: 'bain', team: 'blue' },
    { name: 'Carol', champion: 'cutter', team: 'orange' },
    { name: 'Diane', champion: 'brynn', team: 'orange' },
  ]);
  await expect(first.locator('#recordsTotalGames')).toHaveText('1');
  await expect(first.locator('#recordsBlueRate')).toHaveText('100%');
  await expect(first.locator('#recordsMostPlayedChampion')).toHaveText('Arien');
  await first.fill('#historyPlayerFilter', 'missing');
  await expect(first.locator('#recordsHistory')).toContainText('No matching games');
  await first.click('#clearHistoryFilters');
  await expect(first.locator('#recordsHistory')).toContainText('End game push victory');
  await first.fill('#historyPlayerFilter', 'Alice');
  await first.selectOption('#historyChampionFilter', 'cutter');
  await first.selectOption('#historyWinTypeFilter', 'end-game-push');
  await first.selectOption('#historyWinnerFilter', 'blue');
  await expect(first.locator('#recordsHistoryResults .records-match')).toHaveCount(1);
  await first.click('#clearHistoryFilters');

  await second.goto(url);
  await second.fill('#nameInput', 'Diane');
  await second.click('#btnRecords');
  await expect(second.locator('#createGroupForm')).toBeHidden();
  const mobileJoin = await second.locator('#joinGroupForm').boundingBox();
  const mobileCreate = await second.locator('#toggleCreateGroup').boundingBox();
  expect(mobileJoin.y + mobileJoin.height).toBeLessThanOrEqual(mobileCreate.y);
  await second.fill('#groupCodeInput', 'abcdefgh');
  await second.click('button:has-text("Open group")');
  await expect(second.locator('#recordsHistory')).toContainText('Alice');
  await expect(second.locator('#addGroupPlayerForm')).toBeHidden();
  await second.click('#recordsRosterToggle');
  await expect(second.locator('#recordsRoster')).toContainText('Diane');
  await expect(second.locator('#recordsRoster')).toContainText('Carol');
  await expect(second.locator('#recordsRoster')).toContainText('Host');
  await second.click('#statsTab');
  await expect(second.locator('#recordsStats')).toContainText('100%');
  await expect(second.locator('#recordsStats')).toContainText('0%');
  await second.locator('summary', { hasText: 'Alice' }).click();
  await expect(second.locator('#recordsStats')).toContainText('Arien');
  expect(await second.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await second.click('#showGameForm');
  await expect(second.locator('#recordPlayerNames option[value="Diane"]')).toHaveCount(1);
  await expect(second.locator('#recordPlayerNames option[value="Host"]')).toHaveCount(1);
  await expect(second.locator('#recordPlayerNames option[value="Carol"]')).toHaveCount(1);
  await expect(second.locator('#recordPlayerNames option[value="Alice"]')).toHaveCount(1);
  await second.selectOption('[name=winner]', 'orange');
  await second.selectOption('[name=winType]', 'kills');
  const secondRows = second.locator('.records-player-row');
  await expect(secondRows).toHaveCount(4);
  await second.click('#copyLastLineup');
  await expect(secondRows.nth(0).locator('[name=player]')).toHaveValue('Alice');
  await expect(secondRows.nth(1).locator('[name=player]')).toHaveValue('Bob');
  await expect(secondRows.nth(2).locator('[name=player]')).toHaveValue('Carol');
  await expect(secondRows.nth(3).locator('[name=player]')).toHaveValue('Diane');
  await secondRows.nth(1).locator('[name=champion]').selectOption('brogan');
  await second.click('button:has-text("Save game")');
  await expect(second.locator('#recordsStats')).toContainText('50%');
  await second.selectOption('#playerStatsSort', 'name');
  await expect(second.locator('#recordsStatsList .records-stat summary strong').first()).toHaveText('Alice');
  await second.click('#championsTab');
  await second.selectOption('#championStatsSort', 'name');
  await expect(second.locator('#recordsChampionStatsList .records-champion-total strong').first()).toHaveText('Arien');
  await second.click('#statsTab');
  await first.click('#refreshRecords');
  await expect(first.locator('#recordsHistory')).toContainText('Kills victory');
  await first.click('#statsTab');
  await expect(first.locator('#recordsStats')).toContainText('1 wins / 2 games');
  await first.locator('summary', { hasText: 'Alice' }).click();
  await expect(first.locator('.records-stat', { hasText: 'Alice' }).locator('.records-champion-stats')).toContainText('50%');
  await first.click('#historyTab');
  await first.getByRole('button', { name: 'Edit game' }).first().click();
  await expect(first.locator('#gameFormTitle')).toHaveText('Edit game');
  await expect(first.locator('[name=winner]')).toHaveValue('orange');
  await expect(first.locator('.records-player-row').nth(1).locator('[name=champion]')).toHaveValue('brogan');
  await first.selectOption('[name=winner]', 'blue');
  await first.click('button:has-text("Save game")');
  await expect(first.locator('#recordsStatus')).toContainText('Edit failed.');
  await expect(first.locator('[name=winner]')).toHaveValue('blue');
  expect(games[0].winner).toBe('orange');
  await first.click('button:has-text("Save game")');
  await expect(first.locator('#recordsHistory')).toContainText('Kills victory');
  expect(games).toHaveLength(2);
  expect(games[0].winner).toBe('blue');
  await second.click('#refreshRecords');
  await expect(second.locator('#recordsStats')).toContainText('2 wins / 2 games');
  await second.locator('summary', { hasText: 'Alice' }).click();
  await expect(second.locator('.records-stat', { hasText: 'Alice' }).locator('.records-champion-stats')).toContainText('100%');
  await second.click('#showGameForm');
  await expect(second.locator('#gameFormTitle')).toHaveText('Record a game');
  await expect(second.locator('[name=winner]')).toHaveValue('');
  await Promise.all(contexts.map(context => context.close()));
});

test('player dashboard derives group results and opens matches from history', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  let games = ['blue', 'blue', 'orange', 'blue', 'orange', 'orange'].map((winner, index) => ({
    id: 'game-' + index,
    createdAt: '2026-06-0' + (6 - index) + 'T12:00:00.000Z',
    winner,
    winType: index === 0 ? 'push' : 'kills',
    players: [
      { name: index === 0 ? 'AL ICE' : 'Alice', champion: index < 4 ? 'arien' : 'brogan', team: 'blue' },
      { name: 'Bob', champion: 'bain', team: 'orange' },
      { name: 'Carol', champion: 'cutter', team: 'blue' },
    ],
  }));
  await page.route('**/api/groups**', route => {
    if (new URL(route.request().url()).pathname.endsWith('/players')) {
      return route.fulfill({ json: { playerNames: ['Alice'], added: true } });
    }
    return route.fulfill({ json: { code: 'ABCDEFGH', playerNames: ['Alice'], games } });
  });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  await page.click('#dashboardTab');
  await expect(page.locator('#dashboardPlayer')).toHaveValue('alice');
  const dashboard = page.locator('#recordsDashboardContent');
  await expect(dashboard.locator('.records-summary-card strong')).toHaveText(['6', '3', '50%', '2 wins']);
  await expect(dashboard.locator('.records-form-result')).toHaveText(['W', 'W', 'L', 'W', 'L']);
  await expect(dashboard).toContainText('Most played: Arien (4 games)');
  await expect(dashboard.locator('.records-champion-total', { hasText: 'Arien' })).toContainText('3 wins / 4 games');
  await expect(dashboard.locator('.records-champion-total', { hasText: 'Arien' })).toContainText('75%');
  await expect(dashboard.locator('.records-dashboard-row', { hasText: 'Bob' })).toContainText('3 wins / 6 games (50%)');
  await expect(dashboard).toContainText('Carol — 6 games together');
  await expect(dashboard.locator('[data-dashboard-game]')).toHaveCount(5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.selectOption('#dashboardPlayer', 'bob');
  await expect(dashboard.locator('.records-summary-card strong')).toHaveText(['6', '3', '50%', '2 losses']);
  await expect(dashboard).toContainText('No teammates yet.');
  games = games.map((game, index) => index === 0 ? { ...game, winner: 'orange' } : game);
  await page.click('#refreshRecords');
  await expect(page.locator('#dashboardPlayer')).toHaveValue('bob');
  await expect(dashboard.locator('.records-summary-card strong')).toHaveText(['6', '4', '67%', '1 win']);

  await page.click('#historyTab');
  await page.fill('#historyPlayerFilter', 'not found');
  await expect(page.locator('#recordsHistory')).toContainText('No matching games');
  await page.click('#dashboardTab');
  await dashboard.locator('[data-dashboard-game="game-0"]').click();
  await expect(page.locator('#historyTab')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#historyPlayerFilter')).toHaveValue('');
  await expect(page.locator('.records-match[data-game-id="game-0"]')).toBeFocused();

  await page.selectOption('#historyWinnerFilter', 'blue');
  await page.click('#dashboardTab');
  await page.selectOption('#dashboardPlayer', '');
  await expect(dashboard).toContainText('Select a recorded player');
  games = [];
  await page.click('#refreshRecords');
  await expect(dashboard).toContainText('No player games yet');
});

test('dashboard asks for a player when the main-menu name has no games', async ({ page }) => {
  let games = [];
  await page.route('**/api/groups**', route => {
    if (new URL(route.request().url()).pathname.endsWith('/players')) {
      return route.fulfill({ json: { playerNames: ['Host'], added: true } });
    }
    return route.fulfill({ json: { code: 'ABCDEFGH', games } });
  });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Host');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  await page.click('#dashboardTab');
  await expect(page.locator('#recordsDashboardContent')).toContainText('No player games yet');
  games = [{
    id: 'one', createdAt: '2026-06-01T12:00:00.000Z', winner: 'blue', winType: 'kills',
    players: [{ name: 'Alice', champion: 'arien', team: 'blue' }, { name: 'Host', champion: 'bain', team: 'orange' }],
  }];
  await page.click('#refreshRecords');
  await expect(page.locator('#dashboardPlayer')).toHaveValue('host');
  games[0].players[1].name = 'Bob';
  await page.click('#refreshRecords');
  await expect(page.locator('#dashboardPlayer')).toHaveValue('');
  await expect(page.locator('#recordsDashboardContent')).toContainText('Choose a player');
  await page.selectOption('#dashboardPlayer', 'alice');
  await expect(page.locator('#recordsDashboardContent')).toContainText('1 win');
});

test('downloads a fresh backup and restores it only after confirmation', async ({ page }) => {
  const game = { id: 'one', createdAt: '2026-06-01T12:00:00.000Z', winner: 'blue', winType: 'kills', players: [
    { name: 'Alice', champion: 'arien', team: 'blue' }, { name: 'Bob', champion: 'bain', team: 'orange' },
  ] };
  let games = [];
  let playerNames = ['Host'];
  let restores = 0;
  await page.route('**/api/groups**', route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    if (pathname.endsWith('/players')) return route.fulfill({ json: { playerNames, added: false } });
    if (pathname.endsWith('/backup')) {
      if (request.method() === 'GET') return route.fulfill({ json: { format: 'goa-group-backup', version: 1, games, playerNames } });
      restores++;
      const backup = request.postDataJSON();
      games = backup.games;
      playerNames = backup.playerNames;
      return route.fulfill({ json: { games, playerNames } });
    }
    return route.fulfill({ json: { code: 'ABCDEFGH', games, playerNames, creatorNames: ['Host'], creatorToken: 'secret' } });
  });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Host');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  games = [game];
  playerNames = ['Alice', 'Bob'];
  await page.locator('.records-backup summary').click();
  const downloadPromise = page.waitForEvent('download');
  await page.click('#exportGroupBackup');
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('goa-group-ABCDEFGH-backup.json');
  const backup = JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
  expect(backup).toEqual({ format: 'goa-group-backup', version: 1, playerNames, games });
  expect(JSON.stringify(backup)).not.toContain('secret');
  expect(JSON.stringify(backup)).not.toContain('creatorNames');

  await page.locator('#importGroupBackup').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{') });
  await page.click('#restoreGroupBackup');
  await expect(page.locator('#recordsStatus')).toContainText('Could not read');
  expect(restores).toBe(0);
  await page.locator('#importGroupBackup').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
  const cancelled = new Promise(resolve => page.once('dialog', async dialog => { await dialog.dismiss(); resolve(); }));
  await page.click('#restoreGroupBackup');
  await cancelled;
  expect(restores).toBe(0);
  const accepted = new Promise(resolve => page.once('dialog', async dialog => { await dialog.accept(); resolve(); }));
  await page.click('#restoreGroupBackup');
  await accepted;
  await expect(page.locator('#recordsStatus')).toContainText('Backup restored');
  await expect(page.locator('#recordsTotalGames')).toHaveText('1');
  await expect(page.locator('#recordsHistory')).toContainText('Alice');
  await page.click('#statsTab');
  await expect(page.locator('#recordsStatsList .records-stat', { hasText: 'Alice' })).toContainText('Placement 1/3');
  expect(restores).toBe(1);
});

test('backup export and import enforce the 1,000-game limit without truncating', async ({ page }) => {
  const game = { id: '0', createdAt: '2026-06-01T12:00:00.000Z', winner: 'blue', winType: 'kills', players: [
    { name: 'Alice', champion: 'arien', team: 'blue' }, { name: 'Bob', champion: 'bain', team: 'orange' },
  ] };
  const backup = { format: 'goa-group-backup', version: 1, playerNames: ['Alice'], games: Array.from({ length: 1000 }, (_, index) => ({ ...game, id: String(index) })) };
  let tooMany = false;
  let puts = 0;
  await page.route('**/api/groups**', route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    if (pathname.endsWith('/players')) return route.fulfill({ json: { playerNames: ['Host'], added: true } });
    if (pathname.endsWith('/backup')) {
      if (request.method() === 'PUT') { puts++; return route.fulfill({ json: {} }); }
      if (tooMany) return route.fulfill({ status: 400, json: { error: 'Backups cannot contain more than 1,000 games.' } });
      return route.fulfill({ json: backup });
    }
    return route.fulfill({ json: { code: 'ABCDEFGH', games: [], playerNames: ['Host'] } });
  });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Host');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  await page.locator('.records-backup summary').click();
  const downloadPromise = page.waitForEvent('download');
  await page.click('#exportGroupBackup');
  const downloaded = JSON.parse(fs.readFileSync(await (await downloadPromise).path(), 'utf8'));
  expect(downloaded.games).toHaveLength(1000);
  let extraDownloads = 0;
  page.on('download', () => { extraDownloads++; });
  tooMany = true;
  await page.click('#exportGroupBackup');
  await expect(page.locator('#recordsStatus')).toContainText('1,000 games');
  expect(extraDownloads).toBe(0);
  await page.locator('#importGroupBackup').setInputFiles({
    name: 'too-many.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...backup, games: [...backup.games, { ...game, id: '1000' }] })),
  });
  await page.click('#restoreGroupBackup');
  await expect(page.locator('#recordsStatus')).toContainText('1,000 games');
  expect(puts).toBe(0);
});

test('records script URL matches its content', () => {
  const root = path.join(__dirname, '..');
  const script = fs.readFileSync(path.join(root, 'js', 'records.js'), 'utf8').replace(/\r\n/g, '\n');
  const version = crypto.createHash('sha256').update(script).digest('hex').slice(0, 12);
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  expect(html).toContain('<script src="js/records.js?v=' + version + '"></script>');
});

test('match dates can be changed and history shows the weekday', async ({ page }) => {
  let game = {
    id: 'one',
    createdAt: '2026-06-29T12:00:00.000Z',
    winner: 'blue',
    winType: 'kills',
    players: [
      { name: 'Alice', champion: 'arien', team: 'blue' },
      { name: 'Bob', champion: 'bain', team: 'orange' },
    ],
  };
  await page.route('**/api/groups**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith('/players')) return route.fulfill({ json: { playerNames: ['Alice'], added: true } });
    if (request.method() === 'PUT') {
      const { playedOn, ...updated } = request.postDataJSON();
      game = { ...game, ...updated, createdAt: new Date(playedOn + 'T12:00:00.000Z').toISOString() };
      return route.fulfill({ json: game });
    }
    return route.fulfill({ json: { code: 'ABCDEFGH', playerNames: ['Alice'], games: [game] } });
  });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('button:has-text("Open group")');
  await expect(page.locator('#recordsHistory time')).toContainText('Monday');
  await page.getByRole('button', { name: 'Edit game' }).click();
  await expect(page.locator('#recordGameDate')).toHaveValue('2026-06-29');
  await page.fill('#recordGameDate', '2026-07-03');
  await page.click('button:has-text("Save game")');
  await expect(page.locator('#recordsHistory time')).toContainText('Friday');
  await expect(page.locator('#recordsHistory time')).toHaveAttribute('datetime', '2026-07-03T12:00:00.000Z');
  expect(game.createdAt).toBe('2026-07-03T12:00:00.000Z');
});

test('group controls stay compact and usable on desktop and mobile', async ({ page }) => {
  await page.route('**/api/groups**', route => {
    if (new URL(route.request().url()).pathname.endsWith('/players')) {
      return route.fulfill({ json: { playerNames: ['Host'], added: true } });
    }
    return route.fulfill({ json: { code: 'ABCDEFGH', playerNames: ['Host'], games: [] } });
  });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Host');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const tools = await page.locator('.records-tools').boundingBox();
    const backup = await page.locator('.records-backup summary').boundingBox();
    const roster = await page.locator('#recordsRosterToggle').boundingBox();
    expect(tools.height).toBeLessThanOrEqual(48);
    expect(backup.y).toBe(roster.y);
    expect(backup.height).toBeGreaterThanOrEqual(44);
    expect(roster.height).toBeGreaterThanOrEqual(44);
    await page.locator('.records-backup summary').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#exportGroupBackup')).toBeVisible();
    await page.locator('#recordsRosterToggle').click();
    await expect(page.locator('#addGroupPlayerForm')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.locator('.records-backup summary').click();
    await page.locator('#recordsRosterToggle').click();
  }
});

test('record tabs respond to mobile WebKit touch', async () => {
  const browser = await webkit.launch();
  const context = await browser.newContext({ ...devices['iPhone 13'] });
  try {
    await context.route('**/socket.io/socket.io.js', route => route.fulfill({ contentType: 'application/javascript', body: '' }));
    await context.route('**/api/groups**', route => route.fulfill({ json: {
      code: 'ABCDEFGH', playerNames: ['Host'], games: [],
    } }));
    const page = await context.newPage();
    await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
    await page.fill('#nameInput', 'Host');
    await page.tap('#btnRecords');
    await page.fill('#groupCodeInput', 'ABCDEFGH');
    await page.tap('#joinGroupForm button');
    await page.tap('#championsTab');
    await expect(page.locator('#recordsChampionStats')).toBeVisible();
    await expect(page.locator('#championsTab')).toHaveAttribute('aria-selected', 'true');
    await page.tap('#statsTab');
    await expect(page.locator('#recordsStats')).toBeVisible();
    await page.tap('#historyTab');
    await expect(page.locator('#recordsHistory')).toBeVisible();
    await page.tap('#championsTab');
    await expect(page.locator('#recordsChampionStats')).toBeVisible();
  } finally {
    await context.close();
    await browser.close();
  }
});

test('champion standings combine players and update after editing games', async ({ page }) => {
  let games = [];
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route('**/api/groups**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith('/players')) return route.fulfill({ json: { playerNames: ['Host'], added: true } });
    if (request.method() === 'PUT') {
      const index = games.findIndex(game => game.id === url.pathname.split('/').pop());
      games[index] = { ...games[index], ...request.postDataJSON() };
      return route.fulfill({ json: games[index] });
    }
    return route.fulfill({ json: { code: 'ABCDEFGH', playerNames: ['Host'], games } });
  });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Host');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('button:has-text("Open group")');
  await page.click('#championsTab');
  await expect(page.locator('#recordsChampionStats')).toContainText('No champion stats yet');
  await expect(page.locator('#recordsStats')).toBeHidden();
  games = [
    { id: 'one', createdAt: '2026-01-02T00:00:00Z', winner: 'blue', winType: 'kills', players: [
      { name: 'Alice', champion: 'arien', team: 'blue' }, { name: 'Bob', champion: 'bain', team: 'orange' },
    ] },
    { id: 'two', createdAt: '2026-01-01T00:00:00Z', winner: 'orange', winType: 'push', players: [
      { name: 'Carol', champion: 'arien', team: 'blue' }, { name: 'Diane', champion: 'brogan', team: 'orange' },
    ] },
  ];
  await page.click('#refreshRecords');
  const arien = page.locator('#recordsChampionStats .records-champion-total', { hasText: 'Arien' });
  const bain = page.locator('#recordsChampionStats .records-champion-total', { hasText: 'Bain' });
  const brogan = page.locator('#recordsChampionStats .records-champion-total', { hasText: 'Brogan' });
  await expect(arien).toContainText('1 win / 2 games');
  await expect(arien).toContainText('50%');
  await expect(bain).toContainText('0 wins / 1 game');
  await expect(bain).toContainText('0%');
  await expect(brogan).toContainText('1 win / 1 game');
  await expect(brogan).toContainText('100%');
  await expect(page.locator('#recordsChampionStats .records-champion-total')).toHaveCount(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.click('#historyTab');
  await page.getByRole('button', { name: 'Edit game' }).nth(1).click();
  await page.selectOption('[name=winner]', 'blue');
  await page.click('button:has-text("Save game")');
  await page.click('#championsTab');
  await expect(arien).toContainText('2 wins / 2 games');
  await expect(arien).toContainText('100%');
  await expect(brogan).toContainText('0%');
  await expect(page.locator('#championsTab')).toHaveAttribute('aria-selected', 'true');
});

test('reports an unavailable records service', async ({ page }) => {
  await page.route('**/api/groups', route => route.fulfill({ status: 503, json: { error: 'Game records are unavailable. Please try again later.' } }));
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Host');
  await page.click('#btnRecords');
  await page.click('#toggleCreateGroup');
  await page.click('#createGroup');
  await expect(page.locator('#recordsStatus')).toContainText('unavailable');
  await expect(page.locator('#createGroup')).toBeEnabled();
});

test('requires a menu name for player records, online play and reconnect, but not offline play', async ({ page }) => {
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', '   ');
  await page.click('#btnRecords');
  await expect(page.locator('#recordsEntry')).toBeVisible();
  await expect(page.locator('#joinGroup')).toHaveText('View as spectator');
  await expect(page.locator('#spectateGroup')).toBeHidden();
  await expect(page.locator('#createGroupOption')).toBeHidden();
  await expect(page.locator('#recordsNameHint')).toBeVisible();
  await page.click('#recordsHome');
  await page.click('#btnPlayOnline');
  await expect(page.locator('#landingMain')).toBeHidden();
  await expect(page.locator('#nameInput')).toBeFocused();
  await page.evaluate(() => {
    localStorage.setItem(GoA.RECONNECT_KEY, JSON.stringify({
      code: 'ABCD', playerId: 'player-id', name: 'Old name', timestamp: Date.now(),
    }));
    GoA.updateReconnectButton();
    GoA.joinGame = () => { window.reconnectAttempted = true; };
  });
  await page.click('#btnReconnect');
  expect(await page.evaluate(() => !!window.reconnectAttempted)).toBe(false);
  await page.fill('#nameInput', 'Player');
  await expect(page.locator('#landingStatus')).toHaveText('');
  await page.click('#btnPlayOnline');
  await expect(page.locator('#landingMain')).toBeVisible();
  await page.click('#btnBackToMode');
  await page.fill('#nameInput', '');
  await page.click('#btnPlayOffline');
  await expect(page.locator('#viewOfflineSetup')).toBeVisible();
});

test('spectators view a group without joining its roster or editing', async ({ page }) => {
  const requests = [];
  await page.route('**/api/groups**', route => {
    const request = route.request();
    requests.push({ method: request.method(), url: request.url(), token: request.headers()['x-creator-token'] });
    if (new URL(request.url()).pathname.endsWith('/players')) {
      return route.fulfill({ json: { playerNames: ['Alice', 'Host'], added: true } });
    }
    return route.fulfill({ json: {
      code: 'ABCDEFGH', playerNames: ['Alice'], creatorNames: [], isCreator: true, games: [{
        id: 'one', createdAt: '2026-06-01T12:00:00.000Z', winner: 'blue', winType: 'kills',
        players: [{ name: 'Alice', champion: 'arien', team: 'blue' }, { name: 'Bob', champion: 'bain', team: 'orange' }],
      }],
    } });
  });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.evaluate(() => localStorage.setItem('goa_record_creator_ABCDEFGH', 'stored-token'));
  await page.fill('#nameInput', '');
  await page.click('#btnRecords');
  await expect(page.locator('#joinGroup')).toHaveText('View as spectator');
  await expect(page.locator('#createGroupOption')).toBeHidden();
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.locator('#groupCodeInput').press('Enter');
  await expect(page.locator('#recordsSpectatorNotice')).toBeVisible();
  await expect(page.locator('#recordsHistory')).toContainText('Alice');
  await expect(page.locator('#showGameForm')).toBeHidden();
  await expect(page.locator('[data-edit-game]')).toHaveCount(0);
  await page.click('#recordsRosterToggle');
  await expect(page.locator('#recordsRoster')).toContainText('Alice');
  await expect(page.locator('#recordsRoster button')).toHaveCount(0);
  await expect(page.locator('#addGroupPlayerForm')).toBeHidden();
  await page.locator('.records-backup summary').click();
  await expect(page.locator('#exportGroupBackup')).toBeVisible();
  await expect(page.locator('#importGroupBackupControls')).toBeHidden();
  await page.click('#dashboardTab');
  await page.selectOption('#dashboardPlayer', 'alice');
  await expect(page.locator('#recordsDashboard')).toContainText('1 win');
  await page.click('#refreshRecords');
  await expect(page.locator('#recordsStatus')).toHaveText('');
  await expect(page.locator('#recordsSpectatorNotice')).toBeVisible();
  await expect(page.locator('#showGameForm')).toBeHidden();
  await page.evaluate(() => {
    document.getElementById('showGameForm').click();
    document.getElementById('addGroupPlayerForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    document.getElementById('recordGameForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await expect(page.locator('#recordsStatus')).toContainText('view only');
  await expect(page.locator('#gameFormSection')).toBeHidden();
  expect(requests).toHaveLength(2);
  expect(requests.every(request => request.method === 'GET' && !request.token && !new URL(request.url).search)).toBe(true);

  await page.click('#recordsHome');
  await page.fill('#nameInput', 'Host');
  await page.click('#btnRecords');
  await expect(page.locator('#joinGroup')).toHaveText('Open group');
  await expect(page.locator('#spectateGroup')).toBeVisible();
  await expect(page.locator('#createGroupOption')).toBeVisible();
  await expect(page.locator('#recordsNameHint')).toBeHidden();
  await page.click('#spectateGroup');
  await expect(page.locator('#recordsSpectatorNotice')).toBeVisible();
  expect(requests.at(-1).token).toBeUndefined();
  expect(new URL(requests.at(-1).url).search).toBe('');
  await page.click('#changeGroup');
  await page.getByRole('button', { name: 'Open group', exact: true }).click();
  await expect(page.locator('#recordsSpectatorNotice')).toBeHidden();
  await expect(page.locator('#showGameForm')).toBeVisible();
  await expect(page.locator('#addGroupPlayerForm')).toBeVisible();
  await expect(page.locator('[data-edit-game]')).toHaveCount(1);
  expect(requests.some(request => request.method === 'POST' && request.url.endsWith('/players'))).toBe(true);
  await page.click('#recordsHome');
  await page.fill('#nameInput', '  ');
  await page.click('#btnRecords');
  await expect(page.locator('#joinGroup')).toHaveText('View as spectator');
  await expect(page.locator('#createGroupOption')).toBeHidden();
});

test('creates a group with a custom code', async ({ page }) => {
  let submittedCode;
  await page.route('**/api/groups', async route => {
    submittedCode = route.request().postDataJSON().code;
    return route.fulfill({ status: 201, json: { code: submittedCode } });
  });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Host');
  await page.click('#btnRecords');
  await expect(page.locator('#createGroupForm')).toBeHidden();
  const joinBox = await page.locator('#joinGroupForm').boundingBox();
  const createBox = await page.locator('#toggleCreateGroup').boundingBox();
  expect(joinBox.y + joinBox.height).toBeLessThanOrEqual(createBox.y);
  await page.locator('#toggleCreateGroup').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#createGroupForm')).toBeVisible();
  await page.fill('#createGroupCodeInput', 'iogames2');
  await page.click('#createGroup');
  await expect(page.locator('#recordsCode')).toHaveText('IOGAMES2');
  expect(submittedCode).toBe('IOGAMES2');
});

test('shows when a custom group code is already in use', async ({ page }) => {
  await page.route('**/api/groups', route => route.fulfill({
    status: 409,
    json: { error: 'That group code is already in use. Please choose another.' },
  }));
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Host');
  await page.click('#btnRecords');
  await page.click('#toggleCreateGroup');
  await page.fill('#createGroupCodeInput', 'mystery2');
  await page.click('#createGroup');
  await expect(page.locator('#recordsStatus')).toContainText('already in use');
  await expect(page.locator('#createGroup')).toBeEnabled();
});

test('remembers the main-menu name and uses it when creating a records group', async ({ page }) => {
  let submittedName;
  await page.route('**/api/groups', async route => {
    submittedName = route.request().postDataJSON().name;
    return route.fulfill({ status: 201, json: { code: 'ABCDEFGH', playerNames: [submittedName] } });
  });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Saved Name');
  await page.reload();
  await expect(page.locator('#nameInput')).toHaveValue('Saved Name');
  await page.click('#btnRecords');
  await page.click('#toggleCreateGroup');
  await page.click('#createGroup');
  await expect(page.locator('#recordsRoster')).toContainText('SavedName');
  expect(submittedName).toBe('SavedName');
});

test('creators can delegate access and remove roster players without changing history', async ({ browser }) => {
  let playerNames = [];
  let creatorNames = [];
  let failRemoval = true;
  const games = [{ id: '1', createdAt: new Date().toISOString(), winner: 'blue', winType: 'kills', players: [
    { name: 'Alice', champion: 'arien', team: 'blue' }, { name: 'Bob', champion: 'bain', team: 'orange' },
  ] }];
  const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
  for (const context of contexts) {
    await context.route('**/api/groups**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === '/api/groups') {
        playerNames = ['Host'];
        return route.fulfill({ json: { code: 'ABCDEFGH', playerNames, creatorToken: 'creator-token' } });
      }
      if (url.pathname.endsWith('/players')) {
        const name = request.postDataJSON().name;
        if (!playerNames.some(value => value.toLowerCase() === name.toLowerCase())) playerNames.push(name);
        return route.fulfill({ json: { playerNames, added: true } });
      }
      if (url.pathname.endsWith('/manage-players')) {
        const { name, action, actorName, creatorToken } = request.postDataJSON();
        if (action === 'remove' && failRemoval) {
          failRemoval = false;
          return route.fulfill({ status: 500, json: { error: 'Removal failed.' } });
        }
        if (creatorToken !== 'creator-token' && !creatorNames.some(value => value.toLowerCase() === actorName.toLowerCase())) {
          return route.fulfill({ status: 403, json: { error: 'Creator access required.' } });
        }
        if (action === 'grant') creatorNames.push(name);
        else {
          playerNames = playerNames.filter(value => value !== name);
          creatorNames = creatorNames.filter(value => value !== name);
        }
        return route.fulfill({ json: { playerNames, creatorNames, isCreator: creatorToken === 'creator-token' || creatorNames.includes(actorName) } });
      }
      const isCreator = request.headers()['x-creator-token'] === 'creator-token' || creatorNames.some(name => name.toLowerCase() === (url.searchParams.get('name') || '').toLowerCase());
      return route.fulfill({ json: { code: 'ABCDEFGH', playerNames, creatorNames, isCreator, games } });
    });
  }
  try {
    const [host, member] = await Promise.all(contexts.map(context => context.newPage()));
    const url = pathToFileURL(path.join(__dirname, '..', 'index.html')).href;
    await host.goto(url);
    await host.fill('#nameInput', 'Host');
    await host.click('#btnRecords');
    await host.click('#toggleCreateGroup');
    await host.click('#createGroup');
    await host.click('#recordsRosterToggle');
    await host.fill('#newGroupPlayerName', 'Alice');
    await host.click('#addGroupPlayerForm button[type=submit]');
    await expect(host.getByRole('button', { name: 'Grant creator access to Alice' })).toBeVisible();
    await member.goto(url);
    await member.fill('#nameInput', 'Alice');
    await member.click('#btnRecords');
    await member.fill('#groupCodeInput', 'ABCDEFGH');
    await member.click('button:has-text("Open group")');
    await member.click('#recordsRosterToggle');
    await expect(member.getByRole('button', { name: 'Remove Host from group' })).toHaveCount(0);
    host.once('dialog', dialog => dialog.accept());
    await host.getByRole('button', { name: 'Grant creator access to Alice' }).click();
    await expect(host.locator('#recordsStatus')).toContainText('Creator access granted');
    await member.click('#refreshRecords');
    await expect(member.getByRole('button', { name: 'Remove Host from group' })).toBeVisible();
    member.once('dialog', dialog => dialog.accept());
    await member.getByRole('button', { name: 'Remove Alice from group' }).click();
    await expect(member.locator('#recordsStatus')).toContainText('Removal failed.');
    await expect(member.locator('#recordsRoster')).toContainText('Alice');
    member.once('dialog', dialog => dialog.accept());
    await member.getByRole('button', { name: 'Remove Alice from group' }).click();
    await expect(member.locator('#recordsRoster')).not.toContainText('Alice');
    await expect(member.getByRole('button', { name: 'Remove Host from group' })).toHaveCount(0);
    await expect(member.locator('#recordsHistory')).toContainText('Alice');
    await member.click('#statsTab');
    await expect(member.locator('#recordsStats')).toContainText('Alice');
    await host.reload();
    await host.click('#btnRecords');
    await host.click('button:has-text("Open group")');
    await host.click('#recordsRosterToggle');
    await expect(host.getByRole('button', { name: 'Remove Host from group' })).toBeVisible();
  } finally {
    await Promise.all(contexts.map(context => context.close()));
  }
});

test('reconnect uses the saved main-menu name', async ({ page }) => {
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Current Name');
  await page.evaluate(() => {
    localStorage.setItem(GoA.RECONNECT_KEY, JSON.stringify({
      code: 'ABCD',
      playerId: 'player-id',
      name: 'Previous Name',
      team: 'blue',
      character: 'hanu',
      timestamp: Date.now(),
    }));
    GoA.updateReconnectButton();
    GoA.joinGame = (code, options) => {
      window.reconnectAttempt = { code, options, name: GoA.myName };
    };
  });

  await page.click('#btnReconnect');
  const attempt = await page.evaluate(() => window.reconnectAttempt);
  expect(attempt).toEqual({ code: 'ABCD', options: { reuseId: true }, name: 'Current Name' });
});