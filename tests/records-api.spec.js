const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createRequire } = require('module');

async function withRecordsApi(run, env = {}) {
  const documents = new Map();
  const games = new Map();
  const db = {
    settings() {},
    collection(name) {
      // Groups keep their bare code as the key so existing assertions can read documents.get(code).
      const key = id => name === 'recordGroups' ? id : name + '/' + id;
      return {
        async get() {
          return { docs: Array.from(documents).filter(([id]) => !id.includes('/')).map(([id, data]) => ({ id, get: field => data[field] })) };
        },
        doc(id) {
          const code = key(id);
          return {
            code, id,
            async create(data) {
              if (documents.has(code)) throw Object.assign(new Error('exists'), { code: 6 });
              documents.set(code, { ...data });
            },
            async get() {
              const data = documents.get(code);
              return { exists: !!data, get: field => data && data[field] };
            },
            collection(name) {
              if (name !== 'games') return {
                async get() {
                  const prefix = `${code}/${name}/`;
                  return { docs: Array.from(documents).filter(([key]) => key.startsWith(prefix)).map(([key, data]) => ({ id: key.slice(prefix.length), data: () => data })) };
                },
                doc(id) {
                  const key = `${code}/${name}/${id}`;
                  return { code: key, id, async get() {
                    const data = documents.get(key);
                    return { exists: !!data, data: () => data, get: field => data?.[field] };
                  } };
                },
              };
              const allGames = async () => ({ docs: (games.get(code) || []).flatMap((data, index) => data ? [{
                id: String(index), ref: { id: String(index), code, gameId: String(index) }, data: () => data,
              }] : []) });
              return {
                get: allGames,
                count() { return { get: async () => ({ data: () => ({ count: (games.get(code) || []).filter(Boolean).length }) }) }; },
                orderBy() { return { get: allGames }; },
                doc(id) {
                  if (id === undefined) id = String((games.get(code) || []).length);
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
    async recursiveDelete(ref) {
      documents.delete(ref.code);
      games.delete(ref.code);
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
        set: (ref, data) => {
          if (ref.gameId === undefined) { documents.set(ref.code, { ...data }); return; }
          const saved = games.get(ref.code) || [];
          saved[Number(ref.gameId)] = data;
          games.set(ref.code, saved);
        },
        delete: ref => {
          if (ref.gameId === undefined) documents.delete(ref.code);
          else delete games.get(ref.code)[Number(ref.gameId)];
        },
      });
    },
  };
  const serverPath = path.join(__dirname, '..', 'Server', 'server.js');
  const serverRequire = createRequire(serverPath);
  const admin = { credential: { cert: () => ({}) }, initializeApp() {}, firestore: () => db };
  const source = fs.readFileSync(serverPath, 'utf8').split('const server = http.createServer(app);')[0];
  const context = { require: name => name === 'firebase-admin' ? admin : serverRequire(name), process: { env: { FIREBASE_SERVICE_ACCOUNT: '{}', ...env } }, console, Buffer, module: { exports: {} } };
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
    await run({ call, documents, games, origin: `http://127.0.0.1:${server.address().port}` });
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

test('creator permissions protect roster management and removal preserves games', async () => {
  await withRecordsApi(async ({ call, documents, games }) => {
    const created = await call('', { code: 'ABCDEFGH', name: ' h o s t ' });
    expect(created.status).toBe(201);
    expect(created.data.playerNames).toEqual(['Host']);
    const token = created.data.creatorToken;
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(documents.get('ABCDEFGH').creatorTokenHash).not.toBe(token);
    await call('/ABCDEFGH/players', { name: 'Alice', actorName: 'Host' });
    await call('/ABCDEFGH/players', { name: 'Bob', actorName: 'Host' });
    expect((await call('/ABCDEFGH')).data.dashboardPreferences).toEqual([]);
    expect((await call('/MISSING2/dashboard-preference', { name: 'Alice', champion: 'arien' }, {}, 'PUT')).status).toBe(404);
    expect((await call('/ABCDEFGH/dashboard-preference', { name: 'Missing', champion: 'arien' }, {}, 'PUT')).status).toBe(403);
    for (const champion of [null, 3, '../arien', 'a'.repeat(31)]) {
      expect((await call('/ABCDEFGH/dashboard-preference', { name: 'Alice', champion }, {}, 'PUT')).status).toBe(400);
    }
    for (const extra of [
      { accent: 'url(javascript:)' },
      { lineup: { main: '../arien', backup: '', learning: '' } },
      { lineup: { main: 'arien', backup: 'arien', learning: '' } },
    ]) {
      expect((await call('/ABCDEFGH/dashboard-preference', { name: 'Alice', champion: '', ...extra }, {}, 'PUT')).status).toBe(400);
    }
    const preference = await call('/ABCDEFGH/dashboard-preference', {
      name: ' a lICE ', champion: 'arien', accent: 'violet',
      lineup: { main: 'arien', backup: 'bain', learning: '' },
    }, {}, 'PUT');
    expect(preference.data.preference).toEqual({
      name: 'Alice', champion: 'arien', accent: 'violet',
      lineup: { main: 'arien', backup: 'bain', learning: '' },
    });
    await call('/ABCDEFGH/dashboard-preference', { name: 'Bob', champion: 'bain' }, {}, 'PUT');
    await call('/ABCDEFGH/dashboard-preference', { name: 'ALICE', champion: 'brogan' }, {}, 'PUT');
    expect((await call('/ABCDEFGH')).data.dashboardPreferences).toEqual([
      { name: 'Bob', champion: 'bain', accent: 'auto', lineup: { main: '', backup: '', learning: '' } },
      { name: 'Alice', champion: 'brogan', accent: 'violet', lineup: { main: 'arien', backup: 'bain', learning: '' } },
    ]);
    await call('/ABCDEFGH/dashboard-preference', {
      name: 'Alice', champion: '', accent: 'auto',
      lineup: { main: '', backup: '', learning: '' },
    }, {}, 'PUT');
    expect((await call('/ABCDEFGH')).data.dashboardPreferences).toEqual([
      { name: 'Bob', champion: 'bain', accent: 'auto', lineup: { main: '', backup: '', learning: '' } },
    ]);
    await call('/ABCDEFGH/games', { actorName: ' h o s t ', winner: 'blue', winType: 'kills', players: [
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
    const datedEdit = await call('/ABCDEFGH/games/0', { ...changed, playedOn: '2026-06-29' }, {}, 'PUT');
    expect(datedEdit.status).toBe(200);
    expect(datedEdit.data.createdAt).toBe('2026-06-29T12:00:00.000Z');
    const orderEdit = await call('/ABCDEFGH/games/0', { ...changed, playedOn: '2026-06-29', dayNumber: 2 }, {}, 'PUT');
    expect(orderEdit.data.dayNumber).toBe(2);
    expect((await call('/ABCDEFGH')).data.games[0].dayNumber).toBe(2);
    expect((await call('/ABCDEFGH/games/0', { ...changed, dayNumber: 1.5 }, {}, 'PUT')).status).toBe(400);
    const clearedOrder = await call('/ABCDEFGH/games/0', { ...changed, dayNumber: null }, {}, 'PUT');
    expect(clearedOrder.data.dayNumber).toBeNull();
    expect((await call('/ABCDEFGH/games/0', { ...changed, playedOn: '2026-02-30' }, {}, 'PUT')).status).toBe(400);
    expect((await call('/ABCDEFGH')).data.games[0].winner).toBe('orange');
    expect((await call('/ABCDEFGH')).data.games[0].createdAt).toBe('2026-06-29T12:00:00.000Z');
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
    const requested = await call('/ABCDEFGH/players', { name: 'Alice' });
    expect(requested.data).toMatchObject({ added: false, requested: true });
    expect(requested.data.playerNames).toEqual(['Host', 'Bob']);
    expect((await call('/ABCDEFGH?name=Host')).data.joinRequests).toEqual(['Alice']);
    expect((await call('/ABCDEFGH?name=Bob')).data.joinRequests).toEqual(['Alice']);
    expect((await call('/ABCDEFGH?requester=alice')).data).toMatchObject({ pendingRequest: true, joinRequests: [] });
    expect((await call('/ABCDEFGH/join-requests', { name: 'Alice', action: 'approve', actorName: 'Alice' })).status).toBe(403);
    expect((await call('/ABCDEFGH/join-requests', { name: 'Alice', action: 'approve', actorName: 'Bob' })).data.playerNames).toEqual(['Host', 'Bob', 'Alice']);
    expect((await call('/ABCDEFGH?name=Host')).data.joinRequests).toEqual([]);
    expect((await call('/ABCDEFGH?name=Alice')).data.isCreator).toBe(false);
    documents.set('LEGACY22', { playerNames: ['Host'] });
    expect((await call('/LEGACY22/manage-players', { action: 'grant', name: 'Host', actorName: 'Host' })).status).toBe(403);
    documents.set('LEGACY33', { playerNames: ['alice smith', ' AliceSmith ', 'bob'], creatorNames: ['alice smith'] });
    games.set('LEGACY33', [{ createdAt: original.createdAt, winner: 'blue', winType: 'kills', players: [
      { name: 'alice smith', champion: 'arien', team: 'blue' }, { name: 'bob', champion: 'bain', team: 'orange' },
    ] }]);
    const legacy = await call('/LEGACY33?name=AliceSmith');
    expect(legacy.data.playerNames).toEqual(['Alicesmith', 'Bob']);
    expect(legacy.data.creatorNames).toEqual(['Alicesmith']);
    expect(legacy.data.isCreator).toBe(true);
    expect(legacy.data.games[0].players[0].name).toBe('Alicesmith');
    expect((await call('/LEGACY33/players', { name: ' aLICe smith ' })).data.added).toBe(false);
    expect((await call('/LEGACY33/players', { name: ' c arol ', actorName: 'bob' })).data.playerNames).toEqual(['Alicesmith', 'Bob', 'Carol']);
    expect((await call('/LEGACY33/players', { name: ' 2 fast ', actorName: 'bob' })).data.playerNames).toContain('2fast');
    const duplicate = { actorName: 'Bob', winner: 'blue', winType: 'kills', players: [
      { name: 'alice smith', champion: 'arien', team: 'blue' }, { name: 'ALICESMITH', champion: 'bain', team: 'orange' },
    ] };
    expect((await call('/LEGACY33/games', duplicate)).status).toBe(400);
    duplicate.players[1].name = 'b ob';
    const normalized = await call('/LEGACY33/games', duplicate);
    expect(normalized.data.players.map(player => player.name)).toEqual(['Alicesmith', 'Bob']);
    expect((await call('/LEGACY33/manage-players', { action: 'remove', name: 'alice smith', actorName: 'AliceSmith' })).data.creatorNames).toEqual([]);
    expect((await call('/LEGACY33?name=AliceSmith')).data.isCreator).toBe(false);

    const backup = {
      format: 'goa-group-backup', version: 1, playerNames: ['Alice', 'Bob'],
      games: [{ id: '0', createdAt: '2026-03-01T10:20:30.000Z', dayNumber: 3, winner: 'blue', winType: 'kills', players: [
        { name: 'Alice', champion: 'arien', team: 'blue' }, { name: 'Bob', champion: 'bain', team: 'orange' },
      ] }],
    };
    const before = JSON.stringify({ documents: documents.get('ABCDEFGH'), games: games.get('ABCDEFGH') });
    expect((await call('/ABCDEFGH/backup', { ...backup, version: 2 }, {}, 'PUT')).status).toBe(400);
    expect((await call('/ABCDEFGH/backup', { ...backup, games: [backup.games[0], backup.games[0]] }, {}, 'PUT')).status).toBe(400);
    expect((await call('/ABCDEFGH/backup', { ...backup, games: [{ ...backup.games[0], createdAt: 'bad' }] }, {}, 'PUT')).status).toBe(400);
    expect((await call('/ABCDEFGH/backup', { ...backup, games: [{ ...backup.games[0], dayNumber: 0 }] }, {}, 'PUT')).status).toBe(400);
    expect((await call('/ABCDEFGH/backup', { ...backup, games: [{ ...backup.games[0], players: [] }] }, {}, 'PUT')).status).toBe(400);
    expect(JSON.stringify({ documents: documents.get('ABCDEFGH'), games: games.get('ABCDEFGH') })).toBe(before);
    expect((await call('/MISSING2/backup', backup, {}, 'PUT')).status).toBe(404);
    const tooMany = { ...backup, games: Array.from({ length: 1001 }, (_, index) => ({ ...backup.games[0], id: String(index) })) };
    expect((await call('/ABCDEFGH/backup', tooMany, {}, 'PUT')).status).toBe(400);
    expect(JSON.stringify({ documents: documents.get('ABCDEFGH'), games: games.get('ABCDEFGH') })).toBe(before);
    await call('/ABCDEFGH/games', { actorName: 'Bob', winner: 'orange', winType: 'push', players: backup.games[0].players });
    const creatorHash = documents.get('ABCDEFGH').creatorTokenHash;
    const creatorNames = documents.get('ABCDEFGH').creatorNames;
    const restored = await call('/ABCDEFGH/backup', backup, {}, 'PUT');
    expect(restored.status).toBe(200);
    expect(restored.data).toEqual({ playerNames: backup.playerNames, games: backup.games, currentSeason: 1, canUndoSeasonEnd: false });
    expect((await call('/ABCDEFGH')).data.games).toEqual(backup.games);
    expect(documents.get('ABCDEFGH').creatorTokenHash).toBe(creatorHash);
    expect(documents.get('ABCDEFGH').creatorNames).toEqual(creatorNames);
    expect((await call('/ABCDEFGH/backup', { ...backup, playerNames: [], games: [] }, {}, 'PUT')).status).toBe(200);
    expect((await call('/ABCDEFGH')).data.games).toEqual([]);
    const thousand = { ...backup, games: Array.from({ length: 1000 }, (_, index) => ({ ...backup.games[0], id: String(index) })) };
    const existing = [];
    for (let index = 1000; index < 2000; index++) existing[index] = backup.games[0];
    games.set('ABCDEFGH', existing);
    const largeRestore = await call('/ABCDEFGH/backup', thousand, {}, 'PUT');
    expect(largeRestore.status).toBe(200);
    expect(largeRestore.data.games).toHaveLength(1000);
    const exported = await call('/ABCDEFGH/backup');
    expect(exported.status).toBe(200);
    expect(exported.data).toEqual({ ...thousand, currentSeason: 1 });
    expect((await call('/ABCDEFGH')).data.games).toHaveLength(1000);
    games.get('ABCDEFGH')[2000] = backup.games[0];
    const rejectedExport = await call('/ABCDEFGH/backup');
    expect(rejectedExport.status).toBe(400);
    expect(rejectedExport.data.error).toContain('1,000 games');
    expect((await call('/ABCDEFGH')).data.games).toHaveLength(1001);
    const largeChampion = 'a'.repeat(900000);
    games.set('ABCDEFGH', Array.from({ length: 12 }, () => ({
      ...backup.games[0], players: [{ name: 'Alice', champion: largeChampion, team: 'blue' }, backup.games[0].players[1]],
    })));
    const oversizedExport = await call('/ABCDEFGH/backup');
    expect(oversizedExport.status).toBe(400);
    expect(oversizedExport.data.error).toContain('10 MB');
  });
});

test('season rollover requires the owner token, preserves game seasons, and only undoes an empty rollover', async () => {
  await withRecordsApi(async ({ call, games, origin }) => {
    const code = '/ABCDEFGH';
    const { data: { creatorToken } } = await call('', { code: code.slice(1), name: 'Host' });
    const auth = { 'X-Creator-Token': creatorToken };
    const match = { actorName: ' a l i c e ', winner: 'blue', winType: 'kills', playedOn: '2026-03-01', players: [
      { name: 'Alice', champion: 'arien', team: 'blue' }, { name: 'Bob', champion: 'bain', team: 'orange' },
    ] };
    const season = (action, expectedSeason, headers = auth) =>
      call(code + '/season', { action, expectedSeason, actorName: 'Alice' }, headers);
    await call(code + '/players', { name: 'Alice', actorName: 'Host' });
    await call(code + '/manage-players', { action: 'grant', name: 'Alice', creatorToken });
    expect((await call(code + '?name=Alice')).data).toMatchObject({ currentSeason: 1, isCreator: true, canManageSeasons: false });

    // Games saved before the seasons feature have no season field.
    const legacy = (await call(code + '/games', match)).data;
    expect(legacy.recordedBy).toBe('Alice');
    delete games.get('ABCDEFGH')[0].season;
    expect((await season('end', 1, {})).status).toBe(403);
    expect((await season('end', 1.5)).status).toBe(400);
    expect((await season('end', 1)).data).toEqual({ currentSeason: 2, canUndoSeasonEnd: true });
    const edit = { ...match, playedOn: '2026-12-01', actorName: 'Host', recordedBy: 'Host' };
    expect((await call(code + '/games/' + legacy.id, edit, {}, 'PUT')).status).toBe(409);
    expect((await season('end', 1)).status).toBe(409);
    expect((await season('undo', 2, {})).status).toBe(403);
    expect((await season('undo', 2)).data).toEqual({ currentSeason: 1, canUndoSeasonEnd: false });
    expect((await call(code, undefined, auth)).data).toMatchObject({ currentSeason: 1, canManageSeasons: true, games: [{ id: legacy.id }] });
    expect((await call(code + '/games/' + legacy.id, edit, {}, 'PUT')).data)
      .toMatchObject({ createdAt: '2026-12-01T12:00:00.000Z', recordedBy: 'Alice' });

    await season('end', 1);
    expect((await call(code + '/games/' + legacy.id, edit, {}, 'PUT')).status).toBe(409);
    expect((await call(code)).data.canUndoSeasonEnd).toBe(true);
    expect((await call(code + '/games', { ...match, actorName: undefined })).status).toBe(400);
    expect((await call(code + '/games', { ...match, actorName: 'Stranger' })).status).toBe(403);
    const saved = await call(code + '/games', match);
    expect(saved.data.season).toBe(2);
    expect((await call(code + '/games/' + saved.data.id, { ...match, playedOn: '2026-02-01' }, {}, 'PUT')).data.season).toBe(2);
    expect((await season('undo', 2)).status).toBe(409);
    expect((await season('end', 2)).data).toEqual({ currentSeason: 3, canUndoSeasonEnd: true });

    const { data: backup } = await call(code + '/backup');
    expect(backup).toMatchObject({ currentSeason: 3, games: [{ id: legacy.id, recordedBy: 'Alice' }, { id: saved.data.id, season: 2, recordedBy: 'Alice' }] });
    expect((await call(code + '/backup', { ...backup, games: [] }, auth, 'PUT')).status).toBe(409);
    expect((await call(code + '/backup', { ...backup, currentSeason: 2 }, auth, 'PUT')).status).toBe(409);
    expect((await call(code + '/backup', { ...backup, games: backup.games.map(game => ({ ...game, recordedBy: 'Host' })) }, auth, 'PUT')).status).toBe(409);
    expect((await call(code + '/backup', backup, auth, 'PUT')).status).toBe(200);
    expect((await call(code + '/backup')).data).toEqual(backup);
    const adminHeaders = { Authorization: 'Bearer ' + 'x'.repeat(32) };
    const deleteArchived = await fetch(origin + '/api/admin/groups' + code + '/games/' + legacy.id, { method: 'DELETE', headers: adminHeaders });
    expect(deleteArchived.status).toBe(409);
    const destination = '/NEWHOME2';
    const created = await call('', { code: destination.slice(1), name: 'Owner' });
    const destinationAuth = { 'X-Creator-Token': created.data.creatorToken };
    expect((await call(destination + '/backup', backup, {}, 'PUT')).status).toBe(403);
    expect((await call(destination + '/backup', { ...backup, currentSeason: 1 }, destinationAuth, 'PUT')).status).toBe(400);
    expect((await call(destination + '/backup', backup, destinationAuth, 'PUT')).data)
      .toMatchObject({ currentSeason: 3, canUndoSeasonEnd: false, games: backup.games });
    expect((await call(destination + '/backup')).data).toEqual(backup);
  }, { ADMIN_TOKEN: 'x'.repeat(32) });
});

test('dashboard celebrations only return newly claimed achievements for each group member', async () => {
  await withRecordsApi(async ({ call }) => {
    await call('', { code: 'ABCDEFGH', name: 'Alice' });
    await call('/ABCDEFGH/players', { name: 'Bob', actorName: 'Alice' });
    const claim = (name, achievements) => call('/ABCDEFGH/dashboard-celebrations', { name, achievements });
    const first = ['challenge:on-fire-1', 'mastery:arien:1'];
    expect((await claim('Stranger', first)).status).toBe(403);
    expect((await claim('Alice', ['mastery:arien:6'])).status).toBe(400);
    expect((await claim(' a l i c e ', [...first, first[0]])).data.unseen).toEqual(first);
    expect((await claim('ALICE', first)).data.unseen).toEqual([]);
    expect((await claim('Alice', [...first, 'mastery:arien:2'])).data.unseen).toEqual(['mastery:arien:2']);
    expect((await claim('Bob', first)).data.unseen).toEqual(first);
  });
});

test('admin API requires the admin token and can list and delete groups, remove and merge players, and delete matches', async () => {
  const adminToken = 'a'.repeat(40);
  await withRecordsApi(async ({ documents, games, origin }) => {
    async function admin(url, body, method = body === undefined ? 'GET' : 'POST', auth = adminToken) {
      const response = await fetch(origin + '/api/admin' + url, {
        method, headers: { Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, data: await response.json() };
    }
    const game = (blue, orange) => ({ createdAt: '2026-06-01T12:00:00.000Z', winner: 'blue', winType: 'kills', players: [
      { name: blue, champion: 'arien', team: 'blue' }, { name: orange, champion: 'bain', team: 'orange' },
    ] });
    documents.set('ABCDEFGH', { createdAt: '2026-01-01T00:00:00.000Z', playerNames: ['Alice', 'Ali', 'Bob', 'Carol'], creatorNames: ['Ali'],
      dashboardPreferences: [{ name: 'Ali', champion: 'arien' }], joinRequests: ['Alice2'] });
    games.set('ABCDEFGH', [game('Ali', 'Bob'), game('Alice2', 'Bob'), game('Alice', 'Carol')]);
    documents.set('OTHER234', { createdAt: '2026-02-01T00:00:00.000Z', playerNames: ['Zed'] });

    expect((await admin('/groups', undefined, 'GET', 'b'.repeat(40))).status).toBe(401);
    expect((await fetch(origin + '/api/admin/groups')).status).toBe(401);
    const list = await admin('/groups');
    expect(list.data.groups.map(group => [group.code, group.gameCount])).toEqual([['OTHER234', 0], ['ABCDEFGH', 3]]);

    expect((await admin('/groups/ABCDEFGH/merge-players', { sources: ['Ali', 'Carol'], target: 'Alice' })).status).toBe(409);
    expect(games.get('ABCDEFGH')[0].players[0].name).toBe('Ali');
    expect((await admin('/groups/ABCDEFGH/merge-players', { sources: ['Alice'], target: 'alice' })).status).toBe(400);
    const merged = await admin('/groups/ABCDEFGH/merge-players', { sources: ['ali', 'Alice2'], target: 'Alice' });
    expect(merged.status).toBe(200);
    expect(merged.data).toMatchObject({ renamedGames: 2, playerNames: ['Bob', 'Carol', 'Alice'], creatorNames: ['Alice'], joinRequests: [],
      dashboardPreferences: [{ name: 'Alice', champion: 'arien' }] });
    expect(games.get('ABCDEFGH').map(saved => saved.players[0].name)).toEqual(['Alice', 'Alice', 'Alice']);

    expect((await admin('/groups/ABCDEFGH/remove-player', { name: 'Nobody' })).status).toBe(404);
    const removed = await admin('/groups/ABCDEFGH/remove-player', { name: 'alice' });
    expect(removed.data).toMatchObject({ playerNames: ['Bob', 'Carol'], creatorNames: [], dashboardPreferences: [] });
    expect(games.get('ABCDEFGH')).toHaveLength(3);

    expect((await admin('/groups/ABCDEFGH/games/99', undefined, 'DELETE')).status).toBe(404);
    expect((await admin('/groups/ABCDEFGH/games/1', undefined, 'DELETE')).data).toEqual({ deleted: '1' });
    const detail = await admin('/groups/abcdefgh');
    expect(detail.data.code).toBe('ABCDEFGH');
    expect(detail.data.games.map(saved => saved.id)).toEqual(['0', '2']);

    expect((await admin('/groups/MISSING2', undefined, 'DELETE')).status).toBe(404);
    expect((await admin('/groups/abcdefgh', undefined, 'DELETE')).data).toEqual({ deleted: 'ABCDEFGH' });
    expect(documents.has('ABCDEFGH')).toBe(false);
    expect(games.has('ABCDEFGH')).toBe(false);
    expect((await admin('/groups')).data.groups.map(group => group.code)).toEqual(['OTHER234']);
  }, { ADMIN_TOKEN: adminToken });

  await withRecordsApi(async ({ origin }) => {
    const response = await fetch(origin + '/api/admin/groups', { headers: { Authorization: 'Bearer ' } });
    expect(response.status).toBe(404);
  });
});

test('members delete their own games into a restorable archive', async () => {
  await withRecordsApi(async ({ call, documents, games }) => {
    const { creatorToken, playerToken: hostToken } = (await call('', { code: 'ABCDEFGH', name: 'Host' })).data;
    expect(documents.get('ABCDEFGH').playerTokenHashes.host).toMatch(/^[a-f0-9]{64}$/);
    expect((await call('/ABCDEFGH?name=Host', undefined, { 'X-Player-Token': hostToken })).data.verifiedPlayer).toBe('Host');
    await call('/ABCDEFGH/players', { name: 'Alice', actorName: 'Host' });
    await call('/ABCDEFGH/players', { name: 'Bob', actorName: 'Host' });
    expect((await call('/ABCDEFGH/player-token', { name: 'Stranger' })).status).toBe(403);
    const aliceLink = await call('/ABCDEFGH/player-token', { name: ' a lice ' });
    expect(aliceLink.data).toMatchObject({ name: 'Alice', playerToken: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect((await call('/ABCDEFGH/player-token', { name: 'Alice' })).status).toBe(409);
    const bobToken = (await call('/ABCDEFGH/player-token', { name: 'Bob' })).data.playerToken;
    const alice = { 'X-Player-Token': aliceLink.data.playerToken };
    const bob = { 'X-Player-Token': bobToken };
    const viewed = (await call('/ABCDEFGH?name=Alice', undefined, alice)).data;
    expect(viewed).toMatchObject({ verifiedPlayer: 'Alice', canManageGames: false, linkedPlayers: ['Host', 'Alice', 'Bob'] });
    expect(viewed.playerTokenHashes).toBeUndefined();
    expect((await call('/ABCDEFGH?name=Alice', undefined, bob)).data.verifiedPlayer).toBeNull();

    const players = [{ name: 'Alice', champion: 'arien', team: 'blue' }, { name: 'Bob', champion: 'bain', team: 'orange' }];
    await call('/ABCDEFGH/games', { actorName: 'Alice', winner: 'blue', winType: 'kills', players });
    await call('/ABCDEFGH/games', { actorName: 'Bob', winner: 'orange', winType: 'push', players });
    games.get('ABCDEFGH').push({ createdAt: '2026-06-01T12:00:00.000Z', winner: 'blue', winType: 'kills', players });
    const remove = (id, actorName, headers = {}) => call('/ABCDEFGH/games/' + id, { actorName }, headers, 'DELETE');
    const restore = (id, actorName, headers = {}) => call('/ABCDEFGH/deleted-games/' + id + '/restore', { actorName }, headers);

    expect((await remove('0')).status).toBe(400);
    expect((await remove('0', 'Stranger')).status).toBe(403);
    expect((await remove('0', 'Bob', bob)).status).toBe(403);
    // Claiming the recorder's name without that player's device token is rejected.
    expect((await remove('0', 'Alice')).status).toBe(403);
    expect((await remove('0', 'Alice', bob)).status).toBe(403);
    expect((await remove('2', 'Alice', alice)).status).toBe(403);
    const deleted = await remove('0', ' a lice ', alice);
    expect(deleted.status).toBe(200);
    expect(deleted.data.deleted).toMatchObject({ id: '0', recordedBy: 'Alice', deletedBy: 'Alice' });
    expect(games.get('ABCDEFGH')[0]).toBeUndefined();
    expect((await remove('0', 'Alice', alice)).status).toBe(404);
    expect((await remove('2', 'Host', { 'X-Creator-Token': creatorToken })).data.deleted.deletedBy).toBe('Host');
    const loaded = (await call('/ABCDEFGH?name=Bob')).data;
    expect(loaded.games.map(game => game.id)).toEqual(['1']);
    expect(loaded.deletedGames.map(game => game.id).sort()).toEqual(['0', '2']);
    expect((await call('/ABCDEFGH')).data.deletedGames).toEqual([]);

    expect((await restore('0', 'Bob', bob)).status).toBe(403);
    expect((await restore('0', 'Alice')).status).toBe(403);
    const restored = await restore('0', 'Alice', alice);
    expect(restored.status).toBe(200);
    expect(restored.data.game).toEqual({ id: '0', ...games.get('ABCDEFGH')[0] });
    expect(games.get('ABCDEFGH')[0]).not.toHaveProperty('deletedAt');
    expect(documents.has('ABCDEFGH/deletedGames/0')).toBe(false);
    expect((await restore('0', 'Alice', alice)).status).toBe(404);

    // Creator names only override ownership when the name is verified on its linked device.
    await call('/ABCDEFGH/manage-players', { action: 'grant', name: 'Bob', creatorToken });
    expect((await remove('0', 'Bob')).status).toBe(403);
    expect((await call('/ABCDEFGH?name=Bob', undefined, bob)).data.canManageGames).toBe(true);
    expect((await remove('0', 'Bob', bob)).data.deleted.deletedBy).toBe('Bob');
    expect((await restore('0', 'Bob', bob)).status).toBe(200);

    expect((await call('/ABCDEFGH/manage-players', { action: 'reset-device', name: 'Alice', actorName: 'Bob' })).status).toBe(403);
    expect((await call('/ABCDEFGH/manage-players', { action: 'reset-device', name: 'Alice', actorName: 'Bob' }, bob)).data.linkedPlayers)
      .toEqual(['Host', 'Bob']);
    expect((await remove('0', 'Alice', alice)).status).toBe(403);
    const relinked = (await call('/ABCDEFGH/player-token', { name: 'Alice' })).data.playerToken;
    expect((await call('/ABCDEFGH?name=Alice', undefined, { 'X-Player-Token': relinked })).data.verifiedPlayer).toBe('Alice');
    await call('/ABCDEFGH/manage-players', { action: 'remove', name: 'Alice', creatorToken });
    expect(documents.get('ABCDEFGH').playerTokenHashes).not.toHaveProperty('alice');

    expect((await remove('1', 'Bob', bob)).status).toBe(200);
    await call('/ABCDEFGH/season', { action: 'end', expectedSeason: 1 }, { 'X-Creator-Token': creatorToken });
    expect(documents.get('ABCDEFGH').canUndoSeasonEnd).toBe(true);
    expect((await restore('1', 'Bob', bob)).status).toBe(409);
    expect((await remove('0', 'Bob', bob)).status).toBe(409);
    expect(games.get('ABCDEFGH')[0]).toBeDefined();
  });
});

test('dashboard share links are member-only, hide the group code, and are revoked with the player', async () => {
  await withRecordsApi(async ({ call, origin }) => {
    const shared = async token => {
      const response = await fetch(origin + '/api/dashboard-shares/' + token);
      return { status: response.status, data: await response.json() };
    };
    await call('', { code: 'ABCDEFGH', name: 'Host' });
    await call('/ABCDEFGH/players', { name: 'Alice', actorName: 'Host' });
    await call('/ABCDEFGH/games', { actorName: 'Host', winner: 'blue', winType: 'kills', players: [
      { name: 'Alice', champion: 'arien', team: 'blue' }, { name: 'Bob', champion: 'bain', team: 'orange' },
    ] });
    await call('/ABCDEFGH/dashboard-preference', { name: 'Alice', champion: 'brogan' }, {}, 'PUT');

    expect((await call('/ABCDEFGH/dashboard-shares', { name: 'Alice', actorName: 'Stranger' })).status).toBe(403);
    expect((await call('/ABCDEFGH/dashboard-shares', { name: 'Carol', actorName: 'Host' })).status).toBe(404);
    const created = await call('/ABCDEFGH/dashboard-shares', { name: ' a lice ', actorName: 'Host' });
    expect(created.status).toBe(200);
    expect(created.data.token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect((await call('/ABCDEFGH/dashboard-shares', { name: 'ALICE', actorName: 'Alice' })).data.token).toBe(created.data.token);

    const view = await shared(created.data.token);
    expect(view.status).toBe(200);
    expect(view.data).toMatchObject({ name: 'Alice', currentSeason: 1, dashboardPreference: { name: 'Alice', champion: 'brogan' } });
    expect(view.data.games).toHaveLength(1);
    expect(JSON.stringify(view.data)).not.toContain('ABCDEFGH');
    expect((await shared('A'.repeat(22))).status).toBe(404);
    expect((await shared('not-a-token')).status).toBe(404);

    const bob = await call('/ABCDEFGH/dashboard-shares', { name: 'Bob', actorName: 'Host' });
    expect(bob.data.token).not.toBe(created.data.token);
    const removed = await fetch(origin + '/api/admin/groups/ABCDEFGH/remove-player', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + 'x'.repeat(32) }, body: JSON.stringify({ name: 'Alice' }),
    });
    expect(removed.status).toBe(200);
    expect((await shared(created.data.token)).status).toBe(404);
    expect((await shared(bob.data.token)).status).toBe(200);
  }, { ADMIN_TOKEN: 'x'.repeat(32) });
});
