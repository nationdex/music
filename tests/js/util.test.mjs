import assert from 'node:assert/strict';
import test from 'node:test';
import { validateBackup } from '../../site/assets/js/config.js';
import { shuffled } from '../../site/assets/js/util.js';

test('shuffled keeps every item, does not mutate, and is deterministic with a seeded random', () => {
  const src = [1, 2, 3, 4, 5, 6];
  const out = shuffled(src);
  assert.deepEqual(src, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual([...out].sort(), src);
  assert.deepEqual(
    shuffled(src, () => 0),
    [2, 3, 4, 5, 6, 1],
  );
  assert.deepEqual(shuffled([]), []);
});

test('validateBackup drops malformed parts and unknown settings', () => {
  assert.equal(validateBackup(null), null);
  assert.equal(validateBackup([]), null);
  const v = validateBackup({
    settings: { theme: 'dark', volume: 'loud', evil: 1, motion: 5 },
    favorites: ['a', 3, 'b'],
    playlists: [
      { id: 'p', name: 'P', trackIds: ['a', 7] },
      { id: 1, name: 'x', trackIds: [] },
      null,
      { id: 'q', name: 'Q' },
    ],
    eq: { gains: [] },
    remoteTracks: [{ id: 'x', name: 'N' }, { id: 5 }],
  });
  assert.deepEqual(v.settings, { theme: 'dark' });
  assert.deepEqual(v.favorites, ['a', 'b']);
  assert.deepEqual(v.playlists, [{ id: 'p', name: 'P', trackIds: ['a'] }]);
  assert.deepEqual(v.eq, { gains: [] });
  assert.equal(v.remoteTracks.length, 1);
  const empty = validateBackup({});
  assert.equal(empty.settings, null);
  assert.equal(empty.favorites, null);
});
