import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { Server as SocketIOServer } from 'socket.io';
import { io as socketIoClient, type Socket as ClientSocket } from 'socket.io-client';
import { buildAppearanceCss, type OverlayAppearance } from './appearance';
import { log } from './logger';
import { assertHttpUrl, isTokenRejection, type AppSettings } from './utils';

let httpServer: ReturnType<typeof createServer> | null = null;
let localIo: SocketIOServer | null = null;
let remoteSocket: ClientSocket | null = null;
let activePort = 3001;
let activeEnv = 'production';
let activeGuildId = '';
let activeVolume = 100;
let activeAppearanceCss = '';

const APPEARANCE_STYLE_ID = 'livechat-appearance';

// The overlay window and OBS both load the backend page through this server: the same style
// reaches both, and a second socket to this server swaps it live, like set-volume.
// Waits for DOMContentLoaded: the page may load its socket.io client after <head>, even deferred.
function appearanceSnippet(): string {
  return (
    `<style id="${APPEARANCE_STYLE_ID}">${activeAppearanceCss}</style>` +
    `<script>document.addEventListener('DOMContentLoaded', function () {` +
    `if (typeof io !== 'function') return;` +
    `io({ transports: ['websocket'] }).on('set-appearance', function (css) {` +
    `var el = document.getElementById('${APPEARANCE_STYLE_ID}');` +
    `if (el && typeof css === 'string') el.textContent = css;` +
    `});` +
    `});</script>`
  );
}

export function injectAppearance(html: string): string {
  const headEnd = html.indexOf('</head>');
  if (headEnd === -1) return html;
  return html.slice(0, headEnd) + appearanceSnippet() + html.slice(headEnd);
}

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const tester = createServer();
    tester.once('error', () => resolve(false));
    tester.once('listening', () => tester.close(() => resolve(true)));
    tester.listen(port, '127.0.0.1');
  });
}

const CLIENT_PAGE_PATHS = new Set(['/client', '/client/']);

function writeUpstreamHead(res: ServerResponse, upstream: Response): string | null {
  const ct = upstream.headers.get('content-type');
  if (ct) res.setHeader('Content-Type', ct);
  res.writeHead(upstream.status);
  return ct;
}

// The page reads guildId and volume from its own URL, so the backend needs nothing from the request:
// fetching a fixed URL keeps request data out of the HTML this server rewrites.
async function serveClientPage(res: ServerResponse, remoteBase: string): Promise<void> {
  const upstream = await fetch(`${remoteBase}/client`);
  const ct = writeUpstreamHead(res, upstream);
  const html = await upstream.text();
  res.end(upstream.ok && ct?.startsWith('text/html') ? injectAppearance(html) : html);
}

async function proxyAsset(req: IncomingMessage, res: ServerResponse, remoteBase: string): Promise<void> {
  try {
    const reqUrl = new URL(req.url ?? '/', 'http://localhost');
    if (CLIENT_PAGE_PATHS.has(reqUrl.pathname)) {
      await serveClientPage(res, remoteBase);
      return;
    }
    if (!reqUrl.pathname.startsWith('/client')) {
      res.writeHead(404);
      res.end();
      return;
    }
    const targetUrl = new URL(remoteBase);
    targetUrl.pathname = reqUrl.pathname;
    targetUrl.search = reqUrl.search;
    const upstream = await fetch(targetUrl);
    writeUpstreamHead(res, upstream);
    const buf = await upstream.arrayBuffer();
    res.end(Buffer.from(buf));
  } catch {
    res.writeHead(502);
    res.end();
  }
}

export function getLocalServerOrigin(): string {
  return `http://localhost:${activePort}`;
}

export function getLocalObsUrl(): string {
  if (!activeGuildId) return '';
  return `http://localhost:${activePort}/client?guildId=${encodeURIComponent(activeGuildId)}&volume=${activeVolume}`;
}

export function setLocalServerVolume(volume: number): void {
  activeVolume = Math.round(Math.max(0, Math.min(100, volume)));
  if (localIo) {
    localIo.emit('set-volume', activeVolume / 100);
  }
}

export function setLocalServerAppearance(appearance: OverlayAppearance): void {
  activeAppearanceCss = buildAppearanceCss(appearance);
  localIo?.emit('set-appearance', activeAppearanceCss);
}

function offlineStatus(previous: unknown): { botOnline: false; maintenance: boolean } {
  const maintenance = (previous as { maintenance?: unknown } | null)?.maintenance === true;
  return { botOnline: false, maintenance };
}

export type RemoteStatusEvent =
  | { type: 'connected' }
  | { type: 'disconnected' }
  | { type: 'connect_error'; message: string }
  | { type: 'auth_error'; message: string; tokenRejected: boolean };

// Backend clock minus local clock, estimated like the overlay page does: three samples,
// spaced past the backend's 100 ms sync-time rate limit. Never settles if the socket drops mid-way.
function measureRemoteClockOffset(remote: ClientSocket): Promise<number> {
  return new Promise((resolve) => {
    const offsets: number[] = [];
    const sample = () => {
      const sentAt = Date.now();
      remote.emit('sync-time', sentAt, (response: { serverNow?: unknown }) => {
        if (typeof response?.serverNow !== 'number') return;
        offsets.push(response.serverNow - (sentAt + (Date.now() - sentAt) / 2));
        if (offsets.length < 3) setTimeout(sample, 150);
        else resolve(offsets.reduce((sum, offset) => sum + offset, 0) / offsets.length);
      });
    };
    sample();
  });
}

export async function startLocalServer(
  settings: AppSettings,
  onRemoteStatus?: (event: RemoteStatusEvent) => void,
): Promise<void> {
  await stopLocalServer();

  const remoteBase = assertHttpUrl(settings.backendUrl).href.replace(/\/$/, '');
  activeGuildId = settings.guildId;
  activeVolume = Math.round(Math.max(0, Math.min(100, settings.volume)));
  activeAppearanceCss = buildAppearanceCss(settings.appearance);
  activeEnv = 'production';
  let lastServerStatus: unknown = null;
  // displayAt is a backend timestamp, so local sync-time answers in backend time once the offset is known.
  let remoteClockOffset: number | null = null;
  let pendingSyncReplies: Array<() => void> = [];

  let port = settings.localServerPort ?? 3001;
  for (let attempt = 0; attempt < 10; attempt++) {
    if (await isPortAvailable(port)) break;
    port += 1;
  }
  activePort = port;
  if (port !== settings.localServerPort) {
    log.warn(`OBS server: port ${settings.localServerPort} busy, using ${port}`);
  }

  const server = createServer(async (req, res) => {
    if ((req.url ?? '').startsWith('/socket.io')) return;
    const origin = req.headers.origin ?? '';
    if (!origin || origin === 'null' || /^http:\/\/localhost(:\d+)?$/.test(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin || '*');
    }
    await proxyAsset(req, res, remoteBase);
  });

  const io = new SocketIOServer(server, {
    cors: {
      origin: (origin, cb) => {
        cb(null, !origin || origin === 'null' || /^http:\/\/localhost(:\d+)?$/.test(origin));
      },
    },
  });

  io.on('connection', (socket) => {
    socket.emit('server:env', activeEnv);
    if (lastServerStatus !== null) socket.emit('server:status', lastServerStatus);
    socket.emit('set-volume', activeVolume / 100);
    socket.emit('set-appearance', activeAppearanceCss);

    socket.on('join-room', (payload: string | { id: string; token?: string }) => {
      const roomId = typeof payload === 'string' ? payload : payload?.id;
      if (typeof roomId === 'string' && roomId.length > 0 && roomId.length <= 200) {
        void socket.join(roomId);
      }
    });

    socket.on('sync-time', (clientSentAt: unknown, callback: unknown) => {
      if (typeof clientSentAt !== 'number' || !Number.isFinite(clientSentAt) || typeof callback !== 'function') return;
      // The page and this server share one clock: centring serverNow on the page's round trip
      // makes its estimate equal remoteClockOffset, even when the reply waits for the measurement.
      const reply = () => {
        (callback as (d: { clientSentAt: number; serverNow: number }) => void)({
          clientSentAt,
          serverNow: (remoteClockOffset ?? 0) + (clientSentAt + Date.now()) / 2,
        });
      };
      if (remoteClockOffset === null) pendingSyncReplies.push(reply);
      else reply();
    });

    socket.on('ping', () => {
      socket.emit('ping', 'pong');
    });
  });

  const remote = socketIoClient(remoteBase, {
    reconnection: true,
    reconnectionDelay: 2000,
    reconnectionDelayMax: 10000,
    reconnectionAttempts: Infinity,
    transports: ['websocket'],
  });

  remote.on('server:env', (serverEnv: string) => {
    activeEnv = serverEnv;
    io.emit('server:env', serverEnv);
    const roomId = `${serverEnv}:messages-${settings.guildId}`;
    const joinPayload = settings.clientToken
      ? { id: roomId, token: settings.clientToken }
      : roomId;
    remote.emit('join-room', joinPayload);
  });

  remote.on('server:status', (data: unknown) => {
    const { botOnline, maintenance } = (data ?? {}) as Record<string, unknown>;
    log.info(`server:status botOnline=${String(botOnline)} maintenance=${String(maintenance)}`);
    lastServerStatus = data;
    io.emit('server:status', data);
  });

  remote.on('bot:offline', () => {
    io.emit('bot:offline');
  });

  remote.on('server:maintenance', (data: unknown) => {
    io.emit('server:maintenance', data);
  });

  for (const event of ['presence:update', 'userJoined', 'userLeft']) {
    remote.on(event, (data: unknown) => {
      io.to(`${activeEnv}:messages-${settings.guildId}`).emit(event, data);
    });
  }

  remote.on('new-message', (data: unknown) => {
    io.to(`${activeEnv}:messages-${settings.guildId}`).emit('new-message', data);
  });

  remote.on('stop', () => {
    io.to(`${activeEnv}:messages-${settings.guildId}`).emit('stop');
  });

  // The client retries every 2-10 s while offline: log an error once, not on every attempt.
  let lastConnectError = '';
  let failedAttempts = 0;

  remote.on('connect', () => {
    log.info(failedAttempts > 0 ? `backend connected after ${failedAttempts} failed attempts` : 'backend connected');
    lastConnectError = '';
    failedAttempts = 0;
    onRemoteStatus?.({ type: 'connected' });
    void measureRemoteClockOffset(remote).then((offset) => {
      remoteClockOffset = offset;
      for (const reply of pendingSyncReplies) reply();
      pendingSyncReplies = [];
    });
  });

  remote.on('disconnect', (reason: string) => {
    log.warn(`backend disconnected: ${reason}`);
    // The backend sends a fresh server:status on reconnect; until then OBS must not show a stale "online".
    lastServerStatus = offlineStatus(lastServerStatus);
    io.emit('server:status', lastServerStatus);
    onRemoteStatus?.({ type: 'disconnected' });
  });

  remote.on('auth:error', (data: unknown) => {
    const msg = typeof (data as Record<string, unknown>)?.message === 'string'
      ? (data as Record<string, string>).message
      : 'Auth error';
    const reason = (data as Record<string, unknown>)?.reason;
    log.error(`auth:error reason=${typeof reason === 'string' ? reason : 'none'} message=${msg}`);
    onRemoteStatus?.({ type: 'auth_error', message: msg, tokenRejected: isTokenRejection(data) });
  });

  remote.on('connect_error', (err: Error) => {
    failedAttempts += 1;
    if (err.message !== lastConnectError) {
      log.warn(`backend connect_error: ${err.message}`);
      lastConnectError = err.message;
    }
    onRemoteStatus?.({ type: 'connect_error', message: err.message });
  });

  httpServer = server;
  localIo = io;
  remoteSocket = remote;

  await new Promise<void>((resolve, reject) => {
    server.listen(port, '127.0.0.1', () => resolve());
    server.once('error', reject);
  });

  log.info(`OBS server listening on http://localhost:${port}`);
}

export async function stopLocalServer(): Promise<void> {
  remoteSocket?.disconnect();
  remoteSocket = null;
  localIo?.close();
  localIo = null;
  await new Promise<void>((resolve) => {
    if (!httpServer) {
      resolve();
      return;
    }
    httpServer.close(() => resolve());
    // The overlay's Chromium keeps preconnected sockets that never send a request: close() alone waits on them.
    httpServer.closeAllConnections();
    httpServer = null;
  });
}
