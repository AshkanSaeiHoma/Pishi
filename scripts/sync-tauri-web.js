// Copies shared frontend source + assets into src-tauri/web/ for Tauri v2 packaging.
// Keeps src/ and assets/ as the single source of truth while avoiding bundling node_modules/ or dist/.

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'src-tauri', 'web');
const OUT_SRC = path.join(OUT, 'src');
const OUT_ASSETS = path.join(OUT, 'assets');

function copyDir(from, to, filter = () => true) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const srcPath = path.join(from, entry.name);
    const dstPath = path.join(to, entry.name);
    if (!filter(entry, srcPath)) continue;
    if (entry.isDirectory()) copyDir(srcPath, dstPath, filter);
    else fs.copyFileSync(srcPath, dstPath);
  }
}

function injectTauriBridge(htmlPath) {
  let html = fs.readFileSync(htmlPath, 'utf8');
  if (!html.includes('tauri-bridge.js')) {
    html = html.replace(
      '<script src="constants.js"></script>',
      '<script src="tauri-bridge.js"></script>\n  <script src="constants.js"></script>'
    );
  }
  // Relax CSP strictly for Tauri v2 IPC/asset protocols (keeps remote origins completely blocked!)
  html = html.replace(
    /content="default-src 'self';[^"]*"/,
    `content="default-src 'self' ipc: http://ipc.localhost asset: http://asset.localhost; img-src 'self' data: blob: asset: http://asset.localhost; media-src 'self' data: blob: asset: http://asset.localhost; font-src 'self' data: asset: http://asset.localhost; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self' ipc: http://ipc.localhost asset: http://asset.localhost;"`
  );
  fs.writeFileSync(htmlPath, html, 'utf8');
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT_SRC, { recursive: true });
fs.mkdirSync(OUT_ASSETS, { recursive: true });

// Copy browser-facing src/ files (skip Electron-only main/preload/tracker files)
const ELECTRON_ONLY = new Set(['main.js', 'preload.js', 'settings-preload.js', 'window-tracker.js']);
copyDir(path.join(ROOT, 'src'), OUT_SRC, (entry) => !ELECTRON_ONLY.has(entry.name));

// Copy runtime assets only (skip qa/ and raw/)
copyDir(path.join(ROOT, 'assets', 'sprites'), path.join(OUT_ASSETS, 'sprites'));
copyDir(path.join(ROOT, 'assets', 'sounds'), path.join(OUT_ASSETS, 'sounds'), (e) => e.name.endsWith('.mp3'));
copyDir(path.join(ROOT, 'assets', 'fonts'), path.join(OUT_ASSETS, 'fonts'));
for (const icon of ['tray-icon.png', 'app-icon.ico']) {
  const from = path.join(ROOT, 'assets', icon);
  if (fs.existsSync(from)) fs.copyFileSync(from, path.join(OUT_ASSETS, icon));
}

injectTauriBridge(path.join(OUT_SRC, 'index.html'));
injectTauriBridge(path.join(OUT_SRC, 'settings.html'));

// Minimal landing page fallback (never displayed; windows load src/index.html & src/settings.html directly)
fs.writeFileSync(
  path.join(OUT, 'index.html'),
  '<!DOCTYPE html><html><head><meta http-equiv="refresh" content="0;url=src/index.html"></head><body></body></html>',
  'utf8'
);

console.log(`Synced Tauri web bundle to ${OUT}`);