import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  powerMonitor,
  safeStorage,
  screen,
  shell,
  Tray,
} from 'electron';
import { autoUpdater } from 'electron-updater';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { initLogger, log } from './logger';
import {
  assertHttpUrl,
  clampVolume,
  errMessage,
  isPresenceArray,
  isPresenceEntry,
  normalizeSettings,
  overlayRetryDelayMs,
  DEFAULT_BACKEND_URL,
  DEFAULT_SETTINGS,
  type AppSettings,
  type PresenceEntry,
} from './utils';
import { normalizeAppearance, type OverlayAppearance } from './appearance';
import {
  startLocalServer,
  stopLocalServer,
  getLocalObsUrl,
  getLocalServerOrigin,
  setLocalServerAppearance,
  setLocalServerVolume,
  type RemoteStatusEvent,
} from './local-server';

type OverlayStatusType = 'idle' | 'loading' | 'connected' | 'error';

type DisplayInfo = {
  id: number;
  label: string;
  primary: boolean;
  bounds: Electron.Rectangle;
  workArea: Electron.Rectangle;
};

const FORMAT_ALLOWLIST: readonly string[] = ['landscape', 'square', 'portrait', 'stop'];

let controlWindow: BrowserWindow | null = null;
let overlayWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let statusType: OverlayStatusType = 'idle';
let statusMessage = 'Prêt';
let settings = { ...DEFAULT_SETTINGS };
let isLocalServerRunning = false;
// HTTP status of the last overlay page load: did-finish-load also fires on 429/502 error pages.
let overlayHttpStatus = 0;
let overlayRetryAttempt = 0;
let overlayRetryTimer: ReturnType<typeof setTimeout> | null = null;
// Set by auth:error; did-finish-load must not turn the status back to "connected" until the token changes.
let tokenRejected = false;
// Last server:status relayed by the overlay page, replayed to the control window when it loads late.
let lastServerStatus: { botOnline: boolean; maintenance: boolean } | null = null;

function getSettingsPath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function applyLoginItemSettings(): void {
  if (!app.isPackaged) {
    // Unregister dev builds from Windows startup to avoid launching raw Electron on boot
    app.setLoginItemSettings({ openAtLogin: false });
    return;
  }
  app.setLoginItemSettings({ openAtLogin: settings.launchAtStartup });
}

const ENCRYPTED_PREFIX = 'enc1:';

function encryptToken(plainText: string): string {
  if (!plainText) return '';
  if (!safeStorage.isEncryptionAvailable()) return plainText;
  try {
    return ENCRYPTED_PREFIX + safeStorage.encryptString(plainText).toString('base64');
  } catch {
    return plainText;
  }
}

function decryptToken(stored: string): string {
  if (!stored) return '';
  if (!stored.startsWith(ENCRYPTED_PREFIX)) return stored;
  if (!safeStorage.isEncryptionAvailable()) return '';
  try {
    const buf = Buffer.from(stored.slice(ENCRYPTED_PREFIX.length), 'base64');
    return safeStorage.decryptString(buf);
  } catch {
    return '';
  }
}

function getDisplayList(): DisplayInfo[] {
  return screen.getAllDisplays().map((display) => ({
    id: display.id,
    label: display.label || `Écran ${display.id}`,
    primary: display.id === screen.getPrimaryDisplay().id,
    bounds: display.bounds,
    workArea: display.workArea,
  }));
}

function getSelectedDisplay() {
  const displays = screen.getAllDisplays();
  const selectedDisplay = displays.find((display) => display.id === settings.screenId);

  if (selectedDisplay) {
    return selectedDisplay;
  }

  return screen.getPrimaryDisplay();
}

// The overlay goes through the local server, whose Node socket holds the only backend connection:
// some networks let Node reach the backend but not the overlay page's own WebSocket.
function getOverlayUrl() {
  const guildId = encodeURIComponent(settings.guildId);
  const size = settings.overlaySize;
  const position = encodeURIComponent(settings.overlayPosition);
  // volume avoids a first media at full volume before __setVolume runs.
  return `${getLocalServerOrigin()}/client?guildId=${guildId}&client=desktop&size=${size}&position=${position}&volume=${settings.volume}`;
}

function handleRemoteStatus(event: RemoteStatusEvent) {
  controlWindow?.webContents.send('local-server:remote-status', event);
  // A rejected token never fixes itself: keep the status red until the user pastes a new one.
  if (event.type === 'auth_error' && event.tokenRejected) {
    tokenRejected = true;
    updateStatus('error', 'Token invalide — refais /client sur Discord et colle le nouveau token');
  }
}

function updateStatus(type: OverlayStatusType, message: string) {
  if (type !== statusType || message !== statusMessage) {
    const line = `overlay ${type}: ${message}`;
    if (type === 'error') log.warn(line);
    else log.info(line);
  }
  statusType = type;
  statusMessage = message;
  controlWindow?.webContents.send('overlay:status', { type, message });
}

async function loadSettingsFromDisk() {
  try {
    const content = await fs.readFile(getSettingsPath(), 'utf-8');
    const parsed = JSON.parse(content) as Partial<AppSettings>;
    if (parsed.clientToken) {
      parsed.clientToken = decryptToken(parsed.clientToken);
    }
    settings = normalizeSettings(parsed);
  } catch {
    settings = { ...DEFAULT_SETTINGS };
  }
}

async function saveSettingsToDisk() {
  await fs.mkdir(path.dirname(getSettingsPath()), { recursive: true });
  const toWrite = { ...settings, clientToken: encryptToken(settings.clientToken) };
  await fs.writeFile(getSettingsPath(), `${JSON.stringify(toWrite, null, 2)}\n`, 'utf-8');
}

function applyOverlayPlacement() {
  if (!overlayWindow) {
    return;
  }

  const display = getSelectedDisplay();
  overlayWindow.setBounds(display.bounds, false);
  overlayWindow.setIgnoreMouseEvents(true); // Always ignore mouse events to ensure click-through
  overlayWindow.setAlwaysOnTop(true, 'screen-saver');
  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
}

async function applyMediaVolume() {
  if (!overlayWindow) {
    return;
  }

  const vol = settings.volume / 100;
  const script = `
    if (typeof window.__setVolume === 'function') {
      window.__setVolume(${vol});
    } else {
      document.querySelectorAll('audio,video').forEach(el => {
        el.volume = ${vol};
        el.muted = ${vol === 0};
      });
    }
  `;

  await overlayWindow.webContents.executeJavaScript(script, true).catch(() => undefined);
}

function getTrayIconPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'icon.ico')
    : path.join(__dirname, '..', 'build', 'icon.ico');
}

function showControlWindow() {
  if (!controlWindow) return;
  if (controlWindow.isMinimized()) controlWindow.restore();
  controlWindow.show();
  controlWindow.focus();
}

// The app often starts hidden in the tray, where nobody sees the update modal: bring the window up.
function revealForUpdate() {
  if (!controlWindow) return;
  showControlWindow();
  // Windows may refuse focus to a background app: flash its taskbar button until the user looks.
  if (!controlWindow.isFocused()) {
    controlWindow.flashFrame(true);
    controlWindow.once('focus', () => controlWindow?.flashFrame(false));
  }
}

function createTray() {
  let icon: Electron.NativeImage;
  try {
    icon = nativeImage.createFromPath(getTrayIconPath());
    tray = new Tray(icon);
  } catch (err) {
    log.error(`tray icon failed: ${errMessage(err)}`);
    controlWindow?.show();
    return;
  }
  // tray is guaranteed non-null here: catch block returns early on failure
  tray!.setToolTip('LiveChatCCB Desktop');

  tray!.on('click', () => {
    if (!controlWindow) return;
    if (controlWindow.isVisible()) {
      controlWindow.hide();
    } else {
      showControlWindow();
    }
  });

  const contextMenu = Menu.buildFromTemplate([
    { label: 'Ouvrir', click: () => showControlWindow() },
    { type: 'separator' },
    {
      label: 'Quitter',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray!.setContextMenu(contextMenu);
}

function createControlWindow() {
  controlWindow = new BrowserWindow({
    width: 480,
    height: 720,
    minWidth: 460,
    minHeight: 660,
    title: 'LiveChatCCB Desktop',
    backgroundColor: '#141414',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  controlWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  controlWindow.webContents.once('did-finish-load', () => log.info('control window ready'));

  controlWindow.once('ready-to-show', () => {
    if (!settings.startMinimized) {
      controlWindow?.show();
    }
  });

  // Hide to tray on close instead of quitting
  controlWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      controlWindow?.hide();
    }
  });

  controlWindow.on('closed', () => {
    controlWindow = null;
    destroyOverlayWindow();
  });
}

function cancelOverlayRetry() {
  if (overlayRetryTimer) clearTimeout(overlayRetryTimer);
  overlayRetryTimer = null;
}

// Network not ready at Windows startup, a deploy, a Cloudflare error page: reload until the page answers 200.
function scheduleOverlayRetry(reason: string) {
  if (!overlayWindow || overlayRetryTimer) return;
  const delay = overlayRetryDelayMs(overlayRetryAttempt);
  overlayRetryAttempt += 1;
  updateStatus('error', `${reason} — nouvel essai dans ${Math.round(delay / 1000)} s`);
  overlayRetryTimer = setTimeout(() => {
    overlayRetryTimer = null;
    reloadOverlay();
  }, delay);
}

function reloadOverlay() {
  if (!overlayWindow) return;
  updateStatus('loading', `Connexion à ${settings.backendUrl}`);
  overlayHttpStatus = 0;
  overlayWindow.loadURL(getOverlayUrl()).catch(() => undefined);
}

function destroyOverlayWindow() {
  cancelOverlayRetry();
  overlayRetryAttempt = 0;
  if (!overlayWindow) {
    return;
  }

  overlayWindow.destroy();
  overlayWindow = null;
}

function createOverlayWindow() {
  const display = getSelectedDisplay();

  overlayWindow = new BrowserWindow({
    x: display.bounds.x,
    y: display.bounds.y,
    width: display.bounds.width,
    height: display.bounds.height,
    show: false,
    frame: false,
    thickFrame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    focusable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    title: 'LiveChat overlay',
    webPreferences: {
      preload: path.join(__dirname, 'overlay-preload.js'),
      backgroundThrottling: false,
      nodeIntegration: false,
      contextIsolation: true,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });

  overlayWindow.webContents.setUserAgent(
    overlayWindow.webContents.getUserAgent().replace(/ Electron\/[\d.]+/, ''),
  );

  // The overlay page's own socket is invisible otherwise: Chromium reports failed scripts and WebSockets here.
  overlayWindow.webContents.on('console-message', (_event, level, message, line) => {
    if (level >= 2) log.warn(`overlay console (line ${line}): ${message}`);
  });

  overlayWindow.webContents.on('did-navigate', (_event, _url, httpResponseCode) => {
    overlayHttpStatus = httpResponseCode;
  });

  overlayWindow.webContents.on('did-finish-load', async () => {
    if (overlayHttpStatus !== 200) {
      scheduleOverlayRetry(`Le serveur a répondu ${overlayHttpStatus}`);
      return;
    }
    overlayRetryAttempt = 0;
    if (overlayWindow) {
      await overlayWindow.webContents.insertCSS(`
        #disappear, #empty-state {
          display: none !important;
        }
      `).catch(() => undefined);
    }
    await applyMediaVolume();
    overlayWindow?.showInactive();
    if (!tokenRejected) updateStatus('connected', `Connecté à ${settings.guildId}`);
  });

  overlayWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) {
      return;
    }

    // -3 (ERR_ABORTED) is a load replaced by a newer one, not a failure.
    if (errorCode === -3) return;
    scheduleOverlayRetry(`Impossible de charger l'overlay (${errorCode}) ${errorDescription}`);
  });

  overlayWindow.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('http://localhost:')) {
      e.preventDefault();
    }
  });

  overlayWindow.webContents.session.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));

  overlayWindow.on('closed', () => {
    overlayWindow = null;
    lastServerStatus = null;
  });

  applyOverlayPlacement();
}

async function connectOverlay() {
  if (!settings.guildId) {
    updateStatus('error', "Renseigne l'ID du serveur Discord pour connecter la salle.");
    return;
  }

  if (statusType === 'loading' || statusType === 'connected') {
    return;
  }

  if (!overlayWindow) {
    createOverlayWindow();
  }

  if (!overlayWindow) {
    updateStatus('error', 'Impossible de créer la fenêtre overlay.');
    return;
  }

  applyOverlayPlacement();
  updateStatus('loading', `Connexion à ${settings.backendUrl}`);
  overlayWindow.showInactive();

  if (!isLocalServerRunning) {
    try {
      await startLocalServer(settings, handleRemoteStatus);
      isLocalServerRunning = true;
      controlWindow?.webContents.send('local-server:url-changed', getLocalObsUrl());
    } catch (err: unknown) {
      log.error(`local server failed to start: ${errMessage(err)}`);
      updateStatus('error', `Serveur local impossible à démarrer: ${errMessage(err)}`);
      return;
    }
  }

  cancelOverlayRetry();
  overlayRetryAttempt = 0;
  overlayHttpStatus = 0;
  try {
    await overlayWindow.loadURL(getOverlayUrl());
  } catch (err: unknown) {
    // Only report error if we didn't transition to connected/idle in the meantime
    // ERR_ABORTED: the load was replaced by a newer one (retry, resume), not a failure.
    if ((statusType as string) === 'loading' && !errMessage(err).includes('ERR_ABORTED')) {
      updateStatus('error', `Erreur de chargement: ${errMessage(err)}`);
    }
  }
}

function registerIpc() {
  ipcMain.handle('app:get-settings', async () => settings);

  ipcMain.handle('app:get-version', () => app.getVersion());

  // Events sent before the control window finished loading are lost, so it pulls the current state once ready.
  ipcMain.handle('app:get-state', () => ({
    status: { type: statusType, message: statusMessage },
    server: lastServerStatus,
  }));

  ipcMain.handle('app:get-displays', async () => getDisplayList());

  ipcMain.handle('app:save-settings', async (_event, nextSettings: Partial<AppSettings>) => {
    const prev = settings;
    // The settings form does not carry the appearance: keep the one set through overlay:set-appearance.
    settings = normalizeSettings({ appearance: prev.appearance, ...nextSettings });
    if (settings.clientToken !== prev.clientToken) tokenRejected = false;
    await saveSettingsToDisk();
    applyLoginItemSettings();
    applyOverlayPlacement();
    if (overlayWindow) {
      if (settings.volume >= 0) {
        await applyMediaVolume();
        if (isLocalServerRunning) {
          setLocalServerVolume(settings.volume);
          controlWindow?.webContents.send('local-server:url-changed', getLocalObsUrl());
        }
      }
      const js = `if (typeof window.__updateLayoutSettings === 'function') { window.__updateLayoutSettings(${settings.overlaySize}, '${settings.overlayPosition}'); }`;
      overlayWindow.webContents.executeJavaScript(js).catch(() => undefined);
    }
    if (
      isLocalServerRunning &&
      (settings.backendUrl !== prev.backendUrl ||
        settings.guildId !== prev.guildId ||
        settings.clientToken !== prev.clientToken ||
        settings.localServerPort !== prev.localServerPort)
    ) {
      startLocalServer(settings, handleRemoteStatus)
        .then(() => {
          controlWindow?.webContents.send('local-server:url-changed', getLocalObsUrl());
          // The port or the room may have changed under the overlay page.
          reloadOverlay();
        })
        .catch((err: unknown) => {
          log.error(`OBS server failed to restart: ${errMessage(err)}`);
        });
    }
    controlWindow?.webContents.send('overlay:settings-changed', settings);
    return settings;
  });

  ipcMain.handle('app:test-connection', async (_event, { backendUrl, guildId }) => {
    let validatedBase: string;
    try {
      validatedBase = assertHttpUrl(backendUrl as string).href.replace(/\/$/, '');
    } catch {
      return false;
    }
    try {
      const url = `${validatedBase}/client?guildId=${encodeURIComponent(guildId as string)}`;
      const controller = new AbortController();
      const id = setTimeout(() => controller.abort(), 4000);
      const response = await fetch(url, { signal: controller.signal });
      clearTimeout(id);
      return response.ok;
    } catch {
      return false;
    }
  });

  ipcMain.handle('overlay:trigger-test-format', async (_event, format: string) => {
    if (overlayWindow) {
      const safeFormat = FORMAT_ALLOWLIST.includes(format) ? format : 'stop';
      const js = `if (typeof window.__triggerTestFormat === 'function') { window.__triggerTestFormat('${safeFormat}'); }`;
      await overlayWindow.webContents.executeJavaScript(js).catch(() => undefined);
      return true;
    }
    return false;
  });

  ipcMain.handle('overlay:connect', async () => {
    await connectOverlay();
    return { type: statusType, message: statusMessage };
  });

  ipcMain.handle('overlay:disconnect', async () => {
    destroyOverlayWindow();
    if (isLocalServerRunning) {
      isLocalServerRunning = false;
      await stopLocalServer();
      controlWindow?.webContents.send('local-server:url-changed', '');
    }
    updateStatus('idle', 'Fenêtre overlay fermée');
    return { type: statusType, message: statusMessage };
  });

  ipcMain.handle('local-server:get-url', () => getLocalObsUrl());

  ipcMain.handle('overlay:set-volume', async (_event, nextVolume: number) => {
    settings.volume = clampVolume(nextVolume);
    await saveSettingsToDisk();
    await applyMediaVolume();
    if (isLocalServerRunning) {
      setLocalServerVolume(settings.volume);
      controlWindow?.webContents.send('local-server:url-changed', getLocalObsUrl());
    }
    controlWindow?.webContents.send('overlay:settings-changed', settings);
    return settings.volume;
  });

  ipcMain.handle('overlay:set-appearance', async (_event, changes: Partial<OverlayAppearance>) => {
    const patch = typeof changes === 'object' && changes !== null ? changes : {};
    settings.appearance = normalizeAppearance({ ...settings.appearance, ...patch });
    await saveSettingsToDisk();
    if (isLocalServerRunning) setLocalServerAppearance(settings.appearance);
    controlWindow?.webContents.send('overlay:settings-changed', settings);
    return settings.appearance;
  });

  ipcMain.handle('overlay:set-size', async (_event, nextSize: number) => {
    settings.overlaySize = Math.min(3840, Math.max(100, Math.round(nextSize)));
    await saveSettingsToDisk();
    if (overlayWindow) {
      const js = `if (typeof window.__updateLayoutSettings === 'function') { window.__updateLayoutSettings(${settings.overlaySize}, '${settings.overlayPosition}'); }`;
      await overlayWindow.webContents.executeJavaScript(js).catch(() => undefined);
    }
    controlWindow?.webContents.send('overlay:settings-changed', settings);
    return settings.overlaySize;
  });

  ipcMain.handle('overlay:preview-size', (_event, nextSize: number) => {
    settings.overlaySize = Math.min(3840, Math.max(100, Math.round(nextSize)));
    if (overlayWindow) {
      const js = `if (typeof window.__updateLayoutSettings === 'function') { window.__updateLayoutSettings(${settings.overlaySize}, '${settings.overlayPosition}'); }`;
      overlayWindow.webContents.executeJavaScript(js).catch(() => undefined);
    }
    return settings.overlaySize;
  });

  ipcMain.handle('overlay:refresh-placement', async () => {
    applyOverlayPlacement();
    return true;
  });

  ipcMain.handle('app:get-presence', async (): Promise<PresenceEntry[]> => {
    if (!settings.clientToken || !settings.guildId) return [];
    try {
      const base = assertHttpUrl(settings.backendUrl).href.replace(/\/$/, '');
      const url = `${base}/api/presence/${encodeURIComponent(settings.guildId)}?token=${encodeURIComponent(settings.clientToken)}`;
      const controller = new AbortController();
      const id = setTimeout(() => controller.abort(), 3000);
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(id);
      if (!res.ok) return [];
      const data: unknown = await res.json();
      if (!isPresenceArray(data)) return [];
      return data;
    } catch {
      return [];
    }
  });

  // Forward real-time presence events from the overlay window to the control window
  ipcMain.on('presence:update', (_event, data: unknown) => {
    if (!isPresenceArray(data)) return;
    controlWindow?.webContents.send('presence:update', data);
  });

  ipcMain.on('presence:userJoined', (_event, data: unknown) => {
    if (!isPresenceEntry(data)) return;
    controlWindow?.webContents.send('presence:userJoined', data);
  });

  ipcMain.on('presence:userLeft', (_event, data: unknown) => {
    const obj = data as Record<string, unknown>;
    if (typeof obj?.id !== 'string') return;
    controlWindow?.webContents.send('presence:userLeft', data);
  });

  ipcMain.on('server:status', (_event, data: unknown) => {
    const obj = data as Record<string, unknown>;
    if (typeof obj?.botOnline !== 'boolean' || typeof obj?.maintenance !== 'boolean') return;
    if (lastServerStatus?.botOnline !== obj.botOnline || lastServerStatus?.maintenance !== obj.maintenance) {
      log.info(`overlay server:status botOnline=${String(obj.botOnline)} maintenance=${String(obj.maintenance)}`);
    }
    lastServerStatus = { botOnline: obj.botOnline, maintenance: obj.maintenance };
    controlWindow?.webContents.send('server:status', data);
  });

  ipcMain.on('server:maintenance', (_event, data: unknown) => {
    const obj = data as Record<string, unknown>;
    if (typeof obj?.maintenance !== 'boolean') return;
    if (lastServerStatus) lastServerStatus = { ...lastServerStatus, maintenance: obj.maintenance };
    controlWindow?.webContents.send('server:maintenance', data);
  });

  ipcMain.handle('app:open-logs', async () => {
    const dir = app.getPath('logs');
    await fs.mkdir(dir, { recursive: true });
    // openPath resolves with an error message instead of rejecting.
    const error = await shell.openPath(dir);
    if (error) {
      log.warn(`open logs folder failed: ${error}`);
      throw new Error(error);
    }
  });

  ipcMain.handle('clipboard:write', (_event, text: string) => {
    clipboard.writeText(text);
  });

  ipcMain.handle('app:open-external', (_event, url: string) => {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return;
    shell.openExternal(parsed.href).catch(() => undefined);
  });

  ipcMain.handle('overlay:test-sound', async () => {
    if (!overlayWindow) return false;
    const vol = settings.volume / 100;
    const script = `
      (() => {
        try {
          const ctx = new AudioContext();
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.frequency.value = 880;
          gain.gain.setValueAtTime(${vol} * 0.4, ctx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.8);
          osc.start();
          osc.stop(ctx.currentTime + 0.8);
        } catch(e) { console.warn('Test sound failed:', e); }
      })();
    `;
    await overlayWindow.webContents.executeJavaScript(script, true).catch(() => undefined);
    return true;
  });
}

type ReleaseNote = { version: string; note: string | null };

function normalizeReleaseNotes(notes: string | ReleaseNote[] | null | undefined): string {
  if (!notes) return '';
  if (typeof notes === 'string') return notes;
  return notes.map((n) => `v${n.version}\n${n.note ?? ''}`).join('\n\n');
}

function setupAutoUpdater() {

  autoUpdater.channel = 'latest';
  autoUpdater.allowPrerelease = false;
  // Setting channel turns allowDowngrade on: an rc build would otherwise install the older stable.
  autoUpdater.allowDowngrade = false;
  
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('update-downloaded', (info) => {
    log.info(`update downloaded: v${info.version}`);
    const releaseNotes = normalizeReleaseNotes(info.releaseNotes as string | ReleaseNote[] | null);
    controlWindow?.webContents.send('update:downloaded', { version: info.version, releaseNotes });
    revealForUpdate();
  });

  autoUpdater.on('error', (err) => {
    // Not shown in the UI — update check failures shouldn't interrupt the user
    log.warn(`auto-update error: ${errMessage(err)}`);
  });

  ipcMain.handle('update:install', () => {
    autoUpdater.quitAndInstall();
  });

  setTimeout(() => {
    autoUpdater.checkForUpdates().catch(() => undefined);
  }, 5000);
}

async function bootstrap() {
  try {
    initLogger(app.getPath('logs'));
  } catch (err) {
    console.error('Log file unavailable:', errMessage(err));
  }
  await loadSettingsFromDisk();
  log.info(
    `start v${app.getVersion()} ${process.platform} ${os.release()} electron ${process.versions.electron}` +
      ` backend=${settings.backendUrl} guild=${settings.guildId || 'none'} token=${settings.clientToken ? 'set' : 'missing'}`,
  );
  applyLoginItemSettings();
  registerIpc();
  powerMonitor.on('suspend', () => log.info('system suspend'));
  // After sleep the socket is often dead and the page stale: start over.
  powerMonitor.on('resume', () => {
    log.info('system resume: reloading overlay');
    cancelOverlayRetry();
    overlayRetryAttempt = 0;
    reloadOverlay();
  });
  createControlWindow();
  createTray();
  updateStatus('idle', statusMessage);

  if (app.isPackaged) {
    setupAutoUpdater();
  }

  if (settings.autoConnect) {
    await connectOverlay();
  }
}

app.on('before-quit', () => {
  isQuitting = true;
  if (isLocalServerRunning) {
    isLocalServerRunning = false;
    stopLocalServer().catch(() => undefined);
  }
});

process.on('unhandledRejection', (reason) => {
  log.error(`unhandled rejection: ${reason instanceof Error ? reason.stack ?? reason.message : String(reason)}`);
});

process.on('uncaughtException', (err) => {
  log.error(`uncaught exception: ${err.stack ?? err.message}`);
  dialog.showErrorBox('Erreur inattendue — LiveChatCCB Desktop', err.message);
  app.quit();
});

const gotLock = app.requestSingleInstanceLock();

if (!gotLock) {
  app.whenReady().then(() => {
    dialog
      .showMessageBox({
        type: 'info',
        title: 'LiveChatCCB Desktop',
        message: "L'application est déjà en cours d'exécution.",
        detail: "Vérifiez l'icône dans la barre des tâches (zone de notification en bas à droite).",
        buttons: ['OK'],
      })
      .then(() => app.quit());
  });
} else {
  app.on('second-instance', () => {
    if (!controlWindow) {
      createControlWindow();
    }
    showControlWindow();
  });

  app.whenReady().then(() => {
    bootstrap().catch((err: Error) => {
      log.error(`startup failed: ${err.stack ?? err.message}`);
      dialog.showErrorBox('Erreur au démarrage — LiveChatCCB Desktop', err.message);
      app.quit();
    });

    app.on('activate', () => {
      if (controlWindow) {
        showControlWindow();
      } else {
        createControlWindow();
      }
    });
  });
}

app.on('window-all-closed', () => {
  // Do not quit — tray keeps the app alive
});
