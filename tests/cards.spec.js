const { test, expect } = require('@playwright/test');
const fs = require('fs');
const http = require('http');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CONTENT_TYPES = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.webp': 'image/webp',
};

test.describe('card gallery', () => {
  let server;
  let origin;

  test.beforeAll(async () => {
    server = http.createServer((request, response) => {
      const relativePath = decodeURIComponent(new URL(request.url, 'http://localhost').pathname).replace(/^[/\\]+/, '');
      const filePath = path.resolve(ROOT, relativePath);
      if (!filePath.startsWith(ROOT + path.sep)) {
        response.writeHead(403).end();
        return;
      }
      fs.readFile(filePath, (error, content) => {
        if (error) {
          response.writeHead(404).end();
          return;
        }
        response.writeHead(200, { 'Content-Type': CONTENT_TYPES[path.extname(filePath)] || 'application/octet-stream' });
        response.end(content);
      });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
  });

  test.afterAll(async () => {
    if (server) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  });

  test('filters by champion and opens a locally stored card image', async ({ page }) => {
    await page.route('https://goainittracker.onrender.com/socket.io/socket.io.js', route =>
      route.fulfill({ contentType: 'application/javascript', body: '' })
    );
    await page.goto(`${origin}/index.html`);
    await page.getByRole('link', { name: 'Browse Cards' }).click();
    await expect(page).toHaveURL(`${origin}/cards.html`);
    await expect(page.locator('#cardsStatus')).toContainText('Showing 601 of 601 cards');
    await page.selectOption('#championFilter', 'arien');
    await page.fill('#cardSearch', 'noble blade');

    const card = page.getByRole('button', { name: 'View Noble Blade by Arien' });
    await expect(card).toBeVisible();
    await expect(page.locator('.card-tile')).toHaveCount(1);
    await card.click();

    const preview = page.getByRole('dialog', { name: 'Noble Blade' });
    await expect(preview).toBeVisible();
    const image = preview.getByRole('img', { name: 'Noble Blade card' });
    await expect(image).toHaveAttribute('src', 'cards/images/arien-0.webp');
    await expect.poll(() => image.evaluate(element => element.naturalWidth)).toBeGreaterThan(0);
    await preview.getByRole('button', { name: 'Close card preview' }).click();
    await expect(preview).toBeHidden();
  });

  test('Game Records shows champion art and cards in place without reloading the group', async ({ page }) => {
    let groupLoads = 0;
    await page.route('https://goainittracker.onrender.com/socket.io/socket.io.js', route =>
      route.fulfill({ contentType: 'application/javascript', body: '' })
    );
    await page.route('**/api/groups**', route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname.endsWith('/players')) {
        return route.fulfill({ json: { playerNames: ['Alice'], added: false } });
      }
      if (pathname.endsWith('/ABCDEFGH')) groupLoads++;
      return route.fulfill({
        json: {
          code: 'ABCDEFGH',
          playerNames: ['Alice'],
          games: [{
            id: 'match-1',
            createdAt: '2026-06-01T12:00:00.000Z',
            winner: 'blue',
            winType: 'kills',
            players: [
              { name: 'Alice', champion: 'arien', team: 'blue' },
              { name: 'Bob', champion: 'cutter', team: 'orange' },
            ],
          }],
        },
      });
    });
    await page.goto(`${origin}/index.html`);
    await page.fill('#nameInput', 'Alice');
    await page.click('#btnRecords');
    await page.fill('#groupCodeInput', 'ABCDEFGH');
    await page.click('#joinGroup');
    await page.click('#historyTab');
    const championLink = page.locator('#recordsHistoryResults [data-game-id="match-1"] [data-champion-page="arien"]');
    await expect(championLink).toBeVisible();
    const loadedGroupRequests = groupLoads;

    await championLink.click();
    await expect(page.locator('#recordsChampionPage')).toBeVisible();
    await expect(page.locator('#recordsTabs')).toBeHidden();
    await expect(page.locator('#recordsCode')).toHaveText('ABCDEFGH');
    await expect(page.locator('#recordsChampionPageTitle')).toHaveText('Arien');
    await expect(page.locator('#recordsChampionArt')).toHaveAttribute('src', 'avatars_full/arien.webp');
    await expect(page.locator('#recordsChampionCardList > li')).toHaveCount(18);
    await expect(page).toHaveURL(/champion=arien/);

    const card = page.getByRole('button', { name: 'View Noble Blade' });
    await card.click();
    const preview = page.getByRole('dialog', { name: 'Noble Blade' });
    await expect(preview).toBeVisible();
    const image = preview.getByRole('img', { name: 'Noble Blade card' });
    await expect.poll(() => image.evaluate(element => element.naturalWidth)).toBeGreaterThan(0);
    await page.keyboard.press('Escape');

    await page.goBack();
    await expect(page.locator('#recordsChampionPage')).toBeHidden();
    await expect(page.locator('#historyTab')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#recordsCode')).toHaveText('ABCDEFGH');
    expect(groupLoads).toBe(loadedGroupRequests);

    await page.locator('#recordsHistoryResults [data-game-id="match-1"] [data-champion-page="arien"]').click();
    await page.locator('#recordsChampionBack').click();
    await expect(page.locator('#recordsChampionPage')).toBeHidden();
    await expect(page.locator('#historyTab')).toHaveAttribute('aria-selected', 'true');
    expect(groupLoads).toBe(loadedGroupRequests);
  });
});
