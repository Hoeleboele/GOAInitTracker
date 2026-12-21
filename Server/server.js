const express = require('express');
const http = require('http');
const cors = require('cors');
const { Server } = require('socket.io');
const admin = require('firebase-admin');
const crypto = require('crypto');

// ── Firebase Admin Init ───────────────────────────────────────────────────
let db = null;
try {
  const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
  db = admin.firestore();
  db.settings({ ignoreUndefinedProperties: true });
  console.log('Firestore connected');
} catch (e) {
  console.warn('Firestore unavailable — running without persistence:', e.message);
}

const app = express();
const ORIGIN = process.env.ORIGIN || 'https://hoeleboele.github.io';

app.use(cors({ origin: ORIGIN, credentials: true }));
app.use('/api/groups/:code/backup', express.json({ limit: '10mb' }));
app.use(express.json({ limit: '32kb' }));

const groupCodePattern = /^[A-Z2-9]{8}$/;
const maxBackupGames = 1000;
const maxBackupBytes = 10 * 1024 * 1024;
const maxSeason = 10000;
const dashboardAccents = new Set(['auto', 'blue', 'teal', 'violet', 'red', 'gold']);

const validSeason = value => Number.isInteger(value) && value >= 1 && value <= maxSeason;
const isArchivedGame = (game, currentSeason) => (game.season ?? 1) < currentSeason;
const archiveConflict = { error: 'Archived seasons are read-only.', status: 409 };

function seasonState(snapshot) {
  return {
    currentSeason: snapshot.get('currentSeason') ?? 1,
    canUndoSeasonEnd: snapshot.get('canUndoSeasonEnd') === true,
  };
}

function formatGroupPlayerName(value) {
  return value.replace(/\s+/g, '').replace(/^./u, first => first.toUpperCase());
}

function normalizeGroupPlayerName(value) {
  if (typeof value !== 'string') return null;
  const name = formatGroupPlayerName(value);
  return name.length > 0 && name.length <= 30 ? name : null;
}

function groupPlayerNames(values) {
  const names = new Map();
  if (Array.isArray(values)) values.forEach(value => {
    if (typeof value !== 'string') return;
    const name = formatGroupPlayerName(value);
    if (name && !names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
  });
  return Array.from(names.values());
}

function rosterName(snapshot, name) {
  return groupPlayerNames(snapshot.get('playerNames')).find(member => member.toLowerCase() === name.toLowerCase());
}

const validGameId = id => !id.includes('/') && id !== '.' && id !== '..' && Buffer.byteLength(id, 'utf8') <= 1500;

function publicGame(id, game) {
  return { id, ...game, players: (Array.isArray(game.players) ? game.players : []).map(player => ({ ...player, name: formatGroupPlayerName(String(player.name)) })) };
}

const tokenPattern = /^[a-f0-9]{64}$/;

function tokenMatches(token, hash) {
  if (typeof token !== 'string' || !tokenPattern.test(token) || typeof hash !== 'string' || !tokenPattern.test(hash)) return false;
  return crypto.timingSafeEqual(crypto.createHash('sha256').update(token).digest(), Buffer.from(hash, 'hex'));
}

function newSecret() {
  const token = crypto.randomBytes(32).toString('hex');
  return { token, hash: crypto.createHash('sha256').update(token).digest('hex') };
}

function playerTokenHashes(snapshot) {
  const hashes = snapshot.get('playerTokenHashes');
  return hashes && typeof hashes === 'object' && !Array.isArray(hashes) ? hashes : {};
}

const playerLinked = (snapshot, name) => !!name && Object.prototype.hasOwnProperty.call(playerTokenHashes(snapshot), name.toLowerCase());

// Player names are only trusted for game deletion when this device holds the name's secret player token.
function verifiedPlayer(snapshot, name, token) {
  const member = name && rosterName(snapshot, name);
  return member && tokenMatches(token, playerTokenHashes(snapshot)[member.toLowerCase()]) ? member : null;
}

function verifiedCreator(snapshot, creatorToken, actor, playerToken) {
  if (tokenMatches(creatorToken, snapshot.get('creatorTokenHash'))) return true;
  const player = verifiedPlayer(snapshot, actor, playerToken);
  return !!player && groupPlayerNames(snapshot.get('creatorNames')).some(name => name.toLowerCase() === player.toLowerCase());
}

function withoutPlayerToken(snapshot, name) {
  const { [name.toLowerCase()]: removed, ...hashes } = playerTokenHashes(snapshot);
  return hashes;
}

// Members may delete or restore games they recorded; creators may manage any game.
function gameManager(snapshot, game, actor, creatorToken, playerToken) {
  const player = verifiedPlayer(snapshot, actor, playerToken);
  const creator = verifiedCreator(snapshot, creatorToken, actor, playerToken);
  if (!player && !creator) {
    return { error: rosterName(snapshot, actor) ? 'This device is not linked to ' + rosterName(snapshot, actor) + '. Ask a group creator to reset your device link, then reopen the group.'
      : 'Join the group before changing games.', status: 403 };
  }
  const recorder = !!player && typeof game.recordedBy === 'string' && game.recordedBy.toLowerCase() === player.toLowerCase();
  if (!creator && !recorder) return { error: 'Only the player who recorded this game or a group creator can delete or restore it.', status: 403 };
  return { name: player || rosterName(snapshot, actor) || 'Group creator' };
}

function makeGroupCode() {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789';
  return Array.from(crypto.randomBytes(8), byte => alphabet[byte % alphabet.length]).join('');
}

function groupCreator(snapshot, token, playerName) {
  if (tokenMatches(token, snapshot.get('creatorTokenHash'))) return true;
  const name = normalizeGroupPlayerName(playerName);
  const creators = snapshot.get('creatorNames');
  return !!name && groupPlayerNames(creators).some(creator => creator.toLowerCase() === name.toLowerCase());
}

app.post('/api/groups', async (req, res) => {
  if (!db) return res.status(503).json({ error: 'Game records are unavailable. Please try again later.' });
  try {
    const name = normalizeGroupPlayerName(req.body && req.body.name);
    if (!name) return res.status(400).json({ error: 'Enter a player name up to 30 characters.' });
    const requestedCode = req.body && req.body.code;
    if (requestedCode !== undefined && typeof requestedCode !== 'string') {
      return res.status(400).json({ error: 'Group code must be 8 letters or numbers, excluding 0 and 1.' });
    }
    const customCode = typeof requestedCode === 'string' ? requestedCode.trim().toUpperCase() : '';
    const creatorToken = crypto.randomBytes(32).toString('hex');
    const creatorTokenHash = crypto.createHash('sha256').update(creatorToken).digest('hex');
    const { token: playerToken, hash: playerTokenHash } = newSecret();
    const groupData = { createdAt: new Date().toISOString(), playerNames: [name], creatorTokenHash, creatorNames: [], playerTokenHashes: { [name.toLowerCase()]: playerTokenHash } };
    if (customCode) {
      if (!groupCodePattern.test(customCode)) {
        return res.status(400).json({ error: 'Group code must be 8 letters or numbers, excluding 0 and 1.' });
      }
      try {
        await db.collection('recordGroups').doc(customCode).create(groupData);
      } catch (error) {
        if (error.code === 6 || error.code === 'already-exists') {
          return res.status(409).json({ error: 'That group code is already in use. Please choose another.' });
        }
        throw error;
      }
      return res.status(201).json({ code: customCode, playerNames: [name], creatorToken, playerToken });
    }
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = makeGroupCode();
      try {
        await db.collection('recordGroups').doc(code).create(groupData);
        return res.status(201).json({ code, playerNames: [name], creatorToken, playerToken });
      } catch (error) {
        if (error.code !== 6 && error.code !== 'already-exists') throw error;
      }
    }
    throw new Error('Unable to allocate a unique group code');
  } catch (error) {
    console.error('Group creation failed:', error);
    return res.status(500).json({ error: 'Could not create group. Please try again.' });
  }
});

app.get('/api/groups/:code', async (req, res) => {
  if (!db) return res.status(503).json({ error: 'Game records are unavailable. Please try again later.' });
  const code = req.params.code.toUpperCase();
  if (!groupCodePattern.test(code)) return res.status(404).json({ error: 'Group not found.' });
  try {
    const group = db.collection('recordGroups').doc(code);
    const [groupSnapshot, games, deletedGames] = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(group);
      if (!snapshot.exists) return [snapshot, null, null];
      return [snapshot, await transaction.get(group.collection('games').orderBy('createdAt', 'desc')), await transaction.get(group.collection('deletedGames'))];
    }, { readOnly: true });
    if (!groupSnapshot.exists) return res.status(404).json({ error: 'Group not found.' });
    const playerNames = groupSnapshot.get('playerNames');
    const creatorNames = groupSnapshot.get('creatorNames');
    const viewer = normalizeGroupPlayerName(req.query.name);
    const requester = normalizeGroupPlayerName(req.query.requester);
    const sameName = value => !!value && typeof value === 'string' && value.toLowerCase() === viewer?.toLowerCase();
    const isMember = !!viewer && groupPlayerNames(playerNames).some(sameName);
    const joinRequests = groupPlayerNames(groupSnapshot.get('joinRequests'));
    const isCreator = groupCreator(groupSnapshot, req.get('X-Creator-Token'), req.query.name);
    const player = verifiedPlayer(groupSnapshot, viewer, req.get('X-Player-Token'));
    const linkedPlayers = isMember || isCreator ? groupPlayerNames(playerNames).filter(name => playerLinked(groupSnapshot, name)) : [];
    return res.json({ code, ...seasonState(groupSnapshot), canManageSeasons: groupCreator(groupSnapshot, req.get('X-Creator-Token'), null), joinRequests: isMember ? joinRequests : [], pendingRequest: !!requester && joinRequests.some(value => value.toLowerCase() === requester.toLowerCase()), playerNames: groupPlayerNames(playerNames), dashboardPreferences: groupSnapshot.get('dashboardPreferences') || [], creatorNames: groupPlayerNames(creatorNames), isCreator,
      verifiedPlayer: player, linkedPlayers, canManageGames: verifiedCreator(groupSnapshot, req.get('X-Creator-Token'), viewer, req.get('X-Player-Token')),
      games: games.docs.map(doc => publicGame(doc.id, doc.data())),
      deletedGames: isMember || isCreator ? deletedGames.docs.map(doc => publicGame(doc.id, doc.data()))
        .sort((first, second) => String(second.deletedAt).localeCompare(String(first.deletedAt))) : [] });
  } catch (error) {
    console.error('Group lookup failed:', error);
    return res.status(500).json({ error: 'Could not load group. Please try again.' });
  }
});

app.post('/api/groups/:code/players', async (req, res) => {
  if (!db) return res.status(503).json({ error: 'Game records are unavailable. Please try again later.' });
  const code = req.params.code.toUpperCase();
  if (!groupCodePattern.test(code)) return res.status(404).json({ error: 'Group not found.' });
  const name = normalizeGroupPlayerName(req.body && req.body.name);
  if (!name) return res.status(400).json({ error: 'Enter a player name up to 30 characters.' });
  const actor = normalizeGroupPlayerName(req.body && req.body.actorName);
  try {
    const group = db.collection('recordGroups').doc(code);
    const result = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(group);
      if (!snapshot.exists) return null;
      const playerNames = groupPlayerNames(snapshot.get('playerNames'));
      const matches = value => value.toLowerCase() === name.toLowerCase();
      if (playerNames.some(matches)) return { playerNames, added: false };
      // Existing members add names directly; everyone else must be approved.
      if (actor && playerNames.some(value => value.toLowerCase() === actor.toLowerCase())) {
        const updatedNames = [...playerNames, name];
        transaction.update(group, { playerNames: updatedNames });
        return { playerNames: updatedNames, added: true };
      }
      const joinRequests = groupPlayerNames(snapshot.get('joinRequests'));
      if (!joinRequests.some(matches)) transaction.update(group, { joinRequests: [...joinRequests, name] });
      return { playerNames, added: false, requested: true };
    });
    if (!result) return res.status(404).json({ error: 'Group not found.' });
    return res.json(result);
  } catch (error) {
    console.error('Group player registration failed:', error);
    return res.status(500).json({ error: 'Could not add player to group. Please try again.' });
  }
});

// Links a roster name to this device the first time it is opened as a member (trust on first use).
app.post('/api/groups/:code/player-token', async (req, res) => {
  if (!db) return res.status(503).json({ error: 'Game records are unavailable. Please try again later.' });
  const code = req.params.code.toUpperCase();
  if (!groupCodePattern.test(code)) return res.status(404).json({ error: 'Group not found.' });
  const name = normalizeGroupPlayerName(req.body && req.body.name);
  if (!name) return res.status(400).json({ error: 'Enter a player name up to 30 characters.' });
  try {
    const group = db.collection('recordGroups').doc(code);
    const result = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(group);
      if (!snapshot.exists) return { error: 'Group not found.', status: 404 };
      const member = rosterName(snapshot, name);
      if (!member) return { error: 'Join the group before linking this device.', status: 403 };
      if (playerLinked(snapshot, member)) {
        return { error: member + ' is already linked to another device. Ask a group creator to reset the device link.', status: 409 };
      }
      const { token, hash } = newSecret();
      transaction.update(group, { playerTokenHashes: { ...playerTokenHashes(snapshot), [member.toLowerCase()]: hash } });
      return { name: member, playerToken: token };
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.json(result);
  } catch (error) {
    console.error('Player device link failed:', error);
    return res.status(500).json({ error: 'Could not link this device. Please try again.' });
  }
});

app.post('/api/groups/:code/join-requests', async (req, res) => {
  if (!db) return res.status(503).json({ error: 'Game records are unavailable. Please try again later.' });
  const code = req.params.code.toUpperCase();
  if (!groupCodePattern.test(code)) return res.status(404).json({ error: 'Group not found.' });
  const { name: rawName, actorName, action } = req.body || {};
  const name = normalizeGroupPlayerName(rawName);
  const actor = normalizeGroupPlayerName(actorName);
  if (!name || !actor || !['approve', 'deny'].includes(action)) return res.status(400).json({ error: 'Enter a player name and a valid action.' });
  try {
    const group = db.collection('recordGroups').doc(code);
    const result = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(group);
      if (!snapshot.exists) return { error: 'Group not found.', status: 404 };
      const playerNames = groupPlayerNames(snapshot.get('playerNames'));
      if (!playerNames.some(value => value.toLowerCase() === actor.toLowerCase())) return { error: 'Only group members can answer join requests.', status: 403 };
      const matches = value => value.toLowerCase() === name.toLowerCase();
      const joinRequests = groupPlayerNames(snapshot.get('joinRequests'));
      if (!joinRequests.some(matches)) return { error: 'Join request not found.', status: 404 };
      const remaining = joinRequests.filter(value => !matches(value));
      const updatedNames = action === 'approve' && !playerNames.some(matches) ? [...playerNames, name] : playerNames;
      transaction.update(group, { playerNames: updatedNames, joinRequests: remaining });
      return { playerNames: updatedNames, joinRequests: remaining };
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.json(result);
  } catch (error) {
    console.error('Join request response failed:', error);
    return res.status(500).json({ error: 'Could not answer join request. Please try again.' });
  }
});

app.put('/api/groups/:code/dashboard-preference', async (req, res) => {
  if (!db) return res.status(503).json({ error: 'Game records are unavailable. Please try again later.' });
  const code = req.params.code.toUpperCase();
  if (!groupCodePattern.test(code)) return res.status(404).json({ error: 'Group not found.' });
  const body = req.body || {};
  const { name: rawName, champion } = body;
  const hasAccent = Object.prototype.hasOwnProperty.call(body, 'accent');
  const hasLineup = Object.prototype.hasOwnProperty.call(body, 'lineup');
  const accent = body.accent;
  const name = normalizeGroupPlayerName(rawName);
  const lineupSlots = ['main', 'backup', 'learning'];
  const lineup = body.lineup && typeof body.lineup === 'object' && !Array.isArray(body.lineup)
    ? Object.fromEntries(lineupSlots.map(slot => [slot, body.lineup[slot] === undefined ? '' : body.lineup[slot]]))
    : null;
  const validChampion = value => typeof value === 'string' && (value === '' || /^[a-z]{1,30}$/.test(value));
  if (!name || !validChampion(champion) || (hasAccent && !dashboardAccents.has(accent)) ||
      (hasLineup && (!lineup || !lineupSlots.every(slot => validChampion(lineup[slot])) ||
        new Set(Object.values(lineup).filter(Boolean)).size !== Object.values(lineup).filter(Boolean).length))) {
    return res.status(400).json({ error: 'Enter a player name and valid dashboard preferences.' });
  }
  try {
    const group = db.collection('recordGroups').doc(code);
    const result = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(group);
      if (!snapshot.exists) return { error: 'Group not found.', status: 404 };
      const player = groupPlayerNames(snapshot.get('playerNames')).find(value => value.toLowerCase() === name.toLowerCase());
      if (!player) return { error: 'Join the group before changing your dashboard.', status: 403 };
      const currentPreferences = snapshot.get('dashboardPreferences') || [];
      const current = currentPreferences.find(value => value && typeof value.name === 'string' &&
        formatGroupPlayerName(value.name).toLowerCase() === name.toLowerCase());
      const savedLineup = current && current.lineup && typeof current.lineup === 'object' && !Array.isArray(current.lineup)
        ? Object.fromEntries(lineupSlots.map(slot => [slot, validChampion(current.lineup[slot]) ? current.lineup[slot] : '']))
        : Object.fromEntries(lineupSlots.map(slot => [slot, '']));
      const savedPicks = Object.values(savedLineup).filter(Boolean);
      const preference = {
        name: player,
        champion,
        accent: hasAccent ? accent : current && dashboardAccents.has(current.accent) ? current.accent : 'auto',
        lineup: hasLineup ? lineup : new Set(savedPicks).size === savedPicks.length ? savedLineup : Object.fromEntries(lineupSlots.map(slot => [slot, ''])),
      };
      const preferences = currentPreferences.filter(value =>
        !value || typeof value.name !== 'string' || formatGroupPlayerName(value.name).toLowerCase() !== name.toLowerCase());
      if (preference.champion || preference.accent !== 'auto' || Object.values(preference.lineup).some(Boolean)) {
        preferences.push(preference);
      }
      transaction.update(group, { dashboardPreferences: preferences });
      return { preference };
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.json(result);
  } catch (error) {
    console.error('Dashboard preference update failed:', error);
    return res.status(500).json({ error: 'Could not save dashboard preference. Please try again.' });
  }
});

const dashboardSharePattern = /^[A-Za-z0-9_-]{22}$/;
const sameGroupPlayer = (first, second) => typeof first === 'string' && typeof second === 'string' &&
  formatGroupPlayerName(first).toLowerCase() === formatGroupPlayerName(second).toLowerCase();
const validDashboardShares = value => Array.isArray(value)
  ? value.filter(share => share && typeof share.name === 'string' && typeof share.token === 'string' && dashboardSharePattern.test(share.token))
  : [];

app.post('/api/groups/:code/dashboard-shares', async (req, res) => {
  if (!db) return res.status(503).json({ error: 'Game records are unavailable. Please try again later.' });
  const code = req.params.code.toUpperCase();
  if (!groupCodePattern.test(code)) return res.status(404).json({ error: 'Group not found.' });
  const name = normalizeGroupPlayerName(req.body && req.body.name);
  const actor = normalizeGroupPlayerName(req.body && req.body.actorName);
  if (!name || !actor) return res.status(400).json({ error: 'Choose a player dashboard to share.' });
  try {
    const group = db.collection('recordGroups').doc(code);
    const result = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(group);
      if (!snapshot.exists) return { error: 'Group not found.', status: 404 };
      if (!groupPlayerNames(snapshot.get('playerNames')).some(value => sameGroupPlayer(value, actor))) {
        return { error: 'Join the group before sharing dashboards.', status: 403 };
      }
      const games = await transaction.get(group.collection('games'));
      const recorded = games.docs.flatMap(doc => Array.isArray(doc.data().players) ? doc.data().players : [])
        .find(player => player && sameGroupPlayer(player.name, name));
      if (!recorded) return { error: 'That player has no recorded games to share.', status: 404 };
      const shares = validDashboardShares(snapshot.get('dashboardShares'));
      const existing = shares.find(share => sameGroupPlayer(share.name, name));
      if (existing) return { token: existing.token };
      const token = crypto.randomBytes(16).toString('base64url');
      transaction.set(db.collection('dashboardShares').doc(token), { code, createdAt: new Date().toISOString() });
      transaction.update(group, { dashboardShares: [...shares, { name: formatGroupPlayerName(recorded.name), token }] });
      return { token };
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.json(result);
  } catch (error) {
    console.error('Dashboard share creation failed:', error);
    return res.status(500).json({ error: 'Could not create a share link. Please try again.' });
  }
});

app.get('/api/dashboard-shares/:token', async (req, res) => {
  if (!db) return res.status(503).json({ error: 'Game records are unavailable. Please try again later.' });
  const { token } = req.params;
  const notFound = () => res.status(404).json({ error: 'This shared dashboard is no longer available.' });
  if (!dashboardSharePattern.test(token)) return notFound();
  try {
    const shareSnapshot = await db.collection('dashboardShares').doc(token).get();
    const code = shareSnapshot.exists ? shareSnapshot.get('code') : null;
    if (typeof code !== 'string' || !groupCodePattern.test(code)) return notFound();
    const group = db.collection('recordGroups').doc(code);
    const result = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(group);
      if (!snapshot.exists) return null;
      // The group's list is authoritative so removing a share there revokes the link.
      const share = validDashboardShares(snapshot.get('dashboardShares')).find(entry => entry.token === token);
      if (!share) return null;
      const games = await transaction.get(group.collection('games').orderBy('createdAt', 'desc'));
      const preference = (snapshot.get('dashboardPreferences') || []).find(value => value && sameGroupPlayer(value.name, share.name));
      return {
        name: formatGroupPlayerName(share.name),
        currentSeason: seasonState(snapshot).currentSeason,
        dashboardPreference: preference || null,
        games: games.docs.map(doc => {
          const game = doc.data();
          return {
            id: doc.id, createdAt: game.createdAt, winner: game.winner, winType: game.winType,
            ...(game.season !== undefined ? { season: game.season } : {}),
            ...(game.dayNumber !== undefined ? { dayNumber: game.dayNumber } : {}),
            players: (Array.isArray(game.players) ? game.players : []).filter(player => player && typeof player.name === 'string').map(player => ({
              name: formatGroupPlayerName(player.name), champion: player.champion, team: player.team,
            })),
          };
        }),
      };
    }, { readOnly: true });
    if (!result) return notFound();
    return res.json(result);
  } catch (error) {
    console.error('Shared dashboard lookup failed:', error);
    return res.status(500).json({ error: 'Could not load the shared dashboard. Please try again.' });
  }
});

app.post('/api/groups/:code/manage-players', async (req, res) => {
  if (!db) return res.status(503).json({ error: 'Game records are unavailable. Please try again later.' });
  const code = req.params.code.toUpperCase();
  if (!groupCodePattern.test(code)) return res.status(404).json({ error: 'Group not found.' });
  const { name: rawName, action, creatorToken, actorName } = req.body || {};
  const name = normalizeGroupPlayerName(rawName);
  if (!name || !['remove', 'grant', 'reset-device'].includes(action)) return res.status(400).json({ error: 'Enter a player name and a valid action.' });
  try {
    const group = db.collection('recordGroups').doc(code);
    const result = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(group);
      if (!snapshot.exists) return { error: 'Group not found.', status: 404 };
      if (!groupCreator(snapshot, creatorToken, actorName)) return { error: 'Creator access required.', status: 403 };
      const savedNames = snapshot.get('playerNames');
      const playerNames = groupPlayerNames(savedNames);
      const savedCreators = snapshot.get('creatorNames');
      const creatorNames = groupPlayerNames(savedCreators);
      const matches = value => value.toLowerCase() === name.toLowerCase();
      const player = playerNames.find(matches);
      if (!player) return { error: 'Player not found in the group.', status: 404 };
      if (action === 'reset-device') {
        if (!verifiedCreator(snapshot, creatorToken, normalizeGroupPlayerName(actorName), req.get('X-Player-Token'))) {
          return { error: 'Open the group on your linked device or with the creator link to reset device links.', status: 403 };
        }
        transaction.update(group, { playerTokenHashes: withoutPlayerToken(snapshot, player) });
        return { linkedPlayers: playerNames.filter(value => !matches(value) && playerLinked(snapshot, value)) };
      }
      const updatedNames = action === 'remove' ? playerNames.filter(value => !matches(value)) : playerNames;
      const updatedCreators = action === 'remove' ? creatorNames.filter(value => !matches(value))
        : creatorNames.some(matches) ? creatorNames : [...creatorNames, player];
      transaction.update(group, { playerNames: updatedNames, creatorNames: updatedCreators, ...(action === 'remove' ? { playerTokenHashes: withoutPlayerToken(snapshot, player) } : {}) });
      const actor = normalizeGroupPlayerName(actorName);
      const isCreator = groupCreator(snapshot, creatorToken, null) || !!actor && updatedCreators.some(value => typeof value === 'string' && value.toLowerCase() === actor.toLowerCase());
      return { playerNames: updatedNames, creatorNames: updatedCreators, isCreator };
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.json(result);
  } catch (error) {
    console.error('Group player management failed:', error);
    return res.status(500).json({ error: 'Could not manage group player. Please try again.' });
  }
});

app.post('/api/groups/:code/season', async (req, res) => {
  if (!db) return res.status(503).json({ error: 'Game records are unavailable. Please try again later.' });
  const code = req.params.code.toUpperCase();
  if (!groupCodePattern.test(code)) return res.status(404).json({ error: 'Group not found.' });
  const { action, expectedSeason } = req.body || {};
  if (!['end', 'undo'].includes(action) || !validSeason(expectedSeason)) {
    return res.status(400).json({ error: 'Enter a valid season and action.' });
  }
  try {
    const group = db.collection('recordGroups').doc(code);
    const result = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(group);
      if (!snapshot.exists) return { error: 'Group not found.', status: 404 };
      if (!groupCreator(snapshot, req.get('X-Creator-Token'), null)) return { error: 'Only the original group creator can manage seasons.', status: 403 };
      const { currentSeason, canUndoSeasonEnd } = seasonState(snapshot);
      if (currentSeason !== expectedSeason) return { error: 'The current season changed. Refresh the group and try again.', status: 409 };
      if (action === 'undo' && !canUndoSeasonEnd) return { error: 'This season change cannot be undone. Refresh to see the current season.', status: 409 };
      if (action === 'end' && currentSeason === maxSeason) return { error: 'This group has reached the season limit.', status: 409 };
      const state = { currentSeason: currentSeason + (action === 'end' ? 1 : -1), canUndoSeasonEnd: action === 'end' };
      transaction.update(group, state);
      return state;
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.json(result);
  } catch (error) {
    console.error('Group season change failed:', error);
    return res.status(500).json({ error: 'Could not change the season. Refresh the group to check its current season.' });
  }
});

app.post('/api/groups/:code/dashboard-celebrations', async (req, res) => {
  if (!db) return res.status(503).json({ error: 'Game records are unavailable. Please try again later.' });
  const code = req.params.code.toUpperCase();
  if (!groupCodePattern.test(code)) return res.status(404).json({ error: 'Group not found.' });
  const { name: rawName, achievements } = req.body || {};
  const name = normalizeGroupPlayerName(rawName);
  if (!name || !Array.isArray(achievements) || achievements.length > 500 || !achievements.every(id =>
    typeof id === 'string' && /^(challenge:[a-z0-9-]{1,60}|mastery:[a-z]{1,30}:[1-5])$/.test(id))) {
    return res.status(400).json({ error: 'Enter a player name and valid dashboard achievements.' });
  }
  try {
    const group = db.collection('recordGroups').doc(code);
    const player = group.collection('dashboardCelebrations').doc('player-' + encodeURIComponent(name.toLowerCase()));
    const result = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(group);
      if (!snapshot.exists) return { error: 'Group not found.', status: 404 };
      if (!rosterName(snapshot, name)) return { error: 'Join the group before celebrating achievements.', status: 403 };
      const previous = await transaction.get(player);
      const seen = new Set(previous.get('seen') || []);
      const unseen = [...new Set(achievements)].filter(id => !seen.has(id));
      if (unseen.length) transaction.set(player, { seen: [...seen, ...unseen] });
      return { unseen };
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.json(result);
  } catch (error) {
    console.error('Dashboard celebration lookup failed:', error);
    return res.status(500).json({ error: 'Could not load dashboard celebrations. Try opening your dashboard again.' });
  }
});

function validRecordedPlayers(players) {
  return Array.isArray(players) && players.length >= 2 && players.length <= 10 && players.every(player =>
    player && normalizeGroupPlayerName(player.name) &&
    typeof player.champion === 'string' && /^[a-z]+$/.test(player.champion) && ['blue', 'orange'].includes(player.team)
  ) && players.some(player => player.team === 'blue') && players.some(player => player.team === 'orange') &&
    new Set(players.map(player => normalizeGroupPlayerName(player.name).toLowerCase())).size === players.length &&
    new Set(players.map(player => player.champion)).size === players.length;
}

const validDayNumber = value => value == null || (Number.isSafeInteger(value) && value >= 1);

function backupGame(game, id = game.id) {
  return {
    id, createdAt: game.createdAt, winner: game.winner, winType: game.winType,
    ...(game.season !== undefined ? { season: game.season } : {}),
    ...(game.dayNumber !== undefined ? { dayNumber: game.dayNumber } : {}),
    ...(game.recordedBy !== undefined ? { recordedBy: formatGroupPlayerName(game.recordedBy) } : {}),
    players: Array.isArray(game.players) ? game.players.map(player => player && ({
      name: typeof player.name === 'string' ? formatGroupPlayerName(player.name) : player.name,
      champion: player.champion, team: player.team,
    })) : game.players,
  };
}

function validateGroupBackup(backup) {
  if (!backup || backup.format !== 'goa-group-backup' || backup.version !== 1 ||
      !Array.isArray(backup.playerNames) || !Array.isArray(backup.games) ||
      (backup.currentSeason !== undefined && !validSeason(backup.currentSeason)) ||
      backup.playerNames.some(name => !normalizeGroupPlayerName(name)) ||
      new Set(backup.playerNames.map(name => normalizeGroupPlayerName(name).toLowerCase())).size !== backup.playerNames.length) {
    return 'Invalid or unsupported group backup.';
  }
  if (backup.games.length > maxBackupGames) return 'Backups cannot contain more than 1,000 games.';
  const ids = new Set();
  for (const game of backup.games) {
    if (!game || typeof game.id !== 'string' || !game.id || game.id.includes('/') || game.id === '.' || game.id === '..' ||
        /^__.*__$/.test(game.id) || Buffer.byteLength(game.id, 'utf8') > 1500 || ids.has(game.id) ||
        (game.season !== undefined && (!validSeason(game.season) || game.season > (backup.currentSeason ?? 1))) ||
        typeof game.createdAt !== 'string' || !Number.isFinite(Date.parse(game.createdAt)) || !validDayNumber(game.dayNumber) ||
        (game.recordedBy !== undefined && !normalizeGroupPlayerName(game.recordedBy)) ||
        !['blue', 'orange'].includes(game.winner) || !['kills', 'push', 'end-game-push'].includes(game.winType) ||
        !validRecordedPlayers(game.players)) {
      return 'Invalid game in group backup.';
    }
    ids.add(game.id);
  }
  if (Buffer.byteLength(JSON.stringify(backup), 'utf8') > maxBackupBytes) return 'Backup files must be 10 MB or smaller.';
  return null;
}

app.get('/api/groups/:code/backup', async (req, res) => {
  if (!db) return res.status(503).json({ error: 'Game records are unavailable. Please try again later.' });
  const code = req.params.code.toUpperCase();
  if (!groupCodePattern.test(code)) return res.status(404).json({ error: 'Group not found.' });
  try {
    const group = db.collection('recordGroups').doc(code);
    const backup = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(group);
      if (!snapshot.exists) return null;
      const games = await transaction.get(group.collection('games'));
      return {
        format: 'goa-group-backup', version: 1, currentSeason: seasonState(snapshot).currentSeason, playerNames: groupPlayerNames(snapshot.get('playerNames')),
        games: games.docs.map(doc => backupGame(doc.data(), doc.id)),
      };
    });
    if (!backup) return res.status(404).json({ error: 'Group not found.' });
    const validationError = validateGroupBackup(backup);
    if (validationError) return res.status(400).json({ error: 'Cannot export this group: ' + validationError });
    backup.games.sort((first, second) => Date.parse(second.createdAt) - Date.parse(first.createdAt));
    return res.json(backup);
  } catch (error) {
    console.error('Group backup failed:', error);
    return res.status(500).json({ error: 'Could not create group backup. Please try again.' });
  }
});

app.put('/api/groups/:code/backup', async (req, res) => {
  if (!db) return res.status(503).json({ error: 'Game records are unavailable. Please try again later.' });
  const code = req.params.code.toUpperCase();
  if (!groupCodePattern.test(code)) return res.status(404).json({ error: 'Group not found.' });
  const backup = req.body;
  const validationError = validateGroupBackup(backup);
  if (validationError) return res.status(400).json({ error: validationError });
  const ids = new Set(backup.games.map(game => game.id));
  const playerNames = backup.playerNames.map(normalizeGroupPlayerName);
  const games = backup.games.map(game => backupGame(game));
  try {
    const group = db.collection('recordGroups').doc(code);
    const gameCollection = group.collection('games');
    const result = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(group);
      if (!snapshot.exists) return { error: 'Group not found.', status: 404 };
      const previous = seasonState(snapshot);
      const currentSeason = backup.currentSeason ?? previous.currentSeason;
      if (currentSeason !== previous.currentSeason && !groupCreator(snapshot, req.get('X-Creator-Token'), null)) {
        return { error: 'Only the original group creator can restore a backup that changes the current season.', status: 403 };
      }
      if (currentSeason < previous.currentSeason) return archiveConflict;
      const canUndoSeasonEnd = previous.canUndoSeasonEnd && currentSeason === previous.currentSeason &&
        !games.some(game => (game.season ?? 1) === currentSeason);
      const existing = await transaction.get(gameCollection);
      const archives = new Map(existing.docs.filter(doc => isArchivedGame(doc.data(), previous.currentSeason))
        .map(doc => [doc.id, JSON.stringify(backupGame(doc.data(), doc.id))]));
      if ([...archives.keys()].some(id => !ids.has(id)) || games.some(game =>
        (archives.has(game.id) || isArchivedGame(game, previous.currentSeason)) && archives.get(game.id) !== JSON.stringify(game))) {
        return archiveConflict;
      }
      const obsolete = existing.docs.filter(doc => !ids.has(doc.id));
      obsolete.forEach(doc => transaction.delete(doc.ref));
      games.forEach(({ id, ...game }) => { if (!archives.has(id)) transaction.set(gameCollection.doc(id), game); });
      transaction.update(group, { playerNames, currentSeason, canUndoSeasonEnd });
      return { currentSeason, canUndoSeasonEnd };
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    games.sort((first, second) => Date.parse(second.createdAt) - Date.parse(first.createdAt));
    return res.json({ playerNames, games, ...result });
  } catch (error) {
    console.error('Group restore failed:', error);
    return res.status(500).json({ error: 'Could not confirm group restore. Refresh the group and check its contents.' });
  }
});

async function saveRecordedGame(req, res) {
  if (!db) return res.status(503).json({ error: 'Game records are unavailable. Please try again later.' });
  const code = req.params.code.toUpperCase();
  if (!groupCodePattern.test(code)) return res.status(404).json({ error: 'Group not found.' });
  if (req.params.gameId && (req.params.gameId.includes('/') || req.params.gameId === '.' || req.params.gameId === '..' || Buffer.byteLength(req.params.gameId, 'utf8') > 1500)) {
    return res.status(400).json({ error: 'Invalid game ID.' });
  }
  const { winner, winType, players, playedOn, dayNumber, actorName } = req.body || {};
  const actor = normalizeGroupPlayerName(actorName);
  if (!req.params.gameId && !actor) return res.status(400).json({ error: 'Enter the name of the player recording this game.' });
  const playedOnTimestamp = new Date(playedOn + 'T00:00:00.000Z').getTime();
  const validPlayedOn = playedOn === undefined || typeof playedOn === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(playedOn) && Number.isFinite(playedOnTimestamp) &&
    new Date(playedOnTimestamp).toISOString().slice(0, 10) === playedOn;
  if (!validPlayedOn) return res.status(400).json({ error: 'Enter a valid match date.' });
  if (!validDayNumber(dayNumber)) return res.status(400).json({ error: 'Enter a positive whole number for game of the day.' });
  if (!['blue', 'orange'].includes(winner) || !['kills', 'push', 'end-game-push'].includes(winType) || !validRecordedPlayers(players)) {
    return res.status(400).json({ error: 'Enter unique players and champions on both teams, a winner, and a win type.' });
  }
  try {
    const group = db.collection('recordGroups').doc(code);
    const game = { winner, winType, players: players.map(player => ({ name: normalizeGroupPlayerName(player.name), champion: player.champion, team: player.team })) };
    if (dayNumber !== undefined) game.dayNumber = dayNumber;
    const playedAt = playedOn === undefined ? null : new Date(playedOn + 'T12:00:00.000Z').toISOString();
    if (req.params.gameId) {
      const doc = group.collection('games').doc(req.params.gameId);
      const saved = await db.runTransaction(async transaction => {
        const groupSnapshot = await transaction.get(group);
        if (!groupSnapshot.exists) return null;
        const gameSnapshot = await transaction.get(doc);
        if (!gameSnapshot.exists) return null;
        const previous = gameSnapshot.data();
        if (isArchivedGame(previous, seasonState(groupSnapshot).currentSeason)) return archiveConflict;
        const dateChanged = playedAt && new Date(previous.createdAt).toISOString().slice(0, 10) !== playedOn;
        const update = dateChanged ? { ...game, createdAt: playedAt } : game;
        transaction.update(doc, update);
        return { id: doc.id, ...previous, ...update };
      });
      if (!saved) return res.status(404).json({ error: 'Group or game not found.' });
      if (saved.error) return res.status(saved.status).json({ error: saved.error });
      return res.json(saved);
    }
    game.createdAt = playedAt || new Date().toISOString();
    const doc = group.collection('games').doc();
    const created = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(group);
      if (!snapshot.exists) return null;
      const recordedBy = rosterName(snapshot, actor);
      if (!recordedBy) return { error: 'Join the group before recording a game.', status: 403 };
      const { currentSeason, canUndoSeasonEnd } = seasonState(snapshot);
      const saved = { ...game, season: currentSeason, recordedBy };
      if (canUndoSeasonEnd) transaction.update(group, { canUndoSeasonEnd: false });
      transaction.set(doc, saved);
      return saved;
    });
    if (!created) return res.status(404).json({ error: 'Group not found.' });
    if (created.error) return res.status(created.status).json({ error: created.error });
    return res.status(201).json({ id: doc.id, ...created });
  } catch (error) {
    console.error('Game save failed:', error);
    return res.status(500).json({ error: 'Could not save game. Please try again.' });
  }
}

app.post('/api/groups/:code/games', saveRecordedGame);
app.put('/api/groups/:code/games/:gameId', saveRecordedGame);

function recordedGameChange(handler) {
  return async (req, res) => {
    if (!db) return res.status(503).json({ error: 'Game records are unavailable. Please try again later.' });
    const code = req.params.code.toUpperCase();
    if (!groupCodePattern.test(code)) return res.status(404).json({ error: 'Group not found.' });
    if (!validGameId(req.params.gameId)) return res.status(400).json({ error: 'Invalid game ID.' });
    const actor = normalizeGroupPlayerName(req.body && req.body.actorName);
    if (!actor) return res.status(400).json({ error: 'Enter your player name on the main menu first.' });
    try {
      const group = db.collection('recordGroups').doc(code);
      const refs = { group, game: group.collection('games').doc(req.params.gameId), deleted: group.collection('deletedGames').doc(req.params.gameId) };
      const result = await db.runTransaction(async transaction => {
        const snapshot = await transaction.get(group);
        if (!snapshot.exists) return { error: 'Group not found.', status: 404 };
        return handler(transaction, snapshot, refs, actor, req.get('X-Creator-Token'), req.get('X-Player-Token'));
      });
      if (result.error) return res.status(result.status).json({ error: result.error });
      return res.json(result);
    } catch (error) {
      console.error('Recorded game change failed:', error);
      return res.status(500).json({ error: 'Could not update the game. Refresh the group and try again.' });
    }
  };
}

app.delete('/api/groups/:code/games/:gameId', recordedGameChange(async (transaction, snapshot, refs, actor, creatorToken, playerToken) => {
  const gameSnapshot = await transaction.get(refs.game);
  if (!gameSnapshot.exists) return { error: 'Game not found. It may already be deleted.', status: 404 };
  const game = gameSnapshot.data();
  if (isArchivedGame(game, seasonState(snapshot).currentSeason)) return archiveConflict;
  const manager = gameManager(snapshot, game, actor, creatorToken, playerToken);
  if (manager.error) return manager;
  const deleted = { ...game, deletedBy: manager.name, deletedAt: new Date().toISOString() };
  transaction.set(refs.deleted, deleted);
  transaction.delete(refs.game);
  return { deleted: publicGame(refs.game.id, deleted) };
}));

app.post('/api/groups/:code/deleted-games/:gameId/restore', recordedGameChange(async (transaction, snapshot, refs, actor, creatorToken, playerToken) => {
  const deletedSnapshot = await transaction.get(refs.deleted);
  if (!deletedSnapshot.exists) return { error: 'Deleted game not found. It may already be restored.', status: 404 };
  const existing = await transaction.get(refs.game);
  const { deletedBy, deletedAt, ...game } = deletedSnapshot.data();
  const { currentSeason, canUndoSeasonEnd } = seasonState(snapshot);
  if ((game.season ?? 1) !== currentSeason) return archiveConflict;
  const manager = gameManager(snapshot, game, actor, creatorToken, playerToken);
  if (manager.error) return manager;
  if (existing.exists) return { error: 'A game with this ID already exists.', status: 409 };
  transaction.set(refs.game, game);
  transaction.delete(refs.deleted);
  if (canUndoSeasonEnd) transaction.update(refs.group, { canUndoSeasonEnd: false });
  return { game: publicGame(refs.game.id, game) };
}));

// ── Admin API ──────────────────────────────────────────────────────────────
// Disabled unless ADMIN_TOKEN (at least 32 characters) is configured on the server.
const sha256 = value => crypto.createHash('sha256').update(value).digest();
const adminTokenHash = typeof process.env.ADMIN_TOKEN === 'string' && process.env.ADMIN_TOKEN.length >= 32
  ? sha256(process.env.ADMIN_TOKEN) : null;

function requireAdmin(req, res, next) {
  if (!adminTokenHash) return res.status(404).json({ error: 'Not found.' });
  const match = /^Bearer (.+)$/.exec(req.get('Authorization') || '');
  if (!match || !crypto.timingSafeEqual(sha256(match[1]), adminTokenHash)) {
    return res.status(401).json({ error: 'Admin access required.' });
  }
  if (!db) return res.status(503).json({ error: 'Game records are unavailable. Please try again later.' });
  return next();
}

function adminGroupRef(req, res) {
  const code = req.params.code.toUpperCase();
  if (!groupCodePattern.test(code)) {
    res.status(404).json({ error: 'Group not found.' });
    return null;
  }
  return db.collection('recordGroups').doc(code);
}

function adminGroupDetail(code, snapshot, gameDocs) {
  return {
    code, createdAt: snapshot.get('createdAt') || null, ...seasonState(snapshot),
    playerNames: groupPlayerNames(snapshot.get('playerNames')),
    creatorNames: groupPlayerNames(snapshot.get('creatorNames')),
    joinRequests: groupPlayerNames(snapshot.get('joinRequests')),
    games: gameDocs.map(doc => {
      const game = doc.data();
      return { id: doc.id, ...game, players: (Array.isArray(game.players) ? game.players : []).map(player => ({ ...player, name: formatGroupPlayerName(String(player.name)) })) };
    }).sort((first, second) => Date.parse(second.createdAt) - Date.parse(first.createdAt)),
  };
}

app.use('/api/admin', requireAdmin);

app.get('/api/admin/groups', async (req, res) => {
  try {
    const groups = await db.collection('recordGroups').get();
    const summaries = await Promise.all(groups.docs.map(async doc => {
      const count = await db.collection('recordGroups').doc(doc.id).collection('games').count().get();
      return {
        code: doc.id, createdAt: doc.get('createdAt') || null, ...seasonState(doc),
        playerNames: groupPlayerNames(doc.get('playerNames')), gameCount: count.data().count,
      };
    }));
    summaries.sort((first, second) => (Date.parse(second.createdAt) || 0) - (Date.parse(first.createdAt) || 0));
    return res.json({ groups: summaries });
  } catch (error) {
    console.error('Admin group list failed:', error);
    return res.status(500).json({ error: 'Could not load groups.' });
  }
});

app.get('/api/admin/groups/:code', async (req, res) => {
  const group = adminGroupRef(req, res);
  if (!group) return;
  try {
    const result = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(group);
      if (!snapshot.exists) return null;
      return adminGroupDetail(req.params.code.toUpperCase(), snapshot, (await transaction.get(group.collection('games'))).docs);
    }, { readOnly: true });
    if (!result) return res.status(404).json({ error: 'Group not found.' });
    return res.json(result);
  } catch (error) {
    console.error('Admin group lookup failed:', error);
    return res.status(500).json({ error: 'Could not load group.' });
  }
});

app.delete('/api/admin/groups/:code', async (req, res) => {
  const group = adminGroupRef(req, res);
  if (!group) return;
  try {
    if (!(await group.get()).exists) return res.status(404).json({ error: 'Group not found.' });
    // Deletes the group document together with all of its games.
    await db.recursiveDelete(group);
    return res.json({ deleted: group.id });
  } catch (error) {
    console.error('Admin group deletion failed:', error);
    return res.status(500).json({ error: 'Could not delete group.' });
  }
});

app.post('/api/admin/groups/:code/remove-player', async (req, res) => {
  const group = adminGroupRef(req, res);
  if (!group) return;
  const name = normalizeGroupPlayerName(req.body && req.body.name);
  if (!name) return res.status(400).json({ error: 'Enter a player name.' });
  const matches = value => typeof value === 'string' && formatGroupPlayerName(value).toLowerCase() === name.toLowerCase();
  try {
    const result = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(group);
      if (!snapshot.exists) return { error: 'Group not found.', status: 404 };
      const playerNames = groupPlayerNames(snapshot.get('playerNames'));
      if (!playerNames.some(matches)) return { error: 'Player not found in the group.', status: 404 };
      const update = {
        playerNames: playerNames.filter(value => !matches(value)),
        creatorNames: groupPlayerNames(snapshot.get('creatorNames')).filter(value => !matches(value)),
        dashboardPreferences: (snapshot.get('dashboardPreferences') || []).filter(value => !matches(value && value.name)),
        dashboardShares: validDashboardShares(snapshot.get('dashboardShares')).filter(share => !matches(share.name)),
        playerTokenHashes: Object.fromEntries(Object.entries(playerTokenHashes(snapshot)).filter(([key]) => !matches(key))),
      };
      transaction.update(group, update);
      const { playerTokenHashes: hashes, ...visible } = update;
      return visible;
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.json(result);
  } catch (error) {
    console.error('Admin player removal failed:', error);
    return res.status(500).json({ error: 'Could not remove player.' });
  }
});

app.post('/api/admin/groups/:code/merge-players', async (req, res) => {
  const group = adminGroupRef(req, res);
  if (!group) return;
  const { sources: rawSources, target: rawTarget } = req.body || {};
  const target = normalizeGroupPlayerName(rawTarget);
  const sources = Array.isArray(rawSources) && rawSources.length <= 50 ? groupPlayerNames(rawSources.map(normalizeGroupPlayerName).filter(Boolean)) : [];
  const key = value => typeof value === 'string' ? formatGroupPlayerName(value).toLowerCase() : null;
  const sourceKeys = new Set(sources.map(key));
  if (target) sourceKeys.delete(key(target));
  if (!target || !sourceKeys.size || !Array.isArray(rawSources) || sources.length !== rawSources.length) {
    return res.status(400).json({ error: 'Choose a target name and at least one other player to merge into it.' });
  }
  const merged = value => sourceKeys.has(key(value)) || key(value) === key(target);
  try {
    const result = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(group);
      if (!snapshot.exists) return { error: 'Group not found.', status: 404 };
      const games = await transaction.get(group.collection('games'));
      const editable = games.docs.filter(doc => !isArchivedGame(doc.data(), seasonState(snapshot).currentSeason));
      const conflicts = editable.filter(doc => {
        const players = Array.isArray(doc.data().players) ? doc.data().players : [];
        return players.filter(player => player && merged(player.name)).length > 1;
      });
      if (conflicts.length) {
        return { error: `Cannot merge: ${conflicts.length} game(s) contain more than one of these players.`, status: 409, conflicts: conflicts.map(doc => doc.id) };
      }
      let renamedGames = 0;
      editable.forEach(doc => {
        const players = Array.isArray(doc.data().players) ? doc.data().players : [];
        if (!players.some(player => player && sourceKeys.has(key(player.name)))) return;
        renamedGames++;
        transaction.update(doc.ref, { players: players.map(player => player && sourceKeys.has(key(player.name)) ? { ...player, name: target } : player) });
      });
      const mergeList = values => {
        const list = groupPlayerNames(values);
        if (!list.some(merged)) return list;
        const existing = list.find(value => key(value) === key(target)) || target;
        return groupPlayerNames([...list.filter(value => !merged(value)), existing]);
      };
      const playerNames = mergeList(snapshot.get('playerNames'));
      const isMember = value => playerNames.some(name => key(name) === key(value));
      const preferences = snapshot.get('dashboardPreferences') || [];
      const targetPreference = preferences.find(value => value && key(value.name) === key(target)) ||
        preferences.find(value => value && sourceKeys.has(key(value.name)));
      const update = {
        playerNames,
        creatorNames: mergeList(snapshot.get('creatorNames')),
        joinRequests: groupPlayerNames(snapshot.get('joinRequests')).filter(value => !sourceKeys.has(key(value)) && !isMember(value)),
        dashboardPreferences: [
          ...preferences.filter(value => !(value && merged(value.name))),
          ...(targetPreference ? [{ ...targetPreference, name: playerNames.find(value => key(value) === key(target)) || target }] : []),
        ],
        dashboardShares: validDashboardShares(snapshot.get('dashboardShares')).filter(share => !sourceKeys.has(key(share.name))),
      };
      transaction.update(group, update);
      return { ...update, renamedGames };
    });
    if (result.error) return res.status(result.status).json({ error: result.error, conflicts: result.conflicts });
    return res.json(result);
  } catch (error) {
    console.error('Admin player merge failed:', error);
    return res.status(500).json({ error: 'Could not merge players.' });
  }
});

app.delete('/api/admin/groups/:code/games/:gameId', async (req, res) => {
  const group = adminGroupRef(req, res);
  if (!group) return;
  const { gameId } = req.params;
  if (gameId.includes('/') || gameId === '.' || gameId === '..' || Buffer.byteLength(gameId, 'utf8') > 1500) {
    return res.status(400).json({ error: 'Invalid game ID.' });
  }
  try {
    const doc = group.collection('games').doc(gameId);
    const deleted = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(group);
      if (!snapshot.exists) return false;
      const gameSnapshot = await transaction.get(doc);
      if (!gameSnapshot.exists) return false;
      if (isArchivedGame(gameSnapshot.data(), seasonState(snapshot).currentSeason)) return archiveConflict;
      transaction.delete(doc);
      return true;
    });
    if (!deleted) return res.status(404).json({ error: 'Group or game not found.' });
    if (deleted.error) return res.status(deleted.status).json({ error: deleted.error });
    return res.json({ deleted: gameId });
  } catch (error) {
    console.error('Admin game deletion failed:', error);
    return res.status(500).json({ error: 'Could not delete game.' });
  }
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: ORIGIN, methods: ['GET', 'POST'], credentials: true },
});

const PORT = process.env.PORT || 3000;
app.use(express.static(__dirname));

// ── Helpers ────────────────────────────────────────────────────────────────

function genCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

function makeGameState() {
  return {
    phase: 'lobby',
    players: {},
    turns: [],
    currentTurnIndex: 0,
    initiativeToken: 'blue',
    hostPlayerId: null,
    hostCanEndTurn: false,
    mixedTies: {},
    reverseInitiative: false,
    usedAbilities: [],
  };
}

// Disconnect grace period — same as client constant (5 minutes)
const DISCONNECT_GRACE_MS = 10 * 60 * 1000;

// rooms[code] = { gameState, expiryTimer }
const rooms = {};

// ── Firestore persistence (fire-and-forget) ───────────────────────────────
function persistRoomToFirestore(code) {
  if (!db || !rooms[code]) return;
  db.collection('rooms').doc(code).set({
    gameState: rooms[code].gameState,
    lastUpdatedAt: admin.firestore.FieldValue.serverTimestamp(),
  }).catch(e => console.error(`Firestore write failed for room ${code}:`, e.message));
}

function deleteRoomFromFirestore(code) {
  if (!db) return;
  db.collection('rooms').doc(code).delete()
    .catch(e => console.error(`Firestore delete failed for room ${code}:`, e.message));
}

function broadcastState(code) {
  if (!rooms[code]) return;
  io.in(code).emit('game_state', rooms[code].gameState);
  persistRoomToFirestore(code);
}

// ── Turn Logic ─────────────────────────────────────────────────────────────

function buildMixedSlot(gs, initiative, teamTurn, order) {
  const tie = gs.mixedTies[initiative] || {};
  const otherTeam = teamTurn === 'blue' ? 'orange' : 'blue';
  const otherHasPlayers = (tie[`${otherTeam}Pool`] || []).length > 0;
  return {
    order,
    players: (tie[`${teamTurn}Pool`] || []).map(p => ({ id: p.id, name: p.name, team: p.team })),
    initiative,
    status: 'pending',
    doneIds: [],
    mixedTieSlot: true,
    teamTurn,
    tokenAfter: otherHasPlayers ? otherTeam : undefined,
  };
}

function revealTurns(gs) {
  const now = Date.now();
  const considered = Object.values(gs.players).filter(p =>
    p.isConnected || (p.disconnectedAt && (now - p.disconnectedAt) < DISCONNECT_GRACE_MS)
  );

  const byVal = {};
  considered.forEach(p => {
    const v = p.initiative || 0;
    if (!byVal[v]) byVal[v] = [];
    byVal[v].push(p);
  });
  const sortedVals = Object.keys(byVal).map(Number)
    .sort((a, b) => gs.reverseInitiative ? a - b : b - a);

  gs.mixedTies = {};
  const turns = [];
  let order = 1;

  for (const val of sortedVals) {
    const group = byVal[val];
    const blue = group.filter(p => p.team === 'blue');
    const orange = group.filter(p => p.team === 'orange');

    if (blue.length === 0 || orange.length === 0) {
      turns.push({
        order: order++,
        players: group.map(p => ({ id: p.id, name: p.name, team: p.team || '' })),
        initiative: val,
        status: 'pending',
        doneIds: [],
      });
    } else {
      gs.mixedTies[val] = { bluePool: [...blue], orangePool: [...orange] };
      turns.push(buildMixedSlot(gs, val, gs.initiativeToken, order++));
    }
  }

  if (turns.length > 0) turns[0].status = 'active';
  gs.turns = turns;
  gs.currentTurnIndex = 0;
  gs.phase = 'turns';
}

function purgePlayerFromUpcoming(gs, targetId) {
  const cur = gs.currentTurnIndex;
  for (let i = gs.turns.length - 1; i > cur; i--) {
    const t = gs.turns[i];
    if (!(t.players || []).some(p => p.id === targetId)) continue;
    t.players = t.players.filter(p => p.id !== targetId);
    if (t.players.length === 0) {
      gs.turns.splice(i, 1);
      if (t.mixedTieSlot) {
        const tie = gs.mixedTies[t.initiative];
        if (tie) {
          const otherTeam = t.teamTurn === 'blue' ? 'orange' : 'blue';
          const rescued = (tie[`${otherTeam}Pool`] || []).filter(p => p.id !== targetId);
          if (rescued.length > 0) {
            gs.turns.splice(i, 0, {
              order: 0,
              players: rescued.map(p => ({ id: p.id, name: p.name, team: p.team })),
              initiative: t.initiative,
              status: 'pending',
              doneIds: [],
            });
          }
          delete gs.mixedTies[t.initiative];
        }
      }
    }
  }
  Object.keys(gs.mixedTies).forEach(init => {
    const initNum = +init;
    const tie = gs.mixedTies[initNum];
    tie.bluePool = (tie.bluePool || []).filter(p => p.id !== targetId);
    tie.orangePool = (tie.orangePool || []).filter(p => p.id !== targetId);
    if (tie.bluePool.length === 0 || tie.orangePool.length === 0) {
      const remaining = tie.bluePool.length > 0 ? tie.bluePool : tie.orangePool;
      const slotIdx = gs.turns.findIndex(t => t.initiative === initNum && t.mixedTieSlot);
      if (slotIdx > cur) {
        if (remaining.length > 0) {
          gs.turns[slotIdx] = {
            order: gs.turns[slotIdx].order,
            players: remaining.map(p => ({ id: p.id, name: p.name, team: p.team })),
            initiative: initNum,
            status: 'pending',
            doneIds: [],
          };
        } else {
          gs.turns.splice(slotIdx, 1);
        }
        delete gs.mixedTies[initNum];
      }
    }
  });
}

function insertPlayerAtInitiative(gs, id, name, team, newInit) {
  const cur = gs.currentTurnIndex;
  const player = gs.players[id] || {};
  let mergeIdx = -1;
  for (let j = cur + 1; j < gs.turns.length; j++) {
    if (gs.turns[j].initiative === newInit && gs.turns[j].status !== 'completed') {
      mergeIdx = j; break;
    }
  }
  if (mergeIdx === -1) {
    let insertAt = gs.turns.length;
    for (let j = cur + 1; j < gs.turns.length; j++) {
      const before = gs.reverseInitiative
        ? gs.turns[j].initiative > newInit
        : gs.turns[j].initiative < newInit;
      if (before) { insertAt = j; break; }
    }
    gs.turns.splice(insertAt, 0, {
      order: 0, players: [{ id, name, team }], initiative: newInit, status: 'pending', doneIds: [],
    });
  } else {
    const slot = gs.turns[mergeIdx];
    const existingTeams = new Set((slot.players || []).map(p => p.team));
    if (existingTeams.size === 0 || existingTeams.has(team) || slot.mixedTieSlot) {
      if (!slot.players.some(p => p.id === id)) slot.players.push({ id, name, team });
      if (slot.mixedTieSlot && gs.mixedTies[newInit]) {
        const pool = gs.mixedTies[newInit][`${team}Pool`];
        if (pool && !pool.some(p => p.id === id))
          pool.push({ ...player, id, name, team });
      }
    } else {
      const existing = (slot.players || []).map(p =>
        ({ ...(gs.players[p.id] || {}), id: p.id, name: p.name, team: p.team }));
      const incoming = [{ ...player, id, name, team }];
      const bluePool = team === 'blue' ? incoming : existing;
      const orangePool = team === 'orange' ? incoming : existing;
      gs.mixedTies[newInit] = { bluePool, orangePool };
      const firstTeam = gs.initiativeToken;
      const otherTeam = firstTeam === 'blue' ? 'orange' : 'blue';
      gs.turns[mergeIdx] = {
        order: slot.order,
        players: gs.mixedTies[newInit][`${firstTeam}Pool`].map(p => ({ id: p.id, name: p.name, team: p.team })),
        initiative: newInit,
        status: 'pending',
        doneIds: [],
        mixedTieSlot: true,
        teamTurn: firstTeam,
        tokenAfter: otherTeam,
      };
      gs.turns.splice(mergeIdx + 1, 0, {
        order: slot.order + 1,
        players: gs.mixedTies[newInit][`${otherTeam}Pool`].map(p => ({ id: p.id, name: p.name, team: p.team })),
        initiative: newInit,
        status: 'pending',
        doneIds: [],
        mixedTieSlot: true,
        teamTurn: otherTeam,
        tokenAfter: undefined,
      });
    }
  }
  gs.turns.forEach((t, i) => { t.order = i + 1; });
}

function advanceTurn(code) {
  const gs = rooms[code].gameState;
  gs.usedAbilities = [];
  const cur = gs.currentTurnIndex;
  const currentTurn = gs.turns[cur];

  if (currentTurn && currentTurn.tokenAfter !== undefined) {
    gs.initiativeToken = currentTurn.tokenAfter;
  }

  if (currentTurn && currentTurn.mixedTieSlot) {
    const initiative = currentTurn.initiative;
    const takenTeam = currentTurn.teamTurn;
    const otherTeam = takenTeam === 'blue' ? 'orange' : 'blue';
    const takenById = currentTurn.doneIds[0];
    const tie = gs.mixedTies[initiative];

    if (tie) {
      tie[`${takenTeam}Pool`] = tie[`${takenTeam}Pool`].filter(p => p.id !== takenById);
      const takenRemaining = tie[`${takenTeam}Pool`].length;
      const otherRemaining = tie[`${otherTeam}Pool`].length;
      const nextOrder = cur + 2;

      let nextSlot = null;
      if (otherRemaining > 0) {
        nextSlot = buildMixedSlot(gs, initiative, gs.initiativeToken, nextOrder);
      } else if (takenRemaining > 0) {
        nextSlot = {
          order: nextOrder,
          players: tie[`${takenTeam}Pool`].map(p => ({ id: p.id, name: p.name, team: p.team })),
          initiative,
          status: 'pending',
          doneIds: [],
        };
      }

      if (nextSlot) {
        gs.turns.splice(cur + 1, 0, nextSlot);
        for (let i = cur + 1; i < gs.turns.length; i++) gs.turns[i].order = i + 1;
      }
    }
  }

  const next = cur + 1;
  if (next >= gs.turns.length) {
    startNewRound(code);
    return;
  }
  gs.turns[cur].status = 'completed';
  gs.turns[next].status = 'active';
  gs.turns[next].doneIds = [];
  gs.currentTurnIndex = next;
  broadcastState(code);
}

function startNewRound(code) {
  const gs = rooms[code].gameState;
  gs.phase = 'initiative';
  gs.turns = [];
  gs.currentTurnIndex = 0;
  gs.mixedTies = {};
  gs.reverseInitiative = false;
  gs.usedAbilities = [];
  Object.keys(gs.players).forEach(id => {
    gs.players[id] = { ...gs.players[id], submissionStatus: 'not-submitted', initiative: undefined, removedThisRound: false };
  });
  broadcastState(code);
}

// ── Ability Effects ────────────────────────────────────────────────────────

function applyHurryUp(gs, targetId) {
  const target = gs.players[targetId];
  if (!target) return null;
  const NEW_INIT = 11;
  purgePlayerFromUpcoming(gs, targetId);
  gs.players[targetId] = { ...target, initiative: NEW_INIT };
  insertPlayerAtInitiative(gs, targetId, target.name, target.team, NEW_INIT);
  gs.usedAbilities = [...new Set([...(gs.usedAbilities || []), 'hurryUp'])];
  return `\u26A1 ${target.name} rushes to initiative 11!`;
}

function applyPoison(gs, targetId, penalty) {
  const target = gs.players[targetId];
  if (!target) return null;
  const newInit = (target.initiative || 0) - penalty;
  const cur = gs.currentTurnIndex;
  gs.players[targetId] = { ...target, initiative: newInit };
  purgePlayerFromUpcoming(gs, targetId);
  const currentInit = gs.turns[cur] ? gs.turns[cur].initiative : null;
  const stillFuture = currentInit === null || (
    gs.reverseInitiative ? newInit > currentInit : newInit < currentInit
  );
  if (stillFuture) insertPlayerAtInitiative(gs, targetId, target.name, target.team, newInit);
  gs.usedAbilities = [...new Set([...(gs.usedAbilities || []), 'poison'])];
  return `\u2620\uFE0F ${target.name} poisoned! -${penalty} initiative (now ${newInit})`;
}

function applyWarlordOrder(gs, targetId, newInit) {
  const target = gs.players[targetId];
  if (!target) return null;
  gs.players[targetId] = { ...target, initiative: newInit };
  purgePlayerFromUpcoming(gs, targetId);
  insertPlayerAtInitiative(gs, targetId, target.name, target.team, newInit);
  gs.usedAbilities = [...new Set([...(gs.usedAbilities || []), 'warlordOrder'])];
  return `\u2694\uFE0F ${target.name}'s initiative changed to ${newInit}!`;
}

function applyIceBarrier(gs, targetId, penalty) {
  const target = gs.players[targetId];
  if (!target) return null;
  const newInit = (target.initiative || 0) - penalty;
  const cur = gs.currentTurnIndex;
  const hadFutureTurn =
    gs.turns.slice(cur + 1).some(t =>
      t.status !== 'completed' && (t.players || []).some(p => p.id === targetId)
    ) ||
    Object.values(gs.mixedTies).some(tie =>
      [...(tie.bluePool || []), ...(tie.orangePool || [])].some(p => p.id === targetId)
    );
  gs.players[targetId] = { ...target, initiative: newInit };
  purgePlayerFromUpcoming(gs, targetId);
  const currentInit = gs.turns[cur] ? gs.turns[cur].initiative : null;
  const stillFuture = currentInit === null || (
    gs.reverseInitiative ? newInit > currentInit : newInit < currentInit
  );
  if (hadFutureTurn && stillFuture) insertPlayerAtInitiative(gs, targetId, target.name, target.team, newInit);
  gs.usedAbilities = [...new Set([...(gs.usedAbilities || []), 'iceBarrier'])];
  return `\u{1F9CA} ${target.name} frozen! -${penalty} initiative (now ${newInit})`;
}

function applyReverseTime(gs) {
  gs.reverseInitiative = !gs.reverseInitiative;
  if (gs.phase === 'turns') {
    const cur = gs.currentTurnIndex;
    const pending = gs.turns.slice(cur + 1);
    pending.sort((a, b) => gs.reverseInitiative ? a.initiative - b.initiative : b.initiative - a.initiative);
    gs.turns.splice(cur + 1, gs.turns.length - cur - 1, ...pending);
    gs.turns.forEach((t, i) => { t.order = i + 1; });
  }
  gs.usedAbilities = [...new Set([...(gs.usedAbilities || []), 'reverseTime'])];
  return gs.reverseInitiative ? '\u23EA Reverse Time: now low \u2192 high' : '\u23EA Time restored: high \u2192 low';
}

// Map ability type → required character id
const ABILITY_CHARACTERS = {
  hurry_up: 'hanu',
  chaos_incarnate: 'ignatia',
  poison: 'tigerclaw',
  warlord_order: 'takahide',
  ice_barrier: 'tali',
  reverse_time: 'emmit',
};

function validateAbilityActor(gs, actorId, abilityType) {
  if (!actorId) return true;
  const actor = gs.players[actorId];
  if (!actor) return false;
  const required = ABILITY_CHARACTERS[abilityType];
  return !required || actor.character === required;
}

// ── Socket.IO ──────────────────────────────────────────────────────────────

io.on('connection', (socket) => {

  // ── Create Room ──────────────────────────────────────────────────────────
  socket.on('create_room', ({ player }) => {
    let code;
    let attempts = 0;
    do { code = genCode(); attempts++; } while (rooms[code] && attempts < 30);
    if (rooms[code]) { socket.emit('room_create_failed', { reason: 'server_full' }); return; }

    const gs = makeGameState();
    gs.hostPlayerId = player.id;
    gs.players[player.id] = {
      id: player.id,
      socketId: socket.id,
      name: (player.name || '').trim(),
      team: player.team || '',
      character: player.character || '',
      submissionStatus: 'not-submitted',
      isConnected: true,
    };
    rooms[code] = { gameState: gs, expiryTimer: null };
    persistRoomToFirestore(code);
    socket.join(code);
    socket._roomCode = code;
    socket._playerId = player.id;
    socket.emit('room_created', { code });
    broadcastState(code);
    console.log(`Player ${player.id} (${player.name}) created room ${code}`);
  });

  // ── Join Room ────────────────────────────────────────────────────────────
  socket.on('join_room', async ({ code, player }) => {
    code = (code || '').toUpperCase();
    if (!rooms[code] && db) {
      try {
        const doc = await db.collection('rooms').doc(code).get();
        if (doc.exists) {
          rooms[code] = { gameState: doc.data().gameState, expiryTimer: null };
          console.log(`Room ${code} recovered from Firestore`);
        }
      } catch (e) {
        console.error(`Firestore recovery failed for room ${code}:`, e.message);
      }
    }
    const room = rooms[code];
    if (!room) { socket.emit('join_failed', { reason: 'not_found' }); return; }

    const gs = room.gameState;
    const name = (player && player.name ? String(player.name).trim() : '');

    // Reconnect: existing player ID
    const existing = gs.players[player.id];
    if (existing) {
      if (name) {
        const nameLower = name.toLowerCase();
        const duplicate = Object.entries(gs.players).some(([id, otherPlayer]) =>
          id !== player.id && ((otherPlayer && otherPlayer.name) || '').toLowerCase() === nameLower
        );
        if (duplicate) { socket.emit('join_failed', { reason: 'name_not_unique' }); return; }
        existing.name = name;
      }
      existing.socketId = socket.id;
      existing.isConnected = true;
      delete existing.disconnectedAt;
      // Cancel any pending room expiry since someone reconnected
      const roomObj = rooms[code];
      if (roomObj && roomObj.expiryTimer) {
        clearTimeout(roomObj.expiryTimer);
        roomObj.expiryTimer = null;
        console.log(`Expiry timer cleared for room ${code} due to reconnect`);
      }
      socket.join(code);
      socket._roomCode = code;
      socket._playerId = player.id;
      broadcastState(code);
      console.log(`[RECONNECT] Player ${player.id} (${name}) rejoined room ${code} with ${Object.keys(gs.players).length} total players`);
      return;
    }

    // Name uniqueness
    const nameLower = name.toLowerCase();
    const duplicate = Object.values(gs.players).some(p => ((p && p.name) || '').toLowerCase() === nameLower);
    if (duplicate) { socket.emit('join_failed', { reason: 'name_not_unique' }); return; }

    gs.players[player.id] = {
      id: player.id,
      socketId: socket.id,
      name,
      team: player.team || '',
      character: player.character || '',
      submissionStatus: 'not-submitted',
      isConnected: true,
    };
    socket.join(code);
    socket._roomCode = code;
    socket._playerId = player.id;
    socket.to(code).emit('player_joined', { name });
    // New join cancels expiry as well
    if (room && room.expiryTimer) {
      clearTimeout(room.expiryTimer);
      room.expiryTimer = null;
      console.log(`Expiry timer cleared for room ${code} due to new join`);
    }
    broadcastState(code);
    console.log(`Player ${player.id} (${name}) joined room ${code}`);
  });

  // ── Game Action ──────────────────────────────────────────────────────────
  socket.on('game_action', ({ code, action }) => {
    code = (code || '').toUpperCase();
    const room = rooms[code];
    if (!room) return;
    const gs = room.gameState;
    const { type, payload } = action || {};

    switch (type) {

      case 'start_game': {
        if (socket._playerId !== gs.hostPlayerId) break;
        gs.phase = 'initiative';
        gs.initiativeToken = (payload && payload.initiativeToken) || 'blue';
        gs.hostCanEndTurn = !!(payload && payload.hostCanEndTurn);
        gs.reverseInitiative = false;
        gs.usedAbilities = [];
        Object.keys(gs.players).forEach(id => {
          gs.players[id] = { ...gs.players[id], submissionStatus: 'not-submitted', initiative: undefined };
        });
        broadcastState(code);
        break;
      }

      case 'lock_initiative': {
        const { playerId, initiative, reverseTime } = payload || {};
        if (!playerId || !gs.players[playerId]) break;
        if (reverseTime) gs.reverseInitiative = true;
        gs.players[playerId] = { ...gs.players[playerId], initiative: +initiative, submissionStatus: 'locked' };
        const now = Date.now();
        const blocking = Object.values(gs.players).filter(p =>
          p.isConnected || (p.disconnectedAt && (now - p.disconnectedAt) < DISCONNECT_GRACE_MS)
        );
        const allLocked = blocking.length > 0 && blocking.every(p => p.submissionStatus === 'locked');
        if (allLocked) revealTurns(gs);
        broadcastState(code);
        break;
      }

      case 'end_turn': {
        const { playerId } = payload || {};
        const turn = gs.turns[gs.currentTurnIndex];
        if (!turn || !turn.doneIds) break;
        const eligible = (turn.players || []).some(p => p.id === playerId);
        if (!eligible || turn.doneIds.includes(playerId)) break;
        turn.doneIds.push(playerId);
        const required = turn.mixedTieSlot ? 1 : (turn.players || []).length;
        if (turn.doneIds.length >= required) {
          advanceTurn(code);
        } else {
          broadcastState(code);
        }
        break;
      }

      case 'use_ability': {
        const { abilityType, actorId, targetId, penalty, newInit } = payload || {};
        if (!validateAbilityActor(gs, actorId, abilityType)) break;
        let toastMsg = null;
        switch (abilityType) {
          case 'hurry_up':       toastMsg = applyHurryUp(gs, targetId); break;
          case 'poison':         toastMsg = applyPoison(gs, targetId, +penalty); break;
          case 'warlord_order':  toastMsg = applyWarlordOrder(gs, targetId, +newInit); break;
          case 'ice_barrier':    toastMsg = applyIceBarrier(gs, targetId, +penalty); break;
          case 'chaos_incarnate':
            gs.initiativeToken = gs.initiativeToken === 'blue' ? 'orange' : 'blue';
            gs.usedAbilities = [...new Set([...(gs.usedAbilities || []), 'chaos'])];
            toastMsg = `\u{1F300} Chaos Incarnate! Token flipped to ${gs.initiativeToken}.`;
            break;
          case 'reverse_time': toastMsg = applyReverseTime(gs); break;
        }
        if (toastMsg) io.in(code).emit('ability_toast', { message: toastMsg });
        broadcastState(code);
        break;
      }

      case 'kill_player': {
        if (socket._playerId !== gs.hostPlayerId) break;
        const { targetId } = payload || {};
        if (targetId && gs.players[targetId]) {
          // Mark as removed for this round only, don't disconnect them
          gs.players[targetId] = { ...gs.players[targetId], removedThisRound: true };
          
          // If currently active slot includes them, mark them done so they won't block advancement
          const cur = gs.currentTurnIndex;
          const active = gs.turns[cur];
          const wasActive = active && (active.players || []).some(p => p.id === targetId);
          
          if (active && wasActive) {
            if (!active.doneIds) active.doneIds = [];
            if (!active.doneIds.includes(targetId)) active.doneIds.push(targetId);
            // Remove from active slot's players list
            active.players = (active.players || []).filter(p => p.id !== targetId);
            
            // If we removed the active player and slot is now empty, advance to next turn
            if (active.players.length === 0) {
              advanceTurn(code);
            }
          }
          
          broadcastState(code);
        }
        break;
      }

      case 'flip_token': {
        if (socket._playerId !== gs.hostPlayerId) break;
        gs.initiativeToken = gs.initiativeToken === 'blue' ? 'orange' : 'blue';
        broadcastState(code);
        break;
      }

      case 'start_new_round': {
        startNewRound(code);
        break;
      }

      case 'close_room': {
        if (socket._playerId !== gs.hostPlayerId) break;
        // Clear any expiry timer before deleting
        if (rooms[code] && rooms[code].expiryTimer) {
          clearTimeout(rooms[code].expiryTimer);
          rooms[code].expiryTimer = null;
        }
        io.in(code).emit('session_closed');
        delete rooms[code];
        deleteRoomFromFirestore(code);
        console.log(`Room ${code} closed by host ${socket._playerId}`);
        break;
      }
    }
  });

  // ── Disconnect ────────────────────────────────────────────────────────────
  socket.on('disconnect', () => {
    const code = socket._roomCode;
    const playerId = socket._playerId;
    if (!code || !rooms[code]) return;
    const gs = rooms[code].gameState;
    const player = gs.players[playerId];
    if (player) {
      player.socketId = null;
      player.isConnected = false;
      player.disconnectedAt = Date.now();
      socket.to(code).emit('player_disconnected', { id: playerId, name: player.name });
      broadcastState(code);
      console.log(`Player ${playerId} (${player.name}) disconnected from room ${code}`);
      // If everyone is disconnected, schedule room expiry/removal
      const anyConnected = Object.values(gs.players).some(p => p.isConnected);
      if (!anyConnected) {
        const roomObj = rooms[code];
        if (roomObj && !roomObj.expiryTimer) {
          roomObj.expiryTimer = setTimeout(() => {
            io.in(code).emit('session_closed');
            delete rooms[code];
            deleteRoomFromFirestore(code);
            console.log(`Room ${code} expired and was removed due to inactivity`);
          }, DISCONNECT_GRACE_MS);
          console.log(`Room ${code} scheduled to expire in ${DISCONNECT_GRACE_MS}ms`);
        }
      }
    }
  });

  // ── Keep-Alive Ping ───────────────────────────────────────────────────────
  socket.on('ping', (data) => {
    // Client sends periodic pings to keep the server awake during long games.
    // This prevents Render free tier from spinning down the dyno after 15 mins idle.
    socket.emit('pong', { timestamp: Date.now() });
  });
});

server.listen(PORT, () => console.log(`Server listening on port ${PORT}`));
