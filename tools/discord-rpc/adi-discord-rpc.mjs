// Adi Music -> Discord Rich Presence bridge.
//
// A browser cannot talk to Discord: the desktop client only listens on a local IPC socket.
// This script is the small piece that runs on the same computer as Discord. The Adi Music
// web page posts what is playing to http://127.0.0.1:6480, and this script forwards it to
// Discord as a "Listening to" activity.
//
// Runs on Bun (or Node 22+), standard library only. No install step:
//
//   bun tools/discord-rpc/adi-discord-rpc.mjs
//   bun tools/discord-rpc/adi-discord-rpc.mjs --origin http://music.example.com
//
// Only loopback and private-network pages (127.0.0.1, localhost, 10.x, 172.16-31.x, 192.168.x)
// may send activity, plus any --origin you add. It never listens on anything but 127.0.0.1.
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { connect, isIP } from 'node:net';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const OP_HANDSHAKE = 0;
const OP_FRAME = 1;
const OP_CLOSE = 2;
const OP_PING = 3;
const OP_PONG = 4;
const MAX_BODY = 8 * 1024;
const CONNECT_TIMEOUT_MS = 3000;

// --------------------------------------------------------------------- Discord IPC

/** Every place Discord (stable, canary, flatpak, snap) puts its IPC endpoint. */
export function ipcPaths(env = process.env, platform = process.platform) {
  if (platform === 'win32') return Array.from({ length: 10 }, (_, i) => `\\\\?\\pipe\\discord-ipc-${i}`);
  const bases = ['XDG_RUNTIME_DIR', 'TMPDIR', 'TMP', 'TEMP'].map((name) => env[name]).filter(Boolean);
  bases.push('/tmp');
  const paths = [];
  for (const base of new Set(bases))
    for (const sub of ['', 'app/com.discordapp.Discord/', 'snap.discord/', 'snap.discord-canary/'])
      for (let i = 0; i < 10; i++) paths.push(join(base, sub, `discord-ipc-${i}`));
  return paths;
}

export class DiscordError extends Error {}

function tryConnect(path) {
  return new Promise((resolve, reject) => {
    const socket = connect(path);
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error('timed out'));
    }, CONNECT_TIMEOUT_MS);
    socket.once('connect', () => {
      clearTimeout(timer);
      socket.removeAllListeners('error');
      resolve(socket);
    });
    socket.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

/** One connection to the Discord client for one application id. */
export class DiscordIPC {
  constructor(clientId, paths = ipcPaths()) {
    this.clientId = clientId;
    this.paths = paths;
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    this.waiting = null; // { resolve, reject } for the frame being read
    this.closedReason = null;
  }

  get connected() {
    return this.socket !== null && !this.socket.destroyed;
  }

  async connect() {
    let last = null;
    for (const path of this.paths) {
      try {
        this.socket = await tryConnect(path);
        break;
      } catch (error) {
        last = error;
      }
    }
    if (!this.socket) throw new DiscordError(`Discord is not running (${last?.message || 'no IPC endpoint found'})`);
    this.socket.on('data', (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.flush();
    });
    const end = (reason) => {
      this.closedReason = reason;
      this.flush();
    };
    this.socket.on('close', () => end('Discord closed the connection'));
    this.socket.on('error', (error) => end(error.message));
    try {
      this.send(OP_HANDSHAKE, { v: 1, client_id: this.clientId });
      const [, reply] = await this.receive();
      if (reply.evt !== 'READY') throw new DiscordError(`handshake refused: ${JSON.stringify(reply)}`);
    } catch (error) {
      this.close();
      throw error;
    }
  }

  send(op, payload) {
    const data = Buffer.from(JSON.stringify(payload));
    const header = Buffer.alloc(8);
    header.writeUInt32LE(op, 0);
    header.writeUInt32LE(data.length, 4);
    this.socket.write(Buffer.concat([header, data]));
  }

  // Resolves the pending receive() once a whole frame is buffered, or rejects when the socket is gone.
  flush() {
    if (!this.waiting) return;
    if (this.buffer.length >= 8) {
      const length = this.buffer.readUInt32LE(4);
      if (this.buffer.length >= 8 + length) {
        const op = this.buffer.readUInt32LE(0);
        const body = this.buffer.subarray(8, 8 + length);
        this.buffer = this.buffer.subarray(8 + length);
        const { resolve, reject } = this.waiting;
        this.waiting = null;
        try {
          resolve([op, JSON.parse(body.toString('utf8'))]);
        } catch {
          reject(new DiscordError('Discord sent an unreadable frame'));
        }
        return;
      }
    }
    if (this.closedReason) {
      const { reject } = this.waiting;
      this.waiting = null;
      reject(new DiscordError(this.closedReason));
    }
  }

  receive() {
    return new Promise((resolve, reject) => {
      this.waiting = { resolve, reject };
      this.flush();
    });
  }

  /** activity = null clears it. Returns Discord's reply. */
  async setActivity(activity) {
    const nonce = randomUUID();
    this.send(OP_FRAME, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity }, nonce });
    for (;;) {
      const [op, reply] = await this.receive();
      if (op === OP_PING) {
        this.send(OP_PONG, reply);
        continue;
      }
      if (op === OP_CLOSE) throw new DiscordError(`Discord closed the connection: ${JSON.stringify(reply)}`);
      if (reply.nonce === nonce) {
        if (reply.evt === 'ERROR') throw new DiscordError(reply.data?.message || 'SET_ACTIVITY failed');
        return reply;
      }
    }
  }

  close() {
    this.socket?.destroy();
    this.socket = null;
  }
}

// ------------------------------------------------------------------- activity mapping

// Discord rejects text shorter than two characters.
function clip(text, limit = 128) {
  const value = String(text ?? '').trim();
  if (!value) return '';
  return value.length >= 2 ? value.slice(0, limit) : (value + '  ').slice(0, 2);
}

/** Web payload -> Discord activity. Returns null when there is nothing to show. */
export function toActivity(payload) {
  const details = clip(payload.details);
  if (!details) return null;
  const activity = { type: 2, details, instance: false }; // 2 = "Listening to"
  const state = clip(payload.state);
  if (state) activity.state = state;
  const timestamps = {};
  if (typeof payload.startTimestamp === 'number') timestamps.start = Math.trunc(payload.startTimestamp);
  if (typeof payload.endTimestamp === 'number') timestamps.end = Math.trunc(payload.endTimestamp);
  if (Object.keys(timestamps).length) activity.timestamps = timestamps;
  const assets = {};
  for (const [from, to] of [
    ['largeImage', 'large_image'],
    ['largeText', 'large_text'],
    ['smallImage', 'small_image'],
    ['smallText', 'small_text'],
  ])
    if (payload[from]) assets[to] = clip(payload[from], 256);
  if (Object.keys(assets).length) activity.assets = assets;
  return activity;
}

// ---------------------------------------------------------------------------- state

function isPrivateAddress(host) {
  const family = isIP(host);
  if (family === 4) {
    const [a, b] = host.split('.').map(Number);
    return (
      a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)
    );
  }
  if (family === 6) return host === '::1' || /^f[cd]/i.test(host) || /^fe[89ab]/i.test(host);
  return false;
}

export class Bridge {
  constructor({ origins = [], paths } = {}) {
    this.extraOrigins = new Set(origins.map((origin) => origin.replace(/\/$/, '')));
    this.paths = paths;
    this.ipc = null;
    this.lastError = '';
    this.queue = Promise.resolve(); // one Discord call at a time
  }

  originAllowed(origin) {
    if (!origin) return true; // not a browser (curl): loopback-only listener, so fine
    if (this.extraOrigins.has(origin.replace(/\/$/, ''))) return true;
    let host;
    try {
      host = new URL(origin).hostname.replace(/^\[|\]$/g, '');
    } catch {
      return false;
    }
    return host === 'localhost' || isPrivateAddress(host);
  }

  serial(task) {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => {});
    return run;
  }

  async connection(clientId) {
    if (this.ipc && (this.ipc.clientId !== clientId || !this.ipc.connected)) {
      this.ipc.close();
      this.ipc = null;
    }
    if (!this.ipc) {
      const ipc = new DiscordIPC(clientId, this.paths);
      await ipc.connect();
      this.ipc = ipc;
    }
    return this.ipc;
  }

  /** Sets or clears the activity. One reconnect attempt if the connection went stale. */
  apply(clientId, activity) {
    return this.serial(async () => {
      for (let attempt = 1; ; attempt++) {
        try {
          await (await this.connection(clientId)).setActivity(activity);
          this.lastError = '';
          return;
        } catch (error) {
          this.ipc?.close();
          this.ipc = null;
          this.lastError = error.message;
          if (attempt === 2) throw error instanceof DiscordError ? error : new DiscordError(error.message);
        }
      }
    });
  }

  clear() {
    return this.serial(async () => {
      if (!this.ipc?.connected) return;
      try {
        await this.ipc.setActivity(null);
      } catch {
        this.ipc?.close();
        this.ipc = null;
      }
    });
  }

  status() {
    return { ok: true, discord: Boolean(this.ipc?.connected), error: this.lastError };
  }
}

// ----------------------------------------------------------------------------- HTTP

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function createBridgeServer(bridge) {
  return createServer(async (request, response) => {
    const origin = request.headers.origin || '';
    const reply = (code, body) => {
      const data = Buffer.from(JSON.stringify(body ?? { ok: code < 400 }));
      const headers = { 'Content-Type': 'application/json', 'Content-Length': data.length };
      if (origin && bridge.originAllowed(origin)) {
        Object.assign(headers, {
          'Access-Control-Allow-Origin': origin,
          Vary: 'Origin',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
          // Chrome's Local Network Access check for pages on another network.
          'Access-Control-Allow-Private-Network': 'true',
        });
      }
      response.writeHead(code, headers);
      response.end(data);
    };
    try {
      if (!bridge.originAllowed(origin))
        return reply(403, { ok: false, error: 'origin not allowed; start the bridge with --origin' });
      const path = new URL(request.url, 'http://127.0.0.1').pathname;
      if (request.method === 'OPTIONS') {
        const headers = { 'Content-Length': 0 };
        if (origin) {
          Object.assign(headers, {
            'Access-Control-Allow-Origin': origin,
            Vary: 'Origin',
            'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type',
            'Access-Control-Allow-Private-Network': 'true',
          });
        }
        response.writeHead(204, headers);
        return response.end();
      }
      if (request.method === 'GET') return path === '/ping' ? reply(200, bridge.status()) : reply(404, { ok: false });
      if (request.method !== 'POST') return reply(405, { ok: false });
      if (Number(request.headers['content-length'] || 0) > MAX_BODY)
        return reply(413, { ok: false, error: 'body too large' });
      const raw = await readBody(request);
      if (!raw) return reply(413, { ok: false, error: 'body too large' });
      if (path === '/clear') {
        await bridge.clear();
        return reply(200);
      }
      if (path !== '/presence') return reply(404, { ok: false });
      let payload;
      try {
        payload = JSON.parse(raw.toString('utf8'));
        if (!payload || typeof payload !== 'object') throw new Error('not an object');
      } catch {
        return reply(400, { ok: false, error: 'invalid JSON' });
      }
      const clientId = String(payload.clientId ?? '').trim();
      if (!/^[0-9]+$/.test(clientId))
        return reply(400, { ok: false, error: 'clientId must be a Discord application id (digits)' });
      try {
        await bridge.apply(clientId, toActivity(payload));
      } catch (error) {
        return reply(502, { ok: false, error: error.message });
      }
      return reply(200);
    } catch (error) {
      return reply(500, { ok: false, error: error.message });
    }
  });
}

function main() {
  const { values } = parseArgs({
    options: { port: { type: 'string', default: '6480' }, origin: { type: 'string', multiple: true, default: [] } },
  });
  const bridge = new Bridge({ origins: values.origin });
  const server = createBridgeServer(bridge);
  const port = Number(values.port);
  server.listen(port, '127.0.0.1', () =>
    console.log(`Adi Music Discord bridge on http://127.0.0.1:${port} (Ctrl+C to stop)`),
  );
  process.on('SIGINT', async () => {
    await bridge.clear();
    server.close();
    process.exit(0);
  });
}

if (import.meta.main) main();
