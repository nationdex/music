export const DEFAULT_SETTINGS = {
  lyricsProvider: 'auto',
  lyricsPrefer: 'word',
  theme: 'auto', // 'auto' (follow the OS) | 'dark' | 'light'
  pickColorFromArtwork: true,
  accent: '', // '' = built-in palette, otherwise '#rrggbb'
  motion: 'auto', // 'auto' | 'reduced' | 'full'
  volumeInPlayer: true,
  preservePitch: true,
  discoveryContent: 'music',
  discoveryRating: 'standard',
  discoverySource: 'youtube', // 'youtube' (full tracks) | 'itunes' (30 s previews)
  volume: 1,
  outputReductionDb: 0,
  discordRpc: false, // show what is playing on Discord (needs tools/discord-rpc running)
  discordClientId: '', // Discord application id (discord.com/developers)
};

// ------------------------------------------------------------ upstream APIs
// Bun proxies these prefixes (see server/upstreams.js); no API key is needed:
// injected there and never reaches the browser.

export const API = {
  adi: '/up/adi',
  lrclib: '/up/lrclib',
  lrcmux: '/up/lrcmux',
  itunes: '/up/itunes',
  audius: '/up/audius',
  innertube: '/up/innertube',
};
export const ADI_PROVIDERS = [
  'lrclib',
  'betterlyrics',
  'unison',
  'amll-ttml-db',
  'lrc-red',
  'spotify',
  'kugou',
  'netease',
  'qqmusic',
  'kuwo',
  'migu',
  'musixmatch',
  'youtube-music',
  'apple-music',
  'deezer',
  'lyricsovh',
  'popcat',
];

// Titles that are commentary or edits of a song rather than the song itself.
export const DERIVATIVE_TITLES = [
  'shorten',
  'reaction',
  'cover',
  'karaoke',
  'tutorial',
  'lesson',
  'slowed',
  'reverb',
  'mashup',
  '1 hour',
  '10 hour',
  'loop',
  'sped up',
  'nightcore',
];

/**
 * Validates a parsed backup file. Returns { settings, favorites, playlists, eq, remoteTracks }
 * holding only well-formed parts (anything else is dropped), or null when the input is not an object.
 */
export function validateBackup(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const out = { settings: null, favorites: null, playlists: null, eq: null, remoteTracks: [] };
  const s = data.settings;
  if (s && typeof s === 'object' && !Array.isArray(s)) {
    out.settings = {};
    for (const [key, def] of Object.entries(DEFAULT_SETTINGS)) {
      if (key in s && typeof s[key] === typeof def && (typeof def !== 'number' || Number.isFinite(s[key])))
        out.settings[key] = s[key];
    }
  }
  if (Array.isArray(data.favorites)) out.favorites = data.favorites.filter((id) => typeof id === 'string');
  if (Array.isArray(data.playlists)) {
    out.playlists = data.playlists
      .filter(
        (p) =>
          p &&
          typeof p === 'object' &&
          typeof p.id === 'string' &&
          typeof p.name === 'string' &&
          Array.isArray(p.trackIds),
      )
      .map((p) => ({ ...p, id: p.id, name: p.name, trackIds: p.trackIds.filter((id) => typeof id === 'string') }));
  }
  if (data.eq && typeof data.eq === 'object' && !Array.isArray(data.eq)) out.eq = data.eq;
  if (Array.isArray(data.remoteTracks)) {
    out.remoteTracks = data.remoteTracks.filter(
      (t) => t && typeof t === 'object' && typeof t.id === 'string' && typeof t.name === 'string',
    );
  }
  return out;
}

// File picker filter. iOS Safari shows only the photo/video library for a bare `audio/*`, so
// the extensions are listed too, which makes it open the Files browser.
export const AUDIO_ACCEPT =
  '.mp3,.m4a,.m4b,.aac,.flac,.ogg,.oga,.opus,.wav,.weba,.webm,.mp4,.caf,.aif,.aiff,.zip,audio/mpeg,audio/mp4,audio/x-m4a,audio/aac,audio/flac,audio/ogg,audio/wav,audio/x-wav,audio/webm,audio/aiff,audio/x-aiff,audio/*,application/zip';

const AUDIO_EXTENSIONS = /\.(mp3|m4a|m4b|aac|flac|ogg|oga|opus|wav|weba|webm|mp4|caf|aif|aiff)$/i;

/** iOS often reports audio files with an empty or video/* type, so the extension counts too. */
export function isAudioFile(file) {
  const type = String(file?.type || '').toLowerCase();
  return type.startsWith('audio/') || AUDIO_EXTENSIONS.test(file?.name || '');
}

const AUDIO_MIME = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  m4b: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
  weba: 'audio/webm',
  webm: 'audio/webm',
  mp4: 'audio/mp4',
  caf: 'audio/x-caf',
  aif: 'audio/aiff',
  aiff: 'audio/aiff',
};

/** MIME type for a picked file. iOS may hand over an empty type, which stops Safari playing the stored blob. */
export function audioMime(file) {
  const type = String(file?.type || '').toLowerCase();
  if (type.startsWith('audio/')) return type;
  return (
    AUDIO_MIME[
      String(file?.name || '')
        .split('.')
        .pop()
        .toLowerCase()
    ] ||
    type ||
    'audio/mpeg'
  );
}
