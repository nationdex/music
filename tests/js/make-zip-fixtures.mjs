// Builds the ZIP fixtures used by tests/js/zip.test.mjs and mobile/test (run from the repo root).
//
//   bun tests/js/make-zip-fixtures.mjs        (node works too)
import { deflateRawSync } from 'node:zlib';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';

const OUT = 'tests/fixtures/zip';
mkdirSync(OUT, { recursive: true });
const AUDIO = readFileSync('mobile/test/fixtures/tagged.mp3');
const FLAC = readFileSync('mobile/test/fixtures/tagged.flac');
const TEXT = Buffer.from('cover art placeholder\n'.repeat(50));

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(data) {
  let c = 0xffffffff;
  for (const byte of data) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const DOS_TIME = 0;
const DOS_DATE = (1 << 5) | 1; // 1980-01-01

function u16(n) {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
}
function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
}
function u64(n) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
}

/**
 * entries: { name, data, method?: 0|8, zip64?, descriptor? }.
 * zip64: sizes and offset live in the 0x0001 extra field. descriptor: sizes and CRC follow the data (bit 3).
 */
function buildZip(entries, { comment = '', zip64Tail = false } = {}) {
  const chunks = [];
  const central = [];
  let offset = 0;
  const push = (buf) => {
    chunks.push(buf);
    offset += buf.length;
  };
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = entry.data ?? Buffer.alloc(0);
    const method = entry.method ?? 0;
    const packed = method === 8 ? deflateRawSync(data) : data;
    const crc = crc32(data);
    const flags = (/[^\x00-\x7f]/.test(entry.name) ? 0x800 : 0) | (entry.descriptor ? 8 : 0);
    const start = offset;
    const big = (n) => (entry.zip64 ? 0xffffffff : n);
    const localExtra = entry.zip64
      ? Buffer.concat([u16(1), u16(16), u64(data.length), u64(packed.length)])
      : Buffer.alloc(0);
    push(
      Buffer.concat([
        u32(0x04034b50),
        u16(entry.zip64 ? 45 : 20),
        u16(flags),
        u16(method),
        u16(DOS_TIME),
        u16(DOS_DATE),
        u32(entry.descriptor ? 0 : crc),
        u32(entry.descriptor ? 0 : big(packed.length)),
        u32(entry.descriptor ? 0 : big(data.length)),
        u16(name.length),
        u16(localExtra.length),
        name,
        localExtra,
      ]),
    );
    push(packed);
    if (entry.descriptor) push(Buffer.concat([u32(0x08074b50), u32(crc), u32(packed.length), u32(data.length)]));
    const centralExtra = entry.zip64
      ? Buffer.concat([u16(1), u16(24), u64(data.length), u64(packed.length), u64(start)])
      : Buffer.alloc(0);
    central.push(
      Buffer.concat([
        u32(0x02014b50),
        u16(entry.zip64 ? 45 : 20),
        u16(entry.zip64 ? 45 : 20),
        u16(flags | (entry.encrypted ? 1 : 0)),
        u16(method),
        u16(DOS_TIME),
        u16(DOS_DATE),
        u32(crc),
        u32(big(packed.length)),
        u32(big(data.length)),
        u16(name.length),
        u16(centralExtra.length),
        u16(0),
        u16(0),
        u16(0),
        u32(entry.name.endsWith('/') ? 0x10 : 0),
        u32(entry.zip64 ? 0xffffffff : start),
        name,
        centralExtra,
      ]),
    );
  }
  const centralStart = offset;
  for (const record of central) push(record);
  const centralSize = offset - centralStart;
  if (zip64Tail) {
    const end64 = offset;
    push(
      Buffer.concat([
        u32(0x06064b50),
        u64(44),
        u16(45),
        u16(45),
        u32(0),
        u32(0),
        u64(entries.length),
        u64(entries.length),
        u64(centralSize),
        u64(centralStart),
      ]),
    );
    push(Buffer.concat([u32(0x07064b50), u32(0), u64(end64), u32(1)]));
  }
  const note = Buffer.from(comment);
  push(
    Buffer.concat([
      u32(0x06054b50),
      u16(0),
      u16(0),
      u16(zip64Tail ? 0xffff : entries.length),
      u16(zip64Tail ? 0xffff : entries.length),
      u32(zip64Tail ? 0xffffffff : centralSize),
      u32(zip64Tail ? 0xffffffff : centralStart),
      u16(note.length),
      note,
    ]),
  );
  return Buffer.concat(chunks);
}

const album = (method) => [
  { name: 'Album/', method: 0 },
  { name: 'Album/01 - Midnight Drive.mp3', data: AUDIO, method },
  { name: 'Album/02 - Salt Air.flac', data: FLAC, method },
  { name: 'Album/cover.jpg', data: TEXT, method },
  { name: 'Album/notes.txt', data: TEXT, method },
  { name: '__MACOSX/Album/._01 - Midnight Drive.mp3', data: Buffer.alloc(120), method },
  { name: 'Album/._02 - Salt Air.flac', data: Buffer.alloc(120), method },
];

const plainStored = buildZip(album(0));

function corrupt() {
  const raw = Buffer.from(plainStored);
  raw[raw.indexOf(AUDIO.subarray(0, 32)) + 100] ^= 0xff; // a byte inside the stored mp3
  return raw;
}

function encrypted() {
  // Set the "encrypted" bit in every central directory header.
  const raw = Buffer.from(plainStored);
  for (let pos = raw.indexOf('PK\x01\x02', 0, 'latin1'); pos >= 0; pos = raw.indexOf('PK\x01\x02', pos + 4, 'latin1'))
    raw.writeUInt16LE(raw.readUInt16LE(pos + 8) | 1, pos + 8);
  return raw;
}

const fixtures = {
  'deflate.zip': buildZip(album(8)),
  'stored.zip': plainStored,
  'zip64.zip': buildZip(
    [
      { name: 'a/one.mp3', data: AUDIO, method: 8, zip64: true },
      { name: 'a/two.flac', data: FLAC, method: 8, zip64: true },
    ],
    { zip64Tail: true },
  ),
  'unicode.zip': buildZip([{ name: 'Música/Canción ñandú ☃.mp3', data: AUDIO, method: 8 }]),
  'comment.zip': buildZip([{ name: 'song.mp3', data: AUDIO, method: 8 }], { comment: 'x'.repeat(4000) }),
  // Sizes and CRC come after the data (general-purpose bit 3).
  'streamed.zip': buildZip([{ name: 'song.mp3', data: AUDIO, method: 8, descriptor: true }]),
  'corrupt.zip': corrupt(),
  'encrypted.zip': encrypted(),
  'not-a-zip.zip': Buffer.from('this is not a zip file at all'.repeat(10)),
};
for (const [name, bytes] of Object.entries(fixtures)) writeFileSync(`${OUT}/${name}`, bytes);
console.log('wrote', readdirSync(OUT).length, 'fixtures to', OUT);
