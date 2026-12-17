const { test, expect } = require('@playwright/test');
const path = require('path');
const { pathToFileURL } = require('url');

test('group games and player statistics are shared across devices', async ({ browser }) => {
  const games = [];
  const contexts = await Promise.all([browser.newContext(), browser.newContext({ viewport: { width: 375, height: 812 } })]);
  for (const context of contexts) {
    await context.route('**/api/groups**', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === 'POST' && url.pathname === '/api/groups') {
        return route.fulfill({ status: 201, json: { code: 'ABCDEFGH' } });
      }
      if (request.method() === 'POST' && url.pathname === '/api/groups/ABCDEFGH/games') {
        const game = { ...request.postDataJSON(), id: String(games.length), createdAt: new Date().toISOString() };
        games.unshift(game);
        return route.fulfill({ status: 201, json: game });
      }
      if (url.pathname === '/api/groups/ABCDEFGH') return route.fulfill({ json: { code: 'ABCDEFGH', games } });
      return route.fulfill({ status: 404, json: { error: 'Group not found.' } });
    });
  }
  const [first, second] = await Promise.all(contexts.map(context => context.newPage()));
  const url = pathToFileURL(path.join(__dirname, '..', 'index.html')).href;
  await first.goto(url);
  await first.click('#btnRecords');
  await first.click('#createGroup');
  await expect(first.locator('#recordsCode')).toHaveText('ABCDEFGH');
  await first.click('#showGameForm');
  await first.selectOption('[name=winner]', 'blue');
  await first.selectOption('[name=winType]', 'end-game-push');
  const rows = first.locator('.records-player-row');
  await rows.nth(0).locator('[name=player]').fill('Alice');
  await rows.nth(0).locator('[name=champion]').selectOption('arien');
  await rows.nth(1).locator('[name=player]').fill('Bob');
  await rows.nth(1).locator('[name=champion]').selectOption('bain');
  await first.click('button:has-text("Save game")');
  await expect(first.locator('#recordsHistory')).toContainText('End game push victory');
  expect(games[0].players).toEqual([{ name: 'Alice', champion: 'arien', team: 'blue' }, { name: 'Bob', champion: 'bain', team: 'orange' }]);

  await second.goto(url);
  await second.click('#btnRecords');
  await second.fill('#groupCodeInput', 'abcdefgh');
  await second.click('button:has-text("Open group")');
  await expect(second.locator('#recordsHistory')).toContainText('Alice');
  await second.click('#statsTab');
  await expect(second.locator('#recordsStats')).toContainText('100%');
  await expect(second.locator('#recordsStats')).toContainText('0%');
  await second.locator('summary', { hasText: 'Alice' }).click();
  await expect(second.locator('#recordsStats')).toContainText('Arien');
  expect(await second.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await second.click('#showGameForm');
  await second.selectOption('[name=winner]', 'orange');
  await second.selectOption('[name=winType]', 'kills');
  const secondRows = second.locator('.records-player-row');
  await secondRows.nth(0).locator('[name=player]').fill('alice');
  await secondRows.nth(0).locator('[name=champion]').selectOption('arien');
  await secondRows.nth(1).locator('[name=player]').fill('Bob');
  await secondRows.nth(1).locator('[name=champion]').selectOption('brogan');
  await second.click('button:has-text("Save game")');
  await expect(second.locator('#recordsStats')).toContainText('50%');
  await first.click('#refreshRecords');
  await expect(first.locator('#recordsHistory')).toContainText('Kills victory');
  await first.click('#statsTab');
  await expect(first.locator('#recordsStats')).toContainText('1 wins / 2 games');
  await Promise.all(contexts.map(context => context.close()));
});

test('reports an unavailable records service', async ({ page }) => {
  await page.route('**/api/groups', route => route.fulfill({ status: 503, json: { error: 'Game records are unavailable. Please try again later.' } }));
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.click('#btnRecords');
  await page.click('#createGroup');
  await expect(page.locator('#recordsStatus')).toContainText('unavailable');
  await expect(page.locator('#createGroup')).toBeEnabled();
});

test('creates a group with a custom code', async ({ page }) => {
  let submittedCode;
  await page.route('**/api/groups', async route => {
    submittedCode = route.request().postDataJSON().code;
    return route.fulfill({ status: 201, json: { code: submittedCode } });
  });
  await page.goto(pathToFileURL(path.join(__dirname, '..', 'index.html')).href);
  await page.click('#btnRecords');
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
  await page.click('#btnRecords');
  await page.fill('#createGroupCodeInput', 'mystery2');
  await page.click('#createGroup');
  await expect(page.locator('#recordsStatus')).toContainText('already in use');
  await expect(page.locator('#createGroup')).toBeEnabled();
});