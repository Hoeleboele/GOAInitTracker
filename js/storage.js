// ── Guards of Atlantis II – Turn Tracker ─────────────────────────────────
// Storage module — LocalStorage reconnect persistence

window.GoA = window.GoA || {};

GoA.loadPlayerName = function() {
  try { return (localStorage.getItem(GoA.LAST_NAME_KEY) || '').trim(); }
  catch (_) { return ''; }
};

GoA.savePlayerName = function(name) {
  const value = String(name || '').trim();
  try { localStorage.setItem(GoA.LAST_NAME_KEY, value); } catch (_) {}
  return value;
};

GoA.getPlayerName = function() {
  const input = GoA.$('nameInput');
  return input ? GoA.savePlayerName(input.value) : GoA.loadPlayerName();
};

GoA.requirePlayerName = function() {
  if (GoA.getPlayerName()) return true;
  GoA.$('nameInput').focus();
  GoA.setStatus('Enter your name first.', true);
  return false;
};

// ── Reconnect data persistence ────────────────────────────────────────────
GoA.saveReconnectData = function() {
  try {
    const data = {
      code: GoA.sessionCode,
      playerId: GoA.myId,
      name: GoA.myName,
      team: GoA.myTeam,
      character: GoA.myCharacter,
      timestamp: Date.now(),
    };
    localStorage.setItem(GoA.RECONNECT_KEY, JSON.stringify(data));
    GoA.updateReconnectButton();
  } catch (_) {}
};

GoA.clearReconnectData = function() {
  try { localStorage.removeItem(GoA.RECONNECT_KEY); } catch (_) {}
  GoA.updateReconnectButton();
};

// ── Proactive reconnect data update (called frequently during active play) ──
// Only saves if socket is actively connected; prevents stale data on mobile background
GoA.updateReconnectDataIfConnected = function() {
  if (!GoA.socket || !GoA.socket.connected) return;
  try {
    const data = {
      code: GoA.sessionCode,
      playerId: GoA.myId,
      name: GoA.myName,
      team: GoA.myTeam,
      character: GoA.myCharacter,
      timestamp: Date.now(),
    };
    localStorage.setItem(GoA.RECONNECT_KEY, JSON.stringify(data));
    console.log(`[Reconnect] Data saved: session=${GoA.sessionCode}, id=${GoA.myId}, name=${GoA.myName}`);
  } catch (_) {}
};

GoA.loadReconnectData = function() {
  try {
    const raw = localStorage.getItem(GoA.RECONNECT_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (Date.now() - data.timestamp > GoA.RECONNECT_MAX_AGE) {
      GoA.clearReconnectData();
      return null;
    }
    return data;
  } catch (_) {
    return null;
  }
};

GoA.updateReconnectButton = function() {
  const btn = GoA.$('btnReconnect');
  if (!btn) return;
  const data = GoA.loadReconnectData();
  if (!data) {
    btn.style.display = 'none';
    return;
  }
  btn.style.display = '';
  btn.textContent = `↩ Rejoin Session (${data.code})`;
};

GoA.doReconnect = function() {
  const data = GoA.loadReconnectData();
  if (!data) return;
  if (!GoA.requirePlayerName()) return;

  console.log(`[Reconnect] Attempting reconnect to session: ${data.code}, player: ${data.playerId}`);

  // Restore player identity from stored data
  GoA.myName = GoA.getPlayerName();
  GoA.savePlayerName(GoA.myName);
  const nameInput = GoA.$('nameInput');
  if (nameInput) nameInput.value = GoA.myName;
  GoA.myTeam = data.team || '';
  GoA.myCharacter = data.character || '';
  GoA.myId = data.playerId || '';

  // Reset game state to clear any stale cached data from previous session
  // Server will repopulate with current players, turns, and phase on reconnect
  GoA.state = {
    phase: 'lobby', players: {}, turns: [], currentTurnIndex: 0,
    initiativeToken: 'blue', hostCanEndTurn: false, mixedTies: {}, reverseInitiative: false
  };
  console.log('[Reconnect] State reset to fresh lobby state');

  GoA.setStatus('Reconnecting to session…');
  try {
    if (GoA.socket && GoA.socket.connected) GoA.socket.disconnect();
  } catch (_) {}
  GoA.joinGame(data.code, { reuseId: true });
};
