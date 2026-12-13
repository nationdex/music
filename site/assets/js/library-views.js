function ref(root, name) {
  return root.querySelector('[data-ref="' + name + '"]');
}

function show(element, visible) {
  element.toggleAttribute('hidden', !visible);
}

function text(element, value) {
  const label = String(value ?? '');
  if (element.textContent !== label) element.textContent = label;
}

function attribute(element, name, value) {
  if (element.getAttribute(name) !== value) element.setAttribute(name, value);
}

function icon(use, name) {
  attribute(use, 'href', '#system-icon-' + name);
}

function artwork(image, fallback, url) {
  if (url) attribute(image, 'src', url);
  else image.removeAttribute('src');
  show(image, url);
  if (fallback) show(fallback, !url);
}

// Leave rows in place while their order and keys are unchanged so focus stays on the active control.
function rows(host, name, create, key = (item) => item.id) {
  const template = host.querySelector('template[data-template="' + name + '"]');
  let rendered = new Map();
  return (items) => {
    const next = new Map();
    const occurrences = new Map();
    let cursor = template.nextSibling;
    for (const [index, item] of items.entries()) {
      const id = key(item, index);
      const count = occurrences.get(id) || 0;
      occurrences.set(id, count + 1);
      const rowKey = String(id) + ':' + count;
      const row = rendered.get(rowKey) || create(template.content.firstElementChild.cloneNode(true));
      rendered.delete(rowKey);
      next.set(rowKey, row);
      row.update(item, index);
      if (row.element !== cursor) template.parentNode.insertBefore(row.element, cursor);
      cursor = row.element.nextSibling;
    }
    for (const row of rendered.values()) row.element.remove();
    rendered = next;
  };
}

function routeLinks(host, app) {
  host.addEventListener('click', (event) => {
    const link = event.target.closest('a[href]');
    if (
      !link ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    app.go(link.getAttribute('href'));
  });
}

function activateRow(row, action) {
  row.addEventListener('click', action);
  row.addEventListener('keydown', (event) => {
    if (event.target === row && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      action();
    }
  });
}

function collectionCard(element, app, route, { selected = false } = {}) {
  const image = ref(element, 'artwork');
  const fallback = ref(element, 'artworkFallback');
  const fallbackIcon = ref(element, 'icon');
  const name = ref(element, 'name');
  const artist = ref(element, 'artist');
  const meta = ref(element, 'meta');
  return {
    element,
    update(item) {
      attribute(element, 'href', '/library/' + route + '/' + encodeURIComponent(item.id));
      text(name, item.name);
      if (artist) text(artist, item.artist);
      if (meta) text(meta, item.meta);
      if (image) artwork(image, fallback, item.artwork);
      if (fallbackIcon) icon(fallbackIcon, item.id === 'favorites' ? 'favorite' : 'playlistMusic');
      if (selected) {
        const active = app.route.id === item.id;
        if (route === 'playlists') {
          element.classList.toggle('bg-secondaryContainer', active);
          element.classList.toggle('text-onSecondaryContainer', active);
        } else {
          element.classList.toggle('bg-surfaceContainerHigh', active);
        }
      }
    },
  };
}

function trackRow(element, app, play, { history = false } = {}) {
  const name = ref(element, 'name');
  const artist = ref(element, 'artist');
  const album = ref(element, 'album');
  const duration = ref(element, 'duration');
  const image = ref(element, 'artwork');
  const fallback = ref(element, 'artworkFallback');
  const playing = ref(element, 'playing');
  const playingIcon = ref(element, 'playingIcon');
  const stored = ref(element, 'stored');
  const favorite = ref(element, 'favorite');
  const trackMenu = ref(element, 'trackMenu');
  const favoriteIcon = favorite?.querySelector('use');
  let track, index;

  activateRow(element, () => play(index));
  if (trackMenu) {
    element.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      app.openTrackMenu(event, track);
    });
    trackMenu.addEventListener('click', (event) => {
      event.stopPropagation();
      app.openTrackMenu(event, track);
    });
  }
  if (favorite) {
    favorite.addEventListener('click', (event) => {
      event.stopPropagation();
      app.toggleFavorite(track);
    });
  }

  return {
    element,
    update(item, position) {
      track = item;
      index = position;
      text(name, track.name);
      text(artist, track.artist);
      text(duration, app.formatTime(track.duration));
      artwork(image, fallback, track.artwork);
      if (history) return;
      if (album) text(album, track.album);
      const current = app.isCurrent(track);
      name.classList.toggle('text-primary', current);
      name.classList.toggle('text-onSurface', !current);
      if (playing) {
        show(playing, current);
        icon(playingIcon, app.isPlaying ? 'volumeHigh' : 'play');
      }
      if (stored) show(stored, track.stored !== false);
      if (favorite) {
        const liked = app.isFavorite(track);
        attribute(favorite, 'aria-label', liked ? 'Remove from favorites' : 'Add to favorites');
        favoriteIcon.parentNode.classList.toggle('text-primary', liked);
        icon(favoriteIcon, liked ? 'favorite' : 'favoriteOutline');
      }
    },
  };
}

function homeView(host, app) {
  const empty = ref(host, 'emptyLibrary');
  const content = ref(host, 'libraryContent');
  const emptyHistory = ref(host, 'emptyHistory');
  const albumsSection = ref(host, 'albumsSection');
  routeLinks(host, app);
  const history = rows(host, 'history', (element) =>
    trackRow(element, app, (index) => app.playFromList(app.history, index), { history: true }),
  );
  const playlists = rows(host, 'home-playlists', (element) => collectionCard(element, app, 'playlists'));
  const albums = rows(host, 'home-albums', (element) => collectionCard(element, app, 'albums'));

  return {
    update() {
      const hasTracks = app.tracks.length > 0;
      show(empty, !hasTracks);
      show(content, hasTracks);
      if (!hasTracks) return;
      show(emptyHistory, app.history.length === 0);
      history(app.history.slice(0, 5));
      playlists(app.playlistsView.slice(0, 5));
      const libraryAlbums = app.albums;
      show(albumsSection, libraryAlbums.length > 0);
      albums(libraryAlbums.slice(0, 6));
    },
  };
}

function libraryControls(host, app) {
  const search = ref(host, 'search');
  const direction = ref(host, 'sortDirection');
  const sortIcon = ref(host, 'sortIcon');
  app.searchFilter = '';
  search.addEventListener('input', () => {
    app.searchFilter = search.value;
  });
  direction.addEventListener('click', () => {
    app.sortAsc = !app.sortAsc;
  });
  ref(host, 'libraryMenu').addEventListener('click', (event) => app.openLibraryMenu(event));
  return () => {
    if (search.value !== app.searchFilter) search.value = app.searchFilter;
    attribute(direction, 'aria-label', app.sortAsc ? 'Sort descending' : 'Sort ascending');
    sortIcon.classList.toggle('rotate-180', !app.sortAsc);
  };
}

function tracksView(host, app) {
  const updateControls = libraryControls(host, app);
  const empty = ref(host, 'emptyLibrary');
  const noResults = ref(host, 'noResults');
  const trackList = ref(host, 'trackList');
  const input = ref(host, 'importFiles');
  let tracks;
  const render = rows(host, 'tracks', (element) => trackRow(element, app, (index) => app.playFromList(tracks, index)));

  ref(host, 'sortMenu').addEventListener('click', (event) => app.openSortMenu(event));
  input.addEventListener('change', () => {
    app.importFiles(input.files);
    input.value = '';
  });

  return {
    update() {
      updateControls();
      tracks = app.filteredTracks;
      show(empty, app.tracks.length === 0);
      show(noResults, app.tracks.length > 0 && tracks.length === 0);
      show(trackList, tracks.length > 0);
      render(tracks);
    },
  };
}

function collectionView(host, app) {
  const updateControls = libraryControls(host, app);
  routeLinks(host, app);

  const search = ref(host, 'search');
  const list = ref(host, 'collectionList');
  const newPlaylist = ref(host, 'newPlaylist');
  const empty = ref(host, 'emptyCollection');
  const emptyTitle = ref(host, 'emptyCollectionTitle');
  const pane = ref(host, 'detailPane');
  const emptyDetail = ref(host, 'emptyDetail');
  const detail = ref(host, 'detail');
  const title = ref(detail, 'detailTitle');
  const name = ref(detail, 'name');
  const artist = ref(detail, 'artist');
  const meta = ref(detail, 'meta');
  const image = ref(detail, 'artwork');
  const frame = ref(detail, 'artworkFrame');
  const fallback = ref(detail, 'artworkFallback');
  const fallbackIcon = ref(detail, 'icon');
  const detailIcon = ref(detail, 'detailIcon');
  const play = ref(detail, 'playDetail');
  const shuffle = ref(detail, 'shuffleDetail');
  const trackList = ref(detail, 'detailList');
  const kinds = {
    albums: { element: ref(host, 'albumList'), data: 'filteredAlbums', title: 'Album', icon: 'album' },
    artists: { element: ref(host, 'artistList'), data: 'filteredArtists', title: 'Artist', icon: 'person' },
    playlists: {
      element: ref(host, 'playlistList'),
      data: 'filteredPlaylists',
      title: 'Playlist',
      icon: 'playlistMusic',
    },
  };
  for (const [route, kind] of Object.entries(kinds)) {
    kind.render = rows(host, route, (element) => collectionCard(element, app, route, { selected: true }));
  }

  let selected;
  const renderTracks = rows(host, 'detail-tracks', (element) =>
    trackRow(element, app, (index) => app.playFromList(selected.tracks, index)),
  );

  ref(host, 'newPlaylistButton').addEventListener('click', () => app.openDialog('newPlaylist'));
  ref(detail, 'closeDetail').addEventListener('click', () => app.closeDetail());
  ref(detail, 'detailMenu').addEventListener('click', (event) => app.openDetailMenu(event, selected));
  play.addEventListener('click', () => app.playFromList(selected.tracks, 0));
  shuffle.addEventListener('click', () => app.playShuffled(selected.tracks));

  return {
    update() {
      const route = app.route.name;
      const kind = kinds[route];
      if (!kind) return;
      updateControls();
      attribute(search, 'placeholder', 'Search ' + route);
      attribute(search, 'aria-label', 'Search ' + route);
      selected = app.collectionDetail();
      const items = app[kind.data];
      show(list, !(app.isNarrow() && selected));
      show(newPlaylist, route === 'playlists');
      for (const candidate of Object.values(kinds)) show(candidate.element, candidate === kind);
      kind.render(items);
      show(empty, route !== 'playlists' && items.length === 0);
      text(emptyTitle, 'No ' + route + ' yet');
      pane.classList.toggle('max-lg:block!', Boolean(selected));
      show(detail, selected);
      show(emptyDetail, !selected);

      const tracks = selected?.tracks || [];
      show(trackList, tracks.length > 0);
      renderTracks(tracks);
      if (!selected) return;
      const isArtist = route === 'artists';
      text(title, kind.title);
      text(name, selected.name);
      text(artist, selected.artist);
      text(meta, selected.meta);
      show(artist, selected.artist);
      artwork(image, fallback, selected.artwork);
      frame.classList.toggle('rounded-full', isArtist);
      frame.classList.toggle('rounded-2xl', !isArtist);
      icon(fallbackIcon, isArtist ? 'person' : 'album');
      icon(detailIcon, kind.icon);
      play.disabled = shuffle.disabled = tracks.length === 0;
    },
  };
}

function discoveryRow(element, app, discovery) {
  const name = ref(element, 'name');
  const artist = ref(element, 'artist');
  const duration = ref(element, 'duration');
  const image = ref(element, 'artwork');
  const playing = ref(element, 'playing');
  const save = ref(element, 'save');
  const saveIcon = save.querySelector('use');
  let item;
  activateRow(element, () => discovery.play(item));
  save.addEventListener('click', (event) => {
    event.stopPropagation();
    discovery.save(item);
  });
  return {
    element,
    update(result) {
      item = result;
      const active = discovery.isItemPlaying(item);
      const saved = discovery.isSaved(item);
      artwork(image, null, item.artwork);
      text(name, item.name);
      text(artist, item.artist);
      text(duration, app.formatTime(item.duration));
      name.classList.toggle('text-primary', active);
      name.classList.toggle('text-onSurface', !active);
      show(playing, active);
      save.disabled = saved;
      attribute(save, 'aria-label', saved ? 'In your library' : 'Add to library');
      icon(saveIcon, saved ? 'check' : 'plus');
    },
  };
}

function discoveryView(host, app, createDiscovery) {
  const search = ref(host, 'search');
  const loading = ref(host, 'loading');
  const error = ref(host, 'error');
  const errorState = ref(host, 'errorState');
  const noResults = ref(host, 'noResults');
  const results = ref(host, 'results');
  const title = ref(host, 'title');
  const count = ref(host, 'count');
  const source = ref(host, 'source');
  const discovery = createDiscovery(app, update);
  const render = rows(
    host,
    'results',
    (element) => discoveryRow(element, app, discovery),
    (item, index) => item.id ?? index,
  );

  ref(host, 'back').addEventListener('click', () => app.goBack());
  ref(host, 'discoveryMenu').addEventListener('click', (event) => app.openDiscoveryMenu(event));
  search.addEventListener('input', () => {
    discovery.query = search.value;
  });
  ref(host, 'searchForm').addEventListener('submit', (event) => {
    event.preventDefault();
    discovery.search(discovery.query);
  });
  discovery.init();
  return {
    update,
    destroy() {
      discovery.searchVersion++;
    },
  };

  function update() {
    const ready = !discovery.loading && !discovery.error;
    show(loading, discovery.loading);
    show(errorState, !discovery.loading && discovery.error);
    show(noResults, ready && discovery.results.length === 0);
    show(results, ready && discovery.results.length > 0);
    text(error, discovery.error);
    text(title, discovery.title);
    text(count, discovery.results.length + ' songs');
    text(
      source,
      discovery.source === 'youtube'
        ? 'Full tracks from YouTube'
        : discovery.source === 'audius'
          ? 'Full tracks from Audius'
          : '30-second Apple previews',
    );
    render(discovery.results);
  }
}

const views = { home: homeView, tracks: tracksView, collection: collectionView, discovery: discoveryView };
const libraryKeys = [
  'tracks',
  'history',
  'favoriteIds',
  'customPlaylists',
  'searchFilter',
  'sortKey',
  'sortAsc',
  'route',
  'narrow',
  'currentTrack',
  'isPlaying',
  'queue',
  'queueOrig',
];

export function mountLibraryView(host, app, fragment, createDiscovery) {
  const view = views[fragment](host.firstElementChild, app, createDiscovery);
  return {
    update(changed) {
      if (!changed || libraryKeys.some((key) => changed.has(key))) view.update();
    },
    destroy: view.destroy,
  };
}
