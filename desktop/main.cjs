'use strict';

/**
 * Electron entry point for the Upright desktop build.
 *
 * The renderer is the same static site that ships to the web (`dist/`). It is served
 * from a loopback HTTP server so that `getUserMedia`, notifications and the Document
 * Picture-in-Picture API behave exactly as they do on https://upright.linkly.ai —
 * `file://` and custom schemes do not get a trustworthy origin.
 */

const { app, BrowserWindow, Menu, dialog, screen, session, shell } = require('electron');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const APP_ID = 'ai.linkly.upright';
const DEV_URL = process.env.UPRIGHT_DEV_URL || '';
const SMOKE_TEST = process.env.UPRIGHT_SMOKE_TEST === '1';

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

/** Static server for the packaged renderer; closed together with the last window. */
let server = null;

const MIME_TYPES = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.ico', 'image/x-icon'],
  ['.jpeg', 'image/jpeg'],
  ['.jpg', 'image/jpeg'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.task', 'application/octet-stream'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.wasm', 'application/wasm'],
  ['.woff2', 'font/woff2'],
  ['.xml', 'application/xml; charset=utf-8'],
]);

/** Serves `root` on 127.0.0.1 with an ephemeral port. Only GET and HEAD are allowed. */
function createStaticServer(root) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((request, response) => {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        response.writeHead(405, { Allow: 'GET, HEAD' }).end();
        return;
      }

      let pathname;
      try {
        pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname);
      } catch {
        response.writeHead(400).end('Bad request');
        return;
      }

      const file = path.join(root, pathname === '/' ? 'index.html' : pathname.slice(1));
      if (file !== root && !file.startsWith(root + path.sep)) {
        response.writeHead(403).end('Forbidden');
        return;
      }

      fs.stat(file, (error, stats) => {
        if (error || !stats.isFile()) {
          response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
          return;
        }

        const extension = path.extname(file).toLowerCase();
        // index.html and the runtime config point at content-hashed assets; the rest
        // is safe to cache for the lifetime of the session.
        const cacheable = extension !== '.html' && path.basename(file) !== 'config.js';
        response.writeHead(200, {
          'Content-Type': MIME_TYPES.get(extension) || 'application/octet-stream',
          'Cache-Control': cacheable ? 'public, max-age=3600' : 'no-cache',
          'X-Content-Type-Options': 'nosniff',
        });
        if (request.method === 'HEAD') {
          response.end();
          return;
        }
        fs.createReadStream(file)
          .on('error', () => response.destroy())
          .pipe(response);
      });
    });

    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}/` });
    });
  });
}

function isAppUrl(target) {
  const url = String(target || '');
  if (DEV_URL) return url.startsWith(DEV_URL);
  return /^http:\/\/127\.0\.0\.1:\d+\//.test(url);
}

/**
 * The web build asks the browser for camera and notification permission. Electron has
 * no permission UI, so grant exactly what the app needs and deny everything else.
 */
function configurePermissions() {
  const ses = session.defaultSession;
  const granted = new Set(['media', 'notifications', 'fullscreen', 'clipboard-sanitized-write']);

  ses.setPermissionRequestHandler((webContents, permission, callback) => {
    if (!isAppUrl(webContents?.getURL()) || !granted.has(permission)) {
      callback(false);
      return;
    }
    callback(true);
  });

  ses.setPermissionCheckHandler((webContents, permission) => {
    return isAppUrl(webContents?.getURL()) && granted.has(permission);
  });
}

function windowStateFile() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function restoreWindowState() {
  const fallback = { width: 1280, height: 860 };
  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(windowStateFile(), 'utf8'));
  } catch {
    return fallback;
  }

  const width = Number(saved.width);
  const height = Number(saved.height);
  if (!Number.isFinite(width) || !Number.isFinite(height)) return fallback;

  const state = {
    width: Math.max(960, Math.round(width)),
    height: Math.max(640, Math.round(height)),
  };

  const x = Number(saved.x);
  const y = Number(saved.y);
  if (Number.isFinite(x) && Number.isFinite(y)) {
    const bounds = { x, y, width: state.width, height: state.height };
    const area = screen.getDisplayMatching(bounds).workArea;
    // Only reuse the position while a useful part of the title bar stays on screen,
    // so unplugging a monitor cannot strand the window off-desktop.
    if (
      x + 240 > area.x &&
      x < area.x + area.width - 120 &&
      y + 80 > area.y &&
      y < area.y + area.height - 80
    ) {
      state.x = Math.round(x);
      state.y = Math.round(y);
    }
  }

  if (saved.maximized === true) state.maximized = true;
  return state;
}

function saveWindowState(win) {
  try {
    const bounds = win.getNormalBounds();
    fs.writeFileSync(
      windowStateFile(),
      JSON.stringify({ ...bounds, maximized: win.isMaximized() }),
    );
  } catch {
    // Losing the remembered position is not worth failing shutdown over.
  }
}

function openExternal(target) {
  if (/^https?:\/\//i.test(target || '')) void shell.openExternal(target);
}

async function createWindow(appUrl) {
  const state = restoreWindowState();
  const win = new BrowserWindow({
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: '#fffbf9',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'icon.png'),
    title: 'Upright',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      // The posture loop relies on timers; never throttle them when the window is hidden.
      backgroundThrottling: false,
    },
  });

  if (state.maximized) win.maximize();

  win.once('ready-to-show', () => win.show());

  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) {
      event.preventDefault();
      openExternal(url);
    }
  });

  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F12') {
      win.webContents.toggleDevTools();
      event.preventDefault();
    }
    if (!app.isPackaged && (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r'))) {
      win.webContents.reload();
      event.preventDefault();
    }
  });

  win.webContents.on('did-fail-load', (_event, code, description, url) => {
    console.error(`[upright] failed to load ${url}: ${code} ${description}`);
    if (SMOKE_TEST) app.exit(1);
  });

  win.webContents.on('render-process-gone', (_event, details) => {
    console.error(`[upright] renderer gone: ${details.reason}`);
    if (SMOKE_TEST) app.exit(1);
  });

  win.on('close', () => saveWindowState(win));
  win.on('closed', () => {
    if (server) server.close();
  });

  try {
    await win.loadURL(appUrl);
  } catch (error) {
    console.error(`[upright] failed to load ${appUrl}:`, error);
    if (SMOKE_TEST) {
      app.exit(1);
      return win;
    }
    dialog.showErrorBox('Upright could not start', `The app files could not be loaded.\n\n${error}`);
    win.show();
    return win;
  }

  if (SMOKE_TEST) {
    try {
      const checks = await win.webContents.executeJavaScript(`(async () => {
        const files = ['/config.js', '/models/face_landmarker.task', '/models/pose_landmarker_lite.task', '/wasm/vision_wasm_internal.wasm'];
        const statuses = {};
        for (const file of files) {
          const response = await fetch(file);
          statuses[file] = response.status;
        }
        return { title: document.title, configured: Boolean(window.__UPRIGHT_CONFIG__), statuses };
      })()`);
      const ok = checks.statuses && Object.values(checks.statuses).every((status) => status === 200);
      console.log(`[upright] smoke test: ${JSON.stringify(checks)}`);
      console.log(`[upright] smoke test ${ok ? 'passed' : 'failed'}`);
      setTimeout(() => app.exit(ok ? 0 : 1), 250);
    } catch (error) {
      console.error('[upright] smoke test failed:', error);
      app.exit(1);
    }
  }

  return win;
}

// Only one copy may hold the camera; a second launch focuses the existing window.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let mainWindow = null;

  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    app.setAppUserModelId(APP_ID);
    Menu.setApplicationMenu(null);
    configurePermissions();

    let appUrl = DEV_URL;
    if (!appUrl) {
      ({ server, url: appUrl } = await createStaticServer(DIST));
      console.log(`[upright] serving ${DIST} at ${appUrl}`);
    } else {
      console.log(`[upright] loading dev server ${appUrl}`);
    }

    mainWindow = await createWindow(appUrl);
    app.on('activate', async () => {
      if (BrowserWindow.getAllWindows().length === 0) mainWindow = await createWindow(appUrl);
    });
  }).catch((error) => {
    console.error('[upright] failed to start:', error);
    app.exit(1);
  });

  app.on('window-all-closed', () => {
    server?.close();
    if (process.platform !== 'darwin') app.quit();
  });
}
