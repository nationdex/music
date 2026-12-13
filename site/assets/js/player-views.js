export function mountPlayerView(host, app, fragment) {
  if (fragment === 'settings') return mountSettings(host, app);
  return mountPlayer(host, app);
}

function mountSettings(host, app) {
  const el = (n) => host.querySelector(`[data-setting-${n}]`);
  const listen = (n, type, fn) => el(n).addEventListener(type, fn);
  const show = (n, yes) => {
    el(n).style.display = yes ? '' : 'none';
  };
  listen('back', 'click', () => app.goBack());
  listen('clear-action', 'click', () => app.openDialog('clearLibrary'));
  listen('import-files', 'change', (e) => {
    app.importFiles(e.target.files);
    e.target.value = '';
  });
  for (const [n, key] of [
    ['artwork-action', 'pickColorFromArtwork'],
    ['volume-action', 'volumeInPlayer'],
  ])
    listen(n, 'click', () => {
      app.settings[key] = !app.settings[key];
      app.persistSettings();
    });
  listen('accent-reset', 'click', () => {
    app.settings.accent = '';
    app.persistSettings();
  });
  listen('accent-input', 'input', (e) => app.setAccent(e.target.value));
  for (const n of ['equalizer', 'comfort-equalizer']) listen(n, 'click', () => app.openDialog('equalizer'));
  listen('speed-input', 'input', (e) => app.setSpeed(e.target.value));
  listen('speed-reset', 'click', () => app.setSpeed(1));
  listen('pitch-action', 'click', () => {
    app.settings.preservePitch = app.settings.preservePitch === false;
    app.persistSettings();
  });
  listen('reduction-input', 'input', (e) => app.setOutputReduction(e.target.value));
  listen('discord-action', 'click', () => {
    app.settings.discordRpc = !app.settings.discordRpc;
    app.syncPresence();
  });
  listen('discord-id', 'input', (e) => {
    app.settings.discordClientId = e.target.value.trim();
  });
  listen('discord-test', 'click', () => app.testDiscord());
  listen('install-action', 'click', () => app.installApp());
  listen('export', 'click', () => app.exportBackup());
  listen('import-backup', 'change', (e) => app.importBackup(e));
  const selects = [...host.querySelectorAll('[data-select]')];
  function closeSelect(select) {
    select.querySelector('[role=listbox]').hidden = true;
    select.querySelector('[role=listbox]').style.display = 'none';
    select.querySelector('[aria-haspopup]').setAttribute('aria-expanded', 'false');
  }
  selects.forEach((select) => {
    const trigger = select.querySelector('[aria-haspopup]');
    const list = select.querySelector('[role=listbox]');
    trigger.addEventListener('click', () => {
      const open = list.hidden;
      selects.forEach(closeSelect);
      list.hidden = !open;
      list.style.display = open ? '' : 'none';
      trigger.setAttribute('aria-expanded', String(open));
    });
    list.addEventListener('click', (e) => {
      const option = e.target.closest('[data-value]');
      if (!option) return;
      app.settings[select.dataset.select] = option.dataset.value;
      app.persistSettings();
      closeSelect(select);
      trigger.focus();
    });
    select.addEventListener('keydown', (e) => {
      const options = [...list.querySelectorAll('[role=option]')];
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeSelect(select);
        trigger.focus();
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const i = options.indexOf(document.activeElement);
        options[(i + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length].focus();
      }
    });
  });
  const outside = (e) =>
    selects.forEach((select) => {
      if (!select.contains(e.target)) closeSelect(select);
    });
  const scroll = () =>
    host.querySelector('[data-scroll-header]').classList.toggle('bg-surfaceContainerHigh', window.scrollY > 4);
  document.addEventListener('click', outside);
  window.addEventListener('scroll', scroll, { passive: true });
  function update() {
    const s = app.settings;
    el('track-count').textContent = app.tracks.length + (app.tracks.length === 1 ? ' track' : ' tracks');
    el('clear-disabled').disabled = app.tracks.length === 0;
    for (const [n, value] of [
      ['artwork-switch', s.pickColorFromArtwork],
      ['volume-switch', s.volumeInPlayer],
      ['pitch-switch', s.preservePitch !== false],
      ['discord-switch', s.discordRpc],
    ]) {
      el(n).classList.toggle('checked', !!value);
      el(n).setAttribute('aria-checked', String(!!value));
    }
    show('accent-reset-visible', s.accent);
    el('accent-value').value = s.accent || '#c0000c';
    el('speed-label').textContent = app.playbackSpeed + 'x';
    el('speed-value').value = app.playbackSpeed;
    el('speed-value').parentElement.style.setProperty('--f', (app.playbackSpeed - 0.5) / 1.5);
    el('speed-reset-disabled').disabled = app.playbackSpeed === 1;
    el('reduction-label').textContent = s.outputReductionDb + ' dB';
    el('reduction-value').value = s.outputReductionDb;
    show('discord-options', s.discordRpc);
    if (document.activeElement !== el('discord-id')) el('discord-id').value = s.discordClientId || '';
    el('discord-status').textContent =
      {
        off: 'Not connected',
        connected: 'Connected to Discord',
        'no-bridge': 'Bridge not running',
        'no-discord': 'Discord not running',
        error: 'Discord refused the update',
      }[app.discordStatus] || '';
    show('installed', app.installed);
    show('install-description', !app.installed && app.installable);
    show('install-hint-visible', !app.installed && !app.installable);
    el('install-hint').textContent = app.installHint;
    show('install-button-visible', !app.installed && app.installable);
    selects.forEach((select) => {
      const value = s[select.dataset.select];
      const options = select.querySelectorAll('[role=option]');
      options.forEach((option) => {
        const selected = option.dataset.value === value;
        option.setAttribute('aria-selected', String(selected));
        option.classList.toggle('text-primary', selected);
        option.classList.toggle('text-onSurface', !selected);
        if (selected) select.querySelector('[aria-haspopup] span').textContent = option.textContent;
      });
    });
    scroll();
  }
  return {
    update,
    destroy() {
      document.removeEventListener('click', outside);
      window.removeEventListener('scroll', scroll);
    },
  };
}

function mountPlayer(host, app) {
  const el = (n) => host.querySelector(`[data-player-${n}]`);
  const show = (n, value) => {
    el(n).style.display = value ? '' : 'none';
  };
  let tab = 'queue';
  for (const [n, method] of [
    ['back', 'goBack'],
    ['shuffle-action', 'toggleShuffle'],
    ['previous', 'prevTrack'],
    ['play-action', 'togglePlay'],
    ['next', 'nextTrack'],
    ['repeat-action', 'cycleRepeat'],
    ['mute', 'toggleMute'],
  ])
    el(n).addEventListener('click', () => app[method]());
  el('timeline-input').addEventListener('input', (e) => app.seek(e));
  el('volume-input').addEventListener('input', (e) => app.setVolume(e));
  el('equalizer').addEventListener('click', () => app.openDialog('equalizer'));
  el('browse').addEventListener('click', (e) => {
    e.preventDefault();
    app.go('/library/tracks');
  });
  host.querySelectorAll('[data-tab]').forEach((button) =>
    button.addEventListener('click', () => {
      tab = button.dataset.tab;
      if (tab === 'lyrics' && app.lyricsStatus === 'idle' && app.currentTrack) app.fetchLyrics();
      update();
    }),
  );
  app.$nextTick(() => {
    if (host.isConnected && app.lyricsStatus === 'idle' && app.currentTrack) app.fetchLyrics();
  });
  const queue = host.querySelector('[data-queue-list]');
  const history = host.querySelector('[data-history-list]');
  const lyrics = host.querySelector('[data-lyrics-list]');
  let queueSignature = '',
    historySignature = '',
    lyricSignature = '';
  const escape = (value) =>
    String(value ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  function rows(container, tracks, isQueue) {
    container.innerHTML = tracks
      .map(
        (track, i) =>
          `<div class="interactable h-16 shrink-0 gap-3 rounded-lg px-3 text-left" role="button" tabindex="0" data-index="${i}"><div class="relative size-10 shrink-0 overflow-hidden rounded bg-secondaryContainerVariant">${track.artwork ? `<img src="${escape(track.artwork)}" alt="" class="size-full object-cover" loading="lazy" />` : '<svg class="absolute inset-0 m-auto size-6 fill-current" viewBox="0 0 24 24" role="presentation"><use href="#system-icon-musicNote"></use></svg>'}</div><div class="min-w-0 grow"><div class="truncate text-title-sm ${isQueue && i === app.queuePos ? 'text-primary' : ''}">${escape(track.name)}</div><div class="truncate text-body-sm opacity-80">${escape(track.artist)}</div></div>${isQueue ? `<span class="text-body-md tabular-nums opacity-80">${escape(app.formatTime(track.duration))}</span><button type="button" class="m3-button-base flex size-10 shrink-0 items-center justify-center rounded-full" aria-label="Remove from queue" data-remove><div class="button-content"><svg class="pointer-events-none shrink-0 fill-current size-5" role="presentation" viewBox="0 0 24 24"><use href="#system-icon-close"></use></svg></div></button>` : ''}</div>`,
      )
      .join('');
  }
  function activate(e, isQueue) {
    const row = e.target.closest('[data-index]');
    if (!row) return;
    const i = Number(row.dataset.index);
    if (e.target.closest('[data-remove]')) {
      app.removeFromQueue(i);
      return;
    }
    if (isQueue) app.playQueueIndex(i);
    else app.playFromList(app.history, i);
  }
  for (const [container, isQueue] of [
    [queue, true],
    [history, false],
  ]) {
    container.addEventListener('click', (e) => activate(e, isQueue));
    container.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.target.closest('[data-remove]')) activate(e, isQueue);
    });
  }
  lyrics.addEventListener('click', (e) => {
    const button = e.target.closest('[data-line]');
    if (button) app.seekToLine(app.lyricLines[Number(button.dataset.line)]);
  });
  function update() {
    const track = app.currentTrack;
    host.querySelectorAll('[data-artwork]').forEach((img) => {
      img.style.display = track?.artwork ? '' : 'none';
      if (track?.artwork && img.getAttribute('src') !== track.artwork) img.setAttribute('src', track.artwork);
    });
    const fallback = host.querySelector('.aspect-square > svg');
    if (fallback) fallback.style.display = track?.artwork ? 'none' : '';
    show('track-info', track);
    el('track-name').textContent = track?.name || '';
    el('track-artist').textContent = track?.artist || '';
    el('current-time').textContent = app.formatTime(app.currentTime);
    el('timeline').classList.toggle('is-disabled', !track);
    el('timeline-fraction').style.setProperty('--f', app.timelineFrac);
    el('timeline-max').max = app.duration || 1;
    el('timeline-value').value = app.currentTime;
    el('timeline-disabled').disabled = !track;
    el('duration').textContent = app.formatTime(app.duration);
    el('shuffle-pressed').setAttribute('aria-pressed', String(app.shuffle));
    el('shuffle-icon').classList.toggle('text-primary', app.shuffle);
    el('play-label').setAttribute('aria-label', app.isPlaying ? 'Pause' : 'Play');
    el('play-icon').setAttribute('href', app.isPlaying ? '#system-icon-pause' : '#system-icon-play');
    el('repeat-pressed').setAttribute('aria-pressed', String(app.repeat !== 'off'));
    el('repeat-icon').classList.toggle('text-primary', app.repeat !== 'off');
    el('repeat-glyph').setAttribute('href', app.repeat === 'one' ? '#system-icon-repeatOnce' : '#system-icon-repeat');
    el('volume-icon').setAttribute(
      'href',
      app.muted || app.volume === 0 ? '#system-icon-volumeOff' : '#system-icon-volumeLow',
    );
    el('volume-fraction').style.setProperty('--f', app.muted ? 0 : app.volume);
    el('volume-value').value = app.muted ? 0 : app.volume;
    host.querySelectorAll('[data-tab]').forEach((button) => {
      const selected = button.dataset.tab === tab;
      button.setAttribute('aria-selected', String(selected));
      button.classList.toggle('bg-secondaryContainer', selected);
      button.classList.toggle('text-onSecondaryContainer', selected);
    });
    show('queue-tab-panel', tab === 'queue');
    show('queue-empty', !app.queue.length);
    show('queue-content', app.queue.length);
    show('history-tab-panel', tab === 'history');
    show('history-empty', !app.history.length);
    show('history-content', app.history.length);
    show('lyrics-tab-panel', tab === 'lyrics');
    const q = JSON.stringify([app.queue, app.queuePos]);
    if (q !== queueSignature) {
      rows(queue, app.queue, true);
      queueSignature = q;
    }
    const h = JSON.stringify(app.history);
    if (h !== historySignature) {
      rows(history, app.history, false);
      historySignature = h;
    }
    show('lyrics-empty', !track);
    show('lyrics-loading', track && app.lyricsStatus === 'loading');
    show('lyrics-error', track && app.lyricsStatus === 'error');
    el('lyrics-error-text').textContent = app.lyricsContent || '';
    show('lyrics-synced', track && app.lyricLines.length);
    show('lyrics-plain', track && !app.lyricLines.length && app.lyricsStatus === 'plain');
    el('lyrics-plain-text').textContent = app.lyricsContent || '';
    show('lyrics-none', track && app.lyricsStatus === 'none');
    const l = JSON.stringify(app.lyricLines);
    if (l !== lyricSignature) {
      lyrics.innerHTML = app.lyricLines
        .map(
          (line, i) =>
            `<button type="button" data-line="${i}" class="text-left text-headline-sm transition-all duration-300">${escape(line.text || '·')}</button>`,
        )
        .join('');
      lyricSignature = l;
    }
    lyrics.querySelectorAll('[data-line]').forEach((button, i) => {
      const active = i === app.activeLyricIndex;
      button.dataset.lyricActive = String(active);
      button.classList.toggle('opacity-100', active);
      button.classList.toggle('opacity-40', !active);
      button.classList.toggle('hover:opacity-70', !active);
    });
  }
  return { update };
}
