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
  discordClientId: '' // Discord application id (discord.com/developers)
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
  innertube: '/up/innertube'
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
  'popcat'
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
  'nightcore'
];
