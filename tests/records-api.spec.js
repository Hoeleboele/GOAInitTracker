const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createRequire } = require('module');

test('creator permissions protect roster management and removal preserves games', async () => {
  const documents = new Map();
  const games = new Map();
  const db = {
    settings() {},
    collection() {
      return {
        doc(code) {
          return {
            code,
            async create(data) {
              if (documents.has(code)) throw Object.assign(new Error('exists'), { code: 6 });
              documents.set(code, { ...data });
            },
            async get() {
              const data = documents.get(code);
              return { exists: !!data, get: field => data && data[field] };
            },
            collection() {
              return {
                orderBy() { return { get: async () => ({ docs: (games.get(code) || []).map((data, index) => ({ id: String(index), data: () => data })) }) }; },
                doc(id) {
                  return {
                    id, code, gameId: id,
                    async get() {
                      const data = (games.get(code) || [])[Number(id)];
                      return { exists: !!data, data: () => data };
                    },
                  };
                },
                async add(data) {
                  const saved = games.get(code) || [];
                  saved.push(data);
                  games.set(code, saved);
                  return { id: String(saved.length - 1) };
                },
              };
            },
          };
        },
      };
    },
    async runTransaction(callback) {
      return callback({
        get: ref => ref.get(),
        update: (ref, data) => {
          if (ref.gameId !== undefined) {
            const saved = games.get(ref.code);
            saved[Number(ref.gameId)] = { ...saved[Number(ref.gameId)], ...data };
          } else documents.set(ref.code, { ...documents.get(ref.code), ...data });
        },
      });
    },
  };
  const serverPath = path.join(__dirname, '..', 'Server', 'server.js');
  const serverRequire = createRequire(serverPath);
  const admin = { credential: { cert: () => ({}) }, initializeApp() {}, firestore: () => db };
  const source = fs.readFileSync(serverPath, 'utf8').split('const server = http.createServer(app);')[0];
  const context = { require: name => name === 'firebase-admin' ? admin : serverRequire(name), process: { env: { FIREBASE_SERVICE_ACCOUNT: '{}' } }, console, Buffer, module: { exports: {} } };
  vm.runInNewContext(source + '\nmodule.exports = app;', context, { filename: serverPath });
  const server = await new Promise(resolve => {
    const listener = context.module.exports.listen(0, '127.0.0.1', () => resolve(listener));
  });
  try {
    const base = `http://127.0.0.1:${server.address().port}/api/groups`;
    async function call(url, body, headers = {}, method = 'POST') {
      const response = await fetch(base + url, body === undefined ? { headers } : {
        method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
      });
      return { status: response.status, data: await response.json() };
    }
    const created = await call('', { code: 'ABCDEFGH', name: 'Host' });
    expect(created.status).toBe(201);
    const token = created.data.creatorToken;
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(documents.get('ABCDEFGH').creatorTokenHash).not.toBe(token);
    await call('/ABCDEFGH/players', { name: 'Alice' });
    await call('/ABCDEFGH/players', { name: 'Bob' });
    await call('/ABCDEFGH/games', { winner: 'blue', winType: 'kills', players: [
      { name: 'Alice', champion: 'arien', team: 'blue' }, { name: 'Bob', champion: 'bain', team: 'orange' },
    ] });
    const original = games.get('ABCDEFGH')[0];
    const changed = { winner: 'orange', winType: 'push', players: [
      { name: ' Alice ', champion: 'arien', team: 'blue' }, { name: 'Bob', champion: 'brogan', team: 'orange' },
    ] };
    expect((await call('/ABCDEFGH/games/0', { ...changed, players: [changed.players[0], changed.players[0]] }, {}, 'PUT')).status).toBe(400);
    expect((await call('/ABCDEFGH/games/99', changed, {}, 'PUT')).status).toBe(404);
    expect((await call('/MISSING2/games/0', changed, {}, 'PUT')).status).toBe(404);
    const edited = await call('/ABCDEFGH/games/0', changed, {}, 'PUT');
    expect(edited.status).toBe(200);
    expect(edited.data.createdAt).toBe(original.createdAt);
    expect(edited.data.players[0].name).toBe('Alice');
    expect((await call('/ABCDEFGH')).data.games[0].winner).toBe('orange');
    expect((await call('/ABCDEFGH/manage-players', { action: 'remove', name: 'Alice', actorName: 'Host' })).status).toBe(403);
    expect((await call('/ABCDEFGH/manage-players', { action: 'grant', name: 'Alice', creatorToken: 'invalid' })).status).toBe(403);
    expect((await call('/ABCDEFGH/manage-players', { action: 'grant', name: 'Missing', creatorToken: token })).status).toBe(404);
    expect((await call('/ABCDEFGH/manage-players', { action: 'grant', name: 'alice', creatorToken: token })).data.creatorNames).toEqual(['Alice']);
    const granted = await call('/ABCDEFGH?name=ALICE');
    expect(granted.data.isCreator).toBe(true);
    expect(granted.data.creatorTokenHash).toBeUndefined();
    expect((await call('/ABCDEFGH?name=Host')).data.isCreator).toBe(false);
    expect((await call('/ABCDEFGH', undefined, { 'X-Creator-Token': token })).data.isCreator).toBe(true);
    const removed = await call('/ABCDEFGH/manage-players', { action: 'remove', name: 'aLiCe', actorName: 'ALICE' });
    expect(removed.data.playerNames).toEqual(['Host', 'Bob']);
    expect(removed.data.creatorNames).toEqual([]);
    expect(removed.data.isCreator).toBe(false);
    expect((await call('/ABCDEFGH/manage-players', { action: 'remove', name: 'Bob', actorName: 'Alice' })).status).toBe(403);
    expect((await call('/ABCDEFGH')).data.games[0].players[0].name).toBe('Alice');
    await call('/ABCDEFGH/players', { name: 'Alice' });
    expect((await call('/ABCDEFGH?name=Alice')).data.isCreator).toBe(false);
    documents.set('LEGACY22', { playerNames: ['Host'] });
    expect((await call('/LEGACY22/manage-players', { action: 'grant', name: 'Host', actorName: 'Host' })).status).toBe(403);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
