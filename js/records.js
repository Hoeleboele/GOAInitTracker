window.GoA = window.GoA || {};

(function () {
  const element = id => document.getElementById(id);
  const escape = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  const normalizeName = value => value.replace(/\s+/g, '').replace(/^./u, first => first.toUpperCase());
  const winLabels = { kills: 'Kills', push: 'Push', 'end-game-push': 'End game push' };
  let group = null;
  let editingGameId = null;

  function status(message, error) {
    element('recordsStatus').textContent = message || '';
    element('recordsStatus').classList.toggle('error', !!error);
  }

  async function request(path, options) {
    let response;
    try {
      response = await fetch(GoA.SERVER_URL + path, options);
    } catch (error) {
      throw new Error('Could not connect to game records. Check your connection and try again.');
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Could not load game records. Please try again.');
    return data;
  }

  function selectView(view) {
    element('recordsEntry').hidden = view !== 'entry';
    element('recordsGroup').hidden = view !== 'group';
    element('gameFormSection').hidden = view !== 'form';
    status('');
  }

  function creatorToken(code) {
    if (group && group.code === code && group.creatorToken) return group.creatorToken;
    return localStorage.getItem('goa_record_creator_' + code) || '';
  }

  async function openGroup(code, playerName) {
    status('Loading group...');
    try {
      code = code.toUpperCase();
      let token = '';
      let storageError = false;
      try { token = creatorToken(code); }
      catch (error) { storageError = true; }
      const loaded = await request('/api/groups/' + encodeURIComponent(code) + '?name=' + encodeURIComponent(GoA.getPlayerName()), {
        headers: token ? { 'X-Creator-Token': token } : {},
      });
      if (playerName) {
        const roster = await request('/api/groups/' + encodeURIComponent(loaded.code) + '/players', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: playerName }),
        });
        loaded.playerNames = roster.playerNames;
      }
      group = { ...loaded, playerNames: loaded.playerNames || [], creatorToken: token };
      try { localStorage.setItem('goa_record_group', group.code); } catch (error) {}
      element('recordsCode').textContent = group.code;
      element('groupCodeInput').value = group.code;
      renderGroup();
      selectView('group');
      if (storageError) status('Creator access could not be read from this browser.', true);
    } catch (error) { status(error.message, true); }
  }

  function championName(id) {
    const champion = GoA.charData(id);
    return champion ? champion.name : id;
  }

  function renderGroup() {
    const history = element('recordsHistory');
    if (!group.games.length) {
      history.innerHTML = '<div class="records-empty"><h3>No games recorded yet</h3><p>Your group\'s matches will appear here.</p></div>';
    } else {
      history.innerHTML = '<div class="records-list-heading"><span>RECENT MATCHES</span><span>' + group.games.length + ' ' + (group.games.length === 1 ? 'GAME' : 'GAMES') + '</span></div>' + group.games.map(game => {
        const teams = ['blue', 'orange'].map(team => '<div class="records-match-team ' + team + '"><strong>' + (team === 'blue' ? 'Blue' : 'Orange') + (game.winner === team ? ' · Winner' : '') + '</strong><div>' + game.players.filter(player => player.team === team).map(player => '<span class="records-match-player"><img src="' + escape(GoA.charIconPath(player.champion)) + '" alt=""><span>' + escape(player.name) + '<small>' + escape(championName(player.champion)) + '</small></span></span>').join('') + '</div></div>').join('');
        return '<article class="records-match"><div class="records-match-meta"><span>' + escape(winLabels[game.winType] || game.winType) + ' victory</span><time>' + escape(new Date(game.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })) + '</time><button type="button" class="btn btn-sm btn-ghost" data-edit-game="' + escape(game.id) + '">Edit game</button></div><div class="records-match-teams">' + teams + '</div></article>';
      }).join('');
    }

    const players = new Map();
    const champions = new Map();
    const rosterNames = new Map();
    (Array.isArray(group.playerNames) ? group.playerNames : []).forEach(name => {
      if (typeof name !== 'string' || !name.trim()) return;
      const key = name.trim().toLowerCase();
      if (!rosterNames.has(key)) rosterNames.set(key, name.trim());
    });
    group.games.forEach(game => game.players.forEach(player => {
      const key = player.name.trim().toLowerCase();
      if (!rosterNames.has(key)) rosterNames.set(key, player.name.trim());
      if (!players.has(key)) players.set(key, { name: player.name, games: 0, wins: 0, champions: new Map() });
      const stats = players.get(key);
      const won = player.team === game.winner;
      if (!champions.has(player.champion)) champions.set(player.champion, { games: 0, wins: 0 });
      const championTotal = champions.get(player.champion);
      championTotal.games++;
      if (won) championTotal.wins++;
      stats.games++;
      if (won) stats.wins++;
      if (!stats.champions.has(player.champion)) stats.champions.set(player.champion, { games: 0, wins: 0 });
      const champion = stats.champions.get(player.champion);
      champion.games++;
      if (won) champion.wins++;
    }));
    const sortedRoster = Array.from(rosterNames.values()).sort((first, second) => first.localeCompare(second));
    const groupRosterNames = Array.from(new Map((Array.isArray(group.playerNames) ? group.playerNames : [])
      .filter(name => typeof name === 'string' && name.trim())
      .map(name => [name.trim().toLowerCase(), name.trim()])).values()).sort((first, second) => first.localeCompare(second));
    element('recordsRoster').innerHTML = groupRosterNames.length
      ? groupRosterNames.map(name => {
        const granted = (group.creatorNames || []).some(creator => creator.toLowerCase() === name.toLowerCase());
        return '<li><span>' + escape(name) + '</span>' + (granted ? '<small>Creator access</small>' : '') + (group.isCreator
          ? (!granted ? '<button type="button" data-action="grant" data-name="' + escape(name) + '" aria-label="Grant creator access to ' + escape(name) + '">Grant access</button>' : '') + '<button type="button" data-action="remove" data-name="' + escape(name) + '" aria-label="Remove ' + escape(name) + ' from group">Remove</button>'
          : '') + '</li>';
      }).join('')
      : '<li class="records-roster-empty">No names added to this group yet.</li>';
    element('recordPlayerNames').innerHTML = sortedRoster.map(name => '<option value="' + escape(name) + '"></option>').join('');
    const percentage = (wins, games) => Math.round(wins / games * 100) + '%';
    element('recordsStats').innerHTML = players.size ? '<div class="records-list-heading"><span>PLAYER STANDINGS</span><span>WIN RATE</span></div>' + Array.from(players.values()).sort((first, second) => second.wins / second.games - first.wins / first.games || first.name.localeCompare(second.name)).map(player => '<details class="records-stat"><summary><span><strong>' + escape(player.name) + '</strong><small>' + player.wins + ' wins / ' + player.games + ' games</small></span><b>' + percentage(player.wins, player.games) + '</b></summary><div class="records-champion-stats">' + Array.from(player.champions.entries()).sort((first, second) => second[1].games - first[1].games || championName(first[0]).localeCompare(championName(second[0]))).map(([id, champion]) => '<div><img src="' + escape(GoA.charIconPath(id)) + '" alt=""><span>' + escape(championName(id)) + '<small>' + champion.wins + ' wins / ' + champion.games + ' games</small></span><b>' + percentage(champion.wins, champion.games) + '</b></div>').join('') + '</div></details>').join('') : '<div class="records-empty"><h3>No player stats yet</h3><p>Record a game to see standings.</p></div>';
    element('recordsChampionStats').innerHTML = champions.size ? '<div class="records-list-heading"><span>CHAMPION STANDINGS</span><span>WIN RATE</span></div>' + Array.from(champions.entries()).sort((first, second) => second[1].wins / second[1].games - first[1].wins / first[1].games || championName(first[0]).localeCompare(championName(second[0]))).map(([id, champion]) => '<div class="records-stat records-champion-total"><img src="' + escape(GoA.charIconPath(id)) + '" alt=""><span><strong>' + escape(championName(id)) + '</strong><small>' + champion.wins + ' ' + (champion.wins === 1 ? 'win' : 'wins') + ' / ' + champion.games + ' ' + (champion.games === 1 ? 'game' : 'games') + '</small></span><b>' + percentage(champion.wins, champion.games) + '</b></div>').join('') : '<div class="records-empty"><h3>No champion stats yet</h3><p>Record a game to see standings.</p></div>';
  }

  function addPlayer(team, player) {
    const rows = element('recordPlayers');
    if (rows.children.length >= 10) return;
    const row = document.createElement('div');
    row.className = 'records-player-row';
    row.innerHTML = '<div class="records-player-name"><label>Player<input type="text" name="player" maxlength="30" list="recordPlayerNames" placeholder="Player name" required></label><button type="button" class="btn btn-sm btn-secondary records-choose-player" aria-expanded="false">Choose existing player</button><label class="records-player-picker" hidden>Existing player<select><option value="">Select player</option>' + Array.from(element('recordPlayerNames').options).map(option => '<option value="' + escape(option.value) + '">' + escape(option.value) + '</option>').join('') + '</select></label></div><label>Champion<select name="champion" required><option value="">Select champion</option>' + GoA.CHARACTERS.map(champion => '<option value="' + escape(champion.id) + '">' + escape(champion.name) + '</option>').join('') + '</select></label><label>Team<select name="team"><option value="blue">Blue</option><option value="orange">Orange</option></select></label><button class="records-remove" type="button" title="Remove player" aria-label="Remove player">×</button>';
    row.querySelector('[name=team]').value = team || 'blue';
    if (player) {
      row.querySelector('[name=player]').value = player.name;
      row.querySelector('[name=champion]').value = player.champion;
    }
    const picker = row.querySelector('.records-player-picker');
    const choose = row.querySelector('.records-choose-player');
    choose.addEventListener('click', () => {
      picker.hidden = !picker.hidden;
      choose.setAttribute('aria-expanded', String(!picker.hidden));
      if (!picker.hidden) picker.querySelector('select').focus();
    });
    picker.querySelector('select').addEventListener('change', event => {
      if (!event.target.value) return;
      row.querySelector('[name=player]').value = event.target.value;
      picker.hidden = true;
      choose.setAttribute('aria-expanded', 'false');
    });
    row.querySelector('.records-remove').addEventListener('click', () => { row.remove(); element('addRecordPlayer').disabled = false; });
    rows.appendChild(row);
    element('addRecordPlayer').disabled = rows.children.length >= 10;
  }

  element('btnRecords').addEventListener('click', () => {
    if (!GoA.requirePlayerName()) return;
    GoA.setStatus('');
    element('landing').style.display = 'none';
    element('records').hidden = false;
    selectView('entry');
    try { element('groupCodeInput').value = localStorage.getItem('goa_record_group') || ''; } catch (error) {}
  });
  element('recordsHome').addEventListener('click', () => { element('records').hidden = true; element('landing').style.display = 'flex'; });
  element('createGroupForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('[type=submit]');
    const name = normalizeName(GoA.getPlayerName());
    if (!name) {
      status('Enter your name on the main menu first.', true);
      return;
    }
    button.disabled = true;
    status('Creating group...');
    try {
      const code = element('createGroupCodeInput').value.trim().toUpperCase();
      const created = await request('/api/groups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(code ? { code } : {}), name }),
      });
      group = { code: created.code, games: [], playerNames: created.playerNames || [name], creatorNames: [], isCreator: !!created.creatorToken, creatorToken: created.creatorToken || '' };
      let tokenSaved = true;
      if (group.creatorToken) {
        try { localStorage.setItem('goa_record_creator_' + group.code, group.creatorToken); }
        catch (error) { tokenSaved = false; }
      }
      try { localStorage.setItem('goa_record_group', group.code); } catch (error) {}
      element('recordsCode').textContent = group.code;
      element('groupCodeInput').value = group.code;
      renderGroup();
      selectView('group');
      if (!tokenSaved) status('Creator access could not be saved on this browser. Grant another player access before leaving.', true);
    } catch (error) { status(error.message, true); }
    button.disabled = false;
  });
  element('createGroupCodeInput').addEventListener('input', event => {
    event.currentTarget.value = event.currentTarget.value.toUpperCase();
  });
  element('joinGroupForm').addEventListener('submit', event => {
    event.preventDefault();
    const name = normalizeName(GoA.getPlayerName());
    if (!name) {
      status('Enter your name on the main menu first.', true);
      return;
    }
    openGroup(element('groupCodeInput').value.trim(), name);
  });
  element('addGroupPlayerForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const input = element('newGroupPlayerName');
    const button = form.querySelector('[type=submit]');
    const name = normalizeName(input.value);
    if (!name || name.length > 30) {
      status('Enter a player name up to 30 characters.', true);
      return;
    }
    button.disabled = true;
    status('Adding player name...');
    try {
      const result = await request('/api/groups/' + encodeURIComponent(group.code) + '/players', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      group.playerNames = result.playerNames;
      input.value = '';
      renderGroup();
      status(result.added ? 'Player name added to the group.' : 'That name is already in the group.');
    } catch (error) { status(error.message, true); }
    button.disabled = false;
  });
  element('recordsRoster').addEventListener('click', async event => {
    const button = event.target.closest('button[data-action]');
    if (!button || !group || !group.isCreator) return;
    const { action, name } = button.dataset;
    const message = action === 'grant'
      ? 'Grant creator access to ' + name + '? Anyone using this name and the group code can manage players.'
      : 'Remove ' + name + ' from the group? Existing games and statistics will be kept.';
    if (!window.confirm(message)) return;
    button.disabled = true;
    status(action === 'grant' ? 'Granting creator access...' : 'Removing player...');
    try {
      const result = await request('/api/groups/' + encodeURIComponent(group.code) + '/manage-players', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, name, creatorToken: group.creatorToken, actorName: GoA.getPlayerName() }),
      });
      group.playerNames = result.playerNames;
      group.creatorNames = result.creatorNames;
      group.isCreator = result.isCreator;
      renderGroup();
      status(action === 'grant' ? 'Creator access granted.' : 'Player removed from the group.');
    } catch (error) { status(error.message, true); button.disabled = false; }
  });
  element('changeGroup').addEventListener('click', () => selectView('entry'));
  element('refreshRecords').addEventListener('click', () => openGroup(group.code));
  element('copyGroupCode').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(group.code); status('Group code copied.'); }
    catch (error) { status('Select and copy the group code above.'); }
  });
  const recordTabs = { history: 'recordsHistory', stats: 'recordsStats', champions: 'recordsChampionStats' };
  Object.keys(recordTabs).forEach(tab => element(tab + 'Tab').addEventListener('click', () => {
    Object.keys(recordTabs).forEach(name => { element(name + 'Tab').setAttribute('aria-selected', String(name === tab)); element(recordTabs[name]).hidden = name !== tab; });
  }));
  function showGameForm(game) {
    editingGameId = game ? game.id : null;
    element('recordGameForm').reset();
    element('recordPlayers').innerHTML = '';
    element('addRecordPlayer').disabled = false;
    element('gameFormKicker').textContent = game ? 'EDIT MATCH' : 'NEW MATCH';
    element('gameFormTitle').textContent = game ? 'Edit game' : 'Record a game';
    if (game) {
      element('recordGameForm').elements.winner.value = game.winner;
      element('recordGameForm').elements.winType.value = game.winType;
      game.players.forEach(player => addPlayer(player.team, player));
    } else {
      addPlayer('blue');
      addPlayer('orange');
    }
    selectView('form');
  }
  element('showGameForm').addEventListener('click', () => showGameForm(null));
  element('recordsHistory').addEventListener('click', event => {
    const button = event.target.closest('[data-edit-game]');
    if (!button) return;
    const game = group.games.find(item => item.id === button.dataset.editGame);
    if (game) showGameForm(game);
  });
  element('cancelGame').addEventListener('click', () => selectView('group'));
  element('addRecordPlayer').addEventListener('click', () => addPlayer('blue'));
  element('recordGameForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const players = Array.from(element('recordPlayers').children).map(row => ({ name: normalizeName(row.querySelector('[name=player]').value), champion: row.querySelector('[name=champion]').value, team: row.querySelector('[name=team]').value }));
    if (players.length < 2 || !players.some(player => player.team === 'blue') || !players.some(player => player.team === 'orange') || players.some(player => !player.name || player.name.length > 30) || new Set(players.map(player => player.name.toLowerCase())).size !== players.length || new Set(players.map(player => player.champion)).size !== players.length) {
      status('Add unique players and champions on both teams.', true);
      return;
    }
    const button = form.querySelector('[type=submit]');
    button.disabled = true;
    status('Saving game...');
    try {
      const path = '/api/groups/' + encodeURIComponent(group.code) + '/games' + (editingGameId !== null ? '/' + encodeURIComponent(editingGameId) : '');
      const saved = await request(path, { method: editingGameId !== null ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ winner: form.elements.winner.value, winType: form.elements.winType.value, players }) });
      if (editingGameId !== null) group.games = group.games.map(game => game.id === editingGameId ? saved : game);
      else group.games.unshift(saved);
      renderGroup();
      selectView('group');
      await openGroup(group.code);
    } catch (error) { status(error.message, true); }
    button.disabled = false;
  });
})();