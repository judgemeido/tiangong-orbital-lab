const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');

let splashWindow;
let appWindow;
let progressTimer;
let progress = 8;

function updateProgress(value, message) {
  progress = Math.max(progress, Math.min(value, 100));
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.webContents.send('startup-progress', { progress, message });
  }
}

function createSplash() {
  splashWindow = new BrowserWindow({
    width: 560,
    height: 320,
    frame: false,
    resizable: false,
    center: true,
    alwaysOnTop: true,
    show: false,
    backgroundColor: '#071019',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  splashWindow.loadFile(path.join(__dirname, 'splash.html'));
  splashWindow.once('ready-to-show', () => splashWindow.show());
}

function createAppWindow() {
  appWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    backgroundColor: '#070b10',
    title: '天宫·轨道实验室',
    icon: path.join(__dirname, 'app-icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  appWindow.webContents.on('did-start-loading', () => updateProgress(28, '正在载入轨道实验室…'));
  appWindow.webContents.on('dom-ready', () => updateProgress(72, '正在初始化舱段与交互系统…'));
  appWindow.once('ready-to-show', () => {
    clearInterval(progressTimer);
    updateProgress(100, '准备就绪');
    setTimeout(() => {
      if (!appWindow || appWindow.isDestroyed()) return;
      appWindow.show();
      if (splashWindow && !splashWindow.isDestroyed()) splashWindow.close();
    }, 450);
  });
  appWindow.webContents.on('did-fail-load', (_event, code, description) => {
    updateProgress(100, `载入失败：${description} (${code})`);
  });
  appWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));

  progressTimer = setInterval(() => {
    if (progress < 88) updateProgress(progress + (progress < 45 ? 4 : 1), '正在准备应用资源…');
  }, 320);
}

app.whenReady().then(() => {
  createSplash();
  createAppWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createSplash();
      createAppWindow();
    }
  });
});

app.on('window-all-closed', () => {
  clearInterval(progressTimer);
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.on('renderer-ready', () => updateProgress(94, '完成最后检查…'));
