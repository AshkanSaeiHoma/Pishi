// Lightweight persistent Windows open-window & AI-editor tracker (zero native C++ modules!).
// Emits { ledges, aiApp, aiFg } JSON lines every 650ms.

const { spawn } = require('child_process');

class WindowTracker {
  constructor(scriptPath, excludePid, onUpdate) {
    this.scriptPath = scriptPath;
    this.excludePid = excludePid;
    this.onUpdate = onUpdate;
    this.proc = null;
    this.buffer = '';
    this.running = false;
  }

  start() {
    if (this.running || process.platform !== 'win32') return;
    this.running = true;

    this.proc = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        this.scriptPath,
        '-ExcludePid',
        String(this.excludePid),
      ],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }
    );

    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk) => {
      this.buffer += chunk;
      const lines = this.buffer.split(/\r?\n/);
      this.buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) continue;
        try {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) {
            this.onUpdate({ ledges: parsed, aiApp: null, aiFg: false });
          } else {
            this.onUpdate({
              ledges: Array.isArray(parsed.ledges) ? parsed.ledges : [],
              aiApp: parsed.aiApp || null,
              aiFg: Boolean(parsed.aiFg),
            });
          }
        } catch (_) {}
      }
    });

    this.proc.on('exit', () => {
      this.proc = null;
      this.running = false;
    });
  }

  stop() {
    this.running = false;
    if (this.proc) {
      try { this.proc.kill(); } catch (_) {}
      this.proc = null;
    }
  }
}

module.exports = { WindowTracker };
