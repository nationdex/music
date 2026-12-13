// Tests for the Discord bridge, against a fake Discord IPC server.
// Run: node --test tools/discord-rpc/   (or: bun test tools/discord-rpc/)
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { Bridge, createBridgeServer, toActivity } from './adi-discord-rpc.mjs';

/** Speaks just enough of Discord's IPC protocol: READY on handshake, ack on SET_ACTIVITY. */
class FakeDiscord {
  constructor(path) {
    this.path = path;
    this.handshakes = [];
    this.activities = [];
    this.connections = 0;
    this.sockets = new Set();
    this.server = createServer((socket) => {
      this.connections++;
      this.sockets.add(socket);
      let buffer = Buffer.alloc(0);
      socket.on('error', () => {});
      socket.on('close', () => this.sockets.delete(socket));
      socket.on('data', (chunk) => {
        buffer = Buffer.concat([buffer, chunk]);
        while (buffer.length >= 8 && buffer.length >= 8 + buffer.readUInt32LE(4)) {
          const op = buffer.readUInt32LE(0);
          const message = JSON.parse(buffer.subarray(8, 8 + buffer.readUInt32LE(4)).toString());
          buffer = buffer.subarray(8 + buffer.readUInt32LE(4));
          if (op === 0) {
            this.handshakes.push(message);
            this.reply(socket, { cmd: 'DISPATCH', evt: 'READY', data: { v: 1 } });
          } else if (message.cmd === 'SET_ACTIVITY') {
            this.activities.push(message.args.activity);
            this.reply(socket, { cmd: 'SET_ACTIVITY', evt: null, nonce: message.nonce, data: {} });
          }
        }
      });
    });
  }

  listen() {
    return new Promise((resolve) => this.server.listen(this.path, resolve));
  }

  reply(socket, body) {
    const data = Buffer.from(JSON.stringify(body));
    const header = Buffer.alloc(8);
    header.writeUInt32LE(1, 0);
    header.writeUInt32LE(data.length, 4);
    socket.write(Buffer.concat([header, data]));
  }

  dropConnections() {
    for (const socket of this.sockets) socket.destroy();
  }

  stop() {
    this.dropConnections();
    return new Promise((resolve) => this.server.close(resolve));
  }
}

const PLAY = {
  clientId: '123456789012345678',
  details: 'Bad',
  state: 'by Michael Jackson',
  startTimestamp: 1000,
  endTimestamp: 251000,
  largeImage: 'https://i.ytimg.com/vi/x/hqdefault.jpg',
  largeText: 'Bad',
};

describe('bridge', () => {
  let dir, discord, bridge, server, base;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'adi-ipc-'));
    const path = join(dir, 'discord-ipc-0');
    discord = new FakeDiscord(path);
    await discord.listen();
    bridge = new Bridge({ origins: ['https://music.example.com'], paths: [path] });
    server = createBridgeServer(bridge);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  afterEach(async () => {
    bridge.ipc?.close();
    await new Promise((resolve) => server.close(resolve));
    server.closeAllConnections?.();
    await discord.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  });

  async function call(path, { body, origin, method } = {}) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (origin) headers.Origin = origin;
    const response = await fetch(base + path, {
      method: method || (body !== undefined ? 'POST' : 'GET'),
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : {}, headers: response.headers };
  }

  test('handshake and "Listening to" activity', async () => {
    const { status } = await call('/presence', { body: PLAY, origin: 'http://127.0.0.1:3030' });
    assert.equal(status, 200);
    assert.deepEqual(discord.handshakes, [{ v: 1, client_id: '123456789012345678' }]);
    const activity = discord.activities.at(-1);
    assert.equal(activity.type, 2);
    assert.equal(activity.details, 'Bad');
    assert.equal(activity.state, 'by Michael Jackson');
    assert.deepEqual(activity.timestamps, { start: 1000, end: 251000 });
    assert.equal(activity.assets.large_image, 'https://i.ytimg.com/vi/x/hqdefault.jpg');
  });

  test('reuses the connection', async () => {
    await call('/presence', { body: PLAY });
    await call('/presence', { body: { ...PLAY, details: 'Smooth Criminal' } });
    assert.equal(discord.connections, 1);
    assert.equal(discord.activities.length, 2);
  });

  test('clear sends a null activity', async () => {
    await call('/presence', { body: PLAY });
    const { status } = await call('/clear', { body: {} });
    assert.equal(status, 200);
    assert.equal(discord.activities.at(-1), null);
  });

  test('reconnects after Discord restarts', async () => {
    await call('/presence', { body: PLAY });
    discord.dropConnections();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const { status } = await call('/presence', { body: { ...PLAY, details: 'Dirty Diana' } });
    assert.equal(status, 200);
    assert.equal(discord.connections, 2);
    assert.equal(discord.activities.at(-1).details, 'Dirty Diana');
  });

  test('a new application id reconnects', async () => {
    await call('/presence', { body: PLAY });
    await call('/presence', { body: { ...PLAY, clientId: '999999999999999999' } });
    assert.deepEqual(
      discord.handshakes.map((h) => h.client_id),
      ['123456789012345678', '999999999999999999'],
    );
  });

  test('Discord not running is a clear 502', async () => {
    await discord.stop();
    const { status, body } = await call('/presence', { body: PLAY });
    assert.equal(status, 502);
    assert.match(body.error, /not running/);
  });

  test('rejects a bad client id and bad JSON', async () => {
    assert.equal((await call('/presence', { body: { ...PLAY, clientId: 'abc' } })).status, 400);
    const bad = await fetch(base + '/presence', { method: 'POST', body: '{nope' });
    assert.equal(bad.status, 400);
  });

  test('origin rules', async () => {
    for (const ok of [
      'http://localhost:3030',
      'http://127.0.0.1:3030',
      'http://192.168.1.119:3030',
      'http://10.0.0.5',
      'https://music.example.com',
    ])
      assert.equal((await call('/ping', { origin: ok })).status, 200, ok);
    for (const bad of ['https://evil.example', 'http://8.8.8.8', 'http://192.168.1.1.evil.example'])
      assert.equal((await call('/ping', { origin: bad })).status, 403, bad);
    assert.equal(discord.activities.length, 0);
  });

  test('a blocked origin cannot set presence', async () => {
    const { status } = await call('/presence', { body: PLAY, origin: 'https://evil.example' });
    assert.equal(status, 403);
    assert.deepEqual(discord.activities, []);
  });

  test('CORS preflight includes the private-network header', async () => {
    const { status, headers } = await call('/presence', { method: 'OPTIONS', origin: 'http://192.168.1.119:3030' });
    assert.equal(status, 204);
    assert.equal(headers.get('access-control-allow-origin'), 'http://192.168.1.119:3030');
    assert.equal(headers.get('access-control-allow-private-network'), 'true');
  });

  test('ping reports the Discord connection', async () => {
    assert.equal((await call('/ping')).body.discord, false);
    await call('/presence', { body: PLAY });
    assert.equal((await call('/ping')).body.discord, true);
  });

  test('oversized body is rejected', async () => {
    const { status } = await call('/presence', { body: { clientId: '1', details: 'x'.repeat(20000) } });
    assert.equal(status, 413);
  });
});

test('activity mapping edges', () => {
  assert.equal(toActivity({ details: '' }), null);
  assert.equal(toActivity({ details: 'A' }).details, 'A ', 'Discord needs at least two characters');
  assert.equal(toActivity({ details: 'x'.repeat(500) }).details.length, 128);
  assert.equal('timestamps' in toActivity({ details: 'Paused song' }), false, 'paused: no progress bar');
});
