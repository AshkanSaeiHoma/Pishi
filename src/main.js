const { app, BrowserWindow, Tray, Menu, screen, ipcMain, nativeImage, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');
const { WindowTracker } = require('./window-tracker');
const {
  STOP_TOYS_SHORTCUT,
  CONFIG_BOUNDS,
  DEFAULT_CONFIG,
  STATE_LABELS,
} = require('./constants');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

app.commandLine.appendSwitch('disable-renderer-backgrounding');

let windowTracker = null;
let cursorTimer = null;
let cursorPollMs = 0;
let topInterval = null;
let saveConfigTimer = null;
let trayRefreshTimer = null;
let cachedDisplayPayload = null;
let lastToolTip = '';
let toysActive = false;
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
  laserActive: false,
  ballActive: false,
  paused: false,
};
let lastBondSavedAt = 0;
let escapeRegistered = false;

const CONFIG_PATH = path.join(app.getPath('userData'), 'cat-config.json');

function clampNumber(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function sanitizeConfigPatch(patch) {
  if (!patch || typeof patch !== 'object') return {};
  const clean = {};
  const setNum = (key, transform = Math.round) => {
    if (!(key in patch)) return;
    const { min, max } = CONFIG_BOUNDS[key];
    const num = Number(patch[key]);
    if (!Number.isFinite(num)) return;
    clean[key] = transform(Math.max(min, Math.min(max, num)));
  };
  setNum('scale', (v) => Math.round(v * 100) / 100);
  setNum('volume');
  setNum('sassiness');
  setNum('vibeIntervalSec');
  setNum('bond');
  for (const key of ['alwaysOnTop', 'soundEnabled', 'paused', 'autonomous', 'followCursor', 'perchOnWindows', 'vibeReminder', 'openAtLogin']) {
    if (key in patch) clean[key] = Boolean(patch[key]);
  }
  return clean;
}

function hardenWindow(win) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });
}

let config = loadConfig();

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
      return { ...DEFAULT_CONFIG, ...sanitizeConfigPatch(parsed) };
    }
  } catch (_) {}
  return { ...DEFAULT_CONFIG };
}

function writeConfigAtomic() {
  const tmpPath = `${CONFIG_PATH}.tmp`;
  try {
    fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
    fs.writeFileSync(tmpPath, JSON.stringify(config, null, 2), 'utf8');
    fs.renameSync(tmpPath, CONFIG_PATH);
  } catch (_) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch (_) {}
  }
}

function scheduleSaveConfig(immediate = false) {
  if (saveConfigTimer) {
    clearTimeout(saveConfigTimer);
    saveConfigTimer = null;
  }
  if (immediate) {
    writeConfigAtomic();
    return;
  }
  saveConfigTimer = setTimeout(() => {
    saveConfigTimer = null;
    writeConfigAtomic();
  }, 250);
}

function getLoginItemOptions() {
  const exePath = app.isPackaged
    ? (process.env.PORTABLE_EXECUTABLE_FILE || process.execPath)
    : process.execPath;
  return {
    path: exePath,
    args: app.isPackaged ? [] : [path.resolve(__dirname, '..')],
  };
}

function syncLoginItemFromOS() {
  try {
    const osState = Boolean(app.getLoginItemSettings(getLoginItemOptions()).openAtLogin);
    if (osState !== config.openAtLogin) {
      config.openAtLogin = osState;
      scheduleSaveConfig();
    }
  } catch (_) {}
}

function applyLoginItemSetting() {
  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(config.openAtLogin),
      ...getLoginItemOptions(),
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

function refreshDisplayPayload() {
  cachedDisplayPayload = getUnifiedDisplayPayload();
  return cachedDisplayPayload;
}

function getDisplayPayload() {
  const payload = cachedDisplayPayload || refreshDisplayPayload();
  return { ...payload, config };
}

function convertWin32Ledges(rawWindows) {
  const payload = cachedDisplayPayload || refreshDisplayPayload();
  const bounds = payload.bounds;
  const minTopY = Math.round(165 * config.scale);

  const ledges = [];
  for (const w of rawWindows) {
    const rawW = w.r - w.l;
    const rawH = w.b - w.t;
    if (rawW <= 0 || rawH <= 0) continue;

    let dl = w.l;
    let dt = w.t;
    let dr = w.r;
    let db = w.b;
    if (typeof screen.screenToDipRect === 'function') {
      const dip = screen.screenToDipRect(null, { x: w.l, y: w.t, width: rawW, height: rawH });
      dl = dip.x;
      dt = dip.y;
      dr = dip.x + dip.width;
      db = dip.y + dip.height;
    } else {
      const sf = payload.scaleFactor || 1;
      dl = w.l / sf;
      dt = w.t / sf;
      dr = w.r / sf;
      db = w.b / sf;
    }

    const l = Math.max(0, dl - bounds.x);
    const r = Math.min(bounds.width, dr - bounds.x);
    const t = dt - bounds.y;
    const b = db - bounds.y;
    if (r - l < 250 || b - t < 110) continue;

    // Ensure window top isn't clipped above the screen edge or flush under taskbar
    const cx = (l + r) * 0.5;
    const cy = (t + b) * 0.5;
    const mon =
      payload.monitors.find((m) => cx >= m.left && cx <= m.right && cy >= m.top && cy <= m.taskbarTop) ||
      payload.monitors.find((m) => cx >= m.left && cx <= m.right) ||
      payload.monitors[0];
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

function getDesiredCursorPollMs() {
  if (config.paused) return 180;
  if (!toysActive && (currentStateLabel === 'sleep_curled' || currentStateLabel === 'sleep')) return 120;
  return 26;
}

function syncCursorPollInterval() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const nextMs = getDesiredCursorPollMs();
  if (cursorTimer && nextMs === cursorPollMs) return;
  if (cursorTimer) clearInterval(cursorTimer);
  cursorPollMs = nextMs;
  cursorTimer = setInterval(() => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const pt = screen.getCursorScreenPoint();
    const bounds = (cachedDisplayPayload || refreshDisplayPayload()).bounds;
    const rx = pt.x - bounds.x;
    const ry = pt.y - bounds.y;
    if (rx !== lastCursor.x || ry !== lastCursor.y) {
      lastCursor = { x: rx, y: ry };
      mainWindow.webContents.send('cursor-move', lastCursor);
    }
  }, cursorPollMs);
}

function updateTrackerLifecycle() {
  const needed = Boolean(config.perchOnWindows || config.vibeReminder);
  if (!needed) {
    if (windowTracker) {
      windowTracker.stop();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('window-ledges', []);
        mainWindow.webContents.send('ai-app-status', { app: null, fg: false });
      }
    }
    return;
  }
  if (!windowTracker) {
    const trackerScript = resolveTrackerScript();
    if (!fs.existsSync(trackerScript)) return;
    windowTracker = new WindowTracker(trackerScript, process.pid, ({ ledges, aiApp, aiFg }) => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      mainWindow.webContents.send('window-ledges', convertWin32Ledges(ledges));
      mainWindow.webContents.send('ai-app-status', { app: aiApp, fg: aiFg });
    }, 750);
  }
  windowTracker.start();
}

function createOverlayWindow() {
  const info = refreshDisplayPayload();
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

  hardenWindow(mainWindow);
  mainWindow.setIgnoreMouseEvents(true, { forward: true });
  lastIgnoreState = true;
  if (config.alwaysOnTop) mainWindow.setAlwaysOnTop(true, 'screen-saver');
  mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  mainWindow.loadFile(path.join(__dirname, 'index.html'));

  topInterval = setInterval(() => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      clearInterval(topInterval);
      topInterval = null;
      return;
    }
    if (config.alwaysOnTop) mainWindow.setAlwaysOnTop(true, 'screen-saver');
  }, 5000);

  syncCursorPollInterval();

  const syncDisplay = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const next = refreshDisplayPayload();
    mainWindow.setBounds(next.bounds);
    mainWindow.webContents.send('display-changed', { ...next, config });
  };
  screen.on('display-metrics-changed', syncDisplay);
  screen.on('display-added', syncDisplay);
  screen.on('display-removed', syncDisplay);

  mainWindow.on('closed', () => {
    if (topInterval) { clearInterval(topInterval); topInterval = null; }
    if (cursorTimer) { clearInterval(cursorTimer); cursorTimer = null; cursorPollMs = 0; }
    if (windowTracker) windowTracker.stop();
    screen.removeListener('display-metrics-changed', syncDisplay);
    screen.removeListener('display-added', syncDisplay);
    screen.removeListener('display-removed', syncDisplay);
    mainWindow = null;
  });

  updateTrackerLifecycle();

  // Stop-toys hotkey (Ctrl+Alt+X) is registered dynamically only while laser or yarn ball is active,
  // avoiding hijacking global Escape across IDEs, editors, and dialogs.
}

function openSettingsWindow() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }
  const primaryWorkArea = screen.getPrimaryDisplay().workArea;
  const targetHeight = Math.max(520, Math.min(720, primaryWorkArea.height - 48));
  settingsWindow = new BrowserWindow({
    width: 458,
    height: targetHeight,
    minWidth: 420,
    minHeight: 520,
    useContentSize: true,
    resizable: true,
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
  hardenWindow(settingsWindow);
  settingsWindow.loadFile(path.join(__dirname, 'settings.html'));
  settingsWindow.on('closed', () => { settingsWindow = null; });
}

function sendCmd(type, value) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('cat-command', { type, value });
  }
}

function syncEscapeShortcut(active) {
  toysActive = Boolean(active);
  syncCursorPollInterval();
  if (toysActive && !escapeRegistered) {
    try {
      escapeRegistered = globalShortcut.register(STOP_TOYS_SHORTCUT, () => {
        sendCmd('stopToys', null);
        syncEscapeShortcut(false);
      });
    } catch (_) {
      escapeRegistered = false;
    }
  } else if (!toysActive && escapeRegistered) {
    try { globalShortcut.unregister(STOP_TOYS_SHORTCUT); } catch (_) {}
    escapeRegistered = false;
  }
}

function scheduleTrayRefresh() {
  if (trayRefreshTimer) return;
  trayRefreshTimer = setTimeout(() => {
    trayRefreshTimer = null;
    refreshTrayMenu();
  }, 120);
}

function updateConfigPatch(patch, sender = null) {
  const clean = sanitizeConfigPatch(patch);
  if (Object.keys(clean).length === 0) return;
  const prevLogin = config.openAtLogin;
  const prevTop = config.alwaysOnTop;
  const prevTrackerNeeded = Boolean(config.perchOnWindows || config.vibeReminder);
  config = { ...config, ...clean };
  scheduleSaveConfig();
  if (clean.alwaysOnTop !== undefined && clean.alwaysOnTop !== prevTop && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setAlwaysOnTop(config.alwaysOnTop, config.alwaysOnTop ? 'screen-saver' : 'normal');
  }
  if (clean.openAtLogin !== undefined && clean.openAtLogin !== prevLogin) {
    applyLoginItemSetting();
  }
  if (Boolean(config.perchOnWindows || config.vibeReminder) !== prevTrackerNeeded) {
    updateTrackerLifecycle();
  }
  if (clean.paused !== undefined) syncCursorPollInterval();
  sendCmd('setConfig', config);
  scheduleTrayRefresh();
  if (settingsWindow && !settingsWindow.isDestroyed() && settingsWindow.webContents !== sender) {
    settingsWindow.webContents.send('settings-config', config);
  }
}

function buildContextMenu() {
  const forceAction = (state) => sendCmd('setState', state);
  return Menu.buildFromTemplate([
    { label: `بریتیش شورت‌هیر • ${STATE_LABELS[currentStateLabel] || ''} (${currentStatus.phaseLabel || 'آرام'})`, enabled: false },
    { label: `انرژی: ${currentStatus.energy}% | سیری: ${currentStatus.hunger ?? 80}% | صمیمیت: ${currentStatus.bond}%`, enabled: false },
    { type: 'separator' },
    { label: 'غذا بده (کاسه غذا)', click: () => sendCmd('feed', null) },
    { label: 'لیزر قرمز', type: 'checkbox', checked: Boolean(currentStatus.laserActive), click: () => sendCmd('toggleLaser', null) },
    { label: 'توپ کاموایی', type: 'checkbox', checked: Boolean(currentStatus.ballActive), click: () => sendCmd('toggleBall', null) },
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

ipcMain.handle('get-display-info', () => getDisplayPayload());
ipcMain.handle('settings-get-state', () => ({ config, status: currentStatus }));

ipcMain.on('settings-update-config', (e, patch) => updateConfigPatch(patch, e.sender));
ipcMain.on('settings-action', (_e, action) => {
  if (action === 'feed') sendCmd('feed', null);
  else if (action === 'laser') sendCmd('toggleLaser', null);
  else if (action === 'yarnBall') sendCmd('toggleBall', null);
  else if (action === 'zoomies') sendCmd('zoomies', null);
  else if (action === 'jumpWindow') sendCmd('jumpWindow', null);
  else if (action === 'vibePlea') sendCmd('vibePlea', null);
  else if (action === 'pauseToggle') updateConfigPatch({ paused: !config.paused });
  else if (action === 'center') sendCmd('center', null);
  else if (action === 'resetDefaults') {
    const { bond: _keepBond, ...prefs } = DEFAULT_CONFIG;
    updateConfigPatch(prefs);
  }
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
  if (state === currentStateLabel) return;
  currentStateLabel = state;
  syncCursorPollInterval();
  scheduleTrayRefresh();
});

ipcMain.on('set-toys-active', (_event, active) => {
  syncEscapeShortcut(Boolean(active));
});

ipcMain.on('cat-status-update', (_event, status) => {
  if (!status) return;
  const toysChanged =
    Boolean(status.laserActive) !== Boolean(currentStatus.laserActive) ||
    Boolean(status.ballActive) !== Boolean(currentStatus.ballActive);
  currentStatus = status;
  if (status.state && status.state !== currentStateLabel) {
    currentStateLabel = status.state;
    syncCursorPollInterval();
  }
  if (toysChanged) scheduleTrayRefresh();
  if (typeof status.bond === 'number') {
    const now = Date.now();
    const clampedBond = Math.round(clampNumber(status.bond, 10, 100, config.bond));
    if (Math.abs(clampedBond - config.bond) >= 2 && now - lastBondSavedAt > 15000) {
      config.bond = clampedBond;
      scheduleSaveConfig();
      lastBondSavedAt = now;
    }
  }
  if (tray) {
    const tip = `بریتیش شورت‌هیر • ${STATE_LABELS[currentStateLabel] || ''} (${status.phaseLabel || ''})\nانرژی: ${status.energy}% | سیری: ${status.hunger ?? 80}% | صمیمیت: ${status.bond}%`;
    if (tip !== lastToolTip) {
      lastToolTip = tip;
      tray.setToolTip(tip);
    }
  }
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send('settings-status', status);
  }
});

app.on('second-instance', () => {
  openSettingsWindow();
});

app.on('before-quit', () => {
  if (trayRefreshTimer) { clearTimeout(trayRefreshTimer); trayRefreshTimer = null; }
  if (saveConfigTimer) { scheduleSaveConfig(true); }
  if (windowTracker) windowTracker.stop();
  globalShortcut.unregisterAll();
});

app.whenReady().then(() => {
  syncLoginItemFromOS();
  createOverlayWindow();
  createTray();
});

app.on('window-all-closed', () => {
  // Keep running in tray if only settings window was closed!
  if (!mainWindow || mainWindow.isDestroyed()) app.quit();
});
