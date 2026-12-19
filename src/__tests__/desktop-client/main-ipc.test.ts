import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RemoteStatusEvent } from '../../../desktop-client/src/local-server';
import { DEFAULT_APPEARANCE, type OverlayAppearance } from '../../../desktop-client/src/appearance';
import type { AppSettings } from '../../../desktop-client/src/utils';

type Handler = (event: unknown, ...args: unknown[]) => unknown;
type Listener = (...args: unknown[]) => unknown;

// One fake BrowserWindow per window main.ts creates; the overlay is the one titled "LiveChat overlay".
class FakeWindow {
  readonly options: { title?: string };
  readonly listeners = new Map<string, Listener>();
  readonly contentsListeners = new Map<string, Listener>();
  readonly webContents = {
    send: vi.fn(),
    on: vi.fn((event: string, fn: Listener) => this.contentsListeners.set(event, fn)),
    once: vi.fn((event: string, fn: Listener) => this.contentsListeners.set(event, fn)),
    executeJavaScript: vi.fn().mockResolvedValue(undefined),
    insertCSS: vi.fn().mockResolvedValue(undefined),
    getUserAgent: vi.fn(() => 'Mozilla/5.0 Electron/33.0.0 Chrome/130'),
    setUserAgent: vi.fn(),
    session: { setPermissionRequestHandler: vi.fn() },
  };
  readonly loadURL = vi.fn().mockResolvedValue(undefined);
  readonly loadFile = vi.fn().mockResolvedValue(undefined);
  readonly on = vi.fn((event: string, fn: Listener) => this.listeners.set(event, fn));
  readonly once = vi.fn((event: string, fn: Listener) => this.listeners.set(event, fn));
  readonly destroy = vi.fn();
  readonly show = vi.fn();
  readonly showInactive = vi.fn();
  readonly hide = vi.fn();
  readonly focus = vi.fn();
  readonly restore = vi.fn();
  readonly isMinimized = vi.fn(() => false);
  readonly isVisible = vi.fn(() => true);
  readonly isFocused = vi.fn(() => false);
  readonly flashFrame = vi.fn();
  readonly setBounds = vi.fn();
  readonly setIgnoreMouseEvents = vi.fn();
  readonly setAlwaysOnTop = vi.fn();
  readonly setVisibleOnAllWorkspaces = vi.fn();

  constructor(options: { title?: string }) {
    this.options = options;
    mocks.windows.push(this);
  }
}

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  listeners: new Map<string, Listener>(),
  windows: [] as FakeWindow[],
  userData: '',
  openExternal: vi.fn(),
  startLocalServer: vi.fn(),
  stopLocalServer: vi.fn(),
  setLocalServerVolume: vi.fn(),
  setLocalServerAppearance: vi.fn(),
  isPackaged: false,
  updaterListeners: new Map<string, Listener>(),
}));

// main.ts resolves electron from the desktop client's own node_modules.
vi.mock('../../../desktop-client/node_modules/electron', () => {
  const display = {
    id: 1,
    label: '',
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  };
  return {
    app: {
      get isPackaged() {
        return mocks.isPackaged;
      },
      getPath: (name: string) => path.join(mocks.userData, name),
      getVersion: () => '1.3.6',
      setLoginItemSettings: vi.fn(),
      requestSingleInstanceLock: () => true,
      whenReady: () => Promise.resolve(),
      on: vi.fn(),
      quit: vi.fn(),
    },
    BrowserWindow: FakeWindow,
    clipboard: { writeText: vi.fn() },
    dialog: { showErrorBox: vi.fn(), showMessageBox: vi.fn() },
    ipcMain: {
      handle: (channel: string, fn: Handler) => mocks.handlers.set(channel, fn),
      on: (channel: string, fn: Listener) => mocks.listeners.set(channel, fn),
    },
    Menu: { buildFromTemplate: vi.fn() },
    nativeImage: { createFromPath: vi.fn() },
    powerMonitor: { on: vi.fn() },
    // Reversible stand-in for the OS keychain.
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (text: string) => Buffer.from(`sealed:${text}`),
      decryptString: (buf: Buffer) => buf.toString().replace(/^sealed:/, ''),
    },
    screen: { getAllDisplays: () => [display], getPrimaryDisplay: () => display },
    shell: { openExternal: mocks.openExternal, openPath: vi.fn().mockResolvedValue('') },
    Tray: class {
      setToolTip = vi.fn();
      on = vi.fn();
      setContextMenu = vi.fn();
    },
  };
});

vi.mock('../../../desktop-client/node_modules/electron-updater', () => ({
  autoUpdater: {
    on: (event: string, fn: Listener) => mocks.updaterListeners.set(event, fn),
    checkForUpdates: vi.fn().mockResolvedValue(null),
  },
}));

vi.mock('../../../desktop-client/src/logger', () => ({
  initLogger: vi.fn(),
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('../../../desktop-client/src/local-server', () => ({
  startLocalServer: mocks.startLocalServer,
  stopLocalServer: mocks.stopLocalServer,
  setLocalServerVolume: mocks.setLocalServerVolume,
  setLocalServerAppearance: mocks.setLocalServerAppearance,
  getLocalServerOrigin: () => 'http://localhost:3001',
  getLocalObsUrl: () => 'http://localhost:3001/client?guildId=42&volume=100',
}));

const GUILD_ID = '123456789012345678';

const baseSettings: Partial<AppSettings> = {
  backendUrl: 'https://livechat.example',
  guildId: GUILD_ID,
  autoConnect: false,
  clientToken: 'client-token',
};

function settingsFile(): string {
  return path.join(mocks.userData, 'userData', 'settings.json');
}

function writeSettings(settings: Partial<AppSettings> | string): void {
  mkdirSync(path.dirname(settingsFile()), { recursive: true });
  writeFileSync(settingsFile(), typeof settings === 'string' ? settings : JSON.stringify(settings));
}

function invoke<T = unknown>(channel: string, ...args: unknown[]): Promise<T> {
  const handler = mocks.handlers.get(channel);
  if (!handler) throw new Error(`no handler for ${channel}`);
  return Promise.resolve(handler({}, ...args) as T);
}

function emit(channel: string, data: unknown): void {
  mocks.listeners.get(channel)?.({}, data);
}

function controlWindow(): FakeWindow {
  return mocks.windows.find((w) => w.options.title !== 'LiveChat overlay')!;
}

function overlayWindow(): FakeWindow | undefined {
  return mocks.windows.find((w) => w.options.title === 'LiveChat overlay');
}

function sentTo(channel: string): unknown[] {
  return controlWindow()
    .webContents.send.mock.calls.filter(([name]) => name === channel)
    .map(([, payload]) => payload);
}

// The overlay page answered: did-navigate gives the HTTP status, then did-finish-load fires.
async function finishOverlayLoad(httpStatus = 200): Promise<void> {
  const overlay = overlayWindow()!;
  overlay.contentsListeners.get('did-navigate')!({}, 'http://localhost:3001/client', httpStatus);
  await overlay.contentsListeners.get('did-finish-load')!();
}

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !predicate(); i++) await new Promise((r) => setTimeout(r, 5));
  if (!predicate()) throw new Error('waitFor timed out');
}

// main.ts runs bootstrap on import, so every test loads a fresh copy of the module.
async function loadMain(settings: Partial<AppSettings> | string = baseSettings): Promise<void> {
  writeSettings(settings);
  vi.resetModules();
  await import('../../../desktop-client/src/main');
  await waitFor(() => mocks.handlers.has('app:get-state'));
}

describe('desktop main process IPC', () => {
  const processEvents = ['unhandledRejection', 'uncaughtException'] as const;
  let processListenersBefore: Map<string, Listener[]>;

  beforeEach(() => {
    mocks.userData = mkdtempSync(path.join(tmpdir(), 'livechat-main-'));
    mocks.handlers.clear();
    mocks.listeners.clear();
    mocks.windows.length = 0;
    mocks.openExternal.mockReset();
    mocks.startLocalServer.mockReset().mockResolvedValue(undefined);
    mocks.stopLocalServer.mockReset().mockResolvedValue(undefined);
    mocks.setLocalServerVolume.mockReset();
    mocks.isPackaged = false;
    mocks.updaterListeners.clear();
    processListenersBefore = new Map(processEvents.map((e) => [e, process.listeners(e) as Listener[]]));
  });

  afterEach(() => {
    // main.ts registers process-wide handlers on each import.
    for (const event of processEvents) {
      for (const fn of process.listeners(event)) {
        if (!processListenersBefore.get(event)!.includes(fn as Listener)) process.off(event, fn as never);
      }
    }
    rmSync(mocks.userData, { recursive: true, force: true });
  });

  describe('settings', () => {
    it('loads the saved settings and decrypts the token', async () => {
      const sealed = `enc1:${Buffer.from('sealed:secret-token').toString('base64')}`;
      await loadMain({ ...baseSettings, clientToken: sealed });
      const settings = await invoke<AppSettings>('app:get-settings');
      expect(settings.guildId).toBe(GUILD_ID);
      expect(settings.clientToken).toBe('secret-token');
    });

    it('falls back to the defaults when the settings file is unreadable', async () => {
      await loadMain('{not json');
      const settings = await invoke<AppSettings>('app:get-settings');
      expect(settings.guildId).toBe('');
      expect(settings.backendUrl).toBe('http://localhost:3000');
    });

    it('normalizes, saves with an encrypted token, and notifies the control window', async () => {
      await loadMain();
      const saved = await invoke<AppSettings>('app:save-settings', {
        ...baseSettings,
        guildId: `  ${GUILD_ID}  `,
        volume: 250,
        overlayPosition: 'nowhere',
        clientToken: 'new-token',
      });
      expect(saved).toMatchObject({
        guildId: GUILD_ID,
        volume: 100,
        overlayPosition: 'center',
        clientToken: 'new-token',
      });

      const onDisk = JSON.parse(readFileSync(settingsFile(), 'utf-8')) as AppSettings;
      expect(onDisk.clientToken).not.toContain('new-token');
      expect(onDisk.clientToken.startsWith('enc1:')).toBe(true);
      expect(sentTo('overlay:settings-changed')).toContainEqual(saved);
    });
  });

  describe('overlay lifecycle', () => {
    it('refuses to connect without a guild id', async () => {
      await loadMain({ ...baseSettings, guildId: '' });
      const status = await invoke<{ type: string }>('overlay:connect');
      expect(status.type).toBe('error');
      expect(mocks.startLocalServer).not.toHaveBeenCalled();
    });

    it('starts the local server, loads the overlay from it, then reports connected', async () => {
      await loadMain();
      const status = await invoke<{ type: string }>('overlay:connect');
      expect(status.type).toBe('loading');
      expect(mocks.startLocalServer).toHaveBeenCalledTimes(1);

      const url = new URL(overlayWindow()!.loadURL.mock.calls[0][0] as string);
      expect(url.origin).toBe('http://localhost:3001');
      expect(url.pathname).toBe('/client');
      expect(url.searchParams.get('guildId')).toBe(GUILD_ID);
      expect(url.searchParams.get('token')).toBeNull();

      await finishOverlayLoad();
      expect(await invoke('app:get-state')).toMatchObject({ status: { type: 'connected' } });
    });

    it('reports an error and keeps the overlay off when the local server cannot start', async () => {
      mocks.startLocalServer.mockRejectedValueOnce(new Error('EACCES'));
      await loadMain();
      const status = await invoke<{ type: string; message: string }>('overlay:connect');
      expect(status.type).toBe('error');
      expect(status.message).toContain('EACCES');
      expect(overlayWindow()!.loadURL).not.toHaveBeenCalled();
    });

    it('retries when the overlay page answers with an error status', async () => {
      await loadMain();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        await invoke('overlay:connect');
        await finishOverlayLoad(502);
        expect(await invoke('app:get-state')).toMatchObject({ status: { type: 'error' } });

        await vi.advanceTimersByTimeAsync(2000);
        expect(overlayWindow()!.loadURL).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it('disconnecting closes the overlay and stops the local server', async () => {
      await loadMain();
      await invoke('overlay:connect');
      const overlay = overlayWindow()!;

      const status = await invoke<{ type: string; message: string }>('overlay:disconnect');
      expect(status).toEqual({ type: 'idle', message: 'Fenêtre overlay fermée' });
      expect(overlay.destroy).toHaveBeenCalled();
      expect(mocks.stopLocalServer).toHaveBeenCalledTimes(1);
      expect(sentTo('local-server:url-changed').at(-1)).toBe('');
    });

    it('restarts the local server when the backend changes, not when only the volume does', async () => {
      await loadMain();
      await invoke('overlay:connect');
      const settings = await invoke<AppSettings>('app:get-settings');

      await invoke('app:save-settings', { ...settings, volume: 40 });
      expect(mocks.startLocalServer).toHaveBeenCalledTimes(1);
      expect(mocks.setLocalServerVolume).toHaveBeenCalledWith(40);

      await invoke('app:save-settings', { ...settings, backendUrl: 'https://other.example' });
      await waitFor(() => mocks.startLocalServer.mock.calls.length === 2);
      expect(mocks.startLocalServer.mock.calls[1][0]).toMatchObject({ backendUrl: 'https://other.example' });
    });
  });

  describe('rejected token', () => {
    async function rejectToken(): Promise<void> {
      await invoke('overlay:connect');
      const onRemoteStatus = mocks.startLocalServer.mock.calls[0][1] as (e: RemoteStatusEvent) => void;
      onRemoteStatus({ type: 'auth_error', message: 'Invalid token', tokenRejected: true });
    }

    it('keeps the status red after the page loads', async () => {
      await loadMain();
      await rejectToken();
      await finishOverlayLoad();
      const state = await invoke<{ status: { type: string; message: string } }>('app:get-state');
      expect(state.status.type).toBe('error');
      expect(state.status.message).toContain('Token invalide');
    });

    it('clears once a new token is saved', async () => {
      await loadMain();
      await rejectToken();
      const settings = await invoke<AppSettings>('app:get-settings');
      await invoke('app:save-settings', { ...settings, clientToken: 'fresh-token' });
      await finishOverlayLoad();
      expect(await invoke('app:get-state')).toMatchObject({ status: { type: 'connected' } });
    });

    it('a server error does not mark the token as rejected', async () => {
      await loadMain();
      await invoke('overlay:connect');
      const onRemoteStatus = mocks.startLocalServer.mock.calls[0][1] as (e: RemoteStatusEvent) => void;
      onRemoteStatus({ type: 'auth_error', message: 'Server error', tokenRejected: false });
      await finishOverlayLoad();
      expect(await invoke('app:get-state')).toMatchObject({ status: { type: 'connected' } });
    });
  });

  describe('events relayed from the overlay page', () => {
    it('keeps a valid server:status for app:get-state and forwards it', async () => {
      await loadMain();
      emit('server:status', { botOnline: true, maintenance: false });
      emit('server:maintenance', { maintenance: true });
      expect(await invoke('app:get-state')).toMatchObject({ server: { botOnline: true, maintenance: true } });
      expect(sentTo('server:status')).toEqual([{ botOnline: true, maintenance: false }]);
    });

    it('drops a malformed server:status', async () => {
      await loadMain();
      emit('server:status', { botOnline: 'yes', maintenance: false });
      expect(await invoke('app:get-state')).toMatchObject({ server: null });
      expect(sentTo('server:status')).toEqual([]);
    });

    it('forwards valid presence events and drops malformed ones', async () => {
      await loadMain();
      const entry = { id: 'u1', displayName: 'Viewer', connectedAt: 1, avatarUrl: null };
      emit('presence:update', [entry]);
      emit('presence:update', [{ id: 'u2' }]);
      emit('presence:userJoined', entry);
      emit('presence:userJoined', { id: '' });
      emit('presence:userLeft', { id: 'u1' });
      emit('presence:userLeft', { id: 7 });
      expect(sentTo('presence:update')).toEqual([[entry]]);
      expect(sentTo('presence:userJoined')).toEqual([entry]);
      expect(sentTo('presence:userLeft')).toEqual([{ id: 'u1' }]);
    });
  });

  describe('auto-update', () => {
    async function downloadUpdate(): Promise<FakeWindow> {
      mocks.isPackaged = true;
      await loadMain({ ...baseSettings, startMinimized: true });
      const win = controlWindow();
      win.show.mockClear();
      mocks.updaterListeners.get('update-downloaded')!({ version: '1.3.8', releaseNotes: 'Notes' });
      return win;
    }

    it('brings the hidden window to the front with the update modal', async () => {
      const win = await downloadUpdate();
      expect(sentTo('update:downloaded')).toEqual([{ version: '1.3.8', releaseNotes: 'Notes' }]);
      expect(win.show).toHaveBeenCalled();
      expect(win.focus).toHaveBeenCalled();
    });

    it('flashes the taskbar button until the window gets focus', async () => {
      const win = await downloadUpdate();
      expect(win.flashFrame).toHaveBeenLastCalledWith(true);
      win.listeners.get('focus')!();
      expect(win.flashFrame).toHaveBeenLastCalledWith(false);
    });
  });

  describe('input checks', () => {
    it('opens only http and https links', async () => {
      await loadMain();
      mocks.openExternal.mockResolvedValue(undefined);
      await invoke('app:open-external', 'https://discord.com/app');
      await invoke('app:open-external', 'file:///C:/Windows/System32/calc.exe');
      await invoke('app:open-external', 'javascript:alert(1)');
      await invoke('app:open-external', 'not a url');
      expect(mocks.openExternal.mock.calls).toEqual([['https://discord.com/app']]);
    });

    it('only injects allowlisted test formats into the overlay', async () => {
      await loadMain();
      expect(await invoke('overlay:trigger-test-format', 'square')).toBe(false);
      await invoke('overlay:connect');
      await invoke('overlay:trigger-test-format', "square'); alert(1); ('");
      const script = overlayWindow()!.webContents.executeJavaScript.mock.calls.at(-1)![0] as string;
      expect(script).toContain("__triggerTestFormat('stop')");
      expect(script).not.toContain('alert');
    });

    it('clamps the volume and pushes it to the local server', async () => {
      await loadMain();
      await invoke('overlay:connect');
      expect(await invoke('overlay:set-volume', 180)).toBe(100);
      expect(await invoke('overlay:set-volume', -5)).toBe(0);
      expect(mocks.setLocalServerVolume).toHaveBeenLastCalledWith(0);
    });

    it('merges appearance changes, normalizes them and pushes them to the local server', async () => {
      await loadMain();
      await invoke('overlay:connect');
      expect(await invoke('overlay:set-appearance', { mediaOpacity: 40 })).toMatchObject({
        mediaOpacity: 40,
        textSize: 100,
      });
      const appearance = await invoke<OverlayAppearance>('overlay:set-appearance', { textColor: 'red', textSize: 999 });
      expect(appearance).toEqual({ ...DEFAULT_APPEARANCE, mediaOpacity: 40, textSize: 200 });
      expect(mocks.setLocalServerAppearance).toHaveBeenLastCalledWith(appearance);
      expect(await invoke('overlay:set-appearance', null)).toEqual(appearance);
    });

    it('keeps the appearance when the settings form is saved', async () => {
      await loadMain();
      await invoke('overlay:set-appearance', { textOutlineWidth: 4 });
      const saved = await invoke<AppSettings>('app:save-settings', { ...baseSettings, volume: 50 });
      expect(saved.appearance.textOutlineWidth).toBe(4);
    });

    it('rejects a non-http backend in the connection test', async () => {
      await loadMain();
      expect(await invoke('app:test-connection', { backendUrl: 'file:///etc/passwd', guildId: GUILD_ID })).toBe(false);
    });
  });
});
