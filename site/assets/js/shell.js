const icon = (element, name) => {
  const use = element.querySelector('use');
  const href = '#system-icon-' + name;
  if (use.getAttribute('href') !== href) use.setAttribute('href', href);
};

function setText(element, value) {
  const text = String(value ?? '');
  if (element.textContent !== text) element.textContent = text;
}

function setValue(input, value) {
  const text = String(value);
  if (input.value !== text) input.value = text;
}

function setFraction(input, fraction) {
  input.parentElement.style.setProperty('--f', fraction);
}

function shadeButton(button, selected) {
  button.classList.toggle('tonal-button', selected);
  button.classList.toggle('outlined-button', !selected);
}

function interceptLink(link, callback) {
  link.addEventListener('click', (event) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey
    )
      return;
    event.preventDefault();
    callback();
  });
}

function positionMenu(menu, anchor) {
  const { clientWidth, clientHeight } = document.documentElement;
  const rect = anchor.getBoundingClientRect();
  const gap = 4;
  const padding = 5;
  menu.style.maxHeight = Math.max(0, clientHeight - padding * 2) + 'px';
  menu.style.maxWidth = Math.max(0, Math.min(288, clientWidth - padding * 2)) + 'px';
  const { width, height } = menu.getBoundingClientRect();
  const below = clientHeight - rect.bottom;
  const above = rect.top;
  const y = below < height + gap + padding && above > below ? rect.top - height - gap : rect.bottom + gap;
  menu.style.left = Math.max(padding, Math.min(rect.right - width, clientWidth - width - padding)) + 'px';
  menu.style.top = Math.max(padding, Math.min(y, clientHeight - height - padding)) + 'px';
}

// Keep focused list items in place when unrelated player state changes.
function updateRows(template, rows, entries, keyOf, create, update) {
  const keys = new Set();
  let previous = template;
  for (const entry of entries) {
    const key = keyOf(entry);
    keys.add(key);
    let row = rows.get(key);
    if (!row) {
      row = create(template.content.firstElementChild.cloneNode(true), entry);
      rows.set(key, row);
    }
    update(row, entry);
    if (previous.nextSibling !== row.element) previous.after(row.element);
    previous = row.element;
  }
  for (const [key, row] of rows) {
    if (keys.has(key)) continue;
    row.element.remove();
    rows.delete(key);
  }
}

export function mountShell(app) {
  const root = document.getElementById('app');
  const all = (name) => [...root.querySelectorAll('[data-shell~="' + name + '"]')];
  const one = (name) => root.querySelector('[data-shell~="' + name + '"]');
  const bind = (name, event, handler) => {
    for (const element of all(name)) element.addEventListener(event, handler);
  };
  const refs = {
    overlay: one('overlay'),
    menuGhost: one('menu-ghost'),
    eqName: one('eq-name'),
    newPlaylistName: one('playlist-name'),
  };

  const desktopNav = one('desktop-nav');
  const mobileNav = one('mobile-nav');
  const navLinks = [];
  for (const [template, items] of [
    [one('desktop-nav-item'), app.nav],
    [one('mobile-nav-item'), app.nav.filter((item) => item.name !== 'home')],
  ]) {
    for (const item of items) {
      const link = template.content.firstElementChild.cloneNode(true);
      link.href = item.path;
      link.title = item.label;
      link.setAttribute('aria-label', item.label);
      icon(link, item.icon);
      interceptLink(link, () => app.go(item.path));
      navLinks.push({ item, link, indicator: link.firstElementChild.firstElementChild });
      template.before(link);
    }
  }

  const contentPadding = one('content-padding');
  const contentIndent = one('content-indent');
  const time = one('current-time');
  const duration = one('duration');
  const seek = one('seek');
  const volume = one('volume');
  const volumeArea = one('volume-area');
  const trackLink = one('track-link');
  const trackInfo = one('track-info');
  const trackName = one('track-name');
  const trackArtist = one('track-artist');
  const artwork = one('artwork');
  const play = all('play');
  const shuffle = one('shuffle');
  const repeat = one('repeat');
  const dropOverlay = one('drop-overlay');
  interceptLink(trackLink, () => app.go('/player'));
  bind('seek', 'input', (event) => app.seek(event));
  bind('volume', 'input', (event) => app.setVolume(event));
  bind('shuffle', 'click', () => app.toggleShuffle());
  bind('previous', 'click', () => app.prevTrack());
  bind('play', 'click', () => app.togglePlay());
  bind('next', 'click', () => app.nextTrack());
  bind('repeat', 'click', () => app.cycleRepeat());

  const audio = document.getElementById('audio-player');
  audio.addEventListener('timeupdate', () => app.onTimeUpdate());
  audio.addEventListener('loadedmetadata', () => app.onLoadedMetadata());
  audio.addEventListener('ended', () => app.onEnded());
  audio.addEventListener('error', () => app.onAudioError());
  window.addEventListener('dragover', (event) => {
    event.preventDefault();
    app.dragging = true;
  });
  window.addEventListener('dragleave', () => {
    app.dragging = false;
  });
  window.addEventListener('drop', (event) => {
    event.preventDefault();
    app.onDrop(event);
  });

  const menuLayer = one('menu-layer');
  const menu = one('menu');
  const menuTemplate = one('menu-item');
  let lastMenuItems;
  let menuAnchor;
  let returnFocus;
  let menuFocused = false;
  const repositionMenu = () => {
    if (menuAnchor?.isConnected) positionMenu(menu, menuAnchor);
  };
  const menuResize = typeof ResizeObserver === 'function' ? new ResizeObserver(repositionMenu) : null;
  menuLayer.addEventListener('click', (event) => {
    if (event.target === menuLayer) app.closeMenu();
  });
  menuLayer.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    app.closeMenu();
  });
  window.addEventListener('resize', repositionMenu);
  window.addEventListener('scroll', repositionMenu, { capture: true, passive: true });
  window.visualViewport?.addEventListener('resize', repositionMenu);
  document.addEventListener('focusin', (event) => {
    if (menuFocused && !menu.contains(event.target)) focusMenu();
  });
  window.addEventListener('keydown', (event) => {
    if (!app.menu.open) {
      if (!event.defaultPrevented) app.onKey(event);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      app.closeMenu();
      return;
    }
    const keys = ['Tab', 'ArrowDown', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const buttons = [...menu.querySelectorAll('button')];
    const current = buttons.indexOf(document.activeElement);
    const move = event.key === 'ArrowUp' || event.shiftKey ? -1 : 1;
    let next = (current + move + buttons.length) % buttons.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = buttons.length - 1;
    buttons[next]?.focus();
  });

  function focusMenu() {
    (menu.querySelector('button') || menu).focus({ preventScroll: true });
  }

  function updateMenu() {
    const { open, anchor, ready, items } = app.menu;
    if (!open || !anchor) {
      if (menuLayer.hidden) return;
      menuFocused = false;
      menuAnchor = null;
      menuResize?.disconnect();
      menuLayer.hidden = true;
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
      returnFocus = null;
      return;
    }
    if (menuLayer.hidden) {
      returnFocus = document.activeElement;
      menuLayer.hidden = false;
    }
    const anchorChanged = menuAnchor !== anchor;
    if (anchorChanged) {
      menuAnchor = anchor;
      menuResize?.disconnect();
      menuResize?.observe(anchor);
      menuResize?.observe(menu);
    }
    const itemsChanged = lastMenuItems !== items;
    if (itemsChanged) {
      menuFocused = false;
      for (const button of menu.querySelectorAll('button')) button.remove();
      for (const item of items) {
        const button = menuTemplate.content.firstElementChild.cloneNode(true);
        icon(button, item.icon);
        setText(button.querySelector('span'), item.label);
        button.addEventListener('click', () => app.runMenuItem(item));
        menuTemplate.before(button);
      }
      lastMenuItems = items;
    }
    if (anchorChanged || itemsChanged) repositionMenu();
    if (ready && !menuFocused) {
      menuFocused = true;
      focusMenu();
    }
  }

  const snackbarTemplate = one('snackbar');
  const snackbarRows = new Map();
  function updateSnackbars() {
    updateRows(
      snackbarTemplate,
      snackbarRows,
      app.snackbars,
      (entry) => entry.id,
      (element) => {
        const button = element.querySelector('button');
        const row = {
          element,
          button,
          message: element.firstElementChild,
          label: button.firstElementChild,
          entry: null,
        };
        button.addEventListener('click', () => {
          row.entry.action?.run();
          app.dismissSnackbar(row.entry.id);
        });
        return row;
      },
      (row, entry) => {
        row.entry = entry;
        setText(row.message, entry.message);
        row.button.hidden = !entry.action;
        setText(row.label, entry.action?.label);
      },
    );
  }

  const dialogs = Object.fromEntries(
    ['equalizer', 'newPlaylist', 'addToPlaylist', 'confirm'].map((type) => [
      type,
      document.getElementById('dlg-' + type),
    ]),
  );
  for (const [type, dialog] of Object.entries(dialogs)) {
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      app.onDialogClose(type);
    });
    dialog.addEventListener('close', () => {
      if (!dialog.open) app.onDialogClose(type);
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) app.closeDialog();
    });
  }
  bind('dialog-close', 'click', () => app.closeDialog());
  bind('playlist-form', 'submit', (event) => {
    event.preventDefault();
    app.submitNewPlaylist();
  });
  bind('playlist-name', 'input', (event) => {
    app.dialog.name = event.target.value;
  });
  bind('playlist-new', 'click', () => app.openDialog('newPlaylist', { track: app.dialog.track }));
  bind('confirm', 'click', () => app.confirmDialog());

  const playlistTemplate = one('playlist-item');
  const playlistRows = new Map();
  const playlistsEmpty = one('playlists-empty');
  const createPlaylistButton = one('playlist-create');
  const confirmTitle = one('confirm-title');
  const confirmBody = one('confirm-body');
  const confirmLabel = one('confirm-label');

  const eqToggle = one('eq-toggle');
  const eqAuto = one('eq-auto');
  const eqYouTube = one('eq-youtube');
  const eqCustom = one('eq-custom');
  const eqDim = all('eq-dim');
  const eqResponse = one('eq-response');
  const eqPath = eqResponse.querySelector('path');
  const eqNotNaming = all('eq-not-naming');
  const eqNaming = one('eq-naming');
  const eqDelete = one('eq-delete');
  const eqSave = one('eq-save');
  const eqPreset = one('eq-preset');
  const eqPresetRows = new Map();
  const eqPreamp = one('eq-preamp');
  const eqPreampLabel = eqPreamp.parentElement.nextElementSibling;
  const eqBandTemplate = one('eq-band');
  const eqRange = app.EQ_RANGE;
  eqPreamp.min = -eqRange;
  eqPreamp.max = eqRange;
  const eqBands = app.EQ_LABELS.map((label, index) => {
    const band = eqBandTemplate.content.firstElementChild.cloneNode(true);
    const input = band.querySelector('input');
    input.min = -eqRange;
    input.max = eqRange;
    input.setAttribute('aria-label', label + ' gain');
    band.lastElementChild.textContent = label;
    input.addEventListener('input', () => app.updateEqBand(index, input.value));
    band.addEventListener('dblclick', () => app.updateEqBand(index, 0));
    eqBandTemplate.before(band);
    return { input, value: band.firstElementChild };
  });

  bind('eq-form', 'submit', (event) => event.preventDefault());
  bind('aya-toggle', 'click', () => app.toggleAya());
  bind('aya-size', 'click', (event) => {
    const large = root.querySelector('#ayau-panel').classList.toggle('is-large');
    event.currentTarget.setAttribute('aria-label', large ? 'Restore viewer' : 'Maximize viewer');
  });
  bind('eq-toggle', 'click', () => app.toggleEq());
  bind('eq-auto', 'click', () => app.toggleEqAuto());
  bind('eq-reset', 'click', () => app.resetEq());
  bind('eq-delete', 'click', () => app.deleteEqPreset());
  bind('eq-start-naming', 'click', () => {
    app.eqNaming = true;
    app.$nextTick(() => refs.eqName.focus());
  });
  bind('eq-cancel-naming', 'click', () => {
    app.eqNaming = false;
  });
  bind('eq-save', 'click', () => app.saveEqPreset());
  bind('eq-name', 'input', (event) => {
    app.eqCustomName = event.target.value;
  });
  bind('eq-name', 'keydown', (event) => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    app.saveEqPreset();
  });
  bind('eq-preamp', 'input', (event) => app.setEqPreamp(event.target.value));

  let responseKey;
  function updateEqualizer() {
    one('aya-toggle').setAttribute('aria-pressed', String(app.ayaEnabled));
    root.querySelector('#ayau-panel').hidden = !app.ayaEnabled;
    setText(
      one('aya-preset'),
      app.ytMode ? 'YouTube · static visual' : !app.eq.enabled ? 'Visualizer · EQ off' : 'Auto EQ · ' + app.ayaProfile,
    );
    const { enabled, auto, preset, gains } = app.eq;
    const preamp = app.eqPreamp;
    const nextResponseKey = [enabled, preamp, ...gains, app.ayaEnabled, app.ayaProfile].join(',');
    if (responseKey !== nextResponseKey) {
      eqPath.setAttribute('d', app.eqCurve);
      responseKey = nextResponseKey;
    }
    eqResponse.setAttribute(
      'aria-label',
      'Frequency response, ' + (app.ayaEnabled ? 'AYAUMUSIK ' + app.ayaProfile : preset) + ' preset',
    );
    eqToggle.classList.toggle('checked', enabled);
    eqToggle.setAttribute('aria-checked', enabled);
    shadeButton(eqAuto, auto);
    eqAuto.setAttribute('aria-pressed', auto);
    for (const element of eqDim) element.classList.toggle('opacity-50', !enabled);
    eqYouTube.hidden = !app.ytMode;
    eqCustom.hidden = preset !== 'Custom';
    eqDelete.hidden = !app.eqIsCustomPreset;
    eqNaming.hidden = !app.eqNaming;
    for (const button of eqNotNaming) button.hidden = app.eqNaming;
    eqSave.disabled = !app.eqCustomName.trim();
    setValue(refs.eqName, app.eqCustomName);

    updateRows(
      eqPreset,
      eqPresetRows,
      app.eqPresetNames,
      (name) => name,
      (element, name) => {
        element.firstElementChild.textContent = name;
        element.addEventListener('click', () => app.applyEqPreset(name));
        return { element };
      },
      ({ element }, name) => {
        const selected = name === preset;
        element.setAttribute('aria-selected', selected);
        shadeButton(element, selected);
      },
    );

    const fraction = (db) => (db + eqRange) / (2 * eqRange);
    for (const [index, band] of eqBands.entries()) {
      const gain = gains[index];
      setText(band.value, (gain > 0 ? '+' : '') + gain + ' dB');
      setValue(band.input, gain);
      setFraction(band.input, fraction(gain));
    }
    setText(eqPreampLabel, (preamp > 0 ? '+' : '') + preamp.toFixed(1) + ' dB');
    setValue(eqPreamp, preamp);
    setFraction(eqPreamp, fraction(preamp));
    eqPreamp.disabled = auto;
    eqPreamp.parentElement.classList.toggle('is-disabled', auto);
  }

  function updateDialogs() {
    const { type, name, title, body, confirmLabel: label } = app.dialog;
    for (const [key, dialog] of Object.entries(dialogs)) {
      if (key !== type && dialog.open) app.syncDialog(dialog, key);
    }
    switch (type) {
      case 'equalizer':
        updateEqualizer();
        break;
      case 'newPlaylist':
        setValue(refs.newPlaylistName, name || '');
        createPlaylistButton.disabled = !name?.trim();
        break;
      case 'addToPlaylist': {
        const playlists = app.playlistsView.filter((playlist) => playlist.id !== 'favorites');
        updateRows(
          playlistTemplate,
          playlistRows,
          playlists,
          (playlist) => playlist.id,
          (element, playlist) => {
            element.addEventListener('click', () => app.addTrackToPlaylist(app.dialog.track, playlist.id));
            return { element, label: element.querySelector('span') };
          },
          (row, playlist) => setText(row.label, playlist.name),
        );
        playlistsEmpty.hidden = playlists.length > 0;
        break;
      }
      case 'confirm':
        setText(confirmTitle, title);
        setText(confirmBody, body);
        setText(confirmLabel, label);
        break;
    }
    if (dialogs[type]) app.syncDialog(dialogs[type], type);
  }

  function update() {
    const inPlayer = app.route.name === 'player';
    const inSettings = app.route.name === 'settings';
    const showRail = !inPlayer && !inSettings;
    root.classList.toggle('is-player-route', inPlayer);
    desktopNav.hidden = !showRail;
    mobileNav.hidden = inSettings;
    refs.overlay.hidden = inPlayer;
    contentPadding.style.paddingBottom = inPlayer ? '' : 'calc(var(--bottom-overlay-height, 0px) + 16px)';
    contentIndent.classList.toggle('sm:pl-20', showRail);
    for (const { item, link, indicator } of navLinks) {
      const active = app.isNavActive(item);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
      indicator.classList.toggle('bg-secondaryContainer', active);
      indicator.classList.toggle('text-onSecondaryContainer', active);
      indicator.classList.toggle('text-onSurface', !active);
    }

    const track = app.currentTrack;
    setText(time, app.formatTime(app.currentTime));
    setText(duration, app.formatTime(app.duration));
    seek.max = app.duration || 1;
    seek.disabled = !track;
    seek.parentElement.classList.toggle('is-disabled', !track);
    setValue(seek, app.currentTime);
    setFraction(seek, app.timelineFrac);
    setValue(volume, app.muted ? 0 : app.volume);
    setFraction(volume, app.muted ? 0 : app.volume);
    volumeArea.hidden = !app.settings.volumeInPlayer;
    trackLink.setAttribute('aria-label', track ? 'Open full player' : 'Open player');
    trackInfo.hidden = !track;
    setText(trackName, track?.name);
    setText(trackArtist, track?.artist);
    const src = track?.artwork;
    artwork.hidden = !src;
    if (src && artwork.getAttribute('src') !== src) artwork.setAttribute('src', src);
    else if (!src && artwork.hasAttribute('src')) artwork.removeAttribute('src');
    for (const button of play) {
      button.setAttribute('aria-label', app.isPlaying ? 'Pause' : 'Play');
      icon(button, app.isPlaying ? 'pause' : 'play');
    }
    shuffle.setAttribute('aria-label', app.shuffle ? 'Disable shuffle' : 'Enable shuffle');
    shuffle.setAttribute('aria-pressed', app.shuffle);
    shuffle.querySelector('svg').classList.toggle('text-primary', app.shuffle);
    repeat.setAttribute('aria-label', 'Repeat: ' + app.repeat);
    repeat.setAttribute('aria-pressed', app.repeat !== 'off');
    repeat.querySelector('svg').classList.toggle('text-primary', app.repeat !== 'off');
    icon(repeat, app.repeat === 'one' ? 'repeatOnce' : 'repeat');

    dropOverlay.hidden = !app.dragging;
    updateMenu();
    updateSnackbars();
    updateDialogs();
  }

  return { update, refs };
}
