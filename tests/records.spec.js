const { test, expect, webkit, devices } = require('@playwright/test');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

async function pickChampion(row, champion) {
  await row.locator('.records-champion-button').click();
  await row.page().locator(`#championGrid [data-champion="${champion}"]`).click();
}

async function reopenGroup(page) {
  const spectator = await page.locator('#recordsSpectatorNotice').isVisible();
  await page.click('#changeGroup');
  await page.click(spectator && await page.locator('#spectateGroup').isVisible() ? '#spectateGroup' : '#joinGroup');
  await expect(page.locator('#recordsGroup')).toBeVisible();
}

test('upcoming champions are preview-only and open artwork from Game Records Home', async ({ page }) => {
  const upcoming = ['Cordelia', 'Desmond', 'Isaac', 'Jet', 'Kendryck', 'Luthor', 'Quinton', 'Valkra', 'Yin', 'Zeth'];
  await page.route('**/socket.io/socket.io.js', route => route.fulfill({ contentType: 'application/javascript', body: '' }));
  await page.route('**/api/groups**', route => route.fulfill({
    json: { code: 'ABCDEFGH', playerNames: ['Alice'], games: [] },
  }));
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnPlayOnline');
  await page.click('#btnPickChar');
  const onlinePreview = page.locator('#charPickGrid').getByRole('region', { name: 'Coming Soon' });
  await expect(onlinePreview.getByRole('listitem')).toHaveText(upcoming);
  await expect(onlinePreview).toContainText('Expected late 2027 or early 2028');
  await expect(onlinePreview.getByRole('button')).toHaveCount(0);
  const portraits = onlinePreview.locator('img');
  await expect(portraits).toHaveCount(upcoming.length);
  for (const portrait of await portraits.all()) {
    await portrait.scrollIntoViewIfNeeded();
    await expect.poll(() => portrait.evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  }
  await page.locator('#charPickGrid [data-charid="arien"]').click();
  await expect(page.locator('#selectedCharDisplay')).toContainText('Arien');
  await page.click('#btnBackToMode');

  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  const homePreview = page.locator('#recordsHomePanel').getByRole('region', { name: 'Coming Soon' });
  await expect(homePreview.getByRole('button')).toHaveText(upcoming);
  const cordelia = homePreview.getByRole('button', { name: 'Cordelia' });
  await cordelia.press('Enter');
  const artwork = page.getByRole('dialog', { name: 'Cordelia' });
  await expect(artwork).toBeVisible();
  const fullImage = artwork.getByRole('img', { name: 'Full artwork for Cordelia' });
  await expect(fullImage).toHaveAttribute('src', 'avatars_full/Cordelia.jpeg');
  await expect.poll(() => fullImage.evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(artwork).toBeHidden();
  await expect(cordelia).toBeFocused();
  await homePreview.getByRole('button', { name: 'Zeth' }).click();
  const zethArtwork = page.getByRole('dialog', { name: 'Zeth' });
  const zethImage = zethArtwork.getByRole('img');
  await expect(zethImage).toHaveAttribute('src', 'avatars_full/Zeth.png');
  await expect.poll(() => zethImage.evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  await zethArtwork.getByRole('button', { name: 'Close' }).click();
  await expect(zethArtwork).toBeHidden();
  await page.click('#championsTab');
  const statsPreview = page.locator('#recordsChampionStats').getByRole('region', { name: 'Coming Soon' });
  await expect(statsPreview).toBeVisible();
  await expect(statsPreview.getByRole('listitem')).toHaveText(upcoming);
  await expect(statsPreview.getByRole('button')).toHaveCount(0);
  await expect(page.locator('#recordsChampionStatsList')).not.toContainText('Cordelia');
  await page.click('#showGameForm');
  const row = page.locator('.records-player-row').first();
  await row.locator('.records-champion-button').click();
  const recordsPreview = page.locator('#championGrid').getByRole('region', { name: 'Coming Soon' });
  await expect(recordsPreview.getByRole('listitem')).toHaveText(upcoming);
  const search = page.locator('#championSearch');
  await search.fill('cordelia');
  await expect(recordsPreview.getByRole('listitem')).toHaveText(['Cordelia']);
  const icon = recordsPreview.locator('img');
  await expect(icon).toHaveAttribute('src', 'CharacterIcons/Cordelia.png');
  await expect.poll(() => icon.evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  await search.press('Enter');
  await expect(page.locator('#championPicker')).toBeVisible();
  await expect(row.locator('[name=champion]')).toHaveValue('');
  await search.fill('arien');
  await expect(recordsPreview).toHaveCount(0);
  await search.press('Enter');
  await expect(row.locator('[name=champion]')).toHaveValue('arien');
  await expect(page.locator('#historyChampionFilter option[value="cordelia"]')).toHaveCount(0);
});

test('game records loads group changes on entry, not when switching tabs', async ({ page }) => {
  const games = ['26', '29', '27', '28'].map((day, index) => ({
    id: 'game-' + day, createdAt: '2026-06-' + day + 'T12:00:00.000Z', winner: index % 2 ? 'orange' : 'blue', winType: 'kills',
    players: [
      { name: 'Alice', champion: 'arien', team: 'blue' },
      { name: 'Bob', champion: 'bain', team: 'orange' },
    ],
  }));
  await page.route('**/api/groups**', route => {
    if (new URL(route.request().url()).pathname.endsWith('/players')) {
      return route.fulfill({ json: { playerNames: ['Alice'], added: false } });
    }
    return route.fulfill({ json: { code: 'ABCDEFGH', playerNames: ['Alice'], games } });
  });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  await expect(page.locator('.records-tabs').getByRole('tab')).toHaveText(['Home', 'My dashboard', 'Player stats', 'Champion stats', 'Match history', 'Hall of fame']);
  await expect(page.locator('#homeTab')).toHaveAttribute('aria-selected', 'true');
  const home = page.locator('#recordsHomePanel');
  await expect(home).toBeVisible();
  await expect(home.getByRole('heading', { name: 'Group stats' })).toBeVisible();
  await expect(home.locator('#recordsTotalGames')).toHaveText('4');
  await expect(home.locator('#recordsBlueRate')).toHaveText('50%');
  await expect(home.locator('.records-list-heading')).toContainText('LAST 3 MATCHES');
  await expect(home.locator('[data-home-game]')).toHaveCount(3);
  expect(await home.locator('[data-home-game]').evaluateAll(cards => cards.map(card => card.dataset.homeGame))).toEqual(['game-29', 'game-28', 'game-27']);
  await expect(page.locator('#recordsDashboard')).toBeHidden();
  await expect(page.locator('#recordsHistory')).toBeHidden();

  await page.click('#dashboardTab');
  await expect(page.locator('#dashboardPlayer')).toHaveValue('alice');
  await expect(home).toBeHidden();
  await page.click('#homeTab');
  await home.getByRole('button', { name: 'View all matches' }).click();
  await expect(page.locator('#historyTab')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#recordsHistoryResults [data-game-id]')).toHaveCount(4);
  await page.click('#homeTab');
  await home.locator('[data-home-game="game-29"]').getByRole('button', { name: 'Edit game' }).click();
  await expect(page.locator('#gameFormTitle')).toBeVisible();
  await page.click('#cancelGame');

  await expect(page.getByRole('button', { name: 'Refresh', exact: true })).toHaveCount(0);
  games.push({ ...games[0], id: 'new-game' });
  await page.click('#historyTab');
  await expect(page.locator('#recordsHistoryResults [data-game-id]')).toHaveCount(4);
  await reopenGroup(page);
  await expect(page.locator('#historyTab')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#recordsHistory')).toBeVisible();
  await expect(page.locator('#recordsHistoryResults [data-game-id]')).toHaveCount(5);
  await page.click('#recordsHome');
  games.push({ ...games[0], id: 'another-game' });
  await page.goBack();
  await expect(page.locator('#recordsHistoryResults [data-game-id]')).toHaveCount(6);
  await page.click('#recordsHome');
  await page.click('#btnRecords');
  await expect(page.locator('#recordsGroup')).toBeVisible();
  await expect(page.locator('#homeTab')).toHaveAttribute('aria-selected', 'true');
  await expect(home).toBeVisible();
  await expect(home.locator('#recordsTotalGames')).toHaveText('6');
  await page.click('#changeGroup');
  await expect(page.locator('#recordsEntry')).toBeVisible();
  await expect(page.locator('#groupCodeInput')).toHaveValue('ABCDEFGH');
});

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
  await expect(page.getByLabel('Sort players')).toHaveValue('elo');
  const alice = page.locator('#recordsStatsList .records-stat', { hasText: 'Alice' });
  const bob = page.locator('#recordsStatsList .records-stat', { hasText: 'Bob' });
  await expect(alice).toContainText('Placement 2/3');
  await expect(alice).not.toContainText('Elo');
  await expect(alice.locator('.records-league')).toHaveClass(/records-league--unranked/);
  await expect(alice.locator('summary .records-league-badge--unranked')).toBeVisible();
  await page.click('#dashboardTab');
  const dashboard = page.locator('#recordsDashboardContent');
  const rating = dashboard.locator('.records-rating');
  await expect(rating).toHaveText('Rating: Placement 2/3');
  await expect(dashboard.locator('.records-elo-delta, .records-elo-history')).toHaveCount(0);
  await expect(page.getByRole('img', { name: 'Unranked badge' })).toHaveClass(/records-league-badge--unranked/);

  games.unshift(game('c', 3, 'blue'));
  await reopenGroup(page);
  await expect(rating).toHaveText('Rating: Elo 1100');
  await expect(page.getByRole('img', { name: 'Gold badge' })).toHaveClass(/records-league-badge--gold/);
  await expect(dashboard.getByRole('img', { name: 'Starting Elo 1100 after placements' })).toBeVisible();
  await expect(dashboard.locator('.records-elo-delta')).toHaveCount(0);
  await expect(page.locator('#recordsRoster li', { hasText: 'Bob' })).toContainText('Elo 890');
  await page.click('#statsTab');
  await expect(bob).toContainText('Iron');

  games = games.map(game => game.id === 'c' ? { ...game, winner: 'orange' } : game);
  await reopenGroup(page);
  await expect(alice).toContainText('Silver');
  await expect(bob).toContainText('Bronze');
  await expect(page.locator('#recordsRoster li', { hasText: 'Alice' })).toContainText('Elo 1050');
  await expect(page.locator('#recordsRoster li', { hasText: 'Bob' })).toContainText('Elo 950');

  const lineup = [...players, { name: 'Carol', champion: 'cutter', team: 'orange' }];
  games.unshift(game('d', 3, 'orange', lineup));
  await reopenGroup(page);
  await expect(alice).toContainText('Silver');
  await expect(bob).toContainText('Silver');
  await expect(page.locator('#recordsStatsList .records-stat', { hasText: 'Carol' })).toContainText('Placement 1/3');
  await expect(page.locator('#recordsStatsList .records-stat summary strong')).toHaveText(['Alice', 'Bob', 'Carol']);
  const highlighted = page.locator('#recordsStatsList .records-stat--self');
  await page.click('#toggleRecordsFilters');
  for (const sort of ['elo', 'winRate', 'wins', 'games', 'name']) {
    await page.getByLabel('Sort players').selectOption(sort);
    await expect(highlighted.locator('summary strong')).toHaveText(['Alice']);
    await expect(highlighted.getByText('You', { exact: true })).toBeVisible();
  }
  await expect(highlighted.locator('summary')).toHaveCSS('background-color', 'rgba(243, 207, 112, 0.12)');
  games.reverse();
  await reopenGroup(page);
  await expect(alice).toContainText('Silver');
  await expect(page.getByLabel('Sort players')).toHaveValue('elo');
  await page.click('#dashboardTab');
  await expect(rating).toHaveText('Rating: Elo 1011');
  await expect(dashboard.locator('.records-elo-delta')).toHaveText('−39 last game');

  await page.click('#historyTab');
  await page.locator('[data-game-id="a"] [data-edit-game]').click();
  await page.check('[name=winner][value=orange]');
  await page.click('button:has-text("Save game")');
  await page.click('#statsTab');
  await expect(alice).toContainText('Bronze');
  await expect(bob).toContainText('Silver');
  await expect(page.locator('#recordsStatsList .records-stat', { hasText: 'Carol' })).toContainText('Placement 1/3');
  await page.click('#dashboardTab');
  await expect(rating).toHaveText('Rating: Elo 925');

  await page.click('#changeGroup');
  await page.click('#joinGroupForm button');
  await page.click('#statsTab');
  await expect(page.getByLabel('Sort players')).toHaveValue('elo');
  await expect(page.locator('#recordsStatsList .records-stat summary strong')).toHaveText(['Bob', 'Alice', 'Carol']);
});

test('season management confirms rollover, resets Elo, and keeps past dashboards available', async ({ page }) => {
  const players = [
    { name: 'Alice', champion: 'arien', team: 'blue' },
    { name: 'Bob', champion: 'bain', team: 'orange' },
  ];
  const games = Array.from({ length: 3 }, (_, index) => ({
    id: 'legacy-' + index, createdAt: `2026-06-0${index + 1}T12:00:00.000Z`, winner: 'blue', winType: 'kills', players,
  }));
  let state = { currentSeason: 1, canUndoSeasonEnd: false };
  const actions = [];
  await page.route('**/api/groups/ABCDEFGH**', route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    const canManageSeasons = request.headers()['x-creator-token'] === 'test-token';
    if (pathname.endsWith('/players')) return route.fulfill({ json: { playerNames: ['Alice', 'Bob'] } });
    if (pathname.endsWith('/season')) {
      expect(canManageSeasons).toBe(true);
      const { action, expectedSeason } = request.postDataJSON();
      expect(expectedSeason).toBe(state.currentSeason);
      actions.push(action);
      state = { currentSeason: expectedSeason + (action === 'end' ? 1 : -1), canUndoSeasonEnd: action === 'end' };
      return route.fulfill({ json: state });
    }
    return route.fulfill({ json: { code: 'ABCDEFGH', playerNames: ['Alice', 'Bob'], games, ...state, canManageSeasons, isCreator: true } });
  });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroup');
  await expect(page.locator('#recordsSeason')).toHaveText('Season 1');
  await expect(page.locator('#recordsSeasonControls')).toBeHidden();
  await page.evaluate(() => localStorage.setItem('goa_record_creator_ABCDEFGH', 'test-token'));
  await reopenGroup(page);
  await page.locator('#recordsSeasonControls summary').click();
  await page.click('#dashboardTab');
  const rating = page.locator('#recordsDashboardContent .records-rating');
  await expect(rating).toHaveText('Rating: Elo 1100');

  page.once('dialog', dialog => dialog.dismiss());
  await page.click('#endSeason');
  expect(actions).toEqual([]);
  await expect(page.locator('#recordsSeason')).toHaveText('Season 1');
  page.once('dialog', dialog => dialog.accept());
  await page.click('#endSeason');
  await expect(page.locator('#recordsSeason')).toHaveText('Season 2');
  await expect(page.locator('#dashboardSeason')).toHaveValue('2');
  await expect(rating).toHaveText('Rating: Placement 0/3');
  await expect(page.locator('#recordsTotalGames')).toHaveText('3');
  await expect(page.locator('#dashboardPanel-overview .records-mastery-points')).toHaveText('105 points');

  await page.selectOption('#dashboardSeason', '1');
  await expect(rating).toHaveText('Rating: Elo 1100');
  await expect(page.locator('#recordsDashboardContent [data-dashboard-game]')).toHaveCount(3);
  await page.selectOption('#dashboardPlayer', 'bob');
  await expect(rating).toHaveText('Rating: Elo 890');
  await page.selectOption('#dashboardSeason', '2');
  await expect(rating).toHaveText('Rating: Placement 0/3');
  page.once('dialog', dialog => dialog.accept());
  await page.click('#undoSeason');
  await expect(page.locator('#recordsSeason')).toHaveText('Season 1');
  await expect(rating).toHaveText('Rating: Elo 890');
  await expect(page.locator('#undoSeason')).toBeHidden();
  expect(actions).toEqual(['end', 'undo']);

  state = { currentSeason: 2, canUndoSeasonEnd: false };
  games.unshift({ ...games[0], id: 'new-season', season: 2 });
  await reopenGroup(page);
  await expect(page.locator('#dashboardSeason')).toHaveValue('2');
  await expect(rating).toHaveText('Rating: Placement 1/3');
  await expect(page.locator('#recordsDashboardContent [data-dashboard-game]')).toHaveAttribute('data-dashboard-game', 'new-season');
  await page.selectOption('#dashboardSeason', '1');
  await expect(rating).toHaveText('Rating: Elo 890');
  await page.click('#homeTab');
  await page.locator('#recordsSeasonArchive').getByRole('button', { name: 'Leaderboard' }).click();
  await expect(page.locator('#recordsStatsList summary strong')).toHaveText(['Alice', 'Bob']);
  await expect(page.locator('#recordsStatsList .records-league')).toHaveText(['Gold', 'Iron']);
  await expect(page.locator('#recordsStatsList summary small')).toHaveText([/3 wins \/ 3 games/, /0 wins \/ 3 games/]);
});

test('editing the game of the day reorders history and Elo across lineups', async ({ page }) => {
  const alice = { name: 'Alice', champion: 'arien', team: 'blue' };
  const bob = { name: 'Bob', champion: 'bain', team: 'orange' };
  const games = [
    { id: 'win', createdAt: '2026-06-04T18:00:00.000Z', dayNumber: 1, winner: 'blue', winType: 'kills',
      players: [alice, bob] },
    { id: 'loss', createdAt: '2026-06-04T10:00:00.000Z', dayNumber: 2, winner: 'orange', winType: 'kills',
      players: [alice, { name: 'Carol', champion: 'cutter', team: 'orange' }] },
    ...[1, 2, 3].map(day => ({ id: 'placement-' + day, createdAt: `2026-06-0${day}T12:00:00.000Z`,
      winner: 'blue', winType: 'kills', players: [alice, bob] })),
  ];
  await page.route('**/api/groups**', route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    if (pathname.endsWith('/players')) return route.fulfill({ json: { playerNames: ['Alice'] } });
    if (request.method() === 'PUT' && pathname.endsWith('/games/win')) {
      games[0].dayNumber = request.postDataJSON().dayNumber;
      return route.fulfill({ json: games[0] });
    }
    return route.fulfill({ json: { code: 'ABCDEFGH', playerNames: ['Alice'], games } });
  });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  const dates = page.locator('#recordsHistoryResults .records-match time[datetime^="2026-06-04"]');
  await expect(dates).toHaveText([/2nd game of the day/, /1st game of the day/]);
  await page.click('#dashboardTab');
  const rating = page.locator('#recordsDashboardContent .records-rating strong');
  await expect(rating).toHaveText('Elo 1077');
  await page.click('#historyTab');
  await page.locator('[data-game-id="win"] [data-edit-game]').click();
  const number = page.getByRole('spinbutton', { name: 'Game of the day' });
  await expect(number).toHaveValue('1');
  await number.fill('3');
  await page.getByRole('button', { name: 'Save game' }).click();
  await expect(dates).toHaveText([/3rd game of the day/, /2nd game of the day/]);
  await page.click('#dashboardTab');
  await expect(rating).toHaveText('Elo 1083');
});

test('loss protection starts after placements, is spent on a loss, and returns after a ranked win', async ({ page }) => {
  const players = [
    { name: 'Alice', champion: 'arien', team: 'blue' },
    { name: 'Bob', champion: 'bain', team: 'orange' },
  ];
  const games = [1, 2, 3].map(day => ({
    id: String(day), createdAt: `2026-06-0${day}T12:00:00.000Z`,
    winner: 'blue', winType: 'kills', players,
  }));
  await page.route('**/api/groups**', route => {
    if (new URL(route.request().url()).pathname.endsWith('/players')) {
      return route.fulfill({ json: { playerNames: ['Alice', 'Bob'], added: false } });
    }
    return route.fulfill({ json: { code: 'ABCDEFGH', playerNames: ['Alice', 'Bob'], games } });
  });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  await page.click('#dashboardTab');
  const rating = page.locator('#recordsDashboardContent .records-rating strong');
  await expect(rating).toHaveText('Elo 1100');
  await page.selectOption('#dashboardPlayer', 'bob');
  await expect(rating).toHaveText('Elo 890');

  for (const [winner, bobElo, bobChange] of [
    ['blue', 875, '−15'],
    ['blue', 858, '−17'],
    ['orange', 930, '+72'],
    ['blue', 911, '−19'],
    ['blue', 890, '−21'],
  ]) {
    const day = games.length + 1;
    games.push({ id: String(day), createdAt: `2026-06-0${day}T12:00:00.000Z`, winner, winType: 'kills', players });
    await reopenGroup(page);
    await expect(rating).toHaveText('Elo ' + bobElo);
    await expect(page.locator('.records-elo-delta span').first()).toHaveText(bobChange);
  }
});

test('player leagues change at each Elo boundary', async ({ page }) => {
  const colors = {
    Wood: 'rgb(199, 154, 103)', Iron: 'rgb(173, 181, 189)', Bronze: 'rgb(229, 160, 120)',
    Silver: 'rgb(197, 213, 224)', Gold: 'rgb(243, 207, 112)', Diamond: 'rgb(156, 221, 255)',
    Emerald: 'rgb(114, 220, 153)', Master: 'rgb(215, 164, 255)',
  };
  const positions = {
    Wood: '50% 50%', Iron: '50% 50%',
    Bronze: '5.88% 21.63%', Silver: '94.12% 21.63%', Gold: '5.88% 58.29%',
    Diamond: '5.88% 97.95%', Emerald: '94.12% 58.29%', Master: '94.12% 97.95%',
  };
  const cases = [
    { score: 799, league: 'Wood', results: 'LLLLLW' + 'L'.repeat(10) },
    { score: 800, league: 'Iron', results: 'LLW' + 'L'.repeat(10) },
    { score: 899, league: 'Iron', results: 'WWWLLLLL' },
    { score: 900, league: 'Bronze', results: 'LLLLWLL' },
    { score: 999, league: 'Bronze', results: 'WWWWWLLLLW' },
    { score: 1000, league: 'Silver', results: 'LLWWLLW' },
    { score: 1099, league: 'Silver', results: 'LLWWLWWW' },
    { score: 1100, league: 'Gold', results: 'WWW' },
    { score: 1199, league: 'Gold', results: 'WWLLWL' + 'W'.repeat(8) },
    { score: 1200, league: 'Emerald', results: 'WWL' + 'W'.repeat(9) },
    { score: 1299, league: 'Emerald', results: 'LLWWLWLWLWLWWL' + 'W'.repeat(15) },
    { score: 1300, league: 'Diamond', results: 'LLWWLWLWLWL' + 'W'.repeat(18) },
    { score: 1399, league: 'Diamond', results: 'LLWWL' + 'W'.repeat(87) },
    { score: 1400, league: 'Master', results: 'LLWWL' + 'W'.repeat(88) },
  ];
  const games = [];
  cases.forEach(({ score, results }) => {
    for (const result of results) {
      games.push({
        id: String(games.length).padStart(4, '0'),
        createdAt: '2026-06-01T12:00:00.000Z',
        winner: result === 'W' ? 'blue' : 'orange',
        winType: 'kills',
        players: [
          { name: 'P' + score, champion: 'arien', team: 'blue' },
          { name: 'Opponent' + score, champion: 'bain', team: 'orange' },
        ],
      });
    }
  });
  await page.route('**/api/groups**', route => {
    if (new URL(route.request().url()).pathname.endsWith('/players')) {
      return route.fulfill({ json: { playerNames: ['P899'], added: false } });
    }
    return route.fulfill({ json: { code: 'ABCDEFGH', playerNames: ['P899'], games } });
  });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'P899');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  await page.click('#statsTab');
  for (const { score, league } of cases) {
    const row = page.locator('#recordsStatsList .records-stat').filter({ has: page.getByText('P' + score, { exact: true }) });
    const badgeSelector = 'summary .records-league-badge--' + league.toLowerCase();
    const badge = row.locator(badgeSelector);
    await expect(badge).toBeVisible();
    await expect(badge).toHaveCSS('background-position', positions[league]);
    await expect(row.locator(badgeSelector + ' + span > strong')).toHaveText('P' + score);
    await expect(row.locator('summary small')).toContainText(league);
    await expect(row.locator('.records-league')).toHaveClass(new RegExp('records-league--' + league.toLowerCase()));
    await expect(row.locator('.records-league')).toHaveCSS('color', colors[league]);
    await expect(row.locator('summary small')).not.toContainText('Elo');
  }
  await page.click('#dashboardTab');
  for (const { score, league } of cases) {
    await page.selectOption('#dashboardPlayer', 'p' + score);
    await expect(page.locator('#recordsDashboardContent .records-rating')).toHaveText('Rating: Elo ' + score);
    const badge = page.getByRole('img', { name: league + ' badge' });
    await expect(badge).toHaveClass(new RegExp('records-league-badge--' + league.toLowerCase()));
    await expect(badge).toHaveCSS('background-position', positions[league]);
    if (league === 'Wood' || league === 'Iron') await expect(badge).toHaveCSS('background-size', 'auto 170%');
  }
  const imageLoaded = await page.evaluate(() => new Promise(resolve => {
    const image = new Image();
    image.onload = () => resolve(image.naturalWidth === 864 && image.naturalHeight === 1152);
    image.onerror = () => resolve(false);
    image.src = 'EloBadges (2).png';
  }));
  expect(imageLoaded).toBe(true);
  const woodIronLoaded = await page.evaluate(() => Promise.all(['Wood.png', 'Iron.png'].map(src => new Promise(resolve => {
    const image = new Image();
    image.onload = () => resolve(image.naturalWidth === 576 && image.naturalHeight === 864);
    image.onerror = () => resolve(false);
    image.src = src;
  }))).then(results => results.every(Boolean)));
  expect(woodIronLoaded).toBe(true);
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
  await expect(first.locator('[data-team=blue] .records-player-row')).toHaveCount(2);
  await expect(first.locator('[data-team=orange] .records-player-row')).toHaveCount(2);
  await first.click('[data-add-team=blue]');
  await first.click('[data-add-team=orange]');
  await expect(rows).toHaveCount(6);
  await rows.nth(5).getByRole('button', { name: 'Remove player' }).click();
  await rows.nth(2).getByRole('button', { name: 'Remove player' }).click();
  await expect(rows).toHaveCount(4);
  await first.check('[name=winner][value=blue]');
  await first.check('[name=winType][value=end-game-push]');
  await rows.nth(0).locator('[name=player]').fill(' a lice ');
  await pickChampion(rows.nth(0), 'arien');
  await rows.nth(1).locator('[name=player]').fill('Bob');
  await pickChampion(rows.nth(1), 'bain');
  await rows.nth(1).locator('[name=player]').fill('A l i c e');
  await rows.nth(2).locator('[name=player]').fill('Carol');
  await pickChampion(rows.nth(2), 'cutter');
  await rows.nth(3).locator('[name=player]').fill('Diane');
  await pickChampion(rows.nth(3), 'brynn');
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
  await first.click('#historyTab');
  await first.click('#toggleRecordsFilters');
  await first.fill('#historyPlayerFilter', 'missing');
  await expect(first.locator('#recordsHistory')).toContainText('No matching games');
  await first.click('#clearHistoryFilters');
  await expect(first.locator('#recordsHistory')).toContainText('End game push victory');
  await first.fill('#historyPlayerFilter', 'Alice');
  await first.selectOption('#historyChampionFilter', 'cutter');
  await first.selectOption('#historyWinTypeFilter', 'end-game-push');
  await first.selectOption('#historyWinnerFilter', 'blue');
  await expect(first.locator('#recordsHistoryResults .records-match')).toHaveCount(1);
  await expect(first.locator('#recordsHistoryResults .records-match-team.blue')).toHaveClass(/winner/);
  await expect(first.locator('#recordsHistoryResults .records-match-team.blue .records-match-winner')).toHaveText('Winner');
  await expect(first.locator('#recordsHistoryResults .records-match-team.orange')).not.toHaveClass(/winner/);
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
  await second.check('[name=winner][value=orange]');
  await second.check('[name=winType][value=kills]');
  const secondRows = second.locator('.records-player-row');
  await expect(secondRows).toHaveCount(4);
  await second.click('#copyLastLineup');
  await expect(secondRows.nth(0).locator('[name=player]')).toHaveValue('Alice');
  await expect(secondRows.nth(1).locator('[name=player]')).toHaveValue('Bob');
  await expect(secondRows.nth(2).locator('[name=player]')).toHaveValue('Carol');
  await expect(secondRows.nth(3).locator('[name=player]')).toHaveValue('Diane');
  await pickChampion(secondRows.nth(1), 'brogan');
  await second.click('button:has-text("Save game")');
  await expect(second.locator('#recordsStats')).toContainText('50%');
  await second.click('#toggleRecordsFilters');
  await second.selectOption('#playerStatsSort', 'name');
  await expect(second.locator('#recordsStatsList .records-stat summary strong').first()).toHaveText('Alice');
  await second.click('#championsTab');
  await second.selectOption('#championStatsSort', 'name');
  await expect(second.locator('#recordsChampionStatsList .records-champion-total strong').first()).toHaveText('Arien');
  await second.click('#statsTab');
  await reopenGroup(first);
  await expect(first.locator('#recordsHistory')).toContainText('Kills victory');
  await first.click('#statsTab');
  await expect(first.locator('#recordsStats')).toContainText('1 wins / 2 games');
  await first.locator('summary', { hasText: 'Alice' }).click();
  await expect(first.locator('.records-stat', { hasText: 'Alice' }).locator('.records-champion-stats')).toContainText('50%');
  await first.click('#historyTab');
  await first.getByRole('button', { name: 'Edit game' }).first().click();
  await expect(first.locator('#gameFormTitle')).toHaveText('Edit game');
  await expect(first.locator('[name=winner][value=orange]')).toBeChecked();
  await expect(first.locator('.records-player-row').nth(1).locator('[name=champion]')).toHaveValue('brogan');
  await first.check('[name=winner][value=blue]');
  await first.click('button:has-text("Save game")');
  await expect(first.locator('#recordsStatus')).toContainText('Edit failed.');
  await expect(first.locator('[name=winner][value=blue]')).toBeChecked();
  expect(games[0].winner).toBe('orange');
  await first.click('button:has-text("Save game")');
  await expect(first.locator('#recordsHistory')).toContainText('Kills victory');
  expect(games).toHaveLength(2);
  expect(games[0].winner).toBe('blue');
  await reopenGroup(second);
  await expect(second.locator('#recordsStats')).toContainText('2 wins / 2 games');
  await second.locator('summary', { hasText: 'Alice' }).click();
  await expect(second.locator('.records-stat', { hasText: 'Alice' }).locator('.records-champion-stats')).toContainText('100%');
  await second.click('#showGameForm');
  await expect(second.locator('#gameFormTitle')).toHaveText('Record a game');
  await expect(second.locator('[name=winner]:checked')).toHaveCount(0);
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
  const championImage = dashboard.locator('.records-dashboard-champion img');
  await expect(championImage).toHaveAttribute('src', 'CharacterIcons/Arien.webp');
  await expect(championImage).toHaveAttribute('alt', 'Arien');
  await expect(championImage).toBeVisible();
  await expect.poll(() => championImage.evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
  const backdrop = dashboard.locator('.records-dashboard-backdrop');
  await expect(backdrop).toHaveAttribute('src', 'avatars_full/arien.webp');
  await expect(backdrop).toHaveAttribute('alt', '');
  await expect(backdrop).toHaveCSS('opacity', '0.16');
  await expect.poll(() => backdrop.evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
  await dashboard.getByRole('tab', { name: 'Champions' }).click();
  const arien = dashboard.getByRole('tabpanel', { name: 'Champions' }).locator('.records-champion-total', { hasText: 'Arien' });
  await expect(arien).toContainText('3 wins / 4 games');
  await expect(arien).toContainText('75%');
  await dashboard.getByRole('tab', { name: 'Players' }).click();
  await expect(dashboard.locator('.records-dashboard-row', { hasText: 'Bob' })).toContainText('3 wins / 6 games (50%)');
  await expect(dashboard.locator('.records-stat', { hasText: 'Carol' })).toContainText('6 games · 3 wins · 3 losses');
  await expect(dashboard.locator('.records-stat', { hasText: 'Carol' })).toContainText('50%');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await dashboard.getByRole('tab', { name: 'Overview' }).click();
  await expect(dashboard.locator('[data-dashboard-game]:visible')).toHaveCount(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.selectOption('#dashboardPlayer', 'bob');
  await expect(championImage).toHaveAttribute('src', 'CharacterIcons/Bain.webp');
  await expect(backdrop).toHaveAttribute('src', 'avatars_full/bain.webp');
  await expect(dashboard.locator('.records-summary-card strong')).toHaveText(['6', '3', '50%', '2 losses']);
  await expect(dashboard).toContainText('No teammates yet.');
  games = games.map((game, index) => index === 0 ? { ...game, winner: 'orange' } : game);
  await reopenGroup(page);
  await expect(page.locator('#dashboardPlayer')).toHaveValue('bob');
  await expect(dashboard.locator('.records-summary-card strong')).toHaveText(['6', '4', '67%', '1 win']);

  await page.click('#historyTab');
  await expect(page.locator('#historyPlayerFilter')).toBeHidden();
  await page.click('#toggleRecordsFilters');
  await page.fill('#historyPlayerFilter', 'not found');
  await expect(page.locator('#toggleRecordsFilters')).toHaveText('Filters (1)');
  await expect(page.locator('#recordsHistory')).toContainText('No matching games');
  await page.click('#dashboardTab');
  await dashboard.getByRole('button', { name: 'Load more' }).click();
  await expect(dashboard.locator('[data-dashboard-game]:visible')).toHaveCount(6);
  await dashboard.locator('[data-dashboard-game="game-5"]').click();
  await expect(page.locator('#historyTab')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#historyPlayerFilter')).toHaveValue('');
  await expect(page.locator('.records-match[data-game-id="game-5"]')).toBeFocused();

  await page.selectOption('#historyWinnerFilter', 'blue');
  await page.click('#dashboardTab');
  games = games.map((game, index) => index === 0 ? {
    ...game, players: game.players.map(player => player.team === 'blue' && player.champion === 'arien' ? { ...player, champion: 'brogan' } : player),
  } : game);
  await reopenGroup(page);
  await page.selectOption('#dashboardPlayer', 'alice');
  await expect(championImage).toHaveAttribute('src', 'CharacterIcons/Arien.webp');
  games = games.map((game, index) => index === 1 ? {
    ...game, players: game.players.map(player => player.team === 'blue' && player.champion === 'arien' ? { ...player, champion: 'brogan' } : player),
  } : game);
  await reopenGroup(page);
  await expect(championImage).toHaveAttribute('src', 'CharacterIcons/Brogan.webp');
  await expect(backdrop).toHaveAttribute('src', 'avatars_full/brogan.webp');
  await page.selectOption('#dashboardPlayer', '');
  await expect(championImage).toHaveCount(0);
  await expect(dashboard).toContainText('Select a recorded player');
  games = [];
  await reopenGroup(page);
  await expect(dashboard).toContainText('No player games yet');
});

test('dashboard champion mastery earns points from wins and losses across seasons', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const makeGame = (champion, index, winner = 'blue') => ({
    id: champion + '-' + index,
    season: Math.abs(index % 2) + 1,
    createdAt: new Date(Date.now() - (140 - index) * 86400000).toISOString(),
    winner,
    winType: 'kills',
    players: [
      { name: index % 2 ? 'AL ICE' : 'Alice', champion, team: 'blue' },
      { name: 'Bob', champion: 'brynn', team: 'orange' },
    ],
  });
  const games = [['arien', 12], ['bain', 9], ['brogan', 6], ['cutter', 4], ['dodger', 1]]
    .flatMap(([champion, count]) => Array.from({ length: count }, (_, index) => makeGame(champion, index)));
  games.push(makeGame('dodger', -1, 'orange'), makeGame('dodger', 1, 'orange'), makeGame('emmit', 0, 'orange'));
  await page.route('**/api/groups**', route => route.fulfill({
    json: { code: 'ABCDEFGH', playerNames: ['Alice'], currentSeason: 3, games: games.slice().reverse() },
  }));
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  await page.click('#dashboardTab');

  const dashboard = page.locator('#recordsDashboardContent');
  const overview = dashboard.getByRole('tabpanel', { name: 'Overview' });
  const pool = dashboard.getByRole('tabpanel', { name: 'Champions' });
  const row = name => pool.locator('.records-mastery-row').filter({ has: page.getByText(name, { exact: true }) });
  const points = name => row(name).locator('.records-mastery-display .records-mastery-points');
  await expect(page.getByRole('heading', { name: 'No games for this player in Season 3' })).toBeVisible();
  await expect(overview.locator('.records-mastery-row strong')).toHaveText('Arien');
  await expect(overview.locator('.records-mastery-display .records-mastery-points')).toHaveText('585 points');
  await dashboard.getByRole('tab', { name: 'Champions' }).click();
  await expect(pool).toContainText('Wins add 30 points, plus 5 for each consecutive win on that champion (up to +25); a loss adds 15 points.');
  await expect(row('Arien')).toContainText('Level IV');
  await expect(points('Arien')).toHaveText('585 points');
  await pool.getByRole('button', { name: 'Load more' }).click();
  for (const [name, level, score] of [['Bain', 'IV', 420], ['Brogan', 'III', 255], ['Cutter', 'II', 150], ['Dodger', 'I', 60], ['Emmitt', 'I', 15]]) {
    await expect(points(name)).toHaveText(score + (score === 1 ? ' point' : ' points'));
    await expect(row(name).locator('.records-mastery-badge--' + level)).toBeVisible();
  }
  await expect(points('Brynn')).toHaveText('0 points');
  const unplayedBadge = row('Brynn').locator('.records-mastery-badge--unplayed');
  await expect(unplayedBadge).toBeVisible();
  await expect(unplayedBadge).toHaveCSS('background-image', /NoMastery\.png/);
  await page.selectOption('#dashboardSeason', '1');
  await page.selectOption('#dashboardRange', 'month');
  await expect(page.getByRole('heading', { name: 'No games in this period' })).toBeVisible();
  await expect(points('Arien')).toBeVisible();
  await expect(points('Arien')).toHaveText('585 points');

  games.push(makeGame('arien', 12));
  await reopenGroup(page);
  await expect(points('Arien')).toHaveText('640 points');
  const badge = row('Arien').locator('.records-mastery-badge--V');
  await expect(badge).toBeVisible();
  const badgeBox = await badge.boundingBox();
  expect((await points('Arien').boundingBox()).y).toBeGreaterThanOrEqual(badgeBox.y + badgeBox.height);
  expect(await badge.evaluate(async element => {
    const image = new Image();
    image.src = getComputedStyle(element).backgroundImage.slice(5, -2);
    await image.decode();
    return image.naturalWidth;
  })).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  games.push(makeGame('arien', 13, 'orange'));
  await reopenGroup(page);
  await expect(points('Arien')).toHaveText('655 points');
  await expect(badge).toBeVisible();
  await dashboard.getByRole('tab', { name: 'Challenges' }).click();
  await expect(dashboard.locator('[data-challenge="dedicated"]')).toHaveClass(/is-unlocked/);
  await dashboard.getByRole('tab', { name: 'Champions' }).click();
  games.push(makeGame('arien', 14));
  await reopenGroup(page);
  await expect(points('Arien')).toHaveText('685 points');
  for (let index = 15; index <= 21; index++) games.push(makeGame('arien', index));
  await reopenGroup(page);
  await expect(points('Arien')).toHaveText('999+ points');
  await expect(points('Arien')).toHaveAttribute('title', '1020 points');
  games.push(makeGame('arien', 22, 'orange'));
  await reopenGroup(page);
  await expect(points('Arien')).toHaveAttribute('title', '1035 points');
  await dashboard.getByRole('tab', { name: 'Challenges' }).click();
  await expect(dashboard.locator('[data-challenge="max-mastery"]')).toHaveClass(/is-unlocked/);
  await dashboard.getByRole('tab', { name: 'Champions' }).click();
  await page.selectOption('#dashboardPlayer', 'bob');
  await expect(points('Brynn')).toHaveText('765 points');
  await expect(points('Arien')).toHaveText('0 points');
  await dashboard.getByRole('tab', { name: 'Overview' }).click();
  await expect(overview.locator('.records-mastery-row strong')).toHaveText('Brynn');
});

test('highest champion mastery breaks point ties by wins, win rate, then most recent game', async ({ page }) => {
  let games = [];
  const setGames = results => {
    games = results.map(([champion, winner], index) => ({
      id: 'tie-' + index, createdAt: new Date(Date.UTC(2026, 5, 1 + index, 12)).toISOString(), winner, winType: 'kills',
      players: [{ name: 'Alice', champion, team: 'blue' }, { name: 'Bob', champion: 'brynn', team: 'orange' }],
    }));
  };
  await page.route('**/api/groups**', route => route.fulfill({ json: { code: 'ABCDEFGH', playerNames: ['Alice'], currentSeason: 1, games } }));
  setGames([['bain', 'blue'], ['arien', 'orange'], ['arien', 'orange']]);
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  await page.click('#dashboardTab');
  const top = page.locator('#dashboardPanel-overview .records-mastery-row');
  await expect(top.locator('strong')).toHaveText('Bain');
  await expect(top.locator('.records-mastery-points')).toHaveText('30 points');

  setGames([...['blue', 'orange', 'blue', 'orange', 'blue'].map(winner => ['arien', winner]),
    ...['blue', 'blue', 'blue', 'orange'].map(winner => ['bain', winner])]);
  await reopenGroup(page);
  await expect(top.locator('strong')).toHaveText('Bain');
  await expect(top.locator('.records-mastery-points')).toHaveText('120 points');

  setGames([['bain', 'blue'], ['arien', 'blue']]);
  await reopenGroup(page);
  await expect(top.locator('strong')).toHaveText('Arien');
  setGames([['arien', 'blue'], ['bain', 'blue']]);
  await reopenGroup(page);
  await expect(top.locator('strong')).toHaveText('Bain');
});

test('dashboard ranks teammates by shared games, wins and losses within the selected filters', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const day = 24 * 60 * 60 * 1000;
  const games = Array.from({ length: 12 }, (_, index) => ({
    id: 'game-' + index,
    season: 2,
    createdAt: new Date(Date.now() - (index < 8 ? index + 1 : 40 + index) * day).toISOString(),
    winner: index < 4 || index >= 10 ? 'blue' : 'orange',
    winType: 'kills',
    players: [
      { name: 'Alice', champion: 'arien', team: 'blue' },
      { name: index < 6 ? (index === 0 ? 'CA ROL' : 'Carol') : index < 10 ? 'Dana' : index === 10 ? 'Eve' : 'Frank', champion: 'cutter', team: 'blue' },
      { name: 'Bob', champion: 'bain', team: 'orange' },
    ],
  }));
  games.push({
    id: 'previous-season', season: 1, createdAt: new Date().toISOString(), winner: 'orange', winType: 'kills',
    players: [
      { name: 'Alice', champion: 'arien', team: 'blue' },
      { name: 'Frank', champion: 'cutter', team: 'blue' },
      { name: 'Carol', champion: 'bain', team: 'orange' },
    ],
  });
  await page.route('**/api/groups**', route => route.fulfill({ json: { code: 'ABCDEFGH', playerNames: ['Alice'], currentSeason: 2, games } }));
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  await page.click('#dashboardTab');

  await page.locator('#recordsDashboardContent').getByRole('tab', { name: 'Players' }).click();
  const teammates = page.locator('#recordsDashboardContent details').filter({ has: page.locator('summary', { hasText: 'Teammates' }) });
  const rows = teammates.locator('.records-stat:visible');
  await expect(rows.locator('strong')).toHaveText(['CA ROL', 'Dana', 'Eve']);
  await expect(rows.nth(0)).toContainText('6 games · 4 wins · 2 losses');
  await expect(rows.nth(0)).toContainText('67%');
  await expect(rows.nth(1)).toContainText('4 games · 0 wins · 4 losses');
  await expect(rows.nth(1)).toContainText('0%');
  await teammates.getByRole('button', { name: 'Load more' }).click();
  await expect(rows.locator('strong')).toHaveText(['CA ROL', 'Dana', 'Eve', 'Frank']);
  await expect(teammates).not.toContainText('Bob');
  await teammates.getByRole('button', { name: 'Show less' }).click();
  await expect(rows).toHaveCount(3);

  await teammates.getByLabel('Sort teammates').selectOption('losses');
  await expect(rows.locator('strong')).toHaveText(['Dana', 'CA ROL', 'Eve']);
  await teammates.getByLabel('Sort teammates').selectOption('wins');
  await expect(rows.locator('strong')).toHaveText(['CA ROL', 'Eve', 'Frank']);
  await expect(rows.nth(1)).toContainText('1 game · 1 win · 0 losses');
  await expect(rows.nth(1)).toContainText('100%');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.selectOption('#dashboardRange', 'month');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('2 games · 0 wins · 2 losses');
  await page.selectOption('#dashboardRange', 'recent');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('4 games · 0 wins · 4 losses');
  await page.selectOption('#dashboardRange', 'all');
  await page.selectOption('#dashboardSeason', '1');
  await expect(rows.locator('strong')).toHaveText(['Frank']);
  await expect(rows.first()).toContainText('1 game · 0 wins · 1 loss');
  await page.selectOption('#dashboardPlayer', 'carol');
  await expect(teammates).toContainText('No teammates yet.');
});

test('dashboard ranks roles from the selected player and filtered champion games', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const date = daysAgo => new Date(Date.now() - daysAgo * 86400000).toISOString();
  const games = Array.from({ length: 12 }, (_, index) => ({
    id: 'current-' + index, season: 2, createdAt: date(index < 2 ? index : 40 + index), winner: 'blue', winType: 'kills',
    players: [
      { name: index === 0 ? 'AL ICE' : 'Alice', champion: index < 2 ? 'emmit' : 'arien', team: 'blue' },
      { name: 'Bob', champion: 'trinkets', team: 'orange' },
    ],
  }));
  games.push({
    id: 'previous', season: 1, createdAt: date(100), winner: 'blue', winType: 'kills',
    players: [{ name: 'Alice', champion: 'sabina', team: 'blue' }, { name: 'Bob', champion: 'bain', team: 'orange' }],
  }, {
    id: 'unknown', season: 2, createdAt: date(1), winner: 'blue', winType: 'kills',
    players: [{ name: 'Carol', champion: 'unknown', team: 'blue' }, { name: 'Bob', champion: 'trinkets', team: 'orange' }],
  });
  await page.route('**/api/groups**', route => route.fulfill({ json: { code: 'ABCDEFGH', playerNames: ['Alice'], currentSeason: 2, games } }));
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  await page.click('#dashboardTab');

  const roles = page.locator('.records-dashboard-roles');
  const icons = roles.locator('img');
  await expect.poll(() => icons.evaluateAll(images => images.map(image => image.alt))).toEqual(['Disabler', 'Durable', 'Pusher']);
  await expect(roles.locator('li span')).toHaveText(['12 games', '12 games', '10 games']);
  await expect(icons.first()).toHaveAttribute('src', 'RoleIcons/Disabler.png');
  await expect.poll(() => icons.first().evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);

  await page.selectOption('#dashboardRange', 'recent');
  await expect(roles.locator('li span')).toHaveText(['10 games', '10 games', '8 games']);
  await page.selectOption('#dashboardRange', 'month');
  await expect.poll(() => icons.evaluateAll(images => images.map(image => image.alt))).toEqual(['Disabler', 'Durable', 'Melee']);
  await expect(roles.locator('li span')).toHaveText(['2 games', '2 games', '2 games']);
  await page.selectOption('#dashboardRange', 'all');
  await page.selectOption('#dashboardSeason', '1');
  await expect.poll(() => icons.evaluateAll(images => images.map(image => image.alt))).toEqual(['Pusher', 'Tactician']);
  await expect(roles.locator('li span')).toHaveText(['1 game', '1 game']);
  await page.selectOption('#dashboardSeason', '2');
  await page.selectOption('#dashboardPlayer', 'bob');
  await expect.poll(() => icons.evaluateAll(images => images.map(image => image.alt))).toEqual(['Damager', 'Pusher', 'Sniper']);
  await expect(roles.locator('li span')).toHaveText(['13 games', '13 games', '13 games']);
  await page.selectOption('#dashboardPlayer', 'carol');
  await expect(roles).toContainText('No roles available for these champions.');
  await expect(icons).toHaveCount(0);
  games[0].players[0].champion = 'sabina';
  await reopenGroup(page);
  await page.selectOption('#dashboardPlayer', 'alice');
  await expect.poll(() => icons.evaluateAll(images => images.map(image => image.alt))).toEqual(['Disabler', 'Durable', 'Pusher']);
  await expect(roles.locator('li span')).toHaveText(['11 games', '11 games', '11 games']);
  games.push(...['sabina', 'sabina', 'sabina', 'trinkets'].map((champion, index) => ({
    id: 'weighted-' + index, season: 1, createdAt: date(100), winner: 'blue', winType: 'kills',
    players: [{ name: 'Alice', champion, team: 'blue' }, { name: 'Bob', champion: 'bain', team: 'orange' }],
  })));
  await reopenGroup(page);
  await page.selectOption('#dashboardSeason', '1');
  await expect.poll(() => icons.evaluateAll(images => images.map(image => image.alt))).toEqual(['Pusher', 'Tactician', 'Damager']);
  await expect(roles.locator('li span')).toHaveText(['5 games', '4 games', '1 game']);
  games.push({
    id: 'weighted-tie', season: 1, createdAt: date(100), winner: 'blue', winType: 'kills',
    players: [{ name: 'Alice', champion: 'trinkets', team: 'blue' }, { name: 'Bob', champion: 'bain', team: 'orange' }],
  });
  await reopenGroup(page);
  await expect.poll(() => icons.evaluateAll(images => images.map(image => image.alt))).toEqual(['Pusher', 'Damager', 'Sniper']);
  await expect(roles.locator('li span')).toHaveText(['6 games', '2 games', '2 games']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('dashboard challenges unlock from all recorded games and ignore dashboard filters', async ({ page }) => {
  const at = (day, hour = 12) => {
    const date = new Date(Date.now() - (300 - day) * 86400000);
    date.setUTCHours(hour, 0, 0, 0);
    return date.toISOString();
  };
  const game = (id, season, day, winner, blue, orange, hour) => ({
    id, season, createdAt: at(day, hour), winner, winType: 'kills',
    players: [...blue.map(([name, champion]) => ({ name, champion, team: 'blue' })), ...orange.map(([name, champion]) => ({ name, champion, team: 'orange' }))],
  });
  const games = [
    ...[1, 2, 3].map(day => game('bob-' + day, 1, day, 'blue', [['Bob', 'brynn']], [['Dave', 'cutter']])),
    ...[4, 5, 6].map(day => game('loss-' + day, 1, day, 'orange', [['Alice', 'bain']], [['Dave', 'cutter']])),
    game('giant', 1, 7, 'blue', [['Alice', 'bain']], [['Bob', 'brynn']]),
    ...[[20, 10], [20, 14], [21], [22], [23]].map(([day, hour], index) =>
      game('streak-' + index, 2, day, 'blue', [['Alice', 'arien']], [['Carl', 'brogan']], hour)),
    ...Array.from({ length: 10 }, (_, index) =>
      game('erin-' + index, 2, 40 + index, 'blue', [['Erin', index % 2 ? 'bain' : 'arien']], [['Carl', 'brogan']])),
    ...['arien', 'arien', 'bain', 'arien', 'arien'].map((champion, index) =>
      game('erin-mixed-' + index, 2, 50 + index, index === 1 ? 'orange' : 'blue', [['Erin', champion]], [['Carl', 'brogan']])),
  ];
  await page.route('**/api/groups**', route => route.fulfill({ json: { code: 'ABCDEFGH', playerNames: ['Alice'], currentSeason: 2, games } }));
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  await page.click('#dashboardTab');

  const dashboard = page.locator('#recordsDashboardContent');
  await dashboard.getByRole('tab', { name: 'Challenges' }).click();
  const panel = dashboard.getByRole('tabpanel', { name: 'Challenges' });
  const card = id => panel.locator('[data-challenge="' + id + '"]');
  for (const id of ['giant-slayer', 'comeback-kid', 'placement-pro', 'climber-gold', 'on-fire-3', 'comfort-pick', 'executioner', 'nemesis', 'marathon', 'perfect-day']) {
    await expect(card(id)).toHaveClass(/is-unlocked/);
    await expect(card(id).locator('.records-challenge-status')).toContainText('Unlocked');
  }
  await expect(card('giant-slayer').getByRole('img')).toHaveAttribute('aria-label', 'Giant slayer badge');
  await expect(panel.locator('.records-challenge').first()).toHaveAttribute('data-challenge', 'comfort-pick');
  await expect(card('climber-diamond')).not.toHaveClass(/is-unlocked/);
  await expect(card('climber-diamond').locator('.records-challenge-status')).toHaveText(/^Peak Elo 11\d\d \/ 1300$/);
  await expect(card('climber-diamond').getByRole('img')).toHaveAttribute('aria-label', 'Climber: Diamond badge (locked)');
  await expect(card('siege-master').locator('.records-challenge-status')).toHaveText('0 / 5');
  await expect(card('on-fire-1')).toHaveClass(/is-unlocked/);
  await expect(card('dedicated').locator('.records-challenge-status')).toHaveText('200 / 625 points');
  await expect(panel.getByRole('heading', { level: 4 })).toHaveText([
    'Champion mastery', 'Roles', 'Role mastery', 'Win types', 'Streaks and consistency', 'Elo and seasons', 'Teammates and rivals', 'Bad luck',
  ]);
  const roleMastery = panel.getByRole('heading', { name: 'Role mastery', exact: true }).locator('+ ul');
  await expect(roleMastery.locator('progress')).toHaveCount(10);
  await expect(panel.locator('.records-challenge progress')).toHaveCount(56);
  const bar = id => card(id).locator('progress').evaluate(element => [element.value, element.max]);
  expect(await bar('dedicated')).toEqual([200, 625]);
  expect(await bar('giant-slayer')).toEqual([1, 1]);
  expect(await bar('triple-threat')).toEqual([1, 3]);
  const [elo, eloMax] = await bar('climber-diamond');
  expect(eloMax).toBe(500);
  expect(elo).toBeGreaterThan(300);
  expect(elo).toBeLessThan(400);
  const summary = await panel.locator('.records-dashboard-hint').textContent();
  expect(summary).toMatch(/ of 56 unlocked/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.selectOption('#dashboardSeason', '1');
  await page.selectOption('#dashboardRange', 'month');
  await expect(panel.locator('.records-dashboard-hint')).toHaveText(summary);
  await expect(card('placement-pro')).toHaveClass(/is-unlocked/);
  await expect(card('mastery-tactician').locator('.records-challenge-status')).toHaveText('6 / 12 wins');
  expect(await bar('mastery-durable')).toEqual([6, 12]);
  expect(await bar('mastery-melee')).toEqual([0, 12]);
  expect(await bar('support-main')).toEqual([4, 5]);

  await page.selectOption('#dashboardPlayer', 'erin');
  await expect(card('comfort-pick')).not.toHaveClass(/is-unlocked/);
  await expect(card('comfort-pick').locator('.records-challenge-status')).toHaveText('2 / 5');
  await expect(card('on-fire-3')).toHaveClass(/is-unlocked/);
  await expect(card('mastery-tactician').locator('time')).toHaveAttribute('datetime', at(52));
  expect(await bar('mastery-tactician')).toEqual([12, 12]);
  const masteryArt = card('mastery-tactician').getByRole('img', { name: 'Tactician mastery badge' }).locator('i');
  const artPath = await masteryArt.evaluate(async badge => {
    const image = new Image();
    image.src = getComputedStyle(badge).backgroundImage.slice(5, -2);
    await image.decode();
    return new URL(image.src).pathname;
  });
  expect(artPath).toMatch(/\/Images\/masteryAchievements\/AchievmentMastery\.png$/);
});

test('bad luck challenges use full sessions, season placements, and matchup-specific streaks', async ({ page }) => {
  const game = (name, index, champion, { day = 3, season = 1, won = false, winType = 'kills', opponent = 'Dave' } = {}) => ({
    id: `${name}-${index}`, season, createdAt: `2026-06-0${day}T12:0${index}:00.000Z`, winner: won ? 'blue' : 'orange', winType,
    players: [{ name, champion, team: 'blue' }, { name: opponent, champion: 'cutter', team: 'orange' }],
  });
  const alice = [
    game('Alice', 0, 'bain', { day: 1 }),
    game('Alice', 1, 'bain', { day: 1, opponent: 'Carl', winType: 'push' }),
    game('Alice', 2, 'arien', { day: 1, winType: 'end-game-push' }),
    game('Alice', 3, 'bain', { day: 2, season: 2, opponent: 'Carl' }),
    game('Alice', 4, 'arien', { day: 2, season: 2, opponent: 'Frank' }),
    game('Alice', 5, 'arien', { day: 2, season: 2, opponent: 'Frank' }),
    game('Alice', 6, 'arien', { day: 2, season: 2 }),
    game('Alice', 7, 'bain', { day: 2, season: 2, won: true }),
  ];
  const erin = Array.from({ length: 5 }, (_, index) => game('Erin', index, 'bain', {
    won: index === 2, winType: ['kills', 'end-game-push', 'push'][index % 3],
  }));
  await page.route('**/api/groups**', route => route.fulfill({
    json: { code: 'ABCDEFGH', playerNames: ['Alice', 'Erin'], currentSeason: 2, games: [...alice, ...erin].reverse() },
  }));
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  await page.click('#dashboardTab');
  await page.locator('#recordsDashboardContent').getByRole('tab', { name: 'Challenges' }).click();

  const badges = page.getByRole('heading', { name: 'Bad luck', exact: true }).locator('+ ul');
  const card = id => badges.locator(`[data-challenge="${id}"]`);
  for (const [id, index] of [
    ['character-building-1', 2], ['character-building-2', 4], ['character-building-3', 6],
    ['should-have-gone-home', 2], ['how-many-ways', 2], ['placement-purgatory', 2],
    ['not-you-again', 6], ['redemption-arc', 7],
  ]) {
    await expect(card(id).locator('time')).toHaveAttribute('datetime', alice[index].createdAt);
  }
  const tierArt = [];
  for (const tier of [1, 2, 3]) {
    tierArt.push(await card('character-building-' + tier).getByRole('img').locator('i').evaluate(async badge => {
      const style = getComputedStyle(badge);
      const image = new Image();
      image.src = style.backgroundImage.slice(5, -2);
      await image.decode();
      return { path: new URL(image.src).pathname, position: parseFloat(style.backgroundPositionX), width: badge.clientWidth };
    }));
  }
  expect(tierArt.every(art => art.path.endsWith('/CharacterBuilding%20Worse.png') && art.width > 60)).toBe(true);
  expect(tierArt[0].position).toBeGreaterThan(tierArt[1].position);
  expect(tierArt[1].position).toBeGreaterThan(tierArt[2].position);
  const sprite = await card('redemption-arc').getByRole('img').locator('i').evaluate(async badge => {
    const image = new Image();
    image.src = getComputedStyle(badge).backgroundImage.slice(5, -2);
    await image.decode();
    return new URL(image.src).pathname;
  });
  expect(sprite).toMatch(/\/ShameBadges\.png$/);

  await page.selectOption('#dashboardPlayer', 'erin');
  await expect(badges.locator('.is-unlocked')).toHaveCount(0);
  await expect(card('not-you-again').locator('progress')).toHaveJSProperty('value', 2);
  await expect(card('how-many-ways').locator('progress')).toHaveJSProperty('value', 2);
});

test('dashboard sections collapse and list previews expand independently within a season', async ({ page }) => {
  const games = ['arien', 'bain', 'brogan', 'cutter', 'arien'].map((champion, index) => ({
    id: 'game-' + index,
    season: index === 4 ? 2 : 1,
    createdAt: '2026-06-0' + (index + 1) + 'T12:00:00.000Z',
    winner: 'blue',
    winType: 'kills',
    players: [
      { name: 'Alice', champion, team: 'blue' },
      { name: 'Rival ' + (index + 1), champion: 'arien', team: 'orange' },
    ],
  }));
  await page.route('**/api/groups**', route => route.fulfill({ json: { code: 'ABCDEFGH', playerNames: ['Alice'], currentSeason: 2, games } }));
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  await page.click('#dashboardTab');

  const dashboard = page.locator('#recordsDashboardContent');
  const views = dashboard.getByRole('tab');
  const sectionTitles = dashboard.locator('.records-dashboard-panel .records-dashboard-section:visible > summary h3');
  await expect(views).toHaveText(['Overview', 'Champions', 'Players', 'Trends', 'Challenges']);
  await expect(views.first()).toHaveAttribute('aria-selected', 'true');
  await expect(dashboard.locator('.records-summary-card')).toHaveCount(4);
  await expect(sectionTitles).toHaveText(['Highest champion mastery', 'Recent form', 'Recent games']);
  await views.first().focus();
  await page.keyboard.press('ArrowRight');
  await expect(views.nth(1)).toBeFocused();
  await expect(sectionTitles).toHaveText(['Champion pool', 'Champion matchup heatmap']);
  await page.keyboard.press('End');
  await expect(sectionTitles).toHaveText(['Challenges']);
  await page.keyboard.press('ArrowLeft');
  await expect(sectionTitles).toHaveText(['Winning and losing streaks', 'Weekday activity heatmap']);
  await dashboard.getByRole('tab', { name: 'Players' }).click();
  await expect(dashboard.getByRole('tab', { name: 'Players' })).toHaveAttribute('aria-selected', 'true');
  await expect(sectionTitles).toHaveText(['Teammates', 'Rivalries', 'Team size']);
  await expect(dashboard.locator('.records-summary-card')).toHaveCount(4);

  const champions = dashboard.locator('details').filter({ has: page.locator('summary', { hasText: 'Champion pool' }) });
  const rivals = dashboard.locator('details').filter({ has: page.locator('summary', { hasText: 'Rivalries' }) });
  const championNames = champions.locator('.records-champion-total:visible strong');
  const rivalNames = rivals.locator('.records-dashboard-row:visible strong');
  await expect(rivalNames).toHaveText(['Rival 5']);
  await expect(dashboard.getByRole('button', { name: 'Load more' })).toHaveCount(0);
  await page.selectOption('#dashboardSeason', '1');
  await expect(dashboard.getByRole('tab', { name: 'Players' })).toHaveAttribute('aria-selected', 'true');
  await expect(rivalNames).toHaveText(['Rival 1', 'Rival 2', 'Rival 3']);
  await dashboard.getByRole('tab', { name: 'Champions' }).click();
  await expect(championNames).toHaveText(['Arien', 'Bain', 'Brogan']);

  await champions.getByRole('button', { name: 'Load more' }).click();
  await expect(championNames.nth(3)).toHaveText('Cutter');
  await dashboard.getByRole('tab', { name: 'Players' }).click();
  await expect(rivalNames).toHaveCount(3);
  await dashboard.getByRole('tab', { name: 'Champions' }).click();
  await expect(championNames.nth(3)).toBeVisible();
  await champions.getByRole('button', { name: 'Show less' }).click();
  await expect(championNames).toHaveCount(3);

  await dashboard.getByRole('tab', { name: 'Players' }).click();
  await rivals.getByRole('button', { name: 'Load more' }).click();
  await expect(rivalNames).toHaveText(['Rival 1', 'Rival 2', 'Rival 3', 'Rival 4']);
  const header = rivals.locator('summary');
  await header.press('Enter');
  await expect(rivalNames).toHaveCount(0);
  await expect(rivals.getByRole('button', { name: 'Show less' })).toBeHidden();
  await header.press('Enter');
  await expect(rivalNames).toHaveCount(4);
  await rivals.getByRole('button', { name: 'Show less' }).click();
  await expect(rivalNames).toHaveCount(3);

  await dashboard.getByRole('tab', { name: 'Overview' }).click();
  const recentGames = dashboard.locator('details').filter({ has: page.locator('summary', { hasText: 'Recent games' }) });
  await recentGames.getByRole('button', { name: 'Load more' }).click();
  await expect(recentGames.locator('[data-dashboard-game]:visible')).toHaveCount(4);
  await expect(recentGames.locator('[data-dashboard-game="game-4"]')).toHaveCount(0);
  await page.selectOption('#dashboardSeason', '2');
  await expect(recentGames.locator('[data-dashboard-game="game-4"]')).toBeVisible();
  await expect(dashboard.getByRole('button', { name: 'Load more' })).toHaveCount(0);
});

test('dashboard charts Elo, splits team sizes and filters by time range', async ({ page }) => {
  const day = 24 * 60 * 60 * 1000;
  const alice = { name: 'Alice', champion: 'arien', team: 'blue' };
  const duel = [alice, { name: 'Bob', champion: 'bain', team: 'orange' }];
  const squads = [alice, { name: 'Carol', champion: 'cutter', team: 'blue' },
    { name: 'Bob', champion: 'bain', team: 'orange' }, { name: 'Dana', champion: 'brogan', team: 'orange' }];
  const game = (index, daysAgo, winner, players) => ({
    id: 'g' + String(index).padStart(2, '0'), createdAt: new Date(Date.now() - daysAgo * day).toISOString(), winner, winType: 'kills', players,
  });
  const games = [
    ...[80, 75, 70, 65, 60, 55, 50, 45].map((daysAgo, index) => game(index, daysAgo, 'blue', duel)),
    ...[20, 15, 10, 5].map((daysAgo, index) => game(8 + index, daysAgo, index % 2 ? 'blue' : 'orange', squads)),
    game(12, 90, 'blue', [{ name: 'Eve', champion: 'arien', team: 'blue' }, { name: 'Frank', champion: 'bain', team: 'orange' }]),
  ];
  await page.route('**/api/groups**', route => {
    if (new URL(route.request().url()).pathname.endsWith('/players')) return route.fulfill({ json: { playerNames: ['Alice'], added: false } });
    return route.fulfill({ json: { code: 'ABCDEFGH', playerNames: ['Alice'], games } });
  });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  await page.click('#dashboardTab');
  const dashboard = page.locator('#recordsDashboardContent');
  const rating = dashboard.locator('.records-rating');
  const chart = dashboard.getByRole('img', { name: /^Elo rating over/ });
  const sizes = dashboard.locator('.records-team-size');
  const played = dashboard.locator('.records-summary-card strong').first();

  await expect(rating).toHaveText('Rating: Elo 1149');
  await expect(dashboard.locator('.records-elo-delta')).toHaveText('+38 last game · −15 over last 5 games');
  await expect(dashboard.locator('.records-elo-history .records-dashboard-hint')).toHaveText('Peak Elo 1175 · +49 over 9 games');
  await expect(chart).toHaveAttribute('aria-label', 'Elo rating over 9 games, from 1100 to 1149, peak 1175');
  await expect(chart.locator('.records-elo-peak')).toHaveCount(1);
  await expect(chart.locator('.records-elo-boundary text')).toHaveText(['Gold 1100', 'Emerald 1200']);
  await expect(sizes).toHaveText(['1v18 wins / 8 games (100%)', '2v22 wins / 4 games (50%)']);
  await expect(played).toHaveText('12');

  await page.selectOption('#dashboardRange', 'month');
  await expect(played).toHaveText('4');
  await expect(sizes).toHaveText(['2v22 wins / 4 games (50%)']);
  await expect(chart).toHaveAttribute('aria-label', 'Elo rating over 4 games, from 1175 to 1149, peak 1175');
  await expect(rating).toHaveText('Rating: Elo 1149');

  await page.selectOption('#dashboardRange', 'recent');
  await expect(played).toHaveText('10');
  await expect(sizes).toHaveText(['1v16 wins / 6 games (100%)', '2v22 wins / 4 games (50%)']);
  await expect(chart).toHaveAttribute('aria-label', /^Elo rating over 9 games/);

  await page.selectOption('#dashboardRange', 'month');
  await page.selectOption('#dashboardPlayer', 'eve');
  await expect(dashboard).toContainText('No games in this period');
  await expect(rating).toHaveText('Rating: Placement 1/3');
  await expect(dashboard.locator('.records-elo-delta, .records-elo-history')).toHaveCount(0);
});

test('dashboard charts streaks, weekday activity and opposing champions for the selected period', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.clock.setFixedTime(new Date('2026-07-05T00:00:00Z'));
  const game = (day, winner, secondOpponent = false) => ({
    id: 'game-' + day, createdAt: '2026-06-' + day + 'T00:30:00Z', winner, winType: 'kills',
    players: [
      { name: 'Alice', champion: 'arien', team: 'blue' },
      { name: 'Carol', champion: 'cutter', team: 'blue' },
      { name: 'Bob', champion: 'bain', team: 'orange' },
      ...(secondOpponent ? [{ name: 'Dana', champion: 'brogan', team: 'orange' }] : []),
    ],
  });
  const games = [game('14', 'blue', true), game('02', 'blue'), game('08', 'blue'),
    game('09', 'orange', true), game('10', 'orange'), game('01', 'blue')];
  await page.route('**/api/groups**', route => route.fulfill({ json: { code: 'ABCDEFGH', playerNames: ['Alice'], games } }));
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  await page.click('#dashboardTab');
  const dashboard = page.locator('#recordsDashboardContent');
  const streaks = page.getByRole('img', { name: /^Streaks from oldest game/ });
  const activity = page.getByRole('table', { name: 'Games played by weekday' });
  const matchups = page.getByRole('table', { name: 'Results against opposing champions' });

  await dashboard.getByRole('tab', { name: 'Trends' }).click();
  await expect(streaks).toHaveAttribute('aria-label', /Longest win streak: 3 .* Longest loss streak: 2/);
  await expect(streaks.locator('title')).toHaveText([
    /Win streak of 1$/, /Win streak of 2$/, /Win streak of 3$/, /Loss streak of 1$/, /Loss streak of 2$/, /Win streak of 1$/,
  ]);
  await expect(activity.getByRole('columnheader')).toHaveText(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
  await expect(activity.getByRole('cell')).toHaveText(['2', '2', '1', '0', '0', '0', '1']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await dashboard.getByRole('tab', { name: 'Champions' }).click();
  await expect(matchups.getByRole('row', { name: 'Bain 4 2' })).toBeVisible();
  await expect(matchups.getByRole('row', { name: 'Brogan 1 1' })).toBeVisible();
  await expect(matchups.getByRole('rowheader')).toHaveText(['Bain', 'Brogan']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.selectOption('#dashboardRange', 'month');
  await expect(matchups.getByRole('row', { name: 'Bain 2 2' })).toBeVisible();
  await dashboard.getByRole('tab', { name: 'Trends' }).click();
  await expect(streaks).toHaveAttribute('aria-label', /Longest win streak: 1 .* Longest loss streak: 2/);
  await expect(streaks.locator('title')).toHaveCount(4);
  await expect(activity.getByRole('cell')).toHaveText(['1', '1', '1', '0', '0', '0', '1']);
  await dashboard.getByRole('tab', { name: 'Champions' }).click();
  await page.selectOption('#dashboardPlayer', 'bob');
  await expect(matchups.getByRole('rowheader')).toHaveText(['Arien', 'Cutter']);
});

test('dashboard champion preferences persist and only the named player can edit them', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 375, height: 812 } });
  let preferences = [];
  let failSave = false;
  const games = [1, 2, 3].map(day => ({
    id: String(day), createdAt: `2026-06-0${day}T12:00:00.000Z`, winner: 'blue', winType: 'kills',
    players: [{ name: 'Alice', champion: 'arien', team: 'blue' }, { name: 'Bob', champion: 'bain', team: 'orange' }],
  }));
  await context.route('**/api/groups**', route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    if (pathname.endsWith('/players')) return route.fulfill({ json: { playerNames: ['Alice', 'Bob'], added: false } });
    if (pathname.endsWith('/dashboard-preference')) {
      if (failSave) return route.fulfill({ status: 500, json: { error: 'Could not save dashboard preference.' } });
      const { name } = request.postDataJSON();
      expect(name).toBe('Alice');
      const preference = request.postDataJSON();
      preferences = preference.champion || preference.accent !== 'auto' ||
        Object.values(preference.lineup).some(Boolean) ? [preference] : [];
      return route.fulfill({ json: { preference } });
    }
    return route.fulfill({ json: { code: 'ABCDEFGH', playerNames: ['Alice', 'Bob'], dashboardPreferences: preferences, games } });
  });
  try {
    const page = await context.newPage();
    const url = pathToFileURL(path.join(__dirname, '..', 'index.html')).href;
    async function openDashboard(target, { spectator = false, remembered = false } = {}) {
      await target.goto(url);
      await target.fill('#nameInput', 'Alice');
      await target.click('#btnRecords');
      if (remembered) await expect(target.locator('#recordsGroup')).toBeVisible();
      if (remembered && spectator) await target.click('#changeGroup');
      if (!remembered || spectator) {
        await target.fill('#groupCodeInput', 'ABCDEFGH');
        await target.click(spectator ? '#spectateGroup' : '#joinGroup');
      }
      await target.click('#dashboardTab');
    }
    await openDashboard(page);
    const icon = page.locator('.records-dashboard-champion img');
    const backdrop = page.locator('.records-dashboard-backdrop');
    const settingsButton = page.getByRole('button', { name: 'Dashboard settings' });
    const settings = page.getByRole('dialog', { name: 'Dashboard settings' });
    const champion = settings.getByLabel('Dashboard champion');
    const accent = settings.getByLabel('Card accent');
    await expect(settings.getByLabel('Player title')).toHaveCount(0);
    await expect(settings).toBeHidden();
    await expect(page.locator('.records-dashboard-rating').getByLabel('Dashboard champion')).toHaveCount(0);
    await settingsButton.click();
    await expect(settings).toBeVisible();
    await expect(champion).toBeFocused();
    await expect(champion).toHaveValue('');
    await champion.selectOption('brogan');
    await expect(settings).toContainText('Saved.');
    await expect(settings).toBeVisible();
    await expect(icon).toHaveAttribute('src', 'CharacterIcons/Brogan.webp');
    await expect(backdrop).toHaveAttribute('src', 'avatars_full/brogan.webp');
    await accent.selectOption('violet');
    await expect(page.locator('.records-dashboard-rating')).toHaveCSS('--dashboard-accent', '#a78bfa');
    await settings.getByLabel('Main').selectOption('arien');
    await settings.getByLabel('Backup').selectOption('arien');
    await expect(settings).toContainText('Choose a different champion for each lineup slot.');
    await expect(settings.getByLabel('Backup')).toHaveValue('');
    await settings.getByLabel('Backup').selectOption('bain');
    await settings.getByLabel('Learning').selectOption('cutter');
    await expect(page.locator('.records-dashboard-lineup li')).toHaveText(['MainArien', 'BackupBain', 'LearningCutter']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(settings).toBeHidden();
    await expect(settingsButton).toBeFocused();

    games.forEach(game => { game.players[0].champion = 'cutter'; });
    await reopenGroup(page);
    await expect(icon).toHaveAttribute('src', 'CharacterIcons/Brogan.webp');
    await expect(page.locator('.records-dashboard-lineup li')).toHaveCount(3);
    await settingsButton.click();
    await expect(champion).toHaveValue('brogan');
    await settings.getByRole('button', { name: 'Close dashboard settings' }).click();
    await expect(settings).toBeHidden();
    await page.selectOption('#dashboardPlayer', 'bob');
    await expect(settingsButton).toHaveCount(0);
    await page.selectOption('#dashboardPlayer', 'alice');
    await expect(icon).toHaveAttribute('src', 'CharacterIcons/Brogan.webp');

    const otherPage = await context.newPage();
    await openDashboard(otherPage, { spectator: true, remembered: true });
    await expect(otherPage.locator('.records-dashboard-champion img')).toHaveAttribute('src', 'CharacterIcons/Brogan.webp');
    await expect(otherPage.locator('.records-dashboard-lineup li')).toHaveCount(3);
    await expect(otherPage.getByRole('button', { name: 'Dashboard settings' })).toHaveCount(0);
    await otherPage.close();
    await openDashboard(page);
    await expect(icon).toHaveAttribute('src', 'CharacterIcons/Brogan.webp');
    await settingsButton.click();
    await expect(champion).toHaveValue('brogan');

    failSave = true;
    await champion.selectOption('bain');
    await expect(page.locator('#recordsStatus')).toContainText('Could not save dashboard preference');
    await expect(settings).toContainText('Could not save dashboard preference');
    await expect(champion).toHaveValue('brogan');
    await expect(icon).toHaveAttribute('src', 'CharacterIcons/Brogan.webp');
    failSave = false;
    await champion.selectOption('');
    await expect(icon).toHaveAttribute('src', 'CharacterIcons/Cutter.webp');
    await expect(backdrop).toHaveAttribute('src', 'avatars_full/cutter.webp');
    await page.keyboard.press('Escape');
    games.forEach(game => { game.players[0].champion = 'arien'; });
    await reopenGroup(page);
    await expect(icon).toHaveAttribute('src', 'CharacterIcons/Arien.webp');
    await settingsButton.click();
    await expect(champion).toHaveValue('');
  } finally { await context.close(); }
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
  await reopenGroup(page);
  await expect(page.locator('#dashboardPlayer')).toHaveValue('host');
  games[0].players[1].name = 'Bob';
  await reopenGroup(page);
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

test('hall of fame shows all-time group records and fastest league climbs', async ({ page }) => {
  const players = (blue, orange) => [
    { name: blue, champion: 'arien', team: 'blue' },
    { name: orange, champion: 'bain', team: 'orange' },
  ];
  const games = [];
  for (let index = 0; index < 6; index++) {
    games.push({ id: 'g' + index, season: 1, createdAt: '2026-06-0' + (index + 1) + 'T12:00:00.000Z', winner: 'blue', winType: 'kills', players: players('Alice', 'Bob') });
  }
  games.push({ id: 'g6', season: 1, createdAt: '2026-06-07T12:00:00.000Z', winner: 'orange', winType: 'push', players: players('Alice', 'Bob') });
  games.push({ id: 'g7', season: 1, createdAt: '2026-06-07T13:00:00.000Z', winner: 'orange', winType: 'push', players: players('Alice', 'Bob') });
  await page.route('**/api/groups**', route => route.fulfill({ json: { code: 'ABCDEFGH', playerNames: ['Alice'], games } }));
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  await page.click('#fameTab');
  const fame = page.locator('#recordsHallOfFame');
  await expect(fame).toBeVisible();
  const cards = fame.locator('.records-fame-card');
  await expect(cards).toHaveCount(9);
  await expect(cards.nth(8).locator('.records-fame-badge')).toHaveCSS('background-position', '100% 100%');
  await expect(cards.nth(0)).toContainText('6 wins in a row');
  await expect(cards.nth(0)).toContainText('Alice');
  await expect(cards.nth(1)).toContainText('Elo 1151');
  await expect(cards.nth(2)).toContainText('Bob beat Alice');
  await expect(cards.nth(4)).toContainText('2 games');
  await expect(cards.nth(5)).toContainText('8 games');
  await expect(cards.nth(6)).toContainText('6 wins');
  await expect(cards.nth(6)).toContainText('Alice · Season 1');
  await expect(cards.nth(7)).toContainText('1 champion');
  await expect(cards.nth(8)).toContainText('6 losses in a row');
  await expect(cards.nth(8)).toContainText('Bob');
  const climbs = fame.locator('.records-fame-climb');
  await expect(climbs).toHaveCount(5);
  await expect(climbs.nth(1)).toContainText('Alice · 3 games · Season 1');
  await expect(climbs.nth(4)).toContainText('Not reached yet');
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
  await page.click('#historyTab');
  await expect(page.locator('#recordsHistory .records-day-heading')).toContainText('Monday');
  await page.getByRole('button', { name: 'Edit game' }).click();
  await expect(page.getByRole('group', { name: 'Team size' })).toBeHidden();
  await expect(page.locator('#recordGameDate')).toHaveValue('2026-06-29');
  await page.fill('#recordGameDate', '2026-07-03');
  await page.click('button:has-text("Save game")');
  await expect(page.locator('#recordsHistory .records-day-heading')).toContainText('Friday');
  await expect(page.locator('#recordsHistory .records-day-heading time')).toHaveAttribute('datetime', '2026-07-03');
  expect(game.createdAt).toBe('2026-07-03T12:00:00.000Z');
});

test("copying a match creates a new game with its lineup and today's date", async ({ page }) => {
  const game = {
    id: 'original',
    createdAt: '2026-06-29T12:00:00.000Z',
    winner: 'blue',
    winType: 'kills',
    players: [
      { name: 'Alice', champion: 'arien', team: 'blue' },
      { name: 'Bob', champion: 'bain', team: 'blue' },
      { name: 'Carol', champion: 'brogan', team: 'orange' },
      { name: 'Diane', champion: 'cutter', team: 'orange' },
    ],
  };
  let createdGame;
  await page.route('**/api/groups**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith('/players')) {
      return route.fulfill({ json: { playerNames: ['Alice', 'Bob', 'Carol', 'Diane'], added: false } });
    }
    if (request.method() === 'POST' && url.pathname.endsWith('/games')) {
      const { playedOn, actorName, ...data } = request.postDataJSON();
      createdGame = { ...data, id: 'copy', createdAt: playedOn + 'T12:00:00.000Z', recordedBy: actorName };
      return route.fulfill({ status: 201, json: createdGame });
    }
    return route.fulfill({ json: { code: 'ABCDEFGH', playerNames: ['Alice', 'Bob', 'Carol', 'Diane'], games: createdGame ? [createdGame, game] : [game] } });
  });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('button:has-text("Open group")');
  await page.click('#historyTab');

  const today = await page.evaluate(() => {
    const date = new Date();
    return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
  });
  await page.getByRole('button', { name: 'Copy game' }).click();
  await expect(page.locator('#gameFormTitle')).toHaveText('Record a game');
  await expect(page.locator('#recordGameDate')).toHaveValue(today);
  await expect(page.locator('[name=winner]:checked')).toHaveCount(0);
  await expect(page.locator('[name=winType]:checked')).toHaveCount(0);
  await expect(page.locator('[name=dayNumber]')).toHaveValue('1');
  const rows = page.locator('.records-player-row');
  await expect(rows).toHaveCount(4);
  for (let index = 0; index < game.players.length; index++) {
    await expect(rows.nth(index).locator('[name=player]')).toHaveValue(game.players[index].name);
    await expect(rows.nth(index).locator('[name=champion]')).toHaveValue(game.players[index].champion);
    expect(await rows.nth(index).evaluate(row => row.closest('[data-team]').dataset.team)).toBe(game.players[index].team);
  }

  await page.check('[name=winner][value=orange]');
  await page.check('[name=winType][value=push]');
  await page.click('button:has-text("Save game")');
  await expect(page.locator('#recordsHistoryResults [data-game-id]')).toHaveCount(2);
  expect(createdGame).toMatchObject({
    winner: 'orange',
    winType: 'push',
    players: game.players,
    createdAt: today + 'T12:00:00.000Z',
    recordedBy: 'Alice',
  });
  await expect(page.locator('[data-game-id="copy"]').getByText('Recorded by Alice')).toBeVisible();
});

test('recording a game fills the game of the day and picks players, champions, and teams quickly', async ({ page }) => {
  const lineup = [{ name: 'Alice', champion: 'arien', team: 'blue' }, { name: 'Bob', champion: 'bain', team: 'orange' }];
  const games = [
    { id: 'one', createdAt: '2026-06-29T12:00:00.000Z', dayNumber: 1, winner: 'blue', winType: 'kills', players: lineup },
    { id: 'two', createdAt: '2026-06-29T12:00:00.000Z', winner: 'blue', winType: 'kills', players: lineup },
    { id: 'three', createdAt: '2026-06-28T12:00:00.000Z', winner: 'blue', winType: 'kills', players: lineup },
  ];
  const roster = ['Alice', 'Bob', 'Carol', 'Diane'];
  let posted;
  await page.route('**/api/groups**', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith('/players')) return route.fulfill({ json: { playerNames: roster, added: false } });
    if (request.method() === 'POST') {
      posted = request.postDataJSON();
      return route.fulfill({ status: 201, json: { ...posted, id: 'new', createdAt: posted.playedOn + 'T12:00:00.000Z' } });
    }
    return route.fulfill({ json: { code: 'ABCDEFGH', playerNames: roster, games } });
  });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  await page.click('#showGameForm');

  const dayNumber = page.locator('[name=dayNumber]');
  await page.fill('#recordGameDate', '2026-06-29');
  await expect(dayNumber).toHaveValue('3');
  await page.fill('#recordGameDate', '2026-06-28');
  await expect(dayNumber).toHaveValue('2');

  const rows = page.locator('.records-player-row');
  const chip = name => page.locator('#recordRosterChips').getByRole('button', { name, exact: true });
  await chip('Alice').click();
  await expect(rows.nth(0).locator('[name=player]')).toHaveValue('Alice');
  await expect(chip('Alice')).toBeDisabled();
  await rows.nth(3).locator('[name=player]').focus();
  await chip('Bob').click();
  await expect(rows.nth(3).locator('[name=player]')).toHaveValue('Bob');
  await chip('Carol').click();
  await expect(rows.nth(1).locator('[name=player]')).toHaveValue('Carol');

  await pickChampion(rows.nth(0), 'arien');
  await rows.nth(1).locator('.records-champion-button').click();
  await expect(page.locator('#championPickerTitle')).toHaveText('Choose a champion for Carol');
  await expect(page.locator('#championGrid [data-champion="arien"]')).toBeDisabled();
  await page.fill('#championSearch', 'bro');
  await page.press('#championSearch', 'Enter');
  await expect(page.locator('#championPicker')).not.toBeVisible();
  await expect(rows.nth(1).locator('[name=champion]')).toHaveValue('brogan');
  await expect(rows.nth(1).locator('.records-champion-button')).toContainText('Brogan');

  await rows.nth(1).getByRole('button', { name: 'Move player to Orange team' }).click();
  await expect(page.locator('[data-team=blue] .records-player-row')).toHaveCount(1);
  await expect(page.locator('[data-team=orange] .records-player-row')).toHaveCount(3);
  await chip('Diane').click();
  const orange = page.locator('[data-team=orange] .records-player-row');
  await expect(orange.nth(0).locator('[name=player]')).toHaveValue('Diane');
  await pickChampion(orange.nth(0), 'cutter');
  await pickChampion(orange.nth(1), 'bain');

  await page.check('[name=winner][value=blue]');
  await page.check('[name=winType][value=push]');
  await page.click('button:has-text("Save game")');
  await expect.poll(() => posted).toBeTruthy();
  expect(posted).toMatchObject({
    winner: 'blue', winType: 'push', playedOn: '2026-06-28', dayNumber: 2,
    players: [
      { name: 'Alice', champion: 'arien', team: 'blue' },
      { name: 'Diane', champion: 'cutter', team: 'orange' },
      { name: 'Bob', champion: 'bain', team: 'orange' },
      { name: 'Carol', champion: 'brogan', team: 'orange' },
    ],
  });
});

test('new game team size presets resize both teams and keep filled slots where possible', async ({ page }) => {
  const roster = ['Alice', 'Bob', 'Carol', 'Diane'];
  await page.route('**/api/groups**', route => {
    if (new URL(route.request().url()).pathname.endsWith('/players')) return route.fulfill({ json: { playerNames: roster } });
    return route.fulfill({ json: { code: 'ABCDEFGH', playerNames: roster, games: [] } });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  await page.click('#showGameForm');

  const sizes = page.getByRole('group', { name: 'Team size' });
  const preset = size => sizes.getByRole('button', { name: `${size}v${size}` });
  const blue = page.locator('[data-team=blue] .records-player-row');
  const orange = page.locator('[data-team=orange] .records-player-row');
  await expect(preset(2)).toHaveAttribute('aria-pressed', 'true');
  for (const size of [3, 4, 5]) {
    await preset(size).click();
    await expect(blue).toHaveCount(size);
    await expect(orange).toHaveCount(size);
    await expect(preset(size)).toHaveAttribute('aria-pressed', 'true');
  }

  await blue.first().locator('[name=player]').fill('Alice');
  await blue.nth(1).locator('[name=player]').fill('Carol');
  await blue.last().locator('[name=player]').fill('Diane');
  await orange.last().locator('[name=player]').fill('Bob');
  await pickChampion(orange.last(), 'bain');
  await blue.nth(2).getByRole('button', { name: 'Move player to Orange team' }).click();
  await expect(preset(5)).toHaveAttribute('aria-pressed', 'false');
  await preset(5).click();
  await expect(blue).toHaveCount(5);
  await expect(orange).toHaveCount(5);

  await preset(2).click();
  await expect(blue).toHaveCount(2);
  await expect(orange).toHaveCount(2);
  await expect(blue.first().locator('[name=player]')).toHaveValue('Alice');
  await expect(blue.last().locator('[name=player]')).toHaveValue('Carol');
  await expect(orange.last().locator('[name=player]')).toHaveValue('Bob');
  await expect(orange.last().locator('[name=champion]')).toHaveValue('bain');
  await expect(page.locator('#recordRosterChips').getByRole('button', { name: 'Diane' })).toBeEnabled();
});

test('larger match cards rotate every three seconds and align entries like regular cards', async ({ page }) => {
  const teams = ['blue', 'orange'];
  const champions = ['arien', 'bain', 'cutter', 'brogan', 'arien'];
  const games = [2, 3, 4, 5].map(size => ({
    id: 'game-' + size, createdAt: `2026-06-0${size}T12:00:00.000Z`, winner: 'blue', winType: 'kills',
    players: teams.flatMap(team => champions.slice(0, size).map((champion, index) => ({
      name: `${team}player${index + 1}`, champion, team,
    }))),
  }));
  await page.setViewportSize({ width: 320, height: 740 });
  const now = Date.now();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 60000);
  await page.route('**/api/groups**', route => route.fulfill({
    json: { code: 'ABCDEFGH', playerNames: ['Alice'], games },
  }));
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');

  const homeCard = page.locator('[data-home-game="game-5"]');
  const card = size => page.locator(`[data-game-id="game-${size}"]`);
  const bringIntoView = async match => {
    await match.scrollIntoViewIfNeeded();
    // Let viewport observers process the scroll before advancing the paused clock.
    await match.evaluate(element => new Promise(resolve => {
      const observer = new IntersectionObserver(([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        resolve();
      });
      observer.observe(element);
    }));
  };
  const checkLineup = async (match, from, to) => {
    for (const team of teams) {
      const entries = match.locator(`.${team} .records-match-player:visible`);
      await expect(entries.locator('[data-view-dashboard]')).toHaveText(
        champions.slice(from, to).map((_, index) => new RegExp(`${team}player${from + index + 1}`, 'i'))
      );
      await expect(entries.locator('[data-champion-page]')).toHaveCount(to - from);
      const art = match.locator(`.${team} .records-match-art:visible img`);
      await expect(art).toHaveCount(to - from);
      for (let index = from; index < to; index++) {
        await expect(art.nth(index - from)).toHaveAttribute('src', new RegExp(`/${champions[index]}\\.[\\w]+$`, 'i'));
      }
    }
  };
  const positions = (match, team) => match.locator(`.${team} .records-match-player:visible`).evaluateAll(entries =>
    entries.map(entry => {
      const teamLeft = entry.closest('.records-match-team').getBoundingClientRect().left;
      const portrait = entry.querySelector('img').getBoundingClientRect();
      const text = entry.querySelector(':scope > span').getBoundingClientRect();
      return {
        portraitX: portrait.left - teamLeft,
        textX: text.left - teamLeft,
        besidePortrait: text.left >= portrait.right,
        labelsFit: Array.from(entry.querySelectorAll('button')).every(button => button.scrollWidth <= button.clientWidth + 1),
      };
    }));
  const checkAlignment = async (match, size) => {
    for (const team of teams) {
      const layout = await positions(match, team);
      expect(layout).toEqual(await positions(card(size), team));
      expect(layout.every(entry => entry.besidePortrait && entry.labelsFit)).toBe(true);
    }
  };

  await bringIntoView(homeCard);
  await expect(homeCard.getByRole('button', { name: 'Pause rotation' })).toBeVisible();
  await page.clock.runFor(2999);
  await checkLineup(homeCard, 0, 3);
  await page.clock.runFor(1);
  await checkLineup(homeCard, 3, 5);

  await page.click('#historyTab');
  await expect(card(3).getByRole('group', { name: 'Match lineup' })).toHaveCount(0);
  await bringIntoView(card(5));
  await checkLineup(card(5), 0, 3);
  await checkAlignment(card(5), 3);
  const firstHeight = (await card(5).boundingBox()).height;
  await page.clock.runFor(3000);
  await checkLineup(card(5), 3, 5);
  await checkAlignment(card(5), 2);
  expect((await card(5).boundingBox()).height).toBe(firstHeight);
  await expect(homeCard.locator('.records-lineup-status')).toHaveText('Lineup 2 of 2');

  await card(5).getByRole('button', { name: 'Pause rotation' }).click();
  await page.clock.runFor(3000);
  await checkLineup(card(5), 3, 5);

  await page.setViewportSize({ width: 1280, height: 800 });
  await checkAlignment(card(5), 2);
  await card(5).getByRole('button', { name: 'Play rotation' }).click();
  await bringIntoView(card(5));
  await page.clock.runFor(3000);
  await checkLineup(card(5), 0, 3);
  await checkAlignment(card(5), 3);

  const firstPage = await card(4).locator('.records-lineup-status').textContent() === 'Lineup 1 of 2';
  await card(4).getByRole('button', { name: 'Next lineup' }).click();
  await expect(card(4).getByRole('button', { name: 'Play rotation' })).toBeVisible();
  await checkLineup(card(4), firstPage ? 3 : 0, firstPage ? 4 : 3);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.click('#toggleRecordsFilters');
  await page.fill('#historyPlayerFilter', 'blueplayer');
  await bringIntoView(card(5));
  await expect(card(5).getByRole('button', { name: 'Play rotation' })).toBeVisible();
  await page.clock.runFor(3000);
  await checkLineup(card(5), 0, 3);
});

test('mobile match form keeps Save game and save errors in reach while scrolling', async ({ page }) => {
  const players = [
    { name: 'Alice', champion: 'arien', team: 'blue' },
    { name: 'Carol', champion: 'cutter', team: 'blue' },
    { name: 'Bob', champion: 'bain', team: 'orange' },
    { name: 'Diane', champion: 'brogan', team: 'orange' },
  ];
  const games = [{ id: 'last-game', createdAt: '2026-06-29T12:00:00.000Z', winner: 'blue', winType: 'kills', players }];
  const playerNames = players.map(player => player.name);
  await page.route('**/api/groups**', route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.endsWith('/players')) return route.fulfill({ json: { playerNames } });
    if (pathname.endsWith('/games')) return route.fulfill({ status: 503, json: { error: 'Save failed. Try again.' } });
    return route.fulfill({ json: { code: 'ABCDEFGH', playerNames, games } });
  });
  await page.setViewportSize({ width: 390, height: 640 });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  await page.click('#showGameForm');

  const save = page.getByRole('button', { name: 'Save game' });
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(save).toBeInViewport({ ratio: 1 });
  const initial = await save.boundingBox();
  expect(640 - (initial.y + initial.height)).toBeLessThanOrEqual(24);
  await page.evaluate(() => window.scrollTo(0, 250));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(250);
  await expect(save).toBeInViewport({ ratio: 1 });
  expect((await save.boundingBox()).y).toBeCloseTo(initial.y);

  await page.click('#copyLastLineup');
  await page.check('[name=winner][value=orange]');
  await page.check('[name=winType][value=push]');
  await save.click();
  const feedback = page.getByRole('status').filter({ hasText: 'Save failed. Try again.' });
  await expect(feedback).toBeInViewport({ ratio: 1 });
  await expect(save).toBeEnabled();

  await page.click('#cancelGame');
  await expect(save).toBeHidden();
  await expect(page.locator('#recordsStatus')).toBeEmpty();
});

test('group controls stay compact and usable on desktop and mobile', async ({ page }) => {
  await page.route('**/api/groups**', async route => {
    if (new URL(route.request().url()).pathname.endsWith('/players')) {
      return route.fulfill({ json: { playerNames: ['Host'], added: true } });
    }
    await new Promise(resolve => setTimeout(resolve, 150));
    return route.fulfill({ json: { code: 'ABCDEFGH', playerNames: ['Host'], games: [] } });
  });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Host');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  await expect(page.locator('#recordsGroup')).toBeVisible();
  await page.addStyleTag({ content: '.records-tools summary { font-family: monospace; }' });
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
  await reopenGroup(page);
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
  await page.check('[name=winner][value=blue]');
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
  await expect(page.locator('[data-copy-game]')).toHaveCount(0);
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
  await reopenGroup(page);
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
  await expect(page.locator('#recordsHistory [data-edit-game]')).toHaveCount(1);
  await expect(page.locator('#recordsHomePanel [data-edit-game]')).toHaveCount(1);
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
    await reopenGroup(member);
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
    await expect(host.locator('#recordsGroup')).toBeVisible();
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
test('admin panel signs in with a token and manages groups, players and matches after confirmation', async ({ page }) => {
  const group = { code: 'ABCDEFGH', createdAt: '2026-01-01T00:00:00.000Z', currentSeason: 1, playerNames: ['Alice', 'Bob'], creatorNames: ['Alice'], joinRequests: [],
    games: [{ id: 'g1', createdAt: '2026-06-01T12:00:00.000Z', season: 1, winner: 'blue', winType: 'kills', players: [
      { name: 'Ali', champion: 'arien', team: 'blue' }, { name: 'Bob', champion: 'bain', team: 'orange' }] }] };
  const requests = [];
  await page.route('**/api/admin/**', route => {
    const request = route.request();
    const url = new URL(request.url()).pathname;
    requests.push([request.method(), url, request.headers().authorization, request.postDataJSON()]);
    if (request.headers().authorization !== 'Bearer ' + 'x'.repeat(32)) return route.fulfill({ status: 401, json: { error: 'Admin access required.' } });
    if (url.endsWith('/admin/groups')) return route.fulfill({ json: { groups: [{ ...group, gameCount: 1 }] } });
    if (url.endsWith('/merge-players')) return route.fulfill({ json: { renamedGames: 1 } });
    return route.fulfill({ json: request.method() === 'GET' ? group : {} });
  });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'admin.html')).href);
  await page.fill('#adminToken', 'y'.repeat(32));
  await page.click('#adminLogin button');
  await expect(page.locator('#adminStatus')).toHaveText('Invalid admin token.');
  await expect(page.locator('#adminLogin')).toBeVisible();

  await page.fill('#adminToken', 'x'.repeat(32));
  await page.click('#adminLogin button');
  await page.locator('[data-group-code="ABCDEFGH"]').getByRole('button', { name: 'Open' }).click();
  await expect(page.locator('#adminGroupCode')).toHaveText('ABCDEFGH');
  await expect(page.locator('#adminPlayerList [data-player]')).toHaveText([/Ali.*1 game\(s\).*not in group/, /Alice.*creator/, /Bob/]);
  await expect(page.locator('[data-player="Ali"] button')).toHaveCount(0);

  const confirmDialog = page.locator('#adminConfirm');
  await page.locator('#adminMergeSources').getByLabel('Ali', { exact: true }).check();
  await page.fill('#adminMergeTarget', 'Alice');
  await page.click('#adminMergeForm button');
  await expect(confirmDialog).toContainText('Merge Ali into Alice?');
  await confirmDialog.getByRole('button', { name: 'Merge players' }).click();
  await expect(page.locator('#adminStatus')).toHaveText('Merged into Alice. 1 game(s) updated.');
  await page.locator('[data-player="Bob"]').getByRole('button', { name: 'Remove from group' }).click();
  await confirmDialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirmDialog).toBeHidden();
  await page.locator('[data-player="Bob"]').getByRole('button', { name: 'Remove from group' }).click();
  await confirmDialog.getByRole('button', { name: 'Remove player' }).click();
  await expect(page.locator('#adminStatus')).toHaveText('Bob was removed from the group.');
  await page.locator('[data-game-id="g1"]').getByRole('button', { name: 'Delete match' }).click();
  await confirmDialog.getByRole('button', { name: 'Delete match' }).click();
  await expect(page.locator('#adminStatus')).toHaveText('Match deleted.');

  await page.click('#adminDeleteGroup');
  await expect(confirmDialog).toContainText('Delete group ABCDEFGH?');
  const deleteGroup = confirmDialog.getByRole('button', { name: 'Delete group' });
  await expect(deleteGroup).toBeDisabled();
  await page.fill('#adminConfirmInput', 'ABCD');
  await expect(deleteGroup).toBeDisabled();
  await page.fill('#adminConfirmInput', 'abcdefgh');
  await deleteGroup.click();
  await expect(page.locator('#adminStatus')).toHaveText('Group ABCDEFGH was deleted.');
  await expect(page.locator('#adminGroups')).toBeVisible();
  expect(requests.filter(([method]) => method !== 'GET').map(([method, url, , body]) => [method, url, body])).toEqual([
    ['POST', '/api/admin/groups/ABCDEFGH/merge-players', { sources: ['Ali'], target: 'Alice' }],
    ['POST', '/api/admin/groups/ABCDEFGH/remove-player', { name: 'Bob' }],
    ['DELETE', '/api/admin/groups/ABCDEFGH/games/g1', null],
    ['DELETE', '/api/admin/groups/ABCDEFGH', null],
  ]);
});

test('dashboard share link copies a token URL that opens only a read-only dashboard', async ({ page }) => {
  const games = [{
    id: 'g1', createdAt: '2026-06-01T12:00:00.000Z', winner: 'blue', winType: 'kills',
    players: [{ name: 'Alice', champion: 'arien', team: 'blue' }, { name: 'Bob', champion: 'bain', team: 'orange' }],
  }];
  let shareRequest = null;
  await page.addInitScript(() => {
    navigator.clipboard.writeText = async text => { window.copiedText = text; };
  });
  await page.route('**/api/groups**', route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/players')) return route.fulfill({ json: { playerNames: ['Alice'], added: false } });
    if (url.pathname.endsWith('/dashboard-shares')) {
      shareRequest = route.request().postDataJSON();
      return route.fulfill({ json: { token: 'abcdefghijklmnopqrstuv' } });
    }
    return route.fulfill({ json: { code: 'ABCDEFGH', playerNames: ['Alice'], games } });
  });
  await page.route('**/api/dashboard-shares/**', route => route.fulfill({ json: {
    name: 'Bob', currentSeason: 1, dashboardPreference: { name: 'Bob', champion: 'brogan', accent: 'auto', lineup: { main: '', backup: '', learning: '' } }, games,
  } }));
  const indexUrl = pathToFileURL(path.join(__dirname, '..', 'index.html')).href;
  await page.goto(indexUrl);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  await page.click('#dashboardTab');
  await page.selectOption('#dashboardPlayer', 'bob');
  await page.getByRole('button', { name: 'Copy share link' }).click();
  await expect(page.locator('#recordsStatus')).toHaveText('Share link copied. It opens a read-only dashboard for Bob.');
  expect(shareRequest).toEqual({ name: 'Bob', actorName: 'Alice' });
  const copied = await page.evaluate(() => window.copiedText);
  expect(copied).toBe(indexUrl + '?dashboard=abcdefghijklmnopqrstuv');
  expect(copied).not.toContain('ABCDEFGH');

  await page.goto(copied);
  await expect(page.locator('#recordsTitle')).toHaveText('Player dashboard');
  await expect(page.locator('#recordsDashboardContent .records-dashboard-player-name')).toHaveText('Bob');
  await expect(page.locator('#recordsDashboardContent figcaption')).toContainText('Chosen champion');
  await expect(page.locator('#landing')).toBeHidden();
  for (const hidden of ['#recordsHome', '.records-group-head', '.records-tabs', '.records-tools', '#dashboardPlayerField', '#copyDashboardLink', '#recordsHomePanel', '#recordsHistory', '#recordsEntry']) {
    await expect(page.locator(hidden)).toBeHidden();
  }
  await expect(page.locator('#dashboardSettingsButton, [data-dashboard-game], [data-edit-game]')).toHaveCount(0);
  await expect(page.locator('#recordsDashboardContent .records-dashboard-game')).toContainText('Loss');
  await page.locator('#recordsDashboardContent').getByRole('tab', { name: 'Champions' }).click();
  await expect(page.getByRole('tabpanel', { name: 'Champions' }).locator('.records-mastery-row').filter({ hasText: 'Bain' })
    .locator('.records-mastery-points')).toHaveText('15 points');

  await page.route('**/api/dashboard-shares/**', route => route.fulfill({ status: 404, json: { error: 'This shared dashboard is no longer available.' } }));
  await page.reload();
  await expect(page.locator('#recordsDashboardContent')).toContainText('This shared dashboard is no longer available.');
  await expect(page.locator('.records-dashboard-filters')).toBeHidden();
});

test('records flow keeps URL history, drafts, tap-to-win and member deletes', async ({ page }) => {
  const game = (id, day, recordedBy) => ({
    id, createdAt: '2026-06-' + day + 'T12:00:00.000Z', winner: 'blue', winType: 'kills', recordedBy,
    players: [{ name: 'Alice', champion: 'arien', team: 'blue' }, { name: 'Bob', champion: 'bain', team: 'orange' }],
  });
  let games = [game('g1', '20', 'Alice'), game('g2', '21', 'Bob')];
  let deletedGames = [];
  const saves = [];
  let links = 0;
  await page.route('**/api/groups**', async route => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const restore = pathname.match(/\/deleted-games\/([^/]+)\/restore$/);
    const gameId = (pathname.match(/\/games\/([^/]+)$/) || [])[1];
    const linked = request.headers()['x-player-token'] === 'alice-token';
    if (pathname.endsWith('/player-token')) {
      links++;
      expect(request.postDataJSON()).toEqual({ name: 'Alice' });
      return route.fulfill({ json: { name: 'Alice', playerToken: 'alice-token' } });
    }
    if ((restore || gameId && request.method() === 'DELETE') && !linked) return route.fulfill({ status: 403, json: { error: 'Device not linked.' } });
    if (restore) {
      const restored = deletedGames.find(item => item.id === restore[1]);
      deletedGames = deletedGames.filter(item => item !== restored);
      delete restored.deletedBy;
      games.push(restored);
      return route.fulfill({ json: { game: restored } });
    }
    if (gameId && request.method() === 'DELETE') {
      expect(request.postDataJSON()).toEqual({ actorName: 'Alice' });
      const deleted = { ...games.find(item => item.id === gameId), deletedBy: 'Alice', deletedAt: '2026-06-22T12:00:00.000Z' };
      games = games.filter(item => item.id !== gameId);
      deletedGames.unshift(deleted);
      return route.fulfill({ json: { deleted } });
    }
    if (gameId && request.method() === 'PUT') {
      saves.push(request.postDataJSON());
      const saved = { ...games.find(item => item.id === gameId), winner: request.postDataJSON().winner };
      games = games.map(item => item.id === gameId ? saved : item);
      return route.fulfill({ json: saved });
    }
    return route.fulfill({ json: { code: 'ABCDEFGH', playerNames: ['Alice', 'Bob'], games, deletedGames,
      linkedPlayers: links ? ['Alice'] : [], verifiedPlayer: linked ? 'Alice' : null } });
  });
  const url = pathToFileURL(path.join(__dirname, '..', 'index.html')).href;
  await page.goto(url);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');
  await expect(page).toHaveURL(/\?records&tab=home$/);
  await page.click('#historyTab');
  await expect(page).toHaveURL(/\?records&tab=history$/);
  await page.goBack();
  await expect(page.locator('#homeTab')).toHaveAttribute('aria-selected', 'true');
  await page.goForward();
  await expect(page.locator('#historyTab')).toHaveAttribute('aria-selected', 'true');
  const card = id => page.locator(`#recordsHistoryResults [data-game-id="${id}"]`);

  await card('g2').getByRole('button', { name: 'Edit game' }).click();
  await expect(page.locator('#deleteGame')).toBeHidden();
  await page.goBack();
  await expect(page.locator('#historyTab')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#gameFormSection')).toBeHidden();

  await card('g1').getByRole('button', { name: 'Edit game' }).click();
  await expect(page).toHaveURL(/form=edit&game=g1/);
  await expect(page.locator('#deleteGame')).toBeVisible();
  await page.locator('.records-team-column.orange h4').click();
  await expect(page.locator('[name=winner][value=orange]')).toBeChecked();
  await expect(page.locator('.records-team-column.orange')).toHaveClass(/records-team-column--winner/);
  await page.reload();
  await expect(page.locator('#gameFormSection')).toBeVisible();
  await expect(page.locator('[name=winner][value=orange]')).toBeChecked();
  await expect(page.locator('#recordsStatus')).toContainText('Unsaved changes restored');
  await page.click('#cancelGame');
  await expect(card('g1')).toHaveClass(/records-match--highlight/);
  await card('g1').getByRole('button', { name: 'Edit game' }).click();
  await expect(page.locator('[name=winner][value=blue]')).toBeChecked();
  await page.locator('.records-team-column.orange h4').click();
  await page.click('#recordGameForm [type=submit]');
  await expect(page.locator('#recordsStatus')).toContainText('Game saved.');
  expect(saves).toHaveLength(1);
  expect(saves[0].winner).toBe('orange');
  await expect(page.locator('#historyTab')).toHaveAttribute('aria-selected', 'true');
  await expect(card('g1')).toHaveClass(/records-match--highlight/);

  await card('g1').getByRole('button', { name: 'Edit game' }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.click('#deleteGame');
  await expect(page.locator('#recordsUndoText')).toContainText('Game deleted');
  await expect(card('g1')).toHaveCount(0);
  await page.click('#undoDeleteGame');
  await expect(page.locator('#recordsStatus')).toContainText('Game restored.');
  await expect(card('g1')).toBeVisible();
  await expect(page.locator('#recordsUndo')).toBeHidden();

  await card('g1').getByRole('button', { name: 'Edit game' }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.click('#deleteGame');
  await page.click('#dismissUndo');
  await page.click('#recordsDeletedSummary');
  await page.locator('#recordsDeletedList').getByRole('button', { name: 'Restore' }).click();
  await expect(card('g1')).toBeVisible();
  await expect(page.locator('#recordsDeletedGames')).toBeHidden();

  await page.goto(url + '?records=ABCDEFGH&tab=dashboard&player=bob');
  await expect(page.locator('#dashboardTab')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#dashboardPlayer')).toHaveValue('bob');
  await expect(page).toHaveURL(/\?records&tab=dashboard&player=bob/);
  await page.click('#recordsHome');
  await page.click('#btnRecords');
  await expect(page.locator('#recordsGroup')).toBeVisible();
  expect(links).toBe(1);
});

test('only the player’s own dashboard celebrates new challenges and mastery, once across visits', async ({ page }) => {
  const game = index => ({
    id: 'win-' + index, season: 1, createdAt: `2026-06-0${index}T12:00:00.000Z`, winner: 'blue', winType: 'kills',
    players: [{ name: 'Alice', champion: 'arien', team: 'blue' }, { name: 'Bob', champion: 'bain', team: 'orange' }],
  });
  const games = [game(1), game(2)];
  const claimed = new Set();
  await page.route('**/api/groups**', route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    if (pathname.endsWith('/players')) return route.fulfill({ json: { playerNames: ['Alice', 'Bob'] } });
    if (pathname.endsWith('/dashboard-celebrations')) {
      const { name, achievements } = request.postDataJSON();
      expect(name).toBe('Alice');
      const unseen = achievements.filter(id => !claimed.has(id));
      unseen.forEach(id => claimed.add(id));
      return route.fulfill({ json: { unseen } });
    }
    return route.fulfill({ json: { code: 'ABCDEFGH', playerNames: ['Alice', 'Bob'], games } });
  });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  const join = async () => {
    await page.fill('#nameInput', 'Alice');
    await page.click('#btnRecords');
    await page.fill('#groupCodeInput', 'ABCDEFGH');
    await page.click('#joinGroupForm button');
  };
  await join();
  await page.click('#statsTab');
  await page.locator('#recordsStatsList summary').getByRole('button', { name: 'Bob', exact: true }).click();
  expect(claimed.size).toBe(0);
  const celebrations = page.locator('#dashboardCelebrations');
  await expect(celebrations).toBeEmpty();
  await page.selectOption('#dashboardPlayer', 'alice');
  await expect(celebrations).toContainText('On fire I');
  await expect(celebrations).toContainText('Arien · Level I');
  await expect(celebrations.locator('.records-celebration')).toHaveCSS('animation-name', 'records-celebrate');
  await expect(celebrations.getByRole('button', { name: /Arien · Level I/ })).toHaveCount(0);
  const firstChallenge = celebrations.getByRole('button', { name: /On fire I/ });
  await firstChallenge.focus();
  await page.keyboard.press('Enter');
  const dashboard = page.locator('#recordsDashboardContent');
  const challenges = dashboard.getByRole('tabpanel', { name: 'Challenges' });
  const firstCard = challenges.locator('[data-challenge="on-fire-1"]');
  await expect(dashboard.getByRole('tab', { name: 'Challenges' })).toHaveAttribute('aria-selected', 'true');
  await expect(firstCard).toBeFocused();
  await expect(firstCard).toBeInViewport();

  const check = page.waitForResponse('**/dashboard-celebrations');
  await page.reload();
  await expect(page.locator('#dashboardTab')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#dashboardPlayer')).toHaveValue('alice');
  expect(await (await check).json()).toEqual({ unseen: [] });
  await expect(celebrations).toBeEmpty();

  games.push(game(3), game(4), game(5));
  await page.click('#homeTab');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await reopenGroup(page);
  await expect(page.locator('#recordsTotalGames')).toHaveText('5');
  await page.click('#dashboardTab');
  await expect(celebrations).toContainText('Comfort pick');
  await expect(celebrations).toContainText('Arien · Level II');
  await expect(celebrations.getByText('Arien · Level I', { exact: true })).toHaveCount(0);
  await expect(celebrations.locator('.records-celebration')).toHaveCSS('animation-name', 'none');
  await dashboard.getByRole('tab', { name: 'Overview' }).click();
  await dashboard.locator('#dashboardPanel-challenges details').evaluate(details => { details.open = false; });
  await celebrations.getByRole('button', { name: /Comfort pick/ }).click();
  const comfortPick = challenges.locator('[data-challenge="comfort-pick"]');
  await expect(dashboard.getByRole('tab', { name: 'Challenges' })).toHaveAttribute('aria-selected', 'true');
  await expect(challenges.locator('details')).toHaveAttribute('open', '');
  await expect(comfortPick).toBeFocused();
  await expect(comfortPick).toBeInViewport();
  await celebrations.getByRole('button', { name: 'Dismiss' }).click();
  await expect(celebrations).toBeEmpty();
  await expect(page.locator('#dashboardPlayer')).toBeFocused();
});

test('history and stats share a season filter, group days, page results and filter by lineup', async ({ page }) => {
  const seasonOne = Array.from({ length: 22 }, (_, index) => ({
    id: 's1-' + (index + 1), season: 1, createdAt: `2026-05-${String(index + 1).padStart(2, '0')}T12:00:00.000Z`, winner: 'blue', winType: 'kills', recordedBy: 'Bob',
    players: [{ name: 'Alice', champion: 'arien', team: 'blue' }, { name: 'Bob', champion: 'bain', team: 'orange' }],
  }));
  const games = [
    { id: 's2-b', season: 2, createdAt: '2026-06-10T12:00:00.000Z', dayNumber: 2, winner: 'orange', winType: 'push', players: [
      { name: 'Alice', champion: 'arien', team: 'blue' }, { name: 'Carol', champion: 'cutter', team: 'orange' },
    ] },
    { id: 's2-a', season: 2, createdAt: '2026-06-10T12:00:00.000Z', dayNumber: 1, winner: 'blue', winType: 'kills', players: [
      { name: 'Alice', champion: 'arien', team: 'blue' }, { name: 'Carol', champion: 'cutter', team: 'blue' },
      { name: 'Bob', champion: 'bain', team: 'orange' }, { name: 'Dana', champion: 'brogan', team: 'orange' },
    ] },
    ...seasonOne,
  ];
  await page.route('**/api/groups**', route => {
    if (new URL(route.request().url()).pathname.endsWith('/players')) return route.fulfill({ json: { playerNames: ['Alice'] } });
    return route.fulfill({ json: { code: 'ABCDEFGH', playerNames: ['Alice'], currentSeason: 2, games } });
  });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.fill('#nameInput', 'Alice');
  await page.click('#btnRecords');
  await page.fill('#groupCodeInput', 'ABCDEFGH');
  await page.click('#joinGroupForm button');

  await page.click('#historyTab');
  await expect(page.locator('[data-game-id="s2-b"] .records-match-placement')).toHaveText(['Placement game 2/3', 'Placement game 2/3']);
  await expect(page.locator('[data-game-id="s2-a"] .records-match-placement')).toHaveText([
    'Placement game 1/3', 'Placement game 1/3', 'Placement game 1/3', 'Placement game 1/3',
  ]);
  await expect(page.locator('#recordsPeriodSeason')).toBeHidden();
  await expect(page.locator('#historyTeamSizeFilter')).toBeHidden();
  await expect(page.locator('#toggleRecordsFilters')).toHaveAttribute('aria-expanded', 'false');
  await page.click('#toggleRecordsFilters');
  await expect(page.locator('#recordsPeriodSeason')).toHaveValue('2');
  await expect(page.locator('.records-day-heading')).toHaveText([/Wednesday.* · 2 games/]);
  await page.selectOption('#historyTeamSizeFilter', '2');
  await expect(page.locator('#recordsHistoryResults [data-game-id]')).toHaveCount(1);
  await page.selectOption('#historyTeamSizeFilter', '');
  await expect(page.locator('#historyWithFilter')).toBeDisabled();
  await page.locator('[data-game-id="s2-a"]').getByRole('button', { name: 'Bob', exact: true }).click();
  await expect(page.locator('#dashboardTab')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#dashboardPlayer')).toHaveValue('bob');
  await expect(page.locator('#dashboardSeason')).toHaveValue('2');
  await page.click('#historyTab');
  await expect(page.locator('#historyPlayerFilter')).toHaveValue('');
  await page.fill('#historyPlayerFilter', 'Alice');
  await page.selectOption('#historyWithFilter', 'with:carol');
  await expect(page.locator('#recordsHistoryResults [data-game-id]')).toHaveAttribute('data-game-id', 's2-a');
  await page.selectOption('#historyWithFilter', 'against:carol');
  await expect(page.locator('#recordsHistoryResults [data-game-id]')).toHaveAttribute('data-game-id', 's2-b');
  await page.click('#clearHistoryFilters');
  await expect(page.locator('[data-game-id="s2-b"] [data-champion-page="cutter"]'))
    .toHaveAttribute('href', '#recordsChampionPage');

  await page.click('#homeTab');
  await page.locator('#recordsSeasonArchive').getByRole('button', { name: 'Matches' }).click();
  await expect(page.locator('#recordsArchiveNotice')).toHaveText('Season 1 archive · Read-only');
  const archived = page.locator('[data-game-id="s1-22"]');
  await expect(archived.getByText('Recorded by Bob')).toBeVisible();
  await expect(archived.getByRole('button', { name: 'Edit game' })).toHaveCount(0);
  await expect(archived.getByRole('button', { name: 'Copy game' })).toBeVisible();
  await expect(page.locator('#recordsHistoryResults [data-game-id]')).toHaveCount(20);
  await expect(page.locator('[data-game-id="s1-22"] .records-match-elo')).toHaveText([/^\+\d+$/, /^−\d+$/]);
  await expect(page.locator('[data-game-id="s1-3"] .records-match-elo')).toHaveCount(0);
  await expect(page.locator('[data-game-id="s1-3"] .records-match-placement')).toHaveText(['Placement game 3/3', 'Placement game 3/3']);
  await expect(page.locator('[data-game-id="s1-4"] .records-match-placement')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show more (2 left)' }).click();
  await expect(page.locator('#recordsHistoryResults [data-game-id]')).toHaveCount(22);

  await page.click('#homeTab');
  await page.locator('#recordsSeasonArchive').getByRole('button', { name: 'Leaderboard' }).click();
  await expect(page.locator('#recordsStatsList summary strong')).toHaveText(['Alice', 'Bob']);
  await page.selectOption('#recordsPeriodSeason', 'all');
  await expect(page.locator('#toggleRecordsFilters')).toHaveText('Filters (1)');
  await page.selectOption('#playerStatsSort', 'winRate');
  await expect(page.locator('#recordsStatsList summary strong')).toHaveText(['Alice', 'Carol', 'Bob', 'Dana']);
  await expect(page.locator('#recordsStatsList .records-stat', { hasText: 'Carol' })).toHaveClass(/records-stat--low-sample/);
  await expect(page.locator('#recordsStatsList .records-stat', { hasText: 'Carol' })).toContainText('100%');
  await expect(page.locator('#recordsStatsList .records-stat', { hasText: 'Alice' }).locator('.records-league')).toHaveText('Season 2 Placement 2/3');
  await page.selectOption('#recordsPeriodSeason', '2');
  await expect(page.locator('#recordsStatsList .records-stat', { hasText: 'Alice' }).locator('.records-league')).toHaveText('Placement 2/3');
  await expect(page.locator('#recordsStatsList .records-stat', { hasText: 'Alice' })).toContainText('1 wins / 2 games');
  await page.locator('#recordsStatsList summary').getByRole('button', { name: 'Carol', exact: true }).click();
  await expect(page.locator('#dashboardTab')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#dashboardPlayer')).toHaveValue('carol');
  await expect(page.locator('#recordsPeriodFilters')).toBeHidden();

  await page.click('#championsTab');
  await expect(page.locator('#recordsChampionStatsList .records-champion-total', { hasText: 'Arien' })).toContainText('picked in 100% of games');
  await expect(page.locator('#recordsChampionStatsList .records-champion-total', { hasText: 'Bain' })).toContainText('picked in 50% of games');
  await expect(page.locator('.records-unplayed summary')).toHaveText('Never played (28)');
  await page.check('#championRoleFilter input[value="Sniper"]');
  await expect(page.locator('#toggleRecordsFilters')).toHaveText('Filters (1)');
  await expect(page.locator('#recordsChampionStatsList .records-champion-total strong')).toHaveText(['Bain']);
  await page.check('#championRoleFilter input[value="Pusher"]');
  await expect(page.locator('[name=championRoleMatch][value=all]')).toBeChecked();
  await expect(page.locator('#recordsChampionStatsList')).toContainText('No Pusher + Sniper champions played');
  await page.check('[name=championRoleMatch][value=any]');
  await expect(page.locator('#recordsChampionStatsList .records-champion-total')).toHaveCount(3);
  await expect(page.locator('#recordsChampionStatsList .records-champion-total', { hasText: 'Cutter' })).toHaveCount(0);
  await expect(page.locator('.records-role-chip.active')).toHaveCount(2);
  await page.locator('.records-role-chip[data-role="Sniper"]').click();
  await expect(page.locator('#championRoleFilter input[value="Sniper"]')).not.toBeChecked();
  await expect(page.locator('#recordsChampionStatsList .records-champion-total strong')).toHaveText(['Arien', 'Brogan']);
  await page.locator('.records-role-chip[data-role="Pusher"]').click();
  await expect(page.locator('#championRoleFilter input:checked')).toHaveCount(0);
  await expect(page.locator('#recordsChampionStatsList .records-champion-total')).toHaveCount(4);
});
