const { app, BrowserWindow, Tray, Menu, screen, ipcMain, nativeImage, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');
const { WindowTracker } = require('./window-tracker');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

app.commandLine.appendSwitch('disable-renderer-backgrounding');

let mainWindow = null;
let settingsWindow = null;
let tray = null;
let windowTracker = null;
let cursorTimer = null;
let lastCursor = { x: -1, y: -1 };
let lastIgnoreState = true;
let currentStateLabel = 'sit';
let currentStatus = {
  energy: 78,
  hunger: 80,
  mood: 76,
  bond: 55,
  arousal: 18,
  phaseLabel: 'آرام و تماشاگر',
  moodLabel: 'سرحال و مهربان',
};
let lastBondSavedAt = 0;
let escapeRegistered = false;

const CONFIG_PATH = path.join(app.getPath('userData'), 'cat-config.json');

const DEFAULT_CONFIG = {
  scale: 1.0,
  volume: 85,
  sassiness: 50,
  vibeIntervalSec: 90,
  alwaysOnTop: true,
  soundEnabled: true,
  roamMode: 'taskbar',
  paused: false,
  autonomous: true,
  followCursor: true,
  perchOnWindows: true,
  vibeReminder: true,
  openAtLogin: false,
  bond: 55,
};

let config = loadConfig();

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      return { ...DEFAULT_CONFIG, ...JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) };
    }
  } catch (_) {}
  return { ...DEFAULT_CONFIG };
}

function saveConfig() {
  try {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), 'utf8');
  } catch (_) {}
}

function applyLoginItemSetting() {
  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(config.openAtLogin),
      path: process.execPath,
      args: app.isPackaged ? [] : [path.resolve(__dirname, '..')],
    });
  } catch (_) {}
}

// Compute unified multi-monitor desktop bounding box + per-monitor taskbar ledges
function getUnifiedDisplayPayload() {
  const displays = screen.getAllDisplays();
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const d of displays) {
    minX = Math.min(minX, d.bounds.x);
    minY = Math.min(minY, d.bounds.y);
    maxX = Math.max(maxX, d.bounds.x + d.bounds.width);
    maxY = Math.max(maxY, d.bounds.y + d.bounds.height);
  }
  const bounds = { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  const primary = screen.getPrimaryDisplay();

  const monitors = displays.map((d) => ({
    id: d.id,
    primary: d.id === primary.id,
    left: d.workArea.x - bounds.x,
    right: d.workArea.x + d.workArea.width - bounds.x,
    top: d.workArea.y - bounds.y,
    taskbarTop: d.workArea.y + d.workArea.height - bounds.y,
    scaleFactor: d.scaleFactor || 1,
  }));

  return {
    bounds,
    workArea: primary.workArea,
    scaleFactor: primary.scaleFactor || 1,
    taskbarTop: primary.workArea.y + primary.workArea.height - bounds.y,
    workLeft: primary.workArea.x - bounds.x,
    workRight: primary.workArea.x + primary.workArea.width - bounds.x,
    workTop: primary.workArea.y - bounds.y,
    monitors,
    config,
  };
}

function convertWin32Ledges(rawWindows) {
  const payload = getUnifiedDisplayPayload();
  const bounds = payload.bounds;
  const sf = payload.scaleFactor || 1;
  const minTopY = Math.round(165 * config.scale);

  const ledges = [];
  for (const w of rawWindows) {
    const l = Math.max(0, w.l / sf - bounds.x);
    const r = Math.min(bounds.width, w.r / sf - bounds.x);
    const t = w.t / sf - bounds.y;
    const b = w.b / sf - bounds.y;
    if (r - l < 250 || b - t < 110) continue;
    // Ensure window top isn't clipped above the screen edge or flush under taskbar
    const mon = payload.monitors.find((m) => (l + r) * 0.5 >= m.left && (l + r) * 0.5 <= m.right) || payload.monitors[0];
    if (t < mon.top + minTopY || t > mon.taskbarTop - Math.round(75 * config.scale)) continue;
    ledges.push({
      id: w.id,
      l: Math.round(l),
      r: Math.round(r),
      t: Math.round(t),
      b: Math.round(b),
      z: w.z,
      fg: Boolean(w.fg),
    });
  }
  return ledges;
}

function resolveTrackerScript() {
  if (app.isPackaged) {
    const resPath = path.join(process.resourcesPath, 'scripts', 'get_windows.ps1');
    if (fs.existsSync(resPath)) return resPath;
  }
  return path.join(__dirname, '..', 'scripts', 'get_windows.ps1');
}

function createOverlayWindow() {
  const info = getUnifiedDisplayPayload();
  mainWindow = new BrowserWindow({
    x: info.bounds.x,
    y: info.bounds.y,
    width: info.bounds.width,
    height: info.bounds.height,
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    closable: true,
    skipTaskbar: true,
    hasShadow: false,
    focusable: false,
    alwaysOnTop: config.alwaysOnTop,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  mainWindow.setIgnoreMouseEvents(true, { forward: true });
  lastIgnoreState = true;
  if (config.alwaysOnTop) mainWindow.setAlwaysOnTop(true, 'screen-saver');
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  mainWindow.loadFile(path.join(__dirname, 'index.html'));

  const topInterval = setInterval(() => {
    if (!mainWindow || mainWindow.isDestroyed()) { clearInterval(topInterval); return; }
    if (config.alwaysOnTop) mainWindow.setAlwaysOnTop(true, 'screen-saver');
  }, 5000);

  cursorTimer = setInterval(() => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const pt = screen.getCursorScreenPoint();
    const bounds = mainWindow.getBounds();
    const rx = pt.x - bounds.x;
    const ry = pt.y - bounds.y;
    if (rx !== lastCursor.x || ry !== lastCursor.y) {
      lastCursor = { x: rx, y: ry };
      mainWindow.webContents.send('cursor-move', lastCursor);
    }
  }, 26);

  mainWindow.on('closed', () => {
    if (cursorTimer) clearInterval(cursorTimer);
    if (windowTracker) windowTracker.stop();
    mainWindow = null;
  });

  const syncDisplay = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const next = getUnifiedDisplayPayload();
    mainWindow.setBounds(next.bounds);
    mainWindow.webContents.send('display-changed', next);
  };
  screen.on('display-metrics-changed', syncDisplay);
  screen.on('display-added', syncDisplay);
  screen.on('display-removed', syncDisplay);

  const trackerScript = resolveTrackerScript();
  if (fs.existsSync(trackerScript)) {
    windowTracker = new WindowTracker(trackerScript, process.pid, ({ ledges, aiApp, aiFg }) => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      mainWindow.webContents.send('window-ledges', convertWin32Ledges(ledges));
      mainWindow.webContents.send('ai-app-status', { app: aiApp, fg: aiFg });
    });
    windowTracker.start();
  }

  // Escape is registered dynamically only while laser or yarn ball is active.
}

function openSettingsWindow() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }
  settingsWindow = new BrowserWindow({
    width: 452,
    height: 735,
    useContentSize: true,
    resizable: false,
    minimizable: true,
    maximizable: false,
    autoHideMenuBar: true,
    title: 'تنظیمات گربه بریتیش شورت‌هیر',
    icon: path.join(__dirname, '..', 'assets', 'app-icon.ico'),
    backgroundColor: '#141822',
    webPreferences: {
      preload: path.join(__dirname, 'settings-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  settingsWindow.loadFile(path.join(__dirname, 'settings.html'));
  settingsWindow.on('closed', () => { settingsWindow = null; });
}

function sendCmd(type, value) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('cat-command', { type, value });
  }
}

function syncEscapeShortcut(active) {
  if (active && !escapeRegistered) {
    try {
      escapeRegistered = globalShortcut.register('Escape', () => {
        sendCmd('stopToys', null);
        syncEscapeShortcut(false);
      });
    } catch (_) {
      escapeRegistered = false;
    }
  } else if (!active && escapeRegistered) {
    try { globalShortcut.unregister('Escape'); } catch (_) {}
    escapeRegistered = false;
  }
}

function updateConfigPatch(patch) {
  const prevLogin = config.openAtLogin;
  config = { ...config, ...patch };
  saveConfig();
  if (patch.alwaysOnTop !== undefined && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setAlwaysOnTop(config.alwaysOnTop, config.alwaysOnTop ? 'screen-saver' : 'normal');
  }
  if (patch.openAtLogin !== undefined && patch.openAtLogin !== prevLogin) {
    applyLoginItemSetting();
  }
  sendCmd('setConfig', config);
  refreshTrayMenu();
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send('settings-config', config);
  }
}

const STATE_LABELS = {
  idle: 'ایستاده',
  walk: 'در حال راه رفتن',
  run: 'در حال دویدن',
  stretch: 'کش‌وقوس',
  sit: 'نشسته',
  groom: 'لیس زدن پنجه',
  yawn: 'خمیازه کشیدن',
  loaf: 'استراحت (لم‌داده)',
  sleep: 'خوابیده',
  sleep_curled: 'خواب جمع‌شده',
  sniff: 'بو کشیدن',
  eat: 'در حال غذا خوردن',
  pounce: 'شکار و پرش بازیگوش',
  belly: 'غلت روی شکم',
  jump: 'در حال پرش روی پنجره',
  pet: 'در حال ناز شدن (خُرخُر)',
  swat: 'عصبی! پنجه زدن',
  play_tap: 'بازی آرام با پنجه',
  picked: 'بلند شده',
};

function buildContextMenu() {
  const forceAction = (state) => sendCmd('setState', state);
  return Menu.buildFromTemplate([
    { label: `بریتیش شورت‌هیر • ${STATE_LABELS[currentStateLabel] || ''} (${currentStatus.phaseLabel || 'آرام'})`, enabled: false },
    { label: `انرژی: ${currentStatus.energy}% | سیری: ${currentStatus.hunger ?? 80}% | صمیمیت: ${currentStatus.bond}%`, enabled: false },
    { type: 'separator' },
    { label: 'غذا بده (کاسه غذا)', click: () => sendCmd('feed', null) },
    { label: 'لیزر قرمز (روشن / خاموش)', click: () => sendCmd('toggleLaser', null) },
    { label: 'توپ کاموایی (بنداز / بردار)', click: () => sendCmd('toggleBall', null) },
    { label: 'تنظیمات و وضعیت...', click: () => openSettingsWindow() },
    { type: 'separator' },
    {
      label: 'رفتارها و بازی',
      submenu: [
        { label: 'راه برو', click: () => forceAction('walk') },
        { label: 'بدو', click: () => forceAction('run') },
        { label: 'زومیز! (کش‌وقوس و دویدن شاد)', click: () => sendCmd('zoomies', null) },
        { label: 'شکار و پرش بازیگوش', click: () => forceAction('pounce') },
        { label: 'بپر روی پنجره باز', click: () => sendCmd('jumpWindow', null) },
        { label: 'بو کشیدن زمین', click: () => forceAction('sniff') },
        { label: 'غلت روی شکم (دام شکم!)', click: () => forceAction('belly') },
        { type: 'separator' },
        { label: 'بایست', click: () => forceAction('idle') },
        { label: 'کش‌وقوس بده', click: () => forceAction('stretch') },
        { label: 'بشین', click: () => forceAction('sit') },
        { label: 'پنجه لیس بزن', click: () => forceAction('groom') },
        { label: 'خمیازه بکش', click: () => forceAction('yawn') },
        { label: 'استراحت لم‌داده', click: () => forceAction('loaf') },
        { label: 'بخواب (جمع‌شده)', click: () => forceAction('sleep_curled') },
        { type: 'separator' },
        { label: 'نازش کن (خُرخُر)', click: () => forceAction('pet') },
        { label: 'عصبیش کن (پنجه بزن!)', click: () => forceAction('swat') },
        { label: 'بگو وایب کدینگ کافیه!', click: () => sendCmd('vibePlea', null) },
      ],
    },
    {
      label: 'اندازه گربه',
      submenu: [
        { label: 'کوچک', type: 'radio', checked: Math.abs(config.scale - 0.72) < 0.05, click: () => updateConfigPatch({ scale: 0.72 }) },
        { label: 'متوسط (پیشنهادی)', type: 'radio', checked: Math.abs(config.scale - 1.0) < 0.05, click: () => updateConfigPatch({ scale: 1.0 }) },
        { label: 'بزرگ', type: 'radio', checked: Math.abs(config.scale - 1.32) < 0.05, click: () => updateConfigPatch({ scale: 1.32 }) },
        { label: 'خیلی بزرگ', type: 'radio', checked: Math.abs(config.scale - 1.68) < 0.05, click: () => updateConfigPatch({ scale: 1.68 }) },
      ],
    },
    { type: 'separator' },
    { label: 'هوش مصنوعی خودکار', type: 'checkbox', checked: config.autonomous, click: (i) => updateConfigPatch({ autonomous: i.checked }) },
    { label: 'تذکر وایب کدینگ (Antigravity / Claude / Codex)', type: 'checkbox', checked: config.vibeReminder, click: (i) => updateConfigPatch({ vibeReminder: i.checked }) },
    { label: 'پریدن و نشستن روی پنجره‌های باز', type: 'checkbox', checked: config.perchOnWindows, click: (i) => updateConfigPatch({ perchOnWindows: i.checked }) },
    { label: 'دنبال کردن کنجکاو ماوس', type: 'checkbox', checked: config.followCursor, click: (i) => updateConfigPatch({ followCursor: i.checked }) },
    { label: 'همیشه روی همه پنجره‌ها', type: 'checkbox', checked: config.alwaysOnTop, click: (i) => updateConfigPatch({ alwaysOnTop: i.checked }) },
    { label: 'صدای واقعی گربه', type: 'checkbox', checked: config.soundEnabled, click: (i) => updateConfigPatch({ soundEnabled: i.checked }) },
    { label: 'اجرای خودکار همراه با ویندوز', type: 'checkbox', checked: config.openAtLogin, click: (i) => updateConfigPatch({ openAtLogin: i.checked }) },
    { type: 'separator' },
    { label: config.paused ? 'ادامه حرکت' : 'توقف موقت', click: () => updateConfigPatch({ paused: !config.paused }) },
    { label: 'آوردن به مرکز صفحه', click: () => sendCmd('center', null) },
    { type: 'separator' },
    { label: 'خروج', click: () => app.quit() },
  ]);
}

function refreshTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(buildContextMenu());
}

function createTray() {
  const iconPath = path.join(__dirname, '..', 'assets', 'tray-icon.png');
  let icon = nativeImage.createEmpty();
  if (fs.existsSync(iconPath)) {
    icon = nativeImage.createFromPath(iconPath).resize({ width: 32, height: 32 });
  }
  tray = new Tray(icon);
  tray.setToolTip('گربه بریتیش شورت‌هیر دسکتاپ');
  refreshTrayMenu();
  tray.on('double-click', () => openSettingsWindow());
}

ipcMain.handle('get-display-info', () => getUnifiedDisplayPayload());
ipcMain.handle('settings-get-state', () => ({ config, status: currentStatus }));

ipcMain.on('settings-update-config', (_e, patch) => updateConfigPatch(patch));
ipcMain.on('settings-action', (_e, action) => {
  if (action === 'feed') sendCmd('feed', null);
  else if (action === 'laser') sendCmd('toggleLaser', null);
  else if (action === 'yarnBall') sendCmd('toggleBall', null);
  else if (action === 'zoomies') sendCmd('zoomies', null);
  else if (action === 'jumpWindow') sendCmd('jumpWindow', null);
  else if (action === 'vibePlea') sendCmd('vibePlea', null);
});

ipcMain.on('set-ignore-mouse', (_event, ignore) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const shouldIgnore = Boolean(ignore);
  if (shouldIgnore === lastIgnoreState) return;
  lastIgnoreState = shouldIgnore;
  mainWindow.setIgnoreMouseEvents(shouldIgnore, shouldIgnore ? { forward: true } : undefined);
});

ipcMain.on('open-context-menu', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  buildContextMenu().popup({ window: mainWindow });
});

ipcMain.on('cat-state-changed', (_event, state) => {
  currentStateLabel = state;
  refreshTrayMenu();
});

ipcMain.on('set-toys-active', (_event, active) => {
  syncEscapeShortcut(Boolean(active));
});

ipcMain.on('cat-status-update', (_event, status) => {
  if (!status) return;
  currentStatus = status;
  if (status.state) currentStateLabel = status.state;
  if (typeof status.bond === 'number') {
    const now = Date.now();
    if (Math.abs(status.bond - config.bond) >= 2 && now - lastBondSavedAt > 15000) {
      config.bond = Math.round(status.bond);
      saveConfig();
      lastBondSavedAt = now;
    }
  }
  if (tray) {
    tray.setToolTip(
      `بریتیش شورت‌هیر • ${STATE_LABELS[currentStateLabel] || ''} (${status.phaseLabel || ''})\nانرژی: ${status.energy}% | سیری: ${status.hunger ?? 80}% | صمیمیت: ${status.bond}%`
    );
  }
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send('settings-status', status);
  }
});

app.on('before-quit', () => {
  if (windowTracker) windowTracker.stop();
  globalShortcut.unregisterAll();
});

app.whenReady().then(() => {
  createOverlayWindow();
  createTray();
});

app.on('window-all-closed', () => {
  // Keep running in tray if only settings window was closed!
  if (!mainWindow || mainWindow.isDestroyed()) app.quit();
});
