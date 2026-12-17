window.GoA = window.GoA || {};

(function () {
  const element = id => document.getElementById(id);
  const escape = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  const winLabels = { kills: 'Kills', push: 'Push', 'end-game-push': 'End game push' };
  let group = null;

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

  async function openGroup(code) {
    status('Loading group...');
    try {
      group = await request('/api/groups/' + encodeURIComponent(code.toUpperCase()));
      try { localStorage.setItem('goa_record_group', group.code); } catch (error) {}
      element('recordsCode').textContent = group.code;
      element('groupCodeInput').value = group.code;
      renderGroup();
      selectView('group');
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
        return '<article class="records-match"><div class="records-match-meta"><span>' + escape(winLabels[game.winType] || game.winType) + ' victory</span><time>' + escape(new Date(game.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })) + '</time></div><div class="records-match-teams">' + teams + '</div></article>';
      }).join('');
    }

    const players = new Map();
    group.games.forEach(game => game.players.forEach(player => {
      const key = player.name.trim().toLowerCase();
      if (!players.has(key)) players.set(key, { name: player.name, games: 0, wins: 0, champions: new Map() });
      const stats = players.get(key);
      const won = player.team === game.winner;
      stats.games++;
      if (won) stats.wins++;
      if (!stats.champions.has(player.champion)) stats.champions.set(player.champion, { games: 0, wins: 0 });
      const champion = stats.champions.get(player.champion);
      champion.games++;
      if (won) champion.wins++;
    }));
    element('recordPlayerNames').innerHTML = Array.from(players.values()).sort((first, second) => first.name.localeCompare(second.name)).map(player => '<option value="' + escape(player.name) + '"></option>').join('');
    const percentage = (wins, games) => Math.round(wins / games * 100) + '%';
    element('recordsStats').innerHTML = players.size ? '<div class="records-list-heading"><span>PLAYER STANDINGS</span><span>WIN RATE</span></div>' + Array.from(players.values()).sort((first, second) => second.wins / second.games - first.wins / first.games || first.name.localeCompare(second.name)).map(player => '<details class="records-stat"><summary><span><strong>' + escape(player.name) + '</strong><small>' + player.wins + ' wins / ' + player.games + ' games</small></span><b>' + percentage(player.wins, player.games) + '</b></summary><div class="records-champion-stats">' + Array.from(player.champions.entries()).sort((first, second) => second[1].games - first[1].games || championName(first[0]).localeCompare(championName(second[0]))).map(([id, champion]) => '<div><img src="' + escape(GoA.charIconPath(id)) + '" alt=""><span>' + escape(championName(id)) + '<small>' + champion.wins + ' wins / ' + champion.games + ' games</small></span><b>' + percentage(champion.wins, champion.games) + '</b></div>').join('') + '</div></details>').join('') : '<div class="records-empty"><h3>No player stats yet</h3><p>Record a game to see standings.</p></div>';
  }

  function addPlayer(team) {
    const rows = element('recordPlayers');
    if (rows.children.length >= 10) return;
    const row = document.createElement('div');
    row.className = 'records-player-row';
    row.innerHTML = '<label>Player<input type="text" name="player" maxlength="30" list="recordPlayerNames" placeholder="Player name" required></label><label>Champion<select name="champion" required><option value="">Select champion</option>' + GoA.CHARACTERS.map(champion => '<option value="' + escape(champion.id) + '">' + escape(champion.name) + '</option>').join('') + '</select></label><label>Team<select name="team"><option value="blue">Blue</option><option value="orange">Orange</option></select></label><button class="records-remove" type="button" title="Remove player" aria-label="Remove player">×</button>';
    row.querySelector('[name=team]').value = team || 'blue';
    row.querySelector('button').addEventListener('click', () => { row.remove(); element('addRecordPlayer').disabled = false; });
    rows.appendChild(row);
    element('addRecordPlayer').disabled = rows.children.length >= 10;
  }

  element('btnRecords').addEventListener('click', () => {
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
    button.disabled = true;
    status('Creating group...');
    try {
      const code = element('createGroupCodeInput').value.trim().toUpperCase();
      const created = await request('/api/groups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(code ? { code } : {}),
      });
      group = { code: created.code, games: [] };
      try { localStorage.setItem('goa_record_group', group.code); } catch (error) {}
      element('recordsCode').textContent = group.code;
      element('groupCodeInput').value = group.code;
      renderGroup();
      selectView('group');
    } catch (error) { status(error.message, true); }
    button.disabled = false;
  });
  element('createGroupCodeInput').addEventListener('input', event => {
    event.currentTarget.value = event.currentTarget.value.toUpperCase();
  });
  element('joinGroupForm').addEventListener('submit', event => { event.preventDefault(); openGroup(element('groupCodeInput').value.trim()); });
  element('changeGroup').addEventListener('click', () => selectView('entry'));
  element('refreshRecords').addEventListener('click', () => openGroup(group.code));
  element('copyGroupCode').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(group.code); status('Group code copied.'); }
    catch (error) { status('Select and copy the group code above.'); }
  });
  ['history', 'stats'].forEach(tab => element(tab + 'Tab').addEventListener('click', () => {
    ['history', 'stats'].forEach(name => { element(name + 'Tab').setAttribute('aria-selected', String(name === tab)); element(name === 'history' ? 'recordsHistory' : 'recordsStats').hidden = name !== tab; });
  }));
  element('showGameForm').addEventListener('click', () => {
    element('recordGameForm').reset();
    element('recordPlayers').innerHTML = '';
    addPlayer('blue');
    addPlayer('orange');
    selectView('form');
  });
  element('cancelGame').addEventListener('click', () => selectView('group'));
  element('addRecordPlayer').addEventListener('click', () => addPlayer('blue'));
  element('recordGameForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const players = Array.from(element('recordPlayers').children).map(row => ({ name: row.querySelector('[name=player]').value.trim(), champion: row.querySelector('[name=champion]').value, team: row.querySelector('[name=team]').value }));
    if (players.length < 2 || !players.some(player => player.team === 'blue') || !players.some(player => player.team === 'orange') || players.some(player => !player.name) || new Set(players.map(player => player.name.toLowerCase())).size !== players.length || new Set(players.map(player => player.champion)).size !== players.length) {
      status('Add unique players and champions on both teams.', true);
      return;
    }
    const button = form.querySelector('[type=submit]');
    button.disabled = true;
    status('Saving game...');
    try {
      const saved = await request('/api/groups/' + encodeURIComponent(group.code) + '/games', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ winner: form.elements.winner.value, winType: form.elements.winType.value, players }) });
      group.games.unshift(saved);
      renderGroup();
      selectView('group');
      await openGroup(group.code);
    } catch (error) { status(error.message, true); }
    button.disabled = false;
  });
})();