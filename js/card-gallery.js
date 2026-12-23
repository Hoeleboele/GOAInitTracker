(() => {
  const search = document.getElementById('cardSearch');
  const championFilter = document.getElementById('championFilter');
  const status = document.getElementById('cardsStatus');
  const grid = document.getElementById('cardGrid');
  const dialog = document.getElementById('cardDialog');
  const dialogTitle = document.getElementById('cardDialogTitle');
  const dialogChampion = document.getElementById('cardDialogChampion');
  const dialogImage = document.getElementById('cardDialogImage');
  let cards = [];

  function render() {
    const query = search.value.trim().toLocaleLowerCase();
    const championId = championFilter.value;
    const shown = cards.filter(card => {
      const matchesChampion = !championId || card.championId === championId;
      const searchText = `${card.name} ${card.championName} ${card.pack || ''}`.toLocaleLowerCase();
      return matchesChampion && (!query || searchText.includes(query));
    });
    const fragment = document.createDocumentFragment();

    if (!shown.length) {
      const empty = document.createElement('p');
      empty.className = 'cards-empty';
      empty.textContent = 'No matching cards.';
      fragment.appendChild(empty);
    }

    shown.forEach(card => {
      const tile = document.createElement('article');
      tile.className = 'card-tile';

      const open = document.createElement('button');
      open.className = 'card-open';
      open.type = 'button';
      open.dataset.cardId = card.id;
      open.setAttribute('aria-label', `View ${card.name} by ${card.championName}`);

      const image = document.createElement('img');
      image.src = card.image;
      image.alt = `${card.name} card`;
      image.loading = 'lazy';
      image.decoding = 'async';
      open.appendChild(image);

      const info = document.createElement('div');
      info.className = 'card-info';
      const name = document.createElement('span');
      name.className = 'card-name';
      name.textContent = card.name;
      const champion = document.createElement('span');
      champion.className = 'card-champion';
      champion.textContent = card.championName;
      info.append(name, champion);

      tile.append(open, info);
      fragment.appendChild(tile);
    });

    grid.replaceChildren(fragment);
    status.classList.remove('is-error');
    status.textContent = `Showing ${shown.length} of ${cards.length} cards`;
  }

  function openCard(card) {
    dialogTitle.textContent = card.name;
    dialogChampion.textContent = card.championName;
    dialogImage.src = card.image;
    dialogImage.alt = `${card.name} card`;
    dialog.showModal();
  }

  async function loadCards() {
    try {
      const response = await fetch('cards/cards.json');
      if (!response.ok) throw new Error(`Card catalog request failed (${response.status}).`);
      const catalog = await response.json();
      if (!catalog || !Array.isArray(catalog.cards)) throw new Error('Card catalog has an invalid format.');
      cards = catalog.cards;

      const champions = new Map(cards.map(card => [card.championId, card.championName]));
      [...champions.entries()]
        .sort((a, b) => a[1].localeCompare(b[1]))
        .forEach(([id, name]) => {
          const option = document.createElement('option');
          option.value = id;
          option.textContent = name;
          championFilter.appendChild(option);
        });
      render();
    } catch (error) {
      console.error('Could not load the card catalog.', error);
      status.classList.add('is-error');
      status.textContent = `Could not load cards: ${error.message}`;
    }
  }

  search.addEventListener('input', render);
  championFilter.addEventListener('change', render);
  grid.addEventListener('click', event => {
    const button = event.target.closest('[data-card-id]');
    if (!button) return;
    const card = cards.find(item => item.id === button.dataset.cardId);
    if (card) openCard(card);
  });
  grid.addEventListener('error', event => {
    if (event.target instanceof HTMLImageElement) {
      status.classList.add('is-error');
      status.textContent = `Could not load the image for ${event.target.alt}.`;
    }
  }, true);
  document.getElementById('closeCardDialog').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
  dialogImage.addEventListener('error', () => {
    status.classList.add('is-error');
    status.textContent = `Could not load the image for ${dialogTitle.textContent}.`;
  });

  loadCards();
})();
