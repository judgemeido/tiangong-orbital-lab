const { app, BrowserWindow, Menu, protocol } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');

const DIST_DIR = path.join(__dirname, '..', 'dist');
const APP_SCHEME = 'app';
const APP_HOST = 'tiangong';
const IS_SMOKE_TEST = process.argv.includes('--smoke-test');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

// Register custom standard/secure scheme so ES modules, dynamic imports, and persistent
// localStorage work cleanly inside a single-file portable Electron executable.
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

function createMainWindow() {
  Menu.setApplicationMenu(null);

  const win = new BrowserWindow({
    title: '天宫·轨道实验室 | TIANGONG ORBITAL LAB',
    width: 1366,
    height: 768,
    minWidth: 1024,
    minHeight: 660,
    center: true,
    backgroundColor: '#030711',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  win.once('ready-to-show', () => {
    if (!IS_SMOKE_TEST) {
      win.show();
    }
  });

  if (IS_SMOKE_TEST) {
    const errors = [];
    win.webContents.on('console-message', (_e, level, msg) => {
      if (level >= 2) errors.push(msg);
    });
    win.webContents.on('did-fail-load', (_e, code, desc) => {
      console.error(`SMOKE_FAIL load ${code} ${desc}`);
      app.exit(1);
    });
    win.webContents.once('did-finish-load', async () => {
      try {
        await new Promise((r) => setTimeout(r, 800));
        const info = await win.webContents.executeJavaScript(`(() => {
          const c = document.querySelector('canvas');
          return {
            title: document.title,
            dpr: window.devicePixelRatio,
            canvasW: c?.width || 0,
            canvasH: c?.height || 0,
            cssW: c?.clientWidth || 0,
            cssH: c?.clientHeight || 0,
            perfText: document.querySelector('.dock-perf-btn')?.textContent?.trim(),
            hasPerfLow: document.documentElement.classList.contains('perf-low'),
            pinCount: document.querySelectorAll('.hub-pin').length,
            cardCount: document.querySelectorAll('.hub-card').length,
          };
        })()`);
        console.log('SMOKE_OK ' + JSON.stringify({ ...info, errors }));
        app.exit(errors.length > 0 ? 1 : 0);
      } catch (err) {
        console.error('SMOKE_FAIL', err);
        app.exit(1);
      }
    });
  }

  // Allow F11 fullscreen toggle
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    }
  });

  win.loadURL(`${APP_SCHEME}://${APP_HOST}/index.html`);
}

app.whenReady().then(() => {
  protocol.handle(APP_SCHEME, async (request) => {
    try {
      const url = new URL(request.url);
      let relPath = decodeURIComponent(url.pathname);
      if (!relPath || relPath === '/') {
        relPath = '/index.html';
      }
      const targetPath = path.normalize(path.join(DIST_DIR, relPath));
      if (!targetPath.startsWith(DIST_DIR)) {
        return new Response('Forbidden', { status: 403 });
      }
      const data = await fs.readFile(targetPath);
      const ext = path.extname(targetPath).toLowerCase();
      const headers = {
        'content-type': MIME_TYPES[ext] || 'application/octet-stream',
        'cache-control': 'public, max-age=31536000',
      };
      if (ext === '.html') {
        headers['content-security-policy'] =
          "default-src 'self' app:; script-src 'self' app:; style-src 'self' 'unsafe-inline' app:; img-src 'self' data: blob: app:; media-src 'self' data: blob: app:; font-src 'self' data: app:;";
      }
      return new Response(data, {
        status: 200,
        headers,
      });
    } catch {
      return new Response('Not Found', { status: 404 });
    }
  });

  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
