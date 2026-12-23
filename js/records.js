window.GoA = window.GoA || {};

(function () {
  const element = id => document.getElementById(id);
  const escape = value => String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  const normalizeName = value => value.replace(/\s+/g, '').replace(/^./u, first => first.toUpperCase());
  const winLabels = { kills: 'Kills', push: 'Push', 'end-game-push': 'End game push' };
  let group = null;
  let editingGameId = null;
  let dashboardPlayer = null;
  let dashboardSeason = null;
  let dashboardTeammateSort = 'games';
  let dashboardView = 'overview';
  let periodSeasonChoice = null;
  let activeRecordTab = 'home';
  let activeChampionId = null;
  let championHistoryEntry = false;
  let championCardCatalogPromise = null;
  let championPageRequestId = 0;
  let visibleChampionCards = [];
  const historyPageSize = 20;
  let historyLimit = historyPageSize;
  let eloChanges = new Map();
  let placementGameNumbers = new Map();
  const dashboardViews = [['overview', 'Overview'], ['champions', 'Champions'], ['players', 'Players'], ['trends', 'Trends'], ['challenges', 'Challenges']];
  const dashboardAccents = { blue: '#60a5fa', teal: '#2dd4bf', violet: '#a78bfa', red: '#fb7185', gold: '#fbbf24' };
  const dashboardLineupSlots = [['main', 'Main'], ['backup', 'Backup'], ['learning', 'Learning']];
  const celebrationClaims = new Map();
  let pendingRequest = null;
  let applyingRoute = false;
  let formOrigin = null;
  let highlightGameId = null;
  let draftBaseline = '';
  let draftReady = false;
  let undoDeletedGame = null;
  const memberStorageKey = 'goa_record_member';
  const storage = {
    get: key => { try { return localStorage.getItem(key); } catch (error) { return null; } },
    set: (key, value) => { try { localStorage.setItem(key, value); } catch (error) {} },
    remove: key => { try { localStorage.removeItem(key); } catch (error) {} },
  };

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
    if (view === 'entry') {
      element('dashboardCelebrations').replaceChildren();
      element('playerStatsSort').value = 'elo';
      const hasName = !!normalizeName(GoA.getPlayerName());
      element('joinGroup').textContent = hasName ? 'Open group' : 'View as spectator';
      element('spectateGroup').hidden = !hasName;
      element('createGroupOption').hidden = !hasName;
      element('recordsNameHint').hidden = hasName;
    }
    element('recordsEntry').hidden = view !== 'entry';
    element('recordsGroup').hidden = view !== 'group';
    const gameForm = element('gameFormSection');
    gameForm.hidden = view !== 'form';
    const feedback = element('recordsStatus');
    if (view === 'form') element('recordSaveBar').append(feedback);
    else if (feedback.previousElementSibling !== gameForm) gameForm.after(feedback);
    status('');
    if (view === 'group') checkDashboardCelebrations();
    syncUrl();
  }

  function routeUrl() {
    if (element('records').hidden) return window.location.pathname;
    const params = new URLSearchParams();
    // The group code stays out of the address bar; routes resolve it from the open or last-opened group.
    params.set('records', '');
    if (group && element('recordsEntry').hidden) {
      if (!element('gameFormSection').hidden) {
        params.set('form', editingGameId === null ? 'new' : 'edit');
        if (editingGameId !== null) params.set('game', editingGameId);
      } else {
        params.set('tab', activeRecordTab);
        if (activeRecordTab === 'dashboard') {
          if (dashboardPlayer) params.set('player', dashboardPlayer);
          if (dashboardSeason) params.set('season', dashboardSeason);
        } else if (['history', 'stats', 'champions'].includes(activeRecordTab) && periodSeasonChoice !== null) {
          params.set('season', periodSeasonChoice);
        }
        if (activeChampionId) params.set('champion', activeChampionId);
      }
    }
    return window.location.pathname + '?' + params.toString().replace(/^records=(?=&|$)/, 'records');
  }

  // Mirrors the visible records screen in the address bar so Back/Forward and deep links work.
  function syncUrl(replace = false) {
    if (applyingRoute || element('records').classList.contains('records--shared')) return;
    const url = routeUrl();
    if (url === window.location.pathname + window.location.search) return;
    const state = { records: true, recordsForm: !element('records').hidden && !element('gameFormSection').hidden, recordsChampion: activeChampionId };
    try { window.history[replace ? 'replaceState' : 'pushState'](state, '', url); } catch (error) {}
  }

  function showRecordsScreen() {
    GoA.setStatus('');
    element('landing').style.display = 'none';
    element('records').hidden = false;
  }

  function closeRecordsScreen() {
    element('dashboardCelebrations').replaceChildren();
    element('records').hidden = true;
    element('landing').style.display = 'flex';
  }

  const rosterHas = (names, name) => !!name && (names || []).some(member => playerKey(member) === playerKey(name));

  function creatorToken(code) {
    if (group && group.code === code && group.creatorToken) return group.creatorToken;
    return localStorage.getItem('goa_record_creator_' + code) || '';
  }

  const playerTokenKey = (code, name) => 'goa_record_player_' + code + ':' + normalizeName(name).toLowerCase();
  const playerToken = code => storage.get(playerTokenKey(code, GoA.getPlayerName())) || '';

  function changeHeaders(code) {
    const headers = { 'Content-Type': 'application/json' };
    const token = creatorToken(code);
    const player = playerToken(code);
    if (token) headers['X-Creator-Token'] = token;
    if (player) headers['X-Player-Token'] = player;
    return headers;
  }

  // Links the main-menu name to this browser the first time a member opens the group here.
  async function linkPlayerDevice(loaded) {
    const name = normalizeName(GoA.getPlayerName());
    if (loaded.verifiedPlayer || !rosterHas(loaded.playerNames, name) || rosterHas(loaded.linkedPlayers, name)) return;
    try {
      const linked = await request('/api/groups/' + encodeURIComponent(loaded.code) + '/player-token', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
      });
      if (typeof linked.playerToken !== 'string' || typeof linked.name !== 'string') return;
      storage.set(playerTokenKey(loaded.code, name), linked.playerToken);
      if (storage.get(playerTokenKey(loaded.code, name)) !== linked.playerToken) return;
      loaded.verifiedPlayer = linked.name;
      loaded.linkedPlayers = [...(loaded.linkedPlayers || []), linked.name];
    } catch (error) {}
  }

  function resetHistoryFilters() {
    element('historyPlayerFilter').value = '';
    element('historyChampionFilter').value = '';
    element('historyWinTypeFilter').value = '';
    element('historyWinnerFilter').value = '';
    element('historyTeamSizeFilter').value = '';
    element('historyWithFilter').value = '';
    historyLimit = historyPageSize;
  }

  async function openGroup(code, playerName, spectator = false, options = {}) {
    status(options.refresh ? '' : 'Loading group...');
    try {
      code = code.toUpperCase();
      let token = '';
      let storageError = false;
      if (!spectator) {
        try { token = creatorToken(code); }
        catch (error) { storageError = true; }
      }
      if (pendingRequest && pendingRequest.code !== code) pendingRequest = null;
      const query = spectator ? (pendingRequest ? '?requester=' + encodeURIComponent(pendingRequest.name) : '') : '?name=' + encodeURIComponent(GoA.getPlayerName());
      const devicePlayer = spectator ? '' : playerToken(code);
      const loaded = await request('/api/groups/' + encodeURIComponent(code) + query, {
        headers: { ...(token ? { 'X-Creator-Token': token } : {}), ...(devicePlayer ? { 'X-Player-Token': devicePlayer } : {}) },
      });
      if (playerName) {
        const roster = await request('/api/groups/' + encodeURIComponent(loaded.code) + '/players', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: playerName }),
        });
        loaded.playerNames = roster.playerNames;
        if (roster.requested) {
          pendingRequest = { code: loaded.code, name: playerName };
          spectator = true;
        } else pendingRequest = null;
      } else if (pendingRequest && pendingRequest.code === loaded.code &&
          (loaded.playerNames || []).some(name => name.toLowerCase() === pendingRequest.name.toLowerCase())) {
        // Approved while spectating: reopen as a full member.
        const approvedName = pendingRequest.name;
        pendingRequest = null;
        return openGroup(code, approvedName, false);
      } else if (pendingRequest && !loaded.pendingRequest) pendingRequest = null;
      if (options.expectMember && !rosterHas(loaded.playerNames, GoA.getPlayerName())) {
        storage.remove(memberStorageKey);
        status('Your name is not on this group\'s player list. Open the group to join it again.', true);
        return false;
      }
      if (!group || group.code !== loaded.code) {
        resetHistoryFilters();
        dashboardPlayer = null;
        dashboardSeason = null;
        periodSeasonChoice = null;
        hideUndo();
      }
      if (!spectator) await linkPlayerDevice(loaded);
      group = { ...loaded, playerNames: loaded.playerNames || [], deletedGames: loaded.deletedGames || [], creatorToken: token, spectator, isCreator: !spectator && loaded.isCreator };
      storage.set('goa_record_group', group.code);
      if (!spectator) storage.set(memberStorageKey, group.code);
      else if (storage.get(memberStorageKey) === group.code) storage.remove(memberStorageKey);
      element('recordsCode').textContent = group.code;
      element('groupCodeInput').value = group.code;
      renderGroup();
      if (!options.refresh) selectView('group');
      if (storageError) status('Creator access could not be read from this browser.', true);
      return true;
    } catch (error) { status(error.message, true); return false; }
  }

  function championName(id) {
    const champion = GoA.charData(id);
    return champion ? champion.name : id;
  }

  function championPageLink(id) {
    const champion = GoA.charData(id);
    if (!champion) return escape(id);
    return '<a class="records-match-link records-champion-page-link" data-champion-page="' + escape(id) +
      '" href="#recordsChampionPage" title="View ' + escape(champion.name) + ' artwork and cards">' +
      escape(champion.name) + '</a>';
  }

  // Face position (x%, y%) in each champion's avatars_full art, so banners crop to the face
  const championFaces = {
    arien: [56, 38], bain: [41, 32], brogan: [47, 29], brynn: [68, 30], cutter: [59, 42], dodger: [51, 40],
    emmit: [50, 34], garrus: [57, 35], gydion: [59, 34], hanu: [53, 40], ignatia: [54, 35], min: [58, 33],
    misa: [64, 36], mortimer: [44, 32], mrak: [45, 40], nebkher: [67, 43], razzle: [78, 38], rowenna: [43, 34],
    sabina: [54, 39], silverarrow: [43, 34], snorri: [56, 39], swift: [57, 37], takahide: [64, 28], tali: [37, 40],
    tigerclaw: [17, 29], trinkets: [22, 38], ursafar: [46, 43], wasp: [43, 42], whisper: [42, 36], widget: [40, 46],
    wuk: [59, 35], xargatha: [62, 38]
  };

  function championBanner(id) {
    const face = championFaces[id] || [50, 35];
    return ' style="--champion-banner:url(\'' + escape(GoA.charAvatarPath(id)) + '\');--champion-face:' + face[0] + '% ' + face[1] + '%"';
  }

  function localDateValue() {
    const date = new Date();
    return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
  }

  function gameDateValue(createdAt) {
    const date = new Date(createdAt);
    return Number.isNaN(date.getTime()) ? localDateValue() : date.toISOString().slice(0, 10);
  }

  const gameIdOrder = (first, second) => first.id < second.id ? -1 : first.id > second.id ? 1 : 0;

  function compareGameOrder(first, second) {
    const firstDate = new Date(first.createdAt);
    const secondDate = new Date(second.createdAt);
    const timestampOrder = firstDate - secondDate;
    if (first.dayNumber == null && second.dayNumber == null) return timestampOrder;
    if (firstDate.toISOString().slice(0, 10) !== secondDate.toISOString().slice(0, 10)) return timestampOrder;
    return (first.dayNumber ?? Infinity) - (second.dayNumber ?? Infinity) || timestampOrder || gameIdOrder(first, second);
  }

  const newestFirst = (first, second) => compareGameOrder(second, first);

  function dayGameLabel(number) {
    const suffix = number % 100 >= 11 && number % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[number % 10] || 'th');
    return number + suffix + ' game of the day';
  }

  function matchPlayer(game, player) {
    const change = eloChanges.get(game.id)?.get(playerKey(player.name));
    const placementGame = change == null ? placementGameNumbers.get(game.id)?.get(playerKey(player.name)) : null;
    return '<span class="records-match-player"><img src="' + escape(GoA.charIconPath(player.champion)) + '" alt=""><span>' +
      dashboardLink(player.name, game.season ?? 1) +
      (change == null ? '' : ' <span class="records-match-elo ' + (change > 0 ? 'up' : 'down') + '" title="Elo change">' + signed(change) + '</span>') +
      '<small>' + championPageLink(player.champion) + '</small>' +
      (placementGame == null ? '' : '<small class="records-match-placement">Placement game ' + placementGame + '/' + placementGames + '</small>') +
      '</span></span>';
  }

  function dashboardLink(name, season) {
    return '<button type="button" class="records-match-link" data-view-dashboard="' + escape(playerKey(name)) +
      '" data-dashboard-season="' + season + '" title="Open dashboard for ' + escape(name) + '">' + escape(name) + '</button>';
  }

  // Lightning-bolt divider points (x%, y%) between slices, ordered top to bottom
  function boltPoints(center, count) {
    const lean = count > 2 ? 5 : 8;
    return [[center + lean, 0], [center - lean * .2, 50], [center + lean * .25, 53], [center - lean, 100]];
  }

  function matchTeamArt(players) {
    const count = players.length;
    if (!count) return '';
    const bolts = Array.from({ length: count - 1 }, (_, index) => boltPoints((index + 1) * 100 / count, count));
    const point = ([x, y]) => x.toFixed(2) + '% ' + y + '%';
    const slices = players.map((player, index) => {
      const left = index ? bolts[index - 1] : [[0, 0], [0, 100]];
      const right = index < count - 1 ? bolts[index] : [[100, 0], [100, 100]];
      // Each slice spans only its own bounding box so the face can be centered within it
      const minX = Math.min(...left.map(([x]) => x));
      const width = Math.max(...right.map(([x]) => x)) - minX;
      const shape = left.concat(right.slice().reverse()).map(([x, y]) => point([(x - minX) * 100 / width, y])).join(',');
      const face = championFaces[player.champion] || [50, 35];
      const zoom = Math.min(2.4, Math.max(1.2, 50 / Math.min(face[0], 100 - face[0])));
      return '<span style="left:' + minX.toFixed(2) + '%;width:' + width.toFixed(2) + '%;clip-path:polygon(' + shape + ')"><img src="' + escape(GoA.charAvatarPath(player.champion)) +
        '" alt="" loading="lazy" style="--zoom:' + zoom.toFixed(2) + ';--face-x:' + face[0] / 100 + ';--face-y:' + face[1] / 100 + '"></span>';
    }).join('');
    const lines = bolts.map(bolt => '<polyline points="' + bolt.map(([x, y]) => x.toFixed(2) + ',' + y).join(' ') + '" vector-effect="non-scaling-stroke"/>').join('');
    return '<div class="records-match-art" aria-hidden="true">' + slices +
      (lines ? '<svg viewBox="0 0 100 100" preserveAspectRatio="none">' + lines + '</svg>' : '') + '</div>';
  }

  const lineupPageSize = 3;
  const lineupInterval = 3000;
  const reducedLineupMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const lineupTimers = new WeakMap();
  const lineupObserver = new IntersectionObserver(entries => {
    for (const { target: card, isIntersecting } of entries) {
      stopLineupTimer(card);
      const controls = card.querySelector('[data-lineup-playing]');
      if (!isIntersecting || !controls || !card.isConnected) continue;
      lineupTimers.set(card, setInterval(() => {
        if (!document.hidden && !card.querySelector('.records-match-players:focus-within')) {
          advanceMatchLineup(card, controls);
        }
      }, lineupInterval));
    }
  });

  function matchCard(game, idAttribute = 'data-game-id', groupedByDay = false) {
    let pageCount = 1;
    const teams = ['blue', 'orange'].map(team => {
      const isWinner = game.winner === team;
      const players = game.players.filter(player => player.team === team);
      const teamPages = Math.ceil(players.length / lineupPageSize);
      pageCount = Math.max(pageCount, teamPages);
      const paged = teamPages > 1;
      const lineup = paged ? Array.from({ length: teamPages }, (_, index) => {
        const page = players.slice(index * lineupPageSize, (index + 1) * lineupPageSize);
        return '<div class="records-match-player-page records-match-players--split' + (index === 0 ? ' current' : '') + '" style="--players:' + page.length + '">' +
          matchTeamArt(page) + page.map(player => matchPlayer(game, player)).join('') + '</div>';
      }).join('') : players.map(player => matchPlayer(game, player)).join('');
      return '<div class="records-match-team ' + team + (isWinner ? ' winner' : '') + (paged ? ' records-match-team--paged' : '') + '">' + (paged ? '' : matchTeamArt(players)) +
        '<strong>' + (team === 'blue' ? 'Blue' : 'Orange') +
        (isWinner ? '<span class="records-match-winner">Winner</span>' : '') + '</strong><div class="records-match-players' + (players.length && !paged ? ' records-match-players--split" style="--players:' + players.length : '') + '">' +
        lineup +
        '</div></div>';
    }).join('');
    const autoplay = !reducedLineupMotion.matches;
    const lineupControls = pageCount > 1
      ? '<div class="records-lineup-controls" role="group" aria-label="Match lineup" data-lineup-count="' + pageCount + '"' + (autoplay ? ' data-lineup-playing' : '') + '>' +
        '<button type="button" class="btn btn-sm btn-ghost" data-toggle-lineup>' + (autoplay ? 'Pause rotation' : 'Play rotation') + '</button>' +
        '<span class="records-lineup-status" aria-live="' + (autoplay ? 'off' : 'polite') + '">Lineup 1 of ' + pageCount + '</span>' +
        '<button type="button" class="btn btn-sm btn-ghost" data-next-lineup>Next lineup</button></div>'
      : '';
    const date = new Date(game.createdAt);
    const dateLabel = date.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
    const dayLabel = game.dayNumber == null ? '' : dayGameLabel(game.dayNumber);
    const dateText = groupedByDay ? dayLabel : dateLabel + (dayLabel ? ' · ' + dayLabel : '');
    return '<article class="records-match' + (game.id === highlightGameId ? ' records-match--highlight' : '') + '" ' + idAttribute + '="' + escape(game.id) + '" tabindex="-1"><div class="records-match-meta"><span>' + escape(winLabels[game.winType] || game.winType) + ' victory</span>' + (dateText ? '<time datetime="' + escape(game.createdAt) + '">' + escape(dateText) + '</time>' : '') +
      '<span class="records-match-attribution">Recorded by ' + escape(game.recordedBy || 'unknown') + '</span>' +
      (group.spectator ? '' : '<div class="records-match-actions"><button type="button" class="btn btn-sm btn-ghost" data-copy-game="' + escape(game.id) + '">Copy game</button>' +
        (archivedGame(game) ? '' : '<button type="button" class="btn btn-sm btn-ghost" data-edit-game="' + escape(game.id) + '">Edit game</button>') +
        '</div>') + '</div><div class="records-match-teams">' + teams + '</div>' + lineupControls + '</article>';
  }

  function advanceMatchLineup(card, controls) {
    const count = Number(controls.dataset.lineupCount);
    const next = (Number(controls.dataset.lineupIndex || 0) + 1) % count;
    controls.dataset.lineupIndex = next;
    card.querySelectorAll('.records-match-team--paged').forEach(team => {
      const pages = team.querySelectorAll('.records-match-player-page');
      pages.forEach((page, index) => page.classList.toggle('current', index === next % pages.length));
    });
    controls.querySelector('.records-lineup-status').textContent = 'Lineup ' + (next + 1) + ' of ' + count;
  }

  function stopLineupTimer(card) {
    clearInterval(lineupTimers.get(card));
    lineupTimers.delete(card);
  }

  function updateLineupObservation(card, playing) {
    if (playing) lineupObserver.observe(card);
    else {
      lineupObserver.unobserve(card);
      stopLineupTimer(card);
    }
  }

  function renderMatchList(container, html) {
    container.querySelectorAll('[data-lineup-playing]').forEach(controls => updateLineupObservation(controls.closest('.records-match'), false));
    container.innerHTML = html;
    container.querySelectorAll('[data-lineup-playing]').forEach(controls => updateLineupObservation(controls.closest('.records-match'), true));
  }

  function handleMatchLineup(event) {
    const button = event.target.closest('[data-next-lineup], [data-toggle-lineup]');
    if (!button) return;
    const controls = button.closest('.records-lineup-controls');
    const card = controls.closest('.records-match');
    const next = button.hasAttribute('data-next-lineup');
    const playing = !next && !controls.hasAttribute('data-lineup-playing');
    controls.toggleAttribute('data-lineup-playing', playing);
    controls.querySelector('[data-toggle-lineup]').textContent = playing ? 'Pause rotation' : 'Play rotation';
    controls.querySelector('.records-lineup-status').setAttribute('aria-live', playing ? 'off' : 'polite');
    updateLineupObservation(card, playing);
    if (next) advanceMatchLineup(card, controls);
  }

  function renderHomeRecent(games) {
    renderMatchList(element('recordsHomeRecent'), games.length
      ? '<div class="records-list-heading"><span>LAST ' + Math.min(3, games.length) + ' MATCHES</span><button type="button" class="records-view-all" data-view-history>View all matches →</button></div>' + games.slice(0, 3).map(game => matchCard(game, 'data-home-game')).join('')
      : '<div class="records-empty"><h3>No games recorded yet</h3><p>Your group\'s latest matches will appear here.</p></div>');
  }

  function historyFilterValues() {
    const playerQuery = element('historyPlayerFilter').value.trim().toLowerCase();
    const withFilter = playerQuery ? element('historyWithFilter').value : '';
    return {
      playerQuery, withFilter,
      champion: element('historyChampionFilter').value,
      teamSize: element('historyTeamSizeFilter').value,
      winType: element('historyWinTypeFilter').value,
      winner: element('historyWinnerFilter').value,
    };
  }

  const teamSize = game => Math.max(...['blue', 'orange'].map(team => game.players.filter(player => player.team === team).length));

  function matchesHistoryFilters(game, filters) {
    if (filters.champion && !game.players.some(player => player.champion === filters.champion)) return false;
    if (filters.winType && game.winType !== filters.winType) return false;
    if (filters.winner && game.winner !== filters.winner) return false;
    if (filters.teamSize && Math.min(teamSize(game), 3) !== Number(filters.teamSize)) return false;
    if (!filters.playerQuery) return true;
    const matching = game.players.filter(player => player.name.toLowerCase().includes(filters.playerQuery));
    if (!filters.withFilter) return matching.length > 0;
    const [relation, otherKey] = filters.withFilter.split(':');
    const other = game.players.find(player => playerKey(player.name) === otherKey);
    return !!other && matching.some(player => playerKey(player.name) !== otherKey && (player.team === other.team) === (relation === 'with'));
  }

  function renderHistoryWithOptions() {
    const select = element('historyWithFilter');
    const previous = select.value;
    const names = new Map();
    group.games.forEach(game => game.players.forEach(player => {
      const key = playerKey(player.name);
      if (!names.has(key)) names.set(key, player.name);
    }));
    const sorted = Array.from(names.entries()).sort((first, second) => first[1].localeCompare(second[1]));
    select.innerHTML = '<option value="">Anyone</option>' + [['with', 'Teammate', 'With '], ['against', 'Opponent', 'Against ']].map(([relation, label, prefix]) =>
      '<optgroup label="' + label + '">' + sorted.map(([key, name]) => '<option value="' + relation + ':' + escape(key) + '">' + escape(prefix + name) + '</option>').join('') + '</optgroup>').join('');
    select.value = Array.from(select.options).some(option => option.value === previous) ? previous : '';
    select.disabled = !element('historyPlayerFilter').value.trim();
  }

  function renderHistory() {
    if (!group) return;
    const results = element('recordsHistoryResults');
    renderHomeRecent(group.games.slice().sort(newestFirst));
    renderHistoryWithOptions();
    const filters = historyFilterValues();
    const activeCount = ['playerQuery', 'withFilter', 'champion', 'teamSize', 'winType', 'winner'].filter(key => filters[key]).length;
    element('clearHistoryFilters').disabled = !activeCount;
    element('historyFilters').hidden = !group.games.length;
    updateFiltersToggle();
    if (!group.games.length) {
      renderMatchList(results, '<div class="records-empty"><h3>No games recorded yet</h3><p>Your group\'s matches will appear here.</p></div>');
      return;
    }
    const games = periodGames();
    if (!games.length) {
      renderMatchList(results, '<div class="records-empty"><h3>No games in this period</h3><p>Try another season or time range.</p></div>');
      return;
    }
    const filteredGames = games.filter(game => matchesHistoryFilters(game, filters));
    if (!filteredGames.length) {
      renderMatchList(results, '<div class="records-empty"><h3>No matching games</h3><p>Try changing or clearing the filters.</p></div>');
      return;
    }
    const shown = filteredGames.slice(0, historyLimit);
    const dayCounts = new Map();
    filteredGames.forEach(game => {
      const day = gameDateValue(game.createdAt);
      dayCounts.set(day, (dayCounts.get(day) || 0) + 1);
    });
    let html = '<div class="records-list-heading"><span>RECENT MATCHES</span><span class="records-count">Showing ' + shown.length + ' of ' + filteredGames.length + '</span></div>';
    let currentDay = null;
    shown.forEach(game => {
      const day = gameDateValue(game.createdAt);
      if (day !== currentDay) {
        if (currentDay) html += '</section>';
        currentDay = day;
        const label = new Date(day + 'T00:00:00Z').toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
        html += '<section class="records-history-day"><h3 class="records-day-heading"><time datetime="' + day + '">' + escape(label) + '</time> · ' + gameCount(dayCounts.get(day)) + '</h3>';
      }
      html += matchCard(game, 'data-game-id', true);
    });
    html += '</section>';
    if (filteredGames.length > shown.length) {
      html += '<button type="button" class="btn btn-sm btn-secondary records-show-more" data-show-more-history>Show more (' + (filteredGames.length - shown.length) + ' left)</button>';
    }
    renderMatchList(results, html);
  }

  const playerKey = name => name.replace(/\s+/g, '').toLowerCase();
  const gameCount = count => count + (count === 1 ? ' game' : ' games');
  const winCount = count => count + (count === 1 ? ' win' : ' wins');
  const winRate = (wins, games) => Math.round(wins / games * 100) + '%';
  const currentSeason = () => group.currentSeason ?? 1;
  const seasonGames = season => group.games.filter(game => (game.season ?? 1) === season);
  const archivedGame = game => (game.season ?? 1) < currentSeason();
  const placementEloByWins = [890, 950, 1050, 1100];
  const placementGames = placementEloByWins.length - 1;
  const startingRating = () => ({ score: 1000, games: 0, placementWins: 0, history: [] });
  const isPlaced = rating => rating.games >= placementGames;

  function calculateRatings(games, beforeGame) {
    const ratings = new Map();
    const ratingFor = name => {
      const key = playerKey(name);
      if (!ratings.has(key)) ratings.set(key, startingRating());
      return ratings.get(key);
    };
    const ordered = games.slice().sort((first, second) => compareGameOrder(first, second) || gameIdOrder(first, second));
    ordered.forEach(game => {
      const teams = { blue: [], orange: [] };
      game.players.forEach(player => teams[player.team].push(ratingFor(player.name)));
      if (beforeGame) beforeGame(game, teams);
      const average = team => teams[team].reduce((total, rating) => total + rating.score, 0) / teams[team].length;
      const blueExpected = 1 / (1 + Math.pow(10, (average('orange') - average('blue')) / 400));
      const amount = 86 * (game.winner === 'blue' ? 1 - blueExpected : blueExpected);
      ['blue', 'orange'].forEach(team => teams[team].forEach(rating => {
        const won = team === game.winner;
        const wasPlaced = isPlaced(rating);
        rating.games++;
        if (!wasPlaced) {
          if (won) rating.placementWins++;
          if (isPlaced(rating)) {
            rating.score = placementEloByWins[rating.placementWins];
            rating.history.push({ id: game.id, score: rating.score, change: null });
          }
          return;
        }
        const previousChange = rating.history[rating.history.length - 1].change;
        const lossMultiplier = previousChange === null || previousChange > 0 ? 0.75 : 1;
        const change = won ? Math.max(1, Math.round(amount)) : -Math.max(1, Math.round(amount * lossMultiplier));
        rating.score += change;
        rating.history.push({ id: game.id, score: rating.score, change });
      }));
    });
    return ratings;
  }

  function ratingLabel(rating) {
    return rating && isPlaced(rating) ? 'Elo ' + rating.score : 'Placement ' + (rating?.games ?? 0) + '/' + placementGames;
  }

  function leagueFor(rating) {
    return isPlaced(rating) ? leagueForScore(rating.score) : 'unranked';
  }

  function leagueForScore(score) {
    if (score < 800) return 'wood';
    if (score < 900) return 'iron';
    if (score < 1000) return 'bronze';
    if (score < 1100) return 'silver';
    if (score < 1200) return 'gold';
    if (score < 1300) return 'emerald';
    if (score < 1400) return 'diamond';
    return 'master';
  }

  const leagueName = league => league.charAt(0).toUpperCase() + league.slice(1);
  const signed = value => (value > 0 ? '+' : value < 0 ? '−' : '±') + Math.abs(value);

  function leagueBadge(league, decorative = false) {
    return '<span class="records-league-badge records-league-badge--' + league + '"' +
      (decorative ? ' aria-hidden="true"' : ' role="img" aria-label="' + leagueName(league) + ' badge"') + '></span>';
  }

  function eloChart(scores) {
    const width = 400, height = 160, padX = 6, padY = 14;
    let min = Math.min(...scores), max = Math.max(...scores);
    if (max - min < 100) { const middle = (min + max) / 2; min = middle - 50; max = middle + 50; }
    min -= 20; max += 20;
    const x = index => padX + (scores.length === 1 ? (width - padX * 2) / 2 : index * (width - padX * 2) / (scores.length - 1));
    const y = score => padY + (max - score) * (height - padY * 2) / (max - min);
    const boundaryScores = [800, 900, 1000, 1100, 1200, 1300, 1400].filter(score => score > min && score < max);
    const boundary = (score, markup) => '<g class="records-elo-boundary records-league--' + leagueForScore(score) + '">' + markup + '</g>';
    const boundaryLines = boundaryScores.map(score => boundary(score, '<line x1="0" x2="' + width + '" y1="' + y(score).toFixed(1) + '" y2="' + y(score).toFixed(1) + '"></line>')).join('');
    const boundaryLabels = boundaryScores.map(score => boundary(score, '<text x="' + (width - 4) + '" y="' + (y(score) - 4).toFixed(1) + '" text-anchor="end">' + leagueName(leagueForScore(score)) + ' ' + score + '</text>')).join('');
    const peak = scores.lastIndexOf(Math.max(...scores));
    const last = scores.length - 1;
    const description = last ? 'Elo rating over ' + gameCount(last) + ', from ' + scores[0] + ' to ' + scores[last] + ', peak ' + scores[peak] : 'Starting Elo ' + scores[0] + ' after placements';
    return '<svg class="records-elo-chart" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="' + description + '">' + boundaryLines +
      '<polyline class="records-elo-line" points="' + scores.map((score, index) => x(index).toFixed(1) + ',' + y(score).toFixed(1)).join(' ') + '"></polyline>' + boundaryLabels +
      '<circle class="records-elo-peak" cx="' + x(peak).toFixed(1) + '" cy="' + y(scores[peak]).toFixed(1) + '" r="5"></circle>' +
      '<circle class="records-elo-current" cx="' + x(last).toFixed(1) + '" cy="' + y(scores[last]).toFixed(1) + '" r="3.5"></circle></svg>';
  }

  function streakChart(results) {
    const dateLabel = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
    const width = 400, baseline = 70;
    const step = (width - 12) / results.length;
    const barWidth = Math.min(24, step * .8);
    let length = 0, longestWin = 0, longestLoss = 0;
    const bars = results.slice().reverse().map(({ game, won }) => {
      length = won ? Math.max(0, length) + 1 : Math.min(0, length) - 1;
      longestWin = Math.max(longestWin, length);
      longestLoss = Math.max(longestLoss, -length);
      return { length, date: dateLabel.format(new Date(game.createdAt)) };
    });
    const scale = 60 / Math.max(longestWin, longestLoss);
    const summary = 'Longest win streak: ' + longestWin + ' | Longest loss streak: ' + longestLoss;
    return '<p class="records-dashboard-hint">Each bar is one game. Wins go up; losses go down.</p>' +
      '<p class="records-dashboard-hint">' + summary + '</p>' +
      '<svg class="records-elo-chart records-streak-chart" viewBox="0 0 ' + width + ' 140" role="img" aria-label="Streaks from oldest game to newest. ' + summary + '">' +
      '<line x1="0" x2="' + width + '" y1="' + baseline + '" y2="' + baseline + '"></line>' +
      bars.map(({ length, date }, index) => {
        const height = Math.abs(length) * scale;
        const x = 6 + (index + .5) * step - barWidth / 2;
        const label = date + ': ' + (length > 0 ? 'Win' : 'Loss') + ' streak of ' + Math.abs(length);
        return '<rect class="' + (length > 0 ? 'win' : 'loss') + '" x="' + x + '" y="' + (length > 0 ? baseline - height : baseline) +
          '" width="' + barWidth + '" height="' + height + '"><title>' + escape(label) + '</title></rect>';
      }).join('') + '</svg><p class="records-chart-dates records-dashboard-hint"><span>' + escape(bars[0].date) +
      '</span><span>' + escape(bars[bars.length - 1].date) + '</span></p>';
  }

  function heatCell(count, max, kind) {
    const heat = count ? 10 + Math.round(28 * count / max) : 0;
    return '<td class="records-heat-' + kind + '" style="--heat:' + heat + '%">' + count + '</td>';
  }

  function weekdayHeatmap(games) {
    const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const counts = weekdays.map(() => 0);
    games.forEach(game => counts[(new Date(game.createdAt).getUTCDay() + 6) % 7]++);
    const max = Math.max(...counts);
    return '<p class="records-dashboard-hint">Games by recorded weekday. Stronger color means more games.</p>' +
      '<table class="records-heatmap" aria-label="Games played by weekday"><thead><tr>' +
      weekdays.map(day => '<th scope="col">' + day + '</th>').join('') + '</tr></thead><tbody><tr>' +
      counts.map(count => heatCell(count, max, 'activity')).join('') + '</tr></tbody></table>';
  }

  function matchupHeatmap(matchups) {
    if (!matchups.size) return '<p>No opposing champions in this period.</p>';
    const rows = Array.from(matchups, ([id, counts]) => ({ id, name: championName(id), ...counts }));
    rows.sort((a, b) => (b.wins + b.losses) - (a.wins + a.losses) || a.name.localeCompare(b.name));
    const max = Math.max(...rows.map(row => Math.max(row.wins, row.losses)));
    return '<p class="records-dashboard-hint">One result per opposing champion in each game. Stronger color means more wins or losses.</p>' +
      '<table class="records-heatmap records-matchup-heatmap" aria-label="Results against opposing champions">' +
      '<thead><tr><th scope="col">Opponent</th><th scope="col">Wins</th><th scope="col">Losses</th></tr></thead><tbody>' +
      rows.map(row => '<tr><th scope="row">' + championPageLink(row.id) + '</th>' + heatCell(row.wins, max, 'win') +
        heatCell(row.losses, max, 'loss') + '</tr>').join('') + '</tbody></table>';
  }

  function rangeGames(games, range) {
    if (range === 'recent') return games.slice(0, 10);
    if (range === 'month') {
      const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
      return games.filter(game => Date.parse(game.createdAt) >= cutoff);
    }
    return games;
  }

  const dashboardGames = games => rangeGames(games, element('dashboardRange').value);

  function periodSeason() {
    const activeSeason = currentSeason();
    if (periodSeasonChoice !== 'all' && periodSeasonChoice >= activeSeason) periodSeasonChoice = null;
    return periodSeasonChoice ?? activeSeason;
  }

  function renderPeriodFilters() {
    const activeSeason = currentSeason();
    const select = element('recordsPeriodSeason');
    select.innerHTML = Array.from({ length: activeSeason }, (_, index) => {
      const number = activeSeason - index;
      return '<option value="' + number + '">Season ' + number + (index === 0 ? ' (current)' : ' (archived)') + '</option>';
    }).join('') + '<option value="all">All seasons</option>';
    select.value = String(periodSeason());
  }

  function selectedRoles() {
    return Array.from(element('championRoleFilter').querySelectorAll('input:checked'), input => input.value);
  }

  function updateFiltersToggle() {
    if (!group) return;
    const season = periodSeason();
    const archiveNotice = element('recordsArchiveNotice');
    archiveNotice.hidden = !['history', 'stats', 'champions'].includes(activeRecordTab) || !(season < currentSeason());
    archiveNotice.textContent = archiveNotice.hidden ? '' : 'Season ' + season + ' archive · Read-only';
    let count = (season !== currentSeason() ? 1 : 0) + (element('recordsPeriodRange').value !== 'all' ? 1 : 0);
    if (activeRecordTab === 'history') {
      const filters = historyFilterValues();
      count += ['playerQuery', 'withFilter', 'champion', 'teamSize', 'winType', 'winner'].filter(key => filters[key]).length;
    }
    if (activeRecordTab === 'champions' && selectedRoles().length) count++;
    element('toggleRecordsFilters').textContent = 'Filters' + (count ? ' (' + count + ')' : '');
  }

  function periodGames() {
    const season = periodSeason();
    const games = season === 'all' ? group.games.slice() : seasonGames(season);
    return rangeGames(games.sort(newestFirst), element('recordsPeriodRange').value);
  }

  function dashboardSection(title, body, className) {
    return '<details class="records-dashboard-section' + (className ? ' ' + className : '') + '" open><summary><h3>' + title + '</h3></summary>' + body + '</details>';
  }

  function dashboardRows(id, rows, renderRow) {
    const previewSize = 3;
    const preview = rows.slice(0, previewSize).map(renderRow).join('');
    if (rows.length <= previewSize) return preview;
    return preview + '<div id="' + id + '" hidden>' + rows.slice(previewSize).map(renderRow).join('') + '</div>' +
      '<button type="button" class="btn btn-sm btn-ghost records-dashboard-more" aria-controls="' + id + '" aria-expanded="false">Load more</button>';
  }

  const masteryWin = 30;
  const masteryLoss = 15;
  const masteryStreakBonus = 5;
  const masteryStreakBonusMax = 25;
  // Badges and the displayed points stop at the cap; the real total keeps growing so champions can still be ranked.
  const masteryCap = 999;
  const masteryLevels = [[625, 'V'], [375, 'IV'], [250, 'III'], [125, 'II'], [1, 'I']];

  function addMasteryGame(mastery, champion, won, order) {
    const stats = mastery.get(champion) || { points: 0, wins: 0, games: 0, streak: 0, lastPlayed: 0 };
    stats.games++;
    stats.lastPlayed = order;
    if (won) {
      stats.points += masteryWin + Math.min(masteryStreakBonusMax, stats.streak * masteryStreakBonus);
      stats.wins++;
      stats.streak++;
    } else {
      stats.points += masteryLoss;
      stats.streak = 0;
    }
    mastery.set(champion, stats);
  }

  function championMastery(games, player) {
    const mastery = new Map();
    games.map(game => [game, game.players.find(entry => playerKey(entry.name) === player)])
      .filter(([, entry]) => entry)
      .sort(([first], [second]) => compareGameOrder(first, second) || gameIdOrder(first, second))
      .forEach(([game, entry], order) => addMasteryGame(mastery, entry.champion, entry.team === game.winner, order + 1));
    return mastery;
  }

  function compareMastery(first = {}, second = {}) {
    const points = (second.points || 0) - (first.points || 0);
    const wins = (second.wins || 0) - (first.wins || 0);
    const winRate = (second.wins || 0) * (first.games || 0) - (first.wins || 0) * (second.games || 0);
    return points || wins || winRate || (second.lastPlayed || 0) - (first.lastPlayed || 0);
  }

  function masteryPointsLabel(points) {
    if (points > masteryCap) return '<small class="records-mastery-points" title="' + points + ' points">' + masteryCap + '+ points</small>';
    return '<small class="records-mastery-points">' + points + (points === 1 ? ' point' : ' points') + '</small>';
  }

  function masteryRow(id, points, stats) {
    const level = masteryLevels.find(([minimum]) => points >= minimum)?.[1];
    return '<div class="records-stat records-champion-total records-mastery-row records-champion-banner"' + championBanner(id) + '><img src="' + escape(GoA.charIconPath(id)) +
      '" alt=""><span><strong>' + championPageLink(id) + '</strong><small>' + (level ? 'Level ' + level : 'No mastery badge') + '</small>' +
      (stats ? '<small>' + winCount(stats.wins) + ' / ' + gameCount(stats.games) + '</small>' : '') + '</span>' +
      '<span class="records-mastery-display"><span class="records-mastery-badge records-mastery-badge--' + (level || 'unplayed') +
      '" aria-hidden="true"></span>' + masteryPointsLabel(points) + '</span>' +
      (stats ? '<b>' + winRate(stats.wins, stats.games) + '</b>' : '') + '</div>';
  }

  const challengeRoles = ['Tactician', 'Disabler', 'Durable', 'Pusher', 'Sniper', 'Healer', 'Farming', 'Damager', 'Melee', 'Tokens'];
  const challengeWinTypes = { kills: 'executioner', push: 'siege-master', 'end-game-push': 'clutch' };
  const challengeClimbs = [['gold', 1100], ['diamond', 1300], ['master', 1400]];
  const characterBuildingTiers = [['character-building-1', 'I', 3], ['character-building-2', 'II', 5], ['character-building-3', 'III', 7]];
  const roleMasteryWins = 12;
  const challengeGroups = () => [
    ['Champion mastery', [
      ['dedicated', 'Dedicated', 'Reach Level V mastery with a champion.', masteryLevels[0][0], 'points'],
      ['jack-1', 'Jack of all trades I', 'Earn mastery with 10 champions.', 10],
      ['jack-2', 'Jack of all trades II', 'Earn mastery with 20 champions.', 20],
      ['jack-3', 'Jack of all trades III', 'Earn mastery with every champion.', GoA.CHARACTERS.length],
      ['max-mastery', 'Max mastery', 'Reach ' + masteryCap + ' mastery points with a champion.', masteryCap, 'points'],
      ['collector', 'Collector', 'Reach Level III mastery with 5 champions.', 5],
      ['comfort-pick', 'Comfort pick', 'Win 5 games in a row with the same champion.', 5],
    ]],
    ['Roles', [
      ...challengeRoles.map(role => ['role-' + role.toLowerCase(), role + ' main', 'Win 5 games with ' + role + ' champions.', 5]),
      ['flexible', 'Flexible', 'Win with a champion from every role.', challengeRoles.length],
      ['support-main', 'Support main', 'Play 5 games as a Healer.', 5],
    ]],
    ['Role mastery', challengeRoles.map(role => ['mastery-' + role.toLowerCase(), role + ' mastery',
      'Win ' + roleMasteryWins + ' games with ' + role + ' champions.', roleMasteryWins, 'wins'])],
    ['Win types', [
      ['executioner', 'Executioner', 'Win 5 games by Kills.', 5],
      ['siege-master', 'Siege master', 'Win 5 games by Push.', 5],
      ['clutch', 'Clutch', 'Win 3 games by End game push.', 3],
      ['triple-threat', 'Triple threat', 'Win at least once by each win type.', Object.keys(challengeWinTypes).length],
    ]],
    ['Streaks and consistency', [
      ['on-fire-1', 'On fire I', 'Win 2 games in a row.', 2],
      ['on-fire-2', 'On fire II', 'Win 3 games in a row.', 3],
      ['on-fire-3', 'On fire III', 'Win 5 games in a row.', 5],
      ['comeback-kid', 'Comeback kid', 'Win right after losing 2 or more games in a row.', 1],
      ['marathon', 'Marathon', 'Play 2 games on the same day.', 2],
      ['perfect-day', 'Perfect day', 'Win every game on a day with at least 2 games.', 1],
      ['regular', 'Regular', 'Play during 4 different weeks of the same month.', 4],
    ]],
    ['Elo and seasons', [
      ['placement-pro', 'Placement pro', 'Win all ' + placementGames + ' placement games in a season.', 1],
      ...challengeClimbs.map(([league, score]) => ['climber-' + league, 'Climber: ' + leagueName(league), 'Reach ' + leagueName(league) + ' (Elo ' + score + ') in a season.', score, 'Elo']),
    ]],
    ['Teammates and rivals', [
      ['best-friends', 'Best friends', 'Win 5 games with the same teammate.', 5],
      ['nemesis', 'Nemesis', 'Beat the same opponent 5 times.', 5],
      ['giant-slayer', 'Giant slayer', 'Beat a team whose average Elo is at least 100 above your team\'s.', 1],
      ['social-butterfly', 'Social butterfly', 'Play with 5 different teammates.', 5],
    ]],
    ['Bad luck', [
      ...characterBuildingTiers.map(([id, tier, losses]) => [id, 'Character Building ' + tier, 'Lose ' + losses + ' games in a row.', losses]),
      ['should-have-gone-home', 'Should’ve Gone Home', 'Play at least 3 games in one day and lose them all.', 3],
      ['how-many-ways', 'How Many Ways Can This Go Wrong?', 'Lose by Kills, Push, and End Game Push at least once each.', Object.keys(challengeWinTypes).length],
      ['placement-purgatory', 'Placement Purgatory', 'Lose all ' + placementGames + ' placement games in a season.', 1],
      ['not-you-again', 'Not You Again', 'Lose 3 consecutive matchups against the same opponent.', 3],
      ['redemption-arc', 'Redemption Arc', 'Win with a champion after losing your previous 3 games with that champion.', 1],
    ]],
  ];

  // Badge art bounds [sheet, left, top, right, bottom], excluding the baked-in labels.
  const challengeSprites = {
    dedicated: [1, 134, 14, 334, 207], 'jack-1': [1, 145, 269, 322, 430], 'jack-2': [1, 140, 481, 327, 655], 'jack-3': [1, 147, 703, 321, 882], 'max-mastery': [1, 134, 925, 334, 1105],
    collector: [1, 557, 36, 701, 208], 'comfort-pick': [1, 565, 260, 694, 433], 'role-tactician': [1, 547, 487, 711, 656], 'role-disabler': [1, 546, 716, 712, 880], 'role-durable': [1, 546, 926, 712, 1105],
    'role-pusher': [2, 133, 28, 342, 204], 'role-sniper': [2, 133, 255, 342, 430], 'role-healer': [2, 133, 481, 342, 657], 'role-farming': [2, 132, 709, 343, 883], 'role-damager': [2, 133, 933, 341, 1109],
    'role-melee': [2, 522, 28, 730, 203], 'role-tokens': [2, 522, 254, 731, 430], flexible: [2, 522, 481, 730, 657], 'support-main': [2, 522, 708, 730, 883], executioner: [2, 532, 933, 720, 1110],
    'siege-master': [3, 138, 16, 293, 193], clutch: [3, 126, 246, 305, 422], 'triple-threat': [3, 134, 474, 297, 653], 'on-fire-1': [3, 133, 707, 298, 880], 'on-fire-2': [3, 125, 935, 307, 1110],
    'on-fire-3': [3, 566, 15, 729, 193], 'comeback-kid': [3, 563, 241, 732, 421], marathon: [3, 566, 478, 730, 650], 'perfect-day': [3, 563, 707, 734, 880], regular: [3, 566, 935, 729, 1108],
    'placement-pro': [4, 118, 23, 316, 207], 'climber-gold': [4, 128, 259, 307, 435], 'climber-diamond': [4, 130, 486, 304, 664], 'climber-master': [4, 125, 705, 310, 893],
    'best-friends': [4, 547, 37, 747, 206], nemesis: [4, 575, 261, 719, 435], 'giant-slayer': [4, 569, 477, 731, 664], 'social-butterfly': [4, 556, 713, 738, 891], locked: [4, 568, 941, 726, 1107],
    'mastery-tactician': ['mastery', 96, 0, 414, 175], 'mastery-farming': ['mastery', 449, 0, 775, 175],
    'mastery-disabler': ['mastery', 96, 198, 414, 362], 'mastery-damager': ['mastery', 449, 198, 775, 362],
    'mastery-durable': ['mastery', 96, 385, 414, 550], 'mastery-melee': ['mastery', 449, 385, 775, 550],
    'mastery-pusher': ['mastery', 96, 573, 414, 737], 'mastery-tokens': ['mastery', 449, 573, 775, 737],
    'mastery-sniper': ['mastery', 96, 761, 414, 923], 'mastery-healer': ['mastery', 96, 946, 414, 1111],
    'character-building-1': ['character-building', 45, 45, 529, 532], 'character-building-2': ['character-building', 618, 41, 1112, 535], 'character-building-3': ['character-building', 1192, 45, 1685, 532],
    'should-have-gone-home': ['shame', 450, 24, 798, 370], 'how-many-ways': ['shame', 870, 26, 1210, 369],
    'placement-purgatory': ['shame', 36, 438, 380, 779], 'not-you-again': ['shame', 453, 439, 794, 779], 'redemption-arc': ['shame', 852, 430, 1202, 779],
  };

  function challengeBadge(id, label) {
    const [sheet, left, top, right, bottom] = challengeSprites[id];
    const [image, sheetWidth, sheetHeight] = sheet === 'character-building' ? ['CharacterBuilding%20Worse.png', 1728, 576] :
      sheet === 'shame' ? ['ShameBadges.png', 1248, 832] :
      [sheet === 'mastery' ? 'Images/masteryAchievements/AchievmentMastery.png' : 'Images/Achievmentbadges' + sheet + '.png', 864, 1152];
    const width = right - left + 1;
    const height = bottom - top + 1;
    const scale = 64 / Math.max(width, height);
    const px = value => (value * scale).toFixed(1) + 'px';
    return '<span class="records-challenge-badge" role="img" aria-label="' + escape(label) + '"><i style="width:' + px(width) + ';height:' + px(height) +
      ';background-image:url(' + image + ');background-size:' + px(sheetWidth) + ' ' + px(sheetHeight) +
      ';background-position:-' + px(left) + ' -' + px(top) + '"></i></span>';
  }

  function challengeProgress(games, player) {
    const groups = challengeGroups();
    const list = groups.flatMap(([, entries]) => entries);
    const progress = new Map(list.map(([id, , , target]) => [id, { value: 0, target, unlocked: null }]));
    const advance = (id, value, game) => {
      const entry = progress.get(id);
      if (!entry) return;
      entry.value = Math.max(entry.value, value);
      if (!entry.unlocked && value >= entry.target) entry.unlocked = game.createdAt;
    };
    const entryFor = game => game.players.find(entry => playerKey(entry.name) === player);
    const ratedGames = new Map();
    const giantSlayers = new Set();
    new Set(games.map(game => game.season ?? 1)).forEach(season => {
      const ratings = calculateRatings(games.filter(game => (game.season ?? 1) === season), (game, teams) => {
        const entry = entryFor(game);
        if (!entry || entry.team !== game.winner) return;
        const placedAverage = team => {
          const placed = teams[team].filter(isPlaced);
          return placed.length ? placed.reduce((total, rating) => total + rating.score, 0) / placed.length : null;
        };
        const own = placedAverage(entry.team);
        const other = placedAverage(entry.team === 'blue' ? 'orange' : 'blue');
        if (own !== null && other !== null && other - own >= 100) giantSlayers.add(game.id);
      });
      (ratings.get(player)?.history || []).forEach(entry => ratedGames.set(entry.id, entry));
    });

    const ordered = games.filter(entryFor).sort((first, second) => compareGameOrder(first, second) || gameIdOrder(first, second));
    const mastery = new Map();
    const roleWins = new Map();
    const winTypeWins = new Map();
    const defeatTypes = new Set();
    const championLossStreaks = new Map();
    const teammates = new Set();
    const teammateWins = new Map();
    const opponentWins = new Map();
    const opponentLossStreaks = new Map();
    const days = new Map();
    const months = new Map();
    const increment = (map, key) => { map.set(key, (map.get(key) || 0) + 1); return map.get(key); };
    let winStreak = 0, lossStreak = 0, healerGames = 0, comfortChampion = null, comfortStreak = 0;
    ordered.forEach(game => {
      const entry = entryFor(game);
      const won = entry.team === game.winner;
      addMasteryGame(mastery, entry.champion, won, 0);
      const points = Array.from(mastery.values(), stats => stats.points);
      advance('dedicated', Math.max(...points), game);
      advance('max-mastery', Math.max(...points), game);
      ['jack-1', 'jack-2', 'jack-3'].forEach(id => advance(id, mastery.size, game));
      advance('collector', points.filter(value => value >= masteryLevels[2][0]).length, game);
      const roles = GoA.charData(entry.champion)?.roles || [];
      if (roles.includes('Healer')) advance('support-main', ++healerGames, game);
      if (won) {
        if (championLossStreaks.get(entry.champion) >= 3) advance('redemption-arc', 1, game);
        championLossStreaks.delete(entry.champion);
        comfortStreak = entry.champion === comfortChampion ? comfortStreak + 1 : 1;
        comfortChampion = entry.champion;
        advance('comfort-pick', comfortStreak, game);
        roles.forEach(role => {
          const key = role.toLowerCase();
          const wins = increment(roleWins, role);
          advance('role-' + key, wins, game);
          advance('mastery-' + key, wins, game);
        });
        advance('flexible', challengeRoles.filter(role => roleWins.has(role)).length, game);
        if (challengeWinTypes[game.winType]) {
          advance(challengeWinTypes[game.winType], increment(winTypeWins, game.winType), game);
          advance('triple-threat', winTypeWins.size, game);
        }
        if (lossStreak >= 2) advance('comeback-kid', 1, game);
        winStreak++;
        lossStreak = 0;
        ['on-fire-1', 'on-fire-2', 'on-fire-3'].forEach(id => advance(id, winStreak, game));
      } else {
        comfortStreak = 0;
        winStreak = 0;
        lossStreak++;
        characterBuildingTiers.forEach(([id]) => advance(id, lossStreak, game));
        if (Object.hasOwn(challengeWinTypes, game.winType)) advance('how-many-ways', defeatTypes.add(game.winType).size, game);
        increment(championLossStreaks, entry.champion);
      }
      game.players.forEach(other => {
        const key = playerKey(other.name);
        if (key === player) return;
        if (other.team === entry.team) {
          teammates.add(key);
          if (won) advance('best-friends', increment(teammateWins, key), game);
        } else if (won) {
          advance('nemesis', increment(opponentWins, key), game);
          opponentLossStreaks.delete(key);
        } else {
          advance('not-you-again', increment(opponentLossStreaks, key), game);
        }
      });
      advance('social-butterfly', teammates.size, game);
      const date = new Date(game.createdAt).toISOString().slice(0, 10);
      if (!days.has(date)) days.set(date, { games: 0, losses: 0, last: game });
      const day = days.get(date);
      day.games++;
      if (!won) day.losses++;
      day.last = game;
      advance('marathon', day.games, game);
      const dayStart = new Date(date + 'T00:00:00Z');
      const week = new Date(dayStart - (dayStart.getUTCDay() + 6) % 7 * 86400000).toISOString().slice(0, 10);
      if (!months.has(date.slice(0, 7))) months.set(date.slice(0, 7), new Set());
      advance('regular', months.get(date.slice(0, 7)).add(week).size, game);
      const rated = ratedGames.get(game.id);
      if (rated) {
        challengeClimbs.forEach(([league]) => advance('climber-' + league, rated.score, game));
        if (rated.change === null && rated.score === placementEloByWins[placementGames]) advance('placement-pro', 1, game);
        if (rated.change === null && rated.score === placementEloByWins[0]) advance('placement-purgatory', 1, game);
      }
      if (giantSlayers.has(game.id)) advance('giant-slayer', 1, game);
    });
    // Check full-day records after processing every game on each day.
    days.forEach(day => {
      if (day.games >= 2 && !day.losses) advance('perfect-day', 1, day.last);
      if (day.games === day.losses) advance('should-have-gone-home', day.losses, day.last);
    });
    return groups.map(([title, entries]) => [title, entries.map(([id, name, description, target, unit]) =>
      ({ id, name, description, target, unit, ...progress.get(id) }))]);
  }

  function challengeDashboard(games, player) {
    const groups = challengeProgress(games, player);
    const challenges = groups.flatMap(([, entries]) => entries);
    const unlocked = challenges.filter(challenge => challenge.unlocked).length;
    return '<p class="records-dashboard-hint">' + unlocked + ' of ' + challenges.length +
      ' unlocked. Challenges count every recorded game across all seasons.</p>' +
      groups.map(([title, entries]) => {
        entries.sort((first, second) =>
          Number(!!second.unlocked) - Number(!!first.unlocked) || new Date(second.unlocked) - new Date(first.unlocked));
        return '<h4>' + escape(title) + '</h4><ul class="records-challenges">' + entries.map(challengeCard).join('') + '</ul>';
      }).join('');
  }

  function ownDashboardKey() {
    const player = playerKey(GoA.getPlayerName());
    return group && !group.spectator && !group.shared && activeRecordTab === 'dashboard' &&
      !element('records').hidden && !element('recordsGroup').hidden && player && element('dashboardPlayer').value === player
      ? JSON.stringify([group.code, player]) : null;
  }

  function showDashboardCelebrations(key) {
    const claim = celebrationClaims.get(key);
    if (key !== ownDashboardKey() || !claim?.items) return;
    celebrationClaims.delete(key);
    if (!claim.items.length) return;
    element('dashboardCelebrations').innerHTML = '<div class="records-celebration"><strong>New achievements</strong><ul>' +
      claim.items.map(({ art, title, detail, challengeId }) => {
        const content = art + '<span><small>' + title + '</small><strong>' + escape(detail) + '</strong></span>';
        return '<li>' + (challengeId ? '<button type="button" class="records-celebration-challenge" data-celebration-challenge="' + escape(challengeId) + '">' + content + '</button>' : content) + '</li>';
      }).join('') +
      '</ul><button type="button" class="btn btn-sm btn-ghost" id="dismissDashboardCelebrations">Dismiss</button></div>';
  }

  async function checkDashboardCelebrations() {
    const key = ownDashboardKey();
    if (!key) return;
    if (celebrationClaims.has(key)) { showDashboardCelebrations(key); return; }
    const player = element('dashboardPlayer').value;
    const challenges = challengeProgress(group.games, player).flatMap(([, entries]) => entries).filter(entry => entry.unlocked);
    const mastery = championMastery(group.games, player);
    const levels = Array.from(mastery).filter(([id]) => GoA.charData(id)).map(([id, { points }]) => [
      id, masteryLevels.length - masteryLevels.findIndex(([minimum]) => points >= minimum),
    ]);
    const achievements = [
      ...challenges.map(({ id }) => 'challenge:' + id),
      ...levels.flatMap(([id, level]) => Array.from({ length: level }, (_, index) => 'mastery:' + id + ':' + (index + 1))),
    ];
    if (!achievements.length) return;
    const claim = {};
    celebrationClaims.set(key, claim);
    try {
      const { unseen } = await request('/api/groups/' + encodeURIComponent(group.code) + '/dashboard-celebrations', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: GoA.getPlayerName(), achievements }),
      });
      if (!Array.isArray(unseen)) throw new Error('Could not read dashboard celebrations. Try opening your dashboard again.');
      const fresh = new Set(unseen);
      claim.items = [
        ...challenges.filter(({ id }) => fresh.has('challenge:' + id)).map(({ id, name }) => ({
          art: challengeBadge(id, name + ' badge'), title: 'Challenge unlocked', detail: name, challengeId: id,
        })),
        ...levels.filter(([id, level]) => fresh.has('mastery:' + id + ':' + level)).map(([id, level]) => {
          const label = masteryLevels[masteryLevels.length - level][1];
          return {
            art: '<span class="records-mastery-badge records-mastery-badge--' + label + '" aria-hidden="true"></span>',
            title: 'Champion mastery rank up', detail: championName(id) + ' · Level ' + label,
          };
        }),
      ];
      if (claim.items.length) showDashboardCelebrations(key);
      else celebrationClaims.delete(key);
    } catch (error) {
      celebrationClaims.delete(key);
      if (key === ownDashboardKey()) status(error.message, true);
    }
  }

  // Elo bars start at the top of Wood league so a 1000 Elo player isn't shown as nearly Gold.
  const challengeEloFloor = 800;

  function challengeProgressBar({ name, target, unit, value, unlocked }) {
    const floor = unit === 'Elo' ? challengeEloFloor : 0;
    const max = target - floor;
    const current = unlocked ? max : Math.max(0, Math.min(max, value - floor));
    const percent = Math.floor(current / max * 100);
    return '<progress max="' + max + '" value="' + current + '" aria-label="' + escape(name) + ' progress" aria-valuetext="' + percent + '%"></progress>';
  }

  function challengeCard(challenge) {
    const { id, name, description, target, unit, value, unlocked } = challenge;
    const shown = Math.min(value, target);
    const status = unlocked
      ? 'Unlocked <time datetime="' + escape(unlocked) + '">' + escape(new Date(unlocked).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })) + '</time>'
      : target === 1 ? 'Not unlocked yet'
        : unit === 'Elo' ? 'Peak Elo ' + (value || '—') + ' / ' + target
          : shown + ' / ' + target + (unit ? ' ' + unit : '');
    return '<li class="records-challenge' + (unlocked ? ' is-unlocked' : '') + '" data-challenge="' + id + '" tabindex="-1">' +
      challengeBadge(unlocked ? id : 'locked', name + (unlocked ? ' badge' : ' badge (locked)')) +
      '<span><strong>' + escape(name) + '</strong><small>' + escape(description) + '</small>' +
      '<small class="records-challenge-status">' + status + '</small>' +
      challengeProgressBar(challenge) +
      '</span></li>';
  }

  function dashboardTabs(panels) {
    return '<div class="records-dashboard-tabs" role="tablist" aria-label="Dashboard sections">' +
      dashboardViews.map(([view, label]) => '<button type="button" role="tab" id="dashboardView-' + view + '" data-dashboard-view="' + view +
        '" aria-controls="dashboardPanel-' + view + '" aria-selected="' + (view === dashboardView) + '" tabindex="' + (view === dashboardView ? '0' : '-1') + '">' + label + '</button>').join('') +
      '</div>' + dashboardViews.map(([view]) => '<div role="tabpanel" class="records-dashboard-panel" id="dashboardPanel-' + view +
        '" aria-labelledby="dashboardView-' + view + '"' + (view === dashboardView ? '' : ' hidden') + '>' + panels[view] + '</div>').join('');
  }

  function showDashboardView(view) {
    dashboardView = view;
    element('recordsDashboardContent').querySelectorAll('[data-dashboard-view]').forEach(tab => {
      const selected = tab.dataset.dashboardView === view;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      element(tab.getAttribute('aria-controls')).hidden = !selected;
    });
  }

  function renderDashboard(currentRatings) {
    const activeSeason = currentSeason();
    if (dashboardSeason >= activeSeason) dashboardSeason = null;
    const season = dashboardSeason ?? activeSeason;
    const seasonSelect = element('dashboardSeason');
    seasonSelect.innerHTML = Array.from({ length: activeSeason }, (_, index) => {
      const number = activeSeason - index;
      return '<option value="' + number + '">Season ' + number + (index === 0 ? ' (current)' : '') + '</option>';
    }).join('');
    seasonSelect.value = String(season);
    const names = new Map();
    group.games.forEach(game => game.players.forEach(player => {
      const key = playerKey(player.name);
      if (!names.has(key)) names.set(key, player.name);
    }));
    const select = element('dashboardPlayer');
    const content = element('recordsDashboardContent');
    const sortedNames = Array.from(names.entries()).sort((first, second) => first[1].localeCompare(second[1]));
    select.innerHTML = '<option value="">Select a recorded player</option>' + sortedNames.map(([key, name]) =>
      '<option value="' + escape(key) + '">' + escape(name) + '</option>').join('');
    const defaultPlayer = playerKey(GoA.getPlayerName());
    const selectedPlayer = dashboardPlayer === null ? (names.has(defaultPlayer) ? defaultPlayer : '') : dashboardPlayer;
    select.value = names.has(selectedPlayer) ? selectedPlayer : '';
    element('copyDashboardLink').hidden = !select.value || !!group.spectator;
    if (!select.value) {
      content.innerHTML = group.shared
        ? '<div class="records-empty"><h3>No games recorded yet</h3><p>This player has no recorded games.</p></div>'
        : '<div class="records-empty"><h3>' + (names.size ? 'Select a recorded player' : 'No player games yet') + '</h3><p>' + (names.size ? 'Choose a player above to see their dashboard.' : 'Record a game to see a player dashboard.') + '</p></div>';
      return;
    }

    const selectedSeasonGames = seasonGames(season);
    const allGames = selectedSeasonGames.filter(game => game.players.some(player => playerKey(player.name) === selectedPlayer))
      .sort(newestFirst);
    const games = dashboardGames(allGames);
    const playedChampions = new Map();
    allGames.forEach(game => {
      const { champion } = game.players.find(entry => playerKey(entry.name) === selectedPlayer);
      playedChampions.set(champion, (playedChampions.get(champion) || 0) + 1);
    });
    const mostPlayedChampion = Array.from(playedChampions.entries()).sort((first, second) =>
      second[1] - first[1] || championName(first[0]).localeCompare(championName(second[0])))[0]?.[0];
    const champions = new Map();
    const teamSizes = new Map();
    const opponents = new Map();
    const teammates = new Map();
    const matchups = new Map();
    const results = games.map(game => {
      const player = game.players.find(entry => playerKey(entry.name) === selectedPlayer);
      const won = player.team === game.winner;
      if (!champions.has(player.champion)) champions.set(player.champion, { games: 0, wins: 0 });
      const champion = champions.get(player.champion);
      champion.games++;
      if (won) champion.wins++;
      const ownSize = game.players.filter(entry => entry.team === player.team).length;
      const size = ownSize + 'v' + (game.players.length - ownSize);
      if (!teamSizes.has(size)) teamSizes.set(size, { name: size, players: game.players.length, games: 0, wins: 0 });
      const sizeStats = teamSizes.get(size);
      sizeStats.games++;
      if (won) sizeStats.wins++;
      game.players.forEach(other => {
        const key = playerKey(other.name);
        if (key === selectedPlayer) return;
        const people = other.team === player.team ? teammates : opponents;
        if (!people.has(key)) people.set(key, { name: other.name, games: 0, wins: 0 });
        const person = people.get(key);
        person.games++;
        if (won) person.wins++;
        if (other.team !== player.team) {
          if (!matchups.has(other.champion)) matchups.set(other.champion, { wins: 0, losses: 0 });
          matchups.get(other.champion)[won ? 'wins' : 'losses']++;
        }
      });
      return { game, won };
    });
    const wins = results.filter(result => result.won).length;
    const streak = results.findIndex(result => result.won !== results[0].won);
    const streakLength = streak < 0 ? results.length : streak;
    const championList = Array.from(champions.entries()).sort((first, second) =>
      second[1].games - first[1].games || championName(first[0]).localeCompare(championName(second[0])));
    const mastery = championMastery(group.games, selectedPlayer);
    const pointsFor = id => mastery.get(id)?.points || 0;
    const masteryOrder = GoA.CHARACTERS.map(({ id }) => id).sort((first, second) =>
      compareMastery(mastery.get(first), mastery.get(second)) || championName(first).localeCompare(championName(second)));
    const topMastery = masteryOrder[0];
    const pool = championList.map(([id]) => id).concat(masteryOrder.filter(id => !champions.has(id)));
    const emptyPeriod = !allGames.length
      ? '<div class="records-empty"><h3>No games for this player in Season ' + season + '</h3></div>'
      : '<div class="records-empty"><h3>No games in this period</h3><p>Choose a longer time range to see more stats.</p></div>';
    const roleCounts = new Map();
    champions.forEach((stats, id) => {
      (GoA.charData(id)?.roles || []).forEach(role => roleCounts.set(role, (roleCounts.get(role) || 0) + stats.games));
    });
    const roleScore = ([role, count]) => count * (role === 'Tactician' ? 0.5 : 1);
    const topRoles = Array.from(roleCounts.entries()).sort((first, second) =>
      roleScore(second) - roleScore(first) || first[0].localeCompare(second[0])).slice(0, 3);
    const byFrequency = (first, second) => second.games - first.games || first.name.localeCompare(second.name);
    const rivals = Array.from(opponents.values()).sort(byFrequency);
    const teammateList = Array.from(teammates.values()).sort((first, second) => {
      const score = teammate => dashboardTeammateSort === 'wins' ? teammate.wins :
        dashboardTeammateSort === 'losses' ? teammate.games - teammate.wins : teammate.games;
      return score(second) - score(first) || byFrequency(first, second);
    });
    const sizeList = Array.from(teamSizes.values()).sort((first, second) => first.players - second.players || first.name.localeCompare(second.name));
    const ratings = season === activeSeason && currentRatings ? currentRatings : calculateRatings(selectedSeasonGames);
    const rating = ratings.get(selectedPlayer) || startingRating();
    const league = leagueFor(rating);
    const recentChanges = rating.history.slice(-5).filter(entry => entry.change !== null);
    const recentChange = recentChanges.reduce((total, entry) => total + entry.change, 0);
    const lastChange = recentChanges.length ? recentChanges[recentChanges.length - 1].change : 0;
    const gameIds = new Set(games.map(game => game.id));
    const periodHistory = rating.history.filter(entry => gameIds.has(entry.id));
    const eloScores = periodHistory.map(entry => entry.score);
    if (periodHistory.length && periodHistory[0].change !== null) {
      eloScores.unshift(periodHistory[0].score - periodHistory[0].change);
    }
    const eloSummary = !eloScores.length ? '' : eloScores.length > 1
      ? 'Peak Elo ' + Math.max(...eloScores) + ' · ' + signed(eloScores[eloScores.length - 1] - eloScores[0]) + ' over ' + gameCount(eloScores.length - 1)
      : 'Starting Elo ' + eloScores[0] + ' after placements';
    const preference = (group.dashboardPreferences || []).find(entry => playerKey(entry.name) === selectedPlayer);
    const preferredChampion = preference ? preference.champion : '';
    const preferredAccent = preference ? preference.accent || 'auto' : 'auto';
    const preferredLineup = preference && preference.lineup ? preference.lineup : {};
    const featuredChampion = preferredChampion || mostPlayedChampion;
    const canCustomize = !group.spectator && selectedPlayer === defaultPlayer;
    const settings = element('dashboardSettings');
    if (canCustomize) {
      const championSelect = element('dashboardChampion');
      championSelect.innerHTML = '<option value="">Most played (automatic)</option>' +
        GoA.CHARACTERS.map(champion => '<option value="' + escape(champion.id) + '">' + escape(champion.name) + '</option>').join('');
      championSelect.value = preferredChampion;
      championSelect.disabled = false;
      const lineupOptions = '<option value="">Not selected</option>' +
        GoA.CHARACTERS.map(champion => '<option value="' + escape(champion.id) + '">' + escape(champion.name) + '</option>').join('');
      dashboardLineupSlots.forEach(([slot]) => {
        const lineupSelect = element('dashboard' + slot[0].toUpperCase() + slot.slice(1) + 'Champion');
        lineupSelect.innerHTML = lineupOptions;
        lineupSelect.value = preferredLineup[slot] || '';
        lineupSelect.disabled = false;
      });
      element('dashboardAccent').value = preferredAccent;
      element('dashboardAccent').disabled = false;
    } else if (settings.open) settings.close();
    const championData = GoA.charData(featuredChampion);
    const accent = dashboardAccents[preferredAccent] || (championData ? championData.accent : '#d2a655');
    const lineupItems = dashboardLineupSlots.map(([slot, label]) => {
      const id = preferredLineup[slot];
      return id && GoA.charData(id) ? '<li class="records-champion-banner"' + championBanner(id) + '><img src="' + escape(GoA.charIconPath(id)) + '" alt=""><span><small>' + label +
        '</small><strong>' + championPageLink(id) + '</strong></span></li>' : '';
    }).filter(Boolean).join('');
    content.innerHTML =
      '<div class="records-dashboard-rating' + (canCustomize ? ' has-settings' : '') + '" style="--dashboard-accent:' + escape(accent) + '">' + (featuredChampion ? '<img class="records-dashboard-backdrop" src="' + escape(GoA.charAvatarPath(featuredChampion)) + '" alt="" aria-hidden="true">' : '') + leagueBadge(league) + '<div>' +
      '<p class="records-dashboard-player-name">' + escape(names.get(selectedPlayer)) + '</p>' +
      '<strong class="records-league records-league--' + league + '">' + leagueName(league) + '</strong>' +
      '<p class="records-rating">Rating: <strong>' + ratingLabel(rating) + '</strong></p>' +
      (recentChanges.length ? '<p class="records-elo-delta"><span class="' + (lastChange < 0 ? 'loss' : 'win') + '">' + signed(lastChange) + '</span> last game' +
        (recentChanges.length > 1 ? ' · <span class="' + (recentChange < 0 ? 'loss' : 'win') + '">' + signed(recentChange) + '</span> over last ' + recentChanges.length + ' games' : '') + '</p>' : '') + '</div>' +
      (featuredChampion ? '<figure class="records-dashboard-champion"><img src="' + escape(GoA.charIconPath(featuredChampion)) + '" alt="' + escape(championName(featuredChampion)) + '"><figcaption>' + (preferredChampion ? 'Chosen champion' : 'Most played') + '<br>' + championPageLink(featuredChampion) + '</figcaption></figure>' : '') +
      (canCustomize ? '<button type="button" id="dashboardSettingsButton" class="records-settings-button" aria-label="Dashboard settings" aria-haspopup="dialog" aria-controls="dashboardSettings">' +
        '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg></button>' : '') + '</div>' +
      (lineupItems ? '<ul class="records-dashboard-lineup" aria-label="Champion lineup">' + lineupItems + '</ul>' : '') +
      (games.length ?
      '<div class="records-summary records-dashboard-summary">' +
      '<div class="records-summary-card"><span>Games played</span><strong>' + games.length + '</strong></div>' +
      '<div class="records-summary-card"><span>Wins</span><strong>' + wins + '</strong></div>' +
      '<div class="records-summary-card"><span>Win rate</span><strong>' + winRate(wins, games.length) + '</strong></div>' +
      '<div class="records-summary-card"><span>Current streak</span><strong>' + streakLength + ' ' + (results[0].won ? (streakLength === 1 ? 'win' : 'wins') : (streakLength === 1 ? 'loss' : 'losses')) + '</strong></div></div>' +
      '<section class="records-dashboard-roles" aria-labelledby="dashboardRolesTitle"><h3 id="dashboardRolesTitle">Most played roles</h3>' +
      '<p class="records-dashboard-hint">Each game counts for all roles of the champion played.</p>' +
      (topRoles.length ? '<ul>' + topRoles.map(([role, count]) => '<li><img src="RoleIcons/' + escape(role) + '.png" alt="' + escape(role) +
        '"><span>' + gameCount(count) + '</span></li>').join('') + '</ul>' : '<p>No roles available for these champions.</p>') + '</section>' : '') +
      dashboardTabs({
        overview:
      dashboardSection('Highest champion mastery', pointsFor(topMastery)
        ? masteryRow(topMastery, pointsFor(topMastery))
        : '<p>No champion mastery points yet.</p>') +
      (games.length ? dashboardSection('Recent form', '<p class="records-dashboard-hint">Last ' + Math.min(5, games.length) + ' games, newest first</p><div class="records-form">' + results.slice(0, 5).map(result =>
        '<span role="img" class="records-form-result ' + (result.won ? 'win' : 'loss') + '" aria-label="' + (result.won ? 'Win' : 'Loss') + '">' + (result.won ? 'W' : 'L') + '</span>').join('') + '</div>') +
      dashboardSection('Recent games', dashboardRows('dashboardMoreGames', results, ({ game, won }) => {
        const label = '<span>' + (won ? 'Win' : 'Loss') + ' · ' + escape(winLabels[game.winType] || game.winType) + '</span><time datetime="' + escape(game.createdAt) + '">' + escape(new Date(game.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })) + '</time>';
        return group.shared ? '<div class="records-dashboard-game">' + label + '</div>'
          : '<button type="button" class="records-dashboard-game" data-dashboard-game="' + escape(game.id) + '">' + label + '<span>View match →</span></button>';
      })) +
      (eloScores.length ? dashboardSection('Elo over time', '<p class="records-dashboard-hint">' + eloSummary + '</p>' + eloChart(eloScores), 'records-elo-history') : '') : emptyPeriod),
        champions:
      dashboardSection('Champion pool', (games.length ? '<p class="records-dashboard-hint">Most played: ' +
          championPageLink(championList[0][0]) + ' (' + gameCount(championList[0][1].games) + ')</p>' : '') +
        '<p class="records-dashboard-hint">Mastery carries over between seasons. Wins add ' + masteryWin + ' points, plus ' + masteryStreakBonus +
          ' for each consecutive win on that champion (up to +' + masteryStreakBonusMax + '); a loss adds ' + masteryLoss + ' points.</p>' +
        dashboardRows('dashboardMoreChampions', pool, id => masteryRow(id, pointsFor(id), champions.get(id)))) +
      (games.length ? dashboardSection('Champion matchup heatmap', matchupHeatmap(matchups)) : emptyPeriod),
        players:
      games.length ? dashboardSection('Teammates', teammateList.length ?
        '<div class="records-dashboard-controls"><label>Sort teammates<select id="dashboardTeammateSort">' +
        [['games', 'Most games'], ['wins', 'Most wins'], ['losses', 'Most losses']].map(([value, label]) =>
          '<option value="' + value + '"' + (dashboardTeammateSort === value ? ' selected' : '') + '>' + label + '</option>').join('') +
        '</select></label></div>' +
        dashboardRows('dashboardMoreTeammates', teammateList, teammate => '<div class="records-stat records-champion-total"><span><strong>' + escape(teammate.name) + '</strong><small>' +
          gameCount(teammate.games) + ' · ' + winCount(teammate.wins) + ' · ' + (teammate.games - teammate.wins) + ((teammate.games - teammate.wins) === 1 ? ' loss' : ' losses') +
          '</small></span><b>' + winRate(teammate.wins, teammate.games) + '</b></div>') : '<p>No teammates yet.</p>') +
      dashboardSection('Rivalries', '<p class="records-dashboard-hint">Most frequent opponents</p>' +
        (rivals.length ? dashboardRows('dashboardMoreRivals', rivals, rival => '<div class="records-dashboard-row"><strong>' + escape(rival.name) + '</strong><span>' + winCount(rival.wins) + ' / ' + gameCount(rival.games) + ' (' + winRate(rival.wins, rival.games) + ')</span></div>') : '<p>No opponents yet.</p>')) +
      dashboardSection('Team size', '<p class="records-dashboard-hint">Win rate by lineup, your team first</p>' +
        sizeList.map(size => '<div class="records-dashboard-row records-team-size"><strong>' + size.name + '</strong><span>' + winCount(size.wins) + ' / ' + gameCount(size.games) + ' (' + winRate(size.wins, size.games) + ')</span></div>').join('')) : emptyPeriod,
        trends:
      games.length ? dashboardSection('Winning and losing streaks', streakChart(results)) +
      dashboardSection('Weekday activity heatmap', weekdayHeatmap(games)) : emptyPeriod,
        challenges:
      dashboardSection('Challenges', challengeDashboard(group.games, selectedPlayer)),
      });
  }

  function compareStandings(first, second, sortBy) {
    const nameOrder = first.name.localeCompare(second.name);
    if (sortBy === 'name') return nameOrder;
    if (sortBy === 'elo') {
      const firstPlaced = isPlaced(first.rating);
      const secondPlaced = isPlaced(second.rating);
      return Number(secondPlaced) - Number(firstPlaced) ||
        (firstPlaced ? second.rating.score - first.rating.score : 0) || nameOrder;
    }
    if (sortBy === 'wins') return second.stats.wins - first.stats.wins || second.stats.games - first.stats.games || nameOrder;
    if (sortBy === 'games') return second.stats.games - first.stats.games || second.stats.wins - first.stats.wins || nameOrder;
    return wilsonLowerBound(second.stats.wins, second.stats.games) - wilsonLowerBound(first.stats.wins, first.stats.games) ||
      second.stats.wins / second.stats.games - first.stats.wins / first.stats.games ||
      second.stats.games - first.stats.games || nameOrder;
  }

  // Lower bound of the 95% Wilson score interval: ranks 7/10 above 1/1.
  function wilsonLowerBound(wins, games) {
    if (!games) return 0;
    const z = 1.96;
    const rate = wins / games;
    return (rate + z * z / (2 * games) - z * Math.sqrt((rate * (1 - rate) + z * z / (4 * games)) / games)) / (1 + z * z / games);
  }

  const lowSampleGames = 3;
  const sampleClass = games => games < lowSampleGames ? ' records-stat--low-sample' : '';
  const sampleTitle = games => games < lowSampleGames ? ' title="Fewer than ' + lowSampleGames + ' games — win rate is not reliable yet"' : '';

  const climbLeagues = [['silver', 1000], ['gold', 1100], ['emerald', 1200], ['diamond', 1300], ['master', 1400]];

  function hallOfFame(games) {
    const names = new Map();
    games.forEach(game => game.players.forEach(player => {
      const key = playerKey(player.name);
      if (!names.has(key)) names.set(key, player.name.trim());
    }));
    // Higher values win; ties go to whoever got there first.
    const consider = (current, value, game, details) =>
      !current || value > current.value || (value === current.value && compareGameOrder(game, current.game) < 0)
        ? { value, game, ...details } : current;
    const ordered = games.slice().sort((first, second) => compareGameOrder(first, second) || gameIdOrder(first, second));
    const streaks = new Map();
    const lossStreaks = new Map();
    const played = new Map();
    const seasonWins = new Map();
    const championPools = new Map();
    const days = new Map();
    let streak = null, lossStreak = null, busiestDay = null, ironMan = null, upset = null, peak = null, eloGain = null, seasonBest = null, variety = null;
    ordered.forEach(game => {
      game.players.forEach(player => {
        const key = playerKey(player.name);
        const won = player.team === game.winner;
        const run = won ? (streaks.get(key) || 0) + 1 : 0;
        streaks.set(key, run);
        if (run) streak = consider(streak, run, game, { key });
        const losses = won ? 0 : (lossStreaks.get(key) || 0) + 1;
        lossStreaks.set(key, losses);
        if (losses) lossStreak = consider(lossStreak, losses, game, { key });
        played.set(key, (played.get(key) || 0) + 1);
        ironMan = consider(ironMan, played.get(key), game, { key });
        if (won) {
          const season = game.season ?? 1;
          const seasonKey = season + '|' + key;
          seasonWins.set(seasonKey, (seasonWins.get(seasonKey) || 0) + 1);
          seasonBest = consider(seasonBest, seasonWins.get(seasonKey), game, { key, season });
        }
        if (!championPools.has(key)) championPools.set(key, new Set());
        variety = consider(variety, championPools.get(key).add(player.champion).size, game, { key });
      });
      const date = gameDateValue(game.createdAt);
      days.set(date, (days.get(date) || 0) + 1);
      busiestDay = consider(busiestDay, days.get(date), game, { date });
    });
    const gamesById = new Map(games.map(game => [game.id, game]));
    const climbs = new Map();
    Array.from(new Set(games.map(game => game.season ?? 1))).sort((first, second) => first - second).forEach(season => {
      const ratings = calculateRatings(games.filter(game => (game.season ?? 1) === season), (game, teams) => {
        const placedAverage = team => {
          const placed = teams[team].filter(isPlaced);
          return placed.length ? placed.reduce((total, rating) => total + rating.score, 0) / placed.length : null;
        };
        const winners = placedAverage(game.winner);
        const losers = placedAverage(game.winner === 'blue' ? 'orange' : 'blue');
        if (winners !== null && losers !== null && losers > winners) upset = consider(upset, Math.round(losers - winners), game, {});
      });
      ratings.forEach((rating, key) => rating.history.forEach((entry, index) => {
        const game = gamesById.get(entry.id);
        peak = consider(peak, entry.score, game, { key, season });
        if (entry.change > 0) eloGain = consider(eloGain, entry.change, game, { key, season });
        climbLeagues.forEach(([league, minimum]) => {
          if (entry.score < minimum || rating.history.slice(0, index).some(earlier => earlier.score >= minimum)) return;
          climbs.set(league, consider(climbs.get(league), -(placementGames + index), game, { key, season }));
        });
      }));
    });
    return { names, streak, lossStreak, busiestDay, ironMan, upset, peak, eloGain, seasonBest, variety, climbs };
  }

  function renderHallOfFame() {
    const games = group.games;
    const content = element('recordsHallOfFameContent');
    if (!games.length) {
      content.innerHTML = '<div class="records-empty"><h3>No records yet</h3><p>Record a game to start filling the hall of fame.</p></div>';
      return;
    }
    const fame = hallOfFame(games);
    const name = key => escape(fame.names.get(key) || key);
    const dateLabel = game => escape(new Date(game.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }));
    const teamNames = (game, winners) => game.players.filter(player => (player.team === game.winner) === winners).map(player => escape(player.name)).join(' & ');
    // The badge index matches the icon's position in Images/HallOfFameBadges.png (3x3 grid, read left to right).
    const card = (badge, title, record, value, detail) => '<div class="records-summary-card records-fame-card' + (record ? '' : ' records-fame-card--empty') + '">' +
      '<span class="records-fame-badge" style="background-position:' + (badge % 3) * 50 + '% ' + Math.floor(badge / 3) * 50 + '%" aria-hidden="true"></span>' +
      '<span>' + title + '</span>' +
      (record ? '<strong>' + value + '</strong><small>' + detail + '</small>' : '<strong>—</strong><small>Not set yet</small>') + '</div>';
    const { streak, peak, upset, eloGain, busiestDay, ironMan, seasonBest, variety, lossStreak } = fame;
    const cards = [
      card(0, 'Longest win streak', streak, streak && winCount(streak.value) + ' in a row', streak && name(streak.key) + ' · ' + dateLabel(streak.game)),
      card(1, 'Highest peak Elo', peak, peak && 'Elo ' + peak.value, peak && name(peak.key) + ' · Season ' + peak.season),
      card(2, 'Biggest upset', upset, upset && signed(upset.value) + ' Elo gap', upset && teamNames(upset.game, true) + ' beat ' + teamNames(upset.game, false) + ' · ' + dateLabel(upset.game)),
      card(3, 'Biggest Elo gain', eloGain, eloGain && signed(eloGain.value) + ' Elo', eloGain && name(eloGain.key) + ' · ' + dateLabel(eloGain.game)),
      card(4, 'Most games in one day', busiestDay, busiestDay && gameCount(busiestDay.value), busiestDay && escape(new Date(busiestDay.date + 'T00:00:00Z').toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }))),
      card(5, 'Most games played', ironMan, ironMan && gameCount(ironMan.value), ironMan && name(ironMan.key)),
      card(6, 'Most wins in one season', seasonBest, seasonBest && winCount(seasonBest.value), seasonBest && name(seasonBest.key) + ' · Season ' + seasonBest.season),
      card(7, 'Most champions played', variety, variety && variety.value + (variety.value === 1 ? ' champion' : ' champions'), variety && name(variety.key)),
      card(8, 'Longest losing streak', lossStreak, lossStreak && lossStreak.value + (lossStreak.value === 1 ? ' loss' : ' losses') + ' in a row', lossStreak && name(lossStreak.key) + ' · ' + dateLabel(lossStreak.game)),
    ].join('');
    const climbRows = climbLeagues.map(([league]) => {
      const climb = fame.climbs.get(league);
      return '<li class="records-dashboard-row records-fame-climb">' + leagueBadge(league, true) +
        '<strong class="records-league records-league--' + league + '">' + leagueName(league) + '</strong>' +
        (climb ? '<span>' + name(climb.key) + ' · ' + gameCount(-climb.value) + ' · Season ' + climb.season + '</span>' : '<span>Not reached yet</span>') + '</li>';
    }).join('');
    content.innerHTML = '<p class="records-dashboard-hint">All-time group records across every season. Ties go to whoever got there first.</p>' +
      '<div class="records-summary records-fame-grid">' + cards + '</div>' +
      '<h3 class="records-home-heading">Fastest climb to each league</h3>' +
      '<p class="records-dashboard-hint">Fewest games in a season, including placements, to reach the league.</p>' +
      '<ul class="records-fame-climbs">' + climbRows + '</ul>';
  }

  function canManageGame(game) {
    if (!group || group.spectator || group.shared || archivedGame(game)) return false;
    const name = typeof group.verifiedPlayer === 'string' ? group.verifiedPlayer.toLowerCase() : '';
    return !!group.canManageGames || (!!name && typeof game.recordedBy === 'string' && game.recordedBy.toLowerCase() === name);
  }

  function gameManagerHint(game) {
    const mine = typeof game.recordedBy === 'string' && playerKey(game.recordedBy) === playerKey(GoA.getPlayerName());
    if (mine && !group.verifiedPlayer) return 'This device is not linked to ' + game.recordedBy + '. Ask a group creator to reset your device link.';
    return 'Only ' + (game.recordedBy ? game.recordedBy + ' or a creator' : 'a group creator') + ' can restore';
  }

  function gameSummary(game) {
    const date = new Date(game.createdAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
    const team = side => game.players.filter(player => player.team === side).map(player => player.name).join(', ');
    return date + ' · ' + team('blue') + ' vs ' + team('orange') + ' · ' + teamLabels[game.winner] + ' won';
  }

  function renderDeletedGames() {
    const deleted = !group.spectator && Array.isArray(group.deletedGames) ? group.deletedGames : [];
    element('recordsDeletedGames').hidden = !deleted.length;
    element('recordsDeletedSummary').textContent = 'Deleted games (' + deleted.length + ')';
    element('recordsDeletedList').innerHTML = deleted.map(game => {
      const deletedOn = game.deletedAt ? ' · ' + new Date(game.deletedAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
      const action = archivedGame(game) ? '<em>Archived season</em>'
        : canManageGame(game) ? '<button type="button" class="btn btn-sm btn-secondary" data-restore-game="' + escape(game.id) + '">Restore</button>'
          : '<em>' + escape(gameManagerHint(game)) + '</em>';
      return '<li><span><strong>' + escape(gameSummary(game)) + '</strong><small>Deleted by ' + escape(game.deletedBy || 'unknown') + escape(deletedOn) + '</small></span>' + action + '</li>';
    }).join('');
  }

  function renderGroup() {
    element('recordsSeason').textContent = 'Season ' + currentSeason();
    element('recordsSeasonArchive').hidden = currentSeason() === 1;
    element('recordsArchivedSeasons').innerHTML = Array.from({ length: currentSeason() - 1 }, (_, index) => {
      const season = currentSeason() - 1 - index;
      return '<li><strong>Season ' + season + '</strong>' +
        '<button type="button" class="btn btn-sm btn-ghost" data-archive-tab="stats" data-season="' + season + '">Leaderboard</button>' +
        '<button type="button" class="btn btn-sm btn-ghost" data-archive-tab="history" data-season="' + season + '">Matches</button></li>';
    }).join('');
    element('recordsSeasonControls').hidden = group.spectator || !group.canManageSeasons;
    element('undoSeason').hidden = !group.canUndoSeasonEnd;
    element('recordsSpectatorNotice').hidden = !group.spectator;
    element('recordsSpectatorNotice').textContent = pendingRequest && pendingRequest.code === group.code
      ? 'Access requested — viewing only until a group member accepts your request. Refresh to check.'
      : 'Spectator mode — viewing only. Join requests must be accepted by a group member.';
    const requests = !group.spectator && Array.isArray(group.joinRequests) ? group.joinRequests : [];
    element('recordsJoinRequests').hidden = !requests.length;
    element('recordsJoinRequestList').innerHTML = requests.map(name =>
      '<li><span>' + escape(name) + '</span> ' +
      '<button type="button" class="btn btn-sm btn-secondary" data-request-action="approve" data-name="' + escape(name) + '">Accept</button> ' +
      '<button type="button" class="btn btn-sm btn-danger" data-request-action="deny" data-name="' + escape(name) + '">Deny</button></li>').join('');
    element('showGameForm').hidden = !!group.spectator;
    element('addGroupPlayerForm').hidden = !!group.spectator;
    element('importGroupBackupControls').hidden = !!group.spectator;
    renderDeletedGames();
    const ratings = calculateRatings(seasonGames(currentSeason()));
    eloChanges = new Map();
    placementGameNumbers = new Map();
    new Set(group.games.map(game => game.season ?? 1)).forEach(season => {
      const gamesPlayed = new Map();
      seasonGames(season).slice().sort((first, second) => compareGameOrder(first, second) || gameIdOrder(first, second)).forEach(game => {
        const gamePlacements = new Map();
        game.players.forEach(player => {
          const key = playerKey(player.name);
          const count = gamesPlayed.get(key) || 0;
          if (count < placementGames) gamePlacements.set(key, count + 1);
          gamesPlayed.set(key, count + 1);
        });
        if (gamePlacements.size) placementGameNumbers.set(game.id, gamePlacements);
      });
      calculateRatings(seasonGames(season)).forEach((rating, key) => rating.history.forEach(entry => {
        if (entry.change === null) return;
        if (!eloChanges.has(entry.id)) eloChanges.set(entry.id, new Map());
        eloChanges.get(entry.id).set(key, entry.change);
      }));
    });
    renderPeriodFilters();
    renderHistory();
    renderDashboard(ratings);
    const champions = new Map();
    const rosterNames = new Map();
    (Array.isArray(group.playerNames) ? group.playerNames : []).forEach(name => {
      if (typeof name !== 'string' || !name.trim()) return;
      const key = playerKey(name);
      if (!rosterNames.has(key)) rosterNames.set(key, name.trim());
    });
    group.games.forEach(game => game.players.forEach(player => {
      const key = playerKey(player.name);
      if (!rosterNames.has(key)) rosterNames.set(key, player.name.trim());
      champions.set(player.champion, (champions.get(player.champion) || 0) + 1);
    }));
    const totalGames = group.games.length;
    const blueWins = group.games.filter(game => game.winner === 'blue').length;
    const orangeWins = group.games.filter(game => game.winner === 'orange').length;
    element('recordsTotalGames').textContent = String(totalGames);
    element('recordsBlueRate').textContent = totalGames ? Math.round(blueWins / totalGames * 100) + '%' : '—';
    element('recordsBlueWins').textContent = blueWins + (blueWins === 1 ? ' win' : ' wins') + ' / ' + totalGames;
    element('recordsOrangeRate').textContent = totalGames ? Math.round(orangeWins / totalGames * 100) + '%' : '—';
    element('recordsOrangeWins').textContent = orangeWins + (orangeWins === 1 ? ' win' : ' wins') + ' / ' + totalGames;
    const mostPlayed = Array.from(champions.entries()).sort((first, second) =>
      second[1] - first[1] || championName(first[0]).localeCompare(championName(second[0])))[0];
    element('recordsMostPlayedChampion').innerHTML = mostPlayed ? championPageLink(mostPlayed[0]) : 'No games yet';
    element('recordsMostPlayedCount').textContent = mostPlayed ? gameCount(mostPlayed[1]) : '';

    const sortedRoster = Array.from(rosterNames.values()).sort((first, second) => first.localeCompare(second));
    const groupRosterNames = Array.from(new Map((Array.isArray(group.playerNames) ? group.playerNames : [])
      .filter(name => typeof name === 'string' && name.trim())
      .map(name => [name.trim().toLowerCase(), name.trim()])).values()).sort((first, second) => first.localeCompare(second));
    element('recordsRoster').innerHTML = groupRosterNames.length
      ? groupRosterNames.map(name => {
        const granted = (group.creatorNames || []).some(creator => creator.toLowerCase() === name.toLowerCase());
        const linked = rosterHas(group.linkedPlayers, name);
        return '<li><span>' + escape(name) + '</span><small>' + ratingLabel(ratings.get(playerKey(name))) + '</small>' + (granted ? '<small>Creator access</small>' : '') + (group.isCreator
          ? (!granted ? '<button type="button" data-action="grant" data-name="' + escape(name) + '" aria-label="Grant creator access to ' + escape(name) + '">Grant access</button>' : '') +
            (linked && group.canManageGames ? '<button type="button" data-action="reset-device" data-name="' + escape(name) + '" aria-label="Reset device link for ' + escape(name) + '">Reset device</button>' : '') +
            '<button type="button" data-action="remove" data-name="' + escape(name) + '" aria-label="Remove ' + escape(name) + ' from group">Remove</button>'
          : '') + '</li>';
      }).join('')
      : '<li class="records-roster-empty">No names added to this group yet.</li>';
    element('recordPlayerNames').innerHTML = sortedRoster.map(name => '<option value="' + escape(name) + '"></option>').join('');
    renderStats(ratings);
    renderHallOfFame();
  }

  function renderStats(currentRatings) {
    const season = periodSeason();
    // Elo resets each season, so "All seasons" shows the current season's rating, labelled as such.
    const ratingSeason = season === 'all' ? currentSeason() : season;
    const ratings = season === 'all' ? currentRatings : calculateRatings(seasonGames(season));
    const games = periodGames();
    const players = new Map();
    const champions = new Map();
    games.forEach(game => game.players.forEach(player => {
      const key = playerKey(player.name);
      if (!players.has(key)) players.set(key, { key, name: player.name, games: 0, wins: 0, champions: new Map() });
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
    const emptyText = group.games.length ? 'No games in this period. Try another season or time range.' : 'Record a game to see standings.';
    const percentage = (wins, total) => Math.round(wins / total * 100) + '%';
    const record = (wins, total) => winCount(wins) + ' / ' + gameCount(total);
    const playerStandings = Array.from(players.values()).map(player => ({ ...player, stats: player, rating: ratings.get(player.key) || startingRating() }));
    playerStandings.sort((first, second) => compareStandings(first, second, element('playerStatsSort').value));
    const ownPlayer = playerKey(GoA.getPlayerName());
    element('recordsStatsList').innerHTML = playerStandings.length ? '<div class="records-list-heading"><span>PLAYER STANDINGS</span><span>WIN RATE</span></div>' + playerStandings.map(player => {
      const league = leagueFor(player.rating);
      const label = (season === 'all' ? 'Season ' + ratingSeason + ' ' : '') + (isPlaced(player.rating) ? leagueName(league) : ratingLabel(player.rating));
      const isOwnPlayer = ownPlayer && player.key === ownPlayer;
      return '<details class="records-stat' + (isOwnPlayer ? ' records-stat--self' : '') + sampleClass(player.games) + '"><summary' + sampleTitle(player.games) + '><span class="records-stat-player">' + leagueBadge(league, true) +
        '<span><strong>' + dashboardLink(player.name, ratingSeason) + '</strong>' + (isOwnPlayer ? ' <span class="records-stat-self-label">You</span>' : '') +
        '<small>' + player.wins + ' wins / ' + player.games + ' games · <span class="records-league records-league--' + league + '">' + label + '</span></small></span></span><b>' + percentage(player.wins, player.games) + '</b></summary><div class="records-champion-stats">' + Array.from(player.champions.entries()).sort((first, second) => second[1].games - first[1].games || championName(first[0]).localeCompare(championName(second[0]))).map(([id, champion]) => '<div class="records-champion-banner"' + championBanner(id) + '><img src="' + escape(GoA.charIconPath(id)) + '" alt=""><span>' + championPageLink(id) + '<small>' + champion.wins + ' wins / ' + champion.games + ' games</small></span><b>' + percentage(champion.wins, champion.games) + '</b></div>').join('') +
        '<button type="button" class="btn btn-sm btn-ghost records-view-dashboard" data-view-dashboard="' + escape(player.key) + '">View dashboard →</button></div></details>';
    }).join('') : '<div class="records-empty"><h3>No player stats yet</h3><p>' + emptyText + '</p></div>';

    const roles = selectedRoles();
    const matchAll = element('championStatsControls').querySelector('[name=championRoleMatch]:checked').value === 'all';
    const hasRole = id => {
      const championRoles = GoA.charData(id)?.roles || [];
      return !roles.length || (matchAll ? roles.every(name => championRoles.includes(name)) : roles.some(name => championRoles.includes(name)));
    };
    const roleTotals = new Map();
    champions.forEach((stats, id) => (GoA.charData(id)?.roles || []).forEach(name => {
      if (!roleTotals.has(name)) roleTotals.set(name, { games: 0, wins: 0 });
      roleTotals.get(name).games += stats.games;
      roleTotals.get(name).wins += stats.wins;
    }));
    const roleSummary = roleTotals.size ? '<div class="records-role-summary" aria-label="Win rate by role">' + Array.from(roleTotals.entries())
      .sort((first, second) => second[1].games - first[1].games || first[0].localeCompare(second[0]))
      .map(([name, stats]) => '<button type="button" class="records-role-chip' + (roles.includes(name) ? ' active' : '') + '" data-role="' + escape(name) + '" aria-pressed="' + roles.includes(name) + '" title="' + escape(record(stats.wins, stats.games)) + '">' +
        escape(name) + ' <b>' + percentage(stats.wins, stats.games) + '</b></button>').join('') + '</div>' : '';
    const championStandings = Array.from(champions.entries()).filter(([id]) => hasRole(id)).map(([id, stats]) => ({ name: championName(id), id, stats }));
    championStandings.sort((first, second) => compareStandings(first, second, element('championStatsSort').value));
    const unplayed = GoA.CHARACTERS.filter(champion => !champions.has(champion.id) && hasRole(champion.id))
      .sort((first, second) => first.name.localeCompare(second.name));
    const unplayedSection = games.length && unplayed.length ? '<details class="records-unplayed"><summary>Never played (' + unplayed.length + ')</summary><div class="records-unplayed-grid">' +
      unplayed.map(champion => '<span class="records-champion-banner"' + championBanner(champion.id) + '><img src="' + escape(GoA.charIconPath(champion.id)) + '" alt="">' + championPageLink(champion.id) + '</span>').join('') + '</div></details>' : '';
    element('recordsChampionStatsList').innerHTML = championStandings.length
      ? roleSummary + '<div class="records-list-heading"><span>CHAMPION STANDINGS</span><span>WIN RATE</span></div><div class="records-champion-standings">' + championStandings.map(champion =>
        '<div class="records-stat records-champion-total records-champion-banner' + sampleClass(champion.stats.games) + '"' + sampleTitle(champion.stats.games) + championBanner(champion.id) + '><img src="' + escape(GoA.charIconPath(champion.id)) + '" alt=""><span><strong>' + championPageLink(champion.id) + '</strong><small>' + record(champion.stats.wins, champion.stats.games) +
        ' · picked in ' + percentage(champion.stats.games, games.length) + ' of games</small><em class="records-champion-tile-games">' + gameCount(champion.stats.games) + '</em></span><b>' + percentage(champion.stats.wins, champion.stats.games) + '</b></div>').join('') + '</div>' + unplayedSection
      : (roles.length && games.length ? roleSummary + '<div class="records-empty"><h3>No ' + escape(roles.join(matchAll ? ' + ' : ' or ')) + ' champions played</h3><p>Try other roles.</p></div>' + unplayedSection
        : '<div class="records-empty"><h3>No champion stats yet</h3><p>' + emptyText + '</p></div>');
  }

  const maxRecordPlayers = 10;
  const teamLabels = { blue: 'Blue', orange: 'Orange' };
  const otherTeam = team => team === 'blue' ? 'orange' : 'blue';
  const nameKey = value => normalizeName(value).toLowerCase();
  const playerRows = () => Array.from(element('recordPlayers').querySelectorAll('.records-player-row'));
  const teamRows = team => element('recordPlayers').querySelector('[data-team="' + team + '"] .records-team-rows');
  const rowTeam = row => row.closest('[data-team]').dataset.team;
  let activePlayerInput = null;
  let championPickerRow = null;

  function clearPlayers() {
    teamRows('blue').innerHTML = '';
    teamRows('orange').innerHTML = '';
    activePlayerInput = null;
  }

  function setChampion(row, id) {
    const champion = GoA.charData(id);
    const button = row.querySelector('.records-champion-button');
    row.querySelector('[name=champion]').value = champion ? id : '';
    button.querySelector('img').src = GoA.charIconPath(champion ? id : '');
    button.querySelector('span').textContent = champion ? champion.name : 'Select champion';
    button.classList.toggle('records-champion-button--empty', !champion);
  }

  function updatePlayerForm() {
    const rows = playerRows();
    element('recordPlayers').querySelectorAll('[data-add-team]').forEach(button => { button.disabled = rows.length >= maxRecordPlayers; });
    const blueSize = teamRows('blue').children.length;
    const balanced = blueSize === teamRows('orange').children.length;
    element('recordTeamSize').querySelectorAll('[data-team-size]').forEach(button => {
      button.setAttribute('aria-pressed', String(balanced && blueSize === Number(button.dataset.teamSize)));
    });
    rows.forEach(row => {
      const label = 'Move player to ' + teamLabels[otherTeam(rowTeam(row))] + ' team';
      const swap = row.querySelector('.records-swap-team');
      swap.setAttribute('aria-label', label);
      swap.title = label;
    });
    const usedNames = new Set(rows.map(row => nameKey(row.querySelector('[name=player]').value)).filter(Boolean));
    element('recordRosterChips').querySelectorAll('[data-roster-name]').forEach(chip => { chip.disabled = usedNames.has(nameKey(chip.dataset.rosterName)); });
    saveDraft();
  }

  const draftKey = gameId => 'goa_record_draft_' + group.code + (gameId === null ? '' : ':' + gameId);

  function formSnapshot() {
    const form = element('recordGameForm');
    return {
      winner: form.elements.winner.value, winType: form.elements.winType.value,
      playedOn: form.elements.playedOn.value, dayNumber: form.elements.dayNumber.value,
      players: playerRows().map(row => ({ name: row.querySelector('[name=player]').value, champion: row.querySelector('[name=champion]').value, team: rowTeam(row) })),
    };
  }

  // Keeps unsaved form changes in this browser until the game is saved, cancelled or deleted.
  function saveDraft() {
    if (!draftReady || !group || element('gameFormSection').hidden) return;
    const snapshot = JSON.stringify(formSnapshot());
    if (snapshot === draftBaseline) storage.remove(draftKey(editingGameId));
    else storage.set(draftKey(editingGameId), snapshot);
  }

  function readDraft(gameId) {
    try {
      const draft = JSON.parse(storage.get(draftKey(gameId)));
      return draft && Array.isArray(draft.players) ? draft : null;
    } catch (error) { return null; }
  }

  const clearDraft = gameId => { if (group) storage.remove(draftKey(gameId)); };

  function updateWinnerColumns() {
    const winner = element('recordGameForm').elements.winner.value;
    element('recordPlayers').querySelectorAll('.records-team-column').forEach(column => {
      column.classList.toggle('records-team-column--winner', column.dataset.team === winner);
    });
  }

  function renderRosterChips() {
    const names = Array.from(element('recordPlayerNames').options).map(option => option.value);
    element('recordRosterPicker').hidden = !names.length;
    element('recordRosterChips').innerHTML = names.map(name => '<button type="button" class="records-roster-chip" data-roster-name="' + escape(name) + '">' + escape(name) + '</button>').join('');
  }

  function addPlayer(team, player) {
    if (playerRows().length >= maxRecordPlayers) return null;
    const row = document.createElement('div');
    row.className = 'records-player-row';
    row.innerHTML = '<label class="records-player-name">Player<input type="text" name="player" maxlength="30" list="recordPlayerNames" placeholder="Player name" autocomplete="off" required></label>' +
      '<label class="records-champion-field">Champion<button type="button" class="records-champion-button" aria-haspopup="dialog"><img src="" alt=""><span></span></button><input type="hidden" name="champion"></label>' +
      '<button class="records-swap-team" type="button">⇄</button>' +
      '<button class="records-remove" type="button" title="Remove player" aria-label="Remove player">×</button>';
    if (player) row.querySelector('[name=player]').value = player.name;
    setChampion(row, player ? player.champion : '');
    teamRows(team === 'orange' ? 'orange' : 'blue').appendChild(row);
    updatePlayerForm();
    return row;
  }

  function resizeRecordTeams(size) {
    const teams = Object.keys(teamLabels);
    // Trim both teams before adding rows so an uneven lineup at the cap can be resized.
    for (const team of teams) {
      const rows = teamRows(team);
      while (rows.children.length > size) {
        const emptyRow = Array.from(rows.children).reverse().find(row =>
          !row.querySelector('[name=player]').value.trim() && !row.querySelector('[name=champion]').value);
        (emptyRow || rows.lastElementChild).remove();
      }
    }
    for (const team of teams) {
      for (let count = teamRows(team).children.length; count < size; count++) addPlayer(team);
    }
    updatePlayerForm();
  }

  function renderChampionGrid() {
    const query = element('championSearch').value.trim().toLowerCase();
    const current = championPickerRow.querySelector('[name=champion]').value;
    const takenBy = new Map(playerRows().filter(row => row !== championPickerRow && row.querySelector('[name=champion]').value)
      .map(row => [row.querySelector('[name=champion]').value, normalizeName(row.querySelector('[name=player]').value)]));
    const matches = champion => champion.name.toLowerCase().includes(query);
    const champions = GoA.CHARACTERS.filter(matches);
    const upcoming = GoA.UPCOMING_CHAMPIONS.filter(matches);
    element('championGrid').innerHTML = champions.length || upcoming.length ? champions.map(champion => {
      const taken = takenBy.has(champion.id);
      const title = taken ? (takenBy.get(champion.id) ? 'Picked by ' + takenBy.get(champion.id) : 'Already picked') : champion.name;
      return '<button type="button" class="records-champion-option" data-champion="' + escape(champion.id) + '" aria-pressed="' + (champion.id === current) + '" title="' + escape(title) + '"' + (taken ? ' disabled' : '') + '><img src="' + escape(GoA.charIconPath(champion.id)) +       '" alt=""><span>' + escape(champion.name) + '</span></button>';
    }).join('') + GoA.upcomingChampionsMarkup(upcoming) : '<p class="records-champion-empty">No champions match.</p>';
  }

  function openChampionPicker(row) {
    championPickerRow = row;
    const playerName = normalizeName(row.querySelector('[name=player]').value);
    element('championPickerTitle').textContent = 'Choose a champion' + (playerName ? ' for ' + playerName : '');
    element('championSearch').value = '';
    renderChampionGrid();
    element('championPicker').showModal();
    // Avoid popping up the on-screen keyboard over the grid on touch devices.
    if (window.matchMedia('(pointer: fine)').matches) element('championSearch').focus();
  }

  function chooseChampion(id) {
    setChampion(championPickerRow, id);
    saveDraft();
    element('championPicker').close();
    championPickerRow.querySelector('.records-champion-button').focus();
  }

  element('recordTeamSize').addEventListener('click', event => {
    const button = event.target.closest('[data-team-size]');
    if (button) resizeRecordTeams(Number(button.dataset.teamSize));
  });
  element('recordPlayers').addEventListener('click', event => {
    const column = event.target.closest('.records-team-column');
    if (column && !event.target.closest('button, input, label, a, select, .records-player-row')) {
      const radio = column.querySelector('[name=winner]');
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    const add = event.target.closest('[data-add-team]');
    if (add) { addPlayer(add.dataset.addTeam); return; }
    const row = event.target.closest('.records-player-row');
    if (!row) return;
    if (event.target.closest('.records-remove')) { row.remove(); updatePlayerForm(); }
    else if (event.target.closest('.records-swap-team')) { teamRows(otherTeam(rowTeam(row))).appendChild(row); updatePlayerForm(); }
    else if (event.target.closest('.records-champion-button')) openChampionPicker(row);
  });
  element('recordPlayers').addEventListener('input', updatePlayerForm);
  element('recordPlayers').addEventListener('focusin', event => { if (event.target.name === 'player') activePlayerInput = event.target; });
  element('recordRosterChips').addEventListener('click', event => {
    const chip = event.target.closest('[data-roster-name]');
    if (!chip || chip.disabled) return;
    const isEmpty = input => !input.value.trim();
    let input = activePlayerInput && activePlayerInput.isConnected && isEmpty(activePlayerInput)
      ? activePlayerInput
      : playerRows().map(row => row.querySelector('[name=player]')).find(isEmpty);
    if (!input) {
      const row = addPlayer(teamRows('blue').children.length <= teamRows('orange').children.length ? 'blue' : 'orange');
      if (!row) { status('All ' + maxRecordPlayers + ' player slots are filled.', true); return; }
      input = row.querySelector('[name=player]');
    }
    input.value = chip.dataset.rosterName;
    activePlayerInput = null;
    updatePlayerForm();
  });
  element('championSearch').addEventListener('input', renderChampionGrid);
  element('championSearch').addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const option = element('championGrid').querySelector('[data-champion]:not(:disabled)');
    if (option) chooseChampion(option.dataset.champion);
  });
  element('championGrid').addEventListener('click', event => {
    const option = event.target.closest('[data-champion]');
    if (option && !option.disabled) chooseChampion(option.dataset.champion);
  });
  element('closeChampionPicker').addEventListener('click', () => element('championPicker').close());
  element('championPicker').addEventListener('click', event => {
    if (event.target !== element('championPicker')) return;
    const box = element('championPicker').getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) element('championPicker').close();
  });

  element('btnRecords').addEventListener('click', async () => {
    showRecordsScreen();
    const code = storage.get('goa_record_group') || '';
    element('groupCodeInput').value = code;
    applyingRoute = true;
    showRecordTab('home');
    selectView('entry');
    applyingRoute = false;
    // Members go straight back to their last group; Change group still leads to the entry screen.
    if (code && storage.get(memberStorageKey) === code && normalizeName(GoA.getPlayerName()) &&
        await openGroup(code, '', false, { expectMember: true })) return;
    syncUrl();
  });
  element('recordsHome').addEventListener('click', () => { closeRecordsScreen(); syncUrl(); });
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
      resetHistoryFilters();
      dashboardPlayer = null;
      dashboardSeason = null;
      group = { code: created.code, games: [], playerNames: created.playerNames || [name], creatorNames: [], isCreator: !!created.creatorToken, canManageSeasons: !!created.creatorToken, canManageGames: !!created.creatorToken, creatorToken: created.creatorToken || '', deletedGames: [], verifiedPlayer: created.playerToken ? name : null, linkedPlayers: created.playerToken ? [name] : [] };
      if (created.playerToken) storage.set(playerTokenKey(group.code, name), created.playerToken);
      let tokenSaved = true;
      if (group.creatorToken) {
        try { localStorage.setItem('goa_record_creator_' + group.code, group.creatorToken); }
        catch (error) { tokenSaved = false; }
      }
      try { localStorage.setItem('goa_record_group', group.code); } catch (error) {}
      storage.set(memberStorageKey, group.code);
      hideUndo();
      element('recordsCode').textContent = group.code;
      element('groupCodeInput').value = group.code;
      renderGroup();
      selectView('group');
      if (!tokenSaved) status('Creator access could not be saved on this browser. Season management will not be available after you leave.', true);
    } catch (error) { status(error.message, true); }
    button.disabled = false;
  });
  element('createGroupCodeInput').addEventListener('input', event => {
    event.currentTarget.value = event.currentTarget.value.toUpperCase();
  });
  element('joinGroupForm').addEventListener('submit', async event => {
    event.preventDefault();
    const name = normalizeName(GoA.getPlayerName());
    const spectator = !name || event.submitter === element('spectateGroup');
    const buttons = Array.from(event.currentTarget.querySelectorAll('button[type=submit]'));
    buttons.forEach(button => { button.disabled = true; });
    await openGroup(element('groupCodeInput').value.trim(), spectator ? '' : name, spectator);
    buttons.forEach(button => { button.disabled = false; });
  });
  element('addGroupPlayerForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (!group || group.spectator) { status('Spectator mode is view only.', true); return; }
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
        body: JSON.stringify({ name, actorName: GoA.getPlayerName() }),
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
      : action === 'reset-device' ? 'Reset the device link for ' + name + '? The next browser that opens the group as ' + name + ' can delete and restore their games.'
        : 'Remove ' + name + ' from the group? Existing games and statistics will be kept.';
    if (!window.confirm(message)) return;
    button.disabled = true;
    status({ grant: 'Granting creator access...', 'reset-device': 'Resetting device link...' }[action] || 'Removing player...');
    try {
      const result = await request('/api/groups/' + encodeURIComponent(group.code) + '/manage-players', {
        method: 'POST',
        headers: changeHeaders(group.code),
        body: JSON.stringify({ action, name, creatorToken: group.creatorToken, actorName: GoA.getPlayerName() }),
      });
      if (action === 'reset-device') {
        group.linkedPlayers = result.linkedPlayers;
        if (playerKey(name) === playerKey(GoA.getPlayerName())) {
          storage.remove(playerTokenKey(group.code, name));
          group.verifiedPlayer = null;
        }
        renderGroup();
        status('Device link reset for ' + name + '.');
        return;
      }
      group.playerNames = result.playerNames;
      group.creatorNames = result.creatorNames;
      group.isCreator = result.isCreator;
      if (action === 'remove') group.linkedPlayers = (group.linkedPlayers || []).filter(value => playerKey(value) !== playerKey(name));
      renderGroup();
      status(action === 'grant' ? 'Creator access granted.' : 'Player removed from the group.');
    } catch (error) { status(error.message, true); button.disabled = false; }
  });
  element('recordsJoinRequestList').addEventListener('click', async event => {
    const button = event.target.closest('button[data-request-action]');
    if (!button || !group || group.spectator) return;
    button.disabled = true;
    try {
      const result = await request('/api/groups/' + encodeURIComponent(group.code) + '/join-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: button.dataset.name, action: button.dataset.requestAction, actorName: GoA.getPlayerName() }),
      });
      group.playerNames = result.playerNames;
      group.joinRequests = result.joinRequests;
      renderGroup();
      status(button.dataset.requestAction === 'approve' ? 'Player accepted into the group.' : 'Join request denied.');
    } catch (error) { status(error.message, true); button.disabled = false; }
  });
  element('changeGroup').addEventListener('click', () => selectView('entry'));
  async function changeSeason(action) {
    if (!group || !group.canManageSeasons || group.spectator) {
      status('Only the original group creator can manage seasons.', true);
      return;
    }
    const target = group;
    const season = currentSeason();
    const message = action === 'end'
      ? 'End Season ' + season + ' and start Season ' + (season + 1) + '? Its matches and leaderboard will be archived as read-only. Everyone starts unranked with 0/' + placementGames + ' placements. You can undo this until the first game is recorded in the new season.'
      : 'Undo the end of Season ' + (season - 1) + '? Its matches will be editable again and its Elo and placements will be restored.';
    if (!window.confirm(message)) return;
    const buttons = [element('endSeason'), element('undoSeason')];
    buttons.forEach(button => { button.disabled = true; });
    status('Changing season...');
    try {
      const result = await request('/api/groups/' + encodeURIComponent(target.code) + '/season', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Creator-Token': target.creatorToken },
        body: JSON.stringify({ action, expectedSeason: season }),
      });
      if (group === target) {
        group.currentSeason = result.currentSeason;
        group.canUndoSeasonEnd = result.canUndoSeasonEnd;
        dashboardSeason = null;
        renderGroup();
        status('Season ' + currentSeason() + (action === 'end' ? ' started.' : ' restored.'));
      }
    } catch (error) {
      if (group === target) status(error.message, true);
    } finally { buttons.forEach(button => { button.disabled = false; }); }
  }
  element('endSeason').addEventListener('click', () => changeSeason('end'));
  element('undoSeason').addEventListener('click', () => changeSeason('undo'));
  element('copyGroupCode').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(group.code); status('Group code copied.'); }
    catch (error) { status('Select and copy the group code above.'); }
  });
  element('exportGroupBackup').addEventListener('click', async event => {
    const button = event.currentTarget;
    const code = group.code;
    button.disabled = true;
    status('Preparing backup...');
    try {
      const backup = await request('/api/groups/' + encodeURIComponent(code) + '/backup');
      const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'goa-group-' + code + '-backup.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      status('Backup downloaded.');
    } catch (error) { status(error.message, true); }
    button.disabled = false;
  });
  element('restoreGroupBackup').addEventListener('click', async event => {
    if (!group || group.spectator) { status('Spectator mode is view only.', true); return; }
    const button = event.currentTarget;
    const target = group;
    const fileInput = element('importGroupBackup');
    const file = fileInput.files[0];
    if (!file) { status('Choose a backup file to restore.', true); return; }
    if (file.size > 10 * 1024 * 1024) { status('Backup files must be 10 MB or smaller.', true); return; }
    let backup;
    try { backup = JSON.parse(await file.text()); }
    catch (error) { status('Could not read the backup JSON file.', true); return; }
    if (!backup || backup.format !== 'goa-group-backup' || backup.version !== 1 || !Array.isArray(backup.games) || !Array.isArray(backup.playerNames)) {
      status('Invalid or unsupported group backup.', true);
      return;
    }
    if (backup.games.length > 1000) { status('Backups cannot contain more than 1,000 games.', true); return; }
    if (group !== target) { status('The group changed. Choose the backup again.', true); return; }
    const seasonWarning = backup.currentSeason !== undefined && backup.currentSeason !== currentSeason()
      ? ' This also changes the current season to Season ' + backup.currentSeason + '.' : '';
    if (!window.confirm('Restore ' + backup.games.length + ' games and ' + backup.playerNames.length + ' player names in group ' + target.code + ' from this backup?' + seasonWarning + ' Archived matches must remain unchanged. This cannot be undone.')) return;
    button.disabled = true;
    status('Restoring backup...');
    try {
      const restored = await request('/api/groups/' + encodeURIComponent(target.code) + '/backup', {
        method: 'PUT', headers: { 'Content-Type': 'application/json', ...(target.creatorToken ? { 'X-Creator-Token': target.creatorToken } : {}) }, body: JSON.stringify(backup),
      });
      if (group === target) {
        group.games = restored.games;
        group.playerNames = restored.playerNames;
        group.currentSeason = restored.currentSeason ?? currentSeason();
        group.canUndoSeasonEnd = restored.canUndoSeasonEnd;
        resetHistoryFilters();
        renderGroup();
      }
      fileInput.value = '';
      status('Backup restored. Group code and creator access are unchanged.');
    } catch (error) { status(error.message, true); }
    button.disabled = false;
  });
  const recordTabs = { home: 'recordsHomePanel', history: 'recordsHistory', dashboard: 'recordsDashboard', stats: 'recordsStats', champions: 'recordsChampionStats', fame: 'recordsHallOfFame' };
  function showRecordTab(tab, replaceUrl = false) {
    activeChampionId = null;
    championHistoryEntry = false;
    championPageRequestId++;
    visibleChampionCards = [];
    element('recordsChampionPage').hidden = true;
    element('recordsTabs').hidden = false;
    const preview = element('recordsCardPreview');
    if (preview.open) preview.close();
    Object.keys(recordTabs).forEach(name => { element(name + 'Tab').setAttribute('aria-selected', String(name === tab)); element(recordTabs[name]).hidden = name !== tab; });
    element('recordsPeriodFilters').hidden = !['history', 'stats', 'champions'].includes(tab);
    activeRecordTab = tab;
    updateFiltersToggle();
    if (tab === 'dashboard') checkDashboardCelebrations();
    else element('dashboardCelebrations').replaceChildren();
    syncUrl(replaceUrl);
  }
  function loadChampionCardCatalog() {
    if (!championCardCatalogPromise) {
      championCardCatalogPromise = fetch('cards/cards.json')
        .then(response => {
          if (!response.ok) throw new Error('Card catalog request failed (' + response.status + ').');
          return response.json();
        })
        .then(catalog => {
          if (!catalog || !Array.isArray(catalog.cards)) throw new Error('Card catalog has an invalid format.');
          return catalog.cards;
        })
        .catch(error => {
          championCardCatalogPromise = null;
          throw error;
        });
    }
    return championCardCatalogPromise;
  }
  function openChampionPage(id) {
    const champion = GoA.charData(id);
    if (!champion) { status('Champion not found.', true); return; }
    activeChampionId = champion.id;
    championHistoryEntry = !applyingRoute;
    const requestId = ++championPageRequestId;
    visibleChampionCards = [];
    Object.values(recordTabs).forEach(panelId => { element(panelId).hidden = true; });
    element('recordsTabs').hidden = true;
    element('recordsPeriodFilters').hidden = true;
    element('recordsChampionPage').hidden = false;
    element('recordsChampionPageTitle').textContent = champion.name;
    element('recordsChampionDetails').textContent = [champion.subtitle, champion.roles.join(' · ')].filter(Boolean).join(' · ');
    const art = element('recordsChampionArt');
    art.src = GoA.charAvatarPath(champion.id);
    art.alt = 'Full artwork for ' + champion.name;
    element('recordsChampionCardCount').textContent = '';
    element('recordsChampionCardList').replaceChildren();
    const cardStatus = element('recordsChampionCardStatus');
    cardStatus.classList.remove('is-error');
    cardStatus.textContent = 'Loading cards...';
    syncUrl();

    loadChampionCardCatalog().then(cards => {
      if (requestId !== championPageRequestId || activeChampionId !== champion.id) return;
      visibleChampionCards = cards.filter(card => card.championId === champion.id);
      if (!visibleChampionCards.length) throw new Error('No cards are mapped to ' + champion.name + '.');
      const fragment = document.createDocumentFragment();
      visibleChampionCards.forEach(card => {
        const item = document.createElement('li');
        item.className = 'records-champion-card';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'records-champion-card-open';
        button.dataset.championCard = card.id;
        button.setAttribute('aria-label', 'View ' + card.name);
        const image = document.createElement('img');
        image.src = card.image;
        image.alt = card.name + ' card';
        image.loading = 'lazy';
        image.decoding = 'async';
        const details = document.createElement('span');
        details.className = 'records-champion-card-info';
        const name = document.createElement('strong');
        name.textContent = card.name;
        const metadata = document.createElement('small');
        metadata.textContent = [card.pack, card.color, card.level ? 'Level ' + card.level : ''].filter(Boolean).join(' · ');
        details.append(name, metadata);
        button.append(image, details);
        item.appendChild(button);
        fragment.appendChild(item);
      });
      element('recordsChampionCardList').replaceChildren(fragment);
      element('recordsChampionCardCount').textContent = '(' + visibleChampionCards.length + ')';
      cardStatus.textContent = visibleChampionCards.length + ' cards for ' + champion.name + '.';
    }).catch(error => {
      if (requestId !== championPageRequestId || activeChampionId !== champion.id) return;
      console.error('Could not load cards for ' + champion.name + '.', error);
      cardStatus.textContent = 'Could not load ' + champion.name + '\'s cards: ' + error.message;
      cardStatus.classList.add('is-error');
    });
  }
  element('recordsChampionCardList').addEventListener('error', event => {
    if (event.target instanceof HTMLImageElement && activeChampionId) {
      const message = 'Could not load the image for ' + event.target.alt + '.';
      element('recordsChampionCardStatus').textContent = message;
      element('recordsChampionCardStatus').classList.add('is-error');
    }
  }, true);
  element('recordsChampionArt').addEventListener('error', () => {
    if (!activeChampionId) return;
    const message = 'Could not load ' + championName(activeChampionId) + ' artwork.';
    element('recordsChampionCardStatus').textContent = message;
    element('recordsChampionCardStatus').classList.add('is-error');
  });
  element('records').addEventListener('click', event => {
    const championLink = event.target.closest('[data-champion-page]');
    if (championLink) {
      event.preventDefault();
      openChampionPage(championLink.dataset.championPage);
      return;
    }
    const cardButton = event.target.closest('[data-champion-card]');
    if (!cardButton) return;
    const card = visibleChampionCards.find(item => item.id === cardButton.dataset.championCard);
    if (!card || !activeChampionId) return;
    element('recordsCardPreviewTitle').textContent = card.name;
    element('recordsCardPreviewChampion').textContent = championName(activeChampionId);
    const image = element('recordsCardPreviewImage');
    image.src = card.image;
    image.alt = card.name + ' card';
    element('recordsCardPreview').showModal();
  });
  element('recordsChampionBack').addEventListener('click', () => {
    if (!activeChampionId) return;
    if (championHistoryEntry) {
      championHistoryEntry = false;
      window.history.back();
    } else showRecordTab(activeRecordTab, true);
  });
  element('recordsCardPreviewImage').addEventListener('error', () => {
    if (activeChampionId) {
      const message = 'Could not load the image for ' + element('recordsCardPreviewTitle').textContent + '.';
      element('recordsChampionCardStatus').textContent = message;
      element('recordsChampionCardStatus').classList.add('is-error');
    }
  });
  Object.keys(recordTabs).forEach(tab => element(tab + 'Tab').addEventListener('click', () => { highlightGameId = null; showRecordTab(tab); }));
  element('dashboardPlayer').addEventListener('change', event => {
    element('dashboardCelebrations').replaceChildren();
    dashboardPlayer = event.target.value;
    renderDashboard();
    checkDashboardCelebrations();
    syncUrl(true);
  });
  element('dashboardCelebrations').addEventListener('click', event => {
    const challenge = event.target.closest('[data-celebration-challenge]');
    if (challenge) {
      showDashboardView('challenges');
      const card = Array.from(element('dashboardPanel-challenges').querySelectorAll('[data-challenge]'))
        .find(item => item.dataset.challenge === challenge.dataset.celebrationChallenge);
      if (card) {
        card.closest('details').open = true;
        card.scrollIntoView({ block: 'center' });
        card.focus({ preventScroll: true });
      } else {
        status('Could not find that challenge on your dashboard.', true);
      }
      return;
    }
    if (event.target.closest('#dismissDashboardCelebrations')) {
      element('dashboardCelebrations').replaceChildren();
      element('dashboardPlayer').focus();
    }
  });
  element('dashboardSeason').addEventListener('change', event => {
    dashboardSeason = Number(event.target.value);
    renderDashboard();
    syncUrl(true);
  });
  element('dashboardRange').addEventListener('change', () => renderDashboard());
  element('copyDashboardLink').addEventListener('click', async event => {
    const button = event.currentTarget;
    const select = element('dashboardPlayer');
    if (!group || group.spectator || !select.value) return;
    const name = select.selectedOptions[0].textContent;
    button.disabled = true;
    status('Creating share link...');
    try {
      const { token } = await request('/api/groups/' + encodeURIComponent(group.code) + '/dashboard-shares', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, actorName: GoA.getPlayerName() }),
      });
      const url = new URL(window.location.href);
      url.search = '';
      url.hash = '';
      url.searchParams.set('dashboard', token);
      try {
        await navigator.clipboard.writeText(url.href);
        status('Share link copied. It opens a read-only dashboard for ' + name + '.');
      } catch (error) { status('Copy this read-only share link: ' + url.href); }
    } catch (error) { status(error.message, true); }
    button.disabled = false;
  });
  element('recordsDashboardContent').addEventListener('change', event => {
    if (event.target.id !== 'dashboardTeammateSort') return;
    dashboardTeammateSort = event.target.value;
    renderDashboard();
    element('dashboardTeammateSort').focus();
  });
  element('dashboardSettings').addEventListener('change', async event => {
    const settingIds = ['dashboardChampion', 'dashboardAccent',
      ...dashboardLineupSlots.map(([slot]) => 'dashboard' + slot[0].toUpperCase() + slot.slice(1) + 'Champion')];
    if (!settingIds.includes(event.target.id)) return;
    const settingsStatus = message => { element('dashboardSettingsStatus').textContent = message; };
    const name = GoA.getPlayerName();
    if (!group || group.spectator || element('dashboardPlayer').value !== playerKey(name)) {
      status('You can only customize your own dashboard.', true);
      settingsStatus('You can only customize your own dashboard.');
      return;
    }
    const code = group.code;
    const controls = settingIds.map(element);
    const lineup = Object.fromEntries(dashboardLineupSlots.map(([slot]) => [
      slot, element('dashboard' + slot[0].toUpperCase() + slot.slice(1) + 'Champion').value,
    ]));
    const selectedLineup = Object.values(lineup).filter(Boolean);
    if (new Set(selectedLineup).size !== selectedLineup.length) {
      status('Choose a different champion for each lineup slot.', true);
      settingsStatus('Choose a different champion for each lineup slot.');
      renderDashboard();
      event.target.focus();
      return;
    }
    controls.forEach(control => { control.disabled = true; });
    status('Saving dashboard preference...');
    settingsStatus('Saving...');
    try {
      const result = await request('/api/groups/' + encodeURIComponent(code) + '/dashboard-preference', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          champion: element('dashboardChampion').value,
          accent: element('dashboardAccent').value,
          lineup,
        }),
      });
      if (group && group.code === code) {
        group.dashboardPreferences = (group.dashboardPreferences || []).filter(entry => playerKey(entry.name) !== playerKey(name));
        const preference = result.preference;
        if (preference.champion || preference.accent !== 'auto' || Object.values(preference.lineup).some(Boolean)) {
          group.dashboardPreferences.push(preference);
        }
        renderDashboard();
        status('Dashboard preference saved.');
        settingsStatus('Saved.');
      }
    } catch (error) {
      if (group && group.code === code) { renderDashboard(); status(error.message, true); settingsStatus(error.message); }
    }
    if (element('dashboardSettings').open) event.target.focus();
  });
  element('dashboardSettings').addEventListener('close', () => {
    element('dashboardSettingsStatus').textContent = '';
    const opener = document.getElementById('dashboardSettingsButton');
    if (opener) opener.focus();
  });
  element('dashboardSettings').addEventListener('click', event => {
    if (event.target === event.currentTarget) event.currentTarget.close();
  });
  element('recordsDashboardContent').addEventListener('click', event => {
    if (event.target.closest('#dashboardSettingsButton')) { element('dashboardSettings').showModal(); element('dashboardChampion').focus(); return; }
    const viewTab = event.target.closest('[data-dashboard-view]');
    if (viewTab) { showDashboardView(viewTab.dataset.dashboardView); return; }
    const more = event.target.closest('.records-dashboard-more');
    if (more) {
      const extraRows = element(more.getAttribute('aria-controls'));
      const expanded = extraRows.hidden;
      extraRows.hidden = !expanded;
      more.setAttribute('aria-expanded', String(expanded));
      more.textContent = expanded ? 'Show less' : 'Load more';
      return;
    }
    const button = event.target.closest('[data-dashboard-game]');
    if (!button) return;
    resetHistoryFilters();
    const game = group.games.find(item => item.id === button.dataset.dashboardGame);
    if (game && !periodGames().includes(game)) {
      periodSeasonChoice = (game.season ?? 1) === currentSeason() ? null : game.season ?? 1;
      element('recordsPeriodRange').value = 'all';
      renderGroup();
    }
    const index = periodGames().indexOf(game);
    if (index >= historyLimit) historyLimit = Math.ceil((index + 1) / historyPageSize) * historyPageSize;
    renderHistory();
    showRecordTab('history');
    const match = Array.from(element('recordsHistoryResults').querySelectorAll('[data-game-id]'))
      .find(article => article.dataset.gameId === button.dataset.dashboardGame);
    if (match) { match.scrollIntoView({ block: 'center' }); match.focus({ preventScroll: true }); }
  });
  element('recordsDashboardContent').addEventListener('keydown', event => {
    const viewTab = event.target.closest('[data-dashboard-view]');
    if (!viewTab) return;
    const views = dashboardViews.map(([view]) => view);
    const index = views.indexOf(viewTab.dataset.dashboardView);
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: views.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const view = views[(next + views.length) % views.length];
    showDashboardView(view);
    element('dashboardView-' + view).focus();
  });
  element('historyChampionFilter').innerHTML += GoA.CHARACTERS.map(champion => '<option value="' + escape(champion.id) + '">' + escape(champion.name) + '</option>').join('');
  element('championRoleFilter').innerHTML += Array.from(new Set(GoA.CHARACTERS.flatMap(champion => champion.roles || []))).sort()
    .map(role => '<label><input type="checkbox" name="championRole" value="' + escape(role) + '">' + escape(role) + '</label>').join('');
  element('recordsChampionPreview').innerHTML = GoA.upcomingChampionsMarkup(GoA.UPCOMING_CHAMPIONS);
  const homeChampionPreview = element('recordsHomeChampionPreview');
  homeChampionPreview.innerHTML = GoA.upcomingChampionsMarkup(GoA.UPCOMING_CHAMPIONS, { openArtwork: true });
  homeChampionPreview.addEventListener('click', event => {
    const button = event.target.closest('[data-preview-champion]');
    if (!button) return;
    const champion = GoA.UPCOMING_CHAMPIONS.find(item => item.name === button.dataset.previewChampion);
    if (!champion) { GoA.toast('Champion artwork is unavailable.'); return; }
    element('recordsChampionArtworkTitle').textContent = champion.name;
    const image = element('recordsChampionArtworkImage');
    image.alt = 'Full artwork for ' + champion.name;
    image.src = champion.portrait;
    element('recordsChampionArtwork').showModal();
  });
  const refilterHistory = () => { historyLimit = historyPageSize; renderHistory(); };
  element('historyPlayerFilter').addEventListener('input', refilterHistory);
  ['historyWithFilter', 'historyChampionFilter', 'historyTeamSizeFilter', 'historyWinTypeFilter', 'historyWinnerFilter'].forEach(id => element(id).addEventListener('change', refilterHistory));
  element('clearHistoryFilters').addEventListener('click', () => { resetHistoryFilters(); renderHistory(); });
  element('toggleRecordsFilters').addEventListener('click', event => {
    const open = element('recordsGroup').classList.toggle('records-filters-open');
    event.currentTarget.setAttribute('aria-expanded', String(open));
  });
  element('recordsPeriodSeason').addEventListener('change', event => {
    periodSeasonChoice = event.target.value === 'all' ? 'all' : Number(event.target.value);
    historyLimit = historyPageSize;
    renderGroup();
    syncUrl(true);
  });
  element('recordsPeriodRange').addEventListener('change', () => { historyLimit = historyPageSize; renderGroup(); });
  function openPlayerDashboard(button) {
    element('dashboardCelebrations').replaceChildren();
    dashboardPlayer = button.dataset.viewDashboard;
    dashboardSeason = Number(button.dataset.dashboardSeason) || currentSeason();
    renderDashboard();
    showRecordTab('dashboard');
    element('dashboardPlayer').focus();
  }
  element('recordsHistoryResults').addEventListener('click', event => {
    if (event.target.closest('[data-show-more-history]')) {
      historyLimit += historyPageSize;
      renderHistory();
      return;
    }
    const player = event.target.closest('[data-view-dashboard]');
    if (player) { openPlayerDashboard(player); return; }
  });
  element('recordsStatsList').addEventListener('click', event => {
    const button = event.target.closest('[data-view-dashboard]');
    if (!button) return;
    event.preventDefault();
    openPlayerDashboard(button);
  });
  element('championRoleFilter').addEventListener('change', renderGroup);
  element('championStatsControls').querySelectorAll('[name=championRoleMatch]').forEach(input => input.addEventListener('change', renderGroup));
  element('recordsChampionStatsList').addEventListener('click', event => {
    const chip = event.target.closest('[data-role]');
    if (!chip) return;
    const checkbox = element('championRoleFilter').querySelector('input[value="' + CSS.escape(chip.dataset.role) + '"]');
    if (checkbox) checkbox.checked = !checkbox.checked;
    renderGroup();
  });
  element('playerStatsSort').addEventListener('change', renderGroup);
  element('championStatsSort').addEventListener('change', renderGroup);
  let editingDay = null;
  function nextDayNumber(date) {
    return group.games.filter(game => game.id !== editingGameId && gameDateValue(game.createdAt) === date).length + 1;
  }
  function showGameForm(game, copy = false) {
    if (!group || group.spectator) { status('Spectator mode is view only.', true); return; }
    if (game && !copy && archivedGame(game)) { status('Archived seasons are read-only.', true); return; }
    if (element('gameFormSection').hidden) {
      formOrigin = { tab: activeRecordTab, scrollY: window.scrollY, gameId: game && !copy ? game.id : null };
    }
    highlightGameId = null;
    draftReady = false;
    editingGameId = game && !copy ? game.id : null;
    const form = element('recordGameForm');
    form.reset();
    clearPlayers();
    renderRosterChips();
    element('recordGameDate').value = game && !copy ? gameDateValue(game.createdAt) : localDateValue();
    editingDay = editingGameId !== null ? { date: element('recordGameDate').value, dayNumber: game.dayNumber ?? '' } : null;
    form.elements.dayNumber.value = editingDay ? editingDay.dayNumber : nextDayNumber(element('recordGameDate').value);
    element('copyLastLineup').hidden = !!game || !group.games.length;
    element('recordTeamSize').hidden = editingGameId !== null;
    element('deleteGame').hidden = editingGameId === null || !canManageGame(game);
    element('gameFormKicker').textContent = game && !copy ? 'EDIT MATCH' : 'NEW MATCH';
    element('gameFormTitle').textContent = game && !copy ? 'Edit game' : 'Record a game';
    if (game) {
      if (!copy) {
        form.elements.winner.value = game.winner;
        form.elements.winType.value = game.winType;
      }
      game.players.forEach(player => addPlayer(player.team, player));
    } else {
      addPlayer('blue');
      addPlayer('blue');
      addPlayer('orange');
      addPlayer('orange');
    }
    updatePlayerForm();
    draftBaseline = JSON.stringify(formSnapshot());
    const draft = copy ? null : readDraft(editingGameId);
    if (draft) {
      ['winner', 'winType'].forEach(field => { if (draft[field]) form.elements[field].value = draft[field]; });
      if (draft.playedOn) form.elements.playedOn.value = draft.playedOn;
      form.elements.dayNumber.value = draft.dayNumber ?? '';
      clearPlayers();
      draft.players.forEach(player => addPlayer(player.team, { name: String(player.name || ''), champion: String(player.champion || '') }));
      updatePlayerForm();
    }
    updateWinnerColumns();
    selectView('form');
    draftReady = true;
    if (draft) status('Unsaved changes restored. Cancel discards them.');
  }

  function revealOrigin(origin) {
    const panel = element(recordTabs[activeRecordTab]);
    const card = highlightGameId === null ? null : Array.from(panel.querySelectorAll('[data-game-id], [data-home-game]'))
      .find(article => (article.dataset.gameId ?? article.dataset.homeGame) === highlightGameId);
    if (card) { card.scrollIntoView({ block: 'center' }); card.focus({ preventScroll: true }); }
    else if (origin) window.scrollTo(0, origin.scrollY);
  }

  // Returns from the game form to the tab it was opened from, highlighting the saved or edited match.
  function leaveForm(highlight = null) {
    const origin = formOrigin || { tab: activeRecordTab, scrollY: 0, gameId: null };
    formOrigin = null;
    draftReady = false;
    highlightGameId = highlight ?? origin.gameId;
    if (highlightGameId !== null && origin.tab === 'history') {
      const index = periodGames().findIndex(game => game.id === highlightGameId);
      if (index >= historyLimit) historyLimit = Math.ceil((index + 1) / historyPageSize) * historyPageSize;
    }
    applyingRoute = true;
    try {
      renderGroup();
      selectView('group');
      showRecordTab(origin.tab);
    } finally { applyingRoute = false; }
    if (window.history.state && window.history.state.recordsForm) window.history.back();
    else syncUrl(true);
    revealOrigin(origin);
  }

  function hideUndo() {
    undoDeletedGame = null;
    element('recordsUndo').hidden = true;
  }

  async function restoreDeletedGame(id, button) {
    const target = group;
    if (!target || target.spectator) return;
    if (button) button.disabled = true;
    status('Restoring game...');
    try {
      const result = await request('/api/groups/' + encodeURIComponent(target.code) + '/deleted-games/' + encodeURIComponent(id) + '/restore', {
        method: 'POST',
        headers: changeHeaders(target.code),
        body: JSON.stringify({ actorName: GoA.getPlayerName() }),
      });
      if (group !== target) return;
      group.games = [result.game, ...group.games.filter(game => game.id !== id)];
      group.deletedGames = (group.deletedGames || []).filter(game => game.id !== id);
      if ((result.game.season ?? 1) === currentSeason()) group.canUndoSeasonEnd = false;
      if (undoDeletedGame && undoDeletedGame.id === id) hideUndo();
      highlightGameId = id;
      renderGroup();
      revealOrigin(null);
      status('Game restored.');
    } catch (error) {
      if (group === target) status(error.message, true);
      if (button && button.isConnected) button.disabled = false;
    }
  }
  element('showGameForm').addEventListener('click', () => showGameForm(null));
  element('recordGameDate').addEventListener('change', event => {
    if (!event.target.value) return;
    element('recordGameForm').elements.dayNumber.value = editingDay && event.target.value === editingDay.date ? editingDay.dayNumber : nextDayNumber(event.target.value);
  });
  element('copyLastLineup').addEventListener('click', () => {
    if (!group || !group.games.length) return;
    const lastGame = group.games.slice().sort(newestFirst)[0];
    clearPlayers();
    lastGame.players.forEach(player => addPlayer(player.team, player));
    updatePlayerForm();
  });
  const editFromMatchCard = event => {
    const button = event.target.closest('[data-copy-game], [data-edit-game]');
    if (!button) return;
    const gameId = button.dataset.copyGame || button.dataset.editGame;
    const game = group.games.find(item => item.id === gameId);
    if (game) showGameForm(game, button.hasAttribute('data-copy-game'));
  };
  element('recordsHistory').addEventListener('click', editFromMatchCard);
  element('recordsHistory').addEventListener('click', handleMatchLineup);
  element('recordsHomePanel').addEventListener('click', handleMatchLineup);
  element('recordsHomePanel').addEventListener('click', event => {
    const archive = event.target.closest('[data-archive-tab]');
    if (archive) {
      resetHistoryFilters();
      periodSeasonChoice = Number(archive.dataset.season);
      element('recordsPeriodRange').value = 'all';
      if (archive.dataset.archiveTab === 'stats') element('playerStatsSort').value = 'elo';
      renderGroup();
      showRecordTab(archive.dataset.archiveTab);
      element(archive.dataset.archiveTab + 'Tab').focus();
      return;
    }
    if (event.target.closest('[data-view-history]')) { resetHistoryFilters(); renderHistory(); showRecordTab('history'); return; }
    const player = event.target.closest('[data-view-dashboard]');
    if (player) { openPlayerDashboard(player); return; }
    editFromMatchCard(event);
  });
  element('cancelGame').addEventListener('click', () => {
    if (group) clearDraft(editingGameId);
    leaveForm();
  });
  const formChanged = () => { updateWinnerColumns(); saveDraft(); };
  element('recordGameForm').addEventListener('input', formChanged);
  element('recordGameForm').addEventListener('change', formChanged);
  element('deleteGame').addEventListener('click', async event => {
    const button = event.currentTarget;
    const target = group;
    const game = target && target.games.find(item => item.id === editingGameId);
    if (!game || !canManageGame(game)) return;
    if (!window.confirm('Delete this game? It moves to Deleted games, where it can be restored.')) return;
    button.disabled = true;
    status('Deleting game...');
    try {
      const result = await request('/api/groups/' + encodeURIComponent(target.code) + '/games/' + encodeURIComponent(game.id), {
        method: 'DELETE',
        headers: changeHeaders(target.code),
        body: JSON.stringify({ actorName: GoA.getPlayerName() }),
      });
      if (group === target) {
        clearDraft(game.id);
        group.games = group.games.filter(item => item.id !== game.id);
        group.deletedGames = [result.deleted, ...(group.deletedGames || []).filter(item => item.id !== game.id)];
        leaveForm();
        undoDeletedGame = { id: game.id };
        element('recordsUndoText').textContent = 'Game deleted: ' + gameSummary(result.deleted) + '.';
        element('recordsUndo').hidden = false;
        element('undoDeleteGame').focus({ preventScroll: true });
      }
    } catch (error) { if (group === target) status(error.message, true); }
    button.disabled = false;
  });
  element('undoDeleteGame').addEventListener('click', event => {
    if (undoDeletedGame) restoreDeletedGame(undoDeletedGame.id, event.currentTarget);
  });
  element('dismissUndo').addEventListener('click', hideUndo);
  element('recordsDeletedList').addEventListener('click', event => {
    const button = event.target.closest('[data-restore-game]');
    if (button) restoreDeletedGame(button.dataset.restoreGame, button);
  });
  element('recordGameForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (!group || group.spectator) { status('Spectator mode is view only.', true); return; }
    const form = event.currentTarget;
    const dayNumber = form.elements.dayNumber.value === '' ? null : form.elements.dayNumber.valueAsNumber;
    if (dayNumber !== null && (!Number.isSafeInteger(dayNumber) || dayNumber < 1)) {
      status('Enter a positive whole number for game of the day.', true);
      return;
    }
    const players = playerRows().map(row => ({ name: normalizeName(row.querySelector('[name=player]').value), champion: row.querySelector('[name=champion]').value, team: rowTeam(row) }));
    if (players.some(player => !player.champion)) {
      status('Choose a champion for every player.', true);
      return;
    }
    if (players.length < 2 || !players.some(player => player.team === 'blue') || !players.some(player => player.team === 'orange') || players.some(player => !player.name || player.name.length > 30) || new Set(players.map(player => player.name.toLowerCase())).size !== players.length || new Set(players.map(player => player.champion)).size !== players.length) {
      status('Add unique players and champions on both teams.', true);
      return;
    }
    const button = form.querySelector('[type=submit]');
    button.disabled = true;
    status('Saving game...');
    try {
      const path = '/api/groups/' + encodeURIComponent(group.code) + '/games' + (editingGameId !== null ? '/' + encodeURIComponent(editingGameId) : '');
      const saved = await request(path, { method: editingGameId !== null ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ winner: form.elements.winner.value, winType: form.elements.winType.value, playedOn: form.elements.playedOn.value, dayNumber, players, ...(editingGameId === null ? { actorName: GoA.getPlayerName() } : {}) }) });
      if (editingGameId !== null) group.games = group.games.map(game => game.id === editingGameId ? saved : game);
      else {
        group.games.unshift(saved);
        if (saved.season === currentSeason()) group.canUndoSeasonEnd = false;
      }
      clearDraft(editingGameId);
      const code = group.code;
      leaveForm(saved.id);
      button.disabled = false;
      if (await openGroup(code, '', false, { refresh: true })) {
        revealOrigin(null);
        status('Game saved.');
      }
      return;
    } catch (error) { status(error.message, true); }
    button.disabled = false;
  });

  async function openSharedDashboard(token) {
    element('records').classList.add('records--shared');
    element('recordsTitle').textContent = 'Player dashboard';
    element('landing').style.display = 'none';
    element('records').hidden = false;
    selectView('group');
    showRecordTab('dashboard');
    status('Loading dashboard...');
    try {
      const shared = await request('/api/dashboard-shares/' + encodeURIComponent(token));
      group = {
        code: '', games: shared.games, currentSeason: shared.currentSeason, playerNames: [],
        dashboardPreferences: shared.dashboardPreference ? [shared.dashboardPreference] : [], spectator: true, shared: true,
      };
      dashboardPlayer = playerKey(shared.name);
      document.title = shared.name + ' – Player dashboard';
      renderDashboard();
      status('');
    } catch (error) {
      element('recordsDashboard').querySelector('.records-dashboard-filters').hidden = true;
      element('recordsDashboardContent').innerHTML = '<div class="records-empty"><h3>Dashboard unavailable</h3><p>' + escape(error.message) + '</p></div>';
      status('');
    }
  }

  async function applyRoute(initial = false) {
    const params = new URLSearchParams(window.location.search);
    if (params.has('dashboard') || element('records').classList.contains('records--shared')) return;
    // Leave the address bar alone while an initiative game is running.
    if (!initial && element('records').hidden && element('app').style.display !== 'none') return;
    if (!params.has('records')) {
      if (!element('records').hidden) closeRecordsScreen();
      return;
    }
    // Older links still carry the group code; current URLs mark a group screen with a tab or form instead.
    const linkedCode = (params.get('records') || '').trim().toUpperCase();
    const groupRoute = !!linkedCode || params.has('tab') || params.has('form');
    const code = linkedCode || (groupRoute ? (group ? group.code : (storage.get('goa_record_group') || '').toUpperCase()) : '');
    const leavingForm = !element('gameFormSection').hidden && params.get('form') === null;
    const enteringGroup = element('records').hidden || !element('recordsEntry').hidden;
    applyingRoute = true;
    try {
      showRecordsScreen();
      if (!code) {
        element('groupCodeInput').value = storage.get('goa_record_group') || '';
        selectView('entry');
        return;
      }
      if (!group || group.code !== code || enteringGroup) {
        element('groupCodeInput').value = code;
        selectView('entry');
        const member = !!normalizeName(GoA.getPlayerName()) && storage.get(memberStorageKey) === code;
        const opened = await openGroup(code, '', !member, { expectMember: member }) || (member && await openGroup(code, '', true));
        if (!opened) return;
      }
      const form = params.get('form');
      if (form && !group.spectator) {
        const game = form === 'edit' ? group.games.find(item => item.id === params.get('game')) : null;
        if (form !== 'edit' || (game && !archivedGame(game))) { showGameForm(game); return; }
      }
      const tab = Object.prototype.hasOwnProperty.call(recordTabs, params.get('tab')) ? params.get('tab') : 'home';
      const season = params.get('season');
      const seasonNumber = /^[1-9]\d*$/.test(season || '') ? Number(season) : null;
      if (tab === 'dashboard') {
        dashboardPlayer = params.get('player') || null;
        dashboardSeason = seasonNumber;
      } else if (['history', 'stats', 'champions'].includes(tab)) {
        periodSeasonChoice = season === 'all' ? 'all' : seasonNumber;
        historyLimit = historyPageSize;
      }
      if (leavingForm) {
        draftReady = false;
        highlightGameId = formOrigin ? formOrigin.gameId : null;
      }
      renderGroup();
      selectView('group');
      showRecordTab(tab);
      const championId = params.get('champion');
      if (championId) openChampionPage(championId);
      if (leavingForm) { revealOrigin(formOrigin); formOrigin = null; }
    } finally {
      applyingRoute = false;
      syncUrl(true);
    }
  }
  window.addEventListener('popstate', () => {
    if (routeUrl() !== window.location.pathname + window.location.search) applyRoute();
  });

  const sharedToken = new URLSearchParams(window.location.search).get('dashboard');
  if (sharedToken) openSharedDashboard(sharedToken);
  else if (new URLSearchParams(window.location.search).has('records')) applyRoute(true);
})();
