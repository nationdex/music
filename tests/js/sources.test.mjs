import assert from 'node:assert/strict';
import { test } from 'node:test';
import { innertubeClientVersion, parseAudiusSearch, parseInnertubeSearch } from '../../site/assets/js/sources.js';

test('Audius rows get an au: id and a same-origin stream URL; locked tracks are dropped', () => {
  const rows = parseAudiusSearch(
    {
      data: [
        {
          id: 'vZJJz',
          title: 'A',
          user: { name: 'Chan' },
          artwork: { '480x480': 'https://a/b.jpg' },
          duration: 190,
          is_streamable: true,
        },
        { id: 'zz', title: 'locked', access: { stream: false } },
      ],
    },
    'http://h',
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, 'au:vZJJz');
  assert.equal(rows[0].channel, 'Chan');
  assert.equal(rows[0].artwork, 'https://a/b.jpg');
  assert.equal(rows[0].stream, 'http://h/up/audius/v1/tracks/vZJJz/stream');
  assert.deepEqual(parseAudiusSearch(null), []);
});

const video = (id, title, channel, length, owner = []) => ({
  videoRenderer: {
    videoId: id,
    title: { runs: [{ text: title }] },
    ownerText: { runs: [{ text: channel }] },
    lengthText: { simpleText: length },
    ownerBadges: owner,
  },
});
const innertube = (...vids) => ({
  contents: {
    twoColumnSearchResultsRenderer: {
      primaryContents: { sectionListRenderer: { contents: [{ itemSectionRenderer: { contents: vids } }] } },
    },
  },
});

test('parseInnertubeSearch keeps non-artist uploads of song length, ranked after artist channels', () => {
  const rows = parseInnertubeSearch(
    innertube(
      video('a', 'Song', 'Some Uploader', '3:30'),
      video('b', 'Song', 'Artist - Topic', '3:31'),
      video('c', 'Song (Gameplay)', 'Artist - Topic', '3:31'),
      video('d', 'Short clip', 'Some Uploader', '0:20'),
      video('e', 'Ten hours', 'Some Uploader', '10:00:00'),
    ),
  );
  assert.deepEqual(
    rows.map((r) => r.id),
    ['b', 'a'],
  );
  assert.equal(rows[0].official, true);
  assert.equal(rows[1].official, false);
});

test('innertubeClientVersion is date-derived', () => {
  assert.equal(innertubeClientVersion(new Date('2026-12-13T00:00:00Z')), '2.20261211.00.00');
});
