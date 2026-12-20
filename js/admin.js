// ── Guards of Atlantis II – Admin panel ──────────────────────────────────
(function () {
  var TOKEN_KEY = 'goa_admin_token';
  var currentGroup = null;

  function $(id) { return document.getElementById(id); }

  function el(tag, props, children) {
    var node = document.createElement(tag);
    Object.keys(props || {}).forEach(function (key) {
      if (key === 'dataset') Object.assign(node.dataset, props[key]);
      else node[key] = props[key];
    });
    (children || []).forEach(function (child) {
      if (child != null) node.append(child);
    });
    return node;
  }

  function setStatus(message) { $('adminStatus').textContent = message || ''; }

  function token() { return sessionStorage.getItem(TOKEN_KEY); }

  async function api(path, options) {
    options = options || {};
    var headers = { Authorization: 'Bearer ' + token() };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    var response;
    try {
      response = await fetch(GoA.SERVER_URL + '/api/admin' + path, {
        method: options.method || 'GET', headers: headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
      });
    } catch (error) {
      throw new Error('Could not reach the server. It may be waking up — try again in a moment.');
    }
    var data = await response.json().catch(function () { return {}; });
    if (response.status === 401 || response.status === 404 && path === '/groups') {
      signOut();
      throw new Error(response.status === 401 ? 'Invalid admin token.' : 'The admin panel is not enabled on the server.');
    }
    if (!response.ok) throw new Error(data.error || 'Request failed.');
    return data;
  }

  function showSection(name) {
    var signedIn = name !== 'login';
    $('adminLogin').hidden = signedIn;
    $('adminGroups').hidden = name !== 'groups';
    $('adminGroup').hidden = name !== 'group';
    $('adminRefresh').hidden = !signedIn;
    $('adminLogout').hidden = !signedIn;
  }

  function signOut() {
    sessionStorage.removeItem(TOKEN_KEY);
    currentGroup = null;
    showSection('login');
  }

  function formatDate(value) {
    var date = new Date(value);
    return isNaN(date) ? '—' : date.toISOString().slice(0, 10);
  }

  // Resolves true only when the admin clicks the confirm button (and typed `typeToConfirm`, if given).
  function confirmAction(options) {
    var dialog = $('adminConfirm');
    var input = $('adminConfirmInput');
    var ok = $('adminConfirmOk');
    var required = options.typeToConfirm || '';
    var matches = function () { return input.value.trim().toUpperCase() === required.toUpperCase(); };
    $('adminConfirmTitle').textContent = options.title;
    $('adminConfirmMessage').textContent = options.message;
    $('adminConfirmTypeLabel').hidden = !required;
    $('adminConfirmTypeHint').textContent = required ? 'Type ' + required + ' to confirm' : '';
    ok.textContent = options.confirmLabel;
    input.value = '';
    ok.disabled = !!required;
    input.oninput = function () { ok.disabled = !matches(); };
    input.onkeydown = function (event) {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      if (matches()) dialog.close('confirm');
    };
    dialog.returnValue = '';
    return new Promise(function (resolve) {
      dialog.addEventListener('close', function () { resolve(dialog.returnValue === 'confirm'); }, { once: true });
      dialog.showModal();
      (required ? input : dialog.querySelector('button[value="cancel"]')).focus();
    });
  }

  async function loadGroups() {
    setStatus('Loading groups…');
    var data = await api('/groups');
    var list = $('adminGroupList');
    list.replaceChildren();
    data.groups.forEach(function (group) {
      list.append(el('li', { className: 'admin-row', dataset: { groupCode: group.code } }, [
        el('div', { className: 'admin-row-main' }, [
          el('strong', { textContent: group.code }),
          el('small', { textContent: 'Created ' + formatDate(group.createdAt) + ' · Season ' + group.currentSeason + ' · ' +
            group.gameCount + ' game(s) · ' + group.playerNames.length + ' player(s)' }),
          el('small', { textContent: group.playerNames.join(', ') }),
        ]),
        el('div', { className: 'admin-row-actions' }, [
          el('button', { className: 'btn btn-sm btn-secondary', type: 'button', textContent: 'Open', onclick: function () { run(openGroup, group.code); } }),
          el('button', { className: 'btn btn-sm btn-danger', type: 'button', textContent: 'Delete', onclick: function () { run(deleteGroup, group); } }),
        ]),
      ]));
    });
    $('adminGroupCount').textContent = data.groups.length + ' group(s)';
    currentGroup = null;
    showSection('groups');
    setStatus('');
  }

  async function openGroup(code) {
    setStatus('Loading group…');
    currentGroup = await api('/groups/' + encodeURIComponent(code));
    renderGroup();
    showSection('group');
    setStatus('');
  }

  function playerSummary(group) {
    var players = new Map();
    function entry(name) {
      var key = name.toLowerCase();
      if (!players.has(key)) players.set(key, { name: name, games: 0, member: false, creator: false });
      return players.get(key);
    }
    group.playerNames.forEach(function (name) { entry(name).member = true; });
    group.creatorNames.forEach(function (name) { entry(name).creator = true; });
    group.games.forEach(function (game) {
      game.players.forEach(function (player) { entry(player.name).games++; });
    });
    return Array.from(players.values()).sort(function (a, b) { return a.name.localeCompare(b.name); });
  }

  function renderGroup() {
    var group = currentGroup;
    $('adminGroupCode').textContent = group.code;
    $('adminGroupSeason').textContent = 'Season ' + group.currentSeason;

    var players = playerSummary(group);
    var playerList = $('adminPlayerList');
    var sources = $('adminMergeSources');
    var names = $('adminMergeNames');
    playerList.replaceChildren();
    sources.replaceChildren(el('legend', { textContent: 'Merge these names' }));
    names.replaceChildren();
    players.forEach(function (player) {
      var tags = [player.games + ' game(s)'];
      if (player.creator) tags.push('creator');
      if (!player.member) tags.push('not in group');
      playerList.append(el('li', { className: 'admin-row', dataset: { player: player.name } }, [
        el('div', { className: 'admin-row-main' }, [el('strong', { textContent: player.name }), el('small', { textContent: tags.join(' · ') })]),
        player.member ? el('button', { className: 'btn btn-sm btn-danger', type: 'button', textContent: 'Remove from group', onclick: function () { run(removePlayer, player.name); } }) : null,
      ]));
      sources.append(el('label', {}, [el('input', { type: 'checkbox', value: player.name, name: 'source' }), ' ' + player.name]));
      names.append(el('option', { value: player.name }));
    });
    $('adminMergeTarget').value = '';

    var gameList = $('adminGameList');
    gameList.replaceChildren();
    group.games.forEach(function (game) {
      var archived = (game.season || 1) < group.currentSeason;
      function team(color) {
        return game.players.filter(function (p) { return p.team === color; })
          .map(function (p) { return p.name + ' (' + p.champion + ')'; }).join(', ');
      }
      gameList.append(el('li', { className: 'admin-row', dataset: { gameId: game.id } }, [
        el('div', { className: 'admin-row-main' }, [
          el('strong', { textContent: formatDate(game.createdAt) + (game.dayNumber ? ' · game ' + game.dayNumber : '') + ' · Season ' + (game.season || 1) +
            (archived ? ' (archived)' : '') + ' · ' + game.winner + ' won by ' + game.winType }),
          game.recordedBy ? el('small', { textContent: 'Recorded by ' + game.recordedBy }) : null,
          el('small', { textContent: 'Blue: ' + team('blue') }),
          el('small', { textContent: 'Orange: ' + team('orange') }),
        ]),
        archived ? null : el('button', { className: 'btn btn-sm btn-danger', type: 'button', textContent: 'Delete match', onclick: function () { run(deleteGame, game); } }),
      ]));
    });
    $('adminGameCount').textContent = group.games.length + ' match(es)';
  }

  async function deleteGroup(group) {
    var games = group.gameCount !== undefined ? group.gameCount : group.games.length;
    var confirmed = await confirmAction({
      title: 'Delete group ' + group.code + '?',
      message: 'This permanently deletes the group, its ' + group.playerNames.length + ' player(s) and all ' + games +
        ' match(es). This cannot be undone.',
      confirmLabel: 'Delete group',
      typeToConfirm: group.code,
    });
    if (!confirmed) return;
    await api('/groups/' + encodeURIComponent(group.code), { method: 'DELETE' });
    await loadGroups();
    setStatus('Group ' + group.code + ' was deleted.');
  }

  async function removePlayer(name) {
    var confirmed = await confirmAction({
      title: 'Remove ' + name + '?',
      message: 'Remove ' + name + ' from group ' + currentGroup.code + '? Their recorded games are kept.',
      confirmLabel: 'Remove player',
    });
    if (!confirmed) return;
    await api('/groups/' + currentGroup.code + '/remove-player', { method: 'POST', body: { name: name } });
    await openGroup(currentGroup.code);
    setStatus(name + ' was removed from the group.');
  }

  async function deleteGame(game) {
    var confirmed = await confirmAction({
      title: 'Delete match?',
      message: 'Permanently delete the match from ' + formatDate(game.createdAt) + '? This cannot be undone.',
      confirmLabel: 'Delete match',
    });
    if (!confirmed) return;
    await api('/groups/' + currentGroup.code + '/games/' + encodeURIComponent(game.id), { method: 'DELETE' });
    await openGroup(currentGroup.code);
    setStatus('Match deleted.');
  }

  async function mergePlayers(event) {
    event.preventDefault();
    var target = $('adminMergeTarget').value.trim();
    var sources = Array.from($('adminMergeSources').querySelectorAll('input:checked'), function (input) { return input.value; })
      .filter(function (name) { return name.toLowerCase() !== target.toLowerCase(); });
    if (!target || !sources.length) {
      setStatus('Select at least one name to merge and a different name to keep.');
      return;
    }
    var confirmed = await confirmAction({
      title: 'Merge players?',
      message: 'Merge ' + sources.join(', ') + ' into ' + target + '? This rewrites current-season games and cannot be undone. Archived games will not change.',
      confirmLabel: 'Merge players',
    });
    if (!confirmed) return;
    var result = await api('/groups/' + currentGroup.code + '/merge-players', { method: 'POST', body: { sources: sources, target: target } });
    await openGroup(currentGroup.code);
    setStatus('Merged into ' + target + '. ' + result.renamedGames + ' game(s) updated.');
  }

  async function run(action, arg) {
    try {
      await action(arg);
    } catch (error) {
      setStatus(error.message);
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    $('adminLogin').addEventListener('submit', function (event) {
      event.preventDefault();
      sessionStorage.setItem(TOKEN_KEY, $('adminToken').value.trim());
      $('adminToken').value = '';
      run(loadGroups);
    });
    $('adminLogout').addEventListener('click', function () { signOut(); setStatus('Signed out.'); });
    $('adminRefresh').addEventListener('click', function () {
      run(currentGroup ? openGroup : loadGroups, currentGroup && currentGroup.code);
    });
    $('adminBack').addEventListener('click', function () { run(loadGroups); });
    $('adminDeleteGroup').addEventListener('click', function () { run(deleteGroup, currentGroup); });
    $('adminMergeForm').addEventListener('submit', function (event) { run(mergePlayers, event); });
    if (token()) run(loadGroups);
    else showSection('login');
  });
})();
