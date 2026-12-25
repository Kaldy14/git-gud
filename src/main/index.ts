import { join } from 'node:path';
import { existsSync } from 'node:fs';

import { electronApp, is, optimizer } from '@electron-toolkit/utils';
import {
  app,
  autoUpdater,
  BrowserWindow,
  Menu,
  screen,
  shell,
  type MenuItemConstructorOptions
} from 'electron';

import { RepoWatcherRegistry } from './git/watcher';
import { gitExecutor } from './git/exec';
import { setReviewAnalysisWorkerFactory } from './git/reviewAnalysis';
import createReviewAnalysisWorker from './git/reviewAnalysis.worker?nodeWorker';
import { registerIpcHandlers } from './ipc';
import { cleanupExpiredPullRequestWorktrees } from './managedPullRequestWorktrees';
import { isTrustedRendererUrl } from './ipcSecurity';
import { flushPendingWorkspaceWrites, getWindowState, getWorkspace, saveWindowState } from './store';
import { restoreWindowBounds, type SavedWindowState } from './windowState';
import { reviewGuideManager } from './reviewGuide';
import { shutdownClaudeProcesses } from './claudeHarness';
import {
  GIT_GUD_PROTOCOL,
  parsePullRequestDeepLink,
  PULL_REQUEST_DEEP_LINK_EVENT
} from '@shared/pullRequestDeepLink';
import { pullRequestDeepLinkQueue } from './pullRequestDeepLinks';
import { MENU_COMMAND_EVENT, type MenuCommand } from '@shared/menuCommands';
import {
  ApplicationUpdater,
  hasCompatibleMacOsUpdateSignature,
  type UpdateTransport,
  updateReleasePageUrl
} from './updater';

const quitCleanupTimeoutMs = 1500;
const hardQuitTimeoutMs = 3000;
const updateInstallHardQuitTimeoutMs = 10_000;
const appDisplayName = 'Git Gud';
let isQuitting = false;
let stopRepositoryAutoFetch = (): void => {};
const hasSingleInstanceLock = app.requestSingleInstanceLock();

const repoWatchers = new RepoWatcherRegistry((event) => {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send('repo:changed', event);
  }
});

function createWindow(): void {
  const iconPath = resolveAppIconPath();
  const savedWindowState = getWindowState();
  const primaryDisplay = screen.getPrimaryDisplay();
  const workAreas = [primaryDisplay, ...screen.getAllDisplays().filter((display) => display.id !== primaryDisplay.id)]
    .map((display) => display.workArea);
  const mainWindow = new BrowserWindow({
    ...restoreWindowBounds(savedWindowState, workAreas),
    // Let macOS resize freely, including quarter-screen window tiling.
    minWidth: process.platform === 'darwin' ? 0 : 1100,
    minHeight: process.platform === 'darwin' ? 0 : 720,
    show: false,
    title: appDisplayName,
    backgroundColor: '#0e1218',
    icon: iconPath,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: {
      x: 12,
      y: 13
    },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.on('ready-to-show', () => {
    if (savedWindowState?.fullScreen) {
      mainWindow.setFullScreen(true);
    } else if (savedWindowState?.maximized) {
      mainWindow.maximize();
    }

    mainWindow.show();
  });

  let windowStateTimer: ReturnType<typeof setTimeout> | undefined;
  const persistWindowState = (): void => {
    clearTimeout(windowStateTimer);
    if (!mainWindow.isDestroyed()) saveWindowState(captureWindowState(mainWindow));
  };
  const schedulePersistWindowState = (): void => {
    clearTimeout(windowStateTimer);
    windowStateTimer = setTimeout(persistWindowState, 400);
  };

  mainWindow.on('resize', schedulePersistWindowState);
  mainWindow.on('move', schedulePersistWindowState);
  mainWindow.on('maximize', schedulePersistWindowState);
  mainWindow.on('unmaximize', schedulePersistWindowState);
  mainWindow.on('enter-full-screen', schedulePersistWindowState);
  mainWindow.on('leave-full-screen', schedulePersistWindowState);

  mainWindow.webContents.on('did-start-loading', () => {
    pullRequestDeepLinkQueue.markRendererUnavailable();
  });

  mainWindow.on('close', (event) => {
    persistWindowState();

    if (isQuitting) {
      return;
    }

    event.preventDefault();
    requestQuit();
  });

  mainWindow.webContents.setWindowOpenHandler((details) => {
    if (isSafeExternalUrl(details.url)) {
      void shell.openExternal(details.url);
    }

    return {
      action: 'deny'
    };
  });

  mainWindow.webContents.on('will-navigate', (event, navigationUrl) => {
    if (isTrustedRendererUrl(navigationUrl)) {
      return;
    }

    event.preventDefault();

    if (isSafeExternalUrl(navigationUrl)) {
      void shell.openExternal(navigationUrl);
    }
  });

  if (is.dev && process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'));
  }
}

function captureWindowState(window: BrowserWindow): SavedWindowState {
  const maximized = window.isMaximized();
  const fullScreen = window.isFullScreen();
  // Normal bounds keep the size the window returns to after leaving maximized or full screen.
  const bounds = maximized || fullScreen ? window.getNormalBounds() : window.getBounds();
  return { ...bounds, maximized, fullScreen };
}

function openPullRequestDeepLink(value: string): boolean {
  const target = parsePullRequestDeepLink(value);

  if (!target) {
    return false;
  }

  const immediateTarget = pullRequestDeepLinkQueue.enqueue(target);
  const windows = BrowserWindow.getAllWindows();

  for (const window of windows) {
    if (immediateTarget) {
      window.webContents.send(PULL_REQUEST_DEEP_LINK_EVENT, immediateTarget);
    }

    if (window.isMinimized()) {
      window.restore();
    }

    window.show();
    window.focus();
  }

  return true;
}

function openPullRequestDeepLinkFromArguments(arguments_: readonly string[]): boolean {
  return arguments_.some(openPullRequestDeepLink);
}

function resolveAppIconPath(): string | undefined {
  const candidatePaths = [
    join(process.resourcesPath, 'icon.png'),
    join(app.getAppPath(), 'build/icon.png'),
    join(process.cwd(), 'build/icon.png')
  ];

  return candidatePaths.find((candidatePath) => existsSync(candidatePath));
}

function isSafeExternalUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, commandLine) => {
    openPullRequestDeepLinkFromArguments(commandLine);
  });

  app.on('open-url', (event, url) => {
    if (openPullRequestDeepLink(url)) {
      event.preventDefault();
    }
  });

  openPullRequestDeepLinkFromArguments(process.argv);
}

app.whenReady().then(() => {
  if (!hasSingleInstanceLock) {
    return;
  }

  app.setName(appDisplayName);
  electronApp.setAppUserModelId('dev.kaldy.git-gud');

  if (app.isPackaged && !app.setAsDefaultProtocolClient(GIT_GUD_PROTOCOL)) {
    console.warn(`Could not register the ${GIT_GUD_PROTOCOL} URL protocol.`);
  }

  const applicationUpdater = createApplicationUpdater();
  installApplicationMenu(
    () => applicationUpdater.checkForUpdates(true),
    applicationUpdater.isSupported,
    applicationUpdater.supportsAutomaticUpdates
  );
  const iconPath = resolveAppIconPath();

  // Packaged macOS apps use the bundle's .icns file. Replacing it with the
  // standalone PNG changes the icon's optical size while the app is running.
  if (is.dev && iconPath && process.platform === 'darwin') {
    app.dock?.setIcon(iconPath);
  }

  setReviewAnalysisWorkerFactory(() => createReviewAnalysisWorker({}));
  stopRepositoryAutoFetch = registerIpcHandlers(repoWatchers, applicationUpdater, is.dev);
  repoWatchers.sync(getWorkspace().tabs);
  void cleanupExpiredPullRequestWorktrees().catch((error: unknown) => {
    console.warn('Could not clean expired pull request worktrees:', error);
  });

  app.on('browser-window-created', (_event, window) => {
    optimizer.watchWindowShortcuts(window);
  });

  createWindow();
  applicationUpdater.start();

  app.on('activate', () => {
    if (!isQuitting && BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  requestQuit();
});

app.on('before-quit', (event) => {
  if (isQuitting) {
    return;
  }

  event.preventDefault();
  requestQuit();
});

function installApplicationMenu(
  checkForUpdates: () => void,
  updaterEnabled: boolean,
  automaticUpdatesEnabled: boolean
): void {
  const template: MenuItemConstructorOptions[] = [
    {
      label: appDisplayName,
      submenu: [
        { role: 'about' },
        {
          label: automaticUpdatesEnabled ? 'Check for Updates…' : 'Download Latest Release…',
          enabled: updaterEnabled,
          click: checkForUpdates
        },
        { type: 'separator' },
        menuCommandItem('Settings…', 'CmdOrCtrl+,', 'open-settings'),
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        {
          label: `Quit ${appDisplayName}`,
          accelerator: 'Command+Q',
          role: 'quit'
        }
      ]
    },
    {
      label: 'File',
      submenu: [
        menuCommandItem('New Tab', 'CmdOrCtrl+T', 'new-tab'),
        menuCommandItem('Open Repository…', 'CmdOrCtrl+O', 'open-repository'),
        menuCommandItem('Reopen Closed Tab', 'CmdOrCtrl+Shift+T', 'reopen-closed-tab'),
        { type: 'separator' },
        menuCommandItem('Close Tab', 'CmdOrCtrl+W', 'close-tab')
      ]
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    {
      // Replaces the default Window menu so Ctrl+W closes a tab rather than the whole window.
      role: 'windowMenu',
      submenu: [
        { role: 'minimize' },
        ...(process.platform === 'darwin' ? [{ role: 'zoom' } as const] : []),
        { type: 'separator' },
        menuCommandItem('Show Previous Tab', 'Ctrl+Shift+Tab', 'previous-tab'),
        menuCommandItem('Show Next Tab', 'Ctrl+Tab', 'next-tab'),
        ...(process.platform === 'darwin' ? [{ type: 'separator' } as const, { role: 'front' } as const] : [])
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function menuCommandItem(label: string, accelerator: string, command: MenuCommand): MenuItemConstructorOptions {
  return {
    label,
    accelerator,
    click: () => {
      const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
      window?.webContents.send(MENU_COMMAND_EVENT, command);
    }
  };
}

function createApplicationUpdater(): ApplicationUpdater {
  const transport: UpdateTransport = {
    setFeedUrl: (url) => autoUpdater.setFeedURL({ url }),
    checkForUpdates: () => autoUpdater.checkForUpdates(),
    onUpdateAvailable: (listener) => {
      autoUpdater.on('update-available', listener);
    },
    onUpdateNotAvailable: (listener) => {
      autoUpdater.on('update-not-available', listener);
    },
    onUpdateDownloaded: (listener) => {
      autoUpdater.on('update-downloaded', (_event, _releaseNotes, releaseName, _releaseDate, updateUrl) =>
        listener(releaseName, updateUrl)
      );
    },
    onError: (listener) => {
      autoUpdater.on('error', listener);
    }
  };

  autoUpdater.on('before-quit-for-update', () => {
    isQuitting = true;
  });

  return new ApplicationUpdater({
    appVersion: app.getVersion(),
    architecture: process.arch,
    isPackaged: app.isPackaged,
    platform: process.platform,
    transport,
    requestInstall: requestUpdateInstall,
    automaticUpdatesEnabled:
      app.isPackaged &&
      process.platform === 'darwin' &&
      hasCompatibleMacOsUpdateSignature(process.execPath),
    openManualDownload: () => {
      void shell.openExternal(updateReleasePageUrl).catch((error: unknown) => {
        console.error('Unable to open the Git Gud release page.', error);
      });
    },
    onStateChange: (state) => {
      for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send('updates:state-changed', state);
      }
    },
    logError: (message, error) => console.error(message, error)
  });
}

function requestQuit(): void {
  if (isQuitting) {
    return;
  }

  isQuitting = true;
  const hardQuitTimer = setTimeout(() => {
    exitWithoutNodeCleanup();
  }, hardQuitTimeoutMs);
  hardQuitTimer.unref();

  void quitAfterCleanup();
}

function requestUpdateInstall(): void {
  if (isQuitting) {
    return;
  }

  isQuitting = true;
  const hardQuitTimer = setTimeout(() => {
    exitWithoutNodeCleanup();
  }, updateInstallHardQuitTimeoutMs);
  hardQuitTimer.unref();

  void quitAfterCleanup(() => {
    try {
      autoUpdater.quitAndInstall();
    } catch (error) {
      console.error('Unable to restart Git Gud for the downloaded update.', error);
      exitWithoutNodeCleanup();
    }
  });
}

async function quitAfterCleanup(afterCleanup: () => void = exitWithoutNodeCleanup): Promise<void> {
  try {
    stopRepositoryAutoFetch();
    flushPendingWorkspaceWrites();
    reviewGuideManager.shutdown();
    shutdownClaudeProcesses();
    await Promise.race([
      gitExecutor.shutdown(quitCleanupTimeoutMs - 250),
      wait(quitCleanupTimeoutMs)
    ]);
  } finally {
    // Closing Chokidar's macOS FSEvents handles can block the main thread.
    // Leave repository watchers for exitWithoutNodeCleanup to discard.
    gitExecutor.terminateActiveProcesses('SIGKILL');

    for (const window of BrowserWindow.getAllWindows()) {
      window.destroy();
    }
  }

  afterCleanup();
}

function wait(delayMs: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, delayMs);
    timer.unref();
  });
}

function exitWithoutNodeCleanup(): void {
  // Electron's normal exit tears down Node handles and can deadlock on macOS FSEvents.
  try {
    process.execve?.('/usr/bin/true', ['/usr/bin/true']);
  } catch {
    // Fall back to an unconditional exit if execve is unavailable or fails.
  }

  process.kill(process.pid, 'SIGKILL');
}
