import { cleanYouTubeMeta, itunesSearch, youtubeSearch } from './sources.js';
import { observable } from './state.js';

export function createDiscovery(app, update) {
  return observable(
    {
      query: '',
      loading: false,
      error: '',
      results: [],
      searchVersion: 0,
      title: 'Top Hits',
      source: 'youtube', // 'youtube' | 'audius' | 'itunes'

      app() {
        return app;
      },

      init() {
        this.search('Top Hits', true);
      },

      async search(term, initial = false) {
        term = (term || '').trim();
        if (!term) return;
        const version = ++this.searchVersion;
        this.results = [];
        this.loading = true;
        this.error = '';
        this.title = initial ? 'Top Hits' : 'Songs';
        const mode = this.app().settings.discoveryRating;
        const wantYouTube = this.app().settings.discoverySource !== 'itunes';
        this.source = wantYouTube ? 'youtube' : 'itunes';
        try {
          let rows = null;
          let failed = false;
          if (wantYouTube) {
            try {
              rows = await youtubeSearch(term, 24, mode, this.app().settings.discoveryContent);
            } catch (e) {
              if (!e.status) throw e;
              failed = true; // every keyless source failed
            }
          }
          if (version !== this.searchVersion) return;
          if (rows?.length) {
            this.source = rows.some((r) => !r.stream) ? 'youtube' : 'audius';
            this.results = rows.map((r) => {
              const m = cleanYouTubeMeta(r.title, r.channel);
              if (r.stream) {
                // Audius: a full track over plain HTTP, played by the audio element like a preview.
                return {
                  id: r.id,
                  name: r.title,
                  artist: r.channel,
                  album: 'Audius',
                  genre: r.genre,
                  artwork: r.artwork,
                  duration: r.duration || 0,
                  source: 'remote',
                  previewUrl: r.stream,
                };
              }
              return {
                id: r.id,
                videoId: r.id,
                name: m.name,
                artist: m.artist,
                album: 'YouTube',
                artwork: r.artwork,
                duration: r.duration || 0,
                source: 'youtube',
                previewUrl: null,
              };
            });
          } else {
            // Chosen in Settings, or YouTube/Audius had nothing or failed: 30-second Apple previews, once.
            let data;
            try {
              data = await itunesSearch(term, 24, mode, this.app().settings.discoveryContent);
            } catch (e) {
              if (version !== this.searchVersion) return;
              if (rows)
                data = []; // sources answered empty; previews erroring is not worth an error screen
              else throw e;
            }
            if (version !== this.searchVersion) return;
            this.source = 'itunes';
            this.results = data
              .map((r) => ({
                id: r.trackId,
                name: r.trackName,
                artist: r.artistName,
                album: r.collectionName,
                genre: r.primaryGenreName,
                artwork: (r.artworkUrl100 || '').replace('100x100', '600x600'),
                previewUrl: r.previewUrl,
                duration: Math.round((r.trackTimeMillis || 0) / 1000),
                source: 'remote',
              }))
              .filter((r) => r.previewUrl);
            if (failed && !this.results.length) throw Object.assign(new Error('Search failed'), { status: 502 });
          }
        } catch (e) {
          if (version !== this.searchVersion) return;
          console.error('Discovery search error:', e);
          this.results = [];
          this.error = 'Failed to fetch';
        } finally {
          if (version === this.searchVersion) this.loading = false;
        }
      },

      play(item) {
        const app = this.app();
        const list = this.results.map((r) => app.trackFromItem(r));
        app.playFromList(list, this.results.indexOf(item));
      },

      isItemPlaying(item) {
        const cur = this.app().currentTrack;
        if (!cur || !this.app().isPlaying) return false;
        return (item.videoId && cur.videoId === item.videoId) || (cur.name === item.name && cur.artist === item.artist);
      },

      isSaved(item) {
        return this.app().tracks.some(
          (t) =>
            (item.videoId && t.videoId === item.videoId) ||
            (t.stored === false && t.name === item.name && t.artist === item.artist),
        );
      },

      save(item) {
        const app = this.app();
        const t = app.trackFromItem(item);
        if (app.tracks.some((x) => x.id === t.id)) return;
        app.addRemoteTrack({
          id: t.id,
          name: t.name,
          artist: t.artist,
          album: t.album,
          genre: t.genre,
          artwork: t.artwork,
          duration: t.duration,
          source: t.source,
          videoId: t.videoId,
          url: t.url,
        });
        app.snackbar('Added to your library');
      },
    },
    update,
  );
}
