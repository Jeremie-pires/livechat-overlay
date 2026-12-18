import { createServer, type Server as HttpServer } from 'node:http';
import { connect as netConnect, type AddressInfo } from 'node:net';
import { Server as SocketIOServer, type Socket as ServerSocket } from 'socket.io';
// socket.io-client is a dependency of the desktop client only.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { io as ioClient, type Socket as ClientSocket } from '../../../desktop-client/node_modules/socket.io-client';
import {
  getLocalObsUrl,
  getLocalServerOrigin,
  setLocalServerAppearance,
  setLocalServerVolume,
  startLocalServer,
  stopLocalServer,
  type RemoteStatusEvent,
} from '../../../desktop-client/src/local-server';
import { DEFAULT_APPEARANCE } from '../../../desktop-client/src/appearance';
import { DEFAULT_SETTINGS, type AppSettings } from '../../../desktop-client/src/utils';

vi.mock('../../../desktop-client/src/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const GUILD_ID = '123456789012345678';
const BACKEND_ENV = 'production';
const ROOM = `${BACKEND_ENV}:messages-${GUILD_ID}`;
// Backend clock ahead of the local one, to check that local sync-time answers in backend time.
const BACKEND_CLOCK_OFFSET_MS = 60_000;

const FULL_PAGE = '<html><head><title>page</title></head><body>media</body></html>';

type FakeBackend = {
  url: string;
  io: SocketIOServer;
  joins: unknown[];
  // Paths the backend was asked for: the page body never echoes them back.
  requests: string[];
  sockets: ServerSocket[];
  close: () => Promise<void>;
};

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

async function startFakeBackend(): Promise<FakeBackend> {
  const requests: string[] = [];
  const http: HttpServer = createServer((req, res) => {
    requests.push(req.url ?? '');
    if (req.url?.endsWith('.js')) {
      res.setHeader('Content-Type', 'application/javascript');
      res.writeHead(200);
      res.end(`const marker = '</head>';`);
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.writeHead(200);
    res.end(new URL(req.url ?? '/', 'http://x').pathname === '/client' ? FULL_PAGE : 'backend page');
  });
  const io = new SocketIOServer(http);
  const joins: unknown[] = [];
  const sockets: ServerSocket[] = [];
  io.on('connection', (socket) => {
    sockets.push(socket);
    socket.on('join-room', (payload: string | { id: string }) => {
      joins.push(payload);
      void socket.join(typeof payload === 'string' ? payload : payload.id);
    });
    socket.on('sync-time', (_sentAt: number, cb: (d: { serverNow: number }) => void) => {
      cb({ serverNow: Date.now() + BACKEND_CLOCK_OFFSET_MS });
    });
    socket.emit('server:env', BACKEND_ENV);
  });
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  const { port } = http.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    io,
    joins,
    requests,
    sockets,
    close: () => new Promise<void>((resolve) => io.close(() => resolve())),
  };
}

function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      if (predicate()) resolve();
      else if (Date.now() - started > timeoutMs) reject(new Error('waitFor timed out'));
      else setTimeout(tick, 10);
    };
    tick();
  });
}

function nextEvent<T>(socket: ClientSocket, event: string): Promise<T> {
  return new Promise((resolve) => socket.once(event, (data: T) => resolve(data)));
}

describe('desktop local server', () => {
  let backend: FakeBackend;
  let settings: AppSettings;
  let statuses: RemoteStatusEvent[];
  const pageSockets: ClientSocket[] = [];

  // Stands in for the overlay page or the OBS browser source.
  async function connectPage(): Promise<ClientSocket> {
    const socket = ioClient(getLocalServerOrigin(), { transports: ['websocket'], forceNew: true });
    pageSockets.push(socket);
    await nextEvent(socket, 'connect');
    return socket;
  }

  async function startRelay(overrides: Partial<AppSettings> = {}) {
    await startLocalServer({ ...settings, ...overrides }, (event) => statuses.push(event));
    await waitFor(() => backend.joins.length > 0);
  }

  beforeEach(async () => {
    backend = await startFakeBackend();
    statuses = [];
    settings = {
      ...DEFAULT_SETTINGS,
      backendUrl: backend.url,
      guildId: GUILD_ID,
      volume: 80,
      clientToken: 'client-token',
      localServerPort: await freePort(),
    };
  });

  afterEach(async () => {
    for (const socket of pageSockets.splice(0)) socket.disconnect();
    await stopLocalServer();
    await backend.close();
  });

  it('joins the guild room on the backend with the client token', async () => {
    await startRelay();
    expect(backend.joins).toEqual([{ id: ROOM, token: 'client-token' }]);
    expect(statuses).toContainEqual({ type: 'connected' });
  });

  it('joins with the bare room id when no token is set', async () => {
    await startRelay({ clientToken: '' });
    expect(backend.joins).toEqual([ROOM]);
  });

  it('greets a page with the backend env and the volume', async () => {
    await startRelay();
    const page = ioClient(getLocalServerOrigin(), { transports: ['websocket'], forceNew: true });
    pageSockets.push(page);
    const [env, volume] = await Promise.all([
      nextEvent<string>(page, 'server:env'),
      nextEvent<number>(page, 'set-volume'),
    ]);
    expect(env).toBe(BACKEND_ENV);
    expect(volume).toBe(0.8);
  });

  it('relays messages and stop to pages in the guild room only', async () => {
    await startRelay();
    const inRoom = await connectPage();
    const outOfRoom = await connectPage();
    inRoom.emit('join-room', { id: ROOM, token: 'ignored' });
    const strayMessage = vi.fn();
    outOfRoom.on('new-message', strayMessage);

    // Joining is asynchronous on the local server: retry the emit until the page receives it.
    const received = nextEvent<{ content: string }>(inRoom, 'new-message');
    const timer = setInterval(() => backend.io.to(ROOM).emit('new-message', { content: 'hello' }), 50);
    const message = await received.finally(() => clearInterval(timer));
    expect(message).toEqual({ content: 'hello' });

    const stopped = nextEvent<void>(inRoom, 'stop');
    backend.io.to(ROOM).emit('stop');
    await stopped;
    expect(strayMessage).not.toHaveBeenCalled();
  });

  it('relays server:status and replays the last one to a page that connects later', async () => {
    await startRelay();
    const status = { botOnline: true, maintenance: false };
    backend.io.emit('server:status', status);
    const early = await connectPage();
    await waitFor(() => early.connected);

    const late = ioClient(getLocalServerOrigin(), { transports: ['websocket'], forceNew: true });
    pageSockets.push(late);
    expect(await nextEvent(late, 'server:status')).toEqual(status);
  });

  it('marks the bot offline on pages when the backend connection drops', async () => {
    await startRelay();
    backend.io.emit('server:status', { botOnline: true, maintenance: true });
    // Listen before connecting: the replayed status can arrive in the same chunk as the connect packet.
    const page = ioClient(getLocalServerOrigin(), { transports: ['websocket'], forceNew: true });
    pageSockets.push(page);
    await nextEvent(page, 'server:status');

    const offline = nextEvent(page, 'server:status');
    for (const socket of backend.sockets) socket.disconnect(true);
    expect(await offline).toEqual({ botOnline: false, maintenance: true });
    await waitFor(() => statuses.some((s) => s.type === 'disconnected'));
  });

  it('answers sync-time in backend time', async () => {
    await startRelay();
    const page = await connectPage();
    const sentAt = Date.now();
    const reply = await new Promise<{ clientSentAt: number; serverNow: number }>((resolve) =>
      page.emit('sync-time', sentAt, resolve),
    );
    expect(reply.clientSentAt).toBe(sentAt);
    const offset = reply.serverNow - (sentAt + Date.now()) / 2;
    expect(Math.abs(offset - BACKEND_CLOCK_OFFSET_MS)).toBeLessThan(200);
  });

  it('reports a rejected token from auth:error', async () => {
    await startRelay();
    backend.sockets[0].emit('auth:error', { reason: 'invalid_token', message: 'Invalid token' });
    await waitFor(() => statuses.some((s) => s.type === 'auth_error'));
    expect(statuses).toContainEqual({ type: 'auth_error', message: 'Invalid token', tokenRejected: true });
  });

  it('reports a server error from auth:error without rejecting the token', async () => {
    await startRelay();
    backend.sockets[0].emit('auth:error', { reason: 'server_error', message: 'Server error' });
    await waitFor(() => statuses.some((s) => s.type === 'auth_error'));
    expect(statuses).toContainEqual({ type: 'auth_error', message: 'Server error', tokenRejected: false });
  });

  it('proxies /client pages from the backend and refuses other paths', async () => {
    await startRelay();
    const page = await fetch(`${getLocalServerOrigin()}/client?guildId=${GUILD_ID}`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('<body>media</body>');
    // The page comes from a fixed backend URL: nothing from the request is forwarded.
    expect(backend.requests).toEqual(['/client']);

    const asset = await fetch(`${getLocalServerOrigin()}/client/img/logo.svg?v=2`);
    expect(await asset.text()).toBe('backend page');
    expect(backend.requests).toContain('/client/img/logo.svg?v=2');

    const other = await fetch(`${getLocalServerOrigin()}/api/stats`);
    expect(other.status).toBe(404);
  });

  it('adds the appearance style and its live updater to the overlay page only', async () => {
    await startRelay({ appearance: { ...DEFAULT_APPEARANCE, mediaOpacity: 50 } });
    const html = await (await fetch(`${getLocalServerOrigin()}/client?guildId=${GUILD_ID}`)).text();
    expect(html).toContain('<style id="livechat-appearance">#message-block { opacity: 0.5 !important; }</style>');
    expect(html).toContain("on('set-appearance'");
    expect(html.indexOf('livechat-appearance')).toBeLessThan(html.indexOf('</head>'));
    expect(html).toContain('<body>media</body>');

    const script = await (await fetch(`${getLocalServerOrigin()}/client/app.js`)).text();
    expect(script).toBe(`const marker = '</head>';`);
  });

  it('greets a page with the appearance and pushes updates live', async () => {
    await startRelay({ appearance: { ...DEFAULT_APPEARANCE, mediaOpacity: 50 } });
    const page = ioClient(getLocalServerOrigin(), { transports: ['websocket'], forceNew: true });
    pageSockets.push(page);
    expect(await nextEvent<string>(page, 'set-appearance')).toBe('#message-block { opacity: 0.5 !important; }');

    const update = nextEvent<string>(page, 'set-appearance');
    setLocalServerAppearance({ ...DEFAULT_APPEARANCE, textColor: '#ff0000' });
    expect(await update).toBe('#message-text { color: #ff0000 !important; }');

    // A page loaded after the change starts with it.
    const html = await (await fetch(`${getLocalServerOrigin()}/client?guildId=${GUILD_ID}`)).text();
    expect(html).toContain('<style id="livechat-appearance">#message-text { color: #ff0000 !important; }</style>');
  });

  it('answers 502 when the backend cannot be reached', async () => {
    await startRelay();
    await backend.close();
    const page = await fetch(`${getLocalServerOrigin()}/client`);
    expect(page.status).toBe(502);
  });

  it('only allows localhost origins for CORS', async () => {
    await startRelay();
    const local = await fetch(`${getLocalServerOrigin()}/client`, { headers: { Origin: 'http://localhost:5173' } });
    expect(local.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    const remote = await fetch(`${getLocalServerOrigin()}/client`, { headers: { Origin: 'https://evil.example' } });
    expect(remote.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('builds the OBS URL with the guild and volume, and clamps volume updates', async () => {
    await startRelay();
    const port = new URL(getLocalServerOrigin()).port;
    expect(getLocalObsUrl()).toBe(`http://localhost:${port}/client?guildId=${GUILD_ID}&volume=80`);

    const page = ioClient(getLocalServerOrigin(), { transports: ['websocket'], forceNew: true });
    pageSockets.push(page);
    // Skip the greeting volume sent on connection.
    expect(await nextEvent<number>(page, 'set-volume')).toBe(0.8);
    const volume = nextEvent<number>(page, 'set-volume');
    setLocalServerVolume(150);
    expect(await volume).toBe(1);
    expect(getLocalObsUrl()).toContain('volume=100');
  });

  it('moves to the next port when the configured one is busy', async () => {
    const blocker = createServer();
    await new Promise<void>((resolve) => blocker.listen(settings.localServerPort, '127.0.0.1', resolve));
    try {
      await startRelay();
      expect(getLocalServerOrigin()).toBe(`http://localhost:${settings.localServerPort + 1}`);
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  });

  it('stops quickly even when a client holds an idle connection', async () => {
    await startRelay();
    const port = Number(new URL(getLocalServerOrigin()).port);
    // Chromium preconnects sockets that never send a request.
    const idle = netConnect(port, '127.0.0.1');
    await new Promise<void>((resolve) => idle.once('connect', () => resolve()));

    const started = Date.now();
    await stopLocalServer();
    expect(Date.now() - started).toBeLessThan(1000);
    idle.destroy();
  });

  it('restarting replaces the previous backend connection', async () => {
    await startRelay();
    await startRelay({ clientToken: 'new-token' });
    await waitFor(() => backend.joins.length === 2 && backend.sockets.filter((s) => s.connected).length === 1);
    expect(backend.joins.at(-1)).toEqual({ id: ROOM, token: 'new-token' });
  });
});
